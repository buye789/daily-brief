/**
 * Pack static assets for Cloudflare Pages (no Node bridge / no secrets).
 * Output: dist-pages/
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist-pages");

const ROOT_FILES = [
  "index.html",
  "app.js",
  "styles.css",
  "evidence-store.js",
  "reltree-canvas.js",
  "tutorial-guide.js",
  "reader.html",
  "shell-reader.html",
  "reader.js",
  "reader.css",
  "tile.html",
  // Note: `_redirects` / `_headers` often fail Cloudflare *dashboard* direct upload.
  // App already opens `/shell-reader.html` / `/reader.html`; CLI deploy can add them later.
];

const DATA_ALLOW = [
  "brief.json",
  "report.html",
  "schedule.json",
  "graph-user.json",
];

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyDirFiltered(src, dest, { skipNames = new Set() } = {}) {
  if (!fs.existsSync(src)) return 0;
  let n = 0;
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(ent.name)) continue;
    if (ent.name.startsWith(".")) continue;
    const from = path.join(src, ent.name);
    const to = path.join(dest, ent.name);
    if (ent.isDirectory()) {
      n += copyDirFiltered(from, to, { skipNames });
    } else {
      copyFile(from, to);
      n += 1;
    }
  }
  return n;
}

rmrf(out);
fs.mkdirSync(out, { recursive: true });

let files = 0;
for (const name of ROOT_FILES) {
  const src = path.join(root, name);
  if (!fs.existsSync(src)) {
    console.warn("skip missing", name);
    continue;
  }
  copyFile(src, path.join(out, name));
  files += 1;
}

const dataOut = path.join(out, "data");
fs.mkdirSync(dataOut, { recursive: true });
for (const name of DATA_ALLOW) {
  const src = path.join(root, "data", name);
  if (!fs.existsSync(src)) continue;
  copyFile(src, path.join(dataOut, name));
  files += 1;
}

files += copyDirFiltered(path.join(root, "data", "articles"), path.join(dataOut, "articles"), {
  skipNames: new Set(),
});
files += copyDirFiltered(path.join(root, "data", "kg-corpus"), path.join(dataOut, "kg-corpus"), {
  skipNames: new Set(),
});

// Dated brief snapshots if present (optional browse)
for (const ent of fs.readdirSync(path.join(root, "data"), { withFileTypes: true })) {
  if (!ent.isDirectory()) continue;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ent.name)) continue;
  files += copyDirFiltered(
    path.join(root, "data", ent.name),
    path.join(dataOut, ent.name)
  );
}

fs.writeFileSync(
  path.join(out, "README-PAGES.txt"),
  `buye daily brief · Cloudflare Pages static export
Generated: ${new Date().toISOString()}

Works: read brief, tutorial, reader (bundled extracts), path graph UI.
Does NOT work on Pages alone: /api/* (schedule save, KG dispatch) — run locally: npm run serve
Feishu push: GitHub Actions or npm run day:feishu (not this static host)
`,
  "utf8"
);

console.log(`[pages] wrote ${files} files → ${path.relative(root, out)}`);
