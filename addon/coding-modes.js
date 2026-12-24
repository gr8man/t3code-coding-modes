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

  const BUILTIN_MODE_IDS = ["auto", "plan", "code", "review", "fast", "orchestrator"];
  const BUILTIN_CATEGORY_IDS = ["plan", "code", "review", "fast", "orchestrator"];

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
      constraintReadOnly: "Read-only mode: do not modify files or run state-changing commands; only read, analyze, and plan.",
      constraintDelegateReadOnly: "Delegate every subagent in read-only mode (T3 interactionMode: \"plan\") unless the user explicitly asks for implementation.",
      constraintMcpAllow: "You may use MCP servers and tools.",
      constraintMcpOff: "Do not use MCP servers or tools.",
      categories: { plan: "Plan / analysis", code: "Code / implementation", review: "Review / debug", fast: "Fast / simple", orchestrator: "Orchestrator / subagents" },
      modes: {
        auto: { label: "Auto", desc: "Detects the task type from the message and picks the model." },
        plan: { label: "Plan", desc: "Planning, architecture, analysis before coding." },
        code: { label: "Code", desc: "Implementation, refactoring, code changes." },
        review: { label: "Review", desc: "Code review, debugging, tests, security." },
        fast: { label: "Fast", desc: "Quick simple changes and short answers." },
        orchestrator: { label: "Orchestrator", desc: "Single coordinator model that delegates subtasks to subagents." },
      },
      prompts: {
        auto: "Briefly classify the task and handle it in the best way.",
        plan: "First analyze the task and present a step-by-step plan. Do not edit files until I ask for implementation.",
        code: "Implement the change directly in the code. Follow the project conventions, add or update tests, and verify the result.",
        review: "Review the code for bugs, regressions, security issues, and edge cases. Give concrete findings with location and a suggested fix.",
        fast: "Make a simple, quick change. Keep answers concise, without unnecessary analysis.",
        orchestrator: "Act as an orchestrator: break the task into independent subtasks, delegate them to subagents, coordinate their results, and verify the final outcome.",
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
      constraintReadOnly: "Tryb tylko do odczytu (RO): nie modyfikuj plików ani nie uruchamiaj komend zmieniających stan; tylko czytaj, analizuj i planuj.",
      constraintDelegateReadOnly: "Każdego subagenta deleguj w trybie tylko do odczytu (T3 interactionMode: \"plan\"), chyba że użytkownik wyraźnie poprosi o implementację.",
      constraintMcpAllow: "Możesz korzystać z serwerów i narzędzi MCP.",
      constraintMcpOff: "Nie korzystaj z serwerów ani narzędzi MCP.",
      categories: { plan: "Plan / analiza", code: "Kod / implementacja", review: "Review / debug", fast: "Fast / proste", orchestrator: "Orkiestrator / subagenci" },
      modes: {
        auto: { label: "Auto", desc: "Wykrywa typ zadania z treści wiadomości i dobiera model." },
        plan: { label: "Plan", desc: "Planowanie, architektura, analiza przed kodowaniem." },
        code: { label: "Kod", desc: "Implementacja, refaktor, zmiany w kodzie." },
        review: { label: "Review", desc: "Przegląd kodu, debug, testy, bezpieczeństwo." },
        fast: { label: "Fast", desc: "Szybkie, proste zmiany i krótkie odpowiedzi." },
        orchestrator: { label: "Orkiestrator", desc: "Jeden model koordynujący, który wywołuje subagentów do podzadań." },
      },
      prompts: {
        auto: "Krótko zaklasyfikuj zadanie i wykonaj je w najlepszy sposób.",
        plan: "Najpierw przeanalizuj zadanie i przedstaw plan krok po kroku. Nie edytuj plików, dopóki nie poproszę o implementację.",
        code: "Zaimplementuj zmianę bezpośrednio w kodzie. Trzymaj się konwencji projektu, dodaj lub zaktualizuj testy i sprawdź wynik.",
        review: "Przeanalizuj kod pod kątem błędów, regresji, bezpieczeństwa i przypadków brzegowych. Podaj konkretne uwagi z lokalizacją i propozycją poprawki.",
        fast: "Wykonaj prostą, szybką zmianę. Odpowiadaj zwięźle, bez zbędnych analiz.",
        orchestrator: "Działaj jako orkiestrator: podziel zadanie na niezależne podzadania, deleguj je do subagentów, skoordynuj ich wyniki i zweryfikuj efekt końcowy.",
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
      constraintDelegateReadOnly: "Delegiere jeden Subagenten im Nur-Lese-Modus (T3 interactionMode: \"plan\"), es sei denn, der Benutzer verlangt ausdrücklich eine Umsetzung.",
      constraintMcpAllow: "Du darfst MCP-Server und -Tools verwenden.",
      constraintMcpOff: "Verwende keine MCP-Server oder -Tools.",
      categories: { plan: "Plan / Analyse", code: "Code / Implementierung", review: "Review / Debug", fast: "Schnell / einfach", orchestrator: "Orchestrator / Subagenten" },
      modes: {
        auto: { label: "Auto", desc: "Erkennt die Aufgabenart aus der Nachricht und wählt das Modell." },
        plan: { label: "Plan", desc: "Planung, Architektur, Analyse vor dem Programmieren." },
        code: { label: "Code", desc: "Implementierung, Refactoring, Codeänderungen." },
        review: { label: "Review", desc: "Code-Review, Debugging, Tests, Sicherheit." },
        fast: { label: "Schnell", desc: "Schnelle einfache Änderungen und kurze Antworten." },
        orchestrator: { label: "Orchestrator", desc: "Ein Koordinatormodell, das Teilaufgaben an Subagenten delegiert." },
      },
      prompts: {
        auto: "Klassifiziere die Aufgabe kurz und erledige sie bestmöglich.",
        plan: "Analysiere zuerst die Aufgabe und präsentiere einen Schritt-für-Schritt-Plan. Bearbeite keine Dateien, bis ich um die Umsetzung bitte.",
        code: "Setze die Änderung direkt im Code um. Halte dich an die Projektkonventionen, ergänze oder aktualisiere Tests und prüfe das Ergebnis.",
        review: "Prüfe den Code auf Fehler, Regressionen, Sicherheitsprobleme und Randfälle. Nenne konkrete Fundstellen mit Ort und Korrekturvorschlag.",
        fast: "Führe eine einfache, schnelle Änderung durch. Antworte knapp, ohne unnötige Analyse.",
        orchestrator: "Handle als Orchestrator: zerlege die Aufgabe in unabhängige Teilaufgaben, delegiere sie an Subagenten, koordiniere die Ergebnisse und prüfe das Endergebnis.",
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
      constraintDelegateReadOnly: "Delega cada subagente en modo de solo lectura (T3 interactionMode: \"plan\") salvo que el usuario pida explícitamente la implementación.",
      constraintMcpAllow: "Puedes usar servidores y herramientas MCP.",
      constraintMcpOff: "No uses servidores ni herramientas MCP.",
      categories: { plan: "Plan / análisis", code: "Código / implementación", review: "Revisión / depuración", fast: "Rápido / simple", orchestrator: "Orquestador / subagentes" },
      modes: {
        auto: { label: "Auto", desc: "Detecta el tipo de tarea en el mensaje y elige el modelo." },
        plan: { label: "Plan", desc: "Planificación, arquitectura y análisis antes de programar." },
        code: { label: "Código", desc: "Implementación, refactorización, cambios en código." },
        review: { label: "Revisión", desc: "Revisión de código, depuración, pruebas, seguridad." },
        fast: { label: "Rápido", desc: "Cambios simples y rápidos y respuestas breves." },
        orchestrator: { label: "Orquestador", desc: "Un modelo coordinador que delega subtareas a subagentes." },
      },
      prompts: {
        auto: "Clasifica brevemente la tarea y resuélvela de la mejor manera.",
        plan: "Primero analiza la tarea y presenta un plan paso a paso. No edites archivos hasta que pida la implementación.",
        code: "Implementa el cambio directamente en el código. Sigue las convenciones del proyecto, añade o actualiza pruebas y verifica el resultado.",
        review: "Revisa el código en busca de errores, regresiones, problemas de seguridad y casos límite. Da hallazgos concretos con ubicación y corrección sugerida.",
        fast: "Haz un cambio simple y rápido. Responde de forma concisa, sin análisis innecesario.",
        orchestrator: "Actúa como orquestador: divide la tarea en subtareas independientes, delégalas a subagentes, coordina sus resultados y verifica el resultado final.",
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
      constraintDelegateReadOnly: "Délègue chaque sous-agent en lecture seule (T3 interactionMode : \"plan\"), sauf si l’utilisateur demande explicitement une implémentation.",
      constraintMcpAllow: "Tu peux utiliser les serveurs et outils MCP.",
      constraintMcpOff: "N’utilise pas les serveurs ni les outils MCP.",
      categories: { plan: "Plan / analyse", code: "Code / implémentation", review: "Revue / débogage", fast: "Rapide / simple", orchestrator: "Orchestrateur / sous-agents" },
      modes: {
        auto: { label: "Auto", desc: "Détecte le type de tâche dans le message et choisit le modèle." },
        plan: { label: "Plan", desc: "Planification, architecture, analyse avant de coder." },
        code: { label: "Code", desc: "Implémentation, refactorisation, modifications du code." },
        review: { label: "Revue", desc: "Revue de code, débogage, tests, sécurité." },
        fast: { label: "Rapide", desc: "Modifications simples et rapides, réponses courtes." },
        orchestrator: { label: "Orchestrateur", desc: "Un modèle coordinateur qui délègue les sous-tâches aux sous-agents." },
      },
      prompts: {
        auto: "Classe brièvement la tâche et traite-la de la meilleure façon.",
        plan: "Analyse d’abord la tâche et présente un plan étape par étape. Ne modifie aucun fichier avant que je demande l’implémentation.",
        code: "Implémente la modification directement dans le code. Respecte les conventions du projet, ajoute ou mets à jour les tests et vérifie le résultat.",
        review: "Analyse le code pour trouver des bugs, régressions, problèmes de sécurité et cas limites. Donne des constats concrets avec l’emplacement et une correction suggérée.",
        fast: "Effectue une modification simple et rapide. Réponds de façon concise, sans analyse inutile.",
        orchestrator: "Agis en tant qu’orchestrateur : découpe la tâche en sous-tâches indépendantes, délègue-les aux sous-agents, coordonne leurs résultats et vérifie le résultat final.",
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
      constraintDelegateReadOnly: "ユーザーが明示的に実装を求めない限り、すべてのサブエージェントを読み取り専用モード（T3 interactionMode: \"plan\"）で委任してください。",
      constraintMcpAllow: "MCP サーバーとツールを使用できます。",
      constraintMcpOff: "MCP サーバーやツールを使用しないでください。",
      categories: { plan: "計画 / 分析", code: "コード / 実装", review: "レビュー / デバッグ", fast: "高速 / 簡単", orchestrator: "オーケストレーター / サブエージェント" },
      modes: {
        auto: { label: "Auto", desc: "メッセージからタスクの種類を検出し、モデルを選びます。" },
        plan: { label: "計画", desc: "コーディング前の計画、設計、分析。" },
        code: { label: "コード", desc: "実装、リファクタリング、コード変更。" },
        review: { label: "レビュー", desc: "コードレビュー、デバッグ、テスト、セキュリティ。" },
        fast: { label: "高速", desc: "素早い簡単な変更と短い回答。" },
        orchestrator: { label: "オーケストレーター", desc: "サブエージェントにサブタスクを委任する単一の調整モデル。" },
      },
      prompts: {
        auto: "タスクを簡単に分類し、最適な方法で対応してください。",
        plan: "まずタスクを分析し、手順を段階的に提示してください。実装を頼むまでファイルは編集しないでください。",
        code: "変更をコードに直接実装してください。プロジェクトの規約に従い、テストを追加または更新して結果を確認してください。",
        review: "バグ、リグレッション、セキュリティ、エッジケースを観点にコードをレビューし、場所と修正案を具体的に示してください。",
        fast: "シンプルですぐ終わる変更を行い、余計な分析なしで簡潔に回答してください。",
        orchestrator: "オーケストレーターとして動作してください：タスクを独立したサブタスクに分割し、サブエージェントに委任して結果を調整し、最終結果を検証してください。",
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
      constraintDelegateReadOnly: "사용자가 명시적으로 구현을 요청하지 않는 한 모든 서브에이전트를 읽기 전용 모드(T3 interactionMode: \"plan\")로 위임하세요.",
      constraintMcpAllow: "MCP 서버와 도구를 사용할 수 있습니다.",
      constraintMcpOff: "MCP 서버나 도구를 사용하지 마세요.",
      categories: { plan: "계획 / 분석", code: "코드 / 구현", review: "리뷰 / 디버그", fast: "빠름 / 간단", orchestrator: "오케스트레이터 / 서브에이전트" },
      modes: {
        auto: { label: "Auto", desc: "메시지에서 작업 유형을 감지하고 모델을 선택합니다." },
        plan: { label: "계획", desc: "코딩 전 계획, 설계, 분석." },
        code: { label: "코드", desc: "구현, 리팩터링, 코드 변경." },
        review: { label: "리뷰", desc: "코드 리뷰, 디버깅, 테스트, 보안." },
        fast: { label: "빠름", desc: "빠르고 간단한 변경과 짧은 답변." },
        orchestrator: { label: "오케스트레이터", desc: "서브에이전트에게 하위 작업을 위임하는 단일 조정 모델." },
      },
      prompts: {
        auto: "작업을 간단히 분류하고 가장 적절한 방법으로 처리하세요.",
        plan: "먼저 작업을 분석하고 단계별 계획을 제시하세요. 구현을 요청하기 전까지 파일을 수정하지 마세요.",
        code: "변경 사항을 코드에 직접 구현하세요. 프로젝트 규칙을 따르고 테스트를 추가하거나 갱신한 뒤 결과를 확인하세요.",
        review: "버그, 회귀, 보안 문제, 경계 조건을 중심으로 코드를 검토하고 위치와 수정 제안을 구체적으로 제시하세요.",
        fast: "간단하고 빠른 변경을 수행하고 불필요한 분석 없이 간결하게 답하세요.",
        orchestrator: "오케스트레이터로 동작하세요: 작업을 독립적인 하위 작업으로 나누고 서브에이전트에게 위임한 뒤 결과를 조율하고 최종 결과를 검증하세요.",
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
      constraintDelegateReadOnly: "Delegue cada subagente em modo somente leitura (T3 interactionMode: \"plan\") a menos que o usuário peça explicitamente a implementação.",
      constraintMcpAllow: "Você pode usar servidores e ferramentas MCP.",
      constraintMcpOff: "Não use servidores nem ferramentas MCP.",
      categories: { plan: "Plano / análise", code: "Código / implementação", review: "Revisão / depuração", fast: "Rápido / simples", orchestrator: "Orquestrador / subagentes" },
      modes: {
        auto: { label: "Auto", desc: "Detecta o tipo de tarefa na mensagem e escolhe o modelo." },
        plan: { label: "Plano", desc: "Planejamento, arquitetura e análise antes de codar." },
        code: { label: "Código", desc: "Implementação, refatoração, alterações de código." },
        review: { label: "Revisão", desc: "Revisão de código, depuração, testes, segurança." },
        fast: { label: "Rápido", desc: "Alterações simples e rápidas e respostas curtas." },
        orchestrator: { label: "Orquestrador", desc: "Um modelo coordenador que delega subtarefas para subagentes." },
      },
      prompts: {
        auto: "Classifique brevemente a tarefa e resolva da melhor forma.",
        plan: "Primeiro analise a tarefa e apresente um plano passo a passo. Não edite arquivos até que eu peça a implementação.",
        code: "Implemente a mudança diretamente no código. Siga as convenções do projeto, adicione ou atualize testes e verifique o resultado.",
        review: "Revise o código em busca de bugs, regressões, problemas de segurança e casos de borda. Dê achados concretos com localização e correção sugerida.",
        fast: "Faça uma alteração simples e rápida. Responda de forma concisa, sem análise desnecessária.",
        orchestrator: "Atue como orquestrador: divida a tarefa em subtarefas independentes, delegue-as a subagentes, coordene os resultados e verifique o resultado final.",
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
      constraintDelegateReadOnly: "Делегируй каждому субагенту режим только чтения (T3 interactionMode: \"plan\"), если пользователь явно не попросил реализацию.",
      constraintMcpAllow: "Ты можешь использовать серверы и инструменты MCP.",
      constraintMcpOff: "Не используй серверы и инструменты MCP.",
      categories: { plan: "План / анализ", code: "Код / реализация", review: "Ревью / отладка", fast: "Быстро / просто", orchestrator: "Оркестратор / субагенты" },
      modes: {
        auto: { label: "Auto", desc: "Определяет тип задачи по сообщению и выбирает модель." },
        plan: { label: "План", desc: "Планирование, архитектура, анализ перед кодом." },
        code: { label: "Код", desc: "Реализация, рефакторинг, изменения кода." },
        review: { label: "Ревью", desc: "Ревью кода, отладка, тесты, безопасность." },
        fast: { label: "Быстро", desc: "Простые быстрые изменения и короткие ответы." },
        orchestrator: { label: "Оркестратор", desc: "Единая модель-координатор, делегирующая подзадачи субагентам." },
      },
      prompts: {
        auto: "Кратко классифицируй задачу и выполни её наилучшим образом.",
        plan: "Сначала проанализируй задачу и предложи пошаговый план. Не редактируй файлы, пока я не попрошу реализацию.",
        code: "Реализуй изменение прямо в коде. Следуй соглашениям проекта, добавь или обнови тесты и проверь результат.",
        review: "Проверь код на ошибки, регрессии, проблемы безопасности и краевые случаи. Дай конкретные замечания с адресом и предложенным исправлением.",
        fast: "Внеси простое быстрое изменение. Отвечай кратко, без лишнего анализа.",
        orchestrator: "Действуй как оркестратор: разбей задачу на независимые подзадачи, делегируй их субагентам, скоординируй результаты и проверь итог.",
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
      constraintDelegateReadOnly: "Delegera varje underagent i endast läsning (T3 interactionMode: \"plan\") om inte användaren uttryckligen ber om implementation.",
      constraintMcpAllow: "Du får använda MCP-servrar och verktyg.",
      constraintMcpOff: "Använd inte MCP-servrar eller verktyg.",
      categories: { plan: "Plan / analys", code: "Kod / implementering", review: "Granskning / felsökning", fast: "Snabb / enkel", orchestrator: "Orkestrerare / underagenter" },
      modes: {
        auto: { label: "Auto", desc: "Identifierar uppgiftstypen från meddelandet och väljer modell." },
        plan: { label: "Plan", desc: "Planering, arkitektur, analys innan kodning." },
        code: { label: "Kod", desc: "Implementering, refaktorering, kodändringar." },
        review: { label: "Granskning", desc: "Kodgranskning, felsökning, tester, säkerhet." },
        fast: { label: "Snabb", desc: "Snabba enkla ändringar och korta svar." },
        orchestrator: { label: "Orkestrerare", desc: "En samordnande modell som delegerar deluppgifter till underagenter." },
      },
      prompts: {
        auto: "Klassificera uppgiften kort och hantera den på bästa sätt.",
        plan: "Analysera först uppgiften och presentera en steg-för-steg-plan. Redigera inte filer förrän jag ber om implementation.",
        code: "Implementera ändringen direkt i koden. Följ projektets konventioner, lägg till eller uppdatera tester och verifiera resultatet.",
        review: "Granska koden efter buggar, regressioner, säkerhetsproblem och kantfall. Ge konkreta fynd med plats och föreslagen rättning.",
        fast: "Gör en enkel, snabb ändring. Svara kortfattat utan onödig analys.",
        orchestrator: "Agera som orkestrerare: dela upp uppgiften i oberoende deluppgifter, delegera dem till underagenter, samordna resultaten och verifiera slutresultatet.",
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
      constraintDelegateReadOnly: "除非用户明确要求实现，否则将所有子代理都按只读模式（T3 interactionMode: \"plan\"）委派。",
      constraintMcpAllow: "你可以使用 MCP 服务器和工具。",
      constraintMcpOff: "不要使用 MCP 服务器或工具。",
      categories: { plan: "计划 / 分析", code: "代码 / 实现", review: "审查 / 调试", fast: "快速 / 简单", orchestrator: "编排器 / 子代理" },
      modes: {
        auto: { label: "Auto", desc: "根据消息内容识别任务类型并选择模型。" },
        plan: { label: "计划", desc: "编码前的规划、架构和分析。" },
        code: { label: "代码", desc: "实现、重构和代码修改。" },
        review: { label: "审查", desc: "代码审查、调试、测试和安全。" },
        fast: { label: "快速", desc: "快速简单修改和简短回答。" },
        orchestrator: { label: "编排器", desc: "单个协调模型，将子任务委派给子代理。" },
      },
      prompts: {
        auto: "简要分类任务并以最佳方式完成。",
        plan: "先分析任务并给出分步计划。在我要求实现之前不要编辑文件。",
        code: "直接在代码中实现更改。遵循项目约定，添加或更新测试并验证结果。",
        review: "检查代码中的错误、回归、安全问题和边界情况。给出包含位置和修复建议的具体发现。",
        fast: "进行简单快速的更改。回答简洁，不做多余分析。",
        orchestrator: "作为编排器工作：将任务拆分为独立的子任务，委派给子代理执行，协调各自结果并验证最终成果。",
      },
    },
  };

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
    code: ["DeepSeek V4.1 Flash 1214", "DeepSeek V4 Pro", "Claude Sonnet 5.5", "GLM-5.3", "Gemini Hydrogen"],
    review: ["Gemini Hydrogen", "Claude Opus 5.5", "Claude Sonnet 5.5", "DeepSeek V4 Pro"],
    fast: ["Claude Haiku 5.5", "GLM-5.3-Flash", "DeepSeek V4.1 Flash 1214 Fast", "Gemini Neon", "Gemini Helium"],
    orchestrator: ["Orchestrator (Neon)", "Orchestrator (Carbon)", "Gemini Hydrogen", "Gemini Neon", "Claude Opus 5.5"],
  };
  const DEFAULT_OPTIONS = {
    auto: { readOnly: false, mcp: "inherit" },
    plan: { readOnly: true, mcp: "inherit" },
    code: { readOnly: false, mcp: "inherit" },
    review: { readOnly: true, mcp: "inherit" },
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
  };

  // ---------------------------------------------------------------------------
  // Config
  // ---------------------------------------------------------------------------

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
      models: { plan: null, code: null, review: null, fast: null, orchestrator: null },
      prompts: {},
      options: cloneDefaultOptions(),
      customModes: [],
      removedModes: [],
      open: false,
      promptFor: "auto",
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
    const base = defaultConfig();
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
    if (!raw) return base;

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
      base.models[id] =
        m && typeof m.label === "string"
          ? { label: m.label, meta: typeof m.meta === "string" ? m.meta : "" }
          : null;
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
    if (migrated) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(base));
      } catch {}
    }
    return base;
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {}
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
  let autoTimer = null;
  let activeModelsStatus = null;
  let pickingCategory = null;
  let scrapePromise = null;
  let startupApplied = false;
  let lastAppliedModelKey = null;
  let saveTimer = null;
  let ensureTimer = null;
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
    return parts.join("\n\n");
  }

  function categoryForMode(modeId) {
    return modeId === "auto" ? detectedCategory : modeId;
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
      flashChip(null);
      refreshUi();
      restoreFocusAndSelection(activeBefore, savedRange);
    }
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
    chipEl.setAttribute("aria-label", L("chipAria", { mode: modeForAria }));
    chipEl.title = modeDesc(config.mode);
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
      detectedCategory = resolveCategory(detectCategory(getComposerText()));
      lastAutoCategory = detectedCategory;
    }
    saveConfig();
    updateChipLabel();
    refreshUi();
    await ensureModelsReady(1500);
    const category = categoryForMode(modeId);
    const target = config.models[category];
    if (target) await selectModel(target, { quiet: modeId === "auto" });
    updateDetectionHint();
  }

  function handleComposerInput() {
    if (config.mode !== "auto") return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(async () => {
      autoTimer = null;
      if (config.mode !== "auto") return;
      const next = resolveCategory(detectCategory(getComposerText()));
      if (next === detectedCategory && next === lastAutoCategory) return;
      detectedCategory = next;
      lastAutoCategory = next;
      updateDetectionHint();
      refreshUi();
      await ensureModelsReady(0);
      const target = config.models[next];
      if (target) await selectModel(target, { quiet: true });
    }, 600);
  }

  // ---------------------------------------------------------------------------
  // Pick a model for a task category using T3's own model picker
  // ---------------------------------------------------------------------------

  async function pickModelForCategory(categoryId) {
    if (pickingCategory) return;
    while (selectingModel || scrapingModels) await sleep(60);
    if (pickingCategory) return;
    const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
    if (!trigger) return;
    if (isPickerOpen()) await closePicker();
    pickingCategory = categoryId;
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
      refreshUi();
    }

    if (picked) {
      config.models[categoryId] = { label: picked.label, meta: picked.meta };
      saveConfig();
      refreshUi();
      if (categoryForMode(config.mode) === categoryId) {
        await selectModel({ label: picked.label, meta: picked.meta });
      }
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
      chipEl.innerHTML = `<span class="t3cm-chip-icon">${ICONS.spark}</span><span class="t3cm-chip-label"></span><svg class="t3cm-chip-chevron" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>`;
      chipEl.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleChipMenu();
      });
    }
    trigger.parentElement.insertBefore(chipEl, trigger);
    updateChipLabel();
  }

  function closeChipMenu() {
    if (chipMenuEl) {
      chipMenuEl.remove();
      chipMenuEl = null;
    }
    if (chipEl) chipEl.setAttribute("aria-expanded", "false");
  }

  function toggleChipMenu() {
    if (chipMenuEl) {
      closeChipMenu();
      return;
    }
    if (!chipEl) return;
    const menu = h("div", { class: "t3cm-menu", role: "menu", "aria-label": L("menuAria") });
    for (const modeId of activeModeIds()) {
      const active = modeId === config.mode;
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
      );
      item.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeChipMenu();
        await applyMode(modeId);
      });
      menu.appendChild(item);
    }
    const panelItem = h(
      "button",
      { type: "button", class: "t3cm-menu-item t3cm-menu-panel-item", role: "menuitem" },
      h("span", { class: "t3cm-menu-check", text: "⚙" }),
      h("span", { class: "t3cm-menu-text" }, h("span", { class: "t3cm-menu-title" }, L("menuPanel"))),
    );
    panelItem.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeChipMenu();
      setPanelOpen(true);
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
    const menuItems = Array.from(menu.querySelectorAll(".t3cm-menu-item"));
    const initialItem = menuItems.find((item) => item.classList.contains("is-active")) || menuItems[0];
    if (initialItem) initialItem.focus({ preventScroll: true });
    menu.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const items = Array.from(menu.querySelectorAll(".t3cm-menu-item"));
      if (!items.length) return;
      const index = items.indexOf(document.activeElement);
      let next = index;
      if (event.key === "ArrowDown") next = (index + 1) % items.length;
      else if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = items.length - 1;
      event.preventDefault();
      items[next]?.focus({ preventScroll: true });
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
        closeChipMenu();
        return;
      }
      if (config.open && !isPickerOpen()) setPanelOpen(false);
    },
    true,
  );

  // ---------------------------------------------------------------------------
  // Right-side panel
  // ---------------------------------------------------------------------------

  function setPanelOpen(open) {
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
      setPanelOpen(!config.open);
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
          null,
          h("div", { class: "t3cm-panel-title" }, L("panelTitle")),
          h("div", { class: "t3cm-panel-subtitle" }, L("panelSubtitle")),
        ),
      ),
      h("button", {
        type: "button",
        class: "t3cm-icon-btn",
        "aria-label": L("close"),
        title: L("close"),
        html: ICONS.close,
        onclick: () => setPanelOpen(false),
      }),
    );
    panelEl.appendChild(header);

    const body = h("div", { class: "t3cm-panel-body" });

    // Modes section
    const modesSection = h("section", { class: "t3cm-section" });
    modesSection.appendChild(h("div", { class: "t3cm-section-title" }, L("sectionMode")));
    const modesGrid = h("div", { class: "t3cm-modes-grid" });
    for (const modeId of activeModeIds()) {
      const btn = h(
        "button",
        {
          type: "button",
          class: "t3cm-mode-btn",
          "data-mode": modeId,
          title: modeDesc(modeId),
          onclick: () => applyMode(modeId),
        },
        modeLabel(modeId),
      );
      modesGrid.appendChild(btn);
    }
    modesSection.appendChild(modesGrid);
    detectHintEl = h("div", { class: "t3cm-hint" });
    modesSection.appendChild(detectHintEl);
    body.appendChild(modesSection);

    // Models section
    const modelsSection = h("section", { class: "t3cm-section" });
    const modelsHead = h("div", { class: "t3cm-section-head" }, h("div", { class: "t3cm-section-title" }, L("sectionModels")));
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
    modelsHead.appendChild(modelsActions);
    modelsSection.appendChild(modelsHead);
    modelsStatusEl = h("div", { class: "t3cm-hint" });
    modelsSection.appendChild(modelsStatusEl);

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
    modelsSection.appendChild(addForm);
    for (const categoryId of activeCategoryIds()) {
      const label = categoryLabel(categoryId);
      const button = h("button", {
        type: "button",
        class: "t3cm-model-btn",
        "data-t3cm-model-pick": categoryId,
        "aria-label": `${L("modelFor")}: ${label}`,
        "aria-haspopup": "dialog",
        title: L("pickModelTitle"),
        onclick: () => pickModelForCategory(categoryId),
      });
      button.innerHTML =
        '<span class="t3cm-model-btn-label"></span><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
      const deleteBtn = h("button", {
        type: "button",
        class: "t3cm-icon-btn t3cm-delete-btn",
        "data-t3cm-delete-mode": categoryId,
        "aria-label": `${L("deleteMode")}: ${label}`,
        title: `${L("deleteMode")}: ${label}`,
        html: ICONS.trash,
        onclick: () => deleteMode(categoryId),
      });
      modelsSection.appendChild(
        h(
          "div",
          { class: "t3cm-row" },
          h("span", { class: "t3cm-row-label", title: label }, label),
          h("div", { class: "t3cm-model-cell" }, button, deleteBtn),
        ),
      );
    }
    body.appendChild(modelsSection);

    // Access & MCP section
    const accessSection = h("section", { class: "t3cm-section" });
    accessSection.appendChild(h("div", { class: "t3cm-section-title" }, L("sectionAccess")));
    accessSection.appendChild(
      h(
        "div",
        { class: "t3cm-access-row t3cm-access-head" },
        h("span", { class: "t3cm-access-mode" }, L("columnMode")),
        h("span", { class: "t3cm-access-ro" }, "RO"),
        h("span", { class: "t3cm-access-mcp" }, "MCP"),
      ),
    );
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
      });
      mcp.appendChild(h("option", { value: "inherit" }, L("mcpInherit")));
      mcp.appendChild(h("option", { value: "allow" }, L("mcpAllow")));
      mcp.appendChild(h("option", { value: "off" }, L("mcpOff")));
      mcp.addEventListener("change", () => {
        config.options[modeId].mcp = mcp.value;
        saveConfig();
        refreshUi();
      });
      accessSection.appendChild(
        h(
          "div",
          { class: "t3cm-access-row" },
          h("span", { class: "t3cm-access-mode", title: label }, label),
          h("span", { class: "t3cm-access-ro" }, ro),
          h("span", { class: "t3cm-access-mcp" }, mcp),
        ),
      );
    }
    accessSection.appendChild(h("div", { class: "t3cm-hint" }, L("accessHint")));
    body.appendChild(accessSection);

    // Prompt section
    const promptSection = h("section", { class: "t3cm-section" });
    promptSection.appendChild(h("div", { class: "t3cm-section-title" }, L("sectionPrompt")));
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
    promptSection.appendChild(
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
    });
    promptSection.appendChild(promptTextarea);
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
    promptActions.appendChild(insertBtn);
    promptActions.appendChild(replaceBtn);
    promptActions.appendChild(resetBtn);
    promptSection.appendChild(promptActions);
    promptSection.appendChild(h("div", { class: "t3cm-hint" }, L("promptHint")));
    body.appendChild(promptSection);

    panelEl.appendChild(body);
    panelEl.appendChild(h("footer", { class: "t3cm-panel-footer" }, L("panelFooter")));
    document.body.appendChild(panelEl);

    document.documentElement.classList.toggle("t3cm-panel-open", config.open);
    refreshUi();
    return panelEl;
  }

  function setModelsStatus(key) {
    activeModelsStatus = key || null;
    if (modelsStatusEl) {
      const text = key ? L(key) : "";
      modelsStatusEl.textContent = text;
      modelsStatusEl.style.display = text ? "" : "none";
    }
  }

  function refreshUi() {
    if (chipEl) updateChipLabel();
    if (panelEl) {
      panelEl.classList.toggle("is-open", config.open);
      for (const btn of panelEl.querySelectorAll(".t3cm-mode-btn")) {
        const active = btn.dataset.mode === config.mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      }
      for (const categoryId of activeCategoryIds()) {
        const button = panelEl.querySelector(`button[data-t3cm-model-pick="${categoryId}"]`);
        if (!button) continue;
        const current = config.models[categoryId];
        const labelEl = button.querySelector(".t3cm-model-btn-label");
        const text = current ? modelLabel(current) : L("chooseModel");
        if (labelEl) labelEl.textContent = text;
        button.title = current ? modelLabel(current) : L("pickModelTitle");
        button.classList.toggle("is-empty", !current);
        button.classList.toggle("is-picking", pickingCategory === categoryId);
      }
      if (promptSelect) {
        if (!Array.from(promptSelect.options).some((o) => o.value === config.promptFor)) config.promptFor = config.mode;
        promptSelect.value = config.promptFor;
      }
      if (promptTextarea) {
        const next = getPrompt(config.promptFor);
        if (promptTextarea.value !== next) promptTextarea.value = next;
      }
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
          mcp.setAttribute("aria-label", `${L("mcpAria")}: ${modeLabel(modeId)}`);
          mcp.options[0].textContent = L("mcpInherit");
          mcp.options[1].textContent = L("mcpAllow");
          mcp.options[2].textContent = L("mcpOff");
        }
      }
      if (modelsStatusEl) {
        const text = activeModelsStatus ? L(activeModelsStatus) : "";
        modelsStatusEl.textContent = text;
        modelsStatusEl.style.display = text ? "" : "none";
      }
      updateDetectionHint();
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
      detectedCategory = resolveCategory(detectCategory(getComposerText()));
      lastAutoCategory = detectedCategory;
    }
    refreshUi();
    const target = config.models[categoryForMode(config.mode)];
    if (target && !modelMatchesTrigger(trigger, target)) {
      selectModel(target, { quiet: true });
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

    if (config.open) setPanelOpen(true);
    else refreshUi();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();

  // small debug surface
  window.__t3CodingModes = {
    getConfig: () => JSON.parse(JSON.stringify(config)),
    getModels: () => modelsCache.slice(),
    applyMode,
    selectModel,
    scrapeModels,
  };
})();
