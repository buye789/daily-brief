/**
 * Static site + 投递匣 API.
 * Browser cannot write the repo; this bridge drops tasks for the local Agent/skill.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluateBroadcast,
  nextBroadcastLabel,
  readSchedule,
  readStamp,
  writeSchedule,
} from "./lib/schedule.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 5177);
/** Default loopback only — set HOST=0.0.0.0 to expose on LAN (not recommended). */
const HOST = process.env.HOST || "127.0.0.1";
const MAX_BODY_BYTES = Number(process.env.KG_BRIDGE_MAX_BODY || 5 * 1024 * 1024);
const INBOX = path.join(ROOT, "data", "kg-inbox");
const PENDING = path.join(INBOX, "pending");
const DONE = path.join(INBOX, "done");
const STATUS_PATH = path.join(INBOX, "status.json");
const CORPUS_DIR = path.join(ROOT, "data", "kg-corpus");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

function ensureDirs() {
  for (const d of [INBOX, PENDING, DONE, CORPUS_DIR]) fs.mkdirSync(d, { recursive: true });
  if (!fs.existsSync(STATUS_PATH)) {
    writeStatus({
      state: "idle",
      message: "尚无派单。在长期知识图谱页点「派给本地 Agent」。",
      updatedAt: new Date().toISOString(),
    });
  }
}

function writeStatus(status) {
  ensureDirs();
  const next = { ...status, updatedAt: new Date().toISOString() };
  fs.writeFileSync(STATUS_PATH, JSON.stringify(next, null, 2), "utf8");
  return next;
}

function readStatus() {
  ensureDirs();
  try {
    return JSON.parse(fs.readFileSync(STATUS_PATH, "utf8"));
  } catch {
    return { state: "idle", message: "status missing" };
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      total += c.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error(`body too large (max ${MAX_BODY_BYTES} bytes)`));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function safeJoin(root, reqPath) {
  const decoded = decodeURIComponent(reqPath.split("?")[0]);
  const cleaned = decoded.replace(/^\/+/, "");
  const rootResolved = path.resolve(root);
  const full = path.resolve(rootResolved, cleaned);
  if (full !== rootResolved && !full.startsWith(rootResolved + path.sep)) return null;
  return full;
}

function materializeCorpus(corpus) {
  if (!corpus?.files?.length) return { wrote: 0 };
  let wrote = 0;
  for (const file of corpus.files) {
    const rel = String(file.path || "").replace(/^kg-corpus\/?/, "");
    if (!rel || rel.includes("..")) continue;
    const dest = path.join(CORPUS_DIR, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, file.content ?? "", "utf8");
    wrote++;
  }
  if (corpus.seed) {
    fs.writeFileSync(
      path.join(CORPUS_DIR, "graph-seed.json"),
      JSON.stringify(corpus.seed, null, 2),
      "utf8"
    );
  }
  return { wrote };
}

function buildTaskMarkdown({ taskId, prompt, count }) {
  return `# Detroit KG 投递匣任务

- taskId: \`${taskId}\`
- dispatchedAt: ${new Date().toISOString()}
- concepts: ${count}
- statusFile: \`data/kg-inbox/status.json\`

## 触发条件（给值班 Agent / Skill）

装载 \`detroit-kg-inbox\` skill 的 Agent 是唯一值班员，必须已跑 \`npm run kg:watch\`（或立刻手动 \`npm run kg:inbox\`）。
若本文件出现在 \`data/kg-inbox/pending/\` 且 \`status.json\` 的 state 为 \`queued\`，立即执行巩固，**不要等用户再粘贴提示词**。

## 做什么

1. 把 \`status.json\` 写成 \`{"state":"running",...}\`
2. 语料已写入 \`data/kg-corpus/\`（含 concepts / graph-seed）。跑零成本路径 A：
   - 确保词条完整
   - 生成/更新 \`data/kg-corpus/wiki-map.md\`（Mermaid：概念 → 证据，仅 has_evidence）
   - 生成/更新 \`data/kg-corpus/graph.html\`
   - 可复用：\`node scripts/materialize-kg-corpus.mjs\`（若 Downloads 有导出）或直接改 \`data/kg-corpus\`
3. 完成后写 \`data/kg-inbox/status.json\`：

\`\`\`json
{
  "state": "done",
  "taskId": "${taskId}",
  "message": "巩固完成",
  "graphUrl": "/data/kg-corpus/graph.html",
  "wikiUrl": "/data/kg-corpus/wiki-map.md",
  "summary": "一句话说明写了什么"
}
\`\`\`

4. 把本目录从 \`pending/${taskId}\` 移到 \`done/${taskId}\`

## 约束

- 默认不要装 Graphify
- 不要臆造概念间关系
- 最小可验证

## 巩固提示词正文

${prompt || "（无附加提示词；按路径 A 处理 data/kg-corpus）"}
`;
}

function corpusHasConcepts(corpus) {
  const count = Number(corpus?.count || 0);
  const nodes = corpus?.seed?.nodes;
  return count > 0 || (Array.isArray(nodes) && nodes.length > 0);
}

async function handleDispatch(req, res) {
  try {
    const body = await readBody(req);
    const corpus = body.corpus;
    if (!corpus?.ok || !corpus.files?.length || !corpusHasConcepts(corpus)) {
      return sendJson(res, 400, { ok: false, reason: "empty_corpus" });
    }
    ensureDirs();
    const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const taskDir = path.join(PENDING, taskId);
    fs.mkdirSync(taskDir, { recursive: true });

    materializeCorpus(corpus);
    fs.writeFileSync(path.join(taskDir, "corpus.json"), JSON.stringify(corpus, null, 2), "utf8");
    const prompt = String(body.prompt || "");
    fs.writeFileSync(
      path.join(taskDir, "TASK.md"),
      buildTaskMarkdown({ taskId, prompt, count: corpus.count || corpus.seed?.nodes?.length || 0 }),
      "utf8"
    );

    const status = writeStatus({
      state: "queued",
      taskId,
      message: "已派给本地 Agent。保持本仓库被 Agent 盯着；完成后本页会自动更新。",
      graphUrl: null,
      wikiUrl: null,
      dispatchedAt: new Date().toISOString(),
      conceptCount: corpus.count || 0,
    });

    return sendJson(res, 200, { ok: true, taskId, status });
  } catch (err) {
    return sendJson(res, 500, { ok: false, reason: String(err?.message || err) });
  }
}

function serveStatic(req, res) {
  let urlPath = req.url || "/";
  if (urlPath === "/") urlPath = "/index.html";
  // cleanUrls-ish for shell-reader
  if (urlPath.startsWith("/reader?") || urlPath === "/reader") {
    // keep query by using raw
  }
  const filePath = safeJoin(ROOT, urlPath === "/reader" ? "/reader.html" : urlPath.split("?")[0]);
  if (!filePath) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  let finalPath = filePath;
  if (fs.existsSync(finalPath) && fs.statSync(finalPath).isDirectory()) {
    finalPath = path.join(finalPath, "index.html");
  }
  if (!fs.existsSync(finalPath) || !fs.statSync(finalPath).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  const ext = path.extname(finalPath).toLowerCase();
  const headers = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": ext === ".html" || ext === ".js" || ext === ".json" ? "no-store" : "public, max-age=30",
  };
  if (req.method === "HEAD") {
    res.writeHead(200, headers);
    return res.end();
  }
  res.writeHead(200, headers);
  const stream = fs.createReadStream(finalPath);
  stream.on("error", (err) => {
    console.error("[kg-bridge] read failed", finalPath, err.message);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Read error");
      return;
    }
    res.destroy(err);
  });
  stream.pipe(res);
}

ensureDirs();

const server = http.createServer(async (req, res) => {
  const url = req.url || "/";
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  if (req.method === "GET" && url.startsWith("/api/kg-status")) {
    return sendJson(res, 200, { ok: true, status: readStatus() });
  }
  if (req.method === "GET" && url.startsWith("/api/schedule")) {
    const schedule = readSchedule(ROOT);
    const gate = evaluateBroadcast(ROOT);
    const next = nextBroadcastLabel(schedule);
    return sendJson(res, 200, {
      ok: true,
      schedule,
      stamp: readStamp(ROOT),
      gate: { ok: gate.ok, reason: gate.reason, now: gate.now },
      next,
    });
  }
  if (req.method === "POST" && url.startsWith("/api/schedule")) {
    try {
      const body = await readBody(req);
      const schedule = writeSchedule(ROOT, body);
      const gate = evaluateBroadcast(ROOT);
      const next = nextBroadcastLabel(schedule);
      return sendJson(res, 200, {
        ok: true,
        schedule,
        stamp: readStamp(ROOT),
        gate: { ok: gate.ok, reason: gate.reason, now: gate.now },
        next,
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || String(err) });
    }
  }
  if (req.method === "POST" && url.startsWith("/api/kg-dispatch")) {
    return handleDispatch(req, res);
  }
  if (req.method === "POST" && url.startsWith("/api/kg-running")) {
    const body = await readBody(req).catch(() => ({}));
    const cur = readStatus();
    return sendJson(
      res,
      200,
      {
        ok: true,
        status: writeStatus({
          ...cur,
          state: "running",
          message: body.message || "本地 Agent 正在巩固…",
          taskId: body.taskId || cur.taskId,
        }),
      }
    );
  }
  if (req.method === "POST" && url.startsWith("/api/kg-complete")) {
    const body = await readBody(req).catch(() => ({}));
    const cur = readStatus();
    const taskId = body.taskId || cur.taskId;
    if (taskId) {
      const from = path.join(PENDING, taskId);
      const to = path.join(DONE, taskId);
      try {
        if (fs.existsSync(from)) {
          fs.mkdirSync(DONE, { recursive: true });
          fs.renameSync(from, to);
        }
      } catch {
        /* ignore move errors */
      }
    }
    return sendJson(
      res,
      200,
      {
        ok: true,
        status: writeStatus({
          state: body.state === "error" ? "error" : "done",
          taskId,
          message: body.message || (body.state === "error" ? "巩固失败" : "巩固完成"),
          graphUrl: body.graphUrl || "/data/kg-corpus/graph.html",
          wikiUrl: body.wikiUrl || "/data/kg-corpus/wiki-map.md",
          summary: body.summary || "",
          finishedAt: new Date().toISOString(),
        }),
      }
    );
  }

  if (req.method === "GET" || req.method === "HEAD") {
    return serveStatic(req, res);
  }
  res.writeHead(405);
  res.end("Method not allowed");
});

server.on("error", (err) => {
  if (err?.code === "EADDRINUSE") {
    console.error(`[kg-bridge] port ${PORT} already in use · set PORT=… or stop the other process`);
  } else {
    console.error("[kg-bridge] listen failed", err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const shown = HOST === "0.0.0.0" || HOST === "::" ? "localhost" : HOST;
  console.log(`[kg-bridge] http://${shown}:${PORT} (bind ${HOST})`);
  console.log(`[kg-bridge] inbox ${path.relative(ROOT, INBOX)}`);
  if (HOST !== "127.0.0.1" && HOST !== "localhost") {
    console.warn(
      "[kg-bridge] WARNING: listening beyond loopback · write APIs (/api/*) have no auth"
    );
  }
});
