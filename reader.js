const params = new URLSearchParams(location.search);
const articleId = params.get("id") || "";
const jumpClipId = params.get("clip") || "";
const jumpQuote = params.get("quote") || "";
const tutProbe = params.get("tut") === "probe";
const expectUrl = params.get("expectUrl") || "";
const expectTitle = params.get("expectTitle") || "";

const clockEl = document.getElementById("reader-clock");
const statusEl = document.getElementById("reader-status");
const titleEl = document.getElementById("reader-title");
const bylineEl = document.getElementById("reader-byline");
const articleEl = document.getElementById("reader-article");
const railMeta = document.getElementById("rail-meta");
const railClips = document.getElementById("rail-clips");
const btnOrigin = document.getElementById("btn-origin");
const pasteField = document.getElementById("paste-field");
const crumb = document.getElementById("reader-crumb");
const kickerEl = document.getElementById("reader-kicker");
const fetchCmdEl = document.getElementById("fetch-cmd");
const pollHintEl = document.getElementById("poll-hint");
const selToolbar = document.getElementById("sel-toolbar");
const selLabel = document.getElementById("sel-label");
const btnProbe = document.getElementById("btn-probe-toggle");

let pollTimer = null;
let lastFingerprint = "";
let currentDoc = null;
let currentBody = "";
let probeMode = true;
let pendingQuote = "";
/** Clip currently highlighted via 回跳 / 侧栏点击；取消时一并删除。 */
let activeClipId = jumpClipId || "";

function tick() {
  clockEl.textContent = new Date().toTimeString().slice(0, 8);
}
tick();
setInterval(tick, 1000);

function pasteKey(id) {
  return `detroit-reader-paste:${id}`;
}

function fetchCommand(id) {
  return `npm run fetch:articles -- ${id}`;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Minimal markdown-ish → safe HTML (headings + paragraphs + links). */
function renderBody(md) {
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let buf = [];

  function flushPara() {
    if (!buf.length) return;
    const text = buf.join(" ").trim();
    if (text) blocks.push(`<p>${inlineFormat(text)}</p>`);
    buf = [];
  }

  for (const line of lines) {
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (h) {
      flushPara();
      const level = h[1].length;
      blocks.push(`<h${level}>${inlineFormat(h[2].trim())}</h${level}>`);
      continue;
    }
    if (!line.trim()) {
      flushPara();
      continue;
    }
    buf.push(line.trim());
  }
  flushPara();
  return blocks.join("\n") || `<p class="reader-loading">（无正文）</p>`;
}

function inlineFormat(text) {
  let t = escapeHtml(text);
  t = t.replace(
    /\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>'
  );
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  return t;
}

function badgeClass(status) {
  if (status === "ok") return "is-ok";
  if (status === "partial") return "is-partial";
  return "is-failed";
}

function setFetchCmd(id) {
  if (!fetchCmdEl) return;
  fetchCmdEl.textContent = fetchCommand(id || "<id>");
}

function setPolling(on, message = "") {
  if (pollHintEl) {
    pollHintEl.hidden = !on;
    pollHintEl.textContent = message || "正在等待 data/articles 写入…跑完抓取后会自动刷新。";
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (on && articleId) {
    pollTimer = setInterval(() => load({ silent: true }), 2500);
  }
}

function renderTags(doc) {
  const tags = doc.structured?.tags || [];
  if (!tags.length) return "";
  return `<div class="reader-tags">${tags
    .map((t) => `<span class="reader-tag">${escapeHtml(t)}</span>`)
    .join("")}</div>`;
}

function renderSourceLinks(doc) {
  const links = doc.structured?.sourceLinks || [];
  if (!links.length) return "";
  return `<div class="reader-sources"><div class="reader-sources__label">SOURCE LINKS</div>${links
    .map(
      (u) =>
        `<a href="${escapeHtml(u)}" target="_blank" rel="noreferrer">${escapeHtml(u)}</a>`
    )
    .join("")}</div>`;
}

function setProbeMode(on) {
  probeMode = Boolean(on);
  document.body.classList.toggle("is-probe", probeMode);
  if (btnProbe) {
    btnProbe.textContent = probeMode ? "取证模式 · 开" : "取证模式 · 关";
    // 主 CTA 是「取证完毕」；开关本身开着时不必再抢主色
    btnProbe.classList.toggle("btn--primary", !probeMode);
  }
  const doneBtn = document.getElementById("btn-probe-done");
  if (doneBtn) doneBtn.classList.toggle("btn--primary", true);
  if (kickerEl && !pollHintEl?.hidden === false) {
    /* keep */
  }
  if (probeMode && kickerEl) {
    kickerEl.textContent = "[ READING SHELL ] PROBE MODE · 划词取证";
  } else if (kickerEl && currentDoc) {
    kickerEl.textContent = "[ READING SHELL ]";
  }
  hideSelToolbar();
}

function hideSelToolbar() {
  if (selToolbar) selToolbar.hidden = true;
  pendingQuote = "";
}

function stripJumpParams() {
  try {
    const url = new URL(location.href);
    url.searchParams.delete("clip");
    url.searchParams.delete("quote");
    history.replaceState({}, "", url.pathname + url.search + url.hash);
  } catch {
    /* ignore */
  }
}

function syncCancelButtonLabel() {
  const btn = document.getElementById("btn-clip-cancel");
  if (!btn) return;
  btn.textContent = activeClipId ? "取消并删除 clip" : "取消";
}

function showJumpCancelBar(quote) {
  if (!selToolbar || !selLabel) return;
  pendingQuote = quote || "";
  selLabel.value = window.DetroitEvidence?.normalizeText(quote || activeClipId) || quote || "";
  selLabel.readOnly = Boolean(activeClipId);
  syncCancelButtonLabel();
  const addBtn = document.getElementById("btn-clip-add");
  if (addBtn) addBtn.hidden = Boolean(activeClipId);
  selToolbar.hidden = false;
  selToolbar.style.left = "50%";
  selToolbar.style.top = "auto";
  selToolbar.style.bottom = "24px";
  selToolbar.style.transform = "translateX(-50%)";
}

function hideSelToolbarFull() {
  hideSelToolbar();
  if (selLabel) selLabel.readOnly = false;
  const addBtn = document.getElementById("btn-clip-add");
  if (addBtn) addBtn.hidden = false;
  if (selToolbar) {
    selToolbar.style.bottom = "";
    selToolbar.style.transform = "";
  }
  syncCancelButtonLabel();
}

function cancelClipUi() {
  const removeId = activeClipId;
  hideSelToolbarFull();
  window.getSelection()?.removeAllRanges();
  clearHighlights();
  if (removeId && window.DetroitEvidence) {
    window.DetroitEvidence.removeClip(removeId);
    activeClipId = "";
    stripJumpParams();
    refreshRailClips();
    // Notify brief/reltree same-origin tabs via storage is automatic; same-tab custom:
    try {
      window.dispatchEvent(new CustomEvent("detroit-evidence-change"));
    } catch {
      /* ignore */
    }
  }
}

function showSelToolbar(quote, clientX, clientY) {
  // 新划词是草稿：取消只关工具条，不删已有回跳 clip。
  activeClipId = "";
  pendingQuote = quote;
  if (!selToolbar || !selLabel) return;
  selLabel.readOnly = false;
  const addBtn = document.getElementById("btn-clip-add");
  if (addBtn) addBtn.hidden = false;
  selLabel.value = window.DetroitEvidence.normalizeText(quote);
  syncCancelButtonLabel();
  selToolbar.hidden = false;
  selToolbar.style.bottom = "";
  selToolbar.style.transform = "";
  const pad = 12;
  const tw = selToolbar.offsetWidth || 280;
  const th = selToolbar.offsetHeight || 48;
  let left = clientX + pad;
  let top = clientY + pad;
  if (left + tw > window.innerWidth - 8) left = window.innerWidth - tw - 8;
  if (top + th > window.innerHeight - 8) top = clientY - th - pad;
  selToolbar.style.left = `${Math.max(8, left)}px`;
  selToolbar.style.top = `${Math.max(8, top)}px`;
}

function refreshRailClips() {
  if (!railClips || !window.DetroitEvidence) return;
  const clips = window.DetroitEvidence.clipsForArticle(articleId);
  if (!clips.length) {
    railClips.innerHTML = `<div class="reader-clips-empty">尚无划词。选中正文投入证据篮；完成后点「取证完毕」。</div>`;
    return;
  }
  railClips.innerHTML = clips
    .map(
      (c) => `
    <button type="button" class="reader-clip-item" data-clip-id="${escapeHtml(c.clipId)}" data-quote="${escapeHtml(
        c.quote
      )}">
      <span class="reader-clip-item__text">${escapeHtml(c.text)}</span>
      <span class="reader-clip-item__meta">${escapeHtml(c.quote.slice(0, 42))}${
        c.quote.length > 42 ? "…" : ""
      }</span>
    </button>`
    )
    .join("");
  railClips.querySelectorAll("[data-clip-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeClipId = btn.getAttribute("data-clip-id") || "";
      const q = btn.getAttribute("data-quote") || "";
      highlightQuote(q);
      showJumpCancelBar(q);
    });
  });
}

function clearHighlights() {
  articleEl.querySelectorAll("mark.reader-hl").forEach((m) => {
    const parent = m.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(m.textContent || ""), m);
    parent.normalize();
  });
}

function normSpace(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function wrapTextRange(node, start, end) {
  const text = node.nodeValue || "";
  const before = text.slice(0, start);
  const mid = text.slice(start, end);
  const after = text.slice(end);
  const frag = document.createDocumentFragment();
  if (before) frag.appendChild(document.createTextNode(before));
  const m = document.createElement("mark");
  m.className = "reader-hl";
  m.textContent = mid;
  frag.appendChild(m);
  if (after) frag.appendChild(document.createTextNode(after));
  node.parentNode.replaceChild(frag, node);
  return m;
}

function markClass() {
  return jumpClipId || jumpQuote ? "reader-hl reader-hl--jump" : "reader-hl";
}

function highlightQuote(quote) {
  clearHighlights();
  const qRaw = String(quote || "").trim();
  const q = normSpace(qRaw);
  if (!q || !articleEl) return false;

  const walker = document.createTreeWalker(articleEl, NodeFilter.SHOW_TEXT, null);
  const nodes = [];
  while (walker.nextNode()) {
    if (walker.currentNode.parentElement?.closest?.("mark.reader-hl")) continue;
    if (walker.currentNode.parentElement?.closest?.(".reader-warn")) continue;
    if (walker.currentNode.parentElement?.closest?.(".reader-sources")) continue;
    nodes.push(walker.currentNode);
  }

  const paint = (node, idx, end) => {
    try {
      const range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, end);
      const mark = document.createElement("mark");
      mark.className = markClass();
      range.surroundContents(mark);
    } catch {
      const m = wrapTextRange(node, idx, end);
      if (m) m.className = markClass();
    }
    const el = articleEl.querySelector("mark.reader-hl");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    return true;
  };

  // Exact match inside a single text node
  for (const node of nodes) {
    const text = node.nodeValue || "";
    let idx = text.indexOf(qRaw);
    if (idx < 0) idx = text.indexOf(q);
    if (idx < 0) {
      const compact = normSpace(text);
      const at = compact.indexOf(q);
      if (at < 0) continue;
      idx = text.indexOf(q.slice(0, Math.min(8, q.length)));
      if (idx < 0) continue;
    }
    const end = idx + Math.min(qRaw.length, text.length - idx);
    return paint(node, idx, end);
  }

  // Cross-node: search flattened text, then mark the covering node that holds the start
  const flat = nodes.map((n) => n.nodeValue || "").join("");
  const flatNorm = normSpace(flat);
  let hit = flat.indexOf(qRaw);
  if (hit < 0) hit = flatNorm.indexOf(q);
  if (hit >= 0) {
    let cursor = 0;
    for (const node of nodes) {
      const len = (node.nodeValue || "").length;
      if (hit < cursor + len) {
        const local = Math.max(0, hit - cursor);
        const take = Math.min(len - local, Math.max(12, Math.min(q.length, len - local)));
        return paint(node, local, local + take);
      }
      cursor += len;
    }
  }

  // Shorter prefixes (avoid recursion clearing successful shorter hits incorrectly)
  for (const len of [24, 16, 12, 8]) {
    if (q.length <= len) continue;
    const sub = q.slice(0, len);
    for (const node of nodes) {
      const text = node.nodeValue || "";
      const idx = text.indexOf(sub);
      if (idx < 0) continue;
      return paint(node, idx, idx + sub.length);
    }
  }
  return false;
}

function resolveJumpQuote() {
  let quote = jumpQuote;
  if (jumpClipId && window.DetroitEvidence) {
    const clip = window.DetroitEvidence.getClips().find((c) => c.clipId === jumpClipId);
    if (clip) {
      quote = clip.quote || quote;
      activeClipId = clip.clipId;
    } else {
      activeClipId = jumpClipId;
    }
  } else if (activeClipId && window.DetroitEvidence) {
    const clip = window.DetroitEvidence.getClips().find((c) => c.clipId === activeClipId);
    if (clip) quote = clip.quote || quote;
  }
  return quote;
}

function applyJumpHighlight() {
  const quote = resolveJumpQuote();
  if (!quote) return false;
  const run = () => {
    const ok = highlightQuote(quote);
    if (ok && (activeClipId || jumpClipId)) showJumpCancelBar(quote);
    return ok;
  };
  requestAnimationFrame(() => {
    if (run()) return;
    window.setTimeout(() => {
      if (run()) return;
      window.setTimeout(run, 400);
    }, 120);
  });
  return true;
}

function ensureTutProbeBanner() {
  if (!tutProbe) return;
  let bar = document.getElementById("tut-probe-banner");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "tut-probe-banner";
    bar.className = "tut-probe-banner";
    bar.setAttribute("role", "status");
    const stage = document.querySelector(".reader-stage");
    if (stage) stage.insertBefore(bar, stage.firstChild);
    else document.body.prepend(bar);
  }
  bar.textContent =
    "教学 · 划词取证：在正文拖选一段文字 → 点「投入证据篮」。投入后可关窗回简报。";
}

function renderTagsAndBody(doc, bodyMd, fromPaste) {
  return (
    (fromPaste ? "" : renderTags(doc)) +
    renderBody(bodyMd) +
    (fromPaste ? "" : renderSourceLinks(doc))
  );
}

function applyDoc(doc, { fromPaste, waiting } = {}) {
  currentDoc = doc;
  const structured = doc.structured || {};
  const displayTitle = structured.headline || doc.title || "未命名条目";
  document.title = `${displayTitle} // buye`;
  titleEl.textContent = displayTitle;
  bylineEl.textContent = [
    structured.byline || null,
    doc.sourceName || doc.sourceId || "SOURCE",
    doc.fetchedAt ? `FETCH ${doc.fetchedAt.slice(0, 19).replace("T", " ")}` : null,
    doc.method ? `VIA ${doc.method}` : null,
    structured.removedNoise ? "CLEANED" : null,
    fromPaste ? "LOCAL PASTE" : null,
  ]
    .filter(Boolean)
    .join("  ·  ");

  const status = fromPaste ? "ok" : doc.status || "failed";
  const completeness = fromPaste ? "MANUAL" : doc.completeness || status.toUpperCase();
  statusEl.textContent = waiting ? "WAITING" : completeness;
  crumb.textContent = `PATH: READ > ${doc.id || "UNKNOWN"}`;
  if (kickerEl) {
    kickerEl.textContent = waiting
      ? "[ READING SHELL ] AWAITING EXTRACT"
      : probeMode
        ? "[ READING SHELL ] PROBE MODE · 划词取证"
        : "[ READING SHELL ]";
  }

  btnOrigin.href = doc.url || "#";
  btnOrigin.style.visibility = doc.url ? "visible" : "hidden";

  const charLabel = structured.removedNoise
    ? `${structured.cleanCharCount ?? doc.charCount} (raw ${structured.rawCharCount})`
    : String(doc.charCount ?? (doc.markdown || "").length);

  const clipN = window.DetroitEvidence ? window.DetroitEvidence.clipsForArticle(articleId).length : 0;

  railMeta.innerHTML = `
    <div><strong>ID</strong>${escapeHtml(doc.id || "—")}</div>
    <div><strong>STATUS</strong><span class="badge ${badgeClass(
      waiting ? "partial" : status
    )}">${escapeHtml(waiting ? "WAITING" : completeness)}</span></div>
    <div><strong>CHARS</strong>${escapeHtml(charLabel)}</div>
    <div><strong>SOURCE</strong>${escapeHtml(doc.sourceName || "—")}</div>
    <div><strong>METHOD</strong>${escapeHtml(fromPaste ? "manual-paste" : doc.method || "—")}</div>
    <div><strong>CLIPS</strong>${escapeHtml(String(clipN))}</div>
    ${
      structured.tags?.length
        ? `<div><strong>TAGS</strong>${escapeHtml(structured.tags.join(" · "))}</div>`
        : ""
    }
  `;

  const bodyMd =
    (fromPaste ? doc.markdown : structured.body || doc.markdown) || doc.summary || "";
  currentBody = bodyMd;

  const needsFetch =
    waiting ||
    (!fromPaste &&
      (status !== "ok" ||
        !bodyMd ||
        doc.method === "rss-summary" ||
        doc.method === "none"));

  const staleVsBrief =
    !fromPaste &&
    expectUrl &&
    doc.url &&
    String(doc.url).replace(/\/$/, "").toLowerCase() !==
      String(expectUrl).replace(/\/$/, "").toLowerCase();

  const warn = fromPaste
    ? `<div class="reader-warn" style="color:var(--green);border-color:rgba(74,246,38,.35)">正在显示你保存的本地补全正文。</div>`
    : staleVsBrief
      ? `<div class="reader-warn">
          <div>摘录与简报不同步：简报是「${escapeHtml(expectTitle || "新条目")}」，本地仍是旧文「${escapeHtml(
            doc.title || ""
          )}」。</div>
          <div class="reader-warn__cmd">请重新抓取本篇：</div>
          <code class="reader-code">${escapeHtml(fetchCommand(doc.id || articleId))}</code>
          <div class="reader-warn__hint">跑完后点「重新装载摘录」。也可先打开原始链接核对。</div>
        </div>`
      : needsFetch
      ? `<div class="reader-warn">
          <div>正文摘录未就绪或偏薄（${escapeHtml(doc.warning || completeness)}）。</div>
          <div class="reader-warn__cmd">在项目根目录运行：</div>
          <code class="reader-code">${escapeHtml(fetchCommand(doc.id || articleId))}</code>
          <div class="reader-warn__hint">也可点侧栏「复制抓取命令」。跑完后本页会自动刷新；或对照原始链接 / 下方粘贴补全。</div>
        </div>`
      : "";

  // Prefer brief identity when extract is stale so the shell matches selection.
  if (staleVsBrief && expectTitle) {
    titleEl.textContent = expectTitle;
    document.title = `${expectTitle} // buye`;
  }
  if (staleVsBrief && expectUrl) {
    btnOrigin.href = expectUrl;
    btnOrigin.style.visibility = "visible";
  }

  articleEl.innerHTML = warn + renderTagsAndBody(doc, bodyMd, fromPaste);
  setPolling(Boolean((needsFetch || staleVsBrief) && !fromPaste));
  refreshRailClips();
  ensureTutProbeBanner();
  // 回跳摘录：只要有正文就尝试标出（含偏薄 / summary 回退）
  if ((jumpClipId || jumpQuote || activeClipId) && bodyMd) applyJumpHighlight();
}

async function load({ silent } = {}) {
  if (!articleId) {
    statusEl.textContent = "NO ID";
    titleEl.textContent = "缺少文章 id";
    setFetchCmd("");
    setPolling(false);
    articleEl.innerHTML = `<p class="reader-warn">缺少 <code class="reader-code">?id=</code>。请从简报 Decision Node 点「打开阅读壳」。</p>
      <p class="reader-warn__hint">若地址栏是 <code class="reader-code">/reader</code> 且无参数，多半是浏览器缓存了旧的 301 跳转；请关掉该窗，硬刷新简报后再开。</p>
      <p><a class="btn btn--primary" href="/index.html">← 回简报首页</a></p>`;
    return;
  }

  setFetchCmd(articleId);
  const pasted = localStorage.getItem(pasteKey(articleId));
  if (pasted && !silent) pasteField.value = pasted;

  try {
    const res = await fetch(`data/articles/${encodeURIComponent(articleId)}.json?ts=${Date.now()}`);
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: res.status });
    const doc = await res.json();
    const fp = `${doc.fetchedAt}|${doc.cleanedAt || ""}|${doc.charCount}|${doc.method}|${doc.status}`;
    if (silent && fp === lastFingerprint) {
      refreshRailClips();
      if (jumpClipId || jumpQuote || activeClipId) applyJumpHighlight();
      return;
    }
    lastFingerprint = fp;
    if (pasted && pasted.trim()) {
      applyDoc({ ...doc, markdown: pasted, charCount: pasted.length }, { fromPaste: true });
    } else {
      applyDoc(doc);
    }
  } catch (err) {
    statusEl.textContent = "LOAD ERR";
    try {
      const briefRes = await fetch(`data/brief.json?ts=${Date.now()}`);
      if (!briefRes.ok) throw new Error("brief unreachable");
      const brief = await briefRes.json();
      let found = null;
      for (const s of brief.sections || []) {
        found = (s.articles || []).find((a) => a.id === articleId);
        if (found) {
          found = { ...found, sourceName: found.sourceName || s.sourceName, sectionId: s.id };
          break;
        }
      }
      if (!found) throw new Error("not in brief");

      let knownOnServer = false;
      try {
        const idxRes = await fetch(`data/articles/index.json?ts=${Date.now()}`);
        if (idxRes.ok) {
          const idx = await idxRes.json();
          knownOnServer = (idx.items || []).some((x) => x.id === articleId && x.status === "ok");
        }
      } catch {
        /* ignore */
      }

      const markdown = pasted?.trim() || found.summary || "";
      const httpHint =
        err && err.code
          ? `读 data/articles/${articleId}.json 失败（HTTP ${err.code}）。`
          : `读 data/articles/${articleId}.json 失败（服务未开或路径不对）。`;
      applyDoc(
        {
          id: found.id,
          url: found.url,
          title: found.title,
          sourceName: found.sourceName,
          sectionId: found.sectionId,
          summary: found.summary,
          markdown,
          method: pasted?.trim() ? "manual-paste" : "rss-summary",
          status: pasted?.trim() ? "ok" : "failed",
          completeness: pasted?.trim() ? "MANUAL" : knownOnServer ? "FILE EXISTS?" : "NO EXTRACT",
          charCount: markdown.length,
          warning: knownOnServer
            ? `${httpHint} 索引里已有成功摘录，请确认 npm run serve 在跑，然后点「重新装载摘录」。`
            : `${httpHint} 若尚未抓取，运行：npm run fetch:articles -- ${articleId}`,
        },
        { fromPaste: Boolean(pasted?.trim()), waiting: !pasted?.trim() }
      );
    } catch {
      if (!silent) {
        titleEl.textContent = "装载失败";
        articleEl.innerHTML = `<p class="reader-warn">无法加载摘录。请确认本机已运行 <code class="reader-code">npm run serve</code>，并打开 http://localhost:5177/shell-reader.html?id=${escapeHtml(
          articleId
        )}。磁盘上可能已有文件，只是页面读不到。</p>`;
      }
      setPolling(true, "服务连不上时会一直重试…先启动 npm run serve");
    }
  }
}

async function copyFetchCmd() {
  const cmd = fetchCommand(articleId || "<id>");
  try {
    await navigator.clipboard.writeText(cmd);
    const btn = document.getElementById("btn-copy-fetch");
    if (btn) {
      const old = btn.textContent;
      btn.textContent = "已复制";
      setTimeout(() => (btn.textContent = old), 1200);
    }
  } catch {
    window.prompt("复制这条命令：", cmd);
  }
}

function onArticleMouseUp(ev) {
  if (!probeMode || !articleId) return;
  if (ev.target?.closest?.("#sel-toolbar")) return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    // 回跳撤销条保留到用户点「取消并删除 clip」
    if (!activeClipId) hideSelToolbarFull();
    return;
  }
  const quote = sel.toString().replace(/\s+/g, " ").trim();
  if (quote.length < 2 || quote.length > 200) {
    hideSelToolbar();
    return;
  }
  // selection must be inside article
  if (!articleEl.contains(sel.anchorNode)) {
    hideSelToolbar();
    return;
  }
  showSelToolbar(quote, ev.clientX, ev.clientY);
}

function commitClip() {
  if (!window.DetroitEvidence || !pendingQuote || !currentDoc) return;
  const label = selLabel?.value?.trim() || pendingQuote;
  const result = window.DetroitEvidence.addClip({
    quote: pendingQuote,
    text: label,
    articleId: currentDoc.id || articleId,
    articleTitle: currentDoc.structured?.headline || currentDoc.title || "",
    url: currentDoc.url || "",
    sourceId: currentDoc.sourceId || currentDoc.sectionId || "",
    sourceName: currentDoc.sourceName || "",
    sectionId: currentDoc.sectionId || currentDoc.sourceId || "",
    body: currentBody,
    kind: "highlight",
  });
  hideSelToolbarFull();
  window.getSelection()?.removeAllRanges();
  if (!result.ok) {
    if (result.reason === "full") {
      window.alert(`证据篮 clips 最多 ${window.DetroitEvidence.CLIP_MAX} 条。`);
    } else if (result.reason === "dup") {
      window.alert("这条摘录已在篮中。");
    }
    return;
  }
  refreshRailClips();
  activeClipId = result.clip.clipId;
  highlightQuote(pendingQuote || result.clip.quote);
  if (railMeta) {
    const clipN = window.DetroitEvidence.clipsForArticle(articleId).length;
    railMeta.querySelectorAll("div").forEach((el) => {
      if (el.querySelector("strong")?.textContent === "CLIPS") {
        el.innerHTML = `<strong>CLIPS</strong>${escapeHtml(String(clipN))}`;
      }
    });
  }
  if (tutProbe) {
    const bar = document.getElementById("tut-probe-banner");
    if (bar) bar.textContent = "已投入证据篮。可关窗回简报；教学会自动前进。";
  }
}

function closeReaderWindow() {
  try {
    window.close();
  } catch {
    /* ignore */
  }
  setTimeout(() => {
    if (!window.closed) {
      window.alert("浏览器未允许自动关窗。请手动关闭本页，回到简报继续（关系树 / 概念层）。");
    }
  }, 180);
}

function finishProbeAndClose() {
  const n = window.DetroitEvidence?.clipsForArticle?.(articleId)?.length || 0;
  if (!n && !window.confirm("还没有划词投入证据篮。确定取证完毕并关闭？")) return;
  hideSelToolbar();
  try {
    window.getSelection()?.removeAllRanges();
  } catch {
    /* ignore */
  }
  closeReaderWindow();
}

btnProbe?.addEventListener("click", () => setProbeMode(!probeMode));
document.getElementById("btn-probe-done")?.addEventListener("click", () => finishProbeAndClose());
document.getElementById("btn-clip-add")?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  e.stopPropagation();
});
document.getElementById("btn-clip-add")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  commitClip();
});
document.getElementById("btn-clip-cancel")?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  e.stopPropagation();
});
document.getElementById("btn-clip-cancel")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  cancelClipUi();
});
articleEl.addEventListener("mouseup", onArticleMouseUp);

function syncClipsFromStore() {
  refreshRailClips();
  if (railMeta && currentDoc) {
    const clipN = window.DetroitEvidence?.clipsForArticle?.(articleId)?.length || 0;
    // Update CLIPS count line without full re-render of article body
    const nodes = railMeta.querySelectorAll("div");
    nodes.forEach((el) => {
      if (el.querySelector("strong")?.textContent === "CLIPS") {
        el.innerHTML = `<strong>CLIPS</strong>${escapeHtml(String(clipN))}`;
      }
    });
  }
  // 同步时不要丢掉回跳/当前摘录色块
  if (jumpClipId || jumpQuote || activeClipId) {
    applyJumpHighlight();
  }
}

window.addEventListener("detroit-evidence-change", () => syncClipsFromStore());

// 其他窗口（简报页）清空篮子时同步侧栏
window.addEventListener("storage", (e) => {
  if (!window.DetroitEvidence) return;
  const keys = [
    window.DetroitEvidence.CLIPS_KEY,
    window.DetroitEvidence.EDGES_KEY,
    window.DetroitEvidence.CONCEPTS_KEY,
    "detroit-evidence-clips-tick",
  ];
  // e.key === null means clear(); also accept our tick bump
  if (e.key && !keys.includes(e.key)) return;
  syncClipsFromStore();
});

try {
  const bus = new BroadcastChannel("detroit-evidence");
  bus.addEventListener("message", () => syncClipsFromStore());
} catch {
  /* ignore */
}

window.addEventListener("focus", () => syncClipsFromStore());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncClipsFromStore();
});

document.getElementById("btn-reload").addEventListener("click", () => load());
document.getElementById("btn-close").addEventListener("click", () => closeReaderWindow());
document.getElementById("btn-copy-fetch")?.addEventListener("click", () => copyFetchCmd());
document.getElementById("btn-save-paste").addEventListener("click", () => {
  if (!articleId) return;
  localStorage.setItem(pasteKey(articleId), pasteField.value);
  load();
});
document.getElementById("btn-clear-paste").addEventListener("click", () => {
  if (!articleId) return;
  localStorage.removeItem(pasteKey(articleId));
  pasteField.value = "";
  load();
});

// 取证模式默认开启（含回跳进入）
setProbeMode(true);
load();
