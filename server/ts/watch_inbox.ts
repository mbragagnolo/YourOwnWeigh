/** Imports Garmin FIT files from a folder (YOW_WATCH_INBOX) that
 * connectors/Garmin/sync_watch.ps1 fills from the watch over USB when the
 * "Sync Garmin Data" button is pressed. Files stay in the inbox as the archive:
 * the watch deletes its own copies after a few weeks.
 *
 * Whose data a file is comes from the watch's serial number, never from who
 * pressed the button: only files of watches linked to a user are imported. A
 * sync links an unlinked watch to the user who asked, and is refused for a
 * watch linked to someone else.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { importWatchFile, parseWatchFile } from "./watch.ts";
import type { WatchSyncResult } from "./goals.ts";

const FIT = /\.fit$/i;
/** The status file the sync script writes; `probe` is a file of the watch it saw. */
const STATUS = "sync-status.json";
const PROBE = /^(Monitor|Metrics|Activity|Sleep)\/[A-Za-z0-9_.-]+\.fit$/i;

function fitFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    // Dot folders (the sync script's .staging) hold files still being copied.
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) found.push(...fitFiles(path));
    else if (entry.isFile() && FIT.test(entry.name)) found.push(path);
  }
  return found.sort();
}

async function ownedSerials(db: D1Database) {
  const { results } = await db
    .prepare("SELECT serial FROM watch_devices WHERE user_id IS NOT NULL")
    .all<{ serial: string }>();
  return new Set(results.map((r) => r.serial));
}

/** One pass over the inbox. Unchanged files are skipped without reading them;
 * files of watches nobody has linked wait for a sync that claims them. */
export async function scanWatchInbox(
  db: D1Database,
  dir: string,
  seen: Map<string, string>,
  now = () => Math.floor(Date.now() / 1000),
) {
  const counts = { imported: 0, duplicate: 0, failed: 0, unowned: 0 };
  if (!existsSync(dir)) return counts;
  const owned = await ownedSerials(db);
  for (const path of fitFiles(dir)) {
    const stat = statSync(path);
    const stamp = `${stat.size}:${stat.mtimeMs}`;
    if (seen.get(path) === stamp) continue;
    const result = await importWatchFile(db, relative(dir, path).replaceAll("\\", "/"), readFileSync(path), now(), owned);
    counts[result]++;
    if (result !== "unowned") seen.set(path, stamp);
  }
  return counts;
}

/** The answer to one button press (`run`) by `userId`, once the script has
 * written its status: claims the watch if nobody has, then imports. */
export async function syncWatch(
  db: D1Database,
  dir: string,
  userId: number,
  run: string,
  seen: Map<string, string>,
  now = () => Math.floor(Date.now() / 1000),
): Promise<WatchSyncResult> {
  let status: Record<string, unknown>;
  try {
    status = JSON.parse(readFileSync(join(dir, STATUS), "utf8").replace(/^﻿/, ""));
  } catch {
    return { state: "waiting" };
  }
  if (status.run !== run || Number(status.user) !== userId) return { state: "waiting" };
  if (status.state === "running" || status.state === "no-watch") return { state: status.state };
  if (status.state !== "done")
    return { state: "error", message: String(status.message ?? "The sync failed").slice(0, 200) };
  const probe = typeof status.probe === "string" ? status.probe : "";
  if (!PROBE.test(probe)) return { state: "error", message: "No monitoring file found on the watch" };
  let serial: string | null, product: string;
  try {
    ({ serial, product } = parseWatchFile(readFileSync(join(dir, probe))));
  } catch {
    return { state: "error", message: "Could not read the watch's files" };
  }
  if (!serial) return { state: "error", message: "The watch did not report a serial number" };
  // Claim an unlinked watch for this user; never take one from another user.
  await db
    .prepare(
      "INSERT INTO watch_devices(serial,product,user_id,first_seen_at,last_import_at) VALUES(?,?,?,?,?) ON CONFLICT(serial) DO UPDATE SET user_id=excluded.user_id WHERE watch_devices.user_id IS NULL",
    )
    .bind(serial, product, userId, now(), now())
    .run();
  const device = await db
    .prepare("SELECT user_id FROM watch_devices WHERE serial=?")
    .bind(serial)
    .first<{ user_id: number }>();
  if (Number(device?.user_id) !== userId) return { state: "refused", owner: Number(device?.user_id) };
  const counts = await scanWatchInbox(db, dir, seen, now);
  return { state: "done", copied: Number(status.copied) || 0, imported: counts.imported };
}

/** Imports what is already in the inbox at start-up, then answers syncs. A
 * finished run's answer is kept, so polling it again does no work. */
export function watchInbox(db: D1Database, dir: string) {
  const seen = new Map<string, string>();
  const finished = new Map<string, WatchSyncResult>();
  let queue: Promise<unknown> = Promise.resolve();
  // One pass at a time: a sync waits for the start-up scan.
  const serial = <T>(work: () => Promise<T>) => {
    const next = queue.then(work);
    queue = next.catch(() => undefined);
    return next;
  };
  void serial(async () => {
    try {
      const c = await scanWatchInbox(db, dir, seen);
      if (c.imported || c.failed)
        console.log(`Watch inbox: ${c.imported} imported, ${c.failed} failed`);
    } catch (error) {
      console.error(`Watch inbox: ${(error as Error).message}`);
    }
  });
  return (userId: number, run: string) =>
    serial(async () => {
      const key = `${userId}:${run}`;
      const done = finished.get(key);
      if (done) return done;
      const result = await syncWatch(db, dir, userId, run, seen);
      if (["done", "refused", "error", "no-watch"].includes(result.state)) finished.set(key, result);
      return result;
    });
}
