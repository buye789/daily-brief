#!/usr/bin/env node
/**
 * Phase-1 MVP builder:
 * sources.config.json → fetch RSS → data/brief.json + data/report.html
 * Optional DeepSeek one-liner summaries when DEEPSEEK_API_KEY is set.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFiles } from "./lib/load-env.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const dataDir = path.join(root, "data");

loadEnvFiles(root);

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  if (hit) return hit.slice(name.length + 1);
  const idx = args.indexOf(name);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  return fallback;
}

const pkg =
  argValue("--package", null) ||
  process.env.BRIEF_PACKAGE ||
  "tech-ai";

const tz = process.env.REPORT_TZ || "Asia/Shanghai";
const deepseekKey = process.env.DEEPSEEK_API_KEY || "";

function todayLabel() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function stripHtml(html) {
  return String(html || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXml(text) {
  return String(text || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseRss(xml, sourceId, limit = 8) {
  const items = [];
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || xml.match(/<entry[\s\S]*?<\/entry>/gi) || [];
  for (const block of blocks) {
    if (items.length >= limit) break;
    const title =
      decodeXml((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "") ||
      "Untitled";
    let link =
      decodeXml((block.match(/<link[^>]*href=["']([^"']+)["']/i) || [])[1] || "") ||
      decodeXml((block.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || "") ||
      decodeXml((block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i) || [])[1] || "");
    const summary = stripHtml(
      (block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1] ||
        (block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) || [])[1] ||
        (block.match(/<content:encoded[^>]*>([\s\S]*?)<\/content:encoded>/i) || [])[1] ||
        ""
    ).slice(0, 220);
    const pubDate =
      decodeXml((block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || "") ||
      decodeXml((block.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i) || [])[1] || "") ||
      decodeXml((block.match(/<published[^>]*>([\s\S]*?)<\/published>/i) || [])[1] || "");
    if (!title || !link) continue;
    items.push({
      id: `${sourceId}-${items.length + 1}`,
      title,
      url: link,
      summary,
      publishedAt: pubDate,
      sourceId,
    });
  }
  return items;
}

async function fetchSource(source) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(source.url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "DetroitDailyBrief/0.1 (+local-mvp)",
        Accept: "application/rss+xml, application/xml, text/xml, */*",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const articles = parseRss(xml, source.id, 8).map((a) => ({
      ...a,
      sourceName: source.name,
      category: source.category,
      subcategory: source.subcategory,
    }));
    return { ok: true, articles, error: null };
  } catch (err) {
    return { ok: false, articles: [], error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function firstStepsForCategory(category) {
  if (category === "finance") {
    return [
      { id: "f1", label: "提炼三条市场信号", outcome: "产出：信号卡" },
      { id: "f2", label: "对照持仓影响", outcome: "产出：影响清单" },
      { id: "f3", label: "写最小跟进笔记", outcome: "产出：笔记草稿" },
    ];
  }
  if (category === "politics") {
    return [
      { id: "p1", label: "标出关键事件轴", outcome: "产出：时间线" },
      { id: "p2", label: "列出利益方", outcome: "产出：关系表" },
      { id: "p3", label: "写一页简报", outcome: "产出：一页纸" },
    ];
  }
  return [
    { id: "t1", label: "拆解核心概念", outcome: "产出：概念卡" },
    { id: "t2", label: "写最小复现实验", outcome: "产出：五分钟小成果 + 结构化项目案" },
    { id: "t3", label: "对比两个方案", outcome: "产出：对照表" },
  ];
}

function categoryTeaser(category) {
  const map = {
    tech: "要把这条变成可执行的第一步吗？",
    finance: "要不要把市场信号变成行动笔记？",
    politics: "要不要把事件压成一页简报？",
  };
  return map[category] || map.tech;
}

function subcategoryLabel(subcategory) {
  const map = {
    "cn-tech": "中文科技",
    "cn-community": "中文社区",
    "ai-news": "AI 资讯",
    news: "财经资讯",
    world: "国际时政",
  };
  return map[subcategory] || subcategory || "资讯";
}

async function maybeSummarize(headlineCandidates) {
  if (!deepseekKey) {
    return {
      headline: headlineCandidates[0] || "今日科技简报",
      lede: "今日简报已就绪。点开板块，勾选条目，开始你的第一步。",
      usedLlm: false,
    };
  }
  const prompt = `你是日报编辑。根据下列标题，输出严格 JSON（不要 markdown）：
{"headline":"不超过16字中文主标题","lede":"不超过60字中文导语"}
标题：
${headlineCandidates.slice(0, 12).map((t, i) => `${i + 1}. ${t}`).join("\n")}`;

  try {
    const res = await fetch("https://api.deepseek.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${deepseekKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.LLM_MODEL || "deepseek-chat",
        temperature: 0.4,
        messages: [
          { role: "system", content: "只输出 JSON 对象。" },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status}`);
    const json = await res.json();
    const text = json.choices?.[0]?.message?.content || "";
    const m = text.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(m ? m[0] : text);
    return {
      headline: parsed.headline || headlineCandidates[0] || "今日科技简报",
      lede: parsed.lede || "AI 已生成导语。",
      usedLlm: true,
    };
  } catch (err) {
    console.warn("[llm] fallback:", err.message);
    return {
      headline: headlineCandidates[0] || "今日科技简报",
      lede: `抓取完成；DeepSeek 摘要失败（${err.message}），已回退原文标题。`,
      usedLlm: false,
    };
  }
}

function buildSections(articlesBySource, sourceOrder) {
  // One panel per source — keeps feeds visually separated on the homepage.
  const sections = [];
  for (const sourceId of sourceOrder) {
    const articles = articlesBySource[sourceId] || [];
    if (!articles.length) continue;
    const top = articles.slice(0, 5);
    const sample = top[0];
    const title = top[0].title.slice(0, 28);
    const summary = top
      .slice(0, 3)
      .map((a) => a.title)
      .join("；");
    const subLabel = subcategoryLabel(sample.subcategory);
    sections.push({
      id: sourceId,
      tag: `板块 // ${sample.sourceName} · ${subLabel}`,
      title,
      summary: summary.slice(0, 160),
      teaser: categoryTeaser(sample.category),
      options: firstStepsForCategory(sample.category),
      articles: top,
      sourceId,
      sourceName: sample.sourceName,
      category: sample.category,
      subcategory: sample.subcategory,
    });
  }
  return sections;
}

function renderReportHtml(brief) {
  const sectionHtml = brief.sections
    .map((s) => {
      const items = (s.articles || [])
        .map(
          (a) => `<li>
  <a href="${escapeHtml(a.url)}" target="_blank" rel="noreferrer">${escapeHtml(a.title)}</a>
  <div class="meta">${escapeHtml(a.sourceName || a.sourceId)} · ${escapeHtml(a.publishedAt || "")}</div>
  <p>${escapeHtml(a.summary || "")}</p>
</li>`
        )
        .join("\n");
      return `<section class="panel">
  <div class="kicker">${escapeHtml(s.tag)}</div>
  <h2>${escapeHtml(s.title)}</h2>
  <p class="sum">${escapeHtml(s.summary)}</p>
  <ol>${items}</ol>
</section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>DAILY BRIEF // ${escapeHtml(brief.date)}</title>
<style>
  :root{--bg:#0a0a0a;--panel:#121212;--line:#2a2a2a;--fg:#eaeaea;--dim:#8a8a8a;--cyan:#5ec8ff;--mono:ui-monospace,Consolas,monospace}
  body{margin:0;background:var(--bg);color:var(--fg);font:13px/1.55 var(--mono);letter-spacing:.04em}
  .wrap{max-width:920px;margin:0 auto;padding:2rem 1.2rem 3rem}
  .kicker{color:var(--cyan);font-size:11px;margin-bottom:.5rem;text-transform:uppercase}
  h1{font-size:clamp(1.8rem,5vw,3rem);letter-spacing:.08em;text-transform:uppercase;margin:.2rem 0 1rem}
  .lede{color:var(--dim);max-width:42rem}
  .panel{border:1px solid var(--line);background:var(--panel);padding:1rem 1.1rem;margin:1rem 0}
  h2{margin:.2rem 0 .6rem;font-size:1.1rem}
  .sum{color:var(--dim)}
  ol{padding-left:1.2rem}
  li{margin:.8rem 0}
  a{color:var(--cyan);text-decoration:none}
  a:hover{text-decoration:underline}
  .meta{color:var(--dim);font-size:11px;margin:.25rem 0}
  footer{margin-top:2rem;color:var(--dim);font-size:11px;border-top:1px solid var(--line);padding-top:.8rem}
</style>
</head>
<body>
  <div class="wrap">
    <div class="kicker">[ REPORT ] ${escapeHtml(brief.date)} · package=${escapeHtml(brief.package)}</div>
    <h1>${escapeHtml(brief.headline)}</h1>
    <p class="lede">${escapeHtml(brief.lede)}</p>
    ${sectionHtml}
    <footer>Generated by detroit-daily-demo · llm=${brief.meta.usedLlm ? "deepseek" : "none"} · sources ok ${brief.meta.okSources}/${brief.meta.totalSources}</footer>
  </div>
</body>
</html>`;
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function main() {
  const sourcesPath = path.join(root, "sources.config.json");
  const all = JSON.parse(fs.readFileSync(sourcesPath, "utf8"));
  const selected = all.filter((s) => {
    if (s.enabled === false) return false;
    if (pkg === "all") return true;
    return (s.package || "tech-ai") === pkg || (pkg === "tech-ai" && s.category === "tech");
  });

  console.log(`[build] package=${pkg} sources=${selected.length}`);
  const articlesBySource = {};
  const sourceOrder = [];
  const fetchLog = [];
  let okSources = 0;

  for (const source of selected) {
    process.stdout.write(`  - ${source.id} ... `);
    const result = await fetchSource(source);
    if (result.ok && result.articles.length) {
      okSources += 1;
      console.log(`ok (${result.articles.length})`);
      const seen = new Set();
      articlesBySource[source.id] = result.articles.filter((a) => {
        if (seen.has(a.url)) return false;
        seen.add(a.url);
        return true;
      });
      sourceOrder.push(source.id);
    } else {
      console.log(`fail (${result.error || "0 items"})`);
    }
    fetchLog.push({
      id: source.id,
      name: source.name,
      ok: result.ok && result.articles.length > 0,
      count: result.articles.length,
      error: result.error,
    });
  }

  const sections = buildSections(articlesBySource, sourceOrder);
  const titles = sections.flatMap((s) => (s.articles || []).map((a) => a.title));
  const editorial = await maybeSummarize(titles);
  const date = todayLabel();

  const brief = {
    date,
    package: pkg,
    headline: editorial.headline,
    lede: editorial.lede,
    sections,
    meta: {
      generatedAt: new Date().toISOString(),
      timezone: tz,
      usedLlm: editorial.usedLlm,
      okSources,
      totalSources: selected.length,
      fetchLog,
    },
  };

  fs.mkdirSync(dataDir, { recursive: true });
  const jsonPath = path.join(dataDir, "brief.json");
  const reportPath = path.join(dataDir, "report.html");
  fs.writeFileSync(jsonPath, JSON.stringify(brief, null, 2), "utf8");
  fs.writeFileSync(reportPath, renderReportHtml(brief), "utf8");

  // convenience copies for dated archive
  const dayDir = path.join(dataDir, date);
  fs.mkdirSync(dayDir, { recursive: true });
  fs.writeFileSync(path.join(dayDir, "brief.json"), JSON.stringify(brief, null, 2), "utf8");
  fs.writeFileSync(path.join(dayDir, "report.html"), renderReportHtml(brief), "utf8");

  console.log(`[build] wrote ${path.relative(root, jsonPath)}`);
  console.log(`[build] wrote ${path.relative(root, reportPath)}`);
  console.log(`[build] sections=${sections.length} llm=${editorial.usedLlm}`);
  if (!sections.length) {
    console.warn("[build] WARNING: no articles fetched. Frontend will use fallback demo data.");
    process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
