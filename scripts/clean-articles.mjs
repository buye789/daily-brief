/**
 * Re-clean existing data/articles/*.json without re-fetching the web.
 * Usage: node scripts/clean-articles.mjs [id ...]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyCleanToDoc } from "./lib/clean-article.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const outDir = path.join(root, "data", "articles");
const onlyIds = new Set(process.argv.slice(2).filter((a) => !a.startsWith("-")));

async function main() {
  const files = (await fs.readdir(outDir)).filter(
    (f) => f.endsWith(".json") && f !== "index.json"
  );
  let n = 0;
  let failed = 0;
  for (const f of files) {
    const id = f.replace(/\.json$/, "");
    if (onlyIds.size && !onlyIds.has(id)) continue;
    const file = path.join(outDir, f);
    try {
      const doc = JSON.parse(await fs.readFile(file, "utf8"));
      // Prefer rawMarkdown if we already cleaned once (re-clean from original scrape).
      const sourceMd = doc.rawMarkdown || doc.markdown || "";
      const next = applyCleanToDoc({ ...doc, markdown: sourceMd });
      await fs.writeFile(file, JSON.stringify(next, null, 2), "utf8");
      const s = next.structured || {};
      console.log(
        `${id}: ${s.rawCharCount ?? "?"}→${s.cleanCharCount ?? next.charCount}` +
          (s.removedNoise ? " (noise stripped)" : "") +
          (s.tags?.length ? ` tags=[${s.tags.join(",")}]` : "")
      );
      n += 1;
    } catch (err) {
      failed += 1;
      console.error(`${id}: SKIP ${err.message || err}`);
    }
  }

  // Refresh index
  const items = [];
  for (const f of (await fs.readdir(outDir)).filter(
    (x) => x.endsWith(".json") && x !== "index.json"
  )) {
    try {
      const doc = JSON.parse(await fs.readFile(path.join(outDir, f), "utf8"));
      items.push({
        id: doc.id,
        status: doc.status,
        completeness: doc.completeness,
        method: doc.method,
        charCount: doc.charCount,
        sourceName: doc.sourceName,
        fetchedAt: doc.fetchedAt,
        cleanedAt: doc.cleanedAt,
      });
    } catch {
      /* skip */
    }
  }
  await fs.writeFile(
    path.join(outDir, "index.json"),
    JSON.stringify({ updatedAt: new Date().toISOString(), count: items.length, items }, null, 2),
    "utf8"
  );
  console.log(`Cleaned ${n} article(s)${failed ? `, skipped ${failed}` : ""}. Index updated.`);
  if (failed && !n) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
