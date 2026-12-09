# Fullstock ATS dashboard

Per-job recruitment dashboard: Approved for Interview, Interviewed, Shortlisted and Rejected counts, each clickable to list the candidates behind it, with interview scores and scorecard reports.

Same stack as `candidate-signoff-board/` (Express + `node:sqlite`, static frontend in `public/`) so the two can be merged later.

## Run

```
npm install
ATS_ADMIN_KEY=... ATS_VIEW_KEY=... node server.js
```

Environment variables:

| Variable | Purpose |
|---|---|
| `ATS_ADMIN_KEY` | Full access (HR) |
| `ATS_VIEW_KEY` | Read-only access (view link: `https://<host>/?key=<ATS_VIEW_KEY>`) |
| `DB_PATH` | SQLite file, defaults to `./data/ats.db` (on Railway: `/app/data/ats.db` on a volume) |

## API

Every `/api` route needs the `x-access-key` header. Writes need the admin key.

- `GET /api/data` jobs, candidates and evaluations in one payload (files excluded)
- `POST /api/jobs`, `PATCH /api/jobs/:id` fields: `title`, `department`, `location`, `hiringManager`, `dateOpened`, `status` (`open` | `on_hold` | `closed`), `archived`
- `POST /api/candidates`, `PATCH /api/candidates/:id` fields: `jobId`, `name`, `phone`, `email`, `source` (`applied` | `messaged`), `linkedinUrl`, `notes`, `stage` (`applied` | `interviewed` | `shortlisted` | `rejected_before` | `rejected_after`), `interviewDateTime`, `decision` (Hesham's decision, shown as the row comment), `primaryInterviewer` (whose scores show on the row, default `Hesham`), `lastPosition`, `lastCompany`, `cvFileName` + `cvBase64`, `reportFileName` + `reportBase64` (data URLs), `evaluations`, `archived`
- `PUT /api/candidates/:id/evaluations` body `{ "evaluations": [{ "interviewer", "sheet", "techScore", "techMax", "behScore", "behMax", "comment" }] }`
- `GET /api/past-interviews`, `POST /api/past-interviews`, `PATCH /api/past-interviews/:id`, `DELETE /api/past-interviews/:id` fields: `name`, `lastPosition`, `lastCompany`, `vacancy`, `interviewDate` (interviews held outside the job pipeline, for the Interviews log)
- `DELETE /api/candidates/:id` permanently deletes a candidate and their scores
- `GET /api/candidates/:id/cv`, `GET /api/candidates/:id/report`

Columns: Interviewed = `interviewed` + `shortlisted` + `rejected_after`; Rejected = `rejected_before` + `rejected_after`.

Interviews log (the Interviews view): every past interview plus every pipeline candidate whose stage is `interviewed`, `shortlisted` or `rejected_after` and whose interview date is today or earlier, oldest first, numbered 1, 2, 3. Downloadable as a CSV that opens in Excel.
