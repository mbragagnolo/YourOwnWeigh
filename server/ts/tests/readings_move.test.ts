import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalSqlite } from "../sqlite.ts";
import { handleApp, type AppEnv } from "../app.ts";

test("Move To gives a whole weigh-in to another user and corrects both recognition weights", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yow-move-"));
  const store = new LocalSqlite(join(dir, "db.sqlite")),
    db = store.asD1();
  const env: AppEnv = { DB: db, ALLOW_HTTP_SCALE: true };
  let cookie = "",
    csrf = "";
  const web = async (path: string, form?: Record<string, string>) => {
    const r = await handleApp(
      new Request(`http://localhost${path}`, {
        method: form ? "POST" : "GET",
        headers: {
          Cookie: cookie,
          Origin: "http://localhost",
          ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: form ? new URLSearchParams({ ...form, _csrf: csrf }).toString() : undefined,
      }),
      env,
    );
    if (r.headers.has("Set-Cookie")) cookie = r.headers.get("Set-Cookie")!.split(";")[0];
    return r;
  };
  const follow = async (r: Response) => (await web(r.headers.get("Location")!)).text();
  try {
    csrf = /name="_csrf" value="([a-f0-9]+)"/.exec(await (await web("/setup")).text())![1];
    await web("/setup", { password: "test-password", confirm: "test-password" });
    await db
      .prepare("INSERT INTO scales(id,label,model,mac,secret) VALUES(1,'Bathroom','WBS13','02:00:00:00:00:13','0123456789abcdef')")
      .run();
    for (const [id, name, kg] of [
      [1, "Ana", 74],
      [2, "Ben", 107],
    ] as const)
      await db
        .prepare("INSERT INTO users(id,name,short_name,height_cm,age_years,sex,reference_weight_kg,created_at) VALUES(?,?,'X',170,40,0,?,1700000000)")
        .bind(id, name, kg)
        .run();
    const t = Math.floor(Date.now() / 1000) - 86400 * 3;
    let n = 0;
    const reading = (user: number, time: number, grams: number | null) =>
      db
        .prepare(
          "INSERT INTO readings(scale_id,user_id,attribution,candidate_ids,attribstatus,meastime,time_quality,weight_value,weight_unit,measures_json,payload_hash,first_received_at,last_received_at) VALUES(1,?,'device','[]',0,?,'trusted',?,?,'[]',?,?,?)",
        )
        .bind(user, time, grams, grams === null ? null : -3, `h${n++}`, time, time)
        .run();
    await reading(1, t, 74000); // Ana
    await reading(2, t + 3600, 106000); // Ben's last real weigh-in
    await reading(2, t + 86400, 72500); // Ana's, given to Ben by the scale
    await reading(2, t + 86400, null); // Its body-composition row, which has no weight
    await db.prepare("UPDATE users SET reference_weight_kg=72.5,reference_weight_at=? WHERE id=2").bind(t + 86400).run();
    await db.prepare("UPDATE users SET reference_weight_kg=74,reference_weight_at=? WHERE id=1").bind(t).run();
    const wrong = (await db.prepare("SELECT id FROM readings WHERE weight_value=72500").first<{ id: number }>())!.id;

    const page = await (await web("/readings")).text();
    csrf = /name="csrf-token" content="([a-f0-9]+)"/.exec(page)![1];
    assert.match(page, new RegExp(`action="/readings/${wrong}/move"`));

    assert.match(await follow(await web(`/readings/${wrong}/move`, { user_id: "1" })), /Weigh-in moved to Ana/);
    const owners = await db
      .prepare("SELECT weight_value AS w,user_id AS u,attribution AS a FROM readings ORDER BY id")
      .all<{ w: number | null; u: number; a: string }>();
    assert.deepEqual(
      owners.results.map((r) => [r.w, r.u, r.a]),
      [
        [74000, 1, "device"],
        [106000, 2, "device"],
        [72500, 1, "manual"],
        [null, 1, "manual"],
      ],
    );
    const refs = await db
      .prepare("SELECT id,reference_weight_kg AS kg,reference_weight_at AS at FROM users ORDER BY id")
      .all<{ id: number; kg: number; at: number }>();
    // Ben goes back to his own newest weigh-in; Ana takes the moved one.
    assert.deepEqual(
      refs.results.map((r) => [r.id, r.kg, r.at]),
      [
        [1, 72.5, t + 86400],
        [2, 106, t + 3600],
      ],
    );

    // Moving to the same user, an unknown user or an unassigned reading is refused.
    assert.match(await follow(await web(`/readings/${wrong}/move`, { user_id: "1" })), /already belongs/);
    assert.match(await follow(await web(`/readings/${wrong}/move`, { user_id: "99" })), /Unknown user/);
    await db.prepare("UPDATE readings SET user_id=NULL WHERE weight_value=74000").run();
    const loose = (await db.prepare("SELECT id FROM readings WHERE weight_value=74000").first<{ id: number }>())!.id;
    assert.match(await follow(await web(`/readings/${loose}/move`, { user_id: "2" })), /missing or unassigned/);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
