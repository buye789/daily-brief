/**
 * Mark prompt-inbox task done and move pending → done.
 * Does not execute the LLM prompt (Agent does that in chat).
 *
 * Usage: node scripts/prompt-inbox-ack.mjs [--error "msg"]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inbox = path.join(root, "data", "prompt-inbox");
const statusPath = path.join(inbox, "status.json");
const pending = path.join(inbox, "pending");
const done = path.join(inbox, "done");

const args = process.argv.slice(2);
const errIdx = args.indexOf("--error");
const errMsg = errIdx >= 0 ? args[errIdx + 1] || "提示词执行失败" : null;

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
  console.log("No queued/running prompt task.", status.state || "idle");
  process.exit(0);
}

if (taskId) {
  const from = path.join(pending, taskId);
  const to = path.join(done, taskId);
  fs.mkdirSync(done, { recursive: true });
  if (fs.existsSync(from)) {
    try {
      if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true });
      fs.renameSync(from, to);
    } catch (e) {
      console.error("move failed", e);
    }
  }
}

writeStatus({
  state: errMsg ? "error" : "done",
  taskId,
  message: errMsg || "已执行提示词（答案留在对话，无需回写网页）",
  finishedAt: new Date().toISOString(),
});

console.log(`[prompt-inbox] ${errMsg ? "error" : "done"} ${taskId}`);
