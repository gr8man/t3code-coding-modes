#!/usr/bin/env node
// Safe auto-update helper for git checkouts of t3code-coding-modes (Node 22, no deps).
// Modes:
//   --check              fetch and compare HEAD with origin/<branch> (exit 10 when updates available)
//   --apply (default)    fast-forward only update, refuses dirty tracked tree, rebuilds frontend
//   --install-timer      install daily systemd --user timer (falls back to a cron hint)
//   --uninstall-timer    remove the systemd --user timer/units
//   --quiet              minimal output (log only)
//   --no-rebuild         skip `node install.mjs` after a successful update
//   --help               usage
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = fileURLToPath(import.meta.url);
const UPDATE_LOG_NAME = "coding-modes-update.log";
const SERVICE_NAME = "coding-modes-update.service";
const TIMER_NAME = "coding-modes-update.timer";
const TIMER_CRON = "0 9 * * *";

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_UPDATE_AVAILABLE = 10;

export function parseArgs(argv = []) {
  const opts = {
    check: false,
    apply: false,
    quiet: false,
    noRebuild: false,
    installTimer: false,
    uninstallTimer: false,
    help: false,
    unknown: [],
  };
  for (const arg of argv) {
    if (arg === "--check") opts.check = true;
    else if (arg === "--apply") opts.apply = true;
    else if (arg === "--quiet" || arg === "-q") opts.quiet = true;
    else if (arg === "--no-rebuild") opts.noRebuild = true;
    else if (arg === "--install-timer") opts.installTimer = true;
    else if (arg === "--uninstall-timer") opts.uninstallTimer = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else opts.unknown.push(arg);
  }
  if (!opts.check && !opts.apply && !opts.installTimer && !opts.uninstallTimer && !opts.help) {
    opts.apply = true;
  }
  return opts;
}

function git(args, cwd) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

function gitOk(args, cwd) {
  const res = git(args, cwd);
  return !res.error && res.status === 0;
}

export function isGitWorkTree(dir) {
  const res = git(["rev-parse", "--is-inside-work-tree"], dir);
  return !res.error && res.status === 0 && String(res.stdout || "").trim() === "true";
}

export function repoRootOf(dir) {
  const res = git(["rev-parse", "--show-toplevel"], dir);
  if (res.error || res.status !== 0) return null;
  const root = String(res.stdout || "").trim();
  return root || null;
}

export function currentBranch(root) {
  const head = git(["rev-parse", "--abbrev-ref", "HEAD"], root);
  const branch = String(head.stdout || "").trim();
  if (!head.error && head.status === 0 && branch && branch !== "HEAD") return branch;
  const sym = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], root);
  const originHead = String(sym.stdout || "").trim();
  if (!sym.error && sym.status === 0 && originHead) return originHead.replace(/^origin\//, "");
  return "main";
}

export function remoteUrlOf(root) {
  const res = git(["remote", "get-url", "origin"], root);
  if (!res.error && res.status === 0) return String(res.stdout || "").trim();
  const alt = git(["config", "--get", "remote.origin.url"], root);
  if (!alt.error && alt.status === 0) return String(alt.stdout || "").trim();
  return "";
}

function parseAheadBehind(stdout) {
  const parts = String(stdout || "").trim().split(/\s+/).map((n) => Number.parseInt(n, 10));
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  return { ahead: parts[0], behind: parts[1] };
}

function stateDir() {
  const home = process.env.HOME || os.homedir();
  return process.env.XDG_STATE_HOME || path.join(home, ".local", "state");
}

function configHome() {
  const home = process.env.HOME || os.homedir();
  return process.env.XDG_CONFIG_HOME || path.join(home, ".config");
}

function logLine(text) {
  try {
    const dir = stateDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, UPDATE_LOG_NAME), `${new Date().toISOString()} ${text}\n`);
  } catch {}
}

function notify(title, body) {
  try {
    spawnSync("notify-send", [title, body], { stdio: "ignore", timeout: 3000 });
  } catch {}
}

function logger(quiet) {
  return (text = "") => {
    if (!quiet) console.log(text);
  };
}

function fetchOrigin(root) {
  return git(["fetch", "--prune", "origin"], root);
}

function aheadBehind(root, branch) {
  const res = git(["rev-list", "--left-right", "--count", `HEAD...origin/${branch}`], root);
  if (res.error || res.status !== 0) return { error: res };
  const counts = parseAheadBehind(res.stdout);
  if (!counts) return { error: res };
  return counts;
}

function branchMissingMessage(branch) {
  return `Nie znaleziono zdalnej gałęzi origin/${branch}. Sprawdź gałąź i remote origin.`;
}

export function runCheck(cwd, opts = {}) {
  const log = logger(opts.quiet);
  if (!isGitWorkTree(cwd)) {
    log("Auto-update działa tylko dla klonów git. Instalacje z ZIP aktualizuj ręcznie (pobierz nową paczkę).");
    return EXIT_ERROR;
  }
  const root = repoRootOf(cwd) || cwd;
  const branch = currentBranch(root);
  const fetched = fetchOrigin(root);
  if (fetched.error || fetched.status !== 0) {
    log(`Nie udało się pobrać zmian z origin: ${String(fetched.stderr || fetched.error?.message || "").trim()}`);
    logLine(`check error branch=${branch} fetch failed`);
    return EXIT_ERROR;
  }
  if (!gitOk(["rev-parse", "--verify", `origin/${branch}`], root)) {
    log(branchMissingMessage(branch));
    logLine(`check error branch=${branch} missing remote branch`);
    return EXIT_ERROR;
  }
  const counts = aheadBehind(root, branch);
  if (counts.error) {
    log(`Nie udało się porównać HEAD z origin/${branch}: ${String(counts.error.stderr || "").trim()}`);
    logLine(`check error branch=${branch} compare failed`);
    return EXIT_ERROR;
  }
  if (counts.behind > 0) {
    log(`Dostępna aktualizacja: ${counts.behind} nowy(ch) commit(y) na origin/${branch}.`);
    if (counts.ahead > 0) log(`Uwaga: lokalnie jest ${counts.ahead} commit(y) poza origin/${branch} (rozjazd).`);
    const summary = git(["log", "--oneline", `HEAD..origin/${branch}`], root);
    if (!summary.error && summary.status === 0 && summary.stdout.trim()) {
      log(summary.stdout.trim());
    }
    log("Uruchom ./update.sh (albo --apply), aby zastosować aktualizację.");
    logLine(`check update-available ahead=${counts.ahead} behind=${counts.behind} branch=${branch}`);
    return EXIT_UPDATE_AVAILABLE;
  }
  if (counts.ahead > 0) {
    log(`Brak nowych zmian na origin/${branch}; lokalnie jest ${counts.ahead} commit(y) do wypchnięcia.`);
  } else {
    log(`Aktualne (origin/${branch}).`);
  }
  logLine(`check up-to-date ahead=${counts.ahead} behind=${counts.behind} branch=${branch}`);
  return EXIT_OK;
}

function dirtyTrackedStatus(root) {
  const res = git(["status", "--porcelain", "--untracked-files=no"], root);
  if (res.error || res.status !== 0) {
    return { ok: false, detail: String(res.stderr || res.error?.message || "").trim() };
  }
  return { ok: true, status: String(res.stdout || "").trim() };
}

export function runApply(cwd, opts = {}) {
  const log = logger(opts.quiet);
  if (!isGitWorkTree(cwd)) {
    log("Auto-update działa tylko dla klonów git. Instalacje z ZIP aktualizuj ręcznie (pobierz nową paczkę).");
    return EXIT_ERROR;
  }
  const root = repoRootOf(cwd) || cwd;
  const branch = currentBranch(root);
  const remoteUrl = remoteUrlOf(root);
  const dirtyState = dirtyTrackedStatus(root);
  if (!dirtyState.ok) {
    log(`Nie udało się sprawdzić stanu repozytorium (git status)${dirtyState.detail ? `: ${dirtyState.detail}` : ""}.`);
    log("Przerywam, aby nie nadpisać niezacommitowanych zmian.");
    logLine(`apply error branch=${branch} status failed`);
    return EXIT_ERROR;
  }
  const dirty = dirtyState.status;
  if (dirty) {
    log("Odmowa: masz zmodyfikowane pliki śledzone przez git.");
    log("Zacommituj je (git commit) albo schowaj (git stash), potem uruchom ./update.sh ponownie.");
    log("Pliki nietrackowane (np. .serena/, frontend/) nie blokują aktualizacji.");
    log(dirty);
    logLine(`apply refused dirty-tree branch=${branch}`);
    return EXIT_ERROR;
  }
  const fetched = fetchOrigin(root);
  if (fetched.error || fetched.status !== 0) {
    log(`Nie udało się pobrać zmian z origin: ${String(fetched.stderr || fetched.error?.message || "").trim()}`);
    logLine(`apply error branch=${branch} fetch failed`);
    return EXIT_ERROR;
  }
  if (!gitOk(["rev-parse", "--verify", `origin/${branch}`], root)) {
    log(branchMissingMessage(branch));
    logLine(`apply error branch=${branch} missing remote branch`);
    return EXIT_ERROR;
  }
  const counts = aheadBehind(root, branch);
  if (counts.error) {
    log(`Nie udało się porównać HEAD z origin/${branch}: ${String(counts.error.stderr || "").trim()}`);
    logLine(`apply error branch=${branch} compare failed`);
    return EXIT_ERROR;
  }
  if (counts.behind === 0) {
    if (counts.ahead > 0) {
      log(`Brak nowych zmian na origin/${branch}; lokalnie jest ${counts.ahead} commit(y) do wypchnięcia.`);
    } else {
      log(`Aktualne (origin/${branch}); nic do zrobienia.`);
    }
    logLine(`apply up-to-date ahead=${counts.ahead} behind=${counts.behind} branch=${branch}`);
    return EXIT_OK;
  }
  if (counts.ahead > 0 && counts.behind > 0) {
    log(`Historia rozjechała się z origin/${branch} (ahead=${counts.ahead}, behind=${counts.behind}).`);
    log("Przerywam bez merge/reset. Zintegruj zmiany ręcznie (np. git rebase lub merge), potem ponów.");
    logLine(`apply diverged ahead=${counts.ahead} behind=${counts.behind} branch=${branch}`);
    return EXIT_ERROR;
  }
  const oldHeadRes = git(["rev-parse", "HEAD"], root);
  const oldHead = String(oldHeadRes.stdout || "").trim();
  const pull = git(["pull", "--ff-only", "origin", branch], root);
  if (pull.error || pull.status !== 0) {
    log(`git pull --ff-only nie powiódł się: ${String(pull.stderr || pull.error?.message || "").trim()}`);
    logLine(`apply pull-failed branch=${branch}`);
    return EXIT_ERROR;
  }
  const newHeadRes = git(["rev-parse", "HEAD"], root);
  const newHead = String(newHeadRes.stdout || "").trim();
  if (newHead && newHead !== oldHead) {
    log(`Zaktualizowano ${oldHead.slice(0, 7)}..${newHead.slice(0, 7)} na ${branch}.`);
    if (!opts.noRebuild) {
      const installPath = path.join(here, "install.mjs");
      const build = spawnSync(process.execPath, [installPath], {
        cwd: root,
        encoding: "utf8",
        stdio: opts.quiet ? ["ignore", "pipe", "pipe"] : "inherit",
      });
      if (build.error || build.status !== 0) {
        const detail = String(build.stderr || build.error?.message || "").trim();
        log(`Nie udało się przebudować frontend (node install.mjs)${detail ? `: ${detail}` : ""}.`);
        log("Uruchom ręcznie: node install.mjs");
        logLine(`apply rebuild-failed head=${newHead.slice(0, 7)} branch=${branch}`);
        notify("Coding Modes: aktualizacja nieudana", "Rebuild frontend nie powiódł się — uruchom node install.mjs");
        return EXIT_ERROR;
      }
    }
    log("Przeładuj T3 Code (Ctrl+R) albo ponownie zaufaj Custom Frontend, aby użyć nowej wersji.");
    logLine(`apply updated ${oldHead.slice(0, 7)}..${newHead.slice(0, 7)} branch=${branch} remote=${remoteUrl || "?"}`);
    notify("Coding Modes zaktualizowane", `Nowy HEAD ${newHead.slice(0, 7)} — przeładuj T3 Code (Ctrl+R)`);
  } else {
    log("Aktualne; HEAD się nie zmienił.");
    logLine(`apply no-change branch=${branch}`);
  }
  return EXIT_OK;
}

function systemdUserDir() {
  return path.join(configHome(), "systemd", "user");
}

function quoteIfNeeded(value) {
  const text = String(value);
  return /\s/.test(text) ? `"${text.replace(/"/g, '\\"')}"` : text;
}

function systemdUnitFiles(root) {
  const service = [
    "[Unit]",
    "Description=T3 Code Coding Modes auto-update",
    "",
    "[Service]",
    "Type=oneshot",
    `ExecStart=/usr/bin/env node ${quoteIfNeeded(path.join(root, "update.mjs"))} --apply --quiet`,
    "",
  ].join("\n");
  const timer = [
    "[Unit]",
    "Description=Daily T3 Code Coding Modes auto-update",
    "",
    "[Timer]",
    "OnCalendar=daily",
    "Persistent=true",
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n");
  return { service, timer };
}

function hasSystemctl() {
  const probe = spawnSync("systemctl", ["--version"], { stdio: "ignore", timeout: 3000 });
  return !probe.error && probe.status === 0;
}

function cronAlternative(root) {
  const script = path.join(root, "update.mjs");
  return `${TIMER_CRON} /usr/bin/env node "${script}" --apply --quiet`;
}

export function runInstallTimer(cwd, opts = {}) {
  const log = logger(opts.quiet);
  const root = repoRootOf(here) || path.resolve(here);
  const dir = systemdUserDir();
  const files = systemdUnitFiles(root);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, SERVICE_NAME), files.service);
    fs.writeFileSync(path.join(dir, TIMER_NAME), files.timer);
  } catch (error) {
    log(`Nie udało się zapisać jednostek systemd w ${dir}: ${error?.message || error}`);
    return EXIT_ERROR;
  }
  const cronLine = cronAlternative(root);
  if (!hasSystemctl()) {
    log(`systemctl nie jest dostępny — jednostki zapisano w ${dir}.`);
    log("Dodaj wpis do crontab (crontab -e):");
    log(cronLine);
    logLine(`timer installed-files-only dir=${dir}`);
    return EXIT_OK;
  }
  const reload = spawnSync("systemctl", ["--user", "daemon-reload"], { encoding: "utf8" });
  const enable = spawnSync("systemctl", ["--user", "enable", "--now", TIMER_NAME], { encoding: "utf8" });
  if (reload.error || reload.status !== 0 || enable.error || enable.status !== 0) {
    const detail = String(enable.stderr || reload.stderr || "").trim();
    log(`Nie udało się aktywować timera przez systemctl --user${detail ? `: ${detail}` : ""}.`);
    log("Dodaj wpis do crontab (crontab -e):");
    log(cronLine);
    logLine(`timer systemctl-failed dir=${dir}`);
    return EXIT_OK;
  }
  log(`Zainstalowano i włączono ${TIMER_NAME} (systemd --user).`);
  logLine(`timer enabled dir=${dir}`);
  return EXIT_OK;
}

export function runUninstallTimer(cwd, opts = {}) {
  const log = logger(opts.quiet);
  const dir = systemdUserDir();
  if (hasSystemctl()) {
    spawnSync("systemctl", ["--user", "disable", "--now", TIMER_NAME], { encoding: "utf8" });
  }
  for (const name of [TIMER_NAME, SERVICE_NAME]) {
    try {
      fs.rmSync(path.join(dir, name), { force: true });
    } catch {}
  }
  if (hasSystemctl()) {
    spawnSync("systemctl", ["--user", "daemon-reload"], { encoding: "utf8" });
  }
  log("Usunięto jednostki coding-modes-update (systemd --user).");
  logLine("timer removed");
  return EXIT_OK;
}

function usage() {
  return [
    "Użycie: ./update.sh [opcje]  (lub node update.mjs [opcje])",
    "",
    "  --check              pobiera origin i sprawdza, czy jest nowsza wersja",
    "                       (exit 0 = aktualne, exit 10 = dostępna aktualizacja, exit 1 = błąd)",
    "  --apply              (domyślne) aktualizuje tylko fast-forward, odmawia przy",
    "                       zmodyfikowanych plikach śledzonych, potem uruchamia node install.mjs",
    "  --no-rebuild         pomija node install.mjs po aktualizacji",
    "  --quiet, -q          minimalny output (log trafia do ~/.local/state/coding-modes-update.log)",
    "  --install-timer      instaluje dzienny timer systemd --user (lub podaje wpis cron)",
    "  --uninstall-timer    usuwa timer systemd --user",
    "  --help, -h           ta pomoc",
    "",
    "Auto-update działa tylko dla klonów git. Instalacje z ZIP aktualizuj ręcznie.",
  ].join("\n");
}

export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(usage());
    return EXIT_OK;
  }
  if (opts.unknown.length && !opts.quiet) {
    console.error(`Nieznane opcje: ${opts.unknown.join(" ")}`);
    console.log(usage());
    return EXIT_ERROR;
  }
  if (opts.installTimer) return runInstallTimer(cwd, opts);
  if (opts.uninstallTimer) return runUninstallTimer(cwd, opts);
  if (opts.check && !opts.apply) return runCheck(cwd, opts);
  return runApply(cwd, opts);
}

const isDirectRun = (() => {
  try {
    return process.argv[1] && path.resolve(process.argv[1]) === path.resolve(scriptPath);
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = EXIT_ERROR;
    });
}
