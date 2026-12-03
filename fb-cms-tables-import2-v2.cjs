/* ForgeBase live import — last 4 CMS tables into the NEW project (v2)
   Source: real-backup-2026-12-02/admin/*.json (read-only export from the old backend):
     cms_admins.json   1 row  (dewikarina036@gmail.com)
     cms_banners.json  0 rows (empty table)
     cms_events.json   0 rows (empty table)
     cms_sessions.json 10 rows — diimpor TANPA token_hash (sesi cms_... tidak
     berlaku di ForgeBase; hash akan terekspos lewat REST yang mengembalikan
     semua kolom). Hanya admin_email + expires_at + created_at yang disimpan.
   Run as console user dewikarina036@gmail.com (FB_EMAIL env). NO admin account.
   Usage: FB_REF=... FB_EMAIL=dewikarina036@gmail.com FB_PASSWORD_FILE=~/.fb-password \
            node fb-cms-tables-import2-v2.cjs [setup|import|verify|all] [ref]
   State: <script-dir>/state/fb-cms-tables-state2.json (resumable). */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://forgebase.sbmedia.my.id';
const REF = process.env.FB_REF || process.argv[3] || 'cms-sbmedia-dewikarina';
const EMAIL = process.env.FB_EMAIL || 'dewikarina036@gmail.com';
const ADMIN_DIR = '/home/hatch/workspace/cms-sbmedia/real-backup-2026-12-02/admin';
const STATE_FILE = path.join(__dirname, 'state', 'fb-cms-tables-state2.json');
fs.mkdirSync(path.join(__dirname, 'state'), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Password: FB_PASSWORD env wins; else FB_PASSWORD_FILE; else
// <script-dir>/.fb-password (chmod 600, TIDAK di-commit). JANGAN taruh
// password di /tmp (hilang saat VM restart) dan JANGAN hardcode di skrip.
function readPassword() {
  if (process.env.FB_PASSWORD) return process.env.FB_PASSWORD.trim();
  const f = process.env.FB_PASSWORD_FILE || require('path').join(__dirname, '.fb-password');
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
      if (res.status === 401 && attempt < tries) {
        console.log('[auth] 401 -> re-login');
        token = null;
        await login();
        continue;
      }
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
async function setup() {
  await login();
  for (const t of TABLES) {
    const r = await api('POST', `/api/v1/${REF}/tables`, { name: t.name, columns: t.columns });
    if (r.status === 201) console.log('[setup] table created: ' + t.name);
    else if (r.status === 409) console.log('[setup] table exists: ' + t.name);
    else throw new Error('create table ' + t.name + ' HTTP ' + r.status + ': ' + JSON.stringify(r.data).slice(0, 300));
  }
}

async function importAll() {
  await login();
  const state = loadState();
  const B = buildRows();
  console.log(`[import] rows: cms_admins ${B.admins.length}, cms_banners ${B.banners.length}, cms_events ${B.events.length}, cms_sessions ${B.sessions.length}`);
  await batchInsert('cms_admins', B.admins, state);
  await batchInsert('cms_sessions', B.sessions, state);
  console.log('[import] DONE. skipped rows: ' + state.skipped.length);
  for (const s of state.skipped) console.log('  skipped:', JSON.stringify(s));
}

async function verify() {
  await login();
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
  if (step === 'setup' || step === 'all') await setup();
  if (step === 'import' || step === 'all') await importAll();
  if (step === 'verify' || step === 'all') await verify();
}
main().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
