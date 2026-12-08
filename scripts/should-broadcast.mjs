#!/usr/bin/env node
/**
 * Clock gate for scheduled Feishu push.
 * Exit 0 = fire now; exit 2 = skip (not an error for CI).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFiles } from "./lib/load-env.mjs";
import { evaluateBroadcast } from "./lib/schedule.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
loadEnvFiles(root);

const result = evaluateBroadcast(root);
const line = `[broadcast] ${result.ok ? "FIRE" : "SKIP"} · ${result.reason} · ${result.schedule.at} ${result.schedule.tz} · now=${result.now.date} ${String(result.now.hour).padStart(2, "0")}:${String(result.now.minute).padStart(2, "0")}`;
console.log(line);
if (result.ok) process.exit(0);
process.exit(2);
