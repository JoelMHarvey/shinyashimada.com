# shinyashimada.com

A rebuild of the old WordPress site as a static, trilingual site, with a
small backend for the things that need to remember state.

**Where it runs.** Since November 2026 the site runs on a server of our own,
`apps-01`: one Node process in Docker serves the pages and the functions,
with Postgres on the same server and the pictures in a private bucket. It was
built for Netlify and the code still sits under `netlify/`, but the domain no
longer points at Netlify. DNS is at Cloudflare. It is built and deployed by hand; see
*Updating the server's copy* below. When something is wrong, see
[`docs/RUNBOOK.md`](docs/RUNBOOK.md).

Six sections:

| Section | What it is |
|---|---|
| **The Library** (`/library/`) | The books Shin and Joel own between them — whose each one is, which shelf it sits on, whether anyone has read it. An ISBN or a title is enough to add one: the rest comes from Open Library and Google Books. Shared with joelmharvey.com. |
| **The Balcony** (`/plants/`) | Plant inventory with per-species care schedules — watering that shifts with the Tokyo season and the live forecast, plus pruning and repotting windows. Synced between devices. |
| **Tokyo Today** (`/tokyo/`) | Current conditions, a 24-hour temperature chart and a seven-day outlook, read as *balcony* weather, alongside headlines in the language you are reading in. |
| **Croissant Hunt** (`/croissants/`) | A six-criterion tasting log for Tokyo pain au chocolat that produces a leaderboard. Nothing is pre-rated. |
| **Forza Italiano!** (`/forza/`) | A1 and A2 Italian grammar drills against the clock — articles, past tenses, futuro, condizionale. Self-contained in one page. |
| **¡Vamos, Español!** (`/vamos/`) | Shin's own DELE C1/C2 notebooks, 3,463 cards across 16 units: multiple choice against the clock, typed answers, and a writing pad that completes his Spanish as he types. |
| **Road to Hanumanasana** (`/yoga/`) | Shin's front-splits practice: four sessions of pictured poses, five stages with tests, and a day-by-day tracker whose ticks stay in the browser. Self-contained in one page, in English. |
| **Research Library** (`/research/`) | A blank instance of the Research Hub shell from joelmharvey.com — every screen, no content. |

Everything is in **English, 日本語 and Español**, switchable from the header.

---

## Running it locally

No build step. Any static server works for the pages:

```bash
npm run serve          # http://127.0.0.1:8888
```

The three API routes (`/api/weather`, `/api/news`, `/api/store`) are Netlify
Functions, so to exercise those you need the Netlify CLI:

```bash
npm install
npx netlify dev
```

Or run the whole thing, functions included, with no Netlify at all:
`npm start` (see *Running without Netlify* below).

Without a backend the site still works: the weather and news panels show an
honest "could not reach" state, and the plant inventory falls back to
device-only storage.

## Deploying to Netlify

This is how the site ran until November 2026. It is kept because the
repository still deploys to Netlify unchanged, and because the variables and
routes below are the same on the server. The live site is the one described
under *Running without Netlify*.

1. **Connect this repository.** Leave **Base directory**, **Build command**,
   **Publish directory** and **Functions directory** empty in the Netlify UI —
   `netlify.toml` supplies all of them (publish `.`, functions in
   `netlify/functions`, `npm install --omit=dev`). Values typed into the UI
   override the file, which gets confusing later.
2. **Set the environment variables** below.
3. **Point the domain.** In Netlify, add `shinyashimada.com` as a custom domain,
   then at your registrar either delegate to Netlify DNS (change the
   nameservers) or, if you keep DNS where it is, add Netlify's `ALIAS`/`ANAME`
   for the apex and a `CNAME` for `www`. Netlify issues the certificate once
   the record resolves.

### Environment variables

| Variable | Needed for | Notes |
|---|---|---|
| `DATABASE_URL` | Plant + tasting sync | Postgres connection string. A free Neon or Supabase database is plenty. The table is created on first use. |
| `SITE_PASSCODE` | Protecting the data | A shared passphrase. Required for **all writes**, for **reading** anything except croissant tastings (so the plant inventory and the library are private while the croissant leaderboard is public), and for the book lookups. Leave it unset and the store is wide open; set it before putting anything real in. Ten different wrong passcodes from one address within 15 minutes lock that address out until the window ends (`netlify/lib/passcode.mjs`). |
| `TRELLO_KEY`, `TRELLO_TOKEN` | Trello sync (optional) | Turns overdue balcony jobs into Trello cards. See below. |
| `CAMERA_STREAM_URL`, `CAMERA_LABEL`, `CAMERA_MODE` | Live balcony camera (optional) | The relay's public URL. Served only to passcode holders — see `homelab/`. |
| `ALLOWED_ORIGINS` | Sharing the library (optional) | Comma-separated origins allowed to call the API cross-origin. Defaults to joelmharvey.com and this site; setting it replaces that list entirely. |

Neither is required for the site to deploy. Without `DATABASE_URL` the store
returns `503 no-database` and the plant page quietly runs device-only.

### The API routes

- `GET /api/weather` — Open-Meteo forecast for Tokyo plus derived balcony
  advisories (frost, heat, wind, heavy rain, UV, dry spell). No API key. Cached
  10 minutes in the function and at the CDN edge.
- `GET /api/news?lang=en|ja|es` — public RSS from NHK World, The Japan Times,
  Kyodo (en); NHK and Asahi (ja); NHK World (es). Feeds are fetched in
  parallel, deduped by URL and normalised title, and a dead feed is skipped
  rather than failing the request. Spanish falls back to the English wire and
  says so in the UI. joelmharvey.com's `/tokyo/` reads this endpoint too — one
  feed list, so a language asked for is the language returned on both sites.
- `GET|POST /api/store` — the synced collections (`plants`, `tastings`,
  `books`). See `schema.sql`.
- `GET /api/vocab` — Shin's Spanish vocabulary. `?counts=1` for the unit menu,
  `?deck=1&topic=…` for ready-made quiz questions (the distractor picking
  happens in SQL, where the whole unit is visible at once), `?suggest=1` for
  the writing pad's autocomplete index. Passcode-gated; read-only, imports go
  in through `scripts/import-vocab.mjs`.
- `POST /api/vocab-review` — marks one sentence Shin wrote against one of his
  words, with Claude. Costs money on every call, so it needs a passcode even
  when nothing else does, and is capped per hour and per day.
- `GET /api/books?isbn=…` or `?q=…` — book metadata. Asks Open Library and
  Google Books at once and folds the two answers into one record, so a title
  one knows the cover for and the other knows the blurb for comes back
  complete. No API key; passcode-gated so it is not left as an open lookup
  proxy. Cached an hour.

`/api/store`, `/api/books` and `/api/news` answer cross-origin requests from an
allowlist (`netlify/lib/cors.mjs`): the first two are how joelmharvey.com shows
the same library, the third is how its Tokyo page gets headlines in the
language it asked for. An allowlist rather than `*`, because the first two take
a passcode header and one policy in one file is easier to keep honest than
two.

## Running without Netlify

This is how the live site runs. The same repository runs as one Node process
on a server of our own (`apps-01`, behind its shared Caddy). Netlify deploys
are unchanged:
`netlify.toml` is as it was, and Netlify's build and functions take no
notice of `server/`, `Dockerfile` or `.dockerignore`.

`server/server.mjs` does what Netlify does for this site:

- **The pages**, from the repository root, the way Netlify serves its
  publish directory: `index.html` for a directory (with the 301 that adds
  the trailing slash), `/404` finding `404.html`, the 404 page with a 404
  for a miss, `Cache-Control: public, max-age=0, must-revalidate` with an
  ETag so an unchanged file is a cheap 304, and nothing under `node_modules`,
  no dotfiles, no `netlify.toml`.
- **`netlify.toml`'s `[[redirects]]` and `[[headers]]`**, read from the file
  itself at start-up (`server/netlify-config.mjs`), so `/api/*` reaches the
  functions through the same rule it does on Netlify and the security headers
  are the same ones. A `_redirects` or `_headers` file would be read too
  (there are none).
- **Every function** at `/.netlify/functions/<name>[/…]` and, through that
  rule, `/api/<name>[/…]`, called with a standard `Request` and a `context`
  whose `ip` is the visitor's address. The scheduled one has no URL, as on
  Netlify (403).
- **The daily Trello sync** on its own schedule, `0 21 * * *` UTC, read from
  the function's `export const config` (below).
- **`GET /api/health/live`**: 200 without touching the database. The
  container's health check.
- **`GET /api/health`**: the address the watches call. 200
  `{"status":"ok","db":"up"}` once the database answers a `SELECT 1` (the
  check `/api/store?health=1` makes), 503 `{"status":"degraded","db":"down"}`
  when it does not within three seconds or `DATABASE_URL` is not set. Open,
  never cached, nothing else in the answer.

TLS, compression and the domain are Caddy's. The visitor's address is the
last `X-Forwarded-For` entry, which Caddy writes itself (it replaces whatever
the client sent); a client's own `x-nf-client-connection-ip` is overwritten.

### Running it

```bash
npm ci
npm start                                  # http://127.0.0.1:8000
node --env-file=.env server/server.mjs     # with the variables below

docker build -t shinyashimada-app .
docker run --rm -p 8000:8000 --env-file .env shinyashimada-app
```

The image is `node:22.23.4-bookworm-slim`, runs as the `node` user,
installs with `npm ci --omit=dev`, exposes 8000 and checks itself on
`/api/health/live`.

### Environment

Names only; the values live in the server's env file, never here.

| Variable | Required? | For |
|---|---|---|
| `DATABASE_URL` | yes, for anything that remembers | the store, the library, the vocabulary, the Trello settings. On `apps-01`: `postgres://…@postgres:5432/shinyashimada`. A database on this machine or its Docker network is reached without TLS; any other is reached with TLS and its certificate is checked (`netlify/lib/db-ssl.mjs`). Without it the site runs device-only, as on Netlify |
| `SITE_PASSCODE` | yes, before real data | as on Netlify (above) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | yes, to replace Netlify Blobs | the private bucket (below). `S3_ENDPOINT=https://nbg1.your-objectstorage.com`, `S3_REGION=nbg1` |
| `S3_FORCE_PATH_STYLE` | no | `true` for `https://endpoint/bucket/key`; virtual-host style otherwise |
| `ANTHROPIC_API_KEY` | for `/api/vocab-review` | plus the optional `ANTHROPIC_WORKSPACE_ID`, `VOCAB_REVIEW_MODEL`, `VOCAB_REVIEW_PER_HOUR`, `VOCAB_REVIEW_PER_DAY` |
| `TRELLO_KEY`, `TRELLO_TOKEN` | for the Trello sync | |
| `CAMERA_STREAM_URL`, `CAMERA_LABEL`, `CAMERA_MODE` | for the camera | |
| `ALLOWED_ORIGINS` | no | as on Netlify |
| `PORT`, `HOST` | no | default `8000`, `0.0.0.0` |
| `SITE_URL` | no | default `https://shinyashimada.com` |
| `TRUST_PROXY` | no | `false` to ignore `X-Forwarded-*` when nothing is in front |
| `SCHEDULED_FUNCTIONS` | no | `off` in any second copy of the app (below) |
| `HEARTBEAT_URL`, `HEARTBEAT_TOKEN` | no | the check-in to Mission Control after the daily sync (below). Either one unset or empty: no check-in |
| `SENTRY_DSN` | no | the DSN Joel gives for GlitchTip. Set, server errors are sent there with personal data removed (`server/error-report.mjs`). Unset, nothing is sent and errors stay in the container's log |
| `VOCAB_IMAGE_DIR` | no | where pictures go when no bucket is set; the image sets `/app/.vocab-images` |

### The database

Two sets of tables, both in one database: `store_records` (plants, tastings,
books, the Trello settings; created by the functions on first use,
`schema.sql`) and `vocab_topics` / `vocab_entries` (`schema-vocab.sql`,
applied by `scripts/migrate-vocab.mjs`). Nothing in them is Netlify's, so the
move is a `pg_dump` and a restore.

### Netlify Blobs, and the bucket that replaces them

Three stores, all reached through `netlify/lib/blob-store.mjs`, which opens
the S3 bucket when `S3_BUCKET` and `S3_ENDPOINT` are set and Netlify Blobs
otherwise:

| Store | Holds | Used by |
|---|---|---|
| `vocab-images` | the vocabulary cards' pictures, keyed by a hash of their bytes | `/api/vocab-image` (`netlify/lib/images.mjs`) |
| `passcode-failures` | wrong-passcode fingerprints per address per 15 minutes | every gated function (`netlify/lib/passcode.mjs`) |
| `vocab-usage` | hourly and daily review counts | `/api/vocab-review` (`netlify/lib/rate-limit.mjs`) |

In the bucket each store is a prefix (`vocab-images/<key>`); a blob's
metadata travels as `x-amz-meta-blob-metadata`. The client is
`netlify/lib/s3-blobs.mjs`: AWS Signature V4 on `node:crypto`, no SDK. With no
bucket set the pictures go to `VOCAB_IMAGE_DIR` and the counters to memory,
which is what the code already did outside Netlify.

Only the pictures need copying. The counters cover a window of a day at most:

```bash
NETLIFY_SITE_ID=… NETLIFY_AUTH_TOKEN=… S3_ENDPOINT=… S3_REGION=nbg1 \
S3_BUCKET=… S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… \
  node scripts/copy-blobs-to-s3.mjs --dry-run      # then without --dry-run
```

It skips keys already in the bucket, so it can be run again after the
switch to catch a picture uploaded in between, and prints keys and counts,
never the token. `--all` copies the counters too.

### The schedule

`balcony-trello-sync` declares `export const config = { schedule: '0 21 * * *' }`.
The server reads that at start-up and runs the function in-process at 21:00
UTC (06:00 in Tokyo) with a small cron of its own (`server/cron.mjs`, no
dependency). Chosen over a host cron job calling an endpoint because there is
nothing else to set up or keep in step: no crontab on the host, no bearer
secret, no URL that has to exist only for the cron, and the schedule stays
in the one place Netlify reads it from.

Two guards. Only one container should run it, so a second copy of the app
(there is none) gets `SCHEDULED_FUNCTIONS=off`; and a run that is still
going when the next one is due is skipped. The sync is idempotent anyway
(a job with an open card is never posted twice). A run due while the
container is restarting is missed, not caught up, as on Netlify; the panel's
*Sync now* covers that day.

After a run that worked (the function answered 2xx) the server checks in to
Mission Control: one GET to
`{HEARTBEAT_URL}/{HEARTBEAT_TOKEN}/shinyashimada-balcony-trello-sync?project=shinyashimada&expected=86400&grace=7200`
(`server/heartbeat.mjs`). `HEARTBEAT_URL` is `https://ops.joelmharvey.com/api/heartbeat`;
both values go in `/etc/shinyashimada/app.env`, and the container is made again to
read them. A run that throws or answers anything else does not check in. The
check-in waits ten seconds at most and a failure is one `[heartbeat]` log
line, without the token; it never fails the sync. A run that is skipped
(Trello not set, sync switched off) answers 200, so it checks in too.

### Updating the server's copy

A merge to `main` changes nothing on the server. This repository has no
deploy workflow, so nothing builds or deploys by itself: the site is deployed by
hand, on purpose (decided 21 November 2026). After a merge:

There is one more way, once it is switched on: Mission Control's Deploys page can deploy, hold and roll back (`.github/workflows/deploy.yml`, which has no push trigger, so a merge still deploys nothing). It needs the server's deploy key for this repo, the repository variable `DEPLOY_TO_APPS01` set to `true`, and the server's compose file taking its tag from `APP_REF` (projects repo, `infra/apps/_own/README.md`). After that move, step 4 below sets `APP_REF=<tag>` in `/srv/shinyashimada/.env` instead of editing the image line.

1. **Check the tests passed.** Every push to `main` runs `npm test` and
   `npm run test:browser` on GitHub (`.github/workflows/test.yml`); deploy
   only a commit whose run is green:

   ```bash
   gh run list --repo JoelMHarvey/shinyashimada.com --branch main --limit 1
   ```

   `npm test` also passes on your own machine, whatever its timezone.
2. **Know what is on the server.** The site runs on `apps-01` as the
   container `shinyashimada-app-1`, from a compose file at
   `/srv/shinyashimada/docker-compose.yml`. That folder holds only the
   compose file: it is not a git checkout, so there is nothing to pull
   there. The compose file names the image outright, on one line (line 5 on
   23 November 2026), and reads the settings from one file:

   ```yaml
   image: shinyashimada-app:<first 12 characters of the commit>
   env_file: [/etc/shinyashimada/app.env]
   ```

   The image is built on the server, from a checkout on your own Mac, sent
   over SSH. The steps below write `<server>` for the address you use to
   reach `apps-01` over SSH (user and host); it is not written here.
3. **On the Mac, build the image on the server.** In a checkout of this
   repository:

   ```bash
   git fetch origin
   TAG=$(git rev-parse origin/main | cut -c1-12)
   echo $TAG                     # the commit about to go live
   git archive origin/main | DOCKER_HOST=ssh://<server> docker build -t shinyashimada-app:$TAG -
   ```

   `git archive` sends exactly what is committed on `origin/main`, whatever
   branch or unsaved work the checkout has. The image is the whole site,
   pages included, so every change needs a build, a content-only one too.
   The image that is running keeps its own tag, so it stays on the server as
   the way back.
4. **On `apps-01`, point the compose file at the new image.** Keep a copy of
   the file as it was, change the one image line, and read it back. Type the
   tag from step 3 in place of `<tag>`:

   ```bash
   cd /srv/shinyashimada
   grep -n 'image:' docker-compose.yml          # the tag running now
   sudo cp docker-compose.yml docker-compose.yml.bak
   sudo sed -i 's|image: shinyashimada-app:.*|image: shinyashimada-app:<tag>|' docker-compose.yml
   grep -n 'image:' docker-compose.yml          # the new tag
   ```

5. **Start the new one in place of the old.** Still in `/srv/shinyashimada`:

   ```bash
   sudo docker compose up -d --wait
   ```

   `--wait` returns once the container's own health check passes, and fails
   if it does not. The site is away for the few seconds in between.
6. **Check it.**

   ```bash
   curl -sS https://shinyashimada.com/api/health/live          # {"ok":true}
   curl -sS https://shinyashimada.com/api/health               # {"status":"ok","db":"up"}
   curl -sS 'https://shinyashimada.com/api/store?health=1'     # "database": true
   curl -sS -o /dev/null -w '%{http_code}\n' https://shinyashimada.com/api/trello   # 401 without the passcode
   sudo docker logs --tail 20 shinyashimada-app-1              # the [cron] line with the next run
   ```

   Then open the balcony with the passcode. `/api/store?health=1` says
   `"ok": true` even with the database down, so read `database`.
7. **If it is wrong, go back.** In `/srv/shinyashimada`, put the old image
   line back and start it again. The old image is still on the server, so
   this needs no build:

   ```bash
   sudo cp docker-compose.yml.bak docker-compose.yml
   grep -n 'image:' docker-compose.yml          # the tag from before
   sudo docker compose up -d --wait
   ```

   `docs/RUNBOOK.md` has the rest.
8. **Write it down.** Change "Last deploy" below, and the same lines in
   `docs/RUNBOOK.md`.

**Last deploy:** 8 December 2026, `main` at `84f000c`, by Joel. Seen from
outside afterwards: every section 200, `/api/health/live` 200,
`/api/health` reporting `"db":"up"`, `/api/store?health=1` reporting
`"database": true`, and `/api/trello` 401 without a key. The image that ran before it
and `/srv/shinyashimada/docker-compose.yml.bak` (the compose file that names
it) were left on the server as the way back; `grep -n 'image:'
docker-compose.yml.bak` there shows its tag.

A change to a setting needs no build: edit `/etc/shinyashimada/app.env`,
make the container again so it reads the file
(`sudo docker compose up -d --wait --force-recreate` in `/srv/shinyashimada`;
a plain `docker restart` does not read it), and run
`sudo systemctl start db-backup-settings` so the nightly settings backup has
the new value.

A change to `docs/` or this README needs no deploy at all. Note that the
server serves the repository root, so once the image is next built these
files are readable at the site's address, as they already are on GitHub.
Nothing in them is secret, and nothing secret should be added.

### Moving: the checklist

Done in this order, in November 2026: Caddy's certificate for the domain
dates from 7 November, and the site answers from `apps-01`. The steps are kept as
the record of what was done and as the way to do it again. Step 9's last
part is the one thing not confirmed: whether the Netlify site and the Neon
database have since been deleted.

1. **The bucket.** Create a private bucket in Hetzner Object Storage, `nbg1`,
   and an access key for it only.
2. **The database.** Create `shinyashimada` on `apps-01`'s Postgres 17.
   `pg_dump --no-owner --no-acl` from Neon (Singapore), restore it, then
   compare row counts of `store_records`, `vocab_topics` and `vocab_entries`.
   Shin's writes during the copy would be lost, so do it when he is not using
   the site, or put the site in read-only by unsetting `DATABASE_URL` on
   Netlify for the minutes it takes and redeploying (a function sees an env
   change only after a deploy; the pages then run device-only and sync when
   they next can).
3. **The env file** on the server: everything in the table above, from
   Netlify (`netlify env:list --context production --plain`; values marked
   secret come back empty, fetch those from their source). `DATABASE_URL`
   becomes the server's own.
4. **The pictures:** `scripts/copy-blobs-to-s3.mjs` (above).
5. **The app** on `apps-01`: build the image from this repo, start it on the
   `edge` and `data` networks, and check `/api/health/live`,
   `/api/store?health=1` (`"database": true`) and a page through
   `curl --resolve shinyashimada.com:443:<the address of apps-01>`.
6. **Caddy.** `shinyashimada.com` to the app on port 8000, and
   `www.shinyashimada.com` as a 301 to the apex (what Netlify does today).
   Netlify also sends `Strict-Transport-Security: max-age=31536000`; add it in
   the site block to keep it.
7. **DNS.** Done: the zone is now at **Cloudflare** and both names point
   at `apps-01` directly, with Cloudflare's proxy off (checked 21 November
   2026 with `dig`). The domain is still registered at GoDaddy. Keep the
   proxy off unless Caddy is given `trusted_proxies` first (see *What does
   not work the same way*). What follows is how it stood before the move
   (checked 7 November 2026 with `dig`):
   - nameservers `dns1`–`dns4.p09.nsone.net`: **Netlify DNS** (the SOA names
     `domains+netlify.netlify.com`); the domain is registered at **GoDaddy**.
   - `shinyashimada.com` A `13.215.239.219`, `52.74.6.109` (Netlify's load
     balancer; TTL 120)
   - `www.shinyashimada.com` A, the same two (TTL 112); it 301s to the apex
   - no MX, TXT or CAA records.

   The zone lives in Netlify, so leaving Netlify means moving the zone as well
   as the records: recreate it at the new DNS host with an apex A record
   and a `www` A record for the address of `apps-01` (or a CNAME to the
   apex), then
   change the nameservers at GoDaddy. The records' TTLs are already two
   minutes, but a nameserver change rides on the `.com` delegation's TTL (up
   to two days), so for that long some visitors still reach Netlify: keep it
   serving. Check that the new host serves the zone
   (`dig @<new ns> shinyashimada.com`) before switching. Caddy gets its
   certificate once the A records point at `apps-01`.
8. **Stop Netlify's Trello sync** the moment the server's database is the
   live one: unset `TRELLO_KEY` and `TRELLO_TOKEN` on Netlify and redeploy
   (its function then logs "skipped"). Otherwise both run at 21:00 UTC, and Netlify's reads
   the frozen Neon copy: two syncs racing on one Trello list post duplicate
   cards, and the stale one re-posts jobs already done.
9. **After.** Run the picture copy again; check the balcony, the library,
   a vocabulary deck, a picture and, the next morning, the Trello sync in
   the container's log (`[cron] balcony-trello-sync ran: 200`). Keep the
   Netlify site and Neon database for two weeks as the way back (until the
   delegation has moved everyone, Netlify's copy also takes writes into Neon:
   check `store_records` there for anything newer than the switch), then
   delete the site.

### What does not work the same way

- **No CDN.** Netlify caches `/api/weather` and `/api/news` at its edge
  (`s-maxage`); here the functions' own ten-minute memo does that job, per
  process. Pages are served from Nuremberg rather than Netlify's Singapore
  edge, a longer round trip from Tokyo.
- **The visitor's address is only as good as the proxy chain.** It is the
  address Caddy saw. If Cloudflare's proxy (or any other) ever sits in front
  of Caddy, that is Cloudflare's address, every visitor shares one passcode
  allowance, and one guesser locks everyone out. Caddy would then need
  `trusted_proxies` so the real address comes through.
- **`/api/health/live`** and **`/api/health`** exist only here; on Netlify each is a 404.
- **Files only Netlify publishes:** the image leaves out `tests/`, so
  `/tests/…` is a 404 here and a 200 there. Nothing links to it.
- **Netlify publishes the new files.** `server/` and `Dockerfile` are
  served as static files on the Netlify site, as the functions' source
  already is. Nothing in them is secret.

## The shared library

One shelf, two front doors. The records live in the `books` collection of this
site's Postgres; `/library/` here and `/library/` on joelmharvey.com are two
views of the same rows, and either can add, edit or delete.

**Getting the inventory in.** `data/library-seed.json` holds 319 books
catalogued from photographs of the shelves — title, author, category, shelf,
and how confident the reading was. When the library is empty the page offers to
import it; importing twice is harmless, because rows already on the shelf by
title and author are skipped.

Nothing else was in that source, so nothing else is claimed: no publisher,
year, page count, ISBN or cover was invented to fill the columns out.

**Filling the gaps.** *Fill in the gaps* asks the catalogues about every book
missing a publisher, year, cover or blurb, one at a time with a progress bar
you can stop. Two rules keep it honest:

- It only ever writes into **blank** fields. Anything already recorded — and
  everything that is ours to say: notes, rating, whose it is, status, shelf —
  is never overwritten.
- Without an ISBN a lookup is only a guess at a title, and some rows are
  misreadings from the shelf photos ("Hedro", "Stella Artois"). A title-only
  answer is dropped unless it recognisably matches the book that was asked
  about, so a bad row stays blank rather than acquiring a confident wrong
  identity.

**Needs checking.** The 57 rows the shelf-photo pass was less than certain
about are marked, counted and filterable, so they can be confirmed by eye
rather than quietly trusted.

**Reading status.** A book is *to read*, *reading*, *read* or *lent out*, and
the four are set from the book's own panel in one click rather than through the
editor — on a shelf this size, marking something read is the thing you do most
often, and it was four steps and a round trip through a form. Choosing *lent
out* dates the loan and asks who has it; the name is optional and can follow
later. Bringing a book back takes the borrower and the date with it, because a
stale answer to *who has this?* is worse than no answer. Magazines keep their
chip and sit out of it, for the same reason they sit out of the status tiles.

**The magazines.** `data/magazines-seed.json` holds the National Geographic run
— issue date, cover lines, and how confident the reading was — catalogued from
photographs of the shelves. *Add the magazines* imports it once the books are in,
and stays put afterwards: the shelves are being read a photograph at a time, so
the seed grows and a top-up has to stay reachable. Importing twice is harmless,
because an issue already on the shelf is skipped by its date rather than its
title, which every issue shares.

Some issues carry a date and nothing else. Those came from a photograph too
small to read the cover lines from; the date is legible, the rest was not, and
none of it was guessed. They are marked for checking, so *Needs checking* is
also the list of issues still waiting for a closer photograph.

Back issues have no cover art anywhere — no catalogue carries periodicals — so
each one gets a placeholder built from what the shelf photo does show: the
yellow border, the month, the year in large type, and the lead story off the
spine. That last part is the point. A placeholder showing only the title and
the border is the same picture a hundred times over, which is exactly how the
first version looked.

**Why an issue is never looked up.** No catalogue carries back issues, and
every issue is titled *National Geographic*, so a title lookup matches whatever
else shares that name — a Nat Geo Kids reader, in practice — and writes its
cover, author and ISBN onto the record. The title guard that protects the books
cannot help here: the wrong book's title *starts with* the right one, so it
passes. Magazines are therefore excluded from both the bulk fill and the
per-book lookup, on both sites. *Repair the magazines* appears when an issue is
found carrying fields only a catalogue could have supplied, and puts back what
the shelf photo said.

They live in the same `books` collection so that one search covers both, and
sit out of everything that is a book idea: reading status (they get their own
stat tile instead of being filed as "to read"), the description gap, and the
catalogue lookups — no ISBN, and neither Open Library nor Google Books carries
back issues. The cover lines are stored as subjects, which is what makes *which
issue had the Kamchatka piece?* a question the search can answer. A *Kind*
filter separates the two when you want them apart.

Pairing a date to its cover lines is the part that can go wrong: the spines
lean, so at a glance the lines look like they belong to the next issue along.
They do not — both are printed on the same spine face. Where a pairing could be
checked against the issue it is known to be (January 2000 the Millennium issue,
April 2002 *Afghan Girl*, September 2005 the Africa issue, April 2007 *Global
Fisheries*, January 2011 *Population 7 Billion*) it matched. Issues whose spines
could not be read carry the date alone and are marked for checking.

**Descriptions.** A blurb comes from the catalogues like any other field —
Google Books usually has one where Open Library does not — and shows as three
clamped lines on the card and in full in the detail view. The catalogues do not
cover everything, so *No description* is a filter with a live count, next to
*Needs checking*: what *Fill in the gaps* could not answer is a visible,
finishable list rather than something you find one book at a time. Both
buttons disappear when their count reaches zero. Nothing writes a synopsis
that no catalogue supplied.

**Covers** come from the catalogues as URLs, which cost nothing to store. A
photo taken instead is downscaled and compressed until the record fits the
store's 64 KB budget, exactly as the balcony does for plants.

## Trello sync (optional)

Overdue balcony jobs become cards on a Trello list, and a card ticked off in
Trello is logged back onto the plant. Both halves matter: without the second,
Shin ticks a card, the site still thinks the plant is thirsty, and the card
comes straight back tomorrow.

A task is matched to its card by a hidden marker in the card description
(`[balcony:<plantId>:<taskType>]`), so a daily run never reposts a job that
already has an open card — one card per job, however late it gets.

**Setup**

1. On Trello's Power-Up admin page, create a Power-Up and generate an **API
   key**; from the same page, generate a **token** for your account.
2. The token needs **read and write** scope — cards are created, and completed
   ones are archived. Set an expiry you are comfortable with; when it lapses,
   the panel says so rather than failing silently.
3. Put both in the server's settings (`/etc/shinyashimada/app.env`) as `TRELLO_KEY`
   and `TRELLO_TOKEN`, then make the container again so it reads them. (On
   Netlify: set them there and **redeploy**; environment changes do not reach
   functions already running.) Do not set them in both places: two syncs on
   one Trello list post duplicate cards.
4. On the site: Balcony → Data → *Trello sync…*, pick the board and list, choose
   the card language, and switch on the morning sync.

**`SITE_PASSCODE` is mandatory here.** `/api/trello` refuses to run without it
and returns 503, even though the rest of the site works happily without one. A
Trello token can see every board the account has, so leaving that endpoint open
would expose far more than this site's own data.

The scheduled function runs at 21:00 UTC — 06:00 in Tokyo, so the cards are
waiting before anyone goes out to the balcony. It does nothing at all until the
sync is switched on and a list chosen, and it is idempotent, so a repeated run
costs nothing.

## Live balcony camera (optional)

A Tapo camera on the home network can appear at the top of the balcony page.
It needs a small always-on relay at home, because a camera's LAN address is
unreachable from the internet and browsers do not play RTSP — two separate
blockers, and fixing one does not fix the other. `homelab/` has the compose
file and the full setup.

The site side is one environment variable, `CAMERA_STREAM_URL`, handed out
only to callers holding the passcode. `/api/camera` refuses to run at all
without `SITE_PASSCODE`, for the same reason `/api/trello` does: it returns a
route into a home network.

Two deliberate behaviours:

- **The stream does not start on its own.** It waits for a click, and stops
  when the tab is hidden. Auto-playing a live feed spends mobile data and
  holds the home tunnel open for someone who opened the page to check
  watering.
- **The card hides itself entirely** when no camera is configured or the
  device is not unlocked, rather than showing an error box on every visit.

`homelab/README.md` is honest about the limit: gating the URL narrows who
learns it, but anyone who does learn it can open the stream directly. That is
a reasonable trade for a fixed shot of some pots and would not be for a camera
indoors.

## Editing the content

The three data files are meant to be edited directly — no code changes needed:

- `data/species.json` — 43 balcony plants with trilingual names, seasonal
  watering intervals, pruning/repotting months and a care tip.
- `data/plants-seed.json` — the plants themselves, from the inventory
  spreadsheet. *Add the inventory*, on the empty balcony or in the data menu,
  imports it. Unlike the JSON import beside it, which replaces everything, this
  one only adds: a plant already on the balcony keeps its watering history,
  photo and notes, so running it twice is harmless.
- `data/croissants.json` — the six judging criteria (with weights) and the
  bakery shortlist.

**Matching a plant to a species.** A plant inherits its whole schedule from
`data/species.json`, so the match has to be right rather than plausible. One is
made only where the inventory's own botanical name matches a species outright —
nineteen of the twenty-five do. The other six are the ones the inventory itself
was unsure about: two conifers it would not name, an aroid recorded as
"Epipremnum aureum *or* Philodendron sp.", and three it marked low-confidence.
They fall back to the generic seven-day watering reminder and get no feeding,
pruning or repotting dates, which is the honest outcome: a guessed species
produces a confident schedule for the wrong plant, and a watering date you
believe is worse than none.

The nine species the inventory needed and the file lacked were added with it —
dragon tree, corn plant, pitcher plant, bird of paradise, weeping fig, pygmy
date palm, heartleaf philodendron, passion flower and a generic citrus. Their
care figures are ordinary horticultural guidance for a Tokyo balcony, the same
basis as the original thirty-four, not measurements from these particular
plants; every one of them can be overridden per plant. The pitcher plant is
deliberately set to never prompt for feeding: fertiliser in the pot kills a
carnivorous plant, so no reminder is the correct reminder.

## How the syncing works

Each record carries `{ id, updatedAt, deleted }`. The browser keeps the whole
collection in `localStorage` and renders from that, so the balcony works with
no signal; edits are pushed to Postgres when possible and merged back
last-write-wins on `updatedAt`. Deletions are tombstones so they propagate
instead of resurrecting. The Balcony page can export and re-import the whole
collection as JSON for backups.

Whether a write needs a passcode is the **server's** decision, not the
client's: with `SITE_PASSCODE` unset the store accepts anonymous writes and
the browser sends them. The client only stops trying once the server has
actually answered `401`, and it tries again as soon as a passcode is entered,
so nothing queued is ever lost. `tests/browser-sync.mjs` covers both setups.

## Tests

```bash
npm test              # pure logic: the markup helper (dom.js), care scheduling, Spanish autocomplete, RSS parsing, Trello sync, camera, book metadata + CORS, the self-hosting server, the heartbeat check-in
npm run serve &       # browser tests need the site served
npm run test:browser  # page smoke, mobile overflow, sync behaviour, and the app flows
```

`npm test` needs nothing but Node. The browser suite needs Playwright
(`npm install`) and a server on port 8899 — start one with
`npx http-server -p 8899 -c-1 .`.

`tests/lockfile.test.mjs` guards the lockfile itself. It exists because a
Playwright symlink into `node_modules`, added locally so the browser tests
could resolve it, was swept up by `npm install` and recorded as a linked
package pointing at an absolute path on that machine. It installed cleanly
there — the path existed — and broke the deploy where it did not. If you ever
link a package into `node_modules` by hand, regenerate the lockfile with
`npm install --package-lock-only` from a clean `node_modules`, and let that
test tell you whether it is safe to commit.

## Things worth knowing

- **The book catalogues were never reachable from the machine this was built
  on.** Open Library is blocked by that sandbox's egress proxy and Google Books
  was over its daily quota there, so `/api/books` has only ever been exercised
  against recorded responses and stubs. The parsing, the merge, the passcode
  gate, the CORS allowlist and every UI path are covered by tests; the live
  round trip to the two catalogues is the one thing that wants checking on the
  deployed site.

- **The bakery shortlist is a starting point, not a verified guide.** It lists
  real Tokyo bakeries known for viennoiserie, but opening days change and not
  every one of them has pain au chocolat on the counter every day. Check before
  travelling, and edit `data/croissants.json` freely. No scores are pre-filled:
  a shop stays "to try" until somebody actually tastes it.
- **Watering intervals are a guide, not a rule.** They shift with the Tokyo
  season and shorten in a heatwave or a dry spell, but a finger in the soil
  beats the schedule. Any plant can override the interval.
- **The news feeds are public RSS.** Publishers change feed URLs occasionally;
  if a source goes quiet, the others carry the page and the URL is one line to
  fix in `netlify/functions/news.mjs`.

## Layout

```
shinyashimada.com/
├── index.html, 404.html
├── plants/ library/ tokyo/ croissants/ forza/ vamos/ research/
├── assets/
│   ├── css/    site.css (design system) + one file per page
│   └── js/     dom · i18n · shell · store · care · charts · weather · es-autocomplete + page scripts
├── data/       species.json · croissants.json · library-seed.json · magazines-seed.json · plants-seed.json · es-common.json
├── netlify/functions/   weather.mjs · news.mjs · store.mjs · books.mjs · …
├── netlify/lib/         db · records · http · books · cors · trello · balcony · blob-store · s3-blobs
├── server/              the Node server for running without Netlify (+ Dockerfile)
├── docs/                RUNBOOK.md (down, restore, changing keys) · onenote-import.md
├── tests/
├── schema.sql
└── netlify.toml
```

**Markup goes through `assets/js/dom.js`.** Every page loads it first. A page
script builds markup with the `DOM.html` tagged template, which escapes every
value put into it unless that value is itself `DOM.html` (so templates nest),
and puts it on the page with `DOM.setHTML(el, …)`, the only place the site
assigns `innerHTML`. `setHTML` refuses a plain string: it logs an error and
shows the string as text. So text from a record, a feed or a form field cannot
become markup by someone forgetting to escape it. `DOM.raw()` marks a string
as markup already; it is used once, for the site's own dictionary strings
(`data-i18n-html`). To empty an element, set `textContent = ''`. `/forza/` is a
standalone page and still writes its own quiz data with `innerHTML`.

`assets/js/care.js` (watering and pruning schedules) and the ranking half of
`assets/js/es-autocomplete.js` are pure with no DOM dependency, which is why
they are the parts under unit test. The same holds for `netlify/lib/books.mjs`
and `netlify/lib/vocab-suggest.mjs`: all the catalogue parsing and all the
corpus counting live there, so both can be tested against fixtures with no
network and no database.

### The writing pad's autocomplete

`/vamos/` → **Escribir** → **Taller** is a page to write on, with the rest of
the word proposed in grey as it is typed. <kbd>Tab</kbd> takes the whole
suggestion, <kbd>space</kbd> takes one word of it, <kbd>↓</kbd><kbd>↑</kbd>
change it and <kbd>Esc</kbd> dismiss it.

Two sources, in that order of preference. His notebooks come from
`/api/vocab?suggest=1`, which counts word frequencies, bigrams and recurring
runs across all 3,463 definitions and hands back the answer rather than the
rows — the counting is far too much to repeat on a phone, and it only changes
when he imports a word, so one build is reused for ten minutes. General
Spanish comes from `data/es-common.json`, bundled with the site: the notebook
vocabulary is nearly all content words, so it can define *erudición* and has
never heard of *sin embargo*. Either half can fail and the box still works on
what the other one knows.

Two behaviours are worth knowing before changing them:

- **The space bar does not always complete.** `de` is a word and `descubrir`
  is a suggestion; a box that turns one into the other every time he types
  `de ` is unusable. A completion never overrides something that is already a
  Spanish word — those are Tab's job. The literal setting is one tap away
  under the box for anyone who wants it.
- **Only the free-writing boxes get it.** Rellenar and Definir ask him to
  produce a word from its definition. Completing that word would answer the
  question for him, which is the opposite of the exercise.

The ghost text is not drawn at the caret: a second copy of the text sits under
the real one with everything typed rendered transparent, so the only thing
showing through is the proposed ending. It lands in the right place because it
is the same string in the same box wrapping the same way — nothing measures a
caret. That is also why suggestions stop when the caret is not at the end of
the text.
