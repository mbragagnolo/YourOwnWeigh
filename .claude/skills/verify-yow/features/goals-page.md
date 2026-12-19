# Goals page

- Entry point: `GET /goals?user=<id>` (signed in), form `POST /goals` with `user`, `date_N`, `<GOAL_METRICS key>_N`, `_csrf`.
- Saving writes the user's plan into the `goal_plans` setting (validated, sorted by date); a form with no dated rows removes it.
- The page lists the saved milestones; `drive.mjs` checks a saved date appears after the save.
- The goals API (`goals-api.md`) reads what this form writes.
