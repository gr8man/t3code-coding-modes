# T3 Code — Coding Modes

A local add-on for T3 Code 0.1.17 (Custom Frontend) that adds:

- a **mode selector next to the model picker** in the composer: `Auto`, `Plan`, `Explorer`, `Code`, `Tester`, `Review`, `Fast`, `Orchestrator` (matching the OpenCode vibe-orchestrator roles),
- a **right-side panel** with per-task model selection, editable prompts, **RO / MCP** options per mode, and **add/remove task modes** (built-in or custom, e.g. a "Grumbler" mode that only complains),
- **Auto mode**, which detects the task type from the message (multilingual) and switches to the model mapped to that category,
- an **Orchestrator mode** implementing the OpenCode workflow: recon/plan with MCP `code-review-graph` → delegate implementation to a writer subagent → delegate tests to a tester subagent → independent review by a reviewer subagent → fix loop (max 3 iterations) → final report. All delegation uses T3 subagent tools (`orchestrator_capabilities` → `delegate_task`) so each subagent runs as a visible child thread with visible reasoning, and the panel's task-model mapping is appended to the orchestrator prompt automatically,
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

Then in T3 Code:

1. `View → Use Custom Frontend…` (on Linux, tap `Alt` first to show the menu).
2. Paste the path printed by `install.sh` (usually `<repo>/frontend`).
3. `Trust and Use` — the window reloads.

To undo: `View → Restore Bundled Frontend`.

After updating T3 Code, run again:

```bash
./install.sh
```

## Right-side panel

- **Mode** — Auto / Plan / Code / Review / Fast / Orchestrator.
- **Models for tasks** — model for: Plan/analysis, Code/implementation, Review/debug, Fast/simple, Orchestrator/subagents, plus any custom modes you add. Clicking a model opens T3's model picker (with search and providers); the choice is saved for that category without changing the current composer model unless the category is active. `Refresh` fetches the current model list from the picker.
  - `+ Add mode` opens a small form with **Name**, **Description**, and **Default prompt**. After adding, the mode appears in the mode selector (chip menu), the modes grid, the models list, Access & MCP, and the prompt selector. Example: name `Grumbler`, description `Only complains`, prompt `Complain about everything; do not do any work besides complaining.` Then pick a model for it and optionally enable RO / MCP.
  - The trash icon next to a mode deletes it (custom modes are removed; built-in modes are hidden). Deleting the currently active mode switches back to `Auto`. Mapping, prompt overrides, and RO/MCP options for the deleted mode are removed as well.
- **Access & MCP** — for each mode:
  - `RO` — read-only mode (enabled by default for `Plan`, `Explorer`, `Review`, `Orchestrator`),
  - `MCP` — `Inherit` / `On` / `Off` (defaults to `On` for `Plan`, `Explorer`, `Review`, `Orchestrator`, `Inherit` for the rest).
  - RO/MCP constraints are automatically appended to the prompt on insert/replace. For `Orchestrator` with RO enabled, the prompt additionally instructs delegating every subagent in read-only mode (`T3 interactionMode: "plan"`). Reviewers and explorers likewise get `interactionMode: "plan"` (read-only roles); the orchestrator prompt also appends the panel's current task-model mapping (`<category> -> <model> (<meta>)`) on every turn.
- **Prompt** — per-mode prompt selection, text editing, `Insert into message`, `Replace message`, `Restore default`. Default prompts are fallbacks only — your edits are stored as overrides.

### Mode prompt as a system prompt

The prompt configured for a mode (including automatic RO/MCP constraints) is added automatically as a system-level instruction on every turn, without being visible to you:

- on every outgoing turn RPC frame (`orchestration.dispatchCommand` carrying a `message.dispatch` / `queued-run.edit` command, and `orchestration.launchThread` carrying `initialMessage.text`), the add-on prepends a tagged instruction block (`<t3cm-mode-instructions mode="…">…</t3cm-mode-instructions>`) containing the active mode's effective prompt (with RO/MCP constraints) as the first element of the user message text, separated by a blank line,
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

Settings (mode, model mapping, prompts, RO/MCP options, custom modes, hidden built-in modes) are stored in `localStorage` (`t3code:coding-modes:v2`). The old `v1` key is migrated without stored prompts so default prompts can follow the T3 language.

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

## Structure

- `addon/coding-modes.js` — add-on logic.
- `addon/coding-modes.css` — chip, menu, and panel styles (using T3 theme variables).
- `docs/coding-modes.png` — screenshot of the add-on UI in T3 Code.
- `install.mjs` / `install.sh` — builds the `frontend/` folder from the installed T3 Code app.
- `frontend/` — generated locally, ignored by git.

## License

MIT

## OpenCode workflow alignment

The add-on mirrors the workflow from OpenCode's `vibe-orchestrator` (and the T3 workflow presets in `~/.t3/workflows`):

- **Orchestrator** is read-only, may use MCP, and follows the state machine: recon & plan → writer subagent → tester subagent → reviewer subagent → fix loop (max 3 iterations) → final report. Default prompts require delegating via T3 subagent tools (`orchestrator_capabilities` first, then `delegate_task` with role, `target.providerInstanceId/model` matching the panel's task-model mapping, `interactionMode: "plan"` for read-only roles such as reviewer/explorer, and `isolation: "shared"` unless a separate worktree is needed) so subagents run as visible child threads with visible reasoning; hidden CLI/MCP wrappers (e.g. `ask-agy`) or hidden internal subagents must not be used when T3 `delegate_task` is available. The panel's active task-model mapping is appended to the orchestrator prompt automatically and recomputed each turn. Every delegation must require MCP `code-review-graph` first; parallel work only on disjoint files; tests, git, dependency config, and migrations run sequentially.
- **Explorer** maps files, symbols, dependencies, tests, and risks read-only with MCP first.
- **Tester** writes and runs focused tests (happy path, edge cases, regressions) and reports the real command and pass/fail counts.
- **Review** is read-only, MCP-enabled, and reports a verdict plus blocking issues with `file:line` and suggested fixes.
- Roles have default model preferences matching the OpenCode/T3 presets above, and both RO and MCP remain editable per mode in the panel.
