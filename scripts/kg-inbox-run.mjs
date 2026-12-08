/**
 * Agent entry: process queued kg-inbox task (Path A) and mark status done.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inbox = path.join(root, "data", "kg-inbox");
const statusPath = path.join(inbox, "status.json");
const pending = path.join(inbox, "pending");
const done = path.join(inbox, "done");

function readStatus() {
  try {
    return JSON.parse(fs.readFileSync(statusPath, "utf8"));
  } catch {
    return { state: "idle" };
  }
}

function writeStatus(s) {
  fs.mkdirSync(inbox, { recursive: true });
  const next = { ...s, updatedAt: new Date().toISOString() };
  fs.writeFileSync(statusPath, JSON.stringify(next, null, 2), "utf8");
  return next;
}

const status = readStatus();
const taskId = status.taskId;
if (!taskId || !["queued", "running"].includes(status.state)) {
  console.log("No queued/running task.", status.state || "idle");
  process.exit(0);
}

writeStatus({
  ...status,
  state: "running",
  message: "本地 Agent 正在巩固…",
});

const corpusDir = path.join(root, "data", "kg-corpus");
const seedPath = path.join(corpusDir, "graph-seed.json");
if (!fs.existsSync(seedPath)) {
  // Optional: try Downloads export materialize
  spawnSync(process.execPath, [path.join(root, "scripts", "materialize-kg-corpus.mjs")], {
    cwd: root,
    encoding: "utf8",
  });
}
if (!fs.existsSync(seedPath)) {
  writeStatus({
    state: "error",
    taskId,
    message: "缺少 data/kg-corpus/graph-seed.json，派单语料未落盘。",
  });
  console.error("missing seed");
  process.exit(1);
}

const viz = spawnSync(process.execPath, [path.join(root, "scripts", "ensure-kg-viz.mjs")], {
  cwd: root,
  encoding: "utf8",
  stdio: "inherit",
});
if (viz.status !== 0) {
  writeStatus({
    state: "error",
    taskId,
    message: "生成 wiki/graph 失败。",
  });
  process.exit(1);
}

const from = path.join(pending, taskId);
const to = path.join(done, taskId);
fs.mkdirSync(done, { recursive: true });
if (fs.existsSync(from)) {
  try {
    if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true });
    fs.renameSync(from, to);
  } catch (err) {
    console.warn("move pending→done failed", err.message);
  }
}

writeStatus({
  state: "done",
  taskId,
  message: "巩固完成。可以打开图谱页查看。",
  graphUrl: "/data/kg-corpus/graph.html",
  wikiUrl: "/data/kg-corpus/wiki-map.md",
  summary: "已更新 kg-corpus 词条 / wiki-map / graph.html",
  finishedAt: new Date().toISOString(),
});

console.log("kg-inbox done", taskId);
console.log("graph http://localhost:5177/data/kg-corpus/graph.html");
