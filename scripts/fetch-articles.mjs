/**
 * Universal article body extractor → data/articles/{id}.json
 *
 * Cascade:
 * 1) Local HTML + Mozilla Readability (free)
 * 2) Cloud scrape: Firecrawl ↔ XCrawl (one quota-exhausted → auto switch)
 * 3) Optional Jina (--jina)
 * 4) RSS summary → reader paste fallback
 *
 * Env: FIRECRAWL_API_KEY, XCRAWL_API_KEY, EXTRACT_CLOUD_ORDER=firecrawl,xcrawl
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
import { applyCleanToDoc } from "./lib/clean-article.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const briefPath = path.join(root, "data", "brief.json");
const outDir = path.join(root, "data", "articles");

const args = process.argv.slice(2);
const useJina = args.includes("--jina");
const forceCloud = args.includes("--force-cloud");
const missingOnly = args.includes("--missing");
const onlyIds = new Set(args.filter((a) => !a.startsWith("-")));
const limitFlag = args.find((a) => a.startsWith("--limit="));
const limit = limitFlag ? Number(limitFlag.split("=")[1]) : onlyIds.size ? Infinity : 4;

const cloudDisabled = {
  firecrawl: null, // string reason when disabled for this run
  xcrawl: null,
};

async function loadEnvFile() {
  // Per-user secrets only — never commit real keys. Prefer .env.local, then .env.
  for (const name of [".env.local", ".env"]) {
    try {
      const text = await fs.readFile(path.join(root, name), "utf8");
      for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith("#")) continue;
        const i = line.indexOf("=");
        if (i <= 0) continue;
        const key = line.slice(0, i).trim();
        let val = line.slice(i + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (process.env[key] === undefined) process.env[key] = val;
      }
    } catch {
      /* file optional */
    }
  }
}

function cloudOrder() {
  const raw = process.env.EXTRACT_CLOUD_ORDER || "firecrawl,xcrawl";
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s === "firecrawl" || s === "xcrawl");
}

function isQuotaError(status, bodyText = "") {
  // Never treat HTTP 2xx success bodies as quota (they often mention "credits used").
  if (status >= 200 && status < 300) return false;
  if (status === 402 || status === 429) return true;
  const t = String(bodyText || "").toLowerCase();
  return /payment required|insufficient credits|quota exceeded|out of credits|no credits|积分不足|额度不足|余额不足/.test(
    t
  );
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Block obvious SSRF targets (loopback / RFC1918 / link-local / metadata). */
function assertPublicHttpUrl(raw, { allowRedirectHost } = {}) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`invalid url: ${raw}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`blocked protocol ${u.protocol}`);
  }
  const host = (u.hostname || "").toLowerCase();
  if (!host) throw new Error("empty host");
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata.google.internal"
  ) {
    throw new Error(`blocked host ${host}`);
  }
  // IPv4 literal private / link-local / CGNAT
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const a = m.slice(1).map(Number);
    if (a.some((n) => n > 255)) throw new Error(`blocked host ${host}`);
    const [o1, o2] = a;
    const privateNet =
      o1 === 10 ||
      o1 === 127 ||
      o1 === 0 ||
      (o1 === 172 && o2 >= 16 && o2 <= 31) ||
      (o1 === 192 && o2 === 168) ||
      (o1 === 169 && o2 === 254) ||
      (o1 === 100 && o2 >= 64 && o2 <= 127);
    if (privateNet) throw new Error(`blocked private IP ${host}`);
  }
  if (allowRedirectHost && host !== allowRedirectHost.toLowerCase()) {
    // caller may re-check after redirect
  }
  return u.href;
}

async function fetchHtml(url) {
  const safe = assertPublicHttpUrl(url);
  const res = await fetch(safe, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    },
    signal: AbortSignal.timeout(25000),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`html HTTP ${res.status}`);
  // Reject if final URL landed on a private host after redirects.
  if (res.url) assertPublicHttpUrl(res.url);
  return res.text();
}

function htmlToMarkdownish(html) {
  if (!html) return "";
  const { document } = parseHTML(`<div id="root">${html}</div>`);
  const rootEl = document.getElementById("root");
  const blocks = [];
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 3) {
      const t = node.textContent.replace(/\s+/g, " ");
      if (t.trim()) blocks.push({ type: "text", t });
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (["script", "style", "noscript", "svg"].includes(tag)) return;
    if (/^h[1-3]$/.test(tag)) {
      blocks.push({ type: "h", level: Number(tag[1]), t: node.textContent.trim() });
      return;
    }
    if (tag === "p" || tag === "li" || tag === "blockquote") {
      const t = node.textContent.replace(/\s+/g, " ").trim();
      if (t) blocks.push({ type: "p", t });
      return;
    }
    if (tag === "pre" || tag === "code") {
      const t = node.textContent.trim();
      if (t) blocks.push({ type: "code", t });
      return;
    }
    for (const child of node.childNodes || []) walk(child);
  };
  walk(rootEl);
  const out = [];
  for (const b of blocks) {
    if (b.type === "h") out.push(`${"#".repeat(b.level)} ${b.t}`, "");
    else if (b.type === "code") out.push("```", b.t, "```", "");
    else if (b.type === "p") out.push(b.t, "");
    else if (b.type === "text" && !out.length) out.push(b.t, "");
  }
  return out.join("\n").trim();
}

function extractWithReadability(url, html) {
  const { document } = parseHTML(html);
  // linkedom document needs location-ish for some sites; set title base
  const reader = new Readability(document, { charThreshold: 120 });
  const article = reader.parse();
  if (!article) throw new Error("readability null");
  const md = htmlToMarkdownish(article.content || "");
  if (md.length < 80 && (article.textContent || "").length > 80) {
    return { title: article.title, markdown: (article.textContent || "").trim() };
  }
  if (md.length < 80) throw new Error("readability too short");
  return { title: article.title, markdown: md };
}

/** Dig JSON-LD / Nuxt payloads when Readability under-extracts (e.g. some SPA shells). */
function extractFromEmbeddedJson(html) {
  const chunks = [];
  const ld = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ld) {
    try {
      const data = JSON.parse(m[1]);
      const list = Array.isArray(data) ? data : [data];
      for (const item of list) {
        const body = item.articleBody || item.text || item.description;
        if (typeof body === "string" && body.length > 120) chunks.push(body);
      }
    } catch {
      /* ignore */
    }
  }
  // juejin / nuxt sometimes inlines content
  const nuxt = html.match(/articleBody["']\s*:\s*["']([\s\S]*?)["']/);
  if (nuxt?.[1] && nuxt[1].length > 120) {
    chunks.push(nuxt[1].replace(/\\n/g, "\n").replace(/\\"/g, '"'));
  }
  const best = chunks.sort((a, b) => b.length - a.length)[0];
  if (!best) throw new Error("no embedded body");
  return best.trim();
}

async function fetchJina(url) {
  assertPublicHttpUrl(url);
  const endpoint = `https://r.jina.ai/${url}`;
  const res = await fetch(endpoint, {
    headers: {
      Accept: "text/markdown",
      "User-Agent": "detroit-daily-demo/0.1",
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`jina HTTP ${res.status}`);
  const text = await res.text();
  if (!text || text.trim().length < 80) throw new Error("jina empty/short");
  return text
    .replace(/^Title:.*$/im, "")
    .replace(/^URL Source:.*$/im, "")
    .replace(/^Published Time:.*$/im, "")
    .replace(/^Markdown Content:.*$/im, "")
    .trim();
}

function scoreCompleteness(markdown, summary) {
  const len = markdown?.length || 0;
  const sumLen = summary?.length || 0;
  // Short posts (e.g. Solidot) can still be complete relative to source.
  if (len >= 180 && sumLen && len >= Math.min(sumLen, 400) * 0.9) {
    return { status: "ok", label: len >= 800 ? "GOOD" : "COMPLETE" };
  }
  if (len >= 2500) return { status: "ok", label: "FULL-ISH" };
  if (len >= 800) return { status: "ok", label: "GOOD" };
  if (len > sumLen + 100 && len >= 300) return { status: "partial", label: "PARTIAL" };
  if (len > 0) return { status: "partial", label: "THIN" };
  return { status: "failed", label: "FAILED" };
}

async function fetchFirecrawl(url) {
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) throw new Error("FIRECRAWL_API_KEY missing");
  if (cloudDisabled.firecrawl) throw new Error(`firecrawl disabled: ${cloudDisabled.firecrawl}`);

  const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({ url, formats: ["markdown"] }),
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  if (isQuotaError(res.status, text)) {
    cloudDisabled.firecrawl = `quota/HTTP ${res.status}`;
    throw new Error(`firecrawl quota: HTTP ${res.status}`);
  }
  if (!res.ok) throw new Error(`firecrawl HTTP ${res.status}: ${text.slice(0, 180)}`);

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("firecrawl non-JSON response");
  }
  if (json?.success === false) {
    const msg = json?.error || json?.message || "success=false";
    if (isQuotaError(res.status, String(msg)) || isQuotaError(402, String(msg))) {
      cloudDisabled.firecrawl = String(msg);
    }
    throw new Error(`firecrawl: ${msg}`);
  }
  const md =
    json?.data?.markdown ||
    json?.markdown ||
    json?.data?.content ||
    "";
  if (!md || String(md).trim().length < 80) {
    throw new Error(`firecrawl empty/short (keys=${Object.keys(json?.data || json || {}).join(",")})`);
  }
  const title = json?.data?.metadata?.title || json?.data?.title;
  return { markdown: String(md).trim(), method: "firecrawl", title };
}

async function fetchXcrawl(url) {
  const key = process.env.XCRAWL_API_KEY;
  if (!key) throw new Error("XCRAWL_API_KEY missing");
  if (cloudDisabled.xcrawl) throw new Error(`xcrawl disabled: ${cloudDisabled.xcrawl}`);

  const res = await fetch("https://run.xcrawl.com/v1/scrape", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      url,
      mode: "sync",
      request: {
        only_main_content: true,
        locale: "zh-CN,zh;q=0.9,en;q=0.8",
        device: "desktop",
      },
      js_render: { enabled: true, wait_until: "load" },
      output: { formats: ["markdown"] },
    }),
    signal: AbortSignal.timeout(90000),
  });
  const text = await res.text();
  if (isQuotaError(res.status, text)) {
    cloudDisabled.xcrawl = `quota/HTTP ${res.status}`;
    throw new Error(`xcrawl quota: HTTP ${res.status}`);
  }
  if (!res.ok) throw new Error(`xcrawl HTTP ${res.status}: ${text.slice(0, 180)}`);

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("xcrawl non-JSON response");
  }
  if (json.status && json.status !== "completed") {
    const msg = json?.error || json?.message || json.status;
    if (isQuotaError(0, String(msg))) {
      cloudDisabled.xcrawl = String(msg);
    }
    throw new Error(`xcrawl status=${json.status}: ${msg}`);
  }
  const md = json?.data?.markdown || "";
  if (!md || String(md).trim().length < 80) throw new Error("xcrawl empty/short");
  const title = json?.data?.metadata?.title;
  return { markdown: String(md).trim(), method: "xcrawl", title };
}

async function extractViaCloud(url) {
  const errors = [];
  const order = cloudOrder();
  for (const name of order) {
    if (cloudDisabled[name]) {
      errors.push(`${name}: skipped (${cloudDisabled[name]})`);
      continue;
    }
    const hasKey =
      name === "firecrawl" ? process.env.FIRECRAWL_API_KEY : process.env.XCRAWL_API_KEY;
    if (!hasKey) {
      errors.push(`${name}: no API key`);
      continue;
    }
    try {
      if (name === "firecrawl") return await fetchFirecrawl(url);
      return await fetchXcrawl(url);
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
      // quota already marked inside fetch*; continue to sibling
    }
  }
  throw new Error(errors.join(" | ") || "no cloud providers available");
}

async function extractArticle(url) {
  assertPublicHttpUrl(url);
  const errors = [];
  let local = null;

  if (!forceCloud) {
    try {
      const html = await fetchHtml(url);
      try {
        local = {
          ...extractWithReadability(url, html),
          method: "readability",
        };
      } catch (e) {
        errors.push(`readability: ${e.message}`);
        try {
          local = {
            markdown: extractFromEmbeddedJson(html),
            method: "embedded-json",
          };
        } catch (e2) {
          errors.push(`embedded: ${e2.message}`);
        }
      }
    } catch (e) {
      errors.push(`html: ${e.message}`);
    }

    if (local?.markdown) {
      const score = scoreCompleteness(local.markdown, "");
      // Save cloud credits when local extract is already solid.
      if (score.status === "ok" && local.markdown.length >= 600) {
        return local;
      }
    }
  }

  try {
    return await extractViaCloud(url);
  } catch (e) {
    errors.push(`cloud: ${e.message}`);
  }

  if (local?.markdown && local.markdown.length >= 80) {
    return { ...local, warning: errors.join(" | ") };
  }

  if (useJina) {
    try {
      const md = await fetchJina(url);
      return { markdown: md, method: "jina" };
    } catch (e) {
      errors.push(`jina: ${e.message}`);
    }
  }

  throw new Error(errors.join(" | ") || "all extractors failed");
}

async function main() {
  await loadEnvFile();
  const brief = JSON.parse(await fs.readFile(briefPath, "utf8"));
  const articles = (brief.sections || []).flatMap((s) =>
    (s.articles || []).map((a) => ({
      ...a,
      sectionId: s.id,
      sourceName: a.sourceName || s.sourceName,
    }))
  );

  let targets = onlyIds.size ? articles.filter((a) => onlyIds.has(a.id)) : articles;

  if (missingOnly) {
    const kept = [];
    for (const a of targets) {
      const fp = path.join(outDir, `${a.id}.json`);
      try {
        const prev = JSON.parse(await fs.readFile(fp, "utf8"));
        const ok =
          prev.status === "ok" &&
          (prev.charCount || 0) >= 300 &&
          prev.method &&
          prev.method !== "rss-summary" &&
          prev.method !== "none";
        if (!ok) kept.push(a);
      } catch {
        kept.push(a);
      }
    }
    targets = kept;
  }

  targets = targets.slice(0, Number.isFinite(limit) ? limit : targets.length);

  if (!targets.length) {
    console.log(
      missingOnly
        ? "Nothing missing — all requested articles already have usable extracts."
        : "No articles to fetch. Pass ids or ensure data/brief.json has items."
    );
    process.exit(0);
  }

  await fs.mkdir(outDir, { recursive: true });
  const order = cloudOrder().join("→");
  console.log(
    `Fetching ${targets.length} article(s) → data/articles/ (cloud=${order}, forceCloud=${forceCloud}, missingOnly=${missingOnly}, jina=${useJina})`
  );
  console.log(
    `keys: firecrawl=${process.env.FIRECRAWL_API_KEY ? "yes" : "no"} xcrawl=${
      process.env.XCRAWL_API_KEY ? "yes" : "no"
    }`
  );

  let okCount = 0;
  let partialCount = 0;
  let failedCount = 0;

  for (const a of targets) {
    const outFile = path.join(outDir, `${a.id}.json`);
    process.stdout.write(`· ${a.id} … `);
    let markdown = "";
    let method = "none";
    let warning = "";
    let title = a.title;

    try {
      const got = await extractArticle(a.url);
      markdown = got.markdown;
      method = got.method;
      if (got.title) title = got.title;
      if (got.warning) warning = got.warning;
    } catch (err) {
      warning = err.message;
      markdown = a.summary || "";
      method = markdown ? "rss-summary" : "none";
    }

    const score = scoreCompleteness(markdown, a.summary);
    const payload = applyCleanToDoc({
      id: a.id,
      url: a.url,
      title,
      sourceId: a.sourceId || a.sectionId,
      sourceName: a.sourceName || a.sourceId,
      sectionId: a.sectionId,
      summary: a.summary || "",
      markdown,
      method,
      status: score.status,
      completeness: score.label,
      charCount: markdown.length,
      warning,
      fetchedAt: new Date().toISOString(),
    });
    // Re-score on cleaned body so chrome-heavy Firecrawl dumps aren't marked FULL.
    const cleanScore = scoreCompleteness(payload.markdown, a.summary);
    payload.status = cleanScore.status;
    payload.completeness = cleanScore.label;
    payload.charCount = payload.markdown.length;

    if (cleanScore.status === "ok") okCount += 1;
    else if (cleanScore.status === "partial") partialCount += 1;
    else failedCount += 1;

    await fs.writeFile(outFile, JSON.stringify(payload, null, 2), "utf8");
    const noise = payload.structured?.removedNoise
      ? `, cleaned ${payload.structured.rawCharCount}→${payload.structured.cleanCharCount}`
      : "";
    console.log(`${cleanScore.label} via ${method} (${payload.markdown.length} chars${noise})`);
    await sleep(400);
  }

  await writeArticlesIndex();

  if (cloudDisabled.firecrawl || cloudDisabled.xcrawl) {
    console.log(
      `Cloud skip state: firecrawl=${cloudDisabled.firecrawl || "ok"} xcrawl=${
        cloudDisabled.xcrawl || "ok"
      }`
    );
  }
  console.log(
    `Done. ok=${okCount} partial=${partialCount} failed=${failedCount}. Open reader.html?id=<article-id>`
  );
  if (okCount === 0) {
    console.error(
      "No usable extracts (status=ok). Reader will fall back to RSS/paste. Fix keys/network or re-run with --jina."
    );
    process.exitCode = 1;
  }
}

async function writeArticlesIndex() {
  let files = [];
  try {
    files = (await fs.readdir(outDir)).filter((f) => f.endsWith(".json") && f !== "index.json");
  } catch {
    files = [];
  }
  const items = [];
  for (const f of files) {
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
      });
    } catch {
      /* skip bad file */
    }
  }
  const index = {
    updatedAt: new Date().toISOString(),
    count: items.length,
    items,
  };
  await fs.writeFile(path.join(outDir, "index.json"), JSON.stringify(index, null, 2), "utf8");
  console.log(`Wrote data/articles/index.json (${items.length} items)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
