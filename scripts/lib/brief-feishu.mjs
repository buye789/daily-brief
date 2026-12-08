/**
 * Convert data/brief.json → Feishu docx children blocks + markdown preview.
 */

function clip(s, n = 280) {
  const t = String(s || "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length <= n) return t;
  return `${t.slice(0, n)}…`;
}

function textBlock(content) {
  return {
    block_type: 2,
    text: {
      elements: [{ text_run: { content: content || " " } }],
    },
  };
}

function headingBlock(level, content) {
  // 3=h1, 4=h2, 5=h3
  const block_type = level === 1 ? 3 : level === 2 ? 4 : 5;
  const key = level === 1 ? "heading1" : level === 2 ? "heading2" : "heading3";
  return {
    block_type,
    [key]: {
      elements: [{ text_run: { content: content || " " } }],
    },
  };
}

function linkLine(title, url) {
  const label = clip(title, 80) || "链接";
  if (!url) return textBlock(`· ${label}`);
  return {
    block_type: 2,
    text: {
      elements: [
        { text_run: { content: "· " } },
        {
          text_run: {
            content: label,
            text_element_style: { link: { url } },
          },
        },
      ],
    },
  };
}

export function briefToMarkdown(brief) {
  const lines = [];
  lines.push(`# DAILY BRIEF · ${brief.date || ""}`);
  lines.push("");
  if (brief.headline) lines.push(`**${brief.headline}**`);
  if (brief.lede) lines.push("");
  if (brief.lede) lines.push(brief.lede);
  lines.push("");
  for (const s of brief.sections || []) {
    lines.push(`## ${s.tag || s.title || s.id}`);
    if (s.summary) lines.push("");
    if (s.summary) lines.push(s.summary);
    lines.push("");
    for (const a of s.articles || []) {
      lines.push(`- [${a.title}](${a.url || "#"})`);
      if (a.summary) lines.push(`  - ${clip(a.summary, 160)}`);
    }
    lines.push("");
  }
  lines.push("---");
  lines.push(`生成自 detroit-daily-demo · package=${brief.package || ""}`);
  return lines.join("\n");
}

/** Feishu docx children (max ~50 per request — caller should batch). */
export function briefToFeishuBlocks(brief) {
  const blocks = [];
  blocks.push(headingBlock(1, `DAILY BRIEF · ${brief.date || ""}`));
  if (brief.headline) blocks.push(textBlock(clip(brief.headline, 200)));
  if (brief.lede) blocks.push(textBlock(clip(brief.lede, 500)));

  for (const s of brief.sections || []) {
    blocks.push(headingBlock(2, clip(s.tag || s.title || s.id, 80)));
    if (s.summary) blocks.push(textBlock(clip(s.summary, 400)));
    const arts = s.articles || [];
    for (const a of arts.slice(0, 12)) {
      blocks.push(linkLine(a.title, a.url));
      if (a.summary) blocks.push(textBlock(`  ${clip(a.summary, 140)}`));
    }
    if (arts.length > 12) {
      blocks.push(textBlock(`（本板块另有 ${arts.length - 12} 条未展开）`));
    }
  }

  blocks.push(textBlock(`——`));
  blocks.push(
    textBlock(
      `detroit-daily-demo 自动推送 · package=${brief.package || "—"} · ${new Date().toISOString()}`
    )
  );
  return blocks;
}
