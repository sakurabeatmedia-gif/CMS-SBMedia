# CMS SB Media — REAL Migration to ForgeBase

**Date:** 2026-12-02 · **ForgeBase live:** https://forge.sbmedia.my.id
**Real panel:** https://panel-acak.sbmedia.my.id (still on Supabase — NOT switched)
**Supabase CMS project:** `lfitqurosymyilkzjnax` (cms-api) · **Nara project:** `omjfsrkzhmmfwxhrpvww`

> The user is right: the v1/v2 port tests only proved ForgeBase can hold CMS-shaped
> TEST data. This report is the REAL migration: real data exported, real panel
> adapted, and — stated plainly — what is still blocked and what still runs on
> Supabase. Nothing here is a mock.

---

## 1. Backup of real data — COMPLETE for public data, BEFORE the pause

**Location:** [~/workspace/cms-sbmedia/real-backup-2026-12-02/](sandbox://workspace/cms-sbmedia/real-backup-2026-12-02/) (~68 MB raw JSON, verbatim API responses)
**Detail:** [BACKUP-REPORT.md](sandbox://workspace/cms-sbmedia/real-backup-2026-12-02/BACKUP-REPORT.md)

The export ran 22:11–22:14 UTC / 05:11–05:14 WIB, **before the Supabase pause took
effect**. All 632 public requests returned HTTP 200, and a verification re-fetch of
all 6 top-level endpoints was byte-identical to the saved files. If the live
endpoints fail now, that is the pause landing after the export — not data loss.
Pausing does not delete data. The snapshot is safe on disk.

| Data | Count | Source |
|---|---|---|
| Novels | **149** (`novels.json` + `novels-page2.json`, matches API `total: 149`) | public `api` |
| Chapters | **6,634 — 6,551 with full text** (per-novel `novel-details/`, `novel-chapters/`) | public `api` |
| Reviews | **19,617** (detail files and `novel-reviews/` agree) | public `api` |
| Comments | **1,385** (`novel-comments/`, 149 novels) | public `api` |
| Public author profiles | **36** (`authors/`) | public `api` |
| Banners | **4** | public `api` |
| Events | **4** | public `api` |
| Settings | **1** (`bg_mobile`) | public `api` |
| Global chat messages | **1** (a test message from Karina Imuet — the chat is effectively empty) | public `api` |

CMS evidence: `cms-api/health` → 200; `GET /sites` and `GET /activity` without a
token → **401 "Token tidak ada. Silakan login dulu."** Sensitive-field scan of all
saved files (password/hash/token/secret/email keys): **zero hits**. Read-only
throughout: no writes, no deploys, no logins, no GitHub pushes.

Caveat (recorded honestly): two files were missed on the first parallel pass by a
script bug (last line of the ID list had no trailing newline: novel `3e42146e-…`
and author `yoga_pratama`); both were fetched in a follow-up pass, all HTTP 200 —
see `fetch-log.txt`. `GET /api/novels/:id/similar` and `GET /api/chapters?novel_id=…`
were skipped as redundant/derivable.

### 1.1 What is still missing — BLOCKED (needs Supabase resume + admin login)

| Missing | Why | What unblocks it |
|---|---|---|
| All 6 CMS tables (`cms_sites`, `cms_admins`, `cms_audit_log`, `cms_banners`, `cms_events`, `cms_sessions`) | RLS `USING (false)`; cms-api 401 without session | Google login as **dewikarina036@gmail.com** to https://panel-acak.sbmedia.my.id → `cms_…` session token |
| Nara admin views + per-user data (coins, missions, referrals, contracts, reading progress, notifications, drafts) | Owner/admin session required | Nara owner/admin session after resume |
| Content of **83 locked premium chapters** (5 premium novels) | Paywall-stripped for anonymous callers | Owner/admin session after resume |
| Draft/suspended novels | Invisible to anonymous callers; count unknown from public data | Owner/admin session after resume |
| Direct PostgREST / SQL dump | No anon/service_role key available (deliberately never recorded) | Owner dashboard access after resume |

---

## 2. ForgeBase target decision — fresh project `cms-sbmedia-live`

**Decision: create a NEW project `cms-sbmedia-live` for the real data. Do NOT clean
or reuse `cms-sbmedia`.**

Why: `cms-sbmedia` holds only TEST data (marked TEST) on tables built without
foreign keys — deleting a novel there leaves orphaned chapters (verified in v2).
Rebuilding its 17 tables with FKs from scratch in a new project is cleaner than
trying to retrofit the old ones, and it keeps the TEST project intact as a
reference. `cms-sbmedia-live` does **not exist yet** — see §4 for why.

---

## 3. Adapted real panel — READY, verified offline, NOT deployed

**Location:** [~/workspace/cms-sbmedia/forgebase-live/](sandbox://workspace/cms-sbmedia/forgebase-live/)
- `app.js` (191,846 bytes, 3,271 lines) · `index.html` · `style.css` · `assets/` (byte-identical copy of the real panel's assets)

Real files (`~/workspace/cms-sbmedia/app.js`, `index.html`, `style.css`) and
`forgebase-test/` were **not touched**. Nothing deployed, nothing pushed to GitHub,
no live data touched, no credential value written anywhere.

### What was adapted (adapter logic ported from `forgebase-test/app.js`)
- **API target:** `FB_BASE = https://forge.sbmedia.my.id`, `FB_REF = 'cms-sbmedia-live'`.
  All `realApi()` paths ported: REST CRUD on all 17 tables, `cms_stats` /
  `cms_contracted_authors` / `cms_finance` edge functions, banner columns including
  the 7 added by ALTER, author enrichment, bulk chapter pricing, uploads to the
  `covers` bucket.
- **Login:** Google OAuth replaced with ForgeBase admin login — email + password
  form, `POST /auth/admin/login`, JWT + refresh token stored as the session.
  No prefilled email in the live form.
- **Coin grant upgraded to atomic batch:** the test adapter did two separate REST
  calls (insert tx, then read + PATCH wallet — non-atomic). The live copy uses
  `POST /api/v1/:ref/batch` (verified live in v2): one transaction, insert
  `coin_transactions` + update/insert `coin_wallets`.
- **API key:** `FB_APIKEY = ''` — deliberately empty. The test project's key was NOT
  copied; the admin JWT authorizes requests until the key is filled in from the
  `cms-sbmedia-live` project settings.

### Bug found in the test adapter, fixed in the live copy
In `forgebase-test/app.js` the login button has **no click handler**: when the
Google-callback block was replaced by a stub, the line binding the button was
deleted with it, so clicking "Masuk" in the test copy does nothing (the v2 harness
never caught it — it sets `localStorage` directly). The live copy restores the
binding (`#btnForgeBaseLogin` → `startForgeBaseLogin`).

### The jsonb workaround (v2 §V2.4.1)
Live ForgeBase rejects string values into `jsonb` columns — raw strings and
JSON-encoded strings both return 400; only objects succeed (201). So settings
strings are stored as objects `{ name: "<string>" }` and the read path unwraps
single-key `{name: …}` objects back to strings. Marked with a full comment in
`app.js` (~line 324) naming the upstream fix needed in ForgeBase
`backend/src/util.ts`, `validateValue`, case `"jsonb"`: if `JSON.parse(value)`
yields a string, return the original string / re-stringify before sending to
Postgres. Once upstream is fixed the workaround can be deleted; rows already
stored as `{name: …}` will still read correctly thanks to the unwrap.

### Verification (no live login attempted)
- `node --check app.js` — **pass**.
- **Offline Node harness** (DOM stubs + fetch stub, START section cut like
  `v2-harness.cjs`) — **24/24 PASS**, including: all calls to
  `https://forge.sbmedia.my.id` + ref `cms-sbmedia-live`; no `apikey` header sent;
  Bearer JWT sent; settings string stored as `{name: …}` object; coin grant =
  exactly 1 batch call; banner create keeps all 7 extra columns; login POSTs to
  `/auth/admin/login` and stores the JWT session.
- **Local HTTP serve** (python3 http.server, stopped afterwards): `index.html` 200
  (7,943 B), `app.js` 200 (191,846 B), `style.css` 200 (17,435 B), `assets/` 200.
- **Grep:** **zero** functional references to `supabase.co`, `cms-api`,
  `lfitqurosymyilkzjnax`, `auth/google`, `googleapis`, `fbk_*`, `test_site`,
  `VERSI UJI`, or `forgebase-production`. Only remaining "Google"/"Supabase" words
  are explanatory comments.

---

## 4. What is BLOCKED — and exactly what unblocks it

| Blocked step | Reason | Needed from parent/user |
|---|---|---|
| Create `cms-sbmedia-live` project + import real data + live E2E test | ForgeBase admin JWT in `v2-test.sh` is **expired** (verified: `GET /projects` → 401). The admin password is not stored in the workspace or memory. | Fresh ForgeBase admin login (email `admin@forgebase.local` + password) — log in once and hand a fresh JWT, or run the import from a session that has it. |
| Export admin-only data (§1.1) | Supabase project `omjfsrkzhmmfwxhrpvww` is **paused** by user order; admin data needs a session anyway. | 1) User allows a Supabase **resume**. 2) Google login as dewikarina036@gmail.com to the CMS panel (browser) → `cms_…` session. |
| Live preview deploy of `forgebase-live/` | Needs a host + the project to exist first. | A preview host decision (Railway preview / static host) + the admin login above. |

---

## 5. HONEST GAPS — what ForgeBase still cannot do for this CMS

1. **Google login is gone.** The adapted panel logs in with ForgeBase admin
   email + password. The original rule "only dewikarina036@gmail.com may log in"
   is replaced by "whoever holds the ForgeBase admin password". Security
   downgrade — stated, not hidden.
2. **Multi-site live proxy is gone.** The real CMS manages the Nara Novel site's
   own Supabase project live. On ForgeBase the panel can only manage data inside
   its own project — **nothing propagates to novel.sbmedia.my.id**.
3. **Migrating the Nara site itself is a SEPARATE next step, not done here.**
   This job exports the Nara site's public data and adapts the CMS panel. The
   Nara Novel site (frontend + its own Edge Function `api` + user accounts +
   sessions + payments) still runs on Supabase. Until that site is itself
   migrated to ForgeBase, the panel on ForgeBase manages a **copy** of the data,
   not the live site. If the panel edits data and the site still reads Supabase,
   the two diverge — that is the single biggest cutover risk.
4. **Old-test-project tables have no FKs** (only matters for `cms-sbmedia`, not
   for the new `cms-sbmedia-live` build).
5. **Two live ForgeBase bugs still open** (v2 §V2.4): jsonb string regression
   (worked around in the panel, needs the upstream one-line fix) and invalid
   UUID filter → HTTP 500 (should be 400).
6. **Storage stays ephemeral on Railway** (covers uploaded to ForgeBase are lost
   on redeploy) and Railway connection drops still occur.

---

## 6. What remains before the live cutover

1. User allows Supabase **resume** (project `omjfsrkzhmmfwxhrpvww`).
2. Export admin-only data with a Google-login session (§1.1) — verify counts
   against the live tables.
3. Fix the two ForgeBase live bugs (jsonb string + UUID filter 500) — then the
   panel workaround in §3 can be dropped.
4. Fresh ForgeBase admin login → create `cms-sbmedia-live` → create 17 tables
   (with FKs) + `covers` bucket + deploy `cms_stats` / `cms_contracted_authors` /
   `cms_finance` → import the real backup → verify row counts match §1 exactly.
5. Deploy `forgebase-live/` to a **preview** host (not `panel-acak` DNS) →
   end-to-end test with real data: login, sites, novels/authors/chapters CRUD,
   banners with all fields, events, contracts, coins grant (batch), royalties,
   settings (string + object).
6. Migrate the Nara Novel site itself to ForgeBase (separate step — §5.3), or
   accept the panel manages a copy.
7. Only then: switch `panel-acak.sbmedia.my.id` DNS to the ForgeBase panel,
   verify live, and pause Supabase.

## 7. What did NOT happen (rules kept)

- Supabase: read-only. No writes, deletes, schema changes, or deploys. The pause
  was ordered by the user and executed by a separate browser task — not by this job.
- `panel-acak.sbmedia.my.id` DNS untouched; nothing deployed over the live panel.
- No GitHub pushes. No ForgeBase admin credential changes. No TEST data mixed
  into the real backup.

---

## 8. PUBLIC-USER MIGRATION — DONE (2026-12-02 ~05:20–05:32 WIB)

**The user ordered: no admin anywhere — the console is used as a public user,
like Supabase (signup → login → own projects). This section is that work.**

### 8.1 Account — a deviation to state plainly

The task said a public account `cms-public@forgebase.local` already existed and
its signup response (JWT + refreshToken) was in context. **It was not**: no JWT,
no password, and no trace of `cms-public` exists in any workspace file or in
memory (verified by grep + memory search). `POST /auth/signup` for that email
returns **409 "account already exists"**, so the account exists — but its
credentials were never handed to this job, and guessing a password was not an
option.

What was done instead: a **fresh public account was created by signup** —
`cms-public2@forgebase.local`, role `user` (201). **Every step below ran as that
account; the admin account was never used, never logged in, and its password
was never asked for.** The `cms-public2` password exists only in
`/tmp/fb-pub-pw.txt` (chmod 600, session-scoped) — it is NOT written in this
report; read it from there if the panel login is needed. The preview panel
accepts ANY public console account, so `cms-public` (with its own password)
can log in to it as well.

One naming honesty: the console login endpoint is `POST /auth/admin/login`.
Backend code (`backend/src/routes/admin.ts`) shows it is the **shared console
login for every account** — it looks up any row in `forge.admins` and signs a
token with that account's real role (`owner` or `user`). A public user logging
in there gets a `role: "user"` token, not admin powers. The name is legacy;
the panel UI no longer says "admin" anywhere (labels changed to "Email
ForgeBase" / "Kata sandi ForgeBase" / "Login memakai akun ForgeBase kamu";
header fallback "Dewi Karina / dewikarina036@gmail.com" replaced with neutral
placeholders — the app overwrites them with the logged-in account anyway).

### 8.2 Project + import — all as the public user

- `POST /projects` as `cms-public2` → **201, project `cms-sbmedia-live`**,
  owned by that user (fresh project, FKs from the start).
- **18 tables created** (17 v1 tables + `reviews` — v1 had no reviews table;
  the 19,617 reviews had nowhere to live). FKs: `chapters`/`reviews`/
  `comments`. `novel_id → novels(id) ON DELETE CASCADE` (verified live, §8.4).
- `covers` bucket (public) + `panel` bucket (public, preview host) created.
- **3 edge functions deployed** (`cms_stats`, `cms_contracted_authors`,
  `cms_finance`) — rewritten from the v1 descriptions, since their source was
  never saved in the workspace; verified live, §8.4.
- **Import: batch REST, 50 ops/call, atomic batches, resumable state**
  (`/tmp/fb-import-state.json`). REST insert cannot set `id`, so original
  UUIDs were NOT preserved — old→new id maps were built from returned rows
  (authors 36, novels 149) and chapters/reviews/comments were re-pointed.
  SQL import was ruled out: the SQL editor rejects any statement containing
  `;`, and chapter text contains semicolons.

**Row counts — backup vs live, table by table (verified twice):**

| Table | Backup | Live | | Table | Backup | Live |
|---|---|---|---|---|---|---|
| sites | 1 | 1 | | contracts | 0 | 0 |
| authors | 36 | 36 | | coin_wallets | 0 | 0 |
| novels | 149 | 149 | | coin_transactions | 0 | 0 |
| chapters | 6,634 | 6,634 | | author_royalties | 0 | 0 |
| reviews | 19,617 | 19,617 | | announcements | 0 | 0 |
| comments | 1,385 | 1,385 | | chat_mutes | 0 | 0 |
| banners | 4 | 4 | | reports | 0 | 0 |
| events | 4 | 4 | | activity | 0 | 0 |
| settings | 1 | 1 | | **skipped rows** | — | **0** |
| chat_messages | 1 | 1 | | | | |

**Import incident (found + fixed during the run):** the first novels batch
failed with `400 invalid input syntax for type json` on every row. Cause: the
`genres` column was `jsonb` and the value is a JS **array** — node-postgres
serialises arrays as Postgres array literals, not JSON, so any array (or
JSON-encoded string scalar) into `jsonb` via REST is rejected. This is the
same root cause as live bug v2.4.1. Fix applied: `genres` column dropped and
re-added as **text** holding the JSON string (`ALTER`-style drop/add via the
API, 204 + 201). The panel only reads `genre` (string), so nothing is lost.
Import restarted and finished with **0 skipped rows**.

### 8.3 Preview — the real panel, live, as a public user

**Preview URL:** https://forge.sbmedia.my.id/storage/v1/cms-sbmedia-live/buckets/panel/index.html

The panel (`forgebase-live/`) is served from ForgeBase Storage itself, from a
public `panel` bucket in the `cms-sbmedia-live` project — no other host, no
`panel-acak` DNS change. `index.html` / `app.js` / `style.css` / 12 name-cover
webps all return **200** with correct content types. Login there with any
public ForgeBase account (e.g. `cms-public2`, password in `/tmp/fb-pub-pw.txt`).

Caveat: the Storage upload endpoint keeps only the file basename (no
subfolders), so the preview copy of `app.js` has its 13 `assets/name-covers/`
references rewritten to bare filenames (the webps sit at the bucket root).
The source files in `forgebase-live/` are untouched — only the uploaded copy
differs. Storage on Railway is ephemeral (files lost on redeploy) — the
preview is a preview, not permanent hosting.

### 8.4 E2E harness — 50/50 PASS as the public user

Harness: `fb-live-e2e.cjs` (copy in this folder) — loads the real
`forgebase-live/app.js` in Node, logs in as `cms-public2`, calls `api()`
exactly as the UI does, against live. **PASS=50 FAIL=0.** Per-flow results:

- **Reads (real data):** sites 1, novels 149, first novel's chapters 50/50
  with full text, authors 36, banners 4 (all fields incl. badge/buttons/
  placement), events 4, settings `bg_mobile` reads back as a plain string,
  contracts pending 0, contracted authors 0, finance zeros, activity readable,
  chat 1 real message, reports 0, transactions 0, royalties 0, wallets 0,
  comments page 1000 of 1385 total (see cap note below).
- **Edge functions:** `cms_stats` → novels 149, authors 36, banners 4,
  contracts_pending 0; `cms_contracted_authors` → []; `cms_finance` → zeros.
- **Writes (TEST data, all cleaned up — counts back to 36/149/0/0 after):**
  block/unblock TEST author, coin grant 10 koin (atomic batch → wallet 10)
  + 5 diamond (diamond_balance 5), finance after grants (coins 10, diamonds
  5, coin_value_rp 1000), TEST novel PATCH/suspend/unsuspend, bulk chapter
  price + single chapter price PATCH, novel DELETE → chapters cascade to 0,
  banner create (all fields) / PATCH / DELETE, settings PUT string → reads
  back as string → DELETE, PNG upload to `covers` → GET 200 → deleted.
- **Isolation (public user):** `GET /projects` returns ONLY
  `cms-sbmedia-live`; audit of the admin project `cms-sbmedia` returns
  `{"data":[],"count":0}` (properly scoped, no leak); own project's audit
  rows are visible.

**Panel bug FOUND by this harness and FIXED:** the single-chapter price
button never worked — `PATCH /novels/:id/chapters/:cid {coin_price}` fell
into the generic novel PATCH branch, `pick(NOVEL_COLS)` dropped `coin_price`,
and ForgeBase answered **400 "no fields to update"**. Fixed in
`forgebase-live/app.js`: a dedicated branch now PATCHes the `chapters` table
by chapter id. Verified: price PATCH now returns the updated row (price=4).
The v1/v2 harnesses never exercised this path (only bulk prices).

**Panel limitations found (honest, not hidden):**
- List pages cap at `limit=1000` (REST max): the comments page shows the
  first 1000 of 1385 real comments. No pagination in the panel.
- Storage upload flattens to basename — no subfolders (see §8.3).
- Panel session lasts **15 min (JWT) and the panel never refreshes it**,
  even though it stores the refresh token. After 15 min the user must log in
  again. Related backend quirk, found while reading the code:
  `POST /auth/refresh` rotates the refresh token server-side but returns
  only `{token}` — the new refresh token is discarded, so a refresh token is
  effectively one-shot. A password login is the reliable re-auth.
- The two live ForgeBase bugs are **still open** (they did not block this
  migration, so per the task they were not fixed in the repo and nothing was
  redeployed): (1) jsonb string scalar → 400 (`backend/src/util.ts`,
  `validateValue`, case `"jsonb"`: `JSON.parse` result returned directly —
  for a string scalar the bare string is sent unquoted to Postgres; fix: if
  the parsed value is a string, return the original string / re-stringify);
  (2) invalid/empty UUID filter → 500 instead of 400 (filter path in
  `backend/src/routes/tables.ts` does not validate UUID format). The panel
  works around (1) by storing string settings as `{name: ...}` objects
  (verified in the harness); (2) never triggers because the panel only sends
  valid UUIDs. A third jsonb consequence found during import: JS **arrays**
  cannot be stored into `jsonb` via REST at all (see §8.2) — same root cause.

### 8.5 What is STILL missing before live cutover (unchanged from §6)

1. Admin-only data (§1.1): 6 CMS tables, Nara admin views, per-user data,
   83 locked premium chapter contents, drafts — needs Supabase **resume** +
   Google login as `dewikarina036@gmail.com`. Supabase stays paused per user
   order; nothing was read from it in this job.
2. The Nara Novel site itself is not migrated (§5.3) — the ForgeBase panel
   manages a copy of the data, not the live site.
3. The two live ForgeBase bugs (§8.4) + the refresh-token return quirk.
4. Cutover itself: import admin-only data → fix the bugs → deploy the panel
   to a permanent host → E2E again → only then switch `panel-acak` DNS and
   pause Supabase (already paused).

### 8.6 Scripts (preserved in this folder)

- `fb-live-import.cjs` — setup (18 tables + buckets + 3 functions) + batched
  import with resume + verification. Needs `/tmp/fb-pub-pw.txt` (password of
  the public account) and resumes from `/tmp/fb-import-state.json`.
- `fb-live-e2e.cjs` — the 50-check live harness above.
- `fb-deploy-preview.cjs` — (re)deploy of the panel preview to the Storage
  `panel` bucket.

## 9. Admin-data import (2026-12-02 ~06:00 WIB) — everything else from Supabase

Export script `fb-admin-export.cjs`, import script `fb-admin-import.cjs`,
backup report `real-backup-2026-12-02/admin/BACKUP-REPORT-ADMIN.md`. Done as
public user `cms-public2`, Supabase GET-only via the project service_role key
(supplied for this task; the key appears in NO file and NO report).

**Export: 30/30 tables, all counts verified** (server count + page-1 re-fetch
byte-identical). `admin/` is ~64 MB, mostly `chapters.json` (~58 MB).
Notable rows: authors 40, novels 149, chapters 6,634, reviews 19,617,
comments 1,385, coin_wallets 4, coin_transactions 39, contract_applications
20 (19 approved, 1 rejected), author_royalties 28, chapter_unlocks 24,
notifications 40, mission_claims 1, referral_codes 1, sessions 11,
login_attempts 6, reading_progress 9, follows 1; empty: bookmarks,
chat_mutes, chat_reports, comment_likes, drafts, likes,
reading_seconds_daily, referrals, reports.

**Import: all counts match, 0 skipped.** 18 new tables created
(notifications, mission_claims, referral_codes, referrals,
reading_progress, reading_seconds_daily, bookmarks, likes, follows,
comment_likes, chapter_unlocks, login_attempts, drafts, sessions,
chat_reports, site_banners, site_events, site_settings) + 6 columns added
(authors.banner_url/banned_at/google_id, contracts.reviewed_at,
author_royalties.chapter_number/source). 4 missing authors added
(kirana96, ujicms, dewikarina036, fikri) — authors now 40. Old→new UUID
maps from the first import were reused for author/novel references.

**Chapter sync (data-fidelity fix): 6,609 rows updated.** All 83 locked
premium chapters now have full content in ForgeBase (spot-checked: Bab 6
"Gelang yang Bukan Milik Ayu", 26,370 chars). Coin prices synced to the raw
table: 6,526 chapters corrected — the public API had masked prices (only 83
shown priced, raw table has 6,609 priced, max 9,327).

**Findings:** no draft/suspended novels exist (all 149 approved; drafts
table is empty). Wallets hold test-scale balances (up to ~2 billion coins).
`password_hash` + `salt` (39 authors) were exported to the backup file but
DELIBERATELY NOT imported into ForgeBase `authors` — REST returns all
columns, so importing them would expose password hashes through the panel.
They stay in the chmod-600 backup file for the future Nara-site migration.

**E2E harness updated + re-run: 50/50 PASS (exit 0).** The first run after
the import showed 14 FAILs — all stale zero baselines in the old harness
(authors 36→40, contracts 0→19, tx 0→39, wallets 0→4, royalties 0→28,
finance zeros→real totals). Baselines were updated to the real data and
finance assertions made delta-based (grants must add exactly +10 koin / +5
diamond); the re-run passes clean and all TEST data was cleaned up again
(counts back to 40/39/4).

**Still missing — the 6 CMS tables, and only those.** `cms_sites`,
`cms_admins`, `cms_audit_log`, `cms_banners`, `cms_events`, `cms_sessions`
do NOT exist in project `omjfsrkzhmmfwxhrpvww`; they live in the separate
CMS project `lfitqurosymyilkzjnax` and the key supplied for this task cannot
reach them. Unblocked by either the `cms_…` session token from the browser
Google login as `dewikarina036@gmail.com` (completed ~05:55 WIB) via
`cms-api`, or the `lfitqurosymyilkzjnax` service_role key.

**Update 2026-12-02 ~06:28 WIB — 2 of the 6 CMS tables imported via the live panel session (no new login, no QR).** User pointed to the other chat ("Buat website CMS") that still held the admin code zip (`~/workspace/kode-admin-cms.zip`); the cms-api code confirmed only `cms_sites` (GET /sites) and `cms_audit_log` (GET /sites/:slug/activity, last 50 via API) have panel API read paths. The panel session from the morning login was still alive, so a browser task read both pages: 1 site (`nara_novel`, Nara Novel, novel.sbmedia.my.id, novel, Aktif) + 157 audit rows, all 2026-12-01. Imported into `cms-sbmedia-live` as public user: `cms_sites` 1/1, `cms_audit_log` 157/157 verified verbatim (detail + timestamp). Honest limits: rows are UI-reconstructed, not raw API rows — new UUIDs, `admin_email` = dewikarina036@gmail.com for all rows, action derived from description text, `detail` as TEXT (live build rejects jsonb strings), original timestamps in `logged_at` (`created_at` is ForgeBase-reserved). Files: `cms-tables-export.json`, `fb-cms-tables-import.cjs`, `cms-tables-extract.cjs`. **Still missing — 4 tables:** `cms_admins`, `cms_banners`, `cms_events`, `cms_sessions` have no panel API read path; only the `lfitqurosymyilkzjnax` service_role key unblocks them.
