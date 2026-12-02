/* ForgeBase live import — last 4 CMS tables into cms-sbmedia-live
   Source: real-backup-2026-12-02/admin/*.json, exported read-only from the
   CMS Supabase project (lfitqurosymyilkzjnax) with the service_role key:
     cms_admins.json   1 row  (dewikarina036@gmail.com)
     cms_banners.json  0 rows (empty table)
     cms_events.json   0 rows (empty table)
     cms_sessions.json 10 rows (token_hash SHA-256 only, no raw tokens)
   Run as PUBLIC user cms-public2@forgebase.local (role user). NO admin account.
   Usage: node fb-cms-tables-import2.cjs [setup|import|verify|all]
   State: /tmp/fb-cms-tables-state2.json (resumable). */
'use strict';
const fs = require('fs');

const BASE = 'https://forge.sbmedia.my.id';
const REF = 'cms-sbmedia-live';
const EMAIL = 'cms-public2@forgebase.local';
const ADMIN_DIR = '/home/hatch/workspace/cms-sbmedia/real-backup-2026-12-02/admin';
const STATE_FILE = '/tmp/fb-cms-tables-state2.json';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token = null;
async function login() {
  const pw = fs.readFileSync('/tmp/fb-pub-pw.txt', 'utf8').trim();
  const res = await fetch(BASE + '/auth/admin/login', {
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

/* ---------------- schema (from supabase/migrations/20261201_cms_init.sql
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
    { name: 'admin_email', type: 'text' }, { name: 'token_hash', type: 'text' },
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
      admin_email: r.admin_email, token_hash: r.token_hash,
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
  const s = await api('GET', `/api/v1/${REF}/tables/cms_sessions?limit=1000&order=logged_at.desc`);
  if (s.ok && Array.isArray(s.data.data)) {
    const byHash = new Map(s.data.data.map((r) => [r.token_hash, r]));
    for (const src of [B.raw.sessions[0], B.raw.sessions[B.raw.sessions.length - 1]]) {
      const row = byHash.get(src.token_hash);
      const match = !!row && row.admin_email === src.admin_email
        && toMs(row.expires_at) === toMs(src.expires_at)
        && toMs(row.logged_at) === toMs(src.created_at);
      console.log(`[verify] session ${src.token_hash.slice(0, 12)}...: ${row ? 'admin=' + row.admin_email + ' expires_at=' + row.expires_at + ' logged_at=' + row.logged_at : 'NOT FOUND'} ${match ? 'verbatim OK' : 'MISMATCH'}`);
      if (!match) ok = false;
    }
    // All 10 token_hashes present?
    const missing = B.raw.sessions.filter((src) => !byHash.has(src.token_hash));
    console.log(`[verify] session token_hashes matched: ${10 - missing.length}/10`);
    if (missing.length) { ok = false; for (const m of missing) console.log('  missing hash: ' + m.token_hash); }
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
