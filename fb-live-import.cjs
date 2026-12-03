/* ForgeBase live import — REAL CMS data into cms-sbmedia-live
   Run as PUBLIC user cms-public2@forgebase.local (role user).
   NO admin account. No reads from the old backend. No GitHub pushes.
   Usage: node /tmp/fb-live-import.cjs [step]
   Steps: setup (tables+bucket+functions), import, verify, all (default)
   State: /tmp/fb-import-state.json (resumable). */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://forgebase.sbmedia.my.id';
const REF = 'cms-sbmedia-live';
const EMAIL = 'cms-public2@forgebase.local';
const BACKUP = '/home/hatch/workspace/cms-sbmedia/real-backup-2026-12-02';
const STATE_FILE = '/tmp/fb-import-state.json';
const SITE = 'nara_novel';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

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

/* ---------------- schema: 17 v1 tables + reviews (v1 had none) ---------------- */
const TABLES = [
  { name: 'sites', columns: [
    { name: 'slug', type: 'text' }, { name: 'name', type: 'text' },
    { name: 'domain', type: 'text' }, { name: 'site_type', type: 'text' },
    { name: 'is_active', type: 'boolean' } ] },
  { name: 'authors', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'display_name', type: 'text' },
    { name: 'username', type: 'text' }, { name: 'email', type: 'text' },
    { name: 'bio', type: 'text' }, { name: 'avatar_url', type: 'text' },
    { name: 'follower_count', type: 'integer' }, { name: 'following_count', type: 'integer' },
    { name: 'novel_count', type: 'integer' }, { name: 'total_reads', type: 'integer' },
    { name: 'badge', type: 'text' }, { name: 'vip_level', type: 'integer' },
    { name: 'vip_override', type: 'integer' }, { name: 'avatar_border', type: 'integer' },
    { name: 'name_cover', type: 'text' }, { name: 'label', type: 'text' },
    { name: 'is_banned', type: 'boolean' }, { name: 'banned_reason', type: 'text' },
    { name: 'total_topup_rp', type: 'integer' } ] },
  { name: 'novels', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'title', type: 'text' },
    { name: 'author_id', type: 'uuid' }, { name: 'author_name', type: 'text' },
    { name: 'status', type: 'text' }, { name: 'is_premium', type: 'boolean' },
    { name: 'is_mature', type: 'boolean' }, { name: 'read_count', type: 'integer' },
    { name: 'chapter_count', type: 'integer' }, { name: 'description', type: 'text' },
    { name: 'cover_url', type: 'text' }, { name: 'genre', type: 'text' },
    { name: 'genres', type: 'text' }, { name: 'hue', type: 'integer' },
    { name: 'pub_status', type: 'text' }, { name: 'publish_at', type: 'timestamp' } ] },
  { name: 'chapters', columns: [
    { name: 'site_slug', type: 'text' },
    { name: 'novel_id', type: 'uuid', references: { table: 'novels', column: 'id', onDelete: 'cascade' } },
    { name: 'chapter_number', type: 'integer' }, { name: 'title', type: 'text' },
    { name: 'content', type: 'text' }, { name: 'coin_price', type: 'integer' },
    { name: 'diamond_price', type: 'integer' }, { name: 'is_locked', type: 'boolean' },
    { name: 'status', type: 'text' } ] },
  { name: 'reviews', columns: [
    { name: 'site_slug', type: 'text' },
    { name: 'novel_id', type: 'uuid', references: { table: 'novels', column: 'id', onDelete: 'cascade' } },
    { name: 'author_id', type: 'uuid' }, { name: 'name', type: 'text' },
    { name: 'rating', type: 'integer' }, { name: 'comment', type: 'text' },
    { name: 'date', type: 'text' } ] },
  { name: 'comments', columns: [
    { name: 'site_slug', type: 'text' },
    { name: 'novel_id', type: 'uuid', references: { table: 'novels', column: 'id', onDelete: 'cascade' } },
    { name: 'author_id', type: 'uuid' }, { name: 'author_username', type: 'text' },
    { name: 'parent_id', type: 'uuid' }, { name: 'name', type: 'text' },
    { name: 'badge', type: 'text' }, { name: 'content', type: 'text' },
    { name: 'likes', type: 'integer' }, { name: 'date', type: 'text' },
    { name: 'status', type: 'text' } ] },
  { name: 'banners', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'title', type: 'text' },
    { name: 'description', type: 'text' }, { name: 'image_url', type: 'text' },
    { name: 'link_url', type: 'text' }, { name: 'sort_order', type: 'integer' },
    { name: 'is_active', type: 'boolean' }, { name: 'badge', type: 'text' },
    { name: 'subtitle', type: 'text' }, { name: 'btn1_text', type: 'text' },
    { name: 'btn1_target', type: 'text' }, { name: 'btn2_text', type: 'text' },
    { name: 'btn2_target', type: 'text' }, { name: 'placement', type: 'text' },
    { name: 'starts_at', type: 'timestamp' }, { name: 'ends_at', type: 'timestamp' } ] },
  { name: 'events', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'title', type: 'text' },
    { name: 'description', type: 'text' }, { name: 'body', type: 'text' },
    { name: 'image_url', type: 'text' }, { name: 'link_url', type: 'text' },
    { name: 'sort_order', type: 'integer' }, { name: 'is_active', type: 'boolean' },
    { name: 'starts_at', type: 'timestamp' }, { name: 'ends_at', type: 'timestamp' } ] },
  { name: 'settings', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'key', type: 'text' },
    { name: 'value', type: 'jsonb' } ] },
  { name: 'contracts', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'author_id', type: 'uuid' },
    { name: 'author_name', type: 'text' }, { name: 'novel_id', type: 'uuid' },
    { name: 'novel_title', type: 'text' }, { name: 'status', type: 'text' },
    { name: 'note', type: 'text' }, { name: 'review_note', type: 'text' },
    { name: 'reads', type: 'integer' }, { name: 'retention', type: 'text' } ] },
  { name: 'coin_wallets', columns: [
    { name: 'author_id', type: 'text' }, { name: 'balance', type: 'integer' },
    { name: 'diamond_balance', type: 'integer' } ] },
  { name: 'coin_transactions', columns: [
    { name: 'author_id', type: 'text' }, { name: 'author_name', type: 'text' },
    { name: 'amount', type: 'integer' }, { name: 'currency', type: 'text' },
    { name: 'reason', type: 'text' }, { name: 'type', type: 'text' },
    { name: 'source', type: 'text' }, { name: 'detail', type: 'text' },
    { name: 'user_id', type: 'text' } ] },
  { name: 'author_royalties', columns: [
    { name: 'author_id', type: 'text' }, { name: 'author_name', type: 'text' },
    { name: 'novel_id', type: 'uuid' }, { name: 'novel_title', type: 'text' },
    { name: 'coins', type: 'integer' }, { name: 'amount_rp', type: 'integer' },
    { name: 'period', type: 'text' } ] },
  { name: 'announcements', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'title', type: 'text' },
    { name: 'body', type: 'text' }, { name: 'link_url', type: 'text' } ] },
  { name: 'chat_messages', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'author_id', type: 'uuid' },
    { name: 'author_name', type: 'text' }, { name: 'author_username', type: 'text' },
    { name: 'body', type: 'text' }, { name: 'badge', type: 'text' } ] },
  { name: 'chat_mutes', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'author_id', type: 'text' },
    { name: 'muted_until', type: 'timestamp' }, { name: 'reason', type: 'text' } ] },
  { name: 'reports', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'reporter', type: 'text' },
    { name: 'reporter_id', type: 'text' }, { name: 'target', type: 'text' },
    { name: 'target_text', type: 'text' }, { name: 'reason', type: 'text' },
    { name: 'status', type: 'text' }, { name: 'type', type: 'text' } ] },
  { name: 'activity', columns: [
    { name: 'site_slug', type: 'text' }, { name: 'actor_email', type: 'text' },
    { name: 'action', type: 'text' }, { name: 'entity', type: 'text' },
    { name: 'entity_id', type: 'text' }, { name: 'detail', type: 'jsonb' },
    { name: 'text', type: 'text' } ] },
];

const FN_STATS = `
const slug = (input && input.site_slug) || 'nara_novel';
async function count(table, qs) {
  const r = await fetch(ctx.baseUrl + '/api/v1/' + ctx.project + '/tables/' + table + '?limit=1' + (qs ? '&' + qs : ''));
  const j = await r.json();
  return j.count || 0;
}
const q = 'site_slug=eq.' + encodeURIComponent(slug);
return {
  site_slug: slug,
  novels: await count('novels', q),
  authors: await count('authors', q),
  chapters: await count('chapters', q),
  banners: await count('banners', q),
  events: await count('events', q),
  comments: await count('comments', q),
  contracts_pending: await count('contracts', q + '&status=eq.pending'),
};
`;

const FN_CONTRACTED = `
const slug = (input && input.site_slug) || 'nara_novel';
async function rows(table, qs) {
  const r = await fetch(ctx.baseUrl + '/api/v1/' + ctx.project + '/tables/' + table + '?' + qs);
  const j = await r.json();
  return Array.isArray(j.data) ? j.data : [];
}
const q = 'site_slug=eq.' + encodeURIComponent(slug);
const contracts = await rows('contracts', q + '&status=eq.approved&limit=1000');
const authors = await rows('authors', q + '&limit=1000');
const novels = await rows('novels', q + '&limit=1000');
const royalties = await rows('author_royalties', 'limit=1000');
const byAuthor = {};
for (const a of authors) byAuthor[String(a.id)] = a;
const earned = {};
for (const r of royalties) { const k = String(r.author_id || ''); earned[k] = (earned[k] || 0) + (Number(r.coins) || 0); }
const seen = {};
const out = [];
for (const c of contracts) {
  const aid = String(c.author_id || '');
  if (seen[aid]) continue;
  seen[aid] = true;
  const a = byAuthor[aid] || {};
  const mine = novels.filter((n) => String(n.author_id) === aid);
  out.push({
    author_id: aid,
    display_name: a.display_name || c.author_name || '',
    username: a.username || '',
    novel_count: mine.length,
    total_reads: mine.reduce((s, n) => s + (Number(n.read_count) || 0), 0),
    earned_coins: earned[aid] || 0,
    novel_title: c.novel_title || '',
  });
}
out.sort((x, y) => y.earned_coins - x.earned_coins);
return { contracted_authors: out };
`;

const FN_FINANCE = `
async function allRows(table, qs) {
  let out = [];
  let offset = 0;
  for (;;) {
    const r = await fetch(ctx.baseUrl + '/api/v1/' + ctx.project + '/tables/' + table + '?limit=1000&offset=' + offset + (qs ? '&' + qs : ''));
    const j = await r.json();
    const d = Array.isArray(j.data) ? j.data : [];
    out = out.concat(d);
    if (d.length < 1000) break;
    offset += 1000;
  }
  return out;
}
const txs = await allRows('coin_transactions', 'order=created_at.desc');
const royalties = await allRows('author_royalties', '');
let coins_granted = 0;
let diamonds_granted = 0;
for (const t of txs) {
  const a = Number(t.amount) || 0;
  if (t.currency === 'diamond') diamonds_granted += a; else coins_granted += a;
}
let royalty_total_coins = 0;
for (const r of royalties) royalty_total_coins += Number(r.coins) || 0;
const royalty_author_share_coins = Math.floor(royalty_total_coins * 0.7);
const royalty_platform_share_coins = royalty_total_coins - royalty_author_share_coins;
return {
  coins_granted,
  diamonds_granted,
  royalty_total_coins,
  royalty_author_share_coins,
  royalty_platform_share_coins,
  coin_value_rp: coins_granted * 100,
  transactions: txs.slice(0, 100),
};
`;

/* ---------------- state ---------------- */
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { done: {}, maps: { authors: {}, novels: {} }, skipped: [] }; }
}
function saveState(s) { fs.writeFileSync(STATE_FILE, JSON.stringify(s)); }

/* Rows may carry _-prefixed helper keys (old ids for mapping); they are
   never sent to the API. */
function clean(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) if (!k.startsWith('_')) out[k] = v;
  return out;
}

/* Batch insert with split-on-400 (atomic batches: a 400 means nothing
   was written, so splitting and retrying is safe) and count-verify
   after a network failure (a dropped connection may still have
   committed — the batch is one transaction, so count tells the truth). */
async function batchInsert(table, rows, state, mapKey) {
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
      // Network failure: verify by count before deciding.
      const c = await getCount(table);
      if (c === st.inserted + chunk.length) {
        console.log(`[import] ${table}: chunk @${idx} committed despite dropped connection`);
        if (mapKey) await rebuildMap(table, rows, state, mapKey);
        st.inserted += chunk.length;
        st.index = idx + chunk.length;
        idx += chunk.length;
        saveState(state);
        continue;
      }
      if (c === st.inserted) { console.log(`[import] ${table}: chunk @${idx} not committed, retrying`); continue; }
      throw new Error(`${table}: count ${c} inconsistent after dropped connection at @${idx} (expected ${st.inserted} or ${st.inserted + chunk.length})`);
    }
    if (r.ok && Array.isArray(r.data.results)) {
      if (mapKey) {
        r.data.results.forEach((row, i) => {
          if (row && row.id) state.maps[mapKey.table][chunk[i][mapKey.oldKey]] = row.id;
        });
      }
      st.inserted += chunk.length;
      st.index = idx + chunk.length;
      idx += chunk.length;
      saveState(state);
      if (idx % 500 === 0 || idx === total) console.log(`[import] ${table}: ${idx}/${total}`);
      continue;
    }
    if (r.status === 400 && chunk.length > 1) {
      // Split in half and retry each half (recursion via queue).
      console.log(`[import] ${table}: 400 on chunk @${idx} (${String((r.data && r.data.error) || '').slice(0, 120)}), splitting`);
      const mid = Math.floor(chunk.length / 2);
      const n1 = await insertChunkList(table, chunk.slice(0, mid), rows, state, mapKey, idx);
      const n2 = await insertChunkList(table, chunk.slice(mid), rows, state, mapKey, idx + mid);
      st.inserted += n1 + n2;
      st.index = idx + chunk.length;
      idx += chunk.length;
      saveState(state);
      continue;
    }
    if (r.status === 400 && chunk.length === 1) {
      console.log(`[import] ${table}: SKIP bad row @${idx}: ${JSON.stringify(r.data).slice(0, 200)}`);
      state.skipped.push({ table, index: idx, error: String((r.data && r.data.error) || r.status) });
      st.index = idx + 1; // processed but NOT inserted
      idx += 1;
      saveState(state);
      continue;
    }
    throw new Error(`${table}: batch HTTP ${r.status} @${idx}: ${JSON.stringify(r.data).slice(0, 300)}`);
  }
}

async function insertChunkList(table, chunk, allRows, state, mapKey, startIdx) {
  // Insert a sub-chunk (used by the split path). Returns the number of
  // rows actually inserted (skipped bad rows do not count).
  const ops = chunk.map((row) => ({ method: 'insert', table, row: clean(row) }));
  const r = await api('POST', `/api/v1/${REF}/batch`, { operations: ops });
  if (r.ok && Array.isArray(r.data.results)) {
    if (mapKey) {
      r.data.results.forEach((row, i) => {
        if (row && row.id) state.maps[mapKey.table][chunk[i][mapKey.oldKey]] = row.id;
      });
    }
    return chunk.length;
  }
  if (r.status === 400 && chunk.length > 1) {
    const mid = Math.floor(chunk.length / 2);
    const n1 = await insertChunkList(table, chunk.slice(0, mid), allRows, state, mapKey, startIdx);
    const n2 = await insertChunkList(table, chunk.slice(mid), allRows, state, mapKey, startIdx + mid);
    return n1 + n2;
  }
  if (r.status === 400 && chunk.length === 1) {
    console.log(`[import] ${table}: SKIP bad row @${startIdx}: ${JSON.stringify(r.data).slice(0, 200)}`);
    state.skipped.push({ table, index: startIdx, error: String((r.data && r.data.error) || r.status) });
    return 0;
  }
  throw new Error(`${table}: sub-batch HTTP ${r.status} @${startIdx}: ${JSON.stringify(r.data).slice(0, 300)}`);
}

async function rebuildMap(table, rows, state, mapKey) {
  // Re-fetch inserted rows and rebuild old->new id map by unique key.
  const got = await api('GET', `/api/v1/${REF}/tables/${table}?limit=1000&select=${mapKey.select}`);
  if (!got.ok) throw new Error('rebuildMap ' + table + ' HTTP ' + got.status);
  const byKey = new Map(got.data.data.map((r) => [mapKey.matchKey(r), r.id]));
  let n = 0;
  for (const row of rows) {
    const k = row[mapKey.oldKey];
    const mk = mapKey.matchKey(row);
    if (k && !state.maps[mapKey.table][k] && byKey.has(mk)) {
      state.maps[mapKey.table][k] = byKey.get(mk);
      n++;
    }
  }
  console.log(`[import] ${table}: rebuilt ${n} map entries after dropped connection`);
}

/* ---------------- data builders ---------------- */
function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }

function buildRows() {
  const novelsList = readJson(path.join(BACKUP, 'novels.json')).novels
    .concat(readJson(path.join(BACKUP, 'novels-page2.json')).novels);
  const detailFiles = fs.readdirSync(path.join(BACKUP, 'novel-details')).filter((f) => f.endsWith('.json'));
  const details = {};
  for (const f of detailFiles) details[f.replace('.json', '')] = readJson(path.join(BACKUP, 'novel-details', f));
  const authors = fs.readdirSync(path.join(BACKUP, 'authors')).filter((f) => f.endsWith('.json'))
    .map((f) => readJson(path.join(BACKUP, 'authors', f)));

  const authorRows = authors.map((a) => ({
    _oldId: a.id, site_slug: SITE, display_name: a.display_name || '', username: a.username || '',
    email: null, bio: a.bio || null, avatar_url: null,
    follower_count: a.follower_count || 0, following_count: a.following_count || 0,
    novel_count: a.novel_count || 0, total_reads: a.total_reads || 0,
    badge: a.badge || null, vip_level: a.vip_level || 0, vip_override: null,
    avatar_border: a.avatar_border || 0, name_cover: a.name_cover || null,
    label: null, is_banned: false, banned_reason: null, total_topup_rp: null,
  }));

  const novelRows = novelsList.map((n) => {
    const d = details[n.id] || {};
    const chList = readJson(path.join(BACKUP, 'novel-chapters', n.id + '.json'));
    return {
      _oldId: n.id, _authorOldId: n.author_id, site_slug: SITE, title: n.title || '',
      author_id: null, author_name: n.author || d.author || '', status: n.status || d.status || 'Berlanjut',
      is_premium: !!d.is_premium, is_mature: !!d.is_mature,
      read_count: d.reads != null ? d.reads : (n.reads || 0),
      chapter_count: (d.chapters || chList).length,
      description: d.synopsis || n.synopsis || null, cover_url: d.cover_url || n.cover_url || null,
      genre: d.genre || n.genre || null,
      // genres is a TEXT column holding a JSON string: a jsonb column
      // cannot receive a JS array through REST (pg serialises arrays as
      // Postgres array literals, not JSON). The panel only reads `genre`.
      genres: (d.genres || n.genres) ? JSON.stringify(d.genres || n.genres) : null,
      hue: d.hue != null ? d.hue : (n.hue != null ? n.hue : null),
      pub_status: d.pub_status || null, publish_at: d.publish_at || null,
    };
  });

  const chapterRows = [];
  const reviewRows = [];
  const commentRows = [];
  for (const n of novelsList) {
    const d = details[n.id] || {};
    const chList = readJson(path.join(BACKUP, 'novel-chapters', n.id + '.json'));
    const priceByNum = {};
    for (const c of chList) priceByNum[c.number] = c;
    for (const c of (d.chapters || [])) {
      const p = priceByNum[c.n] || {};
      chapterRows.push({
        _novelOldId: n.id, site_slug: SITE, novel_id: null, chapter_number: c.n,
        title: c.title || '', content: c.content != null ? c.content : null,
        coin_price: p.coin_price != null ? p.coin_price : 0,
        diamond_price: p.diamond_price != null ? p.diamond_price : 0,
        is_locked: !!p.locked, status: null,
      });
    }
    const revs = readJson(path.join(BACKUP, 'novel-reviews', n.id + '.json'));
    for (const r of revs) {
      reviewRows.push({
        _novelOldId: n.id, site_slug: SITE, novel_id: null,
        author_id: isUuid(r.author_id) ? r.author_id : null,
        name: r.name || '', rating: r.rating != null ? r.rating : null,
        comment: r.comment != null ? r.comment : null, date: r.date || null,
      });
    }
    const cms = readJson(path.join(BACKUP, 'novel-comments', n.id + '.json'));
    for (const c of cms) {
      commentRows.push({
        _novelOldId: n.id, site_slug: SITE, novel_id: null,
        author_id: isUuid(c.author_id) ? c.author_id : null,
        author_username: c.author_username || null,
        parent_id: isUuid(c.parent_id) ? c.parent_id : null,
        name: c.name || '', badge: c.badge || null,
        content: c.content != null ? c.content : null,
        likes: c.likes != null ? c.likes : 0, date: c.date || null, status: null,
      });
    }
  }

  const banners = readJson(path.join(BACKUP, 'banners.json')).map((b) => ({
    site_slug: SITE, title: b.title || '', description: null,
    image_url: b.image_url || null, link_url: null,
    sort_order: b.sort_order != null ? b.sort_order : 0, is_active: !!b.is_active,
    badge: b.badge || null, subtitle: b.subtitle || null,
    btn1_text: b.btn1_text || null, btn1_target: b.btn1_target || null,
    btn2_text: b.btn2_text || null, btn2_target: b.btn2_target || null,
    placement: b.placement || 'home', starts_at: null, ends_at: null,
  }));
  const events = readJson(path.join(BACKUP, 'events.json')).map((e) => ({
    site_slug: SITE, title: e.title || '', description: null, body: e.body || null,
    image_url: null, link_url: null, sort_order: e.sort_order != null ? e.sort_order : 0,
    is_active: !!e.is_active, starts_at: null, ends_at: null,
  }));
  const settings = readJson(path.join(BACKUP, 'settings.json')).settings;
  const settingRows = Object.entries(settings).map(([k, v]) => ({
    site_slug: SITE, key: k,
    // jsonb workaround (live bug v2.4.1): strings stored as {name: ...} objects
    value: typeof v === 'string' ? { name: v } : v,
  }));
  const chat = readJson(path.join(BACKUP, 'chat-messages.json')).messages.map((m) => ({
    site_slug: SITE, author_id: isUuid(m.author_id) ? m.author_id : null,
    author_name: m.author_name || '', author_username: m.author_username || null,
    body: m.body || '', badge: m.badge || null,
  }));
  const siteRows = [{ slug: SITE, name: 'Nara Novel', domain: 'novel.sbmedia.my.id', site_type: 'novel', is_active: true }];

  return { authorRows, novelRows, chapterRows, reviewRows, commentRows, banners, events, settingRows, chat, siteRows };
}

function stripPrivate(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) if (!k.startsWith('_')) out[k] = v;
  return out;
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
  const b = await api('POST', `/storage/v1/${REF}/buckets`, { name: 'covers', public: true });
  if (b.status === 201) console.log('[setup] bucket covers created');
  else console.log('[setup] bucket covers: HTTP ' + b.status + ' ' + JSON.stringify(b.data).slice(0, 150));
  for (const [slug, code] of [['cms_stats', FN_STATS], ['cms_contracted_authors', FN_CONTRACTED], ['cms_finance', FN_FINANCE]]) {
    const f = await api('POST', `/functions/v1/${REF}`, { slug, code });
    if (f.status === 201) console.log('[setup] function deployed: ' + slug + ' v' + (f.data.version || '?'));
    else throw new Error('deploy function ' + slug + ' HTTP ' + f.status + ': ' + JSON.stringify(f.data).slice(0, 300));
  }
}

async function importAll() {
  await login();
  const state = loadState();
  const B = buildRows();
  console.log(`[import] rows to import: sites ${B.siteRows.length}, authors ${B.authorRows.length}, novels ${B.novelRows.length}, chapters ${B.chapterRows.length}, reviews ${B.reviewRows.length}, comments ${B.commentRows.length}, banners ${B.banners.length}, events ${B.events.length}, settings ${B.settingRows.length}, chat ${B.chat.length}`);

  await batchInsert('sites', B.siteRows.map(stripPrivate), state, null);
  await batchInsert('authors', B.authorRows, state, { table: 'authors', oldKey: '_oldId', select: 'id,username', matchKey: (r) => r.username });
  // novels need mapped author ids
  const novelRows = B.novelRows.map((n) => {
    const r = Object.assign({}, n);
    r.author_id = state.maps.authors[n._authorOldId] || null;
    return r;
  });
  await batchInsert('novels', novelRows, state, { table: 'novels', oldKey: '_oldId', select: 'id,title,author_name', matchKey: (r) => r.title + '|' + r.author_name });
  const fixNovel = (r) => { r.novel_id = state.maps.novels[r._novelOldId] || null; return stripPrivate(r); };
  await batchInsert('chapters', B.chapterRows.map(fixNovel), state, null);
  await batchInsert('reviews', B.reviewRows.map(fixNovel), state, null);
  await batchInsert('comments', B.commentRows.map(fixNovel), state, null);
  await batchInsert('banners', B.banners, state, null);
  await batchInsert('events', B.events, state, null);
  await batchInsert('settings', B.settingRows, state, null);
  await batchInsert('chat_messages', B.chat, state, null);
  console.log('[import] DONE. skipped rows: ' + state.skipped.length);
  for (const s of state.skipped) console.log('  skipped:', JSON.stringify(s));
}

async function verify() {
  await login();
  const expected = {
    sites: 1, authors: 36, novels: 149, chapters: 6634, reviews: 19617,
    comments: 1385, banners: 4, events: 4, settings: 1, chat_messages: 1,
    contracts: 0, coin_wallets: 0, coin_transactions: 0, author_royalties: 0,
    announcements: 0, chat_mutes: 0, reports: 0, activity: 0,
  };
  let ok = true;
  for (const [t, exp] of Object.entries(expected)) {
    const c = await getCount(t);
    const good = c === exp;
    if (!good) ok = false;
    console.log(`[verify] ${t}: live=${c} expected=${exp} ${good ? 'OK' : 'MISMATCH'}`);
  }
  console.log('[verify] ' + (ok ? 'ALL COUNTS MATCH' : 'MISMATCHES PRESENT'));
  return ok;
}

async function main() {
  const step = process.argv[2] || 'all';
  if (step === 'setup' || step === 'all') await setup();
  if (step === 'import' || step === 'all') await importAll();
  if (step === 'verify' || step === 'all') await verify();
}
main().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
