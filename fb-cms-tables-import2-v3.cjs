/* ForgeBase live import - last 4 CMS tables into the NEW project (v3)
   Source: real-backup-2026-12-02/admin/*.json (read-only export from the old backend):
     cms_admins.json   1 row  (dewikarina036@gmail.com)
     cms_banners.json  0 rows (empty table)
     cms_events.json   0 rows (empty table)
     cms_sessions.json 10 rows - diimpor TANPA token_hash (sesi cms_... tidak
     berlaku di ForgeBase; hash akan terekspos lewat REST yang mengembalikan
     semua kolom). Hanya admin_email + expires_at + created_at yang disimpan.
   v3 vs v2: NO login at all - auth = service key (fbk_...) from
   .forgebase-new-project.json as header `apikey:` on every call.
   The `setup` step is DISABLED: tables are created by Agent A via the
   console; step `preflight` checks they exist and FAILS with the missing
   list before importing.
   Usage: [FB_REF=...] node fb-cms-tables-import2-v3.cjs [preflight|import|verify|all] [ref]
   State: <script-dir>/state/fb-cms-tables-state2-v3.json (resumable). */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://forgebase.sbmedia.my.id';
// v3 auth: service key (fbk_...) from .forgebase-new-project.json (chmod 600).
// NO login, NO password, NO console JWT anywhere in this script.
// The service key is enough for REST/batch reads+writes; it CANNOT create
// tables/buckets/functions (those need a console JWT - Agent A / console).
const CONFIG_FILE = path.join(__dirname, '.forgebase-new-project.json');
function loadConfig() {
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); }
  catch (e) { throw new Error('v3: cannot read project config ' + CONFIG_FILE + ' (' + e.message + ') - save ref + apiKey there first'); }
  if (!cfg || typeof cfg.apiKey !== 'string' || !cfg.apiKey.startsWith('fbk_'))
    throw new Error('v3: ' + CONFIG_FILE + ' has no valid service apiKey (fbk_...)');
  return cfg;
}
const CONFIG = loadConfig();
const REF = process.env.FB_REF || process.argv[3] || CONFIG.ref || 'cms-sbmedia-dewikarina';
const API_KEY = CONFIG.apiKey;
const ADMIN_DIR = '/home/hatch/workspace/cms-sbmedia/real-backup-2026-12-02/admin';
const STATE_FILE = path.join(__dirname, 'state', 'fb-cms-tables-state2-v3.json');
fs.mkdirSync(path.join(__dirname, 'state'), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));



async function api(method, p, body, opts) {
  const o = opts || {};
  const tries = o.tries || 4;
  let lastErr = null;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(BASE + p, {
        method,
        headers: Object.assign(
          { apikey: API_KEY },
          body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60000),
      });
      if (res.status === 401) throw new Error('auth 401: service key rejected for ' + method + ' ' + p + ' - check apiKey in .forgebase-new-project.json and REF=' + REF);
      if (res.status === 429 && attempt < tries) {
        console.log('[rate] 429 -> wait 5s');
        await sleep(5000);
        continue;
      }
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

async function getCount(table) {
  const r = await api('GET', `/api/v1/${REF}/tables/${table}?limit=1`);
  if (!r.ok) throw new Error('count ' + table + ' HTTP ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 200));
  return r.data.count;
}

/* ---------------- schema (from 20261201_cms_init.sql - old backend
   + 20261201_cms_banners_events.sql, adapted to ForgeBase REST)
   - id is server-generated (REST cannot set id): original UUIDs are NOT
     preserved; the source id is not stored anywhere.
   - created_at is RESERVED by ForgeBase (auto now(), insert rejects it as
     unknown column), so the original created_at lives in logged_at.
   - No jsonb columns in these 4 tables, so no jsonb workaround needed.
   - updated_at (banners/events) omitted: 0 rows, and ForgeBase manages its
     own updated_at; the column would be empty anyway. ---------------- */
const TABLES = [
  { name: 'cms_admins', columns: [
    { name: 'email', type: 'text' }, { name: 'display_name', type: 'text' },
    { name: 'logged_at', type: 'timestamp' } ] },
  { name: 'cms_banners', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'title', type: 'text' },
    { name: 'description', type: 'text' }, { name: 'image_url', type: 'text' },
    { name: 'link_url', type: 'text' }, { name: 'sort_order', type: 'integer' },
    { name: 'is_active', type: 'boolean' }, { name: 'starts_at', type: 'timestamp' },
    { name: 'ends_at', type: 'timestamp' }, { name: 'logged_at', type: 'timestamp' } ] },
  { name: 'cms_events', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'title', type: 'text' },
    { name: 'description', type: 'text' }, { name: 'image_url', type: 'text' },
    { name: 'link_url', type: 'text' }, { name: 'sort_order', type: 'integer' },
    { name: 'is_active', type: 'boolean' }, { name: 'starts_at', type: 'timestamp' },
    { name: 'ends_at', type: 'timestamp' }, { name: 'logged_at', type: 'timestamp' } ] },
  { name: 'cms_sessions', columns: [
    // NO token_hash (alasan di header): sesi lama tidak berlaku + REST
    // mengembalikan semua kolom sehingga hash terekspos.
    { name: 'admin_email', type: 'text' },
    { name: 'expires_at', type: 'timestamp' }, { name: 'logged_at', type: 'timestamp' } ] },
];

function loadJson(name) {
  return JSON.parse(fs.readFileSync(`${ADMIN_DIR}/${name}.json`, 'utf8'));
}

function buildRows() {
  const admins = loadJson('cms_admins');
  const sessions = loadJson('cms_sessions');
  const banners = loadJson('cms_banners');
  const events = loadJson('cms_events');
  return {
    admins: admins.map((r) => ({
      email: r.email, display_name: r.display_name, logged_at: r.created_at,
    })),
    sessions: sessions.map((r) => ({
      admin_email: r.admin_email,
      expires_at: r.expires_at, logged_at: r.created_at,
    })),
    banners, events,
    raw: { admins, sessions },
  };
}

/* ---------------- state ---------------- */
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { done: {}, skipped: [] }; }
}
function saveState(s) { fs.writeFileSync(STATE_FILE, JSON.stringify(s)); }

/* Batch insert with split-on-400 and count-verify after a network failure
   (same pattern as fb-live-import.cjs / fb-cms-tables-import.cjs). */
async function batchInsert(table, rows, state) {
  const st = state.done[table] || { inserted: 0, index: 0 };
  state.done[table] = st;
  let idx = st.index || 0;
  const total = rows.length;
  while (idx < total) {
    const chunk = rows.slice(idx, Math.min(idx + 50, total));
    const ops = chunk.map((row) => ({ method: 'insert', table, row }));
    let r;
    try {
      r = await api('POST', `/api/v1/${REF}/batch`, { operations: ops });
    } catch (e) {
      const c = await getCount(table);
      if (c === st.inserted + chunk.length) {
        console.log(`[import] ${table}: chunk @${idx} committed despite dropped connection`);
        st.inserted += chunk.length; st.index = idx + chunk.length; idx += chunk.length;
        saveState(state); continue;
      }
      if (c === st.inserted) { console.log(`[import] ${table}: chunk @${idx} not committed, retrying`); continue; }
      throw new Error(`${table}: count ${c} inconsistent after dropped connection at @${idx} (expected ${st.inserted} or ${st.inserted + chunk.length})`);
    }
    if (r.ok && Array.isArray(r.data.results)) {
      st.inserted += chunk.length; st.index = idx + chunk.length; idx += chunk.length;
      saveState(state);
      if (idx % 50 === 0 || idx === total) console.log(`[import] ${table}: ${idx}/${total}`);
      continue;
    }
    if (r.status === 400 && chunk.length > 1) {
      console.log(`[import] ${table}: 400 on chunk @${idx} (${String((r.data && r.data.error) || '').slice(0, 120)}), splitting`);
      const mid = Math.floor(chunk.length / 2);
      const n1 = await insertChunkList(table, chunk.slice(0, mid), state, idx);
      const n2 = await insertChunkList(table, chunk.slice(mid), state, idx + mid);
      st.inserted += n1 + n2; st.index = idx + chunk.length; idx += chunk.length;
      saveState(state); continue;
    }
    if (r.status === 400 && chunk.length === 1) {
      console.log(`[import] ${table}: SKIP bad row @${idx}: ${JSON.stringify(r.data).slice(0, 200)}`);
      state.skipped.push({ table, index: idx, error: String((r.data && r.data.error) || r.status) });
      st.index = idx + 1; idx += 1; saveState(state); continue;
    }
    throw new Error(`${table}: batch HTTP ${r.status} @${idx}: ${JSON.stringify(r.data).slice(0, 300)}`);
  }
}

async function insertChunkList(table, chunk, state, startIdx) {
  const ops = chunk.map((row) => ({ method: 'insert', table, row }));
  const r = await api('POST', `/api/v1/${REF}/batch`, { operations: ops });
  if (r.ok && Array.isArray(r.data.results)) return chunk.length;
  if (r.status === 400 && chunk.length > 1) {
    const mid = Math.floor(chunk.length / 2);
    const n1 = await insertChunkList(table, chunk.slice(0, mid), state, startIdx);
    const n2 = await insertChunkList(table, chunk.slice(mid), state, startIdx + mid);
    return n1 + n2;
  }
  if (r.status === 400 && chunk.length === 1) {
    console.log(`[import] ${table}: SKIP bad row @${startIdx}: ${JSON.stringify(r.data).slice(0, 200)}`);
    state.skipped.push({ table, index: startIdx, error: String((r.data && r.data.error) || r.status) });
    return 0;
  }
  throw new Error(`${table}: sub-batch HTTP ${r.status} @${startIdx}: ${JSON.stringify(r.data).slice(0, 300)}`);
}

/* ---------------- steps ---------------- */
const REQUIRED_TABLES = TABLES.map((t) => t.name);

/* ---- preflight (v3): tables MUST already exist (created by Agent A via
   the console Schema page - the service key cannot create tables).
   GET /api/v1/:ref/tables with the service key and FAIL loudly with the
   list of missing tables. NEVER attempt an import when tables are missing. */
async function preflight() {
  const r = await api('GET', `/api/v1/${REF}/tables`);
  if (!r.ok) throw new Error('preflight: GET /api/v1/' + REF + '/tables HTTP ' + r.status + ': ' + JSON.stringify(r.data).slice(0, 300));
  const list = Array.isArray(r.data) ? r.data : (Array.isArray(r.data.tables) ? r.data.tables : []);
  const have = new Set(list.map((t) => t.name));
  const missing = REQUIRED_TABLES.filter((t) => !have.has(t));
  console.log(`[preflight] project ${REF}: ${have.size} tables present, ${REQUIRED_TABLES.length} required`);
  if (missing.length) {
    throw new Error('PREFLIGHT FAILED: project ' + REF + ' is missing ' + missing.length + ' required table(s): ' + missing.join(', ') + ' - create them first via the console Schema page (Agent A). Import NOT started.');
  }
  console.log('[preflight] OK: all ' + REQUIRED_TABLES.length + ' required tables exist');
}

async function importAll() {
  const state = loadState();
  const B = buildRows();
  console.log(`[import] rows: cms_admins ${B.admins.length}, cms_banners ${B.banners.length}, cms_events ${B.events.length}, cms_sessions ${B.sessions.length}`);
  await batchInsert('cms_admins', B.admins, state);
  await batchInsert('cms_sessions', B.sessions, state);
  console.log('[import] DONE. skipped rows: ' + state.skipped.length);
  for (const s of state.skipped) console.log('  skipped:', JSON.stringify(s));
}

async function verify() {
  const B = buildRows();
  let ok = true;
  const toMs = (iso) => new Date(iso).toISOString();
  const expected = { cms_admins: 1, cms_banners: 0, cms_events: 0, cms_sessions: 10 };
  for (const [t, exp] of Object.entries(expected)) {
    const c = await getCount(t);
    console.log(`[verify] ${t}: live=${c} expected=${exp} ${c === exp ? 'OK' : 'MISMATCH'}`);
    if (c !== exp) ok = false;
  }
  // Admin row read-back, verbatim.
  const a = await api('GET', `/api/v1/${REF}/tables/cms_admins?email=eq.dewikarina036@gmail.com&limit=1`);
  if (a.ok && Array.isArray(a.data.data) && a.data.data.length === 1) {
    const row = a.data.data[0];
    const src = B.raw.admins[0];
    const match = row.email === src.email && row.display_name === src.display_name
      && toMs(row.logged_at) === toMs(src.created_at);
    console.log(`[verify] admin row: email=${row.email} display_name=${row.display_name} logged_at=${row.logged_at} ${match ? 'verbatim OK' : 'MISMATCH'}`);
    if (!match) ok = false;
  } else { console.log('[verify] admin row NOT FOUND'); ok = false; }
  // Session rows read-back, verbatim (2 samples: first + last by created_at).
  // Dicocokkan via (admin_email, expires_at, logged_at) — token_hash TIDAK
  // diimpor (v2), jadi tidak ada lagi yang bisa dicocokkan via hash.
  const s = await api('GET', `/api/v1/${REF}/tables/cms_sessions?limit=1000&order=logged_at.desc`);
  if (s.ok && Array.isArray(s.data.data)) {
    const keyOf = (r, src) => (r.admin_email || src.admin_email) + '|' + toMs(r.expires_at || src.expires_at) + '|' + toMs(r.logged_at || src.created_at);
    const byKey = new Map(s.data.data.map((r) => [r.admin_email + '|' + toMs(r.expires_at) + '|' + toMs(r.logged_at), r]));
    for (const src of [B.raw.sessions[0], B.raw.sessions[B.raw.sessions.length - 1]]) {
      const row = byKey.get(src.admin_email + '|' + toMs(src.expires_at) + '|' + toMs(src.created_at));
      const match = !!row && row.admin_email === src.admin_email
        && toMs(row.expires_at) === toMs(src.expires_at)
        && toMs(row.logged_at) === toMs(src.created_at);
      console.log(`[verify] session ${src.admin_email} ${src.created_at}: ${row ? 'admin=' + row.admin_email + ' expires_at=' + row.expires_at + ' logged_at=' + row.logged_at : 'NOT FOUND'} ${match ? 'verbatim OK' : 'MISMATCH'}`);
      if (!match) ok = false;
    }
    // All 10 sessions present? + pastikan TIDAK ada kolom token_hash yang bocor.
    const missing = B.raw.sessions.filter((src) => !byKey.has(src.admin_email + '|' + toMs(src.expires_at) + '|' + toMs(src.created_at)));
    console.log(`[verify] sessions matched: ${10 - missing.length}/10`);
    if (missing.length) { ok = false; for (const m of missing) console.log('  missing session: ' + m.admin_email + ' ' + m.created_at); }
    const leaked = s.data.data.filter((r) => r.token_hash !== undefined);
    console.log(`[verify] rows carrying token_hash (must be 0): ${leaked.length}`);
    if (leaked.length) ok = false;
  } else { console.log('[verify] sessions read-back failed HTTP ' + s.status); ok = false; }
  console.log('[verify] ' + (ok ? 'ALL CHECKS PASS' : 'MISMATCHES PRESENT'));
  return ok;
}

async function main() {
  const step = process.argv[2] || 'all';
  if (step === 'setup') { console.error('v3: step "setup" is DISABLED - tables/buckets/functions are created by Agent A via the console (the service key cannot create them). Use "preflight" to check the tables exist.'); process.exit(2); }
  if (step === 'preflight' || step === 'import' || step === 'all') await preflight();
  if (step === 'import' || step === 'all') await importAll();
  if (step === 'verify' || step === 'all') await verify();
}
main().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
