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
const cssPath = path.join(here, "..", "addon", "coding-modes.css");
const addonCss = fs.readFileSync(cssPath, "utf8");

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
assert.ok(!orchBlock.includes("[main: run all]"));
assert.ok(!orchBlock.includes(localeMessage("en", "mainParallelNote")));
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
assert.ok(!api.delegationModelLines().some((line) => line.includes("[main: run all]")));
assert.ok(!api.delegationModelLines().some((line) => line.includes("; failover:")));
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

// removed mode cleanup drops stepLimits/subagents for inactive ids
const removedStepCfg = JSON.parse(api.exportConfig());
removedStepCfg.removedModes = ["plan"];
removedStepCfg.stepLimits = { code: 5, plan: 9, bogus: 2 };
removedStepCfg.subagents = {
  code: [{ label: "CodeSub", meta: "M", role: "main" }],
  plan: [{ label: "PlanSub", meta: "M", role: "main" }],
  bogus: [{ label: "BogusSub", meta: "M", role: "main" }],
};
assert.equal(api.importConfig(JSON.stringify(removedStepCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().stepLimits), { code: 5 });
assert.deepEqual(plain(api.getConfig().subagents), {
  code: [{ label: "CodeSub", meta: "M", role: "main" }],
});

// load from localStorage sanitizes stepLimits and subagents
const freshLimitStore = {
  "t3code:coding-modes:v2": JSON.stringify({
    stepLimits: { code: 12, review: 0, bogus: 4 },
    subagents: {
      code: [
        { label: "FB", meta: "M", role: "failover" },
        { label: "FB", meta: "M", role: "main" },
        { label: "Bad", meta: 7 },
      ],
      auto: [{ label: "AutoFB", meta: "", role: "main" }],
      bogus: [{ label: "BogusFB", meta: "", role: "main" }],
    },
  }),
};
const freshLimits = loadFreshAddon(freshLimitStore);
assert.deepEqual(plain(freshLimits.api.getConfig().stepLimits), { code: 12 });
assert.deepEqual(plain(freshLimits.api.getConfig().subagents), {
  code: [
    { label: "FB", meta: "M", role: "failover" },
    { label: "Bad", meta: "", role: "main" },
  ],
});
assert.equal(freshLimits.api.importConfig(freshLimits.api.exportConfig()).ok, true);
const freshLimitsPersisted = JSON.parse(freshLimits.store.get("t3code:coding-modes:v2"));
assert.deepEqual(freshLimitsPersisted.stepLimits, { code: 12 });
assert.deepEqual(freshLimitsPersisted.subagents, {
  code: [
    { label: "FB", meta: "M", role: "failover" },
    { label: "Bad", meta: "", role: "main" },
  ],
});
assert.equal(Object.prototype.hasOwnProperty.call(freshLimitsPersisted, "fallbacks"), false);
assert.equal(Object.prototype.hasOwnProperty.call(freshLimitsPersisted, "secondModels"), false);
assert.equal(Object.prototype.hasOwnProperty.call(freshLimitsPersisted, "dualModels"), false);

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

// legacy fallbacks migrate into failover-role subagents: sanitize/export/import round-trip
const fallbackCfg = JSON.parse(initialConfigJson);
fallbackCfg.models = { code: { label: "Primary", meta: "Prov A" }, review: null };
delete fallbackCfg.subagents;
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
const sanitizedFallbackSubagents = plain(api.getConfig().subagents);
assert.deepEqual(sanitizedFallbackSubagents.code, [
  { label: "F1", meta: "M1", role: "failover" },
  { label: "F2", meta: "M2", role: "failover" },
  { label: "F3", meta: "M3", role: "failover" },
  { label: "F4", meta: "M4", role: "failover" },
  { label: "F5", meta: "M5", role: "failover" },
  { label: "F6", meta: "M6", role: "failover" },
  { label: "F7", meta: "M7", role: "failover" },
]);
assert.deepEqual(sanitizedFallbackSubagents.review, [
  { label: "R1", meta: "", role: "failover" },
  { label: "R2", meta: "X", role: "failover" },
  { label: "R3", meta: "Y", role: "failover" },
]);
assert.equal(sanitizedFallbackSubagents.tester.length, 1);
assert.equal(sanitizedFallbackSubagents.tester[0].label.length, 120);
assert.equal(sanitizedFallbackSubagents.tester[0].meta.length, 120);
assert.equal(sanitizedFallbackSubagents.tester[0].role, "failover");
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedFallbackSubagents, "auto"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedFallbackSubagents, "bogus"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedFallbackSubagents, "fast"), false);
assert.equal(Object.prototype.hasOwnProperty.call(sanitizedFallbackSubagents, "orchestrator"), false);
const exportedFallbackSubagentsRaw = api.exportConfig();
const exportedFallbackSubagents = JSON.parse(exportedFallbackSubagentsRaw);
assert.deepEqual(exportedFallbackSubagents.subagents, sanitizedFallbackSubagents);
assert.equal(Object.prototype.hasOwnProperty.call(exportedFallbackSubagents, "fallbacks"), false);
assert.equal(Object.prototype.hasOwnProperty.call(exportedFallbackSubagents, "secondModels"), false);
assert.equal(Object.prototype.hasOwnProperty.call(exportedFallbackSubagents, "dualModels"), false);
assert.equal(api.importConfig(exportedFallbackSubagentsRaw).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), sanitizedFallbackSubagents);
const fallbacksArrayCfg = JSON.parse(initialConfigJson);
delete fallbacksArrayCfg.subagents;
fallbacksArrayCfg.fallbacks = [{ label: "X", meta: "" }];
assert.equal(api.importConfig(JSON.stringify(fallbacksArrayCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});
assert.equal(Object.prototype.hasOwnProperty.call(api.getConfig(), "fallbacks"), false);
assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(api.exportConfig()), "fallbacks"), false);
// duplicate failover fallback entries keep the first occurrence (case-insensitive label+meta)
assert.deepEqual(sanitizedFallbackSubagents.review.map((entry) => entry.label), ["R1", "R2", "R3"]);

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
    subagents: {
      code: [
        { label: "F1", meta: "B", role: "failover" },
        { label: "F2", meta: "C", role: "failover" },
      ],
    },
  }),
  "t3code:coding-modes:models:v1": JSON.stringify([
    { label: "F1", meta: "B" },
    { label: "F2", meta: "C" },
  ]),
});
assert.equal(await selectionFallbackCtx.api.selectModelWithFallback("code", { quiet: true }), true);
assert.deepEqual(plain(selectionFallbackCtx.api.getConfig().models.code), { label: "F1", meta: "B" });
assert.deepEqual(plain(selectionFallbackCtx.api.getConfig().subagents.code), [
  { label: "Primary", meta: "A", role: "failover" },
  { label: "F2", meta: "C", role: "failover" },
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
    subagents: { code: [{ label: "F1", meta: "B", role: "failover" }] },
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
failoverCfg.subagents = {
  code: [
    { label: "F1", meta: "B", role: "failover" },
    { label: "F2", meta: "C", role: "failover" },
  ],
};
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
assert.deepEqual(plain(api.getConfig().subagents.code), [
  { label: "F2", meta: "C", role: "failover" },
  { label: "Primary", meta: "A", role: "failover" },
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
assert.deepEqual(plain(api.getConfig().subagents.code), [
  { label: "Primary", meta: "A", role: "failover" },
  { label: "F1", meta: "B", role: "failover" },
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
noPrimaryCfg.subagents = { code: [{ label: "F1", meta: "", role: "failover" }] };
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
directCfg.subagents = {
  code: [
    { label: "F1", meta: "B", role: "failover" },
    { label: "F2", meta: "C", role: "failover" },
  ],
};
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
capCfg.subagents = { code: [{ label: "F1", meta: "", role: "failover" }] };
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
nestedFailoverCfg.subagents = {
  code: [
    { label: "F1", meta: "B", role: "failover" },
    { label: "F2", meta: "C", role: "failover" },
  ],
};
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
autoCategoryCfg.subagents = {
  review: [
    { label: "RF1", meta: "C", role: "failover" },
    { label: "RF2", meta: "D", role: "failover" },
  ],
  code: [{ label: "CF1", meta: "E", role: "failover" }],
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
assert.deepEqual(plain(api.getConfig().subagents.review), [
  { label: "RF2", meta: "D", role: "failover" },
  { label: "RPrimary", meta: "A", role: "failover" },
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
assert.deepEqual(plain(api.getConfig().subagents.code), [
  { label: "CPrimary", meta: "B", role: "failover" },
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
      subagents: {},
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
autoEmptyCfg.subagents = { review: [{ label: "R2", meta: "B", role: "failover" }] };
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
// Phase 7: unified subagents (main/failover), legacy migration, prompt notes
// ---------------------------------------------------------------------------

// localized generic strings: present (EN fallback for untranslated locales), non-empty, no host tool names
assert.equal(localeBlocks.size, 11, "all 11 locale message blocks should be extractable");
const phase7MessageKeys = [
  "mainModelLabel",
  "subagentsLabel",
  "subagentAdd",
  "subagentRemove",
  "subagentRoleMain",
  "subagentRoleFailover",
  "subagentRoleAria",
  "subagentMainHint",
  "subagentFailoverHint",
  "subagentsEmpty",
  "subagentsMaxReached",
  "subagentDuplicate",
  "subagentRequiresMain",
  "subagentMoveUp",
  "subagentMoveDown",
  "subagentMainBadge",
  "subagentFailoverBadge",
  "delegationSubagentsLabel",
  "mainParallelNote",
];
for (const localeId of localeIds) {
  for (const key of phase7MessageKeys) {
    const message = localeMessage(localeId, key);
    assert.ok(typeof message === "string" && message.length > 0, `${key} missing for ${localeId}`);
    assertNoForbiddenPromptTerms(message, `${key} (${localeId})`);
  }
}
for (const localeId of localeIds) {
  for (const key of ["constraintDelegateReadOnly", "delegationModels", "delegationNote"]) {
    const message = localeMessage(localeId, key);
    assert.ok(typeof message === "string" && message.length > 0, `${key} missing for ${localeId}`);
    assertNoForbiddenPromptTerms(message, `${key} (${localeId})`);
  }
}

// mainParallelNote wording: generic, mentions [main: run all], no tool/MCP/field names, localized EN/PL
const enMainParallelNote = localeMessage("en", "mainParallelNote");
const plMainParallelNote = localeMessage("pl", "mainParallelNote");
const expectedEnMainParallelNote =
  "For delegation lines marked [main: run all], start ONE subagent delegation per listed model on that line in parallel (same role/task) as visible child threads, wait for all, compare findings (agreements, disagreements, file:line) and present a synthesized verdict stating which model found what; if a delegation fails, retry with the next listed failover model if any and note the failure; never run main subagents sequentially.";
const expectedPlMainParallelNote =
  "Dla linii delegacji oznaczonych [main: run all] uruchom JEDNĄ delegację subagenta dla każdego wymienionego modelu w linii równolegle (ta sama rola/zadanie) jako widoczne wątki potomne, poczekaj na wszystkie, porównaj ustalenia (zgodności, rozbieżności, plik:linia) i przedstaw zsyntetyzowany werdykt wskazujący, co znalazł każdy model; jeśli delegacja zawiedzie, ponów próbę z kolejnym wymienionym modelem failover, jeśli istnieje, i odnotuj awarię; nigdy nie uruchamiaj głównych subagentów sekwencyjnie.";
assert.equal(enMainParallelNote, expectedEnMainParallelNote);
assert.equal(plMainParallelNote, expectedPlMainParallelNote);
assert.ok(enMainParallelNote.includes("[main: run all]"));
assert.ok(enMainParallelNote.includes("ONE subagent delegation per listed model on that line in parallel"));
assert.ok(enMainParallelNote.includes("(same role/task) as visible child threads"));
assert.ok(enMainParallelNote.includes("wait for all"));
assert.ok(enMainParallelNote.includes("compare findings (agreements, disagreements, file:line)"));
assert.ok(enMainParallelNote.includes("synthesized verdict"));
assert.ok(enMainParallelNote.includes("next listed failover model"));
assert.ok(enMainParallelNote.includes("never run main subagents sequentially"));
assert.ok(!enMainParallelNote.includes("listed main model"));
assert.ok(!/\bmcp\b/i.test(enMainParallelNote));
assert.ok(!/\btool\b/i.test(enMainParallelNote));
assert.ok(!/\bfield\b/i.test(enMainParallelNote));
assert.ok(!enMainParallelNote.includes("[parallel dual: run both]"));
assert.ok(plMainParallelNote.includes("[main: run all]"));
assert.ok(plMainParallelNote.includes("JEDNĄ delegację subagenta"));
assert.ok(plMainParallelNote.includes("dla każdego wymienionego modelu w linii równolegle"));
assert.ok(plMainParallelNote.includes("(ta sama rola/zadanie) jako widoczne wątki potomne"));
assert.ok(plMainParallelNote.includes("plik:linia"));
assert.ok(plMainParallelNote.includes("kolejnym wymienionym modelem failover"));
assert.ok(plMainParallelNote.includes("równolegle"));
assert.ok(plMainParallelNote.includes("sekwencyjnie"));
assert.ok(!plMainParallelNote.includes("wymienionego głównego modelu"));
assert.ok(!/\bmcp\b/i.test(plMainParallelNote));
assert.ok(!/\btool\b/i.test(plMainParallelNote));
assert.ok(plMainParallelNote !== enMainParallelNote);
assert.ok(addonCode.includes('const PARALLEL_MAIN_MARKER = "[main: run all]";'));
for (const localeId of localeIds) {
  const note = localeMessage(localeId, "mainParallelNote");
  assert.ok(note.includes("[main: run all]"), `main marker missing in mainParallelNote (${localeId})`);
  assert.ok(!note.includes("[parallel dual: run both]"), `legacy dual marker in mainParallelNote (${localeId})`);
}

// subagentRequiresMain: dedicated EN/PL copy, other locales fall back to EN, no forbidden prompt terms
assert.ok(/\n      subagentRequiresMain:/.test(localeBlocks.get("en") || ""), "subagentRequiresMain missing in en block");
assert.ok(/\n      subagentRequiresMain:/.test(localeBlocks.get("pl") || ""), "subagentRequiresMain missing in pl block");
const enSubagentRequiresMain = localeMessage("en", "subagentRequiresMain");
const plSubagentRequiresMain = localeMessage("pl", "subagentRequiresMain");
assert.equal(enSubagentRequiresMain, "Requires a Main model — failover subagents are inactive without it.");
assert.equal(plSubagentRequiresMain, "Wymaga modelu głównego — subagenci failover są nieaktywni bez niego.");
assert.ok(enSubagentRequiresMain !== plSubagentRequiresMain);
for (const localeId of localeIds) {
  const message = localeMessage(localeId, "subagentRequiresMain");
  assert.ok(typeof message === "string" && message.length > 0, `subagentRequiresMain missing for ${localeId}`);
  assertNoForbiddenPromptTerms(message, `subagentRequiresMain (${localeId})`);
  if (localeId !== "en" && localeId !== "pl") {
    assert.equal(message, enSubagentRequiresMain, `subagentRequiresMain should fall back to EN (${localeId})`);
  }
}

// obsolete second-primary / dual / old fallback message keys removed in every locale
const obsoleteMessageKeys = [
  "secondPrimaryLabel",
  "secondPrimaryHint",
  "chooseSecondPrimary",
  "clearSecondPrimary",
  "removeSecondPrimary",
  "secondPrimarySet",
  "secondPrimaryBadge",
  "secondPrimaryConflict",
  "dualDelegationNote",
  "fallbackSecondConflict",
  "fallbackLabel",
  "fallbackAdd",
  "fallbackRemove",
  "fallbackPromote",
  "fallbackMaxReached",
  "fallbackEmpty",
  "fallbackDuplicate",
  "fallbackPrimaryConflict",
  "fallbackChainLabel",
  "primaryLabel",
  "failoverLabel",
  "failoverHint",
  "failoverAdd",
  "failoverRemove",
  "failoverPromote",
  "failoverEmpty",
  "failoverMaxReached",
];
for (const localeId of localeIds) {
  const block = localeBlocks.get(localeId) || "";
  assert.ok(block.length > 0, `locale block missing (${localeId})`);
  for (const key of obsoleteMessageKeys) {
    assert.ok(
      !new RegExp(`\\n      ${key}:`).test(block),
      `${key} must be removed from ${localeId} messages`,
    );
  }
  for (const legacyWording of [
    "[parallel dual",
    "Parallel dual-model",
    "parallel dual",
    "TWO subagent delegations",
    "dualDelegationNote",
  ]) {
    assert.ok(
      !block.toLowerCase().includes(legacyWording.toLowerCase()),
      `${localeId} messages must not contain legacy wording ${legacyWording}`,
    );
  }
}

// explorer mode description stays generic read-only reconnaissance (no MCP-first/tool wording)
const explorerDescMatch = /explorer: \{ label: "[^"]+", desc: "([^"]+)" \}/.exec(addonCode);
assert.ok(explorerDescMatch, "English explorer mode description should exist");
assert.ok(/read-only/i.test(explorerDescMatch[1]), "explorer description should mention read-only");
assertNoForbiddenPromptTerms(explorerDescMatch[1], "explorer mode description");

// README.md and docs/PLUGIN_MIGRATION.md: privacy scrub, updated phase-7 docs, no legacy "parallel dual" wording
const repoRoot = path.join(here, "..");
const readmeContent = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8");
const migrationDocContent = fs.readFileSync(path.join(repoRoot, "docs", "PLUGIN_MIGRATION.md"), "utf8");
const promptCorpus = [];
for (const localeId of localeIds) {
  for (const modeId of ["auto", "plan", "explorer", "code", "tester", "review", "fast", "orchestrator"]) {
    promptCorpus.push(api.defaultPromptForLocale(modeId, localeId));
  }
  for (const key of new Set([
    "constraintDelegateReadOnly",
    "delegationModels",
    "delegationNote",
    "delegationSubagentsLabel",
    "mainParallelNote",
    ...phase7MessageKeys,
  ])) {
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
for (const [rel, docContent] of [
  ["README.md", readmeContent],
  [path.join("docs", "PLUGIN_MIGRATION.md"), migrationDocContent],
]) {
  assertNoForbiddenPromptTerms(docContent, rel);
  for (const sentence of promptSentences) {
    assert.ok(
      !docContent.includes(sentence),
      `${rel} must not quote prompt sentence: ${sentence.slice(0, 60)}`,
    );
  }
  assert.ok(!/parallel[- ]dual/i.test(docContent), `${rel} must not contain legacy parallel dual wording`);
  assert.ok(!docContent.includes("[parallel dual: run both]"), `${rel} must not contain legacy dual marker`);
  assert.ok(!docContent.includes("Parallel dual-model review"), `${rel} must not contain legacy dual review wording`);
}
assert.ok(readmeContent.includes("Main model"));
assert.ok(readmeContent.includes("Subagents"));
assert.ok(readmeContent.includes("[main: run all]"));
assert.ok(readmeContent.includes("secondModels"));
assert.ok(readmeContent.includes("fallbacks"));
assert.ok(readmeContent.includes("dualModels"));
assert.ok(readmeContent.includes('role: "failover"'));
assert.ok(readmeContent.includes("main"));
assert.ok(migrationDocContent.length > 0);

// default subagents config: {}, legacy keys absent, removed debug helpers
assert.equal(api.importConfig(initialConfigJson).ok, true);
const defaultSubagentExport = JSON.parse(api.exportConfig());
assert.deepEqual(plain(defaultSubagentExport.subagents), {});
assert.deepEqual(plain(api.getConfig().subagents), {});
for (const legacyKey of ["secondModels", "fallbacks", "dualModels"]) {
  assert.equal(Object.prototype.hasOwnProperty.call(defaultSubagentExport, legacyKey), false);
  assert.equal(Object.prototype.hasOwnProperty.call(api.getConfig(), legacyKey), false);
}
assert.equal(api.secondModelFor, undefined);
assert.equal(api.dualModelEnabled, undefined);
assert.ok(!addonCode.includes("function secondModelFor"));
assert.ok(!addonCode.includes("function dualModelEnabled"));
for (const categoryId of ["review", "code", "auto", "unknown"]) {
  assert.deepEqual(plain(api.subagentEntriesFor(categoryId)), []);
  assert.deepEqual(plain(api.mainSubagents(categoryId)), []);
  assert.deepEqual(plain(api.failoverSubagents(categoryId)), []);
  assert.equal(api.subagentsEnabled(categoryId), false);
  assert.equal(api.runAllMainEnabled(categoryId), false);
  assert.deepEqual(plain(api.fallbackListFor(categoryId)), []);
}

// deleteMode and DOM-bound subagent UI/picker operations (source-level invariants)
function topLevelFunctionSource(name) {
  const re = new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n  \\}`);
  const match = re.exec(addonCode);
  assert.ok(match, `${name} implementation should exist`);
  return match[0];
}
const deleteModeBody = topLevelFunctionSource("deleteMode");
assert.ok(deleteModeBody.includes("delete config.subagents[modeId]"));
assert.ok(!deleteModeBody.includes("secondModels"));
assert.ok(!deleteModeBody.includes("fallbacks"));
const setSubagentsBody = topLevelFunctionSource("setSubagentsFor");
assert.ok(setSubagentsBody.includes("normalizeSubagentList(list)"));
assert.ok(setSubagentsBody.includes("if (clean.length) config.subagents[categoryId] = clean;"));
assert.ok(setSubagentsBody.includes("else delete config.subagents[categoryId];"));
assert.ok(setSubagentsBody.includes("return clean;"));
const modelEntryKeyBody = topLevelFunctionSource("modelEntryKey");
assert.ok(modelEntryKeyBody.includes("entry.label.trim().toLowerCase()"));
assert.ok(
  modelEntryKeyBody.includes('normalizeMeta(typeof entry.meta === "string" ? entry.meta.trim() : "").toLowerCase()'),
);
assert.ok(modelEntryKeyBody.includes("`${label}|${meta}`"));
const sameModelEntryBody = topLevelFunctionSource("sameModelEntry");
assert.ok(sameModelEntryBody.includes("return modelEntryKey(a) === modelEntryKey(b)"));
const sanitizeConfigBody = topLevelFunctionSource("sanitizeConfig");
assert.ok(sanitizeConfigBody.includes("const primaryKey = modelEntryKey(primary);"));
assert.ok(sanitizeConfigBody.includes("list = list.filter((entry) => modelEntryKey(entry) !== primaryKey);"));
assert.ok(sanitizeConfigBody.includes("if (!primaryKey || modelEntryKey(clean) !== primaryKey) mainEntry = clean;"));
assert.ok(sanitizeConfigBody.includes("if (primaryKey && modelEntryKey(clean) === primaryKey) continue;"));
const replaceFailoverBody = topLevelFunctionSource("replaceFailoverEntriesInPlace");
assert.ok(replaceFailoverBody.includes('if (entry.role === "failover")'));
assert.ok(replaceFailoverBody.includes("out.push(incoming[next]);"));
assert.ok(replaceFailoverBody.includes("out.push(entry);"));
assert.ok(replaceFailoverBody.includes("while (next < incoming.length)"));
const selectFallbackBody = topLevelFunctionSource("selectModelWithFallback");
assert.ok(
  selectFallbackBody.includes("replaceFailoverEntriesInPlace(subagentEntriesFor(categoryId), nextFailovers)"),
);
const performFailoverBody = topLevelFunctionSource("performFailoverRotation");
assert.ok(performFailoverBody.includes("replaceFailoverEntriesInPlace(subagentEntriesFor(categoryId), rotated)"));
const pickPrimaryBody = topLevelFunctionSource("pickModelForCategory");
assert.ok(pickPrimaryBody.includes('openPickerForCategory(categoryId, "primary")'));
assert.ok(pickPrimaryBody.includes("config.models[categoryId] = entry"));
assert.ok(pickPrimaryBody.includes("removeSubagentEqual(categoryId, entry)"));
const removeEqualBody = topLevelFunctionSource("removeSubagentEqual");
assert.ok(removeEqualBody.includes("!sameModelEntry(item, entry)"));
assert.ok(removeEqualBody.includes("setSubagentsFor(categoryId, next)"));
const conflictBody = topLevelFunctionSource("categoryHasModelConflict");
assert.ok(conflictBody.includes("sameModelEntry(primary, entry)"));
assert.ok(conflictBody.includes("index !== ignoreIndex && sameModelEntry(existing, entry)"));
const pickSubagentBody = topLevelFunctionSource("pickSubagentForCategory");
assert.ok(pickSubagentBody.includes('openPickerForCategory(categoryId, "subagent")'));
assert.ok(pickSubagentBody.includes("categoryHasModelConflict(categoryId, entry)"));
assert.ok(pickSubagentBody.includes('setSubagentNotice(categoryId, "subagentDuplicate")'));
assert.ok(pickSubagentBody.includes("list.length >= SUBAGENT_LIMIT"));
assert.ok(pickSubagentBody.includes('setSubagentNotice(categoryId, "subagentsMaxReached")'));
assert.ok(pickSubagentBody.includes('{ ...entry, role: "main" }'));
assert.ok(pickSubagentBody.includes('const clean = setSubagentsFor(categoryId, [...list, { ...entry, role: "main" }]);'));
assert.ok(pickSubagentBody.includes("if (!clean.some((item) => sameModelEntry(item, entry)))"));
assert.ok(pickSubagentBody.includes('setSubagentNotice(categoryId, "subagentDuplicate")'));
const addSubagentBody = topLevelFunctionSource("onAddSubagent");
assert.ok(addSubagentBody.includes("subagentEntriesFor(categoryId).length >= SUBAGENT_LIMIT"));
assert.ok(addSubagentBody.includes('setSubagentNotice(categoryId, "subagentsMaxReached")'));
assert.ok(addSubagentBody.includes("pickSubagentForCategory(categoryId)"));
const pickSubagentModelBody = topLevelFunctionSource("pickSubagentModel");
assert.ok(pickSubagentModelBody.includes('openPickerForCategory(categoryId, "subagent", index)'));
assert.ok(pickSubagentModelBody.includes("categoryHasModelConflict(categoryId, entry, index)"));
assert.ok(pickSubagentModelBody.includes('latest[index].role === "failover" ? "failover" : "main"'));
assert.ok(pickSubagentModelBody.includes("setSubagentsFor(categoryId, latest)"));
assert.ok(pickSubagentModelBody.includes("if (!clean[index] || !sameModelEntry(clean[index], entry))"));
assert.ok(pickSubagentModelBody.includes('setSubagentNotice(categoryId, "subagentDuplicate")'));
const removeSubagentBody = topLevelFunctionSource("removeSubagent");
assert.ok(removeSubagentBody.includes("index < 0 || index >= list.length"));
assert.ok(removeSubagentBody.includes("list.filter((_, i) => i !== index)"));
assert.ok(removeSubagentBody.includes("setSubagentsFor(categoryId"));
const setRoleBody = topLevelFunctionSource("setSubagentRole");
assert.ok(setRoleBody.includes('role === "failover" ? "failover" : "main"'));
assert.ok(setRoleBody.includes("list[index] = { ...list[index], role: nextRole }"));
assert.ok(setRoleBody.includes("setSubagentsFor(categoryId, list)"));
assert.ok(setRoleBody.includes("const token = { label: list[index].label, meta: list[index].meta };"));
assert.ok(setRoleBody.includes("if (!clean.some((item) => sameModelEntry(item, token)))"));
assert.ok(setRoleBody.includes('setSubagentNotice(categoryId, "subagentDuplicate")'));
const moveBody = topLevelFunctionSource("moveSubagent");
assert.ok(moveBody.includes("const target = index + delta"));
assert.ok(moveBody.includes("target < 0 || target >= list.length"));
assert.ok(moveBody.includes("next.splice(target, 0, item)"));
const pickerBody = topLevelFunctionSource("openPickerForCategory");
assert.ok(pickerBody.includes('pickingSlot = slot === "subagent" ? "subagent" : "primary"'));
assert.ok(pickerBody.includes('pickingSlot = "primary"'));
assert.ok(pickerBody.includes("pickingSubagentIndex ="));
assert.ok(pickerBody.includes("subagentIndex = -1"));
assert.ok(
  pickerBody.includes(
    'pickingSlot === "subagent" && Number.isInteger(subagentIndex) && subagentIndex >= 0 ? subagentIndex : -1',
  ),
);
assert.ok(pickerBody.includes("pickingSubagentIndex = -1"));
const renderSubagentsBody = topLevelFunctionSource("renderSubagentsForCategory");
for (const marker of [
  '"data-t3cm-subagent-action": "pick"',
  '"data-t3cm-subagent-action": "remove"',
  '"data-t3cm-subagent-action": "role-main"',
  '"data-t3cm-subagent-action": "role-failover"',
  '"data-t3cm-subagent-action": "move-up"',
  '"data-t3cm-subagent-action": "move-down"',
  '"data-t3cm-subagent-role": role',
  '"data-t3cm-subagent-index": i',
  "t3cm-subagent-row",
  'role: "radiogroup"',
  "L(\"subagentRoleAria\")",
  "L(\"subagentRoleMain\")",
  "L(\"subagentRoleFailover\")",
  "L(\"subagentMainHint\")",
  "L(\"subagentFailoverHint\")",
  "L(\"subagentRemove\")",
  "L(\"subagentMoveUp\")",
  "L(\"subagentMoveDown\")",
  "L(\"subagentsEmpty\")",
  "L(\"subagentsMaxReached\")",
  "setSubagentRole(categoryId, i, \"main\")",
  "setSubagentRole(categoryId, i, \"failover\")",
  "pickSubagentModel(categoryId, i)",
  "removeSubagent(categoryId, i)",
  "moveSubagent(categoryId, i, -1)",
  "moveSubagent(categoryId, i, 1)",
  "disabled: i === 0",
  "disabled: i === list.length - 1",
  'const pickingSubagent = pickingCategory === categoryId && pickingSlot === "subagent" ? pickingSubagentIndex : -2',
  'addBtn.classList.toggle("is-picking", pickingSubagent === -1)',
  '"t3cm-model-btn t3cm-subagent-model-btn" + (pickingSubagent === i ? " is-picking" : "")',
  'const maxLimitText = L("subagentsMaxReached")',
  "if (atLimit && notice !== maxLimitText)",
  'tabindex: role === "main" ? "0" : "-1"',
  'tabindex: role === "failover" ? "0" : "-1"',
  '"aria-checked": role === "main" ? "true" : "false"',
  '"aria-checked": role === "failover" ? "true" : "false"',
  "onkeydown: (event) => handleSubagentRoleKeydown(event, categoryId, i, role)",
]) {
  assert.ok(renderSubagentsBody.includes(marker), `renderSubagentsForCategory missing DOM marker ${marker}`);
}
const roleKeydownBody = topLevelFunctionSource("handleSubagentRoleKeydown");
for (const marker of [
  'key === "ArrowLeft"',
  'key === "ArrowUp"',
  'key === "Home"',
  'key === "ArrowRight"',
  'key === "ArrowDown"',
  'key === "End"',
  'nextRole = "main"',
  'nextRole = "failover"',
  "event.preventDefault()",
  "focusSubagentRoleButton(categoryId, index, nextRole)",
]) {
  assert.ok(roleKeydownBody.includes(marker), `handleSubagentRoleKeydown missing marker ${marker}`);
}
const delegationLineForBody = topLevelFunctionSource("delegationModelLineFor");
assert.ok(delegationLineForBody.includes("function delegationModelLineFor(categoryId)"));
assert.ok(delegationLineForBody.includes("const primary = models[categoryId];"));
assert.ok(delegationLineForBody.includes("const mains = mainSubagents(categoryId);"));
assert.ok(delegationLineForBody.includes("const fails = failoverSubagents(categoryId);"));
assert.ok(delegationLineForBody.includes("if (!hasPrimary && !mains.length) return null;"));
const delegationLinesBody = topLevelFunctionSource("delegationModelLines");
assert.ok(delegationLinesBody.includes("const line = delegationModelLineFor(categoryId);"));
const updateDelegationBody = topLevelFunctionSource("updateDelegationUi");
assert.ok(updateDelegationBody.includes('const line = delegationModelLineFor(categoryId) || "";'));
assert.ok(updateDelegationBody.includes("const requiresMain = !hasPrimary && !mains.length && fails.length > 0;"));
assert.ok(updateDelegationBody.includes("const warning = unmapped || requiresMain;"));
assert.ok(updateDelegationBody.includes('"t3cm-hint t3cm-delegation-warning"'));
assert.ok(updateDelegationBody.includes('L("subagentRequiresMain")'));
assert.ok(!updateDelegationBody.includes("startsWith"));

// CSS invariants: picking highlight, desktop >=24px, mobile >=44px, dead slot meta class removed
assert.ok(!addonCode.includes("t3cm-slot-meta"));
assert.ok(!addonCss.includes("t3cm-slot-meta"));
assert.ok(/\.t3cm-model-btn\.is-picking\s*\{[^}]*border-color:\s*var\(--primary\);/.test(addonCss));
assert.ok(/\.t3cm-subagent-model-btn\.is-picking\s*\{[^}]*border-color:\s*var\(--primary\);/.test(addonCss));
assert.ok(/\.t3cm-subagent-add\.is-picking\s*\{[^}]*border-color:\s*var\(--primary\);/.test(addonCss));
assert.ok(/\.t3cm-role-btn\s*\{[^}]*height:\s*24px;[^}]*min-height:\s*24px;[^}]*min-width:\s*24px;/.test(addonCss));
assert.ok(
  /\.t3cm-subagent-icon\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;/.test(
    addonCss,
  ),
);
assert.ok(/\.t3cm-subagent-add\s*\{[^}]*height:\s*24px;[^}]*min-height:\s*24px;/.test(addonCss));
assert.ok(/\.t3cm-subagent-model-btn\s*\{[^}]*min-height:\s*28px;/.test(addonCss));
assert.ok(/\.t3cm-subagent-remove\s*\{[^}]*width:\s*28px;[^}]*min-height:\s*28px;/.test(addonCss));
const mobileSubagentCss = addonCss.slice(addonCss.lastIndexOf("@media (max-width: 820px)"));
assert.ok(mobileSubagentCss.length > 0, "phase-7 mobile media block should exist");
assert.ok(/\.t3cm-role-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/.test(mobileSubagentCss));
assert.ok(
  /\.t3cm-subagent-icon\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/.test(
    mobileSubagentCss,
  ),
);
assert.ok(/\.t3cm-subagent-model-btn\s*\{[^}]*min-height:\s*44px;/.test(mobileSubagentCss));
assert.ok(/\.t3cm-subagent-remove\s*\{[^}]*width:\s*44px;[^}]*min-height:\s*44px;/.test(mobileSubagentCss));
assert.ok(/\.t3cm-subagent-add\s*\{[^}]*min-height:\s*44px;/.test(mobileSubagentCss));
assert.ok(addonCode.includes('L("mainModelLabel")'));
assert.ok(addonCode.includes('L("subagentsLabel")'));
assert.ok(addonCode.includes('L("subagentAdd")'));
assert.ok(addonCode.includes('L("subagentMainBadge"'));
assert.ok(addonCode.includes('L("subagentFailoverBadge"'));
assert.ok(addonCode.includes('L("delegationSubagentsLabel")'));
assert.ok(addonCode.includes('L(entry.role === "failover" ? "subagentRoleFailover" : "subagentRoleMain")'));

// subagents config sanitize: valid entries, roles, trimming, 120-char cap, dedupe, active non-auto only
const subSanitizeCfg = JSON.parse(initialConfigJson);
subSanitizeCfg.removedModes = ["tester"];
subSanitizeCfg.customModes = [{ id: "custom-audit", label: "Audit", desc: "", prompt: "" }];
subSanitizeCfg.models = {
  review: { label: "Rev", meta: "Prov A" },
  code: { label: "Code", meta: "Prov B" },
  orchestrator: { label: "Orch", meta: "Prov O" },
  tester: { label: "Tst", meta: "Prov E" },
};
subSanitizeCfg.subagents = {
  review: [
    { label: " Rev2 ", meta: " Prov C ", role: "failover" },
    { label: "rev2", meta: "prov c", role: "main" },
    { label: "Rev2", meta: "Other", role: "main" },
    { label: "NoRole", meta: 42 },
    { label: "InvalidRole", meta: "M", role: "weird" },
    { label: "UpperRole", meta: "M", role: "FAILOVER" },
    { label: "ValidMain", meta: "M", role: "main" },
    null,
    "string",
    { label: 123, meta: "x" },
    { label: "   ", meta: "x" },
    { meta: "nometa" },
  ],
  code: [
    { label: "C".repeat(150), meta: "M".repeat(150), role: "failover" },
    { label: "  Trimmed  ", meta: "  Meta  ", role: "main" },
  ],
  orchestrator: [{ label: "OrchSub", meta: "", role: "failover" }],
  "custom-audit": [{ label: "CustomSub", meta: "CM", role: "main" }],
  tester: [{ label: "InactiveSub", meta: "", role: "main" }],
  auto: [{ label: "AutoSub", meta: "", role: "main" }],
  bogus: [{ label: "BogusSub", meta: "", role: "main" }],
  fast: "not-an-array",
  explorer: { label: "NotAList", meta: "", role: "main" },
  plan: null,
};
assert.equal(api.importConfig(JSON.stringify(subSanitizeCfg)).ok, true);
const sanitizedSubagents = plain(api.getConfig().subagents);
assert.deepEqual(sanitizedSubagents.review, [
  { label: "Rev2", meta: "Prov C", role: "failover" },
  { label: "Rev2", meta: "Other", role: "main" },
  { label: "NoRole", meta: "", role: "main" },
  { label: "InvalidRole", meta: "M", role: "main" },
  { label: "UpperRole", meta: "M", role: "main" },
  { label: "ValidMain", meta: "M", role: "main" },
]);
assert.equal(sanitizedSubagents.review.length, 6);
assert.deepEqual(sanitizedSubagents.code, [
  { label: "C".repeat(120), meta: "M".repeat(120), role: "failover" },
  { label: "Trimmed", meta: "Meta", role: "main" },
]);
assert.equal(sanitizedSubagents.code[0].label.length, 120);
assert.equal(sanitizedSubagents.code[0].meta.length, 120);
assert.deepEqual(sanitizedSubagents.orchestrator, [{ label: "OrchSub", meta: "", role: "failover" }]);
assert.deepEqual(sanitizedSubagents["custom-audit"], [{ label: "CustomSub", meta: "CM", role: "main" }]);
for (const droppedId of ["tester", "auto", "bogus", "fast", "explorer", "plan"]) {
  assert.equal(
    Object.prototype.hasOwnProperty.call(sanitizedSubagents, droppedId),
    false,
    `${droppedId} subagents should be dropped`,
  );
}
assert.deepEqual(Object.keys(sanitizedSubagents).sort(), ["code", "custom-audit", "orchestrator", "review"]);
assert.deepEqual(JSON.parse(api.exportConfig()).subagents, sanitizedSubagents);

// subagents config: max 8 entries per category, order preserved
const maxSubCfg = JSON.parse(initialConfigJson);
maxSubCfg.models = { code: { label: "Code", meta: "P" } };
maxSubCfg.subagents = {
  code: Array.from({ length: 12 }, (_, i) => ({
    label: `S${i + 1}`,
    meta: `M${i + 1}`,
    role: i % 2 === 0 ? "main" : "failover",
  })),
};
assert.equal(api.importConfig(JSON.stringify(maxSubCfg)).ok, true);
const maxSanitized = plain(api.getConfig().subagents.code);
assert.equal(maxSanitized.length, 8);
assert.deepEqual(maxSanitized.map((entry) => entry.label), ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"]);
assert.deepEqual(maxSanitized.map((entry) => entry.meta), ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"]);
assert.deepEqual(maxSanitized.map((entry) => entry.role), [
  "main",
  "failover",
  "main",
  "failover",
  "main",
  "failover",
  "main",
  "failover",
]);
assert.deepEqual(maxSanitized[0], { label: "S1", meta: "M1", role: "main" });
assert.deepEqual(maxSanitized[7], { label: "S8", meta: "M8", role: "failover" });

// subagents config: non-object/array containers reset to {}, non-array category lists dropped, empty lists omitted
const subContainerArrayCfg = JSON.parse(initialConfigJson);
subContainerArrayCfg.subagents = [{ label: "X", meta: "", role: "main" }];
assert.equal(api.importConfig(JSON.stringify(subContainerArrayCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});
const subContainerJunkCfg = JSON.parse(initialConfigJson);
subContainerJunkCfg.subagents = "junk";
assert.equal(api.importConfig(JSON.stringify(subContainerJunkCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});
const subNonArrayListCfg = JSON.parse(initialConfigJson);
subNonArrayListCfg.models = { code: { label: "C", meta: "M" } };
subNonArrayListCfg.subagents = {
  code: { label: "X", meta: "", role: "main" },
  review: "nope",
  plan: 42,
  explorer: [],
};
assert.equal(api.importConfig(JSON.stringify(subNonArrayListCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});
assert.equal(Object.prototype.hasOwnProperty.call(api.getConfig().subagents, "explorer"), false);

// subagents export/import round-trip; explicit subagents take precedence over legacy keys
const subRoundTripCfg = JSON.parse(initialConfigJson);
subRoundTripCfg.models = {
  review: { label: "Rev", meta: "Prov A" },
  code: { label: "Code", meta: "Prov B" },
};
subRoundTripCfg.subagents = {
  review: [
    { label: "Rev2", meta: "Prov C", role: "main" },
    { label: "F1", meta: "M1", role: "failover" },
  ],
  code: [{ label: "C1", meta: "M2", role: "failover" }],
};
subRoundTripCfg.secondModels = { review: { label: "LegacyIgnored", meta: "X" } };
subRoundTripCfg.fallbacks = { code: [{ label: "LegacyFallback", meta: "Y" }] };
subRoundTripCfg.dualModels = { review: true, code: true };
assert.equal(api.importConfig(JSON.stringify(subRoundTripCfg)).ok, true);
const subRoundTripExported = api.exportConfig();
const subRoundTripParsed = JSON.parse(subRoundTripExported);
assert.deepEqual(subRoundTripParsed.subagents, {
  review: [
    { label: "Rev2", meta: "Prov C", role: "main" },
    { label: "F1", meta: "M1", role: "failover" },
  ],
  code: [{ label: "C1", meta: "M2", role: "failover" }],
});
for (const legacyKey of ["secondModels", "fallbacks", "dualModels"]) {
  assert.equal(Object.prototype.hasOwnProperty.call(subRoundTripParsed, legacyKey), false);
  assert.equal(Object.prototype.hasOwnProperty.call(api.getConfig(), legacyKey), false);
}
assert.equal(api.importConfig(subRoundTripExported).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), subRoundTripParsed.subagents);

// explicit empty subagents {} also wins over legacy keys (all categories)
const subEmptyPrecedenceCfg = JSON.parse(initialConfigJson);
subEmptyPrecedenceCfg.models = { review: { label: "Rev", meta: "Prov A" } };
subEmptyPrecedenceCfg.subagents = {};
subEmptyPrecedenceCfg.secondModels = { review: { label: "S1", meta: "MS" } };
subEmptyPrecedenceCfg.fallbacks = { review: [{ label: "F1", meta: "M1" }] };
subEmptyPrecedenceCfg.dualModels = { review: true };
assert.equal(api.importConfig(JSON.stringify(subEmptyPrecedenceCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});
const subEmptyPrecedenceExport = JSON.parse(api.exportConfig());
assert.deepEqual(subEmptyPrecedenceExport.subagents, {});
for (const legacyKey of ["secondModels", "fallbacks", "dualModels"]) {
  assert.equal(Object.prototype.hasOwnProperty.call(subEmptyPrecedenceExport, legacyKey), false);
}

// localStorage load sanitization of subagents (dedupe, meta normalization, inactive/auto dropped, legacy precedence)
const freshSubLoaded = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    models: { review: { label: "Rev", meta: "Prov A" } },
    subagents: {
      review: [
        { label: " Rev2 ", meta: "Prov C", role: "failover" },
        { label: "rev2", meta: "prov c", role: "main" },
        { label: "MetaNum", meta: 42 },
      ],
      bogus: [{ label: "BogusSecond", meta: "", role: "main" }],
      auto: [{ label: "AutoSub", meta: "", role: "main" }],
      plan: "junk",
    },
    secondModels: { review: { label: "LegacySecond", meta: "L" } },
    fallbacks: { review: [{ label: "LegacyFallback", meta: "L" }] },
    dualModels: { review: true },
  }),
});
assert.deepEqual(plain(freshSubLoaded.api.getConfig().subagents), {
  review: [
    { label: "Rev2", meta: "Prov C", role: "failover" },
    { label: "MetaNum", meta: "", role: "main" },
  ],
});
const freshSubExport = JSON.parse(freshSubLoaded.api.exportConfig());
for (const legacyKey of ["secondModels", "fallbacks", "dualModels"]) {
  assert.equal(Object.prototype.hasOwnProperty.call(freshSubExport, legacyKey), false);
}
assert.deepEqual(freshSubExport.subagents, {
  review: [
    { label: "Rev2", meta: "Prov C", role: "failover" },
    { label: "MetaNum", meta: "", role: "main" },
  ],
});

// legacy migration: secondModels -> main, fallbacks -> failover, primary-equal/invalid entries skipped
const legacyComboCfg = JSON.parse(initialConfigJson);
legacyComboCfg.models = {
  review: { label: "Rev", meta: "Prov A" },
  code: { label: "Code", meta: "Prov B" },
  plan: { label: "Plan", meta: "Prov P" },
};
delete legacyComboCfg.subagents;
legacyComboCfg.secondModels = {
  review: { label: " Rev2 ", meta: " Prov C " },
  code: { label: "Code", meta: "Prov B" },
  plan: { label: " Plan ", meta: " Prov P " },
};
legacyComboCfg.fallbacks = {
  review: [
    { label: "F1", meta: "M1" },
    { label: "F2", meta: "M2" },
    { label: "f1", meta: "m1" },
  ],
  code: [
    { label: "Code", meta: "Prov B" },
    { label: "C1", meta: "M3" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(legacyComboCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {
  review: [
    { label: "Rev2", meta: "Prov C", role: "main" },
    { label: "F1", meta: "M1", role: "failover" },
    { label: "F2", meta: "M2", role: "failover" },
  ],
  code: [{ label: "C1", meta: "M3", role: "failover" }],
});
const legacyComboExport = JSON.parse(api.exportConfig());
for (const legacyKey of ["secondModels", "fallbacks", "dualModels"]) {
  assert.equal(Object.prototype.hasOwnProperty.call(legacyComboExport, legacyKey), false);
  assert.equal(Object.prototype.hasOwnProperty.call(api.getConfig(), legacyKey), false);
}

// legacy dualModels true + fallbacks: first valid fallback promoted to main, rest failover
const legacyDualCfg = JSON.parse(initialConfigJson);
legacyDualCfg.models = {
  review: { label: "Rev", meta: "Prov A" },
  code: { label: "Code", meta: "Prov B" },
  plan: { label: "Plan", meta: "Prov P" },
};
delete legacyDualCfg.subagents;
legacyDualCfg.dualModels = { review: true, code: false, plan: true };
legacyDualCfg.fallbacks = {
  review: [
    null,
    { label: 123, meta: "x" },
    { label: "   ", meta: "" },
    { label: "Rev", meta: "Prov A" },
    { label: "F1", meta: "M1" },
    { label: "F2", meta: "M2" },
  ],
  code: [
    { label: "C1", meta: "M3" },
    { label: "C2", meta: "M4" },
  ],
  plan: [],
};
assert.equal(api.importConfig(JSON.stringify(legacyDualCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {
  review: [
    { label: "F1", meta: "M1", role: "main" },
    { label: "F2", meta: "M2", role: "failover" },
  ],
  code: [
    { label: "C1", meta: "M3", role: "failover" },
    { label: "C2", meta: "M4", role: "failover" },
  ],
});
assert.equal(Object.prototype.hasOwnProperty.call(api.getConfig().subagents, "plan"), false);

// legacy dualModels true without valid fallbacks: no subagents; primary-equal-only fallbacks skipped
const legacyDualEmptyCfg = JSON.parse(initialConfigJson);
legacyDualEmptyCfg.models = { review: { label: "Rev", meta: "Prov A" } };
delete legacyDualEmptyCfg.subagents;
legacyDualEmptyCfg.dualModels = { review: true };
legacyDualEmptyCfg.fallbacks = {
  review: [
    { label: "Rev", meta: "Prov A" },
    { label: " Rev ", meta: " Prov A " },
  ],
};
assert.equal(api.importConfig(JSON.stringify(legacyDualEmptyCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});
const legacyDualNoFallbackCfg = JSON.parse(initialConfigJson);
legacyDualNoFallbackCfg.models = { review: { label: "Rev", meta: "Prov A" } };
delete legacyDualNoFallbackCfg.subagents;
legacyDualNoFallbackCfg.dualModels = { review: true };
legacyDualNoFallbackCfg.fallbacks = {};
assert.equal(api.importConfig(JSON.stringify(legacyDualNoFallbackCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});

// legacy dualModels true with explicit secondModels: secondModels main wins, fallbacks stay failover
const legacyPrecedenceCfg = JSON.parse(initialConfigJson);
legacyPrecedenceCfg.models = { review: { label: "Rev", meta: "Prov A" } };
delete legacyPrecedenceCfg.subagents;
legacyPrecedenceCfg.secondModels = { review: { label: "S1", meta: "MS" } };
legacyPrecedenceCfg.dualModels = { review: true };
legacyPrecedenceCfg.fallbacks = { review: [{ label: "F1", meta: "M1" }, { label: "F2", meta: "M2" }] };
assert.equal(api.importConfig(JSON.stringify(legacyPrecedenceCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents.review), [
  { label: "S1", meta: "MS", role: "main" },
  { label: "F1", meta: "M1", role: "failover" },
  { label: "F2", meta: "M2", role: "failover" },
]);
assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(api.exportConfig()), "dualModels"), false);

// localStorage load legacy migration: dualModels/secondModels/fallbacks combined; old keys dropped from export
const legacyLoaded = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    models: {
      review: { label: "Rev", meta: "Prov A" },
      code: { label: "Code", meta: "Prov B" },
    },
    dualModels: { review: true },
    secondModels: { code: { label: "CSecond", meta: "MS" } },
    fallbacks: {
      review: [{ label: "F1", meta: "M1" }, { label: "F2", meta: "M2" }],
      code: [{ label: "C1", meta: "M3" }],
    },
  }),
});
assert.deepEqual(plain(legacyLoaded.api.getConfig().subagents), {
  review: [
    { label: "F1", meta: "M1", role: "main" },
    { label: "F2", meta: "M2", role: "failover" },
  ],
  code: [
    { label: "CSecond", meta: "MS", role: "main" },
    { label: "C1", meta: "M3", role: "failover" },
  ],
});
const legacyLoadedExport = JSON.parse(legacyLoaded.api.exportConfig());
for (const legacyKey of ["secondModels", "fallbacks", "dualModels"]) {
  assert.equal(Object.prototype.hasOwnProperty.call(legacyLoadedExport, legacyKey), false);
}
assert.deepEqual(legacyLoadedExport.subagents, {
  review: [
    { label: "F1", meta: "M1", role: "main" },
    { label: "F2", meta: "M2", role: "failover" },
  ],
  code: [
    { label: "CSecond", meta: "MS", role: "main" },
    { label: "C1", meta: "M3", role: "failover" },
  ],
});

// legacy migration when raw.subagents is a junk container falls back to secondModels/fallbacks
const legacyJunkSubCfg = JSON.parse(initialConfigJson);
legacyJunkSubCfg.models = { review: { label: "Rev", meta: "Prov A" } };
legacyJunkSubCfg.subagents = ["junk"];
legacyJunkSubCfg.fallbacks = { review: [{ label: "F1", meta: "M1" }] };
assert.equal(api.importConfig(JSON.stringify(legacyJunkSubCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {
  review: [{ label: "F1", meta: "M1", role: "failover" }],
});

// explicit subagents equal to the category primary are dropped via unified modelEntryKey
// (case-insensitive label, meta-normalized so A·B and A · B match)
const explicitPrimaryFilterCfg = JSON.parse(initialConfigJson);
explicitPrimaryFilterCfg.models = { review: { label: "Gemini Neon", meta: "A · B" } };
explicitPrimaryFilterCfg.subagents = {
  review: [
    { label: " Gemini Neon ", meta: "a·b", role: "main" },
    { label: "gemini neon", meta: "A·B", role: "failover" },
    { label: "GEMINI NEON", meta: "a · b", role: "failover" },
    { label: "Gemini Neon", meta: "Other", role: "main" },
    { label: "Gemini Spark", meta: "A·B", role: "failover" },
    { label: "", meta: "x", role: "main" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(explicitPrimaryFilterCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents.review), [
  { label: "Gemini Neon", meta: "Other", role: "main" },
  { label: "Gemini Spark", meta: "A·B", role: "failover" },
]);
assert.deepEqual(plain(api.subagentEntriesFor("review")).map((entry) => entry.label), [
  "Gemini Neon",
  "Gemini Spark",
]);
assert.deepEqual(plain(api.mainSubagents("review")), [{ label: "Gemini Neon", meta: "Other", role: "main" }]);
assert.deepEqual(plain(api.failoverSubagents("review")), [{ label: "Gemini Spark", meta: "A·B", role: "failover" }]);

// explicit subagents with empty primary meta: only same label+empty meta is dropped
const explicitEmptyMetaCfg = JSON.parse(initialConfigJson);
explicitEmptyMetaCfg.models = { review: { label: "Model One", meta: "" } };
explicitEmptyMetaCfg.subagents = {
  review: [
    { label: " model one ", meta: "", role: "main" },
    { label: "Model One", meta: "Provider", role: "main" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(explicitEmptyMetaCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents.review), [
  { label: "Model One", meta: "Provider", role: "main" },
]);

// legacy migration primary skip aligned with unified modelEntryKey (case-insensitive + meta normalized)
const legacyPrimaryMetaCfg = JSON.parse(initialConfigJson);
legacyPrimaryMetaCfg.models = { review: { label: "Gemini Neon", meta: "A · B" } };
delete legacyPrimaryMetaCfg.subagents;
legacyPrimaryMetaCfg.secondModels = { review: { label: " GEMINI NEON ", meta: "a·b" } };
legacyPrimaryMetaCfg.fallbacks = {
  review: [
    { label: "gemini neon", meta: "A·B" },
    { label: "Gemini Spark", meta: "A·B" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(legacyPrimaryMetaCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents.review), [
  { label: "Gemini Spark", meta: "A·B", role: "failover" },
]);

// unified modelEntryKey dedupe: label case-insensitive, meta normalized (A·B == A · B)
const unifiedDedupeCfg = JSON.parse(initialConfigJson);
unifiedDedupeCfg.models = { review: { label: "Rev", meta: "Prov A" } };
unifiedDedupeCfg.subagents = {
  review: [
    { label: "gemini neon", meta: "A·B", role: "main" },
    { label: "Gemini Neon", meta: "A · B", role: "failover" },
    { label: "GEMINI NEON", meta: "a · b", role: "failover" },
    { label: "Gemini Neon", meta: "Other", role: "failover" },
    { label: "Gemini Neon", meta: "", role: "main" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(unifiedDedupeCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents.review), [
  { label: "gemini neon", meta: "A·B", role: "main" },
  { label: "Gemini Neon", meta: "Other", role: "failover" },
  { label: "Gemini Neon", meta: "", role: "main" },
]);
assert.deepEqual(plain(api.subagentEntriesFor("review")).map((entry) => entry.role), [
  "main",
  "failover",
  "main",
]);

// localStorage load path applies the same explicit primary filter and unified dedupe
const loadedPrimaryFilter = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    models: { review: { label: "Gemini Neon", meta: "A · B" } },
    subagents: {
      review: [
        { label: "gemini neon", meta: "A·B", role: "failover" },
        { label: "Gemini Neon", meta: "A·B", role: "main" },
        { label: "Gemini Neon", meta: "Other", role: "main" },
      ],
    },
  }),
});
assert.deepEqual(plain(loadedPrimaryFilter.api.getConfig().subagents.review), [
  { label: "Gemini Neon", meta: "Other", role: "main" },
]);

// helpers: subagentEntriesFor/mainSubagents/failoverSubagents preserve order, role normalization, fallbackListFor only failover
const helperCfg = JSON.parse(initialConfigJson);
helperCfg.models = { review: { label: "Rev", meta: "Prov A" } };
helperCfg.subagents = {
  review: [
    { label: "M1", meta: "B", role: "main" },
    { label: "F1", meta: "C", role: "failover" },
    { label: "M2", meta: "D", role: "main" },
    { label: "F2", meta: "E", role: "failover" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(helperCfg)).ok, true);
assert.deepEqual(plain(api.subagentEntriesFor("review")), [
  { label: "M1", meta: "B", role: "main" },
  { label: "F1", meta: "C", role: "failover" },
  { label: "M2", meta: "D", role: "main" },
  { label: "F2", meta: "E", role: "failover" },
]);
assert.deepEqual(plain(api.mainSubagents("review")), [
  { label: "M1", meta: "B", role: "main" },
  { label: "M2", meta: "D", role: "main" },
]);
assert.deepEqual(plain(api.failoverSubagents("review")), [
  { label: "F1", meta: "C", role: "failover" },
  { label: "F2", meta: "E", role: "failover" },
]);
assert.equal(api.subagentsEnabled("review"), true);
assert.equal(api.runAllMainEnabled("review"), true);
assert.deepEqual(plain(api.fallbackListFor("review")), [
  { label: "F1", meta: "C" },
  { label: "F2", meta: "E" },
]);
assert.equal(api.subagentsEnabled("code"), false);
assert.equal(api.runAllMainEnabled("code"), false);
assert.deepEqual(plain(api.fallbackListFor("code")), []);
assert.equal(api.subagentsEnabled("auto"), false);
assert.equal(api.runAllMainEnabled("unknown"), false);
assert.deepEqual(plain(api.subagentEntriesFor("auto")), []);
assert.deepEqual(plain(api.subagentEntriesFor(undefined)), []);
assert.deepEqual(plain(api.mainSubagents("unknown")), []);
assert.deepEqual(plain(api.failoverSubagents("unknown")), []);

const onlyFailoverCfg = JSON.parse(initialConfigJson);
onlyFailoverCfg.models = { review: { label: "Rev", meta: "Prov A" } };
onlyFailoverCfg.subagents = { review: [{ label: "F1", meta: "C", role: "failover" }] };
assert.equal(api.importConfig(JSON.stringify(onlyFailoverCfg)).ok, true);
assert.equal(api.subagentsEnabled("review"), true);
assert.equal(api.runAllMainEnabled("review"), false);
assert.deepEqual(plain(api.mainSubagents("review")), []);
assert.deepEqual(plain(api.failoverSubagents("review")), [{ label: "F1", meta: "C", role: "failover" }]);
assert.deepEqual(plain(api.fallbackListFor("review")), [{ label: "F1", meta: "C" }]);

const onlyMainCfg = JSON.parse(initialConfigJson);
onlyMainCfg.models = { review: { label: "Rev", meta: "Prov A" } };
onlyMainCfg.subagents = { review: [{ label: "M1", meta: "B", role: "main" }] };
assert.equal(api.importConfig(JSON.stringify(onlyMainCfg)).ok, true);
assert.equal(api.subagentsEnabled("review"), true);
assert.equal(api.runAllMainEnabled("review"), true);
assert.deepEqual(plain(api.mainSubagents("review")), [{ label: "M1", meta: "B", role: "main" }]);
assert.deepEqual(plain(api.failoverSubagents("review")), []);
assert.deepEqual(plain(api.fallbackListFor("review")), []);

const roleCaseCfg = JSON.parse(initialConfigJson);
roleCaseCfg.models = { review: { label: "Rev", meta: "Prov A" } };
roleCaseCfg.subagents = {
  review: [
    { label: "Upper", meta: "", role: "FAILOVER" },
    { label: "Mixed", meta: "", role: "Failover" },
    { label: "Lower", meta: "", role: "failover" },
    { label: "Missing", meta: "" },
    { label: "NullRole", meta: "", role: null },
    { label: "NumRole", meta: "", role: 7 },
  ],
};
assert.equal(api.importConfig(JSON.stringify(roleCaseCfg)).ok, true);
assert.deepEqual(plain(api.subagentEntriesFor("review")).map((entry) => entry.role), [
  "main",
  "main",
  "failover",
  "main",
  "main",
  "main",
]);
assert.deepEqual(plain(api.mainSubagents("review")).map((entry) => entry.label), [
  "Upper",
  "Mixed",
  "Missing",
  "NullRole",
  "NumRole",
]);
assert.deepEqual(plain(api.failoverSubagents("review")).map((entry) => entry.label), ["Lower"]);

const removedHelperCfg = JSON.parse(initialConfigJson);
removedHelperCfg.removedModes = ["review"];
removedHelperCfg.models = { review: { label: "Rev", meta: "Prov A" } };
removedHelperCfg.subagents = { review: [{ label: "M1", meta: "B", role: "main" }] };
assert.equal(api.importConfig(JSON.stringify(removedHelperCfg)).ok, true);
assert.deepEqual(plain(api.subagentEntriesFor("review")), []);
assert.equal(api.subagentsEnabled("review"), false);
assert.equal(api.runAllMainEnabled("review"), false);

// selectModelWithFallback: rotates only failover subagents, preserving main subagents
const selectionMainCtx = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    models: { code: { label: "Primary", meta: "A" } },
    subagents: {
      code: [
        { label: "M1", meta: "MM1", role: "main" },
        { label: "F1", meta: "MF1", role: "failover" },
        { label: "M2", meta: "MM2", role: "main" },
        { label: "F2", meta: "MF2", role: "failover" },
      ],
    },
  }),
  "t3code:coding-modes:models:v1": JSON.stringify([
    { label: "M1", meta: "MM1" },
    { label: "F1", meta: "MF1" },
    { label: "F2", meta: "MF2" },
  ]),
});
assert.equal(await selectionMainCtx.api.selectModelWithFallback("code", { quiet: true }), true);
assert.deepEqual(plain(selectionMainCtx.api.getConfig().models.code), { label: "F1", meta: "MF1" });
assert.deepEqual(plain(selectionMainCtx.api.getConfig().subagents.code), [
  { label: "M1", meta: "MM1", role: "main" },
  { label: "Primary", meta: "A", role: "failover" },
  { label: "M2", meta: "MM2", role: "main" },
  { label: "F2", meta: "MF2", role: "failover" },
]);
const selectionMainStats = selectionMainCtx.api.getBridgeStats();
assert.equal(selectionMainStats.failovers, 1);
assert.equal(selectionMainStats.recentFailovers.length, 1);
assert.equal(selectionMainStats.recentFailovers[0].from, "Primary");
assert.equal(selectionMainStats.recentFailovers[0].to, "F1");
assert.equal(selectionMainStats.recentFailovers[0].reason, "selection-fallback");
assert.equal(selectionMainStats.recentFailovers[0].category, "code");
assert.deepEqual(plain(selectionMainCtx.api.mainSubagents("code")), [
  { label: "M1", meta: "MM1", role: "main" },
  { label: "M2", meta: "MM2", role: "main" },
]);
assert.deepEqual(plain(selectionMainCtx.api.fallbackListFor("code")), [
  { label: "Primary", meta: "A" },
  { label: "F2", meta: "MF2" },
]);

const mainOnlySelectionCtx = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    models: { code: { label: "Primary", meta: "A" } },
    subagents: { code: [{ label: "M1", meta: "MM1", role: "main" }] },
  }),
  "t3code:coding-modes:models:v1": JSON.stringify([{ label: "M1", meta: "MM1" }]),
});
assert.equal(await mainOnlySelectionCtx.api.selectModelWithFallback("code", { quiet: true }), false);
assert.deepEqual(plain(mainOnlySelectionCtx.api.getConfig().models.code), { label: "Primary", meta: "A" });
assert.deepEqual(plain(mainOnlySelectionCtx.api.getConfig().subagents.code), [
  { label: "M1", meta: "MM1", role: "main" },
]);
assert.equal(mainOnlySelectionCtx.api.getBridgeStats().failovers, 0);

api.resetBridgeStats();
assert.equal(api.importConfig(JSON.stringify(onlyMainCfg)).ok, true);
assert.equal(await api.selectModelWithFallback("review", { quiet: true }), true);
assert.deepEqual(plain(api.getConfig().models.review), { label: "Rev", meta: "Prov A" });
assert.deepEqual(plain(api.getConfig().subagents.review), [{ label: "M1", meta: "B", role: "main" }]);
assert.equal(api.getBridgeStats().failovers, 0);
assert.deepEqual(plain(api.getBridgeStats().recentFailovers), []);

// runtime failover (handleIncomingFrameForFailover + failoverNextModel) rotates only failover subagents, keeps mains
api.resetBridgeStats();
const runtimeMainCfg = JSON.parse(initialConfigJson);
runtimeMainCfg.mode = "code";
runtimeMainCfg.models = { code: { label: "Primary", meta: "A" } };
runtimeMainCfg.subagents = {
  code: [
    { label: "M1", meta: "MM1", role: "main" },
    { label: "F1", meta: "MF1", role: "failover" },
    { label: "M2", meta: "MM2", role: "main" },
    { label: "F2", meta: "MF2", role: "failover" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(runtimeMainCfg)).ok, true);
assert.equal(
  api.handleIncomingFrameForFailover(
    JSON.stringify({ type: "run.updated", status: "failed", runId: "main-run-1", modelSelection: {} }),
  ),
  true,
);
assert.deepEqual(plain(api.getConfig().models.code), { label: "F1", meta: "MF1" });
assert.deepEqual(plain(api.getConfig().subagents.code), [
  { label: "M1", meta: "MM1", role: "main" },
  { label: "F2", meta: "MF2", role: "failover" },
  { label: "M2", meta: "MM2", role: "main" },
  { label: "Primary", meta: "A", role: "failover" },
]);
const runtimeMainStats = api.getBridgeStats();
assert.equal(runtimeMainStats.failovers, 1);
assert.equal(runtimeMainStats.recentFailovers[0].from, "Primary");
assert.equal(runtimeMainStats.recentFailovers[0].to, "F1");
assert.equal(runtimeMainStats.recentFailovers[0].reason, "failed");
assert.equal(runtimeMainStats.recentFailovers[0].category, "code");

api.resetBridgeStats();
assert.equal(api.importConfig(JSON.stringify(runtimeMainCfg)).ok, true);
const manualMainFailover = api.failoverNextModel("code", "manual-main");
assert.deepEqual(plain(manualMainFailover), { from: "Primary", to: "F1", reason: "manual-main" });
assert.deepEqual(plain(api.getConfig().models.code), { label: "F1", meta: "MF1" });
assert.deepEqual(plain(api.getConfig().subagents.code), [
  { label: "M1", meta: "MM1", role: "main" },
  { label: "F2", meta: "MF2", role: "failover" },
  { label: "M2", meta: "MM2", role: "main" },
  { label: "Primary", meta: "A", role: "failover" },
]);

api.resetBridgeStats();
const runtimeMainOnlyCfg = JSON.parse(initialConfigJson);
runtimeMainOnlyCfg.mode = "code";
runtimeMainOnlyCfg.models = { code: { label: "Primary", meta: "A" } };
runtimeMainOnlyCfg.subagents = { code: [{ label: "M1", meta: "MM1", role: "main" }] };
assert.equal(api.importConfig(JSON.stringify(runtimeMainOnlyCfg)).ok, true);
assert.equal(
  api.handleIncomingFrameForFailover(
    JSON.stringify({ type: "run.updated", status: "failed", runId: "main-only-run", modelSelection: {} }),
  ),
  false,
);
assert.deepEqual(plain(api.getConfig().models.code), { label: "Primary", meta: "A" });
assert.deepEqual(plain(api.getConfig().subagents.code), [{ label: "M1", meta: "MM1", role: "main" }]);
assert.equal(api.getBridgeStats().failovers, 0);
assert.equal(api.failoverNextModel("code", "main-only-manual"), null);
api.resetBridgeStats();

// in-place failover rotation: interleaved main/failover list keeps main positions/order and
// rotates failover entries within the original failover slots (selection + runtime + manual)
const interleavedSubagents = [
  { label: "A1", meta: "MA1", role: "main" },
  { label: "F1", meta: "MF1", role: "failover" },
  { label: "A2", meta: "MA2", role: "main" },
  { label: "F2", meta: "MF2", role: "failover" },
  { label: "F3", meta: "MF3", role: "failover" },
];
const interleavedSelectionCtx = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    models: { code: { label: "Primary", meta: "A" } },
    subagents: { code: interleavedSubagents },
  }),
  "t3code:coding-modes:models:v1": JSON.stringify([
    { label: "F1", meta: "MF1" },
    { label: "F2", meta: "MF2" },
    { label: "F3", meta: "MF3" },
  ]),
});
assert.equal(await interleavedSelectionCtx.api.selectModelWithFallback("code", { quiet: true }), true);
assert.deepEqual(plain(interleavedSelectionCtx.api.getConfig().models.code), { label: "F1", meta: "MF1" });
assert.deepEqual(plain(interleavedSelectionCtx.api.getConfig().subagents.code), [
  { label: "A1", meta: "MA1", role: "main" },
  { label: "Primary", meta: "A", role: "failover" },
  { label: "A2", meta: "MA2", role: "main" },
  { label: "F2", meta: "MF2", role: "failover" },
  { label: "F3", meta: "MF3", role: "failover" },
]);
assert.deepEqual(
  plain(interleavedSelectionCtx.api.subagentEntriesFor("code")).map((entry) => `${entry.role}:${entry.label}`),
  ["main:A1", "failover:Primary", "main:A2", "failover:F2", "failover:F3"],
);
assert.deepEqual(plain(interleavedSelectionCtx.api.mainSubagents("code")), [
  { label: "A1", meta: "MA1", role: "main" },
  { label: "A2", meta: "MA2", role: "main" },
]);
assert.deepEqual(plain(interleavedSelectionCtx.api.fallbackListFor("code")), [
  { label: "Primary", meta: "A" },
  { label: "F2", meta: "MF2" },
  { label: "F3", meta: "MF3" },
]);
const interleavedSelectionStats = interleavedSelectionCtx.api.getBridgeStats();
assert.equal(interleavedSelectionStats.failovers, 1);
assert.equal(interleavedSelectionStats.recentFailovers[0].from, "Primary");
assert.equal(interleavedSelectionStats.recentFailovers[0].to, "F1");
assert.equal(interleavedSelectionStats.recentFailovers[0].reason, "selection-fallback");

const interleavedRuntimeCfg = JSON.parse(initialConfigJson);
interleavedRuntimeCfg.mode = "code";
interleavedRuntimeCfg.models = { code: { label: "Primary", meta: "A" } };
interleavedRuntimeCfg.subagents = { code: interleavedSubagents };
api.resetBridgeStats();
assert.equal(api.importConfig(JSON.stringify(interleavedRuntimeCfg)).ok, true);
assert.equal(
  api.handleIncomingFrameForFailover(
    JSON.stringify({ type: "run.updated", status: "failed", runId: "interleaved-run-1", modelSelection: {} }),
  ),
  true,
);
assert.deepEqual(plain(api.getConfig().models.code), { label: "F1", meta: "MF1" });
assert.deepEqual(plain(api.getConfig().subagents.code), [
  { label: "A1", meta: "MA1", role: "main" },
  { label: "F2", meta: "MF2", role: "failover" },
  { label: "A2", meta: "MA2", role: "main" },
  { label: "F3", meta: "MF3", role: "failover" },
  { label: "Primary", meta: "A", role: "failover" },
]);
assert.deepEqual(
  plain(api.subagentEntriesFor("code")).map((entry) => `${entry.role}:${entry.label}`),
  ["main:A1", "failover:F2", "main:A2", "failover:F3", "failover:Primary"],
);
assert.deepEqual(plain(api.mainSubagents("code")), [
  { label: "A1", meta: "MA1", role: "main" },
  { label: "A2", meta: "MA2", role: "main" },
]);
assert.deepEqual(plain(api.fallbackListFor("code")), [
  { label: "F2", meta: "MF2" },
  { label: "F3", meta: "MF3" },
  { label: "Primary", meta: "A" },
]);
const interleavedRuntimeStats = api.getBridgeStats();
assert.equal(interleavedRuntimeStats.failovers, 1);
assert.equal(interleavedRuntimeStats.recentFailovers[0].from, "Primary");
assert.equal(interleavedRuntimeStats.recentFailovers[0].to, "F1");
assert.equal(interleavedRuntimeStats.recentFailovers[0].reason, "failed");

api.resetBridgeStats();
assert.equal(api.importConfig(JSON.stringify(interleavedRuntimeCfg)).ok, true);
const interleavedManualFailover = api.failoverNextModel("code", "manual-interleaved");
assert.deepEqual(plain(interleavedManualFailover), {
  from: "Primary",
  to: "F1",
  reason: "manual-interleaved",
});
assert.deepEqual(plain(api.getConfig().models.code), { label: "F1", meta: "MF1" });
assert.deepEqual(plain(api.getConfig().subagents.code), [
  { label: "A1", meta: "MA1", role: "main" },
  { label: "F2", meta: "MF2", role: "failover" },
  { label: "A2", meta: "MA2", role: "main" },
  { label: "F3", meta: "MF3", role: "failover" },
  { label: "Primary", meta: "A", role: "failover" },
]);
assert.deepEqual(
  plain(api.subagentEntriesFor("code")).map((entry) => `${entry.role}:${entry.label}`),
  ["main:A1", "failover:F2", "main:A2", "failover:F3", "failover:Primary"],
);
assert.deepEqual(plain(api.fallbackListFor("code")), [
  { label: "F2", meta: "MF2" },
  { label: "F3", meta: "MF3" },
  { label: "Primary", meta: "A" },
]);
api.resetBridgeStats();

// delegationModelLines: primary-only format (no marker, no failover suffix)
function delegationLinesFor(cfg) {
  assert.equal(api.importConfig(JSON.stringify(cfg)).ok, true);
  return plain(api.delegationModelLines());
}
const primaryOnlyCfg = JSON.parse(initialConfigJson);
primaryOnlyCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
primaryOnlyCfg.subagents = {};
assert.deepEqual(delegationLinesFor(primaryOnlyCfg), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
]);

// delegationModelLines: primary + failover only -> primary target, failover suffix, no marker
const failoverOnlyLineCfg = JSON.parse(initialConfigJson);
failoverOnlyLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
failoverOnlyLineCfg.subagents = {
  review: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "failover" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "failover" },
  ],
};
assert.deepEqual(delegationLinesFor(failoverOnlyLineCfg), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen); failover: DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash), Gemini Carbon (antigravity/gemini-4-carbon)",
]);

// delegationModelLines: failover-only category without primary is omitted (inactive without a main model)
const failoverNoPrimaryCfg = JSON.parse(initialConfigJson);
failoverNoPrimaryCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
failoverNoPrimaryCfg.subagents = {
  code: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "failover" }],
};
assert.deepEqual(delegationLinesFor(failoverNoPrimaryCfg), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
]);
const failoverNoPrimaryOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(!failoverNoPrimaryOrchBlock.includes("Code / implementation ->"));
assert.ok(!failoverNoPrimaryOrchBlock.includes("[main: run all]"));
assertNoForbiddenPromptTerms(failoverNoPrimaryOrchBlock, "orchestrator prompt with failover-only no-primary category");

// delegationModelLines: per-category helper handles two custom modes sharing the same label
const sameLabelDelegationCfg = JSON.parse(initialConfigJson);
sameLabelDelegationCfg.customModes = [
  { id: "custom-audit-a", label: "Audit", desc: "", prompt: "" },
  { id: "custom-audit-b", label: "Audit", desc: "", prompt: "" },
];
sameLabelDelegationCfg.models = {
  "custom-audit-a": { label: "Gemini Hydrogen", meta: "Antigravity" },
  "custom-audit-b": { label: "Gemini Carbon", meta: "Antigravity" },
};
sameLabelDelegationCfg.subagents = {
  "custom-audit-a": [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" }],
};
assert.deepEqual(delegationLinesFor(sameLabelDelegationCfg), [
  "Audit -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
  "Audit -> Gemini Carbon (antigravity/gemini-4-carbon)",
]);

// delegationModelLines: one main subagent -> that model + marker, primary not listed
const oneMainLineCfg = JSON.parse(initialConfigJson);
oneMainLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
oneMainLineCfg.subagents = {
  review: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" }],
};
const oneMainLines = delegationLinesFor(oneMainLineCfg);
assert.deepEqual(oneMainLines, [
  "Review / debug -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
]);
assert.ok(!oneMainLines[0].includes("Gemini Hydrogen"));
assert.ok(!oneMainLines[0].includes("; failover:"));

// delegationModelLines: multiple main subagents joined with ' + ' + marker
const multiMainLineCfg = JSON.parse(initialConfigJson);
multiMainLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
multiMainLineCfg.subagents = {
  review: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "main" },
  ],
};
const multiMainLines = delegationLinesFor(multiMainLineCfg);
assert.deepEqual(multiMainLines, [
  "Review / debug -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) + Gemini Carbon (antigravity/gemini-4-carbon) [main: run all]",
]);
assert.ok(multiMainLines[0].includes(" + "));
assert.ok(multiMainLines[0].endsWith("[main: run all]"));

// delegationModelLines: main + failover preserves role ordering; interleaved array order is normalized per role
const mixedRolesLineCfg = JSON.parse(initialConfigJson);
mixedRolesLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
mixedRolesLineCfg.subagents = {
  review: [
    { label: "Gemini Carbon", meta: "Antigravity", role: "failover" },
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
    { label: "Gemini Neon", meta: "Antigravity", role: "failover" },
    { label: "Claude Haiku 5.5", meta: "OpenCode Go", role: "main" },
  ],
};
assert.deepEqual(delegationLinesFor(mixedRolesLineCfg), [
  "Review / debug -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) + Claude Haiku 5.5 (opencode/opencode-go/claude-haiku-5-5) [main: run all]; failover: Gemini Carbon (antigravity/gemini-4-carbon), Gemini Neon (antigravity/gemini-4-neon)",
]);

// delegationModelLines: three failovers all listed in order
const threeFailoverLineCfg = JSON.parse(initialConfigJson);
threeFailoverLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
threeFailoverLineCfg.subagents = {
  review: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "failover" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "failover" },
    { label: "Gemini Neon", meta: "Antigravity", role: "failover" },
  ],
};
assert.deepEqual(delegationLinesFor(threeFailoverLineCfg), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen); failover: DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash), Gemini Carbon (antigravity/gemini-4-carbon), Gemini Neon (antigravity/gemini-4-neon)",
]);

// delegationModelLines: unresolved main/failover targets render (unmapped: ...) and shortcut noise is stripped
const unresolvedSubLineCfg = JSON.parse(initialConfigJson);
unresolvedSubLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
unresolvedSubLineCfg.subagents = {
  review: [
    { label: "Mystery Main", meta: "Unknown Provider", role: "main" },
    { label: "Mystery Fail", meta: "Unknown Provider", role: "failover" },
  ],
};
assert.deepEqual(delegationLinesFor(unresolvedSubLineCfg), [
  "Review / debug -> Mystery Main (unmapped: Unknown Provider) [main: run all]; failover: Mystery Fail (unmapped: Unknown Provider)",
]);
const noisySubLineCfg = JSON.parse(initialConfigJson);
noisySubLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
noisySubLineCfg.subagents = {
  review: [{ label: "Gemini Neon · Ctrl+9", meta: "Antigravity · Antigravity", role: "main" }],
};
const noisySubLines = delegationLinesFor(noisySubLineCfg);
assert.deepEqual(noisySubLines, [
  "Review / debug -> Gemini Neon (antigravity/gemini-4-neon) [main: run all]",
]);
assert.ok(!noisySubLines.some((line) => line.includes("Ctrl+")));

// delegationModelLines: mixed categories, unchanged categories without subagents, missing primary handling
const mixedLinesCfg = JSON.parse(initialConfigJson);
mixedLinesCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
  plan: { label: "Gemini Neon", meta: "Antigravity" },
  fast: { label: "Claude Haiku 5.5", meta: "OpenCode Go" },
  tester: null,
};
mixedLinesCfg.subagents = {
  review: [{ label: "Mystery Second", meta: "Unknown Provider", role: "main" }],
  plan: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" }],
  code: [{ label: "Gemini Hydrogen", meta: "Antigravity", role: "failover" }],
  tester: [{ label: "TesterFailover", meta: "Unknown", role: "failover" }],
};
const mixedLines = delegationLinesFor(mixedLinesCfg);
assert.deepEqual(mixedLines, [
  "Plan / analysis -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
  "Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash); failover: Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
  "Review / debug -> Mystery Second (unmapped: Unknown Provider) [main: run all]",
  "Fast / simple -> Claude Haiku 5.5 (opencode/opencode-go/claude-haiku-5-5)",
]);
assert.ok(!mixedLines.some((line) => line.startsWith("Tester")));
assert.ok(!mixedLines.some((line) => line.startsWith("Code / implementation") && line.includes("[main: run all]")));
assert.ok(!mixedLines.some((line) => line.includes("[parallel dual: run both]")));

const mainOnlyNoPrimaryCfg = JSON.parse(initialConfigJson);
mainOnlyNoPrimaryCfg.models = { review: null };
mainOnlyNoPrimaryCfg.subagents = {
  review: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" }],
};
assert.deepEqual(delegationLinesFor(mainOnlyNoPrimaryCfg), [
  "Review / debug -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
]);

// mainParallelNote: appended to orchestrator prompt when ANY active category has main subagents
const mainActiveCfg = JSON.parse(initialConfigJson);
mainActiveCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
  orchestrator: { label: "Orchestrator (Neon)", meta: "Antigravity" },
};
mainActiveCfg.subagents = {
  review: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "failover" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(mainActiveCfg)).ok, true);
const mainOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(mainOrchBlock.includes("Task-model delegation mapping"));
assert.ok(
  mainOrchBlock.includes(
    "Review / debug -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]; failover: Gemini Carbon (antigravity/gemini-4-carbon)",
  ),
);
assert.ok(mainOrchBlock.includes("[main: run all]"));
assert.ok(mainOrchBlock.includes("; failover: "));
assert.ok(mainOrchBlock.includes(enMainParallelNote));
assert.ok(mainOrchBlock.includes("never run main subagents sequentially"));
assert.ok(!mainOrchBlock.includes("[parallel dual: run both]"));
assertNoForbiddenPromptTerms(mainOrchBlock, "EN orchestrator prompt with main subagents");

// mainParallelNote absent when only failover subagents exist or no subagents at all
const failoverOnlyPromptCfg = JSON.parse(initialConfigJson);
failoverOnlyPromptCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
failoverOnlyPromptCfg.subagents = {
  review: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "failover" }],
};
assert.equal(api.importConfig(JSON.stringify(failoverOnlyPromptCfg)).ok, true);
const failoverOnlyOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(
  failoverOnlyOrchBlock.includes(
    "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen); failover: DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)",
  ),
);
assert.ok(!failoverOnlyOrchBlock.includes("[main: run all]"));
assert.ok(!failoverOnlyOrchBlock.includes(enMainParallelNote));
assertNoForbiddenPromptTerms(failoverOnlyOrchBlock, "orchestrator prompt with failover only");
assert.equal(api.importConfig(initialConfigJson).ok, true);
const noSubOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(!noSubOrchBlock.includes("[main: run all]"));
assert.ok(!noSubOrchBlock.includes(enMainParallelNote));
assertNoForbiddenPromptTerms(noSubOrchBlock, "orchestrator prompt without subagents");

// main subagents on the orchestrator category itself also enable the note; removed categories do not
const orchestratorMainCfg = JSON.parse(initialConfigJson);
orchestratorMainCfg.models = { orchestrator: { label: "Orchestrator (Neon)", meta: "Antigravity" } };
orchestratorMainCfg.subagents = {
  orchestrator: [{ label: "Gemini Hydrogen", meta: "Antigravity", role: "main" }],
};
assert.equal(api.importConfig(JSON.stringify(orchestratorMainCfg)).ok, true);
const orchestratorMainBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(orchestratorMainBlock.includes("[main: run all]"));
assert.ok(orchestratorMainBlock.includes(enMainParallelNote));
assert.ok(
  orchestratorMainBlock.includes(
    "Orchestrator / subagents -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) [main: run all]",
  ),
);
assertNoForbiddenPromptTerms(orchestratorMainBlock, "orchestrator prompt with main subagent on orchestrator");
const removedMainCfg = JSON.parse(initialConfigJson);
removedMainCfg.removedModes = ["review"];
removedMainCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
removedMainCfg.subagents = {
  review: [{ label: "Gemini Carbon", meta: "Antigravity", role: "main" }],
};
assert.equal(api.importConfig(JSON.stringify(removedMainCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});
const removedMainBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(!removedMainBlock.includes("[main: run all]"));
assert.ok(!removedMainBlock.includes(enMainParallelNote));

// non-orchestrator modes never receive the delegation mapping or mainParallelNote
assert.equal(api.importConfig(JSON.stringify(mainActiveCfg)).ok, true);
for (const modeId of ["plan", "explorer", "code", "tester", "review", "fast"]) {
  const block = api.withModeInstruction("hello", modeId).split(closeTag)[0];
  assert.ok(block.length > 0, `${modeId} block should not be empty`);
  assert.ok(!block.includes("[main: run all]"), `${modeId} must not include main marker`);
  assert.ok(!block.includes(enMainParallelNote), `${modeId} must not include main parallel note`);
  assert.ok(!block.includes("Task-model delegation mapping"), `${modeId} must not include mapping header`);
  assertNoForbiddenPromptTerms(block, `${modeId} prompt with main subagents active`);
}

// auto mode with main subagents: only auto-orchestrator gets marker + note
const mainAutoCfg = JSON.parse(JSON.stringify(mainActiveCfg));
mainAutoCfg.mode = "auto";
assert.equal(api.importConfig(JSON.stringify(mainAutoCfg)).ok, true);
const autoReviewWithMain = api.previewInjection("fix bug");
assert.ok(autoReviewWithMain.startsWith('<t3cm-mode-instructions mode="review" data-selected-mode="auto">\n'));
assert.ok(autoReviewWithMain.endsWith(`${closeTag}\n\nfix bug`));
assert.ok(!autoReviewWithMain.includes("[main: run all]"));
assert.ok(!autoReviewWithMain.includes(enMainParallelNote));
assertNoForbiddenPromptTerms(autoReviewWithMain.split(closeTag)[0], "auto review prompt with main subagent");
const autoCodeWithMain = api.previewInjection("hello");
assert.ok(autoCodeWithMain.startsWith('<t3cm-mode-instructions mode="code" data-selected-mode="auto">\n'));
assert.ok(!autoCodeWithMain.includes("[main: run all]"));
assert.ok(!autoCodeWithMain.includes(enMainParallelNote));
assertNoForbiddenPromptTerms(autoCodeWithMain.split(closeTag)[0], "auto code prompt with main subagent");
const autoOrchWithMain = api.previewInjection("delegate subagent work");
assert.ok(autoOrchWithMain.startsWith('<t3cm-mode-instructions mode="orchestrator" data-selected-mode="auto">\n'));
assert.ok(autoOrchWithMain.endsWith(`${closeTag}\n\ndelegate subagent work`));
const autoOrchBlock = autoOrchWithMain.split(closeTag)[0];
assert.ok(autoOrchBlock.includes("Task-model delegation mapping"));
assert.ok(autoOrchBlock.includes("[main: run all]"));
assert.ok(autoOrchBlock.includes(enMainParallelNote));
assert.ok(
  autoOrchBlock.includes(
    "Review / debug -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]; failover: Gemini Carbon (antigravity/gemini-4-carbon)",
  ),
);
assertNoForbiddenPromptTerms(autoOrchBlock, "auto orchestrator prompt with main subagents");
const mainAutoDispatch = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame(
      {
        type: "message.dispatch",
        commandId: "main-auto",
        threadId: "t",
        messageId: "m",
        text: "delegate subagent work",
        attachments: [],
      },
      901,
    ),
  ),
);
assert.ok(mainAutoDispatch.payload.text.startsWith('<t3cm-mode-instructions mode="orchestrator" data-selected-mode="auto">\n'));
assert.ok(mainAutoDispatch.payload.text.endsWith(`${closeTag}\n\ndelegate subagent work`));
assert.ok(mainAutoDispatch.payload.text.includes("[main: run all]"));
assert.ok(mainAutoDispatch.payload.text.includes(enMainParallelNote));

// PL localization of mainParallelNote and header; DE/other locales fall back to EN
const mainPlCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(mainActiveCfg) }, { lang: "pl" });
const mainPlBlock = mainPlCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(mainPlBlock.includes(plMainParallelNote));
assert.ok(mainPlBlock.includes(localeMessage("pl", "delegationModels")));
assert.ok(mainPlBlock.includes("[main: run all]"));
assert.ok(mainPlBlock.includes("JEDNĄ delegację subagenta"));
assert.ok(mainPlBlock.includes("równolegle"));
assert.ok(mainPlBlock.includes("sekwencyjnie"));
assert.ok(!mainPlBlock.includes(enMainParallelNote));
assert.ok(mainPlBlock.includes("failover"));
assertNoForbiddenPromptTerms(mainPlBlock, "PL orchestrator prompt with main subagents");
const mainDeCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(mainActiveCfg) }, { lang: "de" });
const mainDeBlock = mainDeCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(mainDeBlock.includes(enMainParallelNote));
assert.ok(mainDeBlock.includes(localeMessage("de", "mainParallelNote")));
assert.equal(localeMessage("de", "mainParallelNote"), enMainParallelNote);
assertNoForbiddenPromptTerms(mainDeBlock, "DE fallback orchestrator prompt with main subagents");

// all locales: injected orchestrator/review/auto blocks carry localized header/note and no forbidden host tool names
for (const localeId of localeIds) {
  const localeCtx = loadFreshAddon(
    { "t3code:coding-modes:v2": JSON.stringify(mainAutoCfg) },
    { lang: localeId },
  );
  const localeApi = localeCtx.api;
  const localeOrchBlock = localeApi.withModeInstruction("x", "orchestrator").split(closeTag)[0];
  const localeReviewBlock = localeApi.withModeInstruction("fix bug", "review").split(closeTag)[0];
  const localeAutoReviewBlock = localeApi.previewInjection("fix bug").split(closeTag)[0];
  const localeAutoOrchBlock = localeApi.previewInjection("delegate subagent work").split(closeTag)[0];
  const header = localeMessage(localeId, "delegationModels");
  const note = localeMessage(localeId, "mainParallelNote");
  assert.ok(header.length > 0, `delegation header empty (${localeId})`);
  assert.ok(note.length > 0, `main parallel note empty (${localeId})`);
  assert.ok(!/\bmcp\b/i.test(note), `main parallel note mentions MCP (${localeId})`);
  assert.ok(!/\btool\b/i.test(note), `main parallel note mentions tool (${localeId})`);
  assert.ok(!/\bfield\b/i.test(note), `main parallel note mentions field (${localeId})`);
  assert.ok(
    localeOrchBlock.includes(header),
    `delegation header missing in orchestrator block (${localeId})`,
  );
  assert.ok(
    localeOrchBlock.includes(note),
    `main parallel note missing in orchestrator block (${localeId})`,
  );
  assert.ok(
    localeOrchBlock.includes(localeMessage(localeId, "constraintDelegateReadOnly")),
    `read-only delegation constraint missing in orchestrator block (${localeId})`,
  );
  assert.ok(localeOrchBlock.includes("[main: run all]"), `main marker missing in orchestrator block (${localeId})`);
  assert.ok(localeAutoOrchBlock.includes(note), `main parallel note missing in auto orchestrator block (${localeId})`);
  assert.ok(localeAutoOrchBlock.includes(header), `delegation header missing in auto orchestrator block (${localeId})`);
  assert.ok(localeAutoOrchBlock.includes("[main: run all]"), `main marker missing in auto orchestrator block (${localeId})`);
  assert.ok(
    !localeReviewBlock.includes(note),
    `main parallel note must not appear in review block (${localeId})`,
  );
  assert.ok(!localeReviewBlock.includes(header), `delegation header must not appear in review block (${localeId})`);
  assert.ok(!localeReviewBlock.includes("[main: run all]"), `review block has main marker (${localeId})`);
  assert.ok(
    !localeAutoReviewBlock.includes(note),
    `main parallel note must not appear in auto review block (${localeId})`,
  );
  assert.ok(
    !localeAutoReviewBlock.includes(header),
    `delegation header must not appear in auto review block (${localeId})`,
  );
  assert.ok(!localeAutoReviewBlock.includes("[main: run all]"), `auto review block has main marker (${localeId})`);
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
