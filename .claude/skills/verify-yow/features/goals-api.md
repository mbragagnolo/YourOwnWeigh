# Readings API: goals (#1)

- Entry point: `GET /api/users/<id|short name, any case>/goals`, `Authorization: Basic base64(reader:<pw>)`.
- Password: the admin password until a Readings API password is set in Settings, then only that one.
- Answers 200 `{"milestones":[{date,targets}]}` from `goal_plans` (written by the Goals form), oldest first; `[]` with no plan, a removed plan or a damaged entry.
- 401 exactly as `/weights` (body, `WWW-Authenticate: Basic realm="WBS06 readings"`), checked before the user; 404 `{"error":"Unknown user"}`; 409 on an ambiguous short name.
- Other methods and paths outside `^/api/users/(\d+|[A-Za-z]{3})/goals$` fall through to the app (303 to login).
- Writes nothing: compare the `settings` table before and after.
- Driven by `drive.mjs`.
