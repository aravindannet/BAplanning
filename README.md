# Beast Academy To-Do

A kid-friendly checklist built from Beast Academy's planning sequence PDFs (Levels 4 and 5). Each lesson box
becomes tasks in the order **Guide → Online → Practice**; ticking the last task of a box celebrates and (optionally)
emails a parent.

- **Stack:** Vite + React + TypeScript, Netlify Functions, MongoDB Atlas.
- **Importer:** `npm run import:plan` converts the PDFs in `source-pdfs/` (not committed) into `src/data/level{4,5}.json`.
  Download the PDFs first:
  - https://beastacademy.com/u/pdfs/planning/sequence/BA4Sequence.pdf
  - https://beastacademy.com/u/pdfs/planning/sequence/BA5Sequence.pdf

  Problem numbers the official sequence skips are added as "Extra practice" boxes (see `scripts/gaps.mjs`).
- **Tests:** `npm test` (parser and gap logic).
- **Local dev:** copy `.env.example` to `.env.local` (DEV database), then `netlify dev`. On a computer that
  already had this project, first read "Updating another computer" below.
- **Env vars:** `MONGODB_URI`, `MONGODB_DB`, `ANTHROPIC_API_KEY` (hints and importer), `CHAPTER_PASSCODE`
  (parent actions), `APP_PIN` (optional family PIN), `RESEND_API_KEY` / `NOTIFY_TO` /
  `NOTIFY_FROM` (optional completion email; without them completions are only logged).

## Updating another computer (database moved, December 2026)

The database moved to Beast Academy's own Atlas projects and is now called `beastacademy`. The earlier
databases and the earlier shared database login have been removed, so settings saved before 4 December
2026 no longer connect.

1. `git pull`, then `npm install`.
2. Delete old env files here (`.env` and any earlier `.env.local`) so no old connection string is left.
3. Create `.env.local` from `.env.example`, or copy it privately from a computer that is already set up
   (never through git, email or chat). It needs:
   - `MONGODB_URI`: the DEV cluster string (project `beastacademy-dev`), and `MONGODB_DB=beastacademy`
   - `APP_PIN`, `CHAPTER_PASSCODE`, `ANTHROPIC_API_KEY` (a key from the `beastacademy-dev` workspace, never the production one)
   - `UNLOCK_ALL=1` if every problem should be open locally
4. In Atlas, project `beastacademy-dev` > Network Access: add this computer's current IP address.
5. `netlify dev`, then check that progress, a problem and its image load.

Do not copy `.env.prodread.local` (production access) to other computers.

## Reading and writing production

Production access lives in `.env.prodread.local` (git-ignored; keep it on the main PC only). Never put its
values in git, email or chat. Both tools below are in the FinancialPlanner repository: run them from that
folder, with this repository next to it.

| Setting | Holds |
|---|---|
| `MONGODB_URI_PRODREAD` | connection string of a read-only login on the production database |
| `ATLAS_FIRECALL_CLIENT_ID`, `ATLAS_FIRECALL_CLIENT_SECRET` | normally empty; filled only for a write, with a secret that expires in 8 hours |

**Read** (cannot change anything; an assistant asks the owner first):

```
node --env-file=../BAplanning/.env.prodread.local scripts/prod-read.mjs count beastacademy.progress
node --env-file=../BAplanning/.env.prodread.local scripts/prod-read.mjs find beastacademy.problem_state --limit 3
```

Use `count` and `find`; that script's `list` command covers only Aurafin's database.

**Write** (firecall): backs up first, then gives a temporary login that expires by itself.

```
node --env-file=../BAplanning/.env.prodread.local scripts/firecall.mjs --project beastacademy-prod --db beastacademy
```

Afterwards revoke the secret in Atlas and empty the two firecall lines. Full procedure:
`docs/DATABASE_ACCESS.md` in FinancialPlanner.

**Lasting backups** use the `beastacademy-prod-backup` login, whose password the owner keeps.
