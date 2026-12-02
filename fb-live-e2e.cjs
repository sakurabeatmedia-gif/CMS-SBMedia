/* Live panel E2E harness — loads the REAL forgebase-live/app.js,
   logs in as PUBLIC user cms-public2@forgebase.local, calls api()
   exactly as the CMS UI does, against live https://forge.sbmedia.my.id.
   All write tests use TEST-marked data and clean up after themselves.
   Baselines updated 2026-12-02 after the ADMIN import (real data now live:
   40 authors, 19 contracted authors, 39 transactions, 4 wallets,
   28 royalty rows; finance assertions are delta-based on the real totals). */
'use strict';
const fs = require('fs');
const vm = require('vm');

const BASE = 'https://forge.sbmedia.my.id';
const REF = 'cms-sbmedia-live';
const EMAIL = 'cms-public2@forgebase.local';
const BACKUP = '/home/hatch/workspace/cms-sbmedia/real-backup-2026-12-02';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS: ' + name + (extra !== undefined ? ' -> ' + extra : '')); }
  else { fail++; console.log('FAIL: ' + name + (extra !== undefined ? ' -> ' + extra : '')); }
}

let src = fs.readFileSync('/home/hatch/workspace/cms-sbmedia/forgebase-live/app.js', 'utf8');
const cutAt = src.indexOf('   ROUTER — hash routing');
const bannerStart = src.lastIndexOf('/*', cutAt);
src = src.slice(0, bannerStart);

const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const dummyEl = () => {
  const el = {
    style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, appendChild() {}, removeChild() {},
    addEventListener() {}, removeEventListener() {}, click() {}, focus() {},
    querySelector: () => dummyEl(), querySelectorAll: () => [],
    getContext: () => null, value: '', textContent: '', innerHTML: '', dataset: {},
  };
  return el;
};
const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  URL, URLSearchParams, JSON, Math, Date, fetch, Blob, FormData, atob, btoa,
  localStorage,
  document: {
    querySelector: () => dummyEl(), querySelectorAll: () => [],
    addEventListener: () => {}, createElement: () => dummyEl(), body: dummyEl(),
    getElementById: () => dummyEl(),
  },
  window: null, location: { search: '', hash: '', pathname: '/' },
  navigator: { userAgent: 'node-harness' },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const api = sandbox.api;
if (typeof api !== 'function') { console.log('HARNESS FAIL: api() not defined'); process.exit(1); }

async function login() {
  const pw = fs.readFileSync('/tmp/fb-pub-pw.txt', 'utf8').trim();
  // /auth/login (build baru) dulu, jatuh ke /auth/admin/login (build lama) bila 404.
  let r = await fetch(BASE + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: pw }),
  });
  if (r.status === 404) r = await fetch(BASE + '/auth/admin/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: pw }),
  });
  const d = await r.json();
  if (!r.ok || !d.token) throw new Error('harness login failed HTTP ' + r.status);
  sandbox.localStorage.setItem('cms_admin', JSON.stringify({
    name: d.user.email, email: d.user.email, provider: 'forgebase',
    token: d.token, refreshToken: d.refreshToken || '', loggedInAt: new Date().toISOString(),
  }));
  sandbox.localStorage.setItem('cms_active_site', 'nara_novel');
  return d.token;
}
let TOKEN = null;
async function rest(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: Object.assign({ Authorization: 'Bearer ' + TOKEN },
      body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, data: d };
}
async function tableCount(table, qs) {
  const r = await rest('GET', `/api/v1/${REF}/tables/${table}?limit=1${qs ? '&' + qs : ''}`);
  return r.data.count;
}

(async () => {
  TOKEN = await login();
  console.log('[harness] logged in as public user ' + EMAIL);

  // ---- READS against real imported data ----
  const sites = await api('/sites');
  ok('sites list', Array.isArray(sites) && sites.length === 1 && sites[0].slug === 'nara_novel', 'n=' + sites.length);
  const novels = await api('/novels');
  ok('novels list = 149', Array.isArray(novels) && novels.length === 149, 'n=' + novels.length);
  const firstNovel = novels[0];
  const backupNovels = JSON.parse(fs.readFileSync(`${BACKUP}/novels.json`, 'utf8')).novels
    .concat(JSON.parse(fs.readFileSync(`${BACKUP}/novels-page2.json`, 'utf8')).novels);
  const match = backupNovels.find((n) => n.title === firstNovel.title && n.author === firstNovel.author_name);
  let expectedCh = 0;
  if (match) expectedCh = JSON.parse(fs.readFileSync(`${BACKUP}/novel-chapters/${match.id}.json`, 'utf8')).length;
  const chapters = await api('/novels/' + firstNovel.id + '/chapters');
  ok('chapters of first novel', Array.isArray(chapters) && chapters.length === expectedCh, 'n=' + chapters.length + ' expected=' + expectedCh);
  const chWithContent = chapters.filter((c) => c.content);
  ok('chapters carry full text', chWithContent.length > 0, 'with content=' + chWithContent.length + '/' + chapters.length);
  const authors = await api('/authors');
  ok('authors list = 40', Array.isArray(authors) && authors.length === 40, 'n=' + authors.length);
  const banners = await api('/banners');
  const b0 = banners[0] || {};
  ok('banners = 4 with all fields', Array.isArray(banners) && banners.length === 4 && b0.badge !== undefined && b0.btn1_text !== undefined && b0.placement !== undefined, 'n=' + banners.length + ' badge=' + b0.badge);
  const events = await api('/events');
  ok('events = 4', Array.isArray(events) && events.length === 4, 'n=' + events.length);
  const settings = await api('/settings');
  ok('settings bg_mobile is a plain string', typeof settings.bg_mobile === 'string' && settings.bg_mobile.startsWith('https://'), String(settings.bg_mobile).slice(0, 60));
  const pending = await api('/contracts/pending');
  ok('contracts pending = 0', Array.isArray(pending) && pending.length === 0, 'n=' + pending.length);
  const contracted = await api('/contracted-authors');
  ok('contracted authors = 19', Array.isArray(contracted) && contracted.length === 19, 'n=' + contracted.length);
  const fin = await api('/finance');
  // Real baseline (admin import): koin tx sum 4113984955, diamond tx sum
  // 3003999995, royalty coins 15046. Grants below must add exactly +10/+5.
  const finBase = { coins: fin.coins_granted, diamonds: fin.diamonds_granted };
  ok('finance = real totals before grants', fin && fin.coins_granted === 4113984955 && fin.diamonds_granted === 3003999995 && fin.royalty_total === 15046, JSON.stringify(fin).slice(0, 120));
  const activity = await api('/activity');
  ok('activity list readable', Array.isArray(activity), 'n=' + activity.length);
  const chat = await api('/chat');
  ok('chat = 1 real message', Array.isArray(chat) && chat.length === 1 && /Halo/.test(chat[0].text || ''), 'n=' + chat.length);
  const reports = await api('/reports');
  ok('reports = 0', Array.isArray(reports) && reports.length === 0, 'n=' + reports.length);
  const txs = await api('/transactions');
  ok('transactions = 39 before grants', Array.isArray(txs) && txs.length === 39, 'n=' + txs.length);
  const royalties = await api('/royalties');
  ok('royalties = 28', Array.isArray(royalties) && royalties.length === 28, 'n=' + royalties.length);
  const wallets = await api('/wallets');
  ok('wallets = 4 before grants', Array.isArray(wallets) && wallets.length === 4, 'n=' + wallets.length);
  const comments = await api('/comments');
  // Panel lists cap at limit=1000 (REST max); the full count is checked
  // directly so 1385 real comments are not misreported as missing.
  const commentsTotal = await tableCount('comments', 'site_slug=eq.nara_novel');
  ok('comments = 1385 (panel page shows first 1000)', Array.isArray(comments) && comments.length === 1000 && commentsTotal === 1385, 'page n=' + comments.length + ' total=' + commentsTotal);

  // ---- Edge functions direct ----
  const stats = await rest('POST', `/functions/v1/${REF}/cms_stats`, { site_slug: 'nara_novel' });
  ok('edge cms_stats', stats.ok && stats.data.novels === 149 && stats.data.authors === 40 && stats.data.banners === 4 && stats.data.contracts_pending === 0, JSON.stringify(stats.data).slice(0, 150));
  const ca = await rest('POST', `/functions/v1/${REF}/cms_contracted_authors`, { site_slug: 'nara_novel' });
  ok('edge cms_contracted_authors', ca.ok && Array.isArray(ca.data.contracted_authors) && ca.data.contracted_authors.length === 19, JSON.stringify(ca.data).slice(0, 120));
  const fn2 = await rest('POST', `/functions/v1/${REF}/cms_finance`, {});
  ok('edge cms_finance', fn2.ok && fn2.data.coins_granted === 4113984955 && fn2.data.diamonds_granted === 3003999995 && fn2.data.coin_value_rp === 411398495500, JSON.stringify(fn2.data).slice(0, 120));

  // ---- WRITES with TEST data (all cleaned up) ----
  const ta = await rest('POST', `/api/v1/${REF}/tables/authors`, { site_slug: 'nara_novel', display_name: 'TEST Harness', username: 'test_harness_user', is_banned: false });
  ok('create TEST author', ta.status === 201 && ta.data.id, 'id=' + (ta.data.id || ''));
  const testAuthorId = ta.data.id;
  const blocked = await api('/authors/' + testAuthorId + '/block', { method: 'POST', body: { reason: 'TEST harness' } });
  ok('block TEST author', blocked && blocked.is_banned === true, 'is_banned=' + blocked.is_banned);
  const unblocked = await api('/authors/' + testAuthorId + '/unblock', { method: 'POST', body: {} });
  ok('unblock TEST author', unblocked && unblocked.is_banned === false, 'is_banned=' + unblocked.is_banned);
  const grant = await api('/coins/grant', { method: 'POST', body: { author_id: testAuthorId, author_name: 'TEST Harness', amount: 10, currency: 'koin' } });
  ok('coin grant 10 koin', grant && Number(grant.amount) === 10, JSON.stringify(grant).slice(0, 120));
  const wallets2 = await api('/wallets');
  const w = wallets2.find((x) => String(x.author_id) === String(testAuthorId));
  ok('wallet balance 10 after grant', w && Number(w.balance) === 10, 'balance=' + (w && w.balance));
  const grantD = await api('/coins/grant', { method: 'POST', body: { author_id: testAuthorId, author_name: 'TEST Harness', amount: 5, currency: 'diamond' } });
  ok('diamond grant 5', grantD && Number(grantD.amount) === 5, JSON.stringify(grantD).slice(0, 120));
  const wallets3 = await api('/wallets');
  const w3 = wallets3.find((x) => String(x.author_id) === String(testAuthorId));
  ok('wallet diamond_balance 5', w3 && Number(w3.diamond_balance) === 5, 'diamond=' + (w3 && w3.diamond_balance));
  const txs2 = await api('/transactions');
  ok('transactions = 41 after grants', Array.isArray(txs2) && txs2.length === 41, 'n=' + txs2.length);
  const fin2 = await api('/finance');
  ok('finance after grants (+10 koin, +5 diamond)', fin2 && fin2.coins_granted === finBase.coins + 10 && fin2.diamonds_granted === finBase.diamonds + 5 && fin2.coin_value_rp === (finBase.coins + 10) * 100, JSON.stringify(fin2).slice(0, 150));
  const tn = await rest('POST', `/api/v1/${REF}/tables/novels`, { site_slug: 'nara_novel', title: 'TEST Harness Novel', author_id: testAuthorId, author_name: 'TEST Harness', status: 'Berlanjut', is_premium: false, is_mature: false, read_count: 0, chapter_count: 2, description: 'TEST', cover_url: '' });
  ok('create TEST novel', tn.status === 201 && tn.data.id, 'id=' + (tn.data.id || ''));
  const testNovelId = tn.data.id;
  const tc1 = await rest('POST', `/api/v1/${REF}/tables/chapters`, { site_slug: 'nara_novel', novel_id: testNovelId, chapter_number: 1, title: 'TEST Bab 1', content: 'TEST isi bab 1', coin_price: 0, diamond_price: 0, is_locked: false });
  const tc2 = await rest('POST', `/api/v1/${REF}/tables/chapters`, { site_slug: 'nara_novel', novel_id: testNovelId, chapter_number: 2, title: 'TEST Bab 2', content: 'TEST isi bab 2', coin_price: 3, diamond_price: 0, is_locked: false });
  ok('create 2 TEST chapters', tc1.status === 201 && tc2.status === 201, 'ids ok');
  const patched = await api('/novels/' + testNovelId, { method: 'PATCH', body: { title: 'TEST Harness Novel (diubah)' } });
  ok('panel PATCH novel title', patched && patched.title === 'TEST Harness Novel (diubah)', 'title=' + (patched && patched.title));
  const susp = await api('/novels/' + testNovelId + '/suspend', { method: 'POST', body: { reason: 'TEST' } });
  ok('panel suspend novel', susp && susp.status === 'suspended', 'status=' + (susp && susp.status));
  const unsusp = await api('/novels/' + testNovelId + '/unsuspend', { method: 'POST', body: {} });
  ok('panel unsuspend novel', unsusp && (unsusp.status === 'approved' || unsusp.status === 'Berlanjut'), 'status=' + (unsusp && unsusp.status));
  const priced = await api('/novels/' + testNovelId + '/chapters/prices', { method: 'POST', body: { price: 9, from_chapter: 2 } });
  ok('bulk chapter price from ch 2', Array.isArray(priced) && priced.length === 1 && Number(priced[0].coin_price) === 9, 'n=' + (priced && priced.length));
  const single = await api('/novels/' + testNovelId + '/chapters/' + tc1.data.id, { method: 'PATCH', body: { coin_price: 4 } });
  ok('single chapter price PATCH', single && Number(single.coin_price) === 4, 'price=' + (single && single.coin_price));
  const delNovel = await api('/novels/' + testNovelId, { method: 'DELETE' });
  ok('panel DELETE novel', delNovel !== undefined, 'deleted');
  const chAfter = await tableCount('chapters', 'novel_id=eq.' + testNovelId);
  ok('chapters cascade-deleted with novel', chAfter === 0, 'remaining=' + chAfter);
  const nb = await api('/banners', { method: 'POST', body: { title: 'TEST Harness Banner', badge: 'TEST BADGE', subtitle: 'TEST sub', btn1_text: 'TEST Baca', btn1_target: '/test', btn2_text: 'TEST Info', btn2_target: '/info', placement: 'home_top', is_active: true, sort_order: 99 } });
  ok('create banner with all fields', nb && nb.badge === 'TEST BADGE' && nb.btn1_text === 'TEST Baca' && nb.placement === 'home_top', JSON.stringify(nb).slice(0, 160));
  const nbId = nb && nb.id;
  const nbPatch = await api('/banners/' + nbId, { method: 'PATCH', body: { title: 'TEST Harness Banner (diubah)' } });
  ok('panel PATCH banner', nbPatch && nbPatch.title === 'TEST Harness Banner (diubah)', 'title=' + (nbPatch && nbPatch.title));
  await api('/banners/' + nbId, { method: 'DELETE' });
  const bannersAfter = await api('/banners');
  ok('banner deleted, back to 4', Array.isArray(bannersAfter) && bannersAfter.length === 4, 'n=' + bannersAfter.length);
  await api('/settings', { method: 'PUT', body: { key: 'test_harness_key', value: 'TEST harness value' } });
  const settings2 = await api('/settings');
  ok('settings PUT string reads back as string', settings2.test_harness_key === 'TEST harness value', 'val=' + JSON.stringify(settings2.test_harness_key));
  await api('/settings/test_harness_key', { method: 'DELETE' });
  const settings3 = await api('/settings');
  ok('settings TEST key deleted', settings3.test_harness_key === undefined, 'keys=' + Object.keys(settings3).join(','));
  const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const up = await api('/uploads', { method: 'POST', body: { data: pngB64, filename: 'test-harness-1x1.png', content_type: 'image/png', bucket: 'covers', prefix: 'test/' } });
  ok('panel upload to covers bucket', up && up.ok && up.url, 'url=' + (up && up.url));
  if (up && up.url) {
    // The server returns a RELATIVE url; the browser resolves it against
    // the page origin, Node fetch needs it absolute.
    const absUrl = up.url.startsWith('http') ? up.url : BASE + up.url;
    const got = await fetch(absUrl);
    ok('uploaded file GET 200', got.status === 200, 'HTTP ' + got.status);
    const del = await rest('DELETE', `/storage/v1/${REF}/buckets/covers/test/test-harness-1x1.png`);
    ok('uploaded test file deleted', del.ok || del.status === 204, 'HTTP ' + del.status);
  }
  const txRows = await rest('GET', `/api/v1/${REF}/tables/coin_transactions?author_id=eq.${testAuthorId}&limit=100`);
  for (const row of (txRows.data.data || [])) await rest('DELETE', `/api/v1/${REF}/tables/coin_transactions?id=eq.${row.id}`);
  const wRows = await rest('GET', `/api/v1/${REF}/tables/coin_wallets?author_id=eq.${testAuthorId}&limit=10`);
  for (const row of (wRows.data.data || [])) await rest('DELETE', `/api/v1/${REF}/tables/coin_wallets?id=eq.${row.id}`);
  await api('/authors/' + testAuthorId, { method: 'DELETE' });
  const authorsAfter = await api('/authors');
  ok('TEST author deleted, back to 40', Array.isArray(authorsAfter) && authorsAfter.length === 40, 'n=' + authorsAfter.length);
  const txsAfter = await api('/transactions');
  ok('transactions back to 39', Array.isArray(txsAfter) && txsAfter.length === 39, 'n=' + txsAfter.length);
  const walletsAfter = await api('/wallets');
  ok('wallets back to 4', Array.isArray(walletsAfter) && walletsAfter.length === 4, 'n=' + walletsAfter.length);

  console.log(`HARNESS SUMMARY PASS=${pass} FAIL=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('HARNESS ERROR', e); process.exit(1); });
