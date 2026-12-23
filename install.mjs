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

if (!fs.existsSync(asarPath)) {
  console.error(`Nie znaleziono app.asar: ${asarPath}`);
  console.error("Ustaw T3CODE_ASAR wskazując na resources/app.asar swojej instalacji T3 Code.");
  process.exit(1);
}

const fd = fs.openSync(asarPath, "r");
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const headerSize = head.readUInt32LE(4);
const jsonSize = head.readUInt32LE(12);
const jsonBuf = Buffer.alloc(jsonSize);
fs.readSync(fd, jsonBuf, 0, jsonSize, 16);
const header = JSON.parse(jsonBuf.toString("utf8"));
const baseOffset = 8 + headerSize;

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
  console.error("Nie znaleziono klienta web w app.asar (apps/server/dist/client).");
  process.exit(1);
}

const staging = `${frontendDir}.tmp-${process.pid}`;
fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(staging, { recursive: true });

let copied = 0;
function copyTree(entry, relative) {
  for (const [name, child] of Object.entries(entry.files || {})) {
    const rel = relative ? `${relative}/${name}` : name;
    const out = path.join(staging, rel);
    if (child.files) {
      fs.mkdirSync(out, { recursive: true });
      copyTree(child, rel);
    } else if (child.link) {
      // skip asar symlinks
    } else {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const buf = Buffer.alloc(child.size);
      if (child.size > 0) fs.readSync(fd, buf, 0, child.size, baseOffset + Number(child.offset));
      fs.writeFileSync(out, buf);
      copied += 1;
    }
  }
}

copyTree(clientRoot, "");
fs.closeSync(fd);

const addonJs = fs.readFileSync(path.join(addonDir, "coding-modes.js"), "utf8");
const addonCss = fs.readFileSync(path.join(addonDir, "coding-modes.css"), "utf8");
fs.writeFileSync(path.join(staging, "coding-modes.js"), addonJs);
fs.writeFileSync(path.join(staging, "coding-modes.css"), addonCss);

const indexPath = path.join(staging, "index.html");
let indexHtml = fs.readFileSync(indexPath, "utf8");
const tags = `    <link rel="stylesheet" href="/coding-modes.css" />\n    <script type="module" src="/coding-modes.js"></script>\n`;
if (!indexHtml.includes("/coding-modes.js")) {
  indexHtml = indexHtml.replace("</head>", `${tags}  </head>`);
} else {
  indexHtml = indexHtml.replace(/    <link rel="stylesheet" href="\/coding-modes\.css" \/>\n    <script type="module" src="\/coding-modes\.js"><\/script>\n/, tags);
}
fs.writeFileSync(indexPath, indexHtml);

fs.rmSync(frontendDir, { recursive: true, force: true });
fs.renameSync(staging, frontendDir);

console.log(`Gotowe: ${frontendDir}`);
console.log(`Skopiowano ${copied} plików klienta T3 Code i dodano dodatek Coding Modes.`);
console.log("");
console.log("W T3 Code: View → Use Custom Frontend… → wklej ścieżkę:");
console.log(`  ${frontendDir}`);
console.log("i wybierz Trust and Use. Cofnięcie: View → Restore Bundled Frontend.");
