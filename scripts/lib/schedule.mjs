/**
 * User-facing broadcast clock (HH:mm + tz) → should we fire now?
 */
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_SCHEDULE = {
  enabled: true,
  at: "09:00",
  tz: "Asia/Shanghai",
  windowMinutes: 15,
  updatedAt: null,
};

export function schedulePath(root) {
  return path.join(root, "data", "schedule.json");
}

export function stampPath(root) {
  return path.join(root, "data", "broadcast-stamp.json");
}

export function normalizeSchedule(raw = {}) {
  const at = String(raw.at || DEFAULT_SCHEDULE.at).trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(at);
  let hh = 9;
  let mm = 0;
  if (m) {
    hh = Math.min(23, Math.max(0, Number(m[1])));
    mm = Math.min(59, Math.max(0, Number(m[2])));
  }
  const windowMinutes = Math.min(
    60,
    Math.max(5, Number(raw.windowMinutes) || DEFAULT_SCHEDULE.windowMinutes)
  );
  return {
    enabled: raw.enabled !== false && raw.enabled !== "false" && raw.enabled !== 0,
    at: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
    tz: String(raw.tz || DEFAULT_SCHEDULE.tz).trim() || DEFAULT_SCHEDULE.tz,
    windowMinutes,
    updatedAt: raw.updatedAt || null,
  };
}

export function readSchedule(root, env = process.env) {
  let file = { ...DEFAULT_SCHEDULE };
  const p = schedulePath(root);
  if (fs.existsSync(p)) {
    try {
      file = { ...file, ...JSON.parse(fs.readFileSync(p, "utf8")) };
    } catch {
      /* keep defaults */
    }
  }
  // Env overrides (CI Variables / .env.local)
  if (env.BROADCAST_AT) file.at = env.BROADCAST_AT;
  if (env.REPORT_TZ || env.BROADCAST_TZ) file.tz = env.REPORT_TZ || env.BROADCAST_TZ;
  if (env.BROADCAST_ENABLED === "0" || env.BROADCAST_ENABLED === "false") {
    file.enabled = false;
  }
  if (env.BROADCAST_ENABLED === "1" || env.BROADCAST_ENABLED === "true") {
    file.enabled = true;
  }
  if (env.BROADCAST_WINDOW_MINUTES) {
    file.windowMinutes = Number(env.BROADCAST_WINDOW_MINUTES);
  }
  return normalizeSchedule(file);
}

export function writeSchedule(root, partial) {
  const prev = readSchedule(root, {});
  const next = normalizeSchedule({
    ...prev,
    ...partial,
    updatedAt: new Date().toISOString(),
  });
  const p = schedulePath(root);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

/** Parts of "now" in a given IANA timezone. */
export function zonedParts(date = new Date(), tz = "Asia/Shanghai") {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  });
  const map = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    weekday: map.weekday,
  };
}

export function readStamp(root) {
  const p = stampPath(root);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

export function writeStamp(root, info) {
  const p = stampPath(root);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const body = {
    date: info.date,
    at: info.at,
    tz: info.tz,
    firedAt: new Date().toISOString(),
    documentId: info.documentId || null,
    url: info.url || null,
  };
  fs.writeFileSync(p, JSON.stringify(body, null, 2) + "\n", "utf8");
  return body;
}

/**
 * @returns {{ ok: boolean, reason: string, schedule: object, now: object }}
 */
export function evaluateBroadcast(root, opts = {}) {
  const now = opts.now || new Date();
  const env = opts.env || process.env;
  const schedule = readSchedule(root, env);
  const parts = zonedParts(now, schedule.tz);
  const [hh, mm] = schedule.at.split(":").map(Number);
  const start = hh * 60 + mm;
  const cur = parts.hour * 60 + parts.minute;
  const end = start + schedule.windowMinutes;

  if (!schedule.enabled) {
    return { ok: false, reason: "disabled", schedule, now: parts };
  }

  const stamp = readStamp(root);
  if (stamp?.date === parts.date) {
    return { ok: false, reason: "already_fired_today", schedule, now: parts, stamp };
  }

  // Window can wrap past midnight (rare); keep simple same-day window.
  if (cur < start || cur >= end) {
    return {
      ok: false,
      reason: "outside_window",
      schedule,
      now: parts,
      window: { start: schedule.at, minutes: schedule.windowMinutes },
    };
  }

  return { ok: true, reason: "in_window", schedule, now: parts };
}

/** Next fire Date-ish label for UI (today or tomorrow in tz). */
export function nextBroadcastLabel(schedule, date = new Date()) {
  const s = normalizeSchedule(schedule);
  const parts = zonedParts(date, s.tz);
  const [hh, mm] = s.at.split(":").map(Number);
  const start = hh * 60 + mm;
  const cur = parts.hour * 60 + parts.minute;
  let day = parts.date;
  if (cur >= start) {
    // tomorrow in calendar sense — approximate via +24h then re-read date
    const tomorrow = new Date(date.getTime() + 24 * 60 * 60 * 1000);
    day = zonedParts(tomorrow, s.tz).date;
  }
  return { day, at: s.at, tz: s.tz, enabled: s.enabled };
}
