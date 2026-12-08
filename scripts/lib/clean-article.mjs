/**
 * Clean scraped markdown into structured article fields.
 * Source-aware heuristics (Solidot chrome, tag icons, bylines) + generic noise trim.
 */

const SOLIDOT_CHROME = [
  /^\[奇客Solidot[^\]]*\]\([^)]*\)\s*$/i,
  /^-\s*至顶科技[：:]?\s*$/,
  /^-\s*\[(?:至顶网|科技行者|Solidot)\]/i,
  /^\[登录\]|^\[注册\]/,
  /^-\s*文章\s*$/,
  /^\[往日文章\]|^\[往日投票\]/,
  /^-\s*皮肤\s*$/,
  /^\[(?:蓝色|橙色|绿色|浅绿色)\]/,
  /^##\s*关注我们/,
  /^-\s*\[(?:rss|喜马拉雅)\]/i,
  /solidot新版网站常见问题/,
  /^##\s*消息\s*$/,
  /^\*\*本文已被查看/,
  /^\[回复\]\(https?:\/\/www\.solidot\.org\/comments/i,
];

const DECORATIVE_IMG =
  /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/g;

function isDecorativeImageUrl(url, alt = "") {
  const u = url.toLowerCase();
  if (/icon\.solidot\.org/i.test(u)) return true;
  if (/\/topics\//i.test(u) && /solidot/i.test(u)) return true;
  if (/solidot\.org\/search\?tid=/i.test(u)) return true;
  if (!alt.trim() && /\.(png|gif|jpg|jpeg|svg|webp)(\?|$)/i.test(u)) {
    // bare icons often empty-alt; keep large content images later via size heuristics if needed
    if (/avatar|icon|emoji|badge|sprite|logo/i.test(u)) return true;
  }
  return false;
}

function stripTitlePrefix(title = "") {
  return String(title)
    .replace(/^奇客Solidot\s*\|\s*/i, "")
    .replace(/^Solidot\s*\|\s*/i, "")
    .replace(/^TLDR AI\s+/i, "")
    .trim();
}

function extractTagFromLinkedImage(line) {
  // [![科学](icon...)](https://www.solidot.org/search?tid=19 "科学")
  const tags = [];
  const re =
    /\[!\[[^\]]*\]\([^)]+\)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)/g;
  let m;
  while ((m = re.exec(line))) {
    const label = (m[2] || "").trim();
    if (label) tags.push(label);
    else if (/search\?tid=/i.test(m[1])) {
      /* skip unlabeled topic chips */
    }
  }
  return tags;
}

function parseSolidotByline(line) {
  // [Edwards](url) (42866)发表于 2026年12月03日 21时25分 星期四
  const plain = line.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();
  const m =
    /^(.+?)\s*\((\d+)\)\s*发表于\s*(.+)$/.exec(plain) ||
    /^(.+?)\s*发表于\s*(.+)$/.exec(plain);
  if (!m) return null;
  if (m.length === 4) {
    return { author: m[1].trim(), authorId: m[2], publishedAt: m[3].trim(), raw: plain };
  }
  return { author: m[1].trim(), publishedAt: m[2].trim(), raw: plain };
}

function isChromeLine(line, { sourceId } = {}) {
  const t = line.trim();
  if (!t) return false;
  if (sourceId === "solidot" || /solidot\.org/i.test(t)) {
    if (SOLIDOT_CHROME.some((re) => re.test(t))) return true;
    if (/^-\s*\[/.test(t) && /zhiding\.cn|techwalker\.com|solidot\.org/i.test(t)) return true;
    if (/^\[(?:蓝色|橙色|绿色|浅绿色|往日)/.test(t)) return true;
  }
  return false;
}

function isRelatedStoryLine(line, title) {
  const t = line.trim();
  // Solidot prev/next story links at bottom
  if (/^\[.+\]\(https?:\/\/www\.solidot\.org\/story\?sid=\d+\)\s*$/i.test(t)) {
    const linkText = t.match(/^\[([^\]]+)\]/)?.[1] || "";
    if (title && linkText && linkText.includes(stripTitlePrefix(title))) return false;
    return true;
  }
  return false;
}

function collectBareUrls(lines) {
  const urls = [];
  const kept = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^https?:\/\/\S+$/i.test(t)) {
      urls.push(t);
      continue;
    }
    kept.push(line);
  }
  return { urls, lines: kept };
}

/**
 * @param {object} input
 * @param {string} input.markdown
 * @param {string} [input.title]
 * @param {string} [input.summary]
 * @param {string} [input.sourceId]
 * @param {string} [input.url]
 */
export function cleanArticle(input = {}) {
  const rawMarkdown = String(input.markdown || "");
  const sourceId = input.sourceId || "";
  let title = stripTitlePrefix(input.title || "");
  const summary = String(input.summary || "").trim();

  let text = rawMarkdown.replace(/\r\n/g, "\n");

  // Pull topic tags before stripping images
  const tags = [];
  for (const line of text.split("\n")) {
    for (const tag of extractTagFromLinkedImage(line)) {
      if (!tags.includes(tag)) tags.push(tag);
    }
  }

  // Convert topic chip image-links into plain tag text removal
  text = text.replace(
    /\[!\[[^\]]*\]\([^)]+\)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)/g,
    () => ""
  );

  // Drop decorative images
  text = text.replace(DECORATIVE_IMG, (full, alt, url) =>
    isDecorativeImageUrl(url, alt) ? "" : full
  );

  // Tip lines like **来自智能侵略**
  text = text.replace(/^\*\*来自.+\*\*\s*$/gm, "");

  const linesIn = text.split("\n");
  let byline = null;
  const bodyLines = [];
  let seenTitleHeading = false;
  const headlineCandidate = title;

  for (let i = 0; i < linesIn.length; i++) {
    const line = linesIn[i];
    const trimmed = line.trim();

    if (isChromeLine(trimmed, { sourceId })) continue;

    // Solidot author byline
    if (!byline && /发表于/.test(trimmed) && trimmed.length < 120) {
      byline = parseSolidotByline(trimmed);
      if (byline) continue;
    }

    // Duplicate H2 title after chrome
    const h = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (h) {
      const heading = stripTitlePrefix(h[2]);
      if (!seenTitleHeading && headlineCandidate && heading === headlineCandidate) {
        seenTitleHeading = true;
        if (!title) title = heading;
        continue; // keep title in structured.headline, not again in body
      }
      if (!title && h[1].length <= 2) title = heading;
    }

    if (isRelatedStoryLine(trimmed, title)) continue;

    bodyLines.push(line);
  }

  // Trim leading/trailing blank / bullet-only chrome leftovers
  while (bodyLines.length && !bodyLines[0].trim()) bodyLines.shift();
  while (bodyLines.length && !bodyLines[bodyLines.length - 1].trim()) bodyLines.pop();

  // Drop leading orphan list crumbs (- only)
  while (bodyLines.length && /^-\s*$/.test(bodyLines[0].trim())) bodyLines.shift();

  const { urls: sourceLinks, lines: withoutBareUrls } = collectBareUrls(bodyLines);

  // Collapse 3+ newlines → 2
  let body = withoutBareUrls
    .join("\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // If body still starts with site chrome paragraph (failed detection), cut to summary overlap
  if (sourceId === "solidot" && summary && body.length > summary.length * 2) {
    const idx = body.indexOf(summary.slice(0, Math.min(40, summary.length)));
    if (idx > 80) {
      body = body.slice(idx).trim();
    }
  }

  // Prefer summary if cleaned body somehow emptied
  if (!body && summary) body = summary;

  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const cleanedMarkdown = body;
  const removedNoise = cleanedMarkdown.length + 40 < rawMarkdown.length;

  return {
    title: title || stripTitlePrefix(input.title || "") || "未命名",
    markdown: cleanedMarkdown,
    rawMarkdown: removedNoise ? rawMarkdown : undefined,
    structured: {
      headline: title || stripTitlePrefix(input.title || ""),
      byline: byline
        ? [byline.author, byline.publishedAt].filter(Boolean).join(" · ")
        : "",
      author: byline?.author || "",
      publishedAt: byline?.publishedAt || "",
      tags,
      lede: paragraphs[0] || summary || "",
      body: cleanedMarkdown,
      paragraphs,
      sourceLinks,
      removedNoise,
      rawCharCount: rawMarkdown.length,
      cleanCharCount: cleanedMarkdown.length,
    },
  };
}

export function applyCleanToDoc(doc) {
  const cleaned = cleanArticle({
    markdown: doc.markdown || doc.structured?.body || "",
    title: doc.title,
    summary: doc.summary,
    sourceId: doc.sourceId || doc.sectionId,
    url: doc.url,
  });
  const scoreLen = cleaned.markdown.length;
  return {
    ...doc,
    title: cleaned.title,
    markdown: cleaned.markdown,
    ...(cleaned.rawMarkdown ? { rawMarkdown: cleaned.rawMarkdown } : {}),
    structured: cleaned.structured,
    charCount: scoreLen,
    cleanedAt: new Date().toISOString(),
  };
}
