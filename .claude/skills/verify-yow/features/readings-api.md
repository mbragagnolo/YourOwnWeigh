# Readings API: weights and readings

- Entry point: `GET /api/users/<id|short name, any case>/weights` or `/readings`, `Authorization: Basic base64(reader:<pw>)`.
- Password: the admin password until a Readings API password is set in Settings, then only that one.
- 401 `{"error":"readings API password required"}` with `WWW-Authenticate: Basic realm="WBS06 readings"`; 404 `{"error":"Unknown user"}`; 409 on an ambiguous short name.
- `drive.mjs` uses `/weights` as the reference for the goals route's 401 and its headers.
