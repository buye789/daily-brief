/**
 * Path A: materialize exported detroit-kg-corpus.json into data/kg-corpus/
 * + wiki-map.md + graph.html (zero-cost, no Graphify).
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const downloads = path.join(process.env.USERPROFILE || "", "Downloads");
const candidates = [
  path.join(downloads, "detroit-kg-corpus (1).json"),
  path.join(downloads, "detroit-kg-corpus.json"),
  path.join(root, "detroit-kg-corpus.json"),
].filter((p) => fs.existsSync(p));

if (!candidates.length) {
  console.error("No detroit-kg-corpus.json found in Downloads or project root.");
  process.exit(1);
}

const exportPath = candidates[0];
const corpus = JSON.parse(fs.readFileSync(exportPath, "utf8"));
if (!corpus?.ok || !Array.isArray(corpus.files)) {
  console.error("Invalid corpus export:", exportPath);
  process.exit(1);
}

const outRoot = path.join(root, "data");
for (const file of corpus.files) {
  const rel = String(file.path || "").replace(/^kg-corpus\/?/, "kg-corpus/");
  const dest = path.join(outRoot, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, file.content ?? "", "utf8");
  console.log("wrote", path.relative(root, dest));
}

const seedPath = path.join(outRoot, "kg-corpus", "graph-seed.json");
const seed = corpus.seed || JSON.parse(fs.readFileSync(seedPath, "utf8"));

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
    const label = escMermaid(ev?.articleTitle || ev?.text || clipId);
    mermaid.push(`  ${eid}["${label}"]`);
    mermaid.push(`  ${nid} -->|has_evidence| ${eid}`);
  }
}
mermaid.push("```");

const conceptDir = path.join(outRoot, "kg-corpus", "concepts");
const conceptFiles = fs.readdirSync(conceptDir).filter((f) => f.endsWith(".md"));

function conceptFileFor(node) {
  const keyGuess = conceptFiles.find((f) => {
    const stem = f.slice(0, -3);
    return stem === node.label || stem.toLowerCase() === String(node.label).toLowerCase();
  });
  if (keyGuess) return keyGuess;
  // match by content conceptId
  for (const f of conceptFiles) {
    const body = fs.readFileSync(path.join(conceptDir, f), "utf8");
    if (node.conceptId && body.includes(node.conceptId)) return f;
    if (body.includes(`# ${node.label}`)) return f;
  }
  return conceptFiles[0];
}

const wikiLinks = (seed.nodes || [])
  .map((n, i) => {
    const f = conceptFileFor(n);
    return `${i + 1}. [${n.label}](./concepts/${f}) · ${(n.evidenceIds || []).length} 证据`;
  })
  .join("\n");

const wikiMap = `# 知识图谱地图（结构边）

> 仅含 **概念 → 证据/文章**（\`has_evidence\`）。未臆造概念间关系。
> 导出时间：${corpus.updatedAt || seed.updatedAt || ""}
> 路径：A · 零成本（未使用 Graphify）

## Mermaid

${mermaid.join("\n")}

## 词条

${wikiLinks}

## 打开可视化

本地服务下打开：[graph.html](./graph.html)
`;

fs.writeFileSync(path.join(outRoot, "kg-corpus", "wiki-map.md"), wikiMap, "utf8");
console.log("wrote data/kg-corpus/wiki-map.md");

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
    body { margin: 0; font-family: "IBM Plex Mono", ui-monospace, monospace; background: #0a0a0a; color: #eaeaea; }
    header { padding: 0.85rem 1.1rem; border-bottom: 1px solid #2a2a2a; display: flex; gap: 1rem; flex-wrap: wrap; align-items: baseline; justify-content: space-between; }
    h1 { font-size: 1rem; margin: 0; letter-spacing: 0.08em; text-transform: uppercase; }
    .dim { color: #7a7a7a; font-size: 12px; }
    #net { height: calc(100vh - 210px); border-bottom: 1px solid #2a2a2a; }
    #panel { padding: 1rem 1.1rem; max-width: 920px; }
    #panel h2 { margin: 0 0 0.4rem; font-size: 1.05rem; font-weight: 600; text-transform: none; letter-spacing: normal; }
    #panel pre { white-space: pre-wrap; color: #bdbdbd; font-size: 12px; line-height: 1.55; margin: 0.5rem 0 0; }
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
      nodes.push({
        id: n.id,
        label: n.label,
        group: "concept",
        shape: "dot",
        size: 18,
        color: { background: "#1a1510", border: "#ffb347" },
        font: { color: "#eaeaea", face: "monospace", size: 13 },
        raw: n,
      });
    }

    const clipSeen = new Set();
    for (const e of SEED.edges || []) {
      if (e.type !== "has_evidence") continue;
      const clip = evid.get(e.to) || { clipId: e.to, text: e.to, missing: true };
      if (!clipSeen.has(e.to)) {
        clipSeen.add(e.to);
        nodes.push({
          id: e.to,
          label: (clip.articleTitle || clip.text || e.to).slice(0, 18),
          group: "evidence",
          shape: "box",
          color: { background: "#121212", border: "#5ec8ff" },
          font: { color: "#eaeaea", face: "monospace", size: 11 },
          raw: clip,
        });
      }
      edges.push({
        from: e.from,
        to: e.to,
        arrows: "to",
        label: "has_evidence",
        font: { size: 9, color: "#7a7a7a" },
        color: { color: "#3a3a3a" },
      });
    }

    const network = new vis.Network(
      document.getElementById("net"),
      { nodes: new vis.DataSet(nodes), edges: new vis.DataSet(edges) },
      {
        physics: { stabilization: true, barnesHut: { gravitationalConstant: -2800, springLength: 120 } },
        interaction: { hover: true },
        edges: { smooth: { type: "continuous" } },
      }
    );

    const titleEl = document.getElementById("title");
    const metaEl = document.getElementById("meta");
    const bodyEl = document.getElementById("body");

    network.on("click", (params) => {
      const id = params.nodes[0];
      if (!id) return;
      const node = nodes.find((n) => n.id === id);
      if (!node) return;
      if (node.group === "concept") {
        const n = node.raw;
        titleEl.textContent = n.label;
        metaEl.textContent = "concept · " + (n.evidenceIds || []).length + " 证据 · " + (n.submittedAt || "");
        const bits = (n.evidenceIds || []).map((cid) => {
          const ev = evid.get(cid);
          if (!ev) return "- " + cid;
          return (
            "- [" +
            (ev.articleTitle || ev.text || cid) +
            "] article=" +
            (ev.articleId || "") +
            "\\n  " +
            (ev.quote || ev.text || "")
          );
        });
        bodyEl.textContent = bits.join("\\n\\n") || "(无证据)";
      } else {
        const ev = node.raw;
        titleEl.textContent = ev.articleTitle || ev.text || ev.clipId;
        metaEl.textContent = "evidence · " + (ev.articleId || "") + " · " + (ev.clipId || "");
        bodyEl.textContent =
          (ev.quote || ev.text || "(无摘录)") +
          (ev.conceptLabel ? "\\n\\n关联概念：" + ev.conceptLabel : "");
      }
    });
  </script>
</body>
</html>
`;

fs.writeFileSync(path.join(outRoot, "kg-corpus", "graph.html"), graphHtml, "utf8");
console.log("wrote data/kg-corpus/graph.html");
console.log("source", exportPath);
console.log("done Path A · no Graphify");
