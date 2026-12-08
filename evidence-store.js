/**
 * Shared evidence clips + closed-edge graph (localStorage).
 * Used by index (app.js) and reading shell (reader.js).
 */
(function (global) {
  const CLIPS_KEY = "detroit-evidence-clips-v1";
  const EDGES_KEY = "detroit-evidence-edges-v1";
  const LAYOUT_KEY = "detroit-reltree-layout-v1";
  const CONCEPTS_KEY = "detroit-concepts-v1";
  const KG_LEDGER_KEY = "detroit-kg-ledger-v1";
  const CLIP_MAX = 12;
  const EDGE_MAX = 16;
  const CONCEPT_MAX = 24;
  const KG_LEDGER_MAX = 200;

  const EDGE_TYPES = [
    { id: "supports", label: "supports · 支持" },
    { id: "contradicts", label: "contradicts · 矛盾" },
    { id: "causes", label: "causes · 导致" },
    { id: "part_of", label: "part_of · 从属" },
    { id: "same_as", label: "same_as · 同指" },
    { id: "unknown", label: "unknown · 待定" },
  ];

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  let evidenceBus = null;
  try {
    evidenceBus = new BroadcastChannel("detroit-evidence");
  } catch {
    evidenceBus = null;
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const v = JSON.parse(raw);
      return v ?? fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
    try {
      global.dispatchEvent(new CustomEvent("detroit-evidence-change", { detail: { key } }));
    } catch {
      /* ignore */
    }
    // Cross-window sync (storage event is flaky for some popup / embedded browsers).
    try {
      evidenceBus?.postMessage({ key, at: Date.now() });
    } catch {
      /* ignore */
    }
  }

  function normalizeText(s) {
    return String(s || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  }

  function getClips() {
    return readJson(CLIPS_KEY, []);
  }

  function setClips(clips) {
    writeJson(CLIPS_KEY, clips.slice(0, CLIP_MAX));
  }

  function getEdges() {
    return readJson(EDGES_KEY, []);
  }

  function setEdges(edges) {
    writeJson(EDGES_KEY, edges.slice(0, EDGE_MAX));
  }

  function findOffsets(body, quote) {
    const q = String(quote || "");
    if (!q || !body) return { start: -1, end: -1 };
    const idx = body.indexOf(q);
    if (idx >= 0) return { start: idx, end: idx + q.length };
    // softer: collapse whitespace
    const flatBody = body.replace(/\s+/g, " ");
    const flatQuote = q.replace(/\s+/g, " ");
    const j = flatBody.indexOf(flatQuote);
    if (j < 0) return { start: -1, end: -1 };
    return { start: j, end: j + flatQuote.length };
  }

  /**
   * @param {object} partial
   */
  function addClip(partial) {
    const clips = getClips();
    const quote = String(partial.quote || partial.text || "").trim();
    if (!quote) return { ok: false, reason: "empty" };
    if (clips.length >= CLIP_MAX) return { ok: false, reason: "full" };

    const dup = clips.find(
      (c) =>
        c.articleId === partial.articleId &&
        c.quote === quote
    );
    if (dup) return { ok: false, reason: "dup", clip: dup };

    const body = String(partial.body || "");
    const offsets = findOffsets(body, quote);
    const clip = {
      clipId: uid("clip"),
      text: normalizeText(partial.text || quote),
      quote,
      articleId: partial.articleId || "",
      articleTitle: partial.articleTitle || "",
      url: partial.url || "",
      sourceId: partial.sourceId || "",
      sourceName: partial.sourceName || "",
      sectionId: partial.sectionId || partial.sourceId || "",
      start: offsets.start,
      end: offsets.end,
      createdAt: new Date().toISOString(),
      kind: partial.kind || "highlight",
    };
    clips.push(clip);
    setClips(clips);
    return { ok: true, clip };
  }

  function removeClip(clipId) {
    setClips(getClips().filter((c) => c.clipId !== clipId));
    setEdges(getEdges().filter((e) => e.from !== clipId && e.to !== clipId));
    // Detach from concepts (keep concept shell unless empty draft).
    const concepts = getConcepts().map((c) => ({
      ...c,
      evidenceIds: (c.evidenceIds || []).filter((id) => id !== clipId),
      updatedAt: new Date().toISOString(),
    }));
    setConcepts(
      concepts.filter(
        (c) =>
          c.status === "confirmed" ||
          c.status === "submitted" ||
          (c.evidenceIds || []).length
      )
    );
  }

  function detachClipsFromConcepts(removedIds) {
    const gone = new Set(removedIds || []);
    if (!gone.size) return;
    const concepts = getConcepts().map((c) => ({
      ...c,
      evidenceIds: (c.evidenceIds || []).filter((id) => !gone.has(id)),
      updatedAt: new Date().toISOString(),
    }));
    // Keep confirmed/submitted shells; drop empty heuristic/user drafts.
    setConcepts(
      concepts.filter(
        (c) =>
          c.status === "confirmed" ||
          c.status === "submitted" ||
          (c.evidenceIds || []).length
      )
    );
  }

  function clearClips() {
    const removed = getClips().map((c) => c.clipId);
    // removeItem first so sister windows always get a storage event even if value was already "[]"
    try {
      localStorage.removeItem(CLIPS_KEY);
      localStorage.removeItem(EDGES_KEY);
    } catch {
      /* ignore */
    }
    setClips([]);
    setEdges([]);
    setLayout({});
    detachClipsFromConcepts(removed);
    try {
      evidenceBus?.postMessage({ key: CLIPS_KEY, at: Date.now(), action: "clearClips" });
    } catch {
      /* ignore */
    }
  }

  /** Remove clips belonging to given article ids (e.g. 清空本页). */
  function clearClipsForArticles(articleIds) {
    const set = new Set((articleIds || []).filter(Boolean));
    if (!set.size) return { ok: true, removed: 0 };
    const before = getClips();
    const removedIds = before.filter((c) => set.has(c.articleId)).map((c) => c.clipId);
    if (!removedIds.length) return { ok: true, removed: 0 };
    const gone = new Set(removedIds);
    setClips(before.filter((c) => !gone.has(c.clipId)));
    setEdges(getEdges().filter((e) => !gone.has(e.from) && !gone.has(e.to)));
    detachClipsFromConcepts(removedIds);
    return { ok: true, removed: removedIds.length };
  }

  function clipsForArticle(articleId) {
    return getClips().filter((c) => c.articleId === articleId);
  }

  function groupClipsByArticle(clips = getClips()) {
    const map = new Map();
    for (const c of clips) {
      const key = c.articleId || "_unknown";
      if (!map.has(key)) {
        map.set(key, {
          articleId: c.articleId,
          articleTitle: c.articleTitle || c.articleId || "未知条目",
          sourceName: c.sourceName || c.sectionId || "",
          clips: [],
        });
      }
      map.get(key).clips.push(c);
    }
    return [...map.values()];
  }

  function isValidEdgeType(type) {
    return EDGE_TYPES.some((t) => t.id === type);
  }

  function canAddEdge({ from, to, type }) {
    if (!from || !to) return { ok: false, reason: "endpoints", label: "缺少端点" };
    if (from === to) return { ok: false, reason: "self", label: "不能连到自身" };
    if (!isValidEdgeType(type)) return { ok: false, reason: "type", label: "关系类型不可用" };
    const clips = getClips();
    if (!clips.some((c) => c.clipId === from) || !clips.some((c) => c.clipId === to)) {
      return { ok: false, reason: "missing_clip", label: "节点已失效" };
    }
    const edges = getEdges();
    if (edges.length >= EDGE_MAX) return { ok: false, reason: "full", label: "边数已满" };
    if (edges.some((e) => e.from === from && e.to === to && e.type === type)) {
      return { ok: false, reason: "dup", label: "同类型边已存在" };
    }
    return { ok: true };
  }

  function addEdge({ from, to, type, provenance = "user_asserted", note = "" }) {
    const check = canAddEdge({ from, to, type });
    if (!check.ok) return check;
    const edges = getEdges();
    const edge = {
      edgeId: uid("edge"),
      from,
      to,
      type,
      provenance,
      note: String(note || "").slice(0, 200),
      createdAt: new Date().toISOString(),
    };
    edges.push(edge);
    setEdges(edges);
    return { ok: true, edge };
  }

  function removeEdge(edgeId) {
    setEdges(getEdges().filter((e) => e.edgeId !== edgeId));
  }

  function normalizeConceptLabel(s) {
    return String(s || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40);
  }

  function conceptKey(label) {
    return normalizeConceptLabel(label).toLowerCase();
  }

  function getConcepts() {
    const list = readJson(CONCEPTS_KEY, []);
    let dirty = false;
    for (const c of list) {
      // Migrate removed "archived" status → draft (keep data, drop archive UX).
      if (c.status === "archived") {
        c.status = "draft";
        c.updatedAt = new Date().toISOString();
        dirty = true;
      }
    }
    if (dirty) setConcepts(list);
    return list;
  }

  function setConcepts(concepts) {
    writeJson(CONCEPTS_KEY, (concepts || []).slice(0, CONCEPT_MAX));
  }

  function getConcept(conceptId) {
    return getConcepts().find((c) => c.conceptId === conceptId) || null;
  }

  function upsertConcept({ label, evidenceIds = [], source = "user", status = "draft", conceptId = null }) {
    const clean = normalizeConceptLabel(label);
    if (!clean) return { ok: false, reason: "empty" };
    const concepts = getConcepts();
    const key = conceptKey(clean);
    let hit = conceptId ? concepts.find((c) => c.conceptId === conceptId) : null;
    if (!hit) hit = concepts.find((c) => conceptKey(c.label) === key);
    const now = new Date().toISOString();
    if (hit) {
      const merged = Array.from(new Set([...(hit.evidenceIds || []), ...evidenceIds]));
      hit.label = clean;
      hit.evidenceIds = merged;
      hit.updatedAt = now;
      if (source && hit.source === "heuristic" && source !== "heuristic") hit.source = source;
      setConcepts(concepts);
      return { ok: true, concept: hit, merged: true };
    }
    if (concepts.length >= CONCEPT_MAX) return { ok: false, reason: "full" };
    const concept = {
      conceptId: uid("concept"),
      label: clean,
      aliases: [],
      status,
      evidenceIds: Array.from(new Set(evidenceIds)),
      source,
      createdAt: now,
      updatedAt: now,
    };
    concepts.push(concept);
    setConcepts(concepts);
    return { ok: true, concept, merged: false };
  }

  function setConceptStatus(conceptId, status) {
    if (!["draft", "confirmed", "submitted"].includes(status)) {
      return { ok: false, reason: "status" };
    }
    const concepts = getConcepts();
    const hit = concepts.find((c) => c.conceptId === conceptId);
    if (!hit) return { ok: false, reason: "missing" };
    // Use submitConcept / recallKgEntry for ledger writes; this stays a local status flip.
    if (status === "submitted") {
      return submitConcept(conceptId);
    }
    hit.status = status;
    if (status !== "submitted") delete hit.submittedAt;
    hit.updatedAt = new Date().toISOString();
    setConcepts(concepts);
    return { ok: true, concept: hit };
  }

  function getKgLedger() {
    return readJson(KG_LEDGER_KEY, []);
  }

  function setKgLedger(entries) {
    writeJson(KG_LEDGER_KEY, (entries || []).slice(0, KG_LEDGER_MAX));
  }

  function snapshotEvidence(evidenceIds) {
    const clips = getClips();
    const map = new Map(clips.map((c) => [c.clipId, c]));
    return (evidenceIds || [])
      .map((id) => {
        const c = map.get(id);
        if (!c) return { clipId: id, missing: true };
        return {
          clipId: c.clipId,
          text: c.text || "",
          quote: c.quote || "",
          articleId: c.articleId || "",
          articleTitle: c.articleTitle || "",
          sourceId: c.sourceId || "",
          sectionId: c.sectionId || "",
        };
      })
      .filter(Boolean);
  }

  /** Confirm → long-term ledger. Idempotent on same conceptKey. */
  function submitConcept(conceptId) {
    const concepts = getConcepts();
    const hit = concepts.find((c) => c.conceptId === conceptId);
    if (!hit) return { ok: false, reason: "missing" };
    if (hit.status !== "confirmed" && hit.status !== "submitted") {
      return { ok: false, reason: "need_confirm" };
    }
    const now = new Date().toISOString();
    hit.status = "submitted";
    hit.submittedAt = now;
    hit.updatedAt = now;
    setConcepts(concepts);

    const snippets = snapshotEvidence(hit.evidenceIds || []);
    const ledger = getKgLedger();
    const key = conceptKey(hit.label);
    let entry = ledger.find(
      (e) => e.conceptId === hit.conceptId || e.conceptKey === key
    );
    if (entry) {
      entry.label = hit.label;
      entry.conceptKey = key;
      entry.conceptId = hit.conceptId;
      entry.evidenceIds = Array.from(
        new Set([...(entry.evidenceIds || []), ...(hit.evidenceIds || [])])
      );
      const byId = new Map((entry.evidenceSnippets || []).map((s) => [s.clipId, s]));
      for (const s of snippets) byId.set(s.clipId, s);
      entry.evidenceSnippets = [...byId.values()];
      entry.source = hit.source || entry.source || "user";
      entry.submittedAt = now;
      entry.updatedAt = now;
    } else {
      entry = {
        entryId: uid("kg"),
        conceptId: hit.conceptId,
        conceptKey: key,
        label: hit.label,
        evidenceIds: [...(hit.evidenceIds || [])],
        evidenceSnippets: snippets,
        source: hit.source || "user",
        submittedAt: now,
        updatedAt: now,
      };
      ledger.unshift(entry);
    }
    setKgLedger(ledger);
    return { ok: true, concept: hit, entry };
  }

  function submitConfirmedConcepts() {
    const confirmed = getConcepts().filter((c) => c.status === "confirmed");
    if (!confirmed.length) return { ok: false, reason: "none", submitted: [] };
    const submitted = [];
    for (const c of confirmed) {
      const result = submitConcept(c.conceptId);
      if (result.ok) submitted.push(result.entry);
    }
    return { ok: true, submitted, total: getKgLedger().length };
  }

  function recallKgEntry(entryId) {
    const ledger = getKgLedger();
    const entry = ledger.find((e) => e.entryId === entryId);
    if (!entry) return { ok: false, reason: "missing" };
    setKgLedger(ledger.filter((e) => e.entryId !== entryId));
    const concepts = getConcepts();
    const hit = concepts.find((c) => c.conceptId === entry.conceptId);
    if (hit && hit.status === "submitted") {
      hit.status = "confirmed";
      delete hit.submittedAt;
      hit.updatedAt = new Date().toISOString();
      setConcepts(concepts);
    }
    return { ok: true, entry };
  }

  function removeKgEntry(entryId) {
    setKgLedger(getKgLedger().filter((e) => e.entryId !== entryId));
    return { ok: true };
  }

  function renameConcept(conceptId, label) {
    const clean = normalizeConceptLabel(label);
    if (!clean) return { ok: false, reason: "empty" };
    const concepts = getConcepts();
    const hit = concepts.find((c) => c.conceptId === conceptId);
    if (!hit) return { ok: false, reason: "missing" };
    hit.label = clean;
    hit.updatedAt = new Date().toISOString();
    setConcepts(concepts);
    return { ok: true, concept: hit };
  }

  function removeConcept(conceptId) {
    setConcepts(getConcepts().filter((c) => c.conceptId !== conceptId));
  }

  function clearConcepts() {
    setConcepts([]);
  }

  const CONCEPT_STOP = new Set([
    "一种",
    "一个",
    "可以",
    "可能",
    "因为",
    "所以",
    "以及",
    "进行",
    "通过",
    "关于",
    "我们",
    "他们",
    "这个",
    "那个",
    "什么",
    "如何",
    "怎么",
    "是否",
  ]);

  function isWeakConceptLabel(label) {
    const s = normalizeConceptLabel(label);
    if (s.length < 2 || s.length > 14) return true;
    if (CONCEPT_STOP.has(s)) return true;
    // Truncation / particle tails — not a real term.
    if (/[的了地得着与和及]$/.test(s) && s.length <= 6) return true;
    if (/^(一种|一个|受|被|将|从|把|对)/.test(s)) return true;
    // Full headline / sentence residue.
    if (/[，,：:]/.test(s)) return true;
    return false;
  }

  function peelConceptNoun(chunk) {
    let s = normalizeConceptLabel(chunk).replace(/^(一种|一个|一类|一项|一组)/, "");
    s = s.split(/[能可会将是在被把对从与和及使让令]/)[0] || s;
    s = s.replace(/[的了地得着与和及]+$/g, "");
    return s;
  }

  function labelFromClip(clip) {
    const raw = normalizeConceptLabel(clip.text || clip.quote || "");
    if (!raw) return "";

    // Already a short term — keep.
    if (raw.length <= 10 && !/[。！？.!?；;，,]/.test(raw) && !isWeakConceptLabel(raw)) {
      return raw;
    }

    // Prefer compact Latin / product tokens (Agent, harbiTRIM, GPT-4).
    const enAll = raw.match(/\b[A-Za-z][A-Za-z0-9+.#_-]{1,28}\b/g) || [];
    const enPick =
      enAll.find((t) => /[A-Z]/.test(t) && t.length >= 2) ||
      enAll.find((t) => t.length >= 4 && t.length <= 16);
    if (enPick && !isWeakConceptLabel(enPick)) return enPick;

    // Sentence → first clause only.
    let clause = raw;
    if (clause.length > 12 || /[。！？.!?；;]/.test(clause)) {
      clause = normalizeConceptLabel(clause.split(/[。！？.!?；;]/)[0] || clause);
    }

    // "鬣蜥的一种免疫蛋白能…" → prefer 免疫蛋白, else 鬣蜥. Avoid 8-char hard cuts mid-词.
    const de = clause.match(
      /([\u4e00-\u9fff]{2,8})的([\u4e00-\u9fff]{2,24})/
    );
    if (de) {
      const right = peelConceptNoun(de[2]);
      if (right.length >= 2 && right.length <= 10 && !isWeakConceptLabel(right)) return right;
      const left = peelConceptNoun(de[1]);
      if (left.length >= 2 && left.length <= 8 && !isWeakConceptLabel(left)) return left;
    }

    // Prefer short CJK noun-ish chunks (2–6), never slice a long run at char 8.
    const cjkShort = clause.match(/[\u4e00-\u9fff]{2,6}/g) || [];
    const shortPick = cjkShort
      .map(peelConceptNoun)
      .find((r) => r.length >= 2 && r.length <= 6 && !isWeakConceptLabel(r));
    if (shortPick) return shortPick;

    const cjkLong = clause.match(/[\u4e00-\u9fff]{2,10}/g) || [];
    const longPick = cjkLong
      .map(peelConceptNoun)
      .find((r) => r.length >= 2 && r.length <= 10 && !isWeakConceptLabel(r));
    if (longPick) return longPick;

    const capped = peelConceptNoun(clause).slice(0, 10);
    return isWeakConceptLabel(capped) ? "" : capped;
  }

  /** Drop stale heuristic drafts so regenerate stays clean; keep confirmed/user. */
  function pruneHeuristicDrafts() {
    setConcepts(
      getConcepts().filter((c) => !(c.source === "heuristic" && c.status === "draft"))
    );
  }

  /** Heuristic: turn clip labels into draft concepts; merge same-key labels. */
  function suggestConceptsFromClips() {
    const clips = getClips();
    if (!clips.length) return { ok: false, reason: "no_clips", created: [] };
    pruneHeuristicDrafts();
    const created = [];
    const clipLabels = new Map(); // clipId → label

    for (const clip of clips) {
      const label = labelFromClip(clip);
      if (!label) continue;
      clipLabels.set(clip.clipId, label);
      const result = upsertConcept({
        label,
        evidenceIds: [clip.clipId],
        source: "heuristic",
        status: "draft",
      });
      if (result.ok) created.push(result.concept);
    }

    // Same-article: fold extra clips into the first viable clip-term (no headline concepts).
    const byArticle = groupClipsByArticle(clips);
    for (const g of byArticle) {
      const groupClips = g.clips || [];
      if (groupClips.length < 2) continue;
      const primary = groupClips.map((c) => clipLabels.get(c.clipId)).find(Boolean);
      if (!primary) continue;
      const result = upsertConcept({
        label: primary,
        evidenceIds: groupClips.map((c) => c.clipId),
        source: "heuristic",
        status: "draft",
      });
      if (result.ok) created.push(result.concept);
    }

    const byId = new Map(created.map((c) => [c.conceptId, c]));
    return { ok: true, created: [...byId.values()], total: getConcepts().length };
  }

  function exportGraph() {
    return {
      updatedAt: new Date().toISOString(),
      clipMax: CLIP_MAX,
      edgeMax: EDGE_MAX,
      conceptMax: CONCEPT_MAX,
      edgeTypes: EDGE_TYPES.map((t) => t.id),
      nodes: getClips(),
      edges: getEdges(),
      concepts: getConcepts(),
      kgLedger: getKgLedger(),
    };
  }

  /** Markdown corpus for offline wiki / optional Graphify. No API needed to generate. */
  function exportKgCorpus() {
    const ledger = getKgLedger();
    const updatedAt = new Date().toISOString();
    const files = [
      {
        path: "kg-corpus/README.md",
        content: `# buye 长期知识语料

导出时间：${updatedAt}
概念数：${ledger.length}

本目录由用户「确认 → 递交」产生，是个人知识图谱的真源快照。

## 低成本默认（推荐先做）
1. 把本目录放进项目（例如 \`data/kg-corpus/\`）
2. 用任意编辑器 / Obsidian 打开 \`index.md\` 与概念词条
3. 需要可视化时打开同级的 \`graph-seed.json\`，或让 Agent 生成静态 wiki 图

## 可选加强（Graphify wiki 图）
仅在需要社区检测 / 交互 HTML / \`--wiki\` 时使用；**不是产品运行时依赖**。
`,
      },
      {
        path: "kg-corpus/index.md",
        content: `# 长期知识图谱索引

> 仅含用户主动递交的概念。

${ledger
  .map(
    (e, i) =>
      `${i + 1}. [[concepts/${e.conceptKey || e.entryId}|${e.label}]] · ${
        (e.evidenceSnippets || []).length
      } 证据 · ${e.submittedAt || ""}`
  )
  .join("\n") || "_（空）_"}
`,
      },
    ];

    for (const e of ledger) {
      const snippets = e.evidenceSnippets || [];
      const evidMd = snippets.length
        ? snippets
            .map((s, i) => {
              const body = s.missing
                ? `_证据缺失 · ${s.clipId}_`
                : `> ${String(s.quote || s.text || "").slice(0, 280)}\n>\n> 来源：${
                    s.articleTitle || s.articleId || "unknown"
                  } · clip \`${s.clipId || ""}\``;
              return `### 证据 ${i + 1}\n\n${body}`;
            })
            .join("\n\n")
        : "_递交时无证据快照_";
      files.push({
        path: `kg-corpus/concepts/${e.conceptKey || e.entryId}.md`,
        content: `# ${e.label}

- entryId: \`${e.entryId}\`
- conceptId: \`${e.conceptId || ""}\`
- source: ${e.source || "user"}
- submittedAt: ${e.submittedAt || ""}

## 证据

${evidMd}
`,
      });
    }

    const seed = {
      updatedAt,
      kind: "detroit-kg-seed",
      nodes: ledger.map((e) => ({
        id: e.entryId,
        label: e.label,
        conceptId: e.conceptId,
        evidenceIds: e.evidenceIds || [],
        submittedAt: e.submittedAt,
      })),
      // Structural edges only: concept ↔ evidence clip (not inferred concept↔concept).
      edges: ledger.flatMap((e) =>
        (e.evidenceIds || []).map((clipId) => ({
          from: e.entryId,
          to: clipId,
          type: "has_evidence",
        }))
      ),
      evidence: ledger.flatMap((e) =>
        (e.evidenceSnippets || []).map((s) => ({
          ...s,
          conceptEntryId: e.entryId,
          conceptLabel: e.label,
        }))
      ),
    };
    files.push({
      path: "kg-corpus/graph-seed.json",
      content: JSON.stringify(seed, null, 2),
    });

    return { ok: ledger.length > 0, updatedAt, files, seed, count: ledger.length };
  }

  /**
   * Prompt for the *user's* agent: prefer free local wiki; Graphify optional.
   * Product never requires Graphify as runtime.
   */
  function buildKgConsolidatePrompt() {
    const corpus = exportKgCorpus();
    const index = corpus.files.find((f) => f.path === "kg-corpus/index.md");
    const seedPreview = JSON.stringify(
      {
        kind: corpus.seed.kind,
        nodes: corpus.seed.nodes.length,
        edges: corpus.seed.edges.length,
        sample: corpus.seed.nodes.slice(0, 8),
      },
      null,
      2
    );

    return `# 任务：巩固个人长期知识图谱（低成本优先）

你是用户的本地 Agent。目标：把 buye 递交语料变成可浏览的知识图谱 / wiki。
**不要把 Graphify 当成必须依赖**；先走零成本路径，只有用户明确要 wiki 社区图时再装 Graphify。

## 输入（已由产品导出，请写入仓库）
请创建目录 \`data/kg-corpus/\`，并写入下列文件内容（用户也可从产品「导出语料」粘贴）：

### data/kg-corpus/index.md
\`\`\`md
${index?.content || ""}
\`\`\`

### graph-seed 摘要
\`\`\`json
${seedPreview}
\`\`\`

完整 \`graph-seed.json\` 与各概念 md 以用户导出的 ZIP/文件为准；若只有摘要，先根据 index 建词条骨架。

## 路径 A · 零成本默认（优先）
1. 为每个概念保留/补全 \`data/kg-corpus/concepts/*.md\`（标题=概念，正文含证据引用）
2. 生成 \`data/kg-corpus/wiki-map.md\`：用 Mermaid \`graph LR\` 画 **概念 → 证据/文章**（只用 has_evidence 结构边，禁止臆造概念间关系）
3. 可选：生成单页 \`data/kg-corpus/graph.html\`（可用 CDN 上的 vis-network / cytoscape），数据读 \`graph-seed.json\`，点击节点显示证据文本
4. 验收：用户打开 wiki-map.md 或 graph.html 能看到递交过的概念，并追溯到证据

## 路径 B · 可选 Graphify（加强，非必须）
仅当用户说「要 Graphify / wiki 社区检测 / 交互大图」时执行：
1. 若本机无 \`graphify\`：\`uv tool install graphifyy\`，再 \`graphify install --platform cursor\`（或用户当前 Agent 平台）
2. 对语料目录运行：\`graphify extract data/kg-corpus\`（文档语义抽取；无云账号也可用本地 Ollama：\`uv tool install "graphifyy[ollama]"\`）
3. \`graphify cluster-only data/kg-corpus\` 生成 \`graphify-out/graph.html\`
4. 需要词条时：\`graphify extract/cluster\` 流程后加 \`--wiki\`（以用户已装 CLI 的实际 flag 为准），产出 wiki index
5. 把打开 \`graphify-out/graph.html\` 的路径写回给用户

## 约束
- 最小可验证；优先 15–30 分钟完成
- 不扩成服务端 / Neo4j / 付费 API（除非用户明确要求）
- 不得静默安装全局工具；安装前说明要跑的命令
- 概念间关系不确定就留空，不要为了「图好看」造边

## 验收
- [ ] \`data/kg-corpus/\` 可打开
- [ ] 至少一份可视化或 Mermaid 图能展示已递交概念
- [ ] 每个可见概念能回到证据原文/摘录
- [ ] 若用了 Graphify：给出 \`graph.html\` 路径；若未用：说明走了路径 A
`;
  }

  function readerJumpUrl(clip, origin = global.location?.origin || "") {
    if (!clip?.articleId) return null;
    const u = new URL("/shell-reader.html", origin || "http://localhost:5177");
    u.searchParams.set("id", clip.articleId);
    u.searchParams.set("clip", clip.clipId);
    if (clip.quote) u.searchParams.set("quote", clip.quote.slice(0, 180));
    return u.href;
  }

  /** Heuristic suggestions when no LLM key — never auto-applied. */
  function heuristicSuggestEdges() {
    const clips = getClips();
    const suggestions = [];
    for (let i = 0; i < clips.length; i++) {
      for (let j = i + 1; j < clips.length; j++) {
        const a = clips[i];
        const b = clips[j];
        let type = "unknown";
        let confidence = "low";
        let reason = "跨条目并存，关系未判定";
        if (a.articleId && a.articleId === b.articleId) {
          type = "part_of";
          confidence = "medium";
          reason = "同属一篇摘录，建议标为从属/并列证据";
        } else if (a.sectionId && a.sectionId === b.sectionId) {
          type = "supports";
          confidence = "low";
          reason = "同信源板块，或可互相支持（需人工确认）";
        }
        suggestions.push({
          from: a.clipId,
          to: b.clipId,
          type,
          confidence,
          reason,
          provenance: "model_suggested",
        });
      }
    }
    return suggestions.slice(0, 8);
  }

  function buildLlmPrompt() {
    const clips = getClips();
    const lines = clips.map(
      (c, i) =>
        `${i + 1}. id=${c.clipId} text=${JSON.stringify(c.text)} article=${c.articleId} quote=${JSON.stringify(
          c.quote.slice(0, 120)
        )}`
    );
    return `你是证据关系顾问。只使用下列封闭边类型之一：supports, contradicts, causes, part_of, same_as, unknown。
根据 clips 建议若干边，输出 JSON 数组，每项：{"from":"clipId","to":"clipId","type":"...","confidence":"low|medium|high","reason":"一句中文"}。
不要发明不在列表中的 clipId。不要输出 Markdown。

CLIPS:
${lines.join("\n")}`;
  }

  function getLayout() {
    return readJson(LAYOUT_KEY, {});
  }

  function setLayout(layout) {
    const next = layout || {};
    try {
      if (JSON.stringify(getLayout()) === JSON.stringify(next)) return;
    } catch {
      /* fall through and write */
    }
    writeJson(LAYOUT_KEY, next);
  }

  global.DetroitEvidence = {
    CLIPS_KEY,
    EDGES_KEY,
    LAYOUT_KEY,
    CONCEPTS_KEY,
    KG_LEDGER_KEY,
    CLIP_MAX,
    EDGE_MAX,
    CONCEPT_MAX,
    KG_LEDGER_MAX,
    EDGE_TYPES,
    getClips,
    setClips,
    getEdges,
    setEdges,
    addClip,
    removeClip,
    clearClips,
    clearClipsForArticles,
    clipsForArticle,
    groupClipsByArticle,
    canAddEdge,
    addEdge,
    removeEdge,
    isValidEdgeType,
    exportGraph,
    exportKgCorpus,
    buildKgConsolidatePrompt,
    readerJumpUrl,
    heuristicSuggestEdges,
    buildLlmPrompt,
    findOffsets,
    normalizeText,
    getLayout,
    setLayout,
    getConcepts,
    setConcepts,
    getConcept,
    upsertConcept,
    setConceptStatus,
    renameConcept,
    removeConcept,
    clearConcepts,
    suggestConceptsFromClips,
    normalizeConceptLabel,
    getKgLedger,
    setKgLedger,
    submitConcept,
    submitConfirmedConcepts,
    recallKgEntry,
    removeKgEntry,
  };
})(typeof window !== "undefined" ? window : globalThis);
