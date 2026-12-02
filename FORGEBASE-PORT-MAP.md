# CMS SB Media → ForgeBase — Port Map & Test Report

**Date:** 2026-12-02 · **ForgeBase live:** https://forgebase-production.up.railway.app
**ForgeBase project:** `cms-sbmedia` (ref `cms-sbmedia`) · **Test site slug:** `test_site`
**Test frontend:** `~/workspace/cms-sbmedia/forgebase-test/` (copied `index.html` + `style.css` + `app.js` + `assets/`, patched — serves locally, NOT deployed anywhere)

> **Data:** all seeded data is clearly marked TEST/fictitious (`TEST SITE`, `TEST Penulis Contoh`, `test-penulis@example.local`, `test.example.local`). No real Nara Novel data was copied. The real Nara Supabase project was not touched. Live ForgeBase admin password / JWT secret were not changed. Nothing was pushed to GitHub, nothing deployed to panel-acak.sbmedia.my.id.

---

# V2 RE-TEST — 2026-12-02 ~04:58–05:05 WIB · live https://forge.sbmedia.my.id

ForgeBase now claims full Supabase parity (`~/workspace/forgebase/SUPABASE-PARITY.md`: 63 HAVE).
This section re-tests every v1 CANNOT item and every v1 bug against the **live** site, plus the
full v1 suite, the real test-frontend `api()`, the CMS flows, and public signup + ownership.
Test project `cms-sbmedia-v2` was created for destructive tests; the original `cms-sbmedia`
project and its data were left intact (only additive changes: 7 banner columns via ALTER).
All scripts + raw log: `v2-test.sh`, `v2-retest.sh`, `v2-batch-retest.sh`, `v2-suite.sh`,
`v2-flow-retest.sh`, `v2-harness.cjs`, `FORGEBASE-PORT-V2-LOG.txt` (same folder).

## V2.0 Summary

| Area | v1 verdict | v2 verdict |
|---|---|---|
| Google OAuth | CANNOT | **Still cannot as a real login** — `GET /auth/admin/google/url` returns honest **501** `{"error":"Google OAuth not configured — set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI on the server"}`. The code path exists (admin Google + GitHub OAuth, parity 2.5 PARTIAL); it needs real Google credentials configured on the server, which were never set up. Login stays email + password. |
| Multi-site credential vault | CANNOT | **Fixed for secrets, still no multi-site proxy.** Server secrets exist (`POST/GET/DELETE /api/v1/:ref/secrets`, list returns names + `has_value` only, values never leak). An edge function read `ctx.secrets.SITE_TEST_URL` + `SITE_TEST_KEY` and called `https://httpbin.org/headers` with `Authorization: Bearer TEST-v2-secret-key-12345` — httpbin echoed the header back. So per-site credentials CAN be stored and used by edge functions. What still does not exist: proxying another site's Supabase PostgREST with a service_role key — there is no service_role bypass in ForgeBase. |
| RLS / service-role bypass | CANNOT | **RLS fixed (basic), service-role bypass still does not exist.** Policy `anon + select + allowed:false` on a table → anon read **403** `{"error":"row-level policy denies select for role anon on v2_items"}`; deleting the policy → anon read 200 again. Policies are role + operation + optional `col=value` filter only — no `USING (...)` SQL expressions. Admin JWT / API key still bypass policies (that is the ForgeBase equivalent of service_role, not a Postgres-level bypass). |
| Audit log writes | CANNOT | **Fixed.** Admin writes now create real rows: `GET /api/v1/audit?project_ref=cms-sbmedia-v2` returned **count=9** after the test writes (`table.create`, `policy.delete`, … with `admin_email`, `action`, `details`). |
| FK + cascade | CANNOT | **Fixed for new tables.** `v2_chapters.novel_id REFERENCES v2_novels(id) ON DELETE CASCADE`: valid insert 201, orphan insert **400** `foreign key violation: ... violates foreign key constraint "fk_v2_chapters_novel_id"`, delete parent 200 → child count **0**. **But the OLD `cms-sbmedia` tables still have no FKs** (v1 schema): deleting a novel there leaves its chapter orphaned — verified live (chapter count=1 after novel delete, then cleaned up). Retrofitting an FK onto an existing table is not available; it needs a table rebuild. |
| Batch / atomic coin grant | CANNOT | **Fixed.** `POST /api/v1/:ref/batch` with methods `insert`/`update`/`delete` and object filters `{"id":"eq.<id>"}` runs in one Postgres transaction: good batch (insert tx + update wallet) → balance **100**, txs **1**; bad batch (insert tx + insert into missing table) → **404** `table not found: v2_nope` and txs **still 1** (rolled back); batch delete works. The real CMS coin grant now runs as one batch: `coin_transactions` insert + `coin_wallets` balance → **100**, and `cms_finance` reflects it (`coins_granted: 200`, `coin_value_rp: 20000`). |
| ALTER TABLE | CANNOT | **Fixed.** Added all 7 missing banner columns to live `banners` — `badge, subtitle, btn1_text, btn1_target, btn2_text, btn2_target, placement` (each 201) — and a banner created with all of them round-trips: `{"badge":"TEST BADGE","subtitle":"TEST subtitle","btn1_text":"TEST Baca","btn1_target":"/test","placement":"home_top"}`. The test frontend adapter was also fixed (`BE_COLS` in `forgebase-test/app.js` now includes the 7 columns; previously `pick()` silently dropped them — verified: banner created through `api()` now keeps all fields). |
| jsonb plain string → 500 | Bug | **Fixed for the plain string, REGRESSED for JSON-encoded strings (new bug, see V2.4).** Plain string → **400** with a clear message. But a JSON-encoded string scalar (`"\"TEST v2 value\""`) — which returned **201 in v1** — now returns **400** `{"error":"invalid value: invalid input syntax for type json"}`. Object values still work (201). |
| Content-Type + no body → 500 | Bug | **Fixed.** DELETE with `Content-Type: application/json` and no body → **200** `{"deleted":1}`; GET with the header → **200**. |
| Railway disconnects | Flaky | **Still happens.** One `RemoteDisconnected` mid-request during the v2 run (settings insert; the row was NOT created — verified count=0 — so the drop happened before execution). Clients must still verify before retrying. |
| Storage ephemeral disk | Caveat | **Unchanged.** Files still live on Railway's ephemeral disk (lost on redeploy). Not re-tested; nothing in the parity work changes the host. |

## V2.1 Full suite on live `cms-sbmedia` (re-run of v1 §5)

- **All 17 tables readable** (200): sites 1, novels 2, authors 1, chapters 1, banners 4, events 0, settings 3, contracts 1, comments 0, chat_messages 0, reports 0, coin_wallets 1, coin_transactions 1, author_royalties 0, announcements 0, chat_mutes 0, activity 0.
- **Novel/chapter flow:** create novel 201; create chapter 6 @3 koin 201 (after correcting the v1 column list — `chapters` has no `site_slug` column); bulk price `PATCH ?novel_id=eq.…&chapter_number=gte.6 {coin_price:5}` 200, verified price=5; premium flag, suspend, unsuspend all 200.
- **Edge functions:** `cms_stats` 200 (`novels:3, authors:1, banners:4, contracts_pending:0`), `cms_contracted_authors` 200 (1 author, `earned_coins:0`), `cms_finance` 200 (`coins_granted:100 → 200` after the v2 grant, `coin_value_rp:20000`).
- **Storage `covers`:** upload 201 (`{"path":"TEST-v2-banner.txt","size":21}`), download 200 (byte-identical), delete **204** (correct REST semantics; the v2 script's first expectation of 200 was wrong).
- **CMS flows (all with the real live column names):** events create 201 (note: `events` has no `body` column); comments create/hide/restore/delete 200; chat post/delete 200, mute 201; reports create 201 + resolve 200; contracts create pending 201 + approve 200; settings object insert 201; coin grant via batch (see above).

## V2.2 Test-frontend `api()` harness — 19/19 PASS

`v2-harness.cjs` loads the **real** `forgebase-test/app.js` (START/DOM-boot section stripped, `FB_BASE` pointed at `https://forge.sbmedia.my.id`), logs in as admin, and calls `api()` exactly as the UI does:

| `api()` path | Result |
|---|---|
| `/sites`, `/novels`, `/authors`, `/banners`, `/events`, `/settings`, `/contracts/pending`, `/contracted-authors`, `/finance`, `/activity`, `/chat`, `/reports`, `/transactions`, `/royalties`, `/wallets`, `/comments` | PASS (16/16 — same as v1, now against the custom domain) |
| Create banner via `api()` (with all 7 new fields, after the `BE_COLS` fix) | PASS — created with `badge/subtitle/btn1_text/btn1_target/btn2_text/btn2_target/placement` intact |
| Delete banner via `api()` | PASS |
| `/novels/:id/chapters` | PASS — 1 row |

## V2.3 Public signup + ownership — all PASS (live)

- `POST /auth/signup` (`test-v2-signup@forgebase.local`, password ≥12) → 201, role `user`, token issued.
- New user's `GET /projects` → `[]` (does **not** see `cms-sbmedia`).
- New user `GET /api/v1/cms-sbmedia/tables` → **404** `{"error":"project not found"}`; SQL on `cms-sbmedia` → **404**.
- New user creates own project `cms-v2-user1` → 201; creates table `notes` → 201; inserts + reads a row → 200, count=1.
- Admin `GET /projects` → all 4 projects (`cms-sbmedia`, `cms-sbmedia-v2`, `cms-v2-user1`, `bjvcfhjkhg`).
- Note: the test account `test-v2-signup@forgebase.local` (role `user`) and its project `cms-v2-user1` remain on live as clearly-named test data. The mystery project `bjvcfhjkhg` (0 tables, created 2026-12-01 19:02 WIB) is still there; it was not created by this test.

## V2.4 NEW bugs found in v2 (live, reproduced)

1. **jsonb JSON-encoded string scalar REGRESSED (v1: 201 → v2: 400).** `POST tables/settings` with `value: '"TEST v2 value"'` returns 400 `invalid input syntax for type json`. Root cause in the code (`backend/src/util.ts`, `validateValue`, `case "jsonb"`): a string that parses as JSON is accepted via `JSON.parse(value)` and the *parsed* value is returned — for a string scalar the parsed result is the bare string `TEST v2 value`, which the pg driver then sends to Postgres unquoted, and Postgres rejects it. The v1 code must have passed the original quoted string through. Fix: if the parsed JSON value is a string, re-stringify it (or return the original string) before sending it to Postgres. Impact on the CMS: the adapter JSON-encodes string settings values, so **saving a string setting through the adapter now fails** (object settings still work).
2. **Invalid/empty UUID filter → HTTP 500.** `GET tables/v2_items?id=eq.not-a-uuid` → 500 `{"error":"internal server error"}`; `GET/DELETE ?id=eq.` (empty) → 500. The filter path does not validate UUID format before Postgres rejects the literal (`22P02`). Should be 400. (On text columns the same empty filter works — it matches the empty string — so this is specific to uuid-typed columns.)
3. **Policy delete returns 204, storage delete returns 204** — not bugs, just noted: the v2 scripts first expected 200. REST-correct.

## V2.5 Updated CANNOT list — what still genuinely cannot be ported

1. **Google OAuth as the CMS login.** The endpoint exists and fails honestly (501 without credentials). Even with credentials configured, the CMS's rule "only one Google account may log in" would still need an extra email check, and end-user per-project social login was cut (parity 2.5 PARTIAL). Login remains email + password (admin) / email + password (console users).
2. **Multi-site live proxy (one panel → many independent Supabase projects).** Secrets + external fetch now exist, so an edge function *can* call another site's API with a stored key — but there is still no service_role/PostgREST proxy: ForgeBase cannot act as a privileged bypass over another database, and nothing propagates edits to novel.sbmedia.my.id. The port remains single-database: the CMS edits its own ForgeBase tables.
3. **Old-table cascades.** `cms-sbmedia` tables created in v1 have no FKs; deleting a novel or author there still orphans children (verified live). New tables can declare FKs; old ones would need a rebuild to gain them.
4. **Announcements fan-out.** Still one `announcements` row, no per-user `notifications` rows.
5. **Per-site live data.** Unchanged: banners/events/settings edited in the port are read from ForgeBase, not from the live Nara site.
6. **Cut in parity, still missing:** phone/SMS login, SAML SSO, third-party JWT, email-confirmation on signup, scheduled daily backups + PITR, admin MFA. Storage stays ephemeral on the Railway host.
7. **Reliability:** Railway free-tier connection drops still occur (1 in this run); the live instance is still demo-grade hosting, not production hosting.

## V2.6 Verdict — can the CMS run on ForgeBase now?

**For the CMS as a data + admin app: yes, with two reservations.**

What changed since v1: every structural gap the v1 report listed as CANNOT is now either fixed or has a real equivalent — RLS, FK/cascade (new tables), atomic batches, audit writes, ALTER TABLE, secrets + external fetch, public signup with per-user project isolation. The full test frontend works end to end against live (19/19 `api()` paths), all 17 tables, all flows, all 3 edge functions, storage, and the coin-grant flow is now atomic. The banner field loss is gone (backend + adapter).

What still blocks calling it a *complete* Supabase replacement for this CMS:

- **The jsonb string regression (§V2.4.1) is a live bug that breaks saving string settings through the adapter** — it must be fixed before the CMS can be used day to day (one-line fix in `validateValue`).
- **The identity model is still weaker:** no Google login (501, needs real credentials), no email confirmation, no admin MFA.
- **The multi-site model is still single-database:** the panel cannot manage or write to the real Nara Supabase project; it is a self-contained CMS database, not a proxy over other sites.
- **Old tables have no cascades** and **the host is still flaky + ephemeral**.

Bottom line: ForgeBase now runs this CMS's features — the v1 "no" is now a "yes, except Google login, except managing other sites' live databases, except two live bugs (jsonb string + uuid-filter 500)". Fix those two bugs and the remaining gap is the identity/multi-site model, which is architectural, not missing plumbing.

---

## 0. Architecture difference — the one thing that decides everything

The original CMS is **not** a normal app talking to its own database. It is a **proxy**:

- `cms-api` (Deno Edge Function, 4893 lines) holds **per-site credentials as server secrets** (`SITE_<SLUG>_URL`, `SITE_<SLUG>_ANON_KEY`, `SITE_<SLUG>_SERVICE_ROLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_ID/SECRET`) and proxies every request to **each site's own Supabase project** (PostgREST), bypassing RLS with `service_role`.
- The frontend never touches a database directly; it only calls `CMS_API_URL` (`https://lfitqurosymyilkzjnax.supabase.co/functions/v1/cms-api`).

ForgeBase has **no equivalent of any of that**: no server secrets store, no service_role, no direct SQL, no multi-database proxy, no Deno, no Google OAuth. Its model is the opposite — **one project = one Postgres schema, and the app's data lives IN that project**.

So the port is not a lift-and-shift of `cms-api`. It is a **re-architecture**:

| Original (Supabase) | ForgeBase port (what was actually built) |
|---|---|
| `cms_sites` metadata + per-site Supabase credentials in Edge secrets | `sites` table in the `cms-sbmedia` project; each row is a site. No credentials stored anywhere — there is only ONE database (the ForgeBase project itself). Multi-site = rows, not separate Supabase projects. |
| Per-site tables in each site's Supabase project (`novels`, `authors`, …) | 17 tables in the `cms-sbmedia` project, all with a `site_slug` column. |
| `cms-api` Deno Edge Function, one 4893-line router | ForgeBase **auto REST CRUD** for all plain reads/writes + **3 small edge functions** (`cms_stats`, `cms_contracted_authors`, `cms_finance`) for multi-table aggregation. |
| Google OAuth → `cms_…` session token (hash in `cms_sessions`) | **Downgrade:** ForgeBase admin login, email + password (`POST /auth/admin/login`, JWT 15 min + refresh). No Google OAuth exists on ForgeBase. |
| Storage via site Supabase bucket `covers`, signed server-side with service_role | ForgeBase Storage bucket `covers` (public), multipart upload with project API key. Files live on Railway's **ephemeral disk** — lost on redeploy. |
| Audit log `cms_audit_log` written by Edge on every admin action | `activity` table exists and is readable, but **nothing writes to it automatically** (see §3, CANNOT PORT). |

## 1. Endpoint map — every cms-api route

Legend: **NATIVE** = ForgeBase auto REST CRUD, no extra code. **EDGE** = small ForgeBase edge function. **ADAPTER** = logic moved into the test frontend's `api()` (client-side join/enrichment). **CANNOT PORT** = no ForgeBase equivalent; reason given.

### Auth

| Route (cms-api) | Verdict | Notes |
|---|---|---|
| `GET /auth/google/url` | **CANNOT PORT** | ForgeBase has no OAuth provider support at all. No Google client ID/secret store, no OAuth callback. |
| `GET /auth/google/callback` | **CANNOT PORT** | Same. Also requires verifying Google `id_token` against Google's servers and checking email == admin email — ForgeBase edge functions may only `fetch` the project's own DB API, so they cannot call `oauth2.googleapis.com` at all. |
| Session `cms_…` tokens (hash in `cms_sessions`, 7-day TTL) | **CANNOT PORT as-is** | Replaced by ForgeBase admin JWT (15 min + 7-day rotating refresh). Session concept exists, mechanism differs. |

### Sites

| Route | Verdict | Notes |
|---|---|---|
| `GET /sites` | **NATIVE** | `GET /api/v1/cms-sbmedia/tables/sites` |
| `POST /sites` | **NATIVE** | Insert into `sites` |
| `GET /sites/:slug/stats` | **EDGE** | `cms_stats` edge function (counts via `count` totals, `limit=1`) |
| `GET /sites/:slug/activity`, `GET /activity` | **NATIVE (read only)** | `GET tables/activity`. Writes: see §3 — nothing writes audit rows. |
| `GET /sites/:slug/settings` | **NATIVE** | `GET tables/settings?site_slug=eq.…` → `{key: value}` map built in adapter |
| `PUT /sites/:slug/settings` | **NATIVE** | Read-by-key, then PATCH or POST (no upsert endpoint on ForgeBase) |
| `DELETE /sites/:slug/settings/:key` | **NATIVE** | `DELETE tables/settings?site_slug=eq.…&key=eq.…` |
| `POST /sites/:slug/uploads` | **NATIVE (changed)** | Was base64 JSON → service_role Storage upload. Now: base64 → Blob → multipart `POST /storage/v1/cms-sbmedia/buckets/covers/upload`. Returns public URL. Ephemeral disk caveat applies. |
| `POST /sites/:slug/announcements` | **NATIVE** | Insert into `announcements` (one row per announcement; original wrote one `notifications` row per user — that fan-out is gone, see §3) |

### Generic table proxy (the workhorse — most frontend reads go through it)

| Route | Verdict | Notes |
|---|---|---|
| `GET /sites/:slug/table/novels` (+ chapter_count enrichment) | **NATIVE + ADAPTER** | Plain REST list. `chapter_count` enrichment (original: RPC `novel_stats` or chapter pagination) is **not** done in the port — `chapter_count` is a stored column, kept at 0 in test data. |
| `GET /sites/:slug/table/authors` (+ novel_count, total_reads, label) | **NATIVE + ADAPTER** | Enrichment re-implemented client-side in the adapter (fetch novels + approved contracts, compute in JS). Works. |
| `GET /sites/:slug/table/contract_applications` | **NATIVE** | Table renamed `contracts` in the port (ForgeBase table names are fine with either; `contracts` chosen). |
| `GET /sites/:slug/table/chat_messages` | **NATIVE** | Column normalisation (`author_username`→`username`, `body`→`message`) done by `normChat` in frontend already. |
| `GET /sites/:slug/table/coin_transactions` | **NATIVE** | `normalizeCoinRows` enrichment dropped; `normTx` in frontend handles display. |
| `GET /sites/:slug/table/coin_wallets` | **NATIVE** | Direct read. |
| `GET /sites/:slug/table/author_royalties` | **NATIVE** | Direct read. |

### Novels & chapters

| Route | Verdict | Notes |
|---|---|---|
| `GET /sites/:slug/novels/:id/chapters` | **NATIVE** | `GET tables/chapters?novel_id=eq.…&order=chapter_number.asc` |
| `GET /sites/:slug/novels/:id/chapters/:cid` | **NATIVE** | `GET tables/chapters?id=eq.…` |
| `DELETE /sites/:slug/novels/:id/chapters/:cid` | **NATIVE** | Row delete. No cascade needed (chapters reference novel by plain text `novel_id`, no FK). |
| `PATCH /sites/:slug/novels/:id/chapters/:cid` (price) | **NATIVE** | `PATCH tables/chapters?id=eq.… {coin_price}` |
| `POST /sites/:slug/novels/:id/chapters/prices` (bulk price) | **NATIVE** | ForgeBase PATCH accepts any filter, so `PATCH tables/chapters?novel_id=eq.…&chapter_number=gte.6 {coin_price}` does the bulk update in one call. Verified live. |
| `PATCH /sites/:slug/novels/:id` (generic novel edit) | **NATIVE** | Field whitelist in adapter (unknown columns are rejected 400 by ForgeBase — see §4). |
| `DELETE /sites/:slug/novels/:id` | **NATIVE (no cascade)** | Original relied on Postgres `ON DELETE CASCADE` to delete chapters/reviews/comments/bookmarks/likes/contracts/progress/unlocks/royalties, plus manual report cleanup. ForgeBase tables have **no foreign keys**, so deleting a novel leaves its chapters (and any reports) orphaned. The port does not clean them up. |
| `POST /sites/:slug/novels/:id/premium` | **NATIVE** | `PATCH novels {is_premium}`; optional `grant_contract` inserts an approved contract row. |
| `POST /sites/:slug/novels/:id/suspend` / `unsuspend` | **NATIVE** | `PATCH novels {status: suspended/approved}`. Original required a Nara migration for the columns; here the column exists by design. |
| `POST /sites/:slug/novels/:id/chapters/:cid/suspend` / `unsuspend` | **NATIVE** | Same pattern on `chapters.status`. |

### Authors

| Route | Verdict | Notes |
|---|---|---|
| `DELETE /sites/:slug/authors/:id` | **NATIVE (no cascade)** | Same cascade caveat as novels. |
| `POST /sites/:slug/authors/:id/block` / `unblock` | **NATIVE** | `PATCH authors {is_banned, banned_reason}` |
| `POST /sites/:slug/authors/:id/vip` | **NATIVE** | `PATCH authors {vip_override, avatar_border}` |
| `POST /sites/:slug/authors/:id/name-cover` | **NATIVE (approximate)** | Original sets a manual name-cover (visual badge) in a column the port does not have; adapter maps it to the `label` column (`penulis-kontrak` → `Penulis Nara`, else `Penulis Lepas`). The visual cover itself is not reproduced. |
| `POST /sites/:slug/authors/:id/contract` (direct contract, test override) | **NATIVE** | Insert approved row into `contracts`. |

### Coins, royalties, finance

| Route | Verdict | Notes |
|---|---|---|
| `POST /sites/:slug/coins/grant` | **NATIVE (non-atomic)** | Original: one Edge call that updates wallet + inserts transaction + writes audit, and reports failure honestly if any step fails. Port: adapter does 2 separate REST calls (insert `coin_transactions`, then read + PATCH/POST `coin_wallets`). **Not atomic** — if the second call fails, the transaction row exists but the balance is wrong. No transactions in ForgeBase. |
| `GET /sites/:slug/contracted-authors` | **EDGE** | `cms_contracted_authors` (approved contracts + royalty sums, sorted by earnings). |
| `GET /sites/:slug/finance` | **EDGE** | `cms_finance` (coins/diamonds granted, royalty totals, 70/30 split computed as `total − author_share`, coin value Rp = coins × 100). |

### Contracts, chat, reports, comments

| Route | Verdict | Notes |
|---|---|---|
| `GET /contracts/pending` | **NATIVE** | `GET tables/contracts?status=eq.pending` |
| `POST /contracts/:id/approve` / `reject` | **NATIVE** | `PATCH contracts {status}` |
| `POST /chat/:id/delete` | **NATIVE** | `DELETE tables/chat_messages?id=eq.…` |
| `POST /chat/:id/mute` | **NATIVE** | Insert into new `chat_mutes` table (`author_id`, `muted_until`, `reason`). Original wrote to Nara's `chat_mutes`; enforcement on the Nara site itself is out of scope — the mute is recorded, not enforced by ForgeBase. |
| `GET /reports` | **NATIVE** | `GET tables/reports` |
| `POST /reports/:id/resolve` / `reject` | **NATIVE** | `PATCH reports {status}` |
| `GET /sites/:slug/comments` + hide/restore/delete | **NATIVE** | `PATCH comments {status: rejected/approved}` or row DELETE. |

### Banners & events

| Route | Verdict | Notes |
|---|---|---|
| `GET/POST/PATCH/DELETE /sites/:slug/banners` / `events` | **NATIVE** | Direct REST on `banners` / `events` tables. **Column loss:** original banner payload carries `badge`, `subtitle`, `btn1_text/target`, `btn2_text/target`, `placement` (banners) and `body` (events); ForgeBase tables only have `title/description/image_url/link_url/sort_order/is_active`, so those extra fields are dropped by the adapter's whitelist. A banner created through the port loses its buttons/badge. |

## 2. What was built on live ForgeBase

- **Project:** `cms-sbmedia` (created 2026-12-02 01:19 WIB, was empty before).
- **Tables (17):** `sites`, `novels`, `authors`, `chapters`, `banners`, `events`, `settings`, `contracts`, `comments`, `chat_messages`, `chat_mutes`, `reports`, `coin_wallets`, `coin_transactions`, `author_royalties`, `announcements`, `activity`.
- **Storage bucket:** `covers` (public).
- **Edge functions (3):** `cms_stats`, `cms_contracted_authors`, `cms_finance` — all deployed, all verified live (see §5).
- **Seed (TEST data only):** 1 site (`test_site` — "TEST SITE — ForgeBase Port Test"), 1 author (`TEST Penulis Contoh`), 2 novels (1 seeded + 1 created by the E2E test), 2 banners, 3 settings rows, 1 coin transaction + 1 wallet, 1 chapter, 1 approved contract.
- **Test frontend:** `~/workspace/cms-sbmedia/forgebase-test/` — `index.html` (ForgeBase email/password login form, "VERSI UJI FORGEBASE" banner), `app.js` (original file with `api()` replaced by the ForgeBase adapter + ForgeBase login, `node --check` passes, zero references to Supabase/Google OAuth left), `style.css`, `assets/` unchanged. Serves over local HTTP (verified 200 for `index.html` and `app.js`).

## 3. CANNOT PORT — the honest list

1. **Google OAuth login.** ForgeBase has no OAuth, no identity providers, no way for an edge function to call Google. Login is downgraded to ForgeBase admin email + password. For the real CMS this is a security downgrade: the original restricts login to one Google account (`dewikarina036@gmail.com`); the port's admin is `admin@forgebase.local` with a password anyone with Railway access can see/reset.
2. **Multi-site credential vault.** The original CMS manages many sites, each with its own Supabase URL + keys stored as Edge secrets. ForgeBase has no secrets store, so a second real site (e.g. the real Nara Novel Supabase project) cannot be connected — the port only holds CMS data in its own single database.
3. **Service-role bypass / RLS.** ForgeBase has no row-level security and no privileged bypass. Its security model is: admin JWT for management, project API key for data. Anyone holding the project API key can read/write every table in the project. The original's `USING (false)` policies + service_role design has no equivalent.
4. **Audit log writes.** `cms_audit_log` / `activity` is written by the Edge on every admin action. On ForgeBase nothing writes it — the adapter would have to insert a row after every action, and it does not (only the table + read path exist).
5. **Cross-table cascades & multi-step atomicity.** No foreign keys, no transactions, no triggers exposed to the user. Delete-novel cascade, coin-grant atomicity, and report cleanup on novel delete are all lost.
6. **Per-site live data.** Banners/events/settings in the original are read from the *site's own* Supabase project, so the CMS edits what the live site shows. On ForgeBase the CMS edits only its own tables; nothing propagates to novel.sbmedia.my.id.
7. **Announcements fan-out.** Original writes one `notifications` row per user. The port writes one `announcements` row. No per-user notifications exist.

## 4. ForgeBase bugs found during the port (all reproduced live)

1. **Flaky connections on Railway free tier.** `RemoteDisconnected` / `IncompleteRead` mid-request on ~6 of ~40 calls. The server usually *did* execute the request before the connection dropped (tables `events`, `settings`, `comments`, `activity` and function `cms_stats` all existed after a "failed" call). Consequence: clients must treat a dropped connection as "unknown, verify before retrying" — a naive retry creates duplicates or 409s. Not strictly a ForgeBase code bug (likely Railway proxy), but it hit this port repeatedly.
2. **No ALTER TABLE.** A table created with wrong columns cannot be fixed except by dropping the whole table (`DELETE …/schema`, 204) and recreating it. Happened live with `comments`/`activity` (created with 2 columns by a retried request) — had to drop + recreate.
3. **jsonb plain-string insert → HTTP 500, no message.** `POST tables/settings` with `"value": "TEST SITE"` (a bare string into a `jsonb` column) returns `{"error":"internal server error"}` instead of 400. Workaround used in the port: JSON-encode strings (`"\"TEST SITE\""`) or store objects.
4. **DELETE/GET with `Content-Type: application/json` and no body → HTTP 500.** Reproduced: same DELETE works (200, `{"deleted":1}`) without the header, fails 500 with it. The test frontend's adapter was fixed to only send the header when a body exists. ForgeBase should ignore the header or return 400, not 500.

## 5. E2E test results — live ForgeBase, 2026-12-02 ~01:20–01:23 WIB

### A. curl, direct ForgeBase API (18/19 pass; the 1 "fail" is a wrong expectation in my script — upload returns 201, not 200)

| # | Check | Result |
|---|---|---|
| 1 | Admin login | PASS — token 251 chars |
| 2 | List sites | PASS 200 — 1 site (`test_site`) |
| 3 | List novels | PASS 200 — 1 novel |
| 4 | Create novel | PASS — id `583120f9-…` |
| 5 | List authors | PASS 200 — 1 author |
| 6 | List banners | PASS 200 — 1 banner |
| 7 | Create banner | PASS 201 |
| 8 | Get settings | PASS 200 — 2 rows |
| 9 | Edge `cms_stats` | PASS 200 — `{"novels":2,"authors":1,"banners":2,"events":0,"contracts_pending":0,…}` |
| 10 | Edge `cms_contracted_authors` | PASS 200 — `{"contracted_authors":[]}` (none yet at that point) |
| 11 | Edge `cms_finance` | PASS 200 — all zeros (before grant) |
| 12a | Coin grant: insert transaction | PASS 201 |
| 12b | Coin grant: create wallet | PASS 201 |
| 13a | Create chapter (bab 6, 3 koin) | PASS |
| 13b | Bulk price PATCH `chapter_number=gte.6` | PASS 200 — price became 5 |
| 14 | Settings string-as-JSON | PASS 201 |
| 15 | Storage upload to `covers` | PASS 201 (`{"path":"test-banner.txt","url":"/storage/v1/…","size":10}`) — script expected 200 |
| 16a | Create contract (pending) | PASS |
| 16b | Approve contract | PASS 200 — status `approved` |

### B. Node harness — the actual ported `api()` from `forgebase-test/app.js`, run against live

Loaded the real `app.js` in Node with DOM stubs, logged in as ForgeBase admin, called `api()` exactly as the UI does:

| `api()` path | Result |
|---|---|
| `/sites` | PASS — 1 site |
| `/novels` | PASS — 2 novels |
| `/authors` | PASS — 1 author (with novel_count/total_reads enrichment) |
| `/banners` | PASS — 2 banners |
| `/events` | PASS — 0 |
| `/settings` | PASS — `{"site_name":"TEST SITE","tagline":"TEST tagline","tagline2":"Halo dunia uji"}` |
| `/contracts/pending` | PASS — 0 |
| `/contracted-authors` | PASS — 1 (after the approved contract) |
| `/finance` | PASS — `{"coins_granted":100,"coin_value_rp":10000,"transactions":1,…}` |
| `/activity` | PASS — 0 |
| `/chat` | PASS — 0 |
| `/reports` | PASS — 0 |
| `/transactions` | PASS — 1 |
| `/royalties` | PASS — 0 |
| `/wallets` | PASS — 1 |
| `/comments` | PASS — 0 |
| Create + delete banner via `api()` | PASS — create 201, delete 200 (after fixing the Content-Type bug in the adapter, §4.4) |

Local HTTP check: `forgebase-test/index.html` → 200, `app.js` → 200, "VERSI UJI FORGEBASE" banner present.

## 6. Verdict — does ForgeBase really work like Supabase for this CMS?

**For the data layer: mostly yes. For the whole CMS: no — not yet.**

What the test proves: ForgeBase's core (projects, tables, auto REST CRUD with filter/sort/pagination/count, per-project auth, Storage upload, edge functions with 5s vm sandbox, realtime-capable tables) is real and works live, not a mock. A CMS that is mostly "list tables, create/edit/delete rows, a few aggregates" ports cleanly — 16 of 16 read paths and all the main write paths in the test frontend work against live ForgeBase, and the three aggregate edge functions work.

What it does not prove, and where the answer is no:

- The CMS's **identity model** (Google OAuth, one admin email, `cms_…` sessions) cannot be reproduced — login is strictly weaker.
- The CMS's **multi-site model** (one panel, many independent Supabase projects with their own credentials) cannot be reproduced — ForgeBase is one database per project, and there is no secrets vault to hold other sites' keys.
- The CMS's **integrity model** (service_role + RLS `USING (false)`, cascades, atomic multi-step grants, audit on every action) cannot be reproduced — no RLS, no FKs, no transactions, no audit writes.
- **Reliability on the free Railway host** is shaky: dropped connections mid-request (several times in one session) and ephemeral storage mean the live instance is a demo-grade host, not production hosting — though that is the host, not ForgeBase code.
- Two real ForgeBase bugs surfaced (jsonb 500, Content-Type 500) that Supabase/PostgREST would not have.

**Bottom line:** ForgeBase works like Supabase for the *simple* 80% of this CMS — CRUD over tables, auth, storage, small edge functions. It does **not** work like Supabase for the parts that made this CMS a CMS: Google login, managing other sites' Supabase projects, and server-side guarantees (RLS, cascades, atomicity, audit). Selling it as a full Supabase replacement for a buyer who wants to run *this* CMS on it would be dishonest without those gaps stated up front.
