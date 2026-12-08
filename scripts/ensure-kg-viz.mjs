/**
 * Rebuild wiki-map.md + graph.html from data/kg-corpus/graph-seed.json (no Downloads needed).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const corpusDir = path.join(root, "data", "kg-corpus");
const seedPath = path.join(corpusDir, "graph-seed.json");

if (!fs.existsSync(seedPath)) {
  console.error("missing", seedPath);
  process.exit(1);
}

let seed;
try {
  seed = JSON.parse(fs.readFileSync(seedPath, "utf8"));
} catch (err) {
  console.error("invalid graph-seed.json:", err.message);
  process.exit(1);
}
if (!seed || typeof seed !== "object") {
  console.error("graph-seed.json is empty or not an object");
  process.exit(1);
}
const evidByClip = new Map();
for (const e of seed.evidence || []) {
  if (e?.clipId) evidByClip.set(e.clipId, e);
}

function escMermaid(s) {
  return String(s || "")
    .replace(/[[\]()]/g, " ")
    .replace(/"/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 28);
}

const mermaid = ["```mermaid", "graph LR"];
for (const node of seed.nodes || []) {
  const nid = `C_${String(node.id).replace(/[^a-zA-Z0-9]/g, "_")}`;
  mermaid.push(`  ${nid}["${escMermaid(node.label)}"]`);
  for (const clipId of node.evidenceIds || []) {
    const ev = evidByClip.get(clipId);
    const eid = `E_${String(clipId).replace(/[^a-zA-Z0-9]/g, "_")}`;
    mermaid.push(`  ${eid}["${escMermaid(ev?.articleTitle || ev?.text || clipId)}"]`);
    mermaid.push(`  ${nid} -->|has_evidence| ${eid}`);
  }
}
mermaid.push("```");

const conceptDir = path.join(corpusDir, "concepts");
const conceptFiles = fs.existsSync(conceptDir)
  ? fs.readdirSync(conceptDir).filter((f) => f.endsWith(".md"))
  : [];

function conceptFileFor(node) {
  const byName = conceptFiles.find((f) => f.slice(0, -3) === node.label);
  if (byName) return byName;
  for (const f of conceptFiles) {
    const body = fs.readFileSync(path.join(conceptDir, f), "utf8");
    if (node.conceptId && body.includes(node.conceptId)) return f;
  }
  return conceptFiles[0] || `${node.label}.md`;
}

const wikiLinks = (seed.nodes || [])
  .map((n, i) => `${i + 1}. [${n.label}](./concepts/${conceptFileFor(n)}) · ${(n.evidenceIds || []).length} 证据`)
  .join("\n");

fs.writeFileSync(
  path.join(corpusDir, "wiki-map.md"),
  `# 知识图谱地图（结构边）

> 仅含 **概念 → 证据/文章**（\`has_evidence\`）。未臆造概念间关系。
> 更新时间：${new Date().toISOString()}
> 路径：A · 零成本（未使用 Graphify）

## Mermaid

${mermaid.join("\n")}

## 词条

${wikiLinks}

## 打开可视化

[graph.html](./graph.html)
`,
  "utf8"
);

const seedJson = JSON.stringify(seed, null, 2);
const graphHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>buye KG · graph-seed</title>
  <script src="https://unpkg.com/vis-network@9.1.9/standalone/umd/vis-network.min.js"></script>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font-family: ui-monospace, monospace; background: #0a0a0a; color: #eaeaea; }
    header { padding: 0.85rem 1.1rem; border-bottom: 1px solid #2a2a2a; display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
    h1 { font-size: 1rem; margin: 0; letter-spacing: 0.08em; text-transform: uppercase; }
    .dim { color: #7a7a7a; font-size: 12px; }
    #net { height: calc(100vh - 210px); border-bottom: 1px solid #2a2a2a; }
    #panel { padding: 1rem 1.1rem; }
    #panel h2 { margin: 0 0 0.4rem; font-size: 1.05rem; text-transform: none; letter-spacing: normal; }
    #panel pre { white-space: pre-wrap; color: #bdbdbd; font-size: 12px; line-height: 1.55; }
    a { color: #5ec8ff; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>buye Long-term KG</h1>
      <div class="dim">Path A · has_evidence only · no Graphify</div>
    </div>
    <div class="dim"><a href="./wiki-map.md">wiki-map.md</a> · <a href="./index.md">index.md</a></div>
  </header>
  <div id="net"></div>
  <div id="panel">
    <h2 id="title">点击概念或证据节点</h2>
    <div class="dim" id="meta"></div>
    <pre id="body"></pre>
  </div>
  <script>
    const SEED = ${seedJson};
    const evid = new Map((SEED.evidence || []).map((e) => [e.clipId, e]));
    const nodes = [];
    const edges = [];
    for (const n of SEED.nodes || []) {
      nodes.push({ id: n.id, label: n.label, group: "concept", shape: "dot", size: 18,
        color: { background: "#1a1510", border: "#ffb347" }, font: { color: "#eaeaea", face: "monospace", size: 13 }, raw: n });
    }
    const clipSeen = new Set();
    for (const e of SEED.edges || []) {
      if (e.type !== "has_evidence") continue;
      const clip = evid.get(e.to) || { clipId: e.to, text: e.to, missing: true };
      if (!clipSeen.has(e.to)) {
        clipSeen.add(e.to);
        nodes.push({ id: e.to, label: (clip.articleTitle || clip.text || e.to).slice(0, 18), group: "evidence", shape: "box",
          color: { background: "#121212", border: "#5ec8ff" }, font: { color: "#eaeaea", face: "monospace", size: 11 }, raw: clip });
      }
      edges.push({ from: e.from, to: e.to, arrows: "to", label: "has_evidence", font: { size: 9, color: "#7a7a7a" }, color: { color: "#3a3a3a" } });
    }
    if (typeof vis === "undefined") {
      document.getElementById("net").innerHTML =
        '<p style="padding:1.1rem;line-height:1.6">可视化库未加载（CDN 不可用）。请打开 <a href="./wiki-map.md">wiki-map.md</a> 查看结构图。</p>';
      document.getElementById("title").textContent = "CDN 不可用";
      document.getElementById("body").textContent = "vis-network 未加载；图谱数据仍在 graph-seed.json / wiki-map.md。";
    } else {
      const network = new vis.Network(document.getElementById("net"),
        { nodes: new vis.DataSet(nodes), edges: new vis.DataSet(edges) },
        { physics: { stabilization: true, barnesHut: { gravitationalConstant: -2800, springLength: 120 } }, interaction: { hover: true } });
      network.on("click", (params) => {
        const id = params.nodes[0];
        if (!id) return;
        const node = nodes.find((n) => n.id === id);
        if (!node) return;
        const titleEl = document.getElementById("title");
        const metaEl = document.getElementById("meta");
        const bodyEl = document.getElementById("body");
        if (node.group === "concept") {
          const n = node.raw;
          titleEl.textContent = n.label;
          metaEl.textContent = "concept · " + (n.evidenceIds || []).length + " 证据 · " + (n.submittedAt || "");
          bodyEl.textContent = (n.evidenceIds || []).map((cid) => {
            const ev = evid.get(cid);
            if (!ev) return "- " + cid;
            return "- [" + (ev.articleTitle || ev.text || cid) + "]\\n  " + (ev.quote || ev.text || "");
          }).join("\\n\\n") || "(无证据)";
        } else {
          const ev = node.raw;
          titleEl.textContent = ev.articleTitle || ev.text || ev.clipId;
          metaEl.textContent = "evidence · " + (ev.articleId || "") + " · " + (ev.clipId || "");
          bodyEl.textContent = (ev.quote || ev.text || "(无摘录)");
        }
      });
    }
  </script>
</body>
</html>
`;

fs.writeFileSync(path.join(corpusDir, "graph.html"), graphHtml, "utf8");
console.log("ensured wiki-map.md + graph.html");
