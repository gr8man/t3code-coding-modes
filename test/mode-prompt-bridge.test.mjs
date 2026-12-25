import strictAssert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

let assertionCount = 0;
const tracked = (fn) => (...args) => {
  assertionCount += 1;
  return fn(...args);
};
const assert = {
  ok: tracked(strictAssert.ok),
  equal: tracked(strictAssert.equal),
  deepEqual: tracked(strictAssert.deepEqual),
  rejects: (...args) => {
    assertionCount += 1;
    return strictAssert.rejects(...args);
  },
};

const here = path.dirname(fileURLToPath(import.meta.url));
const addonPath = path.join(here, "..", "addon", "coding-modes.js");
const addonCode = fs.readFileSync(addonPath, "utf8");

class FakeNativeWebSocket {
  constructor(url) {
    this.url = url;
    this.sent = [];
    this.listeners = {};
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  send(data) {
    this.sent.push(data);
  }
}

const store = new Map();
const mock = {
  calls: [],
  nonOrchestrationCloneCalled: false,
  orchestrationResponse: null,
  plainResponse: null,
  ndjsonResponse: null,
  sseResponse: null,
};

const windowObj = {
  WebSocket: FakeNativeWebSocket,
  addEventListener() {},
  removeEventListener() {},
  getSelection() {
    return null;
  },
  matchMedia() {
    return { matches: false };
  },
  fetch(url, options) {
    mock.calls.push([url, options]);
    if (url === "http://x/api/other/data") {
      const res = new Response(JSON.stringify({ text: '<t3cm-mode-instructions mode="auto">X</t3cm-mode-instructions>\n\nkeep' }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
      res.clone = () => {
        mock.nonOrchestrationCloneCalled = true;
        throw new Error("should not clone non-orchestration response");
      };
      mock.plainResponse = res;
      return Promise.resolve(res);
    }
    if (url === "http://x/api/orchestration/stream.ndjson") {
      const res = new Response('<t3cm-mode-instructions mode="auto">X</t3cm-mode-instructions>\n\nline\n', {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      });
      mock.ndjsonResponse = res;
      return Promise.resolve(res);
    }
    if (url === "http://x/api/orchestration/events") {
      const res = new Response('data: <t3cm-mode-instructions mode="auto">X</t3cm-mode-instructions>\n\nstream', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
      mock.sseResponse = res;
      return Promise.resolve(res);
    }
    if (url === "http://x/api/orchestration/reject") return Promise.reject(new Error("network down"));
    if (url === "http://x/api/orchestration/custom-status") {
      const res = new Response(
        JSON.stringify({
          message: { role: "user", text: '<t3cm-mode-instructions mode="auto">X</t3cm-mode-instructions>\n\nkeep me' },
        }),
        {
          status: 201,
          statusText: "Created",
          headers: { "content-type": "application/json; charset=utf-8", "x-custom": "kept" },
        },
      );
      Object.defineProperty(res, "url", { value: "http://127.0.0.1/api/orchestration/threads/y", configurable: true });
      mock.customOrchestrationResponse = res;
      return Promise.resolve(res);
    }
    if (url.includes("/api/orchestration/")) {
      const res = new Response(
        JSON.stringify({ message: { role: "user", text: '<t3cm-mode-instructions mode="auto">X</t3cm-mode-instructions>\n\n    indented' } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
      Object.defineProperty(res, "url", { value: "http://127.0.0.1/api/orchestration/threads/x/history", configurable: true });
      mock.orchestrationResponse = res;
      return Promise.resolve(res);
    }
    return Promise.resolve(new Response("{}", { status: 200 }));
  },
};

const documentObj = {
  readyState: "loading",
  documentElement: { lang: "en", classList: { toggle() {} } },
  addEventListener() {},
  removeEventListener() {},
  querySelector() {
    return null;
  },
  cookie: "",
};

const ctx = {
  window: windowObj,
  document: documentObj,
  localStorage: {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  },
  navigator: { language: "en" },
  Response,
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
};
ctx.globalThis = ctx;
store.set(
  "t3code:coding-modes:v2",
  JSON.stringify({
    models: {
      review: { label: "Gemini Hydrogen", meta: "Antigravity" },
      code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
    },
  }),
);
vm.createContext(ctx);
vm.runInContext(addonCode, ctx);

const api = windowObj.__t3CodingModes;
assert.ok(api, "debug API should be exposed on window.__t3CodingModes");

const closeTag = "</t3cm-mode-instructions>";
const plain = (value) => JSON.parse(JSON.stringify(value));
const initialConfigJson = api.exportConfig();

// Phase 6 prompt invariants: default prompts/notes must stay generic (no host tool names)
const forbiddenPromptTerms = [
  "code-review-graph",
  "orchestrator_capabilities",
  "delegate_task",
  "ask-agy",
  "interactionMode",
  "target.providerInstanceId",
  "target.model",
  "vibe-orchestrator",
];
function assertNoForbiddenPromptTerms(text, label) {
  const lower = String(text).toLowerCase();
  for (const term of forbiddenPromptTerms) {
    assert.ok(!lower.includes(term.toLowerCase()), `${label} must not contain forbidden term ${term}`);
  }
}
// Extract localized UI/note strings directly from MESSAGES so UI-only notes can be audited too.
const localeBlocks = new Map();
const localeHeaderRe = /\n    (?:"(pt-BR)"|(en|pl|de|es|fr|ja|ko|ru|sv|zh)): \{/g;
for (const match of addonCode.matchAll(localeHeaderRe)) {
  const start = match.index;
  const nextMatch = addonCode.slice(start + 1).search(/\n    (?:"pt-BR"|en|pl|de|es|fr|ja|ko|ru|sv|zh): \{/);
  const end = nextMatch >= 0 ? start + 1 + nextMatch : addonCode.length;
  localeBlocks.set(match[1] || match[2], addonCode.slice(start, end));
}
function localeMessage(localeId, key) {
  const block = localeBlocks.get(localeId) || "";
  const re = new RegExp('\\n      ' + key + ': ("(?:[^"\\\\]|\\\\.)*")');
  const match = re.exec(block);
  if (match) return JSON.parse(match[1]);
  if (localeId !== "en") return localeMessage("en", key);
  return "";
}

// withModeInstruction (manual non-auto mode)
const manualMode = "code";
const manualOpenTag = `<t3cm-mode-instructions mode="${manualMode}">`;
const wrapped = api.withModeInstruction("hello world", manualMode);
assert.ok(wrapped.startsWith(`${manualOpenTag}\n`));
assert.ok(wrapped.endsWith(`${closeTag}\n\nhello world`));
assert.equal(api.withModeInstruction("/help", manualMode), "/help");
assert.equal(api.withModeInstruction("/compact", manualMode), "/compact");
assert.equal(api.withModeInstruction("", manualMode), "");
assert.equal(api.withModeInstruction("   ", manualMode), "   ");
assert.equal(api.withModeInstruction(wrapped, manualMode), wrapped);

// auto mode: detect the category from the outgoing text and inject that prompt
const autoMode = api.getConfig().mode;
assert.equal(autoMode, "auto");
assert.equal(api.modeForText("fix bug"), "review");
assert.equal(api.modeForText("hello"), "code");
assert.equal(api.modeForText("write unit tests for parser"), "tester");
const autoOpenTag = '<t3cm-mode-instructions mode="review" data-selected-mode="auto">';
const autoWrapped = api.withModeInstruction("fix bug");
assert.ok(autoWrapped.startsWith(`${autoOpenTag}\n`));
assert.ok(autoWrapped.endsWith(`${closeTag}\n\nfix bug`));
assert.ok(autoWrapped.includes("Review the code for bugs"));
assert.ok(!autoWrapped.includes("Briefly classify the task"));
assert.equal(api.previewInjection("fix bug"), autoWrapped);
assert.equal(api.previewInjection("/help"), "/help");

// orchestrator prompt: generic host-agnostic wording + panel task-model mapping
const orchWrapped = api.withModeInstruction("fix bug", "orchestrator");
const orchOpenTag = '<t3cm-mode-instructions mode="orchestrator">';
assert.ok(orchWrapped.startsWith(`${orchOpenTag}\n`));
assert.ok(orchWrapped.endsWith(`${closeTag}\n\nfix bug`));
const orchBlock = orchWrapped.slice(0, orchWrapped.indexOf(closeTag));
assertNoForbiddenPromptTerms(orchBlock, "orchestrator prompt block");
assert.ok(orchBlock.includes("Task-model delegation mapping"));
assert.ok(orchBlock.includes("Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)"));
assert.ok(
  orchBlock.includes("Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)"),
);
assert.ok(!orchBlock.includes("Plan / analysis ->"));
assert.ok(!orchBlock.includes("[parallel dual: run both]"));
const codeWrapped = api.withModeInstruction("fix bug", "code");
const codeBlock = codeWrapped.slice(0, codeWrapped.indexOf(closeTag));
assert.ok(!codeBlock.includes("Review / debug -> Gemini Hydrogen"));
assert.ok(!codeBlock.includes("Task-model delegation mapping"));

// all 11 locales keep non-empty generic orchestrator prompts (no host tool names)
const localeIds = api.getLocaleIds();
assert.equal(localeIds.length, 11);
for (const localeId of localeIds) {
  const prompt = api.defaultPromptForLocale("orchestrator", localeId);
  assert.ok(prompt.length > 0, `orchestrator prompt missing for ${localeId}`);
  assertNoForbiddenPromptTerms(prompt, `orchestrator prompt (${localeId})`);
  assert.ok(prompt.length < 1300, `orchestrator prompt too long for ${localeId}: ${prompt.length}`);
}

// transformOutgoingWsFrame: message.dispatch (auto mode detects review from "fix bug")
function dispatchFrame(payload, id = 1) {
  return JSON.stringify({
    _tag: "Request",
    id,
    tag: "orchestration.dispatchCommand",
    payload,
  });
}
const dispatchOut = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame({ type: "message.dispatch", commandId: "c", threadId: "t", messageId: "m", text: "fix bug", attachments: [] }),
  ),
);
assert.ok(dispatchOut.payload.text.startsWith(`${autoOpenTag}\n`));
assert.ok(dispatchOut.payload.text.includes("Review the code for bugs"));
assert.ok(dispatchOut.payload.text.endsWith(`${closeTag}\n\nfix bug`));
assert.deepEqual(dispatchOut.payload.attachments, []);

// queued-run.edit (auto mode detects code)
const queuedOut = JSON.parse(
  api.transformOutgoingWsFrame(dispatchFrame({ type: "queued-run.edit", commandId: "c2", text: "edit queued" }, 2)),
);
assert.ok(queuedOut.payload.text.startsWith('<t3cm-mode-instructions mode="code" data-selected-mode="auto">\n'));
assert.ok(queuedOut.payload.text.includes("Implement the change directly"));
assert.ok(queuedOut.payload.text.endsWith(`${closeTag}\n\nedit queued`));

// thread.create with initialMessage.text
const createdOut = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame({ type: "thread.create", threadId: "t", initialMessage: { messageId: "m", text: "first message" } }, 3),
  ),
);
assert.ok(createdOut.payload.initialMessage.text.startsWith('<t3cm-mode-instructions mode="code" data-selected-mode="auto">\n'));
assert.ok(createdOut.payload.initialMessage.text.endsWith(`${closeTag}\n\nfirst message`));

// launchThread with initialMessage.text
const launchOut = JSON.parse(
  api.transformOutgoingWsFrame(
    JSON.stringify({
      _tag: "Request",
      id: 4,
      tag: "orchestration.launchThread",
      payload: { threadId: "t", initialMessage: { messageId: "m", text: "hello" } },
    }),
  ),
);
assert.ok(launchOut.payload.initialMessage.text.startsWith('<t3cm-mode-instructions mode="code" data-selected-mode="auto">\n'));
assert.ok(launchOut.payload.initialMessage.text.endsWith(`${closeTag}\n\nhello`));

// manual non-auto mode keeps the mode tag without data-selected-mode
const manualCfg = JSON.parse(initialConfigJson);
manualCfg.mode = "code";
assert.equal(api.importConfig(JSON.stringify(manualCfg)).ok, true);
const manualDispatch = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame({ type: "message.dispatch", commandId: "cm", threadId: "t", messageId: "m", text: "fix bug" }, 40),
  ),
);
assert.ok(manualDispatch.payload.text.startsWith(`${manualOpenTag}\n`));
assert.ok(!manualDispatch.payload.text.includes("data-selected-mode"));
assert.ok(manualDispatch.payload.text.includes("Implement the change directly"));
assert.ok(api.previewInjection("fix bug").startsWith(`${manualOpenTag}\n`));
assert.equal(api.modeForText("fix bug"), "code");
assert.equal(api.importConfig(initialConfigJson).ok, true);

// slash, empty, other tags untouched
const slashFrame = dispatchFrame({ type: "message.dispatch", text: "/help" }, 5);
assert.equal(api.transformOutgoingWsFrame(slashFrame), slashFrame);
const emptyFrame = dispatchFrame({ type: "message.dispatch", text: "  " }, 6);
assert.equal(api.transformOutgoingWsFrame(emptyFrame), emptyFrame);
const subscribeFrame = JSON.stringify({
  _tag: "Request",
  id: 7,
  tag: "orchestration.subscribeThread",
  payload: { threadId: "t", text: "x" },
});
assert.equal(api.transformOutgoingWsFrame(subscribeFrame), subscribeFrame);

// transformIncomingWsFrame: strips block and preserves user whitespace 1:1
function incomingText(text) {
  const frame = { _tag: "Chunk", requestId: 1, values: { message: { role: "user", text } } };
  return JSON.parse(api.transformIncomingWsFrame(JSON.stringify(frame))).values.message.text;
}
const blockFor = (text) => `<t3cm-mode-instructions mode="auto">\nSome prompt\n${closeTag}\n\n${text}`;
const autoBlockFor = (text) => `${autoOpenTag}\nSome prompt\n${closeTag}\n\n${text}`;
assert.equal(incomingText(blockFor("fix bug")), "fix bug");
assert.equal(incomingText(autoBlockFor("fix bug")), "fix bug");
assert.equal(incomingText(blockFor("    indented code line\n    second")), "    indented code line\n    second");
assert.equal(incomingText(blockFor("\n\nhello")), "\n\nhello");
assert.equal(incomingText("    indented code line\n    second"), "    indented code line\n    second");

// Exit frame and nested JSON-encoded string
const exitFrame = { _tag: "Exit", requestId: 1, exit: { _tag: "Success", value: { text: blockFor("    code") } } };
assert.equal(JSON.parse(api.transformIncomingWsFrame(JSON.stringify(exitFrame))).exit.value.text, "    code");
const nestedFrame = { _tag: "Chunk", value: { json: JSON.stringify({ message: { text: blockFor("    nested") } }) } };
assert.equal(JSON.parse(JSON.parse(api.transformIncomingWsFrame(JSON.stringify(nestedFrame))).value.json).message.text, "    nested");
const literalNewlines = blockFor("    literal").replace(/\n/g, "\\n");
assert.equal(JSON.parse(api.transformIncomingWsFrame(JSON.stringify({ v: literalNewlines }))).v, "    literal");

// WebSocket bridge end-to-end
const ws = new windowObj.WebSocket("ws://x");
ws.send(slashFrame.replace("/help", "ws send"));
assert.ok(ws.sent[0].includes("<t3cm-mode-instructions"));
const messageEvent = { data: JSON.stringify({ _tag: "Chunk", values: { message: { text: blockFor("ws recv") } } }) };
for (const listener of ws.listeners.message || []) listener(messageEvent);
assert.equal(JSON.parse(messageEvent.data).values.message.text, "ws recv");

// fetch bridge: orchestration JSON stripped, metadata preserved
const orchestrationRes = await windowObj.fetch("http://x/api/orchestration/threads/x/history", { method: "GET" });
assert.equal(orchestrationRes.status, 200);
assert.equal(orchestrationRes.url, "http://127.0.0.1/api/orchestration/threads/x/history");
assert.equal(orchestrationRes.type, "default");
assert.equal(orchestrationRes.redirected, false);
assert.ok((orchestrationRes.headers.get("content-type") || "").includes("application/json"));
assert.equal((await orchestrationRes.json()).message.text, "    indented");

// orchestration JSON: custom status, statusText, headers, url preserved
const customRes = await windowObj.fetch("http://x/api/orchestration/custom-status");
assert.equal(customRes.status, 201);
assert.equal(customRes.statusText, "Created");
assert.equal(customRes.url, "http://127.0.0.1/api/orchestration/threads/y");
assert.equal(customRes.headers.get("x-custom"), "kept");
assert.ok((customRes.headers.get("content-type") || "").includes("application/json"));
assert.equal((await customRes.json()).message.text, "keep me");

// non-orchestration JSON: same reference, clone never called, body untouched
const plainRes = await windowObj.fetch("http://x/api/other/data");
assert.equal(plainRes, mock.plainResponse);
assert.equal(mock.nonOrchestrationCloneCalled, false);
assert.equal(plainRes.bodyUsed, false);
assert.ok((await plainRes.json()).text.includes("<t3cm-mode-instructions"));

// ndjson and SSE: same reference, untouched
const ndjsonRes = await windowObj.fetch("http://x/api/orchestration/stream.ndjson");
assert.equal(ndjsonRes, mock.ndjsonResponse);
assert.ok((await ndjsonRes.text()).includes("<t3cm-mode-instructions"));
const sseRes = await windowObj.fetch("http://x/api/orchestration/events");
assert.equal(sseRes, mock.sseResponse);
assert.ok((await sseRes.text()).includes("<t3cm-mode-instructions"));

// fetch rejection propagates
await assert.rejects(() => windowObj.fetch("http://x/api/orchestration/reject"), /network down/);

// bridge diagnostics stats
const stats = api.getBridgeStats();
assert.equal(stats.wsInstalled, true);
assert.equal(stats.httpInstalled, true);
assert.ok(stats.injected > 0, "injected count should increase");
assert.ok(stats.strippedWs > 0, "WS strip count should increase");
assert.ok(stats.strippedHttp > 0, "HTTP strip count should increase");
assert.ok(stats.httpStripped > 0, "httpStripped alias should increase");
assert.ok(stats.lastInjectedAt > 0);
assert.ok(stats.lastStrippedAt > 0);
assert.ok(stats.recentInjected.length > 0 && stats.recentInjected.length <= 10);
const lastInjected = stats.recentInjected[stats.recentInjected.length - 1];
assert.ok(lastInjected.time > 0);
assert.ok(typeof lastInjected.mode === "string" && lastInjected.mode.length > 0);
assert.ok(lastInjected.length > 0);
assert.equal(typeof stats.errors, "number");
api.resetBridgeStats();
const resetStats = api.getBridgeStats();
assert.equal(resetStats.injected, 0);
assert.equal(resetStats.strippedWs, 0);
assert.equal(resetStats.strippedHttp, 0);
assert.equal(resetStats.httpStripped, 0);
assert.equal(resetStats.errors, 0);
assert.equal(resetStats.lastInjectedAt, null);
assert.equal(resetStats.lastStrippedAt, null);
assert.equal(resetStats.recentInjected.length, 0);
assert.equal(resetStats.wsInstalled, true);
assert.equal(resetStats.httpInstalled, true);

// delegate target inference
assert.deepEqual(plain(api.inferDelegateTarget({ label: "Gemini Hydrogen", meta: "Antigravity" })), {
  providerInstanceId: "antigravity",
  model: "gemini-4-hydrogen",
  resolved: true,
});
assert.equal(
  api.inferDelegateTarget({ label: "Orchestrator (Neon)", meta: "Antigravity" }).model,
  "gemini-pro-orchestrator-neon",
);
assert.equal(api.inferDelegateTarget({ label: "Orchestrator (Carbon)", meta: "Antigravity" }).model, "gemini-pro-orchestrator");
assert.equal(api.inferDelegateTarget({ label: "Gemini Helium", meta: "Antigravity" }).model, "gemini-helium");
assert.deepEqual(plain(api.inferDelegateTarget({ label: "Claude Haiku 5.5", meta: "OpenCode Go" })), {
  providerInstanceId: "opencode",
  model: "opencode-go/claude-haiku-5-5",
  resolved: true,
});
assert.deepEqual(plain(api.inferDelegateTarget({ label: "X", meta: "Y", providerInstanceId: "custom", model: "m-1" })), {
  providerInstanceId: "custom",
  model: "m-1",
  resolved: true,
});
const claudeAgentTarget = api.inferDelegateTarget({ label: "Claude Sonnet 5.5", meta: "Claude Agent" });
assert.equal(claudeAgentTarget.providerInstanceId, "claudeAgent");
assert.equal(claudeAgentTarget.model, "claude-sonnet-5-5");
assert.equal(claudeAgentTarget.resolved, false);
const unresolvedTarget = api.inferDelegateTarget({ label: "Mystery Model", meta: "Unknown Provider" });
assert.equal(unresolvedTarget.resolved, false);
assert.equal(unresolvedTarget.providerInstanceId, "");

// delegationModelLines: resolved ids and unresolved fallback with shortcut noise stripped
assert.ok(
  api
    .delegationModelLines()
    .includes("Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)"),
);
assert.ok(
  api
    .delegationModelLines()
    .includes("Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)"),
);
const noisyCfg = JSON.parse(initialConfigJson);
noisyCfg.models = {
  plan: { label: "Gemini Neon", meta: "Antigravity · Ctrl+1" },
  code: { label: "Mystery Model", meta: "Mystery · Ctrl+1" },
  review: { label: "Gemini Carbon", meta: "Antigravity · Antigravity" },
};
assert.equal(api.importConfig(JSON.stringify(noisyCfg)).ok, true);
const noisyLines = api.delegationModelLines();
assert.ok(noisyLines.includes("Plan / analysis -> Gemini Neon (antigravity/gemini-4-neon)"));
assert.ok(noisyLines.includes("Code / implementation -> Mystery Model (unmapped: Mystery)"));
assert.ok(noisyLines.includes("Review / debug -> Gemini Carbon (antigravity/gemini-4-carbon)"));
assert.ok(!noisyLines.some((line) => line.includes("Ctrl+1")));
assert.equal(api.importConfig(initialConfigJson).ok, true);

// crossModelReviewOk: false when both are Antigravity, true when providers differ
assert.equal(api.crossModelReviewOk(), true);
const sameProviderCfg = JSON.parse(initialConfigJson);
sameProviderCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "Gemini Neon", meta: "Antigravity" },
};
assert.equal(api.importConfig(JSON.stringify(sameProviderCfg)).ok, true);
assert.equal(api.crossModelReviewOk(), false);
assert.equal(api.importConfig(initialConfigJson).ok, true);
assert.equal(api.crossModelReviewOk(), true);

// exportConfig / importConfig roundtrip + invalid input rejected
const exported = api.exportConfig();
assert.equal(typeof exported, "string");
const parsedExport = JSON.parse(exported);
assert.equal(parsedExport.mode, "auto");
assert.equal(parsedExport.models.review.label, "Gemini Hydrogen");
assert.deepEqual(parsedExport.ui.sections, {
  modes: true,
  models: true,
  access: false,
  prompt: true,
  diagnostics: false,
  delegation: false,
});
const uiCfg = JSON.parse(exported);
uiCfg.ui = { sections: { modes: false, diagnostics: true, bogus: true } };
assert.equal(api.importConfig(JSON.stringify(uiCfg)).ok, true);
const uiSections = api.getConfig().ui.sections;
assert.equal(uiSections.modes, false);
assert.equal(uiSections.diagnostics, true);
assert.equal(uiSections.access, false);
assert.equal(api.importConfig(exported).ok, true);
const invalidJsonResult = api.importConfig("{not json");
assert.equal(invalidJsonResult.ok, false);
assert.ok(invalidJsonResult.error);
assert.equal(api.importConfig("null").ok, false);
assert.equal(api.importConfig("[]").ok, false);
const fastCfg = JSON.parse(exported);
fastCfg.mode = "fast";
assert.equal(api.importConfig(JSON.stringify(fastCfg)).ok, true);
assert.equal(api.getConfig().mode, "fast");
assert.equal(api.importConfig(exported).ok, true);
assert.equal(api.getConfig().mode, "auto");

// keyboard shortcuts: Alt+1..9 selects activeModeIds()[index]
const shortcutCfg = JSON.parse(initialConfigJson);
shortcutCfg.mode = "code";
assert.equal(api.importConfig(JSON.stringify(shortcutCfg)).ok, true);
assert.equal(api.getConfig().mode, "code");
let prevented = false;
const altOne = {
  altKey: true,
  code: "Digit1",
  key: "1",
  preventDefault() {
    prevented = true;
  },
};
assert.equal(api.handleShortcutKeydown(altOne), true);
assert.equal(prevented, true);
assert.equal(api.getConfig().mode, "auto");
// composing events are ignored
const composingCfg = JSON.parse(initialConfigJson);
composingCfg.mode = "code";
assert.equal(api.importConfig(JSON.stringify(composingCfg)).ok, true);
assert.equal(
  api.handleShortcutKeydown({ altKey: true, code: "Digit4", key: "4", isComposing: true, preventDefault() {} }),
  false,
);
assert.equal(api.getConfig().mode, "code");
// non-Alt events are ignored
assert.equal(api.handleShortcutKeydown({ code: "Digit4", key: "4", preventDefault() {} }), false);
assert.equal(api.getConfig().mode, "code");
// Alt+5 selects the 5th active mode (tester)
assert.equal(api.handleShortcutKeydown({ altKey: true, code: "Digit5", key: "5", preventDefault() {} }), true);
assert.equal(api.getConfig().mode, "tester");
assert.equal(api.importConfig(initialConfigJson).ok, true);
assert.equal(api.getConfig().mode, "auto");

// ---------------------------------------------------------------------------
// Phase 1+2 extended coverage
// ---------------------------------------------------------------------------

// config.ui.sections: defaults, sanitization of invalid values, unknown keys dropped
const defaultSections = {
  modes: true,
  models: true,
  delegation: false,
  access: false,
  prompt: true,
  diagnostics: false,
};
assert.deepEqual(JSON.parse(api.exportConfig()).ui.sections, defaultSections);
const partialSectionsCfg = JSON.parse(initialConfigJson);
partialSectionsCfg.ui = {
  sections: {
    modes: false,
    models: "false",
    access: 1,
    prompt: null,
    diagnostics: true,
    rogue: true,
  },
};
assert.equal(api.importConfig(JSON.stringify(partialSectionsCfg)).ok, true);
const partialSections = api.getConfig().ui.sections;
assert.equal(partialSections.modes, false);
assert.equal(partialSections.models, true);
assert.equal(partialSections.access, false);
assert.equal(partialSections.prompt, true);
assert.equal(partialSections.diagnostics, true);
assert.equal(Object.prototype.hasOwnProperty.call(partialSections, "rogue"), false);
assert.deepEqual(Object.keys(partialSections), Object.keys(defaultSections));
assert.deepEqual(JSON.parse(api.exportConfig()).ui.sections, plain(partialSections));

const allClosedSectionsCfg = JSON.parse(initialConfigJson);
allClosedSectionsCfg.ui = {
  sections: { modes: false, models: false, access: false, prompt: false, diagnostics: false, delegation: false },
};
assert.equal(api.importConfig(JSON.stringify(allClosedSectionsCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().ui.sections), {
  modes: false,
  models: false,
  access: false,
  prompt: false,
  diagnostics: false,
  delegation: false,
});

const arraySectionsCfg = JSON.parse(initialConfigJson);
arraySectionsCfg.ui = { sections: ["modes", false] };
assert.equal(api.importConfig(arraySectionsCfg).ok, true);
assert.deepEqual(plain(api.getConfig().ui.sections), defaultSections);
const junkUiCfg = JSON.parse(initialConfigJson);
junkUiCfg.ui = "nonsense";
assert.equal(api.importConfig(JSON.stringify(junkUiCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().ui.sections), defaultSections);
assert.equal(api.importConfig(initialConfigJson).ok, true);

// config load from localStorage sanitizes sections, prompts and explicit model ids
function loadFreshAddon(initialStore, options = {}) {
  const freshStore = new Map(Object.entries(initialStore));
  const freshLang = options.lang || "en";
  const freshWindow = {
    WebSocket: FakeNativeWebSocket,
    addEventListener() {},
    removeEventListener() {},
    getSelection() {
      return null;
    },
    matchMedia() {
      return { matches: false };
    },
    fetch() {
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  };
  const freshDocument = {
    readyState: "loading",
    documentElement: { lang: freshLang, classList: { toggle() {} } },
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    cookie: "",
  };
  const freshCtx = {
    window: freshWindow,
    document: freshDocument,
    localStorage: {
      getItem(key) {
        return freshStore.has(key) ? freshStore.get(key) : null;
      },
      setItem(key, value) {
        freshStore.set(key, String(value));
      },
      removeItem(key) {
        freshStore.delete(key);
      },
    },
    navigator: { language: options.navigatorLanguage || freshLang },
    Response,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  freshCtx.globalThis = freshCtx;
  vm.createContext(freshCtx);
  vm.runInContext(addonCode, freshCtx);
  return { api: freshWindow.__t3CodingModes, store: freshStore };
}
const freshLoaded = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "review",
    models: {
      plan: { label: "Gemini Neon", meta: "Antigravity", providerInstanceId: "custom", model: "m-1" },
      code: { label: "Mystery", meta: "Unknown", providerInstanceId: 5, model: "" },
      unknown: { label: "X" },
    },
    prompts: { code: 123, plan: "Planned prompt" },
    ui: { sections: { modes: false, models: "nope", access: true, prompt: null, diagnostics: "yes", rogue: true } },
  }),
});
const freshCfg = freshLoaded.api.getConfig();
assert.equal(freshCfg.mode, "review");
assert.equal(freshCfg.models.plan.providerInstanceId, "custom");
assert.equal(freshCfg.models.plan.model, "m-1");
assert.equal(freshCfg.models.code.label, "Mystery");
assert.equal(freshCfg.models.code.meta, "Unknown");
assert.equal(Object.prototype.hasOwnProperty.call(freshCfg.models.code, "providerInstanceId"), false);
assert.equal(Object.prototype.hasOwnProperty.call(freshCfg.models.code, "model"), false);
assert.equal(freshCfg.models.review, null);
assert.equal(Object.prototype.hasOwnProperty.call(freshCfg.models, "unknown"), false);
assert.equal(freshCfg.prompts.plan, "Planned prompt");
assert.equal(Object.prototype.hasOwnProperty.call(freshCfg.prompts, "code"), false);
assert.deepEqual(plain(freshCfg.ui.sections), {
  modes: false,
  models: true,
  access: true,
  prompt: true,
  diagnostics: false,
  delegation: false,
});
assert.equal(freshLoaded.api.importConfig(freshLoaded.api.exportConfig()).ok, true);
const freshPersisted = JSON.parse(freshLoaded.store.get("t3code:coding-modes:v2"));
assert.equal(freshPersisted.ui.sections.models, true);
assert.equal(freshPersisted.ui.sections.modes, false);
assert.equal(Object.prototype.hasOwnProperty.call(freshPersisted.ui.sections, "rogue"), false);
assert.equal(freshPersisted.models.plan.providerInstanceId, "custom");
assert.equal(freshPersisted.models.plan.model, "m-1");

// explicit providerInstanceId/model preserved through import/export and preferred by inferDelegateTarget
const explicitModelsCfg = JSON.parse(initialConfigJson);
explicitModelsCfg.models = {
  plan: { label: "Gemini Hydrogen", meta: "Antigravity", providerInstanceId: "custom-provider", model: "custom-plan-model" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", providerInstanceId: "opencode", model: "opencode-go/deepseek-v4.1-flash" },
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
};
assert.equal(api.importConfig(JSON.stringify(explicitModelsCfg)).ok, true);
const explicitExported = JSON.parse(api.exportConfig());
assert.equal(explicitExported.models.plan.providerInstanceId, "custom-provider");
assert.equal(explicitExported.models.plan.model, "custom-plan-model");
assert.equal(explicitExported.models.code.providerInstanceId, "opencode");
assert.equal(explicitExported.models.code.model, "opencode-go/deepseek-v4.1-flash");
assert.equal(Object.prototype.hasOwnProperty.call(explicitExported.models.review, "providerInstanceId"), false);
assert.deepEqual(plain(api.inferDelegateTarget(api.getConfig().models.plan)), {
  providerInstanceId: "custom-provider",
  model: "custom-plan-model",
  resolved: true,
});
assert.deepEqual(plain(api.inferDelegateTarget({ label: "Gemini Hydrogen", meta: "Antigravity", providerInstanceId: "custom", model: "m-1" })), {
  providerInstanceId: "custom",
  model: "m-1",
  resolved: true,
});
assert.deepEqual(plain(api.inferDelegateTarget({ label: "Gemini Hydrogen", meta: "Antigravity", model: "explicit-model" })), {
  providerInstanceId: "antigravity",
  model: "explicit-model",
  resolved: true,
});
assert.deepEqual(plain(api.inferDelegateTarget({ label: "Gemini Hydrogen", meta: "Antigravity", providerInstanceId: "custom" })), {
  providerInstanceId: "custom",
  model: "gemini-hydrogen",
  resolved: false,
});

// inferDelegateTarget mapping tables and unresolved fallbacks
const mappingCases = [
  [{ label: "Gemini Hydrogen", meta: "Antigravity" }, "antigravity", "gemini-4-hydrogen", true],
  [{ label: "Gemini Neon", meta: "Antigravity" }, "antigravity", "gemini-4-neon", true],
  [{ label: "Gemini Carbon", meta: "Antigravity" }, "antigravity", "gemini-4-carbon", true],
  [{ label: "Gemini Helium", meta: "Antigravity" }, "antigravity", "gemini-helium", true],
  [{ label: "Orchestrator (Neon)", meta: "Antigravity" }, "antigravity", "gemini-pro-orchestrator-neon", true],
  [{ label: "Orchestrator (Carbon)", meta: "Antigravity" }, "antigravity", "gemini-pro-orchestrator", true],
  [{ label: "Claude Opus 5.5", meta: "Antigravity" }, "antigravity", "claude-opus-5-5", true],
  [{ label: "Claude Sonnet 5.5", meta: "Antigravity" }, "antigravity", "claude-sonnet-5-5", true],
  [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" }, "opencode", "opencode-go/deepseek-v4.1-flash", true],
  [{ label: "Claude Haiku 5.5", meta: "OpenCode Go" }, "opencode", "opencode-go/claude-haiku-5-5", true],
  [{ label: "Claude Sonnet 5.5", meta: "Claude Agent" }, "claudeAgent", "claude-sonnet-5-5", false],
  [{ label: "Claude Haiku 5.5", meta: "Claude Agent" }, "claudeAgent", "claude-haiku-5-5", false],
  [{ label: "gemini hydrogen", meta: "ANTIGRAVITY" }, "antigravity", "gemini-4-hydrogen", true],
];
for (const [entry, provider, model, resolved] of mappingCases) {
  assert.deepEqual(plain(api.inferDelegateTarget(entry)), {
    providerInstanceId: provider,
    model,
    resolved,
  });
}
assert.deepEqual(plain(api.inferDelegateTarget({ label: "Mystery Model", meta: "Unknown Provider" })), {
  providerInstanceId: "",
  model: "mystery-model",
  resolved: false,
});
assert.deepEqual(plain(api.inferDelegateTarget({ label: "Unknown Model", meta: "Antigravity" })), {
  providerInstanceId: "antigravity",
  model: "unknown-model",
  resolved: false,
});
assert.deepEqual(plain(api.inferDelegateTarget(null)), { providerInstanceId: "", model: "", resolved: false });
assert.deepEqual(plain(api.inferDelegateTarget({})), { providerInstanceId: "", model: "", resolved: false });
assert.equal(api.importConfig(initialConfigJson).ok, true);

// delegationModelLines: explicit ids, unmapped fallback, shortcut noise stripped, blank label skipped
const linesCfg = JSON.parse(initialConfigJson);
linesCfg.models = {
  plan: { label: "Gemini Neon · Ctrl+9", meta: "Antigravity", providerInstanceId: "custom", model: "m-9" },
  code: { label: "Mystery", meta: "Ctrl+1" },
  review: { label: "Gemini Carbon", meta: "Antigravity · Antigravity" },
  fast: { label: "Ctrl+2", meta: "Antigravity" },
  explorer: null,
};
assert.equal(api.importConfig(JSON.stringify(linesCfg)).ok, true);
const customLines = api.delegationModelLines();
assert.ok(customLines.includes("Plan / analysis -> Gemini Neon (custom/m-9)"));
assert.ok(customLines.includes("Code / implementation -> Mystery (unmapped: unknown)"));
assert.ok(customLines.includes("Review / debug -> Gemini Carbon (antigravity/gemini-4-carbon)"));
assert.ok(!customLines.some((line) => line.includes("Ctrl+")));
assert.ok(!customLines.some((line) => line.includes("Explorer")));
assert.ok(!customLines.some((line) => line.includes("Fast / simple")));
assert.equal(api.importConfig(initialConfigJson).ok, true);

// crossModelReviewOk: missing, unresolved and explicit-provider cases
const missingModelsCfg = JSON.parse(initialConfigJson);
missingModelsCfg.models = { review: null, code: null };
assert.equal(api.importConfig(JSON.stringify(missingModelsCfg)).ok, true);
assert.equal(api.crossModelReviewOk(), false);
const unresolvedReviewCfg = JSON.parse(initialConfigJson);
unresolvedReviewCfg.models = {
  review: { label: "Unknown Model", meta: "Antigravity" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
assert.equal(api.importConfig(JSON.stringify(unresolvedReviewCfg)).ok, true);
assert.equal(api.crossModelReviewOk(), false);
const claudeAgentReviewCfg = JSON.parse(initialConfigJson);
claudeAgentReviewCfg.models = {
  review: { label: "Claude Sonnet 5.5", meta: "Claude Agent" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
assert.equal(api.importConfig(JSON.stringify(claudeAgentReviewCfg)).ok, true);
assert.equal(api.crossModelReviewOk(), false);
const explicitCrossCfg = JSON.parse(initialConfigJson);
explicitCrossCfg.models = {
  review: { label: "Reviewer", meta: "", providerInstanceId: "provider-a", model: "model-a" },
  code: { label: "Coder", meta: "", providerInstanceId: "provider-b", model: "model-b" },
};
assert.equal(api.importConfig(JSON.stringify(explicitCrossCfg)).ok, true);
assert.equal(api.crossModelReviewOk(), true);
const explicitSameCfg = JSON.parse(initialConfigJson);
explicitSameCfg.models = {
  review: { label: "Reviewer", meta: "", providerInstanceId: "provider-a", model: "model-a" },
  code: { label: "Coder", meta: "", providerInstanceId: "provider-a", model: "model-b" },
};
assert.equal(api.importConfig(JSON.stringify(explicitSameCfg)).ok, true);
assert.equal(api.crossModelReviewOk(), false);
assert.equal(api.importConfig(initialConfigJson).ok, true);
assert.equal(api.crossModelReviewOk(), true);

// auto mode detection mappings and injected categories for launchThread / thread.create / dispatch
assert.equal(api.getConfig().mode, "auto");
assert.equal(api.modeForText("plan the architecture"), "plan");
assert.equal(api.modeForText("explore the codebase"), "explorer");
assert.equal(api.modeForText("delegate subagent work"), "orchestrator");
assert.equal(api.modeForText("rename variable"), "fast");
const launchReview = JSON.parse(
  api.transformOutgoingWsFrame(
    JSON.stringify({
      _tag: "Request",
      id: 100,
      tag: "orchestration.launchThread",
      payload: { threadId: "t", initialMessage: { messageId: "m", text: "fix bug" } },
    }),
  ),
);
assert.ok(launchReview.payload.initialMessage.text.startsWith('<t3cm-mode-instructions mode="review" data-selected-mode="auto">\n'));
assert.ok(launchReview.payload.initialMessage.text.includes("Review the code for bugs"));
assert.ok(launchReview.payload.initialMessage.text.endsWith(`${closeTag}\n\nfix bug`));
const createOrchestrator = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame({ type: "thread.create", threadId: "t", initialMessage: { messageId: "m", text: "delegate subagent work" } }, 101),
  ),
);
assert.ok(createOrchestrator.payload.initialMessage.text.startsWith('<t3cm-mode-instructions mode="orchestrator" data-selected-mode="auto">\n'));
assert.ok(createOrchestrator.payload.initialMessage.text.includes("Task-model delegation mapping"));
assert.ok(
  createOrchestrator.payload.initialMessage.text.includes("Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)"),
);
assertNoForbiddenPromptTerms(createOrchestrator.payload.initialMessage.text, "auto orchestrator injection");
assert.ok(createOrchestrator.payload.initialMessage.text.endsWith(`${closeTag}\n\ndelegate subagent work`));
const dispatchExplorer = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame({ type: "message.dispatch", commandId: "ce", threadId: "t", messageId: "m", text: "explore the codebase" }, 102),
  ),
);
assert.ok(dispatchExplorer.payload.text.startsWith('<t3cm-mode-instructions mode="explorer" data-selected-mode="auto">\n'));
assert.ok(dispatchExplorer.payload.text.includes("Explore the codebase read-only"));
assert.ok(dispatchExplorer.payload.text.endsWith(`${closeTag}\n\nexplore the codebase`));
const launchSlash = JSON.stringify({
  _tag: "Request",
  id: 103,
  tag: "orchestration.launchThread",
  payload: { threadId: "t", initialMessage: { messageId: "m", text: "/help" } },
});
assert.equal(api.transformOutgoingWsFrame(launchSlash), launchSlash);
const launchEmpty = JSON.stringify({
  _tag: "Request",
  id: 104,
  tag: "orchestration.launchThread",
  payload: { threadId: "t", initialMessage: { messageId: "m", text: "   " } },
});
assert.equal(api.transformOutgoingWsFrame(launchEmpty), launchEmpty);
const manualLaunchCfg = JSON.parse(initialConfigJson);
manualLaunchCfg.mode = "code";
assert.equal(api.importConfig(JSON.stringify(manualLaunchCfg)).ok, true);
const manualLaunch = JSON.parse(
  api.transformOutgoingWsFrame(
    JSON.stringify({
      _tag: "Request",
      id: 105,
      tag: "orchestration.launchThread",
      payload: { threadId: "t", initialMessage: { messageId: "m", text: "fix bug" } },
    }),
  ),
);
assert.ok(manualLaunch.payload.initialMessage.text.startsWith(`${manualOpenTag}\n`));
assert.ok(!manualLaunch.payload.initialMessage.text.includes("data-selected-mode"));
assert.ok(manualLaunch.payload.initialMessage.text.includes("Implement the change directly"));
assert.equal(api.importConfig(initialConfigJson).ok, true);
assert.equal(api.getConfig().mode, "auto");

// previewInjection and bridge stats counters
api.resetBridgeStats();
const preview = api.previewInjection("fix bug");
assert.ok(preview.startsWith('<t3cm-mode-instructions mode="review" data-selected-mode="auto">\n'));
assert.ok(preview.includes("Review the code for bugs"));
assert.ok(preview.endsWith(`${closeTag}\n\nfix bug`));
assert.equal(api.getBridgeStats().injected, 0);
const directOut = api.transformOutgoingWsFrame(
  dispatchFrame({ type: "message.dispatch", commandId: "cd", threadId: "t", messageId: "m", text: "fix bug" }, 200),
);
assert.ok(JSON.parse(directOut).payload.text.startsWith('<t3cm-mode-instructions mode="review" data-selected-mode="auto">\n'));
const afterDirectInject = api.getBridgeStats();
assert.equal(afterDirectInject.injected, 1);
assert.equal(afterDirectInject.recentInjected.length, 1);
assert.equal(afterDirectInject.recentInjected[0].mode, "review");
assert.ok(afterDirectInject.recentInjected[0].length > 0);
assert.ok(afterDirectInject.lastInjectedAt > 0);
assert.equal(afterDirectInject.strippedWs, 0);
assert.equal(afterDirectInject.strippedHttp, 0);
const statsWs = new windowObj.WebSocket("ws://stats");
statsWs.send(dispatchFrame({ type: "message.dispatch", commandId: "cw", threadId: "t", messageId: "m", text: "fix bug" }, 201));
assert.equal(api.getBridgeStats().injected, 2);
const statsStripEvent = {
  data: JSON.stringify({ _tag: "Chunk", requestId: 1, values: { message: { role: "user", text: blockFor("ws stats") } } }),
};
for (const listener of statsWs.listeners.message || []) listener(statsStripEvent);
assert.equal(JSON.parse(statsStripEvent.data).values.message.text, "ws stats");
const afterWsStrip = api.getBridgeStats();
assert.equal(afterWsStrip.strippedWs, 1);
assert.ok(afterWsStrip.lastStrippedAt > 0);
const httpStripRes = await windowObj.fetch("http://x/api/orchestration/threads/stats", { method: "GET" });
assert.equal((await httpStripRes.json()).message.text, "    indented");
const afterHttpStrip = api.getBridgeStats();
assert.equal(afterHttpStrip.strippedHttp, 1);
assert.equal(afterHttpStrip.httpStripped, 1);
assert.equal(afterHttpStrip.strippedWs, 1);
assert.equal(afterHttpStrip.injected, 2);
const malformedFrame = '{"tag":"orchestration.dispatchCommand", oops}';
assert.equal(api.transformOutgoingWsFrame(malformedFrame), malformedFrame);
assert.equal(api.getBridgeStats().errors, 1);
const injectedBeforeCap = api.getBridgeStats().injected;
for (let i = 0; i < 12; i += 1) {
  api.transformOutgoingWsFrame(
    dispatchFrame({ type: "message.dispatch", commandId: `cap-${i}`, threadId: "t", messageId: "m", text: "fix bug" }, 300 + i),
  );
}
const cappedStats = api.getBridgeStats();
assert.equal(cappedStats.injected, injectedBeforeCap + 12);
assert.equal(cappedStats.recentInjected.length, 10);
assert.ok(cappedStats.recentInjected.every((entry) => entry.mode === "review" && entry.length > 0 && entry.time > 0));
api.resetBridgeStats();
const resetAgain = api.getBridgeStats();
assert.equal(resetAgain.injected, 0);
assert.equal(resetAgain.strippedWs, 0);
assert.equal(resetAgain.strippedHttp, 0);
assert.equal(resetAgain.httpStripped, 0);
assert.equal(resetAgain.errors, 0);
assert.equal(resetAgain.lastInjectedAt, null);
assert.equal(resetAgain.lastStrippedAt, null);
assert.deepEqual(plain(resetAgain.recentInjected), []);
assert.equal(resetAgain.wsInstalled, true);
assert.equal(resetAgain.httpInstalled, true);

// exportConfig/importConfig edge cases: prompts, model sanitization, invalid containers
const edgeCfg = JSON.parse(initialConfigJson);
edgeCfg.prompts = { code: 123, plan: { nested: true }, review: "Custom review prompt", unknown: "ignored" };
edgeCfg.models = {
  plan: { label: "Gemini Hydrogen", meta: "Antigravity", providerInstanceId: "custom", model: "m-1" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: 42, providerInstanceId: 7, model: "" },
  review: { label: 99, meta: "Antigravity" },
  tester: { label: "Gemini Neon", meta: "Antigravity" },
  bogus: { label: "Bogus" },
};
assert.equal(api.importConfig(JSON.stringify(edgeCfg)).ok, true);
const edgeParsed = api.getConfig();
assert.equal(edgeParsed.prompts.review, "Custom review prompt");
assert.equal(Object.prototype.hasOwnProperty.call(edgeParsed.prompts, "code"), false);
assert.equal(Object.prototype.hasOwnProperty.call(edgeParsed.prompts, "plan"), false);
assert.equal(Object.prototype.hasOwnProperty.call(edgeParsed.prompts, "unknown"), false);
assert.deepEqual(plain(edgeParsed.models.plan), {
  label: "Gemini Hydrogen",
  meta: "Antigravity",
  providerInstanceId: "custom",
  model: "m-1",
});
assert.equal(edgeParsed.models.code.label, "DeepSeek V4.1 Flash 1214");
assert.equal(edgeParsed.models.code.meta, "");
assert.equal(Object.prototype.hasOwnProperty.call(edgeParsed.models.code, "providerInstanceId"), false);
assert.equal(Object.prototype.hasOwnProperty.call(edgeParsed.models.code, "model"), false);
assert.equal(edgeParsed.models.review, null);
assert.equal(edgeParsed.models.tester.meta, "Antigravity");
assert.equal(edgeParsed.models.explorer, null);
assert.equal(edgeParsed.models.fast, null);
assert.equal(edgeParsed.models.orchestrator, null);
assert.equal(Object.prototype.hasOwnProperty.call(edgeParsed.models, "bogus"), false);
const modelsArrayCfg = JSON.parse(initialConfigJson);
modelsArrayCfg.models = ["not", "a", "map"];
assert.equal(api.importConfig(JSON.stringify(modelsArrayCfg)).ok, true);
assert.equal(api.getConfig().models.review, null);
assert.equal(api.getConfig().models.code, null);
const promptsJunkCfg = JSON.parse(initialConfigJson);
promptsJunkCfg.prompts = "junk";
assert.equal(api.importConfig(JSON.stringify(promptsJunkCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().prompts), {});
const invalidFieldsCfg = JSON.parse(initialConfigJson);
invalidFieldsCfg.mode = "nonexistent";
invalidFieldsCfg.promptFor = "nope";
invalidFieldsCfg.open = "yes";
assert.equal(api.importConfig(JSON.stringify(invalidFieldsCfg)).ok, true);
assert.equal(api.getConfig().mode, "auto");
assert.equal(api.getConfig().promptFor, "auto");
assert.equal(api.getConfig().open, false);
assert.equal(api.importConfig(initialConfigJson).ok, true);

// all locales: generic prompts, MCP-free explorer/tester, bounded prompt sizes
for (const localeId of localeIds) {
  const orchestratorPrompt = api.defaultPromptForLocale("orchestrator", localeId);
  assert.ok(orchestratorPrompt.length > 0, `orchestrator prompt missing for ${localeId}`);
  for (const modeId of ["auto", "plan", "explorer", "code", "tester", "review", "fast", "orchestrator"]) {
    const prompt = api.defaultPromptForLocale(modeId, localeId);
    assert.ok(prompt.length > 0, `${modeId} prompt missing for ${localeId}`);
    assertNoForbiddenPromptTerms(prompt, `${modeId} prompt (${localeId})`);
    if (modeId === "explorer" || modeId === "tester") {
      assert.ok(!/mcp/i.test(prompt), `${modeId} prompt should not mention MCP (${localeId})`);
    }
    assert.ok(prompt.length < 2500, `${modeId} prompt too long for ${localeId}: ${prompt.length}`);
  }
}

// keyboard shortcuts: full index mapping, out-of-range, modifiers, composing, key fallback
const shortcutBaseCfg = JSON.parse(initialConfigJson);
shortcutBaseCfg.mode = "auto";
assert.equal(api.importConfig(JSON.stringify(shortcutBaseCfg)).ok, true);
const shortcutOrder = ["auto", "plan", "explorer", "code", "tester", "review", "fast", "orchestrator"];
for (let index = 0; index < shortcutOrder.length; index += 1) {
  assert.equal(api.applyShortcutIndex(index + 1), shortcutOrder[index]);
  assert.equal(api.getConfig().mode, shortcutOrder[index]);
}
assert.equal(api.applyShortcutIndex(9), null);
assert.equal(api.applyShortcutIndex(0), null);
assert.equal(api.applyShortcutIndex(undefined), null);
assert.equal(api.getConfig().mode, "orchestrator");
const ignoredShortcutCfg = JSON.parse(initialConfigJson);
ignoredShortcutCfg.mode = "code";
assert.equal(api.importConfig(JSON.stringify(ignoredShortcutCfg)).ok, true);
let ignoredPrevented = false;
const ignoredOpts = {
  preventDefault() {
    ignoredPrevented = true;
  },
};
assert.equal(api.handleShortcutKeydown({ ...ignoredOpts, altKey: true, ctrlKey: true, code: "Digit2", key: "2" }), false);
assert.equal(api.handleShortcutKeydown({ ...ignoredOpts, altKey: true, metaKey: true, code: "Digit2", key: "2" }), false);
assert.equal(api.handleShortcutKeydown({ ...ignoredOpts, altKey: true, code: "Digit2", key: "2", keyCode: 229 }), false);
assert.equal(api.handleShortcutKeydown({ ...ignoredOpts, altKey: true, code: "Digit2", key: "2", isComposing: true }), false);
assert.equal(api.handleShortcutKeydown({ ...ignoredOpts, altKey: true, code: "Digit9", key: "9" }), false);
assert.equal(api.handleShortcutKeydown({ ...ignoredOpts, altKey: true, code: "Digit0", key: "0" }), false);
assert.equal(api.handleShortcutKeydown({ ...ignoredOpts, altKey: true, code: "KeyA", key: "a" }), false);
assert.equal(api.handleShortcutKeydown({ ...ignoredOpts, code: "Digit2", key: "2" }), false);
assert.equal(ignoredPrevented, false);
assert.equal(api.getConfig().mode, "code");
let fallbackPrevented = false;
assert.equal(
  api.handleShortcutKeydown({
    altKey: true,
    key: "2",
    preventDefault() {
      fallbackPrevented = true;
    },
  }),
  true,
);
assert.equal(fallbackPrevented, true);
assert.equal(api.getConfig().mode, "plan");
const removedShortcutCfg = JSON.parse(initialConfigJson);
removedShortcutCfg.mode = "auto";
removedShortcutCfg.removedModes = ["plan", "explorer"];
assert.equal(api.importConfig(JSON.stringify(removedShortcutCfg)).ok, true);
let removedPrevented = false;
assert.equal(
  api.handleShortcutKeydown({
    altKey: true,
    code: "Digit2",
    key: "2",
    preventDefault() {
      removedPrevented = true;
    },
  }),
  true,
);
assert.equal(removedPrevented, true);
assert.equal(api.getConfig().mode, "code");
let removedOutPrevented = false;
assert.equal(
  api.handleShortcutKeydown({
    altKey: true,
    code: "Digit7",
    key: "7",
    preventDefault() {
      removedOutPrevented = true;
    },
  }),
  false,
);
assert.equal(removedOutPrevented, false);
assert.equal(api.getConfig().mode, "code");
assert.equal(api.importConfig(initialConfigJson).ok, true);

// ---------------------------------------------------------------------------
// Phase 3+4 extended coverage
// ---------------------------------------------------------------------------

// stepLimits sanitize/import/export: integers 1..999 on active mode ids only
const stepCfg = JSON.parse(api.exportConfig());
stepCfg.models = {
  code: { label: "Primary", meta: "Prov A" },
  review: { label: "Rev", meta: "Prov B" },
};
stepCfg.stepLimits = {
  code: 7,
  plan: 1,
  tester: 999,
  auto: 3,
  review: 0,
  fast: 1000,
  explorer: -1,
  orchestrator: "5",
  bogus: 42,
};
assert.equal(api.importConfig(JSON.stringify(stepCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().stepLimits), { auto: 3, code: 7, plan: 1, tester: 999 });
assert.deepEqual(JSON.parse(api.exportConfig()).stepLimits, { auto: 3, code: 7, plan: 1, tester: 999 });
const stepEdgeCfg = JSON.parse(api.exportConfig());
stepEdgeCfg.stepLimits = { code: 1.5, plan: null, tester: true, review: [5], unknown: 5 };
assert.equal(api.importConfig(JSON.stringify(stepEdgeCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().stepLimits), {});
const stepArrayCfg = JSON.parse(api.exportConfig());
stepArrayCfg.stepLimits = ["code", 5];
assert.equal(api.importConfig(JSON.stringify(stepArrayCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().stepLimits), {});

// removed mode cleanup drops stepLimits/fallbacks for inactive ids
const removedStepCfg = JSON.parse(api.exportConfig());
removedStepCfg.removedModes = ["plan"];
removedStepCfg.stepLimits = { code: 5, plan: 9, bogus: 2 };
removedStepCfg.fallbacks = {
  code: [{ label: "CodeFallback", meta: "M" }],
  plan: [{ label: "PlanFallback", meta: "M" }],
  bogus: [{ label: "BogusFallback", meta: "M" }],
};
assert.equal(api.importConfig(JSON.stringify(removedStepCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().stepLimits), { code: 5 });
assert.deepEqual(plain(api.getConfig().fallbacks), { code: [{ label: "CodeFallback", meta: "M" }] });

// load from localStorage sanitizes stepLimits and fallbacks
const freshLimitStore = {
  "t3code:coding-modes:v2": JSON.stringify({
    stepLimits: { code: 12, review: 0, bogus: 4 },
    fallbacks: {
      code: [{ label: "FB", meta: "M" }, { label: "FB", meta: "M" }, { label: "Bad", meta: 7 }],
      auto: [{ label: "AutoFB", meta: "" }],
      bogus: [{ label: "BogusFB", meta: "" }],
    },
  }),
};
const freshLimits = loadFreshAddon(freshLimitStore);
assert.deepEqual(plain(freshLimits.api.getConfig().stepLimits), { code: 12 });
assert.deepEqual(plain(freshLimits.api.getConfig().fallbacks), {
  code: [{ label: "FB", meta: "M" }, { label: "Bad", meta: "" }],
});
assert.equal(freshLimits.api.importConfig(freshLimits.api.exportConfig()).ok, true);
const freshLimitsPersisted = JSON.parse(freshLimits.store.get("t3code:coding-modes:v2"));
assert.deepEqual(freshLimitsPersisted.stepLimits, { code: 12 });
assert.deepEqual(freshLimitsPersisted.fallbacks, {
  code: [{ label: "FB", meta: "M" }, { label: "Bad", meta: "" }],
});

// buildStepLimitLine + effective prompt (EN) and no line when unset
assert.equal(api.importConfig(initialConfigJson).ok, true);
assert.equal(api.buildStepLimitLine("code"), "");
assert.equal(api.buildStepLimitLine("bogus"), "");
assert.ok(!api.withModeInstruction("hello", "code").includes("Step limit:"));
const limitCfg = JSON.parse(api.exportConfig());
limitCfg.mode = "code";
limitCfg.stepLimits = { code: 7, review: 4 };
assert.equal(api.importConfig(JSON.stringify(limitCfg)).ok, true);
const enLimitLine = api.buildStepLimitLine("code");
assert.ok(enLimitLine.startsWith("Step limit:"));
assert.ok(enLimitLine.includes("7 steps"));
assert.ok(!enLimitLine.includes("{steps}"));
assert.equal(api.buildStepLimitLine("tester"), "");
const reviewLimitLine = api.buildStepLimitLine("review");
assert.ok(reviewLimitLine.includes("4 steps"));
const limitedCode = api.withModeInstruction("hello", "code");
const limitedBlock = limitedCode.slice(0, limitedCode.indexOf(closeTag));
assert.ok(limitedBlock.trimEnd().endsWith(`\n\n${enLimitLine}`));
assert.ok(limitedCode.endsWith(`${closeTag}\n\nhello`));
assert.ok(api.previewInjection("hello").includes(enLimitLine));

// auto mode applies the detected category step limit
const autoLimitCfg = JSON.parse(initialConfigJson);
autoLimitCfg.stepLimits = { review: 4, code: 9 };
assert.equal(api.importConfig(JSON.stringify(autoLimitCfg)).ok, true);
const autoReview = api.previewInjection("fix bug");
assert.ok(autoReview.startsWith('<t3cm-mode-instructions mode="review" data-selected-mode="auto">\n'));
assert.ok(autoReview.includes("4 steps"));
assert.ok(!autoReview.includes("9 steps"));
const autoCode = api.previewInjection("hello");
assert.ok(autoCode.startsWith('<t3cm-mode-instructions mode="code" data-selected-mode="auto">\n'));
assert.ok(autoCode.includes("9 steps"));
assert.ok(!autoCode.includes("4 steps"));
const autoWrappedReview = api.withModeInstruction("fix bug");
assert.ok(autoWrappedReview.includes("4 steps"));
assert.ok(autoWrappedReview.endsWith(`${closeTag}\n\nfix bug`));

// locale: PL localized line, other locale falls back to EN
const plLimit = loadFreshAddon(
  { "t3code:coding-modes:v2": JSON.stringify({ mode: "code", stepLimits: { code: 7 } }) },
  { lang: "pl" },
);
const plLimitLine = plLimit.api.buildStepLimitLine("code");
assert.ok(plLimitLine.startsWith("Limit kroków:"));
assert.ok(plLimitLine.includes("7 kroków"));
assert.ok(!plLimitLine.includes("{steps}"));
assert.ok(plLimit.api.previewInjection("hello").includes(plLimitLine));
const deLimit = loadFreshAddon(
  { "t3code:coding-modes:v2": JSON.stringify({ mode: "code", stepLimits: { code: 5 } }) },
  { lang: "de" },
);
const deLimitLine = deLimit.api.buildStepLimitLine("code");
assert.ok(deLimitLine.startsWith("Step limit:"));
assert.ok(deLimitLine.includes("5 steps"));

// fallbacks sanitize/export/import round-trip
const fallbackCfg = JSON.parse(initialConfigJson);
fallbackCfg.models = { code: { label: "Primary", meta: "Prov A" }, review: null };
fallbackCfg.fallbacks = {
  code: [
    { label: "Primary", meta: "Prov A" },
    { label: 123, meta: "x" },
    { meta: "nometa" },
    null,
    "string",
    { label: "   ", meta: "x" },
    { label: "F1", meta: "M1" },
    { label: "F1", meta: " M1 " },
    { label: "F2", meta: "M2" },
    { label: "F3", meta: "M3" },
    { label: "F4", meta: "M4" },
    { label: "F5", meta: "M5" },
    { label: "F6", meta: "M6" },
    { label: "F7", meta: "M7" },
  ],
  review: [
    { label: "R1", meta: 42 },
    { label: "R2", meta: "  X  " },
    { label: "  R3  ", meta: "Y" },
  ],
  tester: [{ label: "L".repeat(150), meta: "M".repeat(150) }],
  auto: [{ label: "AutoFallback", meta: "" }],
  bogus: [{ label: "BogusFallback", meta: "" }],
  fast: "not-an-array",
  orchestrator: { label: "NotAList", meta: "" },
};
assert.equal(api.importConfig(JSON.stringify(fallbackCfg)).ok, true);
const sanitizedFallbacks = plain(api.getConfig().fallbacks);
assert.deepEqual(sanitizedFallbacks.code, [
  { label: "F1", meta: "M1" },
  { label: "F2", meta: "M2" },
  { label: "F3", meta: "M3" },
  { label: "F4", meta: "M4" },
  { label: "F5", meta: "M5" },
]);
assert.deepEqual(sanitizedFallbacks.review, [
  { label: "R1", meta: "" },
  { label: "R2", meta: "X" },
  { label: "R3", meta: "Y" },
]);
assert.equal(sanitizedFallbacks.tester.length, 1);
assert.equal(sanitizedFallbacks.tester[0].label.length, 120);
assert.equal(sanitizedFallbacks.tester[0].meta.length, 120);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedFallbacks, "auto"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedFallbacks, "bogus"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedFallbacks, "fast"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedFallbacks, "orchestrator"), false);
assert.deepEqual(JSON.parse(api.exportConfig()).fallbacks, sanitizedFallbacks);
const exportedFallbacks = api.exportConfig();
assert.equal(api.importConfig(exportedFallbacks).ok, true);
assert.deepEqual(plain(api.getConfig().fallbacks), sanitizedFallbacks);
const fallbacksArrayCfg = JSON.parse(initialConfigJson);
fallbacksArrayCfg.fallbacks = [{ label: "X", meta: "" }];
assert.equal(api.importConfig(JSON.stringify(fallbacksArrayCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().fallbacks), {});

// modelAvailable: empty cache is optimistic, then exact/normalized label+meta matching
assert.equal(api.getModels().length, 0);
assert.equal(api.modelAvailable({ label: "Gemini Neon", meta: "Antigravity" }), true);
assert.equal(api.modelAvailable({ label: "Never Cached", meta: "" }), true);
assert.equal(api.modelAvailable({ label: "   ", meta: "" }), false);
assert.equal(api.modelAvailable({ label: 123 }), false);
assert.equal(api.modelAvailable(null), false);
assert.equal(api.modelAvailable(undefined), false);
assert.equal(api.modelAvailable({}), false);
assert.equal(api.modelAvailable({ meta: "Antigravity" }), false);
assert.equal(api.modelAvailable("Gemini Neon"), false);
const modelCacheApi = loadFreshAddon({
  "t3code:coding-modes:models:v1": JSON.stringify([
    { label: "Gemini Neon", meta: "Antigravity" },
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
    { label: "Solo", meta: "" },
  ]),
}).api;
assert.equal(modelCacheApi.getModels().length, 3);
assert.equal(modelCacheApi.modelAvailable({ label: "Gemini Neon", meta: "Antigravity" }), true);
assert.equal(modelCacheApi.modelAvailable({ label: "Gemini Neon", meta: " Antigravity " }), true);
assert.equal(modelCacheApi.modelAvailable({ label: "Gemini Neon", meta: "OpenCode Go" }), false);
assert.equal(modelCacheApi.modelAvailable({ label: "Gemini Neon", meta: "" }), true);
assert.equal(modelCacheApi.modelAvailable({ label: "Gemini Neon" }), true);
assert.equal(modelCacheApi.modelAvailable({ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" }), true);
assert.equal(modelCacheApi.modelAvailable({ label: "DeepSeek V4.1 Flash 1214", meta: "DeepSeek" }), false);
assert.equal(modelCacheApi.modelAvailable({ label: "Solo", meta: "" }), true);
assert.equal(modelCacheApi.modelAvailable({ label: "Solo", meta: "Extra" }), false);
assert.equal(modelCacheApi.modelAvailable({ label: "Missing", meta: "" }), false);
assert.equal(modelCacheApi.modelAvailable({ label: 42, meta: "" }), false);
assert.equal(modelCacheApi.modelAvailable(null), false);

// selectModelWithFallback: primary success, empty chain, and cache-driven rotation
api.resetBridgeStats();
const selectCfg = JSON.parse(initialConfigJson);
selectCfg.mode = "code";
selectCfg.models = { code: { label: "Primary", meta: "A" } };
assert.equal(api.importConfig(JSON.stringify(selectCfg)).ok, true);
assert.equal(await api.selectModelWithFallback("code", { quiet: true }), true);
assert.deepEqual(plain(api.getConfig().models.code), { label: "Primary", meta: "A" });
assert.equal(api.getBridgeStats().failovers, 0);
assert.deepEqual(plain(api.getBridgeStats().recentFailovers), []);
assert.equal(await api.selectModelWithFallback("tester", { quiet: true }), false);
assert.equal(await api.selectModelWithFallback("unknown", { quiet: true }), false);
assert.equal(api.getBridgeStats().failovers, 0);

const selectionFallbackCtx = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    models: { code: { label: "Primary", meta: "A" } },
    fallbacks: { code: [{ label: "F1", meta: "B" }, { label: "F2", meta: "C" }] },
  }),
  "t3code:coding-modes:models:v1": JSON.stringify([
    { label: "F1", meta: "B" },
    { label: "F2", meta: "C" },
  ]),
});
assert.equal(await selectionFallbackCtx.api.selectModelWithFallback("code", { quiet: true }), true);
assert.deepEqual(plain(selectionFallbackCtx.api.getConfig().models.code), { label: "F1", meta: "B" });
assert.deepEqual(plain(selectionFallbackCtx.api.getConfig().fallbacks.code), [
  { label: "Primary", meta: "A" },
  { label: "F2", meta: "C" },
]);
const selectionFallbackStats = selectionFallbackCtx.api.getBridgeStats();
assert.equal(selectionFallbackStats.failovers, 1);
assert.equal(selectionFallbackStats.recentFailovers.length, 1);
assert.equal(selectionFallbackStats.recentFailovers[0].from, "Primary");
assert.equal(selectionFallbackStats.recentFailovers[0].to, "F1");
assert.equal(selectionFallbackStats.recentFailovers[0].reason, "selection-fallback");
assert.equal(selectionFallbackStats.recentFailovers[0].category, "code");
assert.ok(selectionFallbackStats.recentFailovers[0].time > 0);

const noAvailableCtx = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    models: { code: { label: "Primary", meta: "A" } },
    fallbacks: { code: [{ label: "F1", meta: "B" }] },
  }),
  "t3code:coding-modes:models:v1": JSON.stringify([{ label: "Other", meta: "Z" }]),
});
assert.equal(await noAvailableCtx.api.selectModelWithFallback("code", { quiet: true }), false);
assert.deepEqual(plain(noAvailableCtx.api.getConfig().models.code), { label: "Primary", meta: "A" });
assert.equal(noAvailableCtx.api.getBridgeStats().failovers, 0);

// detectRunFailure: negative and non-object inputs
assert.equal(api.detectRunFailure(null), null);
assert.equal(api.detectRunFailure(undefined), null);
assert.equal(api.detectRunFailure(42), null);
assert.equal(api.detectRunFailure("{}"), null);
assert.equal(api.detectRunFailure("not json"), null);
assert.equal(api.detectRunFailure('{"error":'), null);
assert.equal(api.detectRunFailure(JSON.stringify({ type: "status", status: "ok", message: "error handling note" })), null);
assert.equal(api.detectRunFailure(JSON.stringify({ type: "run.updated", status: "completed", runId: "ok-1" })), null);

// detectRunFailure: positive frame shapes
assert.deepEqual(
  plain(api.detectRunFailure(JSON.stringify({ type: "run.updated", status: "failed", id: "run-1", modelSelection: { provider: "x" } }))),
  { runId: "run-1", reason: "failed", failureClass: "", message: "" },
);
assert.deepEqual(
  plain(api.detectRunFailure(JSON.stringify({ type: "run.updated", status: "FAILED", run_id: "snake-1", model_selection: {} }))),
  { runId: "snake-1", reason: "failed", failureClass: "", message: "" },
);
assert.deepEqual(
  plain(api.detectRunFailure(JSON.stringify({ type: "run.updated", status: "failed", turnId: "turn-9", class: "ProviderError", message: "boom" }))),
  { runId: "turn-9", reason: "ProviderError", failureClass: "ProviderError", message: "boom" },
);
assert.deepEqual(
  plain(
    api.detectRunFailure(
      JSON.stringify({
        type: "turn-item.updated",
        runId: "r-2",
        item: { type: "error", failure: { class: "RateLimit", message: "too many" } },
      }),
    ),
  ),
  { runId: null, reason: "RateLimit", failureClass: "RateLimit", message: "too many" },
);
assert.deepEqual(
  plain(
    api.detectRunFailure(
      JSON.stringify({
        type: "provider_error",
        status: "failed",
        runId: "r-3",
        failure: { type: "Auth", detail: "bad credentials" },
      }),
    ),
  ),
  { runId: "r-3", reason: "Auth", failureClass: "Auth", message: "bad credentials" },
);
assert.deepEqual(
  plain(api.detectRunFailure(JSON.stringify({ type: "provider_error", status: "failed" }))),
  { runId: null, reason: "provider_error", failureClass: "", message: "" },
);
assert.deepEqual(
  plain(api.detectRunFailure(JSON.stringify({ type: "something", failure: { class: "NetworkError", message: "reset" } }))),
  { runId: null, reason: "NetworkError", failureClass: "NetworkError", message: "reset" },
);
assert.deepEqual(
  plain(api.detectRunFailure(JSON.stringify({ type: "x", failure: { name: "Err", detail: { message: "deep detail" } } }))),
  { runId: null, reason: "Err", failureClass: "Err", message: "deep detail" },
);

// detectRunFailure: cancelled/interrupted subtrees ignored
assert.equal(
  api.detectRunFailure(JSON.stringify({ type: "run.updated", status: "cancelled", runId: "r", failure: { class: "X", message: "y" } })),
  null,
);
assert.equal(
  api.detectRunFailure(JSON.stringify({ type: "run.updated", status: "canceled", runId: "r", failure: { class: "X", message: "y" } })),
  null,
);
assert.equal(
  api.detectRunFailure(JSON.stringify({ type: "run.updated", status: "interrupted", runId: "r", failure: { class: "X", message: "y" } })),
  null,
);
assert.equal(
  api.detectRunFailure(
    JSON.stringify({
      type: "event",
      data: {
        status: "interrupted",
        failure: { class: "A", message: "b" },
        nested: { type: "error", failure: { class: "A", message: "b" } },
      },
    }),
  ),
  null,
);
assert.equal(
  api.detectRunFailure(
    JSON.stringify({
      type: "wrapper",
      child: { type: "tool.cancelled", failure: { class: "A", message: "b" } },
      ok: { type: "done" },
    }),
  ),
  null,
);
assert.equal(
  api.detectRunFailure(
    JSON.stringify({ cancelled: true, type: "run.updated", status: "failed", failure: { class: "A", message: "b" } }),
  ),
  null,
);
assert.deepEqual(
  plain(
    api.detectRunFailure(
      JSON.stringify({
        children: [
          { type: "tool.cancelled", failure: { class: "A", message: "b" } },
          { type: "run.updated", status: "failed", runId: "sib-1", modelSelection: {} },
        ],
      }),
    ),
  ),
  { runId: "sib-1", reason: "failed", failureClass: "", message: "" },
);

// detectRunFailure: secret masking and length truncation
const combinedSecretResult = api.detectRunFailure(
  JSON.stringify({
    type: "error",
    runId: "secret-1",
    failure: {
      class: "Boom",
      message:
        "secret_key=abc123 private_key: 'xyz-key' credentials=user:pass cookies: session=abc password=hunter2 token=123 api_key=key9 end",
    },
  }),
);
assert.equal(
  combinedSecretResult.message,
  "secret_key=*** private_key: *** credentials=*** cookies: *** password=*** token=*** api_key=*** end",
);
assert.ok(!combinedSecretResult.message.includes("abc123"));
assert.ok(!combinedSecretResult.message.includes("hunter2"));
assert.ok(!combinedSecretResult.message.includes("xyz-key"));
const bearerResult = api.detectRunFailure(
  JSON.stringify({
    type: "error",
    runId: "secret-2",
    failure: { class: "Boom", message: "Authorization: Bearer sk-abc123" },
  }),
);
assert.equal(bearerResult.message, "Authorization: ***");
assert.ok(!bearerResult.message.includes("sk-abc123"));
assert.equal(
  api.detectRunFailure(
    JSON.stringify({ type: "error", failure: { class: "Boom", message: "Authorization: Basic dXNlcjpwYXNz" } }),
  ).message,
  "Authorization: ***",
);
assert.equal(
  api.detectRunFailure(
    JSON.stringify({ type: "error", failure: { class: "Boom", message: "Authorization: Token tok123" } }),
  ).message,
  "Authorization: ***",
);
const classSecretResult = api.detectRunFailure(
  JSON.stringify({ type: "something", failure: { class: "AuthError token=abc123", message: "x" } }),
);
assert.equal(classSecretResult.failureClass, "AuthError token=***");
assert.equal(classSecretResult.reason, "AuthError token=***");
const whitespaceResult = api.detectRunFailure(
  JSON.stringify({ type: "error", failure: { class: "X", message: "  line1\n\n  line2  " } }),
);
assert.equal(whitespaceResult.message, "line1 line2");
const longFailure = api.detectRunFailure(
  JSON.stringify({ type: "error", runId: "long-1", failure: { class: "C".repeat(300), message: "A".repeat(300) } }),
);
assert.equal(longFailure.message.length, 160);
assert.ok(longFailure.message.endsWith("..."));
assert.equal(longFailure.failureClass.length, 120);
assert.ok(longFailure.failureClass.endsWith("..."));
assert.equal(longFailure.reason.length, 120);
const longRunFailure = api.detectRunFailure(
  JSON.stringify({ type: "run.updated", status: "failed", runId: "long-2", class: "D".repeat(300), message: "E".repeat(300) }),
);
assert.equal(longRunFailure.reason.length, 120);
assert.ok(longRunFailure.reason.endsWith("..."));
assert.equal(longRunFailure.message.length, 160);

// handleIncomingFrameForFailover: rotation, runId dedupe, 5s cooldown, reset
api.resetBridgeStats();
const failoverCfg = JSON.parse(initialConfigJson);
failoverCfg.mode = "code";
failoverCfg.models = { code: { label: "Primary", meta: "A" } };
failoverCfg.fallbacks = { code: [{ label: "F1", meta: "B" }, { label: "F2", meta: "C" }] };
assert.equal(api.importConfig(JSON.stringify(failoverCfg)).ok, true);
const failFrame = JSON.stringify({
  type: "run.updated",
  status: "failed",
  runId: "run-dedupe",
  modelSelection: { provider: "x" },
});
const fetchCallsBeforeFailover = mock.calls.length;
assert.equal(api.handleIncomingFrameForFailover(failFrame), true);
assert.equal(mock.calls.length, fetchCallsBeforeFailover);
assert.deepEqual(plain(api.getConfig().models.code), { label: "F1", meta: "B" });
assert.deepEqual(plain(api.getConfig().fallbacks.code), [
  { label: "F2", meta: "C" },
  { label: "Primary", meta: "A" },
]);
const afterFailoverStats = api.getBridgeStats();
assert.equal(afterFailoverStats.failovers, 1);
assert.equal(afterFailoverStats.recentFailovers.length, 1);
assert.equal(afterFailoverStats.recentFailovers[0].from, "Primary");
assert.equal(afterFailoverStats.recentFailovers[0].to, "F1");
assert.equal(afterFailoverStats.recentFailovers[0].reason, "failed");
assert.equal(afterFailoverStats.recentFailovers[0].category, "code");
assert.ok(afterFailoverStats.recentFailovers[0].time > 0);
assert.equal(api.handleIncomingFrameForFailover(failFrame), false);
assert.equal(api.getBridgeStats().failovers, 1);
assert.deepEqual(plain(api.getConfig().models.code), { label: "F1", meta: "B" });
assert.equal(
  api.handleIncomingFrameForFailover(
    JSON.stringify({ type: "run.updated", status: "failed", runId: "run-other", modelSelection: {} }),
  ),
  false,
);
assert.equal(api.getBridgeStats().failovers, 1);
assert.deepEqual(plain(api.getConfig().models.code), { label: "F1", meta: "B" });
api.resetBridgeStats();
assert.equal(api.handleIncomingFrameForFailover(failFrame), true);
assert.deepEqual(plain(api.getConfig().models.code), { label: "F2", meta: "C" });
assert.deepEqual(plain(api.getConfig().fallbacks.code), [
  { label: "Primary", meta: "A" },
  { label: "F1", meta: "B" },
]);
assert.equal(api.getBridgeStats().failovers, 1);

// no fallbacks / missing primary / non-failure frames do not rotate
api.resetBridgeStats();
const noFallbackCfg = JSON.parse(initialConfigJson);
noFallbackCfg.mode = "code";
noFallbackCfg.models = { code: { label: "Solo", meta: "" } };
assert.equal(api.importConfig(JSON.stringify(noFallbackCfg)).ok, true);
assert.equal(
  api.handleIncomingFrameForFailover(
    JSON.stringify({ type: "run.updated", status: "failed", runId: "run-nofb", modelSelection: {} }),
  ),
  false,
);
assert.equal(api.getBridgeStats().failovers, 0);
assert.deepEqual(plain(api.getConfig().models.code), { label: "Solo", meta: "" });
const noPrimaryCfg = JSON.parse(initialConfigJson);
noPrimaryCfg.mode = "code";
noPrimaryCfg.models = {};
noPrimaryCfg.fallbacks = { code: [{ label: "F1", meta: "" }] };
assert.equal(api.importConfig(JSON.stringify(noPrimaryCfg)).ok, true);
assert.equal(
  api.handleIncomingFrameForFailover(
    JSON.stringify({ type: "run.updated", status: "failed", runId: "run-nop", modelSelection: {} }),
  ),
  false,
);
assert.equal(api.handleIncomingFrameForFailover(JSON.stringify({ type: "status", status: "complete" })), false);

// failoverNextModel: category resolution, sanitized reason, invalid category
api.resetBridgeStats();
const directCfg = JSON.parse(initialConfigJson);
directCfg.mode = "code";
directCfg.models = { code: { label: "Primary", meta: "A" } };
directCfg.fallbacks = { code: [{ label: "F1", meta: "B" }, { label: "F2", meta: "C" }] };
assert.equal(api.importConfig(JSON.stringify(directCfg)).ok, true);
assert.deepEqual(plain(api.failoverNextModel({ reason: "manual reason token=secret123" })), {
  from: "Primary",
  to: "F1",
  reason: "manual reason token=***",
});
const directResult2 = api.failoverNextModel("auto", "manual-two");
assert.equal(directResult2.from, "F1");
assert.equal(directResult2.to, "F2");
const directResult3 = api.failoverNextModel("code");
assert.equal(directResult3.from, "F2");
assert.equal(directResult3.to, "Primary");
assert.equal(directResult3.reason, "manual-failover");
assert.equal(api.failoverNextModel("unknown", "x"), null);

// bridgeStats: failovers/recentFailovers capped at 10, deep copied, reset clears
api.resetBridgeStats();
const capCfg = JSON.parse(initialConfigJson);
capCfg.mode = "code";
capCfg.models = { code: { label: "P", meta: "" } };
capCfg.fallbacks = { code: [{ label: "F1", meta: "" }] };
assert.equal(api.importConfig(JSON.stringify(capCfg)).ok, true);
for (let i = 0; i < 12; i += 1) {
  assert.ok(api.failoverNextModel("code", `cap-${i}`));
}
const cappedFailovers = api.getBridgeStats();
assert.equal(cappedFailovers.failovers, 12);
assert.equal(cappedFailovers.recentFailovers.length, 10);
assert.equal(cappedFailovers.recentFailovers[0].reason, "cap-2");
assert.equal(cappedFailovers.recentFailovers[9].reason, "cap-11");
assert.ok(cappedFailovers.recentFailovers.every((entry) => typeof entry.time === "number" && entry.time > 0));
cappedFailovers.recentFailovers[0].reason = "mutated";
cappedFailovers.recentFailovers.push({ bad: true });
const afterMutationStats = api.getBridgeStats();
assert.equal(afterMutationStats.recentFailovers.length, 10);
assert.equal(afterMutationStats.recentFailovers[0].reason, "cap-2");
api.resetBridgeStats();
const resetFailoverStats = api.getBridgeStats();
assert.equal(resetFailoverStats.failovers, 0);
assert.deepEqual(plain(resetFailoverStats.recentFailovers), []);
assert.equal(resetFailoverStats.injected, 0);

// previewInjection/withModeInstruction never increment failover or injection counters
assert.equal(api.importConfig(initialConfigJson).ok, true);
api.resetBridgeStats();
api.previewInjection("fix bug");
api.withModeInstruction("fix bug");
const previewStats = api.getBridgeStats();
assert.equal(previewStats.failovers, 0);
assert.equal(previewStats.injected, 0);
assert.deepEqual(plain(previewStats.recentFailovers), []);

// compareVersions / getAddonVersion / VERSION file consistency
assert.equal(api.addonVersion, "0.3.0");
assert.equal(api.getAddonVersion(), "0.3.0");
const versionFile = fs.readFileSync(path.join(here, "..", "VERSION"), "utf8").trim();
assert.equal(versionFile, api.addonVersion);
assert.equal(versionFile, api.getAddonVersion());
assert.equal(api.compareVersions("0.3.0", "0.3.0"), 0);
assert.equal(api.compareVersions("v0.3.0", "0.3.0"), 0);
assert.equal(api.compareVersions("0.3", "0.3.0"), 0);
assert.equal(api.compareVersions("0.3.1", "0.3.0"), 1);
assert.equal(api.compareVersions("0.3.0", "0.3.1"), -1);
assert.equal(api.compareVersions("1.0.0", "0.9.9"), 1);
assert.equal(api.compareVersions("0.10.0", "0.9.0"), 1);
assert.equal(api.compareVersions("", "0.0.1"), -1);
assert.equal(api.compareVersions("0.3.0-beta", "0.3.0"), 0);
assert.equal(api.compareVersions(undefined, "0.0.0"), 0);

assert.equal(api.importConfig(initialConfigJson).ok, true);
api.resetBridgeStats();

// ---------------------------------------------------------------------------
// Review-fix coverage: detectRunFailure filters/inheritance, auto failover
// category tracking, empty-composer auto preservation, step pluralization
// ---------------------------------------------------------------------------

// detectRunFailure: tool/command/childThread/subagent/background subtrees skipped
const skippedSubtreeFrames = [
  { type: "tool.call", status: "failed", runId: "t-1", failure: { class: "X", message: "y" } },
  { type: "event", data: { id: "tool-9", status: "failed", runId: "t-2", modelSelection: {} } },
  { type: "event", kind: "tool", data: { type: "error", failure: { class: "X", message: "y" } } },
  { type: "command_execution", status: "failed", runId: "c-1", failure: { class: "X", message: "y" } },
  { type: "event", data: { id: "command-2", status: "failed", runId: "c-2", modelSelection: {} } },
  { type: "childThread.updated", status: "failed", runId: "ct-1", failure: { class: "X", message: "y" } },
  { type: "child_thread.event", status: "failed", runId: "ct-2", failure: { class: "X", message: "y" } },
  { type: "subagent.task", status: "failed", runId: "sa-1", failure: { class: "X", message: "y" } },
  { type: "event", kind: "subagent", data: { type: "error", failure: { class: "X", message: "y" } } },
  { type: "background.job", status: "failed", runId: "bg-1", failure: { class: "X", message: "y" } },
  {
    type: "event",
    data: { type: "tool.call", status: "failed", runId: "nested-1", failure: { class: "X", message: "y" } },
  },
  {
    children: [
      { type: "command_execution", status: "failed", runId: "arr-cmd", modelSelection: {} },
      { type: "background.job", status: "failed", runId: "arr-bg", failure: { class: "X", message: "y" } },
    ],
  },
];
for (const frame of skippedSubtreeFrames) {
  assert.equal(api.detectRunFailure(JSON.stringify(frame)), null, `skipped subtree: ${JSON.stringify(frame)}`);
}

// detectRunFailure: snapshot/bounded/history replay frames skipped unless the node itself is explicit error/provider_error
const replayMarkerFrames = [
  { type: "snapshot", runId: "old-1", status: "failed", modelSelection: {} },
  { type: "bounded.frame", data: { type: "run.updated", status: "failed", runId: "old-2", modelSelection: {} } },
  { kind: "history", type: "event", child: { type: "error", failure: { class: "X", message: "y" } } },
  { kind: "snapshot", type: "run.updated", status: "failed", runId: "old-3", modelSelection: {} },
  { type: "snapshot", items: [{ type: "error", failure: { class: "X", message: "y" } }] },
  { type: "history.replay", child: { type: "provider_error", status: "failed", runId: "old-4" } },
];
for (const frame of replayMarkerFrames) {
  assert.equal(api.detectRunFailure(JSON.stringify(frame)), null, `replay marker: ${JSON.stringify(frame)}`);
}
// explicit live error node with replay kind is still detected at its own node
assert.deepEqual(
  plain(
    api.detectRunFailure(
      JSON.stringify({ type: "error", kind: "snapshot", runId: "snap-err", failure: { class: "Boom", message: "live" } }),
    ),
  ),
  { runId: "snap-err", reason: "Boom", failureClass: "Boom", message: "live" },
);
assert.deepEqual(
  plain(api.detectRunFailure(JSON.stringify({ type: "provider_error", kind: "history", status: "failed", runId: "snap-pe" }))),
  { runId: "snap-pe", reason: "failed", failureClass: "", message: "" },
);
// skipped sibling does not abort scan: real failed run after a tool child is still found
assert.deepEqual(
  plain(
    api.detectRunFailure(
      JSON.stringify({
        children: [
          { type: "tool.call", status: "failed", runId: "tool-x", failure: { class: "X", message: "y" } },
          { type: "run.updated", status: "failed", runId: "real-1", modelSelection: {} },
        ],
      }),
    ),
  ),
  { runId: "real-1", reason: "failed", failureClass: "", message: "" },
);

// detectRunFailure inheritRunId: off by default, on propagates nearest ancestor runId/turnId
const nestedInheritFrame = JSON.stringify({
  type: "turn-item.updated",
  runId: "r-2",
  item: { type: "error", failure: { class: "RateLimit", message: "too many" } },
});
assert.deepEqual(
  plain(api.detectRunFailure(nestedInheritFrame)),
  { runId: null, reason: "RateLimit", failureClass: "RateLimit", message: "too many" },
);
assert.deepEqual(
  plain(api.detectRunFailure(nestedInheritFrame, { inheritRunId: true })),
  { runId: "r-2", reason: "RateLimit", failureClass: "RateLimit", message: "too many" },
);
const deeperInheritFrame = JSON.stringify({
  type: "event",
  turnId: "turn-5",
  data: { type: "wrapper", item: { type: "error", failure: { class: "Boom", message: "deep" } } },
});
assert.deepEqual(
  plain(api.detectRunFailure(deeperInheritFrame)),
  { runId: null, reason: "Boom", failureClass: "Boom", message: "deep" },
);
assert.deepEqual(
  plain(api.detectRunFailure(deeperInheritFrame, { inheritRunId: true })),
  { runId: "turn-5", reason: "Boom", failureClass: "Boom", message: "deep" },
);
const nearestInheritFrame = JSON.stringify({
  type: "event",
  runId: "r-9",
  data: { turnId: "turn-7", item: { type: "error", failure: { class: "Boom", message: "near" } } },
});
assert.deepEqual(
  plain(api.detectRunFailure(nearestInheritFrame, { inheritRunId: true })),
  { runId: "turn-7", reason: "Boom", failureClass: "Boom", message: "near" },
);
// explicit node runId/turnId wins over ancestor inheritance; top-level runId unaffected
assert.deepEqual(
  plain(
    api.detectRunFailure(
      JSON.stringify({
        type: "event",
        runId: "ancestor-1",
        data: { type: "error", runId: "own-1", failure: { class: "Boom", message: "x" } },
      }),
      { inheritRunId: true },
    ),
  ),
  { runId: "own-1", reason: "Boom", failureClass: "Boom", message: "x" },
);
assert.deepEqual(
  plain(
    api.detectRunFailure(
      JSON.stringify({ type: "provider_error", status: "failed", runId: "r-3", failure: { type: "Auth", detail: "bad credentials" } }),
      { inheritRunId: true },
    ),
  ),
  { runId: "r-3", reason: "Auth", failureClass: "Auth", message: "bad credentials" },
);
assert.deepEqual(
  plain(
    api.detectRunFailure(JSON.stringify({ type: "run.updated", status: "failed", modelSelection: {} }), { inheritRunId: true }),
  ),
  { runId: null, reason: "failed", failureClass: "", message: "" },
);
// skipped subtrees still prune when inheritRunId is enabled
assert.equal(
  api.detectRunFailure(
    JSON.stringify({
      type: "event",
      runId: "r-skip",
      data: { type: "tool.call", item: { type: "error", failure: { class: "X", message: "y" } } },
    }),
    { inheritRunId: true },
  ),
  null,
);
assert.equal(
  api.detectRunFailure(
    JSON.stringify({
      type: "snapshot",
      runId: "r-snap",
      data: { type: "error", failure: { class: "X", message: "y" } },
    }),
    { inheritRunId: true },
  ),
  null,
);

// handleIncomingFrameForFailover integrates inheritRunId: nested wrapper error inherits runId and dedupes
api.resetBridgeStats();
const nestedFailoverCfg = JSON.parse(initialConfigJson);
nestedFailoverCfg.mode = "code";
nestedFailoverCfg.models = { code: { label: "Primary", meta: "A" } };
nestedFailoverCfg.fallbacks = { code: [{ label: "F1", meta: "B" }, { label: "F2", meta: "C" }] };
assert.equal(api.importConfig(JSON.stringify(nestedFailoverCfg)).ok, true);
const nestedFailFrame = JSON.stringify({
  type: "turn-item.updated",
  runId: "nested-run-1",
  item: { type: "error", failure: { class: "RateLimit", message: "too many" } },
});
assert.equal(api.handleIncomingFrameForFailover(nestedFailFrame), true);
assert.deepEqual(plain(api.getConfig().models.code), { label: "F1", meta: "B" });
assert.equal(api.getBridgeStats().recentFailovers[0].reason, "RateLimit");
assert.equal(api.handleIncomingFrameForFailover(nestedFailFrame), false);
assert.equal(api.getBridgeStats().failovers, 1);
assert.equal(api.importConfig(initialConfigJson).ok, true);
api.resetBridgeStats();

// Auto failover category tracking: lastSentAutoCategory drives which category rotates
const autoCategoryCfg = JSON.parse(initialConfigJson);
autoCategoryCfg.mode = "auto";
autoCategoryCfg.models = {
  review: { label: "RPrimary", meta: "A" },
  code: { label: "CPrimary", meta: "B" },
};
autoCategoryCfg.fallbacks = {
  review: [{ label: "RF1", meta: "C" }, { label: "RF2", meta: "D" }],
  code: [{ label: "CF1", meta: "E" }],
};
assert.equal(api.importConfig(JSON.stringify(autoCategoryCfg)).ok, true);
const reviewDispatch = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame(
      { type: "message.dispatch", commandId: "ac1", threadId: "t", messageId: "m", text: "review this bug", attachments: [] },
      201,
    ),
  ),
);
assert.ok(reviewDispatch.payload.text.startsWith('<t3cm-mode-instructions mode="review" data-selected-mode="auto">\n'));
api.resetBridgeStats();
assert.equal(
  api.handleIncomingFrameForFailover(
    JSON.stringify({ type: "run.updated", status: "failed", runId: "auto-f1", modelSelection: {} }),
  ),
  true,
);
assert.deepEqual(plain(api.getConfig().models.review), { label: "RF1", meta: "C" });
assert.deepEqual(plain(api.getConfig().fallbacks.review), [
  { label: "RF2", meta: "D" },
  { label: "RPrimary", meta: "A" },
]);
assert.deepEqual(plain(api.getConfig().models.code), { label: "CPrimary", meta: "B" });
const autoReviewFailover = api.getBridgeStats().recentFailovers;
assert.equal(autoReviewFailover.length, 1);
assert.equal(autoReviewFailover[0].category, "review");
assert.equal(autoReviewFailover[0].from, "RPrimary");
assert.equal(autoReviewFailover[0].to, "RF1");
assert.equal(autoReviewFailover[0].reason, "failed");
// Switching the outgoing auto text updates the tracked category for the next failover
const codeLaunch = JSON.parse(
  api.transformOutgoingWsFrame(
    JSON.stringify({
      _tag: "Request",
      id: 202,
      tag: "orchestration.launchThread",
      payload: { threadId: "t2", initialMessage: { messageId: "m2", text: "hello" } },
    }),
  ),
);
assert.ok(codeLaunch.payload.initialMessage.text.startsWith('<t3cm-mode-instructions mode="code" data-selected-mode="auto">\n'));
api.resetBridgeStats();
assert.equal(
  api.handleIncomingFrameForFailover(
    JSON.stringify({ type: "run.updated", status: "failed", runId: "auto-f2", modelSelection: {} }),
  ),
  true,
);
assert.deepEqual(plain(api.getConfig().models.code), { label: "CF1", meta: "E" });
assert.deepEqual(plain(api.getConfig().fallbacks.code), [
  { label: "CPrimary", meta: "B" },
]);
assert.deepEqual(plain(api.getConfig().models.review), { label: "RF1", meta: "C" });
const autoCodeFailover = api.getBridgeStats().recentFailovers;
assert.equal(autoCodeFailover.length, 1);
assert.equal(autoCodeFailover[0].category, "code");
assert.equal(autoCodeFailover[0].from, "CPrimary");
assert.equal(autoCodeFailover[0].to, "CF1");
assert.equal(api.importConfig(initialConfigJson).ok, true);
api.resetBridgeStats();

// Empty composer in auto mode preserves detectedCategory (importConfig + applyMode)
function loadFreshAddonWithComposer(initialStore, editorText) {
  const freshStore = new Map(Object.entries(initialStore));
  const editor = { innerText: "", textContent: editorText };
  const freshWindow = {
    WebSocket: FakeNativeWebSocket,
    addEventListener() {},
    removeEventListener() {},
    getSelection() {
      return null;
    },
    matchMedia() {
      return { matches: false };
    },
    fetch() {
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  };
  const freshDocument = {
    readyState: "loading",
    documentElement: { lang: "en", classList: { toggle() {} } },
    addEventListener() {},
    removeEventListener() {},
    querySelector(selector) {
      return selector === '[data-testid="composer-editor"]' ? editor : null;
    },
    cookie: "",
  };
  const freshCtx = {
    window: freshWindow,
    document: freshDocument,
    localStorage: {
      getItem(key) {
        return freshStore.has(key) ? freshStore.get(key) : null;
      },
      setItem(key, value) {
        freshStore.set(key, String(value));
      },
      removeItem(key) {
        freshStore.delete(key);
      },
    },
    navigator: { language: "en" },
    Response,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  freshCtx.globalThis = freshCtx;
  vm.createContext(freshCtx);
  vm.runInContext(addonCode, freshCtx);
  return { api: freshWindow.__t3CodingModes, store: freshStore, editor };
}
const autoEmpty = loadFreshAddonWithComposer(
  {
    "t3code:coding-modes:v2": JSON.stringify({
      mode: "auto",
      models: { review: { label: "R1", meta: "A" }, code: { label: "C1", meta: "B" } },
      fallbacks: {},
    }),
    "t3code:coding-modes:models:v1": JSON.stringify([
      { label: "R1", meta: "A" },
      { label: "C1", meta: "B" },
      { label: "R2", meta: "B" },
    ]),
  },
  "review this bug",
);
const autoEmptyApi = autoEmpty.api;
await autoEmptyApi.applyMode("auto");
assert.equal(autoEmptyApi.getBridgeStats().failovers, 0);
assert.deepEqual(plain(autoEmptyApi.getConfig().models.review), { label: "R1", meta: "A" });
autoEmpty.editor.textContent = "";
const autoEmptyCfg = JSON.parse(autoEmptyApi.exportConfig());
autoEmptyCfg.models.review = { label: "Ghost", meta: "G" };
autoEmptyCfg.fallbacks = { review: [{ label: "R2", meta: "B" }] };
assert.equal(autoEmptyApi.importConfig(JSON.stringify(autoEmptyCfg)).ok, true);
autoEmptyApi.resetBridgeStats();
await autoEmptyApi.applyMode("auto");
const autoEmptyFailovers = autoEmptyApi.getBridgeStats().recentFailovers;
assert.equal(autoEmptyFailovers.length, 1);
assert.equal(autoEmptyFailovers[0].category, "review");
assert.equal(autoEmptyFailovers[0].from, "Ghost");
assert.equal(autoEmptyFailovers[0].to, "R2");
assert.equal(autoEmptyFailovers[0].reason, "selection-fallback");
assert.deepEqual(plain(autoEmptyApi.getConfig().models.review), { label: "R2", meta: "B" });

// Step-limit pluralization: EN "1 step" vs "N steps"
const enPlural = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    stepLimits: { code: 1, review: 2, plan: 7 },
  }),
});
const enOneStepLine = enPlural.api.buildStepLimitLine("code");
assert.ok(enOneStepLine.startsWith("Step limit:"));
assert.ok(enOneStepLine.includes("complete at most 1 step ("));
assert.ok(!enOneStepLine.includes("1 steps"));
assert.ok(enPlural.api.buildStepLimitLine("review").includes("complete at most 2 steps ("));
assert.ok(enPlural.api.buildStepLimitLine("plan").includes("complete at most 7 steps ("));

// Step-limit pluralization: PL 1 krok, 2-4 kroki (except 12-14), else N kroków
const plPlural = loadFreshAddon(
  {
    "t3code:coding-modes:v2": JSON.stringify({
      mode: "code",
      stepLimits: {
        code: 1,
        review: 2,
        plan: 4,
        tester: 5,
        explorer: 12,
        fast: 22,
        orchestrator: 14,
      },
    }),
  },
  { lang: "pl" },
);
const plOneKrok = plPlural.api.buildStepLimitLine("code");
assert.ok(plOneKrok.startsWith("Limit kroków:"));
assert.ok(plOneKrok.includes("co najwyżej 1 krok ("));
assert.ok(!plOneKrok.includes("1 kroki"));
assert.ok(!plOneKrok.includes("1 kroków"));
assert.ok(plPlural.api.buildStepLimitLine("review").includes("co najwyżej 2 kroki ("));
assert.ok(plPlural.api.buildStepLimitLine("plan").includes("co najwyżej 4 kroki ("));
assert.ok(plPlural.api.buildStepLimitLine("tester").includes("co najwyżej 5 kroków ("));
assert.ok(plPlural.api.buildStepLimitLine("explorer").includes("co najwyżej 12 kroków ("));
assert.ok(!plPlural.api.buildStepLimitLine("explorer").includes("12 kroki"));
assert.ok(plPlural.api.buildStepLimitLine("fast").includes("co najwyżej 22 kroki ("));
assert.ok(!plPlural.api.buildStepLimitLine("fast").includes("22 kroków"));
assert.ok(plPlural.api.buildStepLimitLine("orchestrator").includes("co najwyżej 14 kroków ("));

// ---------------------------------------------------------------------------
// Phase 6: generic prompts/notes, docs hygiene, secondModels, failover/dual
// ---------------------------------------------------------------------------

// localized generic note strings: present (EN fallback for locales without translation), non-empty, no host tool names
assert.equal(localeBlocks.size, 11, "all 11 locale message blocks should be extractable");
for (const localeId of localeIds) {
  for (const key of ["constraintDelegateReadOnly", "delegationModels", "delegationNote", "dualDelegationNote"]) {
    const message = localeMessage(localeId, key);
    assert.ok(typeof message === "string" && message.length > 0, `${key} missing for ${localeId}`);
    assertNoForbiddenPromptTerms(message, `${key} (${localeId})`);
  }
}

// explorer mode description stays generic read-only reconnaissance (no MCP-first/tool wording)
const explorerDescMatch = /explorer: \{ label: "[^"]+", desc: "([^"]+)" \}/.exec(addonCode);
assert.ok(explorerDescMatch, "English explorer mode description should exist");
assert.ok(/read-only/i.test(explorerDescMatch[1]), "explorer description should mention read-only");
assertNoForbiddenPromptTerms(explorerDescMatch[1], "explorer mode description");

// README.md and docs/PLUGIN_MIGRATION.md: no forbidden tool names, no exact prompt sentence quotations
const repoRoot = path.join(here, "..");
const promptCorpus = [];
for (const localeId of localeIds) {
  for (const modeId of ["auto", "plan", "explorer", "code", "tester", "review", "fast", "orchestrator"]) {
    promptCorpus.push(api.defaultPromptForLocale(modeId, localeId));
  }
  for (const key of ["constraintDelegateReadOnly", "delegationModels", "delegationNote", "dualDelegationNote"]) {
    promptCorpus.push(localeMessage(localeId, key));
  }
}
const promptSentences = new Set();
for (const text of promptCorpus) {
  for (const line of String(text).split(/\n+/)) {
    for (const part of line.split(/(?<=[.!?])\s+/)) {
      const sentence = part.trim();
      if (sentence.length >= 25) promptSentences.add(sentence);
    }
  }
}
assert.ok(promptSentences.size > 0, "prompt sentence corpus should not be empty");
for (const rel of ["README.md", path.join("docs", "PLUGIN_MIGRATION.md")]) {
  const docContent = fs.readFileSync(path.join(repoRoot, rel), "utf8");
  assertNoForbiddenPromptTerms(docContent, rel);
  for (const sentence of promptSentences) {
    assert.ok(
      !docContent.includes(sentence),
      `${rel} must not quote prompt sentence: ${sentence.slice(0, 60)}`,
    );
  }
}

// secondModels: default empty, no stale dualModels key, deleteMode cleanup in source
assert.equal(api.importConfig(initialConfigJson).ok, true);
const defaultSecondExport = JSON.parse(api.exportConfig());
assert.deepEqual(plain(defaultSecondExport.secondModels), {});
assert.deepEqual(plain(api.getConfig().secondModels), {});
assert.equal(Object.prototype.hasOwnProperty.call(defaultSecondExport, "dualModels"), false);
assert.equal(Object.prototype.hasOwnProperty.call(api.getConfig(), "dualModels"), false);
assert.equal(api.secondModelFor("review"), null);
assert.equal(api.dualModelEnabled("review"), false);
const deleteModeBodyMatch = /async function deleteMode\(modeId\) \{([\s\S]*?)\n  \}/.exec(addonCode);
assert.ok(deleteModeBodyMatch, "deleteMode implementation should exist");
assert.ok(
  deleteModeBodyMatch[1].includes("delete config.secondModels[modeId]"),
  "deleteMode should clear the secondModels entry",
);

// secondModels sanitize: valid entries kept/trimmed, inactive/auto/unknown/primary-equal dropped, 120-char cap
const secondSanitizeCfg = JSON.parse(initialConfigJson);
secondSanitizeCfg.removedModes = ["tester"];
secondSanitizeCfg.models = {
  review: { label: "Rev", meta: "Prov A" },
  code: { label: "Code", meta: "Prov B" },
  plan: { label: "Plan", meta: "Prov C" },
  explorer: { label: "Exp", meta: "Prov D" },
  tester: { label: "Tst", meta: "Prov E" },
};
secondSanitizeCfg.secondModels = {
  review: { label: " Rev2 ", meta: " Prov C " },
  code: { label: "Code2" },
  plan: { label: " Plan ", meta: "Prov C" },
  explorer: { label: "E".repeat(150), meta: "M".repeat(150) },
  tester: { label: "Inactive", meta: "" },
  auto: { label: "Auto2", meta: "" },
  fast: { meta: "no label" },
  bogus: { label: "Bogus2", meta: "" },
};
secondSanitizeCfg.fallbacks = {
  code: [{ label: "Code2", meta: "" }, { label: "F1", meta: "M1" }, { label: "F2", meta: "M2" }],
};
assert.equal(api.importConfig(JSON.stringify(secondSanitizeCfg)).ok, true);
const sanitizedSecondModels = plain(api.getConfig().secondModels);
assert.deepEqual(sanitizedSecondModels.review, { label: "Rev2", meta: "Prov C" });
assert.deepEqual(sanitizedSecondModels.code, { label: "Code2", meta: "" });
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedSecondModels, "plan"), false);
assert.equal(sanitizedSecondModels.explorer.label.length, 120);
assert.equal(sanitizedSecondModels.explorer.meta.length, 120);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedSecondModels, "tester"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedSecondModels, "auto"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedSecondModels, "fast"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedSecondModels, "bogus"), false);
assert.deepEqual(plain(api.getConfig().fallbacks.code), [
  { label: "F1", meta: "M1" },
  { label: "F2", meta: "M2" },
]);

// secondModels sanitize: invalid shapes dropped; non-string meta normalized to empty string
const secondInvalidCfg = JSON.parse(initialConfigJson);
secondInvalidCfg.models = {
  plan: { label: "P", meta: "M" },
  code: { label: "C", meta: "M" },
  review: { label: "R", meta: "M" },
  tester: { label: "T", meta: "M" },
  fast: { label: "F", meta: "M" },
  explorer: { label: "E", meta: "M" },
  orchestrator: { label: "O", meta: "M" },
};
secondInvalidCfg.secondModels = {
  plan: { meta: "nometa" },
  code: { label: "   " },
  review: { label: 123, meta: "x" },
  tester: [{ label: "Arr" }],
  fast: "string",
  explorer: null,
  orchestrator: { label: "MetaNum", meta: 42 },
  auto: { label: "Auto2", meta: "" },
  bogus: { label: "Bogus2", meta: "" },
};
assert.equal(api.importConfig(JSON.stringify(secondInvalidCfg)).ok, true);
const invalidSecondModels = plain(api.getConfig().secondModels);
assert.equal(Object.prototype.hasOwnProperty.call(invalidSecondModels, "plan"), false);
assert.equal(Object.prototype.hasOwnProperty.call(invalidSecondModels, "code"), false);
assert.equal(Object.prototype.hasOwnProperty.call(invalidSecondModels, "review"), false);
assert.equal(Object.prototype.hasOwnProperty.call(invalidSecondModels, "tester"), false);
assert.equal(Object.prototype.hasOwnProperty.call(invalidSecondModels, "fast"), false);
assert.equal(Object.prototype.hasOwnProperty.call(invalidSecondModels, "explorer"), false);
assert.equal(Object.prototype.hasOwnProperty.call(invalidSecondModels, "auto"), false);
assert.equal(Object.prototype.hasOwnProperty.call(invalidSecondModels, "bogus"), false);
assert.deepEqual(invalidSecondModels.orchestrator, { label: "MetaNum", meta: "" });
assert.deepEqual(Object.keys(invalidSecondModels), ["orchestrator"]);

// secondModels sanitize: non-object containers reset to {}
const secondArrayCfg = JSON.parse(initialConfigJson);
secondArrayCfg.models = { code: { label: "C", meta: "M" } };
secondArrayCfg.secondModels = ["code"];
assert.equal(api.importConfig(JSON.stringify(secondArrayCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().secondModels), {});
const secondJunkCfg = JSON.parse(initialConfigJson);
secondJunkCfg.secondModels = "junk";
assert.equal(api.importConfig(JSON.stringify(secondJunkCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().secondModels), {});

// legacy dualModels migration: dual true + fallback -> first fallback becomes second primary and leaves the chain
const legacyDualCfg = JSON.parse(initialConfigJson);
legacyDualCfg.models = {
  review: { label: "Rev", meta: "Prov A" },
  code: { label: "Code", meta: "Prov B" },
};
legacyDualCfg.dualModels = { review: true, code: false };
legacyDualCfg.fallbacks = {
  review: [{ label: "F1", meta: "M1" }, { label: "F2", meta: "M2" }],
  code: [{ label: "C1", meta: "M3" }],
};
assert.equal(api.importConfig(JSON.stringify(legacyDualCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().secondModels), { review: { label: "F1", meta: "M1" } });
assert.deepEqual(plain(api.getConfig().fallbacks), {
  review: [{ label: "F2", meta: "M2" }],
  code: [{ label: "C1", meta: "M3" }],
});
assert.equal(Object.prototype.hasOwnProperty.call(api.getConfig(), "dualModels"), false);
assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(api.exportConfig()), "dualModels"), false);

// legacy dualModels migration: dual true without fallback (or dual false) does not create secondModels
const legacyNoFallbackCfg = JSON.parse(initialConfigJson);
legacyNoFallbackCfg.models = { review: { label: "Rev", meta: "Prov A" } };
legacyNoFallbackCfg.dualModels = { review: true };
legacyNoFallbackCfg.fallbacks = {};
assert.equal(api.importConfig(JSON.stringify(legacyNoFallbackCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().secondModels), {});
assert.deepEqual(plain(api.getConfig().fallbacks), {});

// legacy dualModels migration: primary-equal entries are skipped; valid first fallback is promoted
const legacyPrimaryFallbackCfg = JSON.parse(initialConfigJson);
legacyPrimaryFallbackCfg.models = { review: { label: "Rev", meta: "Prov A" } };
legacyPrimaryFallbackCfg.dualModels = { review: true };
legacyPrimaryFallbackCfg.fallbacks = {
  review: [{ label: "Rev", meta: "Prov A" }, { label: "F1", meta: "M1" }, { label: "F2", meta: "M2" }],
};
assert.equal(api.importConfig(JSON.stringify(legacyPrimaryFallbackCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().secondModels), { review: { label: "F1", meta: "M1" } });
assert.deepEqual(plain(api.getConfig().fallbacks), { review: [{ label: "F2", meta: "M2" }] });

// legacy dualModels migration: explicit secondModels take precedence; legacy map dropped from output
const legacyPrecedenceCfg = JSON.parse(initialConfigJson);
legacyPrecedenceCfg.models = { review: { label: "Rev", meta: "Prov A" } };
legacyPrecedenceCfg.secondModels = { review: { label: "S1", meta: "MS" } };
legacyPrecedenceCfg.dualModels = { review: true };
legacyPrecedenceCfg.fallbacks = { review: [{ label: "F1", meta: "M1" }] };
assert.equal(api.importConfig(JSON.stringify(legacyPrecedenceCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().secondModels), { review: { label: "S1", meta: "MS" } });
assert.deepEqual(plain(api.getConfig().fallbacks), { review: [{ label: "F1", meta: "M1" }] });
assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(api.exportConfig()), "dualModels"), false);

// localStorage load: legacy dualModels migrated, secondModels sanitized, export has no dualModels
const legacyLoaded = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    models: { review: { label: "Rev", meta: "Prov A" } },
    dualModels: { review: true },
    fallbacks: { review: [{ label: "F1", meta: "M1" }, { label: "F2", meta: "M2" }] },
  }),
});
assert.deepEqual(plain(legacyLoaded.api.getConfig().secondModels), { review: { label: "F1", meta: "M1" } });
assert.deepEqual(plain(legacyLoaded.api.getConfig().fallbacks), { review: [{ label: "F2", meta: "M2" }] });
const legacyLoadedExport = JSON.parse(legacyLoaded.api.exportConfig());
assert.equal(Object.prototype.hasOwnProperty.call(legacyLoadedExport, "dualModels"), false);
assert.deepEqual(legacyLoadedExport.secondModels, { review: { label: "F1", meta: "M1" } });
const freshSecondLoaded = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    models: { review: { label: "Rev", meta: "Prov A" } },
    secondModels: {
      review: { label: "Rev2", meta: "Prov C" },
      bogus: { label: "BogusSecond", meta: "" },
    },
  }),
});
assert.deepEqual(plain(freshSecondLoaded.api.getConfig().secondModels), {
  review: { label: "Rev2", meta: "Prov C" },
});

// secondModels export/import round-trip includes secondModels (and still no dualModels)
const secondRoundTripCfg = JSON.parse(initialConfigJson);
secondRoundTripCfg.models = {
  review: { label: "Rev", meta: "Prov A" },
  code: { label: "Code", meta: "Prov B" },
};
secondRoundTripCfg.secondModels = { review: { label: "Rev2", meta: "Prov C" } };
secondRoundTripCfg.fallbacks = { review: [{ label: "F1", meta: "M1" }] };
assert.equal(api.importConfig(JSON.stringify(secondRoundTripCfg)).ok, true);
const secondRoundTrip = api.exportConfig();
const secondRoundTripParsed = JSON.parse(secondRoundTrip);
assert.deepEqual(secondRoundTripParsed.secondModels, { review: { label: "Rev2", meta: "Prov C" } });
assert.deepEqual(secondRoundTripParsed.fallbacks, { review: [{ label: "F1", meta: "M1" }] });
assert.equal(Object.prototype.hasOwnProperty.call(secondRoundTripParsed, "dualModels"), false);
assert.equal(api.importConfig(secondRoundTrip).ok, true);
assert.deepEqual(plain(api.getConfig().secondModels), { review: { label: "Rev2", meta: "Prov C" } });

// secondModelFor / dualModelEnabled: no second -> false; primary+second -> true; missing primary -> false; fallback-independent
assert.equal(api.importConfig(initialConfigJson).ok, true);
assert.equal(api.secondModelFor("review"), null);
assert.equal(api.dualModelEnabled("review"), false);
const secondNoFallbackCfg = JSON.parse(initialConfigJson);
secondNoFallbackCfg.models = {
  review: { label: "Rev", meta: "Prov A" },
  code: { label: "Code", meta: "Prov B" },
};
secondNoFallbackCfg.secondModels = { review: { label: "Rev2", meta: "Prov C" } };
secondNoFallbackCfg.fallbacks = {};
assert.equal(api.importConfig(JSON.stringify(secondNoFallbackCfg)).ok, true);
assert.deepEqual(plain(api.secondModelFor("review")), { label: "Rev2", meta: "Prov C" });
assert.equal(api.secondModelFor("code"), null);
assert.equal(api.secondModelFor("auto"), null);
assert.equal(api.secondModelFor("unknown"), null);
assert.equal(api.dualModelEnabled("review"), true);
assert.equal(api.dualModelEnabled("code"), false);
assert.equal(api.dualModelEnabled("unknown"), false);
const secondNoPrimaryCfg = JSON.parse(initialConfigJson);
secondNoPrimaryCfg.models = { review: null, code: { label: "Code", meta: "Prov B" } };
secondNoPrimaryCfg.secondModels = { review: { label: "Rev2", meta: "Prov C" } };
assert.equal(api.importConfig(JSON.stringify(secondNoPrimaryCfg)).ok, true);
assert.deepEqual(plain(api.secondModelFor("review")), { label: "Rev2", meta: "Prov C" });
assert.equal(api.dualModelEnabled("review"), false);
const fallbackOnlySecondCfg = JSON.parse(initialConfigJson);
fallbackOnlySecondCfg.models = { review: { label: "Rev", meta: "Prov A" } };
fallbackOnlySecondCfg.secondModels = {};
fallbackOnlySecondCfg.fallbacks = { review: [{ label: "F1", meta: "M1" }] };
assert.equal(api.importConfig(JSON.stringify(fallbackOnlySecondCfg)).ok, true);
assert.equal(api.secondModelFor("review"), null);
assert.equal(api.dualModelEnabled("review"), false);
const secondSelectionCtx = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    models: { code: { label: "Primary", meta: "A" } },
    secondModels: { code: { label: "Second", meta: "B" } },
  }),
  "t3code:coding-modes:models:v1": JSON.stringify([{ label: "Second", meta: "B" }]),
});
assert.equal(await secondSelectionCtx.api.selectModelWithFallback("code", { quiet: true }), false);
assert.deepEqual(plain(secondSelectionCtx.api.getConfig().models.code), { label: "Primary", meta: "A" });

// delegationModelLines: primary-only format
const formatPrimaryOnlyCfg = JSON.parse(initialConfigJson);
formatPrimaryOnlyCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
formatPrimaryOnlyCfg.secondModels = {};
formatPrimaryOnlyCfg.fallbacks = {};
assert.equal(api.importConfig(JSON.stringify(formatPrimaryOnlyCfg)).ok, true);
assert.deepEqual(plain(api.delegationModelLines()), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
]);

// delegationModelLines: second-only format with parallel dual marker
const formatSecondOnlyCfg = JSON.parse(initialConfigJson);
formatSecondOnlyCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
formatSecondOnlyCfg.secondModels = { review: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" } };
formatSecondOnlyCfg.fallbacks = {};
assert.equal(api.importConfig(JSON.stringify(formatSecondOnlyCfg)).ok, true);
assert.deepEqual(plain(api.delegationModelLines()), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [parallel dual: run both]",
]);

// delegationModelLines: failover-only format lists every failover entry
const formatFailoverOnlyCfg = JSON.parse(initialConfigJson);
formatFailoverOnlyCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
formatFailoverOnlyCfg.secondModels = {};
formatFailoverOnlyCfg.fallbacks = {
  review: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
    { label: "Gemini Carbon", meta: "Antigravity" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(formatFailoverOnlyCfg)).ok, true);
assert.deepEqual(plain(api.delegationModelLines()), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen); failover: DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash), Gemini Carbon (antigravity/gemini-4-carbon)",
]);

// delegationModelLines: second + failover combined format
const formatBothCfg = JSON.parse(initialConfigJson);
formatBothCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
formatBothCfg.secondModels = { review: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" } };
formatBothCfg.fallbacks = {
  review: [
    { label: "Gemini Carbon", meta: "Antigravity" },
    { label: "Gemini Neon", meta: "Antigravity" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(formatBothCfg)).ok, true);
assert.deepEqual(plain(api.delegationModelLines()), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [parallel dual: run both]; failover: Gemini Carbon (antigravity/gemini-4-carbon), Gemini Neon (antigravity/gemini-4-neon)",
]);

// delegationModelLines: mixed categories, unresolved second/failover targets render unmapped forms
const formatMixedCfg = JSON.parse(JSON.stringify(formatBothCfg));
formatMixedCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
  plan: { label: "Gemini Neon", meta: "Antigravity" },
};
formatMixedCfg.secondModels = {
  review: { label: "Mystery Second", meta: "Unknown Provider" },
  plan: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
formatMixedCfg.fallbacks = {
  review: [{ label: "Mystery Fallback", meta: "Unknown Provider" }],
  code: [{ label: "Gemini Hydrogen", meta: "Antigravity" }],
};
assert.equal(api.importConfig(JSON.stringify(formatMixedCfg)).ok, true);
const mixedLines = plain(api.delegationModelLines());
assert.equal(mixedLines.length, 3);
assert.ok(
  mixedLines.includes(
    "Plan / analysis -> Gemini Neon (antigravity/gemini-4-neon) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [parallel dual: run both]",
  ),
);
assert.ok(
  mixedLines.includes(
    "Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash); failover: Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
  ),
);
assert.ok(
  mixedLines.includes(
    "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + Mystery Second (unmapped: Unknown Provider) [parallel dual: run both]; failover: Mystery Fallback (unmapped: Unknown Provider)",
  ),
);
assert.ok(!mixedLines.some((line) => line.startsWith("Code / implementation") && line.includes("[parallel dual: run both]")));

// dual delegation note: absent when only fallbacks exist (no secondModels)
const fallbacksOnlyOrchCfg = JSON.parse(initialConfigJson);
fallbacksOnlyOrchCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
fallbacksOnlyOrchCfg.secondModels = {};
fallbacksOnlyOrchCfg.fallbacks = {
  review: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" }],
};
assert.equal(api.importConfig(JSON.stringify(fallbacksOnlyOrchCfg)).ok, true);
const fallbacksOnlyBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(
  fallbacksOnlyBlock.includes(
    "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen); failover: DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)",
  ),
);
assert.ok(!fallbacksOnlyBlock.includes("[parallel dual: run both]"));
assert.ok(!fallbacksOnlyBlock.includes("TWO subagent delegations"));
assertNoForbiddenPromptTerms(fallbacksOnlyBlock, "orchestrator prompt with failover only");

// EN orchestrator prompt: generic dual note + dual line + failover suffix
const dualPromptCfg = JSON.parse(initialConfigJson);
dualPromptCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
dualPromptCfg.secondModels = {
  review: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
dualPromptCfg.fallbacks = {
  review: [{ label: "Gemini Carbon", meta: "Antigravity" }],
};
assert.equal(api.importConfig(JSON.stringify(dualPromptCfg)).ok, true);
const dualOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(
  dualOrchBlock.includes(
    "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [parallel dual: run both]; failover: Gemini Carbon (antigravity/gemini-4-carbon)",
  ),
);
assert.ok(dualOrchBlock.includes("Task-model delegation mapping"));
assert.ok(dualOrchBlock.includes("TWO subagent delegations"));
assert.ok(dualOrchBlock.includes("[parallel dual: run both]"));
assert.ok(dualOrchBlock.includes("failover"));
assert.ok(dualOrchBlock.includes("never run them sequentially"));
assertNoForbiddenPromptTerms(dualOrchBlock, "EN orchestrator dual prompt");

// non-orchestrator modes never receive the delegation mapping or dual note
for (const modeId of ["plan", "explorer", "code", "tester", "review", "fast"]) {
  const block = api.withModeInstruction("hello", modeId).split(closeTag)[0];
  assert.ok(block.length > 0, `${modeId} block should not be empty`);
  assert.ok(!block.includes("[parallel dual: run both]"), `${modeId} must not include dual marker`);
  assert.ok(!block.includes("TWO subagent delegations"), `${modeId} must not include dual note`);
  assert.ok(!block.includes("Task-model delegation mapping"), `${modeId} must not include mapping header`);
  assertNoForbiddenPromptTerms(block, `${modeId} prompt with second model active`);
}

// auto mode with secondModels: mode attributes/structure unchanged; only auto-orchestrator gets dual line + note
const dualAutoReview = api.previewInjection("fix bug");
assert.ok(dualAutoReview.startsWith('<t3cm-mode-instructions mode="review" data-selected-mode="auto">\n'));
assert.ok(dualAutoReview.endsWith(`${closeTag}\n\nfix bug`));
assert.ok(!dualAutoReview.includes("[parallel dual: run both]"));
assert.ok(!dualAutoReview.includes("TWO subagent delegations"));
assertNoForbiddenPromptTerms(dualAutoReview.split(closeTag)[0], "auto review prompt with second model");
const dualAutoCode = api.previewInjection("hello");
assert.ok(dualAutoCode.startsWith('<t3cm-mode-instructions mode="code" data-selected-mode="auto">\n'));
assert.ok(!dualAutoCode.includes("[parallel dual: run both]"));
assert.ok(!dualAutoCode.includes("TWO subagent delegations"));
const dualAutoOrch = api.previewInjection("delegate subagent work");
assert.ok(dualAutoOrch.startsWith('<t3cm-mode-instructions mode="orchestrator" data-selected-mode="auto">\n'));
assert.ok(dualAutoOrch.endsWith(`${closeTag}\n\ndelegate subagent work`));
const dualAutoOrchBlock = dualAutoOrch.split(closeTag)[0];
assert.ok(
  dualAutoOrchBlock.includes(
    "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [parallel dual: run both]; failover: Gemini Carbon (antigravity/gemini-4-carbon)",
  ),
);
assert.ok(dualAutoOrchBlock.includes("TWO subagent delegations"));
assertNoForbiddenPromptTerms(dualAutoOrchBlock, "auto orchestrator prompt with second model");
const dualAutoDispatch = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame(
      {
        type: "message.dispatch",
        commandId: "dual-auto",
        threadId: "t",
        messageId: "m",
        text: "delegate subagent work",
        attachments: [],
      },
      900,
    ),
  ),
);
assert.ok(
  dualAutoDispatch.payload.text.startsWith(
    '<t3cm-mode-instructions mode="orchestrator" data-selected-mode="auto">\n',
  ),
);
assert.ok(dualAutoDispatch.payload.text.endsWith(`${closeTag}\n\ndelegate subagent work`));
assert.ok(dualAutoDispatch.payload.text.includes("[parallel dual: run both]"));
assert.ok(dualAutoDispatch.payload.text.includes("TWO subagent delegations"));

// dual note localization: PL uses Polish generic text; other locales fall back to EN
const dualPlCtx = loadFreshAddon(
  { "t3code:coding-modes:v2": JSON.stringify(dualPromptCfg) },
  { lang: "pl" },
);
const dualPlBlock = dualPlCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(dualPlBlock.includes("DWA delegacje subagentów"));
assert.ok(dualPlBlock.includes("[parallel dual: run both]"));
assert.ok(dualPlBlock.includes("failover"));
assert.ok(dualPlBlock.includes("sekwencyjnie"));
assertNoForbiddenPromptTerms(dualPlBlock, "PL orchestrator dual prompt");
const dualDeCtx = loadFreshAddon(
  { "t3code:coding-modes:v2": JSON.stringify(dualPromptCfg) },
  { lang: "de" },
);
const dualDeBlock = dualDeCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(dualDeBlock.includes("TWO subagent delegations"));
assertNoForbiddenPromptTerms(dualDeBlock, "DE fallback dual prompt");

// all locales: injected orchestrator/review/auto blocks carry localized generic strings and no host tool names
for (const localeId of localeIds) {
  const localeCtx = loadFreshAddon(
    { "t3code:coding-modes:v2": JSON.stringify(dualPromptCfg) },
    { lang: localeId },
  );
  const localeApi = localeCtx.api;
  const localeOrchBlock = localeApi.withModeInstruction("x", "orchestrator").split(closeTag)[0];
  const localeReviewBlock = localeApi.withModeInstruction("fix bug", "review").split(closeTag)[0];
  const localeAutoReviewBlock = localeApi.previewInjection("fix bug").split(closeTag)[0];
  const localeAutoOrchBlock = localeApi.previewInjection("delegate subagent work").split(closeTag)[0];
  assert.ok(
    localeOrchBlock.includes(localeMessage(localeId, "delegationModels")),
    `delegation header missing in orchestrator block (${localeId})`,
  );
  assert.ok(
    localeOrchBlock.includes(localeMessage(localeId, "dualDelegationNote")),
    `dual note missing in orchestrator block (${localeId})`,
  );
  assert.ok(
    localeOrchBlock.includes(localeMessage(localeId, "constraintDelegateReadOnly")),
    `read-only delegation constraint missing in orchestrator block (${localeId})`,
  );
  assert.ok(localeOrchBlock.includes("[parallel dual: run both]"), `dual marker missing in orchestrator block (${localeId})`);
  assert.ok(
    localeAutoOrchBlock.includes(localeMessage(localeId, "dualDelegationNote")),
    `dual note missing in auto orchestrator block (${localeId})`,
  );
  assert.ok(
    !localeReviewBlock.includes(localeMessage(localeId, "dualDelegationNote")),
    `dual note must not appear in review block (${localeId})`,
  );
  assert.ok(!localeReviewBlock.includes("[parallel dual: run both]"), `review block has dual marker (${localeId})`);
  assert.ok(
    !localeAutoReviewBlock.includes(localeMessage(localeId, "dualDelegationNote")),
    `dual note must not appear in auto review block (${localeId})`,
  );
  assert.ok(!localeAutoReviewBlock.includes("[parallel dual: run both]"), `auto review block has dual marker (${localeId})`);
  for (const [label, block] of [
    ["orchestrator", localeOrchBlock],
    ["review", localeReviewBlock],
    ["auto review", localeAutoReviewBlock],
    ["auto orchestrator", localeAutoOrchBlock],
  ]) {
    assert.ok(block.length > 0, `${label} injected block empty (${localeId})`);
    assertNoForbiddenPromptTerms(block, `${label} injected block (${localeId})`);
  }
}

assert.equal(api.importConfig(initialConfigJson).ok, true);
api.resetBridgeStats();

console.log(`mode-prompt-bridge tests: OK (${assertionCount} assertions)`);
