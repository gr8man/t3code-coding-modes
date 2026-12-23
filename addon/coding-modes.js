/* T3 Code Coding Modes addon
 * Works on top of the bundled T3 Code web client via Custom Frontend.
 * - Adds a mode chip next to the composer model picker.
 * - Adds a right-side panel with per-task model mapping and editable prompts.
 * - Auto mode classifies the draft message and switches to the mapped model.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "t3code:coding-modes:v1";
  const MODELS_CACHE_KEY = "t3code:coding-modes:models:v1";
  const PANEL_WIDTH = 380;

  const MODES = [
    { id: "auto", label: "Auto", desc: "Wykrywa typ zadania z treści wiadomości i dobiera model." },
    { id: "plan", label: "Plan", desc: "Planowanie, architektura, analiza przed kodowaniem." },
    { id: "code", label: "Kod", desc: "Implementacja, refaktor, zmiany w kodzie." },
    { id: "review", label: "Review", desc: "Przegląd kodu, debug, testy, bezpieczeństwo." },
    { id: "fast", label: "Fast", desc: "Szybkie, proste zmiany i krótkie odpowiedzi." },
  ];
  const CATEGORIES = [
    { id: "plan", label: "Plan / analiza" },
    { id: "code", label: "Kod / implementacja" },
    { id: "review", label: "Review / debug" },
    { id: "fast", label: "Fast / proste" },
  ];
  const DEFAULT_PROMPTS = {
    auto: "Krótko zaklasyfikuj zadanie i wykonaj je w najlepszy sposób.",
    plan: "Najpierw przeanalizuj zadanie i przedstaw plan krok po kroku. Nie edytuj plików, dopóki nie poproszę o implementację.",
    code: "Zaimplementuj zmianę bezpośrednio w kodzie. Trzymaj się konwencji projektu, dodaj lub zaktualizuj testy i sprawdź wynik.",
    review: "Przeanalizuj kod pod kątem błędów, regresji, bezpieczeństwa i przypadków brzegowych. Podaj konkretne uwagi z lokalizacją i propozycją poprawki.",
    fast: "Wykonaj prostą, szybką zmianę. Odpowiadaj zwięźle, bez zbędnych analiz.",
  };
  const DEFAULT_MODEL_PREFS = {
    plan: ["Gemini Hydrogen", "Claude Opus 5.5", "Claude Sonnet 5.5", "DeepSeek V4 Pro", "GLM-5.3"],
    code: ["DeepSeek V4.1 Flash 1214", "DeepSeek V4 Pro", "Claude Sonnet 5.5", "GLM-5.3", "Gemini Hydrogen"],
    review: ["Gemini Hydrogen", "Claude Opus 5.5", "Claude Sonnet 5.5", "DeepSeek V4 Pro"],
    fast: ["Claude Haiku 5.5", "GLM-5.3-Flash", "DeepSeek V4.1 Flash 1214 Fast", "Gemini Neon", "Gemini Helium"],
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
  };

  // ---------------------------------------------------------------------------
  // Config
  // ---------------------------------------------------------------------------

  function defaultConfig() {
    return {
      mode: "auto",
      models: { plan: null, code: null, review: null, fast: null },
      prompts: { ...DEFAULT_PROMPTS },
      open: false,
      promptFor: "auto",
    };
  }

  function loadConfig() {
    const base = defaultConfig();
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!raw || typeof raw !== "object") return base;
      if (MODES.some((m) => m.id === raw.mode)) base.mode = raw.mode;
      if (raw.models && typeof raw.models === "object") {
        for (const c of CATEGORIES) {
          const m = raw.models[c.id];
          if (m && typeof m.label === "string") base.models[c.id] = m;
        }
      }
      if (raw.prompts && typeof raw.prompts === "object") {
        for (const k of Object.keys(base.prompts)) {
          if (typeof raw.prompts[k] === "string") base.prompts[k] = raw.prompts[k];
        }
      }
      if (typeof raw.open === "boolean") base.open = raw.open;
      if (typeof raw.promptFor === "string" && ["auto", ...CATEGORIES.map((c) => c.id)].includes(raw.promptFor)) {
        base.promptFor = raw.promptFor;
      }
    } catch {}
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
      return Array.isArray(raw) ? raw.filter((m) => m && m.label) : [];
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

  function modeById(id) {
    return MODES.find((m) => m.id === id) || MODES[0];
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

  function detectCategory(text) {
    const t = (text || "").trim();
    if (!t) return "code";
    const planRe =
      /(\bplan\b|zaplanuj|planowanie|architekt|architektura|\bdesign\b|projektuj|przeanalizuj|analiza|analizę|strategi|research|zbadaj|dlaczego|jak zrobi|jak zrobić|rozbij|podziel|wymagania)/i;
    const reviewRe =
      /(\breview\b|code review|audyt|\baudit\b|sprawdź|sprawdz|debug|\bbug\b|błąd|blad|błędy|bledy|napraw|\bfix\b|regresj|\btest(y|y|ach)?\b|refactor|refaktor|bezpieczeństw|security|wydajnoś|performance|optymalizuj)/i;
    const fastRe =
      /(\brename\b|zmień|zmien|dodaj|dodać|usuń|usun|literówk|literowk|formatuj|\bformat\b|komentarz|\bcomment\b|readme|dokumentacj|\bdocs\b|commit|tłumacz|przetłumacz|podmień|podmien)/i;
    if (planRe.test(t)) return "plan";
    if (reviewRe.test(t)) return "review";
    if (t.length <= 140 && fastRe.test(t)) return "fast";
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
    return label === model.label;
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
    return Array.from(dialog.querySelectorAll('[role="option"]'));
  }

  function pressEscape() {
    const dialog = getPickerDialog();
    const targets = [dialog, document.activeElement, document].filter(Boolean);
    for (const target of targets) {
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
  }

  async function closePicker() {
    if (!isPickerOpen()) return;
    const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
    pressEscape();
    await sleep(120);
    if (isPickerOpen() && trigger) {
      trigger.click();
      await sleep(120);
    }
    if (isPickerOpen()) {
      pressEscape();
      await sleep(100);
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
    let fallback = null;
    for (const option of options) {
      const parsed = optionToModel(option);
      if (!parsed) continue;
      if (parsed.label.trim() !== wantedLabel) continue;
      if (!wantedMeta || normalizeMeta(parsed.meta) === wantedMeta) return option;
      if (!fallback) fallback = option;
    }
    return fallback;
  }

  async function selectModel(target, opts = {}) {
    if (!target || !target.label) return false;
    const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
    if (!trigger) return false;
    if (modelMatchesTrigger(trigger, target)) return true;
    if (selectingModel) return false;
    if (opts.quiet === false) flashChip("Zmieniam model…");
    selectingModel = true;
    try {
      if (isPickerOpen()) await closePicker();
      trigger.click();
      const input = await waitFor(
        () => document.querySelector('input[placeholder="Search models..."]') || document.querySelector('[data-slot="popover-popup"] input[type="text"]'),
        2200,
      );
      if (!input) return false;
      input.focus();
      setNativeInputValue(input, "");
      await sleep(60);
      setNativeInputValue(input, target.label);
      let option = null;
      for (let i = 0; i < 24; i++) {
        await sleep(80);
        option = findModelOption(target);
        if (option) break;
      }
      if (!option) {
        await closePicker();
        return false;
      }
      option.click();
      await sleep(260);
      if (isPickerOpen()) await closePicker();
      await sleep(140);
      return modelMatchesTrigger(document.querySelector('[data-chat-provider-model-picker="true"]'), target);
    } catch (error) {
      console.warn("[coding-modes] selectModel failed", error);
      await closePicker().catch(() => {});
      return false;
    } finally {
      selectingModel = false;
      flashChip(null);
      refreshUi();
    }
  }

  async function scrapeModels() {
    if (scrapingModels) return modelsCache;
    scrapingModels = true;
    try {
      const trigger = document.querySelector('[data-chat-provider-model-picker="true"]');
      if (!trigger) return modelsCache;
      if (isPickerOpen()) await closePicker();
      trigger.click();
      const dialog = await waitFor(() => getPickerDialog(), 2200);
      if (!dialog) return modelsCache;
      const portal = dialog.closest("[data-base-ui-portal]") || dialog;
      const prevOpacity = portal.style.opacity;
      const prevPointer = portal.style.pointerEvents;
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
      const providers = Array.from(document.querySelectorAll("[data-model-picker-provider]"));
      for (const provider of providers) {
        const btn = provider.querySelector("button");
        if (!btn) continue;
        const aria = btn.getAttribute("aria-label") || "";
        if (/unavailable/i.test(aria)) continue;
        const before = getPickerOptions().map((o) => o.innerText).join("|");
        btn.click();
        await waitFor(() => getPickerOptions().map((o) => o.innerText).join("|") !== before, 250, 40);
        await sleep(60);
        collect();
      }
      portal.style.opacity = prevOpacity;
      portal.style.pointerEvents = prevPointer;
      await closePicker();
      modelsCache = Array.from(found.values()).sort((a, b) => {
        const l = a.label.localeCompare(b.label, undefined, { numeric: true });
        return l !== 0 ? l : a.meta.localeCompare(b.meta);
      });
      saveModelsCache();
      ensureDefaultModels();
      return modelsCache;
    } catch (error) {
      console.warn("[coding-modes] scrapeModels failed", error);
      await closePicker().catch(() => {});
      return modelsCache;
    } finally {
      scrapingModels = false;
      refreshUi();
    }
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
    for (const c of CATEGORIES) {
      const existing = config.models[c.id];
      if (existing) {
        const stillThere = modelsCache.find((m) => m.label === existing.label && (!existing.meta || m.meta === existing.meta));
        if (stillThere) continue;
      }
      const picked = chooseDefaultModel(c.id);
      if (picked) config.models[c.id] = { label: picked.label, meta: picked.meta };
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
    const m = modeById(config.mode);
    let text = `Tryb: ${m.label}`;
    if (config.mode === "auto") {
      const cat = modeById(detectedCategory);
      text = `Tryb: Auto · ${cat.label}`;
    }
    label.textContent = text;
    chipEl.setAttribute("aria-label", `Tryb kodowania: ${text.replace(/^Tryb:\s*/, "")}`);
    chipEl.title = m.desc;
  }

  function updateDetectionHint() {
    if (detectHintEl) {
      if (config.mode === "auto") {
        const cat = modeById(detectedCategory);
        const target = config.models[detectedCategory];
        detectHintEl.textContent = `Auto wykrył: ${cat.label}${target ? ` → ${target.label}` : ""}`;
      } else {
        const m = modeById(config.mode);
        detectHintEl.textContent = `${m.label}: ${m.desc}`;
      }
    }
    updateChipLabel();
  }

  async function applyMode(modeId, opts = {}) {
    if (!MODES.some((m) => m.id === modeId)) return;
    config.mode = modeId;
    if (!opts.keepPromptFor) config.promptFor = modeId;
    if (modeId === "auto") {
      detectedCategory = detectCategory(getComposerText());
      lastAutoCategory = detectedCategory;
    }
    saveConfig();
    updateChipLabel();
    refreshUi();
    const category = categoryForMode(modeId);
    const target = config.models[category];
    if (target) await selectModel(target);
    updateDetectionHint();
  }

  function handleComposerInput() {
    if (config.mode !== "auto") return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(async () => {
      const text = getComposerText();
      const next = detectCategory(text);
      if (next === detectedCategory && next === lastAutoCategory) return;
      detectedCategory = next;
      lastAutoCategory = next;
      updateDetectionHint();
      refreshUi();
      const target = config.models[next];
      if (target) await selectModel(target);
    }, 550);
  }

  // ---------------------------------------------------------------------------
  // Prompt insertion
  // ---------------------------------------------------------------------------

  function placeCaretAtEnd(editor) {
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  async function insertPrompt(text, replace) {
    const editor = getComposerEditor();
    if (!editor || !text) return false;
    editor.focus();
    await sleep(40);
    if (replace) {
      const range = document.createRange();
      range.selectNodeContents(editor);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("insertText", false, text);
    } else {
      const current = (editor.innerText || editor.textContent || "").trim();
      placeCaretAtEnd(editor);
      document.execCommand("insertText", false, current ? "\n\n" + text : text);
    }
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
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
      chipEl.innerHTML = `<span class="t3cm-chip-icon">${ICONS.spark}</span><span class="t3cm-chip-label">Tryb: Auto</span><svg class="t3cm-chip-chevron" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>`;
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
    const menu = h("div", { class: "t3cm-menu", role: "menu", "aria-label": "Tryb kodowania" });
    for (const mode of MODES) {
      const active = mode.id === config.mode;
      const item = h(
        "button",
        {
          type: "button",
          class: "t3cm-menu-item" + (active ? " is-active" : ""),
          role: "menuitemradio",
          "aria-checked": active ? "true" : "false",
          "data-mode": mode.id,
        },
        h("span", { class: "t3cm-menu-check", text: active ? "✓" : "" }),
        h(
          "span",
          { class: "t3cm-menu-text" },
          h("span", { class: "t3cm-menu-title" }, mode.label),
          h("span", { class: "t3cm-menu-desc" }, mode.desc),
        ),
      );
      item.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeChipMenu();
        await applyMode(mode.id);
      });
      menu.appendChild(item);
    }
    const panelItem = h(
      "button",
      { type: "button", class: "t3cm-menu-item t3cm-menu-panel-item", role: "menuitem" },
      h("span", { class: "t3cm-menu-check", text: "⚙" }),
      h("span", { class: "t3cm-menu-text" }, h("span", { class: "t3cm-menu-title" }, "Ustaw modele i prompty…")),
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
  }

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!chipMenuEl) return;
      if (chipMenuEl.contains(event.target) || (chipEl && chipEl.contains(event.target))) return;
      closeChipMenu();
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && chipMenuEl) closeChipMenu();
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
        setModelsStatus("Wczytywanie modeli…");
        refreshUi();
        scrapeModels().then(() => setModelsStatus(null));
      }
    } else {
      refreshUi();
    }
  }

  function ensureHeaderButton() {
    if (headerBtn && headerBtn.isConnected) return;
    const rightToggle = document.querySelector('button[aria-label="Toggle right panel"]');
    if (!rightToggle || !rightToggle.parentElement) return;
    headerBtn = h("button", {
      type: "button",
      id: "t3cm-header-btn",
      class: rightToggle.className,
      "data-slot": "toggle",
      "aria-label": "Tryby kodowania",
      title: "Tryby kodowania — modele i prompty",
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

  function ensurePanel() {
    if (panelEl && panelEl.isConnected) return panelEl;
    const existing = document.getElementById("t3cm-panel");
    if (existing) existing.remove();
    panelEl = h("aside", {
      id: "t3cm-panel",
      class: "t3cm-panel" + (config.open ? " is-open" : ""),
      "aria-label": "Tryby kodowania",
    });
    const header = h(
      "header",
      { class: "t3cm-panel-header" },
      h("div", { class: "t3cm-panel-title-wrap" }, h("span", { class: "t3cm-panel-icon", html: ICONS.sliders }), h("div", null, h("div", { class: "t3cm-panel-title" }, "Tryby kodowania"), h("div", { class: "t3cm-panel-subtitle" }, "Model i prompt do zadania"))),
      h("button", { type: "button", class: "t3cm-icon-btn", "aria-label": "Zamknij panel", title: "Zamknij", html: ICONS.close, onclick: () => setPanelOpen(false) }),
    );
    panelEl.appendChild(header);

    const body = h("div", { class: "t3cm-panel-body" });

    // Modes section
    const modesSection = h("section", { class: "t3cm-section" });
    modesSection.appendChild(h("div", { class: "t3cm-section-title" }, "Tryb"));
    const modesGrid = h("div", { class: "t3cm-modes-grid" });
    for (const mode of MODES) {
      const btn = h(
        "button",
        { type: "button", class: "t3cm-mode-btn", "data-mode": mode.id, title: mode.desc, onclick: () => applyMode(mode.id) },
        mode.label,
      );
      modesGrid.appendChild(btn);
    }
    modesSection.appendChild(modesGrid);
    detectHintEl = h("div", { class: "t3cm-hint" });
    modesSection.appendChild(detectHintEl);
    body.appendChild(modesSection);

    // Models section
    const modelsSection = h("section", { class: "t3cm-section" });
    const modelsHead = h("div", { class: "t3cm-section-head" }, h("div", { class: "t3cm-section-title" }, "Modele do zadań"));
    const refreshBtn = h("button", {
      type: "button",
      class: "t3cm-small-btn",
      title: "Odśwież listę modeli z pickera",
      onclick: async () => {
        setModelsStatus("Wczytywanie modeli…");
        await scrapeModels();
        setModelsStatus(null);
        refreshUi();
      },
    });
    refreshBtn.innerHTML = `${ICONS.refresh}<span>Odśwież</span>`;
    modelsHead.appendChild(refreshBtn);
    modelsSection.appendChild(modelsHead);
    modelsStatusEl = h("div", { class: "t3cm-hint" });
    modelsSection.appendChild(modelsStatusEl);
    for (const c of CATEGORIES) {
      const select = h("select", { class: "t3cm-select", "data-t3cm-model": c.id, "aria-label": `Model dla: ${c.label}` });
      select.addEventListener("change", async () => {
        const picked = modelsCache.find((m) => m.key === select.value);
        config.models[c.id] = picked ? { label: picked.label, meta: picked.meta } : null;
        saveConfig();
        refreshUi();
        if (categoryForMode(config.mode) === c.id && picked) await selectModel({ label: picked.label, meta: picked.meta });
      });
      modelsSection.appendChild(h("label", { class: "t3cm-row" }, h("span", { class: "t3cm-row-label" }, c.label), select));
    }
    body.appendChild(modelsSection);

    // Prompt section
    const promptSection = h("section", { class: "t3cm-section" });
    promptSection.appendChild(h("div", { class: "t3cm-section-title" }, "Prompt"));
    promptSelect = h("select", { class: "t3cm-select", "data-t3cm-prompt-for": "true", "aria-label": "Wybierz prompt do edycji" });
    for (const mode of MODES) {
      promptSelect.appendChild(h("option", { value: mode.id }, `${mode.label} — prompt trybu`));
    }
    promptSelect.addEventListener("change", () => {
      config.promptFor = promptSelect.value;
      saveConfig();
      refreshUi();
    });
    promptSection.appendChild(h("label", { class: "t3cm-row t3cm-row-column" }, h("span", { class: "t3cm-row-label" }, "Wybierz prompt"), promptSelect));
    promptTextarea = h("textarea", { class: "t3cm-textarea", rows: "6", "aria-label": "Treść prompta" });
    promptTextarea.addEventListener("input", () => {
      const key = config.promptFor;
      config.prompts[key] = promptTextarea.value;
      saveConfig();
    });
    promptSection.appendChild(promptTextarea);
    const promptActions = h("div", { class: "t3cm-actions" });
    const insertBtn = h("button", { type: "button", class: "t3cm-btn t3cm-btn-primary" }, "Wstaw do wiadomości");
    insertBtn.addEventListener("click", async () => {
      const text = (config.prompts[config.promptFor] || "").trim();
      if (!text) return;
      await insertPrompt(text, false);
    });
    const replaceBtn = h("button", { type: "button", class: "t3cm-btn" }, "Zastąp wiadomość");
    replaceBtn.addEventListener("click", async () => {
      const text = (config.prompts[config.promptFor] || "").trim();
      if (!text) return;
      await insertPrompt(text, true);
    });
    const resetBtn = h("button", { type: "button", class: "t3cm-btn t3cm-btn-ghost" }, "Przywróć domyślny");
    resetBtn.addEventListener("click", () => {
      const key = config.promptFor;
      config.prompts[key] = DEFAULT_PROMPTS[key] || "";
      saveConfig();
      refreshUi();
    });
    promptActions.appendChild(insertBtn);
    promptActions.appendChild(replaceBtn);
    promptActions.appendChild(resetBtn);
    promptSection.appendChild(promptActions);
    promptSection.appendChild(
      h("div", { class: "t3cm-hint" }, "Prompt zostanie wstawiony do pola wiadomości — możesz go przed wysłaniem poprawić."),
    );
    body.appendChild(promptSection);

    panelEl.appendChild(body);
    panelEl.appendChild(
      h(
        "footer",
        { class: "t3cm-panel-footer" },
        "Tryb Auto wykrywa typ zadania z treści wiadomości i przełącza model. Ustawienia zapisują się lokalnie w tym kliencie.",
      ),
    );
    document.body.appendChild(panelEl);

    document.documentElement.classList.toggle("t3cm-panel-open", config.open);
    refreshUi();
    return panelEl;
  }

  function setModelsStatus(text) {
    if (modelsStatusEl) {
      modelsStatusEl.textContent = text || "";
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
      for (const c of CATEGORIES) {
        const select = panelEl.querySelector(`select[data-t3cm-model="${c.id}"]`);
        if (!select) continue;
        const current = config.models[c.id];
        const currentKey = current ? modelKey(current.label, current.meta) : "";
        const options = ['<option value="">— wybierz model —</option>'];
        const seen = new Set();
        for (const m of modelsCache) {
          if (seen.has(m.key)) continue;
          seen.add(m.key);
          const selected = m.key === currentKey ? " selected" : "";
          options.push(`<option value="${escapeAttr(m.key)}"${selected}>${escapeHtml(modelLabel(m))}</option>`);
        }
        if (current && !modelsCache.some((m) => m.key === currentKey)) {
          options.push(`<option value="${escapeAttr(currentKey)}" selected>${escapeHtml(modelLabel(current))}</option>`);
        }
        select.innerHTML = options.join("");
      }
      if (promptSelect) {
        if (!Array.from(promptSelect.options).some((o) => o.value === config.promptFor)) config.promptFor = config.mode;
        promptSelect.value = config.promptFor;
      }
      if (promptTextarea) {
        const next = config.prompts[config.promptFor] || "";
        if (promptTextarea.value !== next) promptTextarea.value = next;
      }
      updateDetectionHint();
    }
    if (headerBtn) {
      if (config.open) headerBtn.setAttribute("data-pressed", "");
      else headerBtn.removeAttribute("data-pressed");
      headerBtn.setAttribute("aria-pressed", config.open ? "true" : "false");
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeAttr(value) {
    return escapeHtml(value);
  }

  // ---------------------------------------------------------------------------
  // Boot / observers
  // ---------------------------------------------------------------------------

  function ensureAll() {
    ensureHeaderButton();
    ensureChip();
    if (!panelEl || !panelEl.isConnected) ensurePanel();
    if (config.open && panelEl && !panelEl.classList.contains("is-open")) panelEl.classList.add("is-open");
  }

  function start() {
    ensureAll();
    const observer = new MutationObserver(() => {
      if (!document.getElementById("t3cm-chip")) ensureChip();
      if (!document.getElementById("t3cm-header-btn")) ensureHeaderButton();
      if (!document.getElementById("t3cm-panel")) ensurePanel();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    setInterval(() => {
      ensureHeaderButton();
      ensureChip();
      if (!panelEl || !panelEl.isConnected) ensurePanel();
    }, 700);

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
