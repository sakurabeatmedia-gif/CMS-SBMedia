/* ForgeBase live import — CMS tables cms_sites + cms_audit_log into the NEW project (v2)
   Source: cms-tables-export.json, transcribed verbatim from the live panel UI
   (browser handoff a47bf831, 2026-12-02 ~06:25 WIB). UI-reconstructed rows:
   the log page shows only description + timestamp, so id is server-generated,
   admin_email is the logged-in admin, action/target are derived from the
   description text, and detail holds the description verbatim.
   Run as console user dewikarina036@gmail.com (FB_EMAIL env). NO admin account.
   Usage: FB_REF=... FB_EMAIL=dewikarina036@gmail.com FB_PASSWORD_FILE=~/.fb-password \
            node fb-cms-tables-import-v2.cjs [setup|import|verify|all] [ref]
   State: <script-dir>/state/fb-cms-tables-state.json (resumable). */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://forgebase.sbmedia.my.id';
const REF = process.env.FB_REF || process.argv[3] || 'cms-sbmedia-dewikarina';
const EMAIL = process.env.FB_EMAIL || 'dewikarina036@gmail.com';
const EXPORT_FILE = '/home/hatch/workspace/cms-sbmedia/cms-tables-export.json';
const STATE_FILE = path.join(__dirname, 'state', 'fb-cms-tables-state.json');
fs.mkdirSync(path.join(__dirname, 'state'), { recursive: true });
const ADMIN_EMAIL = 'dewikarina036@gmail.com';
const SITE_SLUG = 'nara_novel';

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

/* ---------------- schema (adapted from 20261201_cms_init.sql - old backend)
   detail is TEXT here, not jsonb: the live build rejects a string scalar
   into jsonb, and the task requires detail = description verbatim (same
   workaround the earlier import used for genres).
   created_at is RESERVED by ForgeBase (auto-added, DEFAULT now(), and the
   insert path rejects it as an unknown column), so the original log
   timestamp lives in logged_at; created_at records import time. ---------------- */
const TABLES = [
  { name: 'cms_sites', columns: [
    { name: 'slug', type: 'text' }, { name: 'name', type: 'text' },
    { name: 'domain', type: 'text' }, { name: 'site_type', type: 'text' },
    { name: 'is_active', type: 'boolean' } ] },
  { name: 'cms_audit_log', columns: [
    { name: 'admin_email', type: 'text' }, { name: 'action', type: 'text' },
    { name: 'site_slug', type: 'text' }, { name: 'target_type', type: 'text' },
    { name: 'target_id', type: 'text' }, { name: 'detail', type: 'text' },
    { name: 'logged_at', type: 'timestamp' } ] },
];

/* ---------------- action + target derivation (from description only) ---------------- */
function mapAction(d) {
  if (/^Mengubah banner/.test(d)) return 'banner.update';
  if (/^Menghapus banner/.test(d)) return 'banner.delete';
  if (/^Menambah banner/.test(d)) return 'banner.create';
  if (/^Mengirim pengumuman/.test(d)) return 'announcement.send';
  if (/^Mengubah pengaturan situs/.test(d)) return 'settings.update';
  if (/^Menghapus pengaturan situs/.test(d)) return 'settings.delete';
  if (/^Mengunggah gambar/.test(d)) return 'upload.image';
  if (/^Memberi kontrak ke penulis/.test(d)) return 'contract.grant';
  if (/^Menolak kontrak/.test(d)) return 'contract.reject';
  if (/^Menjadikan novel .* Premium/.test(d)) return 'novel.premium.enable';
  if (/^Mengembalikan novel .* ke Gratis/.test(d)) return 'novel.premium.disable';
  if (/^Mengubah harga Bab/.test(d)) return 'chapter.price.update';
  if (/^Menyamakan harga/.test(d)) return 'chapter.price.update';
  if (/^Menghapus event/.test(d)) return 'event.delete';
  if (/^Menambah event/.test(d)) return 'event.create';
  if (/^Memberi \d+ koin/.test(d)) return 'coins.grant';
  if (/^Memberi \d+ diamond/.test(d)) return 'diamonds.grant';
  if (/^Memberi sampul VIP/.test(d)) return 'vip.cover.grant';
  if (/^Memberi VIP/.test(d)) return 'vip.grant';
  if (/^Menghapus VIP penulis/.test(d)) return 'vip.delete';
  if (/^Menghapus sampul manual penulis/.test(d)) return 'vip.cover.delete';
  if (/^Menghapus penulis/.test(d)) return 'author.delete';
  if (/^Menghapus novel/.test(d)) return 'novel.delete';
  if (/^Menghapus bab/.test(d)) return 'chapter.delete';
  if (/^Mengubah novel/.test(d)) return 'novel.update';
  if (/^Membuka blokir penulis/.test(d)) return 'author.unblock';
  if (/^Memblokir penulis/.test(d)) return 'author.block';
  return 'unknown';
}

function mapTarget(d, action) {
  let m;
  if (action === 'contract.grant') {
    m = d.match(/penulis "([^"]+)"/);
    if (m) return { target_type: 'author', target_id: m[1] };
  }
  if (action === 'chapter.delete' || action === 'chapter.price.update') {
    m = d.match(/bab \d+ "([^"]+)"/i) || d.match(/Bab \d+ "([^"]+)"/);
    if (m) return { target_type: 'chapter', target_id: m[1] };
  }
  m = d.match(/@([A-Za-z0-9_]+)/);
  if (m) return { target_type: 'author', target_id: m[1] };
  m = d.match(/novel "([^"]+)"/);
  if (m) return { target_type: 'novel', target_id: m[1] };
  m = d.match(/banner "([^"]+)"/);
  if (m) return { target_type: 'banner', target_id: m[1] };
  m = d.match(/event "([^"]+)"/);
  if (m) return { target_type: 'event', target_id: m[1] };
  m = d.match(/pengaturan situs "([^"]+)"/);
  if (m) return { target_type: 'setting', target_id: m[1] };
  m = d.match(/gambar "([^"]+)"/);
  if (m) return { target_type: 'image', target_id: m[1] };
  m = d.match(/pengumuman "([^"]+)"/);
  if (m) return { target_type: 'announcement', target_id: m[1] };
  return { target_type: null, target_id: null };
}

function buildRows() {
  const exp = JSON.parse(fs.readFileSync(EXPORT_FILE, 'utf8'));
  const siteRow = Object.assign({}, exp.site);
  const auditRows = exp.audit.map((r) => {
    const action = mapAction(r.detail);
    const t = mapTarget(r.detail, action);
    return {
      admin_email: ADMIN_EMAIL, action, site_slug: SITE_SLUG,
      target_type: t.target_type, target_id: t.target_id,
      detail: r.detail, logged_at: r.created_at,
    };
  });
  const unknown = auditRows.filter((r) => r.action === 'unknown');
  return { siteRow, auditRows, unknown };
}

/* ---------------- state ---------------- */
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { done: {}, skipped: [] }; }
}
function saveState(s) { fs.writeFileSync(STATE_FILE, JSON.stringify(s)); }

/* Batch insert with split-on-400 and count-verify after a network failure
   (same pattern as fb-live-import.cjs). */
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
  console.log(`[import] rows: cms_sites 1, cms_audit_log ${B.auditRows.length}, unknown-action rows: ${B.unknown.length}`);
  for (const u of B.unknown) console.log('  unknown action, detail kept verbatim: ' + u.detail.slice(0, 120));
  const actionCounts = {};
  for (const r of B.auditRows) actionCounts[r.action] = (actionCounts[r.action] || 0) + 1;
  console.log('[import] action breakdown: ' + JSON.stringify(actionCounts));
  await batchInsert('cms_sites', [B.siteRow], state);
  await batchInsert('cms_audit_log', B.auditRows, state);
  console.log('[import] DONE. skipped rows: ' + state.skipped.length);
  for (const s of state.skipped) console.log('  skipped:', JSON.stringify(s));
}

async function verify() {
  await login();
  const exp = JSON.parse(fs.readFileSync(EXPORT_FILE, 'utf8'));
  let ok = true;
  const cSites = await getCount('cms_sites');
  const cAudit = await getCount('cms_audit_log');
  console.log(`[verify] cms_sites: live=${cSites} expected=1 ${cSites === 1 ? 'OK' : 'MISMATCH'}`);
  console.log(`[verify] cms_audit_log: live=${cAudit} expected=157 ${cAudit === 157 ? 'OK' : 'MISMATCH'}`);
  if (cSites !== 1 || cAudit !== 157) ok = false;
  // Read back ALL audit rows and compare (logged_at truncated to ms +
  // detail) against the source export. (The eq. filter on a timestamp
  // does not match: Postgres/JSON normalises
  // 2026-12-01T19:57:25.541368+00:00 to 2026-12-01T19:57:25.541Z.)
  const all = await api('GET', `/api/v1/${REF}/tables/cms_audit_log?limit=1000&order=logged_at.desc`);
  if (!all.ok || !Array.isArray(all.data.data)) {
    console.log('[verify] full read-back failed HTTP ' + all.status);
    ok = false;
  } else {
    const gotPairs = new Map(all.data.data.map((r) => [r.logged_at + '|' + r.detail, r]));
    const toMs = (iso) => new Date(iso).toISOString();
    let matched = 0;
    const missing = [];
    for (const s of exp.audit) {
      const key = toMs(s.created_at) + '|' + s.detail;
      if (gotPairs.has(key)) matched++;
      else missing.push(s.created_at + ' | ' + s.detail.slice(0, 80));
    }
    console.log(`[verify] audit rows matched verbatim (logged_at ms + detail): ${matched}/157`);
    for (const m of missing) console.log('  missing: ' + m);
    if (matched !== 157) ok = false;
    // The 3 named samples, from the full read-back.
    for (const s of [exp.audit[0], exp.audit[78], exp.audit[156]]) {
      const row = gotPairs.get(toMs(s.created_at) + '|' + s.detail);
      console.log(`[verify] sample ${s.created_at}: ${row ? 'detail verbatim OK | action=' + row.action + ' admin=' + row.admin_email + ' site=' + row.site_slug + ' logged_at=' + row.logged_at : 'NOT FOUND'}`);
      if (!row) ok = false;
    }
  }
  // Site row read-back.
  const s = await api('GET', `/api/v1/${REF}/tables/cms_sites?slug=eq.nara_novel&limit=1`);
  if (s.ok && Array.isArray(s.data.data) && s.data.data.length === 1) {
    const row = s.data.data[0];
    console.log(`[verify] site row: slug=${row.slug} name=${row.name} domain=${row.domain} type=${row.site_type} active=${row.is_active}`);
    if (row.slug !== 'nara_novel' || row.name !== 'Nara Novel' || row.domain !== 'novel.sbmedia.my.id' || row.site_type !== 'novel' || row.is_active !== true) ok = false;
  } else { console.log('[verify] site row NOT FOUND'); ok = false; }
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
