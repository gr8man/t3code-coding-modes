# Migration to the official T3 Code plugin API

Status: **tracked for the roadmap** (as of T3 Code 0.1.17 + Coding Modes 0.3.0). This note records why the add-on is currently a frontend overlay and how it should move to native T3 Code extension points without breaking existing user settings.

## Current state

- T3 Code **0.1.17** ships **no public host plugin API** (no stable extension API/version hash for third-party add-ons).
- `install.mjs` extracts the bundled web client from `app.asar` and injects `addon/coding-modes.js` + `addon/coding-modes.css` into the generated `frontend/` folder loaded through **View → Use Custom Frontend…**.
- `install.mjs` now prints the T3 Code app **version** and, when present, **`t3codeCommitHash`** from the asar `package.json` (best-effort; never blocks the build/self-test). That gives each generated `frontend/` a traceable upstream build identifier.
- Upstream extension work is split between:
  - **PR #40222** — ongoing plugin kernel / host plugin API work (not yet in 0.1.17),
  - **#34534** — the earlier host extensions proposal, now **closed** (superseded by the plugin kernel direction).
- The officially supported extension point available today is the **Workflows** mechanism (workflow presets under `~/.t3/workflows`, including the OpenCode `vibe-orchestrator` alignment referenced in `README.md`). Workflows can shape prompts/agent instructions and orchestration behaviour, but do not yet expose a general UI/plugin API or a per-turn system-prompt hook.

## Overlay surface to deprecate

Everything below is temporary and should disappear (or become an adapter only) after the plugin API lands:

1. **Monkey patching `window.WebSocket`** (`installModePromptWsBridge`) for hidden `<t3cm-mode-instructions>` injection/stripping on `orchestration.dispatchCommand` / `orchestration.launchThread` frames.
2. **Monkey patching `window.fetch`** (`installModePromptHttpBridge`) to strip the tag from `/api/orchestration/` JSON responses.
3. **`index.html` injection** in `install.mjs` (placing add-on CSS/JS before the app entry module) and the `app.asar` extraction/build step.
4. **DOM hooks** in `addon/coding-modes.js`:
   - `[data-chat-provider-model-picker="true"]`, model picker portal/dialog and option parsing (`data-model-picker-content`, `role="option"`),
   - `[data-testid="composer-editor"]` text reading and prompt insertion,
   - `[data-right-panel-toggle]` / header button insertion,
   - `[data-slot="..."]` popover/z-index tweaks in CSS.
5. **`window.__t3CodingModes` debug surface** for config import/export, delegation inference, prompt preview and bridge diagnostics (keep as a thin compatibility adapter as long as tests depend on it).

## Migration phases (F0–F4)

### F0 — Core extraction
- Extract framework-agnostic core from the browser IIFE into a pure module (no DOM, no `window`):
  - config schema + `sanitizeConfig` / defaults / `STORAGE_KEY` migration (`v1` → `v2`),
  - prompt templates (all locales), `getEffectivePrompt`, RO/MCP constraints,
  - `detectCategory` / `resolveCategory`, `DEFAULT_MODEL_PREFS`, delegation target inference and `delegationModelLines`, `crossModelReviewOk`,
  - prompt tag build/strip helpers (`computeModeInstruction`, `stripModeInstructionDeep`).
- Keep `addon/coding-modes.js` as the browser adapter importing/embedding the same logic so existing tests and the overlay keep working unchanged.
- Introduce an explicit config schema version and migration table.

### F1 — Overlay resilience
- Harden DOM/picker hooks with feature detection and fallbacks (self-test warnings, `T3CODE_STRICT=1`, version/commit logging).
- Finish auto-update and diagnostics for git checkouts (`update.mjs`/`update.sh`, timer install, in-panel VERSION check).
- Make all user-facing UI resilient: a11y roles/aria-live, Esc/focus management, light/dark theme tokens, mobile drawer layout, palette-lite menu.
- Document supported T3 versions and breakage recovery (`./update.sh --check`, `./install.sh`).

### F2 — Orchestrator workflow
- Formalize the Orchestrator workflow/preset as a portable spec (task-model mapping, read-only roles, delegation rules, review loop max 3 iterations).
- Provide a Workflows-compatible preset/export so users can run the same workflow through the official Workflows extension point where available.
- Keep default prompts ≤ current bounds across locales; preserve tests asserting delegation target mapping and `interactionMode: "plan"` rules.

### F3 — T3 plugin package
- Wrap the F0 core in the official plugin kernel/host extension API (PR #40222) as a real plugin package:
  - native commands/actions for mode switching and model selection instead of picker automation,
  - native UI slot for the chip/panel instead of injected header DOM,
  - **per-turn system-prompt / agent-instruction hook** instead of WebSocket/fetch frame rewriting (if the API lacks it by then, document the gap and keep the bridge adapter behind a feature flag).
- Feature-detect API version/hash at runtime: use the plugin path when available, fall back to the overlay on older T3 Code builds.
- Keep `window.__t3CodingModes` helpers as a stable adapter for diagnostics/tests.

### F4 — Rollout and retirement
- Staged rollout: opt-in plugin package, then default for supported T3 versions, with parity checks against the overlay.
- Migrate config/prompts from `localStorage` into the plugin storage (or keep `localStorage` compat shim) and verify `v2` import/export roundtrips.
- Remove `WebSocket`/`fetch` monkey patches and DOM picker/header automation from the default path; keep the overlay only as a legacy fallback or archive it when the minimum supported T3 Code version ships the plugin API.
- Update README/install docs and remove the `install.mjs` asar extraction requirement.

## Risks

- **Unstable plugin API:** PR #40222 may change signatures/version hash before release; build the adapter + feature detection early and pin compatibility tests to the printed T3 app version/`t3codeCommitHash`.
- **Missing per-turn prompt hook:** if the plugin API does not expose system-prompt/agent-instruction injection, the hidden prompt must remain via a supported workflow/agent mechanism or the bridge adapter; avoid carrying monkey patches longer than necessary.
- **Config migration:** existing users have `localStorage` config (`t3code:coding-modes:v2`, plus legacy `v1`) with prompts, custom modes, RO/MCP and model overrides; migration must be lossless, sanitize imports, and not overwrite locale-specific default prompts.
- **Upstream drift:** DOM selectors, RPC tag names and model picker internals can change between T3 releases; self-test warnings and auto-update help, but can break silently without CI against a real app build.
- **Dual maintenance:** overlay and plugin package in parallel may diverge; keep core shared in F0 and limit adapter code to thin translations.
- **Permissions/security:** a native plugin will have explicit host permissions; avoid requesting more than model/prompt/UI access and never persist user prompts into the repository.

## First concrete steps

1. Extract config sanitization, prompt defaults/effective prompt and delegation inference from `addon/coding-modes.js` into a pure core module with tests (F0), leaving the IIFE as a thin browser adapter.
2. Track the T3 app `version` + `t3codeCommitHash` printed by `install.mjs` in diagnostics/update docs and add a CI check that warns when the expected T3 version changes.
3. Publish the Orchestrator workflow as a Workflows-compatible preset and document it next to `~/.t3/workflows` (F2), so users get native orchestration even before the plugin API lands.
4. Prototype a plugin-package skeleton against the PR #40222 API (feature-detected, disabled by default) with native mode command + prompt hook abstractions (F3).
5. Define the deprecation checklist for the overlay surface above and gate removal on the first T3 Code release that ships a stable plugin API (F4).
