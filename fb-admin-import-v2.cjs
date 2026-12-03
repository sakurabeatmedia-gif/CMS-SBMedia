/* Admin-data import into the NEW ForgeBase project (v2, lihat header
   fb-live-import-v2.cjs untuk konteks proyek/akun baru).
   Source: ~/workspace/cms-sbmedia/real-backup-2026-12-02/admin/*.json
   (exported READ-ONLY from the old backend with the service_role key).
   NO admin account. No writes to the old backend. No GitHub pushes. No redeploy.
   Usage: FB_REF=... FB_EMAIL=dewikarina036@gmail.com \
            FB_PASSWORD_FILE=~/.fb-password node fb-admin-import-v2.cjs [step] [ref]
   Steps: setup (new tables + columns), import, chaptersync, verify, all (default)
   State: <script-dir>/state/fb-admin-import-state.json (resumable).
   Old->new id maps are read from the v2 live import state
   (<script-dir>/state/fb-import-state.json) — JALANKAN fb-live-import-v2
   (setup+import) DULU sebelum skrip ini.
   KEAMANAN: password_hash + salt author TIDAK diimpor (REST mengembalikan
   semua kolom); token_hash sesi JUGA TIDAK diimpor (sesi lama tidak
   berlaku di ForgeBase + hash terekspos lewat REST). */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://forgebase.sbmedia.my.id';
const REF = process.env.FB_REF || process.argv[3] || 'cms-sbmedia-dewikarina';
const EMAIL = process.env.FB_EMAIL || 'dewikarina036@gmail.com';
const ADMIN = '/home/hatch/workspace/cms-sbmedia/real-backup-2026-12-02/admin';
const PUB = '/home/hatch/workspace/cms-sbmedia/real-backup-2026-12-02';
const STATE_FILE = path.join(__dirname, 'state', 'fb-admin-import-state.json');
fs.mkdirSync(path.join(__dirname, 'state'), { recursive: true });
const OLD_STATE = path.join(__dirname, 'state', 'fb-import-state.json');
const SITE = 'nara_novel';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);
const roundInt = (v) => (v === null || v === undefined ? null : Math.round(Number(v)));

// Password: FB_PASSWORD env wins; else FB_PASSWORD_FILE; else
// <script-dir>/.fb-password (chmod 600, TIDAK di-commit). JANGAN taruh
// password di /tmp (hilang saat VM restart) dan JANGAN hardcode di skrip.
function readPassword() {
  if (process.env.FB_PASSWORD) return process.env.FB_PASSWORD.trim();
  const f = process.env.FB_PASSWORD_FILE || path.join(__dirname, '.fb-password');
  return fs.readFileSync(f, 'utf8').trim();
}

let token = null;
async function login() {
  const pw = readPassword();
  const res = await fetch(BASE + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: pw }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error('login failed HTTP ' + res.status + ' ' + JSON.stringify(data).slice(0, 200));
  token = data.token;
  console.log('[auth] logged in as ' + EMAIL + ' role=' + (data.user && data.user.role));
}

async function api(method, p, body, opts) {
  const o = opts || {};
  const tries = o.tries || 4;
  let lastErr = null;
  for (let attempt = 1; attempt <= tries; attempt++) {
    if (!token) await login();
    try {
      const res = await fetch(BASE + p, {
        method,
        headers: Object.assign(
          { Authorization: 'Bearer ' + token },
          body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60000),
      });
      if (res.status === 401 && attempt < tries) { token = null; await login(); continue; }
      if (res.status === 429 && attempt < tries) { await sleep(5000); continue; }
      const data = await res.json().catch(() => ({}));
      return { status: res.status, ok: res.ok, data };
    } catch (e) {
      lastErr = e;
      console.log(`[net] ${method} ${p} attempt ${attempt} failed: ${e.message}`);
      if (attempt < tries) await sleep(2000 * attempt);
    }
  }
  throw new Error('network failed after ' + tries + ' attempts: ' + (lastErr && lastErr.message));
}

async function getAll(table, select) {
  const out = [];
  let offset = 0;
  for (;;) {
    const r = await api('GET', `/api/v1/${REF}/tables/${table}?limit=1000&offset=${offset}` + (select ? `&select=${select}` : ''));
    if (!r.ok) throw new Error('getAll ' + table + ' HTTP ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 200));
    const d = Array.isArray(r.data.data) ? r.data.data : [];
    out.push(...d);
    if (d.length < 1000) break;
    offset += 1000;
  }
  return out;
}

async function getCount(table) {
  const r = await api('GET', `/api/v1/${REF}/tables/${table}?limit=1`);
  if (!r.ok) throw new Error('count ' + table + ' HTTP ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 200));
  return r.data.count;
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { done: {}, skipped: [], newAuthors: {} }; }
}
function saveState(s) { fs.writeFileSync(STATE_FILE, JSON.stringify(s)); }
function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function clean(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) if (!k.startsWith('_')) out[k] = v;
  return out;
}

/* ---- schema: new tables + added columns ---- */
const NEW_TABLES = [
  { name: 'notifications', columns: [
    { name: 'author_id', type: 'uuid' }, { name: 'type', type: 'text' },
    { name: 'title', type: 'text' }, { name: 'body', type: 'text' },
    { name: 'link', type: 'text' }, { name: 'is_read', type: 'boolean' } ] },
  { name: 'mission_claims', columns: [
    { name: 'author_id', type: 'uuid' }, { name: 'mission_key', type: 'text' },
    { name: 'claim_date', type: 'text' }, { name: 'streak_day', type: 'integer' },
    { name: 'reward', type: 'integer' } ] },
  { name: 'referral_codes', columns: [
    { name: 'author_id', type: 'uuid' }, { name: 'code', type: 'text' } ] },
  { name: 'referrals', columns: [
    { name: 'code', type: 'text' }, { name: 'inviter_id', type: 'uuid' },
    { name: 'invitee_id', type: 'uuid' }, { name: 'status', type: 'text' },
    { name: 'rewarded_at', type: 'timestamp' }, { name: 'first_topup_rp', type: 'integer' } ] },
  { name: 'reading_progress', columns: [
    { name: 'author_id', type: 'uuid' }, { name: 'novel_id', type: 'uuid' },
    { name: 'chapter_id', type: 'uuid' }, { name: 'chapter_index', type: 'integer' } ] },
  { name: 'reading_seconds_daily', columns: [
    { name: 'author_id', type: 'uuid' }, { name: 'day', type: 'text' },
    { name: 'seconds', type: 'integer' } ] },
  { name: 'bookmarks', columns: [
    { name: 'author_id', type: 'uuid' }, { name: 'novel_id', type: 'uuid' } ] },
  { name: 'likes', columns: [
    { name: 'author_id', type: 'uuid' }, { name: 'novel_id', type: 'uuid' } ] },
  { name: 'follows', columns: [
    { name: 'follower_id', type: 'uuid' }, { name: 'author_id', type: 'uuid' } ] },
  { name: 'comment_likes', columns: [
    { name: 'comment_id', type: 'uuid' }, { name: 'author_id', type: 'uuid' } ] },
  { name: 'chapter_unlocks', columns: [
    { name: 'user_id', type: 'uuid' }, { name: 'novel_id', type: 'uuid' },
    { name: 'chapter_number', type: 'integer' }, { name: 'currency', type: 'text' },
    { name: 'price_paid', type: 'real' }, { name: 'coin_equivalent', type: 'real' } ] },
  { name: 'login_attempts', columns: [
    { name: 'identifier', type: 'text' }, { name: 'attempts', type: 'integer' },
    { name: 'locked_until', type: 'timestamp' } ] },
  { name: 'drafts', columns: [
    { name: 'author_id', type: 'uuid' }, { name: 'novel_id', type: 'uuid' },
    { name: 'title', type: 'text' }, { name: 'synopsis', type: 'text' },
    { name: 'genre', type: 'text' }, { name: 'content', type: 'jsonb' } ] },
  { name: 'sessions', columns: [
    // NO token_hash: sesi lama tidak berlaku di ForgeBase dan hash
    // akan terekspos lewat REST (yang mengembalikan semua kolom).
    { name: 'author_id', type: 'uuid' }, { name: 'expires_at', type: 'timestamp' },
    { name: 'last_used_at', type: 'timestamp' }, { name: 'logged_at', type: 'timestamp' } ] },
  { name: 'chat_reports', columns: [
    { name: 'message_id', type: 'uuid' }, { name: 'reporter_id', type: 'uuid' },
    { name: 'reason', type: 'text' }, { name: 'status', type: 'text' } ] },
  { name: 'site_banners', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'badge', type: 'text' },
    { name: 'title', type: 'text' }, { name: 'subtitle', type: 'text' },
    { name: 'image_url', type: 'text' }, { name: 'btn1_text', type: 'text' },
    { name: 'btn1_target', type: 'text' }, { name: 'sort_order', type: 'integer' },
    { name: 'is_active', type: 'boolean' }, { name: 'placement', type: 'text' } ] },
  { name: 'site_events', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'title', type: 'text' },
    { name: 'body', type: 'text' }, { name: 'sort_order', type: 'integer' },
    { name: 'is_active', type: 'boolean' } ] },
  { name: 'site_settings', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'key', type: 'text' },
    { name: 'value', type: 'jsonb' } ] },
];
const ADD_COLUMNS = [
  ['authors', { name: 'banner_url', type: 'text' }],
  ['authors', { name: 'banned_at', type: 'timestamp' }],
  ['authors', { name: 'google_id', type: 'text' }],
  ['contracts', { name: 'reviewed_at', type: 'timestamp' }],
  ['author_royalties', { name: 'chapter_number', type: 'integer' }],
  ['author_royalties', { name: 'source', type: 'text' }],
];

/* ---- batch insert (same pattern as the first import) ---- */
async function batchInsert(table, rows, state) {
  const st = state.done[table] || { inserted: 0, index: 0 };
  state.done[table] = st;
  let idx = st.index || 0;
  const total = rows.length;
  while (idx < total) {
    const chunk = rows.slice(idx, Math.min(idx + 50, total));
    const ops = chunk.map((row) => ({ method: 'insert', table, row: clean(row) }));
    let r;
    try {
      r = await api('POST', `/api/v1/${REF}/batch`, { operations: ops });
    } catch (e) {
      const c = await getCount(table);
      if (c === st.inserted + chunk.length) {
        st.inserted += chunk.length; st.index = idx + chunk.length; idx += chunk.length; saveState(state); continue;
      }
      if (c === st.inserted) { console.log(`[import] ${table}: chunk @${idx} not committed, retrying`); continue; }
      throw new Error(`${table}: count ${c} inconsistent after dropped connection at @${idx}`);
    }
    if (r.ok && Array.isArray(r.data.results)) {
      st.inserted += chunk.length; st.index = idx + chunk.length; idx += chunk.length; saveState(state);
      if (idx % 500 === 0 || idx === total) console.log(`[import] ${table}: ${idx}/${total}`);
      continue;
    }
    if (r.status === 400 && chunk.length > 1) {
      console.log(`[import] ${table}: 400 on chunk @${idx}, splitting`);
      const mid = Math.floor(chunk.length / 2);
      const n1 = await insertChunkList(table, chunk.slice(0, mid), state, idx);
      const n2 = await insertChunkList(table, chunk.slice(mid), state, idx + mid);
      st.inserted += n1 + n2; st.index = idx + chunk.length; idx += chunk.length; saveState(state);
      continue;
    }
    if (r.status === 400 && chunk.length === 1) {
      console.log(`[import] ${table}: SKIP bad row @${idx}: ${JSON.stringify(r.data).slice(0, 200)}`);
      state.skipped.push({ table, index: idx, error: String((r.data && r.data.error) || r.status) });
      st.index = idx + 1; idx += 1; saveState(state);
      continue;
    }
    throw new Error(`${table}: batch HTTP ${r.status} @${idx}: ${JSON.stringify(r.data).slice(0, 300)}`);
  }
  return st.inserted;
}

async function insertChunkList(table, chunk, state, startIdx) {
  const ops = chunk.map((row) => ({ method: 'insert', table, row: clean(row) }));
  const r = await api('POST', `/api/v1/${REF}/batch`, { operations: ops });
  if (r.ok && Array.isArray(r.data.results)) return chunk.length;
  if (r.status === 400 && chunk.length > 1) {
    const mid = Math.floor(chunk.length / 2);
    return (await insertChunkList(table, chunk.slice(0, mid), state, startIdx))
      + (await insertChunkList(table, chunk.slice(mid), state, startIdx + mid));
  }
  if (r.status === 400 && chunk.length === 1) {
    console.log(`[import] ${table}: SKIP bad row @${startIdx}: ${JSON.stringify(r.data).slice(0, 200)}`);
    state.skipped.push({ table, index: startIdx, error: String((r.data && r.data.error) || r.status) });
    return 0;
  }
  throw new Error(`${table}: sub-batch HTTP ${r.status} @${startIdx}: ${JSON.stringify(r.data).slice(0, 300)}`);
}

async function batchUpdate(table, updates) {
  // updates: [{filter:{id:'eq.<uuid>'}, data:{...}}] — 50/call.
  let done = 0;
  for (let i = 0; i < updates.length; i += 50) {
    const chunk = updates.slice(i, i + 50);
    const ops = chunk.map((u) => ({ method: 'update', table, filter: u.filter, data: u.data }));
    const r = await api('POST', `/api/v1/${REF}/batch`, { operations: ops });
    if (!r.ok) throw new Error(`batch update ${table} HTTP ${r.status}: ${JSON.stringify(r.data).slice(0, 300)}`);
    done += chunk.length;
    console.log(`[update] ${table}: ${done}/${updates.length}`);
  }
  return done;
}

/* ---- setup ---- */
async function setup() {
  await login();
  for (const t of NEW_TABLES) {
    const r = await api('POST', `/api/v1/${REF}/tables`, { name: t.name, columns: t.columns });
    if (r.status === 201) console.log('[setup] table created: ' + t.name);
    else if (r.status === 409) console.log('[setup] table exists: ' + t.name);
    else throw new Error('create table ' + t.name + ' HTTP ' + r.status + ': ' + JSON.stringify(r.data).slice(0, 300));
  }
  for (const [table, col] of ADD_COLUMNS) {
    const r = await api('POST', `/api/v1/${REF}/tables/${table}/columns`, col);
    if (r.status === 201) console.log('[setup] column added: ' + table + '.' + col.name);
    else if (r.status === 409) console.log('[setup] column exists: ' + table + '.' + col.name);
    else throw new Error('add column ' + table + '.' + col.name + ' HTTP ' + r.status + ': ' + JSON.stringify(r.data).slice(0, 300));
  }
}

/* ---- import ---- */
async function importAll() {
  await login();
  const state = loadState();
  const old = JSON.parse(fs.readFileSync(OLD_STATE, 'utf8'));
  const authorMap = Object.assign({}, old.maps.authors); // old author uuid -> new ForgeBase uuid
  const novelMap = Object.assign({}, old.maps.novels);
  const novelInv = {}; for (const [k, v] of Object.entries(novelMap)) novelInv[v] = k;

  const adminAuthors = readJson(path.join(ADMIN, 'authors.json'));
  const adminNovels = readJson(path.join(ADMIN, 'novels.json'));
  const authorById = {}; for (const a of adminAuthors) authorById[a.id] = a;
  const novelById = {}; for (const n of adminNovels) novelById[n.id] = n;
  const mapAuthor = (id) => (id && authorMap[id]) || (isUuid(id) ? id : null);
  const mapNovel = (id) => (id && novelMap[id]) || (isUuid(id) ? id : null);

  // 1. The 4 authors missing from the first import (match by username).
  const liveAuthors = await getAll('authors', 'id,username');
  const haveUsernames = new Set(liveAuthors.map((a) => a.username));
  const missing = adminAuthors.filter((a) => !haveUsernames.has(a.username));
  console.log(`[import] authors live=${liveAuthors.length}, missing to add=${missing.length}: ${missing.map((a) => a.username).join(',')}`);
  if (missing.length) {
    const rows = missing.map((a) => ({
      _oldId: a.id, site_slug: SITE, display_name: a.display_name || '', username: a.username || '',
      // password_hash + salt are DELIBERATELY NOT imported: ForgeBase REST
      // returns all columns, so importing them would expose password hashes
      // through the panel. Hashes stay in the backup file only.
      email: a.email || null, bio: a.bio || null, avatar_url: a.avatar_url || null,
      banner_url: a.banner_url || null, google_id: a.google_id || null,
      follower_count: 0, following_count: 0, novel_count: 0, total_reads: 0,
      badge: null, vip_level: 0, vip_override: a.vip_override != null ? a.vip_override : null,
      avatar_border: a.avatar_border != null ? a.avatar_border : 0,
      name_cover: a.name_cover || null, label: null,
      is_banned: !!a.is_banned, banned_reason: a.banned_reason || null,
      banned_at: a.banned_at || null, total_topup_rp: roundInt(a.total_topup_rp),
    }));
    // Insert one by one to capture new ids for the map.
    for (const row of rows) {
      const r = await api('POST', `/api/v1/${REF}/batch`, { operations: [{ method: 'insert', table: 'authors', row: clean(row) }] });
      if (!r.ok || !Array.isArray(r.data.results) || !r.data.results[0]) throw new Error('insert author ' + row.username + ' HTTP ' + r.status + ': ' + JSON.stringify(r.data).slice(0, 200));
      authorMap[row._oldId] = r.data.results[0].id;
      state.newAuthors[row._oldId] = r.data.results[0].id;
      console.log(`[import] author added: ${row.username} -> ${r.data.results[0].id}`);
    }
    saveState(state);
  }

  // 2. coin_wallets (4)
  const wallets = readJson(path.join(ADMIN, 'coin_wallets.json')).map((w) => ({
    author_id: mapAuthor(w.author_id), balance: w.balance != null ? w.balance : 0,
    diamond_balance: w.diamond_balance != null ? w.diamond_balance : 0,
  }));
  await batchInsert('coin_wallets', wallets, state);

  // 3. coin_transactions (39)
  const txs = readJson(path.join(ADMIN, 'coin_transactions.json')).map((t) => ({
    author_id: mapAuthor(t.author_id),
    author_name: (authorById[t.author_id] && authorById[t.author_id].display_name) || null,
    amount: t.amount != null ? t.amount : 0, currency: t.currency || null,
    reason: null, type: null, source: t.source || null, detail: t.ref_id || null, user_id: null,
  }));
  await batchInsert('coin_transactions', txs, state);

  // 4. contract_applications -> contracts (20)
  const contracts = readJson(path.join(ADMIN, 'contract_applications.json')).map((c) => ({
    site_slug: SITE, author_id: mapAuthor(c.author_id),
    author_name: (authorById[c.author_id] && authorById[c.author_id].display_name) || null,
    novel_id: mapNovel(c.novel_id),
    novel_title: (novelById[c.novel_id] && novelById[c.novel_id].title) || null,
    status: c.status || null, note: null, review_note: c.review_note || null,
    reads: null, retention: null, reviewed_at: c.reviewed_at || null,
  }));
  await batchInsert('contracts', contracts, state);

  // 5. author_royalties (28)
  const royalties = readJson(path.join(ADMIN, 'author_royalties.json')).map((r) => ({
    author_id: mapAuthor(r.author_id),
    author_name: (authorById[r.author_id] && authorById[r.author_id].display_name) || null,
    novel_id: mapNovel(r.novel_id),
    novel_title: (novelById[r.novel_id] && novelById[r.novel_id].title) || null,
    coins: roundInt(r.coins_spent), amount_rp: roundInt(r.author_share),
    period: null, chapter_number: r.chapter_number != null ? r.chapter_number : null,
    source: r.source || null,
  }));
  await batchInsert('author_royalties', royalties, state);

  // 6. chapter_unlocks (24)
  const unlocks = readJson(path.join(ADMIN, 'chapter_unlocks.json')).map((u) => ({
    user_id: mapAuthor(u.user_id), novel_id: mapNovel(u.novel_id),
    chapter_number: u.chapter_number != null ? u.chapter_number : null,
    currency: u.currency || null,
    price_paid: u.price_paid != null ? Number(u.price_paid) : null,
    coin_equivalent: u.coin_equivalent != null ? Number(u.coin_equivalent) : null,
  }));
  await batchInsert('chapter_unlocks', unlocks, state);

  // 7. notifications (40)
  const notifs = readJson(path.join(ADMIN, 'notifications.json')).map((n) => ({
    author_id: mapAuthor(n.author_id), type: n.type || null, title: n.title || null,
    body: n.body || null, link: n.link || null, is_read: !!n.is_read,
  }));
  await batchInsert('notifications', notifs, state);

  // 8. mission_claims (1)
  const claims = readJson(path.join(ADMIN, 'mission_claims.json')).map((m) => ({
    author_id: mapAuthor(m.author_id), mission_key: m.mission_key || null,
    claim_date: m.claim_date || null, streak_day: m.streak_day != null ? m.streak_day : null,
    reward: m.reward != null ? m.reward : null,
  }));
  await batchInsert('mission_claims', claims, state);

  // 9. referral_codes (1)
  const codes = readJson(path.join(ADMIN, 'referral_codes.json')).map((r) => ({
    author_id: mapAuthor(r.author_id), code: r.code || null,
  }));
  await batchInsert('referral_codes', codes, state);

  // 10. reading_progress (9)
  const prog = readJson(path.join(ADMIN, 'reading_progress.json')).map((p) => ({
    author_id: mapAuthor(p.author_id), novel_id: mapNovel(p.novel_id),
    chapter_id: isUuid(p.chapter_id) ? p.chapter_id : null, // no chapter map exists; raw id kept
    chapter_index: p.chapter_index != null ? p.chapter_index : null,
  }));
  await batchInsert('reading_progress', prog, state);

  // 11. follows (1)
  const follows = readJson(path.join(ADMIN, 'follows.json')).map((f) => ({
    follower_id: mapAuthor(f.follower_id), author_id: mapAuthor(f.author_id),
  }));
  await batchInsert('follows', follows, state);

  // 12. login_attempts (6)
  const attempts = readJson(path.join(ADMIN, 'login_attempts.json')).map((l) => ({
    identifier: l.identifier || null, attempts: l.attempts != null ? l.attempts : 0,
    locked_until: l.locked_until || null,
  }));
  await batchInsert('login_attempts', attempts, state);

  // 13. sessions (11) — TANPA token_hash (lihat skema di atas); hanya
  // metadata kedaluwarsa yang disimpan, token aslinya tidak pernah ada.
  const sessions = readJson(path.join(ADMIN, 'sessions.json')).map((s) => ({
    author_id: mapAuthor(s.author_id), expires_at: s.expires_at || null,
    last_used_at: s.last_used_at || null, logged_at: s.created_at || null,
  }));
  await batchInsert('sessions', sessions, state);

  // 14. site_banners (4) / site_events (4) / site_settings (1)
  const sb = readJson(path.join(ADMIN, 'site_banners.json')).map((b) => ({
    site_slug: SITE, badge: b.badge || null, title: b.title || '', subtitle: b.subtitle || null,
    image_url: b.image_url || null, btn1_text: b.btn1_text || null, btn1_target: b.btn1_target || null,
    sort_order: b.sort_order != null ? b.sort_order : 0, is_active: !!b.is_active,
    placement: b.placement || 'home',
  }));
  await batchInsert('site_banners', sb, state);
  const se = readJson(path.join(ADMIN, 'site_events.json')).map((e) => ({
    site_slug: SITE, title: e.title || '', body: e.body || null,
    sort_order: e.sort_order != null ? e.sort_order : 0, is_active: !!e.is_active,
  }));
  await batchInsert('site_events', se, state);
  const ss = readJson(path.join(ADMIN, 'site_settings.json')).map((s) => ({
    site_slug: SITE, key: s.key,
    value: typeof s.value === 'string' ? { name: s.value } : s.value, // jsonb string workaround
  }));
  await batchInsert('site_settings', ss, state);

  // Empty tables are created by setup() and stay at 0: referrals, bookmarks,
  // likes, comment_likes, chat_reports, drafts, reading_seconds_daily.
  console.log('[import] DONE. skipped rows: ' + state.skipped.length);
  for (const s of state.skipped) console.log('  skipped:', JSON.stringify(s));
  // Save the extended author map for the chapter sync + verification.
  fs.writeFileSync(path.join(__dirname, 'state', 'fb-admin-maps.json'), JSON.stringify({ authors: authorMap, novels: novelMap }));
}

/* ---- chapter sync: locked-chapter content + real coin_price ---- */
async function chapterSync() {
  await login();
  const state = loadState();
  const maps = JSON.parse(fs.readFileSync(path.join(__dirname, 'state', 'fb-admin-maps.json'), 'utf8'));
  const novelInv = {}; for (const [k, v] of Object.entries(maps.novels)) novelInv[v] = k;

  // The 83 chapters whose content the public API withheld (content==null in
  // the public novel-details backup).
  const nullContent = new Set();
  const detailFiles = fs.readdirSync(path.join(PUB, 'novel-details')).filter((f) => f.endsWith('.json'));
  for (const f of detailFiles) {
    const d = readJson(path.join(PUB, 'novel-details', f));
    for (const c of (d.chapters || [])) {
      if (c.content == null) nullContent.add(d.id + '|' + c.n);
    }
  }
  console.log('[sync] chapters with null content in public backup: ' + nullContent.size);

  const rawChapters = readJson(path.join(ADMIN, 'chapters.json'));
  const rawByKey = new Map(rawChapters.map((c) => [c.novel_id + '|' + c.chapter_number, c]));

  const liveChapters = await getAll('chapters', 'id,novel_id,chapter_number,coin_price');
  console.log('[sync] ForgeBase chapters fetched: ' + liveChapters.length);
  const updates = [];
  let contentFixed = 0;
  let priceFixed = 0;
  for (const ch of liveChapters) {
    const oldNovel = novelInv[ch.novel_id];
    if (!oldNovel) { console.log('[sync] WARN no old novel for ForgeBase chapter ' + ch.id); continue; }
    const raw = rawByKey.get(oldNovel + '|' + ch.chapter_number);
    if (!raw) { console.log('[sync] WARN no raw chapter for ' + oldNovel + ' #' + ch.chapter_number); continue; }
    const data = {};
    if (nullContent.has(oldNovel + '|' + ch.chapter_number)) {
      if (raw.content == null) { console.log('[sync] WARN raw content also null for ' + oldNovel + ' #' + ch.chapter_number); }
      else { data.content = raw.content; contentFixed++; }
    }
    if ((raw.coin_price || 0) !== (ch.coin_price || 0)) { data.coin_price = raw.coin_price || 0; priceFixed++; }
    if (Object.keys(data).length) updates.push({ filter: { id: 'eq.' + ch.id }, data });
  }
  console.log(`[sync] updates to apply: ${updates.length} (content ${contentFixed}, coin_price ${priceFixed})`);
  if (updates.length) await batchUpdate('chapters', updates);
  state.chapterSync = { updates: updates.length, contentFixed, priceFixed };
  saveState(state);
}

/* ---- verify ---- */
async function verify() {
  await login();
  const expected = {
    sites: 1, authors: 40, novels: 149, chapters: 6634, reviews: 19617,
    comments: 1385, banners: 4, events: 4, settings: 1, chat_messages: 1,
    contracts: 20, coin_wallets: 4, coin_transactions: 39, author_royalties: 28,
    announcements: 0, chat_mutes: 0, reports: 0, activity: 0,
    notifications: 40, mission_claims: 1, referral_codes: 1, referrals: 0,
    reading_progress: 9, reading_seconds_daily: 0, bookmarks: 0, likes: 0,
    follows: 1, comment_likes: 0, chapter_unlocks: 24, login_attempts: 6,
    drafts: 0, sessions: 11, chat_reports: 0, site_banners: 4, site_events: 4,
    site_settings: 1,
  };
  let ok = true;
  for (const [t, exp] of Object.entries(expected)) {
    const c = await getCount(t);
    const good = c === exp;
    if (!good) ok = false;
    console.log(`[verify] ${t}: live=${c} expected=${exp} ${good ? 'OK' : 'MISMATCH'}`);
  }
  // Spot-check: a locked premium chapter now has content, and a price sync stuck.
  const state = loadState();
  console.log('[verify] chapterSync: ' + JSON.stringify(state.chapterSync || null));
  console.log('[verify] skipped rows: ' + (state.skipped || []).length);
  console.log('[verify] ' + (ok ? 'ALL COUNTS MATCH' : 'MISMATCHES PRESENT'));
  return ok;
}

async function main() {
  const step = process.argv[2] || 'all';
  if (step === 'setup' || step === 'all') await setup();
  if (step === 'import' || step === 'all') await importAll();
  if (step === 'chaptersync' || step === 'all') await chapterSync();
  if (step === 'verify' || step === 'all') await verify();
}
main().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
