# T3 Code — Coding Modes

A local add-on for T3 Code 0.1.18 (Custom Frontend) that adds:

- a **mode selector next to the model picker** in the composer: `Auto`, `Plan`, `Explorer`, `Code`, `Tester`, `Review`, `Fast`, `Orchestrator`,
- a **right-side panel** with per-task model selection (**Main model** plus an open-ended **Subagents** list where each subagent has a `main` or `failover` role), editable prompts, **RO / MCP** options per mode, and **add/remove task modes** (built-in or custom, e.g. a "Grumbler" mode that only complains),
- **Auto mode**, which detects the task type from the message (multilingual), switches to the model mapped to that category, and applies the **detected category's prompt** (instead of the generic Auto prompt) at send time,
- an **Orchestrator mode** that coordinates work through visible subagent child threads using the host application's built-in delegation mechanism; the panel's task-model mapping is appended to the orchestrator prompt automatically,
- **per-mode step limits** (1–999, prompt-enforced), **per-task failover** (selection failover + runtime failover on failed runs), and a **Subagents list per task category**: the category's Main model plus any `main`-role subagents are delegation targets (the Main model counts as a main target); when there are two or more main targets (the Main model plus main-role subagents) they run in parallel (e.g. dual review with Gemini Hydrogen + DeepSeek, then findings are compared), while a single main target is ordinary single-target delegation; `failover` subagents are used only on failures or unavailable models,
- prompt insertion/replacement in the message box, with automatic RO/MCP constraints appended.

> T3 Code's official plugin API (PR #40222) is not available in 0.1.18 yet, so this add-on works as a frontend overlay loaded through the supported **Custom Frontend** mechanism.

## Screenshot

![Coding Modes in T3 Code](docs/coding-modes.png)

The mode chip sits next to the model picker in the composer, while the right-side panel exposes Modes with keyboard shortcuts (Alt+1…), Models for tasks with a Main model picker and a Subagents list (main / failover roles), Access & MCP, the bridge status dot in the header, and the active mode description. Chat content, the workspace list, and sidebar threads are blurred in the screenshot.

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
- `--apply` (default) refuses to run when **tracked** files are modified (`git status --porcelain --untracked-files=no` non-empty) and prints how to commit/stash first; it never resets or merges. Untracked files (e.g. the generated `frontend/`) do not block the update. If the branch is behind, it runs `git pull --ff-only origin <branch>`; if it is ahead-only it reports that; if histories diverged it aborts with a message. After a successful update it rebuilds the frontend with `node install.mjs` (skip with `--no-rebuild`), logs to `~/.local/state/coding-modes-update.log` (best-effort), sends a desktop notification if `notify-send` is available, and reminds you to reload T3 Code (`Ctrl+R`) or re-trust the custom frontend.
- `--quiet` prints minimal output (useful for the timer). `--help` prints usage.
- `--install-timer` writes `~/.config/systemd/user/coding-modes-update.service` (`ExecStart=/usr/bin/env node <repo>/update.mjs --apply --quiet`, with `<repo>` resolved from `update.mjs` itself rather than the current working directory) and `coding-modes-update.timer` (`OnCalendar=daily`, `Persistent=true`), runs `systemctl --user daemon-reload` and `enable --now`; if `systemctl` is unavailable it prints a ready-to-paste cron line (`0 9 * * * ...`) and exits 0. `--uninstall-timer` disables and removes both units. `update.sh` changes to its own directory before invoking `node ./update.mjs`, so it targets this checkout from any cwd.
- Inside the panel, **Bridge & diagnostics → Updates** shows the current embedded `ADDON_VERSION` (matched by the repo `VERSION` file) and a **Check for updates** button. It fetches `https://raw.githubusercontent.com/gr8man/t3code-coding-modes/main/VERSION` with a 5-second `AbortController` timeout (skips when offline), compares versions, and reports either *up to date* or *update available: X — run ./update.sh in the repo*. It never runs `git` from the browser.
- CI runs `node --check update.mjs` and `node test/update-script.test.mjs` (alongside `node --check addon/coding-modes.js`, `node --check install.mjs`, and `node test/mode-prompt-bridge.test.mjs`) to validate the updater.

## Right-side panel

The panel is organized into collapsible sections; the open/closed state of each section is remembered in the saved config (`config.ui.sections`). **Modes**, **Models for tasks**, **Prompt**, and **Settings** are expanded by default; **Delegation & review**, **Access & MCP**, and **Bridge & diagnostics** start collapsed. **Settings** sits between **Prompt** and **Bridge & diagnostics** and its open/closed state is saved under `config.ui.sections.settings` (open by default). The header shows a small bridge status dot — green when both the WebSocket and HTTP bridges are installed, amber when only one is active, red when neither is or when bridge errors have been recorded (`stats.errors > 0`) — with a localized status tooltip.

- **Mode** — Auto / Plan / Code / Review / Fast / Orchestrator. Each mode button shows its label plus an `Alt+N` shortcut badge (`Alt+1` … `Alt+9`, matching the global keyboard shortcuts; the badge also appears as a tooltip). The active mode is highlighted with a ring/shadow, the description is available as a tooltip, and the hint below the grid shows either the auto-detected category and its mapped model or the active mode's description.
- **Models for tasks** — one card per task category (Plan/analysis, Code/implementation, Review/debug, Fast/simple, Orchestrator/subagents, plus any custom modes you add). Each card has a header with the category label, a status dot (`ok` / `loading` / error when unassigned or missing from the picker list), count badges (`N main` for the configured `main`-role subagents, shown when at least one is present and accented while parallel main delegation is active, and `N failover` in muted warning color when present), and a provider badge inferred from `inferDelegateTarget()` (e.g. `antigravity`, `opencode`, or `unmapped` in warning style when unresolved). When at least two main targets exist (the Main model plus `main`-role subagents count as main targets), the card is highlighted for parallel main delegation. Inside each card:
  - **Main model** — the model used for direct chat and always the first main delegation target (it counts as a main target alongside any `main`-role subagents; without one it is the sole delegation target). Click it to open T3's model picker (with search and providers); the choice is saved for that category without changing the current composer model unless the category is active. Shows the full model name (wraps instead of truncating), the provider badge, the resolved target id (e.g. `antigravity/gemini-4-hydrogen`) in small monospace, and the trash button. Picking a new main model removes any subagent entry equal to it from that category's subagent list.
  - **Subagents** — an open-ended list (max 8 entries) with a header count and `+ Add subagent`; each row has a model picker button showing the full label, provider badge and target id, a `main` / `failover` role segmented control (`role="radiogroup"` with accents: `main` accent, `failover` warning), move up/down arrow buttons (disabled at the edges), and a remove `×` button. New entries default to the `main` role. Role hints: *main* entries are delegation targets — the Main model plus `main` entries are main targets; a single main target is an ordinary single-target delegation, while two or more main targets (for example the Main model plus one `main` entry) run in parallel on delegation; *failover* entries are used only when a model fails or is unavailable. Entries are deduplicated by label + normalized meta (case-insensitive; `·` separators normalized, so `A·B` and `A · B` are the same entry) and cannot duplicate the main model; adding a duplicate shows an inline message; trying to add a ninth entry shows a single inline limit message. The role segmented control uses roving tabindex: only the checked radio is tabbable, and `ArrowLeft`/`ArrowRight`/`Home`/`End` switch the role and move focus. When the list is empty a muted hint says that the main model is used for delegation.
  - `Refresh` fetches the current model list from the picker. When the picker list is empty, the section shows a two-step hint (open the model picker in the composer, then come back and assign models) with a **Detect again** button. When both Review/debug and Code are configured and resolve to the *same* provider, a compact inline alert appears next to the Review/Code rows recommending cross-model review.
  - `+ Add mode` opens a small form with **Name**, **Description**, and **Default prompt**. After adding, the mode appears in the mode selector (chip menu), the modes grid, the models list, Access & MCP, and the prompt selector. Example: name `Grumbler`, description `Only complains`, prompt `Complain about everything; do not do any work besides complaining.` Then pick a model for it and optionally enable RO / MCP.
  - The trash icon next to a mode deletes it (custom modes are removed; built-in modes are hidden). Deleting the currently active mode switches back to `Auto`. Mapping, subagents list, prompt overrides, and RO/MCP options for the deleted mode are removed as well.
- **Delegation & review** — (collapsed by default, between Models and Access & MCP) lists the task-model delegation mapping per category: a Main model row plus the configured Subagents grouped with `main` / `failover` role pills. Categories with two or more main targets (the Main model plus `main`-role subagents, parallel delegation) are highlighted and carry an `N main` badge counting those main targets; a category with a single main target renders as an ordinary single-target row without the parallel styling or badge. A category that has only `failover` subagents and no Main model is not emitted in the delegation mapping; its row is marked as a warning and shows `Requires a Main model`. It also shows a cross-model review status badge (`crossModelReviewOk()`) and notes that the Orchestrator prompt appends this mapping automatically. Its open/closed state is saved under `config.ui.sections.delegation`.
- **Access & MCP** — (collapsed by default, kept discoverable) for each mode in a compact 4-column grid (`Mode` / `RO` / `MCP` / `Step limit`):
  - `RO` — read-only mode (enabled by default for `Plan`, `Explorer`, `Review`, `Orchestrator`),
  - `MCP` — `Inherit` / `On` / `Off` (defaults to `On` for `Plan`, `Explorer`, `Review`, `Orchestrator`, `Inherit` for the rest),
  - `Step limit` — compact numeric input (1–999, placeholder `∞` = no limit). Values are validated on input; invalid input is marked and shows a localized error instead of being stored. The limit is appended to the effective prompt as a final paragraph; see [Step limits, failover, and subagents](#step-limits-failover-and-subagents).
  - **Leaf-subagent lock toggle** — a global toggle switch below the per-mode grid (`role="switch"`, saved as `config.lockSubagents`, default ON; exported and imported with the rest of the config). It applies to prompts injected in Orchestrator mode: when enabled, every Orchestrator turn is guarded by a prompt-enforced leaf-subagent lock: the runtime host-delegation directive gains a final mandatory rule requiring the coordinator to open every delegated task brief with a fixed leaf-subagent paragraph that forbids nested delegation, child threads, thread messaging, scheduled tasks, and workflows, and to refuse a child that asks to spawn further subagents. Disabling the toggle omits that extra rule entirely while keeping the rest of the directive. Limitation: T3 Code 0.1.18 has no hard per-child tool deny from the frontend overlay, so this guard is enforced by the prompt only; a hard block requires the official plugin/API (see roadmap).
  - A note clarifies that RO is enforced only by the prompt (not by T3 itself), and the RO/MCP/step-limit controls carry explanatory tooltips.
  - RO/MCP constraints are automatically appended to the prompt on insert/replace. For `Orchestrator` with RO enabled, the prompt additionally instructs delegating every subagent in read-only mode. The orchestrator prompt also appends the panel's current task-model mapping on every turn in the form `<category> -> <label> (<provider>/<model>)`, listing the Main model first and then every `main`-role subagent joined with ` + ` (deduplicated by model entry), a `[main: run all]` marker when there are two or more main targets, and a failover suffix when configured; models whose provider/model cannot be inferred yet show `(unmapped: <meta>)`, and shortcut noise such as `Ctrl+1` and duplicated provider names are stripped from that line. When any active category has at least two main targets, the orchestrator prompt additionally appends a mandatory parallel-delegation instruction (see [Subagents, roles, and parallel delegation](#subagents-roles-and-parallel-delegation)).
  - The stored model entries remain `{ label, meta }`, so existing settings keep working; optional `providerInstanceId` / `model` fields are accepted from stored or imported config for manual overrides and take precedence when both are present.
  - **Cross-model note:** the panel exposes `crossModelReviewOk()`, which is true only when both the Review and Code models resolve to known targets on *different* providers (e.g. Review on Antigravity + Code on OpenCode). Keeping review on a different provider from implementation is recommended so review is not self-approval by the same model family; if both resolve to Antigravity, the check reports false and the warning banner is shown.
- **Prompt** — per-mode prompt selection, text editing, `Insert into message`, `Replace message`, `Restore default`, and `Copy effective prompt`. Default prompts are fallbacks only — your edits are stored as overrides.
  - A live counter below the textarea shows characters and an estimated token count (`chars / 4`, rounded up) and updates as you type.
  - A read-only **Effective prompt** block shows `getEffectivePrompt(config.promptFor)` including RO/MCP constraints, the configured step limit, the delegation mapping for Orchestrator, the parallel-delegation note when applicable, and the runtime host-delegation directive for Orchestrator; it updates on prompt edits, RO/MCP/step-limit changes, subagent changes, mode/prompt switches, and reset.
  - A **Diff vs default** toggle compares the configured prompt with the default for that mode and renders a text-only `pre` diff (`-` default lines, `+` current lines) without injecting user text as HTML.
  - A **Preview injected block** toggle shows `previewInjection("...")` in a scrollable monospace block for the currently active mode.
- **Settings** — (expanded by default, between **Prompt** and **Bridge & diagnostics**, saved under `config.ui.sections.settings`) dedicated import/export controls for all add-on settings. A hint explains what the file contains, and a compact summary line counts active modes, custom modes, subagents, prompt overrides, and step limits; the summary counts refresh immediately on prompt, step-limit, option, subagent, and lock edits. Two prominent buttons: **Export settings** (`data-t3cm-settings-export`) downloads `t3code-coding-modes-settings.json` containing the full `exportConfig()` JSON (`application/json`, no UTF-8 BOM), and **Import settings** (`data-t3cm-settings-import`) opens a hidden JSON file input (`data-t3cm-settings-import-input`, `accept="application/json,.json"`). Import strips a leading UTF-8 BOM, validates the payload with `importConfig()` / `sanitizeConfig()` (invalid JSON or non-object input is rejected), applies and saves the settings, and rebuilds the panel. All settings round-trip: mode, model mapping, Main model and Subagents roles, step limits, prompt overrides, RO/MCP options, custom and hidden modes, `lockSubagents`, and panel section state. No secrets are stored by the add-on, so the exported file contains configuration only. A status line (`data-t3cm-settings-status`, `role="status"`, `aria-live="polite"`) sits outside the collapsible Settings body, so it stays visible when Settings is collapsed (including an imported `config.ui.sections.settings = false`); it stays in the DOM with its empty state hidden by CSS. The status message is stored as a localization key and re-localizes on language change, showing success (`Settings imported.`) or an import error (`Import failed: {error}`); a failed download shows an export error instead of throwing and cleans up by revoking the blob URL and removing the anchor.
- **Bridge & diagnostics** — (collapsed by default) status pills for the WebSocket and HTTP prompt bridges (`OK` / `off`), counters (injected, stripped WS, stripped HTTP, prompt edits, errors), last injected/stripped time (localized short time), and the last 5 recent injections (`time · mode · length`). A **Failovers** row shows the total failover count and the last 5 failovers (`time · from → to · reason`; `No failovers recorded yet.` when empty). Buttons: **Test injection (dry-run)** shows `previewInjection("hello")` without sending anything and **Reset counters** resets `bridgeStats` (including failover counters). The **Updates** row shows the embedded `ADDON_VERSION` and a **Check for updates** button that compares it with the repo `VERSION` file (5 s timeout, offline-safe; never runs `git`).

### Step limits, failover, and subagents

- **Per-mode step limit** — stored in `config.stepLimits` as `{ "<modeId>": <integer 1..999> }` (keys limited to active mode ids, including `auto` and custom modes). The limit is **prompt-enforced only**: it appends a final paragraph telling the model the maximum number of steps and to stop and summarize completed and remaining work when the limit is reached. Empty input removes the key and means no limit. T3 Code 0.1.18's renderer cannot hard-cap provider steps at the protocol level; a native step cap depends on the official plugin API (see roadmap). In Auto mode the limit configured on the detected category is the one injected at send time.
- **Subagents** — stored in `config.subagents` as `{ "<categoryId>": [{ label, meta, role }] }` for active task categories (excluding `auto`). Each entry has a `label` (trimmed, max 120 chars), `meta` (string, trimmed, max 120 chars; non-string becomes an empty string) and a `role` (`main` or `failover`; missing or invalid roles normalize to `main` for migration friendliness). Sanitization on load/import keeps at most 8 entries per category, drops invalid entries, and deduplicates by label + normalized meta case-insensitively (first entry wins) using one shared key for dedupe and conflict checks. Explicit `subagents` entries equal to the category's Main model are filtered out on load/import, so a subagent and the Main model never hold the same entry. Empty arrays are omitted from the saved/exported config and `deleteMode()` removes the category key. Helpers: `subagentEntriesFor(categoryId)` returns the sanitized list, `mainSubagents(categoryId)` and `failoverSubagents(categoryId)` filter by role, `mainTargets(categoryId)` returns the unique main delegation targets (the Main model when valid, followed by `main`-role subagents, deduplicated by cleaned label (marker and shortcut noise stripped) + normalized meta via `mainTargetKey`), `subagentsEnabled(categoryId)` reports whether any entry exists, and `runAllMainEnabled(categoryId)` is true when at least two main targets are configured (parallel main delegation active).
  - **Roles** — the Main model plus every `main` subagent are active delegation targets (main targets): a single main target produces an ordinary single-target delegation line without the parallel marker, while two or more main targets are listed together so the Orchestrator runs a separate delegation per main target for that category (for example, dual review with the Main model Gemini Hydrogen plus a `main` subagent DeepSeek, or a review by three models, compared side by side). `failover` subagents are used only when a model fails or is unavailable: they feed composer selection failover and runtime failover, and the Orchestrator prompt lists them as retry targets for failed delegations. Failover subagents require a Main model assigned to the category for composer selection and runtime failover; without one they are inactive and the panel shows a warning row. In delegation lines they are listed as retry targets when the category already has main targets, skipping any failover entry equal to a main target (the stored subagent list is left unchanged). Adding a subagent defaults to the `main` role; each row has a `main` / `failover` segmented control (keyboard accessible radiogroup), move up/down arrows, and a remove button.
- **Per-task failover** — the failover chain is the subset of `config.subagents` entries with `role: "failover"` for each category (max 8 subagent entries in total per category, deduplicated, sanitized on load/import, empty arrays omitted). Export/import round-trips `stepLimits` and `subagents`; importing a config without them yields `{}` and invalid values are dropped. Legacy config shapes are migrated on load/import: `secondModels[id]` becomes a `main` subagent, `fallbacks[id]` entries become `failover` subagents, and legacy `dualModels[id] === true` promotes the first valid fallback to a `main` subagent with the remaining fallbacks kept as `failover`. The legacy `secondModels`, `fallbacks`, and `dualModels` keys are not present in the sanitized or exported config.
  - **Selection failover** — `selectModelWithFallback(categoryId, opts)` builds the chain `[main model, ...failover-role subagents]` (`main`-role subagents are never used for composer selection), skips entries not present in the cached picker list (`modelAvailable`), and tries each available model in order. If a failover subagent is selected, it becomes the main model, the failed/skipped entries and remaining failover entries stay in the failover list, and `main`-role subagents keep their original order and positions (failover entries are replaced in place in their existing slots; extra slots collapse and new ones append at the end). The chip flashes `Switched to failover model: …` and a failover entry with reason `selection-fallback` is recorded. Mode switches (`applyMode`), Auto category switches, startup application, and active-model refreshes after picking use this path. When the model cache is empty, availability is treated as unknown and the main model is tried first.
  - **Runtime failover** — incoming WebSocket frames are inspected (after prompt-block stripping) for run failures: `status === "failed"` with `modelSelection` or a run/turn id (or a run/turn type), `type === "error"` with an explicit failure object, `provider_error` with an explicit failure object or failed status, or an explicit failure object with `class`/`message` fields. Cancelled/interrupted statuses prune the whole subtree, and routine non-run error frames are not treated as failures. When the active category has a main model plus at least one `failover`-role subagent and the current composer model matches the main model (label and, when available, metadata), the first failover subagent becomes the main model and the old main model is rotated to the end of the failover list (`main`-role subagents keep their original order and positions; failover entries are replaced in place in their existing slots); a failover entry is recorded (reason from the failure class/type/status; message/class/reason are sanitized — Bearer/authorization and token/password/secret values masked — and bounded to 160/120/120 chars). There is a **5-second cooldown** between runtime failovers and duplicate failures for the same `runId` are suppressed. **The failed turn is not re-sent automatically** — the next turn you send uses the newly selected model; resend manually if needed. In headless contexts without the composer trigger, the current model check falls back to `lastAppliedModelKey` (null matches).

### Subagents, roles, and parallel delegation

- **Delegation mapping output** — `delegationModelLines()` formats each category as:
  - main targets: the Main model first (when valid), followed by every `main` subagent in order, deduplicated by cleaned label (marker and shortcut noise stripped) + normalized meta; the literal `[main: run all]` marker is stripped from model labels before formatting and target ids are derived from the cleaned label, so imported labels cannot spoof the marker,
  - exactly one main target (for example the Main model alone, or a single `main` subagent when the Main model is missing): `<category> -> <target> (<target id>)` — ordinary single-target delegation without the parallel marker,
  - two or more main targets (for example the Main model plus one `main` subagent, or two or more `main` subagents): `<category> -> <m1> (<t1>) + <m2> (<t2>)` followed by the parallel marker `[main: run all]`,
  - with failover entries: `; failover: <f1> (<t1>), <f2> (<t2>)` appended, skipping entries equal to any main target,
  - with both: main targets and marker first, then `; failover: …`.
  Unresolved targets render consistently as `(unmapped: <meta or unknown>)`. Example: `Review / debug -> Gemini Hydrogen (antigravity/gemini-4-hydrogen) + DeepSeek V4.1 Flash 1214 (opencode/opencode-go/deepseek-v4.1-flash) [main: run all]`.
- **Orchestrator prompt** — when at least one active category has two or more main targets, `getEffectivePrompt("orchestrator")` appends a localized imperative paragraph (English fallback, Polish translation) that names the `[main: run all]` tag and makes parallel execution explicit: for each line carrying the marker, launch a separate visible child delegation for every listed model at the same time in the same turn (one visible child thread per model), with an explicit count clause (a line listing N models requires N separate delegations in the same parallel batch, e.g. 3 models → 3 concurrent child threads); never picking just one, never waiting for the first result, and never running the listed main targets one after another; wait for all of them, compare findings (agreements, disagreements, `file:line`), present one synthesized verdict stating which model found what, and retry a failed delegation with the next listed failover model when available (noting the failure). Lines without the marker are ordinary single-target delegation. The EN and PL mapping headers describe the marker wording (`[main: run all]`), while the other 9 locales keep their previous header and receive the EN `mainParallelNote` fallback.
- **Runtime host-delegation directive** — `getEffectivePrompt("orchestrator")` always appends a runtime-only host-delegation directive (EN, with PL localization and EN fallback for other locales) after the mapping and parallel note, for single-target and multi-target delegations alike. It forces the host's explicit-target subagent delegation for every child — including children that target the same provider as the current session model, where the mode instruction overrides the host's default preference for provider-native delegation tools — passing the mapped provider and model explicitly so cross-provider models run on the correct provider/model and provider-native single-provider subagents are never used; it checks mapped providers against the host's reported capabilities, treats unmapped targets as unresolved unless resolved from capabilities, for two or more main targets it requires separate calls for all targets in the same parallel batch, and it retries with the next listed failover target only when a delegation fails or its model is unavailable. Default prompts, example prompts, and this documentation stay generic and do not embed the directive text; the directive is composed at runtime for Orchestrator only.
- **Scope** — subagents are an orchestration/delegation feature, and `failover`-role subagents also drive composer selection and runtime failover. Non-Orchestrator modes and direct messages keep their existing single-model execution behavior; the delegation mapping and parallel note are not injected for them. The panel's **Delegation & review** section highlights categories with two or more main targets (parallel delegation) and shows an `N main` badge counting those main targets only for them, with `main` / `failover` role pills; the category card header shows an `N main` badge for the configured `main`-role subagents (seeded subagents) and highlights the card when parallel main delegation is active.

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

Because T3 Code 0.1.18 has no native per-turn system-prompt API, this is a frontend overlay workaround implemented by a WebSocket frame bridge installed before T3 Code connects.

Prompts are stored only in this client's `localStorage` (`t3code:coding-modes:v2`). Edited prompts are never written into the repository or committed to git; the repository only contains generic default prompt templates.

### Agent-requested prompt edits

- **Explicit user instruction only** — an agent may update the saved prompt of its own mode or of another mode only when the user explicitly requests that change in the current message. Self-initiated edits are forbidden by the runtime protocol; the add-on cannot classify user intent on its own, so the rule is prompt-enforced and the agent emits an edit block only when asked.
- **Runtime-only protocol directive** — every effective prompt includes a localized prompt-editing protocol directive (EN, with PL localization and EN fallback for other locales) placed after the orchestrator host-delegation section and before the step-limit paragraph. Default prompts, example prompts, UI messages (`MESSAGES`), and this documentation remain generic and do not embed the protocol text.
- **Interception and validation** — on incoming WebSocket frames the add-on intercepts marked prompt-edit blocks, validates the target mode id against active modes (including `auto` and custom modes), the action (`append` / `prepend` / `replace` / `reset`), and the payload size (up to 20 000 characters). Valid edits update saved prompt overrides and the block is stripped from the chat so only the agent's short confirmation remains; malformed or out-of-range blocks are stripped too. When a JSON text field contains an inner closing marker, the extractor retries up to 8 subsequent closing markers and consumes the first one whose payload parses as a JSON object, so the block still hides cleanly; the runtime directive instructs the agent to never place the literal open or close markers inside the `text` field. `append` / `prepend` / `replace` require non-empty text after trimming (empty or whitespace-only text is rejected as an error and creates no override); `reset` ignores text.
- **Idempotency** — each edit carries a unique id. Applied ids are stored in a capped `localStorage` list (last 200) so replays, history loads, or streaming duplicates never re-apply the same edit.
- **Message-role safety** — blocks inside user-role messages are left untouched, so a user quoting a block sees the original text. Assistant/provider text blocks are applied and stripped. Tool, function, system, developer, reasoning/thinking, snapshot, bounded, history/replay, child-thread and subagent contexts are forced neutral and only stripped: their own markers block apply, their context is never inherited from an assistant parent, and known collections (`messages`, `items`, `toolCalls`, `toolResults`, `reasoning`, `history`, and similar) reset inheritance so each child resolves its own role or type. HTTP history responses strip prompt-edit markers without applying edits, and nested/unknown contexts are stripped only.
- **Reset and defaults** — `reset` restores the default prompt by deleting the override; any edit whose resulting text equals the default prompt also deletes the override, so overrides remain minimal. Overrides live only in `localStorage` and are included in settings export/import.
- **Panel refresh** — after an edit is applied, the panel refreshes the prompt textarea, effective prompt, preview, and diff; active-mode prompt changes take effect on the next injected turn.
- **Strip whitespace** — removing a block touches only the splice boundaries: blank lines directly before and after the removed block collapse so the surrounding confirmation text keeps its original indentation and line breaks; unrelated newlines elsewhere in the message are preserved. The panel's Bridge & diagnostics grid includes a `Prompt edits` counter (`promptEdits`).

### Closing the panel

You can close the panel in four ways: the `×` button in the panel header, clicking the sliders icon in T3's top bar again, pressing `Esc`, or clicking outside the panel. The panel starts below the top bar, so the header icon always stays accessible.

## Keyboard shortcuts

`Alt+1` … `Alt+9` select the corresponding mode from the active mode list (`Auto`, `Plan`, `Explorer`, `Code`, `Tester`, `Review`, `Fast`, `Orchestrator`, then custom modes in order). The shortcut is ignored while an IME composition is active (`isComposing`) and does not fire for `Ctrl`/`Cmd` combinations.

## Bridge diagnostics and debug helpers

The add-on keeps a small in-memory diagnostics object (`bridgeStats`) updated by the WebSocket/fetch bridge and its `catch` blocks:

- `wsInstalled`, `httpInstalled` — whether the WebSocket / `window.fetch` bridges were installed,
- `injected`, `strippedWs`, `strippedHttp` (alias `httpStripped`), `promptEdits`, `errors` — counters,
- `lastInjectedAt`, `lastStrippedAt` — timestamps (ms since epoch),
- `recentInjected` — the last 10 `{ time, mode, length }` entries (mode is the effective injected category),
- `failovers` — total failover count (selection fallback + runtime failover),
- `recentFailovers` — the last 10 `{ time, from, to, reason, category? }` entries.

The stable debug surface `window.__t3CodingModes` exposes (in addition to the existing config/model/mode/bridge-transform helpers):

- `getBridgeStats()` / `resetBridgeStats()` — read a deep copy of the stats (including `recentInjected` and `recentFailovers`) / reset counters and recent lists (install flags are kept),
- `modelAvailable(entry)` — whether a `{ label, meta }` entry is present in the cached picker model list (empty cache = unknown, returns true),
- `selectModelWithFallback(categoryId, opts)` — select the main model or the first available failover-role subagent, rotating the failover list on fallback,
- `detectRunFailure(frameString)` / `handleIncomingFrameForFailover(frameString)` — inspect a WS frame for a run/provider failure and trigger runtime failover (with 5 s cooldown and duplicate-run suppression),
- `extractPromptEditBlocks(text)` / `applyPromptEditBlocks(text)` / `promptEditDirective()` — extract raw prompt-edit block payloads, apply valid blocks to saved prompt overrides (idempotent; returns `{ applied, skipped, errors }`), and read the localized runtime prompt-editing protocol directive,
- `failoverNextModel(categoryIdOrOpts?, reason?)` — manually perform the failover rotation for the active or explicit category (returns `{ from, to, reason }` or null),
- `buildStepLimitLine(modeId)` — the step-limit prompt paragraph for a mode (or empty string),
- `previewInjection(text)` — returns the text exactly as it would be sent right now with the current mode (including Auto category detection),
- `modeForText(text)` — the effective mode/category that would be used for `text` in the current mode,
- `delegationModelLines()`, `subagentEntriesFor(categoryId)`, `mainSubagents(categoryId)`, `mainTargets(categoryId)`, `failoverSubagents(categoryId)`, `subagentsEnabled(categoryId)`, `runAllMainEnabled(categoryId)`, `fallbackListFor(categoryId)`, `inferDelegateTarget(entry)`, `crossModelReviewOk()` — inspect the delegation mapping, the sanitized subagent list, its `main` / `failover` role subsets, the unique main delegation targets (Main model first, then `main` subagents), whether any subagent exists, whether parallel main delegation is enabled for a category (two or more main targets), the failover selection chain, single model inference, and the cross-model review check,
- `exportConfig()` / `importConfig(json)` — export the config as a JSON string, or import a JSON string/object. String input strips a leading UTF-8 BOM before `JSON.parse`. Import validates and sanitizes the input through the same logic as `loadConfig` (`sanitizeConfig`), applies it, saves it, rebuilds the panel, and returns `{ ok: true }` or `{ ok: false, error }` (invalid JSON or non-object input is rejected),
- `handleShortcutKeydown(event)` / `applyShortcutIndex(index)` — keyboard shortcut helpers,
- `defaultPromptForLocale(modeId, localeId)` / `getLocaleIds()` — inspect default prompt templates across all 11 locales.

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

Settings (mode, model mapping, subagent lists `subagents`, step limits `stepLimits`, prompts, RO/MCP options, custom modes, hidden built-in modes, open/collapsed panel sections including the `settings` section key) are stored in `localStorage` (`t3code:coding-modes:v2`). Legacy `secondModels` / `fallbacks` / `dualModels` configs are migrated into `subagents` on load. The old `v1` key is migrated without stored prompts so default prompts can follow the T3 language.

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

## Mode roles

- **Plan** — read-only analysis and step-by-step planning before implementation.
- **Explorer** — read-only code reconnaissance: maps files, symbols, dependencies, tests, and risks, and reports concise findings with locations.
- **Code** — implementation and refactoring following project conventions, with tests and verification.
- **Tester** — writes and runs focused tests (happy path, edge cases, regressions) and reports the real command and pass/fail counts.
- **Review** — read-only review with a verdict plus blocking issues with locations and suggested fixes; read-only roles report findings rather than changing files.
- **Fast** — quick, simple changes and short answers.
- **Orchestrator** — coordinates work through the host application's built-in subagent delegation so subagents run as visible child threads (planning, implementation, focused tests, independent review, and a final report). The panel's task-model mapping, the parallel-delegation instruction (when two or more main targets are configured), and the runtime host-delegation directive (host subagent tool forced for every child, including same-provider delegations, overriding the native preference; explicit provider/model targets; multi-main targets in the same parallel batch) are appended automatically on every turn.
- Roles have default model preferences matching the table above, and both RO and MCP remain editable per mode in the panel.

## Roadmap / Migration to official T3 plugin API

T3 Code's official plugin API is still in progress upstream (plugin kernel PR #40222 and host extensions #34534, the latter closed), and it is not available in T3 Code 0.1.18 yet. That is why this add-on is a **transitional frontend overlay**.

See [docs/PLUGIN_MIGRATION.md](docs/PLUGIN_MIGRATION.md) for the full migration plan: the overlay surface to deprecate, phases F0–F4 (core extraction, overlay resilience, orchestrator workflow, T3 plugin package, rollout/off), risks, and the first concrete steps.

- it is loaded through the supported **Custom Frontend** mechanism,
- it patches `window.WebSocket` and `window.fetch` before T3 Code connects so the mode prompt can be injected/stripped invisibly,
- it relies on DOM hooks of the bundled client (model picker trigger, composer editor, header toggle), which can change between T3 Code releases — the installer self-test and `T3CODE_STRICT=1` exist to catch such drift early.

Migration plan once the official plugin API lands:

1. Keep the current overlay as a fallback for T3 Code versions without plugin support.
2. Port mode selection, prompts, RO/MCP options, step limits, failover, subagents, and task-model mapping to the official plugin kernel / host extension points (no `WebSocket`/`fetch` monkey-patching).
3. Replace hidden prompt injection with a native per-turn system-prompt/agent-instruction API (including a native hard step cap and a native hard per-child subagent block instead of the current prompt-enforced limits), and use native host commands for model switching and failover instead of automating the picker.
4. Keep `window.__t3CodingModes` helpers (config export/import, delegation inference, diagnostics) as a thin adapter over the plugin API so tests and user workflows survive the migration.
5. Remove the overlay-only bridge once the minimum supported T3 Code version ships the plugin API.
