# Fullstock Talent Pool

Database of headhunted candidates (starting with GUC alumni), with filters on every field and Excel export.

- Stack: Express + node:sqlite, static vanilla JS frontend (same as the ATS and sign-off board).
- Railway variables: `TALENT_ADMIN_KEY` (access key), `DB_PATH` (on the mounted volume, e.g. `/app/data/talent.db`).
- `POST /api/import` with `{ candidates: [...] }` adds or updates candidates, matched on LinkedIn URL.
