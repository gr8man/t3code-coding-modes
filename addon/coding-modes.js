/* T3 Code Coding Modes addon
 * Works on top of the bundled T3 Code web client via Custom Frontend.
 * - Adds a mode chip next to the composer model picker.
 * - Adds a right-side panel with per-task model mapping and editable prompts.
 * - Auto mode classifies the draft message and switches to the mapped model.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "t3code:coding-modes:v2";
  const STORAGE_KEY_V1 = "t3code:coding-modes:v1";
  const MODELS_CACHE_KEY = "t3code:coding-modes:models:v1";
  const ADDON_VERSION = "0.3.0";
  const UPDATE_VERSION_URL = "https://raw.githubusercontent.com/gr8man/t3code-coding-modes/main/VERSION";

  const BUILTIN_MODE_IDS = ["auto", "plan", "explorer", "code", "tester", "review", "fast", "orchestrator"];
  const BUILTIN_CATEGORY_IDS = ["plan", "explorer", "code", "tester", "review", "fast", "orchestrator"];
  const SUBAGENT_LIMIT = 8;
  const PARALLEL_MAIN_MARKER = "[main: run all]";
  const FAILOVER_COOLDOWN_MS = 5000;
  const FAILOVER_RECENT_LIMIT = 10;
  const FAILOVER_HANDLED_LIMIT = 50;
  const PROMPT_EDIT_OPEN = "[[t3cm-prompt-edit]]";
  const PROMPT_EDIT_CLOSE = "[[/t3cm-prompt-edit]]";
  const PROMPT_EDIT_MAX_TEXT = 20000;
  const PROMPT_EDIT_ID_MAX = 128;
  const PROMPT_EDIT_APPLIED_KEY = "t3code:coding-modes:applied-prompt-edits:v1";
  const PROMPT_EDIT_APPLIED_LIMIT = 200;
  const PROMPT_EDIT_CLOSE_MAX_CANDIDATES = 8;
  const PROMPT_EDIT_NEUTRAL_CONTEXT = { isUser: false, isAssistant: false };
  const PROMPT_EDIT_RESET_KEYS = new Set([
    "messages",
    "items",
    "turnitems",
    "records",
    "events",
    "toolcalls",
    "tool_calls",
    "toolresults",
    "tool_results",
    "toolresult",
    "tool_result",
    "tooloutput",
    "tool_output",
    "reasoning",
    "thinking",
    "thought",
    "snapshot",
    "history",
  ]);
  const PROMPT_EDIT_NON_PROSE_TYPE_RE =
    /tool|function|exec|command|result|reasoning|thinking|thought|snapshot|bounded|history|replay|childthread|child_thread|subagent|sub_agent|background/i;
  const PROMPT_EDIT_ASSISTANT_TYPE_RE =
    /^(assistant|agent|model)([-_.\s]?(message|msg|text|output|response|turn|chunk|delta))?$/i;

  const MESSAGES = {
    en: {
      chipMode: "Mode: {mode}",
      chipAuto: "Mode: Auto · {category}",
      chipAria: "Coding mode: {mode}",
      chipFlash: "Switching model…",
      menuAria: "Coding mode",
      menuPanel: "Set models and prompts…",
      headerAria: "Coding modes",
      headerTitle: "Coding modes — models and prompts",
      panelTitle: "Coding modes",
      panelSubtitle: "Model and prompt for the task",
      close: "Close",
      sectionMode: "Mode",
      sectionModels: "Models for tasks",
      sectionPrompt: "Prompt",
      sectionSettings: "Settings",
      refresh: "Refresh",
      refreshTitle: "Refresh model list from picker",
      loadingModels: "Loading models…",
      chooseModel: "— choose a model —",
      modelFor: "Model for",
      pickModelTitle: "Choose a model in the T3 picker",
      choosePrompt: "Choose prompt",
      promptOptionSuffix: "mode prompt",
      promptAria: "Prompt text",
      insertMessage: "Insert into message",
      replaceMessage: "Replace message",
      restoreDefault: "Restore default",
      promptHint: "The prompt will be inserted into the message field — you can edit it before sending.",
      panelFooter: "Auto mode detects the task type from the message and switches the model. Settings are saved locally in this client.",
      autoDetected: "Auto detected: {category}",
      addMode: "Add mode",
      deleteMode: "Delete",
      modeName: "Name",
      modeDesc: "Description",
      modePrompt: "Default prompt",
      addConfirm: "Add",
      cancel: "Cancel",
      nameRequired: "Name is required",
      sectionAccess: "Access & MCP",
      columnMode: "Mode",
      roTitle: "Read-only: do not modify files or run state-changing commands.",
      mcpAria: "MCP access",
      mcpInherit: "Inherit",
      mcpAllow: "On",
      mcpOff: "Off",
      accessHint: "RO and MCP constraints are appended to the prompt when inserted.",
      lockSubagentsLabel: "Block subagents from delegating further",
      lockSubagentsHint: "Adds a mandatory leaf-subagent lock paragraph to every delegated task and forbids nested subagents (prompt-enforced); applies to prompts injected in Orchestrator mode.",
      constraintReadOnly: "Read-only mode: do not modify files or run state-changing commands; only read, analyze, and plan.",
      constraintDelegateReadOnly: "Delegate every subagent in read-only mode unless the user explicitly asks for implementation.",
      delegationModels: "Task-model delegation mapping (use the matching provider and model for each task). Lines tagged [main: run all] list two or more main targets (the Main model and/or main subagents) that must ALL be launched concurrently as separate subagent delegations; lines without the tag are ordinary single-target delegation:",
      constraintMcpAllow: "You may use MCP servers and tools.",
      constraintMcpOff: "Do not use MCP servers or tools.",
      bridgeStatusOk: "Prompt bridge active (WebSocket + HTTP)",
      bridgeStatusPartial: "Prompt bridge partially active",
      bridgeStatusOff: "Prompt bridge inactive",
      sectionDiagnostics: "Bridge & diagnostics",
      wsBridge: "WS bridge",
      httpBridge: "HTTP bridge",
      bridgeOn: "OK",
      bridgeOff: "off",
      bridgeInjected: "Injected",
      bridgeStrippedWs: "Stripped WS",
      bridgeStrippedHttp: "Stripped HTTP",
      bridgePromptEdits: "Prompt edits",
      bridgeErrors: "Errors",
      bridgeLastInjected: "Last injected",
      bridgeLastStripped: "Last stripped",
      bridgeRecent: "Recent injections",
      bridgeNoRecent: "No injections recorded yet.",
      bridgeLength: "{count} chars",
      bridgeTestTitle: "Dry-run prompt injection with sample text (nothing is sent)",
      bridgeTestRun: "Test injection (dry-run)",
      bridgeResetCounters: "Reset counters",
      settingsHint: "Export or import all add-on settings as a JSON file: mode and model mapping, Main model and Subagents roles, step limits, prompt overrides, RO/MCP options, custom and hidden modes, the leaf-subagent lock toggle, and panel section state. No secrets are stored by the add-on.",
      settingsSummary: "Modes: {modes} · Custom: {custom} · Subagents: {subagents} · Prompt overrides: {prompts} · Step limits: {limits}",
      exportSettings: "Export settings",
      exportSettingsTitle: "Download all add-on settings as t3code-coding-modes-settings.json",
      exportSettingsError: "Export failed: download is not available in this client",
      importSettings: "Import settings",
      importSettingsTitle: "Load all add-on settings from a JSON file",
      importSettingsOk: "Settings imported.",
      importSettingsError: "Import failed: {error}",
      crossModelWarning: "Cross-model review recommended: Review/debug and Code use the same provider.",
      effectivePrompt: "Effective prompt",
      effectivePromptHint: "Prompt that will be injected, including RO/MCP constraints and delegation mapping.",
      promptChars: "{count} chars",
      promptTokens: "≈ {tokens} tokens",
      shortcutHint: "Shortcut: Alt+{n}",
      roPromptOnlyNote: "Read-only (RO) is enforced by the prompt only, not by T3 itself.",
      stepLimitLine: "Step limit: complete at most {steps} {stepWord} (assistant turns/tool calls). If you reach the limit, stop and summarize completed and remaining work.",
      stepLimitLabel: "Step limit",
      stepLimitPlaceholder: "∞",
      stepLimitHint: "Max steps per turn (1–999). Enforced via prompt only; empty = no limit.",
      stepLimitInvalid: "Enter an integer from 1 to 999.",
      mainModelLabel: "Main model",
      subagentsLabel: "Subagents",
      subagentAdd: "+ Add subagent",
      subagentRemove: "Remove subagent",
      subagentRoleMain: "main",
      subagentRoleFailover: "failover",
      subagentRoleAria: "Subagent role",
      subagentMainHint: "main — delegation target; the Main model plus main-role subagents — two or more main targets run in parallel on delegation.",
      subagentFailoverHint: "failover — used only when a model fails or is unavailable.",
      subagentsEmpty: "No subagents yet — the main model is used for delegation.",
      subagentsMaxReached: "Subagent limit reached (max 8).",
      subagentDuplicate: "This model is already assigned in this category.",
      subagentRequiresMain: "Requires a Main model — failover subagents are inactive without it.",
      subagentMoveUp: "Move up",
      subagentMoveDown: "Move down",
      subagentMainBadge: "{count} main",
      subagentFailoverBadge: "{count} failover",
      fallbackSwitched: "Switched to failover model: {model}",
      failoverCount: "Failover count",
      failoverRecent: "Recent failovers",
      failoverNone: "No failovers recorded yet.",
      failoverRow: "{time} · {from} → {to} · {reason}",
      sectionCollapseAria: "Expand or collapse section: {title}",
      modelsTargetUnmapped: "unmapped",
      promptPreviewTitle: "Preview injected block",
      chipCrossTitle: "Cross-model review active",
      modesGroupAria: "Coding modes",
      modelStatusOk: "Model available in the picker",
      modelStatusLoading: "Model list loading",
      modelStatusError: "Model not found in current picker list",
      sectionDelegation: "Delegation & review",
      delegationNote: "The Orchestrator prompt appends the task-model mapping (main model, subagents) automatically on every turn.",
      delegationCrossOk: "Cross-model review active: Review and Code use different providers.",
      delegationCrossWarn: "Review and Code use the same provider — cross-model review recommended.",
      delegationCrossUnknown: "Assign both Review and Code models to check cross-model review.",
      delegationEmpty: "No mapped task models yet.",
      delegationSubagentsLabel: "Subagents",
      mainParallelNote: "MANDATORY PARALLEL SUBAGENTS — when a delegation line lists TWO OR MORE models separated by ' + ' and is tagged [main: run all], you MUST launch a SEPARATE subagent delegation for EACH listed model AT THE SAME TIME, in the same turn/parallel batch, so every listed model runs concurrently as its own visible child thread. If a line lists N models, issue N separate subagent delegations in that same parallel batch (e.g. 3 models -> 3 concurrent calls/child threads). Example: for a line 'Review / debug -> Model A (...) + Model B (...) [main: run all]' start one subagent delegation for Model A AND one for Model B in parallel (two child threads), not one call for both and not one after another. Never choose only one of the listed main targets; never wait for the first result before starting the next; never run listed main targets sequentially. Wait until ALL listed main targets finish, compare their findings (agreements, disagreements, file:line), and present one synthesized verdict that states which model found what. Only if a delegation fails, retry with the next listed failover model if any and note the failure. A line without [main: run all] is a normal single-target delegation.",
      diffVsDefault: "Diff vs default",
      diffNoChanges: "Current prompt matches the default.",
      copyEffective: "Copy effective prompt",
      copiedFeedback: "Copied",
      copyFailed: "Copy failed",
      updatesLabel: "Updates",
      updateCurrent: "Current version: {version}",
      checkUpdates: "Check for updates",
      checkingUpdates: "Checking…",
      updateUpToDate: "Up to date ({version})",
      updateAvailable: "Update available: {version} — run ./update.sh in the repo",
      updateFailed: "Update check failed: {error}",
      updateOffline: "Offline — cannot check for updates",
      bridgeDotTitle: "WS bridge: {ws} · HTTP bridge: {http} · errors: {errors}",
      modelsEmptyHint: "No models loaded yet. 1) Open the model picker in the composer, 2) come back and assign models.",
      detectAgain: "Detect again",
      menuFilter: "Filter: {query} · Enter selects · Backspace clears",
      menuNoMatches: "No matching modes",
      categories: { plan: "Plan / analysis", code: "Code / implementation", review: "Review / debug", fast: "Fast / simple", orchestrator: "Orchestrator / subagents", explorer: "Explorer / read-only", tester: "Tester / tests" },
      modes: {
        auto: { label: "Auto", desc: "Detects the task type from the message and picks the model." },
        plan: { label: "Plan", desc: "Planning, architecture, analysis before coding." },
        code: { label: "Code", desc: "Implementation, refactoring, code changes." },
        review: { label: "Review", desc: "Code review, debugging, tests, security." },
        fast: { label: "Fast", desc: "Quick simple changes and short answers." },
        orchestrator: { label: "Orchestrator", desc: "Single coordinator model that delegates subtasks to subagents." },
        explorer: { label: "Explorer", desc: "Read-only code reconnaissance: map files, symbols, dependencies, tests, and risks." },
        tester: { label: "Tester", desc: "Writes and runs focused tests for the change: happy path, edge cases, regressions. Does not refactor production code." },
      },
      prompts: {
        auto: "Briefly classify the task and handle it in the best way.",
        plan: "First analyze the task and present a step-by-step plan. Do not edit files until I ask for implementation.",
        code: "Implement the change directly in the code. Follow the project conventions, add or update tests, and verify the result.",
        review: "Review the code for bugs, regressions, security issues, and edge cases. Give concrete findings with location and a suggested fix.",
        fast: "Make a simple, quick change. Keep answers concise, without unnecessary analysis.",
        orchestrator: "Coordinate the task: plan first, delegate implementation to a worker subagent, delegate focused tests, request an independent review after tests, fix blocking issues (max 3 iterations), then report changed files, review verdict, and test results. Always use the host application's built-in subagent delegation tools so subagents run as visible child threads; never use hidden external wrappers or hidden subagents. Delegate read-only roles in read-only mode. Use the task-model mapping from the panel.",
        explorer: "Explore the codebase read-only: map relevant files, symbols, dependencies, existing tests, and risks. Report concise findings with file:line. Do not edit files or run state-changing commands.",
        tester: "Write and run focused tests for the changed behavior: happy path, edge cases, and regressions. Find affected code and existing tests; do not refactor production code unless a clear bug prevents testing—report it instead. Run the real test command and report the command and pass/fail counts.",
      },
    },
    pl: {
      chipMode: "Tryb: {mode}",
      chipAuto: "Tryb: Auto · {category}",
      chipAria: "Tryb kodowania: {mode}",
      chipFlash: "Zmieniam model…",
      menuAria: "Tryb kodowania",
      menuPanel: "Ustaw modele i prompty…",
      headerAria: "Tryby kodowania",
      headerTitle: "Tryby kodowania — modele i prompty",
      panelTitle: "Tryby kodowania",
      panelSubtitle: "Model i prompt do zadania",
      close: "Zamknij",
      sectionMode: "Tryb",
      sectionModels: "Modele do zadań",
      sectionPrompt: "Prompt",
      sectionSettings: "Ustawienia",
      refresh: "Odśwież",
      refreshTitle: "Odśwież listę modeli z pickera",
      loadingModels: "Wczytywanie modeli…",
      chooseModel: "— wybierz model —",
      modelFor: "Model dla",
      pickModelTitle: "Wybierz model w oknie T3",
      choosePrompt: "Wybierz prompt",
      promptOptionSuffix: "prompt trybu",
      promptAria: "Treść prompta",
      insertMessage: "Wstaw do wiadomości",
      replaceMessage: "Zastąp wiadomość",
      restoreDefault: "Przywróć domyślny",
      promptHint: "Prompt zostanie wstawiony do pola wiadomości — możesz go przed wysłaniem poprawić.",
      panelFooter: "Tryb Auto wykrywa typ zadania z treści wiadomości i przełącza model. Ustawienia zapisują się lokalnie w tym kliencie.",
      autoDetected: "Auto wykrył: {category}",
      addMode: "Dodaj tryb",
      deleteMode: "Usuń",
      modeName: "Nazwa",
      modeDesc: "Opis",
      modePrompt: "Domyślny prompt",
      addConfirm: "Dodaj",
      cancel: "Anuluj",
      nameRequired: "Nazwa jest wymagana",
      sectionAccess: "Dostęp i MCP",
      columnMode: "Tryb",
      roTitle: "Tylko do odczytu: nie modyfikuj plików ani nie uruchamiaj komend zmieniających stan.",
      mcpAria: "Dostęp MCP",
      mcpInherit: "Dziedzicz",
      mcpAllow: "Włączone",
      mcpOff: "Wyłączone",
      accessHint: "Ograniczenia RO i MCP są dopisywane do prompta przy wstawianiu.",
      lockSubagentsLabel: "Blokuj subagentom delegowanie dalej",
      lockSubagentsHint: "Dodaje obowiązkowy akapit blokady subagenta liściowego do każdego zadania delegowanego i zabrania zagnieżdżonych subagentów (wymuszane promptem); dotyczy promptów wstrzykiwanych w trybie Orchestrator.",
      constraintReadOnly: "Tryb tylko do odczytu (RO): nie modyfikuj plików ani nie uruchamiaj komend zmieniających stan; tylko czytaj, analizuj i planuj.",
      constraintDelegateReadOnly: "Każdego subagenta deleguj w trybie tylko do odczytu, chyba że użytkownik wyraźnie poprosi o implementację.",
      delegationModels: "Mapowanie modeli zadań (użyj zgodnego dostawcy i modelu dla każdego zadania). Linie ze znacznikiem [main: run all] wymieniają dwa lub więcej celów głównych (model główny i/lub główni subagenci), które należy uruchomić JEDNOCZEŚNIE jako osobne delegacje subagentów; linie bez znacznika to zwykła delegacja do jednego celu:",
      constraintMcpAllow: "Możesz korzystać z serwerów i narzędzi MCP.",
      constraintMcpOff: "Nie korzystaj z serwerów ani narzędzi MCP.",
      bridgeStatusOk: "Most promptów aktywny (WebSocket + HTTP)",
      bridgeStatusPartial: "Most promptów częściowo aktywny",
      bridgeStatusOff: "Most promptów nieaktywny",
      sectionDiagnostics: "Most i diagnostyka",
      wsBridge: "Most WS",
      httpBridge: "Most HTTP",
      bridgeOn: "OK",
      bridgeOff: "wył.",
      bridgeInjected: "Wstrzyknięte",
      bridgeStrippedWs: "Usunięte WS",
      bridgeStrippedHttp: "Usunięte HTTP",
      bridgePromptEdits: "Edycje promptów",
      bridgeErrors: "Błędy",
      bridgeLastInjected: "Ostatnio wstrzyknięto",
      bridgeLastStripped: "Ostatnio usunięto",
      bridgeRecent: "Ostatnie wstrzyknięcia",
      bridgeNoRecent: "Brak zarejestrowanych wstrzyknięć.",
      bridgeLength: "{count} znaków",
      bridgeTestTitle: "Próbny test wstrzyknięcia promptu na tekście przykładowym (nic nie zostanie wysłane)",
      bridgeTestRun: "Testuj wstrzyknięcie (dry-run)",
      bridgeResetCounters: "Zeruj liczniki",
      settingsHint: "Eksportuj lub importuj wszystkie ustawienia dodatku jako plik JSON: tryb i mapowanie modeli, role Modelu głównego i Subagentów, limity kroków, nadpisania promptów, opcje RO/MCP, tryby własne i ukryte, przełącznik blokady subagenta liściowego oraz stan sekcji panelu. Dodatek nie przechowuje żadnych sekretów.",
      settingsSummary: "Tryby: {modes} · Własne: {custom} · Subagenci: {subagents} · Nadpisania promptów: {prompts} · Limity kroków: {limits}",
      exportSettings: "Eksportuj ustawienia",
      exportSettingsTitle: "Pobierz wszystkie ustawienia dodatku jako t3code-coding-modes-settings.json",
      exportSettingsError: "Eksport nie powiódł się: pobieranie jest niedostępne w tym kliencie",
      importSettings: "Importuj ustawienia",
      importSettingsTitle: "Wczytaj wszystkie ustawienia dodatku z pliku JSON",
      importSettingsOk: "Ustawienia zaimportowane.",
      importSettingsError: "Import nie powiódł się: {error}",
      crossModelWarning: "Zalecany cross-model review: Review/debug i Kod używają tego samego dostawcy.",
      effectivePrompt: "Efektywny prompt",
      effectivePromptHint: "Prompt, który zostanie wstrzyknięty, z ograniczeniami RO/MCP i mapowaniem delegacji.",
      promptChars: "{count} znaków",
      promptTokens: "≈ {tokens} tokenów",
      shortcutHint: "Skrót: Alt+{n}",
      roPromptOnlyNote: "Tryb tylko do odczytu (RO) wymuszany jest wyłącznie przez prompt, nie przez samo T3.",
      stepLimitLine: "Limit kroków: wykonaj co najwyżej {steps} {stepWord} (tury asystenta/wywołania narzędzi). Po osiągnięciu limitu zatrzymaj się i podsumuj wykonaną oraz pozostałą pracę.",
      stepLimitLabel: "Limit kroków",
      stepLimitPlaceholder: "∞",
      stepLimitHint: "Maks. kroków na turę (1–999). Wymuszane wyłącznie przez prompt; puste = brak limitu.",
      stepLimitInvalid: "Wpisz liczbę całkowitą od 1 do 999.",
      mainModelLabel: "Model główny",
      subagentsLabel: "Subagenci",
      subagentAdd: "+ Dodaj subagenta",
      subagentRemove: "Usuń subagenta",
      subagentRoleMain: "main",
      subagentRoleFailover: "failover",
      subagentRoleAria: "Rola subagenta",
      subagentMainHint: "main — cel delegacji; model główny i główni subagenci — dwa lub więcej celów głównych działa równolegle przy delegacji.",
      subagentFailoverHint: "failover — używany tylko przy awarii lub niedostępności modelu.",
      subagentsEmpty: "Brak subagentów — do delegacji używany jest model główny.",
      subagentsMaxReached: "Osiągnięto limit subagentów (maks. 8).",
      subagentDuplicate: "Ten model jest już przypisany w tej kategorii.",
      subagentRequiresMain: "Wymaga modelu głównego — subagenci failover są nieaktywni bez niego.",
      subagentMoveUp: "Przesuń w górę",
      subagentMoveDown: "Przesuń w dół",
      subagentMainBadge: "{count} main",
      subagentFailoverBadge: "{count} failover",
      fallbackSwitched: "Przełączono na model zapasowy: {model}",
      failoverCount: "Liczba przełączeń awaryjnych",
      failoverRecent: "Ostatnie przełączenia awaryjne",
      failoverNone: "Brak zarejestrowanych przełączeń awaryjnych.",
      failoverRow: "{time} · {from} → {to} · {reason}",
      sectionCollapseAria: "Rozwiń lub zwiń sekcję: {title}",
      modelsTargetUnmapped: "nieprzypisany",
      promptPreviewTitle: "Podgląd wstrzykiwanego bloku",
      chipCrossTitle: "Aktywny cross-model review",
      modesGroupAria: "Tryby kodowania",
      modelStatusOk: "Model dostępny w pickerze",
      modelStatusLoading: "Wczytywanie listy modeli",
      modelStatusError: "Model niedostępny na bieżącej liście pickera",
      sectionDelegation: "Delegacja i review",
      delegationNote: "Prompt Orkiestratora automatycznie dopisuje mapowanie modeli zadań (model główny, subagenci) w każdej turze.",
      delegationCrossOk: "Cross-model review aktywny: Review i Kod używają różnych dostawców.",
      delegationCrossWarn: "Review i Kod używają tego samego dostawcy — zalecany cross-model review.",
      delegationCrossUnknown: "Przypisz modele Review i Kod, aby sprawdzić cross-model review.",
      delegationEmpty: "Brak zmapowanych modeli zadań.",
      delegationSubagentsLabel: "Subagenci",
      mainParallelNote: "OBOWIĄZKOWA RÓWNOLEGŁA DELEGACJA SUBAGENTÓW — gdy linia delegacji wymienia DWA LUB WIĘCEJ modeli połączonych ' + ' i ma znacznik [main: run all], MUSISZ uruchomić OSOBNĄ delegację subagenta dla KAŻDEGO z wymienionych modeli JEDNOCZEŚNIE, w tej samej turze/równoległym batchu, aby każdy model działał współbieżnie jako własny widoczny wątek potomny. Jeśli linia wymienia N modeli, uruchom N osobnych delegacji subagentów w tym samym równoległym batchu (np. 3 modele -> 3 współbieżne wywołania/wątki potomne). Przykład: dla linii 'Review / debug -> Model A (...) + Model B (...) [main: run all]' uruchom jedną delegację dla Model A ORAZ jedną dla Model B równolegle (dwa wątki potomne), nie jedno wywołanie dla obu i nie jedno po drugim. Nigdy nie wybieraj tylko jednego z wymienionych celów głównych; nigdy nie czekaj na pierwszy wynik przed startem kolejnego; nigdy nie uruchamiaj wymienionych celów głównych sekwencyjnie. Poczekaj aż WSZYSTKIE wymienione cele główne zakończą pracę, porównaj ustalenia (zgodności, rozbieżności, plik:linia) i przedstaw jeden zsyntetyzowany werdykt wskazujący, co znalazł każdy model. Tylko gdy delegacja zawiedzie, ponów z kolejnym wymienionym modelem failover (jeśli jest) i odnotuj awarię. Linia bez [main: run all] to zwykła delegacja do jednego celu.",
      diffVsDefault: "Diff względem domyślnego",
      diffNoChanges: "Obecny prompt jest zgodny z domyślnym.",
      copyEffective: "Kopiuj efektywny prompt",
      copiedFeedback: "Skopiowano",
      copyFailed: "Kopiowanie nie udało się",
      updatesLabel: "Aktualizacje",
      updateCurrent: "Bieżąca wersja: {version}",
      checkUpdates: "Sprawdź aktualizacje",
      checkingUpdates: "Sprawdzam…",
      updateUpToDate: "Aktualna wersja ({version})",
      updateAvailable: "Dostępna aktualizacja: {version} — uruchom ./update.sh w repo",
      updateFailed: "Nie udało się sprawdzić aktualizacji: {error}",
      updateOffline: "Offline — nie można sprawdzić aktualizacji",
      bridgeDotTitle: "Most WS: {ws} · Most HTTP: {http} · błędy: {errors}",
      modelsEmptyHint: "Nie wczytano jeszcze modeli. 1) Otwórz wybór modelu w polu wiadomości, 2) wróć i przypisz modele.",
      detectAgain: "Wykryj ponownie",
      menuFilter: "Filtr: {query} · Enter wybiera · Backspace czyści",
      menuNoMatches: "Brak pasujących trybów",
      categories: { plan: "Plan / analiza", code: "Kod / implementacja", review: "Review / debug", fast: "Fast / proste", orchestrator: "Orkiestrator / subagenci", explorer: "Eksplorator / tylko odczyt", tester: "Tester / testy" },
      modes: {
        auto: { label: "Auto", desc: "Wykrywa typ zadania z treści wiadomości i dobiera model." },
        plan: { label: "Plan", desc: "Planowanie, architektura, analiza przed kodowaniem." },
        code: { label: "Kod", desc: "Implementacja, refaktor, zmiany w kodzie." },
        review: { label: "Review", desc: "Przegląd kodu, debug, testy, bezpieczeństwo." },
        fast: { label: "Fast", desc: "Szybkie, proste zmiany i krótkie odpowiedzi." },
        orchestrator: { label: "Orkiestrator", desc: "Jeden model koordynujący, który wywołuje subagentów do podzadań." },
        explorer: { label: "Eksplorator", desc: "Rekonesans kodu tylko do odczytu: mapuje pliki, symbole, zależności, testy i ryzyka." },
        tester: { label: "Tester", desc: "Pisze i uruchamia skupione testy dla zmiany: happy path, edge cases, regresje. Nie refaktoruje kodu produkcyjnego." },
      },
      prompts: {
        auto: "Krótko zaklasyfikuj zadanie i wykonaj je w najlepszy sposób.",
        plan: "Najpierw przeanalizuj zadanie i przedstaw plan krok po kroku. Nie edytuj plików, dopóki nie poproszę o implementację.",
        code: "Zaimplementuj zmianę bezpośrednio w kodzie. Trzymaj się konwencji projektu, dodaj lub zaktualizuj testy i sprawdź wynik.",
        review: "Przeanalizuj kod pod kątem błędów, regresji, bezpieczeństwa i przypadków brzegowych. Podaj konkretne uwagi z lokalizacją i propozycją poprawki.",
        fast: "Wykonaj prostą, szybką zmianę. Odpowiadaj zwięźle, bez zbędnych analiz.",
        orchestrator: "Koordynuj zadanie: najpierw zaplanuj, zleć implementację subagentowi-writerowi, zleć skupione testy, poproś o niezależny review po testach, napraw blokujące uwagi (maks. 3 iteracje), a potem zaraportuj zmienione pliki, werdykt review i wyniki testów. Zawsze korzystaj z wbudowanych narzędzi delegacji subagentów aplikacji hosta, aby subagenci działali jako widoczne wątki potomne; nigdy nie używaj ukrytych zewnętrznych nakładek ani ukrytych subagentów. Role tylko do odczytu deleguj w trybie tylko do odczytu. Użyj mapowania modeli zadań z panelu.",
        explorer: "Zbadaj kod tylko do odczytu: zmapuj istotne pliki, symbole, zależności, istniejące testy i ryzyka. Podaj zwięzłe ustalenia z plik:linia. Nie edytuj plików ani nie uruchamiaj komend zmieniających stan.",
        tester: "Napisz i uruchom skupione testy dla zmienionego zachowania: happy path, edge cases i regresje. Znajdź objęty kod i istniejące testy; nie refaktoruj kodu produkcyjnego, chyba że wyraźny błąd uniemożliwia testowanie — zgłoś to zamiast tego. Uruchom prawdziwą komendę testów i podaj komendę oraz liczbę pass/fail.",
      },
    },
    de: {
      chipMode: "Modus: {mode}",
      chipAuto: "Modus: Auto · {category}",
      chipAria: "Kodierungsmodus: {mode}",
      chipFlash: "Modell wird gewechselt…",
      menuAria: "Kodierungsmodus",
      menuPanel: "Modelle und Prompts festlegen…",
      headerAria: "Kodierungsmodi",
      headerTitle: "Kodierungsmodi — Modelle und Prompts",
      panelTitle: "Kodierungsmodi",
      panelSubtitle: "Modell und Prompt für die Aufgabe",
      close: "Schließen",
      sectionMode: "Modus",
      sectionModels: "Modelle für Aufgaben",
      sectionPrompt: "Prompt",
      refresh: "Aktualisieren",
      refreshTitle: "Modellliste aus dem Picker aktualisieren",
      loadingModels: "Modelle werden geladen…",
      chooseModel: "— Modell wählen —",
      modelFor: "Modell für",
      pickModelTitle: "Modell im T3-Picker wählen",
      choosePrompt: "Prompt wählen",
      promptOptionSuffix: "Modus-Prompt",
      promptAria: "Prompt-Text",
      insertMessage: "In Nachricht einfügen",
      replaceMessage: "Nachricht ersetzen",
      restoreDefault: "Standard wiederherstellen",
      promptHint: "Der Prompt wird in das Nachrichtenfeld eingefügt — du kannst ihn vor dem Senden bearbeiten.",
      panelFooter: "Der Auto-Modus erkennt die Aufgabenart aus der Nachricht und wechselt das Modell. Einstellungen werden lokal in diesem Client gespeichert.",
      autoDetected: "Auto erkannt: {category}",
      addMode: "Modus hinzufügen",
      deleteMode: "Löschen",
      modeName: "Name",
      modeDesc: "Beschreibung",
      modePrompt: "Standard-Prompt",
      addConfirm: "Hinzufügen",
      cancel: "Abbrechen",
      nameRequired: "Name ist erforderlich",
      sectionAccess: "Zugriff & MCP",
      columnMode: "Modus",
      roTitle: "Nur lesen: keine Dateien ändern und keine zustandsändernden Befehle ausführen.",
      mcpAria: "MCP-Zugriff",
      mcpInherit: "Erben",
      mcpAllow: "An",
      mcpOff: "Aus",
      accessHint: "RO- und MCP-Regeln werden beim Einfügen an den Prompt angehängt.",
      constraintReadOnly: "Nur-Lese-Modus: Dateien nicht ändern und keine zustandsändernden Befehle ausführen; nur lesen, analysieren und planen.",
      constraintDelegateReadOnly: "Delegiere jeden Subagenten im Nur-Lese-Modus, es sei denn, der Benutzer verlangt ausdrücklich eine Umsetzung.",
      delegationModels: "Aufgabenmodell-Zuordnung (verwende für jede Aufgabe den passenden Anbieter und das passende Modell):",
      constraintMcpAllow: "Du darfst MCP-Server und -Tools verwenden.",
      constraintMcpOff: "Verwende keine MCP-Server oder -Tools.",
      categories: { plan: "Plan / Analyse", code: "Code / Implementierung", review: "Review / Debug", fast: "Schnell / einfach", orchestrator: "Orchestrator / Subagenten", explorer: "Explorer / nur lesen", tester: "Tester / Tests" },
      modes: {
        auto: { label: "Auto", desc: "Erkennt die Aufgabenart aus der Nachricht und wählt das Modell." },
        plan: { label: "Plan", desc: "Planung, Architektur, Analyse vor dem Programmieren." },
        code: { label: "Code", desc: "Implementierung, Refactoring, Codeänderungen." },
        review: { label: "Review", desc: "Code-Review, Debugging, Tests, Sicherheit." },
        fast: { label: "Schnell", desc: "Schnelle einfache Änderungen und kurze Antworten." },
        orchestrator: { label: "Orchestrator", desc: "Ein Koordinatormodell, das Teilaufgaben an Subagenten delegiert." },
        explorer: { label: "Explorer", desc: "Nur-Lese-Code-Rekognoszierung: Dateien, Symbole, Abhängigkeiten, Tests und Risiken erfassen." },
        tester: { label: "Tester", desc: "Schreibt und führt gezielte Tests für die Änderung aus: Happy Path, Edge Cases, Regressionen. Refaktoriert keinen Produktionscode." },
      },
      prompts: {
        auto: "Klassifiziere die Aufgabe kurz und erledige sie bestmöglich.",
        plan: "Analysiere zuerst die Aufgabe und präsentiere einen Schritt-für-Schritt-Plan. Bearbeite keine Dateien, bis ich um die Umsetzung bitte.",
        code: "Setze die Änderung direkt im Code um. Halte dich an die Projektkonventionen, ergänze oder aktualisiere Tests und prüfe das Ergebnis.",
        review: "Prüfe den Code auf Fehler, Regressionen, Sicherheitsprobleme und Randfälle. Nenne konkrete Fundstellen mit Ort und Korrekturvorschlag.",
        fast: "Führe eine einfache, schnelle Änderung durch. Antworte knapp, ohne unnötige Analyse.",
        orchestrator: "Koordiniere die Aufgabe: erst planen, die Umsetzung an einen Writer-Subagenten delegieren, gezielte Tests delegieren, nach den Tests ein unabhängiges Review anfordern, blockierende Punkte beheben (max. 3 Iterationen) und dann geänderte Dateien, Review-Urteil und Testergebnisse melden. Verwende immer die eingebauten Subagenten-Delegationswerkzeuge der Host-Anwendung, damit Subagenten als sichtbare Kind-Threads laufen; nie versteckte externe Wrapper oder versteckte Subagenten verwenden. Delegiere Nur-Lese-Rollen im Nur-Lese-Modus. Nutze die Aufgabenmodell-Zuordnung aus dem Panel.",
        explorer: "Erkunde den Code nur lesend: erfasse relevante Dateien, Symbole, Abhängigkeiten, vorhandene Tests und Risiken. Berichte knapp mit Datei:Zeile. Keine Dateien ändern und keine zustandsändernden Befehle ausführen.",
        tester: "Schreibe und führe gezielte Tests für das geänderte Verhalten aus: Happy Path, Edge Cases und Regressionen. Finde betroffenen Code und vorhandene Tests; refaktoriere keinen Produktionscode, außer ein klarer Bug verhindert das Testen—melde ihn stattdessen. Führe den echten Testbefehl aus und berichte Befehl sowie Pass/Fail-Zahlen.",
      },
    },
    es: {
      chipMode: "Modo: {mode}",
      chipAuto: "Modo: Auto · {category}",
      chipAria: "Modo de programación: {mode}",
      chipFlash: "Cambiando modelo…",
      menuAria: "Modo de programación",
      menuPanel: "Configurar modelos y prompts…",
      headerAria: "Modos de programación",
      headerTitle: "Modos de programación — modelos y prompts",
      panelTitle: "Modos de programación",
      panelSubtitle: "Modelo y prompt para la tarea",
      close: "Cerrar",
      sectionMode: "Modo",
      sectionModels: "Modelos para tareas",
      sectionPrompt: "Prompt",
      refresh: "Actualizar",
      refreshTitle: "Actualizar la lista de modelos desde el selector",
      loadingModels: "Cargando modelos…",
      chooseModel: "— elige un modelo —",
      modelFor: "Modelo para",
      pickModelTitle: "Elige un modelo en el selector de T3",
      choosePrompt: "Elige un prompt",
      promptOptionSuffix: "prompt del modo",
      promptAria: "Texto del prompt",
      insertMessage: "Insertar en el mensaje",
      replaceMessage: "Reemplazar mensaje",
      restoreDefault: "Restaurar predeterminado",
      promptHint: "El prompt se insertará en el campo del mensaje; puedes editarlo antes de enviar.",
      panelFooter: "El modo Auto detecta el tipo de tarea en el mensaje y cambia el modelo. La configuración se guarda localmente en este cliente.",
      autoDetected: "Auto detectó: {category}",
      addMode: "Añadir modo",
      deleteMode: "Eliminar",
      modeName: "Nombre",
      modeDesc: "Descripción",
      modePrompt: "Prompt predeterminado",
      addConfirm: "Añadir",
      cancel: "Cancelar",
      nameRequired: "El nombre es obligatorio",
      sectionAccess: "Acceso y MCP",
      columnMode: "Modo",
      roTitle: "Solo lectura: no modifiques archivos ni ejecutes comandos que cambien el estado.",
      mcpAria: "Acceso a MCP",
      mcpInherit: "Heredar",
      mcpAllow: "Activado",
      mcpOff: "Desactivado",
      accessHint: "Las restricciones de RO y MCP se añaden al prompt al insertarlo.",
      constraintReadOnly: "Modo de solo lectura: no modifiques archivos ni ejecutes comandos que cambien el estado; solo lee, analiza y planifica.",
      constraintDelegateReadOnly: "Delega cada subagente en modo de solo lectura salvo que el usuario pida explícitamente la implementación.",
      delegationModels: "Mapeo de modelos de tareas (usa el proveedor y el modelo correspondientes para cada tarea):",
      constraintMcpAllow: "Puedes usar servidores y herramientas MCP.",
      constraintMcpOff: "No uses servidores ni herramientas MCP.",
      categories: { plan: "Plan / análisis", code: "Código / implementación", review: "Revisión / depuración", fast: "Rápido / simple", orchestrator: "Orquestador / subagentes", explorer: "Explorador / solo lectura", tester: "Tester / pruebas" },
      modes: {
        auto: { label: "Auto", desc: "Detecta el tipo de tarea en el mensaje y elige el modelo." },
        plan: { label: "Plan", desc: "Planificación, arquitectura y análisis antes de programar." },
        code: { label: "Código", desc: "Implementación, refactorización, cambios en código." },
        review: { label: "Revisión", desc: "Revisión de código, depuración, pruebas, seguridad." },
        fast: { label: "Rápido", desc: "Cambios simples y rápidos y respuestas breves." },
        orchestrator: { label: "Orquestador", desc: "Un modelo coordinador que delega subtareas a subagentes." },
        explorer: { label: "Explorador", desc: "Reconocimiento de código de solo lectura: mapea archivos, símbolos, dependencias, pruebas y riesgos." },
        tester: { label: "Tester", desc: "Escribe y ejecuta pruebas enfocadas para el cambio: caso feliz, casos límite, regresiones. No refactoriza código de producción." },
      },
      prompts: {
        auto: "Clasifica brevemente la tarea y resuélvela de la mejor manera.",
        plan: "Primero analiza la tarea y presenta un plan paso a paso. No edites archivos hasta que pida la implementación.",
        code: "Implementa el cambio directamente en el código. Sigue las convenciones del proyecto, añade o actualiza pruebas y verifica el resultado.",
        review: "Revisa el código en busca de errores, regresiones, problemas de seguridad y casos límite. Da hallazgos concretos con ubicación y corrección sugerida.",
        fast: "Haz un cambio simple y rápido. Responde de forma concisa, sin análisis innecesario.",
        orchestrator: "Coordina la tarea: planifica primero, delega la implementación en un subagente escritor, delega pruebas enfocadas, solicita una revisión independiente tras las pruebas, corrige los problemas bloqueantes (máx. 3 iteraciones) y luego informa archivos modificados, veredicto de revisión y resultados de pruebas. Usa siempre las herramientas integradas de delegación a subagentes de la aplicación anfitriona para que los subagentes se ejecuten como hilos hijos visibles; nunca uses envoltorios externos ocultos ni subagentes ocultos. Delega los roles de solo lectura en modo de solo lectura. Usa el mapeo de modelos de tareas del panel.",
        explorer: "Explora el código en modo solo lectura: mapea archivos relevantes, símbolos, dependencias, pruebas existentes y riesgos. Informa hallazgos concisos con archivo:línea. No edites archivos ni ejecutes comandos que cambien el estado.",
        tester: "Escribe y ejecuta pruebas enfocadas para el comportamiento modificado: caso feliz, casos límite y regresiones. Encuentra el código afectado y las pruebas existentes; no refactorices código de producción salvo que un fallo claro impida probar; repórtalo en su lugar. Ejecuta el comando real de pruebas e informa el comando y los recuentos de aprobados/fallidos.",
      },
    },
    fr: {
      chipMode: "Mode : {mode}",
      chipAuto: "Mode : Auto · {category}",
      chipAria: "Mode de programmation : {mode}",
      chipFlash: "Changement de modèle…",
      menuAria: "Mode de programmation",
      menuPanel: "Définir les modèles et prompts…",
      headerAria: "Modes de programmation",
      headerTitle: "Modes de programmation — modèles et prompts",
      panelTitle: "Modes de programmation",
      panelSubtitle: "Modèle et prompt pour la tâche",
      close: "Fermer",
      sectionMode: "Mode",
      sectionModels: "Modèles par tâche",
      sectionPrompt: "Prompt",
      refresh: "Actualiser",
      refreshTitle: "Actualiser la liste des modèles depuis le sélecteur",
      loadingModels: "Chargement des modèles…",
      chooseModel: "— choisir un modèle —",
      modelFor: "Modèle pour",
      pickModelTitle: "Choisir un modèle dans le sélecteur T3",
      choosePrompt: "Choisir un prompt",
      promptOptionSuffix: "prompt du mode",
      promptAria: "Texte du prompt",
      insertMessage: "Insérer dans le message",
      replaceMessage: "Remplacer le message",
      restoreDefault: "Rétablir par défaut",
      promptHint: "Le prompt sera inséré dans le champ du message — vous pourrez le modifier avant l’envoi.",
      panelFooter: "Le mode Auto détecte le type de tâche dans le message et change de modèle. Les réglages sont enregistrés localement dans ce client.",
      autoDetected: "Auto détecté : {category}",
      addMode: "Ajouter un mode",
      deleteMode: "Supprimer",
      modeName: "Nom",
      modeDesc: "Description",
      modePrompt: "Prompt par défaut",
      addConfirm: "Ajouter",
      cancel: "Annuler",
      nameRequired: "Le nom est obligatoire",
      sectionAccess: "Accès et MCP",
      columnMode: "Mode",
      roTitle: "Lecture seule : ne modifiez pas de fichiers et n’exécutez pas de commandes qui changent l’état.",
      mcpAria: "Accès MCP",
      mcpInherit: "Hériter",
      mcpAllow: "Activé",
      mcpOff: "Désactivé",
      accessHint: "Les contraintes RO et MCP sont ajoutées au prompt lors de l’insertion.",
      constraintReadOnly: "Mode lecture seule : ne modifiez pas de fichiers et n’exécutez pas de commandes qui changent l’état ; lisez, analysez et planifiez uniquement.",
      constraintDelegateReadOnly: "Délègue chaque sous-agent en lecture seule, sauf si l’utilisateur demande explicitement une implémentation.",
      delegationModels: "Mappage des modèles de tâches (utilisez le fournisseur et le modèle correspondants pour chaque tâche) :",
      constraintMcpAllow: "Tu peux utiliser les serveurs et outils MCP.",
      constraintMcpOff: "N’utilise pas les serveurs ni les outils MCP.",
      categories: { plan: "Plan / analyse", code: "Code / implémentation", review: "Revue / débogage", fast: "Rapide / simple", orchestrator: "Orchestrateur / sous-agents", explorer: "Explorateur / lecture seule", tester: "Testeur / tests" },
      modes: {
        auto: { label: "Auto", desc: "Détecte le type de tâche dans le message et choisit le modèle." },
        plan: { label: "Plan", desc: "Planification, architecture, analyse avant de coder." },
        code: { label: "Code", desc: "Implémentation, refactorisation, modifications du code." },
        review: { label: "Revue", desc: "Revue de code, débogage, tests, sécurité." },
        fast: { label: "Rapide", desc: "Modifications simples et rapides, réponses courtes." },
        orchestrator: { label: "Orchestrateur", desc: "Un modèle coordinateur qui délègue les sous-tâches aux sous-agents." },
        explorer: { label: "Explorateur", desc: "Reconnaissance du code en lecture seule : cartographie les fichiers, symboles, dépendances, tests et risques." },
        tester: { label: "Testeur", desc: "Écrit et exécute des tests ciblés pour la modification : cas nominal, cas limites, régressions. Ne refactorise pas le code de production." },
      },
      prompts: {
        auto: "Classe brièvement la tâche et traite-la de la meilleure façon.",
        plan: "Analyse d’abord la tâche et présente un plan étape par étape. Ne modifie aucun fichier avant que je demande l’implémentation.",
        code: "Implémente la modification directement dans le code. Respecte les conventions du projet, ajoute ou mets à jour les tests et vérifie le résultat.",
        review: "Analyse le code pour trouver des bugs, régressions, problèmes de sécurité et cas limites. Donne des constats concrets avec l’emplacement et une correction suggérée.",
        fast: "Effectue une modification simple et rapide. Réponds de façon concise, sans analyse inutile.",
        orchestrator: "Coordonne la tâche : planifie d’abord, délègue l’implémentation à un sous-agent rédacteur, délègue des tests ciblés, demande une revue indépendante après les tests, corrige les points bloquants (max 3 itérations), puis rends compte des fichiers modifiés, du verdict de revue et des résultats de tests. Utilise toujours les outils de délégation aux sous-agents intégrés à l’application hôte afin que les sous-agents s’exécutent comme threads enfants visibles ; n’utilise jamais de wrappers externes cachés ni de sous-agents cachés. Délègue les rôles en lecture seule en mode lecture seule. Utilise le mappage des modèles de tâches du panneau.",
        explorer: "Explore le code en lecture seule : cartographie les fichiers, symboles, dépendances, tests existants et risques pertinents. Rend des constats concis avec fichier:ligne. Ne modifie pas de fichiers et n’exécute pas de commandes qui changent l’état.",
        tester: "Écris et exécute des tests ciblés pour le comportement modifié : cas nominal, cas limites et régressions. Trouve le code concerné et les tests existants ; ne refactorise pas le code de production sauf si un bug clair empêche de tester — signale-le plutôt. Exécute la vraie commande de test et indique la commande et les compteurs réussis/échoués.",
      },
    },
    ja: {
      chipMode: "モード: {mode}",
      chipAuto: "モード: Auto · {category}",
      chipAria: "コーディングモード: {mode}",
      chipFlash: "モデルを切り替え中…",
      menuAria: "コーディングモード",
      menuPanel: "モデルとプロンプトを設定…",
      headerAria: "コーディングモード",
      headerTitle: "コーディングモード — モデルとプロンプト",
      panelTitle: "コーディングモード",
      panelSubtitle: "タスクに応じたモデルとプロンプト",
      close: "閉じる",
      sectionMode: "モード",
      sectionModels: "タスク別モデル",
      sectionPrompt: "プロンプト",
      refresh: "更新",
      refreshTitle: "ピッカーからモデル一覧を更新",
      loadingModels: "モデルを読み込み中…",
      chooseModel: "— モデルを選択 —",
      modelFor: "モデル:",
      pickModelTitle: "T3 のピッカーでモデルを選択",
      choosePrompt: "プロンプトを選択",
      promptOptionSuffix: "モードのプロンプト",
      promptAria: "プロンプト本文",
      insertMessage: "メッセージに挿入",
      replaceMessage: "メッセージを置換",
      restoreDefault: "デフォルトに戻す",
      promptHint: "プロンプトはメッセージ欄に挿入されます。送信前に編集できます。",
      panelFooter: "Auto モードはメッセージからタスクの種類を検出してモデルを切り替えます。設定はこのクライアントにローカル保存されます。",
      autoDetected: "Auto 検出: {category}",
      addMode: "モードを追加",
      deleteMode: "削除",
      modeName: "名前",
      modeDesc: "説明",
      modePrompt: "デフォルトのプロンプト",
      addConfirm: "追加",
      cancel: "キャンセル",
      nameRequired: "名前は必須です",
      sectionAccess: "アクセスと MCP",
      columnMode: "モード",
      roTitle: "読み取り専用：ファイルを変更したり、状態を変えるコマンドを実行したりしないでください。",
      mcpAria: "MCP アクセス",
      mcpInherit: "継承",
      mcpAllow: "オン",
      mcpOff: "オフ",
      accessHint: "RO と MCP の制約は、挿入時にプロンプトへ追加されます。",
      constraintReadOnly: "読み取り専用モード：ファイルを変更したり状態を変えるコマンドを実行したりせず、読む・分析する・計画することだけを行ってください。",
      constraintDelegateReadOnly: "ユーザーが明示的に実装を求めない限り、すべてのサブエージェントを読み取り専用モードで委任してください。",
      delegationModels: "タスク別モデルマッピング（各タスクに適したプロバイダーとモデルを使用）：",
      constraintMcpAllow: "MCP サーバーとツールを使用できます。",
      constraintMcpOff: "MCP サーバーやツールを使用しないでください。",
      categories: { plan: "計画 / 分析", code: "コード / 実装", review: "レビュー / デバッグ", fast: "高速 / 簡単", orchestrator: "オーケストレーター / サブエージェント", explorer: "エクスプローラー / 読み取り専用", tester: "テスター / テスト" },
      modes: {
        auto: { label: "Auto", desc: "メッセージからタスクの種類を検出し、モデルを選びます。" },
        plan: { label: "計画", desc: "コーディング前の計画、設計、分析。" },
        code: { label: "コード", desc: "実装、リファクタリング、コード変更。" },
        review: { label: "レビュー", desc: "コードレビュー、デバッグ、テスト、セキュリティ。" },
        fast: { label: "高速", desc: "素早い簡単な変更と短い回答。" },
        orchestrator: { label: "オーケストレーター", desc: "サブエージェントにサブタスクを委任する単一の調整モデル。" },
        explorer: { label: "エクスプローラー", desc: "読み取り専用のコード調査：ファイル、シンボル、依存関係、テスト、リスクを把握します。" },
        tester: { label: "テスター", desc: "変更に対する焦点を絞ったテストを作成・実行します（正常系、エッジケース、回帰）。本番コードはリファクタリングしません。" },
      },
      prompts: {
        auto: "タスクを簡単に分類し、最適な方法で対応してください。",
        plan: "まずタスクを分析し、手順を段階的に提示してください。実装を頼むまでファイルは編集しないでください。",
        code: "変更をコードに直接実装してください。プロジェクトの規約に従い、テストを追加または更新して結果を確認してください。",
        review: "バグ、リグレッション、セキュリティ、エッジケースを観点にコードをレビューし、場所と修正案を具体的に示してください。",
        fast: "シンプルですぐ終わる変更を行い、余計な分析なしで簡潔に回答してください。",
        orchestrator: "タスクを調整してください：まず計画し、実装を writer サブエージェントに委任し、焦点を絞ったテストを委任し、テスト後に独立したレビューを依頼し、ブロッキング課題を修正し（最大 3 回）、変更ファイル、レビュー判定、テスト結果を報告してください。サブエージェントが可視の子スレッドとして実行されるよう、常にホストアプリの組み込みサブエージェント委任ツールを使用してください。隠れた外部ラッパーや隠れたサブエージェントは決して使用しないでください。読み取り専用の役割は読み取り専用モードで委任してください。パネルのタスク別モデルマッピングを使用してください。",
        explorer: "コードベースを読み取り専用で調査してください。関連するファイル、シンボル、依存関係、既存テスト、リスクを把握し、file:line 付きで簡潔に報告してください。ファイルを変更したり、状態を変えるコマンドを実行したりしないでください。",
        tester: "変更された動作に対する焦点を絞ったテストを作成して実行してください：正常系、エッジケース、回帰。影響を受けるコードと既存テストを特定し、明確なバグがテストを妨げる場合を除き、本番コードをリファクタリングせず、その場合は報告してください。実際のテストコマンドを実行し、コマンドと成功/失敗件数を報告してください。",
      },
    },
    ko: {
      chipMode: "모드: {mode}",
      chipAuto: "모드: Auto · {category}",
      chipAria: "코딩 모드: {mode}",
      chipFlash: "모델 변경 중…",
      menuAria: "코딩 모드",
      menuPanel: "모델 및 프롬프트 설정…",
      headerAria: "코딩 모드",
      headerTitle: "코딩 모드 — 모델 및 프롬프트",
      panelTitle: "코딩 모드",
      panelSubtitle: "작업에 맞는 모델과 프롬프트",
      close: "닫기",
      sectionMode: "모드",
      sectionModels: "작업별 모델",
      sectionPrompt: "프롬프트",
      refresh: "새로고침",
      refreshTitle: "선택기에서 모델 목록 새로고침",
      loadingModels: "모델 불러오는 중…",
      chooseModel: "— 모델 선택 —",
      modelFor: "모델:",
      pickModelTitle: "T3 선택기에서 모델 선택",
      choosePrompt: "프롬프트 선택",
      promptOptionSuffix: "모드 프롬프트",
      promptAria: "프롬프트 내용",
      insertMessage: "메시지에 삽입",
      replaceMessage: "메시지 대체",
      restoreDefault: "기본값 복원",
      promptHint: "프롬프트가 메시지 입력란에 삽입됩니다. 보내기 전에 수정할 수 있습니다.",
      panelFooter: "Auto 모드는 메시지에서 작업 유형을 감지해 모델을 전환합니다. 설정은 이 클라이언트에 로컬로 저장됩니다.",
      autoDetected: "Auto 감지: {category}",
      addMode: "모드 추가",
      deleteMode: "삭제",
      modeName: "이름",
      modeDesc: "설명",
      modePrompt: "기본 프롬프트",
      addConfirm: "추가",
      cancel: "취소",
      nameRequired: "이름은 필수입니다",
      sectionAccess: "접근 및 MCP",
      columnMode: "모드",
      roTitle: "읽기 전용: 파일을 수정하거나 상태를 변경하는 명령을 실행하지 마세요.",
      mcpAria: "MCP 접근",
      mcpInherit: "상속",
      mcpAllow: "켜기",
      mcpOff: "끄기",
      accessHint: "RO 및 MCP 제약은 삽입 시 프롬프트에 추가됩니다.",
      constraintReadOnly: "읽기 전용 모드: 파일을 수정하거나 상태를 변경하는 명령을 실행하지 말고 읽기, 분석, 계획만 하세요.",
      constraintDelegateReadOnly: "사용자가 명시적으로 구현을 요청하지 않는 한 모든 서브에이전트를 읽기 전용 모드로 위임하세요.",
      delegationModels: "작업별 모델 매핑(각 작업에 맞는 제공자와 모델을 사용):",
      constraintMcpAllow: "MCP 서버와 도구를 사용할 수 있습니다.",
      constraintMcpOff: "MCP 서버나 도구를 사용하지 마세요.",
      categories: { plan: "계획 / 분석", code: "코드 / 구현", review: "리뷰 / 디버그", fast: "빠름 / 간단", orchestrator: "오케스트레이터 / 서브에이전트", explorer: "탐색기 / 읽기 전용", tester: "테스터 / 테스트" },
      modes: {
        auto: { label: "Auto", desc: "메시지에서 작업 유형을 감지하고 모델을 선택합니다." },
        plan: { label: "계획", desc: "코딩 전 계획, 설계, 분석." },
        code: { label: "코드", desc: "구현, 리팩터링, 코드 변경." },
        review: { label: "리뷰", desc: "코드 리뷰, 디버깅, 테스트, 보안." },
        fast: { label: "빠름", desc: "빠르고 간단한 변경과 짧은 답변." },
        orchestrator: { label: "오케스트레이터", desc: "서브에이전트에게 하위 작업을 위임하는 단일 조정 모델." },
        explorer: { label: "탐색기", desc: "읽기 전용 코드 탐색: 파일, 심볼, 의존성, 테스트, 위험을 파악합니다." },
        tester: { label: "테스터", desc: "변경 사항에 대한 집중 테스트를 작성하고 실행합니다(정상 경로, 경계 사례, 회귀). 프로덕션 코드는 리팩터링하지 않습니다." },
      },
      prompts: {
        auto: "작업을 간단히 분류하고 가장 적절한 방법으로 처리하세요.",
        plan: "먼저 작업을 분석하고 단계별 계획을 제시하세요. 구현을 요청하기 전까지 파일을 수정하지 마세요.",
        code: "변경 사항을 코드에 직접 구현하세요. 프로젝트 규칙을 따르고 테스트를 추가하거나 갱신한 뒤 결과를 확인하세요.",
        review: "버그, 회귀, 보안 문제, 경계 조건을 중심으로 코드를 검토하고 위치와 수정 제안을 구체적으로 제시하세요.",
        fast: "간단하고 빠른 변경을 수행하고 불필요한 분석 없이 간결하게 답하세요.",
        orchestrator: "작업을 조정하세요: 먼저 계획하고, 구현을 writer 서브에이전트에게 위임하고, 집중 테스트를 위임하고, 테스트 후 독립 리뷰를 요청하고, 블로킹 문제를 수정한 뒤(최대 3회), 변경된 파일, 리뷰 판정, 테스트 결과를 보고하세요. 서브에이전트가 보이는 하위 스레드로 실행되도록 항상 호스트 앱의 내장 서브에이전트 위임 도구를 사용하세요. 숨겨진 외부 래퍼나 숨겨진 서브에이전트를 사용하지 마세요. 읽기 전용 역할은 읽기 전용 모드로 위임하세요. 패널의 작업별 모델 매핑을 사용하세요.",
        explorer: "코드베이스를 읽기 전용으로 탐색하세요. 관련 파일, 심볼, 의존성, 기존 테스트, 위험을 파악하고 file:line과 함께 간결하게 보고하세요. 파일을 수정하거나 상태를 변경하는 명령을 실행하지 마세요.",
        tester: "변경된 동작에 대한 집중 테스트를 작성하고 실행하세요: 정상 경로, 경계 사례, 회귀. 영향을 받는 코드와 기존 테스트를 찾고, 명확한 버그가 테스트를 막지 않는 한 프로덕션 코드를 리팩터링하지 말고 그 경우 보고하세요. 실제 테스트 명령을 실행하고 명령과 통과/실패 수를 보고하세요.",
      },
    },
    "pt-BR": {
      chipMode: "Modo: {mode}",
      chipAuto: "Modo: Auto · {category}",
      chipAria: "Modo de programação: {mode}",
      chipFlash: "Trocando modelo…",
      menuAria: "Modo de programação",
      menuPanel: "Definir modelos e prompts…",
      headerAria: "Modos de programação",
      headerTitle: "Modos de programação — modelos e prompts",
      panelTitle: "Modos de programação",
      panelSubtitle: "Modelo e prompt para a tarefa",
      close: "Fechar",
      sectionMode: "Modo",
      sectionModels: "Modelos por tarefa",
      sectionPrompt: "Prompt",
      refresh: "Atualizar",
      refreshTitle: "Atualizar lista de modelos pelo seletor",
      loadingModels: "Carregando modelos…",
      chooseModel: "— escolha um modelo —",
      modelFor: "Modelo para",
      pickModelTitle: "Escolha um modelo no seletor do T3",
      choosePrompt: "Escolha o prompt",
      promptOptionSuffix: "prompt do modo",
      promptAria: "Texto do prompt",
      insertMessage: "Inserir na mensagem",
      replaceMessage: "Substituir mensagem",
      restoreDefault: "Restaurar padrão",
      promptHint: "O prompt será inserido no campo da mensagem — você pode editá-lo antes de enviar.",
      panelFooter: "O modo Auto detecta o tipo de tarefa na mensagem e troca o modelo. As configurações são salvas localmente neste cliente.",
      autoDetected: "Auto detectou: {category}",
      addMode: "Adicionar modo",
      deleteMode: "Excluir",
      modeName: "Nome",
      modeDesc: "Descrição",
      modePrompt: "Prompt padrão",
      addConfirm: "Adicionar",
      cancel: "Cancelar",
      nameRequired: "O nome é obrigatório",
      sectionAccess: "Acesso e MCP",
      columnMode: "Modo",
      roTitle: "Somente leitura: não modifique arquivos nem execute comandos que alterem o estado.",
      mcpAria: "Acesso ao MCP",
      mcpInherit: "Herdar",
      mcpAllow: "Ativado",
      mcpOff: "Desativado",
      accessHint: "As restrições de RO e MCP são anexadas ao prompt ao inserir.",
      constraintReadOnly: "Modo somente leitura: não modifique arquivos nem execute comandos que alterem o estado; apenas leia, analise e planeje.",
      constraintDelegateReadOnly: "Delegue cada subagente em modo somente leitura a menos que o usuário peça explicitamente a implementação.",
      delegationModels: "Mapeamento de modelos de tarefas (use o provedor e o modelo correspondentes para cada tarefa):",
      constraintMcpAllow: "Você pode usar servidores e ferramentas MCP.",
      constraintMcpOff: "Não use servidores nem ferramentas MCP.",
      categories: { plan: "Plano / análise", code: "Código / implementação", review: "Revisão / depuração", fast: "Rápido / simples", orchestrator: "Orquestrador / subagentes", explorer: "Explorador / somente leitura", tester: "Testador / testes" },
      modes: {
        auto: { label: "Auto", desc: "Detecta o tipo de tarefa na mensagem e escolhe o modelo." },
        plan: { label: "Plano", desc: "Planejamento, arquitetura e análise antes de codar." },
        code: { label: "Código", desc: "Implementação, refatoração, alterações de código." },
        review: { label: "Revisão", desc: "Revisão de código, depuração, testes, segurança." },
        fast: { label: "Rápido", desc: "Alterações simples e rápidas e respostas curtas." },
        orchestrator: { label: "Orquestrador", desc: "Um modelo coordenador que delega subtarefas para subagentes." },
        explorer: { label: "Explorador", desc: "Reconhecimento de código somente leitura: mapeia arquivos, símbolos, dependências, testes e riscos." },
        tester: { label: "Testador", desc: "Escreve e executa testes focados para a mudança: caminho feliz, casos de borda, regressões. Não refatora código de produção." },
      },
      prompts: {
        auto: "Classifique brevemente a tarefa e resolva da melhor forma.",
        plan: "Primeiro analise a tarefa e apresente um plano passo a passo. Não edite arquivos até que eu peça a implementação.",
        code: "Implemente a mudança diretamente no código. Siga as convenções do projeto, adicione ou atualize testes e verifique o resultado.",
        review: "Revise o código em busca de bugs, regressões, problemas de segurança e casos de borda. Dê achados concretos com localização e correção sugerida.",
        fast: "Faça uma alteração simples e rápida. Responda de forma concisa, sem análise desnecessária.",
        orchestrator: "Coordene a tarefa: planeje primeiro, delegue a implementação a um subagente redator, delegue testes focados, solicite uma revisão independente após os testes, corrija os problemas bloqueantes (máx. 3 iterações) e, em seguida, informe arquivos alterados, veredito da revisão e resultados dos testes. Use sempre as ferramentas integradas de delegação a subagentes do aplicativo anfitrião para que os subagentes sejam executados como threads filhos visíveis; nunca use wrappers externos ocultos nem subagentes ocultos. Delegue papéis somente leitura em modo somente leitura. Use o mapeamento de modelos de tarefas do painel.",
        explorer: "Explore o código somente para leitura: mapeie arquivos relevantes, símbolos, dependências, testes existentes e riscos. Reporte achados concisos com arquivo:linha. Não modifique arquivos nem execute comandos que alterem o estado.",
        tester: "Escreva e execute testes focados para o comportamento alterado: caminho feliz, casos de borda e regressões. Encontre o código afetado e os testes existentes; não refatore código de produção, a menos que um bug claro impeça o teste — reporte-o em vez disso. Execute o comando real de testes e informe o comando e as contagens de aprovados/falhos.",
      },
    },
    ru: {
      chipMode: "Режим: {mode}",
      chipAuto: "Режим: Auto · {category}",
      chipAria: "Режим программирования: {mode}",
      chipFlash: "Смена модели…",
      menuAria: "Режим программирования",
      menuPanel: "Настроить модели и промпты…",
      headerAria: "Режимы программирования",
      headerTitle: "Режимы программирования — модели и промпты",
      panelTitle: "Режимы программирования",
      panelSubtitle: "Модель и промпт под задачу",
      close: "Закрыть",
      sectionMode: "Режим",
      sectionModels: "Модели для задач",
      sectionPrompt: "Промпт",
      refresh: "Обновить",
      refreshTitle: "Обновить список моделей из пикера",
      loadingModels: "Загрузка моделей…",
      chooseModel: "— выберите модель —",
      modelFor: "Модель для",
      pickModelTitle: "Выбрать модель в пикере T3",
      choosePrompt: "Выберите промпт",
      promptOptionSuffix: "промпт режима",
      promptAria: "Текст промпта",
      insertMessage: "Вставить в сообщение",
      replaceMessage: "Заменить сообщение",
      restoreDefault: "Сбросить по умолчанию",
      promptHint: "Промпт будет вставлен в поле сообщения — его можно отредактировать перед отправкой.",
      panelFooter: "Режим Auto определяет тип задачи по тексту сообщения и переключает модель. Настройки сохраняются локально в этом клиенте.",
      autoDetected: "Auto определил: {category}",
      addMode: "Добавить режим",
      deleteMode: "Удалить",
      modeName: "Название",
      modeDesc: "Описание",
      modePrompt: "Промпт по умолчанию",
      addConfirm: "Добавить",
      cancel: "Отмена",
      nameRequired: "Укажите название",
      sectionAccess: "Доступ и MCP",
      columnMode: "Режим",
      roTitle: "Только чтение: не изменяйте файлы и не запускайте команды, меняющие состояние.",
      mcpAria: "Доступ к MCP",
      mcpInherit: "Наследовать",
      mcpAllow: "Вкл.",
      mcpOff: "Выкл.",
      accessHint: "Ограничения RO и MCP добавляются к промпту при вставке.",
      constraintReadOnly: "Режим только чтения: не изменяйте файлы и не запускайте команды, меняющие состояние; только читайте, анализируйте и планируйте.",
      constraintDelegateReadOnly: "Делегируй каждому субагенту режим только чтения, если пользователь явно не попросил реализацию.",
      delegationModels: "Маппинг моделей задач (используй соответствующего провайдера и модель для каждой задачи):",
      constraintMcpAllow: "Ты можешь использовать серверы и инструменты MCP.",
      constraintMcpOff: "Не используй серверы и инструменты MCP.",
      categories: { plan: "План / анализ", code: "Код / реализация", review: "Ревью / отладка", fast: "Быстро / просто", orchestrator: "Оркестратор / субагенты", explorer: "Исследователь / только чтение", tester: "Тестировщик / тесты" },
      modes: {
        auto: { label: "Auto", desc: "Определяет тип задачи по сообщению и выбирает модель." },
        plan: { label: "План", desc: "Планирование, архитектура, анализ перед кодом." },
        code: { label: "Код", desc: "Реализация, рефакторинг, изменения кода." },
        review: { label: "Ревью", desc: "Ревью кода, отладка, тесты, безопасность." },
        fast: { label: "Быстро", desc: "Простые быстрые изменения и короткие ответы." },
        orchestrator: { label: "Оркестратор", desc: "Единая модель-координатор, делегирующая подзадачи субагентам." },
        explorer: { label: "Исследователь", desc: "Разведка кода только для чтения: файлы, символы, зависимости, тесты и риски." },
        tester: { label: "Тестировщик", desc: "Пишет и запускает сфокусированные тесты на изменение: happy path, краевые случаи, регрессии. Не рефакторит продакшн-код." },
      },
      prompts: {
        auto: "Кратко классифицируй задачу и выполни её наилучшим образом.",
        plan: "Сначала проанализируй задачу и предложи пошаговый план. Не редактируй файлы, пока я не попрошу реализацию.",
        code: "Реализуй изменение прямо в коде. Следуй соглашениям проекта, добавь или обнови тесты и проверь результат.",
        review: "Проверь код на ошибки, регрессии, проблемы безопасности и краевые случаи. Дай конкретные замечания с адресом и предложенным исправлением.",
        fast: "Внеси простое быстрое изменение. Отвечай кратко, без лишнего анализа.",
        orchestrator: "Координируй задачу: сначала составь план, поручи реализацию субагенту-писателю, поручи сфокусированные тесты, запроси независимое ревью после тестов, исправь блокирующие замечания (максимум 3 итерации), затем отчитайся об изменённых файлах, вердикте ревью и результатах тестов. Всегда используй встроенные инструменты делегирования субагентам хост-приложения, чтобы субагенты работали как видимые дочерние потоки; никогда не используй скрытые внешние обёртки или скрытых субагентов. Роли только для чтения делегируй в режиме только чтения. Используй маппинг моделей задач из панели.",
        explorer: "Исследуй кодовую базу только для чтения: собери релевантные файлы, символы, зависимости, существующие тесты и риски. Сообщай краткие находки с file:line. Не изменяй файлы и не запускай команды, меняющие состояние.",
        tester: "Напиши и запусти сфокусированные тесты на изменённое поведение: happy path, краевые случаи и регрессии. Найди затронутый код и существующие тесты; не рефактори продакшн-код, если только явная ошибка не мешает тестированию — тогда сообщи о ней. Запусти реальную команду тестов и укажи команду и число успешных/неуспешных.",
      },
    },
    sv: {
      chipMode: "Läge: {mode}",
      chipAuto: "Läge: Auto · {category}",
      chipAria: "Kodläge: {mode}",
      chipFlash: "Byter modell…",
      menuAria: "Kodläge",
      menuPanel: "Ställ in modeller och prompter…",
      headerAria: "Kodlägen",
      headerTitle: "Kodlägen — modeller och prompter",
      panelTitle: "Kodlägen",
      panelSubtitle: "Modell och prompt för uppgiften",
      close: "Stäng",
      sectionMode: "Läge",
      sectionModels: "Modeller för uppgifter",
      sectionPrompt: "Prompt",
      refresh: "Uppdatera",
      refreshTitle: "Uppdatera modellistan från väljaren",
      loadingModels: "Laddar modeller…",
      chooseModel: "— välj en modell —",
      modelFor: "Modell för",
      pickModelTitle: "Välj en modell i T3-väljaren",
      choosePrompt: "Välj prompt",
      promptOptionSuffix: "lägesprompt",
      promptAria: "Prompttext",
      insertMessage: "Infoga i meddelande",
      replaceMessage: "Ersätt meddelande",
      restoreDefault: "Återställ standard",
      promptHint: "Promptern infogas i meddelandefältet — du kan redigera den innan du skickar.",
      panelFooter: "Auto-läget identifierar uppgiftstypen från meddelandet och byter modell. Inställningar sparas lokalt i den här klienten.",
      autoDetected: "Auto identifierade: {category}",
      addMode: "Lägg till läge",
      deleteMode: "Ta bort",
      modeName: "Namn",
      modeDesc: "Beskrivning",
      modePrompt: "Standardprompt",
      addConfirm: "Lägg till",
      cancel: "Avbryt",
      nameRequired: "Namn krävs",
      sectionAccess: "Åtkomst och MCP",
      columnMode: "Läge",
      roTitle: "Endast läsning: ändra inte filer och kör inga tillståndsändrande kommandon.",
      mcpAria: "MCP-åtkomst",
      mcpInherit: "Ärv",
      mcpAllow: "På",
      mcpOff: "Av",
      accessHint: "RO- och MCP-regler läggs till i prompten när den infogas.",
      constraintReadOnly: "Endast läsning: ändra inte filer och kör inga tillståndsändrande kommandon; läs, analysera och planera bara.",
      constraintDelegateReadOnly: "Delegera varje underagent i endast läsning om inte användaren uttryckligen ber om implementation.",
      delegationModels: "Uppgiftsmodellmappning (använd matchande leverantör och modell för varje uppgift):",
      constraintMcpAllow: "Du får använda MCP-servrar och verktyg.",
      constraintMcpOff: "Använd inte MCP-servrar eller verktyg.",
      categories: { plan: "Plan / analys", code: "Kod / implementering", review: "Granskning / felsökning", fast: "Snabb / enkel", orchestrator: "Orkestrerare / underagenter", explorer: "Utforskare / skrivskyddat", tester: "Testare / tester" },
      modes: {
        auto: { label: "Auto", desc: "Identifierar uppgiftstypen från meddelandet och väljer modell." },
        plan: { label: "Plan", desc: "Planering, arkitektur, analys innan kodning." },
        code: { label: "Kod", desc: "Implementering, refaktorering, kodändringar." },
        review: { label: "Granskning", desc: "Kodgranskning, felsökning, tester, säkerhet." },
        fast: { label: "Snabb", desc: "Snabba enkla ändringar och korta svar." },
        orchestrator: { label: "Orkestrerare", desc: "En samordnande modell som delegerar deluppgifter till underagenter." },
        explorer: { label: "Utforskare", desc: "Skrivskyddad kodkartläggning: filer, symboler, beroenden, tester och risker." },
        tester: { label: "Testare", desc: "Skriver och kör fokuserade tester för ändringen: happy path, kantfall, regressioner. Refaktorerar inte produktionskod." },
      },
      prompts: {
        auto: "Klassificera uppgiften kort och hantera den på bästa sätt.",
        plan: "Analysera först uppgiften och presentera en steg-för-steg-plan. Redigera inte filer förrän jag ber om implementation.",
        code: "Implementera ändringen direkt i koden. Följ projektets konventioner, lägg till eller uppdatera tester och verifiera resultatet.",
        review: "Granska koden efter buggar, regressioner, säkerhetsproblem och kantfall. Ge konkreta fynd med plats och föreslagen rättning.",
        fast: "Gör en enkel, snabb ändring. Svara kortfattat utan onödig analys.",
        orchestrator: "Samordna uppgiften: planera först, delegera implementation till en writer-underagent, delegera fokuserade tester, begär en oberoende granskning efter testerna, åtgärda blockerande punkter (max 3 iterationer) och rapportera sedan ändrade filer, granskningsomdöme och testresultat. Använd alltid värdapplikationens inbyggda verktyg för underagentsdelegering så att underagenter körs som synliga barntrådar; använd aldrig dolda externa omslag eller dolda underagenter. Delegera skrivskyddade roller i skrivskyddat läge. Använd uppgiftsmodellmappningen från panelen.",
        explorer: "Utforska kodbasen skrivskyddat: kartlägg relevanta filer, symboler, beroenden, befintliga tester och risker. Rapportera kortfattat med fil:rad. Ändra inte filer och kör inga tillståndsändrande kommandon.",
        tester: "Skriv och kör fokuserade tester för det ändrade beteendet: happy path, kantfall och regressioner. Hitta påverkad kod och befintliga tester; refaktorera inte produktionskod om inte en tydlig bugg hindrar testning—rapportera den i stället. Kör det riktiga testkommandot och rapportera kommando samt godkända/underkända antal.",
      },
    },
    zh: {
      chipMode: "模式：{mode}",
      chipAuto: "模式：Auto · {category}",
      chipAria: "编码模式：{mode}",
      chipFlash: "正在切换模型…",
      menuAria: "编码模式",
      menuPanel: "设置模型和提示词…",
      headerAria: "编码模式",
      headerTitle: "编码模式 — 模型和提示词",
      panelTitle: "编码模式",
      panelSubtitle: "为任务选择模型和提示词",
      close: "关闭",
      sectionMode: "模式",
      sectionModels: "按任务选择模型",
      sectionPrompt: "提示词",
      refresh: "刷新",
      refreshTitle: "从选择器刷新模型列表",
      loadingModels: "正在加载模型…",
      chooseModel: "— 选择模型 —",
      modelFor: "模型用于",
      pickModelTitle: "在 T3 选择器中选择模型",
      choosePrompt: "选择提示词",
      promptOptionSuffix: "模式提示词",
      promptAria: "提示词内容",
      insertMessage: "插入到消息",
      replaceMessage: "替换消息",
      restoreDefault: "恢复默认",
      promptHint: "提示词将插入到消息输入框，你可以在发送前编辑。",
      panelFooter: "Auto 模式会根据消息内容识别任务类型并切换模型。设置保存在此客户端本地。",
      autoDetected: "Auto 识别为：{category}",
      addMode: "添加模式",
      deleteMode: "删除",
      modeName: "名称",
      modeDesc: "描述",
      modePrompt: "默认提示词",
      addConfirm: "添加",
      cancel: "取消",
      nameRequired: "名称不能为空",
      sectionAccess: "访问与 MCP",
      columnMode: "模式",
      roTitle: "只读：不要修改文件或运行会改变状态的命令。",
      mcpAria: "MCP 访问",
      mcpInherit: "继承",
      mcpAllow: "开启",
      mcpOff: "关闭",
      accessHint: "插入时会将 RO 和 MCP 约束追加到提示词中。",
      constraintReadOnly: "只读模式：不要修改文件或运行会改变状态的命令，只进行阅读、分析和规划。",
      constraintDelegateReadOnly: "除非用户明确要求实现，否则将所有子代理都按只读模式委派。",
      delegationModels: "任务模型映射（为每项任务使用匹配的提供商和模型）：",
      constraintMcpAllow: "你可以使用 MCP 服务器和工具。",
      constraintMcpOff: "不要使用 MCP 服务器或工具。",
      categories: { plan: "计划 / 分析", code: "代码 / 实现", review: "审查 / 调试", fast: "快速 / 简单", orchestrator: "编排器 / 子代理", explorer: "探索器 / 只读", tester: "测试员 / 测试" },
      modes: {
        auto: { label: "Auto", desc: "根据消息内容识别任务类型并选择模型。" },
        plan: { label: "计划", desc: "编码前的规划、架构和分析。" },
        code: { label: "代码", desc: "实现、重构和代码修改。" },
        review: { label: "审查", desc: "代码审查、调试、测试和安全。" },
        fast: { label: "快速", desc: "快速简单修改和简短回答。" },
        orchestrator: { label: "编排器", desc: "单个协调模型，将子任务委派给子代理。" },
        explorer: { label: "探索器", desc: "只读代码勘察：梳理文件、符号、依赖、测试和风险。" },
        tester: { label: "测试员", desc: "为改动编写并运行聚焦测试：正常路径、边界情况、回归。不重构生产代码。" },
      },
      prompts: {
        auto: "简要分类任务并以最佳方式完成。",
        plan: "先分析任务并给出分步计划。在我要求实现之前不要编辑文件。",
        code: "直接在代码中实现更改。遵循项目约定，添加或更新测试并验证结果。",
        review: "检查代码中的错误、回归、安全问题和边界情况。给出包含位置和修复建议的具体发现。",
        fast: "进行简单快速的更改。回答简洁，不做多余分析。",
        orchestrator: "协调任务：先规划，将实现委派给 writer 子代理，委派聚焦测试，在测试后请求独立审查，修复阻塞问题（最多 3 轮），然后报告变更文件、审查结论和测试结果。始终使用宿主应用内置的子代理委派工具，使子代理作为可见子线程运行；绝不使用隐藏的外部包装器或隐藏子代理。只读角色以只读模式委派。使用面板中的任务模型映射。",
        explorer: "以只读方式探索代码库：梳理相关文件、符号、依赖、现有测试和风险。用 file:line 简洁报告发现。不要修改文件或运行会改变状态的命令。",
        tester: "为变更后的行为编写并运行聚焦测试：正常路径、边界情况和回归。找到受影响的代码和现有测试；除非明确的错误阻碍测试，否则不要重构生产代码——改为报告它。运行真实测试命令，并报告命令及通过/失败数量。",
      },
    },
  };

  // Runtime-only host delegation directive for Orchestrator effective prompts.
  // Kept outside MESSAGES and default prompts so default/example prompt privacy stays generic.
  const HOST_DELEGATION_DIRECTIVE_EN =
    "HOST DELEGATION DIRECTIVE (overrides generic delegation wording):\n" +
    "(1) For EVERY subagent delegation ALWAYS use the host T3 tool 'delegate_task' with an explicit target object — INCLUDING children that target the SAME provider as the current session model; this mode instruction overrides the host/default preference for provider-native subagent tools. NEVER use provider-native delegation tools such as 'subagent' / Task / Agent, 'task', or 'spawn_agent' — they are single-provider only and silently run the wrong model for other providers.\n" +
    "(2) Read the exact ids from each mapping target above: text in parentheses 'provider/model' means target.providerInstanceId = provider (before the first slash) and target.model = model (everything after the first slash; handles multi-slash ids like opencode/opencode-go/deepseek-v4.1-flash). Verify that providerInstanceId exists in the orchestrator_capabilities providers list (match by driverKind if the instance id differs); if it is unavailable, say so and never invent an id. If a mapping target is shown as (unmapped: ...), do not guess — resolve it via orchestrator_capabilities or report it as unavailable. When switching provider, pass target.options: [] (or {}) to clear inherited parent options unless the mapping specifies options.\n" +
    "    Example: 'Gemini Hydrogen (antigravity/gemini-4-hydrogen)' -> target: {\"providerInstanceId\":\"antigravity\",\"model\":\"gemini-4-hydrogen\"}.\n" +
    "(3) Pass role (implementation | review | test | research | design | general) and interactionMode: \"plan\" for read-only roles — e.g. Plan/Review/Explorer -> interactionMode: \"plan\" with role research/review/design as appropriate, Code -> implementation, Tester -> test, Fast -> general; isolation: \"shared\" unless a separate worktree is needed, and matching options when the mapping indicates them.\n" +
    "(4) Call orchestrator_capabilities once per thread before the first delegation (call it again only after an error or a provider change).\n" +
    "(5) If a line lists 2+ main targets with [main: run all], issue 2+ SEPARATE delegate_task calls in the same parallel batch (one per target); never pick one, never wait for one before starting the next, never use native subagent/task tools as a substitute.\n" +
    "(6) Only if a delegate_task fails or its model is unavailable, retry that delegation with the next listed failover target.\n" +
    "(7) When starting delegates, use descriptive titles including the model name so the visible child thread shows the actual target model.";
  const HOST_DELEGATION_DIRECTIVE_PL =
    "DYREKTYWA DELEGACJI HOSTA (nadpisuje ogólne sformułowania o delegacji):\n" +
    "(1) Do KAŻDEJ delegacji subagentów ZAWSZE używaj narzędzia hosta T3 'delegate_task' z jawnym obiektem target — RÓWNIEŻ dla dzieci kierowanych na TEGO SAMEGO providera co model bieżącej sesji; ta instrukcja trybu nadpisuje preferencję hosta/domyślną dla natywnych narzędzi subagentów providera. NIGDY nie używaj natywnych narzędzi delegacji providera, takich jak 'subagent' / Task / Agent, 'task' lub 'spawn_agent' — obsługują tylko jednego providera i po cichu uruchomią zły model dla innych providerów.\n" +
    "(2) Odczytaj dokładne identyfikatory z każdego celu mapowania powyżej: tekst w nawiasie 'provider/model' oznacza target.providerInstanceId = provider (przed pierwszym ukośnikiem) i target.model = model (wszystko po pierwszym ukośniku; obsługuje identyfikatory z wieloma ukośnikami, np. opencode/opencode-go/deepseek-v4.1-flash). Sprawdź, czy providerInstanceId istnieje na liście providerów orchestrator_capabilities (dopasuj po driverKind, jeśli identyfikator instancji się różni); jeśli jest niedostępny, powiedz to i nigdy nie wymyślaj identyfikatora. Jeśli cel mapowania jest pokazany jako (unmapped: ...), nie zgaduj — rozstrzygnij go przez orchestrator_capabilities albo zgłoś jako niedostępny. Przy zmianie providera przekaż target.options: [] (lub {}) aby wyczyścić odziedziczone opcje rodzica, chyba że mapowanie wskazuje opcje.\n" +
    "    Przykład: 'Gemini Hydrogen (antigravity/gemini-4-hydrogen)' -> target: {\"providerInstanceId\":\"antigravity\",\"model\":\"gemini-4-hydrogen\"}.\n" +
    "(3) Przekazuj role (implementation | review | test | research | design | general) i interactionMode: \"plan\" dla ról tylko do odczytu — np. Plan/Review/Explorer -> interactionMode: \"plan\" z rolą research/review/design stosownie do zadania, Code -> implementation, Tester -> test, Fast -> general; isolation: \"shared\" chyba że potrzebny jest osobny worktree, oraz pasujące opcje, gdy mapowanie je wskazuje.\n" +
    "(4) Wywołaj orchestrator_capabilities raz na wątek przed pierwszą delegacją (wywołaj ponownie tylko po błędzie lub zmianie providera).\n" +
    "(5) Jeśli linia wymienia 2+ głównych celów ze znacznikiem [main: run all], wykonaj 2+ OSOBNYCH wywołań delegate_task w tym samym równoległym batchu (jedno na cel); nigdy nie wybieraj jednego, nigdy nie czekaj na jeden przed startem kolejnego, nigdy nie używaj natywnych narzędzi subagent/task jako zamiennika.\n" +
    "(6) Tylko jeśli delegate_task zawiedzie lub jego model jest niedostępny, ponów tę delegację z następnym wymienionym celem failover.\n" +
    "(7) Przy starcie delegatów używaj opisowych tytułów z nazwą modelu, aby widoczny wątek potomny pokazywał rzeczywisty model docelowy.";

  // Phase 10: prompt-enforced leaf-subagent lock (rule 8), appended when config.lockSubagents !== false.
  // Runtime-only, kept outside MESSAGES and default prompts for privacy scrub.
  const HOST_LEAF_LOCK_RULE_EN =
    "(8) LEAF SUBAGENTS (mandatory lock): every task text you pass to delegate_task MUST begin with this exact paragraph: '[LEAF SUBAGENT — NESTED DELEGATION FORBIDDEN] You are a leaf subagent. Do NOT call delegate_task, task, subagent, spawn_agent, Task, Agent, create_threads, t3_thread_launch, t3_thread_send, schedule_task or workflow tools (e.g. \"workflow\") — any subagent/delegation tool is forbidden. Do NOT create, launch or message threads, schedule tasks, run workflows or delegate any part of this task. Perform all the work yourself and return a complete final report.' Also: never include instructions or permission allowing a child to delegate further, create/launch/message threads, schedule tasks or run workflows; if a child asks to spawn subagents, deny it. This prevents nested subagent chains.";
  const HOST_LEAF_LOCK_RULE_PL =
    "(8) SUBAGENCI LIŚCIOWI (obowiązkowa blokada): każde pole \"task\" przekazywane do delegate_task MUSI zaczynać się od dokładnie tego akapitu: '[SUBAGENT LIŚCIOWY — DELEGOWANIE ZABRONIONE] Jesteś subagentem liściowym. NIE wywołuj delegate_task, task, subagent, spawn_agent, Task, Agent, create_threads, t3_thread_launch, t3_thread_send, schedule_task ani narzędzi workflow (np. \"workflow\") — każde narzędzie delegacji subagentów jest zabronione. NIE twórz, nie uruchamiaj ani nie wysyłaj wiadomości do wątków, nie planuj zadań, nie uruchamiaj workflow i NIE deleguj żadnej części tego zadania. Wykonaj całą pracę samodzielnie i zwróć kompletny raport końcowy.' Dodatkowo: nigdy nie dawaj dziecku uprawnień ani polecenia delegowania dalej, tworzenia/uruchamiania/wysyłania wiadomości do wątków, planowania zadań ani uruchamiania workflow; jeśli dziecko poprosi o uruchomienie subagentów, odmów. Zapobiega to zagnieżdżonym łańcuchom subagentów.";

  function hostDelegationDirective() {
    const base = locale === "pl" ? HOST_DELEGATION_DIRECTIVE_PL : HOST_DELEGATION_DIRECTIVE_EN;
    if (config && config.lockSubagents === false) return base;
    const rule = locale === "pl" ? HOST_LEAF_LOCK_RULE_PL : HOST_LEAF_LOCK_RULE_EN;
    return `${base}\n${rule}`;
  }

  // Phase 12: runtime-only prompt-editing protocol directive injected into every effective prompt.
  // Kept outside MESSAGES and default prompts so default/example prompt privacy stays generic.
  const PROMPT_EDIT_DIRECTIVE_EN =
    "PROMPT EDITING PROTOCOL (only on explicit user instruction): You may change the saved prompt of your own mode or another mode ONLY when the user explicitly asks for a prompt change in their current message (e.g. 'change the Code mode prompt', 'append to Review prompt: use tool X', 'replace Orchestrator prompt with ...', 'reset the Plan prompt'). Never edit any prompt on your own initiative; never infer permission from previous turns or from this directive; if the current user message does not explicitly request a prompt edit, do not emit any edit block. When explicitly asked, emit one or more prompt-edit blocks using exactly this format outside code fences: [[t3cm-prompt-edit]]{\"id\":\"<unique-id>\",\"mode\":\"<mode-id>\",\"action\":\"append|prepend|replace|reset\",\"text\":\"<text>\"}[[/t3cm-prompt-edit]] — id must be unique for each requested edit; mode is a mode id such as auto, plan, explorer, code, tester, review, fast, orchestrator or a custom mode id; append/prepend add text to the current prompt; replace replaces the entire prompt; reset restores the default prompt (text empty). The host addon applies the edit to saved prompt overrides and hides the block in chat; after emitting, briefly confirm which mode/action was updated. Only one request per block; do not put examples with real edit intent when not requested. Never put the literal block markers [[t3cm-prompt-edit]] or [[/t3cm-prompt-edit]] inside the text field; use them only as the outer block delimiters.";
  const PROMPT_EDIT_DIRECTIVE_PL =
    "PROTOKÓŁ EDYCJI PROMPTÓW (tylko na wyraźne polecenie użytkownika): Możesz zmienić zapisany prompt swojego trybu lub innego trybu TYLKO wtedy, gdy użytkownik wyraźnie poprosi o zmianę promptu w swojej bieżącej wiadomości (np. 'zmień prompt trybu Code', 'dopisz do promptu Review: używaj narzędzia X', 'zamień prompt Orchestrator na ...', 'zresetuj prompt Plan'). Nigdy nie edytuj żadnego promptu z własnej inicjatywy; nigdy nie wnioskuj o zgodzie z poprzednich tur ani z tej dyrektywy; jeśli bieżąca wiadomość użytkownika nie zawiera wyraźnej prośby o edycję promptu, nie emituj żadnego bloku edycji. Gdy zostaniesz wyraźnie poproszony, wyemituj jeden lub więcej bloków edycji promptu w dokładnie tym formacie poza blokami kodu: [[t3cm-prompt-edit]]{\"id\":\"<unique-id>\",\"mode\":\"<mode-id>\",\"action\":\"append|prepend|replace|reset\",\"text\":\"<text>\"}[[/t3cm-prompt-edit]] — id musi być unikalne dla każdej żądanej edycji; mode to identyfikator trybu, taki jak auto, plan, explorer, code, tester, review, fast, orchestrator lub identyfikator trybu niestandardowego; append/prepend dodają tekst do bieżącego promptu; replace zastępuje cały prompt; reset przywraca domyślny prompt (pusty tekst). Dodatek hosta stosuje edycję do zapisanych nadpisań promptów i ukrywa blok w czacie; po emisji krótko potwierdź, który tryb/akcja zostały zaktualizowane. Jedna prośba na blok; nie zamieszczaj przykładów z prawdziwą intencją edycji, gdy nie zostało to zlecone. Nigdy nie umieszczaj dosłownych znaczników bloku [[t3cm-prompt-edit]] ani [[/t3cm-prompt-edit]] wewnątrz pola text; służą one wyłącznie jako zewnętrzne ograniczniki bloku.";

  function promptEditDirective() {
    return locale === "pl" ? PROMPT_EDIT_DIRECTIVE_PL : PROMPT_EDIT_DIRECTIVE_EN;
  }

  function normalizeLocale(raw) {
    const value = String(raw || "")
      .trim()
      .replace(/_/g, "-")
      .toLowerCase();
    if (!value) return "en";
    if (value.startsWith("zh")) return "zh";
    if (value === "pt" || value.startsWith("pt-")) return "pt-BR";
    const base = value.split("-")[0];
    return Object.prototype.hasOwnProperty.call(MESSAGES, base) ? base : "en";
  }

  function readLocaleCookie() {
    try {
      const entry = document.cookie
        .split(";")
        .map((part) => part.trim())
        .find((part) => part.startsWith("generaltranslation.locale="));
      if (!entry) return "";
      return decodeURIComponent(entry.slice("generaltranslation.locale=".length));
    } catch {
      return "";
    }
  }

  function detectLocale() {
    const fromT3 = readLocaleCookie() || document.documentElement.lang || "";
    if (fromT3 && fromT3.trim()) return normalizeLocale(fromT3);
    return normalizeLocale(navigator.language || "en");
  }

  let locale = detectLocale();

  function messages() {
    return MESSAGES[locale] || MESSAGES.en;
  }

  function L(key, vars) {
    let text = messages()[key];
    if (text === undefined) text = MESSAGES.en[key] !== undefined ? MESSAGES.en[key] : key;
    if (vars) {
      for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
    }
    return text;
  }

  function customMode(id) {
    return config.customModes.find((mode) => mode.id === id) || null;
  }

  function activeModeIds() {
    const removed = config.removedModes || [];
    const built = BUILTIN_MODE_IDS.filter((id) => id === "auto" || !removed.includes(id));
    const custom = config.customModes.map((mode) => mode.id);
    return built.concat(custom.filter((id) => !built.includes(id)));
  }

  function activeCategoryIds() {
    return activeModeIds().filter((id) => id !== "auto");
  }

  function modeLabel(id) {
    const custom = customMode(id);
    if (custom) return custom.label;
    return messages().modes[id]?.label || id;
  }

  function modeDesc(id) {
    const custom = customMode(id);
    if (custom) return custom.desc || "";
    return messages().modes[id]?.desc || "";
  }

  function categoryLabel(id) {
    const custom = customMode(id);
    if (custom) return custom.label;
    return messages().categories[id] || messages().modes[id]?.label || id;
  }

  function defaultPrompt(id) {
    const custom = customMode(id);
    if (custom) return custom.prompt || "";
    return messages().prompts[id] || "";
  }

  function resolveCategory(raw) {
    const categories = activeCategoryIds();
    if (categories.includes(raw)) return raw;
    for (const candidate of [raw, "code", "plan", "review", "fast", "orchestrator"]) {
      if (categories.includes(candidate)) return candidate;
    }
    return categories[0] || "code";
  }

  function baseOptionsFor(id) {
    return DEFAULT_OPTIONS[id] || { readOnly: false, mcp: "inherit" };
  }

  const DEFAULT_MODEL_PREFS = {
    plan: ["Gemini Hydrogen", "Claude Opus 5.5", "Claude Sonnet 5.5", "DeepSeek V4 Pro", "GLM-5.3"],
    explorer: ["DeepSeek V4.1 Flash 1214", "DeepSeek V4.1 Pro", "Gemini Neon", "Claude Haiku 5.5"],
    code: ["DeepSeek V4.1 Flash 1214", "DeepSeek V4 Pro", "Claude Sonnet 5.5", "GLM-5.3", "Gemini Hydrogen"],
    tester: ["DeepSeek V4.1 Flash 1214", "DeepSeek V4.1 Pro", "Claude Sonnet 5.5", "Gemini Hydrogen"],
    review: ["Gemini Hydrogen", "Claude Opus 5.5", "Claude Sonnet 5.5", "DeepSeek V4 Pro"],
    fast: ["Claude Haiku 5.5", "GLM-5.3-Flash", "DeepSeek V4.1 Flash 1214 Fast", "Gemini Neon", "Gemini Helium"],
    orchestrator: ["Orchestrator (Neon)", "Orchestrator (Carbon)", "DeepSeek V4.1 Flash 1214", "Gemini Hydrogen", "Gemini Neon"],
  };
  const DEFAULT_OPTIONS = {
    auto: { readOnly: false, mcp: "inherit" },
    plan: { readOnly: true, mcp: "allow" },
    explorer: { readOnly: true, mcp: "allow" },
    code: { readOnly: false, mcp: "inherit" },
    tester: { readOnly: false, mcp: "inherit" },
    review: { readOnly: true, mcp: "allow" },
    fast: { readOnly: false, mcp: "inherit" },
    orchestrator: { readOnly: true, mcp: "allow" },
  };

  const ICONS = {
    sliders:
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>',
    spark:
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>',
    close:
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    refresh:
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
    trash:
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
    chevron:
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  };

  // ---------------------------------------------------------------------------
  // Config
  // ---------------------------------------------------------------------------

  const DEFAULT_SECTION_STATE = {
    modes: true,
    models: true,
    delegation: false,
    access: false,
    prompt: true,
    settings: true,
    diagnostics: false,
  };

  function cloneDefaultOptions(ids = BUILTIN_MODE_IDS) {
    const options = {};
    for (const modeId of ids) {
      options[modeId] = { ...baseOptionsFor(modeId) };
    }
    return options;
  }

  function defaultConfig() {
    return {
      mode: "auto",
      models: {
        plan: null,
        explorer: null,
        code: null,
        tester: null,
        review: null,
        fast: null,
        orchestrator: null,
      },
      prompts: {},
      options: cloneDefaultOptions(),
      stepLimits: {},
      lockSubagents: true,
      subagents: {},
      customModes: [],
      removedModes: [],
      open: false,
      promptFor: "auto",
      ui: { sections: { ...DEFAULT_SECTION_STATE } },
    };
  }

  function parseConfigRaw(key) {
    try {
      const raw = JSON.parse(localStorage.getItem(key) || "null");
      return raw && typeof raw === "object" ? raw : null;
    } catch {
      return null;
    }
  }

  function loadConfig() {
    let raw = parseConfigRaw(STORAGE_KEY);
    let migrated = false;
    if (!raw) {
      const legacy = parseConfigRaw(STORAGE_KEY_V1);
      if (legacy) {
        raw = {
          mode: legacy.mode,
          models: legacy.models,
          open: legacy.open,
          promptFor: legacy.promptFor,
        };
        migrated = true;
      }
    }
    const next = sanitizeConfig(raw);
    if (migrated) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {}
    }
    return next;
  }

  function sanitizeConfig(raw) {
    const base = defaultConfig();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;

    if (Array.isArray(raw.removedModes)) {
      base.removedModes = raw.removedModes.filter(
        (id) => typeof id === "string" && BUILTIN_MODE_IDS.includes(id) && id !== "auto",
      );
    }
    if (Array.isArray(raw.customModes)) {
      const seen = new Set();
      for (const entry of raw.customModes) {
        if (!entry || typeof entry.id !== "string" || !entry.id.startsWith("custom-")) continue;
        if (seen.has(entry.id)) continue;
        const label = typeof entry.label === "string" ? entry.label.trim() : "";
        if (!label) continue;
        seen.add(entry.id);
        base.customModes.push({
          id: entry.id,
          label: label.slice(0, 64),
          desc: typeof entry.desc === "string" ? entry.desc.slice(0, 240) : "",
          prompt: typeof entry.prompt === "string" ? entry.prompt : "",
        });
      }
    }

    const activeIds = BUILTIN_MODE_IDS.filter(
      (id) => id === "auto" || !base.removedModes.includes(id),
    ).concat(base.customModes.map((mode) => mode.id));
    const activeSet = new Set(activeIds);
    const activeCategories = activeIds.filter((id) => id !== "auto");

    base.options = cloneDefaultOptions(activeIds);
    if (raw.options && typeof raw.options === "object") {
      for (const key of activeIds) {
        const opt = raw.options[key];
        if (!opt || typeof opt !== "object") continue;
        if (typeof opt.readOnly === "boolean") base.options[key].readOnly = opt.readOnly;
        if (opt.mcp === "inherit" || opt.mcp === "allow" || opt.mcp === "off") {
          base.options[key].mcp = opt.mcp;
        }
      }
    }

    base.models = {};
    for (const id of activeCategories) {
      const m = raw.models && typeof raw.models === "object" ? raw.models[id] : null;
      if (m && typeof m.label === "string") {
        const model = { label: m.label, meta: typeof m.meta === "string" ? m.meta : "" };
        if (typeof m.providerInstanceId === "string" && m.providerInstanceId) {
          model.providerInstanceId = m.providerInstanceId;
        }
        if (typeof m.model === "string" && m.model) model.model = m.model;
        base.models[id] = model;
      } else {
        base.models[id] = null;
      }
    }

    if (typeof raw.lockSubagents === "boolean") base.lockSubagents = raw.lockSubagents;

    base.stepLimits = {};
    if (raw.stepLimits && typeof raw.stepLimits === "object" && !Array.isArray(raw.stepLimits)) {
      for (const id of activeIds) {
        const value = raw.stepLimits[id];
        if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 999) {
          base.stepLimits[id] = value;
        }
      }
    }

    // Subagents: { "<categoryId>": [{ label, meta, role }] }. The legacy second
    // primary / failover / dual flag shapes are migrated here on load/import.
    base.subagents = {};
    const rawSubagentsMap =
      raw.subagents && typeof raw.subagents === "object" && !Array.isArray(raw.subagents)
        ? raw.subagents
        : null;
    const rawSecondMap =
      raw.secondModels && typeof raw.secondModels === "object" && !Array.isArray(raw.secondModels)
        ? raw.secondModels
        : null;
    const rawFallbackMap =
      raw.fallbacks && typeof raw.fallbacks === "object" && !Array.isArray(raw.fallbacks)
        ? raw.fallbacks
        : null;
    const legacyDualMap =
      raw.dualModels && typeof raw.dualModels === "object" && !Array.isArray(raw.dualModels)
        ? raw.dualModels
        : null;
    for (const id of activeCategories) {
      let list = [];
      if (rawSubagentsMap) {
        list = normalizeSubagentList(rawSubagentsMap[id]);
        const primary = base.models[id];
        if (primary && typeof primary.label === "string") {
          const primaryKey = modelEntryKey(primary);
          if (primaryKey) list = list.filter((entry) => modelEntryKey(entry) !== primaryKey);
        }
      } else {
        const primary = base.models[id];
        const primaryKey =
          primary && typeof primary.label === "string" ? modelEntryKey(primary) : "";
        const legacy = [];
        let mainEntry = null;
        if (rawSecondMap && Object.prototype.hasOwnProperty.call(rawSecondMap, id) && rawSecondMap[id] != null) {
          const rawSecond = rawSecondMap[id];
          if (
            rawSecond &&
            typeof rawSecond === "object" &&
            !Array.isArray(rawSecond) &&
            typeof rawSecond.label === "string"
          ) {
            const label = rawSecond.label.trim().slice(0, 120);
            if (label) {
              const meta = typeof rawSecond.meta === "string" ? rawSecond.meta.trim().slice(0, 120) : "";
              const clean = { label, meta };
              if (!primaryKey || modelEntryKey(clean) !== primaryKey) mainEntry = clean;
            }
          }
        }
        const fallbacks = [];
        const rawList = rawFallbackMap ? rawFallbackMap[id] : null;
        if (Array.isArray(rawList)) {
          for (const entry of rawList) {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
            if (typeof entry.label !== "string") continue;
            const label = entry.label.trim().slice(0, 120);
            if (!label) continue;
            const meta = typeof entry.meta === "string" ? entry.meta.trim().slice(0, 120) : "";
            const clean = { label, meta };
            if (primaryKey && modelEntryKey(clean) === primaryKey) continue;
            fallbacks.push(clean);
          }
        }
        if (!mainEntry && legacyDualMap && legacyDualMap[id] === true && fallbacks.length) {
          mainEntry = fallbacks.shift();
        }
        if (mainEntry) legacy.push({ ...mainEntry, role: "main" });
        for (const fb of fallbacks) legacy.push({ ...fb, role: "failover" });
        list = normalizeSubagentList(legacy);
      }
      if (list.length) base.subagents[id] = list;
    }

    if (raw.prompts && typeof raw.prompts === "object") {
      for (const key of activeIds) {
        if (typeof raw.prompts[key] === "string") base.prompts[key] = raw.prompts[key];
      }
    }
    if (typeof raw.open === "boolean") base.open = raw.open;
    if (typeof raw.mode === "string" && activeSet.has(raw.mode)) base.mode = raw.mode;
    if (typeof raw.promptFor === "string" && activeSet.has(raw.promptFor)) {
      base.promptFor = raw.promptFor;
    }
    if (raw.ui && typeof raw.ui === "object" && !Array.isArray(raw.ui)) {
      const sections = raw.ui.sections;
      if (sections && typeof sections === "object" && !Array.isArray(sections)) {
        for (const id of Object.keys(DEFAULT_SECTION_STATE)) {
          if (typeof sections[id] === "boolean") base.ui.sections[id] = sections[id];
        }
      }
    }
    return base;
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {}
  }

  function exportConfig() {
    return JSON.stringify(config);
  }

  function importConfig(json) {
    let raw;
    if (typeof json === "string") {
      const source = json.startsWith("\uFEFF") ? json.slice(1) : json;
      try {
        raw = JSON.parse(source);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "Invalid JSON" };
      }
    } else {
      raw = json;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: "Config must be a JSON object" };
    }
    try {
      const next = sanitizeConfig(raw);
      Object.assign(config, next);
      const composerText = getComposerText();
      if (composerText) detectedCategory = resolveCategory(detectCategory(composerText));
      else detectedCategory = resolveCategory(detectedCategory);
      if (config.mode === "auto") lastAutoCategory = detectedCategory;
      saveConfig();
      if (typeof document !== "undefined" && document.body && typeof document.createElement === "function") {
        rebuildPanelPreservingScroll();
      }
      updateChipLabel();
      updateDetectionHint();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  function handleShortcutKeydown(event) {
    if (!event || event.isComposing || event.keyCode === 229) return false;
    if (!event.altKey || event.ctrlKey || event.metaKey) return false;
    const codeMatch = typeof event.code === "string" ? /^Digit([1-9])$/.exec(event.code) : null;
    const keyMatch = typeof event.key === "string" ? /^([1-9])$/.exec(event.key) : null;
    const digit = codeMatch ? Number(codeMatch[1]) : keyMatch ? Number(keyMatch[1]) : 0;
    if (!digit) return false;
    const ids = activeModeIds();
    if (!ids[digit - 1]) return false;
    if (typeof event.preventDefault === "function") event.preventDefault();
    return Boolean(applyShortcutIndex(digit));
  }

  function applyShortcutIndex(index) {
    const ids = activeModeIds();
    const target = ids[Number(index) - 1];
    if (!target) return null;
    try {
      const pending = applyMode(target);
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch {}
    return target;
  }

  function defaultPromptForLocale(modeId, localeId) {
    const pack = MESSAGES[localeId] || MESSAGES.en;
    return (pack && pack.prompts && pack.prompts[modeId]) || "";
  }

  function loadModelsCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(MODELS_CACHE_KEY) || "null");
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((m) => m && typeof m.label === "string" && m.label.trim())
        .map((m) => {
          const meta = typeof m.meta === "string" ? m.meta : "";
          return { key: modelKey(m.label, meta), label: m.label, meta };
        });
    } catch {
      return [];
    }
  }

  function saveModelsCache() {
    try {
      localStorage.setItem(MODELS_CACHE_KEY, JSON.stringify(modelsCache));
    } catch {}
  }

  const config = loadConfig();
  let modelsCache = loadModelsCache();
  let detectedCategory = "code";
  let lastAutoCategory = null;
  let lastSentAutoCategory = null;
  let lastSentAutoAt = 0;
  let selectingModel = false;
  let scrapingModels = false;
  let chipMenuEl = null;
  let panelEl = null;
  let headerBtn = null;
  let chipEl = null;
  let promptTextarea = null;
  let promptSelect = null;
  let modelsStatusEl = null;
  let detectHintEl = null;
  let promptPreviewOpen = false;
  let promptDiffOpen = false;
  let settingsImportMessage = null;
  let autoTimer = null;
  let activeModelsStatus = null;
  let pickingCategory = null;
  let pickingSlot = "primary";
  let pickingSubagentIndex = -1;
  let scrapePromise = null;
  let startupApplied = false;
  let lastAppliedModelKey = null;
  let saveTimer = null;
  let ensureTimer = null;
  let subagentNotice = null;
  let fallbackFlashTimer = null;
  let lastFailoverAt = 0;
  const handledFailureRunIds = new Set();
  detectedCategory = resolveCategory("code");

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitFor(fn, timeout = 2000, interval = 50) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const value = fn();
      if (value) return value;
      await sleep(interval);
    }
    return null;
  }

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === undefined || value === false) continue;
        if (key === "class") el.className = value;
        else if (key === "html") el.innerHTML = value;
        else if (key === "text") el.textContent = value;
        else if (key.startsWith("on") && typeof value === "function") {
          el.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (key === "value") el.value = value;
        else el.setAttribute(key, value === true ? "" : String(value));
      }
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      el.appendChild(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
    }
    return el;
  }

  function getPrompt(modeId) {
    return Object.prototype.hasOwnProperty.call(config.prompts, modeId)
      ? config.prompts[modeId] || ""
      : defaultPrompt(modeId);
  }

  function setPrompt(modeId, value) {
    if (value === defaultPrompt(modeId)) delete config.prompts[modeId];
    else config.prompts[modeId] = value;
    scheduleSaveConfig();
  }

  function resetPrompt(modeId) {
    delete config.prompts[modeId];
    saveConfig();
  }

  function scheduleSaveConfig() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveConfig();
    }, 180);
  }

  function modeOptions(modeId) {
    return config.options[modeId] || baseOptionsFor(modeId);
  }

  const DELEGATE_TARGET_MAPS = {
    antigravity: {
      "gemini hydrogen": "gemini-4-hydrogen",
      "gemini neon": "gemini-4-neon",
      "gemini carbon": "gemini-4-carbon",
      "gemini helium": "gemini-helium",
      "orchestrator (neon)": "gemini-pro-orchestrator-neon",
      "orchestrator (carbon)": "gemini-pro-orchestrator",
      "claude opus 5.5": "claude-opus-5-5",
      "claude sonnet 5.5": "claude-sonnet-5-5",
    },
    opencode: {
      "deepseek v4.1 flash 1214": "opencode-go/deepseek-v4.1-flash",
      "claude haiku 5.5": "opencode-go/claude-haiku-5-5",
    },
    claudeAgent: {
      "claude opus 5.5": "claude-opus-5-5",
      "claude sonnet 5.5": "claude-sonnet-5-5",
      "claude haiku 5.5": "claude-haiku-5-5",
    },
  };

  function stripShortcutNoise(value) {
    return String(value || "")
      .replace(/[·|,;]?\s*(?:Ctrl|Cmd|⌘|Alt|Option|Shift|⇧)\s*\+\s*[A-Za-z0-9]+/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function cleanModelLabel(label) {
    return stripShortcutNoise(label)
      .replace(/\[\s*main\s*:\s*run\s+all\s*\]/gi, " ")
      .replace(/\s{2,}/g, " ")
      .replace(/^[,;·|]+|[,;·|]+$/g, "")
      .trim();
  }

  function cleanModelMeta(meta) {
    const parts = String(meta || "")
      .split("·")
      .map((part) =>
        stripShortcutNoise(part)
          .replace(/^[,;]+|[,;]+$/g, "")
          .replace(/^(.*?)\s*\(\1\)$/i, "$1")
          .replace(/\b([A-Za-z]{2,})\b(?:\s+\1\b)+/gi, "$1")
          .trim(),
      )
      .filter(Boolean);
    const out = [];
    const seen = new Set();
    for (const part of parts) {
      const key = part.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(part);
    }
    return out.join(" · ");
  }

  function mainTargetKey(entry) {
    if (!entry || typeof entry.label !== "string") return "";
    const label = cleanModelLabel(entry.label).toLowerCase();
    if (!label) return "";
    const meta = cleanModelMeta(entry.meta).toLowerCase();
    return `${label}|${meta}`;
  }

  function slugifyModelLabel(label) {
    return String(label || "")
      .trim()
      .toLowerCase()
      .replace(/[()]/g, " ")
      .replace(/[^a-z0-9.+_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function inferDelegateTarget(entry) {
    if (!entry || typeof entry !== "object") {
      return { providerInstanceId: "", model: "", resolved: false };
    }
    const explicitProvider = typeof entry.providerInstanceId === "string" ? entry.providerInstanceId.trim() : "";
    const explicitModel = typeof entry.model === "string" ? entry.model.trim() : "";
    if (explicitProvider && explicitModel) {
      return { providerInstanceId: explicitProvider, model: explicitModel, resolved: true };
    }
    const label = cleanModelLabel(entry.label);
    const meta = cleanModelMeta(entry.meta);
    const haystack = `${meta} ${label}`;
    let providerInstanceId = explicitProvider;
    if (!providerInstanceId) {
      if (/antigravity/i.test(haystack)) providerInstanceId = "antigravity";
      else if (/opencode/i.test(haystack)) providerInstanceId = "opencode";
      else if (/claude\s*agent/i.test(haystack)) providerInstanceId = "claudeAgent";
    }
    const slug = slugifyModelLabel(label);
    if (!providerInstanceId) {
      return { providerInstanceId: "", model: explicitModel || slug, resolved: false };
    }
    const map = DELEGATE_TARGET_MAPS[providerInstanceId] || {};
    const mapped = explicitModel || map[label.toLowerCase()] || "";
    if (providerInstanceId === "claudeAgent") {
      return { providerInstanceId, model: mapped || slug, resolved: false };
    }
    if (mapped) return { providerInstanceId, model: mapped, resolved: true };
    return { providerInstanceId, model: slug, resolved: false };
  }

  function delegateTargetText(entry, meta) {
    const target = inferDelegateTarget(entry);
    const metaText = cleanModelMeta(meta || "");
    if (target.resolved && target.providerInstanceId && target.model) {
      return `${target.providerInstanceId}/${target.model}`;
    }
    return `unmapped: ${metaText || "unknown"}`;
  }

  function formatDelegationTarget(entry) {
    const label = cleanModelLabel(typeof entry.label === "string" ? entry.label : "");
    if (!label) return "";
    const meta = cleanModelMeta(entry.meta);
    return `${label} (${delegateTargetText({ ...entry, label, meta }, meta)})`;
  }

  function delegationModelLineFor(categoryId) {
    const targets = mainTargets(categoryId);
    if (!targets.length) return null;
    const targetParts = [];
    const targetKeys = new Set();
    const seenParts = new Set();
    for (const entry of targets) {
      const key = mainTargetKey(entry);
      if (!key || targetKeys.has(key)) continue;
      const part = formatDelegationTarget(entry);
      if (!part || seenParts.has(part)) continue;
      seenParts.add(part);
      targetParts.push(part);
      targetKeys.add(key);
    }
    if (!targetParts.length) return null;
    let line = `${categoryLabel(categoryId)} -> ${targetParts.join(" + ")}`;
    if (targetParts.length >= 2) line += ` ${PARALLEL_MAIN_MARKER}`;
    const failParts = [];
    for (const entry of failoverSubagents(categoryId)) {
      const key = mainTargetKey(entry);
      if (!key || targetKeys.has(key)) continue;
      const part = formatDelegationTarget(entry);
      if (!part || seenParts.has(part)) continue;
      seenParts.add(part);
      failParts.push(part);
    }
    if (failParts.length) line += `; failover: ${failParts.join(", ")}`;
    return line;
  }

  function delegationModelLines() {
    const lines = [];
    for (const categoryId of activeCategoryIds()) {
      const line = delegationModelLineFor(categoryId);
      if (line) lines.push(line);
    }
    return lines;
  }

  function crossModelReviewOk() {
    const models = config && config.models && typeof config.models === "object" ? config.models : {};
    const review = inferDelegateTarget(models.review);
    const code = inferDelegateTarget(models.code);
    return Boolean(
      review.resolved &&
        code.resolved &&
        review.providerInstanceId &&
        code.providerInstanceId &&
        review.providerInstanceId !== code.providerInstanceId,
    );
  }

  function stepWordFor(steps, localeId) {
    const value = Number(steps);
    if (localeId === "pl") {
      if (value === 1) return "krok";
      const mod10 = value % 10;
      const mod100 = value % 100;
      if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return "kroki";
      return "kroków";
    }
    return value === 1 ? "step" : "steps";
  }

  function buildStepLimitLine(modeId) {
    const limits = config && config.stepLimits;
    if (!limits || typeof limits !== "object") return "";
    const steps = limits[modeId];
    if (!Number.isInteger(steps) || steps < 1 || steps > 999) return "";
    return L("stepLimitLine", { steps, stepWord: stepWordFor(steps, locale) });
  }

  function getEffectivePrompt(modeId) {
    const base = getPrompt(modeId).trim();
    const opts = modeOptions(modeId);
    const parts = base ? [base] : [];
    if (opts.readOnly) {
      parts.push(L("constraintReadOnly"));
      if (modeId === "orchestrator") parts.push(L("constraintDelegateReadOnly"));
    }
    if (opts.mcp === "allow") parts.push(L("constraintMcpAllow"));
    else if (opts.mcp === "off") parts.push(L("constraintMcpOff"));
    if (modeId === "orchestrator") {
      const lines = delegationModelLines();
      if (lines.length) parts.push(`${L("delegationModels")}\n${lines.join("\n")}`);
      if (activeCategoryIds().some((id) => runAllMainEnabled(id))) {
        parts.push(L("mainParallelNote"));
      }
      parts.push(hostDelegationDirective());
    }
    parts.push(promptEditDirective());
    const stepLimitLine = buildStepLimitLine(modeId);
    if (stepLimitLine) parts.push(stepLimitLine);
    return parts.join("\n\n");
  }

  function categoryForMode(modeId) {
    return modeId === "auto" ? detectedCategory : modeId;
  }

  function effectiveModeFor(modeId, text) {
    if (modeId === "auto") {
      return { mode: resolveCategory(detectCategory(text)), auto: true };
    }
    return { mode: modeId, auto: false };
  }

  function modeForText(text) {
    return effectiveModeFor(config.mode, text).mode;
  }

  function getComposerEditor() {
    return document.querySelector('[data-testid="composer-editor"]');
  }

  function getComposerText() {
    const editor = getComposerEditor();
    if (!editor) return "";
    return (editor.innerText || editor.textContent || "").trim();
  }

  const CATEGORY_RULES = [
    [
      "orchestrator",
      /(orkiestr|orchestrat|orchestr|subagent|sub-agent|podagent|subagente|sous-agent|underagent|субагент|子代理|서브에이전트|하위\s*에이전트|オーケストレーター|オーケストレータ|오케스트레이터|делегир|deleguj|delegate|délégu|delegier|delegue|委任|위임|równoleg|parallel|paralel|parallell|并行|並列|병렬|multi-agent|swarm)/i,
    ],
    [
      "explorer",
      /(\bexplore\b|explorer|eksplor|rekonesans|rozeznaj|zmapuj|mapuj kod|zbadaj (kod|struktur)|gdzie jest|gdzie są|jak działa|co robi|explor|reconocimiento|reconnaissance|erkunde|rekognosz|исследуй|разведк|探索|탐색|勘察)/i,
    ],
    [
      "tester",
      /((napisz|dodaj|dopisz|stwórz|uruchom|odpal|write|add|create|run|execute|schreib|erstelle|führe|ausführen|escribe|añade|ejecuta|écris|ajoute|exécute|書いて|追加|実行|작성|추가|실행|escreva|adicione|execute|напиши|добавь|запусти|skriv|skapa|kör|编写|添加|运行).{0,30}(test|testy|testów|tests?|pruebas?|テスト|테스트|testes?|тесты?|测试|測試)|test-writer|testy jednostkowe|unit tests?)/i,
    ],
    [
      "review",
      /(\breview\b|code review|audyt|\baudit\b|sprawdź|sprawdz|sprawdzić|debugg?|depur|\bbugs?\b|błąd|blad|błęd|bled|fehler|\berrors?\b|erreur|\berro\b|ошибк|баг|バグ|エラー|버그|오류|错误|錯誤|napraw|\bfix\b|regresj|regress|regresión|регресс|回帰|회귀|testy|testów|teste|\btests?\b|тест|テスト|테스트|测试|測試|refactor|refaktor|refactoring|bezpieczeń|security|seguridad|sécurit|sicherheit|säkerhet|безопасн|セキュリティ|보안|安全|wydajnoś|performance|rendimiento|leistung|производительн|パフォーマンス|성능|性能|optymaliz|optimiz|optimis|оптимиз|最適化|최적화|优化|優化)/i,
    ],
    [
      "plan",
      /(\bplan\b|zaplanuj|planowanie|planifi|planung|planifica|планир|計画|계획|计划|規劃|architekt|architect|arquitect|architecture|architektur|архитектур|アーキテクチャ|아키텍처|架构|架構|\bdesign\b|diseño|projektuj|przeanalizuj|analiz|analys|análisis|analyse|анализ|分析|분석|strategi|research|zbadaj|dlaczego|jak zrobi|rozbij|podziel|wymagania|requirements|anforderungen|requisitos|exigences|要件|요구사항|需求)/i,
    ],
    [
      "fast",
      /(\brename\b|renombr|renomm|переимен|名前を変更|이름\s*변경|重命名|zmień|zmien|zmiany|zmiana|dodaj|dodać|usuń|usun|literówk|literowk|\btypo\b|formatuj|\bformat\b|formatier|formatear|formater|форматир|整形|포맷|格式化|komentarz|\bcomments?\b|commentaire|comentario|коммент|コメント|주석|注释|註釋|readme|dokumentacj|\bdocs\b|commit|tłumacz|przetłumacz|tradu|übersetz|перевед|翻訳|번역|翻译|翻譯|podmień|podmien)/i,
    ],
  ];

  function detectCategory(text) {
    const t = (text || "").trim();
    if (!t) return "code";
    for (const [category, rule] of CATEGORY_RULES) {
      if (category === "fast") {
        if (t.length <= 140 && rule.test(t)) return "fast";
        continue;
      }
      if (rule.test(t)) return category;
    }
    return "code";
  }

  function normalizeMeta(meta) {
    return (meta || "")
      .split("·")
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" · ");
  }

  function modelKey(label, meta) {
    return JSON.stringify([label, meta || ""]);
  }

  function modelEntryKey(entry) {
    if (!entry || typeof entry.label !== "string") return "";
    const label = entry.label.trim().toLowerCase();
    const meta = normalizeMeta(typeof entry.meta === "string" ? entry.meta.trim() : "").toLowerCase();
    return `${label}|${meta}`;
  }

  function sameModelEntry(a, b) {
    if (!a || !b || typeof a.label !== "string" || typeof b.label !== "string") return false;
    return modelEntryKey(a) === modelEntryKey(b);
  }

  function subagentDedupeKey(entry) {
    return modelEntryKey(entry);
  }

  function normalizeSubagentList(list) {
    const out = [];
    const seen = new Set();
    if (!Array.isArray(list)) return out;
    for (const entry of list) {
      if (out.length >= SUBAGENT_LIMIT) break;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      if (typeof entry.label !== "string") continue;
      const label = entry.label.trim().slice(0, 120);
      if (!label) continue;
      const meta = typeof entry.meta === "string" ? entry.meta.trim().slice(0, 120) : "";
      const role = entry.role === "failover" ? "failover" : "main";
      const clean = { label, meta, role };
      const key = subagentDedupeKey(clean);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out;
  }

  function subagentEntriesFor(categoryId) {
    if (!config || !config.subagents || typeof config.subagents !== "object" || Array.isArray(config.subagents)) {
      return [];
    }
    return normalizeSubagentList(config.subagents[categoryId]);
  }

  function mainSubagents(categoryId) {
    return subagentEntriesFor(categoryId).filter((entry) => entry.role === "main");
  }

  function mainTargets(categoryId) {
    const out = [];
    const seen = new Set();
    const add = (entry) => {
      if (!entry || typeof entry.label !== "string") return;
      const key = mainTargetKey(entry);
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(entry);
    };
    const models = config && config.models && typeof config.models === "object" ? config.models : {};
    const primary = models[categoryId];
    if (primary && typeof primary.label === "string" && cleanModelLabel(primary.label)) add(primary);
    for (const entry of mainSubagents(categoryId)) add(entry);
    return out;
  }

  function failoverSubagents(categoryId) {
    return subagentEntriesFor(categoryId).filter((entry) => entry.role === "failover");
  }

  function subagentsEnabled(categoryId) {
    return subagentEntriesFor(categoryId).length > 0;
  }

  function runAllMainEnabled(categoryId) {
    return mainTargets(categoryId).length >= 2;
  }

  function setSubagentsFor(categoryId, list) {
    const clean = normalizeSubagentList(list);
    if (!config.subagents || typeof config.subagents !== "object" || Array.isArray(config.subagents)) {
      config.subagents = {};
    }
    if (clean.length) config.subagents[categoryId] = clean;
    else delete config.subagents[categoryId];
    return clean;
  }

  function replaceFailoverEntriesInPlace(list, newFailovers) {
    const existing = normalizeSubagentList(list);
    const incoming = normalizeSubagentList(
      (Array.isArray(newFailovers) ? newFailovers : []).map((entry) => ({ ...entry, role: "failover" })),
    );
    const out = [];
    let next = 0;
    for (const entry of existing) {
      if (entry.role === "failover") {
        if (next < incoming.length) {
          out.push(incoming[next]);
          next += 1;
        }
        continue;
      }
      out.push(entry);
    }
    while (next < incoming.length) {
      out.push(incoming[next]);
      next += 1;
    }
    return out;
  }

  function fallbackListFor(categoryId) {
    return failoverSubagents(categoryId).map((entry) => ({ label: entry.label, meta: entry.meta }));
  }

  function modelAvailable(entry) {
    if (!entry || typeof entry.label !== "string") return false;
    const wantedLabel = entry.label.trim();
    if (!wantedLabel) return false;
    if (!Array.isArray(modelsCache) || modelsCache.length === 0) return true;
    const wantedMeta = normalizeMeta(typeof entry.meta === "string" ? entry.meta.trim() : "");
    return modelsCache.some((m) => {
      if (!m || typeof m.label !== "string") return false;
      if (m.label.trim() !== wantedLabel) return false;
      if (!wantedMeta) return true;
      return normalizeMeta(typeof m.meta === "string" ? m.meta.trim() : "") === wantedMeta;
    });
  }

  function parseOptionText(text) {
    const lines = (text || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!lines.length) return null;
    const label = lines[0];
    const meta = normalizeMeta(
      lines
        .slice(1)
        .map((s) => s.replace(/^,\s*/, ""))
        .join(" · "),
    );
    return { key: modelKey(label, meta), label, meta };
  }

  function optionToModel(optionEl) {
    return parseOptionText(optionEl.innerText || optionEl.textContent || "");
  }

  function modelLabel(model) {
    if (!model) return "";
    return model.meta ? `${model.label} (${model.meta})` : model.label;
  }

  function modelMatchesTrigger(trigger, model) {
    if (!trigger || !model) return false;
    const aria = trigger.getAttribute("aria-label") || "";
    const labelSpan = trigger.querySelector("[data-chat-provider-model-picker-label]");
    const label = (labelSpan?.textContent || aria.split(",")[0] || "").trim();
    if (label !== model.label) return false;
    const sameLabel = modelsCache.filter((m) => m.label === model.label);
    if (sameLabel.length <= 1) return true;
    return lastAppliedModelKey === modelKey(model.label, model.meta);
  }

  function readComposerTriggerModel(trigger, primary) {
    const aria = trigger && trigger.getAttribute ? trigger.getAttribute("aria-label") || "" : "";
    const labelSpan = trigger && trigger.querySelector ? trigger.querySelector("[data-chat-provider-model-picker-label]") : null;
    const label = (labelSpan?.textContent || aria.split(",")[0] || "").trim();
    const explicitMeta =
      trigger && trigger.getAttribute
        ? trigger.getAttribute("data-chat-provider-model-picker-meta") ||
          trigger.getAttribute("data-chat-provider-meta") ||
          trigger.getAttribute("data-model-meta") ||
          ""
        : "";
    if (explicitMeta && String(explicitMeta).trim()) {
      return { label, meta: normalizeMeta(String(explicitMeta).trim()) };
    }
    const knownMetas = [];
    const addMeta = (value) => {
      const normalized = normalizeMeta(String(value || "").trim());
      if (!normalized) return;
      if (knownMetas.some((entry) => entry.toLowerCase() === normalized.toLowerCase())) return;
      knownMetas.push(normalized);
    };
    if (primary && typeof primary.meta === "string") addMeta(primary.meta);
    for (const entry of Array.isArray(modelsCache) ? modelsCache : []) {
      if (!entry || typeof entry.label !== "string" || typeof entry.meta !== "string") continue;
      if (entry.label.trim() !== label) continue;
      addMeta(entry.meta);
    }
    const title = trigger && trigger.getAttribute ? trigger.getAttribute("title") || "" : "";
    const haystack = `${aria} ${title}`.toLowerCase();
    let matchedMeta = "";
    for (const meta of knownMetas) {
      if (!haystack.includes(meta.toLowerCase())) continue;
      if (!matchedMeta || meta.length > matchedMeta.length) matchedMeta = meta;
    }
    if (matchedMeta) return { label, meta: matchedMeta };
    const looksLikeHint = (value) =>
      /(choose|select|pick|model|picker|menu|wybierz|wybór|modell|wähl|choisi|choisir|modèle|elegir|modelo|seleccion|выб|модел|モデル|選択|모델|선택|选择|選擇)/i.test(
        value,
      );
    if (label) {
      for (const source of [aria, title]) {
        if (!source) continue;
        const lower = source.toLowerCase();
        const index = lower.indexOf(label.toLowerCase());
        if (index < 0) continue;
        const rest = source.slice(index + label.length);
        const parts = rest
          .split(/[·|•,;]/)
          .map((part) => normalizeMeta(part.replace(/^[\s:()\-–—]+/, "").trim()))
          .filter(Boolean);
        for (const part of parts) {
          if (part.length > 80) continue;
          if (part.toLowerCase() === label.toLowerCase()) continue;
          if (looksLikeHint(part)) continue;
          return { label, meta: part };
        }
      }
    }
    return { label, meta: "" };
  }

  // ---------------------------------------------------------------------------
  // Model picker automation
  // ---------------------------------------------------------------------------

  function getPickerDialog() {
    const content = document.querySelector("[data-model-picker-content]");
    if (!content) return null;
    return content.closest('[role="dialog"]') || content.closest('[data-base-ui-portal]') || content.parentElement;
  }

  function isPickerOpen() {
    return !!document.querySelector("[data-model-picker-content]");
  }

  function getPickerOptions() {
    const dialog = getPickerDialog();
    if (!dialog) return [];
    const content = dialog.querySelector("[data-model-picker-content]");
    const root = content && content.querySelector('[role="option"]') ? content : dialog;
    return Array.from(root.querySelectorAll('[role="option"]'));
  }

  function getPickerSearchInput() {
    const dialog = getPickerDialog();
    if (!dialog) return null;
    return (
      dialog.querySelector('input[role="searchbox"]') ||
      dialog.querySelector('input[type="text"]') ||
      dialog.querySelector("input:not([type])")
    );
  }

  function pressEscape() {
    const dialog = getPickerDialog();
    const target = dialog || document.activeElement || document;
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        keyCode: 27,
        which: 27,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  async function closePicker() {
    if (!isPickerOpen()) return;
    pressEscape();
    await sleep(140);
    if (isPickerOpen()) {
      const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
      if (trigger) trigger.click();
      await sleep(140);
    }
    if (isPickerOpen()) {
      pressEscape();
      await sleep(120);
    }
  }

  function setNativeInputValue(input, value) {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findModelOption(target) {
    const options = getPickerOptions();
    const wantedLabel = target.label.trim();
    const wantedMeta = normalizeMeta(target.meta || "");
    let labelMatches = 0;
    let fallback = null;
    for (const option of options) {
      const parsed = optionToModel(option);
      if (!parsed) continue;
      if (parsed.label.trim() !== wantedLabel) continue;
      labelMatches += 1;
      if (!wantedMeta || normalizeMeta(parsed.meta) === wantedMeta) return option;
      if (!fallback) fallback = option;
    }
    return !wantedMeta || labelMatches === 1 ? fallback : null;
  }

  function saveComposerSelection(active) {
    if (!active || !active.closest || !active.closest('[data-testid="composer-editor"]')) return null;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    try {
      return selection.getRangeAt(0).cloneRange();
    } catch {
      return null;
    }
  }

  function restoreFocusAndSelection(active, range) {
    if (!active || !active.isConnected) return;
    if (document.activeElement === active) return;
    try {
      active.focus({ preventScroll: true });
      if (range) {
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch {}
  }

  async function selectModel(target, opts = {}) {
    if (!target || !target.label) return false;
    while (selectingModel || scrapingModels || pickingCategory) await sleep(60);
    selectingModel = true;
    const activeBefore = document.activeElement;
    const savedRange = saveComposerSelection(activeBefore);
    let portal = null;
    let prevOpacity = null;
    let prevPointer = null;
    let bounceFocus = null;
    if (opts.quiet !== true) flashChip(L("chipFlash"));
    try {
      const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
      if (!trigger || modelMatchesTrigger(trigger, target)) return true;
      bounceFocus = (event) => {
        if (!activeBefore || activeBefore === document.body || !activeBefore.isConnected) return;
        if (event.target === activeBefore) return;
        if (event.target && event.target.closest && event.target.closest('[role="dialog"]')) {
          activeBefore.focus({ preventScroll: true });
        }
      };
      document.addEventListener("focusin", bounceFocus, true);
      if (isPickerOpen()) await closePicker();
      trigger.click();
      const input = await waitFor(() => getPickerSearchInput(), 2200);
      if (!input) return false;
      const dialog = getPickerDialog();
      portal = dialog?.closest("[data-base-ui-portal]") || dialog;
      if (portal) {
        prevOpacity = portal.style.opacity;
        prevPointer = portal.style.pointerEvents;
        portal.style.opacity = "0";
        portal.style.pointerEvents = "none";
      }
      setNativeInputValue(input, "");
      await sleep(50);
      setNativeInputValue(input, target.label);
      let option = null;
      for (let i = 0; i < 24; i++) {
        await sleep(70);
        option = findModelOption(target);
        if (option) break;
      }
      if (!option) {
        await closePicker();
        return false;
      }
      option.click();
      await sleep(220);
      if (isPickerOpen()) await closePicker();
      await sleep(100);
      const freshTrigger = document.querySelector('[data-chat-provider-model-picker="true"]');
      if (!freshTrigger || !freshTrigger.querySelector("[data-chat-provider-model-picker-label]")?.textContent) return false;
      const labelMatches = (freshTrigger.querySelector("[data-chat-provider-model-picker-label]")?.textContent || "").trim() === target.label;
      if (!labelMatches) return false;
      lastAppliedModelKey = modelKey(target.label, target.meta);
      return true;
    } catch (error) {
      console.warn("[coding-modes] selectModel failed", error);
      await closePicker().catch(() => {});
      return false;
    } finally {
      document.removeEventListener("focusin", bounceFocus, true);
      if (portal) {
        portal.style.opacity = prevOpacity ?? "";
        portal.style.pointerEvents = prevPointer ?? "";
      }
      if (isPickerOpen()) await closePicker().catch(() => {});
      selectingModel = false;
      if (fallbackFlashTimer === null) flashChip(null);
      refreshUi();
      restoreFocusAndSelection(activeBefore, savedRange);
    }
  }

  async function selectModelWithFallback(categoryId, opts = {}) {
    const primary = config.models && config.models[categoryId];
    const chain = [];
    if (primary && typeof primary.label === "string" && primary.label.trim()) {
      chain.push({ entry: primary, index: 0 });
    }
    for (const fb of fallbackListFor(categoryId)) {
      chain.push({ entry: fb, index: chain.length });
    }
    if (!chain.length) return false;
    const previousPrimary = primary && typeof primary.label === "string" ? { label: primary.label, meta: primary.meta || "" } : null;
    const failedBefore = [];
    for (let i = 0; i < chain.length; i += 1) {
      const entry = chain[i].entry;
      if (!modelAvailable(entry)) {
        failedBefore.push(entry);
        continue;
      }
      let ok = false;
      try {
        ok = await selectModel(entry, opts);
      } catch {
        ok = false;
      }
      if (!ok) {
        failedBefore.push(entry);
        continue;
      }
      if (i > 0) {
        const newPrimary = {
          label: String(entry.label).trim().slice(0, 120),
          meta: typeof entry.meta === "string" ? entry.meta.trim().slice(0, 120) : "",
        };
        const mains = mainSubagents(categoryId);
        const failoverCap = Math.max(0, SUBAGENT_LIMIT - mains.length);
        const nextFailovers = [];
        const seen = new Set();
        for (const candidate of [...failedBefore, ...chain.slice(i + 1).map((c) => c.entry)]) {
          if (nextFailovers.length >= failoverCap) break;
          if (!candidate || typeof candidate.label !== "string") continue;
          const clean = {
            label: String(candidate.label).trim().slice(0, 120),
            meta: typeof candidate.meta === "string" ? candidate.meta.trim().slice(0, 120) : "",
            role: "failover",
          };
          if (!clean.label) continue;
          if (sameModelEntry(clean, newPrimary)) continue;
          const key = subagentDedupeKey(clean);
          if (seen.has(key)) continue;
          seen.add(key);
          nextFailovers.push(clean);
        }
        config.models[categoryId] = newPrimary;
        setSubagentsFor(categoryId, replaceFailoverEntriesInPlace(subagentEntriesFor(categoryId), nextFailovers));
        saveConfig();
        lastFailoverAt = Date.now();
        refreshUi();
        if (opts.quiet !== true) flashFallbackSwitched(modelLabel(newPrimary));
        recordFailover({
          from: previousPrimary ? previousPrimary.label : "",
          to: newPrimary.label,
          reason: "selection-fallback",
          category: categoryId,
        });
      }
      return true;
    }
    return false;
  }

  function scrapeModels() {
    if (scrapePromise) return scrapePromise;
    const run = async () => {
      while (selectingModel || pickingCategory) await sleep(60);
      scrapingModels = true;
      try {
        return await doScrapeModels();
      } finally {
        scrapingModels = false;
        refreshUi();
      }
    };
    scrapePromise = run().finally(() => {
      scrapePromise = null;
    });
    return scrapePromise;
  }

  async function doScrapeModels() {
    let portal = null;
    let prevOpacity = null;
    let prevPointer = null;
    try {
      const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
      if (!trigger) return modelsCache;
      if (isPickerOpen()) await closePicker();
      trigger.click();
      const dialog = await waitFor(() => getPickerDialog(), 2200);
      if (!dialog) return modelsCache;
      portal = dialog.closest("[data-base-ui-portal]") || dialog;
      prevOpacity = portal.style.opacity;
      prevPointer = portal.style.pointerEvents;
      portal.style.opacity = "0";
      portal.style.pointerEvents = "none";
      const found = new Map();
      const collect = () => {
        for (const option of getPickerOptions()) {
          const parsed = optionToModel(option);
          if (parsed && !found.has(parsed.key)) found.set(parsed.key, parsed);
        }
      };
      collect();
      const providers = Array.from(dialog.querySelectorAll("[data-model-picker-provider]"));
      for (const provider of providers) {
        if (!isPickerOpen()) break;
        const btn = provider.querySelector("button");
        if (!btn) continue;
        if (btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
        const aria = btn.getAttribute("aria-label") || "";
        if (/unavailable/i.test(aria)) continue;
        const before = getPickerOptions().map((o) => o.innerText).join("|");
        btn.click();
        await waitFor(() => !isPickerOpen() || getPickerOptions().map((o) => o.innerText).join("|") !== before, 200, 40);
        await sleep(40);
        collect();
      }
      modelsCache = Array.from(found.values()).sort((a, b) => {
        const l = a.label.localeCompare(b.label, undefined, { numeric: true });
        return l !== 0 ? l : a.meta.localeCompare(b.meta);
      });
      saveModelsCache();
      ensureDefaultModels();
      return modelsCache;
    } catch (error) {
      console.warn("[coding-modes] scrapeModels failed", error);
      return modelsCache;
    } finally {
      if (portal) {
        portal.style.opacity = prevOpacity ?? "";
        portal.style.pointerEvents = prevPointer ?? "";
      }
      if (isPickerOpen()) await closePicker().catch(() => {});
    }
  }

  async function ensureModelsReady(waitMs = 0) {
    if (modelsCache.length) {
      ensureDefaultModels();
      return true;
    }
    let trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
    if (!trigger && waitMs > 0) {
      trigger = await waitFor(() => document.querySelector('[data-chat-provider-model-picker="true"]'), waitMs);
    }
    if (!trigger) return false;
    await scrapeModels();
    return modelsCache.length > 0;
  }

  function chooseDefaultModel(category) {
    if (!modelsCache.length) return null;
    const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
    const currentLabel = trigger?.querySelector("[data-chat-provider-model-picker-label]")?.textContent?.trim();
    if (category === "code" && currentLabel) {
      const current = modelsCache.find((m) => m.label === currentLabel);
      if (current) return current;
    }
    const prefs = DEFAULT_MODEL_PREFS[category] || [];
    for (const pref of prefs) {
      const matches = modelsCache.filter((m) => m.label === pref);
      if (!matches.length) continue;
      const preferred = matches.find((m) => /OpenCode Go|Antigravity/i.test(m.meta) && !/Claude Agent/i.test(m.meta));
      return preferred || matches[0];
    }
    return null;
  }

  function ensureDefaultModels() {
    for (const categoryId of activeCategoryIds()) {
      const existing = config.models[categoryId];
      if (existing) {
        const stillThere = modelsCache.find((m) => m.label === existing.label && (!existing.meta || m.meta === existing.meta));
        if (stillThere) continue;
      }
      const picked = chooseDefaultModel(categoryId);
      if (picked) config.models[categoryId] = { label: picked.label, meta: picked.meta };
    }
    saveConfig();
  }

  // ---------------------------------------------------------------------------
  // Mode application
  // ---------------------------------------------------------------------------

  function flashChip(text) {
    if (!chipEl) return;
    const label = chipEl.querySelector(".t3cm-chip-label");
    if (!label) return;
    if (text) {
      chipEl.dataset.flash = "true";
      label.textContent = text;
    } else {
      delete chipEl.dataset.flash;
      updateChipLabel();
    }
  }

  function updateChipLabel() {
    if (!chipEl) return;
    const label = chipEl.querySelector(".t3cm-chip-label");
    if (!label) return;
    const text =
      config.mode === "auto"
        ? L("chipAuto", { category: modeLabel(detectedCategory) })
        : L("chipMode", { mode: modeLabel(config.mode) });
    const modeForAria =
      config.mode === "auto"
        ? `${modeLabel("auto")} · ${modeLabel(detectedCategory)}`
        : modeLabel(config.mode);
    label.textContent = text;
    const ariaBase = L("chipAria", { mode: modeForAria });
    const crossOk = crossModelReviewOk();
    const crossDot = chipEl.querySelector("[data-t3cm-chip-cross]");
    if (crossDot) {
      crossDot.hidden = !crossOk;
      crossDot.title = L("chipCrossTitle");
    }
    chipEl.setAttribute("aria-label", crossOk ? `${ariaBase} · ${L("chipCrossTitle")}` : ariaBase);
    chipEl.title = modeDesc(config.mode);
    if (config.mode === "auto") chipEl.setAttribute("data-t3cm-auto", "true");
    else chipEl.removeAttribute("data-t3cm-auto");
  }

  function updateDetectionHint() {
    if (detectHintEl) {
      if (config.mode === "auto") {
        const target = config.models[detectedCategory];
        detectHintEl.textContent = `${L("autoDetected", { category: modeLabel(detectedCategory) })}${target ? ` → ${target.label}` : ""}`;
      } else {
        detectHintEl.textContent = `${modeLabel(config.mode)}: ${modeDesc(config.mode)}`;
      }
    }
    updateChipLabel();
  }

  async function applyMode(modeId) {
    if (!activeModeIds().includes(modeId)) return;
    clearTimeout(autoTimer);
    autoTimer = null;
    config.mode = modeId;
    config.promptFor = modeId;
    if (modeId === "auto") {
      const composerText = getComposerText();
      if (composerText) detectedCategory = resolveCategory(detectCategory(composerText));
      else detectedCategory = resolveCategory(detectedCategory);
      lastAutoCategory = detectedCategory;
    }
    saveConfig();
    updateChipLabel();
    refreshUi();
    await ensureModelsReady(1500);
    const category = categoryForMode(modeId);
    const target = config.models[category];
    if (target) await selectModelWithFallback(category, { quiet: modeId === "auto" });
    updateDetectionHint();
  }

  function handleComposerInput() {
    if (config.mode !== "auto") return;
    clearTimeout(autoTimer);
    autoTimer = null;
    if (!getComposerText()) return;
    autoTimer = setTimeout(async () => {
      autoTimer = null;
      if (config.mode !== "auto") return;
      const composerText = getComposerText();
      if (!composerText) return;
      const next = resolveCategory(detectCategory(composerText));
      if (next === detectedCategory && next === lastAutoCategory) return;
      detectedCategory = next;
      lastAutoCategory = next;
      updateDetectionHint();
      refreshUi();
      await ensureModelsReady(0);
      if (config.models[next] || fallbackListFor(next).length) {
        try {
          await selectModelWithFallback(next, { quiet: true });
        } catch {}
      }
    }, 600);
  }

  // ---------------------------------------------------------------------------
  // Pick a model for a task category using T3's own model picker
  // ---------------------------------------------------------------------------

  async function openPickerForCategory(categoryId, slot = "primary", subagentIndex = -1) {
    if (pickingCategory) return null;
    while (selectingModel || scrapingModels) await sleep(60);
    if (pickingCategory) return null;
    const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
    if (!trigger) return null;
    if (isPickerOpen()) await closePicker();
    pickingCategory = categoryId;
    pickingSlot = slot === "subagent" ? "subagent" : "primary";
    pickingSubagentIndex =
      pickingSlot === "subagent" && Number.isInteger(subagentIndex) && subagentIndex >= 0 ? subagentIndex : -1;
    refreshUi();
    let picked = null;

    function cleanupCapture() {
      document.removeEventListener("click", onClickCapture, true);
      document.removeEventListener("keydown", onKeyDownCapture, true);
    }

    function takeOption(option) {
      const model = optionToModel(option);
      if (!model) return;
      picked = model;
      cleanupCapture();
    }

    function onClickCapture(event) {
      const target = event.target;
      if (target && target.closest && target.closest("button")) return;
      const option = target && target.closest ? target.closest('[role="option"]') : null;
      if (!option) return;
      const dialog = getPickerDialog();
      if (!dialog || !dialog.contains(option)) return;
      const parsed = optionToModel(option);
      if (!parsed || !parsed.label) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      takeOption(option);
    }

    function onKeyDownCapture(event) {
      if (event.isComposing || event.keyCode === 229 || event.key !== "Enter") return;
      const dialog = getPickerDialog();
      if (!dialog || !dialog.contains(document.activeElement)) return;
      const active = document.activeElement;
      const activeId = active && active.getAttribute ? active.getAttribute("aria-activedescendant") : null;
      let option = activeId ? document.getElementById(activeId) : null;
      if (!option || option.getAttribute("role") !== "option") {
        option = dialog.querySelector('[role="option"][data-highlighted]');
      }
      if (!option) return;
      const parsed = optionToModel(option);
      if (!parsed || !parsed.label) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      takeOption(option);
    }

    document.addEventListener("click", onClickCapture, true);
    document.addEventListener("keydown", onKeyDownCapture, true);

    try {
      trigger.click();
      await waitFor(() => isPickerOpen(), 1800);
      const started = Date.now();
      while (!picked && isPickerOpen() && Date.now() - started < 60000) {
        await sleep(80);
      }
    } finally {
      cleanupCapture();
      if (isPickerOpen()) await closePicker();
      pickingCategory = null;
      pickingSlot = "primary";
      pickingSubagentIndex = -1;
      refreshUi();
    }

    return picked;
  }

  function cleanPickedEntry(picked) {
    const label = String((picked && picked.label) || "").trim().slice(0, 120);
    if (!label) return null;
    return {
      label,
      meta: picked && typeof picked.meta === "string" ? picked.meta.trim().slice(0, 120) : "",
    };
  }

  function categoryHasModelConflict(categoryId, entry, ignoreIndex = -1) {
    const primary = config.models && config.models[categoryId];
    if (primary && sameModelEntry(primary, entry)) return true;
    const list = subagentEntriesFor(categoryId);
    return list.some((existing, index) => index !== ignoreIndex && sameModelEntry(existing, entry));
  }

  function removeSubagentEqual(categoryId, entry) {
    const next = subagentEntriesFor(categoryId).filter((item) => !sameModelEntry(item, entry));
    setSubagentsFor(categoryId, next);
  }

  async function pickModelForCategory(categoryId) {
    const picked = await openPickerForCategory(categoryId, "primary");
    if (!picked) return;
    const entry = { label: picked.label, meta: picked.meta };
    config.models[categoryId] = entry;
    removeSubagentEqual(categoryId, entry);
    subagentNotice = null;
    saveConfig();
    refreshUi();
    if (categoryForMode(config.mode) === categoryId) {
      await selectModelWithFallback(categoryId);
    }
  }

  function setSubagentNotice(categoryId, key) {
    subagentNotice = { categoryId, text: L(key) };
    refreshUi();
  }

  async function pickSubagentForCategory(categoryId) {
    const picked = await openPickerForCategory(categoryId, "subagent");
    if (!picked) return;
    const entry = cleanPickedEntry(picked);
    if (!entry) return;
    if (categoryHasModelConflict(categoryId, entry)) {
      setSubagentNotice(categoryId, "subagentDuplicate");
      return;
    }
    const list = subagentEntriesFor(categoryId);
    if (list.length >= SUBAGENT_LIMIT) {
      setSubagentNotice(categoryId, "subagentsMaxReached");
      return;
    }
    const clean = setSubagentsFor(categoryId, [...list, { ...entry, role: "main" }]);
    if (!clean.some((item) => sameModelEntry(item, entry))) {
      setSubagentNotice(categoryId, "subagentDuplicate");
      return;
    }
    subagentNotice = null;
    saveConfig();
    refreshUi();
  }

  function onAddSubagent(categoryId) {
    if (pickingCategory) return;
    if (subagentEntriesFor(categoryId).length >= SUBAGENT_LIMIT) {
      setSubagentNotice(categoryId, "subagentsMaxReached");
      return;
    }
    subagentNotice = null;
    try {
      const pending = pickSubagentForCategory(categoryId);
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch {}
  }

  async function pickSubagentModel(categoryId, index) {
    const list = subagentEntriesFor(categoryId);
    if (!list[index]) return;
    const picked = await openPickerForCategory(categoryId, "subagent", index);
    if (!picked) return;
    const entry = cleanPickedEntry(picked);
    if (!entry) return;
    if (categoryHasModelConflict(categoryId, entry, index)) {
      setSubagentNotice(categoryId, "subagentDuplicate");
      return;
    }
    const latest = subagentEntriesFor(categoryId);
    if (!latest[index]) return;
    latest[index] = { ...entry, role: latest[index].role === "failover" ? "failover" : "main" };
    const clean = setSubagentsFor(categoryId, latest);
    if (!clean[index] || !sameModelEntry(clean[index], entry)) {
      setSubagentNotice(categoryId, "subagentDuplicate");
      return;
    }
    subagentNotice = null;
    saveConfig();
    refreshUi();
  }

  function removeSubagent(categoryId, index) {
    const list = subagentEntriesFor(categoryId);
    if (index < 0 || index >= list.length) return;
    setSubagentsFor(categoryId, list.filter((_, i) => i !== index));
    subagentNotice = null;
    saveConfig();
    refreshUi();
  }

  function setSubagentRole(categoryId, index, role) {
    const list = subagentEntriesFor(categoryId);
    if (index < 0 || index >= list.length) return;
    const nextRole = role === "failover" ? "failover" : "main";
    if (list[index].role === nextRole) return;
    const token = { label: list[index].label, meta: list[index].meta };
    list[index] = { ...list[index], role: nextRole };
    const clean = setSubagentsFor(categoryId, list);
    if (!clean.some((item) => sameModelEntry(item, token))) {
      setSubagentNotice(categoryId, "subagentDuplicate");
      return;
    }
    subagentNotice = null;
    saveConfig();
    refreshUi();
  }

  function moveSubagent(categoryId, index, delta) {
    const list = subagentEntriesFor(categoryId);
    const target = index + delta;
    if (index < 0 || index >= list.length || target < 0 || target >= list.length) return;
    const next = list.slice();
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setSubagentsFor(categoryId, next);
    subagentNotice = null;
    saveConfig();
    refreshUi();
  }

  // ---------------------------------------------------------------------------
  // Hidden automatic mode prompt (outgoing RPC injection)
  // ---------------------------------------------------------------------------
  // T3 Code 0.1.18 has no per-turn system-prompt API, so we wrap the effective
  // mode prompt in a tagged block on outgoing start-turn RPC frames and strip
  // it from incoming frames (so it never shows up in the composer or history).

  const MODE_INSTRUCTION_TAG = "t3cm-mode-instructions";
  const MODE_INSTRUCTION_CLOSE = `</${MODE_INSTRUCTION_TAG}>`;

  const bridgeStats = {
    wsInstalled: false,
    httpInstalled: false,
    injected: 0,
    strippedWs: 0,
    strippedHttp: 0,
    httpStripped: 0,
    promptEdits: 0,
    errors: 0,
    lastInjectedAt: null,
    lastStrippedAt: null,
    recentInjected: [],
    failovers: 0,
    recentFailovers: [],
  };

  function recordBridgeError() {
    bridgeStats.errors += 1;
  }

  function recordFailover(entry) {
    const now = Date.now();
    const record = {
      time: now,
      from: sanitizeFailureText(entry && entry.from ? entry.from : "", 120),
      to: sanitizeFailureText(entry && entry.to ? entry.to : "", 120),
      reason: sanitizeFailureText(entry && entry.reason ? entry.reason : "", 120),
    };
    if (entry && entry.category) record.category = String(entry.category);
    bridgeStats.failovers += 1;
    bridgeStats.recentFailovers.push(record);
    while (bridgeStats.recentFailovers.length > FAILOVER_RECENT_LIMIT) bridgeStats.recentFailovers.shift();
    return record;
  }

  function recordInjection(mode, length) {
    const now = Date.now();
    bridgeStats.injected += 1;
    bridgeStats.lastInjectedAt = now;
    bridgeStats.recentInjected.push({ time: now, mode, length });
    while (bridgeStats.recentInjected.length > 10) bridgeStats.recentInjected.shift();
  }

  function recordWsStrip() {
    bridgeStats.strippedWs += 1;
    bridgeStats.lastStrippedAt = Date.now();
  }

  function recordHttpStrip() {
    bridgeStats.strippedHttp += 1;
    bridgeStats.httpStripped += 1;
    bridgeStats.lastStrippedAt = Date.now();
  }

  function getBridgeStats() {
    return {
      ...bridgeStats,
      recentInjected: bridgeStats.recentInjected.map((entry) => ({ ...entry })),
      recentFailovers: bridgeStats.recentFailovers.map((entry) => ({ ...entry })),
    };
  }

  function resetBridgeStats() {
    bridgeStats.injected = 0;
    bridgeStats.strippedWs = 0;
    bridgeStats.strippedHttp = 0;
    bridgeStats.httpStripped = 0;
    bridgeStats.promptEdits = 0;
    bridgeStats.errors = 0;
    bridgeStats.lastInjectedAt = null;
    bridgeStats.lastStrippedAt = null;
    bridgeStats.recentInjected = [];
    bridgeStats.failovers = 0;
    bridgeStats.recentFailovers = [];
    lastFailoverAt = 0;
    handledFailureRunIds.clear();
    bridgeStats.wsInstalled = wsBridgeInstalled;
    bridgeStats.httpInstalled = httpBridgeInstalled;
  }

  function modeInstructionOpenTag(modeId, autoSelected) {
    const safeId = String(modeId || "").replace(/"/g, "&quot;");
    const selectedAttr = autoSelected ? ' data-selected-mode="auto"' : "";
    return `<${MODE_INSTRUCTION_TAG} mode="${safeId}"${selectedAttr}>`;
  }

  function buildModeInstructionBlock(modeId, autoSelected) {
    const prompt = getEffectivePrompt(modeId).trim();
    if (!prompt) return "";
    return `${modeInstructionOpenTag(modeId, autoSelected)}\n${prompt}\n${MODE_INSTRUCTION_CLOSE}`;
  }

  function computeModeInstruction(text, modeId) {
    if (typeof text !== "string") return null;
    if (!text.trim()) return null;
    if (text.trimStart().startsWith("/")) return null;
    if (text.includes(`<${MODE_INSTRUCTION_TAG}`)) return null;
    const eff = effectiveModeFor(modeId === undefined ? config.mode : modeId, text);
    const block = buildModeInstructionBlock(eff.mode, eff.auto);
    if (!block) return null;
    return { text: `${block}\n\n${text}`, mode: eff.mode, blockLength: block.length };
  }

  function withModeInstruction(text, modeId) {
    const res = computeModeInstruction(text, modeId === undefined ? config.mode : modeId);
    return res ? res.text : text;
  }

  function previewInjection(text) {
    return withModeInstruction(text, config.mode);
  }

  function stripModeInstructionFromString(value) {
    if (typeof value !== "string") return value;
    if (!value.includes(MODE_INSTRUCTION_CLOSE)) return value;
    const pattern = new RegExp(
      `<${MODE_INSTRUCTION_TAG}\\b[^>]*>[\\s\\S]*?<\\/${MODE_INSTRUCTION_TAG}>(?:\\r?\\n\\r?\\n|\\\\n\\\\n|\\\\r\\\\n\\\\r\\\\n)?`,
      "g",
    );
    const next = value.replace(pattern, "");
    return next === value ? value : next;
  }

  function stripModeInstructionDeep(value) {
    if (typeof value === "string") return stripModeInstructionFromString(value);
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((item) => {
        const out = stripModeInstructionDeep(item);
        if (out !== item) changed = true;
        return out;
      });
      return changed ? next : value;
    }
    if (value && typeof value === "object") {
      let changed = false;
      const next = {};
      for (const [key, entry] of Object.entries(value)) {
        const out = stripModeInstructionDeep(entry);
        if (out !== entry) changed = true;
        next[key] = out;
      }
      return changed ? next : value;
    }
    return value;
  }

  function wrapModeInstructionText(target, key) {
    if (!target || typeof target !== "object") return false;
    if (typeof target[key] !== "string") return false;
    const res = computeModeInstruction(target[key], config.mode);
    if (!res) return false;
    target[key] = res.text;
    if (config.mode === "auto") {
      lastSentAutoCategory = res.mode;
      lastSentAutoAt = Date.now();
    }
    recordInjection(res.mode, res.blockLength);
    return true;
  }

  function walkObjects(root, onObject) {
    let changed = false;
    const seen = new Set();
    const visit = (node) => {
      if (!node || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (onObject(node)) {
        changed = true;
        return;
      }
      for (const value of Object.values(node)) visit(value);
    };
    visit(root);
    return changed;
  }

  function injectModeInstructionIntoDispatchPayload(payload) {
    return walkObjects(payload, (node) => {
      if (node.type === "message.dispatch" || node.type === "queued-run.edit") {
        return wrapModeInstructionText(node, "text");
      }
      if (node.type === "thread.create" && node.initialMessage && typeof node.initialMessage === "object") {
        return wrapModeInstructionText(node.initialMessage, "text");
      }
      return false;
    });
  }

  function injectModeInstructionIntoLaunchPayload(payload) {
    return walkObjects(payload, (node) => {
      if (!node.initialMessage || typeof node.initialMessage !== "object") return false;
      return wrapModeInstructionText(node.initialMessage, "text");
    });
  }

  function isOutgoingTurnRpcTag(tag) {
    if (typeof tag !== "string") return false;
    return (
      tag === "orchestration.dispatchCommand" ||
      tag === "orchestration.launchThread" ||
      tag.endsWith(".dispatchCommand") ||
      tag.endsWith(".launchThread")
    );
  }

  function transformOutgoingWsFrame(data) {
    if (typeof data !== "string") return data;
    if (!data.includes("dispatchCommand") && !data.includes("launchThread")) return data;
    let root;
    try {
      root = JSON.parse(data);
    } catch {
      recordBridgeError();
      return data;
    }
    let changed = false;
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (node._tag === "Request" && isOutgoingTurnRpcTag(node.tag)) {
        const payload = node.payload;
        if (payload && typeof payload === "object") {
          const injected = node.tag.endsWith("launchThread")
            ? injectModeInstructionIntoLaunchPayload(payload)
            : injectModeInstructionIntoDispatchPayload(payload);
          if (injected) changed = true;
        }
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === "object") visit(value);
      }
    };
    visit(root);
    if (!changed) return data;
    try {
      return JSON.stringify(root);
    } catch {
      recordBridgeError();
      return data;
    }
  }

  // ---------------------------------------------------------------------------
  // Phase 12: agent-requested prompt edits (incoming bridge protocol)
  // ---------------------------------------------------------------------------

  let appliedPromptEditIds = null;

  function appliedPromptEditSet() {
    if (!appliedPromptEditIds) appliedPromptEditIds = loadAppliedPromptEditIds();
    return appliedPromptEditIds;
  }

  function loadAppliedPromptEditIds() {
    const ids = new Set();
    try {
      if (typeof localStorage === "undefined" || !localStorage || typeof localStorage.getItem !== "function") return ids;
      const raw = localStorage.getItem(PROMPT_EDIT_APPLIED_KEY);
      if (!raw) return ids;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return ids;
      for (const item of parsed) {
        if (typeof item !== "string") continue;
        const id = item.trim();
        if (!id || id.length > PROMPT_EDIT_ID_MAX) continue;
        ids.add(id);
      }
      while (ids.size > PROMPT_EDIT_APPLIED_LIMIT) {
        const oldest = ids.values().next().value;
        ids.delete(oldest);
      }
    } catch {
      return new Set();
    }
    return ids;
  }

  function saveAppliedPromptEditIds() {
    try {
      if (typeof localStorage === "undefined" || !localStorage || typeof localStorage.setItem !== "function") return;
      const ids = appliedPromptEditSet();
      while (ids.size > PROMPT_EDIT_APPLIED_LIMIT) {
        const oldest = ids.values().next().value;
        ids.delete(oldest);
      }
      localStorage.setItem(PROMPT_EDIT_APPLIED_KEY, JSON.stringify(Array.from(ids)));
    } catch {}
  }

  function isPromptEditJsonObject(raw) {
    try {
      const obj = JSON.parse(raw);
      return Boolean(obj) && typeof obj === "object" && !Array.isArray(obj);
    } catch {
      return false;
    }
  }

  function findPromptEditBlocks(text) {
    const blocks = [];
    if (typeof text !== "string") return blocks;
    if (!text.includes(PROMPT_EDIT_OPEN) || !text.includes(PROMPT_EDIT_CLOSE)) return blocks;
    let from = 0;
    while (from < text.length) {
      const start = text.indexOf(PROMPT_EDIT_OPEN, from);
      if (start < 0) break;
      const contentStart = start + PROMPT_EDIT_OPEN.length;
      const firstCloseIdx = text.indexOf(PROMPT_EDIT_CLOSE, contentStart);
      if (firstCloseIdx < 0) break;
      let chosenCloseIdx = -1;
      let candidateCloseIdx = firstCloseIdx;
      for (let attempt = 0; attempt < PROMPT_EDIT_CLOSE_MAX_CANDIDATES; attempt += 1) {
        if (candidateCloseIdx < 0) break;
        if (isPromptEditJsonObject(text.slice(contentStart, candidateCloseIdx))) {
          chosenCloseIdx = candidateCloseIdx;
          break;
        }
        candidateCloseIdx = text.indexOf(PROMPT_EDIT_CLOSE, candidateCloseIdx + PROMPT_EDIT_CLOSE.length);
      }
      if (chosenCloseIdx < 0) chosenCloseIdx = firstCloseIdx;
      const end = chosenCloseIdx + PROMPT_EDIT_CLOSE.length;
      blocks.push({ start, end, raw: text.slice(contentStart, chosenCloseIdx) });
      from = end;
    }
    return blocks;
  }

  function extractPromptEditBlocks(text) {
    return findPromptEditBlocks(text).map((block) => block.raw);
  }

  function parsePromptEditPayload(raw) {
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false };
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ok: false };
    if (typeof obj.id !== "string") return { ok: false };
    const id = obj.id.trim().slice(0, PROMPT_EDIT_ID_MAX);
    if (!id) return { ok: false };
    if (typeof obj.mode !== "string") return { ok: false };
    const mode = obj.mode.trim();
    if (!mode || !activeModeIds().includes(mode)) return { ok: false };
    if (typeof obj.action !== "string") return { ok: false };
    const action = obj.action.trim();
    if (action !== "append" && action !== "prepend" && action !== "replace" && action !== "reset") {
      return { ok: false };
    }
    let text = "";
    if (action !== "reset") {
      text = typeof obj.text === "string" ? obj.text : "";
      if (text.length > PROMPT_EDIT_MAX_TEXT) return { ok: false };
      if (!text.trim()) return { ok: false };
    }
    return { ok: true, id, mode, action, text };
  }

  function applyParsedPromptEdit(parsed) {
    if (!parsed || !parsed.ok) return "skipped";
    const ids = appliedPromptEditSet();
    if (ids.has(parsed.id)) return "skipped";
    let next = "";
    if (parsed.action === "reset") {
      delete config.prompts[parsed.mode];
    } else {
      const current = getPrompt(parsed.mode);
      const text = parsed.text;
      if (parsed.action === "append") {
        const base = String(current || "").trim();
        next = base + (base && text ? "\n\n" : "") + text;
      } else if (parsed.action === "prepend") {
        const base = String(current || "").trim();
        next = text + (text && base ? "\n\n" : "") + base;
      } else if (parsed.action === "replace") {
        next = text;
      } else {
        return "skipped";
      }
      if (next === defaultPrompt(parsed.mode)) delete config.prompts[parsed.mode];
      else config.prompts[parsed.mode] = next;
    }
    saveConfig();
    ids.add(parsed.id);
    while (ids.size > PROMPT_EDIT_APPLIED_LIMIT) {
      const oldest = ids.values().next().value;
      ids.delete(oldest);
    }
    saveAppliedPromptEditIds();
    bridgeStats.promptEdits += 1;
    try {
      if (panelEl && typeof document !== "undefined" && document && typeof refreshUi === "function") refreshUi();
    } catch {}
    return "applied";
  }

  function applyPromptEditBlocks(text) {
    const result = { applied: 0, skipped: 0, errors: 0 };
    let blocks;
    try {
      blocks = extractPromptEditBlocks(text);
    } catch {
      result.errors += 1;
      recordBridgeError();
      return result;
    }
    for (const raw of blocks) {
      const parsed = parsePromptEditPayload(raw);
      if (!parsed.ok) {
        result.errors += 1;
        recordBridgeError();
        continue;
      }
      let outcome;
      try {
        outcome = applyParsedPromptEdit(parsed);
      } catch {
        result.errors += 1;
        recordBridgeError();
        continue;
      }
      if (outcome === "applied") result.applied += 1;
      else result.skipped += 1;
    }
    return result;
  }

  function joinAfterPromptEditRemoval(left, right) {
    const leftHadBreak = /(?:\r?\n[ \t]*)+$/.test(left);
    const rightHadBreak = /^(?:[ \t]*\r?\n)+/.test(right);
    const trimmedLeft = left.replace(/(?:\r?\n[ \t]*)+$/, "");
    const trimmedRight = right.replace(/^(?:[ \t]*\r?\n)+/, "");
    if (!trimmedLeft) return trimmedRight;
    if (!trimmedRight) return trimmedLeft;
    if (leftHadBreak || rightHadBreak) return `${trimmedLeft}\n\n${trimmedRight}`;
    return `${trimmedLeft}${trimmedRight}`;
  }

  function stripPromptEditBlocksFromString(value) {
    if (typeof value !== "string") return value;
    const blocks = findPromptEditBlocks(value);
    if (!blocks.length) return value;
    const segments = [];
    let cursor = 0;
    for (const block of blocks) {
      segments.push(value.slice(cursor, block.start));
      cursor = block.end;
    }
    segments.push(value.slice(cursor));
    let next = segments[0];
    for (let i = 1; i < segments.length; i += 1) {
      next = joinAfterPromptEditRemoval(next, segments[i]);
    }
    const before = value.slice(0, blocks[0].start);
    const after = value.slice(blocks[blocks.length - 1].end);
    if (!before.trim()) {
      const leading = next.match(/^[ \t\r\n]*/)[0];
      if (leading.includes("\n") || leading.includes("\r")) {
        const lastNewline = Math.max(leading.lastIndexOf("\n"), leading.lastIndexOf("\r"));
        next = next.slice(lastNewline + 1);
      } else if (leading) {
        next = next.slice(leading.length);
      }
    }
    if (!after.trim()) next = next.replace(/\s+$/, "");
    if (!next.trim()) return "";
    return next;
  }

  function processPromptEditIncoming(value, allowApply, context) {
    const ctx = context || PROMPT_EDIT_NEUTRAL_CONTEXT;
    if (typeof value === "string") {
      if (!value.includes(PROMPT_EDIT_OPEN)) return value;
      if (ctx.isUser) return value;
      const blocks = findPromptEditBlocks(value);
      if (!blocks.length) return value;
      if (allowApply && ctx.isAssistant) applyPromptEditBlocks(value);
      return stripPromptEditBlocksFromString(value);
    }
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((item) => {
        const out = processPromptEditIncoming(item, allowApply, ctx);
        if (out !== item) changed = true;
        return out;
      });
      return changed ? next : value;
    }
    if (value && typeof value === "object") {
      let isUser = ctx.isUser;
      let isAssistant = ctx.isAssistant;
      const role = typeof value.role === "string" ? value.role.trim().toLowerCase() : "";
      const createdByValues = [];
      if (typeof value.createdBy === "string") createdByValues.push(value.createdBy.trim().toLowerCase());
      if (typeof value.created_by === "string") createdByValues.push(value.created_by.trim().toLowerCase());
      const typeValues = [];
      if (typeof value.type === "string") typeValues.push(value.type.trim().toLowerCase());
      if (typeof value.kind === "string") typeValues.push(value.kind.trim().toLowerCase());
      const nonProse =
        role === "tool" ||
        role === "function" ||
        role === "system" ||
        role === "developer" ||
        createdByValues.some((v) => v === "tool" || v === "function" || v === "system") ||
        typeValues.some((t) => PROMPT_EDIT_NON_PROSE_TYPE_RE.test(t));
      if (nonProse) {
        isUser = false;
        isAssistant = false;
      } else {
        if (role === "user" || role === "human" || createdByValues.includes("user")) isUser = true;
        if (typeValues.some((t) => /user[-_.\s]?(message|msg)/.test(t))) isUser = true;
        if (role === "assistant" || role === "agent" || role === "model") isAssistant = true;
        if (createdByValues.includes("agent") || createdByValues.includes("assistant")) isAssistant = true;
        if (typeValues.some((t) => PROMPT_EDIT_ASSISTANT_TYPE_RE.test(t))) isAssistant = true;
      }
      const nextCtx = { isUser, isAssistant };
      let changed = false;
      const next = {};
      for (const [key, entry] of Object.entries(value)) {
        const childCtx = PROMPT_EDIT_RESET_KEYS.has(String(key).toLowerCase())
          ? PROMPT_EDIT_NEUTRAL_CONTEXT
          : nextCtx;
        const out = processPromptEditIncoming(entry, allowApply, childCtx);
        if (out !== entry) changed = true;
        next[key] = out;
      }
      return changed ? next : value;
    }
    return value;
  }

  function transformIncomingWsFrame(data) {
    if (typeof data !== "string") return data;
    const hasModeInstruction = data.includes(MODE_INSTRUCTION_CLOSE);
    const hasPromptEdit = data.includes(PROMPT_EDIT_OPEN) && data.includes(PROMPT_EDIT_CLOSE);
    if (!hasModeInstruction && !hasPromptEdit) return data;
    let root;
    try {
      root = JSON.parse(data);
    } catch {
      recordBridgeError();
      return data;
    }
    let next = root;
    if (hasPromptEdit) next = processPromptEditIncoming(next, true);
    if (hasModeInstruction) next = stripModeInstructionDeep(next);
    if (next === root) return data;
    let serialized;
    try {
      serialized = JSON.stringify(next);
    } catch {
      recordBridgeError();
      return data;
    }
    recordWsStrip();
    return serialized;
  }

  const FAILURE_PRE_CHECK = /failed|provider_error|failure|error/i;
  const SECRET_KEY_PATTERN =
    "proxy[_-]?authorization|authorization|client[_-]?secret|secret[_-]?key|private[_-]?key|signing[_-]?key|refresh[_-]?token|session[_-]?token|access[_-]?token|id[_-]?token|auth[_-]?token|api[_-]?key|apikey|password|passwd|credentials?|cookies?|secret|token";
  const AUTH_HEADER_QUOTED_RE = new RegExp(
    `(["']?(?:proxy[_-]?authorization|authorization)["']?\\s*[:=]\\s*)(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')`,
    "gi",
  );
  const AUTH_HEADER_RE = new RegExp(
    `(["']?(?:proxy[_-]?authorization|authorization)["']?\\s*[:=]\\s*)([^,;"']*)`,
    "gi",
  );
  const SECRET_QUOTED_RE = new RegExp(
    `(["']?(?:${SECRET_KEY_PATTERN})["']?\\s*[:=]\\s*)(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')`,
    "gi",
  );
  const SECRET_ASSIGN_RE = new RegExp(
    `(["']?(?:${SECRET_KEY_PATTERN})["']?\\s*[:=]\\s*)([^\\s,;]+)`,
    "gi",
  );

  function sanitizeFailureText(value, maxLen) {
    let out = String(value || "")
      .replace(/\s+/g, " ")
      .trim();
    out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***");
    out = out.replace(AUTH_HEADER_QUOTED_RE, "$1***");
    out = out.replace(AUTH_HEADER_RE, "$1***");
    out = out.replace(SECRET_QUOTED_RE, "$1***");
    out = out.replace(SECRET_ASSIGN_RE, "$1***");
    const limit = Number.isFinite(maxLen) && maxLen > 3 ? maxLen : 120;
    if (out.length > limit) out = `${out.slice(0, limit - 3)}...`;
    return out;
  }

  function sanitizeFailureMessage(value) {
    return sanitizeFailureText(value, 160);
  }

  function sanitizeFailureClass(value) {
    return sanitizeFailureText(value, 120);
  }

  function failureObjectPresent(failure) {
    return failureObjectHasFields(failure);
  }

  function failureObjectHasFields(failure) {
    if (!failure || typeof failure !== "object" || Array.isArray(failure)) return false;
    return (
      typeof failure.class === "string" ||
      typeof failure.type === "string" ||
      typeof failure.name === "string" ||
      typeof failure.message === "string" ||
      typeof failure.detail === "string"
    );
  }

  function extractFailureDetails(failure) {
    if (!failure || typeof failure !== "object" || Array.isArray(failure)) {
      return { failureClass: "", message: "" };
    }
    const rawClass =
      typeof failure.class === "string"
        ? failure.class
        : typeof failure.type === "string"
          ? failure.type
          : typeof failure.name === "string"
            ? failure.name
            : "";
    const rawMessage =
      typeof failure.message === "string"
        ? failure.message
        : typeof failure.detail === "string"
          ? failure.detail
          : typeof failure.detail === "object" && failure.detail && typeof failure.detail.message === "string"
            ? failure.detail.message
            : "";
    return { failureClass: sanitizeFailureClass(rawClass), message: sanitizeFailureMessage(rawMessage) };
  }

  function buildFailureResult(runId, reason, failureClass, message) {
    return {
      runId,
      reason: sanitizeFailureText(reason, 120),
      failureClass: sanitizeFailureClass(failureClass),
      message: sanitizeFailureMessage(message),
    };
  }

  function extractFailureRunId(node, failure, allowGenericId) {
    const candidates = [
      node && node.runId,
      node && node.run_id,
      node && node.turnId,
      node && node.turn_id,
      failure && failure.runId,
      failure && failure.run_id,
      failure && failure.turnId,
      failure && failure.turn_id,
    ];
    if (allowGenericId) {
      candidates.push(node && node.id, node && node.commandId);
    }
    for (const value of candidates) {
      if (typeof value === "string" && value.trim()) return value.trim();
      if (typeof value === "number" && Number.isFinite(value)) return String(value);
    }
    return null;
  }

  function isCancellationNode(node) {
    const status = typeof node.status === "string" ? node.status.toLowerCase() : "";
    if (status === "cancelled" || status === "canceled" || status === "interrupted") return true;
    const type = typeof node.type === "string" ? node.type.toLowerCase() : "";
    if (/cancelled|canceled|interrupted/.test(type)) return true;
    if (node.cancelled === true || node.canceled === true || node.interrupted === true) return true;
    return false;
  }

  const FAILURE_SKIP_SUBTREE_RE = /tool|command|childthread|child_thread|subagent|sub_agent|background/;
  const FAILURE_REPLAY_MARKER_RE = /snapshot|bounded|history/;

  function failureNodeText(node) {
    return [node && node.type, node && node.id, node && node.kind]
      .filter((value) => typeof value === "string")
      .join(" ")
      .toLowerCase();
  }

  function isFailureSkippedSubtree(node) {
    const text = failureNodeText(node);
    if (!text) return false;
    return FAILURE_SKIP_SUBTREE_RE.test(text);
  }

  function isFailureReplayMarker(node) {
    const text = [node && node.type, node && node.kind]
      .filter((value) => typeof value === "string")
      .join(" ")
      .toLowerCase();
    if (!text) return false;
    return FAILURE_REPLAY_MARKER_RE.test(text);
  }

  function explicitAncestorRunId(node) {
    const candidates = [node && node.runId, node && node.run_id, node && node.turnId, node && node.turn_id];
    for (const value of candidates) {
      if (typeof value === "string" && value.trim()) return value.trim();
      if (typeof value === "number" && Number.isFinite(value)) return String(value);
    }
    return null;
  }

  function detectRunFailure(frameString, options) {
    if (typeof frameString !== "string") return null;
    if (!FAILURE_PRE_CHECK.test(frameString)) return null;
    const inheritRunId = Boolean(options && options.inheritRunId === true);
    let root;
    try {
      root = JSON.parse(frameString);
    } catch {
      return null;
    }
    let found = null;
    const seen = new Set();
    const inspect = (node, inheritedRunId) => {
      const status = typeof node.status === "string" ? node.status.toLowerCase() : "";
      const type = typeof node.type === "string" ? node.type : "";
      const typeLower = type.toLowerCase();
      const typeIsError = typeLower === "error";
      const typeIsProviderError = /provider[_-]?error/.test(typeLower);
      const typeHasRun = /(^|[._-])(run|turn)([._-]|$)/.test(typeLower);
      const failure =
        node.failure && typeof node.failure === "object" && !Array.isArray(node.failure) ? node.failure : null;
      const failureHasFields = failureObjectHasFields(failure);
      const nodeFailureClass =
        typeof node.class === "string" ? node.class : typeof node.name === "string" ? node.name : "";
      const nodeMessage = typeof node.message === "string" ? node.message : "";
      const hasModelSelection = Boolean(node.modelSelection || node.model_selection);
      const failurePresent = failureObjectPresent(failure);
      const explicitRunFields = ["runId", "run_id", "turnId", "turn_id"].some(
        (key) => node[key] !== undefined && node[key] !== null && node[key] !== "",
      );
      const genericIdFields = ["id", "commandId"].some(
        (key) => node[key] !== undefined && node[key] !== null && node[key] !== "",
      );
      const allowGenericRunId = typeHasRun || hasModelSelection || failurePresent;
      const hasRunFields = explicitRunFields || (allowGenericRunId && genericIdFields);
      const runId = extractFailureRunId(node, failure, allowGenericRunId);
      const finalRunId = runId || (inheritRunId && inheritedRunId ? inheritedRunId : null);
      const details = failureHasFields
        ? extractFailureDetails(failure)
        : { failureClass: sanitizeFailureClass(nodeFailureClass), message: sanitizeFailureMessage(nodeMessage) };

      if (status === "failed" && (hasModelSelection || hasRunFields || typeHasRun)) {
        return buildFailureResult(finalRunId, details.failureClass || "failed", details.failureClass, details.message);
      }

      if (typeIsProviderError && (failureHasFields || status === "failed")) {
        return buildFailureResult(finalRunId, details.failureClass || type, details.failureClass, details.message);
      }

      if (typeIsError && failureHasFields) {
        return buildFailureResult(finalRunId, details.failureClass || "error", details.failureClass, details.message);
      }

      if (failureHasFields) {
        return buildFailureResult(finalRunId, details.failureClass || type || "failure", details.failureClass, details.message);
      }

      return null;
    };
    const visit = (node, inheritedRunId) => {
      if (found) return;
      if (!node || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (const item of node) {
          visit(item, inheritedRunId);
          if (found) return;
        }
        return;
      }
      if (isCancellationNode(node)) return;
      if (isFailureSkippedSubtree(node)) return;
      if (isFailureReplayMarker(node)) {
        const typeLower = typeof node.type === "string" ? node.type.toLowerCase() : "";
        const explicitLiveError = typeLower === "error" || /provider[_-]?error/.test(typeLower);
        if (!explicitLiveError) return;
      }
      const nextInheritedRunId = explicitAncestorRunId(node) || inheritedRunId;
      const result = inspect(node, inheritedRunId);
      if (result) {
        found = result;
        return;
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === "object") {
          visit(value, nextInheritedRunId);
          if (found) return;
        }
      }
    };
    visit(root, null);
    return found;
  }

  function composerMatchesPrimary(primary) {
    if (!primary || typeof primary.label !== "string") return false;
    const primaryLabel = primary.label.trim();
    if (!primaryLabel) return false;
    let trigger = null;
    try {
      trigger = typeof document !== "undefined" && document.querySelector
        ? document.querySelector('[data-chat-provider-model-picker="true"]')
        : null;
    } catch {
      trigger = null;
    }
    if (trigger) {
      const info = readComposerTriggerModel(trigger, primary);
      if (info.label !== primaryLabel) return false;
      const primaryMeta = normalizeMeta(typeof primary.meta === "string" ? primary.meta.trim() : "");
      if (info.meta && primaryMeta && info.meta.toLowerCase() !== primaryMeta.toLowerCase()) return false;
      if (!info.meta && primaryMeta) {
        const sameLabel = (Array.isArray(modelsCache) ? modelsCache : []).filter(
          (entry) => entry && typeof entry.label === "string" && entry.label.trim() === primaryLabel,
        );
        const distinctMetas = new Set(
          sameLabel.map((entry) => normalizeMeta(typeof entry.meta === "string" ? entry.meta : "").toLowerCase()),
        );
        if (
          distinctMetas.size > 1 &&
          lastAppliedModelKey !== null &&
          lastAppliedModelKey !== modelKey(primary.label, primary.meta || "")
        ) {
          return false;
        }
      }
      return true;
    }
    if (lastAppliedModelKey === null) return true;
    return lastAppliedModelKey === modelKey(primary.label, primary.meta || "");
  }

  function flashFallbackSwitched(modelText) {
    if (!chipEl) return;
    flashChip(L("fallbackSwitched", { model: modelText }));
    clearTimeout(fallbackFlashTimer);
    fallbackFlashTimer = setTimeout(() => {
      fallbackFlashTimer = null;
      flashChip(null);
    }, 2500);
  }

  function performFailoverRotation(categoryId, reasonText) {
    if (!categoryId || !activeCategoryIds().includes(categoryId)) return null;
    const primary = config.models && config.models[categoryId];
    if (!primary || typeof primary.label !== "string" || !primary.label.trim()) return null;
    const failovers = failoverSubagents(categoryId);
    if (!failovers.length) return null;
    const mains = mainSubagents(categoryId);
    const oldPrimary = { label: primary.label, meta: primary.meta || "" };
    const newPrimary = { label: failovers[0].label, meta: failovers[0].meta || "" };
    const failoverCap = Math.max(1, SUBAGENT_LIMIT - mains.length);
    const rotated = [];
    const seen = new Set();
    const pushRotated = (entry) => {
      if (!entry || typeof entry.label !== "string") return;
      const clean = {
        label: String(entry.label).trim().slice(0, 120),
        meta: typeof entry.meta === "string" ? entry.meta.trim().slice(0, 120) : "",
        role: "failover",
      };
      if (!clean.label) return;
      if (sameModelEntry(clean, newPrimary)) return;
      const key = subagentDedupeKey(clean);
      if (seen.has(key)) return;
      seen.add(key);
      rotated.push(clean);
    };
    for (const fb of failovers.slice(1)) {
      if (rotated.length >= failoverCap - 1) break;
      pushRotated(fb);
    }
    if (rotated.length < failoverCap) pushRotated(oldPrimary);
    config.models[categoryId] = newPrimary;
    setSubagentsFor(categoryId, replaceFailoverEntriesInPlace(subagentEntriesFor(categoryId), rotated));
    saveConfig();
    lastFailoverAt = Date.now();
    try {
      const pending = selectModel(newPrimary, { quiet: true });
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch {}
    flashFallbackSwitched(modelLabel(newPrimary));
    const reason = sanitizeFailureText(reasonText || "run-failed", 120) || "run-failed";
    recordFailover({ from: oldPrimary.label, to: newPrimary.label, reason, category: categoryId });
    try {
      if (panelEl) refreshUi();
    } catch {}
    return { from: oldPrimary.label, to: newPrimary.label, reason };
  }

  function failoverNextModel(categoryIdOrOpts, reason) {
    let categoryId = null;
    let reasonText = typeof reason === "string" ? reason : "";
    if (typeof categoryIdOrOpts === "string") {
      categoryId = categoryIdOrOpts;
    } else if (categoryIdOrOpts && typeof categoryIdOrOpts === "object") {
      if (typeof categoryIdOrOpts.categoryId === "string") categoryId = categoryIdOrOpts.categoryId;
      if (typeof categoryIdOrOpts.reason === "string") reasonText = categoryIdOrOpts.reason;
    }
    if (!categoryId || categoryId === "auto") categoryId = categoryForMode(config.mode);
    if (!reasonText) reasonText = "manual-failover";
    return performFailoverRotation(categoryId, reasonText);
  }

  function handleIncomingFrameForFailover(frameString) {
    const failure = detectRunFailure(frameString, { inheritRunId: true });
    if (!failure) return false;
    if (failure.runId && handledFailureRunIds.has(failure.runId)) return false;
    if (Date.now() - lastFailoverAt < FAILOVER_COOLDOWN_MS) return false;
    const fallbackCategory = categoryForMode(config.mode);
    const categoryId =
      config.mode === "auto" &&
      lastSentAutoCategory &&
      activeCategoryIds().includes(lastSentAutoCategory)
        ? lastSentAutoCategory
        : fallbackCategory;
    const primary = config.models && config.models[categoryId];
    if (!primary || typeof primary.label !== "string" || !primary.label.trim()) return false;
    if (!fallbackListFor(categoryId).length) return false;
    if (!composerMatchesPrimary(primary)) return false;
    const result = failoverNextModel({ categoryId, reason: failure.reason || failure.failureClass || "run-failed" });
    if (!result) return false;
    if (failure.runId) {
      handledFailureRunIds.add(failure.runId);
      while (handledFailureRunIds.size > FAILOVER_HANDLED_LIMIT) {
        const first = handledFailureRunIds.values().next().value;
        handledFailureRunIds.delete(first);
      }
    }
    lastFailoverAt = Date.now();
    return true;
  }

  let wsBridgeInstalled = false;
  let httpBridgeInstalled = false;

  function stripModeInstructionsFromJsonText(text) {
    if (typeof text !== "string") return null;
    const hasModeInstruction = text.includes(MODE_INSTRUCTION_CLOSE);
    const hasPromptEdit = text.includes(PROMPT_EDIT_OPEN) && text.includes(PROMPT_EDIT_CLOSE);
    if (!hasModeInstruction && !hasPromptEdit) return null;
    let root;
    try {
      root = JSON.parse(text);
    } catch {
      return null;
    }
    let next = root;
    if (hasPromptEdit) next = processPromptEditIncoming(next, false);
    if (hasModeInstruction) next = stripModeInstructionDeep(next);
    if (next === root) return null;
    try {
      return JSON.stringify(next);
    } catch {
      return null;
    }
  }

  function isOrchestrationApiUrl(url) {
    return typeof url === "string" && url.includes("/api/orchestration/");
  }

  function requestUrlOf(args) {
    const input = args[0];
    if (typeof input === "string") return input;
    if (input && typeof input === "object" && typeof input.url === "string") return input.url;
    return "";
  }

  function installModePromptHttpBridge() {
    if (httpBridgeInstalled) return;
    const nativeFetch = window.fetch;
    if (typeof nativeFetch !== "function") return;
    try {
      window.fetch = function t3CodingModesFetch(...args) {
        let result;
        try {
          result = nativeFetch.apply(this, args);
        } catch (error) {
          recordBridgeError();
          return Promise.reject(error);
        }
        return Promise.resolve(result).then(async (response) => {
          try {
            if (!response || typeof response !== "object") return response;
            const responseUrl = typeof response.url === "string" ? response.url : "";
            if (!isOrchestrationApiUrl(requestUrlOf(args)) && !isOrchestrationApiUrl(responseUrl)) return response;
            const headers = response.headers;
            const contentType = headers && typeof headers.get === "function" ? headers.get("content-type") || "" : "";
            const contentTypeLower = String(contentType).toLowerCase();
            if (contentTypeLower.includes("ndjson") || contentTypeLower.includes("text/event-stream")) return response;
            if (!contentTypeLower.includes("json")) return response;
            if (typeof response.clone !== "function" || typeof response.text !== "function") return response;
            const text = await response.clone().text();
            const hasModeInstruction = text.includes(MODE_INSTRUCTION_CLOSE);
            const hasPromptEdit = text.includes(PROMPT_EDIT_OPEN) && text.includes(PROMPT_EDIT_CLOSE);
            if (!hasModeInstruction && !hasPromptEdit) return response;
            const nextBody = stripModeInstructionsFromJsonText(text);
            if (nextBody === null) return response;
            const ResponseCtor =
              (typeof Response === "function" && Response) ||
              (typeof window.Response === "function" && window.Response);
            if (typeof ResponseCtor !== "function") return response;
            const rebuilt = new ResponseCtor(nextBody, {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
            });
            for (const key of ["url", "type", "redirected"]) {
              try {
                Object.defineProperty(rebuilt, key, { value: response[key], configurable: true });
              } catch {}
            }
            recordHttpStrip();
            return rebuilt;
          } catch (error) {
            recordBridgeError();
            return response;
          }
        });
      };
      httpBridgeInstalled = true;
      bridgeStats.httpInstalled = true;
    } catch {
      recordBridgeError();
    }
  }

  function installModePromptWsBridge() {
    if (wsBridgeInstalled) return;
    const NativeWebSocket = window.WebSocket;
    if (typeof NativeWebSocket !== "function") return;
    class T3CodingModesWebSocket extends NativeWebSocket {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", (event) => {
          try {
            if (typeof event.data !== "string") return;
            const next = transformIncomingWsFrame(event.data);
            try {
              handleIncomingFrameForFailover(next);
            } catch {
              recordBridgeError();
            }
            if (next === event.data) return;
            Object.defineProperty(event, "data", { value: next, configurable: true });
          } catch {
            recordBridgeError();
          }
        });
      }
      send(data) {
        let next = data;
        try {
          if (typeof data === "string") next = transformOutgoingWsFrame(data);
        } catch {
          recordBridgeError();
        }
        return super.send(next);
      }
    }
    try {
      window.WebSocket = T3CodingModesWebSocket;
      wsBridgeInstalled = true;
      bridgeStats.wsInstalled = true;
    } catch {
      recordBridgeError();
    }
  }

  // ---------------------------------------------------------------------------
  // Prompt insertion
  // ---------------------------------------------------------------------------

  function placeCaretAtEnd(editor) {
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  }

  async function insertPrompt(text, replace) {
    const editor = getComposerEditor();
    if (!editor || !text) return false;
    editor.focus();
    await sleep(30);
    let inserted = false;
    try {
      if (replace) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        const sel = window.getSelection();
        if (!sel) return false;
        sel.removeAllRanges();
        sel.addRange(range);
        inserted = document.execCommand("insertText", false, text);
      } else {
        const current = (editor.innerText || editor.textContent || "").trim();
        placeCaretAtEnd(editor);
        inserted = document.execCommand("insertText", false, current ? "\n\n" + text : text);
      }
    } catch {
      inserted = false;
    }
    if (!inserted) return false;
    handleComposerInput();
    return true;
  }

  // ---------------------------------------------------------------------------
  // Composer chip + mode menu
  // ---------------------------------------------------------------------------

  function ensureChip() {
    const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
    if (!trigger || !trigger.parentElement) return;
    if (chipEl && chipEl.isConnected && chipEl.parentElement === trigger.parentElement && chipEl.nextElementSibling === trigger) return;
    const existing = document.getElementById("t3cm-chip");
    if (existing && existing !== chipEl) existing.remove();
    if (!chipEl) {
      chipEl = h("button", {
        type: "button",
        id: "t3cm-chip",
        class: "t3cm-chip",
        "aria-haspopup": "menu",
        "aria-expanded": "false",
      });
      chipEl.innerHTML = `<span class="t3cm-chip-icon">${ICONS.spark}</span><span class="t3cm-chip-label"></span><span class="t3cm-chip-cross" data-t3cm-chip-cross="true" hidden></span><svg class="t3cm-chip-chevron" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>`;
      chipEl.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleChipMenu();
      });
    }
    trigger.parentElement.insertBefore(chipEl, trigger);
    updateChipLabel();
  }

  function closeChipMenu(restoreFocus) {
    if (chipMenuEl) {
      chipMenuEl.remove();
      chipMenuEl = null;
    }
    if (chipEl) {
      chipEl.setAttribute("aria-expanded", "false");
      if (restoreFocus === true && typeof chipEl.focus === "function") {
        chipEl.focus({ preventScroll: true });
      }
    }
  }

  function toggleChipMenu() {
    if (chipMenuEl) {
      closeChipMenu();
      return;
    }
    if (!chipEl) return;
    let menuFilter = "";
    const menu = h("div", { class: "t3cm-menu", role: "menu", "aria-label": L("menuAria") });
    const filterHint = h("div", {
      class: "t3cm-menu-filter",
      "data-t3cm-menu-filter": "true",
      role: "status",
      "aria-live": "polite",
      hidden: true,
    });
    menu.appendChild(filterHint);
    const modeIds = activeModeIds();
    modeIds.forEach((modeId, index) => {
      const active = modeId === config.mode;
      const shortcut = index < 9 ? `Alt+${index + 1}` : "";
      const item = h(
        "button",
        {
          type: "button",
          class: "t3cm-menu-item" + (active ? " is-active" : ""),
          role: "menuitemradio",
          "aria-checked": active ? "true" : "false",
          "data-mode": modeId,
        },
        h("span", { class: "t3cm-menu-check", text: active ? "✓" : "" }),
        h(
          "span",
          { class: "t3cm-menu-text" },
          h("span", { class: "t3cm-menu-title" }, modeLabel(modeId)),
          h("span", { class: "t3cm-menu-desc" }, modeDesc(modeId)),
        ),
        shortcut ? h("kbd", { class: "t3cm-kbd t3cm-menu-kbd", title: L("shortcutHint", { n: index + 1 }) }, shortcut) : null,
      );
      item.dataset.search = `${modeLabel(modeId)} ${modeDesc(modeId)}`.toLowerCase();
      item.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeChipMenu();
        try {
          await applyMode(modeId);
        } catch {}
      });
      menu.appendChild(item);
    });
    const panelItem = h(
      "button",
      { type: "button", class: "t3cm-menu-item t3cm-menu-panel-item", role: "menuitem" },
      h("span", { class: "t3cm-menu-check", text: "⚙" }),
      h("span", { class: "t3cm-menu-text" }, h("span", { class: "t3cm-menu-title" }, L("menuPanel"))),
    );
    panelItem.dataset.search = L("menuPanel").toLowerCase();
    panelItem.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeChipMenu();
      setPanelOpen(true, { focusPanel: true });
    });
    menu.appendChild(h("div", { class: "t3cm-menu-sep" }));
    menu.appendChild(panelItem);
    document.body.appendChild(menu);
    chipMenuEl = menu;
    chipEl.setAttribute("aria-expanded", "true");
    const rect = chipEl.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let left = rect.left;
    let top = rect.top - menuRect.height - 6;
    if (top < 8) top = Math.min(rect.bottom + 6, window.innerHeight - menuRect.height - 8);
    if (left + menuRect.width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - menuRect.width - 8);
    if (left < 8) left = 8;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    function visibleMenuItems() {
      return Array.from(menu.querySelectorAll(".t3cm-menu-item")).filter((item) => !item.hidden);
    }

    function applyMenuFilter() {
      const query = menuFilter.trim().toLowerCase();
      for (const item of menu.querySelectorAll(".t3cm-menu-item")) {
        const hay = item.dataset.search || "";
        item.hidden = Boolean(query) && !hay.includes(query);
      }
      const visible = visibleMenuItems();
      if (!menuFilter) {
        filterHint.hidden = true;
        filterHint.textContent = "";
      } else if (!visible.length) {
        filterHint.hidden = false;
        filterHint.textContent = L("menuNoMatches");
      } else {
        filterHint.hidden = false;
        filterHint.textContent = L("menuFilter", { query: menuFilter });
      }
      if (!visible.includes(document.activeElement) && visible[0]) {
        visible[0].focus({ preventScroll: true });
      }
    }

    const menuItems = Array.from(menu.querySelectorAll(".t3cm-menu-item"));
    const initialItem = menuItems.find((item) => item.classList.contains("is-active")) || menuItems[0];
    if (initialItem) initialItem.focus({ preventScroll: true });
    menu.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeChipMenu(true);
        return;
      }
      if (event.key === "Enter") {
        const active = document.activeElement;
        const activeItem =
          active && typeof active.closest === "function" ? active.closest(".t3cm-menu-item") : null;
        const target = activeItem && !activeItem.hidden ? activeItem : visibleMenuItems()[0];
        if (target) {
          event.preventDefault();
          target.click();
        }
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        if (menuFilter) {
          menuFilter = menuFilter.slice(0, -1);
          applyMenuFilter();
        }
        return;
      }
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        const items = visibleMenuItems();
        if (!items.length) return;
        const index = items.indexOf(document.activeElement);
        let next = index;
        if (event.key === "ArrowDown") next = (index + 1) % items.length;
        else if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = items.length - 1;
        event.preventDefault();
        items[next]?.focus({ preventScroll: true });
        return;
      }
      if (
        typeof event.key === "string" &&
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        menuFilter += event.key;
        applyMenuFilter();
      }
    });
  }

  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target;
      if (chipMenuEl && !chipMenuEl.contains(target) && !(chipEl && chipEl.contains(target))) {
        closeChipMenu();
      }
    },
    true,
  );
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (!config.open || !target || !target.closest) return;
      if (
        target.closest(
          '#t3cm-panel, #t3cm-header-btn, #t3cm-chip, .t3cm-menu, [data-base-ui-portal], [data-chat-provider-model-picker="true"]',
        )
      ) {
        return;
      }
      setPanelOpen(false);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      if (chipMenuEl) {
        if (typeof event.preventDefault === "function") event.preventDefault();
        if (typeof event.stopPropagation === "function") event.stopPropagation();
        closeChipMenu(true);
        return;
      }
      if (!config.open || isPickerOpen()) return;
      if (isEditableFocusTarget(event.target) || isEditableFocusTarget(document.activeElement)) return;
      setPanelOpen(false, { restoreFocus: true });
    },
    true,
  );

  // ---------------------------------------------------------------------------
  // Right-side panel
  // ---------------------------------------------------------------------------

  function sectionState() {
    if (!config.ui || typeof config.ui !== "object") config.ui = {};
    if (!config.ui.sections || typeof config.ui.sections !== "object") {
      config.ui.sections = { ...DEFAULT_SECTION_STATE };
    }
    return config.ui.sections;
  }

  function isSectionOpen(id) {
    const value = sectionState()[id];
    if (typeof value === "boolean") return value;
    return Boolean(DEFAULT_SECTION_STATE[id]);
  }

  function setSectionOpen(id, open) {
    sectionState()[id] = !!open;
    saveConfig();
  }

  function applySectionOpen(section, open) {
    if (!section) return;
    section.classList.toggle("is-collapsed", !open);
    const toggle = section.querySelector(".t3cm-section-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", open ? "true" : "false");
    const body = section.querySelector(".t3cm-section-body");
    if (body) body.hidden = !open;
  }

  function createSection(id, title, actions) {
    const section = h("section", { class: "t3cm-section t3cm-collapsible", "data-t3cm-section": id });
    const toggle = h(
      "button",
      {
        type: "button",
        class: "t3cm-section-toggle",
        "aria-expanded": "false",
        "aria-controls": `t3cm-section-body-${id}`,
        title: L("sectionCollapseAria", { title }),
      },
      h("span", { class: "t3cm-chevron", "aria-hidden": "true", html: ICONS.chevron }),
      h("span", { class: "t3cm-section-title" }, title),
    );
    const head = h("div", { class: "t3cm-section-head" }, toggle, actions || null);
    const body = h("div", { class: "t3cm-section-body", id: `t3cm-section-body-${id}` });
    toggle.addEventListener("click", () => {
      const next = !isSectionOpen(id);
      setSectionOpen(id, next);
      applySectionOpen(section, next);
    });
    section.appendChild(head);
    section.appendChild(body);
    applySectionOpen(section, isSectionOpen(id));
    return { section, head, body };
  }

  function formatShortTime(ts) {
    if (!ts) return "—";
    try {
      return new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch {
      try {
        return new Date(ts).toISOString().slice(11, 19);
      } catch {
        return "—";
      }
    }
  }

  function setTextIfChanged(el, text) {
    if (!el) return;
    if (el.textContent !== text) el.textContent = text;
  }

  function compareVersions(a, b) {
    const parse = (value) =>
      String(value || "")
        .trim()
        .replace(/^v/i, "")
        .split(/[.\s-]/)
        .map((part) => Number.parseInt(part, 10))
        .map((n) => (Number.isFinite(n) ? n : 0));
    const left = parse(a);
    const right = parse(b);
    const len = Math.max(left.length, right.length);
    for (let i = 0; i < len; i += 1) {
      const x = left[i] || 0;
      const y = right[i] || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  function isEditableFocusTarget(target) {
    if (!target) return false;
    const tag = target.tagName ? String(target.tagName).toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (target.isContentEditable === true) return true;
    if (typeof target.closest === "function") {
      try {
        if (target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return true;
      } catch {}
    }
    return false;
  }

  async function copyTextToClipboard(text) {
    const value = String(text || "");
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {}
    try {
      if (typeof document === "undefined" || !document.body || typeof document.createElement !== "function") return false;
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      if (typeof ta.select === "function") ta.select();
      const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
      ta.remove();
      return !!ok;
    } catch {
      return false;
    }
  }

  function buildPromptDiffLines(defaultText, currentText) {
    const a = String(defaultText ?? "").replace(/\r\n/g, "\n").split("\n");
    const b = String(currentText ?? "").replace(/\r\n/g, "\n").split("\n");
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        out.push({ type: "same", text: a[i] });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push({ type: "del", text: a[i] });
        i += 1;
      } else {
        out.push({ type: "add", text: b[j] });
        j += 1;
      }
    }
    while (i < n) {
      out.push({ type: "del", text: a[i] });
      i += 1;
    }
    while (j < m) {
      out.push({ type: "add", text: b[j] });
      j += 1;
    }
    return out;
  }

  function buildPromptDiffText() {
    const modeId = config.promptFor;
    const lines = buildPromptDiffLines(defaultPrompt(modeId), getPrompt(modeId));
    if (lines.every((line) => line.type === "same")) return L("diffNoChanges");
    return lines
      .map((line) => {
        if (line.type === "del") return `- ${line.text}`;
        if (line.type === "add") return `+ ${line.text}`;
        return `  ${line.text}`;
      })
      .join("\n");
  }

  function shouldShowCrossModelWarning() {
    const models = config && config.models ? config.models : {};
    const review = models.review;
    const code = models.code;
    if (!review || !code) return false;
    const reviewTarget = inferDelegateTarget(review);
    const codeTarget = inferDelegateTarget(code);
    return Boolean(
      reviewTarget.resolved &&
        codeTarget.resolved &&
        reviewTarget.providerInstanceId &&
        codeTarget.providerInstanceId &&
        reviewTarget.providerInstanceId === codeTarget.providerInstanceId,
    );
  }

  function bridgeStatusFromStats(stats) {
    const count = (stats.wsInstalled ? 1 : 0) + (stats.httpInstalled ? 1 : 0);
    return count === 2 ? "ok" : count === 1 ? "partial" : "off";
  }

  function bridgeStatusText(state) {
    if (state === "ok") return L("bridgeStatusOk");
    if (state === "partial") return L("bridgeStatusPartial");
    return L("bridgeStatusOff");
  }

  function createBridgePill(label, dataAttr) {
    return h(
      "span",
      { class: "t3cm-pill", [dataAttr]: "true" },
      h("span", { class: "t3cm-pill-dot", "aria-hidden": "true" }),
      h("span", { class: "t3cm-pill-label" }, label),
      h("span", { class: "t3cm-pill-state" }, "—"),
    );
  }

  function updateBridgePill(selector, installed) {
    if (!panelEl) return;
    const pill = panelEl.querySelector(selector);
    if (!pill) return;
    const stateEl = pill.querySelector(".t3cm-pill-state");
    setTextIfChanged(stateEl, installed ? L("bridgeOn") : L("bridgeOff"));
    pill.classList.toggle("is-on", !!installed);
    pill.classList.toggle("is-off", !installed);
  }

  function updatePromptDerived() {
    if (!panelEl) return;
    const promptText =
      promptTextarea && typeof promptTextarea.value === "string"
        ? promptTextarea.value
        : getPrompt(config.promptFor);
    const chars = promptText.length;
    const tokens = Math.ceil(chars / 4);
    const counter = panelEl.querySelector("[data-t3cm-prompt-counter]");
    if (counter) {
      setTextIfChanged(counter, `${L("promptChars", { count: chars })} · ${L("promptTokens", { tokens })}`);
    }
    const effective = panelEl.querySelector("[data-t3cm-effective-prompt]");
    if (effective) setTextIfChanged(effective, getEffectivePrompt(config.promptFor));
    const previewBtn = panelEl.querySelector("[data-t3cm-preview-toggle]");
    const previewBlock = panelEl.querySelector("[data-t3cm-preview-block]");
    if (previewBtn) {
      previewBtn.setAttribute("aria-expanded", promptPreviewOpen ? "true" : "false");
      previewBtn.classList.toggle("is-active", promptPreviewOpen);
    }
    if (previewBlock) {
      previewBlock.hidden = !promptPreviewOpen;
      if (promptPreviewOpen) setTextIfChanged(previewBlock, previewInjection("..."));
    }
    const diffBtn = panelEl.querySelector("[data-t3cm-diff-toggle]");
    const diffBlock = panelEl.querySelector("[data-t3cm-diff-block]");
    if (diffBtn) {
      diffBtn.setAttribute("aria-expanded", promptDiffOpen ? "true" : "false");
      diffBtn.classList.toggle("is-active", promptDiffOpen);
    }
    if (diffBlock) {
      diffBlock.hidden = !promptDiffOpen;
      if (promptDiffOpen) setTextIfChanged(diffBlock, buildPromptDiffText());
    }
    updateSettingsSummary();
  }

  function updateDiagnosticsUi() {
    if (!panelEl) return;
    const stats = getBridgeStats();
    const dot = panelEl.querySelector("[data-t3cm-bridge-dot]");
    if (dot) {
      const state = stats.errors > 0 ? "error" : bridgeStatusFromStats(stats);
      if (dot.dataset.state !== state) dot.dataset.state = state;
      const text = L("bridgeDotTitle", {
        ws: stats.wsInstalled ? L("bridgeOn") : L("bridgeOff"),
        http: stats.httpInstalled ? L("bridgeOn") : L("bridgeOff"),
        errors: stats.errors,
      });
      if (dot.title !== text) dot.title = text;
      if (dot.getAttribute("aria-label") !== text) dot.setAttribute("aria-label", text);
    }
    updateBridgePill("[data-t3cm-ws-pill]", stats.wsInstalled);
    updateBridgePill("[data-t3cm-http-pill]", stats.httpInstalled);
    const statKeys = [
      ["injected", "bridgeInjected"],
      ["strippedWs", "bridgeStrippedWs"],
      ["strippedHttp", "bridgeStrippedHttp"],
      ["promptEdits", "bridgePromptEdits"],
      ["errors", "bridgeErrors"],
    ];
    for (const [key] of statKeys) {
      const el = panelEl.querySelector(`[data-t3cm-stat="${key}"]`);
      if (el) setTextIfChanged(el, String(typeof stats[key] === "number" ? stats[key] : 0));
    }
    const lastInjected = panelEl.querySelector("[data-t3cm-last-injected]");
    if (lastInjected) setTextIfChanged(lastInjected, formatShortTime(stats.lastInjectedAt));
    const lastStripped = panelEl.querySelector("[data-t3cm-last-stripped]");
    if (lastStripped) setTextIfChanged(lastStripped, formatShortTime(stats.lastStrippedAt));
    const recentEl = panelEl.querySelector("[data-t3cm-bridge-recent]");
    if (recentEl) {
      const recent = stats.recentInjected.slice(-5).reverse();
      const signature = recent.map((entry) => `${entry.time}:${entry.mode}:${entry.length}`).join("|");
      if (recentEl.dataset.signature !== signature) {
        recentEl.dataset.signature = signature;
        while (recentEl.firstChild) recentEl.removeChild(recentEl.firstChild);
        if (!recent.length) {
          recentEl.appendChild(h("div", { class: "t3cm-hint" }, L("bridgeNoRecent")));
        } else {
          for (const entry of recent) {
            recentEl.appendChild(
              h(
                "div",
                { class: "t3cm-recent-item" },
                h("span", { class: "t3cm-recent-time" }, formatShortTime(entry.time)),
                h("span", { class: "t3cm-recent-mode" }, String(entry.mode || "")),
                h("span", { class: "t3cm-recent-len" }, L("bridgeLength", { count: entry.length })),
              ),
            );
          }
        }
      }
    }
    const failoverCountEl = panelEl.querySelector("[data-t3cm-failover-count]");
    if (failoverCountEl) {
      setTextIfChanged(failoverCountEl, String(typeof stats.failovers === "number" ? stats.failovers : 0));
    }
    const failoverEl = panelEl.querySelector("[data-t3cm-failover-recent]");
    if (failoverEl) {
      const recentFailovers = (stats.recentFailovers || []).slice(-5).reverse();
      const signature = recentFailovers
        .map((entry) => `${entry.time}:${entry.from}:${entry.to}:${entry.reason}`)
        .join("|");
      if (failoverEl.dataset.signature !== signature) {
        failoverEl.dataset.signature = signature;
        while (failoverEl.firstChild) failoverEl.removeChild(failoverEl.firstChild);
        if (!recentFailovers.length) {
          failoverEl.appendChild(h("div", { class: "t3cm-hint" }, L("failoverNone")));
        } else {
          for (const entry of recentFailovers) {
            const time = formatShortTime(entry.time);
            failoverEl.appendChild(
              h(
                "div",
                {
                  class: "t3cm-failover-item",
                  title: `${time} · ${entry.from || "—"} → ${entry.to || "—"} · ${entry.reason || ""}`,
                },
                L("failoverRow", {
                  time,
                  from: entry.from || "—",
                  to: entry.to || "—",
                  reason: entry.reason || "",
                }),
              ),
            );
          }
        }
      }
    }
    const importStatus = panelEl.querySelector("[data-t3cm-settings-status]");
    if (importStatus) {
      if (settingsImportMessage && settingsImportMessage.key) {
        setTextIfChanged(importStatus, L(settingsImportMessage.key, settingsImportMessage.params));
        importStatus.classList.toggle("t3cm-error", settingsImportMessage.kind === "error");
        importStatus.classList.toggle("t3cm-success", settingsImportMessage.kind === "ok");
      } else {
        setTextIfChanged(importStatus, "");
        importStatus.classList.remove("t3cm-error", "t3cm-success");
      }
    }
    updateSettingsSummary();
  }

  function updateSettingsSummary() {
    if (!panelEl) return;
    const settingsSummary = panelEl.querySelector("[data-t3cm-settings-summary]");
    if (settingsSummary) setTextIfChanged(settingsSummary, settingsSummaryText());
  }

  function settingsSummaryText() {
    let subagents = 0;
    if (config.subagents && typeof config.subagents === "object") {
      for (const list of Object.values(config.subagents)) {
        if (Array.isArray(list)) subagents += list.length;
      }
    }
    return L("settingsSummary", {
      modes: activeModeIds().length,
      custom: config.customModes.length,
      subagents,
      prompts: Object.keys(config.prompts || {}).length,
      limits: Object.keys(config.stepLimits || {}).length,
    });
  }

  function readFileAsText(file) {
    if (file && typeof file.text === "function") return file.text();
    return new Promise((resolve, reject) => {
      try {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error || new Error("Read failed"));
        reader.readAsText(file);
      } catch (error) {
        reject(error);
      }
    });
  }

  function downloadConfigFile() {
    let url = null;
    let link = null;
    try {
      if (
        typeof Blob === "undefined" ||
        typeof URL === "undefined" ||
        typeof URL.createObjectURL !== "function" ||
        typeof document === "undefined" ||
        typeof document.createElement !== "function" ||
        !document.body
      ) {
        return false;
      }
      const blob = new Blob([exportConfig()], { type: "application/json" });
      url = URL.createObjectURL(blob);
      link = document.createElement("a");
      link.href = url;
      link.download = "t3code-coding-modes-settings.json";
      link.rel = "noopener";
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }, 1000);
      return true;
    } catch {
      if (url) {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }
      if (link) {
        try {
          link.remove();
        } catch {}
      }
      return false;
    }
  }

  function focusPanelInitial() {
    if (!panelEl) return;
    const target =
      panelEl.querySelector(".t3cm-mode-btn") ||
      panelEl.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
  }

  function restoreHeaderFocus() {
    if (headerBtn && headerBtn.isConnected && typeof headerBtn.focus === "function") {
      headerBtn.focus({ preventScroll: true });
    }
  }

  function setPanelOpen(open, options) {
    const focusPanel = Boolean(options && options.focusPanel);
    const restoreFocus = Boolean(options && options.restoreFocus);
    const activeInsidePanel = Boolean(
      panelEl &&
        document.activeElement &&
        typeof panelEl.contains === "function" &&
        panelEl.contains(document.activeElement),
    );
    config.open = !!open;
    saveConfig();
    if (panelEl) panelEl.classList.toggle("is-open", config.open);
    document.documentElement.classList.toggle("t3cm-panel-open", config.open);
    if (headerBtn) {
      if (config.open) headerBtn.setAttribute("data-pressed", "");
      else headerBtn.removeAttribute("data-pressed");
      headerBtn.setAttribute("aria-pressed", config.open ? "true" : "false");
    }
    if (config.open) {
      if (modelsCache.length) {
        ensureDefaultModels();
        refreshUi();
      } else {
        setModelsStatus("loadingModels");
        refreshUi();
        ensureModelsReady(10000).then((ready) => {
          setModelsStatus(null);
          if (ready) ensureDefaultModels();
          refreshUi();
        });
      }
    } else {
      refreshUi();
    }
    syncPanelTop();
    if (config.open) {
      if (focusPanel) focusPanelInitial();
    } else if (restoreFocus || activeInsidePanel) {
      restoreHeaderFocus();
    }
  }

  function ensureHeaderButton() {
    if (headerBtn && headerBtn.isConnected) {
      headerBtn.setAttribute("aria-label", L("headerAria"));
      headerBtn.title = L("headerTitle");
      headerBtn.setAttribute("aria-controls", "t3cm-panel");
      headerBtn.setAttribute("aria-expanded", config.open ? "true" : "false");
      return;
    }
    const rightToggle =
      document.querySelector("[data-right-panel-toggle]") ||
      document.querySelector('button[aria-label="Toggle right panel"]');
    if (!rightToggle || !rightToggle.parentElement) return;
    headerBtn = h("button", {
      type: "button",
      id: "t3cm-header-btn",
      class: rightToggle.className,
      "data-slot": "toggle",
      "aria-label": L("headerAria"),
      title: L("headerTitle"),
      "aria-controls": "t3cm-panel",
      "aria-expanded": config.open ? "true" : "false",
    });
    headerBtn.innerHTML = ICONS.sliders;
    headerBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const next = !config.open;
      setPanelOpen(next, { focusPanel: next });
    });
    rightToggle.parentElement.insertBefore(headerBtn, rightToggle);
    if (config.open) {
      headerBtn.setAttribute("data-pressed", "");
      headerBtn.setAttribute("aria-pressed", "true");
    } else {
      headerBtn.setAttribute("aria-pressed", "false");
    }
  }

  function syncPanelTop() {
    const anchor = headerBtn || document.querySelector("[data-right-panel-toggle]");
    if (!anchor) return;
    let el = anchor;
    let bottom = 0;
    for (let i = 0; i < 8 && el && el !== document.body; i += 1) {
      const rect = el.getBoundingClientRect();
      if (rect.height >= 24 && rect.height <= 96 && rect.top <= 8) {
        bottom = Math.max(bottom, rect.bottom);
      }
      el = el.parentElement;
    }
    if (bottom > 0) {
      document.documentElement.style.setProperty("--t3cm-panel-top", `${Math.ceil(bottom)}px`);
    }
  }

  function ensurePanel() {
    if (panelEl && panelEl.isConnected) return panelEl;
    const existing = document.getElementById("t3cm-panel");
    if (existing) existing.remove();
    panelEl = h("aside", {
      id: "t3cm-panel",
      class: "t3cm-panel" + (config.open ? " is-open" : ""),
      "aria-label": L("headerAria"),
    });
    const header = h(
      "header",
      { class: "t3cm-panel-header" },
      h(
        "div",
        { class: "t3cm-panel-title-wrap" },
        h("span", { class: "t3cm-panel-icon", html: ICONS.sliders }),
        h(
          "div",
          { class: "t3cm-panel-heading" },
          h("div", { class: "t3cm-panel-title" }, L("panelTitle")),
          h("div", { class: "t3cm-panel-subtitle" }, L("panelSubtitle")),
        ),
      ),
      h(
        "div",
        { class: "t3cm-panel-header-actions" },
        h("span", {
          class: "t3cm-status-dot",
          "data-t3cm-bridge-dot": "true",
          role: "status",
          "aria-live": "polite",
        }),
        h("button", {
          type: "button",
          class: "t3cm-icon-btn",
          "aria-label": L("close"),
          title: L("close"),
          html: ICONS.close,
          onclick: () => setPanelOpen(false, { restoreFocus: true }),
        }),
      ),
    );
    panelEl.appendChild(header);

    const body = h("div", { class: "t3cm-panel-body" });

    // Modes section
    const modesSection = createSection("modes", L("sectionMode"));
    const modesGrid = h("div", { class: "t3cm-modes-grid", role: "radiogroup", "aria-label": L("modesGroupAria") });
    const modeIds = activeModeIds();
    modeIds.forEach((modeId, index) => {
      const shortcut = index < 9 ? `Alt+${index + 1}` : "";
      const btn = h(
        "button",
        {
          type: "button",
          class: "t3cm-mode-btn",
          "data-mode": modeId,
          role: "radio",
          "aria-checked": "false",
          title: modeDesc(modeId),
          onclick: () => {
            try {
              const pending = applyMode(modeId);
              if (pending && typeof pending.catch === "function") pending.catch(() => {});
            } catch {}
          },
        },
        h("span", { class: "t3cm-mode-label" }, modeLabel(modeId)),
        shortcut
          ? h("kbd", { class: "t3cm-kbd", title: L("shortcutHint", { n: index + 1 }) }, shortcut)
          : null,
      );
      modesGrid.appendChild(btn);
    });
    modesSection.body.appendChild(modesGrid);
    detectHintEl = h("div", { class: "t3cm-hint", "aria-live": "polite" });
    modesSection.body.appendChild(detectHintEl);
    body.appendChild(modesSection.section);

    // Models section
    const modelsActions = h("div", { class: "t3cm-section-actions" });
    const addModeBtn = h("button", {
      type: "button",
      class: "t3cm-small-btn",
      title: L("addMode"),
      "aria-expanded": "false",
    });
    addModeBtn.innerHTML = `<span aria-hidden="true">+</span><span>${escapeHtml(L("addMode"))}</span>`;
    const refreshBtn = h("button", {
      type: "button",
      class: "t3cm-small-btn",
      title: L("refreshTitle"),
      onclick: async () => {
        setModelsStatus("loadingModels");
        await scrapeModels();
        setModelsStatus(null);
        refreshUi();
      },
    });
    refreshBtn.innerHTML = `${ICONS.refresh}<span>${escapeHtml(L("refresh"))}</span>`;
    modelsActions.appendChild(addModeBtn);
    modelsActions.appendChild(refreshBtn);
    const modelsSection = createSection("models", L("sectionModels"), modelsActions);
    modelsStatusEl = h("div", { class: "t3cm-hint t3cm-models-status" });
    modelsSection.body.appendChild(modelsStatusEl);

    const addForm = h("form", { class: "t3cm-add-form", hidden: true });
    const addNameInput = h("input", {
      type: "text",
      class: "t3cm-input",
      "data-t3cm-add-name": "true",
      placeholder: L("modeName"),
      "aria-label": L("modeName"),
      maxlength: "64",
      autocomplete: "off",
    });
    const addDescInput = h("input", {
      type: "text",
      class: "t3cm-input",
      "data-t3cm-add-desc": "true",
      placeholder: L("modeDesc"),
      "aria-label": L("modeDesc"),
      maxlength: "240",
      autocomplete: "off",
    });
    const addPromptInput = h("textarea", {
      class: "t3cm-textarea t3cm-textarea-sm",
      "data-t3cm-add-prompt": "true",
      rows: "3",
      placeholder: L("modePrompt"),
      "aria-label": L("modePrompt"),
    });
    const addError = h("div", { class: "t3cm-hint t3cm-error" });
    const addSubmit = h("button", { type: "submit", class: "t3cm-btn t3cm-btn-primary" }, L("addConfirm"));
    const addCancel = h("button", { type: "button", class: "t3cm-btn t3cm-btn-ghost" }, L("cancel"));
    const addActions = h("div", { class: "t3cm-actions" }, addSubmit, addCancel);
    addForm.appendChild(addNameInput);
    addForm.appendChild(addDescInput);
    addForm.appendChild(addPromptInput);
    addForm.appendChild(addError);
    addForm.appendChild(addActions);
    const setAddFormOpen = (open) => {
      addForm.hidden = !open;
      addModeBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        addError.textContent = "";
        addNameInput.focus({ preventScroll: true });
      }
    };
    addModeBtn.addEventListener("click", () => {
      setAddFormOpen(addForm.hidden);
    });
    addCancel.addEventListener("click", () => {
      addForm.reset();
      addError.textContent = "";
      setAddFormOpen(false);
    });
    addForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const label = addNameInput.value.trim();
      if (!label) {
        addError.textContent = L("nameRequired");
        addNameInput.focus({ preventScroll: true });
        return;
      }
      addCustomMode({
        label,
        desc: addDescInput.value.trim(),
        prompt: addPromptInput.value,
      });
    });
    modelsSection.body.appendChild(addForm);
    const chevronSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    for (const categoryId of activeCategoryIds()) {
      const label = categoryLabel(categoryId);
      const button = h("button", {
        type: "button",
        class: "t3cm-model-btn",
        "data-t3cm-model-pick": categoryId,
        "aria-label": `${L("modelFor")}: ${label}`,
        "aria-haspopup": "dialog",
        title: L("pickModelTitle"),
        onclick: () => {
          try {
            const pending = pickModelForCategory(categoryId);
            if (pending && typeof pending.catch === "function") pending.catch(() => {});
          } catch {}
        },
      });
      button.innerHTML = `<span class="t3cm-model-btn-label"></span>${chevronSvg}`;
      const deleteBtn = h("button", {
        type: "button",
        class: "t3cm-icon-btn t3cm-delete-btn",
        "data-t3cm-delete-mode": categoryId,
        "aria-label": `${L("deleteMode")}: ${label}`,
        title: `${L("deleteMode")}: ${label}`,
        html: ICONS.trash,
        onclick: () => {
          try {
            const pending = deleteMode(categoryId);
            if (pending && typeof pending.catch === "function") pending.catch(() => {});
          } catch {}
        },
      });
      const providerBadge = h("span", {
        class: "t3cm-badge t3cm-provider-badge",
        "data-t3cm-provider-badge": categoryId,
      });
      const targetEl = h("div", {
        class: "t3cm-model-target",
        "data-t3cm-model-target": categoryId,
      });
      const mainBadge = h(
        "span",
        {
          class: "t3cm-badge t3cm-main-badge",
          "data-t3cm-subagent-main-badge": categoryId,
          hidden: true,
        },
        L("subagentMainBadge", { count: 0 }),
      );
      const failoverBadge = h(
        "span",
        {
          class: "t3cm-badge t3cm-failover-badge",
          "data-t3cm-subagent-failover-badge": categoryId,
          hidden: true,
        },
        L("subagentFailoverBadge", { count: 0 }),
      );
      const addSubagentBtn = h(
        "button",
        {
          type: "button",
          class: "t3cm-small-btn t3cm-subagent-add",
          "data-t3cm-subagent-add": categoryId,
          "aria-label": `${L("subagentAdd")}: ${label}`,
          title: L("subagentAdd"),
          onclick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            onAddSubagent(categoryId);
          },
        },
        L("subagentAdd"),
      );
      const subagentCount = h(
        "span",
        { class: "t3cm-subagent-count", "data-t3cm-subagent-count": categoryId },
        "0",
      );
      const subagentList = h("div", {
        class: "t3cm-subagent-list",
        "data-t3cm-subagent-list": categoryId,
      });
      const subagentsBox = h(
        "div",
        { class: "t3cm-model-slot t3cm-slot-subagents", "data-t3cm-subagents": categoryId },
        h(
          "div",
          { class: "t3cm-subagents-head" },
          h("div", { class: "t3cm-slot-label" }, L("subagentsLabel")),
          subagentCount,
          addSubagentBtn,
        ),
        h(
          "div",
          { class: "t3cm-subagent-legend" },
          h("div", { class: "t3cm-subagent-hint is-main" }, L("subagentMainHint")),
          h("div", { class: "t3cm-subagent-hint is-failover" }, L("subagentFailoverHint")),
        ),
        subagentList,
      );
      modelsSection.body.appendChild(
        h(
          "div",
          { class: "t3cm-model-row", "data-t3cm-model-row": categoryId },
          h(
            "div",
            { class: "t3cm-model-row-head" },
            h(
              "div",
              { class: "t3cm-model-row-title" },
              h("span", {
                class: "t3cm-model-status-dot",
                "data-t3cm-model-status": "loading",
                role: "img",
                "aria-label": L("modelStatusLoading"),
                title: L("modelStatusLoading"),
              }),
              h("span", { class: "t3cm-row-label", title: label }, label),
            ),
            h("div", { class: "t3cm-model-row-badges" }, mainBadge, failoverBadge, providerBadge),
          ),
          h(
            "div",
            { class: "t3cm-model-slot t3cm-slot-primary", "data-t3cm-primary-slot": categoryId },
            h("div", { class: "t3cm-slot-label" }, L("mainModelLabel")),
            h("div", { class: "t3cm-model-cell" }, button, deleteBtn),
            targetEl,
          ),
          subagentsBox,
        ),
      );
    }
    const crossWarning = h("div", {
      class: "t3cm-warning-banner",
      "data-t3cm-cross-warning": "true",
      role: "status",
      "aria-live": "polite",
      hidden: true,
    });
    const warningAnchor =
      modelsSection.body.querySelector('[data-t3cm-model-row="review"]') ||
      modelsSection.body.querySelector('[data-t3cm-model-row="code"]');
    if (warningAnchor && warningAnchor.parentElement === modelsSection.body) {
      modelsSection.body.insertBefore(crossWarning, warningAnchor.nextSibling);
    } else {
      modelsSection.body.appendChild(crossWarning);
    }
    body.appendChild(modelsSection.section);

    // Delegation & review section
    const delegationSection = createSection("delegation", L("sectionDelegation"));
    const delegationBadge = h("span", {
      class: "t3cm-badge t3cm-delegation-badge",
      "data-t3cm-delegation-badge": "true",
      role: "status",
      "aria-live": "polite",
    });
    const delegationList = h("div", {
      class: "t3cm-delegation-list",
      "data-t3cm-delegation-list": "true",
    });
    delegationSection.body.appendChild(delegationBadge);
    delegationSection.body.appendChild(delegationList);
    delegationSection.body.appendChild(
      h("div", { class: "t3cm-hint t3cm-note" }, L("delegationNote")),
    );
    body.appendChild(delegationSection.section);

    // Access & MCP section
    const accessSection = createSection("access", L("sectionAccess"));
    const accessTable = h("div", { class: "t3cm-access-table" });
    accessTable.appendChild(
      h(
        "div",
        { class: "t3cm-access-row t3cm-access-head" },
        h("span", { class: "t3cm-access-mode" }, L("columnMode")),
        h("span", { class: "t3cm-access-ro", title: L("roTitle") }, "RO"),
        h("span", { class: "t3cm-access-mcp" }, "MCP"),
        h("span", { class: "t3cm-access-step", title: L("stepLimitHint") }, L("stepLimitLabel")),
      ),
    );
    const stepLimitMsg = h("div", {
      class: "t3cm-hint t3cm-error",
      "data-t3cm-step-limit-msg": "true",
      role: "status",
      "aria-live": "polite",
      hidden: true,
    });
    for (const modeId of activeModeIds()) {
      const label = modeLabel(modeId);
      const ro = h("input", {
        type: "checkbox",
        class: "t3cm-checkbox",
        "data-t3cm-ro": modeId,
        "aria-label": `${L("roTitle")}: ${label}`,
        title: L("roTitle"),
      });
      ro.addEventListener("change", () => {
        config.options[modeId].readOnly = ro.checked;
        saveConfig();
        refreshUi();
      });
      const mcp = h("select", {
        class: "t3cm-select t3cm-select-sm",
        "data-t3cm-mcp": modeId,
        "aria-label": `${L("mcpAria")}: ${label}`,
        title: L("mcpAria"),
      });
      mcp.appendChild(h("option", { value: "inherit" }, L("mcpInherit")));
      mcp.appendChild(h("option", { value: "allow" }, L("mcpAllow")));
      mcp.appendChild(h("option", { value: "off" }, L("mcpOff")));
      mcp.addEventListener("change", () => {
        config.options[modeId].mcp = mcp.value;
        saveConfig();
        refreshUi();
      });
      const step = h("input", {
        type: "number",
        class: "t3cm-step-input",
        "data-t3cm-step-limit": modeId,
        min: "1",
        max: "999",
        step: "1",
        inputmode: "numeric",
        placeholder: L("stepLimitPlaceholder"),
        "aria-label": `${L("stepLimitLabel")}: ${label}`,
        title: L("stepLimitHint"),
      });
      const applyStepLimitInput = () => {
        const rawValue = typeof step.value === "string" ? step.value.trim() : "";
        const clearInvalid = () => {
          step.classList.remove("is-invalid");
          step.removeAttribute("aria-invalid");
          step.title = L("stepLimitHint");
          stepLimitMsg.hidden = true;
          stepLimitMsg.textContent = "";
        };
        if (!rawValue) {
          if (config.stepLimits && typeof config.stepLimits === "object") delete config.stepLimits[modeId];
          clearInvalid();
          saveConfig();
          updatePromptDerived();
          return;
        }
        const value = Number(rawValue);
        if (/^\d+$/.test(rawValue) && Number.isInteger(value) && value >= 1 && value <= 999) {
          if (!config.stepLimits || typeof config.stepLimits !== "object") config.stepLimits = {};
          config.stepLimits[modeId] = value;
          clearInvalid();
          saveConfig();
          updatePromptDerived();
        } else {
          step.classList.add("is-invalid");
          step.setAttribute("aria-invalid", "true");
          step.title = L("stepLimitInvalid");
          stepLimitMsg.hidden = false;
          stepLimitMsg.textContent = L("stepLimitInvalid");
        }
      };
      step.addEventListener("input", applyStepLimitInput);
      step.addEventListener("change", applyStepLimitInput);
      accessTable.appendChild(
        h(
          "div",
          { class: "t3cm-access-row" },
          h("span", { class: "t3cm-access-mode", title: label }, label),
          h("span", { class: "t3cm-access-ro" }, ro),
          h("span", { class: "t3cm-access-mcp" }, mcp),
          h("span", { class: "t3cm-access-step" }, step),
        ),
      );
    }
    accessSection.body.appendChild(accessTable);
    accessSection.body.appendChild(stepLimitMsg);
    const lockSubagentsSwitch = h("button", {
      type: "button",
      class: "t3cm-switch",
      role: "switch",
      "aria-checked": config.lockSubagents !== false ? "true" : "false",
      "aria-labelledby": "t3cm-lock-subagents-label",
      "aria-describedby": "t3cm-lock-subagents-hint",
      "data-t3cm-lock-subagents": "true",
      title: L("lockSubagentsHint"),
    }, h("span", { class: "t3cm-switch-thumb", "aria-hidden": "true" }));
    lockSubagentsSwitch.addEventListener("click", () => {
      config.lockSubagents = !(config.lockSubagents !== false);
      saveConfig();
      refreshUi();
    });
    accessSection.body.appendChild(
      h(
        "div",
        { class: "t3cm-lock-row" },
        h(
          "div",
          { class: "t3cm-lock-text" },
          h("div", { class: "t3cm-lock-label", id: "t3cm-lock-subagents-label" }, L("lockSubagentsLabel")),
          h("div", { class: "t3cm-hint", id: "t3cm-lock-subagents-hint" }, L("lockSubagentsHint")),
        ),
        lockSubagentsSwitch,
      ),
    );
    accessSection.body.appendChild(
      h("div", { class: "t3cm-hint t3cm-note", title: L("roPromptOnlyNote") }, L("roPromptOnlyNote")),
    );
    accessSection.body.appendChild(
      h("div", { class: "t3cm-hint", title: L("stepLimitHint") }, L("stepLimitHint")),
    );
    accessSection.body.appendChild(
      h("div", { class: "t3cm-hint", title: L("accessHint") }, L("accessHint")),
    );
    body.appendChild(accessSection.section);

    // Prompt section
    const promptSection = createSection("prompt", L("sectionPrompt"));
    promptSelect = h("select", {
      class: "t3cm-select",
      "data-t3cm-prompt-for": "true",
      "aria-label": L("choosePrompt"),
    });
    for (const modeId of activeModeIds()) {
      promptSelect.appendChild(h("option", { value: modeId }, `${modeLabel(modeId)} — ${L("promptOptionSuffix")}`));
    }
    promptSelect.addEventListener("change", () => {
      config.promptFor = promptSelect.value;
      saveConfig();
      refreshUi();
    });
    promptSection.body.appendChild(
      h("label", { class: "t3cm-row t3cm-row-column" }, h("span", { class: "t3cm-row-label" }, L("choosePrompt")), promptSelect),
    );
    promptTextarea = h("textarea", {
      class: "t3cm-textarea",
      rows: "6",
      "aria-label": L("promptAria"),
    });
    promptTextarea.addEventListener("input", () => {
      const key = config.promptFor;
      setPrompt(key, promptTextarea.value);
      updatePromptDerived();
    });
    promptSection.body.appendChild(promptTextarea);
    promptSection.body.appendChild(
      h("div", {
        class: "t3cm-prompt-counter",
        "data-t3cm-prompt-counter": "true",
        "aria-live": "polite",
      }),
    );
    const promptActions = h("div", { class: "t3cm-actions" });
    const insertBtn = h("button", { type: "button", class: "t3cm-btn t3cm-btn-primary" }, L("insertMessage"));
    insertBtn.addEventListener("click", async () => {
      const text = getEffectivePrompt(config.promptFor).trim();
      if (!text) return;
      await insertPrompt(text, false);
    });
    const replaceBtn = h("button", { type: "button", class: "t3cm-btn" }, L("replaceMessage"));
    replaceBtn.addEventListener("click", async () => {
      const text = getEffectivePrompt(config.promptFor).trim();
      if (!text) return;
      await insertPrompt(text, true);
    });
    const resetBtn = h("button", { type: "button", class: "t3cm-btn t3cm-btn-ghost" }, L("restoreDefault"));
    resetBtn.addEventListener("click", () => {
      const key = config.promptFor;
      resetPrompt(key);
      refreshUi();
    });
    const copyBtn = h(
      "button",
      { type: "button", class: "t3cm-btn", "data-t3cm-copy-effective": "true", title: L("copyEffective") },
      L("copyEffective"),
    );
    let copyResetTimer = null;
    copyBtn.addEventListener("click", async () => {
      const ok = await copyTextToClipboard(getEffectivePrompt(config.promptFor));
      copyBtn.textContent = ok ? L("copiedFeedback") : L("copyFailed");
      copyBtn.classList.toggle("is-active", ok);
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        if (copyBtn.isConnected) {
          copyBtn.textContent = L("copyEffective");
          copyBtn.classList.remove("is-active");
        }
      }, 1500);
    });
    promptActions.appendChild(insertBtn);
    promptActions.appendChild(replaceBtn);
    promptActions.appendChild(resetBtn);
    promptActions.appendChild(copyBtn);
    promptSection.body.appendChild(promptActions);
    const diffToggle = h(
      "button",
      {
        type: "button",
        class: "t3cm-small-btn",
        "data-t3cm-diff-toggle": "true",
        "aria-expanded": "false",
        title: L("diffVsDefault"),
      },
      L("diffVsDefault"),
    );
    diffToggle.addEventListener("click", () => {
      promptDiffOpen = !promptDiffOpen;
      updatePromptDerived();
    });
    promptSection.body.appendChild(
      h(
        "div",
        { class: "t3cm-subhead-row" },
        h("div", { class: "t3cm-subhead", title: L("effectivePromptHint") }, L("effectivePrompt")),
        diffToggle,
      ),
    );
    promptSection.body.appendChild(
      h("pre", {
        class: "t3cm-code-block t3cm-effective-prompt",
        "data-t3cm-effective-prompt": "true",
        "aria-label": L("effectivePrompt"),
        title: L("effectivePromptHint"),
      }),
    );
    promptSection.body.appendChild(
      h("pre", {
        class: "t3cm-code-block t3cm-diff-block",
        "data-t3cm-diff-block": "true",
        "aria-label": L("diffVsDefault"),
        title: L("diffVsDefault"),
        hidden: true,
      }),
    );
    const previewToggle = h(
      "button",
      {
        type: "button",
        class: "t3cm-small-btn",
        "data-t3cm-preview-toggle": "true",
        "aria-expanded": "false",
        title: L("promptPreviewTitle"),
      },
      L("promptPreviewTitle"),
    );
    previewToggle.addEventListener("click", () => {
      promptPreviewOpen = !promptPreviewOpen;
      updatePromptDerived();
    });
    promptSection.body.appendChild(previewToggle);
    promptSection.body.appendChild(
      h("pre", {
        class: "t3cm-code-block t3cm-preview-block",
        "data-t3cm-preview-block": "true",
        "aria-label": L("promptPreviewTitle"),
        hidden: true,
      }),
    );
    promptSection.body.appendChild(
      h("div", { class: "t3cm-hint", title: L("promptHint") }, L("promptHint")),
    );
    body.appendChild(promptSection.section);

    // Settings section
    const settingsSection = createSection("settings", L("sectionSettings"));
    settingsSection.body.appendChild(
      h("div", { class: "t3cm-hint t3cm-note", title: L("settingsHint") }, L("settingsHint")),
    );
    settingsSection.body.appendChild(
      h(
        "div",
        { class: "t3cm-hint t3cm-settings-summary", "data-t3cm-settings-summary": "true" },
        settingsSummaryText(),
      ),
    );
    const settingsImportInput = h("input", {
      type: "file",
      accept: "application/json,.json",
      "data-t3cm-settings-import-input": "true",
      hidden: true,
    });
    settingsImportInput.addEventListener("change", async () => {
      const file = settingsImportInput.files && settingsImportInput.files[0];
      if (!file) return;
      try {
        const text = await readFileAsText(file);
        const result = importConfig(text);
        settingsImportMessage = result.ok
          ? { kind: "ok", key: "importSettingsOk" }
          : { kind: "error", key: "importSettingsError", params: { error: result.error || "" } };
      } catch (error) {
        settingsImportMessage = {
          kind: "error",
          key: "importSettingsError",
          params: { error: error && error.message ? error.message : String(error) },
        };
      }
      if (typeof settingsImportInput.value === "string") settingsImportInput.value = "";
      refreshUi();
    });
    const settingsExportBtn = h(
      "button",
      {
        type: "button",
        class: "t3cm-btn t3cm-btn-primary",
        "data-t3cm-settings-export": "true",
        title: L("exportSettingsTitle"),
      },
      L("exportSettings"),
    );
    settingsExportBtn.addEventListener("click", () => {
      if (downloadConfigFile()) {
        settingsImportMessage = null;
        refreshUi();
        return;
      }
      settingsImportMessage = { kind: "error", key: "exportSettingsError" };
      refreshUi();
    });
    const settingsImportBtn = h(
      "button",
      {
        type: "button",
        class: "t3cm-btn",
        "data-t3cm-settings-import": "true",
        title: L("importSettingsTitle"),
      },
      L("importSettings"),
    );
    settingsImportBtn.addEventListener("click", () => {
      if (typeof settingsImportInput.click === "function") settingsImportInput.click();
    });
    settingsSection.body.appendChild(
      h("div", { class: "t3cm-settings-actions" }, settingsExportBtn, settingsImportBtn, settingsImportInput),
    );
    const statusEl = h("div", {
      class: "t3cm-hint t3cm-import-status t3cm-settings-status",
      "data-t3cm-settings-status": "true",
      role: "status",
      "aria-live": "polite",
    });
    settingsSection.section.appendChild(statusEl);
    body.appendChild(settingsSection.section);

    // Bridge & diagnostics section
    const diagnosticsSection = createSection("diagnostics", L("sectionDiagnostics"));
    diagnosticsSection.body.appendChild(
      h(
        "div",
        { class: "t3cm-pills" },
        createBridgePill(L("wsBridge"), "data-t3cm-ws-pill"),
        createBridgePill(L("httpBridge"), "data-t3cm-http-pill"),
      ),
    );
    const statsGrid = h("div", { class: "t3cm-stats-grid" });
    const statDefs = [
      ["injected", "bridgeInjected"],
      ["strippedWs", "bridgeStrippedWs"],
      ["strippedHttp", "bridgeStrippedHttp"],
      ["promptEdits", "bridgePromptEdits"],
      ["errors", "bridgeErrors"],
    ];
    for (const [statKey, labelKey] of statDefs) {
      statsGrid.appendChild(
        h(
          "div",
          { class: "t3cm-stat" },
          h("span", { class: "t3cm-stat-label" }, L(labelKey)),
          h("span", { class: "t3cm-stat-value", "data-t3cm-stat": statKey }, "0"),
        ),
      );
    }
    diagnosticsSection.body.appendChild(statsGrid);
    diagnosticsSection.body.appendChild(
      h(
        "div",
        { class: "t3cm-panel-meta" },
        h(
          "span",
          { class: "t3cm-meta-item" },
          h("span", { class: "t3cm-meta-label" }, `${L("bridgeLastInjected")}: `),
          h("code", { "data-t3cm-last-injected": "true" }, "—"),
        ),
        h(
          "span",
          { class: "t3cm-meta-item" },
          h("span", { class: "t3cm-meta-label" }, `${L("bridgeLastStripped")}: `),
          h("code", { "data-t3cm-last-stripped": "true" }, "—"),
        ),
      ),
    );
    diagnosticsSection.body.appendChild(h("div", { class: "t3cm-subhead" }, L("bridgeRecent")));
    diagnosticsSection.body.appendChild(
      h("div", { class: "t3cm-recent-list", "data-t3cm-bridge-recent": "true" }),
    );
    diagnosticsSection.body.appendChild(
      h(
        "div",
        { class: "t3cm-panel-meta" },
        h(
          "span",
          { class: "t3cm-meta-item" },
          h("span", { class: "t3cm-meta-label" }, `${L("failoverCount")}: `),
          h("code", { "data-t3cm-failover-count": "true" }, "0"),
        ),
      ),
    );
    diagnosticsSection.body.appendChild(h("div", { class: "t3cm-subhead" }, L("failoverRecent")));
    diagnosticsSection.body.appendChild(
      h("div", { class: "t3cm-recent-list t3cm-failover-list", "data-t3cm-failover-recent": "true" }),
    );
    const diagActions = h("div", { class: "t3cm-actions" });
    const testBtn = h(
      "button",
      {
        type: "button",
        class: "t3cm-btn t3cm-btn-sm",
        "data-t3cm-bridge-test": "true",
        title: L("bridgeTestTitle"),
      },
      L("bridgeTestRun"),
    );
    const testOutput = h("pre", {
      class: "t3cm-code-block",
      "data-t3cm-bridge-test-output": "true",
      hidden: true,
    });
    testBtn.addEventListener("click", () => {
      testOutput.textContent = previewInjection("hello");
      testOutput.hidden = false;
    });
    const diagResetBtn = h(
      "button",
      {
        type: "button",
        class: "t3cm-btn t3cm-btn-sm",
        "data-t3cm-bridge-reset": "true",
      },
      L("bridgeResetCounters"),
    );
    diagResetBtn.addEventListener("click", () => {
      resetBridgeStats();
      refreshUi();
    });
    diagActions.appendChild(testBtn);
    diagActions.appendChild(diagResetBtn);
    diagnosticsSection.body.appendChild(diagActions);
    const updateStatus = h("div", {
      class: "t3cm-hint t3cm-update-status",
      "data-t3cm-update-status": "true",
      role: "status",
      "aria-live": "polite",
    });
    const updateCheckBtn = h(
      "button",
      {
        type: "button",
        class: "t3cm-btn t3cm-btn-sm",
        "data-t3cm-update-check": "true",
      },
      L("checkUpdates"),
    );
    updateCheckBtn.addEventListener("click", async () => {
      if (updateCheckBtn.disabled) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        updateStatus.dataset.state = "error";
        updateStatus.textContent = L("updateOffline");
        return;
      }
      updateCheckBtn.disabled = true;
      updateStatus.dataset.state = "loading";
      updateStatus.textContent = L("checkingUpdates");
      let timer = null;
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      if (controller) {
        timer = setTimeout(() => {
          try {
            controller.abort();
          } catch {}
        }, 5000);
      }
      try {
        const response = await fetch(UPDATE_VERSION_URL, {
          cache: "no-store",
          signal: controller ? controller.signal : undefined,
        });
        if (!response || !response.ok) {
          throw new Error(`HTTP ${response ? response.status : "?"}`);
        }
        const text = String(await response.text()).trim();
        const latest = text.split(/\s+/)[0] || "";
        if (!/^\d+\.\d+\.\d+/.test(latest)) throw new Error("Invalid VERSION file");
        if (compareVersions(latest, ADDON_VERSION) > 0) {
          updateStatus.dataset.state = "available";
          updateStatus.textContent = L("updateAvailable", { version: latest });
        } else {
          updateStatus.dataset.state = "ok";
          updateStatus.textContent = L("updateUpToDate", { version: ADDON_VERSION });
        }
      } catch (error) {
        const message =
          error && error.name === "AbortError"
            ? "timeout"
            : error && error.message
              ? error.message
              : String(error);
        updateStatus.dataset.state = "error";
        updateStatus.textContent = L("updateFailed", { error: message });
      } finally {
        if (timer) clearTimeout(timer);
        updateCheckBtn.disabled = false;
      }
    });
    diagnosticsSection.body.appendChild(
      h(
        "div",
        { class: "t3cm-updates-row" },
        h(
          "div",
          { class: "t3cm-updates-info" },
          h("div", { class: "t3cm-subhead" }, L("updatesLabel")),
          h(
            "div",
            { class: "t3cm-hint", "data-t3cm-current-version": "true" },
            L("updateCurrent", { version: ADDON_VERSION }),
          ),
        ),
        updateCheckBtn,
      ),
    );
    diagnosticsSection.body.appendChild(updateStatus);
    diagnosticsSection.body.appendChild(testOutput);
    body.appendChild(diagnosticsSection.section);

    panelEl.appendChild(body);
    panelEl.appendChild(h("footer", { class: "t3cm-panel-footer" }, L("panelFooter")));
    document.body.appendChild(panelEl);

    document.documentElement.classList.toggle("t3cm-panel-open", config.open);
    refreshUi();
    return panelEl;
  }

  function modelStatusForRow(categoryId) {
    const current = config.models && config.models[categoryId];
    if (activeModelsStatus === "loadingModels" || scrapingModels) return "loading";
    if (!current || typeof current.label !== "string") return "error";
    if (!modelsCache.length) return "loading";
    if (!modelsCache.some((m) => m.label === current.label)) return "error";
    return "ok";
  }

  function updateModelStatusDots() {
    if (!panelEl) return;
    for (const categoryId of activeCategoryIds()) {
      const row = panelEl.querySelector(`[data-t3cm-model-row="${categoryId}"]`);
      const dot = row && row.querySelector("[data-t3cm-model-status]");
      if (!dot) continue;
      const status = modelStatusForRow(categoryId);
      if (dot.getAttribute("data-t3cm-model-status") !== status) {
        dot.setAttribute("data-t3cm-model-status", status);
      }
      const key = status === "ok" ? "modelStatusOk" : status === "loading" ? "modelStatusLoading" : "modelStatusError";
      const label = L(key);
      if (dot.title !== label) dot.title = label;
      if (dot.getAttribute("aria-label") !== label) dot.setAttribute("aria-label", label);
    }
  }

  function renderModelsStatus() {
    if (!modelsStatusEl) return;
    let mode = "";
    if (activeModelsStatus === "loadingModels") mode = "loading";
    else if (!modelsCache.length) mode = "empty";
    const targetMode = mode || "hidden";
    if (modelsStatusEl.dataset.mode === targetMode) return;
    modelsStatusEl.dataset.mode = targetMode;
    while (modelsStatusEl.firstChild) modelsStatusEl.removeChild(modelsStatusEl.firstChild);
    if (mode === "loading") {
      modelsStatusEl.style.display = "";
      modelsStatusEl.appendChild(document.createTextNode(L("loadingModels")));
    } else if (mode === "empty") {
      modelsStatusEl.style.display = "";
      modelsStatusEl.appendChild(h("div", { class: "t3cm-empty-hint" }, L("modelsEmptyHint")));
      const detectBtn = h(
        "button",
        { type: "button", class: "t3cm-small-btn", "data-t3cm-detect-again": "true" },
        L("detectAgain"),
      );
      detectBtn.addEventListener("click", async () => {
        setModelsStatus("loadingModels");
        await ensureModelsReady(10000);
        setModelsStatus(null);
        refreshUi();
      });
      modelsStatusEl.appendChild(detectBtn);
    } else {
      modelsStatusEl.style.display = "none";
    }
  }

  function rememberSubagentFocus(container, categoryId) {
    if (typeof document === "undefined" || !document.activeElement) return null;
    const active = document.activeElement;
    if (typeof container.contains !== "function" || !container.contains(active)) return null;
    if (typeof active.getAttribute !== "function") return null;
    if (active.getAttribute("data-t3cm-subagent-add") === categoryId) {
      return { action: "add", index: -1 };
    }
    const action = active.getAttribute("data-t3cm-subagent-action");
    const cat = active.getAttribute("data-t3cm-subagent-cat");
    if (!action || cat !== categoryId) return null;
    const rawIndex = Number(active.getAttribute("data-t3cm-subagent-index"));
    return { action, index: Number.isInteger(rawIndex) ? rawIndex : -1 };
  }

  function restoreSubagentFocus(container, categoryId, focusInfo) {
    if (!focusInfo) return;
    let target = null;
    if (focusInfo.action !== "add" && focusInfo.index >= 0) {
      let index = focusInfo.index;
      if (focusInfo.action === "move-up") index = Math.max(0, index - 1);
      else if (focusInfo.action === "move-down") index = index + 1;
      target = container.querySelector(
        `[data-t3cm-subagent-action="${focusInfo.action}"][data-t3cm-subagent-cat="${categoryId}"][data-t3cm-subagent-index="${index}"]`,
      );
      if (target && target.disabled) target = null;
    }
    if (!target) target = container.querySelector(`[data-t3cm-subagent-add="${categoryId}"]`);
    if (target && !target.disabled && typeof target.focus === "function") {
      try {
        target.focus({ preventScroll: true });
      } catch {}
    }
  }

  function focusSubagentRoleButton(categoryId, index, role) {
    if (!panelEl || typeof panelEl.querySelector !== "function") return;
    const target = panelEl.querySelector(
      `[data-t3cm-subagent-action="role-${role}"][data-t3cm-subagent-cat="${categoryId}"][data-t3cm-subagent-index="${index}"]`,
    );
    if (target && typeof target.focus === "function") {
      try {
        target.focus({ preventScroll: true });
      } catch {}
    }
  }

  function handleSubagentRoleKeydown(event, categoryId, index, currentRole) {
    const key = event && event.key;
    let nextRole = null;
    if (key === "ArrowLeft" || key === "ArrowUp" || key === "Home") nextRole = "main";
    else if (key === "ArrowRight" || key === "ArrowDown" || key === "End") nextRole = "failover";
    if (!nextRole) return;
    event.preventDefault();
    if (nextRole !== currentRole) setSubagentRole(categoryId, index, nextRole);
    focusSubagentRoleButton(categoryId, index, nextRole);
  }

  function renderSubagentsForCategory(categoryId, row) {
    const box = row && row.querySelector(`[data-t3cm-subagents="${categoryId}"]`);
    if (!box) return;
    const container = box.querySelector(`[data-t3cm-subagent-list="${categoryId}"]`) || box;
    const list = subagentEntriesFor(categoryId);
    const notice = subagentNotice && subagentNotice.categoryId === categoryId ? subagentNotice.text : "";
    const pickingSubagent = pickingCategory === categoryId && pickingSlot === "subagent" ? pickingSubagentIndex : -2;
    const atLimit = list.length >= SUBAGENT_LIMIT;
    const maxLimitText = L("subagentsMaxReached");
    const countEl = box.querySelector(`[data-t3cm-subagent-count="${categoryId}"]`);
    if (countEl && countEl.textContent !== String(list.length)) countEl.textContent = String(list.length);
    const addBtn = box.querySelector(`[data-t3cm-subagent-add="${categoryId}"]`);
    if (addBtn) {
      addBtn.classList.toggle("is-picking", pickingSubagent === -1);
      addBtn.classList.toggle("is-at-limit", atLimit);
      addBtn.setAttribute("aria-disabled", atLimit ? "true" : "false");
      addBtn.title = atLimit ? maxLimitText : L("subagentAdd");
    }
    const signature = JSON.stringify({
      list: list.map((entry) => [entry.label, entry.meta || "", entry.role]),
      notice,
      picking: pickingSubagent,
    });
    if (container.dataset.signature === signature) return;
    const focusInfo = rememberSubagentFocus(box, categoryId);
    container.dataset.signature = signature;
    while (container.firstChild) container.removeChild(container.firstChild);
    for (let i = 0; i < list.length; i += 1) {
      const entry = list[i];
      const role = entry.role === "failover" ? "failover" : "main";
      const cleanedEntryLabel = cleanModelLabel(entry.label);
      const entryLabel = cleanedEntryLabel || "—";
      const entryMeta = cleanModelMeta(entry.meta);
      const target = inferDelegateTarget({ ...entry, label: cleanedEntryLabel, meta: entryMeta });
      const targetText = target.resolved
        ? `${target.providerInstanceId}/${target.model}`
        : `${L("modelsTargetUnmapped")}${target.model ? `: ${target.model}` : ""}`;
      container.appendChild(
        h(
          "div",
          {
            class: "t3cm-subagent-row",
            "data-t3cm-subagent-row": categoryId,
            "data-t3cm-subagent-role": role,
            "data-t3cm-subagent-index": i,
          },
          h(
            "div",
            { class: "t3cm-subagent-row-top" },
            h(
              "button",
              {
                type: "button",
                class:
                  "t3cm-model-btn t3cm-subagent-model-btn" + (pickingSubagent === i ? " is-picking" : ""),
                "data-t3cm-subagent-action": "pick",
                "data-t3cm-subagent-cat": categoryId,
                "data-t3cm-subagent-index": i,
                "aria-label": `${L("modelFor")}: ${entryLabel}`,
                "aria-haspopup": "dialog",
                title: L("pickModelTitle"),
                onclick: () => {
                  try {
                    const pending = pickSubagentModel(categoryId, i);
                    if (pending && typeof pending.catch === "function") pending.catch(() => {});
                  } catch {}
                },
              },
              h(
                "span",
                { class: "t3cm-model-btn-label" },
                cleanedEntryLabel ? modelLabel({ label: cleanedEntryLabel, meta: entryMeta }) : entryLabel,
              ),
              h("span", { class: "t3cm-chevron", html: ICONS.chevron }),
            ),
            h("button", {
              type: "button",
              class: "t3cm-icon-btn t3cm-subagent-remove",
              "data-t3cm-subagent-action": "remove",
              "data-t3cm-subagent-cat": categoryId,
              "data-t3cm-subagent-index": i,
              "aria-label": `${L("subagentRemove")}: ${entryLabel}`,
              title: L("subagentRemove"),
              html: ICONS.close,
              onclick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                removeSubagent(categoryId, i);
              },
            }),
          ),
          h(
            "div",
            { class: "t3cm-subagent-meta" },
            h(
              "span",
              { class: "t3cm-badge t3cm-provider-badge" + (target.resolved ? "" : " is-warning") },
              target.providerInstanceId || L("modelsTargetUnmapped"),
            ),
            h("div", { class: "t3cm-model-target" + (target.resolved ? "" : " is-warning") }, targetText),
          ),
          h(
            "div",
            { class: "t3cm-subagent-controls" },
            h(
              "div",
              {
                class: "t3cm-role-segmented",
                role: "radiogroup",
                "aria-label": L("subagentRoleAria"),
              },
              h(
                "button",
                {
                  type: "button",
                  class: "t3cm-role-btn is-main",
                  role: "radio",
                  "aria-checked": role === "main" ? "true" : "false",
                  tabindex: role === "main" ? "0" : "-1",
                  "data-t3cm-subagent-action": "role-main",
                  "data-t3cm-subagent-cat": categoryId,
                  "data-t3cm-subagent-index": i,
                  title: L("subagentMainHint"),
                  onclick: () => setSubagentRole(categoryId, i, "main"),
                  onkeydown: (event) => handleSubagentRoleKeydown(event, categoryId, i, role),
                },
                L("subagentRoleMain"),
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "t3cm-role-btn is-failover",
                  role: "radio",
                  "aria-checked": role === "failover" ? "true" : "false",
                  tabindex: role === "failover" ? "0" : "-1",
                  "data-t3cm-subagent-action": "role-failover",
                  "data-t3cm-subagent-cat": categoryId,
                  "data-t3cm-subagent-index": i,
                  title: L("subagentFailoverHint"),
                  onclick: () => setSubagentRole(categoryId, i, "failover"),
                  onkeydown: (event) => handleSubagentRoleKeydown(event, categoryId, i, role),
                },
                L("subagentRoleFailover"),
              ),
            ),
            h(
              "div",
              { class: "t3cm-subagent-move" },
              h(
                "button",
                {
                  type: "button",
                  class: "t3cm-subagent-icon",
                  "data-t3cm-subagent-action": "move-up",
                  "data-t3cm-subagent-cat": categoryId,
                  "data-t3cm-subagent-index": i,
                  "aria-label": `${L("subagentMoveUp")}: ${entryLabel}`,
                  title: L("subagentMoveUp"),
                  disabled: i === 0,
                  onclick: () => moveSubagent(categoryId, i, -1),
                },
                "↑",
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "t3cm-subagent-icon",
                  "data-t3cm-subagent-action": "move-down",
                  "data-t3cm-subagent-cat": categoryId,
                  "data-t3cm-subagent-index": i,
                  "aria-label": `${L("subagentMoveDown")}: ${entryLabel}`,
                  title: L("subagentMoveDown"),
                  disabled: i === list.length - 1,
                  onclick: () => moveSubagent(categoryId, i, 1),
                },
                "↓",
              ),
            ),
          ),
        ),
      );
    }
    if (!list.length) {
      container.appendChild(h("div", { class: "t3cm-hint t3cm-subagent-empty" }, L("subagentsEmpty")));
    }
    if (notice) {
      container.appendChild(
        h("div", { class: "t3cm-hint t3cm-error t3cm-subagent-notice", role: "status" }, notice),
      );
    }
    if (atLimit && notice !== maxLimitText) {
      container.appendChild(
        h("div", { class: "t3cm-hint t3cm-subagent-max", role: "status" }, maxLimitText),
      );
    }
    restoreSubagentFocus(box, categoryId, focusInfo);
  }

  function updateDelegationUi() {
    if (!panelEl) return;
    const list = panelEl.querySelector("[data-t3cm-delegation-list]");
    if (list) {
      const lines = delegationModelLines();
      const formatEntryText = (entry) => {
        const cleaned = cleanModelLabel(entry.label);
        const label = cleaned || "—";
        const meta = cleanModelMeta(entry.meta);
        return `${label} (${delegateTargetText({ ...entry, label: cleaned, meta }, meta)})`;
      };
      const rows = [];
      for (const categoryId of activeCategoryIds()) {
        const primary = config.models && config.models[categoryId];
        const hasPrimary = Boolean(primary && typeof primary.label === "string" && cleanModelLabel(primary.label));
        const mains = mainSubagents(categoryId);
        const fails = failoverSubagents(categoryId);
        const targets = mainTargets(categoryId);
        if (!hasPrimary && !mains.length && !fails.length) continue;
        const line = delegationModelLineFor(categoryId) || "";
        const requiresMain = !hasPrimary && !mains.length && fails.length > 0;
        const parallelMain = targets.length >= 2;
        rows.push({ categoryId, primary: hasPrimary ? primary : null, mains, fails, targets, line, requiresMain, parallelMain });
      }
      const rowsSignature = activeCategoryIds()
        .map((categoryId) => {
          const primary = config.models && config.models[categoryId];
          const primaryPart = primary && typeof primary.label === "string" ? `${primary.label}(${primary.meta || ""})` : "";
          const subagents = subagentEntriesFor(categoryId)
            .map((entry) => `${entry.role}:${entry.label}(${entry.meta || ""})`)
            .join(",");
          return `${categoryId}:${primaryPart}:${subagents}`;
        })
        .join("|");
      const signature = `${lines.join("\n")}#${rowsSignature}`;
      if (list.dataset.signature !== signature) {
        list.dataset.signature = signature;
        while (list.firstChild) list.removeChild(list.firstChild);
        if (!rows.length) {
          list.appendChild(h("div", { class: "t3cm-hint" }, L("delegationEmpty")));
        } else {
          for (const rowData of rows) {
            const { categoryId, primary, mains, fails, targets, line, requiresMain, parallelMain } = rowData;
            const unmapped = line.includes("(unmapped");
            const warning = unmapped || requiresMain;
            const subagentRows = [...mains, ...fails];
            list.appendChild(
              h(
                "div",
                {
                  class:
                    "t3cm-delegation-row" +
                    (warning ? " is-warning" : "") +
                    (parallelMain ? " is-main" : ""),
                  title: line,
                },
                h(
                  "div",
                  { class: "t3cm-delegation-head" },
                  h("span", { class: "t3cm-delegation-role" }, categoryLabel(categoryId)),
                  parallelMain
                    ? h(
                        "span",
                        { class: "t3cm-delegation-main-badge" },
                        L("subagentMainBadge", { count: targets.length }),
                      )
                    : null,
                ),
                h(
                  "div",
                  { class: "t3cm-delegation-line" },
                  h("span", { class: "t3cm-delegation-sublabel" }, L("mainModelLabel")),
                  h(
                    "span",
                    { class: "t3cm-delegation-model" },
                    primary ? formatEntryText(primary) : "—",
                  ),
                ),
                requiresMain
                  ? h("div", { class: "t3cm-hint t3cm-delegation-warning" }, L("subagentRequiresMain"))
                  : null,
                subagentRows.length
                  ? h(
                      "div",
                      { class: "t3cm-delegation-subagents" },
                      h("span", { class: "t3cm-delegation-sublabel" }, L("delegationSubagentsLabel")),
                      subagentRows.map((entry) =>
                        h(
                          "div",
                          {
                            class: "t3cm-delegation-subagent is-" + entry.role,
                            title: formatEntryText(entry),
                          },
                          h(
                            "span",
                            { class: "t3cm-role-pill is-" + entry.role },
                            L(entry.role === "failover" ? "subagentRoleFailover" : "subagentRoleMain"),
                          ),
                          h("span", { class: "t3cm-delegation-model" }, formatEntryText(entry)),
                        ),
                      ),
                    )
                  : null,
              ),
            );
          }
        }
      }
    }
    const badge = panelEl.querySelector("[data-t3cm-delegation-badge]");
    if (badge) {
      const reviewTarget = inferDelegateTarget(config.models && config.models.review);
      const codeTarget = inferDelegateTarget(config.models && config.models.code);
      const ok = crossModelReviewOk();
      let state = "unknown";
      let key = "delegationCrossUnknown";
      if (ok) {
        state = "ok";
        key = "delegationCrossOk";
      } else if (reviewTarget.resolved && codeTarget.resolved && reviewTarget.providerInstanceId && codeTarget.providerInstanceId) {
        state = "warning";
        key = "delegationCrossWarn";
      }
      if (badge.dataset.state !== state) badge.dataset.state = state;
      setTextIfChanged(badge, L(key));
    }
  }

  function setModelsStatus(key) {
    activeModelsStatus = key || null;
    renderModelsStatus();
    updateModelStatusDots();
  }

  function refreshUi() {
    if (chipEl) updateChipLabel();
    if (panelEl) {
      panelEl.classList.toggle("is-open", config.open);
      for (const section of panelEl.querySelectorAll("[data-t3cm-section]")) {
        const sectionId = section.getAttribute("data-t3cm-section");
        applySectionOpen(section, isSectionOpen(sectionId));
      }
      for (const btn of panelEl.querySelectorAll(".t3cm-mode-btn")) {
        const active = btn.dataset.mode === config.mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
        btn.setAttribute("aria-checked", active ? "true" : "false");
      }
      for (const categoryId of activeCategoryIds()) {
        const current = config.models[categoryId];
        const mains = mainSubagents(categoryId);
        const fails = failoverSubagents(categoryId);
        const targets = mainTargets(categoryId);
        const row = panelEl.querySelector(`[data-t3cm-model-row="${categoryId}"]`);
        if (row) {
          row.classList.toggle("is-main-enabled", targets.length >= 2);
          const badge = row.querySelector("[data-t3cm-provider-badge]");
          const targetEl = row.querySelector("[data-t3cm-model-target]");
          if (!current) {
            if (badge) {
              badge.textContent = "—";
              badge.classList.remove("is-warning");
              badge.title = "";
            }
            if (targetEl) {
              targetEl.textContent = "";
              targetEl.classList.remove("is-warning");
            }
          } else {
            const target = inferDelegateTarget(current);
            if (badge) {
              badge.textContent = target.providerInstanceId || L("modelsTargetUnmapped");
              badge.classList.toggle("is-warning", !target.resolved);
              badge.title = target.resolved
                ? `${target.providerInstanceId}/${target.model}`
                : L("modelsTargetUnmapped");
            }
            if (targetEl) {
              targetEl.textContent = target.resolved
                ? `${target.providerInstanceId}/${target.model}`
                : `${L("modelsTargetUnmapped")}${target.model ? `: ${target.model}` : ""}`;
              targetEl.classList.toggle("is-warning", !target.resolved);
            }
          }
          const mainBadge = row.querySelector(`[data-t3cm-subagent-main-badge="${categoryId}"]`);
          if (mainBadge) {
            mainBadge.hidden = mains.length === 0;
            setTextIfChanged(mainBadge, L("subagentMainBadge", { count: mains.length }));
            mainBadge.title = L("subagentMainHint");
          }
          const failoverBadge = row.querySelector(`[data-t3cm-subagent-failover-badge="${categoryId}"]`);
          if (failoverBadge) {
            failoverBadge.hidden = fails.length === 0;
            setTextIfChanged(failoverBadge, L("subagentFailoverBadge", { count: fails.length }));
            failoverBadge.title = L("subagentFailoverHint");
          }
        }
        const button = panelEl.querySelector(`button[data-t3cm-model-pick="${categoryId}"]`);
        if (button) {
          const labelEl = button.querySelector(".t3cm-model-btn-label");
          const text = current ? modelLabel(current) : L("chooseModel");
          if (labelEl) labelEl.textContent = text;
          button.title = current ? modelLabel(current) : L("pickModelTitle");
          button.classList.toggle("is-empty", !current);
          button.classList.toggle("is-picking", pickingCategory === categoryId && pickingSlot === "primary");
        }
        renderSubagentsForCategory(categoryId, row);
      }
      const crossWarning = panelEl.querySelector("[data-t3cm-cross-warning]");
      if (crossWarning) {
        const show = shouldShowCrossModelWarning();
        crossWarning.hidden = !show;
        if (show) setTextIfChanged(crossWarning, L("crossModelWarning"));
      }
      if (promptSelect) {
        if (!Array.from(promptSelect.options).some((o) => o.value === config.promptFor)) config.promptFor = config.mode;
        promptSelect.value = config.promptFor;
      }
      if (promptTextarea) {
        const next = getPrompt(config.promptFor);
        if (promptTextarea.value !== next) promptTextarea.value = next;
      }
      let hasInvalidStepLimit = false;
      for (const modeId of activeModeIds()) {
        const opts = modeOptions(modeId);
        const ro = panelEl.querySelector(`input[data-t3cm-ro="${modeId}"]`);
        if (ro) {
          ro.checked = !!opts.readOnly;
          ro.title = L("roTitle");
          ro.setAttribute("aria-label", `${L("roTitle")}: ${modeLabel(modeId)}`);
        }
        const mcp = panelEl.querySelector(`select[data-t3cm-mcp="${modeId}"]`);
        if (mcp) {
          mcp.value = opts.mcp;
          mcp.title = L("mcpAria");
          mcp.setAttribute("aria-label", `${L("mcpAria")}: ${modeLabel(modeId)}`);
          mcp.options[0].textContent = L("mcpInherit");
          mcp.options[1].textContent = L("mcpAllow");
          mcp.options[2].textContent = L("mcpOff");
        }
        const step = panelEl.querySelector(`input[data-t3cm-step-limit="${modeId}"]`);
        if (step) {
          const limit =
            config.stepLimits && Number.isInteger(config.stepLimits[modeId]) ? config.stepLimits[modeId] : null;
          const nextValue = limit !== null ? String(limit) : "";
          const invalid = step.classList.contains("is-invalid");
          if (invalid) {
            hasInvalidStepLimit = true;
          } else {
            if (step.value !== nextValue) step.value = nextValue;
            step.classList.remove("is-invalid");
            step.removeAttribute("aria-invalid");
            step.title = L("stepLimitHint");
          }
          step.placeholder = L("stepLimitPlaceholder");
          step.setAttribute("aria-label", `${L("stepLimitLabel")}: ${modeLabel(modeId)}`);
        }
      }
      const lockSubagentsSwitch = panelEl.querySelector("[data-t3cm-lock-subagents]");
      if (lockSubagentsSwitch) {
        lockSubagentsSwitch.setAttribute(
          "aria-checked",
          config.lockSubagents !== false ? "true" : "false",
        );
        lockSubagentsSwitch.title = L("lockSubagentsHint");
        lockSubagentsSwitch.setAttribute("aria-describedby", "t3cm-lock-subagents-hint");
      }
      const stepLimitMsg = panelEl.querySelector("[data-t3cm-step-limit-msg]");
      if (stepLimitMsg && !hasInvalidStepLimit) {
        stepLimitMsg.hidden = true;
        stepLimitMsg.textContent = "";
      }
      if (modelsStatusEl) renderModelsStatus();
      updateModelStatusDots();
      updateDelegationUi();
      updateDetectionHint();
      updatePromptDerived();
      updateDiagnosticsUi();
    }
    if (headerBtn) {
      headerBtn.setAttribute("aria-label", L("headerAria"));
      headerBtn.title = L("headerTitle");
      headerBtn.setAttribute("aria-controls", "t3cm-panel");
      headerBtn.setAttribute("aria-expanded", config.open ? "true" : "false");
      if (config.open) headerBtn.setAttribute("data-pressed", "");
      else headerBtn.removeAttribute("data-pressed");
      headerBtn.setAttribute("aria-pressed", config.open ? "true" : "false");
    }
  }

  function generateCustomModeId() {
    let id = "";
    do {
      id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    } while (activeModeIds().includes(id));
    return id;
  }

  function addCustomMode({ label, desc, prompt }) {
    const cleanLabel = String(label || "").trim().slice(0, 64);
    if (!cleanLabel) return;
    const id = generateCustomModeId();
    config.customModes.push({
      id,
      label: cleanLabel,
      desc: String(desc || "").trim().slice(0, 240),
      prompt: typeof prompt === "string" ? prompt : "",
    });
    config.models[id] = null;
    config.options[id] = { readOnly: false, mcp: "inherit" };
    config.promptFor = id;
    saveConfig();
    rebuildPanelPreservingScroll();
  }

  async function deleteMode(modeId) {
    if (modeId === "auto" || !activeModeIds().includes(modeId)) return;
    clearTimeout(autoTimer);
    autoTimer = null;
    const wasActive = config.mode === modeId;
    if (modeId.startsWith("custom-")) {
      config.customModes = config.customModes.filter((mode) => mode.id !== modeId);
    } else if (BUILTIN_MODE_IDS.includes(modeId) && !config.removedModes.includes(modeId)) {
      config.removedModes.push(modeId);
    }
    delete config.models[modeId];
    delete config.options[modeId];
    delete config.prompts[modeId];
    if (config.stepLimits && typeof config.stepLimits === "object") delete config.stepLimits[modeId];
    if (config.subagents && typeof config.subagents === "object") delete config.subagents[modeId];
    if (config.promptFor === modeId || wasActive) config.promptFor = "auto";
    if (wasActive) {
      config.mode = "auto";
      config.promptFor = "auto";
    }
    detectedCategory = resolveCategory(detectedCategory);
    if (config.mode === "auto") lastAutoCategory = detectedCategory;
    if (!activeModeIds().includes(config.promptFor)) config.promptFor = "auto";
    saveConfig();
    rebuildPanelPreservingScroll();
    if (wasActive) await applyMode("auto");
    else refreshUi();
  }

  function rebuildPanelPreservingScroll() {
    const body = panelEl?.querySelector(".t3cm-panel-body");
    const scrollTop = body ? body.scrollTop : 0;
    if (panelEl) {
      panelEl.remove();
      panelEl = null;
    }
    promptTextarea = null;
    promptSelect = null;
    modelsStatusEl = null;
    detectHintEl = null;
    ensurePanel();
    const nextBody = panelEl?.querySelector(".t3cm-panel-body");
    if (nextBody) nextBody.scrollTop = scrollTop;
    refreshUi();
    syncPanelTop();
  }

  function rebuildForLocale() {
    const wasOpen = config.open;
    const previousStatus = activeModelsStatus;
    closeChipMenu();
    if (panelEl) {
      panelEl.remove();
      panelEl = null;
    }
    promptTextarea = null;
    promptSelect = null;
    modelsStatusEl = null;
    detectHintEl = null;
    if (headerBtn) {
      headerBtn.setAttribute("aria-label", L("headerAria"));
      headerBtn.title = L("headerTitle");
    }
    ensurePanel();
    if (wasOpen) {
      panelEl.classList.add("is-open");
      document.documentElement.classList.add("t3cm-panel-open");
      if (modelsCache.length) ensureDefaultModels();
      refreshUi();
      if (!modelsCache.length && !scrapePromise) {
        setModelsStatus("loadingModels");
        ensureModelsReady(10000).then((ready) => {
          setModelsStatus(null);
          if (ready) ensureDefaultModels();
          refreshUi();
        });
      } else if (previousStatus) {
        setModelsStatus(previousStatus);
        refreshUi();
      }
    } else {
      refreshUi();
    }
    syncPanelTop();
  }

  function checkLocale() {
    const next = detectLocale();
    if (next === locale) return;
    locale = next;
    rebuildForLocale();
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ---------------------------------------------------------------------------
  // Boot / observers
  // ---------------------------------------------------------------------------

  function maybeApplyStartupMode() {
    if (startupApplied || !modelsCache.length) return;
    const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
    if (!trigger) return;
    startupApplied = true;
    ensureDefaultModels();
    if (config.mode === "auto") {
      const composerText = getComposerText();
      if (composerText) detectedCategory = resolveCategory(detectCategory(composerText));
      else detectedCategory = resolveCategory(detectedCategory);
      lastAutoCategory = detectedCategory;
    }
    refreshUi();
    const startupCategory = categoryForMode(config.mode);
    const target = config.models[startupCategory];
    if (target && !modelMatchesTrigger(trigger, target)) {
      try {
        const pending = selectModelWithFallback(startupCategory, { quiet: true });
        if (pending && typeof pending.catch === "function") pending.catch(() => {});
      } catch {}
    }
  }

  function runEnsure() {
    checkLocale();
    ensureHeaderButton();
    ensureChip();
    if (!panelEl || !panelEl.isConnected) ensurePanel();
    if (config.open && panelEl && !panelEl.classList.contains("is-open")) {
      panelEl.classList.add("is-open");
      document.documentElement.classList.add("t3cm-panel-open");
    }
    if (panelEl) updateDiagnosticsUi();
    syncPanelTop();
    maybeApplyStartupMode();
  }

  function scheduleEnsure() {
    if (ensureTimer !== null) return;
    ensureTimer = setTimeout(() => {
      ensureTimer = null;
      runEnsure();
    }, 120);
  }

  function ensureAll() {
    runEnsure();
  }

  function start() {
    ensureAll();
    const observer = new MutationObserver(() => {
      scheduleEnsure();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    setInterval(runEnsure, 1000);
    window.addEventListener("resize", scheduleEnsure);

    document.addEventListener("input", (event) => {
      const target = event.target;
      if (target && target.closest && target.closest('[data-testid="composer-editor"]')) handleComposerInput();
    });
    document.addEventListener("keyup", (event) => {
      const target = event.target;
      if (target && target.closest && target.closest('[data-testid="composer-editor"]')) handleComposerInput();
    });
    document.addEventListener("keydown", handleShortcutKeydown);

    if (config.open) setPanelOpen(true, { focusPanel: false });
    else refreshUi();
  }

  installModePromptWsBridge();
  installModePromptHttpBridge();

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();

  // small debug surface
  window.__t3CodingModes = {
    getConfig: () => JSON.parse(JSON.stringify(config)),
    getModels: () => modelsCache.slice(),
    applyMode,
    selectModel,
    scrapeModels,
    withModeInstruction,
    transformOutgoingWsFrame,
    transformIncomingWsFrame,
    extractPromptEditBlocks,
    applyPromptEditBlocks,
    promptEditDirective,
    modeForText,
    delegationModelLines,
    subagentEntriesFor,
    mainSubagents,
    mainTargets,
    failoverSubagents,
    subagentsEnabled,
    runAllMainEnabled,
    fallbackListFor,
    inferDelegateTarget,
    crossModelReviewOk,
    getBridgeStats,
    resetBridgeStats,
    modelAvailable,
    selectModelWithFallback,
    detectRunFailure,
    handleIncomingFrameForFailover,
    failoverNextModel,
    buildStepLimitLine,
    previewInjection,
    exportConfig,
    importConfig,
    handleShortcutKeydown,
    applyShortcutIndex,
    defaultPromptForLocale,
    getLocaleIds: () => Object.keys(MESSAGES),
    addonVersion: ADDON_VERSION,
    getAddonVersion: () => ADDON_VERSION,
    compareVersions,
  };
})();
