#!/usr/bin/env node
// Builds the Coding Modes custom frontend from the installed T3 Code desktop app.
// Re-run after every T3 Code update: `node install.mjs` (or ./install.sh).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const addonDir = path.join(here, "addon");
const frontendDir = path.join(here, "frontend");
const asarPath = process.env.T3CODE_ASAR || "/opt/T3 Code (Beta)/resources/app.asar";
const CLIENT_PREFIX = "/apps/server/dist/client";
const MAX_ASAR_HEADER_BYTES = 64 * 1024 * 1024;

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!fs.existsSync(asarPath)) {
  fail(
    `Nie znaleziono app.asar: ${asarPath}\n` +
      "Ustaw T3CODE_ASAR wskazując na resources/app.asar swojej instalacji T3 Code.",
  );
}

const fileSize = fs.statSync(asarPath).size;
if (fileSize < 16) fail(`app.asar jest za mały: ${asarPath}`);

const fd = fs.openSync(asarPath, "r");
let staging = null;
let backup = null;
try {
  const head = Buffer.alloc(16);
  readExact(fd, head, 0, 16);
  const headerSize = head.readUInt32LE(4);
  const jsonSize = head.readUInt32LE(12);
  const baseOffset = 8 + headerSize;
  if (
    headerSize < 8 ||
    jsonSize <= 0 ||
    jsonSize > MAX_ASAR_HEADER_BYTES ||
    baseOffset + jsonSize > fileSize
  ) {
    fail("Nieprawidłowy nagłówek app.asar (uszkodzona lub nieobsługiwana instalacja T3 Code).");
  }
  const jsonBuf = Buffer.alloc(jsonSize);
  readExact(fd, jsonBuf, 16, jsonSize);
  let header;
  try {
    header = JSON.parse(jsonBuf.toString("utf8"));
  } catch {
    fail("Nie udało się odczytać nagłówka app.asar.");
  }

  function findEntry(parts) {
    let node = header;
    for (const part of parts) {
      if (!node.files || !node.files[part]) return null;
      node = node.files[part];
    }
    return node;
  }

  const clientRoot = findEntry(CLIENT_PREFIX.split("/").filter(Boolean));
  if (!clientRoot || !clientRoot.files) {
    fail("Nie znaleziono klienta web w app.asar (apps/server/dist/client).");
  }

  staging = `${frontendDir}.tmp-${process.pid}`;
  backup = `${frontendDir}.backup-${process.pid}`;
  fs.rmSync(staging, { recursive: true, force: true });
  fs.rmSync(backup, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });

  const unpackedRoot = `${asarPath}.unpacked`;
  let copied = 0;

  function readEntry(entry, relative) {
    const size = entry.size;
    if (entry.unpacked) {
      return fs.readFileSync(path.join(unpackedRoot, relative));
    }
    const buf = Buffer.alloc(size);
    let done = 0;
    while (done < size) {
      const n = fs.readSync(fd, buf, done, size - done, baseOffset + Number(entry.offset) + done);
      if (n <= 0) throw new Error(`Niepełny odczyt pliku ${relative} z app.asar`);
      done += n;
    }
    return buf;
  }

  function copyTree(entry, relative) {
    for (const [name, child] of Object.entries(entry.files || {})) {
      const rel = relative ? `${relative}/${name}` : name;
      const out = path.join(staging, rel);
      if (child.files) {
        fs.mkdirSync(out, { recursive: true });
        copyTree(child, rel);
      } else if (child.link) {
        // Symlinks are intentionally not copied into the custom frontend.
      } else {
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, readEntry(child, rel));
        copied += 1;
      }
    }
  }

  copyTree(clientRoot, "");

  const addonJs = fs.readFileSync(path.join(addonDir, "coding-modes.js"));
  const addonCss = fs.readFileSync(path.join(addonDir, "coding-modes.css"));
  fs.writeFileSync(path.join(staging, "coding-modes.js"), addonJs);
  fs.writeFileSync(path.join(staging, "coding-modes.css"), addonCss);

  const indexPath = path.join(staging, "index.html");
  if (!fs.existsSync(indexPath)) fail("Brak index.html w kliencie T3 Code.");
  let indexHtml = fs.readFileSync(indexPath, "utf8");
  if (!indexHtml.includes("</head>")) fail("index.html klienta T3 Code nie zawiera </head>.");
  const tags = `    <link rel="stylesheet" href="/coding-modes.css" />\n    <script type="module" src="/coding-modes.js"></script>\n`;
  indexHtml = indexHtml.replace(
    /\s*<link rel="stylesheet" href="\/coding-modes\.css" \/>\n\s*<script type="module" src="\/coding-modes\.js"><\/script>\n?/,
    "\n",
  );
  // Inject before the app entry module so the add-on (WebSocket bridge) runs before T3 Code connects.
  const entryScriptPattern =
    /[ \t]*<script\b(?=[^>]*\btype="module")(?=[^>]*\bsrc="\/assets\/[^"]+")[^>]*><\/script>/;
  if (entryScriptPattern.test(indexHtml)) {
    indexHtml = indexHtml.replace(entryScriptPattern, (match) => `${tags}${match}`);
  } else {
    console.warn(
      "Uwaga: nie znaleziono skryptu entry T3 Code (/assets/*.js) w index.html — dodatek zostanie wstrzyknięty przed </head> i może załadować się po T3 (prompt trybu może nie zostać wstrzyknięty).",
    );
    indexHtml = indexHtml.replace("</head>", `${tags}  </head>`);
  }
  fs.writeFileSync(indexPath, indexHtml);

  // Swap directories only after the new tree is complete. Roll back on failure.
  const hadOld = fs.existsSync(frontendDir);
  if (hadOld) fs.renameSync(frontendDir, backup);
  try {
    fs.renameSync(staging, frontendDir);
  } catch (error) {
    if (hadOld && fs.existsSync(backup) && !fs.existsSync(frontendDir)) {
      fs.renameSync(backup, frontendDir);
    }
    throw error;
  }
  staging = null;
  fs.rmSync(backup, { recursive: true, force: true });
  backup = null;

  // Remove stale staging directories left by interrupted runs.
  for (const name of fs.readdirSync(here)) {
    if (name.startsWith("frontend.tmp-") || name.startsWith("frontend.backup-")) {
      fs.rmSync(path.join(here, name), { recursive: true, force: true });
    }
  }

  console.log(`Gotowe: ${frontendDir}`);
  console.log(`Skopiowano ${copied} plików klienta T3 Code i dodano dodatek Coding Modes.`);
  console.log("");
  console.log("W T3 Code: View → Use Custom Frontend… → wklej ścieżkę:");
  console.log(`  ${frontendDir}`);
  console.log("i wybierz Trust and Use. Cofnięcie: View → Restore Bundled Frontend.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  try {
    fs.closeSync(fd);
  } catch {}
  if (staging) fs.rmSync(staging, { recursive: true, force: true });
  if (backup && fs.existsSync(backup) && !fs.existsSync(frontendDir)) {
    try {
      fs.renameSync(backup, frontendDir);
    } catch {}
  }
}

function readExact(fd, buffer, position, length) {
  let done = 0;
  while (done < length) {
    const n = fs.readSync(fd, buffer, done, length - done, position + done);
    if (n <= 0) throw new Error("Niepełny odczyt nagłówka app.asar");
    done += n;
  }
}
