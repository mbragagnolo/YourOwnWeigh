---
name: verify-yow
description: Start YourOwnWeigh's local Node server from an empty database and drive it the way a user and an API client do (browser forms with cookie + CSRF, Basic-auth readings API), capturing transcripts under .verification/<issue>/.
---

# verify-yow

## Start from empty data
- `node --experimental-strip-types server/ts/local.ts` with env `YOW_DB_PATH=<tmp>/yow.sqlite3`, `YOW_PORT=<free port>`, `YOW_LISTEN_HOST=127.0.0.1`, `YOW_BOOTSTRAP_TOKEN=<24+ chars>`; unset `YOW_TLS_*`, `YOW_PUBLIC_ORIGIN`, `YOW_TRUST_PROXY`, `YOW_SCALE_PORT`, `YOW_WATCH_INBOX`.
- Usable when stdout prints `YourOwnWeigh: http://127.0.0.1:<port>`.
- Plain HTTP on 127.0.0.1 is served without the https redirect.

## Worth driving (read-only)
- `GET /health` → 200 `{"ok":true,"database":"ready"}`.

## Recipe
- Browser flow: `GET /setup` (take the cookie and the `name="_csrf" value="…"`), `POST /setup` with `bootstrap_token,password,confirm`, then `GET /` for a fresh CSRF. Every form POST carries `_csrf` and the cookie; fetch with `redirect: "manual"` (forms answer 303 with `?notice=`).
- Users: `POST /users` with `name,short_name,height_cm,age_years,sex,reference_weight_kg`.
- Goal plans: `POST /goals` with `user`, `date_N`, `<GOAL_METRICS key>_N` (empty rows remove the plan).
- Readings API password: `POST /settings` with `purpose=api_password,current_admin,new,confirm`. Before it is set, `reader:<admin password>` authorises the API; after, only `reader:<api password>`.
- API: `GET /api/users/<id|short>/weights|readings|goals` with `Authorization: Basic base64(reader:<pw>)`.
- Read state back through a second path: open the sqlite file with `node:sqlite` (`settings`, `users` tables).
- `drive.mjs <issue>` does all of this for the goals API (#1) and prints PASS/FAIL per item.

## Evidence
- `.verification/<issue>/goals-api-summary.txt` (PASS/FAIL per item) and `goals-api-transcript.txt` (every request, status, headers, body).

## Cleanup
- Kill the server and delete the temp database folder (drive.mjs does both in `finally`).

## Features
See `features/README.md`.
