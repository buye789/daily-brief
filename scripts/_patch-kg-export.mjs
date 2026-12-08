import fs from "node:fs";

const path = "app.js";
let s = fs.readFileSync(path, "utf8");

const start = s.indexOf("function kgLabelRelated");
const end = s.indexOf("function renderLongTermKg");
if (start < 0 || end < 0) {
  console.error("markers missing", { start, end });
  process.exit(1);
}
s = s.slice(0, start) + s.slice(end);

const handlers = `
  stage.querySelectorAll("[data-action='kg-export-corpus']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const corpus = window.DetroitEvidence?.exportKgCorpus?.();
      if (!corpus?.ok) {
        window.alert("没有可导出的递交概念。");
        return;
      }
      const blob = new Blob([JSON.stringify(corpus, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "detroit-kg-corpus.json";
      a.click();
      URL.revokeObjectURL(a.href);
    });
  });

  stage.querySelectorAll("[data-action='kg-copy-consolidate']").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const prompt = window.DetroitEvidence?.buildKgConsolidatePrompt?.() || "";
      if (!prompt.trim()) {
        window.alert("没有可巩固的递交概念。");
        return;
      }
      try {
        await navigator.clipboard.writeText(prompt);
        btn.textContent = "已复制";
        setTimeout(() => (btn.textContent = "复制巩固提示词"), 1200);
      } catch {
        window.prompt("复制巩固提示词：", prompt);
      }
    });
  });

`;

const anchor = "  // Visual relation canvas (Feishu-style)";
if (!s.includes(anchor)) {
  console.error("anchor missing");
  process.exit(1);
}
if (s.includes("exportKgCorpus?.()")) {
  console.log("handlers already present");
} else {
  s = s.replace(anchor, handlers + anchor);
}

// Drop leftover kg-focus binder if any
s = s.replace(
  /\n  stage\.querySelectorAll\("\[data-action='kg-focus'\]"\)\.forEach\(\(el\) => \{[\s\S]*?\n  \}\);\n/,
  "\n"
);

fs.writeFileSync(path, s);
console.log({
  lightVizGone: !s.includes("function renderKgViz"),
  exportHandler: s.includes("kg-export-corpus"),
  consolidateHandler: s.includes("kg-copy-consolidate"),
});
