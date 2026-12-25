import strictAssert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../update.mjs";

let assertionCount = 0;
const tracked = (fn) => (...args) => {
  assertionCount += 1;
  return fn(...args);
};
const assert = {
  ok: tracked(strictAssert.ok),
  equal: tracked(strictAssert.equal),
  deepEqual: tracked(strictAssert.deepEqual),
};

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const updateScript = path.join(repoRoot, "update.mjs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t3cm-update-test-"));
const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };

function git(cwd, args, allowFail = false) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv });
  if (!allowFail && (res.error || res.status !== 0)) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr || res.error?.message || res.status}`);
  }
  return res;
}

function runUpdate(args, cwd, envExtra = {}) {
  const env = { ...gitEnv, ...envExtra };
  if (!("XDG_STATE_HOME" in envExtra) && env.XDG_STATE_HOME) delete env.XDG_STATE_HOME;
  if (!("XDG_CONFIG_HOME" in envExtra) && env.XDG_CONFIG_HOME) delete env.XDG_CONFIG_HOME;
  return spawnSync(process.execPath, [updateScript, ...args], { cwd, encoding: "utf8", env });
}

try {
  // parseArgs defaults / flags
  assert.deepEqual(parseArgs([]), {
    check: false,
    apply: true,
    quiet: false,
    noRebuild: false,
    installTimer: false,
    uninstallTimer: false,
    help: false,
    unknown: [],
  });
  const parsedCheck = parseArgs(["--check", "--quiet"]);
  assert.equal(parsedCheck.check, true);
  assert.equal(parsedCheck.apply, false);
  assert.equal(parsedCheck.quiet, true);
  assert.equal(parseArgs(["--install-timer"]).installTimer, true);
  assert.equal(parseArgs(["--help"]).help, true);

  // VERSION matches embedded ADDON_VERSION
  const versionFile = fs.readFileSync(path.join(repoRoot, "VERSION"), "utf8").trim();
  assert.ok(/^\d+\.\d+\.\d+$/.test(versionFile), `VERSION should be semver-ish: ${versionFile}`);
  const addonSource = fs.readFileSync(path.join(repoRoot, "addon", "coding-modes.js"), "utf8");
  const embedded = /const ADDON_VERSION = "([^"]+)"/.exec(addonSource);
  assert.ok(embedded, "addon should embed ADDON_VERSION");
  assert.equal(embedded[1], versionFile);

  // non-git directory: refuse with clear message
  const nonGit = path.join(tmp, "not-a-repo");
  fs.mkdirSync(nonGit, { recursive: true });
  const nonGitRes = runUpdate(["--check"], nonGit);
  assert.equal(nonGitRes.status, 1);
  assert.ok(/klonów git/.test(nonGitRes.stdout), "should explain auto-update is git-only");
  const nonGitApply = runUpdate(["--apply", "--no-rebuild"], nonGit);
  assert.equal(nonGitApply.status, 1);
  assert.ok(/klonów git/.test(nonGitApply.stdout));

  // Build a local bare remote + work clone + upstream clone
  const remote = path.join(tmp, "remote.git");
  git(tmp, ["init", "--bare", remote]);
  const work = path.join(tmp, "work");
  git(tmp, ["clone", remote, work]);
  git(work, ["config", "user.email", "test@example.com"]);
  git(work, ["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(work, "file.txt"), "one\n");
  git(work, ["add", "file.txt"]);
  git(work, ["commit", "-m", "initial"]);
  git(work, ["branch", "-M", "main"]);
  git(work, ["push", "-u", "origin", "main"]);
  git(remote, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  const upstream = path.join(tmp, "upstream");
  git(tmp, ["clone", remote, upstream]);
  git(upstream, ["config", "user.email", "test@example.com"]);
  git(upstream, ["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(upstream, "file.txt"), "one\ntwo\n");
  git(upstream, ["add", "file.txt"]);
  git(upstream, ["commit", "-m", "second commit"]);
  git(upstream, ["push", "origin", "main"]);

  const home = path.join(tmp, "home");
  fs.mkdirSync(home, { recursive: true });

  // --check: exit 10 + summary, no disk changes
  const headBefore = git(work, ["rev-parse", "HEAD"]).stdout.trim();
  const checkRes = runUpdate(["--check"], work, { HOME: home });
  assert.equal(checkRes.status, 10, `expected exit 10, got ${checkRes.status}: ${checkRes.stderr}`);
  assert.ok(checkRes.stdout.includes("Dostępna aktualizacja"));
  assert.ok(checkRes.stdout.includes("second commit"));
  assert.equal(git(work, ["rev-parse", "HEAD"]).stdout.trim(), headBefore);

  // dirty tracked tree: --apply refuses without touching anything
  fs.writeFileSync(path.join(work, "file.txt"), "dirty\n");
  const dirtyRes = runUpdate(["--apply", "--no-rebuild"], work, { HOME: home });
  assert.equal(dirtyRes.status, 1);
  assert.ok(dirtyRes.stdout.includes("zmodyfikowane pliki śledzone"));
  assert.equal(git(work, ["rev-parse", "HEAD"]).stdout.trim(), headBefore);
  git(work, ["checkout", "--", "file.txt"]);

  // untracked files are allowed; --apply fast-forwards and logs
  fs.writeFileSync(path.join(work, "untracked.txt"), "keep me\n");
  const applyRes = runUpdate(["--apply", "--no-rebuild"], work, { HOME: home });
  assert.equal(applyRes.status, 0, `apply failed: ${applyRes.stdout}\n${applyRes.stderr}`);
  const headAfter = git(work, ["rev-parse", "HEAD"]).stdout.trim();
  const upstreamHead = git(upstream, ["rev-parse", "HEAD"]).stdout.trim();
  assert.equal(headAfter, upstreamHead);
  assert.ok(applyRes.stdout.includes("Zaktualizowano"));
  assert.ok(applyRes.stdout.includes("Ctrl+R"));
  assert.equal(fs.readFileSync(path.join(work, "file.txt"), "utf8"), "one\ntwo\n");
  assert.ok(fs.existsSync(path.join(work, "untracked.txt")), "untracked file must survive");
  const logPath = path.join(home, ".local", "state", "coding-modes-update.log");
  assert.ok(fs.existsSync(logPath), "update log should be written");
  assert.ok(fs.readFileSync(logPath, "utf8").includes("apply updated"));

  // --check after update: up to date, exit 0
  const upToDateRes = runUpdate(["--check"], work, { HOME: home });
  assert.equal(upToDateRes.status, 0);
  assert.ok(upToDateRes.stdout.includes("Aktualne"));

  // --apply when already up to date: exit 0, no change
  const noOpRes = runUpdate(["--apply", "--no-rebuild"], work, { HOME: home });
  assert.equal(noOpRes.status, 0);
  assert.ok(noOpRes.stdout.includes("nic do zrobienia"));

  // diverged histories: --apply aborts without reset/merge
  fs.writeFileSync(path.join(work, "local.txt"), "local\n");
  git(work, ["add", "local.txt"]);
  git(work, ["commit", "-m", "local commit"]);
  fs.writeFileSync(path.join(upstream, "file.txt"), "one\ntwo\nthree\n");
  git(upstream, ["add", "file.txt"]);
  git(upstream, ["commit", "-m", "third commit"]);
  git(upstream, ["push", "origin", "main"]);
  const localHead = git(work, ["rev-parse", "HEAD"]).stdout.trim();
  const divergedRes = runUpdate(["--apply", "--no-rebuild"], work, { HOME: home });
  assert.equal(divergedRes.status, 1);
  assert.ok(divergedRes.stdout.includes("rozjechała"));
  assert.equal(git(work, ["rev-parse", "HEAD"]).stdout.trim(), localHead);

  // --install-timer fallback without systemctl: writes units + prints cron hint
  const home2 = path.join(tmp, "home2");
  fs.mkdirSync(home2, { recursive: true });
  const timerRes = runUpdate(["--install-timer"], nonGit, { HOME: home2, PATH: "" });
  assert.equal(timerRes.status, 0, `timer install failed: ${timerRes.stdout}\n${timerRes.stderr}`);
  const unitDir = path.join(home2, ".config", "systemd", "user");
  const serviceFile = path.join(unitDir, "coding-modes-update.service");
  const timerFile = path.join(unitDir, "coding-modes-update.timer");
  assert.ok(fs.existsSync(serviceFile));
  assert.ok(fs.existsSync(timerFile));
  assert.ok(fs.readFileSync(serviceFile, "utf8").includes("update.mjs --apply --quiet"));
  assert.ok(fs.readFileSync(timerFile, "utf8").includes("OnCalendar=daily"));
  assert.ok(fs.readFileSync(timerFile, "utf8").includes("Persistent=true"));
  assert.ok(timerRes.stdout.includes("0 9 * * *"), "should print cron alternative");

  // --uninstall-timer removes the unit files
  const uninstallRes = runUpdate(["--uninstall-timer"], nonGit, { HOME: home2, PATH: "" });
  assert.equal(uninstallRes.status, 0);
  assert.equal(fs.existsSync(serviceFile), false);
  assert.equal(fs.existsSync(timerFile), false);

  // --help prints usage and exits 0
  const helpRes = runUpdate(["--help"], tmp);
  assert.equal(helpRes.status, 0);
  assert.ok(helpRes.stdout.includes("--check"));
  assert.ok(helpRes.stdout.includes("--apply"));

  console.log(`update-script tests: OK (${assertionCount} assertions)`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
