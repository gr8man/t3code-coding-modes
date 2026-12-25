# T3 Code — Coding Modes

A local add-on for T3 Code 0.1.17 (Custom Frontend) that adds:

- a **mode selector next to the model picker** in the composer: `Auto`, `Plan`, `Explorer`, `Code`, `Tester`, `Review`, `Fast`, `Orchestrator` (matching the OpenCode vibe-orchestrator roles),
- a **right-side panel** with per-task model selection, editable prompts, **RO / MCP** options per mode, and **add/remove task modes** (built-in or custom, e.g. a "Grumbler" mode that only complains),
- **Auto mode**, which detects the task type from the message (multilingual), switches to the model mapped to that category, and injects the **detected category's prompt** (instead of the generic Auto prompt) at send time,
- an **Orchestrator mode** implementing the OpenCode workflow: recon/plan with MCP `code-review-graph` → delegate implementation to a writer subagent → delegate tests to a tester subagent → independent review by a reviewer subagent → fix loop (max 3 iterations) → final report. All delegation uses T3 subagent tools (`orchestrator_capabilities` → `delegate_task`) so each subagent runs as a visible child thread with visible reasoning, and the panel's task-model mapping is appended to the orchestrator prompt automatically,
- **per-mode step limits** (1–999, prompt-enforced), a **per-task fallback model chain** (selection fallback + runtime failover on failed runs), and an optional **parallel dual-model mode** per task category for Orchestrator delegation (primary + first fallback run concurrently as two `delegate_task` calls),
- prompt insertion/replacement in the message box, with automatic RO/MCP constraints appended.

> T3 Code's official plugin API (PR #40222) is not available in 0.1.17 yet, so this add-on works as a frontend overlay loaded through the supported **Custom Frontend** mechanism.

## Screenshot

![Coding Modes in T3 Code](docs/coding-modes.png)

The mode chip sits next to the model picker in the composer, while the right-side panel exposes Modes, Models for tasks (e.g. Review / debug mapped to Gemini Hydrogen), Access & MCP, and the auto-detected category (`Auto detected: Code → DeepSeek V4.1 Flash 1214`). Chat content, the workspace list, and sidebar threads are blurred in the screenshot.

## Installation

> **Note:** T3 Code's **View → Use Custom Frontend…** dialog does not accept a GitHub repository URL. It only accepts:
> - a path to a local folder containing `index.html` (the generated `frontend/` directory), or
> - a URL of a running T3 Code development server (`vp run dev:web`, signed by the T3 Vite plugin).
>
> The plain link `https://github.com/gr8man/t3code-coding-modes` will not install the add-on in that dialog — you need to clone the repo and build `frontend/` locally first.

Requirements: installed T3 Code Desktop (on Linux: `/opt/T3 Code (Beta)/resources/app.asar`, override with `T3CODE_ASAR`) and Node.js 22+.

```bash
git clone https://github.com/gr8man/t3code-coding-modes.git
cd t3code-coding-modes
./install.sh
```

One-liner version:

```bash
git clone https://github.com/gr8man/t3code-coding-modes.git ~/.local/share/t3code-custom-frontends/coding-modes && ~/.local/share/t3code-custom-frontends/coding-modes/install.sh
```

The script extracts the current frontend from the installed T3 Code app, copies it to `frontend/`, and injects the add-on (`addon/coding-modes.js`, `addon/coding-modes.css`).

After staging the new frontend, `install.mjs` runs a self-test and prints `OK:` lines for:

- `index.html` loading `coding-modes.css` and `coding-modes.js` **before** the T3 Code entry module (`/assets/*.js`),
- the staged bundles under `assets/` still containing the RPC tag strings `orchestration.dispatchCommand` and `orchestration.launchThread` (the hidden prompt bridge depends on them).

If either check fails it prints a `WARNING:` line and still exits `0` so an install after a T3 Code update is not blocked by renamed internals. Set `T3CODE_STRICT=1` to make any warning fail the install with a non-zero exit code (useful in CI or when validating a new T3 Code version).

Then in T3 Code:

1. `View → Use Custom Frontend…` (on Linux, tap `Alt` first to show the menu).
2. Paste the path printed by `install.sh` (usually `<repo>/frontend`).
3. `Trust and Use` — the window reloads.

To undo: `View → Restore Bundled Frontend`.

After updating T3 Code, run again:

```bash
./install.sh
```

## Automatic updates (git checkouts)

If you cloned the repository with `git`, the add-on can update itself safely. ZIP downloads cannot auto-update — download and run the new ZIP manually.

```bash
./update.sh --check    # fetch + compare with origin/<branch> (no changes on disk)
./update.sh            # same as --apply
./update.sh --apply    # fast-forward update + rebuild frontend
./update.sh --install-timer   # daily systemd --user timer (or prints a cron line)
./update.sh --uninstall-timer # remove the timer
```

- `--check` runs `git fetch --prune origin`, compares `HEAD` with `origin/<branch>` and prints the pending `git log --oneline HEAD..origin/<branch>`. Exit codes: `0` = up to date, `10` = update available, `1` = error (not a git checkout, missing branch, fetch failure).
- `--apply` (default) refuses to run when **tracked** files are modified (`git status --porcelain --untracked-files=no` non-empty) and prints how to commit/stash first; it never resets or merges. Untracked files (e.g. `.serena/`, `frontend/`) do not block the update. If the branch is behind, it runs `git pull --ff-only origin <branch>`; if it is ahead-only it reports that; if histories diverged it aborts with a message. After a successful update it rebuilds the frontend with `node install.mjs` (skip with `--no-rebuild`), logs to `~/.local/state/coding-modes-update.log` (best-effort), sends a desktop notification if `notify-send` is available, and reminds you to reload T3 Code (`Ctrl+R`) or re-trust the custom frontend.
- `--quiet` prints minimal output (useful for the timer). `--help` prints usage.
- `--install-timer` writes `~/.config/systemd/user/coding-modes-update.service` (`ExecStart=/usr/bin/env node <repo>/update.mjs --apply --quiet`, with `<repo>` resolved from `update.mjs` itself rather than the current working directory) and `coding-modes-update.timer` (`OnCalendar=daily`, `Persistent=true`), runs `systemctl --user daemon-reload` and `enable --now`; if `systemctl` is unavailable it prints a ready-to-paste cron line (`0 9 * * * ...`) and exits 0. `--uninstall-timer` disables and removes both units. `update.sh` changes to its own directory before invoking `node ./update.mjs`, so it targets this checkout from any cwd.
- Inside the panel, **Bridge & diagnostics → Updates** shows the current embedded `ADDON_VERSION` (matched by the repo `VERSION` file) and a **Check for updates** button. It fetches `https://raw.githubusercontent.com/gr8man/t3code-coding-modes/main/VERSION` with a 5-second `AbortController` timeout (skips when offline), compares versions, and reports either *up to date* or *update available: X — run ./update.sh in the repo*. It never runs `git` from the browser.
- CI runs `node --check update.mjs` and `node test/update-script.test.mjs` (alongside `node --check addon/coding-modes.js`, `node --check install.mjs`, and `node test/mode-prompt-bridge.test.mjs`) to validate the updater.

## Right-side panel

The panel is organized into collapsible sections; the open/closed state of each section is remembered in the saved config (`config.ui.sections`). **Modes**, **Models for tasks**, and **Prompt** are expanded by default; **Delegation & review**, **Access & MCP**, and **Bridge & diagnostics** start collapsed. The header shows a small bridge status dot — green when both the WebSocket and HTTP bridges are installed, amber when only one is active, red when neither is or when bridge errors have been recorded (`stats.errors > 0`) — with a localized status tooltip.

- **Mode** — Auto / Plan / Code / Review / Fast / Orchestrator. Each mode button shows its label plus an `Alt+N` shortcut badge (`Alt+1` … `Alt+9`, matching the global keyboard shortcuts; the badge also appears as a tooltip). The active mode is highlighted with a ring/shadow, the description is available as a tooltip, and the hint below the grid shows either the auto-detected category and its mapped model or the active mode's description.
- **Models for tasks** — model for: Plan/analysis, Code/implementation, Review/debug, Fast/simple, Orchestrator/subagents, plus any custom modes you add. Each row is a compact card: category label, status dot (`ok` / `loading` / error when unassigned or missing from the picker list), full model name (wraps instead of truncating), a provider badge inferred from `inferDelegateTarget()` (e.g. `antigravity`, `opencode`, or `unmapped` in warning style when unresolved), the resolved target id (e.g. `antigravity/gemini-4-hydrogen`) in small monospace, and the trash button. Clicking a model opens T3's model picker (with search and providers); the choice is saved for that category without changing the current composer model unless the category is active. `Refresh` fetches the current model list from the picker. When the picker list is empty, the section shows a two-step hint (open the model picker in the composer, then come back and assign models) with a **Detect again** button. When both Review/debug and Code are configured and resolve to the *same* provider, a compact inline alert appears next to the Review/Code rows recommending cross-model review.
  - `+ Add mode` opens a small form with **Name**, **Description**, and **Default prompt**. After adding, the mode appears in the mode selector (chip menu), the modes grid, the models list, Access & MCP, and the prompt selector. Example: name `Grumbler`, description `Only complains`, prompt `Complain about everything; do not do any work besides complaining.` Then pick a model for it and optionally enable RO / MCP.
  - The trash icon next to a mode deletes it (custom modes are removed; built-in modes are hidden). Deleting the currently active mode switches back to `Auto`. Mapping, prompt overrides, and RO/MCP options for the deleted mode are removed as well.
  - **Fallback chain** — each model row has a fallback chips area (`Fallbacks`): `+ fallback` opens the same T3 picker to add a fallback for that task (max 5, deduplicated, never equal to the primary); each chip has a promote button (`↑`, makes it the primary and removes it from the chain) and a remove button (`×`). When no fallback exists a muted `No fallback models.` hint is shown next to the add button; trying to add a sixth fallback shows an inline max-limit message instead of opening the picker. Picking a new primary removes any fallback equal to it.
  - **Dual-model parallel mode** — each model row has a compact `2x` switch (`Run both models in parallel`). It can only be enabled when the category has a primary model **and** at least one fallback; otherwise the switch is disabled and shows the hint `Add a fallback model to enable dual-model mode`. When enabled, the first fallback chip is marked `[2nd model]` and the row is highlighted. Removing the last fallback clears the category's `dualModels` flag so dual mode stays off until re-enabled. The setting is stored in `config.dualModels` as `{ "<categoryId>": true }` only for active task categories (excluding `auto`); non-boolean, `false`, unknown, inactive, and `auto` entries are sanitized away on load/import, and `deleteMode()` removes the category key. Export/import round-trips `dualModels`.
- **Delegation & review** — (collapsed by default, between Models and Access & MCP) lists `delegationModelLines()` as role → model rows, shows a cross-model review status badge (`crossModelReviewOk()`), and notes that the Orchestrator prompt appends this mapping automatically. For categories with fallbacks, the fallback chain (`Fallback chain: Primary → fallback1 → fallback2`) is shown under the category row. Its open/closed state is saved under `config.ui.sections.delegation`.
  - **Dual-model delegation rows** — when a category has dual-model mode enabled, its delegation line becomes `<category> -> <primary> (<primaryTarget>) + <firstFallback> (<fallbackTarget>) [parallel dual: run both]` (unresolved targets render as `(unmapped: <meta or unknown>)`), the row is highlighted (`t3cm-dual`) and shows a `2x` badge. Example: `Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [parallel dual: run both]`. When at least one active category has dual-model mode enabled, the Orchestrator prompt appends a localized `dualDelegationNote` after the mapping paragraph instructing the orchestrator to launch two `delegate_task` calls in parallel (same role/task, one per listed model target) as two visible child threads, wait for both, compare and synthesize findings with `file:line`, use the other result if one fails, and never run the models sequentially. This is an orchestration/delegation feature only — direct messages and non-Orchestrator modes keep their existing single-model execution behavior unchanged. The section also shows a muted panel note explaining this.
- **Access & MCP** — (collapsed by default, kept discoverable) for each mode in a compact 4-column grid (`Mode` / `RO` / `MCP` / `Step limit`):
  - `RO` — read-only mode (enabled by default for `Plan`, `Explorer`, `Review`, `Orchestrator`),
  - `MCP` — `Inherit` / `On` / `Off` (defaults to `On` for `Plan`, `Explorer`, `Review`, `Orchestrator`, `Inherit` for the rest),
  - `Step limit` — compact numeric input (1–999, placeholder `∞` = no limit). Values are validated on input; invalid input is marked and shows a localized error instead of being stored. The limit is appended to the effective prompt as a final paragraph; see [Step limits and fallback chain](#step-limits-and-fallback-chain).
  - A note clarifies that RO is enforced only by the prompt (not by T3 itself), and the RO/MCP/step-limit controls carry explanatory tooltips.
  - RO/MCP constraints are automatically appended to the prompt on insert/replace. For `Orchestrator` with RO enabled, the prompt additionally instructs delegating every subagent in read-only mode (`T3 interactionMode: "plan"`). Reviewers and explorers likewise get `interactionMode: "plan"` (read-only roles); the orchestrator prompt also appends the panel's current task-model mapping on every turn in the form `<category> -> <label> (<providerInstanceId>/<model>)` (for example `Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen)`), or, when dual-model mode is enabled for a category, `<category> -> <primary> (<primaryTarget>) + <firstFallback> (<fallbackTarget>) [parallel dual: run both]`; models whose provider/model cannot be inferred yet show `(unmapped: <meta>)`, shortcut noise such as `Ctrl+1` and duplicated provider names are stripped from that line, and dual-model mode additionally appends the localized parallel-dual instruction paragraph (see [Dual-model parallel mode](#dual-model-parallel-mode)).
  - The stored model entries remain `{ label, meta }`, so existing settings keep working; optional `providerInstanceId` / `model` fields are accepted from stored or imported config for manual overrides and take precedence when both are present.
  - **Cross-model note:** the panel exposes `crossModelReviewOk()`, which is true only when both the Review and Code models resolve to known targets on *different* providers (e.g. Review on Antigravity + Code on OpenCode). Keeping review on a different provider from implementation is recommended so review is not self-approval by the same model family; if both resolve to Antigravity, the check reports false and the warning banner is shown.
- **Prompt** — per-mode prompt selection, text editing, `Insert into message`, `Replace message`, `Restore default`, `Copy effective prompt`, and **Export config** / **Import config** in the section header. Default prompts are fallbacks only — your edits are stored as overrides.
  - A live counter below the textarea shows characters and an estimated token count (`chars / 4`, rounded up) and updates as you type.
  - A read-only **Effective prompt** block shows `getEffectivePrompt(config.promptFor)` including RO/MCP constraints, the configured step limit, the delegation mapping for Orchestrator, and the dual-model note when enabled; it updates on prompt edits, RO/MCP/step-limit changes, dual-model toggles, mode/prompt switches, and reset.
  - A **Diff vs default** toggle compares the configured prompt with the default for that mode and renders a text-only `pre` diff (`-` default lines, `+` current lines) without injecting user text as HTML.
  - A **Preview injected block** toggle shows `previewInjection("...")` in a scrollable monospace block for the currently active mode.
- **Bridge & diagnostics** — (collapsed by default) status pills for the WebSocket and HTTP prompt bridges (`OK` / `off`), counters (injected, stripped WS, stripped HTTP, errors), last injected/stripped time (localized short time), and the last 5 recent injections (`time · mode · length`). A **Failovers** row shows the total failover count and the last 5 failovers (`time · from → to · reason`; `No failovers recorded yet.` when empty). Buttons: **Test injection (dry-run)** shows `previewInjection("hello")` without sending anything and **Reset counters** resets `bridgeStats` (including failover counters). The **Updates** row shows the embedded `ADDON_VERSION` and a **Check for updates** button that compares it with the repo `VERSION` file (5 s timeout, offline-safe; never runs `git`).

### Step limits and fallback chain

- **Per-mode step limit** — stored in `config.stepLimits` as `{ "<modeId>": <integer 1..999> }` (keys limited to active mode ids, including `auto` and custom modes). The limit is **prompt-enforced only**: it appends a final paragraph to the effective prompt (`Step limit: complete at most N steps (assistant turns/tool calls). If you reach the limit, stop and summarize completed and remaining work.`). Empty input removes the key and means no limit. T3 Code 0.1.17's renderer cannot hard-cap provider steps at the protocol level; a native step cap depends on the official plugin API (see roadmap). In Auto mode the limit configured on the detected category is the one injected at send time.
- **Per-task fallback chain** — stored in `config.fallbacks` as `{ "<categoryId>": [{ label, meta }] }` (active task categories only, excluding `auto`; max 5 entries, deduplicated, sanitized on load/import, entries equal to the primary are dropped, empty arrays are omitted). Export/import round-trips `stepLimits`, `fallbacks`, and `dualModels`; importing a config without them yields `{}` and invalid values are dropped.
  - **Selection fallback** — `selectModelWithFallback(categoryId, opts)` builds the chain `[primary, ...fallbacks]`, skips entries not present in the cached picker list (`modelAvailable`), and tries each available model in order. If a fallback is selected, it is promoted to primary, the failed/skipped entries and remaining fallbacks are kept as the new fallback list, the chip flashes `Switched to fallback model: …`, and a failover entry with reason `selection-fallback` is recorded. Mode switches (`applyMode`), Auto category switches, startup application, and active-model refreshes after picking/promoting use this path. When the model cache is empty, availability is treated as unknown and the primary is tried first.
  - **Runtime failover** — incoming WebSocket frames are inspected (after prompt-block stripping) for run failures: `status === "failed"` with `modelSelection` or a run/turn id (or a run/turn type), `type === "error"` with an explicit failure object, `provider_error` with an explicit failure object or failed status, or an explicit failure object with `class`/`message` fields. Cancelled/interrupted statuses prune the whole subtree, and routine non-run error frames are not treated as failures. When the active category has a primary plus at least one fallback and the current composer model matches the primary (label and, when available, metadata), the first fallback becomes primary and the old primary is rotated to the end of the chain; a failover entry is recorded (reason from the failure class/type/status; message/class/reason are sanitized — Bearer/authorization and token/password/secret values masked — and bounded to 160/120/120 chars). There is a **5-second cooldown** between runtime failovers and duplicate failures for the same `runId` are suppressed. **The failed turn is not re-sent automatically** — the next turn you send uses the newly selected model; resend manually if needed. In headless contexts without the composer trigger, the current model check falls back to `lastAppliedModelKey` (null matches).

### Dual-model parallel mode

- **Per-category switch** — stored in `config.dualModels` as `{ "<categoryId>": true }` for active task categories (excluding `auto`). It only has effect when the category has a valid primary model **and** at least one fallback model; otherwise the row switch is disabled with the hint `Add a fallback model to enable dual-model mode`. When enabled, the first fallback chip is marked `[2nd model]` and the row is highlighted. Removing the last fallback also clears the category's `dualModels` flag, so dual mode stays off until it is enabled again. Values are sanitized on load/import (only boolean `true` for active non-`auto` categories survives; false, invalid, inactive, unknown, and `auto` keys are dropped) and `deleteMode()` removes the category key.
- **Delegation output** — for an enabled category, `delegationModelLines()` replaces the normal single line with `<category> -> <primary> (<primaryTarget>) + <firstFallback> (<fallbackTarget>) [parallel dual: run both]`; unresolved targets use `(unmapped: <meta or unknown>)`. Additional fallbacks remain in the fallback chain. Example: `Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [parallel dual: run both]`.
- **Orchestrator prompt** — when at least one active category has dual-model mode enabled, `getEffectivePrompt("orchestrator")` appends the localized `dualDelegationNote` after the task-model mapping paragraph. It instructs the orchestrator to start two `delegate_task` calls in parallel (same role and task, one per listed model target) as two visible child threads, wait for both, compare findings (agreements, disagreements, `file:line`) and present a synthesized verdict stating which model found what; if one call fails, use the other result and note the failure; never run the two models sequentially.
- **Scope** — dual-model mode is an orchestration/delegation feature only. Non-Orchestrator modes and direct messages keep their existing single-model execution behavior unchanged; the delegation mapping and dual note are not injected for them. The panel's **Delegation & review** section highlights dual rows with a `2x` badge and shows a muted note explaining this behavior.

### Mode prompt as a system prompt

The prompt configured for a mode (including automatic RO/MCP constraints) is added automatically as a system-level instruction on every turn, without being visible to you:

- on every outgoing turn RPC frame (`orchestration.dispatchCommand` carrying a `message.dispatch` / `queued-run.edit` command, and `orchestration.launchThread` carrying `initialMessage.text`), the add-on prepends a tagged instruction block (`<t3cm-mode-instructions mode="…">…</t3cm-mode-instructions>`) containing the active mode's effective prompt (with RO/MCP constraints) as the first element of the user message text, separated by a blank line,
- in **Auto mode** the category is detected at send time from the outgoing message text (`resolveCategory(detectCategory(text))`), the block contains the **detected category's** effective prompt (the generic `Auto` prompt is never injected), and the tag carries both the detected category and the selected mode: `<t3cm-mode-instructions mode="review" data-selected-mode="auto">`. Manual (non-Auto) modes keep the plain `mode="<mode>"` tag. The stripper matches any attributes, so both forms are hidden from the composer and chat history,
- on incoming WebSocket frames the tagged block is stripped, so the message text shown in this client's chat history and composer contains only your original text — the mode prompt never appears in the composer or in chat bubbles of this add-on-enabled client,
- the same blocked text is physically part of the message sent to and stored on the server (so other clients without the add-on, thread titles, search, and exports still see the `<t3cm-mode-instructions>` tag),
- the tagged block is also removed from JSON HTTP responses (`window.fetch`) for `/api/orchestration/` endpoints, e.g. thread snapshots/history fetched over HTTP, so stored messages never show the mode prompt in this client's UI,
- switching modes changes the prompt injected on the next turn; the composer draft is left untouched,
- slash commands (`/…`) and empty messages are sent as-is (not wrapped),
- the manual `Insert into message` and `Replace message` buttons still let you put the prompt text into the composer explicitly when you want to edit or inspect it.

Because T3 Code 0.1.17 has no native per-turn system-prompt API, this is a frontend overlay workaround implemented by a WebSocket frame bridge installed before T3 Code connects.

Prompts are stored only in this client's `localStorage` (`t3code:coding-modes:v2`). Edited prompts are never written into the repository or committed to git; the repository only contains generic default prompt templates.

### Closing the panel

You can close the panel in four ways: the `×` button in the panel header, clicking the sliders icon in T3's top bar again, pressing `Esc`, or clicking outside the panel. The panel starts below the top bar, so the header icon always stays accessible.

## Keyboard shortcuts

`Alt+1` … `Alt+9` select the corresponding mode from the active mode list (`Auto`, `Plan`, `Explorer`, `Code`, `Tester`, `Review`, `Fast`, `Orchestrator`, then custom modes in order). The shortcut is ignored while an IME composition is active (`isComposing`) and does not fire for `Ctrl`/`Cmd` combinations.

## Bridge diagnostics and debug helpers

The add-on keeps a small in-memory diagnostics object (`bridgeStats`) updated by the WebSocket/fetch bridge and its `catch` blocks:

- `wsInstalled`, `httpInstalled` — whether the WebSocket / `window.fetch` bridges were installed,
- `injected`, `strippedWs`, `strippedHttp` (alias `httpStripped`), `errors` — counters,
- `lastInjectedAt`, `lastStrippedAt` — timestamps (ms since epoch),
- `recentInjected` — the last 10 `{ time, mode, length }` entries (mode is the effective injected category),
- `failovers` — total failover count (selection fallback + runtime failover),
- `recentFailovers` — the last 10 `{ time, from, to, reason, category? }` entries.

The stable debug surface `window.__t3CodingModes` exposes (in addition to the existing config/model/mode/bridge-transform helpers):

- `getBridgeStats()` / `resetBridgeStats()` — read a deep copy of the stats (including `recentInjected` and `recentFailovers`) / reset counters and recent lists (install flags are kept),
- `modelAvailable(entry)` — whether a `{ label, meta }` entry is present in the cached picker model list (empty cache = unknown, returns true),
- `selectModelWithFallback(categoryId, opts)` — select the primary or the first available fallback model, rotating the chain on fallback,
- `detectRunFailure(frameString)` / `handleIncomingFrameForFailover(frameString)` — inspect a WS frame for a run/provider failure and trigger runtime failover (with 5 s cooldown and duplicate-run suppression),
- `failoverNextModel(categoryIdOrOpts?, reason?)` — manually perform the fallback rotation for the active or explicit category (returns `{ from, to, reason }` or null),
- `buildStepLimitLine(modeId)` — the step-limit prompt paragraph for a mode (or empty string),
- `previewInjection(text)` — returns the text exactly as it would be sent right now with the current mode (including Auto category detection),
- `modeForText(text)` — the effective mode/category that would be used for `text` in the current mode,
- `delegationModelLines()`, `dualModelEnabled(categoryId)`, `inferDelegateTarget(entry)`, `crossModelReviewOk()` — inspect the delegation mapping, whether parallel dual-model mode is effectively enabled for a category (requires `config.dualModels[categoryId] === true`, a primary model, and at least one fallback), single model inference, and the cross-model review check,
- `exportConfig()` / `importConfig(json)` — export the config as a JSON string, or import a JSON string/object. Import validates and sanitizes the input through the same logic as `loadConfig` (`sanitizeConfig`), applies it, saves it, rebuilds the panel, and returns `{ ok: true }` or `{ ok: false, error }` (invalid JSON or non-object input is rejected),
- `handleShortcutKeydown(event)` / `applyShortcutIndex(index)` — keyboard shortcut helpers,
- `defaultPromptForLocale(modeId, localeId)` / `getLocaleIds()` — inspect default prompts across all 11 locales.

## Language

The add-on UI and default prompts follow the language selected in T3 Code (`generaltranslation.locale` cookie / document `lang`). Supported T3 languages: `en`, `de`, `es`, `fr`, `ja`, `ko`, `pl`, `pt-BR`, `ru`, `sv`, `zh`. Switching the T3 language rebuilds the chip and panel within about 1 second (or immediately after the window reload).

Default model mapping (editable in the panel):

| Category | Default model |
| --- | --- |
| Plan / analysis | Gemini Hydrogen (Antigravity) |
| Explorer / read-only | DeepSeek V4.1 Flash 1214 (OpenCode Go) |
| Code / implementation | current composer model, in practice DeepSeek V4.1 Flash 1214 (OpenCode Go) |
| Tester / tests | DeepSeek V4.1 Flash 1214 (OpenCode Go) |
| Review / debug | Gemini Hydrogen (Antigravity) |
| Fast / simple | Claude Haiku 5.5 (OpenCode Go) |
| Orchestrator / subagents | Orchestrator (Neon) (Antigravity) |

Settings (mode, model mapping, fallback chains `fallbacks`, dual-model mode `dualModels`, step limits `stepLimits`, prompts, RO/MCP options, custom modes, hidden built-in modes, open/collapsed panel sections) are stored in `localStorage` (`t3code:coding-modes:v2`). The old `v1` key is migrated without stored prompts so default prompts can follow the T3 language.

## How Auto detection works

`Auto` classifies the message heuristically, with keywords in the T3 languages:

- orchestration/subagents/parallel work → `Orchestrator`,
- code exploration/reconnaissance → `Explorer`,
- writing or running tests → `Tester`,
- review/debug/security/performance → `Review`,
- planning/architecture/analysis → `Plan`,
- short simple changes (typo, README, rename, comment) → `Fast`,
- everything else → `Code`.

In Auto mode the model switches about 0.6 s after the message text changes. Switching happens in the background (hidden picker) and never steals focus from the message field — you can keep typing.

Auto mode also decides the **prompt** at send time: the outgoing user text is classified again and the detected category's effective prompt is injected into the hidden `<t3cm-mode-instructions>` block with `mode="<detected category>" data-selected-mode="auto"`. The generic `Auto` prompt (`prompts.auto`) is therefore not injected in Auto mode; edit the per-category prompts (Plan, Explorer, Code, Tester, Review, Fast, Orchestrator) to change what Auto sends.

## Structure

- `addon/coding-modes.js` — add-on logic (single browser IIFE, 11 locales).
- `addon/coding-modes.css` — chip, menu, and panel styles (using T3 theme variables).
- `docs/coding-modes.png` — screenshot of the add-on UI in T3 Code.
- `install.mjs` / `install.sh` — builds the `frontend/` folder from the installed T3 Code app and runs the self-test (also prints the T3 Code app version and `t3codeCommitHash` when available).
- `update.mjs` / `update.sh` / `VERSION` — safe auto-update for git checkouts (`--check`, `--apply`, `--install-timer`).
- `docs/PLUGIN_MIGRATION.md` — migration plan to the official T3 plugin API (F0–F4, risks, overlay surface to deprecate).
- `test/mode-prompt-bridge.test.mjs` — Node test suite for the prompt bridge, auto prompt selection, delegation target inference, stats, config import/export, shortcuts, and orchestrator prompt invariants.
- `test/update-script.test.mjs` — Node test suite for `update.mjs` (git check + fast-forward apply, dirty-tree refusal, untracked files, diverged abort, timer fallback).
- `.github/workflows/ci.yml` — CI on Node 22: `node --check addon/coding-modes.js`, `node --check install.mjs`, `node --check update.mjs`, `node test/mode-prompt-bridge.test.mjs`, `node test/update-script.test.mjs`.
- `frontend/` — generated locally, ignored by git.

## License

MIT

## OpenCode workflow alignment

The add-on mirrors the workflow from OpenCode's `vibe-orchestrator` (and the T3 workflow presets in `~/.t3/workflows`):

- **Orchestrator** is read-only, may use MCP, and follows the state machine: recon & plan → writer subagent → tester subagent → reviewer subagent → fix loop (max 3 iterations) → final report. Default prompts (shortened across all 11 locales to roughly 60% of the previous length) require delegating via T3 subagent tools (`orchestrator_capabilities` first, then `delegate_task` with role, `target.providerInstanceId/model` matching the panel's task-model mapping, `interactionMode: "plan"` for read-only roles such as reviewer/explorer, and `isolation: "shared"` unless a separate worktree is needed) so subagents run as visible child threads with visible reasoning; hidden CLI/MCP wrappers (e.g. `ask-agy`) or hidden internal subagents must not be used when T3 `delegate_task` is available. The panel's active task-model mapping is appended to the orchestrator prompt automatically and recomputed each turn, now with resolved provider/model ids (`<category> -> <label> (<providerInstanceId>/<model>)` or `(unmapped: <meta>)`). Every delegation must require MCP `code-review-graph` first; parallel work only on disjoint files; tests, git, dependency config, and migrations run sequentially.
- **Explorer** maps files, symbols, dependencies, tests, and risks read-only with MCP first.
- **Tester** writes and runs focused tests (happy path, edge cases, regressions) and reports the real command and pass/fail counts.
- **Review** is read-only, MCP-enabled, and reports a verdict plus blocking issues with `file:line` and suggested fixes.
- Roles have default model preferences matching the OpenCode/T3 presets above, and both RO and MCP remain editable per mode in the panel.

## Roadmap / Migration to official T3 plugin API

T3 Code's official plugin API is still in progress upstream (plugin kernel PR #40222 and host extensions #34534, the latter closed), and it is not available in T3 Code 0.1.17 yet. That is why this add-on is a **transitional frontend overlay**.

See [docs/PLUGIN_MIGRATION.md](docs/PLUGIN_MIGRATION.md) for the full migration plan: the overlay surface to deprecate, phases F0–F4 (core extraction, overlay resilience, orchestrator workflow, T3 plugin package, rollout/off), risks, and the first concrete steps.

- it is loaded through the supported **Custom Frontend** mechanism,
- it patches `window.WebSocket` and `window.fetch` before T3 Code connects so the mode prompt can be injected/stripped invisibly,
- it relies on DOM hooks of the bundled client (model picker trigger, composer editor, header toggle), which can change between T3 Code releases — the installer self-test and `T3CODE_STRICT=1` exist to catch such drift early.

Migration plan once the official plugin API lands:

1. Keep the current overlay as a fallback for T3 Code versions without plugin support.
2. Port mode selection, prompts, RO/MCP options, step limits, fallback chains, and task-model mapping to the official plugin kernel / host extension points (no `WebSocket`/`fetch` monkey-patching).
3. Replace hidden prompt injection with a native per-turn system-prompt/agent-instruction API (including a native hard step cap instead of the current prompt-enforced limit), and use native host commands for model switching and failover instead of automating the picker.
4. Keep `window.__t3CodingModes` helpers (config export/import, delegation inference, diagnostics) as a thin adapter over the plugin API so tests and user workflows survive the migration.
5. Remove the overlay-only bridge once the minimum supported T3 Code version ships the plugin API.
