import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { DatabaseSync } from "node:sqlite";

const issue = process.argv[2] ?? "1";
const OUT = join(process.cwd(), ".verification", issue);
mkdirSync(OUT, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "verify-yow-"));
const dbPath = join(dir, "yow.sqlite3");
const port = 20000 + Math.floor(Math.random() * 20000);
const TOKEN = "verify-bootstrap-token-0123456789";
const ADMIN = "admin-password-123";
const APIPW = "reader-password-456";
const base = `http://127.0.0.1:${port}`;
const log = [];
const results = [];
const note = (s) => log.push(s);
const check = (item, ok, detail = "") => {
  results.push({ item, ok, detail });
  note(`${ok ? "PASS" : "FAIL"} [${item}]${detail ? " " + detail : ""}`);
};

const env = { ...process.env, YOW_DB_PATH: dbPath, YOW_PORT: String(port), YOW_LISTEN_HOST: "127.0.0.1", YOW_BOOTSTRAP_TOKEN: TOKEN };
for (const k of ["YOW_TLS_CERT", "YOW_TLS_KEY", "YOW_PUBLIC_ORIGIN", "YOW_TRUST_PROXY", "YOW_SCALE_PORT", "YOW_WATCH_INBOX"]) delete env[k];
const server = spawn(process.execPath, ["--experimental-strip-types", "server/ts/local.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
let serverOut = "";
server.stdout.on("data", (d) => (serverOut += d));
server.stderr.on("data", (d) => (serverOut += d));

function db(sql, ...args) {
  const d = new DatabaseSync(dbPath);
  try {
    return d.prepare(sql).all(...args);
  } finally {
    d.close();
  }
}
const settings = () => db("SELECT key,value FROM settings ORDER BY key").map((r) => ({ key: r.key, value: r.value }));

let cookie = "";
let csrf = "";
async function browser(path, method = "GET", fields) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let body;
  if (fields) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams({ _csrf: csrf, ...fields }).toString();
  }
  const r = await fetch(base + path, { method, headers, body, redirect: "manual" });
  const sc = r.headers.get("set-cookie");
  if (sc) cookie = sc.split(";")[0];
  const text = await r.text();
  const m = /name="_csrf" value="([a-f0-9]+)"/.exec(text);
  if (m) csrf = m[1];
  const loc = r.headers.get("location");
  note(`BROWSER ${method} ${path} -> ${r.status}${loc ? " Location: " + decodeURIComponent(loc) : ""}`);
  return { status: r.status, text, location: loc };
}
async function api(path, { method = "GET", auth } = {}) {
  const headers = {};
  if (auth) headers.Authorization = "Basic " + Buffer.from(auth).toString("base64");
  const r = await fetch(base + path, { method, headers, redirect: "manual" });
  const text = await r.text();
  const hdrs = {};
  for (const k of ["content-type", "cache-control", "www-authenticate", "x-content-type-options", "location"]) if (r.headers.get(k)) hdrs[k] = r.headers.get(k);
  note(`> ${method} ${path} ${auth ? `(Basic ${auth.split(":")[0]}:***)` : "(no auth)"}\n< ${r.status} ${JSON.stringify(hdrs)}\n< ${text.slice(0, 500)}`);
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, text, json, headers: hdrs };
}
const keysDeep = (v) => (Array.isArray(v) ? v.flatMap(keysDeep) : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...keysDeep(x)]) : []);

let exit = 0;
try {
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("server did not start: " + serverOut)), 30000);
    const iv = setInterval(() => {
      if (serverOut.includes("YourOwnWeigh:")) { clearTimeout(t); clearInterval(iv); res(); }
      if (server.exitCode !== null) { clearTimeout(t); clearInterval(iv); rej(new Error("server exited: " + serverOut)); }
    }, 100);
  });
  note(`server: node --experimental-strip-types server/ts/local.ts on ${base}, empty DB at ${dbPath}`);
  const health = await api("/health");
  check("ready", health.status === 200 && health.json?.ok === true, "GET /health");

  note("\n== setup through the browser forms ==");
  await browser("/setup");
  await browser("/setup", "POST", { bootstrap_token: TOKEN, password: ADMIN, confirm: ADMIN });
  await browser("/");
  for (const [name, short_name] of [["Sam", "SAM"], ["Alex", "ALX"], ["Kim", "KIM"]])
    await browser("/users", "POST", { name, short_name, height_cm: "180", age_years: "40", sex: "0", reference_weight_kg: "75" });
  const users = db("SELECT id,name,short_name FROM users ORDER BY id");
  note("users (read back from sqlite): " + JSON.stringify(users));
  const id = Object.fromEntries(users.map((u) => [u.short_name, u.id]));

  await browser(`/goals?user=${id.SAM}`);
  await browser("/goals", "POST", { user: String(id.SAM), date_0: "2026-06-01", weight_kg_0: "84", fat_ratio_pct_0: "20", date_1: "2026-01-01", weight_kg_1: "90", fat_ratio_pct_1: "25", date_2: "2026-03-15", weight_kg_2: "87,5" });
  await browser("/goals", "POST", { user: String(id.ALX), date_0: "2025-02-01", steps_0: "6000", date_1: "2025-09-01", steps_1: "10000" });
  const stored = JSON.parse(db("SELECT value FROM settings WHERE key='goal_plans'")[0]?.value ?? "{}");
  note("goal_plans as saved by the Goals form (sqlite): " + JSON.stringify(stored));
  const page = await browser(`/goals?user=${id.SAM}`);
  check("goals page still renders the saved plan", page.status === 200 && page.text.includes("2026-03-15"), "GET /goals?user=" + id.SAM);

  note("\n== shared password mode: reader with the admin password ==");
  const shared = await api(`/api/users/${id.SAM}/goals`, { auth: `reader:${ADMIN}` });
  check("auth as readings API (admin password before an API password is set)", shared.status === 200);

  await browser("/settings", "POST", { purpose: "api_password", current_admin: ADMIN, new: APIPW, confirm: APIPW });
  const R = `reader:${APIPW}`;
  const sharedAfter = await api(`/api/users/${id.SAM}/goals`, { auth: `reader:${ADMIN}` });
  const weightsAfter = await api(`/api/users/${id.SAM}/weights`, { auth: `reader:${ADMIN}` });
  check("auth as readings API (admin password refused once separate)", sharedAfter.status === 401 && weightsAfter.status === 401);

  const before = settings();
  note("\n== reads with the API password ==");
  const byId = await api(`/api/users/${id.SAM}/goals`, { auth: R });
  const expectedSam = [
    { date: "2026-01-01", targets: { weight_kg: 90, fat_ratio_pct: 25 } },
    { date: "2026-03-15", targets: { weight_kg: 87.5 } },
    { date: "2026-06-01", targets: { weight_kg: 84, fat_ratio_pct: 20 } },
  ];
  const dates = (byId.json?.milestones ?? []).map((m) => m.date);
  check("done1 by id: 200, stored plan, oldest first", byId.status === 200 && isDeepStrictEqual(byId.json, { milestones: stored[String(id.SAM)]?.milestones }) && isDeepStrictEqual(byId.json.milestones, expectedSam) && dates.join() === [...dates].sort().join(), "dates " + dates.join(", "));
  const alex = await api(`/api/users/${id.ALX}/goals`, { auth: R });
  check("done1 each user own plan", alex.status === 200 && isDeepStrictEqual(alex.json, { milestones: stored[String(id.ALX)]?.milestones }));
  for (const ref of ["SAM", "sam", "sAm"]) {
    const r = await api(`/api/users/${ref}/goals`, { auth: R });
    check(`done2 short name ${ref} same body`, r.status === 200 && r.text === byId.text);
  }
  for (const ref of [String(id.KIM), "kim"]) {
    const r = await api(`/api/users/${ref}/goals`, { auth: R });
    check(`done3 no plan (${ref}) -> empty`, r.status === 200 && r.text === '{"milestones":[]}');
  }
  for (const ref of ["99", "ZZZ"]) {
    const r = await api(`/api/users/${ref}/goals`, { auth: R });
    check(`done4 unknown ${ref} -> 404`, r.status === 404 && isDeepStrictEqual(r.json, { error: "Unknown user" }));
  }
  for (const [label, auth] of [["none", undefined], ["wrong password", "reader:nope-nope"], ["non-reader name", `admin:${APIPW}`]]) {
    const g = await api(`/api/users/${id.SAM}/goals`, { auth });
    const w = await api(`/api/users/${id.SAM}/weights`, { auth });
    check(`done5 401 like weights (${label})`, g.status === 401 && w.status === 401 && g.text === w.text && isDeepStrictEqual(g.headers, w.headers), g.headers["www-authenticate"] ?? "");
  }
  const order = await api("/api/users/99/goals");
  check("behavior auth before user resolved", order.status === 401);
  const keys = keysDeep(byId.json);
  check("done6 only milestones, no name", Object.keys(byId.json ?? {}).join() === "milestones" && !keys.includes("name") && !keys.includes("user") && !/Sam|Alex/.test(byId.text + alex.text), "top-level keys: " + Object.keys(byId.json ?? {}).join());
  const w200 = await api(`/api/users/${id.SAM}/weights`, { auth: R });
  const sameHdr = ["content-type", "cache-control", "x-content-type-options"].every((k) => byId.headers[k] === w200.headers[k]);
  check("default json helper headers like weights", sameHdr, JSON.stringify(byId.headers));
  for (const method of ["POST", "PUT", "DELETE"]) {
    const r = await api(`/api/users/${id.SAM}/goals`, { method, auth: R });
    check(`default GET only (${method} not served)`, r.status !== 200 && !r.text.includes("milestones"), String(r.status));
  }
  const odd = await api("/api/users/SAMX/goals", { auth: R });
  check("default path pattern (SAMX not served)", odd.status !== 200 && !odd.text.includes("milestones"), String(odd.status));
  const after = settings();
  check("done7 writes nothing (settings identical before/after all reads)", isDeepStrictEqual(before, after), `${before.length} settings rows compared`);
  check("done7 no goal_plans entry created for Kim", !(String(id.KIM) in JSON.parse(after.find((s) => s.key === "goal_plans")?.value ?? "{}")));

  note("\n== damaged entry (only reachable by a damaged DB: written straight to sqlite) ==");
  const damaged = { ...stored, [String(id.ALX)]: { milestones: [{ date: "2025-02-01", targets: { steps: 6000 } }] } };
  db("UPDATE settings SET value=? WHERE key='goal_plans'", JSON.stringify(damaged));
  const dmg = await api(`/api/users/${id.ALX}/goals`, { auth: R });
  check("done3 damaged entry -> empty", dmg.status === 200 && dmg.text === '{"milestones":[]}');
  const samStill = await api(`/api/users/${id.SAM}/goals`, { auth: R });
  check("done3 other users unaffected by the damaged entry", samStill.text === byId.text);

  note("\n== plan removed through the Goals form ==");
  await browser("/goals", "POST", { user: String(id.SAM) });
  const removed = await api(`/api/users/${id.SAM}/goals`, { auth: R });
  check("done3 removed plan -> empty", removed.status === 200 && removed.text === '{"milestones":[]}');

  note("\n== ambiguous short name ==");
  const dup = await browser("/users", "POST", { name: "Kimberly", short_name: "KIM", height_cm: "170", age_years: "30", sex: "1", reference_weight_kg: "60" });
  const kims = db("SELECT id FROM users WHERE UPPER(short_name)='KIM' AND active=1").length;
  note(`users with short name KIM after the second create: ${kims}`);
  if (kims > 1) {
    const amb = await api("/api/users/KIM/goals", { auth: R });
    const ambW = await api("/api/users/KIM/weights", { auth: R });
    check("behavior 409 ambiguous as resolveApiUser", amb.status === 409 && amb.text === ambW.text);
  } else note(`second KIM refused by the app (${dup.status}); 409 not reachable through the UI`);
} catch (error) {
  note("ERROR " + (error?.stack ?? error));
  exit = 2;
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 300));
  rmSync(dir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
if (failed.length) exit = exit || 1;
const summary = results.map((r) => `${r.ok ? "PASS" : "FAIL"} ${r.item}${r.detail ? " — " + r.detail : ""}`).join("\n") + `\n\n${results.length - failed.length}/${results.length} passed`;
writeFileSync(join(OUT, "goals-api-summary.txt"), summary + "\n");
writeFileSync(join(OUT, "goals-api-transcript.txt"), log.join("\n") + "\n");
console.log(summary);
if (exit === 2) console.log(log.slice(-15).join("\n"));
process.exit(exit);
