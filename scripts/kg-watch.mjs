/**
 * Duty-officer watcher: poll kg-inbox; when queued, run kg-inbox-run.
 * Started by the Agent that owns detroit-kg-inbox skill.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const statusPath = path.join(root, "data", "kg-inbox", "status.json");
const intervalMs = Number(process.env.KG_WATCH_MS || 2000);
const lockPath = path.join(root, "data", "kg-inbox", ".watch.lock");

function readStatus() {
  try {
    return JSON.parse(fs.readFileSync(statusPath, "utf8"));
  } catch {
    return { state: "idle" };
  }
}

function writeLock() {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(
    lockPath,
    JSON.stringify(
      {
        pid: process.pid,
        startedAt: new Date().toISOString(),
        cwd: root,
      },
      null,
      2
    ),
    "utf8"
  );
}

function clearLock() {
  try {
    fs.unlinkSync(lockPath);
  } catch {
    /* ignore */
  }
}

function alreadyWatching() {
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    if (!lock?.pid) return false;
    try {
      process.kill(lock.pid, 0);
      return lock.pid !== process.pid;
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

if (alreadyWatching()) {
  console.log("[kg-watch] another watcher is already running; exit");
  process.exit(0);
}

writeLock();
console.log(`[kg-watch] duty officer on ${statusPath}`);
console.log(`[kg-watch] interval ${intervalMs}ms · pid ${process.pid}`);
console.log("[kg-watch] Ctrl+C to stop");

let busy = false;

async function tick() {
  if (busy) return;
  const status = readStatus();
  if (status.state !== "queued") return;
  busy = true;
  console.log(`[kg-watch] queued → run kg:inbox (${status.taskId || "?"})`);
  try {
    const r = spawnSync(process.execPath, [path.join(root, "scripts", "kg-inbox-run.mjs")], {
      cwd: root,
      encoding: "utf8",
      stdio: "inherit",
    });
    console.log(`[kg-watch] inbox exit ${r.status ?? "?"}`);
    if ((r.status ?? 1) !== 0) {
      const cur = readStatus();
      if (cur.state === "queued" || cur.state === "running") {
        fs.writeFileSync(
          statusPath,
          JSON.stringify(
            {
              ...cur,
              state: "error",
              message: `巩固进程异常退出（code ${r.status ?? "?"}）。查看终端日志后重派。`,
              updatedAt: new Date().toISOString(),
            },
            null,
            2
          ),
          "utf8"
        );
      }
    }
  } catch (err) {
    console.error("[kg-watch] failed", err);
    try {
      const cur = readStatus();
      if (cur.state === "queued" || cur.state === "running") {
        fs.writeFileSync(
          statusPath,
          JSON.stringify(
            {
              ...cur,
              state: "error",
              message: `值班进程拉起巩固失败：${err?.message || err}`,
              updatedAt: new Date().toISOString(),
            },
            null,
            2
          ),
          "utf8"
        );
      }
    } catch {
      /* ignore status write */
    }
  } finally {
    busy = false;
  }
}

const timer = setInterval(tick, intervalMs);
tick();

function shutdown() {
  clearInterval(timer);
  clearLock();
  console.log("[kg-watch] stopped");
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("exit", clearLock);
