import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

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

const mode = api.getConfig().mode;
const openTag = `<t3cm-mode-instructions mode="${mode}">`;
const closeTag = "</t3cm-mode-instructions>";

// withModeInstruction
const wrapped = api.withModeInstruction("hello world", mode);
assert.ok(wrapped.startsWith(`${openTag}\n`));
assert.ok(wrapped.endsWith(`${closeTag}\n\nhello world`));
assert.equal(api.withModeInstruction("/help", mode), "/help");
assert.equal(api.withModeInstruction("/compact", mode), "/compact");
assert.equal(api.withModeInstruction("", mode), "");
assert.equal(api.withModeInstruction("   ", mode), "   ");
assert.equal(api.withModeInstruction(wrapped, mode), wrapped);

// orchestrator prompt: T3 subagent tools + panel task-model mapping
const orchWrapped = api.withModeInstruction("fix bug", "orchestrator");
const orchOpenTag = '<t3cm-mode-instructions mode="orchestrator">';
assert.ok(orchWrapped.startsWith(`${orchOpenTag}\n`));
assert.ok(orchWrapped.endsWith(`${closeTag}\n\nfix bug`));
const orchBlock = orchWrapped.slice(0, orchWrapped.indexOf(closeTag));
assert.ok(orchBlock.includes("orchestrator_capabilities"));
assert.ok(orchBlock.includes("delegate_task"));
assert.ok(orchBlock.includes("interactionMode: \"plan\""));
assert.ok(orchBlock.includes("Review / debug -> Gemini Hydrogen (Antigravity)"));
assert.ok(orchBlock.includes("Code / implementation -> DeepSeek V4.1 Flash 1214 (OpenCode Go)"));
assert.ok(!orchBlock.includes("Plan / analysis ->"));
const codeWrapped = api.withModeInstruction("fix bug", "code");
const codeBlock = codeWrapped.slice(0, codeWrapped.indexOf(closeTag));
assert.ok(!codeBlock.includes("Review / debug -> Gemini Hydrogen (Antigravity)"));
assert.ok(!codeBlock.includes("Task-model delegation mapping"));

// transformOutgoingWsFrame: message.dispatch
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
assert.ok(dispatchOut.payload.text.startsWith(`${openTag}\n`));
assert.ok(dispatchOut.payload.text.endsWith(`${closeTag}\n\nfix bug`));
assert.deepEqual(dispatchOut.payload.attachments, []);

// queued-run.edit
const queuedOut = JSON.parse(
  api.transformOutgoingWsFrame(dispatchFrame({ type: "queued-run.edit", commandId: "c2", text: "edit queued" }, 2)),
);
assert.ok(queuedOut.payload.text.endsWith(`${closeTag}\n\nedit queued`));

// thread.create with initialMessage.text
const createdOut = JSON.parse(
  api.transformOutgoingWsFrame(
    dispatchFrame({ type: "thread.create", threadId: "t", initialMessage: { messageId: "m", text: "first message" } }, 3),
  ),
);
assert.ok(createdOut.payload.initialMessage.text.startsWith(`${openTag}\n`));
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
assert.ok(launchOut.payload.initialMessage.text.startsWith(`${openTag}\n`));
assert.ok(launchOut.payload.initialMessage.text.endsWith(`${closeTag}\n\nhello`));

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
const blockFor = (text) => `${openTag}\nSome prompt\n${closeTag}\n\n${text}`;
assert.equal(incomingText(blockFor("fix bug")), "fix bug");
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

console.log("mode-prompt-bridge tests: OK");
