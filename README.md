# T3 Code — Coding Modes

Lokalny dodatek do T3 Code 0.1.17 (Custom Frontend), który dodaje:

- **selektor trybu obok wyboru modelu** w composerze: `Auto`, `Plan`, `Kod`, `Review`, `Fast`, `Orkiestrator`,
- **panel po prawej stronie** z wyborem modelu dla każdego typu zadania, edycją prompta oraz opcjami **RO / MCP** per tryb,
- **tryb Auto**, który wykrywa typ zadania z treści wiadomości (wielojęzycznie) i przełącza model na przypisany do kategorii,
- **tryb Orkiestrator** — jeden model koordynujący, który deleguje podzadania do subagentów,
- wstawianie/zastępowanie prompta w polu wiadomości wraz z automatycznymi ograniczeniami RO/MCP.

> Oficjalne API pluginów T3 Code (PR #40222) nie jest jeszcze wydane w wersji 0.1.17, dlatego dodatek działa jako nakładka na frontend ładowana przez wspierany mechanizm **Custom Frontend**.

## Instalacja

> **Uwaga:** okno **View → Use Custom Frontend…** w T3 Code nie przyjmuje adresu repozytorium GitHub. Akceptuje tylko:
> - ścieżkę do lokalnego folderu z `index.html` (czyli wygenerowany `frontend/`), albo
> - URL działającego serwera developerskiego T3 Code (`vp run dev:web`, podpisany przez wtyczkę Vite T3).
>
> Sam link `https://github.com/gr8man/t3code-coding-modes` nie zainstaluje dodatku w tym oknie — trzeba najpierw sklonować repo i zbudować `frontend/` lokalnie.

Wymagania: zainstalowana aplikacja T3 Code Desktop (Linux: `/opt/T3 Code (Beta)/resources/app.asar`, można nadpisać przez `T3CODE_ASAR`) oraz Node.js 22+.

```bash
git clone https://github.com/gr8man/t3code-coding-modes.git
cd t3code-coding-modes
./install.sh
```

Wersja jednolinijkowa:

```bash
git clone https://github.com/gr8man/t3code-coding-modes.git ~/.local/share/t3code-custom-frontends/coding-modes && ~/.local/share/t3code-custom-frontends/coding-modes/install.sh
```

Skrypt wyciąga aktualny frontend z zainstalowanej aplikacji T3 Code, kopiuje go do `frontend/` i wstrzykuje dodatek (`addon/coding-modes.js`, `addon/coding-modes.css`).

Następnie w T3 Code:

1. `View → Use Custom Frontend…` (Linux: najpierw tapnij `Alt`, żeby pokazać menu).
2. Wklej ścieżkę wypisaną przez `install.sh` (zwykle `<repo>/frontend`).
3. `Trust and Use` — okno się przeładuje.

Cofnięcie: `View → Restore Bundled Frontend`.

Po aktualizacji T3 Code uruchom ponownie:

```bash
./install.sh
```

## Co jest w panelu po prawej

- **Tryb** — Auto / Plan / Kod / Review / Fast / Orkiestrator.
- **Modele do zadań** — model dla: Plan/analiza, Kod/implementacja, Review/debug, Fast/proste, Orkiestrator/subagenci. Kliknięcie w model otwiera okno wyboru modeli T3 (z wyszukiwarką i providerami); wybór zapisuje się dla danej kategorii bez zmiany bieżącego modelu w composerze, jeśli kategoria nie jest aktualnie używana. `Odśwież` pobiera aktualną listę modeli z pickera.
- **Dostęp i MCP** — dla każdego trybu:
  - `RO` — tryb tylko do odczytu (domyślnie włączony dla `Plan`, `Review`, `Orkiestrator`),
  - `MCP` — `Dziedzicz` / `Włączone` / `Wyłączone` (domyślnie `Włączone` dla `Orkiestrator`, `Dziedzicz` dla pozostałych).
  - Ograniczenia RO/MCP są automatycznie dopisywane do prompta przy wstawianiu/zastępowaniu. Dla `Orkiestratora` z RO prompt dodatkowo instruuje delegowanie każdego subagenta w trybie tylko do odczytu (`T3 interactionMode: "plan"`).
- **Prompt** — wybór prompta per tryb, edycja treści, `Wstaw do wiadomości`, `Zastąp wiadomość`, `Przywróć domyślny`. Domyślne prompty są tylko fallbackiem — własne edycje zapisują się jako nadpisania.

### Zamykanie panelu

Panel można zamknąć na cztery sposoby: przyciskiem `×` w nagłówku panelu, ponownym kliknięciem ikony suwaków w górnym pasku T3, klawiszem `Esc` albo kliknięciem poza panelem. Panel zaczyna się poniżej górnego paska, więc ikona w nagłówku pozostaje zawsze dostępna.

## Język

Interfejs dodatku i domyślne prompty podążają za językiem wybranym w T3 Code (cookie `generaltranslation.locale` / `lang` dokumentu). Obsługiwane języki T3: `en`, `de`, `es`, `fr`, `ja`, `ko`, `pl`, `pt-BR`, `ru`, `sv`, `zh`. Zmiana języka w T3 przebudowuje chip i panel w ciągu maksymalnie ~1 s (lub od razu po przeładowaniu okna).

Domyślne przypisanie modeli (do zmiany w panelu):

| Kategoria | Domyślny model |
| --- | --- |
| Plan / analiza | Gemini Hydrogen (Antigravity) |
| Kod / implementacja | bieżący model w composerze, w praktyce DeepSeek V4.1 Flash 1214 (OpenCode Go) |
| Review / debug | Gemini Hydrogen (Antigravity) |
| Fast / proste | Claude Haiku 5.5 (OpenCode Go) |
| Orkiestrator / subagenci | Orchestrator (Neon) (Antigravity) |

Ustawienia (tryb, mapowanie modeli, prompty, opcje RO/MCP) zapisują się w `localStorage` (`t3code:coding-modes:v2`); stary klucz `v1` jest migrowany bez zapisanych promptów, żeby domyślne prompty mogły iść za językiem T3.

## Jak działa wykrywanie zadania w trybie Auto

`Auto` klasyfikuje treść wiadomości heurystycznie, ze słowami kluczowymi w językach T3:

- orkiestracja/subagenci/równoległość → `Orkiestrator`,
- review/debug/testy/bezpieczeństwo/wydajność → `Review`,
- planowanie/architektura/analiza → `Plan`,
- krótkie proste zmiany (literówka, README, rename, komentarz) → `Fast`,
- pozostałe → `Kod`.

Model w trybie Auto przełącza się ~0,6 s po zmianie treści wiadomości. Przełączanie odbywa się w tle (ukryty picker) i nie zabiera fokusu z pola wiadomości — można pisać dalej.

## Struktura

- `addon/coding-modes.js` — logika dodatku.
- `addon/coding-modes.css` — style chipu, menu i panelu (zmienne motywu T3).
- `install.mjs` / `install.sh` — budowa folderu `frontend/` z zainstalowanej wersji T3 Code.
- `frontend/` — generowany lokalnie, ignorowany przez git.

## Licencja

MIT
