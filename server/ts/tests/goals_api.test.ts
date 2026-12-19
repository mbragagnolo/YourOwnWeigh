import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalSqlite } from "../sqlite.ts";
import { handleApp, type AppEnv } from "../app.ts";

const READER = {
  Authorization: `Basic ${btoa("reader:reader-password")}`,
};
const WRONG = { Authorization: `Basic ${btoa("reader:not-the-password")}` };

const SAM_PLAN = {
  milestones: [
    { date: "2026-01-01", targets: { weight_kg: 90, fat_ratio_pct: 25 } },
    { date: "2026-03-15", targets: { weight_kg: 87.5 } },
    { date: "2026-06-01", targets: { weight_kg: 84, fat_ratio_pct: 20 } },
  ],
};
const ALEX_PLAN = {
  milestones: [
    { date: "2025-02-01", targets: { steps: 6000 } },
    { date: "2025-09-01", targets: { steps: 10000 } },
  ],
};

type Fixture = { env: AppEnv; store: LocalSqlite };
type User = { name: string; short_name: string };

const DEFAULT_USERS: User[] = [
  { name: "Sam", short_name: "SAM" },
  { name: "Alex", short_name: "ALX" },
];

async function withApp(
  users: User[],
  run: (fixture: Fixture) => Promise<void>,
): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "yow-goals-api-"));
  const store = new LocalSqlite(join(directory, "goals.sqlite3"));
  const env: AppEnv = {
    DB: store.asD1(),
    ALLOW_HTTP_SCALE: true,
    YOW_BOOTSTRAP_TOKEN: "dummy-test-bootstrap-token",
  };
  let cookie = "";
  let csrf = "";
  const request = async (
    path: string,
    method = "GET",
    fields?: URLSearchParams,
  ): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (cookie) headers.Cookie = cookie;
    if (fields) headers["Content-Type"] = "application/x-www-form-urlencoded";
    return handleApp(
      new Request(`https://local.test${path}`, {
        method,
        headers,
        body: fields?.toString(),
      }),
      env,
    );
  };
  const post = async (
    path: string,
    fields: Record<string, string>,
  ): Promise<Response> =>
    request(path, "POST", new URLSearchParams({ _csrf: csrf, ...fields }));
  try {
    const first = await request("/setup");
    assert.equal(first.status, 200);
    cookie = first.headers.get("set-cookie")!.split(";")[0];
    csrf = /name="_csrf" value="([a-f0-9]+)"/.exec(await first.text())![1];
    const setup = await post("/setup", {
      bootstrap_token: "dummy-test-bootstrap-token",
      password: "password-123",
      confirm: "password-123",
    });
    assert.equal(setup.status, 303);
    cookie = setup.headers.get("set-cookie")!.split(";")[0];
    const dashboard = await request("/");
    assert.equal(dashboard.status, 200);
    csrf = /name="_csrf" value="([a-f0-9]+)"/.exec(await dashboard.text())![1];
    for (const user of users) {
      const created = await post("/users", {
        name: user.name,
        short_name: user.short_name,
        height_cm: "180",
        age_years: "40",
        sex: "0",
        reference_weight_kg: "75",
      });
      assert.equal(created.status, 303);
    }
    const password = await post("/settings", {
      purpose: "api_password",
      current_admin: "password-123",
      new: "reader-password",
      confirm: "reader-password",
    });
    assert.equal(password.status, 303);
    await run({ env, store });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

async function storePlans(store: LocalSqlite, value: string): Promise<void> {
  await store
    .asD1()
    .prepare(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
    .bind("goal_plans", value)
    .run();
}

async function settingsSnapshot(
  store: LocalSqlite,
): Promise<Array<{ key: string; value: string }>> {
  const result = await store
    .asD1()
    .prepare("SELECT key,value FROM settings ORDER BY key")
    .all<{ key: string; value: string }>();
  return result.results.map((row) => ({ key: row.key, value: row.value }));
}

function call(
  env: AppEnv,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return handleApp(new Request(`https://local.test${path}`, init), env);
}

function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, inner]) => [
      key,
      ...keysDeep(inner),
    ]);
  return [];
}

async function seedBoth(store: LocalSqlite): Promise<void> {
  await storePlans(store, JSON.stringify({ "1": SAM_PLAN, "2": ALEX_PLAN }));
}

test("goals_api: stored plan by numeric id answers 200 with milestones oldest first", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const response = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      milestones: SAM_PLAN.milestones,
    });
  });
});

test("goals_api: each user gets their own stored plan", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const response = await call(env, "/api/users/2/goals", { headers: READER });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      milestones: ALEX_PLAN.milestones,
    });
  });
});

test("goals_api: short name in upper case answers the same body", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const response = await call(env, "/api/users/SAM/goals", {
      headers: READER,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      milestones: SAM_PLAN.milestones,
    });
  });
});

test("goals_api: short name in lower or mixed case answers the same body", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    for (const ref of ["sam", "Sam"]) {
      const response = await call(env, `/api/users/${ref}/goals`, {
        headers: READER,
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        milestones: SAM_PLAN.milestones,
      });
    }
  });
});

test("goals_api: user with no stored plan answers 200 with empty milestones", async () => {
  await withApp(DEFAULT_USERS, async ({ env }) => {
    const response = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { milestones: [] });
  });
});

test("goals_api: user absent from goal_plans while others have plans answers empty milestones", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await storePlans(store, JSON.stringify({ "2": ALEX_PLAN }));
    const response = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { milestones: [] });
  });
});

test("goals_api: damaged stored entry dropped by parsePlans answers empty milestones", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await storePlans(
      store,
      JSON.stringify({
        "1": { milestones: [{ date: "2026-01-01", targets: { weight_kg: 90 } }] },
        "2": ALEX_PLAN,
      }),
    );
    const response = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { milestones: [] });
  });
});

test("goals_api: unparsable goal_plans setting answers empty milestones", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await storePlans(store, "{not json");
    const response = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { milestones: [] });
  });
});

test("goals_api: unknown numeric user id answers 404 Unknown user", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const response = await call(env, "/api/users/999/goals", {
      headers: READER,
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Unknown user" });
  });
});

test("goals_api: unknown short name answers 404 Unknown user", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const response = await call(env, "/api/users/XYZ/goals", {
      headers: READER,
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Unknown user" });
  });
});

test("goals_api: ambiguous short name answers 409 as resolveApiUser does", async () => {
  await withApp(
    [
      { name: "Sam", short_name: "SAM" },
      { name: "Other Sam", short_name: "SAM" },
    ],
    async ({ env, store }) => {
      await seedBoth(store);
      const goals = await call(env, "/api/users/SAM/goals", {
        headers: READER,
      });
      const weights = await call(env, "/api/users/SAM/weights", {
        headers: READER,
      });
      assert.equal(weights.status, 409);
      assert.equal(goals.status, 409);
      assert.deepEqual(await goals.json(), await weights.json());
    },
  );
});

test("goals_api: no credentials answer 401 like the weights route", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const weights = await call(env, "/api/users/1/weights");
    const goals = await call(env, "/api/users/1/goals");
    assert.equal(weights.status, 401);
    assert.equal(goals.status, 401);
    assert.equal(
      goals.headers.get("WWW-Authenticate"),
      weights.headers.get("WWW-Authenticate"),
    );
    assert.deepEqual(await goals.json(), await weights.json());
  });
});

test("goals_api: wrong credentials answer 401 like the weights route", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const weights = await call(env, "/api/users/1/weights", { headers: WRONG });
    const goals = await call(env, "/api/users/1/goals", { headers: WRONG });
    assert.equal(weights.status, 401);
    assert.equal(goals.status, 401);
    assert.equal(
      goals.headers.get("WWW-Authenticate"),
      weights.headers.get("WWW-Authenticate"),
    );
    assert.deepEqual(await goals.json(), await weights.json());
  });
});

test("goals_api: non-reader user name with the right password answers 401", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const response = await call(env, "/api/users/1/goals", {
      headers: { Authorization: `Basic ${btoa("admin:reader-password")}` },
    });
    assert.equal(response.status, 401);
    assert.ok(response.headers.get("WWW-Authenticate"));
  });
});

test("goals_api: auth is checked before the user is resolved", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const unknown = await call(env, "/api/users/999/goals");
    assert.equal(unknown.status, 401);
    assert.ok(unknown.headers.get("WWW-Authenticate"));
    const unknownShort = await call(env, "/api/users/XYZ/goals");
    assert.equal(unknownShort.status, 401);
  });
});

test("goals_api: body holds only milestones and no user name", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const response = await call(env, "/api/users/SAM/goals", {
      headers: READER,
    });
    assert.equal(response.status, 200);
    const text = await response.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body), ["milestones"]);
    const keys = keysDeep(body);
    assert.ok(!keys.includes("user"));
    assert.ok(!keys.includes("name"));
    assert.ok(!keys.includes("short_name"));
    assert.ok(!keys.includes("id"));
    assert.ok(!text.includes("Sam"));
    assert.ok(!text.includes("SAM"));
  });
});

test("goals_api: request writes nothing to settings", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const before = await settingsSnapshot(store);
    const response = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(response.status, 200);
    await response.text();
    const empty = await call(env, "/api/users/SAM/goals", { headers: READER });
    assert.equal(empty.status, 200);
    await empty.text();
    assert.deepEqual(await settingsSnapshot(store), before);
  });
});

test("goals_api: request for a user without a plan creates no goal_plans entry", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    const before = await settingsSnapshot(store);
    const response = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(response.status, 200);
    await response.text();
    const after = await settingsSnapshot(store);
    assert.deepEqual(after, before);
    assert.ok(!after.some((row) => row.key === "goal_plans"));
  });
});

test("goals_api: only GET is served; other methods do not answer the plan", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const get = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(get.status, 200);
    const before = await settingsSnapshot(store);
    for (const method of ["POST", "PUT", "DELETE"]) {
      const response = await call(env, "/api/users/1/goals", {
        method,
        headers: { ...READER, "Content-Type": "application/json" },
        body: JSON.stringify({ milestones: [] }),
      });
      assert.notEqual(response.status, 200);
      await response.text();
    }
    assert.deepEqual(await settingsSnapshot(store), before);
  });
});

test("goals_api: path outside the route pattern is not served as goals", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const good = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(good.status, 200);
    for (const path of ["/api/users/SAMX/goals", "/api/users/1/goals/extra"]) {
      const response = await call(env, path, { headers: READER });
      assert.notEqual(response.status, 200);
      await response.text();
    }
  });
});

test("goals_api: response carries the json helper headers", async () => {
  await withApp(DEFAULT_USERS, async ({ env, store }) => {
    await seedBoth(store);
    const response = await call(env, "/api/users/1/goals", { headers: READER });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type") ?? "", /^application\/json/);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  });
});
