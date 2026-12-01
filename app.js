/* ============================================================
   CMS SB Media — app.js
   SPA hash-routing, tanpa build step.

   KEAMANAN:
   - TIDAK ada key / token / URL Supabase di file ini.
   - Frontend hanya memanggil Edge Function CMS lewat CMS_API_URL.
   - CMS_API_URL kosong = MODE DEMO (data contoh lokal, localStorage).
   - Saat CMS_API_URL diisi (oleh backend, mis. lewat injeksi saat deploy),
     api() memakai fetch nyata dengan header Authorization: Bearer <token sesi>.
     Token sesi didapat dari alur OAuth Google di Edge Function — BUKAN
     disimpan sebagai konstanta di sini.

   WIRING NYATA (untuk backend): cari komentar "TODO WIRING".
   ============================================================ */
'use strict';

/* Isi dengan URL Edge Function CMS saat deploy, mis.
   'https://<ref>.supabase.co/functions/v1/cms-api'.
   Kosong = mode demo. JANGAN isi key anon/service di sini. */
const CMS_API_URL = 'https://lfitqurosymyilkzjnax.supabase.co/functions/v1/cms-api';

const SESSION_KEY = 'cms_admin';
const SITES_KEY = 'cms_sites_demo';
const SITE_KEY = 'cms_active_site';

/* ============================================================
   DATA DEMO — realistis, berbahasa Indonesia.
   Dipakai hanya saat CMS_API_URL kosong.
   ============================================================ */
const DEMO_SITES = [
  { id: 'nara_novel', name: 'Nara Novel', slug: 'nara_novel', domain: 'novel.sbmedia.my.id', type: 'novel', connected: true },
  { id: 'sb_media_blog', name: 'SB Media Blog', slug: 'sb_media_blog', domain: 'blog.sbmedia.my.id', type: 'blog', connected: false, note: 'Contoh — belum terhubung' },
];

const DEMO_NOVELS = [
  { id: 'n1', title: 'Senja di Ujung Langit', author: 'Alya Maharani', authorId: 'a1', status: 'Berlanjut', chapters: 42, reads: 128400, premium: true, genre: 'Romansa', rating: 4.8 },
  { id: 'n2', title: 'Di Balik Jendela Kereta', author: 'Alya Maharani', authorId: 'a1', status: 'Berlanjut', chapters: 18, reads: 96400, premium: false, genre: 'Pengalaman Hidup', rating: 4.9 },
  { id: 'n3', title: 'Pedang Terakhir Kerajaan Arunika', author: 'Raka Prasetyo', authorId: 'a2', status: 'Tamat', chapters: 120, reads: 342100, premium: true, genre: 'Fantasi', rating: 4.7 },
  { id: 'n4', title: 'Kopi Pahit di Stasiun Tua', author: 'Dewi Lestari Putri', authorId: 'a3', status: 'Berlanjut', chapters: 27, reads: 58100, premium: false, genre: 'Drama', rating: 4.5 },
  { id: 'n5', title: 'Detektif Bayangan: Kasus Jam 12 Malam', author: 'Fikri Ramadhan', authorId: 'a4', status: 'Hiatus', chapters: 15, reads: 31200, premium: true, genre: 'Misteri', rating: 4.4 },
  { id: 'n6', title: 'Cinta di Balik Layar Kaca', author: 'Salsabila Nadhifa', authorId: 'a5', status: 'Berlanjut', chapters: 63, reads: 187900, premium: true, genre: 'Romansa', rating: 4.6 },
  { id: 'n7', title: 'Rindu Kampung Halaman', author: 'Bimo Aditama', authorId: 'a6', status: 'Tamat', chapters: 35, reads: 44200, premium: false, genre: 'Keluarga', rating: 4.3 },
];

const DEMO_AUTHORS = [
  { id: 'a1', name: 'Alya Maharani', username: 'alyamaharani', novels: 2, reads: 224800, label: 'Penulis Nara', joined: '12 Jan 2025', vip_level: 'Gold', vip_frame: 'Bingkai Emas' },
  { id: 'a2', name: 'Raka Prasetyo', username: 'rakapras', novels: 1, reads: 342100, label: 'Penulis Nara', joined: '03 Mar 2025', vip_level: 'Silver', vip_frame: '' },
  { id: 'a3', name: 'Dewi Lestari Putri', username: 'dewilestari', novels: 1, reads: 58100, label: 'Penulis Lepas', joined: '21 Jun 2025' },
  { id: 'a4', name: 'Fikri Ramadhan', username: 'fikriramadhan', novels: 1, reads: 31200, label: 'Penulis Lepas', joined: '09 Agu 2025' },
  { id: 'a5', name: 'Salsabila Nadhifa', username: 'salsanadhifa', novels: 1, reads: 187900, label: 'Penulis Nara', joined: '17 Sep 2025' },
  { id: 'a6', name: 'Bimo Aditama', username: 'bimoaditama', novels: 1, reads: 44200, label: 'Pembaca', joined: '02 Nov 2025' },
];

const DEMO_CONTRACTS = [
  { id: 'c1', novel: 'Senja di Ujung Langit', author: 'Alya Maharani', reads: 128400, retention: '65%', status: 'pending', submitted: '28 Nov 2026' },
  { id: 'c2', novel: 'Pedang Terakhir Kerajaan Arunika', author: 'Raka Prasetyo', reads: 342100, retention: '72%', status: 'pending', submitted: '29 Nov 2026' },
  { id: 'c3', novel: 'Cinta di Balik Layar Kaca', author: 'Salsabila Nadhifa', reads: 187900, retention: '58%', status: 'pending', submitted: '30 Nov 2026' },
];

const DEMO_CHAT = [
  { id: 'm1', user: 'pembaca_setia99', text: 'Bab terbaru Senja di Ujung Langit bikin nangis, lanjutkan kak!', time: '08:42', muted: false },
  { id: 'm2', user: 'novelmania', text: 'Kapan update Pedang Terakhir? Udah nunggu seminggu.', time: '08:15', muted: false },
  { id: 'm3', user: 'spammer_xxx', text: 'CEK LINK DI BIO GUE, DAPET HADIAH GRATIS!!!', time: '07:58', muted: false },
  { id: 'm4', user: 'alyamaharani', text: 'Terima kasih semua yang sudah baca, bab baru tayang Jumat ya.', time: '07:30', muted: false },
  { id: 'm5', user: 'buku_lovers', text: 'Ada yang baca Kopi Pahit juga? Plot twist-nya gila banget.', time: '06:57', muted: false },
];

const DEMO_REPORTS = [
  { id: 'r1', reporter: 'pembaca_setia99', target: 'Komentar di "Detektif Bayangan" oleh spammer_xxx', reason: 'Spam / promosi', status: 'baru', time: '28 Nov 2026' },
  { id: 'r2', reporter: 'novelmania', target: 'Bab 12 "Kopi Pahit di Stasiun Tua"', reason: 'Konten plagiat', status: 'baru', time: '29 Nov 2026' },
  { id: 'r3', reporter: 'dewilestari', target: 'Pesan chat oleh user_anon77', reason: 'Ujaran kebencian', status: 'baru', time: '30 Nov 2026' },
  { id: 'r4', reporter: 'alyamaharani', target: 'Komentar di "Senja di Ujung Langit"', reason: 'Spoiler tanpa peringatan', status: 'selesai', time: '25 Nov 2026' },
];

const DEMO_TRANSACTIONS = [
  { id: 't1', date: '30 Nov 2026', user: 'pembaca_setia99', type: 'Beli bab (koin)', detail: 'Senja di Ujung Langit — Bab 41', amount: '-15 koin', kind: 'koin' },
  { id: 't2', date: '30 Nov 2026', user: 'novelmania', type: 'Top up', detail: 'Paket 100 koin', amount: '+100 koin', kind: 'koin' },
  { id: 't3', date: '29 Nov 2026', user: 'alyamaharani', type: 'Royalti', detail: 'Senja di Ujung Langit (Nov 2026)', amount: 'Rp 1.284.000', kind: 'royalti' },
  { id: 't4', date: '29 Nov 2026', user: 'rakapras', type: 'Royalti', detail: 'Pedang Terakhir Kerajaan Arunika (Nov 2026)', amount: 'Rp 3.421.000', kind: 'royalti' },
  { id: 't5', date: '28 Nov 2026', user: 'salsanadhifa', type: 'Royalti', detail: 'Cinta di Balik Layar Kaca (Nov 2026)', amount: 'Rp 1.879.000', kind: 'royalti' },
  { id: 't6', date: '28 Nov 2026', user: 'buku_lovers', type: 'Tukar diamond', detail: '30 diamond → 10 koin', amount: '+10 koin', kind: 'koin' },
];

const DEMO_BANNERS = [
  { id: 'b1', title: 'Novel Baru: Senja di Ujung Langit', kind: 'Banner', target: 'Beranda Nara Novel', active: true, until: '15 Des 2026', description: 'Sorotan novel baru di beranda Nara Novel.', image_url: '', link_url: '', sort_order: 1, is_active: true, starts_at: '2026-12-01', ends_at: '2026-12-15' },
  { id: 'b2', title: 'Promo Top Up Koin 2x', kind: 'Banner', target: 'Halaman Koin', active: true, until: '10 Des 2026', description: 'Bonus koin 2x untuk setiap top up.', image_url: '', link_url: '', sort_order: 2, is_active: true, starts_at: '2026-12-01', ends_at: '2026-12-10' },
  { id: 'b3', title: 'Event Menulis Desember: Cerita Perjalanan', kind: 'Event', target: 'Semua penulis', active: true, until: '31 Des 2026', description: 'Lomba menulis bulanan bertema cerita perjalanan.', image_url: '', link_url: '', sort_order: 1, is_active: true, starts_at: '2026-12-01', ends_at: '2026-12-31' },
  { id: 'b4', title: 'Diskon Premium Akhir Tahun', kind: 'Event', target: 'Beranda Nara Novel', active: false, until: '31 Des 2026', description: 'Diskon langganan premium akhir tahun.', image_url: '', link_url: '', sort_order: 2, is_active: false, starts_at: '2026-12-01', ends_at: '2026-12-31' },
];

const DEMO_ACTIVITY = [
  { text: 'Alya Maharani menerbitkan Bab 42 "Senja di Ujung Langit"', time: '30 Nov 2026, 20:14' },
  { text: 'Kontrak baru diajukan: "Cinta di Balik Layar Kaca" oleh Salsabila Nadhifa', time: '30 Nov 2026, 09:02' },
  { text: 'Laporan baru: spam di chat global oleh spammer_xxx', time: '29 Nov 2026, 18:40' },
  { text: 'Raka Prasetyo menyelesaikan novel "Pedang Terakhir Kerajaan Arunika"', time: '28 Nov 2026, 15:22' },
  { text: 'Banner "Promo Top Up Koin 2x" diaktifkan', time: '27 Nov 2026, 10:05' },
];

/* State demo yang bisa berubah (disimpan di memori sesi; kontrak/laporan/chat
   di mode demo berubah lokal saja — refresh mengembalikan data awal). */
const demoState = {
  contracts: JSON.parse(JSON.stringify(DEMO_CONTRACTS)),
  chat: JSON.parse(JSON.stringify(DEMO_CHAT)),
  reports: JSON.parse(JSON.stringify(DEMO_REPORTS)),
  banners: JSON.parse(JSON.stringify(DEMO_BANNERS)),
  novels: JSON.parse(JSON.stringify(DEMO_NOVELS)),
};

/* Cache daftar banner/event terakhir dari server (dipakai tombol Edit —
   di mode nyata item TIDAK ada di demoState). */
let bannerCache = [];
/* warnings[] terakhir dari respons API (khususnya endpoint koin) —
   ditampilkan apa adanya di halaman terkait, bukan disembunyikan. */
let lastApiWarnings = [];

/* ============================================================
   UTIL
   ============================================================ */
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function fmtNum(n) { return Number(n).toLocaleString('id-ID'); }
function fmtRp(n) { return 'Rp ' + fmtNum(n); }

let toastTimer = null;
function toast(msg, isError) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('error', !!isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}

/* ---------- Modal generik ---------- */
function openModal(title, bodyHtml) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = bodyHtml;
  $('#modalOverlay').hidden = false;
}
function closeModal() { $('#modalOverlay').hidden = true; }
$('#modalClose').addEventListener('click', closeModal);
$('#modalOverlay').addEventListener('click', (e) => { if (e.target === $('#modalOverlay')) closeModal(); });

/* Klik tombol tutup pada kotak notice: hapus kotaknya dari DOM dan
   catat key-nya di sessionStorage supaya tidak muncul lagi di sesi ini
   (halaman di-render ulang lewat innerHTML tiap navigasi, jadi helper
   notice() yang mencegah kotak muncul kembali). */
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.notice-close');
  if (!btn) return;
  const box = btn.closest('.notice');
  if (!box) return;
  const key = box.getAttribute('data-notice');
  if (key) sessionStorage.setItem('cms_notice_closed_' + key, '1');
  box.remove();
});

/* ============================================================
   SESI ADMIN
   Satu akun admin: Google dewikarina036@gmail.com (Dewi Karina).
   Mode demo: sesi disimpan di localStorage cms_admin.
   TODO WIRING (nyata): setelah OAuth Google di Edge Function selesai,
   Edge Function mengembalikan { token, name, email } — simpan token itu
   di localStorage cms_admin, dan api() mengirimnya sebagai Bearer.
   ============================================================ */
function getSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); }
  catch (e) { return null; }
}
function setSession(session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}
function clearSession() { localStorage.removeItem(SESSION_KEY); }

function loginAsDemo() {
  setSession({
    name: 'Dewi Karina',
    email: 'dewikarina036@gmail.com',
    provider: 'google',
    demo: true,
    token: null, // mode demo: tidak ada token nyata
    loggedInAt: new Date().toISOString(),
  });
  enterApp();
  toast('Masuk sebagai admin demo (Dewi Karina).');
}

/* ============================================================
   API — satu pintu keluar ke backend.
   CMS_API_URL kosong  -> data demo lokal (demoApi).
   CMS_API_URL terisi  -> fetch nyata ke Edge Function CMS (realApi),
   yang menerjemahkan path frontend ke rute Edge Function:
     GET  /novels            -> GET  /sites/:slug/table/novels
     GET  /novels/:id        -> GET  /sites/:slug/table/novels?id=eq.:id
     GET  /authors           -> GET  /sites/:slug/table/authors
     GET  /contracts/pending -> GET  /contracts/pending?site=:slug
     GET  /contracts         -> pending + tabel contract_applications
     GET  /chat              -> GET  /sites/:slug/table/chat_messages
     GET  /reports           -> GET  /reports?site=:slug
     GET  /transactions      -> GET  /sites/:slug/table/coin_transactions
     GET  /sites             -> GET  /sites (dinormalisasi ke bentuk demo)
     POST /sites             -> POST /sites {slug, name, domain, site_type}
     POST /contracts/:id/approve|reject, /chat/:id/delete|mute,
          /reports/:id/resolve|reject -> rute yang sama di Edge Function
   KESENJANGAN (dicatat di hidden_files/qa.log, bukan disembunyikan):
   - GET /transactions: baris mentah coin_transactions; kolomnya
     mengikuti skema situs (belum tentu date/user/type/detail/amount).
     normTx() memetakan seperlunya; bila respons membawa warnings[],
     warnings itu disimpan di lastApiWarnings dan ditampilkan di halaman
     Koin — data ditampilkan apa adanya, jangan crash.
   - Nama kolom situs (novel/author/kontrak/laporan/chat) dinormalisasi
     seperlunya (normNovel dst.) karena skema tiap situs bisa berbeda.
   v0.2 (TERSAMBUNG):
   - GET /sites/:slug/activity -> aktivitas terakhir (dashboard).
   - GET/POST/PATCH/DELETE /sites/:slug/banners dan /sites/:slug/events
     -> CRUD banner & event nyata (bukan lagi table('banners')).
   - GET /auth/google/url + /auth/google/callback -> login Google nyata;
     501 {error:"google_oauth_not_configured"} = belum dikonfigurasi,
     tampilkan pesan jujur dan tetap izinkan mode demo.
   ============================================================ */
async function api(path, options) {
  if (!CMS_API_URL) return demoApi(path, options || {});
  return realApi(path, options || {});
}

/* Slug Edge Function: huruf kecil, angka, underscore saja. */
function normSlug(site) {
  return String((site && (site.slug || site.id)) || 'nara_novel').toLowerCase().replace(/-/g, '_');
}
function normContractStatus(s) {
  if (s === 'approved') return 'disetujui';
  if (s === 'rejected') return 'ditolak';
  return s || 'pending';
}
function normNovel(n) {
  if (!n) return n;
  return Object.assign({}, n, {
    title: n.title || '',
    author: n.author_name || n.author || n.author_id || '',
    status: n.status || 'Berlanjut',
    chapters: n.chapter_count != null ? n.chapter_count : (n.chapters || 0),
    reads: n.reads != null ? n.reads : (n.views || 0),
    premium: !!(n.is_premium != null ? n.is_premium : n.premium),
    genre: n.genre || '',
    rating: n.rating || 0,
  });
}
function normAuthor(a) {
  if (!a) return a;
  return Object.assign({}, a, {
    name: a.display_name || a.name || a.username || '',
    username: a.username || '',
    novels: a.novel_count != null ? a.novel_count : (a.novels || 0),
    reads: a.total_reads != null ? a.total_reads : (a.reads || 0),
    label: a.label || 'Penulis Lepas',
    joined: a.joined || a.created_at || '',
    /* VIP hanya DITAMPILKAN di halaman Penulis bila ada di data.
       Sistem VIP dibangun terpisah (chat Nara Novel) — jangan duplikasi. */
    vip_level: a.vip_level || a.vipLevel || '',
    vip_frame: a.vip_frame || a.vipFrame || '',
  });
}
function normContract(c) {
  if (!c) return c;
  return Object.assign({}, c, {
    novel: c.novel_title || c.novel || c.novel_id || '',
    author: c.author_name || c.author || c.author_id || '',
    reads: c.reads || 0,
    retention: c.retention || '-',
    status: normContractStatus(c.status),
    submitted: c.submitted || c.created_at || '',
  });
}
function normReport(r) {
  if (!r) return r;
  const s = String(r.status || 'baru').toLowerCase();
  const status = (s === 'open' || s === 'new') ? 'baru'
    : (s === 'resolved' || s === 'selesai') ? 'selesai'
    : (s === 'rejected' || s === 'ditolak') ? 'ditolak' : s;
  return Object.assign({}, r, {
    reporter: r.reporter || r.reporter_id || '',
    target: r.target || r.target_text || '',
    reason: r.reason || '',
    status,
    time: r.time || r.created_at || '',
  });
}
function normChat(m) {
  if (!m) return m;
  return Object.assign({}, m, {
    user: m.username || m.user || m.user_id || '',
    text: m.message || m.text || m.content || '',
    time: m.time || m.created_at || '',
    muted: !!(m.muted || m.muted_until),
    muteUntil: m.muteUntil || m.muted_until || '',
  });
}
/* "1 jam" -> 1, "24 jam" -> 24, "7 hari" -> 168, "30 hari" -> 720. */
function parseMuteHours(duration) {
  const d = String(duration || '24 jam');
  const num = parseInt(d, 10);
  if (/hari/.test(d)) return Math.min(720, Math.max(1, (isNaN(num) ? 1 : num) * 24));
  return Math.min(720, Math.max(1, isNaN(num) ? 24 : num));
}

/* Aktivitas v0.2: {id,site_slug,actor_email,action,entity,entity_id,
   detail,created_at} -> bentuk tampil {id,text,time}. */
function normActivity(a) {
  if (!a) return a;
  if (a.text != null && a.time != null) return a; // sudah bentuk demo
  const parts = [a.actor_email || a.actor || '', a.action || '', a.entity || '', a.entity_id || '', a.detail || '']
    .filter((x) => String(x).trim() !== '');
  return {
    id: a.id,
    text: parts.join(' ') || a.text || '',
    time: a.created_at || a.time || '',
  };
}

/* Banner/event v0.2: {id,title,description,image_url,link_url,
   sort_order,is_active,starts_at,ends_at} -> bentuk tampil.
   Field lama demo (kind/target/active/until) dipertahankan sebagai alias
   supaya render + harness lama tetap jalan. */
function normBannerEvent(row, kind) {
  if (!row) return row;
  const active = row.is_active != null ? !!row.is_active : (row.active != null ? !!row.active : true);
  return Object.assign({}, row, {
    kind: kind || row.kind || 'Banner',
    title: row.title || '',
    description: row.description || row.target || '',
    target: row.description || row.target || '',
    image_url: row.image_url || '',
    link_url: row.link_url || '',
    sort_order: row.sort_order != null ? row.sort_order : 0,
    is_active: active,
    active,
    starts_at: row.starts_at || '',
    ends_at: row.ends_at || '',
    until: row.ends_at || row.until || '',
  });
}

/* Hanya field kontrak v0.2 yang dikirim ke server saat POST/PATCH
   banner/event — jangan kirim alias demo (kind/target/active/until). */
function bannerPayload(b) {
  const out = {};
  if (b.title != null) out.title = b.title;
  if (b.description != null) out.description = b.description;
  if (b.image_url != null) out.image_url = b.image_url;
  if (b.link_url != null) out.link_url = b.link_url;
  if (b.sort_order != null) out.sort_order = Number(b.sort_order) || 0;
  if (b.is_active != null) out.is_active = !!b.is_active;
  else if (b.active != null) out.is_active = !!b.active;
  if (b.starts_at) out.starts_at = b.starts_at;
  if (b.ends_at) out.ends_at = b.ends_at;
  return out;
}

/* Transaksi koin: kolom situs bisa beda-beda — petakan seperlunya dan
   tampilkan apa adanya; jangan crash bila kolom tidak ada. */
function normTx(t) {
  if (!t) return t;
  return Object.assign({}, t, {
    date: t.date || t.created_at || t.time || '',
    user: t.user || t.username || t.user_id || '',
    type: t.type || t.kind || t.category || '',
    detail: t.detail || t.description || t.note || '',
    amount: t.amount != null ? String(t.amount) : '',
    kind: t.kind || t.type || '',
  });
}

async function realApi(path, options) {
  const method = (options && options.method) || 'GET';
  const slug = normSlug(getActiveSite());
  const call = async (p, opts) => {
    const session = getSession();
    const res = await fetch(CMS_API_URL + p, {
      method: (opts && opts.method) || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(session && session.token ? { Authorization: 'Bearer ' + session.token } : {}),
      },
      body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (!res.ok) throw new Error('API gagal: HTTP ' + res.status);
    const body = await res.json();
    /* Respons boleh membawa warnings[] (mis. kolom situs berbeda dari
       yang diharapkan) — simpan untuk ditampilkan, jangan crash. */
    if (body && Array.isArray(body.warnings) && body.warnings.length) {
      lastApiWarnings = body.warnings.slice();
    }
    return body;
  };
  const dataOf = (r, key) => (r && typeof r === 'object' && key in r ? r[key] : r);
  const table = async (t, qs) => {
    const r = await call('/sites/' + slug + '/table/' + t + (qs ? '?' + qs : ''));
    const rows = dataOf(r, 'data');
    return Array.isArray(rows) ? rows : [];
  };

  if (method === 'GET') {
    if (path === '/sites') {
      const rows = dataOf(await call('/sites'), 'sites');
      return (Array.isArray(rows) ? rows : []).map((s) => ({
        id: s.slug, slug: s.slug, name: s.name, domain: s.domain,
        type: s.site_type || s.type || 'lainnya', connected: true,
      }));
    }
    if (path === '/novels') return (await table('novels', 'select=*&order=created_at.desc')).map(normNovel);
    if (path.startsWith('/novels/')) {
      const rows = await table('novels', 'select=*&id=eq.' + encodeURIComponent(path.split('/')[2]) + '&limit=1');
      return rows.length ? normNovel(rows[0]) : null;
    }
    if (path === '/authors') return (await table('authors', 'select=*&order=created_at.desc')).map(normAuthor);
    if (path === '/contracts/pending') {
      const r = await call('/contracts/pending?site=' + encodeURIComponent(slug));
      return (dataOf(r, 'contracts') || []).map(normContract);
    }
    if (path === '/contracts') {
      const pending = await realApi('/contracts/pending', {});
      const all = await table('contract_applications', 'select=*&order=created_at.desc');
      const seen = new Set(pending.map((c) => c.id));
      const decided = all.filter((c) => c.status !== 'pending' && !seen.has(c.id)).map(normContract);
      return pending.concat(decided);
    }
    if (path === '/chat') return (await table('chat_messages', 'select=*&order=created_at.desc&limit=100')).map(normChat);
    if (path === '/reports') {
      const r = await call('/reports?site=' + encodeURIComponent(slug));
      return (dataOf(r, 'reports') || []).map(normReport);
    }
    if (path === '/transactions') return (await table('coin_transactions', 'select=*&order=created_at.desc&limit=100')).map(normTx);
    if (path === '/activity') {
      const r = await call('/sites/' + slug + '/activity');
      const rows = dataOf(r, 'activity');
      return (Array.isArray(rows) ? rows : []).map(normActivity);
    }
    if (path === '/banners') {
      const r = await call('/sites/' + slug + '/banners');
      const rows = dataOf(r, 'banners');
      return (Array.isArray(rows) ? rows : []).map((x) => normBannerEvent(x, 'Banner'));
    }
    if (path === '/events') {
      const r = await call('/sites/' + slug + '/events');
      const rows = dataOf(r, 'events');
      return (Array.isArray(rows) ? rows : []).map((x) => normBannerEvent(x, 'Event'));
    }
  }
  if (method === 'POST') {
    if (path === '/sites') {
      const b = (options && options.body) || {};
      const s = String(b.slug || '').toLowerCase().replace(/-/g, '_');
      const created = await call('/sites', { method: 'POST', body: {
        slug: s, name: b.name, domain: b.domain, site_type: b.site_type || b.type || 'lainnya',
      } });
      const site = dataOf(created, 'site') || created;
      return {
        id: site.slug || s, slug: site.slug || s, name: site.name || b.name,
        domain: site.domain || b.domain, type: site.site_type || b.type || 'lainnya',
        connected: false,
      };
    }
    if (path.startsWith('/contracts/') && (path.endsWith('/approve') || path.endsWith('/reject'))) {
      return call(path, { method: 'POST', body: Object.assign({ site: slug }, (options && options.body) || {}) });
    }
    if (path.startsWith('/chat/') && path.endsWith('/delete')) {
      return call(path, { method: 'POST', body: { site: slug } });
    }
    if (path.startsWith('/chat/') && path.endsWith('/mute')) {
      const b = (options && options.body) || {};
      return call(path, { method: 'POST', body: { site: slug, hours: parseMuteHours(b.duration), reason: b.reason || 'Muted dari CMS' } });
    }
    if (path.startsWith('/reports/') && (path.endsWith('/resolve') || path.endsWith('/reject'))) {
      return call(path, { method: 'POST', body: Object.assign({ site: slug }, (options && options.body) || {}) });
    }
    // Banner & event v0.2: CRUD nyata via /sites/:slug/banners|events.
    if (path === '/banners' || path === '/events') {
      const kind = path === '/banners' ? 'Banner' : 'Event';
      const created = await call('/sites/' + slug + path, { method: 'POST', body: bannerPayload((options && options.body) || {}) });
      const row = dataOf(created, kind === 'Banner' ? 'banner' : 'event') || created;
      return normBannerEvent(row, kind);
    }
  }
  if (method === 'PATCH') {
    if (path.startsWith('/banners/') || path.startsWith('/events/')) {
      const kind = path.startsWith('/banners/') ? 'Banner' : 'Event';
      const updated = await call('/sites/' + slug + path, { method: 'PATCH', body: bannerPayload((options && options.body) || {}) });
      const row = dataOf(updated, kind === 'Banner' ? 'banner' : 'event') || updated;
      return normBannerEvent(row, kind);
    }
  }
  if (method === 'DELETE') {
    if (path.startsWith('/banners/') || path.startsWith('/events/')) {
      return call('/sites/' + slug + path, { method: 'DELETE' });
    }
  }
  throw new Error('Path API tidak dikenal di mode nyata: ' + method + ' ' + path);
}

/* Penjawab demo untuk path yang dipakai halaman. */
async function demoApi(path, options) {
  const method = options.method || 'GET';
  // GET
  if (method === 'GET') {
    if (path === '/sites') return getSites();
    if (path === '/novels') return demoState.novels;
    if (path === '/authors') return DEMO_AUTHORS;
    if (path === '/contracts/pending') return demoState.contracts.filter((c) => c.status === 'pending');
    if (path === '/contracts') return demoState.contracts;
    if (path === '/chat') return demoState.chat;
    if (path === '/reports') return demoState.reports;
    if (path === '/transactions') return DEMO_TRANSACTIONS.map(normTx);
    if (path === '/banners') return demoState.banners.filter((b) => b.kind === 'Banner').map((b) => normBannerEvent(b, 'Banner'));
    if (path === '/events') return demoState.banners.filter((b) => b.kind === 'Event').map((b) => normBannerEvent(b, 'Event'));
    if (path === '/activity') return DEMO_ACTIVITY;
    if (path.startsWith('/novels/')) {
      const novel = demoState.novels.find((n) => n.id === path.split('/')[2]);
      return novel || null;
    }
  }
  // POST (aksi demo: ubah state lokal, kembalikan hasil)
  if (method === 'POST') {
    if (path.startsWith('/contracts/') && path.endsWith('/approve')) {
      const c = demoState.contracts.find((x) => x.id === path.split('/')[2]);
      if (c) { c.status = 'disetujui'; }
      return { ok: true };
    }
    if (path.startsWith('/contracts/') && path.endsWith('/reject')) {
      const c = demoState.contracts.find((x) => x.id === path.split('/')[2]);
      if (c) { c.status = 'ditolak'; c.reason = (options.body || {}).reason || ''; }
      return { ok: true };
    }
    if (path.startsWith('/chat/') && path.endsWith('/delete')) {
      demoState.chat = demoState.chat.filter((m) => m.id !== path.split('/')[2]);
      return { ok: true };
    }
    if (path.startsWith('/chat/') && path.endsWith('/mute')) {
      const m = demoState.chat.find((x) => x.id === path.split('/')[2]);
      if (m) { m.muted = true; m.muteUntil = (options.body || {}).duration || '1 jam'; }
      return { ok: true };
    }
    if (path.startsWith('/reports/') && (path.endsWith('/resolve') || path.endsWith('/reject'))) {
      const r = demoState.reports.find((x) => x.id === path.split('/')[2]);
      if (r) { r.status = path.endsWith('/resolve') ? 'selesai' : 'ditolak'; }
      return { ok: true };
    }
    if (path.startsWith('/banners/') && path.endsWith('/toggle')) {
      const b = demoState.banners.find((x) => x.id === path.split('/')[2]);
      if (b) { b.active = !b.active; b.is_active = b.active; }
      return { ok: true };
    }
    if (path.startsWith('/banners/') && path.endsWith('/delete')) {
      demoState.banners = demoState.banners.filter((x) => x.id !== path.split('/')[2]);
      return { ok: true };
    }
    if (path === '/banners' || path === '/events') {
      const kind = path === '/banners' ? 'Banner' : 'Event';
      const b = Object.assign(
        { id: 'b' + Date.now(), kind, active: true, is_active: true, sort_order: 0 },
        bannerPayload(options.body || {}),
        { kind }
      );
      /* Simpan juga alias demo (target/until) supaya tampilan lama tetap
         jalan bila ada yang membacanya. */
      b.target = b.description || '';
      b.until = b.ends_at || '';
      b.active = b.is_active;
      demoState.banners.push(b);
      return normBannerEvent(b, kind);
    }
    if (path === '/sites') {
      const sites = getSites();
      const s = Object.assign({ id: 's' + Date.now(), connected: false }, options.body);
      sites.push(s);
      saveSites(sites);
      return s;
    }
  }
  // PATCH / DELETE (banner/event v0.2, mode demo: ubah state lokal)
  if (method === 'PATCH') {
    if (path.startsWith('/banners/') || path.startsWith('/events/')) {
      const b = demoState.banners.find((x) => x.id === path.split('/')[2]);
      if (!b) return null;
      const patch = bannerPayload(options.body || {});
      Object.assign(b, patch);
      if (patch.description != null) b.target = patch.description;
      if (patch.ends_at) b.until = patch.ends_at;
      if (patch.is_active != null) b.active = patch.is_active;
      return normBannerEvent(b, b.kind);
    }
  }
  if (method === 'DELETE') {
    if (path.startsWith('/banners/') || path.startsWith('/events/')) {
      demoState.banners = demoState.banners.filter((x) => x.id !== path.split('/')[2]);
      return { ok: true };
    }
  }
  return null;
}

/* ---------- Situs (localStorage di mode demo) ---------- */
function getSites() {
  try {
    const raw = localStorage.getItem(SITES_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* abaikan, pakai default */ }
  return JSON.parse(JSON.stringify(DEMO_SITES));
}
function saveSites(sites) { localStorage.setItem(SITES_KEY, JSON.stringify(sites)); }
function getActiveSiteId() { return localStorage.getItem(SITE_KEY) || 'nara_novel'; }
function setActiveSiteId(id) { localStorage.setItem(SITE_KEY, id); }
function getActiveSite() {
  const sites = getSites();
  return sites.find((s) => s.id === getActiveSiteId()) || sites[0];
}

/* ============================================================
   ROUTER — hash routing
   #/dashboard #/situs #/novel #/novel/<id> #/penulis #/kontrak
   #/chat #/laporan #/koin #/banner
   ============================================================ */
const ROUTES = {
  dashboard: renderDashboard,
  situs: renderSites,
  novel: renderNovels,
  penulis: renderAuthors,
  kontrak: renderContracts,
  chat: renderChat,
  laporan: renderReports,
  koin: renderCoins,
  banner: renderBanners,
  event: renderBanners, // alias: halaman "Banner & Event" juga melayani #/event
};

function currentRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean);
  return { name: parts[0] || 'dashboard', param: parts[1] || null };
}

function render() {
  if (!getSession()) { showLogin(); return; }
  const { name, param } = currentRoute();
  const fn = ROUTES[name] || renderDashboard;
  const activeRoute = name === 'event' ? 'banner' : name;
  $$('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.route === activeRoute));
  fn(param);
  refreshBadges();
  $('#app').focus();
}

function updateBadges() {
  const pending = demoState.contracts.filter((c) => c.status === 'pending').length;
  const reports = demoState.reports.filter((r) => r.status === 'baru').length;
  const cb = $('#contractBadge');
  cb.textContent = pending; cb.hidden = pending === 0;
  const rb = $('#reportBadge');
  rb.textContent = reports; rb.hidden = reports === 0;
}

/* Mode nyata: badge dihitung dari API (demoState hanya untuk mode demo). */
async function refreshBadgesReal() {
  try {
    const [pending, reports] = await Promise.all([api('/contracts/pending'), api('/reports')]);
    const cb = $('#contractBadge');
    cb.textContent = pending.length; cb.hidden = pending.length === 0;
    const open = reports.filter((r) => r.status === 'baru').length;
    const rb = $('#reportBadge');
    rb.textContent = open; rb.hidden = open === 0;
  } catch (e) { /* biarkan badge apa adanya bila API gagal */ }
}

function refreshBadges() {
  updateBadges();
  if (CMS_API_URL) refreshBadgesReal();
}

/* ============================================================
   LOGIN / SHELL
   ============================================================ */
function showLogin() {
  $('#loginScreen').hidden = false;
  $('#appShell').hidden = true;
}

function enterApp() {
  const session = getSession();
  if (!session) { showLogin(); return; }
  $('#loginScreen').hidden = true;
  $('#appShell').hidden = false;
  $('#adminName').textContent = session.name;
  $('#adminEmail').textContent = session.email;
  $('#adminAvatar').textContent = initials(session.name);
  if (!location.hash) location.hash = '#/dashboard';
  if (CMS_API_URL) {
    // Mode nyata: daftar situs diambil dari Edge Function, bukan dari
    // data demo localStorage. Bila API gagal, pakai daftar lokal apa adanya.
    api('/sites').then((sites) => { saveSites(sites); buildSiteSelect(); render(); })
      .catch(() => { buildSiteSelect(); render(); });
  } else {
    buildSiteSelect();
    render();
  }
}

function initials(name) {
  return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

function buildSiteSelect() {
  const sel = $('#siteSelect');
  sel.innerHTML = getSites().map((s) =>
    '<option value="' + escHtml(s.id) + '"' + (s.id === getActiveSiteId() ? ' selected' : '') + '>' +
    escHtml(s.name) + (s.connected ? '' : ' (belum terhubung)') + '</option>'
  ).join('');
}

$('#siteSelect').addEventListener('change', (e) => {
  setActiveSiteId(e.target.value);
  const site = getActiveSite();
  if (!site.connected) {
    toast('Situs "' + site.name + '" belum terhubung ke Supabase.');
  }
  render();
});

$('#btnLogout').addEventListener('click', () => {
  clearSession();
  location.hash = '#/dashboard';
  showLogin();
  toast('Anda sudah keluar.');
});

/* Pesan jujur bila login Google belum dikonfigurasi di Edge Function. */
const GOOGLE_OAUTH_MSG = 'Login Google belum dikonfigurasi — pakai mode demo';

function showGoogleLoginMsg(msg) {
  const el = $('#googleLoginMsg');
  if (el) { el.textContent = msg; el.hidden = false; }
}

/* Tombol login Google (v0.2).
   Mode demo (CMS_API_URL kosong): langsung masuk sebagai admin demo.
   Mode nyata: minta URL OAuth ke Edge Function (GET /auth/google/url)
   lalu redirect browser ke URL itu. Bila Edge menjawab 501
   {error:"google_oauth_not_configured"} — atau responsnya memang
   membawa error itu — tampilkan pesan jujur dan tetap izinkan mode
   demo; JANGAN klaim login nyata kalau belum terkonfigurasi. */
async function startGoogleLogin() {
  if (!CMS_API_URL) { loginAsDemo(); return; }
  const btn = $('#btnGoogleLogin');
  btn.disabled = true;
  try {
    const res = await fetch(CMS_API_URL + '/auth/google/url');
    const data = await res.json().catch(() => ({}));
    if (res.status === 501 || (data && data.error === 'google_oauth_not_configured')) {
      showGoogleLoginMsg(GOOGLE_OAUTH_MSG);
      toast(GOOGLE_OAUTH_MSG, true);
      return;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    if (!data || !data.url) throw new Error('Respons /auth/google/url tidak berisi url.');
    location.href = data.url;
  } catch (e) {
    toast('Gagal memulai login Google: ' + e.message, true);
  } finally {
    btn.disabled = false;
  }
}

/* Callback OAuth: halaman menangani ?code=&state= dengan memanggil
   GET /auth/google/callback?code=&state= lalu menyimpan token sesi.
   Mengembalikan true bila ada parameter code (ditangani di sini),
   false bila tidak ada callback untuk diproses. */
async function handleGoogleCallback() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  if (!code || !CMS_API_URL) return false;
  showLogin();
  showGoogleLoginMsg('Memproses login Google…');
  try {
    const qs = '?code=' + encodeURIComponent(code) +
      (params.get('state') ? '&state=' + encodeURIComponent(params.get('state')) : '');
    const res = await fetch(CMS_API_URL + '/auth/google/callback' + qs);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data && (data.error || data.message)) || ('HTTP ' + res.status));
    const sess = (data && data.session) || (data && data.user) || data || {};
    const token = sess.token || (data && (data.token || data.session_token));
    if (!token) throw new Error('Callback Google tidak mengembalikan token sesi.');
    setSession({
      name: sess.name || sess.email || 'Admin',
      email: sess.email || '',
      provider: 'google',
      demo: false,
      token,
      loggedInAt: new Date().toISOString(),
    });
    /* Bersihkan ?code= dari URL supaya refresh tidak mengulang callback. */
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* abaikan */ }
    enterApp();
    toast('Masuk dengan Google.');
  } catch (e) {
    showGoogleLoginMsg('Login Google gagal: ' + e.message + ' — pakai mode demo bila perlu.');
    toast('Login Google gagal: ' + e.message, true);
  }
  return true;
}

$('#btnGoogleLogin').addEventListener('click', startGoogleLogin);
$('#btnDemoLogin').addEventListener('click', loginAsDemo);

/* ============================================================
   HALAMAN
   ============================================================ */
function pageHead(title, sub, actionHtml) {
  return '<div class="page-head"><div><h1>' + escHtml(title) + '</h1>' +
    (sub ? '<p>' + escHtml(sub) + '</p>' : '') + '</div>' +
    (actionHtml ? '<div>' + actionHtml + '</div>' : '') + '</div>';
}

function statusBadge(status) {
  const map = {
    'Berlanjut': 'badge-green', 'Tamat': 'badge-blue', 'Hiatus': 'badge-amber',
    'pending': 'badge-amber', 'baru': 'badge-red', 'disetujui': 'badge-green',
    'ditolak': 'badge-red', 'selesai': 'badge-green',
    'Penulis Nara': 'badge-blue', 'Penulis Lepas': 'badge-gray', 'Pembaca': 'badge-gray',
  };
  return '<span class="badge ' + (map[status] || 'badge-gray') + '">' + escHtml(status) + '</span>';
}

/* ---------- Notice yang bisa ditutup ----------
   notice(html, key, extraClass): render kotak .notice dengan tombol
   tutup (×) di kanan atas. Bila key sudah ditutup di sesi ini
   (sessionStorage) atau isi html kosong/blank, kembalikan string
   kosong — jangan pernah render kotak kosong. */
function notice(html, key, extraClass) {
  if (!html || !String(html).trim()) return '';
  if (key && sessionStorage.getItem('cms_notice_closed_' + key)) return '';
  return '<div class="notice' + (extraClass ? ' ' + extraClass : '') + '"' +
    (key ? ' data-notice="' + escHtml(key) + '"' : '') + '>' + html +
    '<button type="button" class="notice-close" aria-label="Tutup pemberitahuan">&times;</button></div>';
}

function demoNotice() {
  if (CMS_API_URL) return '';
  return notice('Mode demo — data di halaman ini contoh dan perubahan hanya tersimpan lokal di browser ini. ' +
    'Sambungkan CMS_API_URL ke Edge Function CMS untuk data nyata.', 'demo');
}

function siteGuard() {
  const site = getActiveSite();
  if (site.connected) return '';
  return notice('Situs "' + escHtml(site.name) + '" belum terhubung. ' +
    'Ini situs contoh — hubungkan dulu lewat halaman Situs (kredensial Supabase situs ' +
    'disimpan sebagai secrets di Edge Function, bukan di sini).', 'siteguard', 'warning');
}

/* ---------- Dashboard ---------- */
async function renderDashboard() {
  const app = $('#app');
  const novels = await api('/novels');
  const totalReads = novels.reduce((s, n) => s + n.reads, 0);
  /* Aktivitas v0.2: GET /sites/:slug/activity. Bila API belum ada /
     gagal, pakai aktivitas demo dengan catatan jujur — jangan tampilkan
     data contoh seolah-olah data nyata. */
  let activity = [];
  let activityFallback = false;
  try {
    activity = await api('/activity');
  } catch (e) {
    activity = DEMO_ACTIVITY;
    activityFallback = true;
  }
  let pendingCount = demoState.contracts.filter((c) => c.status === 'pending').length;
  try {
    pendingCount = (await api('/contracts/pending')).length;
  } catch (e) { /* biarkan hitungan demo bila API gagal */ }
  const latest = novels.slice().sort((a, b) => b.chapters - a.chapters).slice(0, 5);
  const site = getActiveSite();

  app.innerHTML = pageHead('Dashboard', 'Ringkasan ' + site.name + ' — ' + new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })) +
    demoNotice() + siteGuard() +
    '<div class="stat-grid">' +
      statCard('Total Novel', fmtNum(novels.length), novels.filter((n) => n.status === 'Berlanjut').length + ' berlanjut') +
      statCard('Total Dibaca', fmtNum(totalReads), 'semua novel') +
      statCard('Total Bab', fmtNum(novels.reduce((s, n) => s + n.chapters, 0)), 'di semua novel') +
      statCard('Kontrak Pending', fmtNum(pendingCount), 'menunggu tinjauan') +
    '</div>' +
    '<div class="card"><div class="card-head"><h2>Novel terbaru</h2><a href="#/novel">Lihat semua</a></div>' +
      '<ul class="list">' + latest.map((n) =>
        '<li><div class="list-body"><div class="list-title"><a href="#/novel/' + n.id + '">' + escHtml(n.title) + '</a></div>' +
        '<div class="list-meta">' + escHtml(n.author) + ' · ' + n.chapters + ' bab · ' + fmtNum(n.reads) + ' dibaca</div></div>' +
        statusBadge(n.status) + '</li>').join('') + '</ul></div>' +
    '<div class="card"><div class="card-head"><h2>Aktivitas terakhir</h2></div>' +
      (activityFallback ? '<p class="muted">Aktivitas contoh — endpoint /activity belum tersedia.</p>' : '') +
      (activity.length
        ? '<ul class="list">' + activity.map((a) =>
          '<li><div class="list-body"><div class="list-title">' + escHtml(a.text) + '</div>' +
          '<div class="list-meta">' + escHtml(a.time) + '</div></div></li>').join('') + '</ul>'
        : '<p class="empty">Belum ada aktivitas.</p>') + '</div>';
}

function statCard(label, value, sub) {
  return '<div class="stat-card"><div class="stat-label">' + escHtml(label) + '</div>' +
    '<div class="stat-value">' + escHtml(value) + '</div>' +
    '<div class="stat-sub">' + escHtml(sub) + '</div></div>';
}

/* ---------- Situs ---------- */
async function renderSites() {
  const app = $('#app');
  const sites = await api('/sites');
  app.innerHTML = pageHead('Situs', 'Semua situs yang dikelola CMS ini. Satu panel, satu login.', '<button class="btn" id="btnAddSite" type="button">Tambah Situs</button>') +
    demoNotice() +
    notice('Kredensial Supabase tiap situs disimpan sebagai secrets di Edge Function, bukan di sini. ' +
    'Form tambah situs hanya menyimpan nama, slug, domain, dan jenis.', 'sites-creds') +
    '<div class="card"><ul class="list">' + sites.map((s) =>
      '<li><div class="list-body"><div class="list-title">' + escHtml(s.name) +
      ' <span class="badge ' + (s.connected ? 'badge-green' : 'badge-gray') + '">' + (s.connected ? 'Terhubung' : 'Belum terhubung') + '</span></div>' +
      '<div class="list-meta">' + escHtml(s.domain) + ' · Jenis: ' + escHtml(s.type || s.site_type || 'lainnya') + ' · Slug: ' + escHtml(s.slug) +
      (s.note ? ' · ' + escHtml(s.note) : '') + '</div></div>' +
      (s.id === getActiveSiteId()
        ? '<span class="badge badge-blue">Aktif</span>'
        : '<button class="btn btn-small btn-ghost" type="button" data-switch-site="' + escHtml(s.id) + '">Buka</button>') +
      '</li>').join('') + '</ul></div>';

  $('#btnAddSite').addEventListener('click', showAddSiteForm);
  $$('[data-switch-site]').forEach((b) => b.addEventListener('click', () => {
    setActiveSiteId(b.dataset.switchSite);
    buildSiteSelect();
    render();
    toast('Beralih ke situs: ' + (getActiveSite().name));
  }));
}

function showAddSiteForm() {
  openModal('Tambah Situs',
    '<form id="addSiteForm">' +
    '<div class="form-field"><label>Nama situs<input name="name" required placeholder="cth. SB Media Blog"></label></div>' +
    '<div class="form-grid">' +
    '<div class="form-field"><label>Slug<input name="slug" required placeholder="cth. sb-media-blog"></label></div>' +
    '<div class="form-field"><label>Jenis<select name="type"><option value="novel">Novel</option><option value="blog">Blog</option><option value="game">Game</option><option value="lainnya">Lainnya</option></select></label></div>' +
    '</div>' +
    '<div class="form-field"><label>Domain<input name="domain" required placeholder="cth. blog.sbmedia.my.id"></label></div>' +
    '<p class="muted">Situs baru berstatus "belum terhubung" sampai kredensial Supabase-nya ' +
    'didaftarkan sebagai secrets di Edge Function CMS.</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelAddSite">Batal</button>' +
    '<button type="submit" class="btn">Simpan Situs</button></div></form>');
  $('#cancelAddSite').addEventListener('click', closeModal);
  $('#addSiteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    // Slug Edge Function hanya boleh huruf kecil, angka, underscore.
    const slug = String(fd.get('slug') || '').trim().toLowerCase().replace(/-/g, '_').replace(/[^a-z0-9_]/g, '');
    const type = fd.get('type');
    await api('/sites', { method: 'POST', body: {
      name: fd.get('name'), slug, domain: fd.get('domain'), type, site_type: type,
    } });
    closeModal();
    toast('Situs "' + fd.get('name') + '" ditambahkan (belum terhubung).');
    renderSites();
  });
}

/* ---------- Novel ---------- */
async function renderNovels(param) {
  if (param) { renderNovelDetail(param); return; }
  const app = $('#app');
  const novels = await api('/novels');
  app.innerHTML = pageHead('Novel', fmtNum(novels.length) + ' novel di ' + getActiveSite().name) +
    demoNotice() + siteGuard() +
    '<div class="toolbar"><input type="search" id="novelSearch" placeholder="Cari judul atau penulis..." aria-label="Cari novel">' +
    '<select id="novelFilter" aria-label="Filter status"><option value="">Semua status</option><option>Berlanjut</option><option>Tamat</option><option>Hiatus</option></select></div>' +
    '<div class="card"><div class="table-wrap"><table><thead><tr>' +
    '<th>Judul</th><th>Penulis</th><th>Status</th><th class="num">Bab</th><th class="num">Dibaca</th><th>Premium</th>' +
    '</tr></thead><tbody id="novelRows"></tbody></table></div></div>';

  const draw = () => {
    const q = ($('#novelSearch').value || '').toLowerCase();
    const f = $('#novelFilter').value;
    const rows = novels.filter((n) =>
      (!q || n.title.toLowerCase().includes(q) || n.author.toLowerCase().includes(q)) &&
      (!f || n.status === f));
    $('#novelRows').innerHTML = rows.length ? rows.map((n) =>
      '<tr class="row-click" data-novel="' + n.id + '"><td><strong>' + escHtml(n.title) + '</strong><br><small>' + escHtml(n.genre) + ' · ★ ' + n.rating + '</small></td>' +
      '<td>' + escHtml(n.author) + '</td><td>' + statusBadge(n.status) + '</td>' +
      '<td class="num">' + n.chapters + '</td><td class="num">' + fmtNum(n.reads) + '</td>' +
      '<td>' + (n.premium ? '<span class="badge badge-amber">Premium</span>' : '<span class="badge badge-gray">Gratis</span>') + '</td></tr>'
    ).join('') : '<tr><td colspan="6" class="empty">Tidak ada novel yang cocok.</td></tr>';
    $$('#novelRows [data-novel]').forEach((tr) => tr.addEventListener('click', () => { location.hash = '#/novel/' + tr.dataset.novel; }));
  };
  $('#novelSearch').addEventListener('input', draw);
  $('#novelFilter').addEventListener('change', draw);
  draw();
}

/* Harga koin per bab: bab 1-10 gratis, bab 11+ 5 koin (premium) / 3 koin (gratis). */
function chapterPrice(novel, ch) {
  if (ch <= 10) return 0;
  return novel.premium ? 5 : 3;
}

async function renderNovelDetail(id) {
  const app = $('#app');
  const novel = await api('/novels/' + id);
  if (!novel) { app.innerHTML = pageHead('Novel tidak ditemukan', '') + '<p class="empty">Novel dengan id tersebut tidak ada.</p><p><a href="#/novel">← Kembali ke daftar novel</a></p>'; return; }
  const chapters = [];
  for (let i = 1; i <= novel.chapters; i++) {
    chapters.push({ n: i, title: 'Bab ' + i, price: chapterPrice(novel, i), date: (i % 7 === 0 ? '30 Nov 2026' : 'Nov 2026') });
  }
  const latestChapters = chapters.slice(-12).reverse();

  app.innerHTML = pageHead(novel.title, 'oleh ' + novel.author) +
    '<p><a href="#/novel">← Kembali ke daftar novel</a></p>' +
    '<div class="card"><dl class="kv">' +
    '<dt>Penulis</dt><dd>' + escHtml(novel.author) + '</dd>' +
    '<dt>Genre</dt><dd>' + escHtml(novel.genre) + '</dd>' +
    '<dt>Status</dt><dd>' + statusBadge(novel.status) + '</dd>' +
    '<dt>Rating</dt><dd>★ ' + novel.rating + ' / 5</dd>' +
    '<dt>Total bab</dt><dd>' + novel.chapters + ' bab</dd>' +
    '<dt>Total dibaca</dt><dd>' + fmtNum(novel.reads) + ' kali</dd>' +
    '<dt>Premium</dt><dd>' + (novel.premium ? 'Ya — bab 11+ berbayar 5 koin/bab' : 'Tidak — bab 11+ berbayar 3 koin/bab') + '</dd>' +
    '<dt>Harga koin</dt><dd>Bab 1–10 gratis · Bab 11+ ' + (novel.premium ? 5 : 3) + ' koin · 1 koin = Rp100</dd>' +
    '</dl></div>' +
    '<div class="card"><div class="card-head"><h2>Daftar bab</h2><small>Menampilkan 12 bab terbaru dari ' + novel.chapters + ' bab</small></div>' +
    '<div class="table-wrap"><table><thead><tr><th>Bab</th><th>Tanggal</th><th class="num">Harga</th></tr></thead><tbody>' +
    latestChapters.map((c) =>
      '<tr><td>' + escHtml(c.title) + '</td><td>' + escHtml(c.date) + '</td>' +
      '<td class="num">' + (c.price === 0 ? 'Gratis' : c.price + ' koin') + '</td></tr>').join('') +
    '</tbody></table></div></div>';
}

/* ---------- Penulis ---------- */
async function renderAuthors() {
  const app = $('#app');
  const authors = await api('/authors');
  app.innerHTML = pageHead('Penulis', fmtNum(authors.length) + ' penulis terdaftar') +
    demoNotice() + siteGuard() +
    '<div class="card"><div class="table-wrap"><table><thead><tr>' +
    '<th>Nama</th><th>Username</th><th class="num">Novel</th><th class="num">Total Dibaca</th><th>Label</th><th>VIP</th><th>Bergabung</th>' +
    '</tr></thead><tbody>' + authors.map((a) =>
      '<tr><td><strong>' + escHtml(a.name) + '</strong></td><td>@' + escHtml(a.username) + '</td>' +
      '<td class="num">' + a.novels + '</td><td class="num">' + fmtNum(a.reads) + '</td>' +
      '<td>' + statusBadge(a.label) + '</td>' +
      '<td>' + (a.vip_level
        ? '<span class="badge badge-amber">VIP ' + escHtml(a.vip_level) + '</span>' + (a.vip_frame ? '<br><small>' + escHtml(a.vip_frame) + '</small>' : '')
        : '<span class="muted">—</span>') + '</td>' +
      '<td>' + escHtml(a.joined) + '</td></tr>').join('') +
    '</tbody></table></div></div>' +
    notice('Label: <strong>Penulis Nara</strong> = penulis kontrak Nara Novel, ' +
    '<strong>Penulis Lepas</strong> = menulis tanpa kontrak, <strong>Pembaca</strong> = akun pembaca biasa. ' +
    'Kolom VIP hanya menampilkan level/frame VIP penulis bila ada di data situs — sistem VIP dikelola terpisah, bukan dari sini.', 'penulis-label');
}

/* ---------- Tinjau Kontrak ---------- */
async function renderContracts() {
  const app = $('#app');
  const contracts = await api('/contracts');
  const pending = contracts.filter((c) => c.status === 'pending');
  const done = contracts.filter((c) => c.status !== 'pending');
  app.innerHTML = pageHead('Tinjau Kontrak', pending.length + ' pengajuan menunggu keputusan') +
    demoNotice() + siteGuard() +
    '<div class="card"><div class="card-head"><h2>Menunggu tinjauan</h2></div>' +
    (pending.length ? '<ul class="list">' + pending.map((c) =>
      '<li><div class="list-body"><div class="list-title">' + escHtml(c.novel) + '</div>' +
      '<div class="list-meta">Penulis: ' + escHtml(c.author) + ' · ' + fmtNum(c.reads) + ' dibaca · Retensi: ' + escHtml(c.retention) + ' · Diajukan ' + escHtml(c.submitted) + '</div></div>' +
      '<div class="list-actions">' +
      '<button class="btn btn-small btn-success" type="button" data-approve="' + c.id + '">Setujui</button>' +
      '<button class="btn btn-small btn-danger" type="button" data-reject="' + c.id + '">Tolak</button>' +
      '</div></li>').join('') + '</ul>' : '<p class="empty">Tidak ada pengajuan pending.</p>') + '</div>' +
    (done.length ? '<div class="card"><div class="card-head"><h2>Sudah diputuskan</h2></div><ul class="list">' + done.map((c) =>
      '<li><div class="list-body"><div class="list-title">' + escHtml(c.novel) + ' — ' + escHtml(c.author) + '</div>' +
      '<div class="list-meta">' + (c.reason ? 'Alasan: ' + escHtml(c.reason) : 'Diajukan ' + escHtml(c.submitted)) + '</div></div>' +
      statusBadge(c.status) + '</li>').join('') + '</ul></div>' : '');

  $$('[data-approve]').forEach((b) => b.addEventListener('click', async () => {
    await api('/contracts/' + b.dataset.approve + '/approve', { method: 'POST' });
    toast('Kontrak disetujui.');
    renderContracts();
  }));
  $$('[data-reject]').forEach((b) => b.addEventListener('click', () => {
    const c = demoState.contracts.find((x) => x.id === b.dataset.reject);
    openModal('Tolak Kontrak — ' + (c ? c.novel : ''),
      '<form id="rejectForm"><div class="form-field"><label>Alasan penolakan<textarea name="reason" rows="3" required placeholder="cth. Retensi pembaca di bawah standar kontrak."></textarea></label></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelReject">Batal</button>' +
      '<button type="submit" class="btn btn-danger">Tolak Kontrak</button></div></form>');
    $('#cancelReject').addEventListener('click', closeModal);
    $('#rejectForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/contracts/' + b.dataset.reject + '/reject', { method: 'POST', body: { reason: new FormData(e.target).get('reason') } });
      closeModal();
      toast('Kontrak ditolak.');
      renderContracts();
    });
  }));
  refreshBadges();
}

/* ---------- Chat Global ---------- */
async function renderChat() {
  const app = $('#app');
  const messages = await api('/chat');
  app.innerHTML = pageHead('Chat Global', 'Moderasi pesan chat global ' + getActiveSite().name) +
    demoNotice() + siteGuard() +
    '<div class="card"><ul class="list">' + (messages.length ? messages.map((m) =>
      '<li><div class="list-body"><div class="list-title">@' + escHtml(m.user) +
      (m.muted ? ' <span class="badge badge-red">Dibisukan' + (m.muteUntil ? ' · ' + escHtml(m.muteUntil) : '') + '</span>' : '') + '</div>' +
      '<div>' + escHtml(m.text) + '</div>' +
      '<div class="list-meta">' + escHtml(m.time) + '</div></div>' +
      '<div class="list-actions">' +
      '<button class="btn btn-small btn-ghost" type="button" data-mute="' + m.id + '" data-user="' + escHtml(m.user) + '"' + (m.muted ? ' disabled' : '') + '>Bisukan</button>' +
      '<button class="btn btn-small btn-danger" type="button" data-del-msg="' + m.id + '">Hapus</button>' +
      '</div></li>').join('') : '<p class="empty">Belum ada pesan.</p>') + '</ul></div>';

  $$('[data-del-msg]').forEach((b) => b.addEventListener('click', async () => {
    await api('/chat/' + b.dataset.delMsg + '/delete', { method: 'POST' });
    toast('Pesan dihapus.');
    renderChat();
  }));
  $$('[data-mute]').forEach((b) => b.addEventListener('click', () => {
    openModal('Bisukan @' + b.dataset.user,
      '<form id="muteForm"><div class="form-field"><label>Durasi bisu<select name="duration">' +
      '<option value="1 jam">1 jam</option><option value="24 jam">24 jam</option>' +
      '<option value="7 hari">7 hari</option><option value="30 hari">30 hari</option>' +
      '</select></label></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelMute">Batal</button>' +
      '<button type="submit" class="btn btn-danger">Bisukan</button></div></form>');
    $('#cancelMute').addEventListener('click', closeModal);
    $('#muteForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/chat/' + b.dataset.mute + '/mute', { method: 'POST', body: { duration: new FormData(e.target).get('duration') } });
      closeModal();
      toast('@' + b.dataset.user + ' dibisukan.');
      renderChat();
    });
  }));
}

/* ---------- Laporan ---------- */
async function renderReports() {
  const app = $('#app');
  const reports = await api('/reports');
  const open = reports.filter((r) => r.status === 'baru');
  const closed = reports.filter((r) => r.status !== 'baru');
  app.innerHTML = pageHead('Laporan', open.length + ' laporan belum ditangani') +
    demoNotice() + siteGuard() +
    '<div class="card"><div class="card-head"><h2>Belum ditangani</h2></div>' +
    (open.length ? '<ul class="list">' + open.map((r) =>
      '<li><div class="list-body"><div class="list-title">' + escHtml(r.target) + '</div>' +
      '<div class="list-meta">Pelapor: @' + escHtml(r.reporter) + ' · Alasan: ' + escHtml(r.reason) + ' · ' + escHtml(r.time) + '</div></div>' +
      '<div class="list-actions">' +
      '<button class="btn btn-small btn-success" type="button" data-resolve="' + r.id + '">Selesaikan</button>' +
      '<button class="btn btn-small btn-ghost" type="button" data-reject-report="' + r.id + '">Tolak</button>' +
      '</div></li>').join('') + '</ul>' : '<p class="empty">Tidak ada laporan baru.</p>') + '</div>' +
    (closed.length ? '<div class="card"><div class="card-head"><h2>Sudah ditangani</h2></div><ul class="list">' + closed.map((r) =>
      '<li><div class="list-body"><div class="list-title">' + escHtml(r.target) + '</div>' +
      '<div class="list-meta">Pelapor: @' + escHtml(r.reporter) + ' · ' + escHtml(r.reason) + '</div></div>' +
      statusBadge(r.status) + '</li>').join('') + '</ul></div>' : '');

  $$('[data-resolve]').forEach((b) => b.addEventListener('click', async () => {
    await api('/reports/' + b.dataset.resolve + '/resolve', { method: 'POST' });
    toast('Laporan diselesaikan.');
    renderReports();
  }));
  $$('[data-reject-report]').forEach((b) => b.addEventListener('click', async () => {
    await api('/reports/' + b.dataset.rejectReport + '/reject', { method: 'POST' });
    toast('Laporan ditolak.');
    renderReports();
  }));
  refreshBadges();
}

/* ---------- Koin / Diamond / Royalti ---------- */
async function renderCoins() {
  const app = $('#app');
  /* Respons koin boleh membawa warnings[] bila kolom situs berbeda —
     tampilkan apa adanya sebagai peringatan kecil, jangan crash. */
  lastApiWarnings = [];
  const txs = await api('/transactions');
  const coinWarnings = lastApiWarnings.slice();
  const royalties = txs.filter((t) => t.kind === 'royalti');
  const totalRoyalty = 1284000 + 3421000 + 1879000; // demo: jumlah royalti Nov 2026
  app.innerHTML = pageHead('Koin, Diamond & Royalti', 'Kurs: 1 koin = Rp100 · 3 diamond = 1 koin') +
    demoNotice() + siteGuard() +
    notice(coinWarnings.length
      ? 'Perhatian dari server: ' + coinWarnings.map((w) => escHtml(w)).join(' · ')
      : '', 'coin-warnings', 'warning') +
    '<div class="stat-grid">' +
      statCard('Koin beredar (Nov)', fmtNum(48230), 'koin dibeli pembaca') +
      statCard('Diamond ditukar (Nov)', fmtNum(9150), '≈ ' + fmtNum(3050) + ' koin') +
      statCard('Royalti Nov 2026', fmtRp(totalRoyalty), royalties.length + ' penulis dibayar') +
      statCard('Harga bab premium', '5 koin', 'bab 11+ · gratis bab 1–10') +
    '</div>' +
    '<div class="card"><div class="card-head"><h2>Royalti penulis — November 2026</h2></div>' +
    '<div class="table-wrap"><table><thead><tr><th>Penulis</th><th>Novel</th><th class="num">Dibaca</th><th class="num">Royalti</th></tr></thead><tbody>' +
    '<tr><td>Alya Maharani</td><td>Senja di Ujung Langit</td><td class="num">128.400</td><td class="num">Rp 1.284.000</td></tr>' +
    '<tr><td>Raka Prasetyo</td><td>Pedang Terakhir Kerajaan Arunika</td><td class="num">342.100</td><td class="num">Rp 3.421.000</td></tr>' +
    '<tr><td>Salsabila Nadhifa</td><td>Cinta di Balik Layar Kaca</td><td class="num">187.900</td><td class="num">Rp 1.879.000</td></tr>' +
    '</tbody></table></div>' +
    '<p class="muted" style="margin-top:12px">Royalti dihitung Rp10 per baca bab berbayar. Angka di atas contoh demo.</p></div>' +
    '<div class="card"><div class="card-head"><h2>Transaksi terakhir</h2></div>' +
    '<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Pengguna</th><th>Jenis</th><th>Detail</th><th class="num">Jumlah</th></tr></thead><tbody>' +
    txs.map((t) =>
      '<tr><td>' + escHtml(t.date) + '</td><td>@' + escHtml(t.user) + '</td><td>' + escHtml(t.type) + '</td>' +
      '<td>' + escHtml(t.detail) + '</td><td class="num">' + escHtml(t.amount) + '</td></tr>').join('') +
    '</tbody></table></div></div>';
}

/* ---------- Banner & Event (CRUD nyata v0.2) ---------- */
async function renderBanners() {
  const app = $('#app');
  let banners = [];
  let events = [];
  try {
    const loaded = await Promise.all([api('/banners'), api('/events')]);
    banners = loaded[0] || [];
    events = loaded[1] || [];
  } catch (e) {
    toast('Gagal memuat banner/event: ' + e.message, true);
  }
  const items = banners.concat(events).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  bannerCache = items;
  app.innerHTML = pageHead('Banner & Event', fmtNum(items.length) + ' banner/event terdaftar', '<button class="btn" id="btnAddBanner" type="button">Tambah Banner / Event</button>') +
    demoNotice() + siteGuard() +
    '<div class="card"><ul class="list">' + (items.length ? items.map((b) => {
      const dateRange = (b.starts_at || b.ends_at)
        ? 'Berlaku: ' + (b.starts_at ? escHtml(String(b.starts_at).slice(0, 10)) : '—') + ' – ' + (b.ends_at ? escHtml(String(b.ends_at).slice(0, 10)) : '—')
        : (b.until ? 'Sampai ' + escHtml(b.until) : '');
      return '<li><div class="list-body"><div class="list-title">' + escHtml(b.title) + ' ' +
      '<span class="badge ' + (b.kind === 'Banner' ? 'badge-blue' : 'badge-amber') + '">' + escHtml(b.kind) + '</span></div>' +
      (b.description ? '<div>' + escHtml(b.description) + '</div>' : '') +
      '<div class="list-meta">' + dateRange +
      (b.link_url ? ' · <a href="' + escHtml(b.link_url) + '" target="_blank" rel="noopener">Tautan</a>' : '') +
      ' · Urutan: ' + (b.sort_order || 0) + '</div></div>' +
      '<div class="list-actions">' +
      '<label class="switch" title="Aktif / nonaktif"><input type="checkbox" data-toggle-banner="' + b.id + '"' + (b.active ? ' checked' : '') + '><span class="slider"></span></label>' +
      '<button class="btn btn-small btn-ghost" type="button" data-edit-banner="' + b.id + '">Edit</button>' +
      '<button class="btn btn-small btn-danger" type="button" data-del-banner="' + b.id + '">Hapus</button>' +
      '</div></li>';
    }).join('') : '<p class="empty">Belum ada banner/event.</p>') + '</ul></div>';

  $('#btnAddBanner').addEventListener('click', () => showBannerForm(null));
  $$('[data-edit-banner]').forEach((b) => b.addEventListener('click', () => {
    const item = bannerCache.find((x) => x.id === b.dataset.editBanner);
    showBannerForm(item || null);
  }));
  $$('[data-del-banner]').forEach((b) => b.addEventListener('click', async () => {
    const item = bannerCache.find((x) => x.id === b.dataset.delBanner);
    const base = item && item.kind === 'Event' ? '/events/' : '/banners/';
    try {
      await api(base + b.dataset.delBanner, { method: 'DELETE' });
      toast('Banner/event dihapus.');
      renderBanners();
    } catch (e) {
      toast('Gagal menghapus: ' + e.message, true);
    }
  }));
  $$('[data-toggle-banner]').forEach((t) => t.addEventListener('change', async () => {
    const item = bannerCache.find((x) => x.id === t.dataset.toggleBanner);
    const base = item && item.kind === 'Event' ? '/events/' : '/banners/';
    try {
      await api(base + t.dataset.toggleBanner, { method: 'PATCH', body: { is_active: t.checked } });
      if (item) { item.is_active = t.checked; item.active = t.checked; }
      toast(t.checked ? 'Banner/event diaktifkan.' : 'Banner/event dinonaktifkan.');
    } catch (e) {
      t.checked = !t.checked;
      toast('Gagal mengubah status: ' + e.message, true);
    }
  }));
}

/* '2026-12-01' -> '2026-12-01T00:00' supaya bisa diisi ke input
   datetime-local; nilai datetime penuh dibiarkan apa adanya. */
function toDatetimeLocal(v) {
  const s = String(v || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T00:00';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 16);
  return s;
}

function showBannerForm(item) {
  const isEdit = !!item;
  openModal(isEdit ? 'Edit Banner / Event' : 'Tambah Banner / Event',
    '<form id="bannerForm">' +
    '<div class="form-field"><label>Judul<input name="title" required value="' + escHtml(item ? item.title : '') + '" placeholder="cth. Promo Top Up Koin 2x"></label></div>' +
    '<div class="form-grid">' +
    '<div class="form-field"><label>Jenis<select name="kind"' + (isEdit ? ' disabled' : '') + '>' +
    '<option' + (item && item.kind === 'Banner' ? ' selected' : '') + '>Banner</option>' +
    '<option' + (item && item.kind === 'Event' ? ' selected' : '') + '>Event</option></select></label></div>' +
    '<div class="form-field"><label>Urutan tampil<input name="sort_order" type="number" min="0" step="1" value="' + (item ? (item.sort_order || 0) : 0) + '"></label></div>' +
    '</div>' +
    '<div class="form-field"><label>Deskripsi<textarea name="description" rows="2" placeholder="cth. Bonus koin 2x untuk setiap top up.">' + escHtml(item ? item.description : '') + '</textarea></label></div>' +
    '<div class="form-grid">' +
    '<div class="form-field"><label>URL gambar<input name="image_url" type="url" value="' + escHtml(item ? item.image_url : '') + '" placeholder="https://…"></label></div>' +
    '<div class="form-field"><label>URL tautan<input name="link_url" type="url" value="' + escHtml(item ? item.link_url : '') + '" placeholder="https://…"></label></div>' +
    '</div>' +
    '<div class="form-grid">' +
    '<div class="form-field"><label>Mulai<input name="starts_at" type="datetime-local" value="' + escHtml(item ? toDatetimeLocal(item.starts_at) : '') + '"></label></div>' +
    '<div class="form-field"><label>Berakhir<input name="ends_at" type="datetime-local" value="' + escHtml(item ? toDatetimeLocal(item.ends_at) : '') + '"></label></div>' +
    '</div>' +
    '<div class="form-field"><label><input name="is_active" type="checkbox"' + ((!item || item.active) ? ' checked' : '') + '> Aktif</label></div>' +
    (isEdit ? '<p class="muted">Jenis (Banner/Event) tidak bisa diubah setelah dibuat — hapus lalu buat baru bila perlu ganti jenis.</p>' : '') +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelBanner">Batal</button>' +
    '<button type="submit" class="btn">' + (isEdit ? 'Simpan Perubahan' : 'Tambah') + '</button></div></form>');
  $('#cancelBanner').addEventListener('click', closeModal);
  $('#bannerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const kind = isEdit ? item.kind : fd.get('kind');
    const body = {
      title: fd.get('title'),
      description: fd.get('description') || '',
      image_url: fd.get('image_url') || '',
      link_url: fd.get('link_url') || '',
      sort_order: Number(fd.get('sort_order')) || 0,
      is_active: fd.get('is_active') === 'on',
      starts_at: fd.get('starts_at') || '',
      ends_at: fd.get('ends_at') || '',
    };
    const base = kind === 'Event' ? '/events' : '/banners';
    try {
      if (isEdit) {
        await api(base + '/' + item.id, { method: 'PATCH', body });
        toast('Banner/event diperbarui.');
      } else {
        await api(base, { method: 'POST', body });
        toast('Banner/event ditambahkan.');
      }
      closeModal();
      renderBanners();
    } catch (err) {
      toast('Gagal menyimpan: ' + err.message, true);
    }
  });
}

/* ============================================================
   START
   ============================================================ */
window.addEventListener('hashchange', render);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
/* Bila URL membawa ?code= (callback OAuth Google), tangani dulu;
   bila tidak ada callback, masuk seperti biasa (sinkron, supaya layar
   login tampil sebelum harness/tes pertama mengeceknya). */
if (new URLSearchParams(location.search).get('code') && CMS_API_URL) {
  handleGoogleCallback();
} else {
  enterApp();
}
