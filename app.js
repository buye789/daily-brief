const FALLBACK_BRIEF = {
  date: "DEMO",
  headline: "把检索变成行动",
  lede: "今日简报还没生成。稍后再来，或先走一遍新手教学熟悉操作。",
  sections: [
    {
      id: "tech",
      tag: "板块 // 科技·AI",
      title: "等待今日信源",
      summary: "正式数据就绪后，这里会按信源分板块展示头条与条目。",
      teaser: "要先看交互流程吗？",
      options: [
        { id: "t1", label: "拆解核心概念", outcome: "产出：概念卡" },
        { id: "t2", label: "写最小复现实验", outcome: "产出：五分钟小成果 + 结构化项目案" },
        { id: "t3", label: "对比两个方案", outcome: "产出：对照表" },
      ],
      articles: [],
    },
  ],
  meta: { usedLlm: false, okSources: 0, totalSources: 0 },
};

let BRIEF = FALLBACK_BRIEF;

const BASKET_MAX = 8;

const state = {
  screen: "boot",
  sectionId: null,
  optionId: null,
  selectedArticleIds: [],
  customText: "",
  prompt: "",
  prompts: [],
  path: ["IDLE"],
  dataStatus: "loading",
  basketOpen: false,
  evidenceBasket: [],
  modeReturn: "boot",
  edgeDraft: { from: "", to: "", type: "supports" },
  llmSuggestions: [],
  conceptExpandId: null,
  kgExpandId: null,
  kgHighlightIds: [],
  kgDispatch: null, // { state, message, graphUrl, wikiUrl, taskId, ... }
  schedule: {
    enabled: true,
    at: "09:00",
    tz: "Asia/Shanghai",
    windowMinutes: 15,
  },
  scheduleNext: null,
  scheduleStamp: null,
  scheduleGate: null,
  scheduleMsg: "",
  scheduleMsgKind: "", // ok | err | ""
  bridgeDown: false,
  bootEnterAnim: false,
  tutorial: {
    /** @type {null | string} brief | basket | reltree */
    chapterId: null,
    guideIndex: -1,
    cleared: [], // chapter ids
    practice: false,
    feedback: "", // ok flash text
    feedbackOn: false,
  },
};

const stage = document.getElementById("stage");
const crumb = document.getElementById("path-crumb");
const clockEl = document.getElementById("clock");
const dateEl = document.getElementById("date-label");

let kgStatusTimer = null;
let scheduleTickTimer = null;
let kgPollFailCount = 0;
const KG_POLL_FAIL_LIMIT = 3;

const linkStatusEl = document.getElementById("link-status");

function updateLinkStatus(kind = "auto") {
  if (!linkStatusEl) return;
  let linkState = kind;
  let label = "LINK STABLE";
  if (kind === "auto") {
    if (state.dataStatus === "loading") {
      linkState = "loading";
      label = "LINK…";
    } else if (state.dataStatus === "missing") {
      linkState = "demo";
      label = "DEMO DATA";
    } else if (state.bridgeDown) {
      linkState = "down";
      label = "BRIDGE DOWN";
    } else {
      linkState = "live";
      label = "LINK STABLE";
    }
  } else if (kind === "down") {
    label = "BRIDGE DOWN";
  } else if (kind === "demo") {
    label = "DEMO DATA";
  } else if (kind === "loading") {
    label = "LINK…";
  }
  linkStatusEl.dataset.state = linkState;
  linkStatusEl.innerHTML = `<i></i> ${label}`;
}

const TX_TZ_OPTIONS = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "America/Los_Angeles",
  "America/New_York",
  "Europe/London",
  "UTC",
];

const TX_PRESETS = ["07:30", "08:00", "09:00", "09:30", "12:00", "18:00", "21:00"];

function parseAt(at) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(at || "09:00"));
  const hour = m ? Math.min(23, Math.max(0, Number(m[1]))) : 9;
  const minute = m ? Math.min(59, Math.max(0, Number(m[2]))) : 0;
  return {
    hour,
    minute,
    at: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
  };
}

function zonedNowParts(tz) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz || "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const map = {};
  for (const p of fmt.formatToParts(new Date())) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function bumpScheduleClock(unit, delta) {
  const cur = parseAt(state.schedule.at);
  if (unit === "hour") {
    cur.hour = (cur.hour + delta + 24) % 24;
  } else {
    cur.minute = (cur.minute + delta + 60) % 60;
  }
  state.schedule.at = `${String(cur.hour).padStart(2, "0")}:${String(cur.minute).padStart(2, "0")}`;
  state.scheduleMsg = "";
  state.scheduleMsgKind = "";
}

function computeCountdownLabel() {
  const s = state.schedule;
  if (!s?.enabled) return { text: "播报已关闭", cls: "is-off" };
  const parts = zonedNowParts(s.tz);
  const target = parseAt(s.at);
  let dayOffset = 0;
  const nowMin = parts.hour * 60 + parts.minute;
  const tgtMin = target.hour * 60 + target.minute;
  if (nowMin > tgtMin || (nowMin === tgtMin && parts.second > 0)) dayOffset = 1;
  if (state.scheduleStamp?.date === parts.date && nowMin >= tgtMin) dayOffset = 1;

  let remain =
    dayOffset * 24 * 3600 +
    (tgtMin * 60 - (parts.hour * 3600 + parts.minute * 60 + parts.second));
  if (remain < 0) remain += 24 * 3600;
  const hh = String(Math.floor(remain / 3600)).padStart(2, "0");
  const mm = String(Math.floor((remain % 3600) / 60)).padStart(2, "0");
  const ss = String(remain % 60).padStart(2, "0");
  const inWindow =
    nowMin >= tgtMin && nowMin < tgtMin + (Number(s.windowMinutes) || 15);
  if (inWindow && state.scheduleStamp?.date !== parts.date) {
    return { text: `已到点 · 等待云端推送 · ${s.at} ${s.tz}`, cls: "is-live" };
  }
  return { text: `距下次播报 ${hh}:${mm}:${ss} · ${s.at}`, cls: "" };
}

function stopScheduleTick() {
  if (scheduleTickTimer) {
    clearInterval(scheduleTickTimer);
    scheduleTickTimer = null;
  }
}

function startScheduleTick() {
  stopScheduleTick();
  scheduleTickTimer = setInterval(() => {
    if (state.screen !== "schedule") {
      stopScheduleTick();
      return;
    }
    const el = document.getElementById("tx-countdown");
    if (!el) return;
    const c = computeCountdownLabel();
    el.className = `tx-countdown ${c.cls}`.trim();
    el.innerHTML = `<span class="tx-countdown__dot" aria-hidden="true"></span><span>${escapeHtml(
      c.text
    )}</span>`;
  }, 1000);
}

async function loadSchedule() {
  try {
    const res = await fetch(`/api/schedule?ts=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json?.schedule) {
      state.schedule = {
        enabled: json.schedule.enabled !== false,
        at: parseAt(json.schedule.at).at,
        tz: json.schedule.tz || "Asia/Shanghai",
        windowMinutes: json.schedule.windowMinutes || 15,
      };
    }
    state.scheduleNext = json?.next || null;
    state.scheduleStamp = json?.stamp || null;
    state.scheduleGate = json?.gate || null;
    return json;
  } catch {
    try {
      const res = await fetch(`data/schedule.json?ts=${Date.now()}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        state.schedule = {
          enabled: json.enabled !== false,
          at: parseAt(json.at).at,
          tz: json.tz || "Asia/Shanghai",
          windowMinutes: json.windowMinutes || 15,
        };
      }
    } catch {
      /* keep defaults */
    }
    return null;
  }
}

async function saveSchedule() {
  state.scheduleMsg = "ARMING…";
  state.scheduleMsgKind = "";
  render();
  try {
    const res = await fetch("/api/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: state.schedule.enabled,
        at: parseAt(state.schedule.at).at,
        tz: state.schedule.tz,
        windowMinutes: state.schedule.windowMinutes || 15,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.ok === false) {
      throw new Error(json.error || `HTTP ${res.status}`);
    }
    if (json.schedule) {
      state.schedule = {
        enabled: json.schedule.enabled !== false,
        at: parseAt(json.schedule.at).at,
        tz: json.schedule.tz || "Asia/Shanghai",
        windowMinutes: json.schedule.windowMinutes || 15,
      };
    }
    state.scheduleNext = json.next || null;
    state.scheduleStamp = json.stamp || null;
    state.scheduleGate = json.gate || null;
    state.scheduleMsg = `已保存 · 每天 ${state.schedule.at}（${state.schedule.tz}）`;
    state.scheduleMsgKind = "ok";
  } catch (err) {
    state.scheduleMsg = `保存失败 · 请确认本机服务已打开`;
    state.scheduleMsgKind = "err";
  }
  render();
}

async function refreshKgStatus() {
  try {
    const res = await fetch(`/api/kg-status?ts=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json?.status) state.kgDispatch = json.status;
    kgPollFailCount = 0;
    if (state.bridgeDown) {
      state.bridgeDown = false;
      updateLinkStatus("auto");
    }
    return json?.status || null;
  } catch {
    kgPollFailCount += 1;
    return null;
  }
}

function stopKgStatusPoll() {
  if (kgStatusTimer) {
    clearInterval(kgStatusTimer);
    kgStatusTimer = null;
  }
  kgPollFailCount = 0;
}

function startKgStatusPoll() {
  stopKgStatusPoll();
  kgStatusTimer = setInterval(async () => {
    if (state.screen !== "kg") {
      stopKgStatusPoll();
      return;
    }
    const prev = state.kgDispatch?.state;
    const status = await refreshKgStatus();
    if (!status) {
      if (kgPollFailCount >= KG_POLL_FAIL_LIMIT) {
        state.bridgeDown = true;
        state.kgDispatch = {
          ...(state.kgDispatch || {}),
          state: "error",
          message: "状态轮询失败 · 确认本机已运行 npm run serve",
        };
        updateLinkStatus("down");
        stopKgStatusPoll();
        render();
      }
      return;
    }
    if (status.state !== prev) render();
    if (status.state === "done" || status.state === "error" || status.state === "idle") {
      stopKgStatusPoll();
    }
  }, 2000);
}

function tick() {
  const now = new Date();
  clockEl.textContent = now.toTimeString().slice(0, 8);
}
tick();
setInterval(tick, 1000);

function pushPath(label) {
  if (state.path[0] === "IDLE") state.path = [];
  state.path.push(label);
  renderPathCrumb();
}

const PATH_CRUMB_MAX = 7;

function isTutorialPathToken(token) {
  const t = String(token || "").trim().toUpperCase();
  return t === "TUTORIAL" || t.startsWith("TUTORIAL_");
}

function findSectionByPathToken(token) {
  const t = String(token || "").trim().toUpperCase();
  if (!t) return null;
  return (BRIEF.sections || []).find((s) => String(s.id).toUpperCase() === t) || null;
}

/** Map a PATH token to a navigable screen target. */
function resolvePathJump(token) {
  const raw = String(token || "").trim();
  const t = raw.toUpperCase();
  if (!t || t === "IDLE") return { screen: "boot" };
  if (t === "BOOT" || t === "PAUSE_BOOT") return { screen: "boot" };
  if (isTutorialPathToken(t)) {
    return { screen: "tutorial", clearGuide: true };
  }
  if (t === "BRIEF") return { screen: "brief", exitGuide: true };
  if (t === "TX_SCHEDULE" || t === "SCHEDULE") return { screen: "schedule", exitGuide: true };
  if (t === "LONG_TERM_KG" || t === "KG") return { screen: "kg", exitGuide: true };
  if (t === "PATH_GRAPH" || t === "CONCEPTS") return { screen: "pathgraph", exitGuide: true };
  if (t === "RELATION_TREE" || t === "RELTREE") return { screen: "reltree", exitGuide: true };
  if (t === "BASKET") {
    return {
      screen: state.sectionId ? "confirm" : "brief",
      basketOpen: true,
      exitGuide: true,
    };
  }
  if (t === "READER" || /^READER_\d+$/.test(t)) {
    return { screen: "confirm", exitGuide: true };
  }
  if (t === "CONFIRM") return { screen: "confirm", exitGuide: true };
  if (t === "MERGE" || t === "SPLIT" || t === "OPTIONS") {
    return { screen: "options", exitGuide: true };
  }
  if (t === "DONE" || t === "SKIPPED" || t === "EXECUTE" || t === "PATH LOCKED") {
    return { screen: "done", exitGuide: true };
  }
  if (t === "PROMPT") return { screen: "prompt", exitGuide: true };

  const section = findSectionByPathToken(t);
  if (section) {
    return { screen: "confirm", sectionId: section.id, exitGuide: true };
  }

  // Option labels / custom prompt crumbs → prompt if content exists, else options.
  if (String(state.prompt || "").trim() || (state.prompts && state.prompts.length)) {
    return { screen: "prompt", exitGuide: true };
  }
  return { screen: "options", exitGuide: true };
}

function pathJumpAllowed(token, isLast) {
  if (isLast) return false;
  if (!resolvePathJump(token)) return false;
  if (isGuiding()) return isTutorialPathToken(token);
  return true;
}

function renderPathCrumb() {
  if (!crumb) return;
  const path = state.path?.length ? state.path : ["IDLE"];
  const n = path.length;
  let start = 0;
  let ellipsis = false;
  if (n > PATH_CRUMB_MAX) {
    ellipsis = true;
    start = n - (PATH_CRUMB_MAX - 1);
  }

  const bits = ['<span class="path-crumb__label">PATH:</span>'];
  if (ellipsis) {
    bits.push('<span class="path-crumb__ellipsis" title="earlier steps hidden">…</span>');
  }

  for (let i = start; i < n; i++) {
    const token = String(path[i]);
    const isLast = i === n - 1;
    const showSep = ellipsis || i > start;
    if (showSep) bits.push('<span class="path-crumb__sep" aria-hidden="true">&gt;</span>');

    if (pathJumpAllowed(token, isLast)) {
      bits.push(
        `<button type="button" class="path-crumb__seg path-crumb__seg--jump" data-path-index="${i}" title="回到 ${escapeHtml(token)}">${escapeHtml(token)}</button>`
      );
    } else {
      const cls = isLast ? "path-crumb__seg path-crumb__seg--current" : "path-crumb__seg path-crumb__seg--muted";
      bits.push(`<span class="${cls}">${escapeHtml(token)}</span>`);
    }
  }

  crumb.classList.add("path-crumb");
  crumb.innerHTML = bits.join("");
}

function jumpPathTo(index) {
  if (!Number.isInteger(index) || index < 0 || index >= state.path.length - 1) return;
  const token = state.path[index];
  if (!pathJumpAllowed(token, false)) return;

  const jump = resolvePathJump(token);
  if (!jump?.screen) return;

  state.path = state.path.slice(0, index + 1);
  state.basketOpen = Boolean(jump.basketOpen);

  if (jump.clearGuide || jump.screen === "tutorial") {
    state.tutorial.practice = false;
    state.tutorial.guideIndex = -1;
    state.tutorial.chapterId = jump.screen === "tutorial" ? null : state.tutorial.chapterId;
    state.tutorial.feedbackOn = false;
    state.basketOpen = false;
  } else if (jump.exitGuide && isGuiding()) {
    state.tutorial.practice = false;
    state.tutorial.guideIndex = -1;
    state.tutorial.feedbackOn = false;
    state.basketOpen = false;
  }

  if (jump.sectionId) {
    state.sectionId = jump.sectionId;
  }

  stopKgStatusPoll();
  if (jump.screen !== "schedule") stopScheduleTick();

  if (jump.screen === "boot") {
    state.screen = "boot";
    state.bootEnterAnim = true;
    render();
    return;
  }

  if (jump.screen === "confirm" && !state.sectionId) {
    demoSeedForModes();
  }

  if ((jump.screen === "options" || jump.screen === "prompt") && !state.sectionId) {
    state.screen = "brief";
  } else {
    state.screen = jump.screen;
  }

  if (jump.screen === "schedule") {
    state.scheduleMsg = "";
    state.scheduleMsgKind = "";
    loadSchedule().finally(() => render());
    return;
  }

  render();
}

if (crumb) {
  crumb.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-path-index]");
    if (!btn || !crumb.contains(btn)) return;
    e.preventDefault();
    const index = Number(btn.getAttribute("data-path-index"));
    if (!Number.isFinite(index)) return;
    jumpPathTo(index);
  });
}

function flashLock() {
  const el = document.createElement("div");
  el.className = "lock-flash is-on";
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 560);
}

let personaCutBusy = false;

function playPersonaCut(onMid) {
  const cut = document.getElementById("persona-cut");
  const pauseBtn = document.getElementById("btn-pause");
  if (!cut || personaCutBusy) {
    onMid?.();
    return Promise.resolve();
  }
  personaCutBusy = true;
  document.body.classList.add("is-persona-cutting");
  pauseBtn?.classList.add("is-hot");
  cut.hidden = false;
  cut.classList.remove("is-on");
  // reflow so animation restarts
  void cut.offsetWidth;
  cut.classList.add("is-on");

  return new Promise((resolve) => {
    window.setTimeout(() => {
      try {
        onMid?.();
      } catch (err) {
        console.error(err);
      }
    }, 260);
    window.setTimeout(() => {
      cut.classList.remove("is-on");
      cut.hidden = true;
      document.body.classList.remove("is-persona-cutting");
      pauseBtn?.classList.remove("is-hot");
      personaCutBusy = false;
      resolve();
    }, 560);
  });
}

/** Soft pause → BOOT hub (keep evidence). hard=true wipes session like 系统重启. */
function summonBoot({ hard = false } = {}) {
  if (personaCutBusy) return;
  // Already on boot menu — do nothing (no pause-on-pause).
  if (state.screen === "boot" && !hard) return;
  playPersonaCut(() => {
    stopKgStatusPoll();
    stopScheduleTick();
    state.tutorial.practice = false;
    state.tutorial.guideIndex = -1;
    state.tutorial.chapterId = null;
    if (hard) {
      state.sectionId = null;
      state.optionId = null;
      state.selectedArticleIds = [];
      state.basketOpen = false;
      state.evidenceBasket = [];
      state.prompts = [];
      state.prompt = "";
      state.customText = "";
      state.path = ["IDLE"];
    } else {
      state.basketOpen = false;
      if (state.path[0] === "IDLE" && state.path.length === 1) {
        state.path = ["BOOT"];
      } else if (!state.path.includes("PAUSE_BOOT")) {
        pushPath("PAUSE_BOOT");
      }
    }
    state.screen = "boot";
    state.bootEnterAnim = true;
    render();
  });
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function currentSection() {
  return BRIEF.sections.find((s) => s.id === state.sectionId);
}

function selectedArticles() {
  const section = currentSection();
  const all = section?.articles || [];
  if (!state.selectedArticleIds.length) return [];
  return all.filter((a) => state.selectedArticleIds.includes(a.id));
}

function findArticleAnywhere(id) {
  for (const s of BRIEF.sections || []) {
    const hit = (s.articles || []).find((a) => a.id === id);
    if (hit) return { article: hit, section: s };
  }
  return null;
}

function syncSelectionFromBasket() {
  const sid = state.sectionId;
  if (!sid) {
    state.selectedArticleIds = [];
    return;
  }
  state.selectedArticleIds = state.evidenceBasket
    .filter((e) => e.sectionId === sid)
    .map((e) => e.id);
}

/**
 * Re-entering 议题确认 from a brief section card should start clean.
 * Keep picks only when a tutorial mid-flow step explicitly needs them.
 */
function shouldPreserveArticleSelectionOnSectionEnter() {
  if (!isGuiding()) return false;
  const g = guideStep();
  if (!g) return false;
  if (g.setup === "confirm-with-selection" || g.setup === "options-ready") return true;
  // select-read mid-flow (and confirm steps that already established picks)
  if (
    g.id === "brief-select-read" ||
    g.id === "brief-open-reader" ||
    g.id === "brief-first-step"
  ) {
    return state.selectedArticleIds.length >= 2;
  }
  return false;
}

function upsertBasketArticle(article, section) {
  if (!article?.id) return;
  if (state.evidenceBasket.some((e) => e.id === article.id)) return;
  if (state.evidenceBasket.length >= BASKET_MAX) {
    window.alert(`证据篮最多 ${BASKET_MAX} 条，先移除再添加。`);
    return false;
  }
  state.evidenceBasket.push({
    id: article.id,
    title: article.title,
    url: article.url,
    sourceId: article.sourceId || section?.id,
    sourceName: article.sourceName || section?.sourceName || section?.title,
    sectionId: section?.id || article.sourceId,
    addedAt: Date.now(),
  });
  // Weak clip from article title so 整篇勾选 also feeds keyword graph.
  if (window.DetroitEvidence) {
    const quote = (article.summary || article.title || "").slice(0, 120);
    window.DetroitEvidence.addClip({
      quote,
      text: window.DetroitEvidence.normalizeText(article.title || quote),
      articleId: article.id,
      articleTitle: article.title,
      url: article.url,
      sourceId: article.sourceId || section?.id,
      sourceName: article.sourceName || section?.sourceName || section?.title,
      sectionId: section?.id || article.sourceId,
      body: quote,
      kind: "article-weak",
    });
  }
  return true;
}

function removeBasketId(id) {
  state.evidenceBasket = state.evidenceBasket.filter((e) => e.id !== id);
}

function mergeSelectionIntoBasket() {
  const section = currentSection();
  for (const a of selectedArticles()) {
    upsertBasketArticle(a, section);
  }
}

function toggleArticleSelection(id) {
  const section = currentSection();
  const article = (section?.articles || []).find((a) => a.id === id);
  const on = state.selectedArticleIds.includes(id);
  if (on) {
    state.selectedArticleIds = state.selectedArticleIds.filter((x) => x !== id);
    if (state.basketOpen) removeBasketId(id);
  } else {
    state.selectedArticleIds = [...state.selectedArticleIds, id];
    if (state.basketOpen && article) upsertBasketArticle(article, section);
  }
}

function setSectionSelection(ids, { writeBasket } = { writeBasket: state.basketOpen }) {
  const section = currentSection();
  const prev = new Set(state.selectedArticleIds);
  const next = new Set(ids);
  state.selectedArticleIds = [...next];
  if (!writeBasket || !section) return;
  for (const id of prev) {
    if (!next.has(id)) removeBasketId(id);
  }
  for (const id of next) {
    const article = (section.articles || []).find((a) => a.id === id);
    if (article) upsertBasketArticle(article, section);
  }
}

function toggleBasketOpen() {
  state.basketOpen = !state.basketOpen;
  if (state.basketOpen) {
    mergeSelectionIntoBasket();
    if (!state.path.includes("BASKET")) pushPath("BASKET");
  }
}

function clipCount() {
  return window.DetroitEvidence?.getClips()?.length || 0;
}

function renderBasketPanel(scope = "brief") {
  if (!state.basketOpen) return "";
  const groups = window.DetroitEvidence?.groupClipsByArticle() || [];
  const clipsN = clipCount();
  const articleN = state.evidenceBasket.length;
  const max = window.DetroitEvidence?.CLIP_MAX || BASKET_MAX;

  let list = "";
  if (clipsN) {
    list = groups
      .map((g) => {
        const items = g.clips
          .map(
            (c) => `
          <div class="basket-item basket-item--clip">
            <div class="basket-item__body">
              <div class="basket-item__title">${escapeHtml(shortTitle(c.text, 36))}</div>
              <div class="basket-item__meta">${escapeHtml(shortTitle(c.quote, 48))}</div>
            </div>
            <div class="basket-item__ops">
              <button class="btn basket-item__x" type="button" data-action="clip-jump" data-clip-id="${escapeHtml(
                c.clipId
              )}">回跳</button>
              <button class="btn basket-item__x" type="button" data-action="clip-remove" data-clip-id="${escapeHtml(
                c.clipId
              )}">移除</button>
            </div>
          </div>`
          )
          .join("");
        return `
        <div class="basket-group">
          <div class="basket-group__head">${escapeHtml(shortTitle(g.articleTitle, 40))} · ${escapeHtml(
          g.sourceName || ""
        )}</div>
          ${items}
        </div>`;
      })
      .join("");
  } else if (articleN) {
    list = state.evidenceBasket
      .map(
        (e) => `
      <div class="basket-item">
        <div class="basket-item__body">
          <div class="basket-item__title">${escapeHtml(shortTitle(e.title, 42))}</div>
          <div class="basket-item__meta">${escapeHtml(e.sourceName || e.sectionId || "")}</div>
        </div>
        <button class="btn basket-item__x" type="button" data-action="basket-remove" data-id="${escapeHtml(
          e.id
        )}">移除</button>
      </div>`
      )
      .join("");
  } else {
    list = `<div class="basket-empty">篮是空的。阅读壳开「取证模式」划词投入，或在板块勾选条目（生成弱节点）。主线不依赖此篮。</div>`;
  }

  const guiding = isGuiding();
  const g = guideStep();
  const hideExtra = guiding && g?.isolate === "basket-stage";
  // Rebuild clip rows with tut spots on first remove/jump
  if (clipsN && guiding) {
    const groups = window.DetroitEvidence?.groupClipsByArticle() || [];
    list = groups
      .map((grp, gi) => {
        const items = grp.clips
          .map((c, ci) => {
            const first = gi === 0 && ci === 0;
            return `
          <div class="basket-item basket-item--clip">
            <div class="basket-item__body">
              <div class="basket-item__title">${escapeHtml(shortTitle(c.text, 36))}</div>
              <div class="basket-item__meta">${escapeHtml(shortTitle(c.quote, 48))}</div>
            </div>
            <div class="basket-item__ops">
              <button class="btn basket-item__x${first ? tutSpotClass("clip-jump") : ""}" type="button" data-action="clip-jump" data-clip-id="${escapeHtml(
                c.clipId
              )}"${first ? ' data-tut-spot="clip-jump"' : ""}>回跳</button>
              <button class="btn basket-item__x${first ? tutSpotClass("clip-remove") : ""}" type="button" data-action="clip-remove" data-clip-id="${escapeHtml(
                c.clipId
              )}"${first ? ' data-tut-spot="clip-remove"' : ""}>移除</button>
            </div>
          </div>`;
          })
          .join("");
        return `
        <div class="basket-group">
          <div class="basket-group__head">${escapeHtml(shortTitle(grp.articleTitle, 40))}</div>
          ${items}
        </div>`;
      })
      .join("");
  }

  return `
    <aside class="basket-panel${tutSpotClass("basket-panel")}" data-scope="${escapeHtml(
      scope
    )}" data-tut-spot="basket-panel">
      <div class="basket-panel__head">
        <div>
          <div class="kicker" style="margin:0">[ 证据篮 ] 划词笔记</div>
          <div class="basket-panel__count">笔记 ${clipsN} / ${max}</div>
        </div>
        <button class="btn" type="button" data-action="toggle-basket">关闭</button>
      </div>
      <div class="basket-panel__list">${list}</div>
      <div class="basket-panel__actions">
        <button class="btn btn--primary${tutSpotClass("basket-reltree")}" type="button" data-action="basket-reltree" data-tut-spot="basket-reltree" ${
          clipsN >= 2 ? "" : "disabled"
        }>${clipsN >= 2 ? "关系树 · 封闭边" : `关系树需 ≥2 条（${clipsN}/2）`}</button>
        ${
          hideExtra
            ? ""
            : `<button class="btn" type="button" data-action="concepts-suggest" ${
                clipsN >= 1 ? "" : "disabled"
              }>生成概念草稿</button>
        <button class="btn" type="button" data-action="open-kg">长期知识图谱</button>`
        }
        <button class="btn" type="button" data-action="basket-clear" ${
          clipsN || articleN ? "" : "disabled"
        }>清空篮子</button>
      </div>
    </aside>
  `;
}

function readerUrlFor(article) {
  if (!article?.id) return null;
  // New path on purpose: browsers may cache old 301
  //   /reader.html?id=x → /reader  (query stripped) → 404 with cleanUrls off.
  // shell-reader.html was never redirected, so ?id= survives.
  const u = new URL(
    `/shell-reader.html?id=${encodeURIComponent(article.id)}`,
    window.location.origin
  );
  // Pass brief identity so reader can detect stale extracts (same id, old story).
  if (article.url) u.searchParams.set("expectUrl", article.url);
  if (article.title) u.searchParams.set("expectTitle", String(article.title).slice(0, 120));
  return u.href;
}

function openClipJump(clipId) {
  const clip = window.DetroitEvidence?.getClips()?.find((c) => c.clipId === clipId);
  if (!clip) return;
  const href = window.DetroitEvidence.readerJumpUrl(clip, window.location.origin);
  if (!href) return;
  window.open(href, `detroit_clip_${clip.clipId}`, "popup=yes,width=720,height=820");
}

function sameStoryUrl(a, b) {
  const na = String(a || "")
    .trim()
    .replace(/\/$/, "")
    .toLowerCase();
  const nb = String(b || "")
    .trim()
    .replace(/\/$/, "")
    .toLowerCase();
  return Boolean(na && nb && na === nb);
}

async function articleExtractReady(id, expectedUrl) {
  try {
    const res = await fetch(`data/articles/${encodeURIComponent(id)}.json?ts=${Date.now()}`);
    if (!res.ok) return { ready: false, reason: res.status === 404 ? "missing" : "http" };
    const doc = await res.json();
    if (expectedUrl && doc.url && !sameStoryUrl(doc.url, expectedUrl)) {
      return { ready: false, reason: "stale", doc };
    }
    const ready =
      doc.status === "ok" &&
      (doc.charCount || 0) >= 300 &&
      doc.method &&
      doc.method !== "rss-summary" &&
      doc.method !== "none";
    return { ready, reason: ready ? "ok" : "thin", doc };
  } catch {
    return { ready: false, reason: "unreachable" };
  }
}

async function ensureExtractHint(articles) {
  const list = (articles || []).filter((a) => a?.id);
  if (!list.length) return;

  // If serve itself is down, don't claim "抓取失败".
  try {
    const probe = await fetch(`data/articles/index.json?ts=${Date.now()}`);
    if (!probe.ok) throw new Error("no index");
  } catch {
    window.alert(
      "读不到 data/articles（多半是 npm run serve 没在跑）。\n磁盘上可能已经抓好了，请先启动：\n\nnpm run serve\n\n再打开 http://localhost:5177/"
    );
    return;
  }

  const missing = [];
  let stale = 0;
  let unreachable = 0;
  for (const a of list.slice(0, 8)) {
    // sequential keeps it simple; 8 max
    // eslint-disable-next-line no-await-in-loop
    const result = await articleExtractReady(a.id, a.url);
    if (result.reason === "unreachable") unreachable += 1;
    else if (result.reason === "stale") {
      stale += 1;
      missing.push(a.id);
    } else if (!result.ready) missing.push(a.id);
  }
  if (unreachable && !missing.length) {
    window.alert("服务瞬时读失败，请刷新阅读壳重试。");
    return;
  }
  if (!missing.length) return;
  const cmd = `npm run fetch:articles -- ${missing.join(" ")}`;
  const why = stale
    ? `有 ${missing.length} 篇正文与简报不同步（简报已换新文，本地摘录还是旧稿${stale ? `，含 ${stale} 篇过期` : ""}）。`
    : `有 ${missing.length} 篇尚未抓取正文（或过薄）。`;
  try {
    await navigator.clipboard.writeText(cmd);
    window.alert(
      `${why}\n已复制命令，请在项目根目录运行：\n\n${cmd}\n\n阅读壳会自动等待刷新。`
    );
  } catch {
    window.prompt("请复制并运行抓取命令：", cmd);
  }
}

/** Open ≤4 reader shells (or raw URLs) as non-overlapping tiled popups. */
function openUrlsInGrid(targets) {
  const list = (targets || [])
    .map((t) => {
      if (!t) return null;
      if (typeof t === "string") return { href: t, name: "url" };
      const href = readerUrlFor(t) || t.url;
      return href ? { href, name: t.id || "doc", article: typeof t === "object" ? t : null } : null;
    })
    .filter(Boolean)
    .slice(0, 4);
  if (!list.length) return 0;

  const gap = 16;
  const availLeft = Number(window.screen.availLeft) || 0;
  const availTop = Number(window.screen.availTop) || 0;
  const availW = Number(window.screen.availWidth) || window.screen.width;
  const availH = Number(window.screen.availHeight) || window.screen.height;
  const cols = list.length === 1 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(list.length / cols));
  const cellW = Math.max(320, Math.floor((availW - gap * (cols + 1)) / cols));
  const cellH = Math.max(280, Math.floor((availH - gap * (rows + 1)) / rows));

  // Open target URL directly (not about:blank→assign): avoids sticky 301 to /reader.
  // Sync opens only: setTimeout breaks popup features → cascade/overlap.
  let opened = 0;
  const batch = Date.now();
  list.forEach((item, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const left = availLeft + gap + col * (cellW + gap);
    const top = availTop + gap + row * (cellH + gap);
    const features = `popup=yes,width=${cellW},height=${cellH},left=${left},top=${top}`;
    const win = window.open(item.href, `detroit_reader_${batch}_${i}`, features);
    if (!win) return;
    opened += 1;
    try {
      win.resizeTo(cellW, cellH);
      win.moveTo(left, top);
    } catch {
      /* ignore */
    }
  });

  if (!opened) {
    window.alert("浏览器拦截了弹窗。请允许本站弹出式窗口后重试。");
  } else if ((targets || []).filter(Boolean).length > 4) {
    window.alert("四宫格最多同时铺 4 条，已打开前 4 条。");
  }
  return opened;
}

async function openReadersFor(articles) {
  const list = (articles || []).filter(Boolean);
  openUrlsInGrid(list);
  // Hint after windows open so user gesture already spent on popups.
  await ensureExtractHint(list);
}

/** Brief materials block — flat fields, no competing H1 (prompt-master: load-bearing only). */
function pickedArticleBlock(section, articles = null) {
  const picked = articles || selectedArticles();
  const links = picked
    .map((a, i) => `${i + 1}. 《${a.title}》\n   ${a.url}`)
    .join("\n");
  return `板块：${section.sourceName || section.title}
摘要：${section.summary || "（无）"}
选中条目（唯一事实来源；MUST 点名标题，NEVER 编造条目外事实）：
${links || "（未选中条目）"}`;
}

function resolveOptionId(section, optionLabel) {
  const label = String(optionLabel || "").trim();
  const hit = (section?.options || []).find((o) => o.label === label || o.id === label);
  return hit?.id || "";
}

const PROMPT_FOOTER_KG = `图谱（可选）：若建议写回节点，只列「概念名 + 一句依据」。MUST 由用户在 buye 确认后再递交；NEVER 直接改长期库。`;

/**
 * Detroit → Cursor/Agent prompts (prompt-master principles):
 * role + precise task, constraints in first 30%, MUST/NEVER, explicit format lock, binary Done.
 */
function buildPrompt(section, optionLabel, custom, articles = null) {
  const customGoal = custom?.trim();
  const label = String(optionLabel || "").trim();
  const optId = resolveOptionId(section, label);
  const material = pickedArticleBlock(section, articles);

  if (customGoal) {
    return `Role: 你是落地教练。目标工具：Cursor / Agent。

Task: ${customGoal}

Input（日报材料）:
${material}

MUST:
- 只依据选中条目；不确定就写 [uncertain]
- 先给今天能做完的最小一步，再谈更大愿景
- 输出可粘贴产物（文件草稿 / 命令 / checklist），不要只给空建议

NEVER: 编造条目外事实；空谈「研究一下」；擅自改用户长期库

Format（按序）:
1. 结论（≤3 句）
2. 可执行步骤（编号）
3. 可粘贴产物
4. Done 自检

Done when:
- [ ] 有可打开 / 可口述验收的产物
- [ ] 一句话点名依据了哪条日报
- [ ] ${PROMPT_FOOTER_KG}`;
  }

  // t2 — 五分钟小成果 + 结构化项目案
  if (optId === "t2" || /最小复现|复现实验/.test(label)) {
    return `Role: 落地教练。目标工具： Agent。

Task: 用选中日报当依据/灵感，输出两份交付物——A 五分钟可检验小成果 + B 结构化项目案——并保证用户今天就能跟做完 A。

Input:
${material}

MUST（前约束）:
- 每条灵感/项目主张 MUST 点名《条目标题》
- A MUST ≤5 分钟可做完，且有二元成功标准（做成/没做成）
- A 的「产物」MUST 给出可粘贴正文（Markdown/命令/代码），NEVER 只说「你可以写一份」
- 若 5 分钟做不到：缩小范围直到能做完

NEVER: 大系统、完整产品、长 roadmap；「研究一下/了解一下」；脱离材料空想；直接改长期库

Format — 严格按序，不要跳步:

## 1. 灵感（≤3）
每条三行：
- 信号：…
- 来自：《标题》
- 我可以尝试：…

## 2. 交付 B · 结构化项目案
- 一句话项目：（解决什么 / 给谁用）
- 日报依据：《标题》+ 一句关系
- 做什么：…
- 明确不做什么：…
- 近 3 日动作：2–3 条（每条当天能动手）

## 3. 交付 A · 五分钟小成果
- 名称：
- 预计耗时：≤5 分钟
- 步骤：1. 2. 3.
- 期望现象：
- 成功标准：（打开/跑通/截图/口述一句即可验收）
- 产物：（直接给正文）

## 4. 收尾
- 一句话：今日日报如何启发了这个项目
- ${PROMPT_FOOTER_KG}

Done when:
- [ ] 灵感每条都点名标题
- [ ] B 含一句话/依据/范围/近 3 日动作
- [ ] A 可跟做且有可粘贴产物 + 二元成功标准`;
  }

  // t1 — 概念卡
  if (optId === "t1" || /拆解核心概念|概念卡/.test(label)) {
    return `Role: 技术概念编辑，优先可写回知识图谱的节点。目标工具：Cursor / Agent。

Task: 从选中日报拆出 1–3 个核心概念，各输出一张可复用概念卡。

Input:
${material}

MUST:
- 每个概念 MUST 能在选中条目中找到依据，并点名《标题》
- 宁少勿空（1 张完整优于 3 张空泛）
- 定义 MUST 是一句话，禁止堆砌术语

NEVER: 条目里没有的概念；百科式长文；无依据的「延伸阅读清单」

Format — 每张卡固定字段:
### 概念卡 N
- 名称：
- 一句话定义：
- 为何今天重要：（≤2 句，绑定日报）
- 关联条目：《标题》
- 可追问的下一问：
- 建议图谱节点：概念名 + 一句依据（可选）

Done when:
- [ ] ≥1 张完整概念卡
- [ ] 每张卡能指回具体条目标题
- [ ] ${PROMPT_FOOTER_KG}`;
  }

  // t3 — 对照表
  if (optId === "t3" || /对比两个方案|对照表/.test(label)) {
    return `Role: 决策教练。目标工具：Cursor / Agent。

Task: 基于选中日报（建议 ≥2 条）产出一张可决策对照表，并给出「今天就能做」的偏向建议。

Input:
${material}

MUST:
- 每个对比点 MUST 引用条目中的具体信息，并点名《标题》
- 最后 MUST 给一句偏向建议 + 依据（今天就能做的动作）
- 若只有 1 条选中：对照「该方案 vs 不做/观望」，仍要可决策

NEVER: 无依据站队；空泛优缺点列表；长篇战略空谈

Format:
## 对照表（Markdown 表）
列：维度 | A（《标题或方案名》） | B（《标题或方案名》） | 对我意味着什么

至少 4 行维度（可含：时机/成本/风险/可逆性/信息缺口）。

## 偏向建议（今天）
- 建议：…
- 依据：《标题》+ 一句
- 今日最小动作：（≤5 分钟可完成）

Done when:
- [ ] 有可读对照表
- [ ] 有偏向建议 + 今日最小动作
- [ ] ${PROMPT_FOOTER_KG}`;
  }

  return `Role: 落地教练。目标工具：Cursor / Agent。

Task: ${label}

Input:
${material}

MUST: 依据选中日报；输出可粘贴最小产物；短时可完成
NEVER: 编造事实；大而全方案

Format: 结论 → 步骤 → 产物 → Done 自检

Done when:
- [ ] 有可打开产物
- [ ] 一句话点名日报依据
- [ ] ${PROMPT_FOOTER_KG}`;
}

function buildSplitPrompts(section, optionLabel, custom) {
  return selectedArticles().map((article, idx) => ({
    index: idx + 1,
    article,
    prompt: buildPrompt(section, optionLabel, custom, [article]),
  }));
}

function renderChoice(id, label, outcome, index, spotOverride = "") {
  const num = String(index + 1).padStart(2, "0");
  const spot =
    spotOverride ||
    (id === "open-one"
      ? "open-one"
      : id === "open-many"
        ? "open-many"
        : id === "yes" || id === "yes-merge"
          ? "confirm-yes"
          : "");
  const spotCls = spot ? tutSpotClass(spot) : "";
  const spotAttr = spot ? ` data-tut-spot="${spot}"` : "";
  return `
    <button class="choice${spotCls}" type="button" data-choice="${escapeHtml(id)}"${spotAttr}>
      <span class="choice__row">
        <span class="choice__id">${num}</span>
        <span class="choice__label">${escapeHtml(label)}</span>
        <span class="choice__chev">&gt;&gt;</span>
      </span>
      ${
        outcome
          ? `<span class="choice__outcome">→ 产出：${escapeHtml(
              outcome.replace(/^产出：/, "")
            )}</span>`
          : ""
      }
    </button>
  `;
}

function renderArticleList(articles, selectable = false) {
  if (!articles?.length) {
    return `<div class="article-empty">本板块暂无抓取条目</div>`;
  }
  const g = guideStep();
  const needNextSpot =
    isGuiding() && (g?.spot === "article-next" || g?.spot === "article-first");
  const nextUnselected = needNextSpot
    ? articles.find((a) => !state.selectedArticleIds.includes(a.id))
    : null;
  return `
    <ul class="article-list ${selectable ? "article-list--select" : ""}">
      ${articles
        .slice(0, 8)
        .map((a) => {
          const on = state.selectedArticleIds.includes(a.id);
          if (!selectable) {
            return `
        <li>
          <a href="${escapeHtml(a.url)}" target="_blank" rel="noreferrer">${escapeHtml(a.title)}</a>
          <div class="article-meta">${escapeHtml(a.sourceName || a.sourceId || "")}</div>
        </li>`;
          }
          const isSpotTarget =
            (g?.spot === "article-first" && articles.indexOf(a) === 0) ||
            (nextUnselected && a.id === nextUnselected.id);
          const spotName = g?.spot === "article-first" ? "article-first" : "article-next";
          return `
        <li>
          <button type="button" class="article-pick ${on ? "is-on" : ""}${
            isSpotTarget ? tutSpotClass(spotName) : ""
          }" data-article-id="${escapeHtml(a.id)}"${
            isSpotTarget ? ` data-tut-spot="${spotName}"` : ""
          }>
            <span class="article-pick__mark">${on ? "[x]" : "[ ]"}</span>
            <span class="article-pick__body">
              <span class="article-pick__title">${escapeHtml(a.title)}</span>
              <span class="article-meta">${escapeHtml(a.sourceName || a.sourceId || "")}</span>
            </span>
          </button>
        </li>`;
        })
        .join("")}
    </ul>
  `;
}

function dataBadge() {
  const m = BRIEF.meta || {};
  if (state.dataStatus === "live") {
    return `今日已更新 · ${m.okSources || 0}/${m.totalSources || 0} 源`;
  }
  if (state.dataStatus === "missing") return "演示数据";
  return "加载中";
}

function shortTitle(text, n = 22) {
  const s = String(text || "");
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function render() {
  dateEl.textContent = BRIEF.date || "DATE";
  document.body.classList.toggle(
    "is-basket",
    state.basketOpen && (state.screen === "brief" || state.screen === "confirm")
  );
  const map = {
    boot: renderBoot,
    brief: renderBrief,
    confirm: renderConfirm,
    options: renderOptions,
    prompt: renderPrompt,
    done: renderDone,
    pathgraph: renderPathGraph,
    kg: renderLongTermKg,
    reltree: renderRelTree,
    schedule: renderSchedule,
    tutorial: renderTutorial,
  };
  stage.dataset.screen = state.screen;
  const body = map[state.screen]?.() || renderBoot();
  const coach = isGuiding() ? renderTutorialGuideChrome() : "";
  stage.innerHTML = body + coach;
  bind();
  renderPathCrumb();
  if (state.screen === "schedule") startScheduleTick();
  else stopScheduleTick();
  // Boot = main menu; pause only makes sense outside it.
  const pauseBtn = document.getElementById("btn-pause");
  if (pauseBtn) {
    const onBoot = state.screen === "boot";
    pauseBtn.hidden = onBoot;
    pauseBtn.setAttribute("aria-hidden", onBoot ? "true" : "false");
  }
  document.body.classList.toggle("is-on-boot", state.screen === "boot");
  document.body.classList.toggle("is-tutorial", state.screen === "tutorial" || !!state.tutorial?.practice);
  document.body.classList.toggle("is-tut-guide", isGuiding());
  const gNow = guideStep();
  document.body.dataset.tutIsolate = isGuiding() && gNow?.isolate ? gNow.isolate : "";
  document.body.dataset.tutSpot = isGuiding() && gNow?.spot ? gNow.spot : "";
  requestAnimationFrame(() => mountTutSpotlight());
  if (state.bootEnterAnim) {
    window.setTimeout(() => {
      state.bootEnterAnim = false;
    }, 700);
  }
}

function demoSeedForModes() {
  const sections = BRIEF.sections || [];
  if (!sections.length) return;
  if (!state.sectionId) state.sectionId = sections[0].id;
  if (state.evidenceBasket.length < 2) {
    state.evidenceBasket = [];
    for (const s of sections) {
      for (const a of (s.articles || []).slice(0, 2)) {
        upsertBasketArticle(a, s);
        if (state.evidenceBasket.length >= 3) break;
      }
      if (state.evidenceBasket.length >= 3) break;
    }
  }
  syncSelectionFromBasket();
  if (state.path[0] === "IDLE" || state.path.length < 2) {
    state.path = ["BRIEF", (state.sectionId || "SECTION").toUpperCase(), "BASKET"];
  }
}

function buildFlowModel() {
  const section = currentSection() || BRIEF.sections?.[0];
  const taken = new Set(state.path.map((p) => String(p).toUpperCase()));
  const trunk = [
    { id: "BRIEF", label: "BRIEFING", detail: "进入简报", done: true },
    {
      id: "SECTION",
      label: shortTitle(section?.sourceName || section?.title || "SECTION", 18),
      detail: "选定板块",
      done: Boolean(state.sectionId) || state.path.length > 1,
    },
    {
      id: "CONFIRM",
      label: "DECISION",
      detail: state.evidenceBasket.length
        ? `证据篮 ${state.evidenceBasket.length} · 本页选 ${state.selectedArticleIds.length}`
        : state.selectedArticleIds.length
          ? `已选 ${state.selectedArticleIds.length} 条`
          : "议题确认",
      done: state.path.some((p) => /CONFIRM|MERGE|SPLIT|OPEN|SKIP|BASKET|RELATION|CONCEPT|LONG_TERM|PATH|EXECUTE/i.test(p)),
    },
  ];
  let branches = (section?.options || []).map((o) => {
    const hit = state.path.some((p) => p === o.label || String(p).includes(o.label.slice(0, 4)));
    return {
      id: o.id,
      label: o.label,
      detail: o.outcome,
      state: hit ? "taken" : "locked",
    };
  });
  if (!branches.length) {
    branches = [
      { id: "d1", label: "拆解核心概念", detail: "→ 概念卡", state: "taken" },
      { id: "d2", label: "写最小复现实验", detail: "→ 五分钟小成果 + 结构化项目案", state: "locked" },
      { id: "d3", label: "对比两个方案", detail: "→ 对照表", state: "locked" },
    ];
  }
  const end = {
    id: "END",
    label: state.path.includes("SKIPPED") ? "SKIPPED" : "PATH LOCKED",
    detail: state.path.includes("EXECUTE") ? "已递交执行" : "章末复盘",
    done: true,
  };
  return { trunk, branches, end, taken };
}

function conceptOpsHtml(c) {
  const id = escapeHtml(c.conceptId);
  if (c.status === "draft") {
    return `
      <button class="btn btn--primary" type="button" data-action="concept-confirm" data-concept-id="${id}">确认</button>
      <button class="btn" type="button" data-action="concept-rename" data-concept-id="${id}">改名</button>
      <button class="btn" type="button" data-action="concept-remove" data-concept-id="${id}">删除</button>`;
  }
  if (c.status === "confirmed") {
    return `
      <button class="btn btn--primary" type="button" data-action="concept-submit" data-concept-id="${id}">递交</button>
      <button class="btn" type="button" data-action="concept-draft" data-concept-id="${id}">降回草稿</button>
      <button class="btn" type="button" data-action="concept-rename" data-concept-id="${id}">改名</button>
      <button class="btn" type="button" data-action="concept-remove" data-concept-id="${id}">删除</button>`;
  }
  // submitted
  return `
      <button class="btn btn--primary" type="button" data-action="open-kg" data-highlight-id="${id}">已入图谱</button>
      <button class="btn" type="button" data-action="concept-draft" data-concept-id="${id}">降回草稿</button>`;
}

function renderConceptLayer() {
  const EV = window.DetroitEvidence;
  const concepts = EV?.getConcepts?.() || [];
  const clips = EV?.getClips?.() || [];
  const clipMap = new Map(clips.map((c) => [c.clipId, c]));
  const drafts = concepts.filter((c) => c.status === "draft");
  const confirmed = concepts.filter((c) => c.status === "confirmed");
  const submitted = concepts.filter((c) => c.status === "submitted");
  const ledgerN = EV?.getKgLedger?.()?.length || 0;

  const renderCard = (c) => {
    const expanded = state.conceptExpandId === c.conceptId;
    const evid = (c.evidenceIds || []).map((id) => clipMap.get(id)).filter(Boolean);
    const evidHtml = evid.length
      ? evid
          .map(
            (e) => `
        <div class="concept-evidence">
          <span>${escapeHtml(shortTitle(e.text || e.quote, 36))}</span>
          <button class="btn" type="button" data-action="clip-jump" data-clip-id="${escapeHtml(
            e.clipId
          )}">回跳</button>
        </div>`
          )
          .join("")
      : `<div class="dim">暂无关联证据（可删概念或重新生成）</div>`;

    return `
      <div class="concept-card is-${escapeHtml(c.status)} ${expanded ? "is-open" : ""}">
        <div class="concept-card__head">
          <button type="button" class="concept-card__title" data-action="concept-toggle" data-concept-id="${escapeHtml(
            c.conceptId
          )}">
            <span class="concept-card__label">${escapeHtml(c.label)}</span>
            <small>${escapeHtml(c.status)} · ${evid.length} 证据 · ${escapeHtml(c.source || "")}</small>
          </button>
          <div class="concept-card__ops">${conceptOpsHtml(c)}</div>
        </div>
        ${expanded ? `<div class="concept-card__body">${evidHtml}</div>` : ""}
      </div>`;
  };

  const body =
    concepts.length === 0
      ? `<p class="lede" style="margin:0">尚无概念。有 clips 后点「生成概念草稿」——确认后再递交进长期图谱。</p>`
      : `
      ${confirmed.length ? `<div class="concept-section__tag">CONFIRMED · 待递交 · ${confirmed.length}</div>${confirmed
        .map(renderCard)
        .join("")}` : ""}
      ${drafts.length ? `<div class="concept-section__tag">DRAFT · ${drafts.length}</div>${drafts
        .map(renderCard)
        .join("")}` : ""}
      ${submitted.length ? `<div class="concept-section__tag">SUBMITTED · 已入图谱 · ${submitted.length}</div>${submitted
        .map(renderCard)
        .join("")}` : ""}
    `;

  return `
    <div class="panel concept-panel" style="margin-top:1.25rem">
      <div class="concept-panel__head">
        <div>
          <div class="kicker" style="margin:0 0 .35rem">CONCEPT LAYER · 概念层</div>
          <div class="dim" style="font-size:11px">草稿 → 确认 → 递交。递交后进入长期知识图谱。点概念展开证据再回跳。</div>
        </div>
        <div class="toolbar" style="margin:0">
          <button class="btn btn--primary" type="button" data-action="concepts-suggest" ${
            clips.length ? "" : "disabled"
          }>生成概念草稿</button>
          <button class="btn" type="button" data-action="concepts-submit-all" ${
            confirmed.length ? "" : "disabled"
          }>递交已确认（${confirmed.length}）</button>
          <button class="btn" type="button" data-action="open-kg">长期图谱 · ${ledgerN}</button>
        </div>
      </div>
      <div class="concept-list">${body}</div>
    </div>`;
}

function formatKgDay(iso) {
  if (!iso) return "未知日期";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "未知日期";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function renderLongTermKg() {
  const EV = window.DetroitEvidence;
  const ledger = [...(EV?.getKgLedger?.() || [])].sort((a, b) =>
    String(b.submittedAt || "").localeCompare(String(a.submittedAt || ""))
  );
  const highlight = new Set(state.kgHighlightIds || []);
  const byDay = new Map();
  for (const entry of ledger) {
    const day = formatKgDay(entry.submittedAt);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(entry);
  }

  const groups = [...byDay.entries()]
    .map(([day, entries]) => {
      const cards = entries
        .map((entry) => {
          const expanded = state.kgExpandId === entry.entryId;
          const hot = highlight.has(entry.conceptId) || highlight.has(entry.entryId);
          const snippets = entry.evidenceSnippets || [];
          const evidHtml = snippets.length
            ? snippets
                .map((s) => {
                  if (s.missing) {
                    return `<div class="kg-evidence dim">证据已不在今日篮 · ${escapeHtml(s.clipId)}</div>`;
                  }
                  return `
              <div class="kg-evidence">
                <div>
                  <div class="kg-evidence__text">${escapeHtml(shortTitle(s.text || s.quote, 48))}</div>
                  <div class="dim" style="font-size:10px">${escapeHtml(
                    shortTitle(s.articleTitle || s.articleId || "", 36)
                  )}</div>
                </div>
                <button class="btn" type="button" data-action="clip-jump" data-clip-id="${escapeHtml(
                  s.clipId
                )}" ${s.clipId ? "" : "disabled"}>回跳</button>
              </div>`;
                })
                .join("")
            : `<div class="dim">递交时未快照到证据</div>`;

          return `
          <div class="kg-card ${hot ? "is-hot" : ""} ${expanded ? "is-open" : ""}" id="kg-card-${escapeHtml(
            entry.entryId
          )}">
            <div class="kg-card__head">
              <button type="button" class="kg-card__title" data-action="kg-toggle" data-entry-id="${escapeHtml(
                entry.entryId
              )}">
                <span class="kg-card__label">${escapeHtml(entry.label)}</span>
                <small>${snippets.length} 证据 · ${escapeHtml(entry.source || "")} · ${escapeHtml(
            formatKgDay(entry.submittedAt)
          )}</small>
              </button>
              <div class="kg-card__ops">
                <button class="btn" type="button" data-action="kg-recall" data-entry-id="${escapeHtml(
                  entry.entryId
                )}">撤回待递交</button>
                <button class="btn" type="button" data-action="kg-remove" data-entry-id="${escapeHtml(
                  entry.entryId
                )}">移出图谱</button>
              </div>
            </div>
            ${expanded ? `<div class="kg-card__body">${evidHtml}</div>` : ""}
          </div>`;
        })
        .join("");
      return `
        <div class="kg-day">
          <div class="kg-day__tag">${escapeHtml(day)} · ${entries.length}</div>
          ${cards}
        </div>`;
    })
    .join("");

  return `
    <section class="screen screen--kg">
      <div class="kicker">[ LONG-TERM KG ] LEDGER · EXPORT</div>
      <h1 class="hero-title" style="font-size:clamp(1.6rem,4.5vw,3rem)">长期<br />知识图谱</h1>
      <div class="status-strip">
        <div><dt>ENTRIES</dt><dd>${ledger.length}</dd></div>
        <div><dt>DAYS</dt><dd>${byDay.size}</dd></div>
        <div><dt>SOURCE</dt><dd>LOCAL LEDGER</dd></div>
      </div>
      <div class="panel kg-dispatch-panel" style="margin-top:1.1rem">
        <div class="kicker" style="margin:0 0 .35rem">DISPATCH · 投递匣</div>
        <div class="kg-dispatch-status is-${escapeHtml(state.kgDispatch?.state || "idle")}" id="kg-dispatch-status">
          ${escapeHtml(state.kgDispatch?.message || "尚无派单。")}
          ${
            state.kgDispatch?.state === "done" && state.kgDispatch?.graphUrl
              ? ` · <a class="kg-dispatch-link" href="${escapeHtml(
                  state.kgDispatch.graphUrl
                )}" target="_blank" rel="noreferrer">打开图谱</a>`
              : ""
          }
          ${
            state.kgDispatch?.state === "done" && state.kgDispatch?.wikiUrl
              ? ` · <a class="kg-dispatch-link" href="${escapeHtml(
                  state.kgDispatch.wikiUrl
                )}" target="_blank" rel="noreferrer">打开地图</a>`
              : ""
          }
        </div>
        <div class="toolbar" style="margin:.75rem 0 0">
          <button class="btn btn--primary" type="button" data-action="kg-dispatch" ${
            ledger.length ? "" : "disabled"
          }>派给本地 Agent</button>
          <button class="btn" type="button" data-action="kg-export-corpus" ${
            ledger.length ? "" : "disabled"
          }>导出语料 JSON</button>
          <button class="btn" type="button" data-action="kg-copy-consolidate" ${
            ledger.length ? "" : "disabled"
          }>复制巩固提示词</button>
        </div>
      </div>
      <div class="kg-list">
        ${
          ledger.length
            ? `<div class="kicker" style="margin:1rem 0 .35rem">LEDGER · 递交明细</div>${groups}`
            : `<div class="panel"><p class="lede" style="margin:0">还没有递交。在概念层确认后点「递交」。</p></div>`
        }
      </div>
      <div class="toolbar">
        <button class="btn" type="button" data-nav="brief">返回简报</button>
        <button class="btn" type="button" data-nav="boot">系统重启</button>
      </div>
    </section>`;
}

function renderUserGraphStrip() {
  const graph = window.DetroitEvidence?.exportGraph?.();
  const evidencePanel = !graph?.nodes?.length
    ? `<div class="panel" style="margin-top:1.25rem"><div class="kicker" style="margin:0 0 .5rem">L1 EVIDENCE</div><p class="lede" style="margin:0">尚无划词节点。阅读壳取证后会出现在这里，点击可回跳出处。</p></div>`
    : (() => {
        const nodes = graph.nodes
          .map(
            (n) => `
      <button type="button" class="graph-chip" data-action="clip-jump" data-clip-id="${escapeHtml(n.clipId)}">
        <span>${escapeHtml(shortTitle(n.text, 22))}</span>
        <small>${escapeHtml(n.sectionId || n.sourceId || "")}</small>
      </button>`
          )
          .join("");
        const edges = (graph.edges || [])
          .map((e) => {
            const from = graph.nodes.find((n) => n.clipId === e.from);
            const to = graph.nodes.find((n) => n.clipId === e.to);
            return `<div class="graph-edge-row"><code>${escapeHtml(from?.text || e.from)}</code> —${escapeHtml(
              e.type
            )}→ <code>${escapeHtml(to?.text || e.to)}</code> <span class="dim">${escapeHtml(
              e.provenance || ""
            )}</span></div>`;
          })
          .join("");
        return `
    <div class="panel" style="margin-top:1.25rem">
      <div class="kicker" style="margin:0 0 .5rem">L1 EVIDENCE · ${graph.nodes.length} clips · ${
          graph.edges.length
        } edges</div>
      <div class="graph-chip-row">${nodes}</div>
      <div class="graph-edge-list">${edges || "<div class=\"dim\">尚无边。去关系树拖拽连线。</div>"}</div>
    </div>`;
      })();

  return evidencePanel + renderConceptLayer();
}

function renderRelTree() {
  const EV = window.DetroitEvidence;
  const guidingRel = isGuiding() && guideStep()?.isolate === "reltree";
  // Do NOT re-seed on every paint — clearClips here wiped nodes/edges mid-drag.
  // Seeding happens in ensure-reltree setup / tut-rel-seed / open-reltree.
  const clips = EV?.getClips() || [];
  const edges = EV?.getEdges() || [];
  const types = EV?.EDGE_TYPES || [];
  if (clips.length < 2) {
    return `
      <section class="screen">
        <div class="kicker">[ RELATION TREE ]</div>
        <h1 class="hero-title" style="font-size:clamp(1.5rem,4vw,2.6rem)">RELATION<br/>TREE</h1>
        <p class="lede">至少需要 2 个划词 clips。去阅读壳开取证模式，或 R 篮勾选条目生成弱节点。</p>
        <div class="toolbar">
          <button class="btn btn--primary" type="button" data-nav="brief">返回简报</button>
          ${
            isGuiding()
              ? `<button class="btn btn--primary" type="button" data-action="tut-rel-seed">补种教学节点</button>`
              : ""
          }
        </div>
      </section>`;
  }

  const edgeFull = edges.length >= (EV.EDGE_MAX || 16);
  const typeOpts = types
    .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.label)}</option>`)
    .join("");
  const layout = guidingRel ? EV.getLayout?.() || {} : EV.getLayout?.() || {};

  const nodes = clips
    .map((c, i) => {
      const noJump = !c.articleId;
      const pos = layout[c.clipId] || tutorialNodePos(i);
      const style = `left:${Number(pos.x) || tutorialNodePos(i).x}px;top:${Number(pos.y) || tutorialNodePos(i).y}px`;
      return `
      <div class="rel-vnode ${edgeFull ? "is-disabled" : ""}" data-clip-id="${escapeHtml(c.clipId)}" style="${style}">
        <div class="rel-vnode__drag" title="拖动节点">
          <div class="rel-vnode__id">${escapeHtml(c.clipId.slice(-6))} · ${escapeHtml(c.kind || "clip")}</div>
          <div class="rel-vnode__title">${escapeHtml(shortTitle(c.text, 28))}</div>
          <div class="rel-vnode__meta">${escapeHtml(c.sourceName || c.sectionId || "")}</div>
        </div>
        <div class="rel-vnode__foot">
          <button class="btn ${noJump ? "is-disabled" : ""}" type="button" data-action="clip-jump" data-clip-id="${escapeHtml(
            c.clipId
          )}" ${noJump ? "disabled title=\"无原文锚点\"" : ""}>回跳</button>
        </div>
        <button type="button" class="rel-vnode__port ${edgeFull ? "is-disabled" : ""}" aria-label="拖出关系箭头" ${
          edgeFull ? "disabled" : ""
        }></button>
      </div>`;
    })
    .join("");

  const suggestions = (state.llmSuggestions || [])
    .map((sug, i) => {
      const check = EV.canAddEdge?.({ from: sug.from, to: sug.to, type: sug.type }) || { ok: true };
      const disabled = !check.ok;
      return `
      <div class="rel-sug ${disabled ? "is-unavailable" : ""}">
        <div>${escapeHtml(sug.type)} · ${escapeHtml(sug.confidence || "low")}</div>
        <div class="rel-edge__meta">${escapeHtml(sug.reason || "")}${
        disabled ? ` · 不可用（${escapeHtml(check.label || check.reason)}）` : ""
      }</div>
        <button class="btn btn--primary ${disabled ? "is-disabled" : ""}" type="button" data-action="sug-accept" data-sug-i="${i}" ${
        disabled ? "disabled" : ""
      }>${disabled ? "不可用" : "采纳"}</button>
      </div>`;
    })
    .join("");

  return `
    <section class="screen screen--reltree ${guidingRel ? "is-tut-reltree" : ""}">
      <div class="kicker">${
        guidingRel ? "[ 教学 · 关系树 ] 只练拉边" : "[ RELATION TREE ] 可视化画布 · 封闭边"
      }</div>
      <h1 class="hero-title" style="font-size:clamp(1.5rem,4vw,2.6rem)">RELATION<br/>TREE</h1>
      <p class="lede">${
        guidingRel
          ? "从节点右侧圆点拖到另一个节点，拉出一条关系边。"
          : "拖节点改位置；从右侧圆点拉出箭头连到另一节点。"
      }</p>
      <div class="rel-canvas-toolbar">
        <label class="rel-canvas-type">关系类型
          <select id="rel-type" class="${edgeFull ? "is-disabled" : ""}" ${edgeFull ? "disabled" : ""}>${typeOpts}</select>
        </label>
        <div id="rel-canvas-status" class="rel-canvas-status"></div>
        <div class="rel-canvas-count ${edgeFull ? "is-full" : ""}">${edges.length} / ${EV.EDGE_MAX}</div>
      </div>
      <div class="rel-canvas ${edgeFull ? "is-full" : ""}${tutSpotClass(
        "rel-canvas"
      )}" id="rel-canvas" data-tut-spot="rel-canvas">
        <svg class="rel-canvas__edges" id="rel-edges-svg"></svg>
        <svg class="rel-canvas__temp" id="rel-temp-svg"></svg>
        <div class="rel-canvas__nodes">${nodes}</div>
      </div>
      ${
        guidingRel
          ? ""
          : `<div class="panel" style="margin-top:1rem">
        <div class="kicker" style="margin:0 0 .5rem">LLM / 顾问建议</div>
        <div class="toolbar" style="margin:0 0 .75rem">
          <button class="btn btn--primary" type="button" data-action="llm-heuristic">本地启发式建议</button>
          <button class="btn" type="button" data-action="llm-copy-prompt">复制校验提示词</button>
          <button class="btn" type="button" data-action="llm-run">调用 LLM（需本地 Key）</button>
          <button class="btn" type="button" data-action="graph-export">导出 graph JSON</button>
        </div>
        <div class="rel-sugs">${suggestions || "<div class=\"dim\">尚未生成建议。</div>"}</div>
      </div>
      <div class="toolbar">
        <button class="btn btn--primary" type="button" data-action="reltree-to-path">写入图谱视图 → PATH GRAPH</button>
        <button class="btn" type="button" data-action="concepts-suggest">生成概念草稿</button>
        <button class="btn" type="button" data-nav="${escapeHtml(state.modeReturn || "brief")}">返回</button>
      </div>`
      }
    </section>`;
}

function renderBoot() {
  const armed = state.schedule?.enabled
    ? `TX ${parseAt(state.schedule.at).at} ${state.schedule.tz || ""}`
    : "播报关闭";
  const enterClass = state.bootEnterAnim ? "screen--boot-enter" : "";
  const tutClear = (state.tutorial?.cleared || []).length >= 3;
  return `
    <section class="screen ${enterClass}">
      <div class="kicker">[ 主菜单 ] ${escapeHtml(dataBadge())} · ${escapeHtml(armed)}</div>
      <h1 class="hero-title">DAILY<br />BRIEF</h1>
      <div class="boot-actions">
        ${renderChoice("enter", "进入今日简报", "分板块阅读与行动", 0)}
        ${renderChoice("open-schedule", "播报时间台", "设定每天几点推飞书", 1)}
        ${renderChoice(
          "open-tutorial",
          tutClear ? "新手教学 · 再练一次" : "新手教学",
          tutClear ? "三章已通关" : "聚光灯上手 · 简报/证据篮/关系树",
          2
        )}
        ${renderChoice("open-kg", "长期知识图谱", "已递交概念的个人账本", 3)}
        ${renderChoice("report", "打开静态报告页", "单页浏览今日全文", 4)}
      </div>
    </section>
  `;
}

function isGuiding() {
  return !!(state.tutorial.practice && state.tutorial.guideIndex >= 0);
}

function guideStep() {
  const steps = window.DetroitTutorial?.STEPS || [];
  return steps[state.tutorial.guideIndex] || null;
}

function markChapterCleared(chapterId) {
  if (!chapterId) return;
  if (!state.tutorial.cleared.includes(chapterId)) {
    state.tutorial.cleared = [...state.tutorial.cleared, chapterId];
  }
}

/** Mark element as the only interactive spotlight target. */
function tutSpotClass(id) {
  const g = guideStep();
  if (!isGuiding() || !g || g.spot !== id) return "";
  return " is-tut-spot";
}

function mountTutSpotlight() {
  document.querySelectorAll(".tut-spot-pulse").forEach((el) => el.classList.remove("tut-spot-pulse"));
  if (!isGuiding()) return;
  const g = guideStep();
  if (!g?.spot) return;
  const el =
    stage.querySelector(`[data-tut-spot="${g.spot}"].is-tut-spot`) ||
    stage.querySelector(`[data-tut-spot="${g.spot}"]`);
  if (!el) return;
  el.classList.add("is-tut-spot", "tut-spot-pulse");
  try {
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  } catch {
    /* ignore */
  }
}

function firstBriefArticle(offset = 0) {
  demoSeedForModes();
  const arts = BRIEF.sections?.[0]?.articles || [];
  return arts[offset] || arts[0] || null;
}

/** Prefer article extract body so 回跳色块能命中正文。 */
function bodyTextFromDoc(doc, art) {
  return String(
    doc?.structured?.body ||
      doc?.markdown ||
      doc?.summary ||
      art?.summary ||
      art?.title ||
      ""
  )
    .replace(/\s+/g, " ")
    .trim();
}

function quoteFromBody(body, salt = 0) {
  const raw = String(body || "").replace(/\s+/g, " ").trim();
  if (!raw) return `教学摘录 ${salt}`;
  const start = Math.min(salt * 18, Math.max(0, raw.length - 32));
  const slice = raw.slice(start, start + 40).trim();
  return slice || raw.slice(0, 40);
}

async function fetchArticleDoc(id) {
  if (!id) return null;
  try {
    const res = await fetch(`data/articles/${encodeURIComponent(id)}.json?ts=${Date.now()}`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function seedTutorialClip(label = "教学划词笔记", articleOffset = 0, doc = null) {
  const EV = window.DetroitEvidence;
  if (!EV?.addClip) return null;
  demoSeedForModes();
  const art = firstBriefArticle(articleOffset);
  const section = currentSection() || BRIEF.sections?.[0];
  const body = bodyTextFromDoc(doc, art);
  const quote = quoteFromBody(body, articleOffset);
  const res = EV.addClip({
    text: `${label} · ${quote.slice(0, 18)}`,
    quote,
    articleId: art?.id || "tut-article",
    articleTitle: art?.title || "教学示例文章",
    url: art?.url || "#",
    sourceId: art?.sourceId || section?.id || "tut",
    sourceName: art?.sourceName || section?.sourceName || "TUTORIAL",
    sectionId: section?.id || art?.sourceId || "tut",
    body,
    kind: "highlight",
  });
  return res?.ok ? res.clip : null;
}

/** Sync seed so reltree / basket steps never paint an empty canvas first. */
function ensureTutorialClips(n) {
  const EV = window.DetroitEvidence;
  if (!EV) return;
  let clips = EV.getClips?.() || [];
  let guard = 0;
  while (clips.length < n && guard < n + 3) {
    const before = clips.length;
    const res = seedTutorialClip(`笔记${clips.length + 1}`, clips.length, null);
    clips = EV.getClips?.() || [];
    // addClip may no-op (full/dup/empty); force a unique fallback clip
    if (clips.length === before) {
      const art = firstBriefArticle(clips.length) || { id: `tut-art-${clips.length}` };
      EV.addClip({
        text: `教学节点 ${clips.length + 1}`,
        quote: `教学关系树节点占位 ${clips.length + 1} · ${Date.now()}`,
        articleId: art.id || `tut-art-${clips.length}`,
        articleTitle: art.title || "教学节点",
        url: art.url || "#",
        sourceId: "tutorial",
        sourceName: "TUTORIAL",
        sectionId: "tutorial",
        body: `教学关系树节点占位 ${clips.length + 1}`,
        kind: "highlight",
      });
      clips = EV.getClips?.() || [];
      if (!res && clips.length === before) break;
    }
    guard += 1;
  }
}

function tutorialNodePos(i) {
  return {
    x: 36 + (i % 2) * 220,
    y: 36 + Math.floor(i / 2) * 150,
  };
}

/** Place tutorial nodes in the visible canvas (avoid stale off-screen layout). */
function resetTutorialRelLayout() {
  const EV = window.DetroitEvidence;
  if (!EV?.setLayout) return;
  const clips = EV.getClips?.() || [];
  const layout = {};
  clips.forEach((c, i) => {
    layout[c.clipId] = tutorialNodePos(i);
  });
  EV.setLayout(layout);
}

/** Prevent evidence-change → render re-entry while seeding tutorial nodes. */
let tutRelPrepLock = false;

/**
 * Hard prep for 拉一条关系: ensure 2 on-canvas nodes + visible layout.
 * @param {{ force?: boolean }} [opts] force=true clears and reseeds (tut-rel-seed / ensure-reltree)
 */
function prepareTutorialRelTree(opts = {}) {
  const EV = window.DetroitEvidence;
  if (!EV) return [];
  if (tutRelPrepLock) return EV.getClips?.() || [];
  const force = Boolean(opts.force);
  tutRelPrepLock = true;
  try {
    let clips = EV.getClips?.() || [];
    if (force || clips.length < 2) {
      EV.clearClips?.();
      for (let i = 0; i < 2; i++) {
        const art = firstBriefArticle(i) || { id: `tut-art-${i}`, title: `教学文章 ${i + 1}` };
        EV.addClip({
          text: `教学节点 ${i + 1}`,
          quote: `教学关系树节点 ${i + 1} · ${Date.now()}-${i}`,
          articleId: art.id || `tut-art-${i}`,
          articleTitle: art.title || `教学文章 ${i + 1}`,
          url: art.url || "#",
          sourceId: art.sourceId || "tutorial",
          sourceName: art.sourceName || "TUTORIAL",
          sectionId: art.sectionId || art.sourceId || "tutorial",
          body: `教学关系树节点 ${i + 1}`,
          kind: "highlight",
        });
      }
      clips = EV.getClips?.() || [];
      if (clips.length < 2) ensureTutorialClips(2);
    }
    resetTutorialRelLayout();
  } finally {
    tutRelPrepLock = false;
  }
  return EV.getClips?.() || [];
}

/** Best-effort: refresh seed quotes from article JSON so 回跳可命中正文. */
async function enrichTutorialClipsFromArticles() {
  const EV = window.DetroitEvidence;
  if (!EV?.getClips) return;
  const clips = EV.getClips() || [];
  if (clips.length >= 2) return;
  for (let i = clips.length; i < 2; i++) {
    const art = firstBriefArticle(i);
    const doc = await fetchArticleDoc(art?.id);
    seedTutorialClip(`笔记${i + 1}`, i, doc);
  }
}

function openTutorialReader(offset = 0) {
  const art = firstBriefArticle(offset);
  if (!art) {
    window.alert("简报里还没有可打开的条目。");
    return false;
  }
  const base = readerUrlFor(art);
  if (!base) return false;
  const u = new URL(base);
  u.searchParams.set("tut", "probe");
  const href = u.href;
  const win = window.open(href, `detroit_tut_${art.id}`, "popup=yes,width=980,height=860");
  return Boolean(win);
}

function runGuideSetup(setup) {
  if (!setup) return;
  if (
    setup === "basket-prep" ||
    setup === "ensure-basket-open" ||
    setup === "basket-open" ||
    setup === "basket-open-clear"
  ) {
    demoSeedForModes();
    state.basketOpen = setup !== "basket-prep";
    if (setup === "basket-prep") state.basketOpen = false;
    if (setup === "basket-open-clear") {
      state.basketOpen = true;
      window.DetroitEvidence?.clearClips?.();
      state.llmSuggestions = [];
    }
  }
  if (setup === "ensure-one-clip") {
    state.basketOpen = true;
    demoSeedForModes();
    if (clipCount() < 1) seedTutorialClip("笔记A", 0, null);
  }
  if (
    setup === "ensure-two-clips" ||
    setup === "ensure-two-clips-open" ||
    setup === "ensure-jumpable-clips"
  ) {
    state.basketOpen = true;
    demoSeedForModes();
    ensureTutorialClips(2);
    if (setup === "ensure-jumpable-clips") {
      void enrichTutorialClipsFromArticles().then(() => {
        if (isGuiding() && clipCount() < 2) {
          ensureTutorialClips(2);
          render();
        }
      });
    }
  }
  if (setup === "ensure-reltree") {
    prepareTutorialRelTree({ force: true });
    state.llmSuggestions = [];
    state.modeReturn = "tutorial";
  }
  if (setup === "confirm-with-selection" || setup === "options-ready") {
    demoSeedForModes();
    const section = BRIEF.sections?.[0];
    state.sectionId = section?.id || state.sectionId;
    // CH01 needs ≥2 picks so merge / 对比表 are demonstrable.
    const ids = (section?.articles || []).slice(0, 2).map((a) => a.id).filter(Boolean);
    if (ids.length) setSectionSelection(ids, { writeBasket: false });
    state.basketOpen = false;
  }
  if (setup === "prompt-ready") {
    demoSeedForModes();
    const section = BRIEF.sections?.[0] || currentSection();
    state.sectionId = section?.id || state.sectionId;
    if (state.selectedArticleIds.length < 2) {
      const ids = (section?.articles || []).slice(0, 2).map((a) => a.id).filter(Boolean);
      if (ids.length) setSectionSelection(ids, { writeBasket: false });
    }
    state.basketOpen = false;
    if (!String(state.prompt || "").trim() && !state.prompts.length) {
      const label = section?.options?.[0]?.label || "拆解核心概念";
      state.prompts = [];
      state.prompt = buildPrompt(section, label);
      pushPath(label);
    }
  }
}

function applyGuideStep() {
  const g = guideStep();
  if (!g) return;
  state.tutorial.practice = true;
  state.tutorial.chapterId = g.chapterId;
  state.modeReturn = "tutorial";
  runGuideSetup(g.setup);
  state.screen = g.screen || "brief";
  if (g.screen === "confirm" && !state.sectionId) {
    demoSeedForModes();
    state.sectionId = BRIEF.sections?.[0]?.id || null;
  }
  if (g.expect === "open-reltree" || g.spot === "basket-reltree") {
    state.basketOpen = true;
    ensureTutorialClips(2);
  }
}

function startGuideChapter(chapterId) {
  const DT = window.DetroitTutorial;
  if (!DT) return;
  const meta = DT.chapterMeta(chapterId);
  const idx = DT.indexOfId(meta.startId);
  if (idx < 0) return;
  state.tutorial.chapterId = chapterId;
  state.tutorial.guideIndex = idx;
  state.tutorial.feedback = "";
  state.tutorial.feedbackOn = false;
  pushPath(`TUTORIAL_${String(chapterId).toUpperCase()}`);
  applyGuideStep();
  render();
}

function exitGuideToHub() {
  state.tutorial.practice = false;
  state.tutorial.guideIndex = -1;
  state.tutorial.feedbackOn = false;
  state.basketOpen = false;
  state.screen = "tutorial";
  render();
}

function advanceGuide() {
  const DT = window.DetroitTutorial;
  const steps = DT?.STEPS || [];
  const cur = guideStep();
  if (!cur) return exitGuideToHub();
  const next = state.tutorial.guideIndex + 1;
  const nextStep = steps[next];
  if (!nextStep || nextStep.chapterId !== cur.chapterId) {
    markChapterCleared(cur.chapterId);
    state.tutorial.feedback = "本章完成";
    state.tutorial.feedbackOn = true;
    window.setTimeout(() => exitGuideToHub(), 700);
    return;
  }
  state.tutorial.guideIndex = next;
  applyGuideStep();
  render();
}

/**
 * Call after user actions. Returns true if the action matched and advanced.
 * @param {string} action
 */
function tutorialOnAction(action) {
  if (!isGuiding()) return false;
  const g = guideStep();
  if (!g) return false;
  let ok = false;
  if (g.expect === action) ok = true;
  if (g.expect === "clip-multi-2" && action === "clip-add" && clipCount() >= 2) ok = true;
  if (g.expect === "clip-add" && action === "clip-add") ok = true;
  if (
    g.expect === "article-select-2" &&
    action === "article-select" &&
    state.selectedArticleIds.length >= 2
  ) {
    ok = true;
  }
  if (!ok) return false;

  state.tutorial.feedback = "正确";
  state.tutorial.feedbackOn = true;

  // option-pick: advance to prompt/deliverable step immediately so isolate + coach match
  if (action === "option-pick") {
    const DT = window.DetroitTutorial;
    const steps = DT?.STEPS || [];
    const next = state.tutorial.guideIndex + 1;
    const nextStep = steps[next];
    if (nextStep && nextStep.chapterId === g.chapterId) {
      state.tutorial.guideIndex = next;
      applyGuideStep();
    } else {
      state.screen = "prompt";
    }
    window.setTimeout(() => {
      state.tutorial.feedbackOn = false;
      render();
    }, 520);
    render();
    return true;
  }

  window.setTimeout(() => {
    state.tutorial.feedbackOn = false;
    advanceGuide();
  }, 520);
  render();
  return true;
}

function renderTutorialGuideChrome() {
  if (!isGuiding()) return "";
  const g = guideStep();
  if (!g) return "";
  const DT = window.DetroitTutorial;
  const meta = DT?.chapterMeta(g.chapterId);
  const chapterSteps = DT?.stepsForChapter(g.chapterId) || [];
  const localIdx = chapterSteps.findIndex((s) => s.id === g.id);
  const showOpenReader =
    g.spot === "tut-open-reader" ||
    g.expect === "clip-add" ||
    g.expect === "clip-multi-2";
  const showSubmit = g.expect === "basket-submit";
  const showPromptAck = g.expect === "prompt-ack";
  const openLabel =
    g.expect === "clip-multi-2" ? "再开阅读壳 · 继续划词" : "打开阅读壳 · 开始划词";
  return `
    <aside class="tut-coach tut-coach--guide" role="status">
      <div class="tut-coach__badge">教学 ${escapeHtml(meta?.chapter || "")} · ${escapeHtml(
        meta?.title || ""
      )} · ${localIdx + 1}/${chapterSteps.length}</div>
      <div class="tut-coach__title">${escapeHtml(g.title)}</div>
      <div class="tut-coach__text">${escapeHtml(g.coach)}</div>
      ${
        showOpenReader
          ? `<button class="btn btn--primary is-tut-spot" type="button" data-action="tut-open-reader" data-tut-spot="tut-open-reader">${openLabel}</button>`
          : ""
      }
      ${
        showSubmit
          ? `<button class="btn btn--primary is-tut-spot" type="button" data-action="tut-basket-submit" data-tut-spot="basket-submit">确认投入</button>`
          : ""
      }
      ${
        showPromptAck
          ? `<button class="btn btn--primary" type="button" data-action="tut-prompt-ack">看完产出 · 完成本章</button>`
          : ""
      }
      <div class="tut-coach__actions">
        <button class="btn" type="button" data-action="tut-hub">回教学台</button>
        <button class="btn" type="button" data-action="tut-leave">离开教学</button>
      </div>
      <div class="tut-ok ${state.tutorial.feedbackOn ? "is-on" : ""}" aria-live="polite">${
        state.tutorial.feedbackOn ? "✓ " : ""
      }${escapeHtml(state.tutorial.feedback || "")}</div>
    </aside>
  `;
}

function renderTutorial() {
  const DT = window.DetroitTutorial;
  const chapters = DT?.CHAPTERS || [];
  const quests = chapters
    .map((c) => {
      const cleared = state.tutorial.cleared.includes(c.id);
      return `
        <button type="button" class="tut-quest ${cleared ? "is-clear" : ""}" data-action="tut-start" data-chapter="${escapeHtml(
          c.id
        )}">
          <span class="tut-quest__ch">CH.${escapeHtml(c.chapter)}</span>
          <span class="tut-quest__body">
            <span class="tut-quest__title">${escapeHtml(c.title)}</span>
            <span class="tut-quest__tag">${escapeHtml(c.blurb)}${cleared ? " · CLEAR" : ""}</span>
          </span>
          <span class="tut-quest__mark">${cleared ? "✔" : "▶"}</span>
        </button>`;
    })
    .join("");
  const clearedN = chapters.filter((c) => state.tutorial.cleared.includes(c.id)).length;
  const progress = chapters.length ? Math.round((clearedN / chapters.length) * 100) : 0;

  return `
    <section class="screen tut-screen">
      <div class="kicker">[ 新手教学 ] 聚光灯指引 · 做对再前进</div>
      <div class="tut-layout">
        <aside class="tut-rail">
          <div class="tut-rail__head">三章关卡</div>
          <div class="tut-quests">${quests}</div>
          <div class="tut-progress" aria-hidden="true">
            <div class="tut-progress__bar" style="width:${progress}%"></div>
          </div>
          <div class="tut-progress__label">PROGRESS ${progress}%</div>
        </aside>
        <div class="tut-main">
          <div class="tut-chapter">GUIDED RUN</div>
          <h1 class="hero-title tut-title">动手学<br />三件事</h1>
          <div class="tut-dialog">
            <div class="tut-dialog__who">
              <span class="tut-dialog__avatar" aria-hidden="true">D</span>
              <span>OPERATOR // GUIDE</span>
            </div>
            <div class="tut-dialog__line">建议顺序：简报与第一步 → 证据篮与划词取证 → 关系树。点左侧章节开始。</div>
          </div>
          <div class="toolbar tut-toolbar">
            <button class="btn btn--primary" type="button" data-action="tut-start" data-chapter="brief">从简报开始</button>
            <button class="btn" type="button" data-action="tut-leave">离开教学</button>
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderSchedule() {
  const s = state.schedule;
  const clock = parseAt(s.at);
  const countdown = computeCountdownLabel();
  const armedClass = s.enabled ? "is-armed" : "is-disarmed";
  const stampLine = state.scheduleStamp?.date
    ? `上次推送 · ${state.scheduleStamp.date} ${state.scheduleStamp.at || ""}`
    : "上次推送 · 还没有";
  const gateReason = {
    disabled: "当前已关闭推送",
    already_fired_today: "今天已经推过一次",
    outside_window: "现在还没到点",
    in_window: "已到推送窗口",
  };
  const gateLine = state.scheduleGate
    ? `${gateReason[state.scheduleGate.reason] || "状态未知"}${
        state.scheduleGate.now
          ? ` · 现在 ${String(state.scheduleGate.now.hour).padStart(2, "0")}:${String(
              state.scheduleGate.now.minute
            ).padStart(2, "0")}`
          : ""
      }`
    : "状态 · 读取中";
  const tzOpts = TX_TZ_OPTIONS.map(
    (tz) =>
      `<option value="${escapeHtml(tz)}" ${tz === s.tz ? "selected" : ""}>${escapeHtml(tz)}</option>`
  ).join("");
  const chips = TX_PRESETS.map((p) => {
    const active = p === clock.at ? "is-active" : "";
    return `<button class="tx-chip ${active}" type="button" data-action="tx-preset" data-at="${p}">${p}</button>`;
  }).join("");

  return `
    <section class="screen tx-screen">
      <div class="kicker">[ 播报时间台 ] 飞书日报</div>
      <div class="tx-hero">
        <div class="tx-clock ${armedClass}" id="tx-clock">${escapeHtml(clock.at)}</div>
        <div class="tx-countdown ${countdown.cls}" id="tx-countdown">
          <span class="tx-countdown__dot" aria-hidden="true"></span>
          <span>${escapeHtml(countdown.text)}</span>
        </div>
      </div>

      <div class="tx-console">
        <div class="tx-pad">
          <div class="tx-pad__label">推送时刻</div>
          <div class="tx-wheels" aria-label="broadcast time">
            <div class="tx-wheel">
              <button class="tx-wheel__btn" type="button" data-action="tx-bump" data-unit="hour" data-delta="1">▲ HOUR</button>
              <input
                class="tx-wheel__value tx-wheel__input"
                id="tx-hour"
                type="text"
                inputmode="numeric"
                maxlength="2"
                size="2"
                autocomplete="off"
                spellcheck="false"
                aria-label="hour"
                value="${String(clock.hour).padStart(2, "0")}"
              />
              <button class="tx-wheel__btn" type="button" data-action="tx-bump" data-unit="hour" data-delta="-1">▼ HOUR</button>
            </div>
            <div class="tx-colon" aria-hidden="true">:</div>
            <div class="tx-wheel">
              <button class="tx-wheel__btn" type="button" data-action="tx-bump" data-unit="minute" data-delta="5">▲ MIN</button>
              <input
                class="tx-wheel__value tx-wheel__input"
                id="tx-min"
                type="text"
                inputmode="numeric"
                maxlength="2"
                size="2"
                autocomplete="off"
                spellcheck="false"
                aria-label="minute"
                value="${String(clock.minute).padStart(2, "0")}"
              />
              <button class="tx-wheel__btn" type="button" data-action="tx-bump" data-unit="minute" data-delta="-5">▼ MIN</button>
            </div>
          </div>
          <label class="tx-at-label">
            <span>直接输入</span>
            <input
              class="tx-at-input"
              id="tx-at"
              type="time"
              value="${escapeHtml(clock.at)}"
              aria-label="broadcast time input"
            />
          </label>
          <div class="tx-presets">${chips}</div>
        </div>
        <div class="tx-pad">
          <div class="tx-pad__label">推送开关</div>
          <div class="tx-row">
            <button class="tx-toggle ${s.enabled ? "is-on" : "is-off"}" type="button" data-action="tx-toggle" aria-pressed="${
              s.enabled ? "true" : "false"
            }">
              <span class="tx-toggle__sw" aria-hidden="true"></span>
              <span>${s.enabled ? "已开启" : "已关闭"}</span>
            </button>
            <label class="dim" style="text-transform:none;letter-spacing:0.04em">
              时区
              <select class="tx-select" id="tx-tz" data-action="tx-tz">${tzOpts}</select>
            </label>
          </div>
          <div class="tx-meta">
            <div><strong>${escapeHtml(stampLine)}</strong></div>
            <div>${escapeHtml(gateLine)}</div>
          </div>
          <div class="tx-status ${
            state.scheduleMsgKind === "ok" ? "is-ok" : state.scheduleMsgKind === "err" ? "is-err" : ""
          }" id="tx-status">${escapeHtml(state.scheduleMsg || " ")}</div>
        </div>
      </div>

      <div class="toolbar">
        <button class="btn btn--primary" type="button" data-action="tx-save">保存播报设置</button>
        <button class="btn" type="button" data-action="tx-reload">重新读取</button>
        <button class="btn" type="button" data-nav="boot">返回菜单</button>
      </div>
    </section>
  `;
}

function renderBrief() {
  const sections = BRIEF.sections || [];
  if (!sections.length) {
    return `<section class="screen"><p class="lede">今日还没有板块数据，稍后再来看看。</p></section>`;
  }
  const lead = sections[0];
  const rest = sections.slice(1);
  const clipsN = clipCount();
  const g = guideStep();
  const isolate = isGuiding() ? g?.isolate : "";
  const basketOnly = isolate === "basket-stage";
  const sectionsOnly = isolate === "sections-only";
  const basketHint = state.basketOpen
    ? `证据篮已打开 · clips ${clipsN} · 文章 ${state.evidenceBasket.length}`
    : "点证据篮或按 R 打开";
  const sectionList = (sectionsOnly ? [lead] : [lead, ...rest])
    .map((s, idx) => {
      const inBasket = state.evidenceBasket.filter((e) => e.sectionId === s.id).length;
      const isLeadSpot = idx === 0;
      return `
          <button class="section ${idx === 0 ? "section--lead" : ""} ${
            state.basketOpen ? "section--scan" : ""
          }${isLeadSpot ? tutSpotClass("section-lead") : ""}" type="button" data-section="${s.id}" ${
            isLeadSpot ? 'data-tut-spot="section-lead"' : ""
          } style="--scan-i:${idx}">
            <div class="section__scan-tag">NODE ${String(idx + 1).padStart(2, "0")}${
              inBasket ? ` · BASKET ${inBasket}` : ""
            }</div>
            <div class="section__meta">${escapeHtml(s.tag)}</div>
            <div class="section__source">${escapeHtml(s.sourceName || s.id)} · 仅本源</div>
            <h2 class="section__title">${escapeHtml(s.title)}</h2>
            ${
              sectionsOnly
                ? ""
                : `<p class="section__summary">${escapeHtml(s.summary)}</p>
            <div class="section__flag">可行动 · ${(s.articles || []).length} 条（同一信源）</div>`
            }
          </button>`;
    })
    .join("");

  return `
    <section class="screen screen--brief ${state.basketOpen ? "is-scanning" : ""} ${
      basketOnly ? "is-tut-basket" : ""
    } ${sectionsOnly ? "is-tut-sections" : ""}">
      <div class="analyze-chrome" aria-hidden="true"></div>
      ${
        basketOnly
          ? `<div class="kicker">[ 教学 · 证据篮 ] 其它简报内容已收起</div>`
          : sectionsOnly
            ? `<div class="kicker">[ 教学 · 简报 ] 板块卡片 → 议题确认</div>`
            : `<div class="kicker">[ BRIEFING ] ${escapeHtml(BRIEF.date)} · ${escapeHtml(dataBadge())}</div>`
      }
      ${
        sectionsOnly
          ? ""
          : `<div class="mode-rail">
        <button class="mode-switch ${state.basketOpen ? "is-on" : ""} ${tutSpotClass(
          "basket-toggle"
        )}" type="button" data-action="toggle-basket" data-tut-spot="basket-toggle">
          <span class="mode-switch__key">R</span>
          <span>${
            state.basketOpen
              ? "关闭证据篮"
              : clipsN || state.evidenceBasket.length
                ? `证据篮 · ${clipsN || state.evidenceBasket.length}`
                : "证据篮"
          }</span>
        </button>
        <span class="mode-rail__hint">${basketHint}</span>
      </div>
      ${renderBasketPanel("brief")}`
      }
      ${
        basketOnly
          ? ""
          : sectionsOnly
            ? `<div class="sections sections--tut">${sectionList}</div>`
            : `<h1 class="hero-title" style="font-size:clamp(1.8rem,5vw,3.4rem)">${escapeHtml(
                BRIEF.headline
              )}</h1>
      <p class="lede">${escapeHtml(BRIEF.lede)}</p>
      <div class="sections ${state.basketOpen ? "sections--analyze" : ""}">${sectionList}</div>`
      }
    </section>
  `;
}

function renderPathGraph() {
  const model = buildFlowModel();
  return `
    <section class="screen screen--flow">
      <div class="kicker">[ buye ] CHAPTER COMPLETE · FLOWCHART</div>
      <h1 class="hero-title" style="font-size:clamp(1.6rem,4.5vw,3rem)">PATH<br />GRAPH</h1>
      <div class="flow-map">
        <div class="flow-trunk">
          ${model.trunk
            .map(
              (n) => `
            <div class="flow-node ${n.done ? "is-done" : "is-dim"}">
              <div class="flow-node__id">${escapeHtml(n.id)}</div>
              <div class="flow-node__label">${escapeHtml(n.label)}</div>
              <div class="flow-node__detail">${escapeHtml(n.detail)}</div>
            </div>
            <div class="flow-rail ${n.done ? "is-on" : ""}" aria-hidden="true"></div>`
            )
            .join("")}
          <div class="flow-branch-row">
            ${model.branches
              .map(
                (b) => `
              <div class="flow-node flow-node--branch is-${b.state}">
                <div class="flow-node__id">${escapeHtml(b.id.toUpperCase())}</div>
                <div class="flow-node__label">${escapeHtml(b.label)}</div>
                <div class="flow-node__detail">${escapeHtml(b.detail)}</div>
                <div class="flow-node__badge">${b.state === "taken" ? "TAKEN" : "LOCKED"}</div>
              </div>`
              )
              .join("")}
          </div>
          <div class="flow-rail is-on" aria-hidden="true"></div>
          <div class="flow-node is-end is-done">
            <div class="flow-node__id">END</div>
            <div class="flow-node__label">${escapeHtml(model.end.label)}</div>
            <div class="flow-node__detail">${escapeHtml(model.end.detail)}</div>
          </div>
        </div>
      </div>
      <div class="status-strip" style="margin-top:1.5rem">
        <div><dt>TRACE</dt><dd>${escapeHtml(state.path.join(" › "))}</dd></div>
        <div><dt>BRANCHES</dt><dd>${model.branches.filter((b) => b.state === "taken").length}/${model.branches.length}</dd></div>
        <div><dt>MODE</dt><dd>DEMO FLOW</dd></div>
      </div>
      ${renderUserGraphStrip()}
      <div class="toolbar">
        <button class="btn btn--primary" type="button" data-nav="brief">返回简报</button>
        <button class="btn" type="button" data-action="open-reltree">RELATION TREE</button>
        <button class="btn" type="button" data-action="concepts-suggest">生成概念草稿</button>
        <button class="btn" type="button" data-nav="done">行动记录</button>
        <button class="btn" type="button" data-nav="boot">系统重启</button>
      </div>
    </section>
  `;
}


function renderConfirm() {
  const section = currentSection();
  const n = state.selectedArticleIds.length;
  const picked = selectedArticles();
  const g = guideStep();
  const isolate = isGuiding() ? g?.isolate : "";
  const lite = isolate === "confirm-lite";
  const firstOnly = isolate === "confirm-first";
  const tutConfirm = lite || firstOnly;
  // Tutorial confirm shows ≥2 rows so merge / 对比 can be taught.
  const arts =
    lite || firstOnly ? (section.articles || []).slice(0, Math.max(2, lite ? 2 : 1)) : section.articles;
  let actions = "";
  if (firstOnly) {
    // Tutorial only demos the three outputs; skip teaching merge/split.
    actions = `${renderChoice("yes", "确认，生成第一步建议", "进入三种产出", 0)}`;
  } else if (n === 0) {
    actions = `
      <div class="hint-box">${lite ? "先勾选至少两篇条目。" : "先勾选一条条目。"}</div>
      ${lite ? "" : renderChoice("skip", "整板块稍后再说", "写入 skipped", 0)}
    `;
  } else if (n === 1) {
    actions = `
      <div class="hint-box">${lite ? "再勾选一篇（至少两篇才能演示对照表）。" : ""}</div>
      ${
        lite
          ? ""
          : `${renderChoice("open-one", "打开阅读壳", "去原文阅读", 0)}
      ${renderChoice("yes", "确认，生成第一步建议", "进入选项集", 1)}
      ${renderChoice("skip", "稍后再说", "写入 skipped", 2)}`
      }
    `;
  } else {
    actions = `
      ${renderChoice(
        "open-many",
        `阅读壳打开 ${Math.min(n, 4)} 条`,
        n > 4 ? "最多 4 窗" : "多窗口对照",
        0
      )}
      ${
        lite
          ? ""
          : `${renderChoice("yes-merge", "合并为一次 Agent 会话", "一条提示词含多链接", 1)}
      ${renderChoice("yes-split", "拆成多条 Agent 提示词", "每条原文一次会话", 2)}
      ${renderChoice("skip", "稍后再说", "写入 skipped", 3)}`
      }
    `;
  }
  return `
    <section class="screen ${state.basketOpen ? "is-scanning" : ""} ${
      tutConfirm ? "is-tut-confirm" : ""
    } ${firstOnly ? "is-tut-first" : ""}">
      <div class="kicker">${
        firstOnly
          ? "[ 教学 · 第一步 ]"
          : lite
            ? "[ 教学 · 议题确认 ]"
            : "[ 议题确认 ] 先选条目，再行动"
      }</div>
      ${tutConfirm ? "" : renderBasketPanel("confirm")}
      ${
        tutConfirm
          ? `<p class="lede">${
              firstOnly
                ? "第一步：进入三种产出（概念卡 / 五分钟小成果+结构化项目案 / 对照表）。"
                : "议题确认：至少选两篇，才能演示对照表。"
            }</p>`
          : `<h1 class="hero-title" style="font-size:clamp(1.6rem,4vw,2.8rem)">${escapeHtml(
              section.sourceName || section.title
            )}</h1>`
      }
      <div class="panel-block">
        <div class="kicker" style="margin:0 0 .6rem">${
          firstOnly ? "已选条目（≥2）" : lite ? "至少选中两篇" : "勾选条目"
        }</div>
        ${
          tutConfirm
            ? ""
            : `<div class="toolbar" style="margin:0 0 .75rem">
          <button class="btn" type="button" data-action="select-all">全选</button>
          <button class="btn" type="button" data-action="select-none">清空本页</button>
        </div>`
        }
        ${renderArticleList(arts, !firstOnly)}
      </div>
      <div class="choice-list">${actions}</div>
      ${
        tutConfirm
          ? ""
          : `<div class="toolbar">
        <button class="btn" type="button" data-nav="brief">← 返回简报</button>
      </div>`
      }
    </section>
  `;
}

function renderOptions() {
  const section = currentSection();
  const g = guideStep();
  const optionsIntro = isGuiding() && (g?.isolate === "options-intro" || g?.isolate === "options-lite");
  const choices = section.options
    .map((o, i) => renderChoice(o.id, o.label, o.outcome, i))
    .join("");
  return `
    <section class="screen ${optionsIntro ? "is-tut-options" : ""}">
      <div class="kicker">${
        optionsIntro ? "[ 教学 · 第一步产出 ]" : "[ FIRST STEP ] 选择会改变路径"
      }</div>
      <h1 class="hero-title" style="font-size:clamp(1.6rem,4vw,2.8rem)">第一步建议</h1>
      <p class="lede">${
        optionsIntro
          ? "三种产出：概念卡 / 五分钟小成果+结构化项目案 / 对照表。任选其一生成提示词。"
          : `仅针对你已勾选的 ${state.selectedArticleIds.length} 条。点选后写入提示词，不会带上未选项。`
      }</p>
      <div class="choice-list${optionsIntro ? " is-tut-spot" : ""}"${
        optionsIntro ? ' data-tut-spot="options-block"' : ""
      }>
        ${choices}
        ${
          optionsIntro
            ? ""
            : `${renderChoice("custom", "【自定义输入】", "手写完整需求", section.options.length)}
        ${renderChoice("back", "【稍后再说】", "返回议题确认", section.options.length + 1)}`
        }
      </div>
      ${
        optionsIntro
          ? ""
          : `<div class="custom-input" hidden id="custom-box">
        <input id="custom-field" type="text" maxlength="80" placeholder="输入你的完整需求…" />
        <button class="btn btn--primary" type="button" data-action="submit-custom">锁定并生成提示词</button>
      </div>`
      }
    </section>
  `;
}

function renderPrompt() {
  const g = guideStep();
  const tutPrompt = isGuiding() && (g?.isolate === "prompt-view" || g?.screen === "prompt");
  const multi = state.prompts.length > 1;
  if (multi) {
    return `
    <section class="screen ${tutPrompt ? "is-tut-prompt" : ""}">
      <div class="kicker">${tutPrompt ? "[ 教学 · 产出提示词 ]" : "[ PROMPT BUNDLE ] 多会话拆分"}</div>
      <h1 class="hero-title" style="font-size:clamp(1.6rem,4vw,2.8rem)">${state.prompts.length} 条提示词</h1>
      <p class="lede">${
        tutPrompt
          ? "三种产出最终都落成可复制提示词。浏览下方内容，再在教学条完成本章。"
          : "每条对应一篇原文，可分别开一个 Cursor / Agent 会话粘贴。浏览器不会替你创建 IDE 会话，但提示词已拆好。"
      }</p>
      ${state.prompts
        .map(
          (p, i) => `
        <div class="panel-block">
          <div class="kicker" style="margin:0 0 .5rem">SESSION ${String(i + 1).padStart(2, "0")} · ${escapeHtml(
            p.article.title.slice(0, 36)
          )}</div>
          <textarea class="prompt-box${i === 0 ? tutSpotClass("prompt-box") : ""}" data-prompt-index="${i}" ${
            i === 0 ? 'data-tut-spot="prompt-box"' : ""
          } style="min-height:140px">${escapeHtml(p.prompt)}</textarea>
          <div class="toolbar">
            <button class="btn btn--primary" type="button" data-action="copy-index" data-index="${i}">复制本条</button>
            <a class="btn" href="${escapeHtml(p.article.url)}" target="_blank" rel="noreferrer">打开原文</a>
          </div>
        </div>`
        )
        .join("")}
      ${
        tutPrompt
          ? ""
          : `<div class="toolbar">
        <button class="btn" type="button" data-action="submit">标记全部已递交</button>
        <button class="btn" type="button" data-nav="options">← 重选第一步</button>
      </div>`
      }
    </section>`;
  }
  return `
    <section class="screen ${tutPrompt ? "is-tut-prompt" : ""}">
      <div class="kicker">${tutPrompt ? "[ 教学 · 产出提示词 ]" : "[ PROMPT PREVIEW ] 可修改后递交"}</div>
      <h1 class="hero-title" style="font-size:clamp(1.6rem,4vw,2.8rem)">${
        tutPrompt ? "产出提示词" : "完整提示词"
      }</h1>
      <p class="lede">${
        tutPrompt
          ? "概念卡 / 记录单 / 对比表最终都是这样一份指令。可复制到 Cursor / Agent 执行。"
          : "仅包含你勾选的条目。复制到 Cursor / Agent 执行，或模拟递交。"
      }</p>
      <textarea class="prompt-box${tutSpotClass("prompt-box")}" id="prompt-field" data-tut-spot="prompt-box">${escapeHtml(
        state.prompt
      )}</textarea>
      <div class="toolbar">
        <button class="btn btn--primary" type="button" data-action="copy">复制提示词</button>
        ${
          tutPrompt
            ? ""
            : `<button class="btn" type="button" data-action="submit">模拟递交执行</button>
        <button class="btn" type="button" data-nav="options">← 重选第一步</button>`
        }
      </div>
    </section>
  `;
}

function renderDone() {
  const section = currentSection();
  return `
    <section class="screen">
      <div class="kicker">[ PATH RECORDED ]</div>
      <h1 class="hero-title" style="font-size:clamp(1.8rem,5vw,3.2rem)">已行动</h1>
      <div class="status-strip">
        <div><dt>SECTION</dt><dd>${escapeHtml(section?.title || "—")}</dd></div>
        <div><dt>RESULT</dt><dd>ACTED</dd></div>
        <div><dt>DATA</dt><dd>${state.dataStatus === "live" ? "LIVE" : "DEMO"}</dd></div>
      </div>
      <div class="grid-1px">
        <div class="panel">
          <div class="kicker" style="margin:0 0 0.5rem">PATH TRACE</div>
          <div>${escapeHtml(state.path.join(" → "))}</div>
        </div>
      </div>
      <div class="toolbar">
        <button class="btn btn--primary" type="button" data-action="open-pathgraph">进入 PATH GRAPH</button>
        <button class="btn" type="button" data-nav="brief">返回简报</button>
        <button class="btn" type="button" data-nav="boot">系统重启</button>
      </div>
    </section>
  `;
}

function lockAndThen(btn, next) {
  if (btn?.classList.contains("choice")) {
    btn.classList.add("is-locked");
    flashLock();
    setTimeout(next, 420);
  } else {
    next();
  }
}

function goPrompt(optionLabel, custom) {
  const section = currentSection();
  state.prompts = [];
  state.prompt = buildPrompt(section, optionLabel, custom);
  state.screen = "prompt";
  pushPath(custom?.trim() || optionLabel);
  render();
}

function bind() {
  stage.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-nav");
      if (target === "boot") {
        summonBoot({ hard: true });
        return;
      }
      if (target === "tutorial") {
        state.tutorial.practice = false;
        state.basketOpen = false;
      }
      state.screen = target;
      render();
    });
  });

  stage.querySelectorAll("[data-section]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.sectionId = btn.getAttribute("data-section");
      state.prompts = [];
      // Fresh 议题确认 from brief: drop sticky picks (basket sync was keeping old selection).
      if (!shouldPreserveArticleSelectionOnSectionEnter()) {
        state.selectedArticleIds = [];
      }
      pushPath(state.sectionId.toUpperCase());
      state.screen = "confirm";
      if (tutorialOnAction("section-click")) return;
      render();
    });
  });

  stage.querySelectorAll("[data-article-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleArticleSelection(btn.getAttribute("data-article-id"));
      // article-select-2 is gated inside tutorialOnAction (needs ≥2 picks).
      if (tutorialOnAction("article-select")) return;
      render();
    });
  });

  stage.querySelectorAll("[data-action='select-all']").forEach((btn) => {
    btn.addEventListener("click", () => {
      setSectionSelection((currentSection()?.articles || []).map((a) => a.id));
      render();
    });
  });
  stage.querySelectorAll("[data-action='select-none']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const section = currentSection();
      const articleIds = (section?.articles || []).map((a) => a.id).filter(Boolean);
      setSectionSelection([]);
      // 清空本页：连同本板块文章上的划词 clips 一并清掉
      window.DetroitEvidence?.clearClipsForArticles?.(articleIds);
      if (section?.id) {
        state.evidenceBasket = state.evidenceBasket.filter((e) => e.sectionId !== section.id);
      }
      state.llmSuggestions = [];
      render();
    });
  });

  stage.querySelectorAll("[data-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-choice");
      const section = currentSection();

      if (state.screen === "boot") {
        lockAndThen(btn, () => {
          if (id === "enter") {
            state.tutorial.practice = false;
            pushPath("BRIEF");
            state.basketOpen = false;
            state.screen = "brief";
            render();
          } else if (id === "open-tutorial") {
            state.tutorial.practice = false;
            state.tutorial.guideIndex = -1;
            state.tutorial.chapterId = null;
            pushPath("TUTORIAL");
            state.screen = "tutorial";
            render();
          } else if (id === "open-schedule") {
            pushPath("TX_SCHEDULE");
            state.scheduleMsg = "";
            state.scheduleMsgKind = "";
            state.screen = "schedule";
            loadSchedule().finally(() => render());
          } else if (id === "open-kg") {
            state.modeReturn = "boot";
            state.kgHighlightIds = [];
            pushPath("LONG_TERM_KG");
            state.screen = "kg";
            render();
          } else if (id === "report") {
            window.open("data/report.html", "_blank", "noopener,noreferrer");
          }
        });
        return;
      }

      if (state.screen === "confirm") {
        lockAndThen(btn, () => {
          if (id === "open-one" || id === "open-many") {
            if (tutorialOnAction(id === "open-many" ? "open-many" : "open-one")) return;
            const picked = selectedArticles();
            if (!picked.length) {
              window.alert("请先勾选要阅读的条目。");
              return;
            }
            // Always open the current selection (never fall back to articles[0]).
            openReadersFor(id === "open-one" ? [picked[0]] : picked);
            pushPath(picked.length > 1 ? `READER_${picked.length}` : "READER");
            return;
          }
          if (id === "yes" || id === "yes-merge") {
            if (tutorialOnAction("confirm-yes")) return;
            state.prompts = [];
            pushPath(id === "yes-merge" ? "MERGE" : "CONFIRM");
            state.screen = "options";
            render();
            return;
          }
          if (id === "yes-split") {
            pushPath("SPLIT");
            state.screen = "options";
            state.optionId = "split-pending";
            render();
            return;
          }
          if (id === "skip") {
            pushPath("SKIPPED");
            state.screen = "done";
            render();
            return;
          }
        });
        return;
      }

      if (state.screen === "options") {
        if (id === "back") {
          lockAndThen(btn, () => {
            state.screen = "confirm";
            render();
          });
          return;
        }
        if (id === "custom") {
          const box = document.getElementById("custom-box");
          box.hidden = false;
          document.getElementById("custom-field").focus();
          return;
        }
        const option = section.options.find((o) => o.id === id);
        lockAndThen(btn, () => {
          // Always materialize the prompt first so CH01 can show the deliverable.
          if (state.path.includes("SPLIT") || state.optionId === "split-pending") {
            state.prompts = buildSplitPrompts(section, option.label);
            state.prompt = state.prompts[0]?.prompt || "";
            state.optionId = null;
            pushPath(option.label);
          } else {
            state.prompts = [];
            state.prompt = buildPrompt(section, option.label);
            pushPath(option.label);
          }
          // Show prompt screen immediately (even during tutorial "正确" flash).
          state.screen = "prompt";
          if (tutorialOnAction("option-pick")) return;
          render();
        });
      }
    });
  });

  const submitCustom = stage.querySelector("[data-action='submit-custom']");
  if (submitCustom) {
    submitCustom.addEventListener("click", () => {
      const value = document.getElementById("custom-field").value;
      if (!value.trim()) {
        document.getElementById("custom-field").focus();
        return;
      }
      const section = currentSection();
      if (state.path.includes("SPLIT") || state.optionId === "split-pending") {
        state.prompts = buildSplitPrompts(section, "自定义需求", value);
        state.prompt = state.prompts[0]?.prompt || "";
        state.optionId = null;
        state.screen = "prompt";
        pushPath("自定义需求");
        render();
      } else {
        goPrompt("自定义需求", value);
      }
    });
  }

  const copyBtn = stage.querySelector("[data-action='copy']");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const text = document.getElementById("prompt-field").value;
      state.prompt = text;
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = "已复制";
        setTimeout(() => (copyBtn.textContent = "复制提示词"), 1200);
      } catch {
        copyBtn.textContent = "复制失败，请手动选中";
      }
    });
  }

  stage.querySelectorAll("[data-action='copy-index']").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.getAttribute("data-index"));
      const box = stage.querySelector(`textarea[data-prompt-index="${idx}"]`);
      const text = box?.value || state.prompts[idx]?.prompt || "";
      if (box) state.prompts[idx].prompt = text;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "已复制";
        setTimeout(() => (btn.textContent = "复制本条"), 1200);
      } catch {
        btn.textContent = "复制失败";
      }
    });
  });

  const submitBtn = stage.querySelector("[data-action='submit']");
  if (submitBtn) {
    submitBtn.addEventListener("click", () => {
      const single = document.getElementById("prompt-field");
      if (single) state.prompt = single.value;
      pushPath("EXECUTE");
      flashLock();
      setTimeout(() => {
        state.modeReturn = "done";
        state.screen = "pathgraph";
        render();
      }, 400);
    });
  }

  stage.querySelectorAll("[data-action='toggle-basket']").forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleBasketOpen();
      if (state.basketOpen && tutorialOnAction("basket-open")) return;
      render();
    });
  });

  stage.querySelectorAll("[data-action='basket-remove']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-id");
      removeBasketId(id);
      state.selectedArticleIds = state.selectedArticleIds.filter((x) => x !== id);
      render();
    });
  });

  stage.querySelectorAll("[data-action='clip-remove']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-clip-id");
      window.DetroitEvidence?.removeClip(id);
      if (tutorialOnAction("clip-remove")) return;
      render();
    });
  });

  stage.querySelectorAll("[data-action='clip-jump']").forEach((btn) => {
    btn.addEventListener("click", () => {
      openClipJump(btn.getAttribute("data-clip-id"));
      if (tutorialOnAction("clip-jump")) return;
    });
  });

  stage.querySelectorAll("[data-action='basket-clear']").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.evidenceBasket = [];
      state.selectedArticleIds = [];
      window.DetroitEvidence?.clearClips();
      state.llmSuggestions = [];
      // Force sister reader windows to drop stale clip UI
      try {
        localStorage.setItem("detroit-evidence-clips-tick", String(Date.now()));
      } catch {
        /* ignore */
      }
      render();
    });
  });


  stage.querySelectorAll("[data-action='basket-reltree'], [data-action='open-reltree']").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (isGuiding()) {
        prepareTutorialRelTree({ force: true });
      } else {
        const clipsN = window.DetroitEvidence?.getClips()?.length || 0;
        if (clipsN < 2) {
          demoSeedForModes();
          ensureTutorialClips(2);
        }
      }
      state.modeReturn = isGuiding() ? "tutorial" : state.screen === "reltree" ? "brief" : state.screen;
      state.llmSuggestions = [];
      pushPath("RELATION_TREE");
      state.screen = "reltree";
      if (tutorialOnAction("open-reltree")) return;
      render();
    });
  });

  stage.querySelectorAll("[data-action='edge-remove']").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.DetroitEvidence?.removeEdge(btn.getAttribute("data-edge-id"));
      render();
    });
  });

  stage.querySelectorAll("[data-action='sug-accept']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.getAttribute("data-sug-i"));
      const sug = state.llmSuggestions[i];
      if (!sug) return;
      const result = window.DetroitEvidence?.addEdge({
        from: sug.from,
        to: sug.to,
        type: sug.type,
        provenance: "model_suggested",
        note: sug.reason || "",
      });
      if (!result?.ok) {
        window.alert(`采纳失败：${result?.reason || "unknown"}`);
        return;
      }
      render();
    });
  });

  stage.querySelectorAll("[data-action='llm-heuristic']").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.llmSuggestions = window.DetroitEvidence?.heuristicSuggestEdges?.() || [];
      render();
    });
  });

  stage.querySelectorAll("[data-action='llm-copy-prompt']").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const prompt = window.DetroitEvidence?.buildLlmPrompt?.() || "";
      try {
        await navigator.clipboard.writeText(prompt);
        btn.textContent = "已复制";
        setTimeout(() => (btn.textContent = "复制校验提示词"), 1200);
      } catch {
        window.prompt("复制提示词：", prompt);
      }
    });
  });

  stage.querySelectorAll("[data-action='llm-run']").forEach((btn) => {
    btn.addEventListener("click", async () => {
      // sessionStorage only (cleared when tab closes) — avoid durable localStorage secret.
      try {
        localStorage.removeItem("detroit-llm-key");
      } catch {
        /* ignore */
      }
      let apiKey = "";
      try {
        apiKey = sessionStorage.getItem("detroit-llm-key") || "";
      } catch {
        apiKey = "";
      }
      if (!apiKey) {
        const entered = window.prompt(
          "粘贴 LLM API Key（仅存本标签页 sessionStorage，关页即清；不入库）。取消则只用启发式。"
        );
        if (!entered) {
          state.llmSuggestions = window.DetroitEvidence?.heuristicSuggestEdges?.() || [];
          render();
          return;
        }
        apiKey = entered.trim();
        try {
          sessionStorage.setItem("detroit-llm-key", apiKey);
        } catch {
          /* memory-only for this click */
        }
      }
      const url =
        sessionStorage.getItem("detroit-llm-url") ||
        localStorage.getItem("detroit-llm-url") ||
        "https://api.openai.com/v1/chat/completions";
      const prompt = window.DetroitEvidence?.buildLlmPrompt?.() || "";
      btn.disabled = true;
      btn.textContent = "请求中…";
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model:
              sessionStorage.getItem("detroit-llm-model") ||
              localStorage.getItem("detroit-llm-model") ||
              "gpt-4o-mini",
            temperature: 0.2,
            messages: [
              { role: "system", content: "Return JSON only." },
              { role: "user", content: prompt },
            ],
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
        let text = data?.choices?.[0]?.message?.content || "[]";
        text = String(text)
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/i, "")
          .trim();
        const parsed = JSON.parse(text);
        state.llmSuggestions = (Array.isArray(parsed) ? parsed : []).map((x) => ({
          from: x.from,
          to: x.to,
          type: window.DetroitEvidence.isValidEdgeType(x.type) ? x.type : "unknown",
          confidence: x.confidence || "low",
          reason: x.reason || "",
          provenance: "model_suggested",
        }));
      } catch (err) {
        window.alert(`LLM 调用失败：${err.message}\n已回退启发式建议。`);
        state.llmSuggestions = window.DetroitEvidence?.heuristicSuggestEdges?.() || [];
      }
      render();
    });
  });

  stage.querySelectorAll("[data-action='graph-export']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const graph = window.DetroitEvidence?.exportGraph?.() || {};
      const blob = new Blob([JSON.stringify(graph, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "graph-user.json";
      a.click();
      URL.revokeObjectURL(a.href);
      try {
        localStorage.setItem("detroit-graph-user-json", JSON.stringify(graph));
      } catch {
        /* ignore */
      }
    });
  });

  stage.querySelectorAll("[data-action='reltree-to-path']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const graph = window.DetroitEvidence?.exportGraph?.();
      try {
        localStorage.setItem("detroit-graph-user-json", JSON.stringify(graph));
      } catch {
        /* ignore */
      }
      pushPath("PATH_GRAPH");
      state.screen = "pathgraph";
      render();
    });
  });


  stage.querySelectorAll("[data-action='concepts-suggest']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const EV = window.DetroitEvidence;
      if (!EV?.getClips?.()?.length) {
        window.alert("先在阅读壳划词投入证据篮，再生成概念。");
        return;
      }
      const result = EV.suggestConceptsFromClips();
      if (!result?.ok) {
        window.alert(`无法生成：${result?.reason || "unknown"}`);
        return;
      }
      state.modeReturn = state.screen;
      state.screen = "pathgraph";
      if (!state.path.includes("CONCEPTS")) pushPath("CONCEPTS");
      const n = (result.created || []).length;
      window.alert(`已刷新概念草稿 ${n} 个（已确认 / 已递交保留）。当前共 ${result.total} 个概念。`);
      render();
    });
  });

  stage.querySelectorAll("[data-action='concept-toggle']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-concept-id");
      state.conceptExpandId = state.conceptExpandId === id ? null : id;
      render();
    });
  });

  stage.querySelectorAll("[data-action='concept-confirm']").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.DetroitEvidence?.setConceptStatus(btn.getAttribute("data-concept-id"), "confirmed");
      render();
    });
  });

  stage.querySelectorAll("[data-action='concept-draft']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-concept-id");
      const cur = window.DetroitEvidence?.getConcept(id);
      if (cur?.status === "submitted") {
        const entry = (window.DetroitEvidence?.getKgLedger?.() || []).find(
          (e) => e.conceptId === id
        );
        if (entry) window.DetroitEvidence.recallKgEntry(entry.entryId);
      }
      window.DetroitEvidence?.setConceptStatus(id, "draft");
      render();
    });
  });

  stage.querySelectorAll("[data-action='concept-submit']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-concept-id");
      const result = window.DetroitEvidence?.submitConcept(id);
      if (!result?.ok) {
        window.alert(
          result?.reason === "need_confirm" ? "请先确认，再递交。" : `递交失败：${result?.reason || ""}`
        );
        return;
      }
      state.modeReturn = state.screen;
      state.kgHighlightIds = [result.entry?.entryId, result.concept?.conceptId].filter(Boolean);
      state.kgExpandId = result.entry?.entryId || null;
      if (!state.path.includes("LONG_TERM_KG")) pushPath("LONG_TERM_KG");
      state.screen = "kg";
      render();
    });
  });

  stage.querySelectorAll("[data-action='concepts-submit-all']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const result = window.DetroitEvidence?.submitConfirmedConcepts();
      if (!result?.ok) {
        window.alert(result?.reason === "none" ? "没有待递交的已确认概念。" : `递交失败：${result?.reason || ""}`);
        return;
      }
      state.modeReturn = state.screen;
      state.kgHighlightIds = (result.submitted || []).flatMap((e) => [e.entryId, e.conceptId]).filter(Boolean);
      state.kgExpandId = result.submitted?.[0]?.entryId || null;
      if (!state.path.includes("LONG_TERM_KG")) pushPath("LONG_TERM_KG");
      state.screen = "kg";
      render();
    });
  });

  stage.querySelectorAll("[data-action='concept-rename']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-concept-id");
      const cur = window.DetroitEvidence?.getConcept(id);
      const next = window.prompt("概念名称", cur?.label || "");
      if (next == null) return;
      const result = window.DetroitEvidence?.renameConcept(id, next);
      if (!result?.ok) window.alert(`改名失败：${result?.reason || ""}`);
      render();
    });
  });

  stage.querySelectorAll("[data-action='concept-remove']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-concept-id");
      if (!window.confirm("删除该概念？（证据 clips 仍保留；已入图谱的条目不自动删除）")) return;
      window.DetroitEvidence?.removeConcept(id);
      if (state.conceptExpandId === id) state.conceptExpandId = null;
      render();
    });
  });

  stage.querySelectorAll("[data-action='kg-toggle']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-entry-id");
      state.kgExpandId = state.kgExpandId === id ? null : id;
      render();
    });
  });

  stage.querySelectorAll("[data-action='kg-recall']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-entry-id");
      if (!window.confirm("撤回后回到「已确认 · 待递交」，可再改再递交。")) return;
      window.DetroitEvidence?.recallKgEntry(id);
      if (state.kgExpandId === id) state.kgExpandId = null;
      render();
    });
  });

  stage.querySelectorAll("[data-action='kg-remove']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-entry-id");
      if (!window.confirm("从长期图谱移出？（今日概念层若仍标记为已递交，会一并降回确认）")) return;
      const entry = (window.DetroitEvidence?.getKgLedger?.() || []).find((e) => e.entryId === id);
      window.DetroitEvidence?.removeKgEntry(id);
      if (entry?.conceptId) {
        const cur = window.DetroitEvidence?.getConcept(entry.conceptId);
        if (cur?.status === "submitted") {
          window.DetroitEvidence.setConceptStatus(entry.conceptId, "confirmed");
        }
      }
      if (state.kgExpandId === id) state.kgExpandId = null;
      render();
    });
  });


  stage.querySelectorAll("[data-action='kg-dispatch']").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const corpus = window.DetroitEvidence?.exportKgCorpus?.();
      const prompt = window.DetroitEvidence?.buildKgConsolidatePrompt?.() || "";
      if (!corpus?.ok) {
        window.alert("没有可派单的递交概念。");
        return;
      }
      btn.disabled = true;
      try {
        const res = await fetch("/api/kg-dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ corpus, prompt }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.ok) {
          if (res.status === 404) {
            window.alert("当前不是投递匣服务。请用 npm run serve 启动（scripts/kg-bridge.mjs），不要用纯静态 serve。");
          } else {
            window.alert(`派单失败：${json?.reason || res.status}`);
          }
          return;
        }
        state.kgDispatch = json.status || {
          state: "queued",
          message: "已派给本地 Agent。",
        };
        startKgStatusPoll();
        render();
      } catch {
        window.alert("派单失败：连不上本地桥。请先 npm run serve。");
      } finally {
        btn.disabled = false;
      }
    });
  });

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

  if (state.screen === "kg") {
    refreshKgStatus().then(() => {
      const st = state.kgDispatch?.state;
      if (st === "queued" || st === "running") startKgStatusPoll();
    });
  } else {
    stopKgStatusPoll();
  }

  // Visual relation canvas (Feishu-style)
  if (state.screen === "reltree") {
    window.DetroitRelTree?.bind(stage);
  }

  stage.querySelectorAll("[data-action='open-pathgraph']").forEach((btn) => {
    btn.addEventListener("click", () => {
      // Only seed demo articles when both clips and basket are empty.
      const clipsN = window.DetroitEvidence?.getClips?.()?.length || 0;
      if (!clipsN && state.evidenceBasket.length < 2) demoSeedForModes();
      pushPath("PATH_GRAPH");
      state.screen = "pathgraph";
      render();
    });
  });

  stage.querySelectorAll("[data-action='open-kg']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const highlight = btn.getAttribute("data-highlight-id");
      state.modeReturn = state.screen === "kg" ? state.modeReturn : state.screen;
      state.kgHighlightIds = highlight ? [highlight] : [];
      if (!state.path.includes("LONG_TERM_KG")) pushPath("LONG_TERM_KG");
      state.screen = "kg";
      render();
    });
  });

  stage.querySelectorAll("[data-action='tx-bump']").forEach((btn) => {
    btn.addEventListener("click", () => {
      bumpScheduleClock(btn.getAttribute("data-unit"), Number(btn.getAttribute("data-delta") || 0));
      render();
    });
  });
  stage.querySelectorAll("[data-action='tx-preset']").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.schedule.at = parseAt(btn.getAttribute("data-at")).at;
      state.scheduleMsg = "";
      state.scheduleMsgKind = "";
      render();
    });
  });
  stage.querySelectorAll("[data-action='tx-toggle']").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.schedule.enabled = !state.schedule.enabled;
      state.scheduleMsg = "";
      state.scheduleMsgKind = "";
      render();
    });
  });
  const tzSelect = stage.querySelector("#tx-tz");
  if (tzSelect) {
    tzSelect.addEventListener("change", () => {
      state.schedule.tz = tzSelect.value || "Asia/Shanghai";
      state.scheduleMsg = "";
      state.scheduleMsgKind = "";
      render();
    });
  }

  function refreshTxLiveDisplays() {
    const clock = parseAt(state.schedule.at);
    const clockElTx = document.getElementById("tx-clock");
    if (clockElTx) clockElTx.textContent = clock.at;
    const hourEl = stage.querySelector("#tx-hour");
    const minEl = stage.querySelector("#tx-min");
    const atEl = stage.querySelector("#tx-at");
    if (hourEl && document.activeElement !== hourEl) {
      hourEl.value = String(clock.hour).padStart(2, "0");
    }
    if (minEl && document.activeElement !== minEl) {
      minEl.value = String(clock.minute).padStart(2, "0");
    }
    if (atEl && document.activeElement !== atEl) atEl.value = clock.at;
    const cd = document.getElementById("tx-countdown");
    if (cd) {
      const c = computeCountdownLabel();
      cd.className = `tx-countdown ${c.cls}`.trim();
      cd.innerHTML = `<span class="tx-countdown__dot" aria-hidden="true"></span><span>${escapeHtml(
        c.text
      )}</span>`;
    }
    stage.querySelectorAll("[data-action='tx-preset']").forEach((chip) => {
      chip.classList.toggle("is-active", chip.getAttribute("data-at") === clock.at);
    });
  }

  function commitHourMinInputs({ normalize = false } = {}) {
    const hourEl = stage.querySelector("#tx-hour");
    const minEl = stage.querySelector("#tx-min");
    if (!hourEl || !minEl) return;
    let h = String(hourEl.value || "").replace(/\D/g, "").slice(0, 2);
    let m = String(minEl.value || "").replace(/\D/g, "").slice(0, 2);
    if (normalize) {
      const parsed = parseAt(`${h || "0"}:${m || "0"}`);
      state.schedule.at = parsed.at;
      hourEl.value = String(parsed.hour).padStart(2, "0");
      minEl.value = String(parsed.minute).padStart(2, "0");
    } else if (h.length && m.length) {
      state.schedule.at = parseAt(`${h}:${m}`).at;
    } else {
      return;
    }
    state.scheduleMsg = "";
    state.scheduleMsgKind = "";
    refreshTxLiveDisplays();
  }

  const hourInput = stage.querySelector("#tx-hour");
  const minInput = stage.querySelector("#tx-min");
  const atInput = stage.querySelector("#tx-at");
  [hourInput, minInput].forEach((el) => {
    if (!el) return;
    el.addEventListener("input", () => {
      el.value = String(el.value || "").replace(/\D/g, "").slice(0, 2);
      commitHourMinInputs();
    });
    el.addEventListener("blur", () => commitHourMinInputs({ normalize: true }));
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitHourMinInputs({ normalize: true });
        el.blur();
      }
    });
  });
  if (atInput) {
    atInput.addEventListener("change", () => {
      if (!atInput.value) return;
      state.schedule.at = parseAt(atInput.value).at;
      state.scheduleMsg = "";
      state.scheduleMsgKind = "";
      refreshTxLiveDisplays();
    });
    atInput.addEventListener("input", () => {
      if (!atInput.value) return;
      state.schedule.at = parseAt(atInput.value).at;
      state.scheduleMsg = "";
      state.scheduleMsgKind = "";
      refreshTxLiveDisplays();
    });
  }

  stage.querySelectorAll("[data-action='tx-save']").forEach((btn) => {
    btn.addEventListener("click", () => {
      commitHourMinInputs({ normalize: true });
      if (atInput?.value) state.schedule.at = parseAt(atInput.value).at;
      saveSchedule();
    });
  });
  stage.querySelectorAll("[data-action='tx-reload']").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.scheduleMsg = "RELOADING…";
      state.scheduleMsgKind = "";
      loadSchedule().then(() => {
        state.scheduleMsg = "已同步";
        state.scheduleMsgKind = "ok";
        render();
      });
      render();
    });
  });

  stage.querySelectorAll("[data-action='tut-start']").forEach((btn) => {
    btn.addEventListener("click", () => {
      startGuideChapter(btn.getAttribute("data-chapter") || "brief");
    });
  });
  stage.querySelectorAll("[data-action='tut-open-reader']").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.basketOpen = true;
      const offset = clipCount() > 0 ? Math.min(clipCount(), 1) : 0;
      openTutorialReader(offset);
      // 不因「打开」前进；必须真实划词投入才推进 clip-add / clip-multi-2
      render();
    });
  });
  stage.querySelectorAll("[data-action='tut-rel-seed']").forEach((btn) => {
    btn.addEventListener("click", () => {
      prepareTutorialRelTree({ force: true });
      state.screen = "reltree";
      render();
    });
  });
  stage.querySelectorAll("[data-action='tut-basket-submit']").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (tutorialOnAction("basket-submit")) return;
    });
  });
  stage.querySelectorAll("[data-action='tut-prompt-ack']").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (tutorialOnAction("prompt-ack")) return;
    });
  });
  stage.querySelectorAll("[data-action='tut-hub']").forEach((btn) => {
    btn.addEventListener("click", () => exitGuideToHub());
  });
  stage.querySelectorAll("[data-action='tut-leave']").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tutorial.practice = false;
      state.tutorial.guideIndex = -1;
      state.tutorial.chapterId = null;
      summonBoot({ hard: false });
    });
  });
}

function isTypingTarget(el) {
  if (!el) return false;
  if (/input|textarea|select/i.test(el.tagName)) return true;
  if (el.isContentEditable) return true;
  return false;
}

document.addEventListener("keydown", (e) => {
  if (e.key === "r" || e.key === "R") {
    if (state.screen !== "brief" && state.screen !== "confirm") return;
    if (isTypingTarget(e.target)) return;
    e.preventDefault();
    toggleBasketOpen();
    if (state.basketOpen && tutorialOnAction("basket-open")) return;
    render();
    return;
  }
  // Persona-style pause menu → BOOT (only when not already on boot)
  if (e.key === "Escape" || e.key === "p" || e.key === "P") {
    if (state.screen === "boot") return;
    if (isTypingTarget(e.target)) return;
    e.preventDefault();
    summonBoot({ hard: false });
  }
});

document.getElementById("btn-pause")?.addEventListener("click", () => {
  summonBoot({ hard: false });
});

async function boot() {
  state.bootEnterAnim = true;
  updateLinkStatus("loading");
  render();
  try {
    const res = await fetch(`data/brief.json?ts=${Date.now()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json.sections?.length) throw new Error("empty sections");
    BRIEF = json;
    state.dataStatus = "live";
  } catch {
    BRIEF = FALLBACK_BRIEF;
    state.dataStatus = "missing";
  }
  dateEl.textContent = BRIEF.date;
  await loadSchedule();
  // Probe bridge once so schedule/KG know whether APIs are up.
  try {
    const probe = await fetch(`/api/kg-status?ts=${Date.now()}`, { cache: "no-store" });
    state.bridgeDown = !probe.ok;
  } catch {
    state.bridgeDown = true;
  }
  updateLinkStatus("auto");
  render();
}

window.addEventListener("detroit-reltree-changed", () => {
  if (tutRelPrepLock) return;
  if (isGuiding() && guideStep()?.expect === "rel-edge") {
    const n = window.DetroitEvidence?.getEdges?.()?.length || 0;
    if (n >= 1 && tutorialOnAction("rel-edge")) return;
  }
  if (state.screen === "reltree" || state.screen === "pathgraph") render();
});

function maybeAdvanceOnClipChange() {
  if (!isGuiding()) return false;
  const g = guideStep();
  if (!g) return false;
  if (g.expect === "clip-add" && clipCount() >= 1) return tutorialOnAction("clip-add");
  if (g.expect === "clip-multi-2" && clipCount() >= 2) return tutorialOnAction("clip-add");
  return false;
}

window.addEventListener("detroit-evidence-change", () => {
  if (tutRelPrepLock) return;
  if (maybeAdvanceOnClipChange()) return;
  if (
    state.basketOpen ||
    state.screen === "reltree" ||
    state.screen === "pathgraph" ||
    state.screen === "kg"
  ) {
    render();
  }
});

window.addEventListener("storage", (e) => {
  if (!window.DetroitEvidence) return;
  if (tutRelPrepLock) return;
  if (
    e.key !== window.DetroitEvidence.CLIPS_KEY &&
    e.key !== window.DetroitEvidence.EDGES_KEY &&
    e.key !== window.DetroitEvidence.LAYOUT_KEY &&
    e.key !== window.DetroitEvidence.CONCEPTS_KEY &&
    e.key !== window.DetroitEvidence.KG_LEDGER_KEY
  ) {
    return;
  }
  if (e.key === window.DetroitEvidence.CLIPS_KEY && maybeAdvanceOnClipChange()) return;
  if (
    state.basketOpen ||
    state.screen === "reltree" ||
    state.screen === "pathgraph" ||
    state.screen === "kg"
  ) {
    render();
  }
});

boot();
