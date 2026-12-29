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

// Phase 6/9 prompt invariants: default prompts/notes/docs/non-orchestrator blocks must stay generic (no host tool names);
// host tool/field terms are allowed ONLY inside the runtime host delegation directive of Orchestrator prompts.
const forbiddenPromptTerms = [
  "code-review-graph",
  "orchestrator_capabilities",
  "delegate_task",
  "ask-agy",
  "interactionMode",
  "target.providerInstanceId",
  "target.model",
  "target.options",
  "driverKind",
  "spawn_agent",
  "create_threads",
  "t3_thread_launch",
  "t3_thread_send",
  "schedule_task",
  "vibe-orchestrator",
];
const alwaysForbiddenPromptTerms = [
  "code-review-graph",
  "ask-agy",
  "vibe-orchestrator",
];
const HOST_DELEGATION_DIRECTIVE_HEADER_EN = "HOST DELEGATION DIRECTIVE (overrides generic delegation wording):";
const HOST_DELEGATION_DIRECTIVE_HEADER_PL = "DYREKTYWA DELEGACJI HOSTA (nadpisuje ogólne sformułowania o delegacji):";
const expectedLeafParagraphEn =
  '[LEAF SUBAGENT — NESTED DELEGATION FORBIDDEN] You are a leaf subagent. Do NOT call delegate_task, task, subagent, spawn_agent, Task, Agent, create_threads, t3_thread_launch, t3_thread_send, schedule_task or workflow tools (e.g. "workflow") — any subagent/delegation tool is forbidden. Do NOT create, launch or message threads, schedule tasks, run workflows or delegate any part of this task. Perform all the work yourself and return a complete final report.';
const expectedLeafParagraphPl =
  '[SUBAGENT LIŚCIOWY — DELEGOWANIE ZABRONIONE] Jesteś subagentem liściowym. NIE wywołuj delegate_task, task, subagent, spawn_agent, Task, Agent, create_threads, t3_thread_launch, t3_thread_send, schedule_task ani narzędzi workflow (np. "workflow") — każde narzędzie delegacji subagentów jest zabronione. NIE twórz, nie uruchamiaj ani nie wysyłaj wiadomości do wątków, nie planuj zadań, nie uruchamiaj workflow i NIE deleguj żadnej części tego zadania. Wykonaj całą pracę samodzielnie i zwróć kompletny raport końcowy.';
const expectedLeafLockRuleEn =
  `(8) LEAF SUBAGENTS (mandatory lock): every task text you pass to delegate_task MUST begin with this exact paragraph: '${expectedLeafParagraphEn}' Also: never include instructions or permission allowing a child to delegate further, create/launch/message threads, schedule tasks or run workflows; if a child asks to spawn subagents, deny it. This prevents nested subagent chains.`;
const expectedLeafLockRulePl =
  `(8) SUBAGENCI LIŚCIOWI (obowiązkowa blokada): każde pole "task" przekazywane do delegate_task MUSI zaczynać się od dokładnie tego akapitu: '${expectedLeafParagraphPl}' Dodatkowo: nigdy nie dawaj dziecku uprawnień ani polecenia delegowania dalej, tworzenia/uruchamiania/wysyłania wiadomości do wątków, planowania zadań ani uruchamiania workflow; jeśli dziecko poprosi o uruchomienie subagentów, odmów. Zapobiega to zagnieżdżonym łańcuchom subagentów.`;
const expectedHostDirectiveBaseEn =
  "HOST DELEGATION DIRECTIVE (overrides generic delegation wording):\n" +
  "(1) For EVERY subagent delegation ALWAYS use the host T3 tool 'delegate_task' with an explicit target object — INCLUDING children that target the SAME provider as the current session model; this mode instruction overrides the host/default preference for provider-native subagent tools. NEVER use provider-native delegation tools such as 'subagent' / Task / Agent, 'task', or 'spawn_agent' — they are single-provider only and silently run the wrong model for other providers.\n" +
  "(2) Read the exact ids from each mapping target above: text in parentheses 'provider/model' means target.providerInstanceId = provider (before the first slash) and target.model = model (everything after the first slash; handles multi-slash ids like opencode/opencode-go/deepseek-v4.1-flash). Verify that providerInstanceId exists in the orchestrator_capabilities providers list (match by driverKind if the instance id differs); if it is unavailable, say so and never invent an id. If a mapping target is shown as (unmapped: ...), do not guess — resolve it via orchestrator_capabilities or report it as unavailable. When switching provider, pass target.options: [] (or {}) to clear inherited parent options unless the mapping specifies options.\n" +
  "    Example: 'Gemini Hydrogen (antigravity/gemini-4-hydrogen)' -> target: {\"providerInstanceId\":\"antigravity\",\"model\":\"gemini-4-hydrogen\"}.\n" +
  "(3) Pass role (implementation | review | test | research | design | general) and interactionMode: \"plan\" for read-only roles — e.g. Plan/Review/Explorer -> interactionMode: \"plan\" with role research/review/design as appropriate, Code -> implementation, Tester -> test, Fast -> general; isolation: \"shared\" unless a separate worktree is needed, and matching options when the mapping indicates them.\n" +
  "(4) Call orchestrator_capabilities once per thread before the first delegation (call it again only after an error or a provider change).\n" +
  "(5) If a line lists 2+ main targets with [main: run all], issue 2+ SEPARATE delegate_task calls in the same parallel batch (one per target); never pick one, never wait for one before starting the next, never use native subagent/task tools as a substitute.\n" +
  "(6) Only if a delegate_task fails or its model is unavailable, retry that delegation with the next listed failover target.\n" +
  "(7) When starting delegates, use descriptive titles including the model name so the visible child thread shows the actual target model.";
const expectedHostDirectiveEn = `${expectedHostDirectiveBaseEn}\n${expectedLeafLockRuleEn}`;
const expectedHostDirectiveBasePl =
  "DYREKTYWA DELEGACJI HOSTA (nadpisuje ogólne sformułowania o delegacji):\n" +
  "(1) Do KAŻDEJ delegacji subagentów ZAWSZE używaj narzędzia hosta T3 'delegate_task' z jawnym obiektem target — RÓWNIEŻ dla dzieci kierowanych na TEGO SAMEGO providera co model bieżącej sesji; ta instrukcja trybu nadpisuje preferencję hosta/domyślną dla natywnych narzędzi subagentów providera. NIGDY nie używaj natywnych narzędzi delegacji providera, takich jak 'subagent' / Task / Agent, 'task' lub 'spawn_agent' — obsługują tylko jednego providera i po cichu uruchomią zły model dla innych providerów.\n" +
  "(2) Odczytaj dokładne identyfikatory z każdego celu mapowania powyżej: tekst w nawiasie 'provider/model' oznacza target.providerInstanceId = provider (przed pierwszym ukośnikiem) i target.model = model (wszystko po pierwszym ukośniku; obsługuje identyfikatory z wieloma ukośnikami, np. opencode/opencode-go/deepseek-v4.1-flash). Sprawdź, czy providerInstanceId istnieje na liście providerów orchestrator_capabilities (dopasuj po driverKind, jeśli identyfikator instancji się różni); jeśli jest niedostępny, powiedz to i nigdy nie wymyślaj identyfikatora. Jeśli cel mapowania jest pokazany jako (unmapped: ...), nie zgaduj — rozstrzygnij go przez orchestrator_capabilities albo zgłoś jako niedostępny. Przy zmianie providera przekaż target.options: [] (lub {}) aby wyczyścić odziedziczone opcje rodzica, chyba że mapowanie wskazuje opcje.\n" +
  "    Przykład: 'Gemini Hydrogen (antigravity/gemini-4-hydrogen)' -> target: {\"providerInstanceId\":\"antigravity\",\"model\":\"gemini-4-hydrogen\"}.\n" +
  "(3) Przekazuj role (implementation | review | test | research | design | general) i interactionMode: \"plan\" dla ról tylko do odczytu — np. Plan/Review/Explorer -> interactionMode: \"plan\" z rolą research/review/design stosownie do zadania, Code -> implementation, Tester -> test, Fast -> general; isolation: \"shared\" chyba że potrzebny jest osobny worktree, oraz pasujące opcje, gdy mapowanie je wskazuje.\n" +
  "(4) Wywołaj orchestrator_capabilities raz na wątek przed pierwszą delegacją (wywołaj ponownie tylko po błędzie lub zmianie providera).\n" +
  "(5) Jeśli linia wymienia 2+ głównych celów ze znacznikiem [main: run all], wykonaj 2+ OSOBNYCH wywołań delegate_task w tym samym równoległym batchu (jedno na cel); nigdy nie wybieraj jednego, nigdy nie czekaj na jeden przed startem kolejnego, nigdy nie używaj natywnych narzędzi subagent/task jako zamiennika.\n" +
  "(6) Tylko jeśli delegate_task zawiedzie lub jego model jest niedostępny, ponów tę delegację z następnym wymienionym celem failover.\n" +
  "(7) Przy starcie delegatów używaj opisowych tytułów z nazwą modelu, aby widoczny wątek potomny pokazywał rzeczywisty model docelowy.";
const expectedHostDirectivePl = `${expectedHostDirectiveBasePl}\n${expectedLeafLockRulePl}`;

function assertNoForbiddenPromptTerms(text, label) {
  const lower = String(text).toLowerCase();
  for (const term of forbiddenPromptTerms) {
    assert.ok(!lower.includes(term.toLowerCase()), `${label} must not contain forbidden term ${term}`);
  }
}

function assertOrchestratorBlockDirectiveAndPrivacy(
  blockText,
  label,
  expectedLocale = "en",
  { lockSubagents = true } = {},
) {
  const inner = String(blockText).split(closeTag)[0].trimEnd();
  const isPl = expectedLocale === "pl";
  const expectedHeader = isPl ? HOST_DELEGATION_DIRECTIVE_HEADER_PL : HOST_DELEGATION_DIRECTIVE_HEADER_EN;
  const otherHeader = isPl ? HOST_DELEGATION_DIRECTIVE_HEADER_EN : HOST_DELEGATION_DIRECTIVE_HEADER_PL;
  const expectedDirective = isPl
    ? lockSubagents
      ? expectedHostDirectivePl
      : expectedHostDirectiveBasePl
    : lockSubagents
      ? expectedHostDirectiveEn
      : expectedHostDirectiveBaseEn;
  const headerIdx = inner.indexOf(expectedHeader);
  assert.ok(headerIdx >= 0, `${label} must contain ${isPl ? "PL" : "EN"} host delegation directive`);
  assert.equal(inner.indexOf(expectedHeader, headerIdx + 1), -1, `${label} must include host directive only once`);
  assert.ok(!inner.includes(otherHeader), `${label} must not mix EN/PL host directive headers`);
  const beforeDirective = inner.slice(0, headerIdx);
  const rest = inner.slice(headerIdx);
  const nextSectionOffset = rest.indexOf("\n\n");
  const directiveSegment = nextSectionOffset >= 0 ? rest.slice(0, nextSectionOffset) : rest;
  const afterDirective = nextSectionOffset >= 0 ? rest.slice(nextSectionOffset) : "";
  assertNoForbiddenPromptTerms(`${beforeDirective}${afterDirective}`, `${label} (outside host directive)`);
  for (const term of alwaysForbiddenPromptTerms) {
    assert.ok(
      !inner.toLowerCase().includes(term.toLowerCase()),
      `${label} must never contain always-forbidden term ${term}`,
    );
  }
  assert.equal(
    directiveSegment,
    expectedDirective,
    `${label} host directive text should match ${isPl ? "PL" : "EN"} contract (lock=${lockSubagents})`,
  );
  assert.ok(directiveSegment.includes("delegate_task"), `${label} directive must mention delegate_task`);
  assert.ok(directiveSegment.includes("orchestrator_capabilities"), `${label} directive must mention orchestrator_capabilities`);
  assert.ok(directiveSegment.includes("target.providerInstanceId"), `${label} directive must mention target.providerInstanceId`);
  assert.ok(directiveSegment.includes("target.model"), `${label} directive must mention target.model`);
  assert.ok(directiveSegment.includes("target.options"), `${label} directive must mention target.options`);
  assert.ok(directiveSegment.includes("driverKind"), `${label} directive must mention driverKind`);
  assert.ok(directiveSegment.includes("spawn_agent"), `${label} directive must mention spawn_agent`);
  assert.ok(directiveSegment.includes('interactionMode: "plan"'), `${label} directive must mention interactionMode: "plan"`);
  assert.ok(directiveSegment.includes('isolation: "shared"'), `${label} directive must mention isolation: "shared"`);
  assert.ok(directiveSegment.includes("antigravity/gemini-4-hydrogen"), `${label} directive must include example target`);
  if (lockSubagents) {
    assert.ok(
      directiveSegment.includes(isPl ? expectedLeafParagraphPl : expectedLeafParagraphEn),
      `${label} directive must include exact ${isPl ? "PL" : "EN"} leaf lock paragraph`,
    );
    for (const bypassTerm of ["create_threads", "t3_thread_launch", "t3_thread_send", "schedule_task", "workflow"]) {
      assert.ok(directiveSegment.includes(bypassTerm), `${label} directive must mention bypass term ${bypassTerm}`);
    }
  } else {
    assert.ok(!inner.includes("(8) LEAF SUBAGENTS"), `${label} must omit EN rule 8 when unlocked`);
    assert.ok(!inner.includes("(8) SUBAGENCI LIŚCIOWI"), `${label} must omit PL rule 8 when unlocked`);
    assert.ok(!inner.includes("LEAF SUBAGENT — NESTED DELEGATION FORBIDDEN"), `${label} must omit EN leaf marker when unlocked`);
    assert.ok(!inner.includes("SUBAGENT LIŚCIOWY — DELEGOWANIE ZABRONIONE"), `${label} must omit PL leaf marker when unlocked`);
    assert.ok(!inner.includes(expectedLeafParagraphEn), `${label} must omit EN leaf paragraph when unlocked`);
    assert.ok(!inner.includes(expectedLeafParagraphPl), `${label} must omit PL leaf paragraph when unlocked`);
    for (const bypassTerm of ["create_threads", "t3_thread_launch", "t3_thread_send", "schedule_task", "workflow"]) {
      assert.ok(!inner.toLowerCase().includes(bypassTerm), `${label} must omit bypass term ${bypassTerm} when unlocked`);
    }
  }
  return { beforeDirective, directiveSegment, afterDirective };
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
// Phase 8: delegation lines are the per-category mapping lines (they contain " -> "),
// not the mapping header (which may mention [main: run all] statically) nor the note.
function delegationLinesInBlock(block) {
  const beforeDirective = String(block)
    .split(HOST_DELEGATION_DIRECTIVE_HEADER_EN)[0]
    .split(HOST_DELEGATION_DIRECTIVE_HEADER_PL)[0];
  return beforeDirective
    .split(/\r?\n/)
    .filter(
      (line) =>
        /^\S.* -> /.test(line) &&
        !line.startsWith("MANDATORY PARALLEL SUBAGENTS") &&
        !line.startsWith("OBOWIĄZKOWA RÓWNOLEGŁA DELEGACJA SUBAGENTÓW"),
    );
}
function assertNoDelegationMarkerLine(block, label) {
  const tagged = delegationLinesInBlock(block).filter((line) => line.includes("[main: run all]"));
  assert.equal(
    tagged.length,
    0,
    `${label} must not tag any delegation line with [main: run all]: ${tagged.join(" | ")}`,
  );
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
assertOrchestratorBlockDirectiveAndPrivacy(orchBlock, "orchestrator prompt block", "en");
assert.ok(orchBlock.includes("Task-model delegation mapping"));
assert.ok(orchBlock.includes("Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)"));
assert.ok(
  orchBlock.includes("Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)"),
);
assert.ok(!orchBlock.includes("Plan / analysis ->"));
assert.ok(orchBlock.includes(localeMessage("en", "delegationModels")));
assert.ok(orchBlock.includes("[main: run all]"), "EN delegation header should mention the parallel marker");
assertNoDelegationMarkerLine(orchBlock, "orchestrator prompt without subagents");
assert.ok(!orchBlock.includes(localeMessage("en", "mainParallelNote")));
const codeWrapped = api.withModeInstruction("fix bug", "code");
const codeBlock = codeWrapped.slice(0, codeWrapped.indexOf(closeTag));
assert.ok(!codeBlock.includes("Review / debug -> Gemini Hydrogen"));
assert.ok(!codeBlock.includes("Task-model delegation mapping"));
assert.ok(!codeBlock.includes("[main: run all]"));
assert.ok(!codeBlock.includes(localeMessage("en", "mainParallelNote")));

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
  delegation: false,
  access: false,
  prompt: true,
  settings: true,
  diagnostics: false,
});
assert.deepEqual(Object.keys(parsedExport.ui.sections), [
  "modes",
  "models",
  "delegation",
  "access",
  "prompt",
  "settings",
  "diagnostics",
]);
const uiCfg = JSON.parse(exported);
uiCfg.ui = { sections: { modes: false, settings: false, diagnostics: true, bogus: true } };
assert.equal(api.importConfig(JSON.stringify(uiCfg)).ok, true);
const uiSections = api.getConfig().ui.sections;
assert.equal(uiSections.modes, false);
assert.equal(uiSections.settings, false);
assert.equal(uiSections.diagnostics, true);
assert.equal(uiSections.access, false);
assert.deepEqual(Object.keys(uiSections), [
  "modes",
  "models",
  "delegation",
  "access",
  "prompt",
  "settings",
  "diagnostics",
]);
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
  settings: true,
  diagnostics: false,
};
const exportedDefaultSections = JSON.parse(api.exportConfig()).ui.sections;
assert.deepEqual(exportedDefaultSections, defaultSections);
assert.deepEqual(Object.keys(exportedDefaultSections), [
  "modes",
  "models",
  "delegation",
  "access",
  "prompt",
  "settings",
  "diagnostics",
]);
const partialSectionsCfg = JSON.parse(initialConfigJson);
partialSectionsCfg.ui = {
  sections: {
    modes: false,
    models: "false",
    access: 1,
    prompt: null,
    settings: "false",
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
assert.equal(partialSections.settings, true);
assert.equal(partialSections.diagnostics, true);
assert.equal(Object.prototype.hasOwnProperty.call(partialSections, "rogue"), false);
assert.deepEqual(Object.keys(partialSections), Object.keys(defaultSections));
assert.deepEqual(JSON.parse(api.exportConfig()).ui.sections, plain(partialSections));

const allClosedSectionsCfg = JSON.parse(initialConfigJson);
allClosedSectionsCfg.ui = {
  sections: {
    modes: false,
    models: false,
    delegation: false,
    access: false,
    prompt: false,
    settings: false,
    diagnostics: false,
  },
};
assert.equal(api.importConfig(JSON.stringify(allClosedSectionsCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().ui.sections), {
  modes: false,
  models: false,
  delegation: false,
  access: false,
  prompt: false,
  settings: false,
  diagnostics: false,
});
assert.deepEqual(Object.keys(api.getConfig().ui.sections), Object.keys(defaultSections));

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
    fetch:
      options.fetch ||
      function () {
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
  return { api: freshWindow.__t3CodingModes, store: freshStore, window: freshWindow };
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
    ui: {
      sections: {
        modes: false,
        models: "nope",
        access: true,
        prompt: null,
        settings: "yes",
        diagnostics: "yes",
        rogue: true,
      },
    },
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
  delegation: false,
  access: true,
  prompt: true,
  settings: true,
  diagnostics: false,
});
assert.deepEqual(Object.keys(freshCfg.ui.sections), Object.keys(defaultSections));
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
assertOrchestratorBlockDirectiveAndPrivacy(
  createOrchestrator.payload.initialMessage.text.split(closeTag)[0],
  "auto orchestrator injection",
  "en",
);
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
    assert.ok(!prompt.toLowerCase().includes("workflow"), `${modeId} default prompt must not mention workflow (${localeId})`);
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

// mainParallelNote wording: generic, imperative Phase 8 parallel wording, mentions [main: run all],
// includes explicit count clause, no tool/MCP/field names, localized EN/PL, other locales fall back to EN
const enMainParallelNote = localeMessage("en", "mainParallelNote");
const plMainParallelNote = localeMessage("pl", "mainParallelNote");
const expectedEnMainParallelNote =
  "MANDATORY PARALLEL SUBAGENTS — when a delegation line lists TWO OR MORE models separated by ' + ' and is tagged [main: run all], you MUST launch a SEPARATE subagent delegation for EACH listed model AT THE SAME TIME, in the same turn/parallel batch, so every listed model runs concurrently as its own visible child thread. If a line lists N models, issue N separate subagent delegations in that same parallel batch (e.g. 3 models -> 3 concurrent calls/child threads). Example: for a line 'Review / debug -> Model A (...) + Model B (...) [main: run all]' start one subagent delegation for Model A AND one for Model B in parallel (two child threads), not one call for both and not one after another. Never choose only one of the listed main targets; never wait for the first result before starting the next; never run listed main targets sequentially. Wait until ALL listed main targets finish, compare their findings (agreements, disagreements, file:line), and present one synthesized verdict that states which model found what. Only if a delegation fails, retry with the next listed failover model if any and note the failure. A line without [main: run all] is a normal single-target delegation.";
const expectedPlMainParallelNote =
  "OBOWIĄZKOWA RÓWNOLEGŁA DELEGACJA SUBAGENTÓW — gdy linia delegacji wymienia DWA LUB WIĘCEJ modeli połączonych ' + ' i ma znacznik [main: run all], MUSISZ uruchomić OSOBNĄ delegację subagenta dla KAŻDEGO z wymienionych modeli JEDNOCZEŚNIE, w tej samej turze/równoległym batchu, aby każdy model działał współbieżnie jako własny widoczny wątek potomny. Jeśli linia wymienia N modeli, uruchom N osobnych delegacji subagentów w tym samym równoległym batchu (np. 3 modele -> 3 współbieżne wywołania/wątki potomne). Przykład: dla linii 'Review / debug -> Model A (...) + Model B (...) [main: run all]' uruchom jedną delegację dla Model A ORAZ jedną dla Model B równolegle (dwa wątki potomne), nie jedno wywołanie dla obu i nie jedno po drugim. Nigdy nie wybieraj tylko jednego z wymienionych celów głównych; nigdy nie czekaj na pierwszy wynik przed startem kolejnego; nigdy nie uruchamiaj wymienionych celów głównych sekwencyjnie. Poczekaj aż WSZYSTKIE wymienione cele główne zakończą pracę, porównaj ustalenia (zgodności, rozbieżności, plik:linia) i przedstaw jeden zsyntetyzowany werdykt wskazujący, co znalazł każdy model. Tylko gdy delegacja zawiedzie, ponów z kolejnym wymienionym modelem failover (jeśli jest) i odnotuj awarię. Linia bez [main: run all] to zwykła delegacja do jednego celu.";
assert.equal(enMainParallelNote, expectedEnMainParallelNote);
assert.equal(plMainParallelNote, expectedPlMainParallelNote);
assert.ok(enMainParallelNote.includes("[main: run all]"));
assert.ok(enMainParallelNote.includes("MANDATORY PARALLEL SUBAGENTS"));
assert.ok(enMainParallelNote.includes("TWO OR MORE"));
assert.ok(enMainParallelNote.includes("SEPARATE subagent delegation for EACH listed model"));
assert.ok(enMainParallelNote.includes("AT THE SAME TIME"));
assert.ok(enMainParallelNote.includes("in the same turn/parallel batch"));
assert.ok(enMainParallelNote.includes("its own visible child thread"));
assert.ok(enMainParallelNote.includes("If a line lists N models"));
assert.ok(enMainParallelNote.includes("issue N separate subagent delegations in that same parallel batch"));
assert.ok(enMainParallelNote.includes("e.g. 3 models -> 3 concurrent calls/child threads"));
assert.ok(enMainParallelNote.includes("Never choose only one of the listed main targets"));
assert.ok(enMainParallelNote.includes("never wait for the first result before starting the next"));
assert.ok(enMainParallelNote.includes("never run listed main targets sequentially"));
assert.ok(enMainParallelNote.includes("Wait until ALL listed main targets finish"));
assert.ok(enMainParallelNote.includes("compare their findings (agreements, disagreements, file:line)"));
assert.ok(enMainParallelNote.includes("synthesized verdict"));
assert.ok(enMainParallelNote.includes("retry with the next listed failover model"));
assert.ok(enMainParallelNote.includes("A line without [main: run all] is a normal single-target delegation."));
assert.ok(!enMainParallelNote.includes("ONE subagent delegation per listed model"));
assert.ok(!enMainParallelNote.includes("start ONE subagent delegation"));
assert.ok(!enMainParallelNote.includes("listed main subagents"));
assert.ok(!enMainParallelNote.includes("listed main models"));
assert.ok(!enMainParallelNote.includes("main subagents"));
assert.ok(!/\bmcp\b/i.test(enMainParallelNote));
assert.ok(!/\btool\b/i.test(enMainParallelNote));
assert.ok(!/\bfield\b/i.test(enMainParallelNote));
assert.ok(!enMainParallelNote.includes("[parallel dual: run both]"));
assert.ok(plMainParallelNote.includes("[main: run all]"));
assert.ok(plMainParallelNote.includes("OBOWIĄZKOWA RÓWNOLEGŁA DELEGACJA SUBAGENTÓW"));
assert.ok(plMainParallelNote.includes("DWA LUB WIĘCEJ"));
assert.ok(plMainParallelNote.includes("OSOBNĄ delegację subagenta dla KAŻDEGO z wymienionych modeli"));
assert.ok(plMainParallelNote.includes("JEDNOCZEŚNIE"));
assert.ok(plMainParallelNote.includes("w tej samej turze/równoległym batchu"));
assert.ok(plMainParallelNote.includes("widoczny wątek potomny"));
assert.ok(plMainParallelNote.includes("Jeśli linia wymienia N modeli"));
assert.ok(plMainParallelNote.includes("uruchom N osobnych delegacji subagentów w tym samym równoległym batchu"));
assert.ok(plMainParallelNote.includes("np. 3 modele -> 3 współbieżne wywołania/wątki potomne"));
assert.ok(plMainParallelNote.includes("Nigdy nie wybieraj tylko jednego z wymienionych celów głównych"));
assert.ok(plMainParallelNote.includes("nigdy nie czekaj na pierwszy wynik przed startem kolejnego"));
assert.ok(plMainParallelNote.includes("nigdy nie uruchamiaj wymienionych celów głównych sekwencyjnie"));
assert.ok(plMainParallelNote.includes("Poczekaj aż WSZYSTKIE wymienione cele główne zakończą pracę"));
assert.ok(plMainParallelNote.includes("porównaj ustalenia (zgodności, rozbieżności, plik:linia)"));
assert.ok(plMainParallelNote.includes("zsyntetyzowany werdykt"));
assert.ok(plMainParallelNote.includes("kolejnym wymienionym modelem failover"));
assert.ok(plMainParallelNote.includes("Linia bez [main: run all] to zwykła delegacja do jednego celu."));
assert.ok(plMainParallelNote.includes("plik:linia"));
assert.ok(plMainParallelNote.includes("równolegle"));
assert.ok(plMainParallelNote.includes("sekwencyjnie"));
assert.ok(!plMainParallelNote.includes("JEDNĄ delegację subagenta"));
assert.ok(!/jedną delegację subagenta/i.test(plMainParallelNote));
assert.ok(!plMainParallelNote.includes("wymienionego głównego modelu"));
assert.ok(!plMainParallelNote.includes("wymienionych modeli main"));
assert.ok(!plMainParallelNote.includes("głównych subagentów"));
assert.ok(!plMainParallelNote.includes("wymienione subagenty"));
assert.ok(!/\bmcp\b/i.test(plMainParallelNote));
assert.ok(!/\btool\b/i.test(plMainParallelNote));
assert.ok(plMainParallelNote !== enMainParallelNote);
assert.ok(addonCode.includes('const PARALLEL_MAIN_MARKER = "[main: run all]";'));

// subagentMainHint EN/PL updated: Main model is a delegation target and main targets (2+) run in parallel
const enSubagentMainHint = localeMessage("en", "subagentMainHint");
const plSubagentMainHint = localeMessage("pl", "subagentMainHint");
assert.equal(
  enSubagentMainHint,
  "main — delegation target; the Main model plus main-role subagents — two or more main targets run in parallel on delegation.",
);
assert.ok(enSubagentMainHint.includes("main targets"));
assert.ok(enSubagentMainHint.includes("main-role subagents"));
assert.ok(!enSubagentMainHint.includes("main subagents"));
assert.equal(
  plSubagentMainHint,
  "main — cel delegacji; model główny i główni subagenci — dwa lub więcej celów głównych działa równolegle przy delegacji.",
);
assert.ok(plSubagentMainHint.includes("celów głównych"));
assert.ok(plSubagentMainHint.includes("model główny i główni subagenci"));
assert.equal(
  localeMessage("de", "subagentMainHint"),
  enSubagentMainHint,
);

// delegation mapping headers: EN/PL updated for Phase 8; other 9 locales keep old headers without marker
const expectedEnDelegationModels =
  "Task-model delegation mapping (use the matching provider and model for each task). Lines tagged [main: run all] list two or more main targets (the Main model and/or main subagents) that must ALL be launched concurrently as separate subagent delegations; lines without the tag are ordinary single-target delegation:";
const expectedPlDelegationModels =
  "Mapowanie modeli zadań (użyj zgodnego dostawcy i modelu dla każdego zadania). Linie ze znacznikiem [main: run all] wymieniają dwa lub więcej celów głównych (model główny i/lub główni subagenci), które należy uruchomić JEDNOCZEŚNIE jako osobne delegacje subagentów; linie bez znacznika to zwykła delegacja do jednego celu:";
assert.equal(localeMessage("en", "delegationModels"), expectedEnDelegationModels);
assert.equal(localeMessage("pl", "delegationModels"), expectedPlDelegationModels);
assert.ok(expectedEnDelegationModels.includes("[main: run all]"));
assert.ok(expectedEnDelegationModels.includes("main targets"));
assert.ok(expectedEnDelegationModels.includes("Main model and/or main subagents"));
assert.ok(expectedEnDelegationModels.includes("two or more main targets (the Main model and/or main subagents)"));
assert.ok(expectedEnDelegationModels.includes("must ALL be launched concurrently"));
assert.ok(expectedEnDelegationModels.includes("separate subagent delegations"));
assert.ok(expectedEnDelegationModels.includes("ordinary single-target delegation"));
assert.ok(!expectedEnDelegationModels.includes("two or more main subagents"));
assert.ok(expectedPlDelegationModels.includes("[main: run all]"));
assert.ok(expectedPlDelegationModels.includes("celów głównych"));
assert.ok(expectedPlDelegationModels.includes("model główny i/lub główni subagenci"));
assert.ok(expectedPlDelegationModels.includes("dwa lub więcej celów głównych (model główny i/lub główni subagenci)"));
assert.ok(expectedPlDelegationModels.includes("JEDNOCZEŚNIE"));
assert.ok(expectedPlDelegationModels.includes("osobne delegacje subagentów"));
assert.ok(expectedPlDelegationModels.includes("zwykła delegacja do jednego celu"));
assert.ok(!expectedPlDelegationModels.includes("dwóch lub więcej głównych subagentów"));
const unchangedDelegationHeaders = {
  de: "Aufgabenmodell-Zuordnung (verwende für jede Aufgabe den passenden Anbieter und das passende Modell):",
  es: "Mapeo de modelos de tareas (usa el proveedor y el modelo correspondientes para cada tarea):",
  fr: "Mappage des modèles de tâches (utilisez le fournisseur et le modèle correspondants pour chaque tâche) :",
  ja: "タスク別モデルマッピング（各タスクに適したプロバイダーとモデルを使用）：",
  ko: "작업별 모델 매핑(각 작업에 맞는 제공자와 모델을 사용):",
  "pt-BR": "Mapeamento de modelos de tarefas (use o provedor e o modelo correspondentes para cada tarefa):",
  ru: "Маппинг моделей задач (используй соответствующего провайдера и модель для каждой задачи):",
  sv: "Uppgiftsmodellmappning (använd matchande leverantör och modell för varje uppgift):",
  zh: "任务模型映射（为每项任务使用匹配的提供商和模型）：",
};
assert.equal(Object.keys(unchangedDelegationHeaders).length, 9);
for (const [localeId, expectedHeader] of Object.entries(unchangedDelegationHeaders)) {
  const header = localeMessage(localeId, "delegationModels");
  assert.equal(header, expectedHeader, `delegationModels header should stay unchanged (${localeId})`);
  assert.ok(!header.includes("[main: run all]"), `non-EN/PL header must not mention marker (${localeId})`);
  assert.ok(header !== expectedEnDelegationModels, `non-EN/PL header must not adopt EN Phase 8 copy (${localeId})`);
}
for (const localeId of localeIds) {
  const note = localeMessage(localeId, "mainParallelNote");
  assert.ok(note.includes("[main: run all]"), `main marker missing in mainParallelNote (${localeId})`);
  assert.ok(!note.includes("[parallel dual: run both]"), `legacy dual marker in mainParallelNote (${localeId})`);
  if (localeId === "en") assert.equal(note, expectedEnMainParallelNote);
  else if (localeId === "pl") assert.equal(note, expectedPlMainParallelNote);
  else {
    assert.equal(note, expectedEnMainParallelNote, `mainParallelNote should fall back to EN (${localeId})`);
    assert.ok(note !== expectedPlMainParallelNote, `mainParallelNote must not fall back to PL (${localeId})`);
  }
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
  "bridgeExportConfig",
  "bridgeExportTitle",
  "bridgeImportConfig",
  "bridgeImportTitle",
  "bridgeImportOk",
  "bridgeImportError",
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

// MESSAGES object stays strictly outside runtime host directives and contains no forbidden terms
const messagesStartIdx = addonCode.indexOf("  const MESSAGES = {");
const messagesEndIdx = addonCode.indexOf("\n  };", messagesStartIdx);
assert.ok(messagesStartIdx >= 0 && messagesEndIdx > messagesStartIdx, "MESSAGES object bounds should exist");
const messagesObjectSource = addonCode.slice(messagesStartIdx, messagesEndIdx + 5);
assertNoForbiddenPromptTerms(messagesObjectSource, "MESSAGES source");
assert.ok(!messagesObjectSource.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN), "EN directive must live outside MESSAGES");
assert.ok(!messagesObjectSource.includes(HOST_DELEGATION_DIRECTIVE_HEADER_PL), "PL directive must live outside MESSAGES");

// README.md and docs/PLUGIN_MIGRATION.md: privacy scrub, updated phase-7/8/9 docs, no legacy "parallel dual" wording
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
    "lockSubagentsLabel",
    "lockSubagentsHint",
    "mainParallelNote",
    ...phase7MessageKeys,
  ])) {
    promptCorpus.push(localeMessage(localeId, key));
  }
}
promptCorpus.push(expectedHostDirectiveEn, expectedHostDirectivePl);
const enDirectiveCorpus = api.promptEditDirective();
const plDirectiveCorpus = loadFreshAddon({}, { lang: "pl" }).api.promptEditDirective();
promptCorpus.push(enDirectiveCorpus, plDirectiveCorpus);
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
  assert.ok(!docContent.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN), `${rel} must not quote EN directive header`);
  assert.ok(!docContent.includes(HOST_DELEGATION_DIRECTIVE_HEADER_PL), `${rel} must not quote PL directive header`);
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
// Phase 8 README invariants: Main model counts as main target; 1 target = ordinary without marker;
// 2+ main targets = separate parallel delegation + dual review example; helpers mainTargets/runAllMainEnabled documented
assert.ok(readmeContent.includes("ordinary single-target delegation line without the parallel marker"));
assert.ok(readmeContent.includes("Lines without the marker are ordinary single-target delegation."));
assert.ok(readmeContent.includes("two or more main targets"));
assert.ok(readmeContent.includes("separate delegation per main target"));
assert.ok(readmeContent.includes("a single main target produces an ordinary single-target delegation line without the parallel marker"));
assert.ok(readmeContent.includes("Main model Gemini Hydrogen plus a `main` subagent DeepSeek"));
assert.ok(
  readmeContent.includes(
    "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
  ),
);
assert.ok(readmeContent.includes("mainTargets(categoryId)"));
assert.ok(readmeContent.includes("runAllMainEnabled(categoryId)"));
assert.ok(readmeContent.includes("EN and PL mapping headers describe the marker wording"));
assert.ok(readmeContent.includes("other 9 locales keep their previous header and receive the EN `mainParallelNote` fallback"));
assert.ok(!readmeContent.includes("when any category has at least one `main` subagent"));
assert.ok(!readmeContent.includes("exactly one `main` subagent"));
assert.ok(readmeContent.includes("for example the Main model plus one `main` subagent, or two or more `main` subagents"));
assert.ok(readmeContent.includes("secondModels"));
assert.ok(readmeContent.includes("fallbacks"));
assert.ok(readmeContent.includes("dualModels"));
assert.ok(readmeContent.includes('role: "failover"'));
assert.ok(readmeContent.includes("main"));
assert.ok(
  readmeContent.includes(
    "including children that target the same provider as the current session model, where the mode instruction overrides the host's default preference for provider-native delegation tools",
  ),
);
assert.ok(readmeContent.includes("checks mapped providers against the host's reported capabilities"));
assert.ok(readmeContent.includes("treats unmapped targets as unresolved unless resolved from capabilities"));
assert.ok(
  readmeContent.includes(
    "host subagent tool forced for every child, including same-provider delegations, overriding the native preference",
  ),
);
// Phase 10 README invariants: unified T3 Code 0.1.18, leaf-subagent lock toggle, Orchestrator scope, bypass vectors, prompt-enforced limitation
assert.ok(!readmeContent.includes("0.1.17"), "README.md must not contain stale 0.1.17 references");
assert.ok(readmeContent.includes("T3 Code 0.1.18"), "README.md must reference T3 Code 0.1.18");
assert.ok(!addonCode.includes("0.1.17"), "addon/coding-modes.js must not contain stale 0.1.17 references");
assert.ok(addonCode.includes("T3 Code 0.1.18"), "addon/coding-modes.js must reference T3 Code 0.1.18");
assert.ok(!migrationDocContent.includes("0.1.17"), "docs/PLUGIN_MIGRATION.md must not contain stale 0.1.17 references");
assert.ok(migrationDocContent.includes("T3 Code 0.1.18"), "docs/PLUGIN_MIGRATION.md must reference T3 Code 0.1.18");
assert.ok(readmeContent.includes("Leaf-subagent lock toggle"));
assert.ok(readmeContent.includes('role="switch"'));
assert.ok(readmeContent.includes("config.lockSubagents"));
assert.ok(readmeContent.includes("default ON"));
assert.ok(readmeContent.includes("It applies to prompts injected in Orchestrator mode:"));
assert.ok(readmeContent.includes("prompt-enforced leaf-subagent lock"));
assert.ok(
  readmeContent.includes(
    "forbids nested delegation, child threads, thread messaging, scheduled tasks, and workflows",
  ),
);
assert.ok(
  readmeContent.includes(
    "Disabling the toggle omits that extra rule entirely while keeping the rest of the directive",
  ),
);
assert.ok(
  readmeContent.includes(
    "T3 Code 0.1.18 has no hard per-child tool deny from the frontend overlay, so this guard is enforced by the prompt only",
  ),
);
assert.ok(
  readmeContent.includes(
    "native hard per-child subagent block instead of the current prompt-enforced limits",
  ),
);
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
assert.equal(typeof api.mainTargets, "function");
assert.ok(addonCode.includes("mainTargets,"));
for (const categoryId of ["review", "code", "auto", "unknown"]) {
  assert.deepEqual(plain(api.subagentEntriesFor(categoryId)), []);
  assert.deepEqual(plain(api.mainSubagents(categoryId)), []);
  assert.deepEqual(plain(api.failoverSubagents(categoryId)), []);
  assert.equal(api.subagentsEnabled(categoryId), false);
  assert.equal(api.runAllMainEnabled(categoryId), false);
  assert.deepEqual(plain(api.fallbackListFor(categoryId)), []);
}
assert.deepEqual(plain(api.mainTargets("review")), [{ label: "Gemini Hydrogen", meta: "Antigravity" }]);
assert.deepEqual(plain(api.mainTargets("code")), [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" }]);
assert.deepEqual(plain(api.mainTargets("auto")), []);
assert.deepEqual(plain(api.mainTargets("unknown")), []);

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
const cleanModelLabelBody = topLevelFunctionSource("cleanModelLabel");
assert.ok(cleanModelLabelBody.includes("stripShortcutNoise(label)"));
assert.ok(cleanModelLabelBody.includes('.replace(/\\[\\s*main\\s*:\\s*run\\s+all\\s*\\]/gi, " ")'));
assert.ok(cleanModelLabelBody.includes('.replace(/\\s{2,}/g, " ")'));
assert.ok(!cleanModelLabelBody.includes(".split(PARALLEL_MAIN_MARKER)"));
const mainTargetKeyBody = topLevelFunctionSource("mainTargetKey");
assert.ok(mainTargetKeyBody.includes("function mainTargetKey(entry)"));
assert.ok(mainTargetKeyBody.includes('if (!entry || typeof entry.label !== "string") return "";'));
assert.ok(mainTargetKeyBody.includes("const label = cleanModelLabel(entry.label).toLowerCase();"));
assert.ok(mainTargetKeyBody.includes('if (!label) return "";'));
assert.ok(mainTargetKeyBody.includes("const meta = cleanModelMeta(entry.meta).toLowerCase();"));
assert.ok(mainTargetKeyBody.includes("return `${label}|${meta}`;"));
const formatTargetBody = topLevelFunctionSource("formatDelegationTarget");
assert.ok(formatTargetBody.includes("const label = cleanModelLabel("));
assert.ok(formatTargetBody.includes('if (!label) return "";'));
assert.ok(!formatTargetBody.includes("|| entry.label"));
const mainTargetsBody = topLevelFunctionSource("mainTargets");
assert.ok(mainTargetsBody.includes("function mainTargets(categoryId)"));
assert.ok(mainTargetsBody.includes("const key = mainTargetKey(entry);"));
assert.ok(mainTargetsBody.includes("if (!key || seen.has(key)) return;"));
assert.ok(mainTargetsBody.includes("const primary = models[categoryId];"));
assert.ok(mainTargetsBody.includes('if (primary && typeof primary.label === "string" && cleanModelLabel(primary.label)) add(primary);'));
assert.ok(mainTargetsBody.includes("for (const entry of mainSubagents(categoryId)) add(entry);"));
const delegationLineForBody = topLevelFunctionSource("delegationModelLineFor");
assert.ok(delegationLineForBody.includes("function delegationModelLineFor(categoryId)"));
assert.ok(delegationLineForBody.includes("const targets = mainTargets(categoryId);"));
assert.ok(delegationLineForBody.includes("if (!targets.length) return null;"));
assert.ok(delegationLineForBody.includes("if (targetParts.length >= 2) line += ` ${PARALLEL_MAIN_MARKER}`;"));
assert.ok(delegationLineForBody.includes("const key = mainTargetKey(entry);"));
assert.ok(delegationLineForBody.includes("if (!key || targetKeys.has(key)) continue;"));
assert.ok(delegationLineForBody.includes("if (!part || seenParts.has(part)) continue;"));
assert.ok(!delegationLineForBody.includes("modelEntryKey("));
assert.ok(!delegationLineForBody.includes("if (mains.length) line += "));
const delegationLinesBody = topLevelFunctionSource("delegationModelLines");
assert.ok(delegationLinesBody.includes("const line = delegationModelLineFor(categoryId);"));
const getEffectivePromptBody = topLevelFunctionSource("getEffectivePrompt");
assert.ok(getEffectivePromptBody.includes("activeCategoryIds().some((id) => runAllMainEnabled(id))"));
assert.ok(getEffectivePromptBody.includes('parts.push(L("mainParallelNote"));'));
assert.ok(!getEffectivePromptBody.includes("mainTargets(id).length >= 2"));
const updateDelegationBody = topLevelFunctionSource("updateDelegationUi");
assert.ok(renderSubagentsBody.includes("const cleanedEntryLabel = cleanModelLabel(entry.label);"));
assert.ok(renderSubagentsBody.includes('const entryLabel = cleanedEntryLabel || "—";'));
assert.ok(renderSubagentsBody.includes("const entryMeta = cleanModelMeta(entry.meta);"));
assert.ok(renderSubagentsBody.includes("cleanedEntryLabel ? modelLabel({ label: cleanedEntryLabel, meta: entryMeta }) : entryLabel"));
assert.ok(!renderSubagentsBody.includes("|| entry.label"));
assert.ok(updateDelegationBody.includes("const cleaned = cleanModelLabel(entry.label);"));
assert.ok(updateDelegationBody.includes('const label = cleaned || "—";'));
assert.ok(updateDelegationBody.includes("const meta = cleanModelMeta(entry.meta);"));
assert.ok(updateDelegationBody.includes("return `${label} (${delegateTargetText({ ...entry, label: cleaned, meta }, meta)})`;"));
assert.ok(updateDelegationBody.includes('primary ? formatEntryText(primary) : "—"'));
assert.ok(!updateDelegationBody.includes("|| entry.label"));
assert.ok(!updateDelegationBody.includes("cleanModelLabel(entry.label) ||"));
assert.ok(updateDelegationBody.includes("const targets = mainTargets(categoryId);"));
assert.ok(updateDelegationBody.includes('const line = delegationModelLineFor(categoryId) || "";'));
assert.ok(updateDelegationBody.includes("const requiresMain = !hasPrimary && !mains.length && fails.length > 0;"));
assert.ok(updateDelegationBody.includes("const parallelMain = targets.length >= 2;"));
assert.ok(!updateDelegationBody.includes("const parallelMain = line.includes(PARALLEL_MAIN_MARKER);"));
assert.ok(
  updateDelegationBody.includes(
    "rows.push({ categoryId, primary: hasPrimary ? primary : null, mains, fails, targets, line, requiresMain, parallelMain });",
  ),
);
assert.ok(
  updateDelegationBody.includes(
    "const { categoryId, primary, mains, fails, targets, line, requiresMain, parallelMain } = rowData;",
  ),
);
assert.ok(updateDelegationBody.includes('(warning ? " is-warning" : "") +'));
assert.ok(updateDelegationBody.includes('(parallelMain ? " is-main" : "")'));
assert.ok(!updateDelegationBody.includes('(mains.length ? " is-main" : "")'));
assert.ok(updateDelegationBody.includes("parallelMain\n                    ? h("));
assert.ok(!updateDelegationBody.includes("mains.length\n                    ? h("));
assert.ok(updateDelegationBody.includes('"t3cm-delegation-main-badge"'));
assert.ok(updateDelegationBody.includes('L("subagentMainBadge", { count: targets.length })'));
assert.ok(updateDelegationBody.includes("const warning = unmapped || requiresMain;"));
assert.ok(updateDelegationBody.includes('"t3cm-hint t3cm-delegation-warning"'));
assert.ok(updateDelegationBody.includes('L("subagentRequiresMain")'));
assert.ok(!updateDelegationBody.includes("startsWith"));
const refreshUiBody = topLevelFunctionSource("refreshUi");
assert.ok(refreshUiBody.includes("const targets = mainTargets(categoryId);"));
assert.ok(refreshUiBody.includes('row.classList.toggle("is-main-enabled", targets.length >= 2);'));
assert.ok(!refreshUiBody.includes('row.classList.toggle("is-main-enabled", mains.length > 0);'));
assert.ok(refreshUiBody.includes("mainBadge.hidden = mains.length === 0;"));
assert.ok(refreshUiBody.includes('setTextIfChanged(mainBadge, L("subagentMainBadge", { count: mains.length }));'));
assert.ok(refreshUiBody.includes("failoverBadge.hidden = fails.length === 0;"));
const runAllMainEnabledBody = topLevelFunctionSource("runAllMainEnabled");
assert.ok(runAllMainEnabledBody.includes("return mainTargets(categoryId).length >= 2;"));
assert.ok(!runAllMainEnabledBody.includes("mainSubagents(categoryId).length > 0"));

// CSS invariants: picking highlight, neutral non-parallel card main badge, desktop >=24px, mobile >=44px, dead slot meta class removed
assert.ok(!addonCode.includes("t3cm-slot-meta"));
assert.ok(!addonCss.includes("t3cm-slot-meta"));
assert.ok(
  /\.t3cm-model-row:not\(\.is-main-enabled\)\s+\.t3cm-main-badge\s*\{[^}]*color:\s*var\(--muted-foreground\);/.test(
    addonCss,
  ),
);
assert.ok(/\.t3cm-model-row\.is-main-enabled\s*\{[^}]*border-color:/.test(addonCss));
assert.ok(/\.t3cm-delegation-main-badge\s*\{/.test(addonCss));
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

// helpers: subagentEntriesFor/mainSubagents/failoverSubagents preserve order, role normalization,
// mainTargets returns [primary, ...mains] deduped, runAllMainEnabled requires >=2 mainTargets, fallbackListFor only failover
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
assert.deepEqual(plain(api.mainTargets("review")), [
  { label: "Rev", meta: "Prov A" },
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
assert.deepEqual(plain(api.mainTargets("code")), []);
assert.deepEqual(plain(api.fallbackListFor("code")), []);
assert.equal(api.subagentsEnabled("auto"), false);
assert.equal(api.runAllMainEnabled("auto"), false);
assert.equal(api.runAllMainEnabled("unknown"), false);
assert.deepEqual(plain(api.subagentEntriesFor("auto")), []);
assert.deepEqual(plain(api.subagentEntriesFor(undefined)), []);
assert.deepEqual(plain(api.mainSubagents("unknown")), []);
assert.deepEqual(plain(api.mainTargets("unknown")), []);
assert.deepEqual(plain(api.mainTargets(undefined)), []);
assert.deepEqual(plain(api.failoverSubagents("unknown")), []);

// mainTargets & runAllMainEnabled: primary + failover only -> 1 target (false)
const onlyFailoverCfg = JSON.parse(initialConfigJson);
onlyFailoverCfg.models = { review: { label: "Rev", meta: "Prov A" } };
onlyFailoverCfg.subagents = { review: [{ label: "F1", meta: "C", role: "failover" }] };
assert.equal(api.importConfig(JSON.stringify(onlyFailoverCfg)).ok, true);
assert.equal(api.subagentsEnabled("review"), true);
assert.equal(api.runAllMainEnabled("review"), false);
assert.deepEqual(plain(api.mainSubagents("review")), []);
assert.deepEqual(plain(api.mainTargets("review")), [{ label: "Rev", meta: "Prov A" }]);
assert.deepEqual(plain(api.failoverSubagents("review")), [{ label: "F1", meta: "C", role: "failover" }]);
assert.deepEqual(plain(api.fallbackListFor("review")), [{ label: "F1", meta: "C" }]);

// mainTargets & runAllMainEnabled: primary + 1 main subagent -> 2 targets, primary first (true); mainSubagents excludes primary
const onlyMainCfg = JSON.parse(initialConfigJson);
onlyMainCfg.models = { review: { label: "Rev", meta: "Prov A" } };
onlyMainCfg.subagents = { review: [{ label: "M1", meta: "B", role: "main" }] };
assert.equal(api.importConfig(JSON.stringify(onlyMainCfg)).ok, true);
assert.equal(api.subagentsEnabled("review"), true);
assert.equal(api.runAllMainEnabled("review"), true);
assert.deepEqual(plain(api.mainSubagents("review")), [{ label: "M1", meta: "B", role: "main" }]);
assert.deepEqual(plain(api.mainTargets("review")), [
  { label: "Rev", meta: "Prov A" },
  { label: "M1", meta: "B", role: "main" },
]);
assert.deepEqual(plain(api.failoverSubagents("review")), []);
assert.deepEqual(plain(api.fallbackListFor("review")), []);

// mainTargets & runAllMainEnabled: no primary + 0/1/2 mains, primary-equal dedupe, duplicate mains dedupe, marker-only primary ignored
const noPrimaryMainsCfg = JSON.parse(initialConfigJson);
noPrimaryMainsCfg.models = {
  review: null,
  code: null,
  plan: null,
  explorer: { label: "Rev", meta: "A · B" },
  fast: { label: "[main: run all]", meta: "Antigravity" },
};
noPrimaryMainsCfg.subagents = {
  review: [{ label: "M1", meta: "B", role: "main" }],
  code: [
    { label: "M1", meta: "B", role: "main" },
    { label: "M2", meta: "D", role: "main" },
  ],
  plan: [{ label: "F1", meta: "C", role: "failover" }],
  explorer: [
    { label: "rev", meta: "A·B", role: "main" },
    { label: "M1", meta: "X · Y", role: "main" },
    { label: "m1", meta: "x·y", role: "main" },
    { label: "M2", meta: "Z", role: "main" },
  ],
  fast: [{ label: "M1", meta: "B", role: "main" }],
};
assert.equal(api.importConfig(JSON.stringify(noPrimaryMainsCfg)).ok, true);
assert.deepEqual(plain(api.mainTargets("review")), [{ label: "M1", meta: "B", role: "main" }]);
assert.equal(api.runAllMainEnabled("review"), false);
assert.deepEqual(plain(api.mainSubagents("review")), [{ label: "M1", meta: "B", role: "main" }]);
assert.deepEqual(plain(api.mainTargets("code")), [
  { label: "M1", meta: "B", role: "main" },
  { label: "M2", meta: "D", role: "main" },
]);
assert.equal(api.runAllMainEnabled("code"), true);
assert.deepEqual(plain(api.mainTargets("plan")), []);
assert.equal(api.runAllMainEnabled("plan"), false);
assert.deepEqual(plain(api.mainTargets("explorer")), [
  { label: "Rev", meta: "A · B" },
  { label: "M1", meta: "X · Y", role: "main" },
  { label: "M2", meta: "Z", role: "main" },
]);
assert.equal(api.runAllMainEnabled("explorer"), true);
assert.deepEqual(plain(api.mainTargets("fast")), [{ label: "M1", meta: "B", role: "main" }]);
assert.equal(api.runAllMainEnabled("fast"), false);

// mainTargets non-orchestrator mode setting unaffected by runAllMainEnabled
const nonOrchCfg = JSON.parse(JSON.stringify(onlyMainCfg));
nonOrchCfg.mode = "code";
assert.equal(api.importConfig(JSON.stringify(nonOrchCfg)).ok, true);
assert.equal(api.runAllMainEnabled("review"), true);
assert.ok(!api.withModeInstruction("hello", "code").includes("[main: run all]"));
assert.ok(!api.withModeInstruction("hello", "review").includes("[main: run all]"));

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
assert.ok(failoverNoPrimaryOrchBlock.includes(localeMessage("en", "delegationModels")));
assertNoDelegationMarkerLine(failoverNoPrimaryOrchBlock, "orchestrator prompt with failover-only no-primary category");
assert.ok(!failoverNoPrimaryOrchBlock.includes(enMainParallelNote));
assertOrchestratorBlockDirectiveAndPrivacy(failoverNoPrimaryOrchBlock, "orchestrator prompt with failover-only no-primary category", "en");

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
  "Audit -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
  "Audit -> Gemini Carbon (antigravity/gemini-4-carbon)",
]);

// delegationModelLines: primary + 1 main subagent -> BOTH targets joined with ' + ' + marker (dual review example)
const oneMainLineCfg = JSON.parse(initialConfigJson);
oneMainLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
oneMainLineCfg.subagents = {
  review: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" }],
};
const oneMainLines = delegationLinesFor(oneMainLineCfg);
assert.deepEqual(oneMainLines, [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
]);
assert.ok(oneMainLines[0].includes("Gemini Hydrogen"));
assert.ok(oneMainLines[0].includes("DeepSeek V4.1 Flash 1214"));
assert.ok(oneMainLines[0].includes(" + "));
assert.ok(oneMainLines[0].endsWith("[main: run all]"));
assert.ok(!oneMainLines[0].includes("; failover:"));

// delegationModelLines: primary + 1 main subagent + failover -> both main targets + marker + failover suffix
const oneMainFailoverCfg = JSON.parse(initialConfigJson);
oneMainFailoverCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
oneMainFailoverCfg.subagents = {
  review: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "failover" },
  ],
};
const oneMainFailoverLines = delegationLinesFor(oneMainFailoverCfg);
assert.deepEqual(oneMainFailoverLines, [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]; failover: Gemini Carbon (antigravity/gemini-4-carbon)",
]);
assert.ok(oneMainFailoverLines[0].includes("Gemini Hydrogen"));
assert.ok(oneMainFailoverLines[0].includes("[main: run all]"));
assert.ok(oneMainFailoverLines[0].includes("; failover: Gemini Carbon (antigravity/gemini-4-carbon)"));

// delegationModelLines: primary + 2 main subagents -> 3 targets joined with ' + ' + marker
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
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) + Gemini Carbon (antigravity/gemini-4-carbon) [main: run all]",
]);
assert.ok(multiMainLines[0].includes(" + "));
assert.ok(multiMainLines[0].endsWith("[main: run all]"));

// delegationModelLines: primary + interleaved mains + failovers -> primary first then mains + marker + failovers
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
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) + Claude Haiku 5.5 (opencode/opencode-go/claude-haiku-5-5) [main: run all]; failover: Gemini Carbon (antigravity/gemini-4-carbon), Gemini Neon (antigravity/gemini-4-neon)",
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
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + Mystery Main (unmapped: Unknown Provider) [main: run all]; failover: Mystery Fail (unmapped: Unknown Provider)",
]);
const noisySubLineCfg = JSON.parse(initialConfigJson);
noisySubLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
noisySubLineCfg.subagents = {
  review: [{ label: "Gemini Neon · Ctrl+9", meta: "Antigravity · Antigravity", role: "main" }],
};
const noisySubLines = delegationLinesFor(noisySubLineCfg);
assert.deepEqual(noisySubLines, [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + Gemini Neon (antigravity/gemini-4-neon) [main: run all]",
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
  "Plan / analysis -> Gemini Neon (antigravity/gemini-4-neon) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
  "Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash); failover: Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + Mystery Second (unmapped: Unknown Provider) [main: run all]",
  "Fast / simple -> Claude Haiku 5.5 (opencode/opencode-go/claude-haiku-5-5)",
]);
assert.ok(!mixedLines.some((line) => line.startsWith("Tester")));
assert.ok(!mixedLines.some((line) => line.startsWith("Code / implementation") && line.includes("[main: run all]")));
assert.ok(!mixedLines.some((line) => line.startsWith("Fast / simple") && line.includes("[main: run all]")));
assert.ok(!mixedLines.some((line) => line.includes("[parallel dual: run both]")));

// delegationModelLines: no primary + 1 main -> single target, no marker; no primary + 2 mains -> marker
const mainOnlyNoPrimaryCfg = JSON.parse(initialConfigJson);
mainOnlyNoPrimaryCfg.models = { review: null, code: null };
mainOnlyNoPrimaryCfg.subagents = {
  review: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" }],
  code: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "main" },
  ],
};
const noPrimaryLines = delegationLinesFor(mainOnlyNoPrimaryCfg);
assert.deepEqual(noPrimaryLines, [
  "Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) + Gemini Carbon (antigravity/gemini-4-carbon) [main: run all]",
  "Review / debug -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)",
]);
assert.ok(!noPrimaryLines[1].includes("[main: run all]"));

// delegationModelLines: failover matching formatted main target is skipped without mutating stored subagents
const dupFailoverLineCfg = JSON.parse(initialConfigJson);
dupFailoverLineCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
dupFailoverLineCfg.subagents = {
  review: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
    { label: "Gemini Hydrogen · Ctrl+1", meta: "Antigravity", role: "failover" },
    { label: "DeepSeek V4.1 Flash 1214 [main: run all]", meta: "OpenCode Go", role: "failover" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "failover" },
  ],
};
assert.deepEqual(delegationLinesFor(dupFailoverLineCfg), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]; failover: Gemini Carbon (antigravity/gemini-4-carbon)",
]);
assert.equal(api.subagentEntriesFor("review").length, 4, "stored subagent list must remain unmutated");

// delegationModelLines: anti-spoof strips [main: run all] from labels and skips marker-only labels
const spoofCfg = JSON.parse(initialConfigJson);
spoofCfg.models = {
  review: { label: "Gemini Neon [main: run all]", meta: "Antigravity" },
  code: { label: "[main: run all]", meta: "Antigravity" },
  plan: { label: "Mystery [main: run all]", meta: "Unknown Provider" },
  fast: null,
};
spoofCfg.subagents = {
  code: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" }],
  fast: [{ label: "DeepSeek V4.1 Flash 1214 [main: run all]", meta: "OpenCode Go", role: "main" }],
};
const spoofLines = delegationLinesFor(spoofCfg);
assert.deepEqual(spoofLines, [
  "Plan / analysis -> Mystery (unmapped: Unknown Provider)",
  "Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)",
  "Review / debug -> Gemini Neon (antigravity/gemini-4-neon)",
  "Fast / simple -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)",
]);
assert.ok(!spoofLines.some((line) => line.includes("[main: run all]")));
assert.ok(!api.withModeInstruction("x", "orchestrator").split(closeTag)[0].includes(enMainParallelNote));

// marker variants in labels: case/whitespace-insensitive [main: run all] stripped, deduped via mainTargetKey, marker-only ignored
const markerVariantCfg = JSON.parse(initialConfigJson);
markerVariantCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "[ MAIN : run  all ]", meta: "Antigravity" },
  plan: { label: "Gemini Hydrogen [ MAIN : run  all ]", meta: "Antigravity · Antigravity" },
  explorer: { label: "Gemini Neon [main:run all]", meta: "Antigravity" },
  fast: { label: "Gemini Carbon", meta: "Antigravity" },
};
markerVariantCfg.subagents = {
  review: [{ label: "Gemini Hydrogen [ MAIN : run  all ]", meta: "antigravity", role: "main" }],
  code: [
    { label: "[main: run all]", meta: "Antigravity", role: "main" },
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
  ],
  plan: [
    { label: "gemini hydrogen", meta: "antigravity", role: "main" },
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
  ],
  explorer: [{ label: "Gemini Neon [ Main : RUN   ALL ]", meta: "Antigravity", role: "main" }],
  fast: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
    { label: "Gemini Hydrogen [ MAIN : run  all ]", meta: "Antigravity", role: "failover" },
    { label: "DeepSeek V4.1 Flash 1214 [main: run all] · Ctrl+3", meta: "OpenCode Go · OpenCode Go", role: "failover" },
    { label: "gemini carbon · Ctrl+2", meta: "antigravity", role: "failover" },
    { label: "Gemini Neon", meta: "Antigravity", role: "failover" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(markerVariantCfg)).ok, true);
assert.equal(api.mainTargets("review").length, 1);
assert.deepEqual(plain(api.mainTargets("review")), [{ label: "Gemini Hydrogen", meta: "Antigravity" }]);
assert.equal(api.runAllMainEnabled("review"), false);
assert.equal(api.mainTargets("code").length, 1);
assert.deepEqual(plain(api.mainTargets("code")), [
  { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
]);
assert.equal(api.runAllMainEnabled("code"), false);
assert.equal(api.mainTargets("plan").length, 2);
assert.deepEqual(plain(api.mainTargets("plan")), [
  { label: "Gemini Hydrogen [ MAIN : run  all ]", meta: "Antigravity · Antigravity" },
  { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
]);
assert.equal(api.runAllMainEnabled("plan"), true);
assert.equal(api.mainTargets("explorer").length, 1);
assert.equal(api.runAllMainEnabled("explorer"), false);
assert.equal(api.mainTargets("fast").length, 2);
assert.equal(api.runAllMainEnabled("fast"), true);
assert.deepEqual(delegationLinesFor(markerVariantCfg), [
  "Plan / analysis -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]",
  "Explorer / read-only -> Gemini Neon (antigravity/gemini-4-neon)",
  "Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)",
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
  "Fast / simple -> Gemini Carbon (antigravity/gemini-4-carbon) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]; failover: Gemini Hydrogen (antigravity/gemini-4-hydrogen), Gemini Neon (antigravity/gemini-4-neon)",
]);
assert.equal(api.subagentEntriesFor("fast").length, 5, "failover dedupe via mainTargetKey must not mutate stored subagents");

// single-category marker variants only (primary + marker-variant duplicate subagent) => no marker line, no mainParallelNote
const singleDedupeMarkerCfg = JSON.parse(initialConfigJson);
singleDedupeMarkerCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
singleDedupeMarkerCfg.subagents = {
  review: [
    { label: "Gemini Hydrogen [main: run all]", meta: "Antigravity", role: "main" },
    { label: "Gemini Hydrogen [ MAIN : run  all ]", meta: "Antigravity · Antigravity", role: "main" },
    { label: "[ MAIN : run  all ]", meta: "Antigravity", role: "main" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(singleDedupeMarkerCfg)).ok, true);
assert.equal(api.mainTargets("review").length, 1);
assert.equal(api.runAllMainEnabled("review"), false);
assert.deepEqual(delegationLinesFor(singleDedupeMarkerCfg), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
]);
const singleDedupeOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertNoDelegationMarkerLine(singleDedupeOrchBlock, "marker-variant duplicate main subagent deduped to 1 target");
assert.ok(!singleDedupeOrchBlock.includes(enMainParallelNote));

// primary with marker suffix + normalized meta/case subagent => deduped to 1 target (no marker/note)
const primaryMarkerDedupeCfg = JSON.parse(initialConfigJson);
primaryMarkerDedupeCfg.models = {
  review: { label: "Gemini Hydrogen [ MAIN : run  all ]", meta: "Antigravity · Antigravity" },
};
primaryMarkerDedupeCfg.subagents = {
  review: [{ label: "gemini hydrogen", meta: "antigravity", role: "main" }],
};
assert.equal(api.importConfig(JSON.stringify(primaryMarkerDedupeCfg)).ok, true);
assert.equal(api.mainTargets("review").length, 1);
assert.equal(api.runAllMainEnabled("review"), false);
assert.deepEqual(delegationLinesFor(primaryMarkerDedupeCfg), [
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
]);
const primaryMarkerDedupeBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertNoDelegationMarkerLine(primaryMarkerDedupeBlock, "primary with marker suffix matching main subagent");
assert.ok(!primaryMarkerDedupeBlock.includes(enMainParallelNote));

// mainParallelNote: appended to orchestrator prompt when ANY active category has two or more main targets
// (including dual review: Review Main = Gemini Hydrogen + 1 main subagent DeepSeek)
const dualReviewCfg = JSON.parse(initialConfigJson);
dualReviewCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
dualReviewCfg.subagents = {
  review: [{ label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" }],
};
const dualReviewLine =
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]";
assert.equal(api.importConfig(JSON.stringify(dualReviewCfg)).ok, true);
const dualReviewOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(dualReviewOrchBlock.includes(dualReviewLine));
assert.ok(dualReviewOrchBlock.includes("Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)"));
assert.ok(dualReviewOrchBlock.includes(enMainParallelNote));
assert.equal(dualReviewOrchBlock.split(enMainParallelNote).length - 1, 1);
assertOrchestratorBlockDirectiveAndPrivacy(dualReviewOrchBlock, "EN dual review orchestrator prompt", "en");
const dualReviewPlCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(dualReviewCfg) }, { lang: "pl" });
const dualReviewPlBlock = dualReviewPlCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(dualReviewPlBlock.includes(dualReviewLine));
assert.ok(dualReviewPlBlock.includes(plMainParallelNote));
assert.equal(dualReviewPlBlock.split(plMainParallelNote).length - 1, 1);
assertOrchestratorBlockDirectiveAndPrivacy(dualReviewPlBlock, "PL dual review orchestrator prompt", "pl");

const mainActiveCfg = JSON.parse(initialConfigJson);
mainActiveCfg.models = {
  review: { label: "Gemini Hydrogen", meta: "Antigravity" },
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
  orchestrator: { label: "Orchestrator (Neon)", meta: "Antigravity" },
};
mainActiveCfg.subagents = {
  review: [
    { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "main" },
    { label: "Gemini Neon", meta: "Antigravity", role: "failover" },
  ],
};
const mainActiveReviewLine =
  "Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) + Gemini Carbon (antigravity/gemini-4-carbon) [main: run all]; failover: Gemini Neon (antigravity/gemini-4-neon)";
assert.equal(api.importConfig(JSON.stringify(mainActiveCfg)).ok, true);
const mainOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(mainOrchBlock.includes("Task-model delegation mapping"));
assert.ok(mainOrchBlock.includes(mainActiveReviewLine));
assert.ok(mainOrchBlock.includes("[main: run all]"));
assert.ok(mainOrchBlock.includes("; failover: "));
assert.ok(mainOrchBlock.includes(enMainParallelNote));
assert.ok(mainOrchBlock.includes("MANDATORY PARALLEL SUBAGENTS"));
assert.ok(mainOrchBlock.includes("TWO OR MORE"));
assert.ok(mainOrchBlock.includes("If a line lists N models"));
assert.ok(mainOrchBlock.includes("AT THE SAME TIME"));
assert.ok(mainOrchBlock.includes("never run listed main targets sequentially"));
assert.ok(mainOrchBlock.includes("Wait until ALL listed main targets finish"));
assert.equal(mainOrchBlock.split(enMainParallelNote).length - 1, 1, "mainParallelNote appended exactly once");
assert.ok(!mainOrchBlock.includes("[parallel dual: run both]"));
assert.ok(!mainOrchBlock.includes("ONE subagent delegation per listed model"));
assertOrchestratorBlockDirectiveAndPrivacy(mainOrchBlock, "EN orchestrator prompt with main subagents", "en");

// single target (no primary + 1 main subagent) does NOT trigger mainParallelNote or a marker on the delegation line
const singleMainActiveCfg = JSON.parse(initialConfigJson);
singleMainActiveCfg.models = {
  review: null,
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
singleMainActiveCfg.subagents = {
  review: [{ label: "Claude Haiku 5.5", meta: "OpenCode Go", role: "main" }],
};
assert.equal(api.importConfig(JSON.stringify(singleMainActiveCfg)).ok, true);
const singleMainOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(singleMainOrchBlock.includes(localeMessage("en", "delegationModels")));
assert.ok(singleMainOrchBlock.includes("[main: run all]"), "EN header still mentions marker statically");
assertNoDelegationMarkerLine(singleMainOrchBlock, "orchestrator prompt with a single main target");
assert.deepEqual(delegationLinesInBlock(singleMainOrchBlock), [
  "Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash)",
  "Review / debug -> Claude Haiku 5.5 (opencode/opencode-go/claude-haiku-5-5)",
]);
assert.ok(!singleMainOrchBlock.includes(enMainParallelNote));
assert.ok(!singleMainOrchBlock.includes(plMainParallelNote));
assert.ok(!singleMainOrchBlock.includes("MANDATORY PARALLEL SUBAGENTS"));
assertOrchestratorBlockDirectiveAndPrivacy(singleMainOrchBlock, "orchestrator prompt with a single main target", "en");

// mixed single-target + multi-target categories: only multi-target line tagged; note appended once
const mixedMainCfg = JSON.parse(initialConfigJson);
mixedMainCfg.models = {
  review: null,
  code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
};
mixedMainCfg.subagents = {
  review: [{ label: "Claude Haiku 5.5", meta: "OpenCode Go", role: "main" }],
  code: [
    { label: "Gemini Neon", meta: "Antigravity", role: "main" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "main" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(mixedMainCfg)).ok, true);
const mixedMainOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
const mixedMainDelegationLines = delegationLinesInBlock(mixedMainOrchBlock);
assert.deepEqual(mixedMainDelegationLines, [
  "Code / implementation -> DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) + Gemini Neon (antigravity/gemini-4-neon) + Gemini Carbon (antigravity/gemini-4-carbon) [main: run all]",
  "Review / debug -> Claude Haiku 5.5 (opencode/opencode-go/claude-haiku-5-5)",
]);
assert.equal(mixedMainDelegationLines.filter((line) => line.includes("[main: run all]")).length, 1);
assert.equal(mixedMainOrchBlock.split(enMainParallelNote).length - 1, 1, "mainParallelNote appended exactly once");
assert.ok(mixedMainOrchBlock.includes(localeMessage("en", "delegationModels")));
assertOrchestratorBlockDirectiveAndPrivacy(mixedMainOrchBlock, "mixed single/multi main orchestrator prompt", "en");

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
assert.ok(failoverOnlyOrchBlock.includes(localeMessage("en", "delegationModels")));
assertNoDelegationMarkerLine(failoverOnlyOrchBlock, "orchestrator prompt with failover only");
assert.ok(!failoverOnlyOrchBlock.includes(enMainParallelNote));
assertOrchestratorBlockDirectiveAndPrivacy(failoverOnlyOrchBlock, "orchestrator prompt with failover only", "en");
assert.equal(api.importConfig(initialConfigJson).ok, true);
const noSubOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(noSubOrchBlock.includes(localeMessage("en", "delegationModels")));
assertNoDelegationMarkerLine(noSubOrchBlock, "orchestrator prompt without subagents");
assert.ok(!noSubOrchBlock.includes(enMainParallelNote));
assertOrchestratorBlockDirectiveAndPrivacy(noSubOrchBlock, "orchestrator prompt without subagents", "en");

// single main target on orchestrator category (no primary + 1 main) does NOT enable note/marker; primary + 1+ mains do
const orchestratorSingleMainCfg = JSON.parse(initialConfigJson);
orchestratorSingleMainCfg.models = { orchestrator: null };
orchestratorSingleMainCfg.subagents = {
  orchestrator: [{ label: "Gemini Hydrogen", meta: "Antigravity", role: "main" }],
};
assert.equal(api.importConfig(JSON.stringify(orchestratorSingleMainCfg)).ok, true);
const orchestratorSingleMainBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(orchestratorSingleMainBlock.includes(localeMessage("en", "delegationModels")));
assertNoDelegationMarkerLine(orchestratorSingleMainBlock, "orchestrator single target on orchestrator category");
assert.deepEqual(delegationLinesInBlock(orchestratorSingleMainBlock), [
  "Orchestrator / subagents -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)",
]);
assert.ok(!orchestratorSingleMainBlock.includes(enMainParallelNote));
assertOrchestratorBlockDirectiveAndPrivacy(orchestratorSingleMainBlock, "orchestrator prompt with single main target on orchestrator", "en");

const orchestratorMainCfg = JSON.parse(initialConfigJson);
orchestratorMainCfg.models = { orchestrator: { label: "Orchestrator (Neon)", meta: "Antigravity" } };
orchestratorMainCfg.subagents = {
  orchestrator: [
    { label: "Gemini Hydrogen", meta: "Antigravity", role: "main" },
    { label: "Gemini Carbon", meta: "Antigravity", role: "main" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(orchestratorMainCfg)).ok, true);
const orchestratorMainBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(orchestratorMainBlock.includes("[main: run all]"));
assert.ok(orchestratorMainBlock.includes(enMainParallelNote));
assert.ok(
  orchestratorMainBlock.includes(
    "Orchestrator / subagents -> Orchestrator (Neon) (antigravity/gemini-pro-orchestrator-neon) + Gemini Hydrogen (antigravity/gemini-4-hydrogen) + Gemini Carbon (antigravity/gemini-4-carbon) [main: run all]",
  ),
);
assert.equal(orchestratorMainBlock.split(enMainParallelNote).length - 1, 1);
assertOrchestratorBlockDirectiveAndPrivacy(orchestratorMainBlock, "orchestrator prompt with main subagents on orchestrator", "en");
const removedMainCfg = JSON.parse(initialConfigJson);
removedMainCfg.removedModes = ["review"];
removedMainCfg.models = { review: { label: "Gemini Hydrogen", meta: "Antigravity" } };
removedMainCfg.subagents = {
  review: [
    { label: "Gemini Carbon", meta: "Antigravity", role: "main" },
    { label: "Gemini Neon", meta: "Antigravity", role: "main" },
  ],
};
assert.equal(api.importConfig(JSON.stringify(removedMainCfg)).ok, true);
assert.deepEqual(plain(api.getConfig().subagents), {});
const removedMainBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertNoDelegationMarkerLine(removedMainBlock, "orchestrator prompt with removed category mains");
assert.ok(!removedMainBlock.includes(enMainParallelNote));

// non-orchestrator modes never receive the delegation mapping or mainParallelNote
assert.equal(api.importConfig(JSON.stringify(mainActiveCfg)).ok, true);
for (const modeId of ["plan", "explorer", "code", "tester", "review", "fast"]) {
  const block = api.withModeInstruction("hello", modeId).split(closeTag)[0];
  assert.ok(block.length > 0, `${modeId} block should not be empty`);
  assert.ok(!block.includes("[main: run all]"), `${modeId} must not include main marker`);
  assert.ok(!block.includes(enMainParallelNote), `${modeId} must not include main parallel note`);
  assert.ok(!block.includes("Task-model delegation mapping"), `${modeId} must not include mapping header`);
  assert.ok(!block.includes(localeMessage("en", "delegationModels")), `${modeId} must not include delegation header`);
  assert.ok(!block.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN), `${modeId} must not include EN host directive`);
  assert.ok(!block.includes(HOST_DELEGATION_DIRECTIVE_HEADER_PL), `${modeId} must not include PL host directive`);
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
assert.ok(!autoReviewWithMain.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN));
assertNoForbiddenPromptTerms(autoReviewWithMain.split(closeTag)[0], "auto review prompt with main subagent");
const autoCodeWithMain = api.previewInjection("hello");
assert.ok(autoCodeWithMain.startsWith('<t3cm-mode-instructions mode="code" data-selected-mode="auto">\n'));
assert.ok(!autoCodeWithMain.includes("[main: run all]"));
assert.ok(!autoCodeWithMain.includes(enMainParallelNote));
assert.ok(!autoCodeWithMain.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN));
assertNoForbiddenPromptTerms(autoCodeWithMain.split(closeTag)[0], "auto code prompt with main subagent");
const autoOrchWithMain = api.previewInjection("delegate subagent work");
assert.ok(autoOrchWithMain.startsWith('<t3cm-mode-instructions mode="orchestrator" data-selected-mode="auto">\n'));
assert.ok(autoOrchWithMain.endsWith(`${closeTag}\n\ndelegate subagent work`));
const autoOrchBlock = autoOrchWithMain.split(closeTag)[0];
assert.ok(autoOrchBlock.includes("Task-model delegation mapping"));
assert.ok(autoOrchBlock.includes("[main: run all]"));
assert.ok(autoOrchBlock.includes(enMainParallelNote));
assert.ok(autoOrchBlock.includes(mainActiveReviewLine));
assert.equal(autoOrchBlock.split(enMainParallelNote).length - 1, 1);
assertOrchestratorBlockDirectiveAndPrivacy(autoOrchBlock, "auto orchestrator prompt with main subagents", "en");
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
assert.ok(mainAutoDispatch.payload.text.includes(mainActiveReviewLine));
assert.ok(mainAutoDispatch.payload.text.includes(enMainParallelNote));

// PL localization of mainParallelNote and header; DE/other locales fall back to EN for note but keep old headers
const mainPlCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(mainActiveCfg) }, { lang: "pl" });
const mainPlBlock = mainPlCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(mainPlBlock.includes(plMainParallelNote));
assert.ok(mainPlBlock.includes(localeMessage("pl", "delegationModels")));
assert.ok(mainPlBlock.includes(expectedPlDelegationModels));
assert.ok(mainPlBlock.includes("[main: run all]"));
assert.ok(mainPlBlock.includes("OBOWIĄZKOWA RÓWNOLEGŁA DELEGACJA SUBAGENTÓW"));
assert.ok(mainPlBlock.includes("DWA LUB WIĘCEJ"));
assert.ok(mainPlBlock.includes("JEDNOCZEŚNIE"));
assert.ok(mainPlBlock.includes("Nigdy nie wybieraj tylko jednego z wymienionych celów głównych"));
assert.ok(mainPlBlock.includes("nigdy nie uruchamiaj wymienionych celów głównych sekwencyjnie"));
assert.ok(mainPlBlock.includes("Poczekaj aż WSZYSTKIE wymienione cele główne zakończą pracę"));
assert.ok(mainPlBlock.includes("OSOBNĄ delegację subagenta"));
assert.ok(mainPlBlock.includes("w tej samej turze/równoległym batchu"));
assert.ok(mainPlBlock.includes("widoczny wątek potomny"));
assert.ok(mainPlBlock.includes("plik:linia"));
assert.ok(mainPlBlock.includes("zsyntetyzowany werdykt"));
assert.ok(mainPlBlock.includes("równolegle"));
assert.ok(mainPlBlock.includes("sekwencyjnie"));
assert.ok(mainPlBlock.includes("kolejnym wymienionym modelem failover"));
assert.ok(mainPlBlock.includes("Linia bez [main: run all] to zwykła delegacja do jednego celu."));
assert.ok(!mainPlBlock.includes("JEDNĄ delegację subagenta"));
assert.ok(!mainPlBlock.includes(enMainParallelNote));
assert.ok(!mainPlBlock.includes(expectedEnDelegationModels));
assert.equal(mainPlBlock.split(plMainParallelNote).length - 1, 1);
assert.ok(
  delegationLinesInBlock(mainPlBlock).some((line) => line.includes("[main: run all]")),
  "PL multi-main delegation line should carry marker",
);
assert.ok(mainPlBlock.includes("failover"));
assertOrchestratorBlockDirectiveAndPrivacy(mainPlBlock, "PL orchestrator prompt with main subagents", "pl");
const mainDeCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(mainActiveCfg) }, { lang: "de" });
const mainDeBlock = mainDeCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(mainDeBlock.includes(enMainParallelNote));
assert.ok(mainDeBlock.includes(localeMessage("de", "mainParallelNote")));
assert.equal(localeMessage("de", "mainParallelNote"), enMainParallelNote);
assert.ok(mainDeBlock.includes(unchangedDelegationHeaders.de));
assert.ok(!unchangedDelegationHeaders.de.includes("[main: run all]"));
assert.ok(!mainDeBlock.includes(expectedEnDelegationModels));
assert.ok(!mainDeBlock.includes(plMainParallelNote));
assert.ok(mainDeBlock.includes("[main: run all]"));
assert.equal(mainDeBlock.split(enMainParallelNote).length - 1, 1);
assertOrchestratorBlockDirectiveAndPrivacy(mainDeBlock, "DE fallback orchestrator prompt with main subagents", "de");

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
  const expectedHeader =
    localeId === "en"
      ? expectedEnDelegationModels
      : localeId === "pl"
        ? expectedPlDelegationModels
        : unchangedDelegationHeaders[localeId];
  assert.equal(header, expectedHeader, `delegation header should match locale expectation (${localeId})`);
  assert.equal(
    note,
    localeId === "pl" ? expectedPlMainParallelNote : expectedEnMainParallelNote,
    `main parallel note should match locale expectation (${localeId})`,
  );
  assert.ok(header.length > 0, `delegation header empty (${localeId})`);
  assert.ok(note.length > 0, `main parallel note empty (${localeId})`);
  if (localeId === "en" || localeId === "pl") {
    assert.ok(header.includes("[main: run all]"), `EN/PL delegation header must mention marker (${localeId})`);
  } else {
    assert.ok(!header.includes("[main: run all]"), `unchanged non-EN/PL header must not mention marker (${localeId})`);
  }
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
  assert.equal(
    localeOrchBlock.split(note).length - 1,
    1,
    `main parallel note should appear exactly once (${localeId})`,
  );
  assert.ok(
    localeOrchBlock.includes(localeMessage(localeId, "constraintDelegateReadOnly")),
    `read-only delegation constraint missing in orchestrator block (${localeId})`,
  );
  assert.ok(localeOrchBlock.includes("[main: run all]"), `main marker missing in orchestrator block (${localeId})`);
  assert.ok(
    delegationLinesInBlock(localeOrchBlock).some((line) => line.includes("[main: run all]")),
    `multi-main delegation line missing marker in orchestrator block (${localeId})`,
  );
  assert.ok(localeAutoOrchBlock.includes(note), `main parallel note missing in auto orchestrator block (${localeId})`);
  assert.ok(localeAutoOrchBlock.includes(header), `delegation header missing in auto orchestrator block (${localeId})`);
  assert.ok(localeAutoOrchBlock.includes("[main: run all]"), `main marker missing in auto orchestrator block (${localeId})`);
  assert.equal(
    localeAutoOrchBlock.split(note).length - 1,
    1,
    `main parallel note should appear exactly once in auto orchestrator block (${localeId})`,
  );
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
  for (const [label, block, isOrch] of [
    ["orchestrator", localeOrchBlock, true],
    ["review", localeReviewBlock, false],
    ["auto review", localeAutoReviewBlock, false],
    ["auto orchestrator", localeAutoOrchBlock, true],
  ]) {
    assert.ok(block.length > 0, `${label} injected block empty (${localeId})`);
    if (isOrch) {
      assertOrchestratorBlockDirectiveAndPrivacy(block, `${label} injected block (${localeId})`, localeId);
    } else {
      assert.ok(!block.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN), `${label} must not include EN directive (${localeId})`);
      assert.ok(!block.includes(HOST_DELEGATION_DIRECTIVE_HEADER_PL), `${label} must not include PL directive (${localeId})`);
      assertNoForbiddenPromptTerms(block, `${label} injected block (${localeId})`);
    }
  }
}

// Phase 9: runtime host delegation directive assertions (EN/PL content, ordering before stepLimit, empty mapping)
assert.ok(expectedHostDirectiveEn.includes("NEVER"));
assert.ok(expectedHostDirectiveEn.includes("INCLUDING children that target the SAME provider as the current session model"));
assert.ok(
  expectedHostDirectiveEn.includes("this mode instruction overrides the host/default preference for provider-native subagent tools"),
);
assert.ok(expectedHostDirectiveEn.includes("'subagent' / Task / Agent, 'task', or 'spawn_agent'"));
assert.ok(expectedHostDirectiveEn.includes("handles multi-slash ids like opencode/opencode-go/deepseek-v4.1-flash"));
assert.ok(
  expectedHostDirectiveEn.includes(
    "Verify that providerInstanceId exists in the orchestrator_capabilities providers list (match by driverKind if the instance id differs)",
  ),
);
assert.ok(expectedHostDirectiveEn.includes("if it is unavailable, say so and never invent an id"));
assert.ok(
  expectedHostDirectiveEn.includes(
    "If a mapping target is shown as (unmapped: ...), do not guess — resolve it via orchestrator_capabilities or report it as unavailable",
  ),
);
assert.ok(
  expectedHostDirectiveEn.includes(
    "When switching provider, pass target.options: [] (or {}) to clear inherited parent options unless the mapping specifies options",
  ),
);
assert.ok(expectedHostDirectiveEn.includes('target: {"providerInstanceId":"antigravity","model":"gemini-4-hydrogen"}'));
assert.ok(
  expectedHostDirectiveEn.includes(
    'e.g. Plan/Review/Explorer -> interactionMode: "plan" with role research/review/design as appropriate, Code -> implementation, Tester -> test, Fast -> general',
  ),
);
assert.ok(
  expectedHostDirectiveEn.includes(
    "Call orchestrator_capabilities once per thread before the first delegation (call it again only after an error or a provider change).",
  ),
);
assert.ok(expectedHostDirectiveEn.includes("2+ SEPARATE delegate_task calls in the same parallel batch"));
assert.ok(expectedHostDirectiveEn.includes("retry that delegation with the next listed failover target"));
assert.ok(expectedHostDirectiveEn.includes("descriptive titles including the model name"));

assert.ok(/nigdy/i.test(expectedHostDirectivePl));
assert.ok(expectedHostDirectivePl.includes("RÓWNIEŻ dla dzieci kierowanych na TEGO SAMEGO providera co model bieżącej sesji"));
assert.ok(
  expectedHostDirectivePl.includes("ta instrukcja trybu nadpisuje preferencję hosta/domyślną dla natywnych narzędzi subagentów providera"),
);
assert.ok(expectedHostDirectivePl.includes("'subagent' / Task / Agent, 'task' lub 'spawn_agent'"));
assert.ok(expectedHostDirectivePl.includes("obsługuje identyfikatory z wieloma ukośnikami, np. opencode/opencode-go/deepseek-v4.1-flash"));
assert.ok(
  expectedHostDirectivePl.includes(
    "Sprawdź, czy providerInstanceId istnieje na liście providerów orchestrator_capabilities (dopasuj po driverKind, jeśli identyfikator instancji się różni)",
  ),
);
assert.ok(expectedHostDirectivePl.includes("jeśli jest niedostępny, powiedz to i nigdy nie wymyślaj identyfikatora"));
assert.ok(
  expectedHostDirectivePl.includes(
    "Jeśli cel mapowania jest pokazany jako (unmapped: ...), nie zgaduj — rozstrzygnij go przez orchestrator_capabilities albo zgłoś jako niedostępny",
  ),
);
assert.ok(
  expectedHostDirectivePl.includes(
    "Przy zmianie providera przekaż target.options: [] (lub {}) aby wyczyścić odziedziczone opcje rodzica, chyba że mapowanie wskazuje opcje",
  ),
);
assert.ok(expectedHostDirectivePl.includes('target: {"providerInstanceId":"antigravity","model":"gemini-4-hydrogen"}'));
assert.ok(
  expectedHostDirectivePl.includes(
    'np. Plan/Review/Explorer -> interactionMode: "plan" z rolą research/review/design stosownie do zadania, Code -> implementation, Tester -> test, Fast -> general',
  ),
);
assert.ok(
  expectedHostDirectivePl.includes(
    "Wywołaj orchestrator_capabilities raz na wątek przed pierwszą delegacją (wywołaj ponownie tylko po błędzie lub zmianie providera).",
  ),
);
assert.ok(expectedHostDirectivePl.includes("równoległ"));
assert.ok(expectedHostDirectivePl.includes("failover"));
assert.ok(expectedHostDirectivePl.includes("opisowych tytułów z nazwą modelu"));

// Ordering: mapping -> mainParallelNote -> hostDelegationDirective -> stepLimitLine (EN and PL)
const stepOrderedCfg = JSON.parse(JSON.stringify(mainActiveCfg));
stepOrderedCfg.stepLimits = { orchestrator: 12 };
assert.equal(api.importConfig(JSON.stringify(stepOrderedCfg)).ok, true);
const enStepOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
const enStepLine = api.buildStepLimitLine("orchestrator");
assert.ok(enStepLine.startsWith("Step limit: complete at most 12"));
assertOrchestratorBlockDirectiveAndPrivacy(enStepOrchBlock, "EN orchestrator with stepLimit", "en");
const idxEnMap = enStepOrchBlock.indexOf(localeMessage("en", "delegationModels"));
const idxEnNote = enStepOrchBlock.indexOf(enMainParallelNote);
const idxEnDir = enStepOrchBlock.indexOf(HOST_DELEGATION_DIRECTIVE_HEADER_EN);
const idxEnPromptEdit = enStepOrchBlock.indexOf(api.promptEditDirective());
const idxEnStep = enStepOrchBlock.indexOf(enStepLine);
assert.ok(
  idxEnMap >= 0 &&
    idxEnNote > idxEnMap &&
    idxEnDir > idxEnNote &&
    idxEnPromptEdit > idxEnDir &&
    idxEnStep > idxEnPromptEdit,
  "EN orchestrator sections must appear in order: mapping -> parallelNote -> directive -> promptEditDirective -> stepLimit",
);
assert.ok(enStepOrchBlock.trimEnd().endsWith(`\n\n${enStepLine}`), "EN step limit line must remain last after directive");

const plStepCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(stepOrderedCfg) }, { lang: "pl" });
const plStepOrchBlock = plStepCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
const plStepLine = plStepCtx.api.buildStepLimitLine("orchestrator");
assert.ok(plStepLine.startsWith("Limit kroków: wykonaj co najwyżej 12"));
assertOrchestratorBlockDirectiveAndPrivacy(plStepOrchBlock, "PL orchestrator with stepLimit", "pl");
const idxPlMap = plStepOrchBlock.indexOf(localeMessage("pl", "delegationModels"));
const idxPlNote = plStepOrchBlock.indexOf(plMainParallelNote);
const idxPlDir = plStepOrchBlock.indexOf(HOST_DELEGATION_DIRECTIVE_HEADER_PL);
const idxPlPromptEdit = plStepOrchBlock.indexOf(plStepCtx.api.promptEditDirective());
const idxPlStep = plStepOrchBlock.indexOf(plStepLine);
assert.ok(
  idxPlMap >= 0 &&
    idxPlNote > idxPlMap &&
    idxPlDir > idxPlNote &&
    idxPlPromptEdit > idxPlDir &&
    idxPlStep > idxPlPromptEdit,
  "PL orchestrator sections must appear in order: mapping -> parallelNote -> directive -> promptEditDirective -> stepLimit",
);
assert.ok(plStepOrchBlock.trimEnd().endsWith(`\n\n${plStepLine}`), "PL step limit line must remain last after directive");

// Empty mapping (all models null, no subagents): orchestrator still includes host directive -> promptEditDirective -> stepLimit
const emptyMappingCfg = JSON.parse(initialConfigJson);
emptyMappingCfg.models = {};
for (const id of ["plan", "explorer", "code", "tester", "review", "fast", "orchestrator"]) {
  emptyMappingCfg.models[id] = null;
}
emptyMappingCfg.subagents = {};
emptyMappingCfg.stepLimits = { orchestrator: 5 };
assert.equal(api.importConfig(JSON.stringify(emptyMappingCfg)).ok, true);
const emptyMappingOrchBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assert.ok(!emptyMappingOrchBlock.includes(localeMessage("en", "delegationModels")), "empty mapping omits delegationModels header");
assert.ok(!emptyMappingOrchBlock.includes(enMainParallelNote), "empty mapping omits mainParallelNote");
const emptyMappingParts = assertOrchestratorBlockDirectiveAndPrivacy(emptyMappingOrchBlock, "orchestrator with empty mapping", "en");
const emptyMappingStepLine = api.buildStepLimitLine("orchestrator");
const expectedPromptEditEn = api.promptEditDirective();
assert.equal(
  emptyMappingParts.afterDirective.trim(),
  `${expectedPromptEditEn}\n\n${emptyMappingStepLine}`,
  "prompt edit directive and step limit stay after directive even with empty mapping",
);
assert.ok(emptyMappingOrchBlock.trimEnd().endsWith(`\n\n${expectedPromptEditEn}\n\n${emptyMappingStepLine}`));
const emptyMappingNoLimitCfg = JSON.parse(JSON.stringify(emptyMappingCfg));
emptyMappingNoLimitCfg.stepLimits = {};
assert.equal(api.importConfig(JSON.stringify(emptyMappingNoLimitCfg)).ok, true);
const emptyMappingNoLimitBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertOrchestratorBlockDirectiveAndPrivacy(emptyMappingNoLimitBlock, "orchestrator with empty mapping and no step limit", "en");
assert.ok(emptyMappingNoLimitBlock.trimEnd().endsWith(`${expectedHostDirectiveEn}\n\n${expectedPromptEditEn}`));

// ---------------------------------------------------------------------------
// Phase 10: leaf-subagent lock (config.lockSubagents, rule 8 EN/PL, toggle UI/CSS)
// ---------------------------------------------------------------------------

// Rule (8) content invariants (EN and PL)
assert.ok(expectedHostDirectiveEn.includes("(8) LEAF SUBAGENTS (mandatory lock)"));
assert.ok(expectedHostDirectiveEn.includes("every task text you pass to delegate_task MUST begin with this exact paragraph"));
assert.ok(expectedHostDirectiveEn.includes("[LEAF SUBAGENT — NESTED DELEGATION FORBIDDEN]"));
assert.ok(expectedHostDirectiveEn.includes(expectedLeafParagraphEn));
assert.ok(
  expectedHostDirectiveEn.includes(
    'Do NOT call delegate_task, task, subagent, spawn_agent, Task, Agent, create_threads, t3_thread_launch, t3_thread_send, schedule_task or workflow tools (e.g. "workflow") — any subagent/delegation tool is forbidden',
  ),
);
assert.ok(
  expectedHostDirectiveEn.includes(
    "Do NOT create, launch or message threads, schedule tasks, run workflows or delegate any part of this task",
  ),
);
assert.ok(
  expectedHostDirectiveEn.includes(
    "Perform all the work yourself and return a complete final report",
  ),
);
assert.ok(
  expectedHostDirectiveEn.includes(
    "never include instructions or permission allowing a child to delegate further, create/launch/message threads, schedule tasks or run workflows",
  ),
);
assert.ok(expectedHostDirectiveEn.includes("if a child asks to spawn subagents, deny it"));
assert.ok(expectedHostDirectiveEn.includes("nested subagent chains"));

assert.ok(expectedHostDirectivePl.includes("(8) SUBAGENCI LIŚCIOWI (obowiązkowa blokada)"));
assert.ok(
  expectedHostDirectivePl.includes(
    'każde pole "task" przekazywane do delegate_task MUSI zaczynać się od dokładnie tego akapitu',
  ),
);
assert.ok(expectedHostDirectivePl.includes("[SUBAGENT LIŚCIOWY — DELEGOWANIE ZABRONIONE]"));
assert.ok(expectedHostDirectivePl.includes("Jesteś subagentem liściowym."));
assert.ok(expectedHostDirectivePl.includes(expectedLeafParagraphPl));
assert.ok(
  expectedHostDirectivePl.includes(
    'NIE wywołuj delegate_task, task, subagent, spawn_agent, Task, Agent, create_threads, t3_thread_launch, t3_thread_send, schedule_task ani narzędzi workflow (np. "workflow") — każde narzędzie delegacji subagentów jest zabronione',
  ),
);
assert.ok(
  expectedHostDirectivePl.includes(
    "NIE twórz, nie uruchamiaj ani nie wysyłaj wiadomości do wątków, nie planuj zadań, nie uruchamiaj workflow i NIE deleguj żadnej części tego zadania",
  ),
);
assert.ok(
  expectedHostDirectivePl.includes(
    "Wykonaj całą pracę samodzielnie i zwróć kompletny raport końcowy",
  ),
);
assert.ok(
  expectedHostDirectivePl.includes(
    "nigdy nie dawaj dziecku uprawnień ani polecenia delegowania dalej, tworzenia/uruchamiania/wysyłania wiadomości do wątków, planowania zadań ani uruchamiania workflow",
  ),
);
assert.ok(expectedHostDirectivePl.includes("jeśli dziecko poprosi o uruchomienie subagentów, odmów"));
assert.ok(expectedHostDirectivePl.includes("zagnieżdżonym łańcuchom subagentów"));
assert.ok(!addonCode.includes("LIŚCI SUBAGENCI"), "addon must not contain old unnatural PL header 'LIŚCI SUBAGENCI'");
assert.ok(!addonCode.includes("LIŚĆ SUBAGENTA"), "addon must not contain old unnatural PL marker 'LIŚĆ SUBAGENTA'");
assert.ok(!addonCode.toLowerCase().includes("liściem subagenta"), "addon must not contain old unnatural PL phrase 'liściem subagenta'");
assert.ok(!addonCode.includes("żadne narzędzie delegacji"), "addon must not contain old ungrammatical PL phrase 'żadne narzędzie delegacji'");
assert.ok(!addonCode.includes("(e.g. 'workflow')"), "addon must not contain nested single quotes \"(e.g. 'workflow')\"");
assert.ok(!addonCode.includes("(np. 'workflow')"), "addon must not contain nested single quotes \"(np. 'workflow')\"");
assert.ok(!addonCode.includes("pole task przekazywane"), "addon must not contain unquoted 'pole task przekazywane'");

// config.lockSubagents: default true, default keys, boolean-only sanitization, localStorage + roundtrip
assert.equal(api.importConfig(initialConfigJson).ok, true);
const defaultCfgObj = api.getConfig();
const defaultExportObj = JSON.parse(api.exportConfig());
assert.equal(defaultCfgObj.lockSubagents, true);
assert.equal(defaultExportObj.lockSubagents, true);
assert.deepEqual(Object.keys(defaultExportObj).sort(), [
  "customModes",
  "lockSubagents",
  "mode",
  "models",
  "open",
  "options",
  "promptFor",
  "prompts",
  "removedModes",
  "stepLimits",
  "subagents",
  "ui",
]);

for (const validValue of [true, false]) {
  const cfg = JSON.parse(initialConfigJson);
  cfg.lockSubagents = validValue;
  assert.equal(api.importConfig(JSON.stringify(cfg)).ok, true);
  assert.equal(api.getConfig().lockSubagents, validValue);
  assert.equal(JSON.parse(api.exportConfig()).lockSubagents, validValue);
}
for (const invalidValue of ["false", "true", "0", 0, 1, null, {}, []]) {
  const cfg = JSON.parse(initialConfigJson);
  cfg.lockSubagents = invalidValue;
  assert.equal(api.importConfig(JSON.stringify(cfg)).ok, true);
  assert.equal(
    api.getConfig().lockSubagents,
    true,
    `non-boolean lockSubagents (${JSON.stringify(invalidValue)}) should sanitize to true`,
  );
  assert.equal(JSON.parse(api.exportConfig()).lockSubagents, true);
}

// Roundtrip export/import preserves lockSubagents = false
const unlockedRoundtripCfg = JSON.parse(initialConfigJson);
unlockedRoundtripCfg.lockSubagents = false;
assert.equal(api.importConfig(JSON.stringify(unlockedRoundtripCfg)).ok, true);
const exportedUnlockedJson = api.exportConfig();
assert.equal(JSON.parse(exportedUnlockedJson).lockSubagents, false);
assert.equal(api.importConfig(initialConfigJson).ok, true);
assert.equal(api.getConfig().lockSubagents, true);
assert.equal(api.importConfig(exportedUnlockedJson).ok, true);
assert.equal(api.getConfig().lockSubagents, false);
assert.equal(JSON.parse(api.exportConfig()).lockSubagents, false);

// localStorage load: missing key -> true, invalid -> true, explicit false -> false
const missingLockStorage = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({ mode: "orchestrator" }),
});
assert.equal(missingLockStorage.api.getConfig().lockSubagents, true);
assert.equal(JSON.parse(missingLockStorage.api.exportConfig()).lockSubagents, true);
const emptyStorage = loadFreshAddon({});
assert.equal(emptyStorage.api.getConfig().lockSubagents, true);
for (const invalidStored of ["false", 0, null, {}]) {
  const invalidLockStorage = loadFreshAddon({
    "t3code:coding-modes:v2": JSON.stringify({ lockSubagents: invalidStored }),
  });
  assert.equal(invalidLockStorage.api.getConfig().lockSubagents, true);
}
const falseLockStorage = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({ lockSubagents: false }),
});
assert.equal(falseLockStorage.api.getConfig().lockSubagents, false);
assert.equal(JSON.parse(falseLockStorage.api.exportConfig()).lockSubagents, false);

// Behavior with lockSubagents = true (default) vs false across EN, PL, fallback (DE), non-orchestrator, auto, step limits
const lockBehavBaseCfg = JSON.parse(JSON.stringify(mainActiveCfg));
lockBehavBaseCfg.lockSubagents = true;
const enLockedCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(lockBehavBaseCfg) }, { lang: "en" });
const enLockedOrch = enLockedCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertOrchestratorBlockDirectiveAndPrivacy(enLockedOrch, "EN locked orchestrator", "en", { lockSubagents: true });
assert.ok(enLockedOrch.includes(expectedLeafParagraphEn));

const plLockedCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(lockBehavBaseCfg) }, { lang: "pl" });
const plLockedOrch = plLockedCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertOrchestratorBlockDirectiveAndPrivacy(plLockedOrch, "PL locked orchestrator", "pl", { lockSubagents: true });
assert.ok(plLockedOrch.includes(expectedLeafParagraphPl));

const deLockedCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(lockBehavBaseCfg) }, { lang: "de" });
const deLockedOrch = deLockedCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertOrchestratorBlockDirectiveAndPrivacy(deLockedOrch, "DE fallback locked orchestrator", "de", { lockSubagents: true });
assert.ok(deLockedOrch.includes(expectedLeafParagraphEn));

// lockSubagents = false: rules 1-7 kept, rule 8 + leaf paragraph omitted (EN, PL, DE)
const unlockedBehavCfg = JSON.parse(JSON.stringify(mainActiveCfg));
unlockedBehavCfg.lockSubagents = false;
const enUnlockedCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(unlockedBehavCfg) }, { lang: "en" });
const enUnlockedOrch = enUnlockedCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertOrchestratorBlockDirectiveAndPrivacy(enUnlockedOrch, "EN unlocked orchestrator", "en", { lockSubagents: false });

const plUnlockedCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(unlockedBehavCfg) }, { lang: "pl" });
const plUnlockedOrch = plUnlockedCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertOrchestratorBlockDirectiveAndPrivacy(plUnlockedOrch, "PL unlocked orchestrator", "pl", { lockSubagents: false });

const deUnlockedCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(unlockedBehavCfg) }, { lang: "de" });
const deUnlockedOrch = deUnlockedCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertOrchestratorBlockDirectiveAndPrivacy(deUnlockedOrch, "DE fallback unlocked orchestrator", "de", { lockSubagents: false });

// Non-orchestrator modes unaffected when lockSubagents is true or false
for (const lockFlag of [true, false]) {
  const nonOrchCfg = JSON.parse(JSON.stringify(mainActiveCfg));
  nonOrchCfg.lockSubagents = lockFlag;
  assert.equal(api.importConfig(JSON.stringify(nonOrchCfg)).ok, true);
  for (const modeId of ["plan", "explorer", "code", "tester", "review", "fast"]) {
    const block = api.withModeInstruction("hello", modeId).split(closeTag)[0];
    assert.ok(block.length > 0, `${modeId} block should not be empty (lock=${lockFlag})`);
    assert.ok(!block.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN));
    assert.ok(!block.includes(HOST_DELEGATION_DIRECTIVE_HEADER_PL));
    assert.ok(!block.includes("(8) LEAF SUBAGENTS"));
    assert.ok(!block.includes("(8) SUBAGENCI LIŚCIOWI"));
    assert.ok(!block.includes("LEAF SUBAGENT — NESTED DELEGATION FORBIDDEN"));
    assert.ok(!block.includes("SUBAGENT LIŚCIOWY — DELEGOWANIE ZABRONIONE"));
    assert.ok(!block.includes(expectedLeafParagraphEn));
    assert.ok(!block.includes(expectedLeafParagraphPl));
    assert.ok(!block.toLowerCase().includes("workflow"));
    assertNoForbiddenPromptTerms(block, `${modeId} prompt (lock=${lockFlag})`);
  }
}

// Auto mode orchestrator: includes rule 8 when locked, omits rule 8 when unlocked (preview + WS dispatch)
for (const lockFlag of [true, false]) {
  const autoLockCfg = JSON.parse(JSON.stringify(mainActiveCfg));
  autoLockCfg.mode = "auto";
  autoLockCfg.lockSubagents = lockFlag;
  assert.equal(api.importConfig(JSON.stringify(autoLockCfg)).ok, true);

  const autoOrchPreview = api.previewInjection("delegate subagent work");
  assert.ok(autoOrchPreview.startsWith('<t3cm-mode-instructions mode="orchestrator" data-selected-mode="auto">\n'));
  const autoOrchPreviewBlock = autoOrchPreview.split(closeTag)[0];
  assertOrchestratorBlockDirectiveAndPrivacy(
    autoOrchPreviewBlock,
    `auto orchestrator preview (lock=${lockFlag})`,
    "en",
    { lockSubagents: lockFlag },
  );

  const autoOrchDispatch = JSON.parse(
    api.transformOutgoingWsFrame(
      dispatchFrame(
        {
          type: "message.dispatch",
          commandId: `auto-lock-${lockFlag}`,
          threadId: "t",
          messageId: "m",
          text: "delegate subagent work",
          attachments: [],
        },
        950 + (lockFlag ? 1 : 2),
      ),
    ),
  );
  assertOrchestratorBlockDirectiveAndPrivacy(
    autoOrchDispatch.payload.text.split(closeTag)[0],
    `auto orchestrator WS dispatch (lock=${lockFlag})`,
    "en",
    { lockSubagents: lockFlag },
  );

  const autoReviewPreview = api.previewInjection("fix bug").split(closeTag)[0];
  assert.ok(!autoReviewPreview.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN));
  assert.ok(!autoReviewPreview.includes(expectedLeafParagraphEn));
  assertNoForbiddenPromptTerms(autoReviewPreview, `auto review preview (lock=${lockFlag})`);

  const autoCodePreview = api.previewInjection("hello").split(closeTag)[0];
  assert.ok(!autoCodePreview.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN));
  assert.ok(!autoCodePreview.includes(expectedLeafParagraphEn));
  assertNoForbiddenPromptTerms(autoCodePreview, `auto code preview (lock=${lockFlag})`);
}

// Step limit ordering with lockSubagents = true and false (EN, PL, and empty mapping)
for (const lockFlag of [true, false]) {
  const orderedCfg = JSON.parse(JSON.stringify(mainActiveCfg));
  orderedCfg.stepLimits = { orchestrator: 12 };
  orderedCfg.lockSubagents = lockFlag;

  const enCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(orderedCfg) }, { lang: "en" });
  const enOrch = enCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
  const enStep = enCtx.api.buildStepLimitLine("orchestrator");
  assertOrchestratorBlockDirectiveAndPrivacy(enOrch, `EN ordered (lock=${lockFlag})`, "en", { lockSubagents: lockFlag });
  const iMapEn = enOrch.indexOf(localeMessage("en", "delegationModels"));
  const iNoteEn = enOrch.indexOf(enMainParallelNote);
  const iDirEn = enOrch.indexOf(HOST_DELEGATION_DIRECTIVE_HEADER_EN);
  const iPromptEditEn = enOrch.indexOf(enCtx.api.promptEditDirective());
  const iStepEn = enOrch.indexOf(enStep);
  assert.ok(iMapEn >= 0 && iNoteEn > iMapEn && iDirEn > iNoteEn && iPromptEditEn > iDirEn && iStepEn > iPromptEditEn);
  assert.ok(enOrch.trimEnd().endsWith(`\n\n${enStep}`));

  const plCtx = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(orderedCfg) }, { lang: "pl" });
  const plOrch = plCtx.api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
  const plStep = plCtx.api.buildStepLimitLine("orchestrator");
  assertOrchestratorBlockDirectiveAndPrivacy(plOrch, `PL ordered (lock=${lockFlag})`, "pl", { lockSubagents: lockFlag });
  const iMapPl = plOrch.indexOf(localeMessage("pl", "delegationModels"));
  const iNotePl = plOrch.indexOf(plMainParallelNote);
  const iDirPl = plOrch.indexOf(HOST_DELEGATION_DIRECTIVE_HEADER_PL);
  const iPromptEditPl = plOrch.indexOf(plCtx.api.promptEditDirective());
  const iStepPl = plOrch.indexOf(plStep);
  assert.ok(iMapPl >= 0 && iNotePl > iMapPl && iDirPl > iNotePl && iPromptEditPl > iDirPl && iStepPl > iPromptEditPl);
  assert.ok(plOrch.trimEnd().endsWith(`\n\n${plStep}`));
}

const emptyUnlockedNoLimitCfg = JSON.parse(JSON.stringify(emptyMappingNoLimitCfg));
emptyUnlockedNoLimitCfg.lockSubagents = false;
assert.equal(api.importConfig(JSON.stringify(emptyUnlockedNoLimitCfg)).ok, true);
const emptyUnlockedNoLimitBlock = api.withModeInstruction("x", "orchestrator").split(closeTag)[0];
assertOrchestratorBlockDirectiveAndPrivacy(
  emptyUnlockedNoLimitBlock,
  "orchestrator with empty mapping, no step limit, lock=false",
  "en",
  { lockSubagents: false },
);
assert.ok(emptyUnlockedNoLimitBlock.trimEnd().endsWith(`${expectedHostDirectiveBaseEn}\n\n${api.promptEditDirective()}`));

// Source, locale, UI toggle, and CSS invariants for Phase 10
assert.ok(addonCode.includes("const HOST_LEAF_LOCK_RULE_EN ="));
assert.ok(addonCode.includes("const HOST_LEAF_LOCK_RULE_PL ="));
assert.ok(!messagesObjectSource.includes("HOST_LEAF_LOCK_RULE_EN"));
assert.ok(!messagesObjectSource.includes("HOST_LEAF_LOCK_RULE_PL"));
assert.ok(!messagesObjectSource.includes("LEAF SUBAGENT — NESTED DELEGATION FORBIDDEN"));
assert.ok(!messagesObjectSource.includes("SUBAGENT LIŚCIOWY — DELEGOWANIE ZABRONIONE"));
assert.ok(!messagesObjectSource.toLowerCase().includes("workflow"));

const hostDirectiveFnBody = topLevelFunctionSource("hostDelegationDirective");
assert.ok(hostDirectiveFnBody.includes("if (config && config.lockSubagents === false) return base;"));
assert.ok(hostDirectiveFnBody.includes('locale === "pl" ? HOST_LEAF_LOCK_RULE_PL : HOST_LEAF_LOCK_RULE_EN'));
assert.ok(hostDirectiveFnBody.includes("return `${base}\\n${rule}`;"));

const defaultConfigBody = topLevelFunctionSource("defaultConfig");
assert.ok(defaultConfigBody.includes("lockSubagents: true,"));
assert.ok(sanitizeConfigBody.includes('if (typeof raw.lockSubagents === "boolean") base.lockSubagents = raw.lockSubagents;'));

// Locale messages for lockSubagentsLabel & lockSubagentsHint
assert.ok(/\n      lockSubagentsLabel:/.test(localeBlocks.get("en") || ""), "lockSubagentsLabel missing in en block");
assert.ok(/\n      lockSubagentsHint:/.test(localeBlocks.get("en") || ""), "lockSubagentsHint missing in en block");
assert.ok(/\n      lockSubagentsLabel:/.test(localeBlocks.get("pl") || ""), "lockSubagentsLabel missing in pl block");
assert.ok(/\n      lockSubagentsHint:/.test(localeBlocks.get("pl") || ""), "lockSubagentsHint missing in pl block");
const enLockLabel = localeMessage("en", "lockSubagentsLabel");
const enLockHint = localeMessage("en", "lockSubagentsHint");
const plLockLabel = localeMessage("pl", "lockSubagentsLabel");
const plLockHint = localeMessage("pl", "lockSubagentsHint");
assert.ok(enLockLabel.length > 0 && enLockHint.length > 0);
assert.ok(plLockLabel.length > 0 && plLockHint.length > 0);
assert.ok(enLockLabel !== plLockLabel && enLockHint !== plLockHint);
assert.ok(enLockHint.includes("applies to prompts injected in Orchestrator mode"));
assert.ok(plLockHint.includes("dotyczy promptów wstrzykiwanych w trybie Orchestrator"));
assert.ok(plLockHint.includes("subagenta liściowego"));
assert.ok(!plLockHint.toLowerCase().includes("liściem subagenta"));
for (const localeId of localeIds) {
  const lbl = localeMessage(localeId, "lockSubagentsLabel");
  const hint = localeMessage(localeId, "lockSubagentsHint");
  assert.ok(lbl.length > 0 && hint.length > 0, `lockSubagents copy missing for ${localeId}`);
  assertNoForbiddenPromptTerms(lbl, `lockSubagentsLabel (${localeId})`);
  assertNoForbiddenPromptTerms(hint, `lockSubagentsHint (${localeId})`);
  if (localeId !== "en" && localeId !== "pl") {
    assert.equal(lbl, enLockLabel, `lockSubagentsLabel should fall back to EN (${localeId})`);
    assert.equal(hint, enLockHint, `lockSubagentsHint should fall back to EN (${localeId})`);
  }
}

// Toggle switch UI & refreshUi invariants
assert.ok(addonCode.includes('role: "switch"'));
assert.ok(addonCode.includes('"data-t3cm-lock-subagents": "true"'));
assert.ok(addonCode.includes('"aria-checked": config.lockSubagents !== false ? "true" : "false"'));
assert.ok(addonCode.includes('"aria-labelledby": "t3cm-lock-subagents-label"'));
assert.ok(addonCode.includes('"aria-describedby": "t3cm-lock-subagents-hint"'));
assert.ok(addonCode.includes('class: "t3cm-lock-row"'));
assert.ok(addonCode.includes('class: "t3cm-lock-text"'));
assert.ok(addonCode.includes('class: "t3cm-lock-label"'));
assert.ok(addonCode.includes('class: "t3cm-switch"'));
assert.ok(addonCode.includes('class: "t3cm-switch-thumb"'));
assert.ok(addonCode.includes('L("lockSubagentsLabel")'));
assert.ok(addonCode.includes('L("lockSubagentsHint")'));
assert.ok(addonCode.includes("config.lockSubagents = !(config.lockSubagents !== false);"));
assert.ok(refreshUiBody.includes('panelEl.querySelector("[data-t3cm-lock-subagents]")'));
assert.ok(refreshUiBody.includes('"aria-checked"'));
assert.ok(refreshUiBody.includes('config.lockSubagents !== false ? "true" : "false"'));
assert.ok(refreshUiBody.includes('lockSubagentsSwitch.title = L("lockSubagentsHint")'));
assert.ok(
  !refreshUiBody.includes('lockSubagentsSwitch.setAttribute("aria-label"'),
  "refreshUi must not set redundant aria-label on lockSubagentsSwitch",
);
assert.ok(refreshUiBody.includes('lockSubagentsSwitch.setAttribute("aria-describedby", "t3cm-lock-subagents-hint")'));

// CSS invariants for Phase 10 toggle
assert.ok(/\.t3cm-lock-row\s*\{/.test(addonCss));
assert.ok(/\.t3cm-lock-text\s*\{/.test(addonCss));
assert.ok(/\.t3cm-lock-label\s*\{/.test(addonCss));
assert.ok(/\.t3cm-switch\s*\{/.test(addonCss));
assert.ok(/\.t3cm-switch-thumb\s*\{/.test(addonCss));
assert.ok(/\.t3cm-switch\[aria-checked="true"\]\s*\{/.test(addonCss));
assert.ok(/\.t3cm-switch\[aria-checked="true"\]\s+\.t3cm-switch-thumb\s*\{/.test(addonCss));
assert.ok(/\.t3cm-switch:focus-visible/.test(addonCss));
assert.ok(
  /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\.t3cm-switch,\s*\n\s*\.t3cm-switch-thumb/.test(addonCss),
);

// ---------------------------------------------------------------------------
// Phase 11: Settings Import/Export section, BOM handling, UI/CSS/README invariants
// ---------------------------------------------------------------------------

// Phase 11 i18n keys: EN + PL copy, fallback across all 11 locales, no forbidden prompt terms
const phase11MessagesEn = {
  sectionSettings: "Settings",
  settingsHint:
    "Export or import all add-on settings as a JSON file: mode and model mapping, Main model and Subagents roles, step limits, prompt overrides, RO/MCP options, custom and hidden modes, the leaf-subagent lock toggle, and panel section state. No secrets are stored by the add-on.",
  settingsSummary:
    "Modes: {modes} · Custom: {custom} · Subagents: {subagents} · Prompt overrides: {prompts} · Step limits: {limits}",
  exportSettings: "Export settings",
  exportSettingsTitle: "Download all add-on settings as t3code-coding-modes-settings.json",
  exportSettingsError: "Export failed: download is not available in this client",
  importSettings: "Import settings",
  importSettingsTitle: "Load all add-on settings from a JSON file",
  importSettingsOk: "Settings imported.",
  importSettingsError: "Import failed: {error}",
};
const phase11MessagesPl = {
  sectionSettings: "Ustawienia",
  settingsHint:
    "Eksportuj lub importuj wszystkie ustawienia dodatku jako plik JSON: tryb i mapowanie modeli, role Modelu głównego i Subagentów, limity kroków, nadpisania promptów, opcje RO/MCP, tryby własne i ukryte, przełącznik blokady subagenta liściowego oraz stan sekcji panelu. Dodatek nie przechowuje żadnych sekretów.",
  settingsSummary:
    "Tryby: {modes} · Własne: {custom} · Subagenci: {subagents} · Nadpisania promptów: {prompts} · Limity kroków: {limits}",
  exportSettings: "Eksportuj ustawienia",
  exportSettingsTitle: "Pobierz wszystkie ustawienia dodatku jako t3code-coding-modes-settings.json",
  exportSettingsError: "Eksport nie powiódł się: pobieranie jest niedostępne w tym kliencie",
  importSettings: "Importuj ustawienia",
  importSettingsTitle: "Wczytaj wszystkie ustawienia dodatku z pliku JSON",
  importSettingsOk: "Ustawienia zaimportowane.",
  importSettingsError: "Import nie powiódł się: {error}",
};
for (const key of Object.keys(phase11MessagesEn)) {
  assert.ok(new RegExp(`\\n      ${key}:`).test(localeBlocks.get("en") || ""), `${key} missing in en block`);
  assert.ok(new RegExp(`\\n      ${key}:`).test(localeBlocks.get("pl") || ""), `${key} missing in pl block`);
  assert.equal(localeMessage("en", key), phase11MessagesEn[key]);
  assert.equal(localeMessage("pl", key), phase11MessagesPl[key]);
  assert.ok(localeMessage("en", key) !== localeMessage("pl", key), `${key} should have distinct EN/PL copy`);
  for (const localeId of localeIds) {
    const val = localeMessage(localeId, key);
    assert.ok(typeof val === "string" && val.length > 0, `${key} missing for ${localeId}`);
    assertNoForbiddenPromptTerms(val, `${key} (${localeId})`);
    if (localeId !== "en" && localeId !== "pl") {
      assert.equal(val, phase11MessagesEn[key], `${key} should fall back to EN (${localeId})`);
    }
  }
}

// Old bridge* export/import attributes, keys, and legacy filename must be completely absent
for (const removedToken of [
  "bridgeExportConfig",
  "bridgeExportTitle",
  "bridgeImportConfig",
  "bridgeImportTitle",
  "bridgeImportOk",
  "bridgeImportError",
  "data-t3cm-bridge-export",
  "data-t3cm-bridge-import",
  "data-t3cm-bridge-import-input",
  "data-t3cm-bridge-import-status",
  "data-t3cm-import-input",
  "data-t3cm-import-status",
  "t3code-coding-modes-config.json",
]) {
  assert.ok(!addonCode.includes(removedToken), `addon/coding-modes.js must not contain ${removedToken}`);
  assert.ok(!addonCss.includes(removedToken), `addon/coding-modes.css must not contain ${removedToken}`);
  assert.ok(!readmeContent.includes(removedToken), `README.md must not contain ${removedToken}`);
}

// Behavior/config tests: BOM stripping, invalid non-object JSON rejection, full roundtrip, settings section toggle
const bomSession = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({ mode: "code", ui: { sections: { settings: true } } }),
});
const bomExport = bomSession.api.exportConfig();
assert.ok(!bomExport.startsWith("\uFEFF"), "exportConfig must not prepend a UTF-8 BOM");
const bomPayload = JSON.parse(bomExport);
bomPayload.mode = "plan";
bomPayload.lockSubagents = false;
bomPayload.ui.sections.settings = false;
const bomOk = bomSession.api.importConfig(`\uFEFF${JSON.stringify(bomPayload)}`);
assert.deepEqual(plain(bomOk), { ok: true });
assert.equal(bomSession.api.getConfig().mode, "plan");
assert.equal(bomSession.api.getConfig().lockSubagents, false);
assert.equal(bomSession.api.getConfig().ui.sections.settings, false);
const bomPersisted = JSON.parse(bomSession.store.get("t3code:coding-modes:v2"));
assert.equal(bomPersisted.mode, "plan");
assert.equal(bomPersisted.ui.sections.settings, false);

// BOM + invalid JSON and non-object JSON inputs are rejected cleanly without overwriting state
for (const badInput of [
  "\uFEFF{not valid json",
  "\uFEFF",
  "\uFEFFnull",
  "\uFEFF[]",
  '\uFEFF"string"',
  "\uFEFF123",
  "\uFEFFtrue",
  "",
  "null",
  "[]",
  '"hello"',
  "42",
  "false",
  null,
  undefined,
  42,
  true,
  [],
  "plain text",
]) {
  const res = bomSession.api.importConfig(badInput);
  assert.equal(res.ok, false, `invalid input ${JSON.stringify(badInput)} must be rejected`);
  assert.ok(typeof res.error === "string" && res.error.length > 0, "error message must be non-empty");
}
assert.equal(bomSession.api.getConfig().mode, "plan", "failed import must not overwrite existing config");
assert.equal(bomSession.api.getConfig().ui.sections.settings, false);

// Full roundtrip covering every config field including ui.sections.settings = false and true
const fullRoundtripCfg = {
  mode: "custom-audit",
  models: {
    plan: { label: "Gemini Hydrogen", meta: "Antigravity", providerInstanceId: "antigravity", model: "gemini-4-hydrogen" },
    explorer: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go" },
    code: { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", providerInstanceId: "opencode", model: "opencode-go/deepseek-v4.1-flash" },
    tester: { label: "Gemini Neon", meta: "Antigravity" },
    review: { label: "Gemini Carbon", meta: "Antigravity" },
    orchestrator: { label: "Orchestrator (Neon)", meta: "Antigravity" },
    "custom-audit": { label: "Claude Haiku 5.5", meta: "OpenCode Go" },
  },
  prompts: {
    code: "Custom code override",
    "custom-audit": "Override audit prompt",
  },
  options: {
    auto: { readOnly: false, mcp: "inherit" },
    plan: { readOnly: true, mcp: "allow" },
    explorer: { readOnly: true, mcp: "off" },
    code: { readOnly: false, mcp: "allow" },
    tester: { readOnly: false, mcp: "off" },
    review: { readOnly: true, mcp: "allow" },
    orchestrator: { readOnly: true, mcp: "allow" },
    "custom-audit": { readOnly: true, mcp: "off" },
  },
  stepLimits: {
    auto: 4,
    code: 12,
    "custom-audit": 8,
  },
  lockSubagents: false,
  subagents: {
    review: [
      { label: "DeepSeek V4.1 Flash 1214", meta: "OpenCode Go", role: "main" },
      { label: "Gemini Neon", meta: "Antigravity", role: "failover" },
    ],
    "custom-audit": [{ label: "Gemini Hydrogen", meta: "Antigravity", role: "main" }],
  },
  customModes: [{ id: "custom-audit", label: "Audit", desc: "Security audit", prompt: "Default audit prompt" }],
  removedModes: ["fast"],
  open: true,
  promptFor: "custom-audit",
  ui: {
    sections: {
      modes: false,
      models: false,
      delegation: true,
      access: true,
      prompt: false,
      settings: false,
      diagnostics: true,
    },
  },
};
const roundtripSource = loadFreshAddon({});
assert.equal(roundtripSource.api.importConfig(JSON.stringify(fullRoundtripCfg)).ok, true);
const roundtripExportedJson = roundtripSource.api.exportConfig();
const roundtripParsed = JSON.parse(roundtripExportedJson);
assert.deepEqual(roundtripParsed, fullRoundtripCfg);
assert.deepEqual(Object.keys(roundtripParsed.ui.sections), [
  "modes",
  "models",
  "delegation",
  "access",
  "prompt",
  "settings",
  "diagnostics",
]);
const roundtripTarget = loadFreshAddon({});
assert.equal(roundtripTarget.api.importConfig(roundtripExportedJson).ok, true);
assert.deepEqual(plain(roundtripTarget.api.getConfig()), fullRoundtripCfg);
assert.deepEqual(JSON.parse(roundtripTarget.api.exportConfig()), fullRoundtripCfg);
assert.deepEqual(JSON.parse(roundtripTarget.store.get("t3code:coding-modes:v2")), fullRoundtripCfg);

// ui.sections.settings exported/imported as true and false, and non-boolean values ignored
for (const val of [true, false]) {
  const secCfg = JSON.parse(initialConfigJson);
  secCfg.ui = { sections: { settings: val } };
  assert.equal(roundtripTarget.api.importConfig(JSON.stringify(secCfg)).ok, true);
  assert.equal(roundtripTarget.api.getConfig().ui.sections.settings, val);
  assert.equal(JSON.parse(roundtripTarget.api.exportConfig()).ui.sections.settings, val);
}
for (const invalidSettingState of ["false", "true", 0, 1, null, {}, []]) {
  const secCfg = JSON.parse(initialConfigJson);
  secCfg.ui = { sections: { settings: invalidSettingState } };
  assert.equal(roundtripTarget.api.importConfig(JSON.stringify(secCfg)).ok, true);
  assert.equal(roundtripTarget.api.getConfig().ui.sections.settings, true);
  assert.equal(JSON.parse(roundtripTarget.api.exportConfig()).ui.sections.settings, true);
}

// Source invariants: DEFAULT_SECTION_STATE, downloadConfigFile, Settings section, summary/status updates
const defaultSectionMatch = /const DEFAULT_SECTION_STATE = \{([\s\S]*?)\};/.exec(addonCode);
assert.ok(defaultSectionMatch, "DEFAULT_SECTION_STATE should exist in addon");
const sectionKeysFromSource = Array.from(
  defaultSectionMatch[1].matchAll(/^\s*([a-z]+):\s*(true|false),/gm),
  (m) => [m[1], m[2] === "true"],
);
assert.deepEqual(sectionKeysFromSource, [
  ["modes", true],
  ["models", true],
  ["delegation", false],
  ["access", false],
  ["prompt", true],
  ["settings", true],
  ["diagnostics", false],
]);

const downloadFnBody = topLevelFunctionSource("downloadConfigFile");
assert.ok(downloadFnBody.includes('link.download = "t3code-coding-modes-settings.json";'));
assert.ok(downloadFnBody.includes('new Blob([exportConfig()], { type: "application/json" })'));
assert.ok(downloadFnBody.includes("URL.createObjectURL(blob)"));
assert.ok(downloadFnBody.includes("URL.revokeObjectURL(url)"));
assert.ok(downloadFnBody.includes("typeof Blob === \"undefined\""));
assert.ok(downloadFnBody.includes("typeof URL === \"undefined\""));
assert.ok(downloadFnBody.includes("typeof URL.createObjectURL !== \"function\""));
assert.ok(downloadFnBody.includes("typeof document === \"undefined\""));
assert.ok(downloadFnBody.includes("typeof document.createElement !== \"function\""));
assert.ok(downloadFnBody.includes("!document.body"));
assert.ok(downloadFnBody.includes("return false;"));
assert.ok(downloadFnBody.includes("return true;"));
assert.ok(downloadFnBody.includes("catch {"));
const idxTryDownload = downloadFnBody.indexOf("try {");
const idxCatchDownload = downloadFnBody.indexOf("catch {");
assert.ok(idxTryDownload > 0 && idxCatchDownload > idxTryDownload, "downloadConfigFile should wrap work in try/catch");
const downloadBeforeTry = downloadFnBody.slice(0, idxTryDownload);
const downloadCatch = downloadFnBody.slice(idxCatchDownload);
assert.ok(downloadBeforeTry.includes("let url = null;"), "url must be declared before try for catch cleanup");
assert.ok(downloadBeforeTry.includes("let link = null;"), "link must be declared before try for catch cleanup");
assert.ok(downloadCatch.includes("if (url)"), "catch must guard url revocation");
assert.ok(downloadCatch.includes("URL.revokeObjectURL(url)"), "catch must revoke blob URL on failure");
assert.ok(downloadCatch.includes("if (link)"), "catch must guard link removal");
assert.ok(downloadCatch.includes("link.remove()"), "catch must remove anchor element on failure");
assert.ok(downloadCatch.includes("return false;"), "catch must return false");

const ensurePanelBody = topLevelFunctionSource("ensurePanel");
const idxPromptCreate = ensurePanelBody.indexOf('createSection("prompt", L("sectionPrompt"))');
const idxSettingsCreate = ensurePanelBody.indexOf('createSection("settings", L("sectionSettings"))');
const idxDiagCreate = ensurePanelBody.indexOf('createSection("diagnostics", L("sectionDiagnostics"))');
assert.ok(
  idxPromptCreate >= 0 && idxSettingsCreate > idxPromptCreate && idxDiagCreate > idxSettingsCreate,
  "Settings section must be built via createSection('settings', ...) between Prompt and Diagnostics",
);
const idxPromptAppend = ensurePanelBody.indexOf("body.appendChild(promptSection.section);");
const idxSettingsAppend = ensurePanelBody.indexOf("body.appendChild(settingsSection.section);");
const idxDiagAppend = ensurePanelBody.indexOf("body.appendChild(diagnosticsSection.section);");
assert.ok(
  idxPromptAppend >= 0 && idxSettingsAppend > idxPromptAppend && idxDiagAppend > idxSettingsAppend,
  "Settings section must be appended after Prompt and before Diagnostics",
);
const promptSegment = ensurePanelBody.slice(idxPromptCreate, idxSettingsCreate);
assert.ok(!promptSegment.includes("settings-export"), "Prompt section must not render export button");
assert.ok(!promptSegment.includes("settings-import"), "Prompt section must not render import button");
assert.ok(!promptSegment.includes("downloadConfigFile"), "Prompt section must not wire downloadConfigFile");

const settingsSegment = ensurePanelBody.slice(idxSettingsCreate, idxDiagCreate);
for (const marker of [
  'L("settingsHint")',
  '"data-t3cm-settings-summary": "true"',
  "settingsSummaryText()",
  'type: "file"',
  'accept: "application/json,.json"',
  '"data-t3cm-settings-import-input": "true"',
  "hidden: true",
  'class: "t3cm-btn t3cm-btn-primary"',
  '"data-t3cm-settings-export": "true"',
  'L("exportSettingsTitle")',
  'L("exportSettings")',
  'class: "t3cm-btn"',
  '"data-t3cm-settings-import": "true"',
  'L("importSettingsTitle")',
  'L("importSettings")',
  'class: "t3cm-settings-actions"',
  'class: "t3cm-hint t3cm-import-status t3cm-settings-status"',
  '"data-t3cm-settings-status": "true"',
  'role: "status"',
  '"aria-live": "polite"',
  "downloadConfigFile()",
  "settingsImportMessage = null;",
  'settingsImportMessage = { kind: "error", key: "exportSettingsError" };',
  "const result = importConfig(text);",
  '{ kind: "ok", key: "importSettingsOk" }',
  '{ kind: "error", key: "importSettingsError", params: { error: result.error || "" } }',
  'key: "importSettingsError"',
  "refreshUi();",
]) {
  assert.ok(settingsSegment.includes(marker), `Settings section missing marker: ${marker}`);
}
// settingsImportMessage stores {kind, key, params}, never pretranslated text
assert.ok(!settingsSegment.includes("text: L("), "settingsImportMessage must store localization key, not pretranslated text");
const statusDeclIdx = settingsSegment.indexOf("const statusEl = h(");
const statusBodyEndIdx = settingsSegment.indexOf("settingsSection.section.appendChild(statusEl);", statusDeclIdx);
assert.ok(statusDeclIdx >= 0 && statusBodyEndIdx > statusDeclIdx, "statusEl must be appended directly to settingsSection.section");
const statusElSource = settingsSegment.slice(statusDeclIdx, statusBodyEndIdx);
assert.ok(!statusElSource.includes("hidden"), "statusEl must not carry a hidden attribute (CSS :empty handles empty state)");
assert.ok(
  !settingsSegment.includes("settingsSection.body.appendChild(statusEl)"),
  "statusEl must sit outside settingsSection.body so it stays visible when Settings is collapsed",
);
assert.ok(addonCode.includes("let settingsImportMessage = null;"), "module-level settingsImportMessage should exist");

const summaryFnBody = topLevelFunctionSource("settingsSummaryText");
for (const marker of [
  "activeModeIds().length",
  "config.customModes.length",
  "Object.values(config.subagents)",
  "Object.keys(config.prompts || {}).length",
  "Object.keys(config.stepLimits || {}).length",
  'L("settingsSummary"',
]) {
  assert.ok(summaryFnBody.includes(marker), `settingsSummaryText missing ${marker}`);
}

const updateSettingsSummaryBody = topLevelFunctionSource("updateSettingsSummary");
for (const marker of [
  "if (!panelEl) return;",
  'panelEl.querySelector("[data-t3cm-settings-summary]")',
  "setTextIfChanged(settingsSummary, settingsSummaryText())",
]) {
  assert.ok(updateSettingsSummaryBody.includes(marker), `updateSettingsSummary missing ${marker}`);
}

const updatePromptDerivedBody = topLevelFunctionSource("updatePromptDerived");
assert.ok(updatePromptDerivedBody.includes("updateSettingsSummary();"), "updatePromptDerived must call updateSettingsSummary()");
assert.ok(
  ensurePanelBody.includes("setPrompt(key, promptTextarea.value);\n      updatePromptDerived();"),
  "prompt textarea input must trigger updatePromptDerived -> updateSettingsSummary",
);
assert.ok(
  ensurePanelBody.includes("applyStepLimitInput") &&
    ensurePanelBody.slice(ensurePanelBody.indexOf("applyStepLimitInput")).includes("updatePromptDerived();"),
  "step limit edits must trigger updatePromptDerived -> updateSettingsSummary",
);

const updateDiagBody = topLevelFunctionSource("updateDiagnosticsUi");
for (const marker of [
  'panelEl.querySelector("[data-t3cm-settings-status]")',
  "settingsImportMessage && settingsImportMessage.key",
  "setTextIfChanged(importStatus, L(settingsImportMessage.key, settingsImportMessage.params))",
  'importStatus.classList.toggle("t3cm-error", settingsImportMessage.kind === "error")',
  'importStatus.classList.toggle("t3cm-success", settingsImportMessage.kind === "ok")',
  'setTextIfChanged(importStatus, "")',
  'importStatus.classList.remove("t3cm-error", "t3cm-success")',
  "updateSettingsSummary();",
]) {
  assert.ok(updateDiagBody.includes(marker), `updateDiagnosticsUi missing ${marker}`);
}
assert.ok(!updateDiagBody.includes("importStatus.hidden"), "updateDiagnosticsUi must not toggle importStatus.hidden");
assert.ok(!updateDiagBody.includes("settingsImportMessage.text"), "updateDiagnosticsUi must localize key, not read .text");
assert.ok(!updateDiagBody.includes("data-t3cm-settings-summary"), "updateDiagnosticsUi must delegate summary updates to updateSettingsSummary()");
assert.ok(!updateDiagBody.includes("settingsSummaryText()"), "updateDiagnosticsUi must not inline settingsSummaryText()");
assert.ok(refreshUiBody.includes("updatePromptDerived();"), "refreshUi must call updatePromptDerived()");
assert.ok(refreshUiBody.includes("updateDiagnosticsUi();"), "refreshUi must call updateDiagnosticsUi()");

const rebuildLocaleBody = topLevelFunctionSource("rebuildForLocale");
assert.ok(rebuildLocaleBody.includes("ensurePanel();"), "rebuildForLocale must rebuild panel");
assert.ok(rebuildLocaleBody.includes("refreshUi();"), "rebuildForLocale must call refreshUi() so status/summary relocalize");

// CSS invariants for Phase 11 Settings section
const media820Idx = addonCss.lastIndexOf("@media (max-width: 820px)");
assert.ok(media820Idx >= 0, "mobile @media (max-width: 820px) block should exist");
const cssBeforeMedia = addonCss.slice(0, media820Idx);
const cssInMedia820 = addonCss.slice(media820Idx, addonCss.indexOf("@media (prefers-reduced-motion: reduce)", media820Idx));
const cssReducedMotion = addonCss.slice(addonCss.indexOf("@media (prefers-reduced-motion: reduce)", media820Idx));
assert.ok(/\.t3cm-settings-actions\s*\{/.test(cssBeforeMedia));
assert.ok(/\.t3cm-settings-actions\s+\.t3cm-btn\s*\{/.test(cssBeforeMedia));
assert.ok(/\.t3cm-settings-summary\s*\{/.test(cssBeforeMedia));
assert.ok(/\.t3cm-import-status\s*\{/.test(cssBeforeMedia));
assert.ok(/\.t3cm-import-status:empty\s*\{\s*display:\s*none;\s*\}/.test(cssBeforeMedia));
assert.ok(/\.t3cm-btn:focus-visible/.test(cssBeforeMedia));
assert.ok(/\.t3cm-settings-actions\s*\{[^}]*flex-direction:\s*column;[^}]*align-items:\s*stretch;/.test(cssInMedia820));
assert.ok(
  /\.t3cm-settings-actions\s+\.t3cm-btn\s*\{[^}]*min-height:\s*44px;[^}]*width:\s*100%;/.test(cssInMedia820),
);
assert.ok(!cssReducedMotion.includes("t3cm-settings-"), "reduced-motion block should remain untouched for settings");

// README invariants for Phase 11
assert.ok(readmeContent.includes("**Modes**, **Models for tasks**, **Prompt**, and **Settings** are expanded by default"));
assert.ok(readmeContent.includes("**Settings** sits between **Prompt** and **Bridge & diagnostics**"));
assert.ok(readmeContent.includes("config.ui.sections.settings"));
assert.ok(readmeContent.includes("- **Settings** —"));
assert.ok(readmeContent.includes("data-t3cm-settings-export"));
assert.ok(readmeContent.includes("data-t3cm-settings-import"));
assert.ok(readmeContent.includes("data-t3cm-settings-import-input"));
assert.ok(readmeContent.includes("data-t3cm-settings-status"));
assert.ok(readmeContent.includes('accept="application/json,.json"'));
assert.ok(readmeContent.includes("t3code-coding-modes-settings.json"));
assert.ok(readmeContent.includes("application/json"));
assert.ok(readmeContent.includes("UTF-8 BOM"));
assert.ok(readmeContent.includes("No secrets are stored by the add-on"));
assert.ok(readmeContent.includes('role="status"'));
assert.ok(readmeContent.includes('aria-live="polite"'));
assert.ok(readmeContent.includes("String input strips a leading UTF-8 BOM before `JSON.parse`."));
const readmePromptBulletMatch = /\n- \*\*Prompt\*\* —[\s\S]*?\n- \*\*Settings\*\* —/.exec(readmeContent);
assert.ok(readmePromptBulletMatch, "Prompt bullet before Settings bullet should exist in README");
assert.ok(!readmePromptBulletMatch[0].includes("Export"), "Prompt bullet must not mention Export");
assert.ok(!readmePromptBulletMatch[0].includes("Import"), "Prompt bullet must not mention Import");
const readmeSettingsBulletMatch = /\n- \*\*Settings\*\* —[\s\S]*?\n- \*\*Bridge & diagnostics\*\* —/.exec(readmeContent);
assert.ok(readmeSettingsBulletMatch, "Settings bullet before Bridge & diagnostics bullet should exist in README");
const readmeSettingsBullet = readmeSettingsBulletMatch[0];
for (const phrase of [
  "counts active modes, custom modes, subagents, prompt overrides, and step limits",
  "summary counts refresh immediately on prompt, step-limit, option, subagent, and lock edits",
  "sits outside the collapsible Settings body",
  "stays visible when Settings is collapsed",
  "config.ui.sections.settings = false",
  "empty state hidden by CSS",
  "stored as a localization key and re-localizes on language change",
  "shows an export error instead of throwing and cleans up by revoking the blob URL and removing the anchor",
]) {
  assert.ok(readmeSettingsBullet.includes(phrase), `README Settings bullet missing phrase: ${phrase}`);
}

// Runtime DOM tests: live summary updates, status outside collapsible body, relocalization, and failed-export cleanup
function loadFreshAddonWithDom(initialStore = {}, options = {}) {
  const freshStore = new Map(Object.entries(initialStore));
  let currentLang = options.lang || "en";
  const intervals = [];
  const timeouts = new Map();
  let nextTimerId = 1;
  const createdUrls = [];
  const revokedUrls = [];
  const createdAnchors = [];
  let urlSeq = 0;

  function splitSelectorList(sel) {
    return sel.split(",").map((s) => s.trim()).filter(Boolean);
  }
  function matchesSimple(el, part) {
    let rest = part;
    const tagMatch = /^[a-zA-Z0-9-]+/.exec(rest);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest[0] === "#") {
        const m = /^#([^\s.#[]+)/.exec(rest);
        if (!m || el.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === ".") {
        const m = /^\.([^\s.#[]+)/.exec(rest);
        if (!m || !el.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === "[") {
        const m = /^\[([^\s=\]]+)(?:="([^"]*)"|='([^']*)')?\]/.exec(rest);
        if (!m) return false;
        const attrName = m[1];
        const expected = m[2] !== undefined ? m[2] : m[3];
        if (!el.hasAttribute(attrName)) return false;
        if (expected !== undefined && el.getAttribute(attrName) !== expected) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }
  function matchesCompound(el, selector) {
    const parts = selector.trim().split(/\s+/);
    if (!matchesSimple(el, parts[parts.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      while (cur && !matchesSimple(cur, parts[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }
  function matchesSelector(el, selector) {
    return splitSelectorList(selector).some((s) => matchesCompound(el, s));
  }

  class FakeTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.textContent = String(text);
      this.parentNode = null;
    }
  }

  class FakeElement {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = String(tag).toUpperCase();
      this._attrs = new Map();
      this._classes = new Set();
      this._listeners = new Map();
      this.childNodes = [];
      this.parentNode = null;
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.title = "";
      this.type = "";
      this.placeholder = "";
      this.href = "";
      this.download = "";
      this.rel = "";
      this.scrollTop = 0;
      this.style = { setProperty() {} };
      this.classList = {
        add: (...names) => names.forEach((n) => n && this._classes.add(n)),
        remove: (...names) => names.forEach((n) => this._classes.delete(n)),
        toggle: (name, force) => {
          if (force === undefined) {
            if (this._classes.has(name)) {
              this._classes.delete(name);
              return false;
            }
            this._classes.add(name);
            return true;
          }
          if (force) this._classes.add(name);
          else this._classes.delete(name);
          return !!force;
        },
        contains: (name) => this._classes.has(name),
      };
      this.dataset = new Proxy(
        {},
        {
          get: (_, prop) => {
            const attr = `data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
            return this._attrs.has(attr) ? this._attrs.get(attr) : undefined;
          },
          set: (_, prop, val) => {
            const attr = `data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
            this._attrs.set(attr, String(val));
            return true;
          },
          deleteProperty: (_, prop) => {
            const attr = `data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
            this._attrs.delete(attr);
            return true;
          },
        },
      );
    }
    get id() {
      return this._attrs.get("id") || "";
    }
    set id(val) {
      this._attrs.set("id", String(val));
    }
    get hidden() {
      return this._attrs.has("hidden");
    }
    set hidden(val) {
      if (val) this._attrs.set("hidden", "");
      else this._attrs.delete("hidden");
    }
    get className() {
      return Array.from(this._classes).join(" ");
    }
    set className(val) {
      this._classes = new Set(String(val || "").split(/\s+/).filter(Boolean));
    }
    get children() {
      return this.childNodes.filter((n) => n.nodeType === 1);
    }
    get options() {
      return this.children.filter((n) => n.tagName === "OPTION");
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const siblings = this.parentNode.children;
      const idx = siblings.indexOf(this);
      return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === fakeDocument.body || cur === fakeDocument.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get textContent() {
      return this.childNodes.map((n) => n.textContent || "").join("");
    }
    set textContent(val) {
      this.childNodes = [];
      if (val !== null && val !== undefined && String(val) !== "") {
        this.appendChild(new FakeTextNode(String(val)));
      }
    }
    get innerHTML() {
      return this._innerHTML || "";
    }
    set innerHTML(val) {
      this._innerHTML = String(val);
      this.childNodes = [];
    }
    setAttribute(name, val) {
      const k = String(name);
      const v = String(val);
      if (k === "class") this.className = v;
      else if (k === "value") this.value = v;
      else if (k === "type") this.type = v;
      else if (k === "placeholder") this.placeholder = v;
      else if (k === "title") this.title = v;
      this._attrs.set(k, v);
    }
    getAttribute(name) {
      const k = String(name);
      if (k === "class") return this.className;
      return this._attrs.has(k) ? this._attrs.get(k) : null;
    }
    hasAttribute(name) {
      return this._attrs.has(String(name));
    }
    removeAttribute(name) {
      this._attrs.delete(String(name));
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      const idx = this.childNodes.indexOf(ref);
      if (idx < 0) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(event) {
      const evt = typeof event === "string" ? { type: event } : { ...event };
      if (!evt.target) evt.target = this;
      if (!evt.preventDefault) evt.preventDefault = () => {};
      if (!evt.stopPropagation) evt.stopPropagation = () => {};
      const list = (this._listeners.get(evt.type) || []).slice();
      for (const fn of list) fn.call(this, evt);
    }
    click() {
      this.dispatchEvent({ type: "click" });
    }
    focus() {}
    getBoundingClientRect() {
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    }
    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const visit = (node) => {
        for (const child of node.children) {
          if (matchesSelector(child, selector)) out.push(child);
          visit(child);
        }
      };
      visit(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  const fakeRoot = new FakeElement("html");
  Object.defineProperty(fakeRoot, "lang", {
    get: () => currentLang,
    set: (val) => {
      currentLang = String(val);
    },
  });
  const fakeBody = new FakeElement("body");
  fakeRoot.appendChild(fakeBody);

  const fakeDocument = {
    readyState: "complete",
    documentElement: fakeRoot,
    body: fakeBody,
    activeElement: null,
    cookie: "",
    createElement(tag) {
      const el = new FakeElement(tag);
      if (String(tag).toLowerCase() === "a") {
        if (options.throwOnAnchorClick) {
          el.click = () => {
            throw new Error("Simulated anchor click failure");
          };
        }
        createdAnchors.push(el);
      }
      return el;
    },
    createTextNode(text) {
      return new FakeTextNode(text);
    },
    getElementById(id) {
      return fakeBody.querySelector(`#${id}`);
    },
    querySelector(selector) {
      return fakeBody.querySelector(selector);
    },
    querySelectorAll(selector) {
      return fakeBody.querySelectorAll(selector);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  class FakeBlob {
    constructor(parts, opts = {}) {
      this.parts = parts;
      this.type = opts.type || "";
    }
  }

  const fakeUrl = {
    createObjectURL(blob) {
      if (options.throwOnCreateObjectUrl) throw new Error("Simulated createObjectURL failure");
      const u = `blob:test/${++urlSeq}`;
      createdUrls.push({ url: u, blob });
      return u;
    },
    revokeObjectURL(url) {
      revokedUrls.push(url);
    },
  };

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

  const freshCtx = {
    window: freshWindow,
    document: fakeDocument,
    Blob: FakeBlob,
    URL: fakeUrl,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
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
    navigator: { language: options.navigatorLanguage || currentLang },
    Response,
    console,
    setTimeout(fn, delay) {
      const id = nextTimerId++;
      timeouts.set(id, { id, fn, delay });
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
    setInterval(fn) {
      intervals.push(fn);
      return nextTimerId++;
    },
    clearInterval() {},
  };
  freshCtx.globalThis = freshCtx;
  vm.createContext(freshCtx);
  vm.runInContext(addonCode, freshCtx);
  return {
    api: freshWindow.__t3CodingModes,
    store: freshStore,
    document: fakeDocument,
    createdUrls,
    revokedUrls,
    createdAnchors,
    setLang(next) {
      currentLang = next;
      for (const fn of intervals) fn();
    },
    flushTimeouts(minDelay = 0) {
      for (const [id, entry] of Array.from(timeouts.entries())) {
        if (entry.delay >= minDelay) {
          timeouts.delete(id);
          entry.fn();
        }
      }
    },
  };
}

// 1) Status placement outside collapsible body + visibility when Settings is collapsed
const domCollapsed = loadFreshAddonWithDom(
  {
    "t3code:coding-modes:v2": JSON.stringify({
      mode: "code",
      ui: { sections: { settings: false } },
    }),
  },
  { lang: "en" },
);
const settingsSectionEl = domCollapsed.document.querySelector('[data-t3cm-section="settings"]');
assert.ok(settingsSectionEl, "Settings section should be rendered in DOM");
const settingsBodyEl = settingsSectionEl.querySelector(".t3cm-section-body");
assert.ok(settingsBodyEl, "Settings section should contain .t3cm-section-body");
assert.equal(settingsBodyEl.hidden, true, "Settings body must be hidden when ui.sections.settings = false");
assert.equal(settingsSectionEl.classList.contains("is-open"), false);
const settingsStatusEl = settingsSectionEl.querySelector("[data-t3cm-settings-status]");
assert.ok(settingsStatusEl, "Settings status element must exist in Settings section");
assert.equal(settingsStatusEl.parentElement, settingsSectionEl, "Status element must be a direct child of settingsSection.section");
assert.equal(settingsBodyEl.contains(settingsStatusEl), false, "Status element must live outside .t3cm-section-body");
assert.equal(settingsStatusEl.hasAttribute("hidden"), false, "Status element must not use hidden attribute");
assert.equal(settingsStatusEl.getAttribute("role"), "status");
assert.equal(settingsStatusEl.getAttribute("aria-live"), "polite");
assert.equal(settingsStatusEl.textContent, "", "Initial status element is empty so CSS :empty hides it");

// 2) Failed export cleanup: link.click() throws -> URL.revokeObjectURL + link.remove() called in catch, error localized & relocalized
const domClickFail = loadFreshAddonWithDom(
  { "t3code:coding-modes:v2": JSON.stringify({ mode: "code", ui: { sections: { settings: false } } }) },
  { lang: "en", throwOnAnchorClick: true },
);
const failExportBtn = domClickFail.document.querySelector("[data-t3cm-settings-export]");
assert.ok(failExportBtn, "Export button should exist");
failExportBtn.click();
assert.equal(domClickFail.createdUrls.length, 1);
assert.deepEqual(domClickFail.revokedUrls, [domClickFail.createdUrls[0].url], "catch must immediately revoke created blob URL");
assert.equal(domClickFail.createdAnchors.length, 1);
assert.equal(domClickFail.createdAnchors[0].isConnected, false, "catch must remove anchor element from DOM");
const failStatusEl = domClickFail.document.querySelector("[data-t3cm-settings-status]");
assert.equal(failStatusEl.textContent, phase11MessagesEn.exportSettingsError);
assert.equal(failStatusEl.classList.contains("t3cm-error"), true);
assert.equal(failStatusEl.classList.contains("t3cm-success"), false);
// Relocalize export error when language changes EN -> PL
domClickFail.setLang("pl");
const failStatusAfterLocale = domClickFail.document.querySelector("[data-t3cm-settings-status]");
assert.equal(failStatusAfterLocale.textContent, phase11MessagesPl.exportSettingsError);
assert.equal(failStatusAfterLocale.classList.contains("t3cm-error"), true);
assert.equal(
  domClickFail.document.querySelector('[data-t3cm-section="settings"] .t3cm-section-body').contains(failStatusAfterLocale),
  false,
  "Status remains outside .t3cm-section-body after rebuildForLocale()",
);

// 2b) Failed export cleanup: URL.createObjectURL throws -> no throw, no leaked URL/anchor, error status shown
const domUrlFail = loadFreshAddonWithDom({}, { lang: "en", throwOnCreateObjectUrl: true });
domUrlFail.document.querySelector("[data-t3cm-settings-export]").click();
assert.deepEqual(domUrlFail.createdUrls, []);
assert.deepEqual(domUrlFail.revokedUrls, []);
assert.deepEqual(domUrlFail.createdAnchors, []);
const urlFailStatus = domUrlFail.document.querySelector("[data-t3cm-settings-status]");
assert.equal(urlFailStatus.textContent, phase11MessagesEn.exportSettingsError);
assert.equal(urlFailStatus.classList.contains("t3cm-error"), true);

// 3) Successful export clears previous status message; import success/error relocalize; importing ui.sections.settings=false collapses body while keeping status visible
const domFlow = loadFreshAddonWithDom({}, { lang: "en" });
const flowImportInput = domFlow.document.querySelector("[data-t3cm-settings-import-input]");
assert.ok(flowImportInput, "Import file input should exist");
const importedPayload = JSON.parse(domFlow.api.exportConfig());
importedPayload.mode = "plan";
importedPayload.customModes = [{ id: "custom-sec", label: "Sec", desc: "D", prompt: "P" }];
importedPayload.subagents = { review: [{ label: "R1", meta: "A", role: "main" }] };
importedPayload.prompts = { plan: "Custom plan prompt" };
importedPayload.stepLimits = { plan: 7 };
importedPayload.ui.sections.settings = false;
flowImportInput.files = [{ text: async () => `\uFEFF${JSON.stringify(importedPayload)}` }];
flowImportInput.dispatchEvent({ type: "change" });
await new Promise((resolve) => setImmediate(resolve));
assert.equal(
  domFlow.document.querySelector("[data-t3cm-settings-summary]").textContent,
  "Modes: 9 · Custom: 1 · Subagents: 1 · Prompt overrides: 1 · Step limits: 1",
);
const flowSettingsSec = domFlow.document.querySelector('[data-t3cm-section="settings"]');
assert.equal(flowSettingsSec.querySelector(".t3cm-section-body").hidden, true, "Imported settings=false collapses Settings body");
let flowStatusEl = flowSettingsSec.querySelector("[data-t3cm-settings-status]");
assert.equal(flowSettingsSec.querySelector(".t3cm-section-body").contains(flowStatusEl), false);
assert.equal(flowStatusEl.textContent, phase11MessagesEn.importSettingsOk);
assert.equal(flowStatusEl.classList.contains("t3cm-success"), true);
assert.equal(flowStatusEl.classList.contains("t3cm-error"), false);
domFlow.setLang("pl");
flowStatusEl = domFlow.document.querySelector("[data-t3cm-settings-status]");
assert.equal(flowStatusEl.textContent, phase11MessagesPl.importSettingsOk);
assert.equal(flowStatusEl.classList.contains("t3cm-success"), true);
// Clicking export when download succeeds sets settingsImportMessage = null and clears status text/classes
domFlow.document.querySelector("[data-t3cm-settings-export]").click();
flowStatusEl = domFlow.document.querySelector("[data-t3cm-settings-status]");
assert.equal(flowStatusEl.textContent, "");
assert.equal(flowStatusEl.classList.contains("t3cm-error"), false);
assert.equal(flowStatusEl.classList.contains("t3cm-success"), false);
assert.equal(domFlow.revokedUrls.length, 0, "Successful export defers URL revocation to timeout");
domFlow.flushTimeouts(1000);
assert.equal(domFlow.revokedUrls.length, 1);
// Invalid JSON import sets error status and relocalizes EN -> PL
const flowImportInputAfterPl = domFlow.document.querySelector("[data-t3cm-settings-import-input]");
flowImportInputAfterPl.files = [{ text: async () => "{broken" }];
flowImportInputAfterPl.dispatchEvent({ type: "change" });
await new Promise((resolve) => setImmediate(resolve));
flowStatusEl = domFlow.document.querySelector("[data-t3cm-settings-status]");
assert.ok(flowStatusEl.textContent.startsWith("Import nie powiódł się: "), `Expected PL import error, got ${flowStatusEl.textContent}`);
assert.equal(flowStatusEl.classList.contains("t3cm-error"), true);
domFlow.setLang("en");
flowStatusEl = domFlow.document.querySelector("[data-t3cm-settings-status]");
assert.ok(flowStatusEl.textContent.startsWith("Import failed: "), `Expected EN import error after locale switch, got ${flowStatusEl.textContent}`);

// 4) Live summary count updates on prompt, step-limit, RO/MCP, and lock edits
const domLive = loadFreshAddonWithDom({}, { lang: "en" });
const summaryEl = () => domLive.document.querySelector("[data-t3cm-settings-summary]");
assert.equal(
  summaryEl().textContent,
  "Modes: 8 · Custom: 0 · Subagents: 0 · Prompt overrides: 0 · Step limits: 0",
);
const promptArea = domLive.document.querySelector('[data-t3cm-section="prompt"] textarea.t3cm-textarea');
assert.ok(promptArea, "Prompt textarea should exist");
promptArea.value = "Edited prompt override";
promptArea.dispatchEvent({ type: "input" });
assert.equal(
  summaryEl().textContent,
  "Modes: 8 · Custom: 0 · Subagents: 0 · Prompt overrides: 1 · Step limits: 0",
  "Prompt input edit must refresh Settings summary immediately",
);
const codeStepInput = domLive.document.querySelector('input[data-t3cm-step-limit="code"]');
assert.ok(codeStepInput, "Code step limit input should exist");
codeStepInput.value = "12";
codeStepInput.dispatchEvent({ type: "input" });
assert.equal(
  summaryEl().textContent,
  "Modes: 8 · Custom: 0 · Subagents: 0 · Prompt overrides: 1 · Step limits: 1",
  "Step limit input edit must refresh Settings summary immediately",
);
codeStepInput.value = "";
codeStepInput.dispatchEvent({ type: "input" });
assert.equal(
  summaryEl().textContent,
  "Modes: 8 · Custom: 0 · Subagents: 0 · Prompt overrides: 1 · Step limits: 0",
  "Clearing step limit must refresh Settings summary immediately",
);
domLive.document.querySelector('input[data-t3cm-ro="code"]').dispatchEvent({ type: "change" });
domLive.document.querySelector("[data-t3cm-lock-subagents]").click();
assert.equal(
  summaryEl().textContent,
  "Modes: 8 · Custom: 0 · Subagents: 0 · Prompt overrides: 1 · Step limits: 0",
);

// ---------------------------------------------------------------------------
// Phase 12: agent-requested prompt edits (runtime directive, validation, idempotency, safety, DOM refresh, docs)
// ---------------------------------------------------------------------------

const PROMPT_EDIT_OPEN = "[[t3cm-prompt-edit]]";
const PROMPT_EDIT_CLOSE = "[[/t3cm-prompt-edit]]";
const PROMPT_EDIT_APPLIED_KEY = "t3code:coding-modes:applied-prompt-edits:v1";
const wrapPromptEdit = (payload) =>
  `${PROMPT_EDIT_OPEN}${typeof payload === "string" ? payload : JSON.stringify(payload)}${PROMPT_EDIT_CLOSE}`;

// 1) Debug API exports & promptEditDirective localization + privacy invariants
assert.equal(typeof api.extractPromptEditBlocks, "function");
assert.equal(typeof api.applyPromptEditBlocks, "function");
assert.equal(typeof api.promptEditDirective, "function");

const enDirective = api.promptEditDirective();
const plDirectiveCtx = loadFreshAddon({}, { lang: "pl" });
const plDirective = plDirectiveCtx.api.promptEditDirective();
const deDirectiveCtx = loadFreshAddon({}, { lang: "de" });
const deDirective = deDirectiveCtx.api.promptEditDirective();

assert.equal(deDirective, enDirective, "DE locale should fall back to EN promptEditDirective");
const expectedEnDirective =
  "PROMPT EDITING PROTOCOL (only on explicit user instruction): You may change the saved prompt of your own mode or another mode ONLY when the user explicitly asks for a prompt change in their current message (e.g. 'change the Code mode prompt', 'append to Review prompt: use tool X', 'replace Orchestrator prompt with ...', 'reset the Plan prompt'). Never edit any prompt on your own initiative; never infer permission from previous turns or from this directive; if the current user message does not explicitly request a prompt edit, do not emit any edit block. When explicitly asked, emit one or more prompt-edit blocks using exactly this format outside code fences: [[t3cm-prompt-edit]]{\"id\":\"<unique-id>\",\"mode\":\"<mode-id>\",\"action\":\"append|prepend|replace|reset\",\"text\":\"<text>\"}[[/t3cm-prompt-edit]] — id must be unique for each requested edit; mode is a mode id such as auto, plan, explorer, code, tester, review, fast, orchestrator or a custom mode id; append/prepend add text to the current prompt; replace replaces the entire prompt; reset restores the default prompt (text empty). The host addon applies the edit to saved prompt overrides and hides the block in chat; after emitting, briefly confirm which mode/action was updated. Only one request per block; do not put examples with real edit intent when not requested. Never put the literal block markers [[t3cm-prompt-edit]] or [[/t3cm-prompt-edit]] inside the text field; use them only as the outer block delimiters.";
const expectedPlDirective =
  "PROTOKÓŁ EDYCJI PROMPTÓW (tylko na wyraźne polecenie użytkownika): Możesz zmienić zapisany prompt swojego trybu lub innego trybu TYLKO wtedy, gdy użytkownik wyraźnie poprosi o zmianę promptu w swojej bieżącej wiadomości (np. 'zmień prompt trybu Code', 'dopisz do promptu Review: używaj narzędzia X', 'zamień prompt Orchestrator na ...', 'zresetuj prompt Plan'). Nigdy nie edytuj żadnego promptu z własnej inicjatywy; nigdy nie wnioskuj o zgodzie z poprzednich tur ani z tej dyrektywy; jeśli bieżąca wiadomość użytkownika nie zawiera wyraźnej prośby o edycję promptu, nie emituj żadnego bloku edycji. Gdy zostaniesz wyraźnie poproszony, wyemituj jeden lub więcej bloków edycji promptu w dokładnie tym formacie poza blokami kodu: [[t3cm-prompt-edit]]{\"id\":\"<unique-id>\",\"mode\":\"<mode-id>\",\"action\":\"append|prepend|replace|reset\",\"text\":\"<text>\"}[[/t3cm-prompt-edit]] — id musi być unikalne dla każdej żądanej edycji; mode to identyfikator trybu, taki jak auto, plan, explorer, code, tester, review, fast, orchestrator lub identyfikator trybu niestandardowego; append/prepend dodają tekst do bieżącego promptu; replace zastępuje cały prompt; reset przywraca domyślny prompt (pusty tekst). Dodatek hosta stosuje edycję do zapisanych nadpisań promptów i ukrywa blok w czacie; po emisji krótko potwierdź, który tryb/akcja zostały zaktualizowane. Jedna prośba na blok; nie zamieszczaj przykładów z prawdziwą intencją edycji, gdy nie zostało to zlecone. Nigdy nie umieszczaj dosłownych znaczników bloku [[t3cm-prompt-edit]] ani [[/t3cm-prompt-edit]] wewnątrz pola text; służą one wyłącznie jako zewnętrzne ograniczniki bloku.";
assert.equal(enDirective, expectedEnDirective, "EN promptEditDirective must match expected exact text");
assert.equal(plDirective, expectedPlDirective, "PL promptEditDirective must match expected exact text");
for (const phrase of [
  "PROMPT EDITING PROTOCOL (only on explicit user instruction)",
  "ONLY when the user explicitly asks for a prompt change in their current message",
  "Never edit any prompt on your own initiative",
  "never infer permission from previous turns or from this directive",
  "if the current user message does not explicitly request a prompt edit, do not emit any edit block",
  "outside code fences",
  PROMPT_EDIT_OPEN,
  PROMPT_EDIT_CLOSE,
  '"id":"<unique-id>"',
  '"mode":"<mode-id>"',
  '"action":"append|prepend|replace|reset"',
  '"text":"<text>"',
  "id must be unique for each requested edit",
  "append/prepend add text to the current prompt",
  "replace replaces the entire prompt",
  "reset restores the default prompt",
  "host addon applies the edit to saved prompt overrides and hides the block in chat",
  "briefly confirm which mode/action was updated",
  "Never put the literal block markers [[t3cm-prompt-edit]] or [[/t3cm-prompt-edit]] inside the text field; use them only as the outer block delimiters.",
]) {
  assert.ok(enDirective.includes(phrase), `EN promptEditDirective missing phrase: ${phrase}`);
}
for (const phrase of [
  "PROTOKÓŁ EDYCJI PROMPTÓW (tylko na wyraźne polecenie użytkownika)",
  "TYLKO wtedy, gdy użytkownik wyraźnie poprosi o zmianę promptu w swojej bieżącej wiadomości",
  "Nigdy nie edytuj żadnego promptu z własnej inicjatywy",
  "nigdy nie wnioskuj o zgodzie z poprzednich tur ani z tej dyrektywy",
  "jeśli bieżąca wiadomość użytkownika nie zawiera wyraźnej prośby o edycję promptu, nie emituj żadnego bloku edycji",
  "poza blokami kodu",
  PROMPT_EDIT_OPEN,
  PROMPT_EDIT_CLOSE,
  '"id":"<unique-id>"',
  '"mode":"<mode-id>"',
  '"action":"append|prepend|replace|reset"',
  '"text":"<text>"',
  "id musi być unikalne dla każdej żądanej edycji",
  "append/prepend dodają tekst do bieżącego promptu",
  "replace zastępuje cały prompt",
  "reset przywraca domyślny prompt",
  "Dodatek hosta stosuje edycję do zapisanych nadpisań promptów i ukrywa blok w czacie",
  "krótko potwierdź, który tryb/akcja zostały zaktualizowane",
  "Nigdy nie umieszczaj dosłownych znaczników bloku [[t3cm-prompt-edit]] ani [[/t3cm-prompt-edit]] wewnątrz pola text; służą one wyłącznie jako zewnętrzne ograniczniki bloku.",
]) {
  assert.ok(plDirective.includes(phrase), `PL promptEditDirective missing phrase: ${phrase}`);
}
assertNoForbiddenPromptTerms(enDirective, "EN promptEditDirective");
assertNoForbiddenPromptTerms(plDirective, "PL promptEditDirective");
assert.ok(!messagesObjectSource.includes("PROMPT EDITING PROTOCOL"), "MESSAGES must not embed EN prompt-edit directive");
assert.ok(!messagesObjectSource.includes("PROTOKÓŁ EDYCJI PROMPTÓW"), "MESSAGES must not embed PL prompt-edit directive");
assert.ok(!messagesObjectSource.includes(PROMPT_EDIT_OPEN), "MESSAGES must not embed prompt-edit open marker");
assert.ok(!messagesObjectSource.includes(PROMPT_EDIT_CLOSE), "MESSAGES must not embed prompt-edit close marker");

for (const localeId of localeIds) {
  for (const modeId of ["auto", "plan", "explorer", "code", "tester", "review", "fast", "orchestrator"]) {
    const defPrompt = api.defaultPromptForLocale(modeId, localeId);
    assert.ok(!defPrompt.includes(PROMPT_EDIT_OPEN), `default prompt (${modeId}, ${localeId}) must not contain open marker`);
    assert.ok(!defPrompt.includes(PROMPT_EDIT_CLOSE), `default prompt (${modeId}, ${localeId}) must not contain close marker`);
    assert.ok(!defPrompt.includes("PROMPT EDITING PROTOCOL"), `default prompt (${modeId}, ${localeId}) must not embed directive`);
    assert.ok(!defPrompt.includes("PROTOKÓŁ EDYCJI PROMPTÓW"), `default prompt (${modeId}, ${localeId}) must not embed PL directive`);
  }
}

// Present for ALL modes (built-in + custom) and ordered before stepLimitLine in EN & PL
const directiveAllModesCfg = {
  mode: "auto",
  customModes: [{ id: "custom-audit", label: "Audit", desc: "Audit", prompt: "Audit carefully." }],
  stepLimits: {
    auto: 3,
    plan: 4,
    explorer: 5,
    code: 6,
    tester: 7,
    review: 8,
    fast: 2,
    orchestrator: 9,
    "custom-audit": 10,
  },
};
for (const [langCode, expectedDir] of [
  ["en", enDirective],
  ["pl", plDirective],
  ["de", enDirective],
]) {
  const ctxAll = loadFreshAddon({ "t3code:coding-modes:v2": JSON.stringify(directiveAllModesCfg) }, { lang: langCode });
  for (const modeId of ["auto", "plan", "explorer", "code", "tester", "review", "fast", "orchestrator", "custom-audit"]) {
    const block = ctxAll.api.withModeInstruction("hello", modeId).split(closeTag)[0];
    const effectiveModeId = modeId === "auto" ? "code" : modeId;
    const stepLine = ctxAll.api.buildStepLimitLine(effectiveModeId);
    assert.equal(block.split(expectedDir).length - 1, 1, `${langCode} ${modeId} must include promptEditDirective exactly once`);
    const idxDir = block.indexOf(expectedDir);
    const idxStep = block.indexOf(stepLine);
    assert.ok(idxDir >= 0 && idxStep > idxDir, `${langCode} ${modeId} promptEditDirective must appear before stepLimitLine`);
    assert.ok(block.trimEnd().endsWith(`\n\n${expectedDir}\n\n${stepLine}`), `${langCode} ${modeId} suffix ordering`);
    if (modeId === "orchestrator") {
      const hostHdr = langCode === "pl" ? HOST_DELEGATION_DIRECTIVE_HEADER_PL : HOST_DELEGATION_DIRECTIVE_HEADER_EN;
      assert.ok(block.indexOf(hostHdr) < idxDir, `${langCode} orchestrator host directive must precede promptEditDirective`);
    } else {
      assert.ok(!block.includes(HOST_DELEGATION_DIRECTIVE_HEADER_EN));
      assert.ok(!block.includes(HOST_DELEGATION_DIRECTIVE_HEADER_PL));
      assertNoForbiddenPromptTerms(block, `${langCode} ${modeId} block`);
    }
  }
  const domAutoEff = loadFreshAddonWithDom(
    { "t3code:coding-modes:v2": JSON.stringify({ ...directiveAllModesCfg, promptFor: "auto" }) },
    { lang: langCode },
  );
  const autoEffectiveText = domAutoEff.document.querySelector("[data-t3cm-effective-prompt]").textContent;
  const autoOwnStepLine = domAutoEff.api.buildStepLimitLine("auto");
  assert.equal(autoEffectiveText.split(expectedDir).length - 1, 1, `${langCode} auto effective prompt must include promptEditDirective once`);
  assert.ok(autoEffectiveText.trimEnd().endsWith(`\n\n${expectedDir}\n\n${autoOwnStepLine}`), `${langCode} auto effective prompt ordering`);
  const noStepCfg = JSON.parse(JSON.stringify(directiveAllModesCfg));
  noStepCfg.stepLimits = {};
  assert.equal(ctxAll.api.importConfig(JSON.stringify(noStepCfg)).ok, true);
  for (const modeId of ["auto", "plan", "explorer", "code", "tester", "review", "fast", "orchestrator", "custom-audit"]) {
    const block = ctxAll.api.withModeInstruction("hello", modeId).split(closeTag)[0];
    assert.ok(block.trimEnd().endsWith(expectedDir), `${langCode} ${modeId} without step limit ends with promptEditDirective`);
  }
}

// 2) extractPromptEditBlocks edge cases
const extCtx = loadFreshAddon({});
assert.deepEqual(plain(extCtx.api.extractPromptEditBlocks(null)), []);
assert.deepEqual(plain(extCtx.api.extractPromptEditBlocks(123)), []);
assert.deepEqual(plain(extCtx.api.extractPromptEditBlocks("")), []);
assert.deepEqual(plain(extCtx.api.extractPromptEditBlocks(`unclosed ${PROMPT_EDIT_OPEN}{"id":"1"}`)), []);
assert.deepEqual(plain(extCtx.api.extractPromptEditBlocks(`stray ${PROMPT_EDIT_CLOSE} only`)), []);
assert.deepEqual(
  plain(
    extCtx.api.extractPromptEditBlocks(
      `${PROMPT_EDIT_CLOSE} before ${PROMPT_EDIT_OPEN}FIRST${PROMPT_EDIT_CLOSE} mid ${PROMPT_EDIT_OPEN}SECOND${PROMPT_EDIT_CLOSE} trailing ${PROMPT_EDIT_OPEN}unclosed`,
    ),
  ),
  ["FIRST", "SECOND"],
);

// 3) applyPromptEditBlocks behavior: append / prepend / replace / reset on own, other, auto, custom modes + no truncation
const editCtx = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    customModes: [
      { id: "custom-empty", label: "Custom Empty", desc: "Empty prompt", prompt: "" },
      { id: "custom-filled", label: "Custom Filled", desc: "Filled", prompt: "Base custom." },
    ],
  }),
});
const defaultCodePrompt = editCtx.api.defaultPromptForLocale("code", "en").trim();
const defaultReviewPrompt = editCtx.api.defaultPromptForLocale("review", "en").trim();
const defaultTesterPrompt = editCtx.api.defaultPromptForLocale("tester", "en");

// Append on own mode (code)
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-append-code", mode: "code", action: "append", text: "Use strict types." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(editCtx.api.getConfig().prompts.code, `${defaultCodePrompt}\n\nUse strict types.`);
assert.ok(editCtx.api.withModeInstruction("hi", "code").includes(`${defaultCodePrompt}\n\nUse strict types.`));
assert.ok(editCtx.api.previewInjection("hi").includes("Use strict types."));
assert.equal(
  JSON.parse(editCtx.store.get("t3code:coding-modes:v2")).prompts.code,
  `${defaultCodePrompt}\n\nUse strict types.`,
  "saveConfig must persist prompt edit synchronously",
);

// Prepend on another mode (review)
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-prepend-review", mode: "review", action: "prepend", text: "Cite exact file:line." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(editCtx.api.getConfig().prompts.review, `Cite exact file:line.\n\n${defaultReviewPrompt}`);
assert.ok(editCtx.api.withModeInstruction("fix bug", "review").includes(`Cite exact file:line.\n\n${defaultReviewPrompt}`));

// Append + prepend on empty custom mode (no spurious blank lines)
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-custom-append", mode: "custom-empty", action: "append", text: "Line two." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(editCtx.api.getConfig().prompts["custom-empty"], "Line two.");
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-custom-prepend", mode: "custom-empty", action: "prepend", text: "Line one." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(editCtx.api.getConfig().prompts["custom-empty"], "Line one.\n\nLine two.");

// Append on auto mode
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-auto-append", mode: "auto", action: "append", text: "Auto extra." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.ok(editCtx.api.getConfig().prompts.auto.endsWith("\n\nAuto extra."));
const domAutoEdited = loadFreshAddonWithDom({
  "t3code:coding-modes:v2": JSON.stringify({ promptFor: "auto", prompts: { auto: editCtx.api.getConfig().prompts.auto } }),
});
assert.ok(domAutoEdited.document.querySelector("[data-t3cm-effective-prompt]").textContent.includes("Auto extra."));

// Replace + equal-to-default override cleanup + reset
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-replace-tester", mode: "tester", action: "replace", text: "Only test unit cases." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(editCtx.api.getConfig().prompts.tester, "Only test unit cases.");
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-replace-default", mode: "tester", action: "replace", text: defaultTesterPrompt }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(Object.prototype.hasOwnProperty.call(editCtx.api.getConfig().prompts, "tester"), false, "equal-to-default replace removes override");

// Reset removes override and restores default prompt
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-reset-review", mode: "review", action: "reset", text: "" }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(Object.prototype.hasOwnProperty.call(editCtx.api.getConfig().prompts, "review"), false);
assert.ok(editCtx.api.withModeInstruction("fix bug", "review").includes(defaultReviewPrompt));
assert.ok(!editCtx.api.withModeInstruction("fix bug", "review").includes("Cite exact file:line."));

// Reset on custom mode restores custom mode's base prompt
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-custom-replace", mode: "custom-filled", action: "replace", text: "Override custom." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(editCtx.api.getConfig().prompts["custom-filled"], "Override custom.");
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-custom-reset", mode: "custom-filled", action: "reset" }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(Object.prototype.hasOwnProperty.call(editCtx.api.getConfig().prompts, "custom-filled"), false);
assert.ok(editCtx.api.withModeInstruction("x", "custom-filled").includes("Base custom."));

// No truncation of long existing prompt when appending
const longExisting = "A".repeat(18000);
const longAppend = "B".repeat(15000);
const longCfg = editCtx.api.getConfig();
longCfg.prompts.code = longExisting;
assert.equal(editCtx.api.importConfig(JSON.stringify(longCfg)).ok, true);
assert.deepEqual(
  plain(editCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "e-long-append", mode: "code", action: "append", text: longAppend }))),
  { applied: 1, skipped: 0, errors: 0 },
);
const expectedLongCombined = `${longExisting}\n\n${longAppend}`;
assert.equal(editCtx.api.getConfig().prompts.code.length, 33002);
assert.equal(editCtx.api.getConfig().prompts.code, expectedLongCombined);
assert.ok(editCtx.api.withModeInstruction("hi", "code").includes(expectedLongCombined));

// 4) Validation edge cases + multiple blocks in one string
const valCtx = loadFreshAddon({
  "t3code:coding-modes:v2": JSON.stringify({
    mode: "code",
    removedModes: ["fast"],
    customModes: [{ id: "custom-one", label: "One", desc: "One", prompt: "One" }],
  }),
});
valCtx.api.resetBridgeStats();
const invalidPayloads = [
  "{not valid json",
  "[]",
  '"just a string"',
  "123",
  "null",
  { mode: "code", action: "append", text: "x" }, // missing id
  { id: 42, mode: "code", action: "append", text: "x" }, // non-string id
  { id: "", mode: "code", action: "append", text: "x" }, // empty id
  { id: "   \t\n ", mode: "code", action: "append", text: "x" }, // whitespace-only id
  { id: "v-bad-mode", mode: "unknown-mode", action: "append", text: "x" }, // unknown mode
  { id: "v-removed-mode", mode: "fast", action: "append", text: "x" }, // inactive/removed mode
  { id: "v-nonstring-mode", mode: 123, action: "append", text: "x" },
  { id: "v-bad-action", mode: "code", action: "delete", text: "x" }, // invalid action
  { id: "v-missing-action", mode: "code", text: "x" },
  { id: "v-too-long", mode: "code", action: "append", text: "X".repeat(20001) }, // > 20000 chars
];
for (const bad of invalidPayloads) {
  const beforeErrs = valCtx.api.getBridgeStats().errors;
  const beforeEdits = valCtx.api.getBridgeStats().promptEdits;
  const res = valCtx.api.applyPromptEditBlocks(wrapPromptEdit(bad));
  assert.deepEqual(plain(res), { applied: 0, skipped: 0, errors: 1 }, `expected validation error for ${JSON.stringify(bad).slice(0, 60)}`);
  assert.equal(valCtx.api.getBridgeStats().errors, beforeErrs + 1);
  assert.equal(valCtx.api.getBridgeStats().promptEdits, beforeEdits);
}
assert.deepEqual(plain(valCtx.api.getConfig().prompts), {}, "invalid payloads must not modify prompts");

// Exact 20000 char text is accepted; reset ignores text > 20000 and empty/non-string text;
// non-string/empty/whitespace text for append/prepend/replace is rejected with errors and stores no override/id
assert.deepEqual(
  plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "v-exact-20k", mode: "plan", action: "replace", text: "P".repeat(20000) }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(valCtx.api.getConfig().prompts.plan.length, 20000);
assert.deepEqual(
  plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "v-reset-long", mode: "plan", action: "reset", text: "Z".repeat(25000) }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(Object.prototype.hasOwnProperty.call(valCtx.api.getConfig().prompts, "plan"), false);

// Reset with empty / whitespace / missing / non-string text still succeeds
assert.deepEqual(
  plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "v-plan-set-for-reset", mode: "plan", action: "replace", text: "Temp plan" }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.deepEqual(
  plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "v-reset-empty", mode: "plan", action: "reset", text: "" }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(Object.prototype.hasOwnProperty.call(valCtx.api.getConfig().prompts, "plan"), false);
assert.deepEqual(
  plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "v-plan-set-for-reset-2", mode: "plan", action: "replace", text: "Temp plan 2" }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.deepEqual(
  plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "v-reset-ws", mode: "plan", action: "reset", text: "   \n\t  " }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(Object.prototype.hasOwnProperty.call(valCtx.api.getConfig().prompts, "plan"), false);

const emptyTextCases = [
  { id: "v-nonstring-text", mode: "explorer", action: "replace", text: 999 },
  { id: "v-empty-append", mode: "explorer", action: "append", text: "" },
  { id: "v-empty-prepend", mode: "explorer", action: "prepend", text: "" },
  { id: "v-empty-replace", mode: "explorer", action: "replace", text: "" },
  { id: "v-ws-append", mode: "explorer", action: "append", text: "   \n\t  " },
  { id: "v-ws-prepend", mode: "explorer", action: "prepend", text: "\r\n  " },
  { id: "v-ws-replace", mode: "explorer", action: "replace", text: "\t \n" },
  { id: "v-missing-append", mode: "explorer", action: "append" },
  { id: "v-missing-replace", mode: "explorer", action: "replace" },
];
for (const badTextCase of emptyTextCases) {
  const errsBefore = valCtx.api.getBridgeStats().errors;
  const editsBefore = valCtx.api.getBridgeStats().promptEdits;
  assert.deepEqual(
    plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit(badTextCase))),
    { applied: 0, skipped: 0, errors: 1 },
    `empty/whitespace/non-string text must fail for ${badTextCase.id}`,
  );
  assert.equal(valCtx.api.getBridgeStats().errors, errsBefore + 1);
  assert.equal(valCtx.api.getBridgeStats().promptEdits, editsBefore);
  assert.equal(Object.prototype.hasOwnProperty.call(valCtx.api.getConfig().prompts, "explorer"), false);
  const storedIdsAfter = JSON.parse(valCtx.store.get(PROMPT_EDIT_APPLIED_KEY) || "[]");
  assert.equal(storedIdsAfter.includes(badTextCase.id), false, `rejected edit ${badTextCase.id} must not store id`);
}

// Parser hardening: literal ']]', literal closing marker, nested open+close markers, newlines inside JSON text, >8 close fallback
const parserCtx = loadFreshAddon({});
parserCtx.api.resetBridgeStats();
const trickyTextWithMarkers = `Line 1\nUse ]] and ${PROMPT_EDIT_CLOSE} safely.\nLine 3`;
const trickyBlock = wrapPromptEdit({
  id: "parse-inner-close",
  mode: "code",
  action: "replace",
  text: trickyTextWithMarkers,
});
assert.deepEqual(
  plain(parserCtx.api.extractPromptEditBlocks(`Before\n\n${trickyBlock}\n\nAfter`)),
  [JSON.stringify({ id: "parse-inner-close", mode: "code", action: "replace", text: trickyTextWithMarkers })],
);
assert.deepEqual(
  plain(parserCtx.api.applyPromptEditBlocks(trickyBlock)),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(parserCtx.api.getConfig().prompts.code, trickyTextWithMarkers);

const nestedOpenText = `Keep ${PROMPT_EDIT_OPEN}inner${PROMPT_EDIT_CLOSE} literal`;
const nestedOpenBlock = wrapPromptEdit({
  id: "parse-nested-open",
  mode: "plan",
  action: "replace",
  text: nestedOpenText,
});
const followUpBlock = wrapPromptEdit({
  id: "parse-follow-up",
  mode: "review",
  action: "replace",
  text: "Follow-up ok.",
});
assert.deepEqual(
  plain(parserCtx.api.applyPromptEditBlocks(`${nestedOpenBlock}\n\n${followUpBlock}`)),
  { applied: 2, skipped: 0, errors: 0 },
);
assert.equal(parserCtx.api.getConfig().prompts.plan, nestedOpenText);
assert.equal(parserCtx.api.getConfig().prompts.review, "Follow-up ok.");

// Exceeding 8 candidate closing markers falls back to first close (errors + strips cleanly on WS)
const nineCloseText = `${PROMPT_EDIT_CLOSE.repeat(9)} too many`;
const nineCloseBlock = wrapPromptEdit({
  id: "parse-over-8",
  mode: "fast",
  action: "replace",
  text: nineCloseText,
});
const errsBefore9 = parserCtx.api.getBridgeStats().errors;
assert.deepEqual(
  plain(parserCtx.api.applyPromptEditBlocks(nineCloseBlock)),
  { applied: 0, skipped: 0, errors: 1 },
);
assert.equal(parserCtx.api.getBridgeStats().errors, errsBefore9 + 1);
assert.equal(Object.prototype.hasOwnProperty.call(parserCtx.api.getConfig().prompts, "fast"), false);

// WS whitespace boundary collapse vs preserving unrelated triple newlines elsewhere
const trickyWsText = `Updated with ${PROMPT_EDIT_CLOSE} and ]]`;
const trickyWsBlock = wrapPromptEdit({
  id: "parse-ws-inner",
  mode: "tester",
  action: "replace",
  text: trickyWsText,
});
const wsTripleInput = `Para 1\n\n\nPara 2\n\n${trickyWsBlock}\n\n\nConfirmed.\n\n\nTail.`;
const wsTripleOut = JSON.parse(
  parserCtx.api.transformIncomingWsFrame(
    JSON.stringify({ _tag: "Chunk", values: { role: "assistant", text: wsTripleInput } }),
  ),
);
assert.equal(
  wsTripleOut.values.text,
  "Para 1\n\n\nPara 2\n\nConfirmed.\n\n\nTail.",
  "blank lines collapse only at splice boundary while unrelated triple newlines remain intact",
);
assert.equal(parserCtx.api.getConfig().prompts.tester, trickyWsText);
const wsInlineOut = JSON.parse(
  parserCtx.api.transformIncomingWsFrame(
    JSON.stringify({
      _tag: "Chunk",
      values: { role: "assistant", text: `Start ${wrapPromptEdit({ id: "parse-ws-inline", mode: "explorer", action: "replace", text: "Inline." })} end` },
    }),
  ),
);
assert.equal(wsInlineOut.values.text, "Start  end");
assert.equal(parserCtx.api.getConfig().prompts.explorer, "Inline.");

// ID trim + 128-char cap
const rawLongId = `  ${"k".repeat(150)}  `;
const cappedId = "k".repeat(128);
assert.deepEqual(
  plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: rawLongId, mode: "custom-one", action: "append", text: "Trimmed & capped." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(valCtx.api.getConfig().prompts["custom-one"], "One\n\nTrimmed & capped.");
assert.ok(JSON.parse(valCtx.store.get(PROMPT_EDIT_APPLIED_KEY)).includes(cappedId));
assert.deepEqual(
  plain(valCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: cappedId, mode: "custom-one", action: "append", text: "Should skip." }))),
  { applied: 0, skipped: 1, errors: 0 },
);
assert.equal(valCtx.api.getConfig().prompts["custom-one"], "One\n\nTrimmed & capped.");

// Multiple blocks in one string: applied / skipped / errors counts
const multiBeforeStats = valCtx.api.getBridgeStats();
const multiText = [
  wrapPromptEdit({ id: "m-1", mode: "code", action: "append", text: "First." }),
  "Some confirmation prose",
  wrapPromptEdit({ id: "m-1", mode: "code", action: "append", text: "Duplicate skipped." }),
  wrapPromptEdit({ id: "m-bad", mode: "fast", action: "append", text: "Removed mode error." }),
  wrapPromptEdit({ id: "m-2", mode: "review", action: "prepend", text: "Second." }),
].join("\n\n");
assert.deepEqual(plain(valCtx.api.applyPromptEditBlocks(multiText)), { applied: 2, skipped: 1, errors: 1 });
const multiAfterStats = valCtx.api.getBridgeStats();
assert.equal(multiAfterStats.promptEdits, multiBeforeStats.promptEdits + 2);
assert.equal(multiAfterStats.errors, multiBeforeStats.errors + 1);
assert.ok(valCtx.api.getConfig().prompts.code.endsWith("\n\nFirst."));
assert.ok(valCtx.api.getConfig().prompts.review.startsWith("Second.\n\n"));

// 5) Idempotency across reload & cap-200 eviction
const idemCtx = loadFreshAddon({});
assert.deepEqual(
  plain(idemCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "idem-1", mode: "code", action: "append", text: "Once only." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
const storedAfterFirst = JSON.parse(idemCtx.store.get(PROMPT_EDIT_APPLIED_KEY));
assert.deepEqual(storedAfterFirst, ["idem-1"]);
// Re-applying same id in same session skips
assert.deepEqual(
  plain(idemCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "idem-1", mode: "code", action: "append", text: "Should not duplicate." }))),
  { applied: 0, skipped: 1, errors: 0 },
);
// Fresh addon load with persisted store skips same id, applies different id
const reloadedIdemCtx = loadFreshAddon({
  "t3code:coding-modes:v2": idemCtx.store.get("t3code:coding-modes:v2"),
  [PROMPT_EDIT_APPLIED_KEY]: idemCtx.store.get(PROMPT_EDIT_APPLIED_KEY),
});
assert.deepEqual(
  plain(reloadedIdemCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "idem-1", mode: "code", action: "replace", text: "Should skip after reload." }))),
  { applied: 0, skipped: 1, errors: 0 },
);
assert.ok(reloadedIdemCtx.api.getConfig().prompts.code.endsWith("Once only."));
assert.deepEqual(
  plain(reloadedIdemCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "idem-2", mode: "code", action: "append", text: "Second after reload." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.ok(reloadedIdemCtx.api.getConfig().prompts.code.endsWith("Once only.\n\nSecond after reload."));

// Cap-200 eviction behavior (205 distinct valid edits)
const capCtx = loadFreshAddon({});
for (let i = 0; i < 205; i += 1) {
  const res = capCtx.api.applyPromptEditBlocks(
    wrapPromptEdit({ id: `cap-${i}`, mode: "code", action: "replace", text: `Prompt ${i}` }),
  );
  assert.deepEqual(plain(res), { applied: 1, skipped: 0, errors: 0 });
}
const storedCapIds = JSON.parse(capCtx.store.get(PROMPT_EDIT_APPLIED_KEY));
assert.equal(storedCapIds.length, 200, "applied prompt-edit id store must be capped at 200");
assert.equal(storedCapIds[0], "cap-5");
assert.equal(storedCapIds[199], "cap-204");
assert.equal(capCtx.api.getBridgeStats().promptEdits, 205);
// Recent ids are still skipped; evicted oldest id can be applied again
assert.deepEqual(
  plain(capCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "cap-5", mode: "code", action: "replace", text: "Skip 5" }))),
  { applied: 0, skipped: 1, errors: 0 },
);
assert.deepEqual(
  plain(capCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "cap-204", mode: "code", action: "replace", text: "Skip 204" }))),
  { applied: 0, skipped: 1, errors: 0 },
);
assert.equal(capCtx.api.getConfig().prompts.code, "Prompt 204");
assert.deepEqual(
  plain(capCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "cap-0", mode: "code", action: "replace", text: "Reapplied evicted 0" }))),
  { applied: 1, skipped: 0, errors: 0 },
);
assert.equal(capCtx.api.getConfig().prompts.code, "Reapplied evicted 0");

// Fresh addon load sanitizes applied ids list (invalid types/lengths dropped, >200 capped keeping newest 200)
const oversizedStoredIds = [42, "", "   ", "z".repeat(129)];
for (let i = 0; i < 205; i += 1) oversizedStoredIds.push(`pre-${i}`);
const sanitizedLoadCtx = loadFreshAddon({ [PROMPT_EDIT_APPLIED_KEY]: JSON.stringify(oversizedStoredIds) });
assert.deepEqual(
  plain(sanitizedLoadCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "pre-204", mode: "code", action: "replace", text: "Skip newest" }))),
  { applied: 0, skipped: 1, errors: 0 },
);
assert.deepEqual(
  plain(sanitizedLoadCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "pre-0", mode: "code", action: "replace", text: "Evicted pre-0" }))),
  { applied: 1, skipped: 0, errors: 0 },
);

// 6) Context safety, WS/HTTP stripping, whitespace cleanup, stats, and DOM panel refresh
const wsCtx = loadFreshAddon({});
wsCtx.api.resetBridgeStats();

// User-role contexts: NOT applied AND NOT stripped (returns exact original reference)
const userEditBlock = wrapPromptEdit({ id: "ws-user-skip", mode: "code", action: "replace", text: "Hacked by user" });
for (const userContainer of [
  { role: "user", text: `${userEditBlock}\n\nUser quoted block.` },
  { role: "human", text: `${userEditBlock}` },
  { createdBy: "user", message: { text: userEditBlock } },
  { created_by: "user", content: userEditBlock },
  { type: "user-message", text: userEditBlock },
  { kind: "user.msg", text: userEditBlock },
]) {
  const frameStr = JSON.stringify({ _tag: "Chunk", values: userContainer });
  const out = wsCtx.api.transformIncomingWsFrame(frameStr);
  assert.equal(out, frameStr, "user context prompt-edit block must return exact original WS frame reference");
}
assert.equal(wsCtx.api.getBridgeStats().promptEdits, 0);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, 0);
assert.equal(Object.prototype.hasOwnProperty.call(wsCtx.api.getConfig().prompts, "code"), false);

// User message with BOTH mode-instructions and prompt-edit: strips mode-instructions, keeps prompt-edit untouched, does not apply
const mixedUserFrame = JSON.stringify({
  _tag: "Chunk",
  values: {
    message: {
      role: "user",
      text: `<t3cm-mode-instructions mode="code">Prompt</t3cm-mode-instructions>\n\nUser asks with ${userEditBlock}`,
    },
  },
});
const mixedUserOut = JSON.parse(wsCtx.api.transformIncomingWsFrame(mixedUserFrame));
assert.equal(mixedUserOut.values.message.text, `User asks with ${userEditBlock}`);
assert.equal(wsCtx.api.getBridgeStats().promptEdits, 0);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, 1);

// Assistant / agent / model / assistant.text / parts text contexts on WS: applied + stripped + whitespace cleanup
wsCtx.api.resetBridgeStats();
const assistantCases = [
  {
    wrapper: (text) => ({ role: "assistant", text }),
    id: "ws-asst-1",
    mode: "code",
    action: "append",
    payloadText: "Check edge cases.",
    rawText: (b) => `${b}\n\nUpdated Code prompt.`,
    expectedText: "Updated Code prompt.",
  },
  {
    wrapper: (text) => ({ role: "agent", text }),
    id: "ws-asst-2",
    mode: "plan",
    action: "prepend",
    payloadText: "List assumptions first.",
    rawText: (b) => `Plan updated.\n\n${b}`,
    expectedText: "Plan updated.",
  },
  {
    wrapper: (text) => ({ role: "model", text }),
    id: "ws-asst-3",
    mode: "review",
    action: "append",
    payloadText: "Verify tests.",
    rawText: (b) => `First line.\n\n${b}\n\n\nSecond line.`,
    expectedText: "First line.\n\nSecond line.",
  },
  {
    wrapper: (text) => ({ type: "assistant.text", text }),
    id: "ws-asst-4",
    mode: "fast",
    action: "replace",
    payloadText: "Be concise.",
    rawText: (b) => `  \n${b}\n  `,
    expectedText: "",
  },
  {
    wrapper: (text) => ({ createdBy: "agent", nested: { text } }),
    id: "ws-asst-5",
    mode: "tester",
    action: "append",
    payloadText: "Test boundaries.",
    rawText: (b) => `    keep indent\n${b}\n   `,
    expectedText: "    keep indent",
  },
  {
    wrapper: (text) => ({ type: "assistant-message", text }),
    id: "ws-asst-6",
    mode: "explorer",
    action: "append",
    payloadText: "Scan headers.",
    rawText: (b) => `Done.\n${b}`,
    expectedText: "Done.",
  },
  {
    wrapper: (text) => ({ role: "assistant", parts: [{ type: "text", text }] }),
    id: "ws-asst-7",
    mode: "orchestrator",
    action: "append",
    payloadText: "Coordinate cleanly.",
    rawText: (b) => `${b}\n\nOrchestrator updated.`,
    expectedText: "Orchestrator updated.",
    readText: (out) => out.values.parts[0].text,
  },
];
for (let i = 0; i < assistantCases.length; i += 1) {
  const c = assistantCases[i];
  const block = wrapPromptEdit({ id: c.id, mode: c.mode, action: c.action, text: c.payloadText });
  const frame = JSON.stringify({ _tag: "Chunk", values: c.wrapper(c.rawText(block)) });
  const parsedOut = JSON.parse(wsCtx.api.transformIncomingWsFrame(frame));
  const actualText = c.readText
    ? c.readText(parsedOut)
    : parsedOut.values.nested
      ? parsedOut.values.nested.text
      : parsedOut.values.text;
  assert.equal(actualText, c.expectedText, `assistant case ${c.id} stripped text mismatch`);
}
assert.equal(wsCtx.api.getBridgeStats().promptEdits, assistantCases.length);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, assistantCases.length);
assert.ok(wsCtx.api.getConfig().prompts.code.endsWith("\n\nCheck edge cases."));
assert.ok(wsCtx.api.getConfig().prompts.plan.startsWith("List assumptions first.\n\n"));
assert.equal(wsCtx.api.getConfig().prompts.fast, "Be concise.");
assert.ok(wsCtx.api.getConfig().prompts.orchestrator.endsWith("\n\nCoordinate cleanly."));

// Neutral strip-only contexts: role 'bot' + non-prose roles/types + nested non-prose inside assistant envelopes
const neutralStripCases = [
  {
    name: "role-bot",
    values: (b) => ({ role: "bot", text: `${b}\n\nBot confirmation.` }),
    read: (out) => out.values.text,
    expected: "Bot confirmation.",
  },
  {
    name: "assistant-parts-tool",
    values: (b) => ({ role: "assistant", parts: [{ type: "tool", output: `${b}\n\nTool output.` }] }),
    read: (out) => out.values.parts[0].output,
    expected: "Tool output.",
  },
  {
    name: "type-tool_result",
    values: (b) => ({ type: "tool_result", text: `${b}\n\nTool result.` }),
    read: (out) => out.values.text,
    expected: "Tool result.",
  },
  {
    name: "type-assistant.tool_result",
    values: (b) => ({ type: "assistant.tool_result", text: `${b}\n\nAssistant tool result.` }),
    read: (out) => out.values.text,
    expected: "Assistant tool result.",
  },
  {
    name: "type-assistant_tool_call",
    values: (b) => ({ type: "assistant_tool_call", text: `${b}\n\nAssistant tool call.` }),
    read: (out) => out.values.text,
    expected: "Assistant tool call.",
  },
  {
    name: "type-assistant-reasoning",
    values: (b) => ({ type: "assistant-reasoning", text: `${b}\n\nReasoning text.` }),
    read: (out) => out.values.text,
    expected: "Reasoning text.",
  },
  {
    name: "type-reasoning",
    values: (b) => ({ type: "reasoning", text: `${b}\n\nReasoning.` }),
    read: (out) => out.values.text,
    expected: "Reasoning.",
  },
  {
    name: "type-thread.snapshot",
    values: (b) => ({ type: "thread.snapshot", text: `${b}\n\nSnapshot.` }),
    read: (out) => out.values.text,
    expected: "Snapshot.",
  },
  {
    name: "assistant-key-toolOutput",
    values: (b) => ({ role: "assistant", toolOutput: { text: `Tool quoted:\n\n${b}` } }),
    read: (out) => out.values.toolOutput.text,
    expected: "Tool quoted:",
  },
  {
    name: "assistant-key-toolCalls",
    values: (b) => ({ role: "assistant", toolCalls: [{ arguments: `${b}\n\nCall args.` }] }),
    read: (out) => out.values.toolCalls[0].arguments,
    expected: "Call args.",
  },
  {
    name: "assistant-key-toolResults",
    values: (b) => ({ role: "assistant", toolResults: [{ content: `${b}\n\nTool res.` }] }),
    read: (out) => out.values.toolResults[0].content,
    expected: "Tool res.",
  },
  {
    name: "assistant-key-reasoning",
    values: (b) => ({ role: "assistant", reasoning: { text: `${b}\n\nHidden thought.` } }),
    read: (out) => out.values.reasoning.text,
    expected: "Hidden thought.",
  },
  {
    name: "assistant-key-snapshot",
    values: (b) => ({ role: "assistant", snapshot: { text: `${b}\n\nSnap text.` } }),
    read: (out) => out.values.snapshot.text,
    expected: "Snap text.",
  },
  {
    name: "assistant-key-history-untyped",
    values: (b) => ({ role: "assistant", history: [{ text: `${b}\n\nHistory entry.` }] }),
    read: (out) => out.values.history[0].text,
    expected: "History entry.",
  },
];
for (let i = 0; i < neutralStripCases.length; i += 1) {
  const nc = neutralStripCases[i];
  const block = wrapPromptEdit({ id: `ws-neutral-${nc.name}`, mode: "fast", action: "replace", text: `Forbidden ${nc.name}` });
  const beforeStats = wsCtx.api.getBridgeStats();
  const out = JSON.parse(wsCtx.api.transformIncomingWsFrame(JSON.stringify({ _tag: "Chunk", values: nc.values(block) })));
  assert.equal(nc.read(out), nc.expected, `neutral strip case ${nc.name} text mismatch`);
  assert.equal(wsCtx.api.getConfig().prompts.fast, "Be concise.", `neutral strip case ${nc.name} must not modify prompts`);
  assert.equal(wsCtx.api.getBridgeStats().promptEdits, beforeStats.promptEdits, `neutral strip case ${nc.name} must not increment promptEdits`);
  assert.equal(wsCtx.api.getBridgeStats().strippedWs, beforeStats.strippedWs + 1, `neutral strip case ${nc.name} must increment strippedWs`);
}

// Metadata container resets inheritance on collection keys (e.g. createdBy:'user' with messages[])
const metaApplyBlock = wrapPromptEdit({ id: "ws-meta-asst-1", mode: "fast", action: "replace", text: "Meta assistant applied." });
const metaNeutralBlock = wrapPromptEdit({ id: "ws-meta-neutral-1", mode: "fast", action: "replace", text: "Meta neutral ignored." });
const metaContainerFrame = JSON.stringify({
  _tag: "Chunk",
  values: {
    createdBy: "user",
    messages: [
      { role: "assistant", text: `${metaApplyBlock}\n\nAssistant item confirmed.` },
      { role: "user", text: `User item keeps ${userEditBlock}` },
      { text: `${metaNeutralBlock}\n\nUnattributed item stripped.` },
    ],
  },
});
const beforeMetaStats = wsCtx.api.getBridgeStats();
const metaContainerOut = JSON.parse(wsCtx.api.transformIncomingWsFrame(metaContainerFrame));
assert.equal(metaContainerOut.values.messages[0].text, "Assistant item confirmed.");
assert.equal(metaContainerOut.values.messages[1].text, `User item keeps ${userEditBlock}`);
assert.equal(metaContainerOut.values.messages[2].text, "Unattributed item stripped.");
assert.equal(wsCtx.api.getConfig().prompts.fast, "Meta assistant applied.");
assert.equal(wsCtx.api.getBridgeStats().promptEdits, beforeMetaStats.promptEdits + 1);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, beforeMetaStats.strippedWs + 1);

// Restore fast prompt to "Be concise." before downstream unknown/combo tests
assert.deepEqual(
  plain(wsCtx.api.applyPromptEditBlocks(wrapPromptEdit({ id: "ws-restore-fast-concise", mode: "fast", action: "replace", text: "Be concise." }))),
  { applied: 1, skipped: 0, errors: 0 },
);
const expectedPromptsCountBeforeUnknown = wsCtx.api.getBridgeStats().promptEdits;
const expectedStrippedBeforeUnknown = wsCtx.api.getBridgeStats().strippedWs;

// Unknown / unattributed WS context: strip-only (no apply)
const unknownCtxBlock = wrapPromptEdit({ id: "ws-unknown-1", mode: "fast", action: "replace", text: "Should NOT apply" });
const unknownWsFrame = JSON.stringify({ _tag: "Chunk", values: { payload: { text: `${unknownCtxBlock}\n\nSummary text.` } } });
const unknownWsOut = JSON.parse(wsCtx.api.transformIncomingWsFrame(unknownWsFrame));
assert.equal(unknownWsOut.values.payload.text, "Summary text.");
assert.equal(wsCtx.api.getConfig().prompts.fast, "Be concise.", "unknown WS context must not apply prompt edit");
assert.equal(wsCtx.api.getBridgeStats().promptEdits, expectedPromptsCountBeforeUnknown);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, expectedStrippedBeforeUnknown + 1);

// WS frame with BOTH mode-instructions and assistant prompt-edit: independent handling, single recordWsStrip()
const beforeComboStats = wsCtx.api.getBridgeStats();
const comboBlock = wrapPromptEdit({ id: "ws-combo-1", mode: "fast", action: "append", text: "Fast combo." });
const comboWsFrame = JSON.stringify({
  _tag: "Chunk",
  values: {
    userMsg: { role: "user", text: '<t3cm-mode-instructions mode="fast">Prompt</t3cm-mode-instructions>\n\nHello' },
    assistantMsg: { role: "assistant", text: `${comboBlock}\n\nUpdated Fast prompt.` },
  },
});
const comboWsOut = JSON.parse(wsCtx.api.transformIncomingWsFrame(comboWsFrame));
assert.equal(comboWsOut.values.userMsg.text, "Hello");
assert.equal(comboWsOut.values.assistantMsg.text, "Updated Fast prompt.");
assert.equal(wsCtx.api.getConfig().prompts.fast, "Be concise.\n\nFast combo.");
assert.equal(wsCtx.api.getBridgeStats().promptEdits, beforeComboStats.promptEdits + 1);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, beforeComboStats.strippedWs + 1, "single recordWsStrip per frame");

// Malformed prompt-edit block in assistant WS frame: stripped + errors incremented + no promptEdit
const malformedWsBlock = `${PROMPT_EDIT_OPEN}{bad json${PROMPT_EDIT_CLOSE}`;
const beforeMalWs = wsCtx.api.getBridgeStats();
const malWsOut = JSON.parse(
  wsCtx.api.transformIncomingWsFrame(JSON.stringify({ _tag: "Chunk", values: { role: "assistant", text: `${malformedWsBlock}\n\nKept.` } })),
);
assert.equal(malWsOut.values.text, "Kept.");
assert.equal(wsCtx.api.getBridgeStats().errors, beforeMalWs.errors + 1);
assert.equal(wsCtx.api.getBridgeStats().promptEdits, beforeMalWs.promptEdits);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, beforeMalWs.strippedWs + 1);

// Unclosed prompt-edit block in WS frame: returned unchanged (exact ref), no strip, no error
const unclosedWsFrame = JSON.stringify({ _tag: "Chunk", values: { role: "assistant", text: `partial ${PROMPT_EDIT_OPEN}{"id":"x"}` } });
const beforeUnclosedWs = wsCtx.api.getBridgeStats();
assert.equal(wsCtx.api.transformIncomingWsFrame(unclosedWsFrame), unclosedWsFrame);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, beforeUnclosedWs.strippedWs);
assert.equal(wsCtx.api.getBridgeStats().errors, beforeUnclosedWs.errors);

// resetBridgeStats clears promptEdits (and other counters)
wsCtx.api.resetBridgeStats();
assert.equal(wsCtx.api.getBridgeStats().promptEdits, 0);
assert.equal(wsCtx.api.getBridgeStats().strippedWs, 0);
assert.equal(wsCtx.api.getBridgeStats().errors, 0);

// HTTP JSON bridge: strip-only for assistant/unknown, untouched for user-role, single recordHttpStrip for combined tags
const httpEditBlock = wrapPromptEdit({ id: "http-asst-1", mode: "code", action: "replace", text: "Should NEVER apply via HTTP" });
const httpCombinedBody = JSON.stringify({
  messages: [
    { role: "user", text: `<t3cm-mode-instructions mode="code">P</t3cm-mode-instructions>\n\nUser asks with ${httpEditBlock}` },
    { role: "assistant", text: `${httpEditBlock}\n\nHTTP confirmation.` },
    { text: `${httpEditBlock}\n\nUnknown HTTP item.` },
  ],
});
let httpUserOnlyOriginalRes = null;
const httpCtx = loadFreshAddon(
  {},
  {
    fetch(url) {
      if (url.includes("/history-combined")) {
        const res = new Response(httpCombinedBody, { status: 200, headers: { "content-type": "application/json" } });
        Object.defineProperty(res, "url", { value: url, configurable: true });
        return Promise.resolve(res);
      }
      const userOnlyRes = new Response(
        JSON.stringify({ messages: [{ role: "user", text: `Quoted: ${httpEditBlock}` }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
      Object.defineProperty(userOnlyRes, "url", { value: url, configurable: true });
      httpUserOnlyOriginalRes = userOnlyRes;
      return Promise.resolve(userOnlyRes);
    },
  },
);
const httpRes = await httpCtx.window.fetch("http://127.0.0.1/api/orchestration/threads/t1/history-combined");
const httpJson = await httpRes.json();
assert.equal(httpJson.messages[0].text, `User asks with ${httpEditBlock}`, "HTTP user-role message preserves prompt-edit block");
assert.equal(httpJson.messages[1].text, "HTTP confirmation.", "HTTP assistant-role message strips prompt-edit block");
assert.equal(httpJson.messages[2].text, "Unknown HTTP item.", "HTTP unknown-context message strips prompt-edit block");
assert.equal(httpCtx.api.getBridgeStats().promptEdits, 0, "HTTP path must never apply prompt edits");
assert.equal(httpCtx.api.getBridgeStats().strippedHttp, 1, "HTTP path records a single strip for combined frame");
assert.equal(httpCtx.api.getBridgeStats().httpStripped, 1);
assert.equal(Object.prototype.hasOwnProperty.call(httpCtx.api.getConfig().prompts, "code"), false);

const httpUserOnlyRes = await httpCtx.window.fetch("http://127.0.0.1/api/orchestration/threads/t1/user-only");
assert.equal(httpUserOnlyRes, httpUserOnlyOriginalRes, "HTTP response with only user-role prompt-edit block keeps original Response ref");
assert.equal(httpCtx.api.getBridgeStats().strippedHttp, 1);

// DOM panel refresh when panel exists: incoming WS assistant edit updates textarea, summary, preview & diff
const domPhase12 = loadFreshAddonWithDom(
  { "t3code:coding-modes:v2": JSON.stringify({ mode: "code", promptFor: "code" }) },
  { lang: "en" },
);
const domP12Textarea = domPhase12.document.querySelector('[data-t3cm-section="prompt"] textarea.t3cm-textarea');
const domP12Summary = domPhase12.document.querySelector("[data-t3cm-settings-summary]");
const domP12PreviewBtn = domPhase12.document.querySelector("[data-t3cm-preview-toggle]");
const domP12DiffBtn = domPhase12.document.querySelector("[data-t3cm-diff-toggle]");
assert.ok(domP12Textarea && domP12Summary && domP12PreviewBtn && domP12DiffBtn);
domP12PreviewBtn.click();
domP12DiffBtn.click();
const domP12PreviewBlock = domPhase12.document.querySelector("[data-t3cm-preview-block]");
const domP12DiffBlock = domPhase12.document.querySelector("[data-t3cm-diff-block]");

const wsDomEdit = wrapPromptEdit({ id: "dom-ws-1", mode: "code", action: "append", text: "DOM refreshed rule." });
const wsDomOut = JSON.parse(
  domPhase12.api.transformIncomingWsFrame(
    JSON.stringify({ _tag: "Chunk", values: { message: { role: "assistant", text: `${wsDomEdit}\n\nUpdated.` } } }),
  ),
);
assert.equal(wsDomOut.values.message.text, "Updated.");
assert.ok(domP12Textarea.value.endsWith("\n\nDOM refreshed rule."), "textarea must refresh after prompt edit");
assert.equal(
  domP12Summary.textContent,
  "Modes: 8 · Custom: 0 · Subagents: 0 · Prompt overrides: 1 · Step limits: 0",
  "Settings summary must refresh after prompt edit",
);
assert.ok(domP12PreviewBlock.textContent.includes("DOM refreshed rule."), "preview block must refresh after prompt edit");
assert.ok(domP12DiffBlock.textContent.includes("DOM refreshed rule."), "diff block must refresh after prompt edit");

const wsDomReset = wrapPromptEdit({ id: "dom-ws-reset", mode: "code", action: "reset" });
domPhase12.api.transformIncomingWsFrame(
  JSON.stringify({ _tag: "Chunk", values: { message: { role: "assistant", text: wsDomReset } } }),
);
assert.equal(domP12Textarea.value, domPhase12.api.defaultPromptForLocale("code", "en"));
assert.equal(domP12Summary.textContent, "Modes: 8 · Custom: 0 · Subagents: 0 · Prompt overrides: 0 · Step limits: 0");

// 6b) Diagnostics UI & CSS source invariants for promptEdits row (EN/PL/fallback + 5-column grid)
assert.ok(
  addonCode.includes('["promptEdits", "bridgePromptEdits"]'),
  "addon/coding-modes.js must include promptEdits in diagnostics statKeys/statDefs",
);
assert.equal(
  addonCode.split('["promptEdits", "bridgePromptEdits"]').length - 1,
  2,
  "promptEdits must appear in both panel statDefs and updateDiagnosticsUi statKeys",
);
assert.ok(
  /\.t3cm-stats-grid\s*\{[^}]*grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/.test(addonCss),
  "addon/coding-modes.css .t3cm-stats-grid must use 5 columns",
);
const domDiagEn = domPhase12.document.querySelector('[data-t3cm-section="diagnostics"]');
assert.ok(domDiagEn, "diagnostics section should exist in panel");
const domDiagStatsEn = domDiagEn.querySelectorAll(".t3cm-stat");
assert.equal(domDiagStatsEn.length, 5, "diagnostics stats grid should render 5 stat tiles");
const promptEditsValueEl = domDiagEn.querySelector('[data-t3cm-stat="promptEdits"]');
assert.ok(promptEditsValueEl, "promptEdits stat value element must exist");
assert.equal(promptEditsValueEl.textContent, "2", "DOM promptEdits counter must reflect the 2 applied WS edits");
assert.equal(
  promptEditsValueEl.parentElement.querySelector(".t3cm-stat-label").textContent,
  "Prompt edits",
  "EN diagnostics label for promptEdits",
);

const domDiagPlCtx = loadFreshAddonWithDom({}, { lang: "pl" });
const domDiagPlStat = domDiagPlCtx.document.querySelector('[data-t3cm-section="diagnostics"] [data-t3cm-stat="promptEdits"]');
assert.ok(domDiagPlStat);
assert.equal(domDiagPlStat.textContent, "0");
assert.equal(
  domDiagPlStat.parentElement.querySelector(".t3cm-stat-label").textContent,
  "Edycje promptów",
  "PL diagnostics label for promptEdits",
);

const domDiagDeCtx = loadFreshAddonWithDom({}, { lang: "de" });
const domDiagDeStat = domDiagDeCtx.document.querySelector('[data-t3cm-section="diagnostics"] [data-t3cm-stat="promptEdits"]');
assert.ok(domDiagDeStat);
assert.equal(
  domDiagDeStat.parentElement.querySelector(".t3cm-stat-label").textContent,
  "Prompt edits",
  "non-PL/EN diagnostics label for promptEdits must fall back to EN",
);

// 7) Phase 12 README & privacy invariants
assert.ok(readmeContent.includes("### Agent-requested prompt edits"));
for (const readmePhrase of [
  "Explicit user instruction only",
  "only when the user explicitly requests that change in the current message",
  "Self-initiated edits are forbidden by the runtime protocol",
  "Runtime-only protocol directive",
  "Default prompts, example prompts, UI messages (`MESSAGES`), and this documentation remain generic",
  "Interception and validation",
  "active modes (including `auto` and custom modes)",
  "`append` / `prepend` / `replace` / `reset`",
  "up to 20 000 characters",
  "retries up to 8 subsequent closing markers",
  "never place the literal open or close markers inside the `text` field",
  "require non-empty text after trimming",
  "Idempotency",
  "last 200",
  "Message-role safety",
  "blocks inside user-role messages are left untouched",
  "Assistant/provider text blocks are applied and stripped",
  "forced neutral and only stripped",
  "known collections (`messages`, `items`, `toolCalls`, `toolResults`, `reasoning`, `history`, and similar) reset inheritance",
  "HTTP history responses strip prompt-edit markers without applying edits",
  "Reset and defaults",
  "Panel refresh",
  "Strip whitespace",
  "`Prompt edits` counter (`promptEdits`)",
  "`promptEdits`",
  "`extractPromptEditBlocks(text)` / `applyPromptEditBlocks(text)` / `promptEditDirective()`",
]) {
  assert.ok(readmeContent.includes(readmePhrase), `README missing Phase 12 phrase: ${readmePhrase}`);
}
for (const [rel, docContent] of [
  ["README.md", readmeContent],
  [path.join("docs", "PLUGIN_MIGRATION.md"), migrationDocContent],
]) {
  assert.ok(!docContent.includes(PROMPT_EDIT_OPEN), `${rel} must not contain raw prompt-edit open marker`);
  assert.ok(!docContent.includes(PROMPT_EDIT_CLOSE), `${rel} must not contain raw prompt-edit close marker`);
  assert.ok(!docContent.includes("PROMPT EDITING PROTOCOL"), `${rel} must not quote EN prompt-edit directive header`);
  assert.ok(!docContent.includes("PROTOKÓŁ EDYCJI PROMPTÓW"), `${rel} must not quote PL prompt-edit directive header`);
}

assert.equal(api.importConfig(initialConfigJson).ok, true);
api.resetBridgeStats();

console.log(`mode-prompt-bridge tests: OK (${assertionCount} assertions)`);
