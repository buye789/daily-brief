#!/usr/bin/env node
/**
 * Push data/brief.json to a Feishu cloud doc (docx).
 * No chat Agent required — for cron / Task Scheduler / GitHub Actions.
 *
 * Env (.env.local or CI Secrets):
 *   FEISHU_APP_ID
 *   FEISHU_APP_SECRET
 *   FEISHU_FOLDER_TOKEN   // optional; empty → use app cloud root via API
 *   FEISHU_LINK_SHARE     // anyone_readable (default) | off
 *                         // anyone_readable = link opens without login (mobile-friendly, public if leaked)
 *
 * Flags:
 *   --dry-run     only write data/brief-feishu.md
 *   --brief=path  override brief.json path
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFiles } from "./lib/load-env.mjs";
import { briefToFeishuBlocks, briefToMarkdown } from "./lib/brief-feishu.mjs";
import { writeStamp, zonedParts, readSchedule } from "./lib/schedule.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
loadEnvFiles(root);

const args = process.argv.slice(2);
const dryRun =
  args.includes("--dry-run") ||
  process.env.FEISHU_DRY_RUN === "1" ||
  process.env.FEISHU_DRY_RUN === "true";

function argValue(name, fallback) {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  if (hit) return hit.slice(name.length + 1);
  const idx = args.indexOf(name);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  return fallback;
}

const briefPath = path.resolve(
  root,
  argValue("--brief", null) || "data/brief.json"
);
const outMd = path.join(root, "data", "brief-feishu.md");
const outMeta = path.join(root, "data", "brief-feishu-last.json");

const APP_ID = process.env.FEISHU_APP_ID || "";
const APP_SECRET = process.env.FEISHU_APP_SECRET || "";
let FOLDER = process.env.FEISHU_FOLDER_TOKEN || "";
const LINK_SHARE = String(process.env.FEISHU_LINK_SHARE || "anyone_readable")
  .trim()
  .toLowerCase();

async function feishu(pathname, { method = "GET", token, body } = {}) {
  const res = await fetch(`https://open.feishu.cn/open-apis${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || (json.code !== undefined && json.code !== 0)) {
    const msg = json.msg || json.error || res.statusText || "feishu error";
    const err = new Error(`Feishu ${pathname}: ${msg} (code=${json.code ?? res.status})`);
    err.payload = json;
    throw err;
  }
  return json;
}

async function tenantToken() {
  const json = await feishu("/auth/v3/tenant_access_token/internal", {
    method: "POST",
    body: { app_id: APP_ID, app_secret: APP_SECRET },
  });
  if (!json.tenant_access_token) {
    throw new Error("No tenant_access_token in Feishu auth response");
  }
  return json.tenant_access_token;
}

async function createDoc(token, title) {
  const base = { title: String(title || "DAILY BRIEF").slice(0, 100) };
  // Prefer user's folder when set; on "no folder permission" fall back to app space.
  if (FOLDER) {
    try {
      const json = await feishu("/docx/v1/documents", {
        method: "POST",
        token,
        body: { ...base, folder_token: FOLDER },
      });
      const doc = json.data?.document;
      if (!doc?.document_id) throw new Error("Create doc missing document_id");
      return { doc, via: "folder" };
    } catch (err) {
      const code = err.payload?.code;
      if (code !== 1770040) throw err;
      console.warn("[feishu] folder not writable by app · create in app space instead");
    }
  }
  const json = await feishu("/docx/v1/documents", {
    method: "POST",
    token,
    body: base,
  });
  const doc = json.data?.document;
  if (!doc?.document_id) throw new Error("Create doc missing document_id");
  return { doc, via: "app_space" };
}

/**
 * Default: anyone-with-link can read (phone-friendly).
 * Set FEISHU_LINK_SHARE=off to skip public link (doc stays in app/folder ACL only).
 */
async function enableLinkShare(token, documentId) {
  if (LINK_SHARE === "off" || LINK_SHARE === "0" || LINK_SHARE === "false") {
    console.log("[feishu] link share · skipped (FEISHU_LINK_SHARE=off · not publicly readable)");
    return;
  }
  try {
    await feishu(`/drive/v1/permissions/${documentId}/public?type=docx`, {
      method: "PATCH",
      token,
      body: {
        external_access: true,
        security_entity: "anyone_can_view",
        comment_entity: "anyone_can_view",
        share_entity: "anyone",
        link_share_entity: "anyone_readable",
        invite_external: true,
      },
    });
    console.log(
      "[feishu] link share · anyone_readable (link leak = content public; set FEISHU_LINK_SHARE=off to disable)"
    );
  } catch (err) {
    console.warn(`[feishu] link share skipped: ${err.message}`);
  }
}

async function resolveRootBlockId(token, documentId) {
  // Prefer explicit page block; fall back to document_id (common for new docs).
  try {
    const json = await feishu(`/docx/v1/documents/${documentId}/blocks/${documentId}`, {
      method: "GET",
      token,
    });
    const id = json.data?.block?.block_id;
    if (id) return id;
  } catch {
    /* fall through */
  }
  return documentId;
}

async function appendBlocks(token, documentId, blockId, children) {
  // Feishu: typically ≤50 children per call
  const chunkSize = 40;
  for (let i = 0; i < children.length; i += chunkSize) {
    const slice = children.slice(i, i + chunkSize);
    await feishu(`/docx/v1/documents/${documentId}/blocks/${blockId}/children`, {
      method: "POST",
      token,
      body: { children: slice, index: -1 },
    });
  }
}

function docUrl(documentId) {
  return `https://feishu.cn/docx/${documentId}`;
}

async function main() {
  if (!fs.existsSync(briefPath)) {
    console.error(`Missing ${briefPath}. Run: npm run build:brief`);
    process.exit(1);
  }
  let brief;
  try {
    brief = JSON.parse(fs.readFileSync(briefPath, "utf8"));
  } catch (err) {
    console.error(`[feishu] invalid brief JSON at ${briefPath}: ${err.message}`);
    process.exit(1);
  }
  if (!brief || typeof brief !== "object") {
    console.error(`[feishu] brief JSON is empty or not an object`);
    process.exit(1);
  }
  const md = briefToMarkdown(brief);
  fs.mkdirSync(path.dirname(outMd), { recursive: true });
  fs.writeFileSync(outMd, md, "utf8");
  console.log(`[feishu] wrote ${path.relative(root, outMd)}`);

  if (dryRun) {
    console.log("[feishu] dry-run · skip API push");
    fs.writeFileSync(
      outMeta,
      JSON.stringify(
        {
          dryRun: true,
          at: new Date().toISOString(),
          briefDate: brief.date,
          markdown: path.relative(root, outMd),
        },
        null,
        2
      ),
      "utf8"
    );
    return;
  }

  if (!APP_ID || !APP_SECRET) {
    console.error(`[feishu] need FEISHU_APP_ID + FEISHU_APP_SECRET in .env.local
FEISHU_FOLDER_TOKEN optional (empty = app cloud root).
Or use: npm run brief:feishu:dry`);
    process.exit(1);
  }

  const token = await tenantToken();
  const title = `DAILY BRIEF · ${brief.date || ""} · ${brief.headline || ""}`.slice(0, 100);
  const { doc, via } = await createDoc(token, title);
  const documentId = doc.document_id;
  const rootBlockId = await resolveRootBlockId(token, documentId);
  const blocks = briefToFeishuBlocks(brief);
  await appendBlocks(token, documentId, rootBlockId, blocks);
  await enableLinkShare(token, documentId);

  const url = docUrl(documentId);
  const meta = {
    dryRun: false,
    at: new Date().toISOString(),
    briefDate: brief.date,
    documentId,
    title,
    url,
    via,
    folderToken: via === "folder" ? FOLDER : null,
    markdown: path.relative(root, outMd),
  };
  fs.writeFileSync(outMeta, JSON.stringify(meta, null, 2), "utf8");
  const sched = readSchedule(root);
  const parts = zonedParts(new Date(), sched.tz);
  writeStamp(root, {
    date: parts.date,
    at: sched.at,
    tz: sched.tz,
    documentId,
    url,
  });
  console.log(`[feishu] created (${via}) ${url}`);
  console.log(`[feishu] meta ${path.relative(root, outMeta)}`);
}

main().catch((err) => {
  console.error("[feishu] FAILED", err.message);
  if (err.payload) console.error(JSON.stringify(err.payload, null, 2));
  process.exit(1);
});
