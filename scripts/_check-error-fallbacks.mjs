/**
 * Static self-check: error-fallback contracts must stay present.
 * Run: node scripts/_check-error-fallbacks.mjs
 */
import fs from "node:fs";

const checks = [
  ["app.js link status helper", "app.js", /function updateLinkStatus/],
  ["app.js KG poll fail limit", "app.js", /KG_POLL_FAIL_LIMIT/],
  ["app.js bridgeDown probe", "app.js", /state\.bridgeDown/],
  ["kg-bridge empty corpus guard", "scripts/kg-bridge.mjs", /corpusHasConcepts/],
  ["kg-bridge stream error", "scripts/kg-bridge.mjs", /stream\.on\("error"/],
  ["kg-bridge EADDRINUSE", "scripts/kg-bridge.mjs", /EADDRINUSE/],
  ["fetch-articles exit on zero ok", "scripts/fetch-articles.mjs", /okCount === 0/],
  ["exportKgCorpus ok requires ledger", "evidence-store.js", /ok:\s*ledger\.length\s*>\s*0/],
  ["build-brief loadEnvFiles", "scripts/build-brief.mjs", /loadEnvFiles/],
  ["feishu brief JSON guard", "scripts/push-feishu-brief.mjs", /invalid brief JSON/],
  ["kg-watch status error write", "scripts/kg-watch.mjs", /巩固进程异常退出/],
  ["ensure-kg-viz CDN fallback", "scripts/ensure-kg-viz.mjs", /typeof vis === "undefined"/],
  ["clean-articles per-file catch", "scripts/clean-articles.mjs", /SKIP \$\{err\.message/],
  ["index link-status el", "index.html", /id="link-status"/],
];

let failed = 0;
for (const [name, file, re] of checks) {
  const body = fs.readFileSync(file, "utf8");
  const ok = re.test(body);
  console.log(ok ? "OK  " : "MISS", name);
  if (!ok) failed += 1;
}
process.exit(failed ? 1 : 0);
