/* ============================================================
   CMS SB Media — app.js (FORGEBASE LIVE PORT)
   SPA hash-routing, tanpa build step.

   PORT FORGEBASE:
   - TIDAK ada key / token / URL eksternal di file ini.
   - Frontend memanggil ForgeBase di FB_BASE (proyek FB_REF)
     lewat REST otomatis + edge function ForgeBase.
   - Login memakai email + kata sandi akun ForgeBase
     (POST /auth/login, jatuh ke /auth/admin/login di build lama —
     endpoint login konsol ForgeBase, berlaku untuk semua akun,
     bukan hanya admin); HANYA login email — tidak ada login Google.
     JWT disimpan sebagai sesi di localStorage.
   - Panel ini hanya memakai data nyata dari proyek ForgeBase
     (mode contoh dihapus total, Des 2026).
   ============================================================ */
'use strict';

/* ============================================================
   FORGEBASE LIVE PORT — panel nyata yang bicara ke ForgeBase.
   Proyek data nyata: cms-sbmedia-dewikarina
   (proyek BARU atas nama dewikarina036@gmail.com; proyek lama
   milik cms-public2 sudah tidak bisa dibuka lagi).
   Login memakai email + kata sandi akun ForgeBase
   (POST /auth/login, fallback /auth/admin/login). API key proyek TIDAK ditulis di
   file ini — isi FB_APIKEY dari pengaturan proyek ForgeBase
   (cms-sbmedia-dewikarina) sebelum dipakai, atau andalkan JWT login.
   ============================================================ */
/* Ref proyek ForgeBase — CARA MENGUBAH: (1) ubah nilai default di
   bawah ini, ATAU (2) set window.CMS_FB_REF di index.html sebelum
   app.js dimuat (override menang). Default: cms-sbmedia-dewikarina.
   Fallback bila proyek itu belum dibuat: cms-sbmedia2. */
const FB_BASE = 'https://forgebase.sbmedia.my.id';
const FB_REF = (typeof window !== 'undefined' && window.CMS_FB_REF) || 'cms-sbmedia-dewikarina';
const FB_APIKEY = '';
const CMS_API_URL = FB_BASE;

const SESSION_KEY = 'cms_admin';
const SITE_KEY = 'cms_active_site';

/* Cache daftar situs dari Edge Function (GET /sites).
   Daftar situs HANYA berasal dari API — tidak ada data lokal. */
let sitesCache = null;

/* Cache daftar banner/event terakhir dari server (dipakai tombol Edit). */
let bannerCache = [];
/* Harga massal terakhir yang berhasil diterapkan — dipakai sebagai
   nilai awal input harga massal supaya klik ulang tidak kembali ke
   default 3 dan menimpa harga yang baru saja diatur. */
let lastBulkPrice = 3;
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

/* UUID mentah tidak boleh tampil sebagai nama di UI. Bila sebuah nilai
   ternyata UUID, tampilkan '@' + 8 karakter pertama + '…' saja. */
function isUuid(s) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
}
function displayUserName(v) {
  const s = String(v == null ? '' : v);
  if (!s) return '-';
  return isUuid(s) ? '@' + s.slice(0, 8) + '…' : s;
}

/* ID pendek akun: 8 karakter pertama UUID id penulis (authors.id,
   PK UUID; di tabel lain disebut author_id). Username dijamin unik
   di DB (UNIQUE constraint), tapi nama tampilan bisa kembar — ID
   pendek inilah yang membedakan dua akun bernama sama, walau tanpa
   foto. Tampil sebagai "ID 9be4e8ac". */
function shortId(v) {
  const s = String(v == null ? '' : v).trim();
  return s ? s.slice(0, 8) : '';
}
function shortIdLabel(v) {
  const s = shortId(v);
  return s ? 'ID ' + s : '';
}

/* Foto profil asli penulis (Nara: authors.avatar_url, migrasi
   2026-11-29-profile-photos.sql). Nilainya URL absolut https
   (upload-cover / foto profil); pola validasi sama dengan
   safeImgUrl di Nara. Inisial HANYA fallback bila akun itu memang
   tidak punya foto / URL-nya mati — bukan pengganti foto. */
function safeAvatarUrl(u) {
  const s = String(u || '').trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
}
function authorInitials(a) {
  const s = String((a && (a.name || a.display_name || a.username)) || '?').trim();
  return (s.charAt(0) || '?').toUpperCase();
}
function avatarHtml(a, size) {
  const px = Number(size) || 40;
  const ini = escHtml(authorInitials(a));
  const url = safeAvatarUrl(a && a.avatar_url);
  if (!url) {
    return '<span class="avatar-fallback" style="width:' + px + 'px;height:' + px + 'px;font-size:' + Math.round(px * 0.45) + 'px">' + ini + '</span>';
  }
  return '<img class="avatar-img" src="' + escHtml(url) + '" alt="" width="' + px + '" height="' + px + '" loading="lazy" data-initials="' + ini + '">';
}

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

/* Foto profil yang gagal dimuat (URL mati) diganti inisial —
   error <img> tidak bubble, jadi listener dipasang di fase
   capture. Hanya untuk <img class="avatar-img">. */
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || !img.classList.contains('avatar-img')) return;
  const span = document.createElement('span');
  span.className = 'avatar-fallback';
  const px = Number(img.getAttribute('width')) || 40;
  span.style.width = px + 'px';
  span.style.height = px + 'px';
  span.style.fontSize = Math.round(px * 0.45) + 'px';
  span.textContent = img.getAttribute('data-initials') || '?';
  img.replaceWith(span);
}, true);

/* ============================================================
   SESI PENGGUNA
   Satu akun ForgeBase (email + kata sandi).
   Sesi login nyata (JWT ForgeBase) disimpan di localStorage
   cms_admin; api() mengirim token itu sebagai Bearer.
   ============================================================ */
function getSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); }
  catch (e) { return null; }
}
function setSession(session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}
function clearSession() { localStorage.removeItem(SESSION_KEY); }

/* ============================================================
   API — satu pintu keluar ke Edge Function.
   Selalu fetch nyata; bila CMS_API_URL kosong atau fetch gagal,
   lempar error yang jujur — tidak ada data pengganti.
   Rute Edge Function yang dipakai:
     GET  /sites            -> daftar situs (cms_sites)
     POST /sites            -> tambah metadata situs
     GET  /sites/:slug/table/:table  -> baca tabel situs (novels,
          authors, contract_applications, chat_messages,
          coin_transactions)
     GET  /sites/:slug/activity      -> aktivitas terakhir
     GET  /contracts/pending?site=  -> kontrak menunggu tinjauan
     POST /contracts/:id/approve|reject
     POST /chat/:id/delete|mute
     PATCH/DELETE /sites/:slug/novels/:id  -> edit/hapus novel
     GET  /sites/:slug/novels/:id/chapters -> daftar bab novel (tanpa isi)
     GET  /sites/:slug/novels/:id/chapters/:chapterId -> satu bab (isi lengkap)
     DELETE /sites/:slug/novels/:id/chapters/:chapterId -> hapus satu bab
     POST /sites/:slug/novels/:id/suspend|unsuspend -> tangguhkan/pulihkan novel
     POST /sites/:slug/novels/:id/chapters/:chapterId/suspend|unsuspend
          -> tangguhkan/pulihkan satu bab
     DELETE /sites/:slug/authors/:id       -> hapus penulis
     POST /sites/:slug/authors/:id/block|unblock -> blokir/buka blokir penulis
     POST /sites/:slug/coins/grant         -> beri koin/diamond gratis
     GET  /sites/:slug/table/author_royalties -> royalti penulis
     GET  /reports?site=    -> laporan situs
     POST /reports/:id/resolve|reject
     GET/POST/PATCH/DELETE /sites/:slug/banners|events
   ============================================================ */
async function api(path, options) {
  const opts = options || {};
  const method = opts.method || 'GET';
  const slug = normSlug(getActiveSite());
  const body = opts.body || {};

  const rest = async (p, m, b, isForm) => {
    const headers = {};
    /* Jangan kirim Content-Type: application/json tanpa body — ForgeBase
       menjawab 500 (bug: parser JSON gagal pada body kosong) untuk
       DELETE/GET yang membawa header itu. */
    if (!isForm && b !== undefined) headers['Content-Type'] = 'application/json';
    /* API key proyek hanya dikirim bila diisi (lihat FB_APIKEY di atas);
       tanpa itu, JWT login yang mengotorisasi request. */
    if (FB_APIKEY) headers.apikey = FB_APIKEY;
    const session = getSession();
    if (session && session.token) headers.Authorization = 'Bearer ' + session.token;
    const res = await fetch(FB_BASE + p, {
      method: m || 'GET',
      headers,
      body: isForm ? b : (b !== undefined ? JSON.stringify(b) : undefined),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      /* JWT habis (ForgeBase: 15 menit, lihat README) atau tidak valid.
         Panel TIDAK me-refresh token diam-diam (tidak ada panggilan
         /auth/refresh di file ini — refreshToken yang tersimpan di sesi
         tidak pernah dipakai). Hapus sesi dan kembalikan ke layar login
         supaya user masuk ulang dengan jelas, bukan error samar di
         tiap halaman. */
      clearSession();
      /* showLogin dideklarasi di bawah (function declaration, hoisted di
         browser); guard typeof supaya cabang ini tetap aman bila app.js
         dimuat terpotong (mis. harness offline yang memotong sebelum
         ROUTER — di sana sesi tetap terhapus + error tetap dilempar). */
      if (typeof showLogin === 'function') showLogin();
      throw new Error('Sesi habis — silakan masuk kembali.');
    }
    if (!res.ok) throw new Error((data && data.error) || ('ForgeBase gagal: HTTP ' + res.status));
    return data;
  };
  const rows = async (table, qs) => {
    const r = await rest('/api/v1/' + FB_REF + '/tables/' + table + (qs ? '?' + qs : ''), 'GET');
    return Array.isArray(r.data) ? r.data : [];
  };
  const siteRows = async (table, qs) => {
    const q = 'site_slug=eq.' + encodeURIComponent(slug) + (qs ? '&' + qs : '');
    return rows(table, q);
  };
  const fn = async (name, input) => rest('/functions/v1/' + FB_REF + '/' + name, 'POST', input || {});
  const pick = (allowed, src) => {
    const out = {};
    for (const k of allowed) if (src[k] !== undefined) out[k] = src[k];
    return out;
  };
  const NOVEL_COLS = ['site_slug', 'title', 'author_id', 'author_name', 'status', 'is_premium', 'is_mature', 'read_count', 'chapter_count', 'description', 'cover_url'];
  const AUTHOR_COLS = ['site_slug', 'display_name', 'username', 'email', 'is_banned', 'banned_reason', 'vip_override', 'avatar_border', 'label'];
  const BE_COLS = ['site_slug', 'title', 'description', 'image_url', 'link_url', 'sort_order', 'is_active', 'badge', 'subtitle', 'btn1_text', 'btn1_target', 'btn2_text', 'btn2_target', 'placement'];

  if (method === 'GET') {
    if (path === '/sites') {
      const list = await rows('sites', 'limit=1000&order=created_at.asc');
      const sites = list.map((s) => ({ id: s.slug, slug: s.slug, name: s.name, domain: s.domain, type: s.site_type || 'lainnya', connected: true }));
      sitesCache = sites;
      return sites;
    }
    if (path === '/novels') return (await siteRows('novels', 'order=created_at.desc&limit=1000')).map(normNovel);
    if (path.startsWith('/novels/')) {
      const parts = path.split('/').filter(Boolean);
      if (parts[2] === 'chapters') {
        if (parts.length === 4) {
          const list = await rows('chapters', 'id=eq.' + encodeURIComponent(parts[3]) + '&limit=1');
          return list.length ? normChapter(list[0]) : null;
        }
        return (await rows('chapters', 'novel_id=eq.' + encodeURIComponent(parts[1]) + '&order=chapter_number.asc&limit=1000')).map(normChapter);
      }
      const list = await rows('novels', 'id=eq.' + encodeURIComponent(parts[1]) + '&limit=1');
      return list.length ? normNovel(list[0]) : null;
    }
    if (path === '/authors') {
      const authors = await siteRows('authors', 'order=created_at.desc&limit=1000');
      const novels = await siteRows('novels', 'limit=1000');
      const contracts = await siteRows('contracts', 'status=eq.approved&limit=1000');
      const contracted = new Set(contracts.map((c) => String(c.author_id)));
      return authors.map((a) => {
        const mine = novels.filter((n) => (n.author_id != null && String(n.author_id) === String(a.id)) || (n.author_name != null && (String(n.author_name) === String(a.display_name || '') || String(n.author_name) === String(a.username || ''))));
        const enriched = Object.assign({}, a, {
          novel_count: mine.length,
          total_reads: mine.reduce((s, n) => s + (Number(n.read_count) || 0), 0),
          label: contracted.has(String(a.id)) ? 'Penulis Nara' : (mine.length > 0 ? 'Penulis Lepas' : 'Pembaca'),
        });
        return normAuthor(enriched);
      });
    }
    if (path === '/contracts/pending') {
      const list = await siteRows('contracts', 'status=eq.pending&order=created_at.desc&limit=1000');
      return list.map(normContract);
    }
    if (path === '/contracts') {
      const list = await siteRows('contracts', 'order=created_at.desc&limit=1000');
      return list.map(normContract);
    }
    if (path === '/chat') return (await siteRows('chat_messages', 'order=created_at.desc&limit=100')).map(normChat);
    if (path === '/reports') return (await siteRows('reports', 'order=created_at.desc&limit=1000')).map(normReport);
    if (path === '/transactions') return (await rows('coin_transactions', 'order=created_at.desc&limit=100')).map(normTx);
    if (path === '/wallets') return rows('coin_wallets', 'select=author_id,balance,diamond_balance&limit=1000');
    if (path === '/royalties') return rows('author_royalties', 'order=created_at.desc&limit=100');
    if (path === '/contracted-authors') {
      const r = await fn('cms_contracted_authors', { site_slug: slug });
      return r.contracted_authors || [];
    }
    if (path === '/finance') {
      const r = await fn('cms_finance', {});
      return { coins_granted: r.coins_granted, diamonds_granted: r.diamonds_granted, royalty_total: r.royalty_total_coins, royalty_author: r.royalty_author_share_coins, royalty_platform: r.royalty_platform_share_coins, coin_value_rp: r.coin_value_rp, transactions: r.transactions };
    }
    if (path === '/activity' || path.startsWith('/activity?')) {
      const list = await siteRows('activity', 'order=created_at.desc&limit=200');
      return list.map(normActivity);
    }
    if (path.startsWith('/comments')) return (await siteRows('comments', 'order=created_at.desc&limit=1000'));
    if (path === '/banners') return (await siteRows('banners', 'order=sort_order.asc&limit=1000')).map((x) => normBannerEvent(x, 'Banner'));
    if (path === '/events') return (await siteRows('events', 'order=sort_order.asc&limit=1000')).map((x) => normBannerEvent(x, 'Event'));
    if (path === '/settings') {
      const list = await siteRows('settings', 'limit=1000');
      const out = {};
      for (const row of list) out[row.key] = (row.value && typeof row.value === 'object' && row.value !== null && 'name' in row.value && Object.keys(row.value).length === 1) ? row.value.name : row.value;
      return out;
    }
  }
  if (method === 'PUT') {
    if (path === '/settings') {
      const key = String(body.key || '');
      const value = body.value;
      const existing = await rows('settings', 'site_slug=eq.' + encodeURIComponent(slug) + '&key=eq.' + encodeURIComponent(key) + '&limit=1');
      /* WORKAROUND — bug ForgeBase live v2.4.1 (FORGEBASE-PORT-MAP.md §V2.4.1):
         kolom jsonb menolak nilai string, BAIK string mentah ("TEST") MAUPUN
         string yang di-JSON-encode ('"TEST"') — keduanya 400
         "invalid input syntax for type json". Hanya nilai objek yang lolos
         (201). Jadi nilai string disimpan sebagai objek { name: "<string>" },
         dan sisi baca di atas sudah membuka bungkus objek satu-kunci 'name'
         kembali menjadi string. UPSTREAM FIX yang dibutuhkan di ForgeBase
         (backend/src/util.ts, validateValue, case "jsonb"): bila hasil
         JSON.parse(value) berupa string, kembalikan string aslinya /
         stringify ulang sebelum dikirim ke Postgres, supaya skalar string
         jsonb valid lagi. Bila upstream sudah diperbaiki, workaround ini
         boleh dihapus dan 'stored' dikembalikan ke nilai apa adanya —
         catatan: baris settings lama yang tersimpan sebagai {name: ...}
         tetap terbaca dengan benar berkat unwrap di sisi baca. */
      const stored = (typeof value === 'string') ? { name: value } : value;
      const payload = { site_slug: slug, key, value: stored };
      if (existing.length) {
        const updated = await rest('/api/v1/' + FB_REF + '/tables/settings?id=eq.' + encodeURIComponent(existing[0].id), 'PATCH', { value: stored });
        return updated[0] || updated;
      }
      return rest('/api/v1/' + FB_REF + '/tables/settings', 'POST', payload);
    }
  }
  if (method === 'POST') {
    if (path === '/sites') {
      const s = String(body.slug || '').toLowerCase().replace(/-/g, '_');
      const created = await rest('/api/v1/' + FB_REF + '/tables/sites', 'POST', { slug: s, name: body.name, domain: body.domain || '', site_type: body.site_type || body.type || 'lainnya', is_active: true });
      return { id: created.slug || s, slug: created.slug || s, name: created.name || body.name, domain: created.domain || body.domain, type: created.site_type || body.type || 'lainnya', connected: true };
    }
    if (path.startsWith('/contracts/') && (path.endsWith('/approve') || path.endsWith('/reject'))) {
      const id = path.split('/')[2];
      const status = path.endsWith('/approve') ? 'approved' : 'rejected';
      const updated = await rest('/api/v1/' + FB_REF + '/tables/contracts?id=eq.' + encodeURIComponent(id), 'PATCH', { status });
      return updated[0] || updated;
    }
    if (path.startsWith('/chat/') && path.endsWith('/delete')) {
      const id = path.split('/')[2];
      return rest('/api/v1/' + FB_REF + '/tables/chat_messages?id=eq.' + encodeURIComponent(id), 'DELETE');
    }
    if (path.startsWith('/chat/') && path.endsWith('/mute')) {
      const id = path.split('/')[2];
      const hours = (body && body.duration) ? parseMuteHours(body.duration) : Number((body && body.hours) || 24);
      const until = new Date(Date.now() + hours * 3600 * 1000).toISOString();
      return rest('/api/v1/' + FB_REF + '/tables/chat_mutes', 'POST', { site_slug: slug, author_id: id, muted_until: until, reason: (body && body.reason) || 'Muted dari CMS' });
    }
    if (path.startsWith('/reports/') && (path.endsWith('/resolve') || path.endsWith('/reject'))) {
      const id = path.split('/')[2];
      const status = path.endsWith('/resolve') ? 'resolved' : 'rejected';
      const updated = await rest('/api/v1/' + FB_REF + '/tables/reports?id=eq.' + encodeURIComponent(id), 'PATCH', { status });
      return updated[0] || updated;
    }
    if (path.startsWith('/comments/') && (path.endsWith('/hide') || path.endsWith('/restore') || path.endsWith('/delete'))) {
      const id = path.split('/')[2];
      if (path.endsWith('/delete')) return rest('/api/v1/' + FB_REF + '/tables/comments?id=eq.' + encodeURIComponent(id), 'DELETE');
      const status = path.endsWith('/hide') ? 'rejected' : 'approved';
      const updated = await rest('/api/v1/' + FB_REF + '/tables/comments?id=eq.' + encodeURIComponent(id), 'PATCH', { status });
      return updated[0] || updated;
    }
    if (path === '/announcements') {
      return rest('/api/v1/' + FB_REF + '/tables/announcements', 'POST', { site_slug: slug, title: body.title || '', body: body.body || body.message || '', link_url: body.link_url || body.link || '' });
    }
    if (path === '/banners' || path === '/events') {
      const kind = path === '/banners' ? 'Banner' : 'Event';
      const table = path === '/banners' ? 'banners' : 'events';
      const p = bannerPayload(Object.assign({ kind }, body));
      const payload = pick(BE_COLS, Object.assign({ site_slug: slug }, p, { description: p.description != null ? p.description : (p.body != null ? p.body : '') }));
      if (payload.description === undefined) delete payload.description;
      const created = await rest('/api/v1/' + FB_REF + '/tables/' + table, 'POST', payload);
      return normBannerEvent(created, kind);
    }
    if (path === '/uploads') {
      const b64 = String(body.data || '');
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: body.content_type || 'image/png' });
      const fd = new FormData();
      fd.append('file', blob, body.filename || 'upload.png');
      const bucket = body.bucket || 'covers';
      const prefix = body.prefix || 'banners/';
      const up = await rest('/storage/v1/' + FB_REF + '/buckets/' + bucket + '/upload', 'POST', fd, true);
      const url = FB_BASE + '/storage/v1/' + FB_REF + '/buckets/' + bucket + '/' + prefix + encodeURIComponent(body.filename || 'upload.png');
      return { ok: true, url: (up && up.url) || url, path: (up && up.path) || (prefix + (body.filename || 'upload.png')) };
    }
    if (path === '/coins/grant') {
      /* Beri koin/diamond — ATOMIK lewat POST /api/v1/:ref/batch
         (satu transaksi Postgres, terverifikasi live di v2):
         insert coin_transactions + update/insert coin_wallets dalam
         satu batch; bila satu operasi gagal, semuanya di-rollback
         (v1: dua REST terpisah, saldo bisa salah bila call kedua gagal). */
      const amount = Number(body.amount) || 0;
      const currency = body.currency || 'koin';
      const authorId = String(body.author_id || '');
      if (!authorId || amount <= 0) throw new Error('author_id dan amount (> 0) wajib diisi.');
      const field = currency === 'diamond' ? 'diamond_balance' : 'balance';
      const wallets = await rows('coin_wallets', 'author_id=eq.' + encodeURIComponent(authorId) + '&limit=1');
      const txRow = { author_id: authorId, author_name: body.author_name || '', amount, currency, reason: body.reason || 'Pemberian koin oleh pengelola' };
      let ops;
      if (wallets.length) {
        const patch = {};
        patch[field] = (Number(wallets[0][field]) || 0) + amount;
        ops = [
          { method: 'insert', table: 'coin_transactions', row: txRow },
          { method: 'update', table: 'coin_wallets', filter: { id: 'eq.' + wallets[0].id }, data: patch },
        ];
      } else {
        const w = { author_id: authorId, balance: 0, diamond_balance: 0 };
        w[field] = amount;
        ops = [
          { method: 'insert', table: 'coin_transactions', row: txRow },
          { method: 'insert', table: 'coin_wallets', row: w },
        ];
      }
      const batchRes = await rest('/api/v1/' + FB_REF + '/batch', 'POST', { operations: ops });
      const createdTx = (batchRes && Array.isArray(batchRes.results) && batchRes.results[0]) || txRow;
      return createdTx;
    }
    if (path.startsWith('/authors/') && (path.endsWith('/block') || path.endsWith('/unblock'))) {
      const id = path.split('/')[2];
      const banned = path.endsWith('/block');
      const patch = { is_banned: banned, banned_reason: banned ? (body.reason || 'Diblokir dari CMS') : '', };
      const updated = await rest('/api/v1/' + FB_REF + '/tables/authors?id=eq.' + encodeURIComponent(id), 'PATCH', patch);
      return updated[0] || updated;
    }
    if (path.startsWith('/authors/') && path.endsWith('/vip')) {
      const id = path.split('/')[2];
      const level = Number(body.level) || 0;
      const patch = level > 0 ? { vip_override: level, avatar_border: level } : { vip_override: null, avatar_border: 0 };
      const updated = await rest('/api/v1/' + FB_REF + '/tables/authors?id=eq.' + encodeURIComponent(id), 'PATCH', patch);
      return updated[0] || updated;
    }
    if (path.startsWith('/authors/') && path.endsWith('/name-cover')) {
      const id = path.split('/')[2];
      const cover = body.cover || null;
      /* Simpan nilai sampulnya (dulu HANYA label yang diubah, cover
         tidak pernah tersimpan) + sinkronkan level VIP untuk sampul
         vip-N, seperti cms-api. */
      const patch = { label: cover === 'penulis-kontrak' ? 'Penulis Nara' : 'Penulis Lepas', name_cover: cover };
      const vipMatch = cover ? /^vip-(\d+)$/.exec(cover) : null;
      if (vipMatch) { patch.vip_override = Number(vipMatch[1]); patch.avatar_border = Number(vipMatch[1]); }
      const updated = await rest('/api/v1/' + FB_REF + '/tables/authors?id=eq.' + encodeURIComponent(id), 'PATCH', patch);
      return updated[0] || updated;
    }
    if (path.startsWith('/authors/') && path.endsWith('/contract')) {
      const id = path.split('/')[2];
      const authorRows = await rows('authors', 'id=eq.' + encodeURIComponent(id) + '&limit=1');
      const author = authorRows[0] || {};
      const novelRows = await rows('novels', 'id=eq.' + encodeURIComponent(body.novel_id) + '&limit=1');
      const novel = novelRows[0] || {};
      return rest('/api/v1/' + FB_REF + '/tables/contracts', 'POST', { site_slug: slug, author_id: id, author_name: author.display_name || author.username || '', novel_id: String(body.novel_id || ''), novel_title: novel.title || '', status: 'approved', note: body.note || 'Kontrak langsung dari CMS' });
    }
    /* Tangguhkan/pulihkan SATU bab — WAJIB sebelum cabang novel di
       bawah: tanpa ini, POST .../chapters/:cid/suspend jatuh ke cabang
       novel dan MENANGGUHKAN SELURUH NOVEL. Alasan tidak disimpan:
       tabel chapters live belum punya kolom suspended_reason. */
    if (path.startsWith('/novels/') && path.includes('/chapters/') && (path.endsWith('/suspend') || path.endsWith('/unsuspend'))) {
      const parts = path.split('/').filter(Boolean);
      const chapterId = parts[3];
      const suspended = path.endsWith('/suspend');
      const updated = await rest('/api/v1/' + FB_REF + '/tables/chapters?id=eq.' + encodeURIComponent(chapterId), 'PATCH', { status: suspended ? 'suspended' : 'approved' });
      return updated[0] || updated;
    }
    if (path.startsWith('/novels/') && (path.endsWith('/suspend') || path.endsWith('/unsuspend'))) {
      const id = path.split('/')[2];
      const suspended = path.endsWith('/suspend');
      const patch = suspended ? { status: 'suspended' } : { status: 'approved' };
      const updated = await rest('/api/v1/' + FB_REF + '/tables/novels?id=eq.' + encodeURIComponent(id), 'PATCH', patch);
      return updated[0] || updated;
    }
    if (path.startsWith('/novels/') && path.endsWith('/premium')) {
      const id = path.split('/')[2];
      let contract = null;
      if (body.premium) {
        /* Harga bab (dulu DIABAIKAN — novel jadi Premium tapi bab tetap
           gratis): terapkan harga per bab dari UI. prices =
           [{chapter_number, coin_price}]; bila kosong, pakai harga
           seragam: bab 1-5 = 0, bab 6+ = body.price. */
        const prices = Array.isArray(body.prices) ? body.prices : [];
        if (prices.length) {
          const chs = await rows('chapters', 'novel_id=eq.' + encodeURIComponent(id) + '&limit=1000');
          const byNum = {};
          chs.forEach((c) => { byNum[c.chapter_number] = c.id; });
          const ops = [];
          prices.forEach((p) => {
            const cid = byNum[p.chapter_number];
            if (cid && Number.isFinite(Number(p.coin_price))) ops.push({ method: 'update', table: 'chapters', filter: { id: 'eq.' + cid }, data: { coin_price: Number(p.coin_price) } });
          });
          if (ops.length) await rest('/api/v1/' + FB_REF + '/batch', 'POST', { operations: ops });
        } else if (Number.isInteger(Number(body.price)) && Number(body.price) >= 1) {
          await rest('/api/v1/' + FB_REF + '/tables/chapters?novel_id=eq.' + encodeURIComponent(id) + '&chapter_number=lte.5', 'PATCH', { coin_price: 0 });
          await rest('/api/v1/' + FB_REF + '/tables/chapters?novel_id=eq.' + encodeURIComponent(id) + '&chapter_number=gte.6', 'PATCH', { coin_price: Number(body.price) });
        }
      }
      const patch = { is_premium: !!body.premium };
      const updated = await rest('/api/v1/' + FB_REF + '/tables/novels?id=eq.' + encodeURIComponent(id), 'PATCH', patch);
      if (body.grant_contract) {
        const novelRows = await rows('novels', 'id=eq.' + encodeURIComponent(id) + '&limit=1');
        const novel = novelRows[0] || {};
        if (novel.author_id) {
          /* Jangan duplikat kontrak: cek dulu kontrak novel ini. */
          const existing = await rows('contracts', 'novel_id=eq.' + encodeURIComponent(id) + '&limit=10');
          const approved = existing.find((c) => c.status === 'approved');
          const pending = existing.find((c) => c.status === 'pending');
          try {
            if (approved) contract = 'already';
            else if (pending) {
              await rest('/api/v1/' + FB_REF + '/tables/contracts?id=eq.' + encodeURIComponent(pending.id), 'PATCH', { status: 'approved' });
              contract = 'granted';
            } else {
              await rest('/api/v1/' + FB_REF + '/tables/contracts', 'POST', { site_slug: slug, author_id: String(novel.author_id), author_name: novel.author_name || '', novel_id: id, novel_title: novel.title || '', status: 'approved', note: 'Kontrak dari jadikan premium' });
              contract = 'granted';
            }
          } catch (e) { contract = 'failed'; }
        }
      }
      const out = updated[0] || updated;
      if (contract) return Object.assign({}, out, { contract });
      return out;
    }
    if (path.startsWith('/novels/') && path.endsWith('/chapters/prices')) {
      const id = path.split('/')[2];
      const price = Number(body.price) || 0;
      const from = Number(body.from_chapter) || 6;
      const updated = await rest('/api/v1/' + FB_REF + '/tables/chapters?novel_id=eq.' + encodeURIComponent(id) + '&chapter_number=gte.' + from, 'PATCH', { coin_price: price });
      return updated;
    }
  }
  if (method === 'PATCH') {
    if (path.startsWith('/novels/')) {
      const parts = path.split('/').filter(Boolean);
      /* Harga SATU bab (dipakai tombol Simpan di daftar bab novel):
         PATCH /novels/:id/chapters/:cid {coin_price}. Tanpa cabang ini,
         path ini jatuh ke PATCH novel di bawah: pick(NOVEL_COLS) tidak
         mengenal coin_price, body jadi kosong, dan ForgeBase menjawab
         400 "no fields to update" — tombol Simpan harga bab tidak
         pernah jalan (ditemukan harness E2E live 2026-12-02). */
      if (parts[2] === 'chapters' && parts.length === 4) {
        const chapterId = parts[3];
        const price = Number(body.coin_price);
        if (!Number.isFinite(price)) throw new Error('coin_price wajib angka.');
        const updated = await rest('/api/v1/' + FB_REF + '/tables/chapters?id=eq.' + encodeURIComponent(chapterId), 'PATCH', { coin_price: price });
        return updated[0] || updated;
      }
      const id = path.split('/')[2];
      const patch = pick(NOVEL_COLS, body);
      const updated = await rest('/api/v1/' + FB_REF + '/tables/novels?id=eq.' + encodeURIComponent(id), 'PATCH', patch);
      return updated[0] || updated;
    }
    if (path.startsWith('/banners/') || path.startsWith('/events/')) {
      const kind = path.startsWith('/banners/') ? 'Banner' : 'Event';
      const table = path.startsWith('/banners/') ? 'banners' : 'events';
      const id = path.split('/')[2];
      const p = bannerPayload(Object.assign({ kind }, body));
      const patch = pick(BE_COLS, p);
      if (p.description != null) patch.description = p.description;
      if (p.body != null && patch.description == null) patch.description = p.body;
      const updated = await rest('/api/v1/' + FB_REF + '/tables/' + table + '?id=eq.' + encodeURIComponent(id), 'PATCH', patch);
      return normBannerEvent(updated[0] || updated, kind);
    }
  }
  if (method === 'DELETE') {
    /* Hapus SATU bab — cabang ini WAJIB ada sebelum cabang novel di
       bawah: tanpa ini, DELETE /novels/:id/chapters/:cid jatuh ke
       cabang novel (id = path.split('/')[2]) dan MENGHAPUS SELURUH
       NOVEL beserta semua babnya. */
    if (path.startsWith('/novels/')) {
      const parts = path.split('/').filter(Boolean);
      if (parts[2] === 'chapters' && parts.length === 4) {
        return rest('/api/v1/' + FB_REF + '/tables/chapters?id=eq.' + encodeURIComponent(parts[3]), 'DELETE');
      }
    }
    if (path.startsWith('/novels/') || path.startsWith('/authors/')) {
      const table = path.startsWith('/novels/') ? 'novels' : 'authors';
      const id = path.split('/')[2];
      return rest('/api/v1/' + FB_REF + '/tables/' + table + '?id=eq.' + encodeURIComponent(id), 'DELETE');
    }
    if (path.startsWith('/banners/') || path.startsWith('/events/')) {
      const table = path.startsWith('/banners/') ? 'banners' : 'events';
      const id = path.split('/')[2];
      return rest('/api/v1/' + FB_REF + '/tables/' + table + '?id=eq.' + encodeURIComponent(id), 'DELETE');
    }
    if (path.startsWith('/settings/')) {
      const key = decodeURIComponent(path.split('/')[2]);
      return rest('/api/v1/' + FB_REF + '/tables/settings?site_slug=eq.' + encodeURIComponent(slug) + '&key=eq.' + encodeURIComponent(key), 'DELETE');
    }
  }
  throw new Error('Path API tidak dikenal (ForgeBase): ' + method + ' ' + path);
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
    reads: n.reads != null ? n.reads : (n.read_count != null ? n.read_count : (n.views || 0)),
    premium: !!(n.is_premium != null ? n.is_premium : n.premium),
    genre: n.genre || '',
    rating: n.rating || 0,
  });
}
/* Bab novel (Nara): {id, novel_id, chapter_number, title, content,
   coin_price, status, created_at}. coin_price dipakai apa adanya dari
   DB — jangan dihitung ulang dari aturan lama (bab 1-10 gratis itu
   salah; aturan asli: 5 bab pertama gratis, coin_price default 3). */
function normChapter(c) {
  if (!c) return c;
  return Object.assign({}, c, {
    title: c.title || '',
    chapter_number: c.chapter_number != null ? c.chapter_number : null,
    coin_price: c.coin_price != null ? c.coin_price : null,
    status: c.status || '',
  });
}
/* Level VIP efektif — SAMA seperti Nara Novel: vip_override (ditetapkan
   admin) menang atas hitungan top-up; tanpa override, hitung dari
   total_topup_rp dengan ambang yang sama (Rp10rb, 25rb, 50rb, 100rb,
   250rb, 500rb, 1jt, 2,5jt, 5jt, 10jt). */
const VIP_THRESHOLDS = [10000, 25000, 50000, 100000, 250000, 500000, 1000000, 2500000, 5000000, 10000000];
function vipEffectiveLevel(a) {
  if (!a) return '';
  if (a.vip_override != null && a.vip_override !== '') {
    const v = parseInt(a.vip_override, 10);
    return (v >= 1 && v <= 10) ? v : '';
  }
  const total = Number(a.total_topup_rp || 0) || 0;
  let level = 0;
  for (const t of VIP_THRESHOLDS) if (total >= t) level++;
  return level || '';
}
function normAuthor(a) {
  if (!a) return a;
  return Object.assign({}, a, {
    name: a.display_name || a.name || a.username || '',
    username: a.username || '',
    email: a.email || '',
    /* Foto profil asli (Nara: authors.avatar_url) — dipakai
       pemilih penerima Beri Koin + kolom Nama halaman Penulis. */
    avatar_url: a.avatar_url || '',
    novels: a.novel_count != null ? a.novel_count : (a.novels || 0),
    reads: a.total_reads != null ? a.total_reads : (a.reads || 0),
    label: a.label || 'Penulis Lepas',
    joined: a.joined || a.created_at || '',
    /* VIP: tampilkan level efektif — vip_override (Beri VIP manual)
       atau hitungan top-up bila tidak ada override. Bingkai yang
       dipilih penulis (avatar_border) tampil di bawahnya bila ada. */
    vip_level: a.vip_level || a.vipLevel || vipEffectiveLevel(a),
    vip_frame: a.vip_frame || a.vipFrame || (a.avatar_border ? 'Bingkai VIP ' + a.avatar_border : ''),
    /* Sampul nama manual (diberikan admin dari halaman Sampul Nama);
       null = otomatis dari VIP/status. */
    name_cover: a.name_cover || null,
    is_banned: !!a.is_banned,
    banned_reason: a.banned_reason || '',
    banned_at: a.banned_at || null,
  });
}
function normContract(c) {
  if (!c) return c;
  return Object.assign({}, c, {
    /* JANGAN fallback ke novel_id/author_id: UUID mentah bukan nama.
       Bila Edge belum memperkaya, tampilkan '-' (pengaman). */
    novel: c.novel_title || (c.novel && !isUuid(c.novel) ? c.novel : '') || '-',
    author: c.author_name || (c.author && !isUuid(c.author) ? c.author : '') || '-',
    reads: c.reads || 0,
    retention: c.retention || '-',
    status: normContractStatus(c.status),
    /* Alasan ada di kolom review_note (bukan "reason") — baris
       "Sudah diputuskan" dibaca mentah dari tabel, jadi tanpa
       pemetaan ini alasan tolak/cabut tidak pernah tampil. */
    reason: c.reason || c.review_note || '',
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
    /* Kolom nyata chat_messages: author_username + body (Edge juga
       sudah menormalisasi; ini pengaman bila normalisasi belum ada). */
    user: m.author_username || m.author_name || m.username || m.user || m.user_id || '',
    text: m.body || m.message || m.text || m.content || '',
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

/* Aktivitas: {id,site_slug,actor_email,action,entity,entity_id,
   detail,created_at} -> bentuk tampil {id,text,time}.
   - Utamakan `text` dari server bila ada (teks manusiawi).
   - Bila tidak ada, rakit dari action/entity/detail — JANGAN pernah
     memasukkan objek mentah ke dalam string (itu sumber
     "[object Object]"), dan jangan tampilkan UUID mentah sebagai
     teks utama (pakai displayUserName/isUuid). */
function normActivity(a) {
  if (!a) return a;
  const time = a.created_at || a.time || '';
  if (typeof a.text === 'string' && a.text.trim() !== '') {
    return { id: a.id, text: a.text, time };
  }
  const actor = String(a.actor_email || a.actor || '').trim();
  const action = String(a.action || '').trim();
  const entity = String(a.entity || '').trim();
  const detail = (a.detail && typeof a.detail === 'object' && !Array.isArray(a.detail)) ? a.detail : null;
  const detailText = typeof a.detail === 'string' ? a.detail.trim() : '';
  const strField = (...keys) => {
    if (!detail) return '';
    for (const k of keys) {
      const v = detail[k];
      if (v != null && String(v).trim() !== '') return String(v);
    }
    return '';
  };
  const numField = (k) => {
    if (!detail) return null;
    const n = Number(detail[k]);
    return Number.isFinite(n) ? n : null;
  };
  const title = strField('title', 'novel_title', 'novel', 'name');
  const novelTitle = strField('novel_title');
  const who = strField('username', 'author_name', 'user', 'user_name') ||
    (detail && detail.author_id ? displayUserName(detail.author_id) : '') ||
    (detail && detail.user_id ? displayUserName(detail.user_id) : '');
  const reason = strField('reason', 'alasan');
  const quoted = (s) => (s ? '"' + s + '"' : '');
  const countParts = (spec) => {
    const parts = [];
    for (const pair of spec) {
      const n = numField(pair[0]);
      if (n != null) parts.push(fmtNum(n) + ' ' + pair[1]);
    }
    return parts;
  };
  const key = (action + ' ' + entity).toLowerCase();
  const isChapter = /chapter/.test(key);
  const isNovel = /novel/.test(key);
  const isAuthor = /author|penulis/.test(key);
  const isContract = /contract|kontrak/.test(key);
  const isCoin = /coin|koin|grant/.test(key);
  const isReport = /report|laporan/.test(key);
  const isChat = /chat|message|pesan/.test(key);
  const isBanner = /banner|event/.test(key);
  const verb = /delete|hapus/.test(action) ? 'delete'
    : /create|tambah|add/.test(action) ? 'create'
    : /update|edit|ubah/.test(action) ? 'update'
    : /unsuspend|pulih/.test(action) ? 'unsuspend'
    : /suspend|tangguh/.test(action) ? 'suspend'
    : /unblock|buka/.test(action) ? 'unblock'
    : /block|blokir/.test(action) ? 'block'
    : /approve|setuju/.test(action) ? 'approve'
    : /reject|tolak/.test(action) ? 'reject'
    : /resolve|selesai/.test(action) ? 'resolve'
    : /mute|bisukan/.test(action) ? 'mute'
    : /grant|beri/.test(action) ? 'grant' : '';
  const actorPrefix = actor ? actor + ' ' : '';
  const reasonPart = reason ? ' — alasan: ' + reason : '';
  let text = '';
  if (isChapter) {
    const chNo = numField('chapter_number');
    const ch = 'bab' + (chNo != null ? ' ' + chNo : '') + (title ? ' ' + quoted(title) : '');
    const fromNovel = novelTitle ? ' dari novel ' + quoted(novelTitle) : '';
    if (verb === 'delete') text = actorPrefix + 'Menghapus ' + ch + fromNovel;
    else if (verb === 'suspend') text = actorPrefix + 'Menangguhkan ' + ch + fromNovel + reasonPart;
    else if (verb === 'unsuspend') text = actorPrefix + 'Memulihkan ' + ch + fromNovel;
    else if (verb === 'create') text = actorPrefix + 'Menambah ' + ch + fromNovel;
    else if (verb === 'update') text = actorPrefix + 'Mengubah ' + ch + fromNovel;
  } else if (isNovel) {
    const counts = countParts([['chapters_deleted', 'bab'], ['comments_deleted', 'komentar'], ['reports_deleted', 'laporan'], ['bookmarks_deleted', 'bookmark'], ['reviews_deleted', 'ulasan']]);
    if (verb === 'delete') text = actorPrefix + 'Menghapus novel ' + quoted(title) + (counts.length ? ' (' + counts.join(', ') + ' dihapus)' : '');
    else if (verb === 'suspend') text = actorPrefix + 'Menangguhkan novel ' + quoted(title) + reasonPart;
    else if (verb === 'unsuspend') text = actorPrefix + 'Memulihkan novel ' + quoted(title);
    else if (verb === 'create') text = actorPrefix + 'Menambah novel ' + quoted(title);
    else if (verb === 'update') text = actorPrefix + 'Mengubah novel ' + quoted(title);
  } else if (isAuthor) {
    if (verb === 'block') text = actorPrefix + 'Memblokir penulis ' + who + reasonPart;
    else if (verb === 'unblock') text = actorPrefix + 'Membuka blokir penulis ' + who;
    else if (verb === 'delete') text = actorPrefix + 'Menghapus penulis ' + who;
    else if (/vip/.test(action)) {
      const lvl = numField('level');
      if (/revoke|hapus/.test(action)) text = actorPrefix + 'Menghapus VIP penulis ' + who + reasonPart;
      else text = actorPrefix + 'Memberi VIP ' + (lvl != null ? lvl : '') + ' ke penulis ' + who + reasonPart;
    } else if (/name_cover/.test(action)) {
      const coverKey = strField('cover');
      const coverName = coverKey ? coverLabel(coverKey) : '';
      if (/revoke|hapus/.test(action)) text = actorPrefix + 'Menghapus sampul manual penulis ' + who + reasonPart;
      else text = actorPrefix + 'Memberi sampul ' + coverName + ' ke penulis ' + who + reasonPart;
    }
  } else if (isContract) {
    if (verb === 'approve') text = actorPrefix + 'Menyetujui kontrak novel ' + quoted(title) + (who ? ' (' + who + ')' : '');
    else if (verb === 'reject') text = actorPrefix + 'Menolak kontrak novel ' + quoted(title) + reasonPart;
  } else if (isCoin) {
    const amount = numField('amount');
    const currency = strField('currency') || 'koin';
    if (verb === 'grant') text = actorPrefix + 'Memberi ' + (amount != null ? fmtNum(amount) + ' ' + currency : currency) + ' ke ' + who;
  } else if (isReport) {
    if (verb === 'resolve') text = actorPrefix + 'Menyelesaikan laporan ' + (title || '') + reasonPart;
    else if (verb === 'reject') text = actorPrefix + 'Menolak laporan ' + (title || '') + reasonPart;
  } else if (isChat) {
    if (verb === 'delete') text = actorPrefix + 'Menghapus pesan chat ' + (who ? 'dari ' + who : '');
    else if (verb === 'mute') text = actorPrefix + 'Membisukan ' + who + reasonPart;
  } else if (isBanner) {
    if (verb === 'delete') text = actorPrefix + 'Menghapus ' + (title ? quoted(title) : entity);
    else if (verb === 'create') text = actorPrefix + 'Menambah ' + (title ? quoted(title) : entity);
    else if (verb === 'update') text = actorPrefix + 'Mengubah ' + (title ? quoted(title) : entity);
  }
  if (!text) {
    /* Bentuk tak dikenal: tampilkan action + entity + id yang sudah
       disamarkan saja — jangan pernah String(objek), dan jangan
       tampilkan UUID mentah sebagai teks utama. */
    const idPart = a.entity_id != null && String(a.entity_id).trim() !== '' ? displayUserName(a.entity_id) : '';
    const bits = [actor, action, entity, idPart, detailText].filter((x) => x && String(x).trim() !== '');
    text = bits.join(' ') || 'Aktivitas';
  }
  return { id: a.id, text: text.trim(), time };
}

/* Banner/event: {id,title,description,image_url,link_url,
   sort_order,is_active,starts_at,ends_at} -> bentuk tampil.
   Field turunan (kind/target/active/until) dihitung dari field nyata
   supaya render lama tetap jalan. */
function normBannerEvent(row, kind) {
  if (!row) return row;
  const active = row.is_active != null ? !!row.is_active : (row.active != null ? !!row.active : true);
  return Object.assign({}, row, {
    kind: kind || row.kind || 'Banner',
    title: row.title || '',
    /* Tampilan daftar: banner pakai subtitle, event pakai body. */
    description: row.description || row.subtitle || row.body || '',
    subtitle: row.subtitle || '',
    body: row.body || '',
    badge: row.badge || '',
    btn1_text: row.btn1_text || '',
    btn1_target: row.btn1_target || 'tulis',
    btn2_text: row.btn2_text || '',
    btn2_target: row.btn2_target || 'event',
    target: row.description || row.target || '',
    placement: row.placement || 'home',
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

/* Hanya field yang dikenal Edge Function yang dikirim saat POST/PATCH
   banner/event — jangan kirim field turunan (kind/target/active/until). */
/* Payload banner/event untuk tabel SITUS (site_banners/site_events).
   Banner: badge, subtitle, image_url, tombol 1-2 (teks + tujuan
   halaman internal). Event: body — isi event tampil di halaman Event
   DAN sebagai teks berjalan/ticker di beranda. */
function bannerPayload(b) {
  const out = {};
  if (b.title != null) out.title = b.title;
  if (b.sort_order != null) out.sort_order = Number(b.sort_order) || 0;
  if (b.is_active != null) out.is_active = !!b.is_active;
  else if (b.active != null) out.is_active = !!b.active;
  if (b.kind === 'Event') {
    if (b.body != null) out.body = b.body;
    else if (b.description != null) out.description = b.description;
  } else {
    if (b.placement != null) out.placement = b.placement;
    if (b.badge != null) out.badge = b.badge;
    if (b.subtitle != null) out.subtitle = b.subtitle;
    else if (b.description != null) out.description = b.description;
    if (b.image_url != null) out.image_url = b.image_url;
    if (b.btn1_text != null) out.btn1_text = b.btn1_text;
    if (b.btn1_target != null) out.btn1_target = b.btn1_target;
    if (b.btn2_text != null) out.btn2_text = b.btn2_text;
    if (b.btn2_target != null) out.btn2_target = b.btn2_target;
  }
  return out;
}

/* Transaksi koin: kolom situs bisa beda-beda — petakan seperlunya dan
   tampilkan apa adanya; jangan crash bila kolom tidak ada.
   Pengaman bila Edge belum memetakan: author_id -> user,
   source -> type/kind. JANGAN pernah jadikan ref_id mentah sebagai
   detail ('Ref: <uuid>') — UUID tidak boleh tampil; pemetaan
   ref_id "<uuid>:<nomor>" ke "Judul Novel · Bab N" dilakukan di
   renderCoins (daftar novel sudah dimuat di sana). */
function normTx(t) {
  if (!t) return t;
  return Object.assign({}, t, {
    date: t.date || t.created_at || t.time || '',
    user: t.user || t.username || t.author_name || t.author_id || t.user_id || '',
    type: t.type || t.kind || t.source || t.category || '',
    detail: t.detail || t.description || t.note || '',
    amount: t.amount != null ? String(t.amount) : '',
    kind: t.kind || t.type || t.source || '',
    currency: t.currency || '',
  });
}

/* Label Indonesia untuk jenis transaksi, dari kolom source/kind/type.
   Dipakai bila detail belum dipetakan Edge — jangan pernah
   mengembalikan UUID mentah. */
function txSourceLabel(t) {
  const labels = {
    checkin: 'Misi check-in', mission_checkin: 'Misi check-in',
    mission_read: 'Misi baca', read: 'Misi baca',
    referral: 'Referral', topup: 'Top-up', top_up: 'Top-up',
    grant: 'Pemberian admin', admin_grant: 'Pemberian admin',
    unlock: 'Buka bab', chapter_unlock: 'Buka bab', unlock_chapter: 'Buka bab',
    purchase: 'Pembelian', refund: 'Pengembalian',
    royalty: 'Royalti', mission: 'Misi',
  };
  const src = String(t.source || t.kind || t.type || '').trim();
  if (!src || isUuid(src)) return '–';
  const key = src.toLowerCase().replace(/[\s-]+/g, '_');
  return labels[key] || src;
}

/* ---------- Situs (hanya dari API) ---------- */
function getSites() {
  return sitesCache ? sitesCache.slice() : [];
}
function getActiveSiteId() { return localStorage.getItem(SITE_KEY) || 'nara_novel'; }
function setActiveSiteId(id) { localStorage.setItem(SITE_KEY, id); }
function getActiveSite() {
  const sites = getSites();
  return sites.find((s) => s.id === getActiveSiteId()) || sites[0] ||
    { id: '', slug: 'nara_novel', name: '(belum ada situs)', domain: '', type: 'lainnya', connected: false };
}

/* ============================================================
   ROUTER — hash routing
   #/dashboard #/situs #/novel #/novel/<id> #/penulis #/kontrak
   #/chat #/laporan #/koin #/banner #/sampul
   ============================================================ */
const ROUTES = {
  dashboard: renderDashboard,
  situs: renderSites,
  novel: renderNovels,
  penulis: renderAuthors,
  'penulis-kontrak': renderContractedAuthors,
  kontrak: renderContracts,
  chat: renderChat,
  laporan: renderReports,
  komentar: renderComments,
  koin: renderCoins,
  keuangan: renderFinance,
  log: renderActivityLog,
  banner: renderBanners,
  tampilan: renderSiteAppearance,
  pengumuman: renderAnnouncements,
  sampul: renderNameCovers,
  event: renderBanners, // alias: halaman "Banner & Event" juga melayani #/event
};

function currentRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean);
  return { name: parts[0] || 'dashboard', param: parts[1] || null };
}

/* Kartu error jujur bila halaman gagal memuat dari API. */
function renderLoadError(err) {
  const app = $('#app');
  if (!app) return;
  app.innerHTML = pageHead('Gagal memuat data', '') +
    notice('Data tidak bisa dimuat dari ForgeBase: ' + escHtml(err && err.message ? err.message : 'kesalahan tidak diketahui') +
      '. Periksa koneksi, lalu muat ulang. Bila terus gagal, keluar lalu masuk kembali.', 'load-error', 'warning') +
    '<div class="card"><p class="muted">Tidak ada data yang ditampilkan karena pemuatan gagal.</p>' +
    '<p><button class="btn" id="btnRetryLoad" type="button">Muat ulang</button></p></div>';
  const btn = $('#btnRetryLoad');
  if (btn) btn.addEventListener('click', () => render());
}

async function render() {
  if (!getSession()) { showLogin(); return; }
  const { name, param } = currentRoute();
  const fn = ROUTES[name] || renderDashboard;
  const activeRoute = name === 'event' ? 'banner' : name;
  $$('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.route === activeRoute));
  try {
    await fn(param);
  } catch (err) {
    renderLoadError(err);
  }
  refreshBadges();
  $('#app').focus();
}

/* Badge dihitung dari API; bila API gagal, badge dibiarkan tersembunyi. */
async function refreshBadges() {
  try {
    const [pending, reports] = await Promise.all([api('/contracts/pending'), api('/reports')]);
    const cb = $('#contractBadge');
    cb.textContent = pending.length; cb.hidden = pending.length === 0;
    const open = reports.filter((r) => r.status === 'baru').length;
    const rb = $('#reportBadge');
    rb.textContent = open; rb.hidden = open === 0;
  } catch (e) { /* biarkan badge apa adanya bila API gagal */ }
}

/* ============================================================
   LOGIN / SHELL
   ============================================================ */
function showLogin() {
  $('#loginScreen').hidden = false;
  $('#appShell').hidden = true;
}

async function enterApp() {
  const session = getSession();
  if (!session) { showLogin(); return; }
  $('#loginScreen').hidden = true;
  $('#appShell').hidden = false;
  $('#adminName').textContent = session.name;
  $('#adminEmail').textContent = session.email;
  $('#adminAvatar').textContent = initials(session.name);
  if (!location.hash) location.hash = '#/dashboard';
  try {
    sitesCache = await api('/sites');
  } catch (e) {
    sitesCache = [];
  }
  buildSiteSelect();
  render();
}

function initials(name) {
  return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

function buildSiteSelect() {
  const sel = $('#siteSelect');
  const sites = getSites();
  sel.innerHTML = sites.length ? sites.map((s) =>
    '<option value="' + escHtml(s.id) + '"' + (s.id === getActiveSiteId() ? ' selected' : '') + '>' +
    escHtml(s.name) + (s.connected ? '' : ' (belum terhubung)') + '</option>'
  ).join('') : '<option value="">Belum ada situs</option>';
}

$('#siteSelect').addEventListener('change', (e) => {
  setActiveSiteId(e.target.value);
  const site = getActiveSite();
  if (!site.connected) {
    toast('Situs "' + site.name + '" belum terhubung ke ForgeBase.');
  }
  render();
});

$('#btnLogout').addEventListener('click', () => {
  clearSession();
  location.hash = '#/dashboard';
  showLogin();
  toast('Anda sudah keluar.');
});

/* Pesan di bawah form login (mis. login gagal). */
function showLoginMsg(msg) {
  const el = $('#loginMsg');
  if (el) { el.textContent = msg; el.hidden = false; }
}

/* Login ForgeBase — HANYA email + kata sandi (tidak ada login
   Google). Form email + kata sandi akun ForgeBase
   (POST /auth/login, fallback /auth/admin/login); token JWT
   disimpan sebagai sesi. */
async function startForgeBaseLogin() {
  const email = (document.getElementById('fbEmail') || {}).value || '';
  const password = (document.getElementById('fbPassword') || {}).value || '';
  if (!email || !password) {
    showLoginMsg('Isi email dan kata sandi ForgeBase.');
    return;
  }
  const btn = $('#btnForgeBaseLogin');
  if (btn) btn.disabled = true;
  try {
    /* Login konsol ForgeBase — rute /auth/login (build baru) dulu,
       jatuh ke /auth/admin/login (build lama) bila rutenya belum ada
       (404). 401 (kata sandi salah) TIDAK dicoba ulang. */
    const tryLogin = async (path) => {
      const r = await fetch(FB_BASE + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return { res: r, data: await r.json().catch(() => ({})) };
    };
    let { res, data } = await tryLogin('/auth/login');
    if (res.status === 404) ({ res, data } = await tryLogin('/auth/admin/login'));
    if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
    if (!data.token) throw new Error('Login ForgeBase tidak mengembalikan token.');
    setSession({
      name: (data.user && data.user.email) || email,
      email: (data.user && data.user.email) || email,
      provider: 'forgebase',
      token: data.token,
      refreshToken: data.refreshToken || '',
      loggedInAt: new Date().toISOString(),
    });
    enterApp();
    toast('Masuk sebagai pengguna ForgeBase.');
  } catch (e) {
    showLoginMsg('Login ForgeBase gagal: ' + e.message);
    toast('Login ForgeBase gagal: ' + e.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* Tombol login — diikat di sini (bukan inline onclick).
   CATATAN: adapter uji forgebase-test/ sempat kehilangan baris ini
   saat blok login lama diganti, sehingga tombol login di
   salinan uji tidak terikat ke fungsi apa pun; di salinan live ini
   ikatan dipulihkan. */
$('#btnForgeBaseLogin').addEventListener('click', startForgeBaseLogin);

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
    'ditolak': 'badge-red', 'selesai': 'badge-green', 'Diblokir': 'badge-red',
    'Penulis Nara': 'badge-blue', 'Penulis Lepas': 'badge-gray', 'Pembaca': 'badge-gray', 'Admin': 'badge-red',
    /* Status moderasi 'suspended' — amber, dibedakan dari 'ditolak'
       (merah). Label tampil 'Ditangguhkan', bukan kode mentah. */
    'suspended': 'badge-amber', 'Ditangguhkan': 'badge-amber',
    /* Label Indonesia untuk status bab (lihat chapterStatusBadge). */
    'Disetujui': 'badge-green', 'Menunggu': 'badge-amber', 'Ditolak': 'badge-red',
  };
  const label = status === 'suspended' ? 'Ditangguhkan' : status;
  return '<span class="badge ' + (map[status] || map[label] || 'badge-gray') + '">' + escHtml(label) + '</span>';
}

/* Lencana status bab: status DB (approved/pending/rejected/suspended)
   dipetakan ke label Indonesia + warna badge. */
function chapterStatusBadge(status) {
  const labels = { approved: 'Disetujui', pending: 'Menunggu', rejected: 'Ditolak', suspended: 'Ditangguhkan' };
  const label = labels[status] || status || '–';
  return statusBadge(label);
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

function siteGuard() {
  const site = getActiveSite();
  if (site.connected) return '';
  return notice('Situs "' + escHtml(site.name) + '" belum terhubung. ' +
    'Data situs ini belum tersedia di proyek ForgeBase.', 'siteguard', 'warning');
}

/* ---------- Dashboard ---------- */
async function renderDashboard() {
  const app = $('#app');
  const novels = await api('/novels');
  const totalReads = novels.reduce((s, n) => s + n.reads, 0);
  /* Aktivitas: GET /sites/:slug/activity. Bila gagal, tampilkan
     catatan jujur di kartu aktivitas — jangan tampilkan data lain. */
  let activity = [];
  let activityError = false;
  try {
    activity = await api('/activity');
  } catch (e) {
    activityError = true;
  }
  let pendingCount = null;
  try {
    pendingCount = (await api('/contracts/pending')).length;
  } catch (e) { /* biarkan null — kartu menampilkan tanda gagal muat */ }
  const latest = novels.slice().sort((a, b) => b.chapters - a.chapters).slice(0, 5);
  const site = getActiveSite();

  app.innerHTML = pageHead('Dashboard', 'Ringkasan ' + site.name + ' — ' + new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })) +
    siteGuard() +
    '<div class="stat-grid">' +
      statCard('Total Novel', fmtNum(novels.length), novels.filter((n) => n.status === 'Berlanjut').length + ' berlanjut') +
      statCard('Total Dibaca', fmtNum(totalReads), 'semua novel') +
      statCard('Total Bab', fmtNum(novels.reduce((s, n) => s + n.chapters, 0)), 'di semua novel') +
      statCard('Kontrak Pending', pendingCount == null ? '–' : fmtNum(pendingCount), pendingCount == null ? 'gagal dimuat' : 'menunggu tinjauan') +
    '</div>' +
    '<div class="card"><div class="card-head"><h2>Novel terbaru</h2><a href="#/novel">Lihat semua</a></div>' +
      '<ul class="list">' + latest.map((n) =>
        '<li><div class="list-body"><div class="list-title"><a href="#/novel/' + n.id + '">' + escHtml(n.title) + '</a></div>' +
        '<div class="list-meta">' + escHtml(n.author) + ' · ' + n.chapters + ' bab · ' + fmtNum(n.reads) + ' dibaca</div></div>' +
        statusBadge(n.status) + '</li>').join('') + '</ul></div>' +
    '<div class="card"><div class="card-head"><h2>Ekspor Data</h2></div>' +
      '<p class="muted">Unduh data situs sebagai CSV — untuk laporan pusat atau arsip.</p>' +
      '<div class="list-actions" style="flex-wrap:wrap;gap:8px;display:flex">' +
      '<button class="btn btn-small" type="button" data-export="novel">Novel (CSV)</button>' +
      '<button class="btn btn-small" type="button" data-export="penulis">Penulis (CSV)</button>' +
      '<button class="btn btn-small" type="button" data-export="transaksi">Transaksi Koin (CSV)</button>' +
      '<button class="btn btn-small" type="button" data-export="royalti">Royalti (CSV)</button>' +
      '</div></div>' +
    '<div class="card"><div class="card-head"><h2>Aktivitas terakhir</h2><a href="#/log">Lihat semua</a></div>' +
      (activityError ? '<p class="muted">Aktivitas gagal dimuat — coba muat ulang halaman.</p>' : '') +
      (activity.length
        ? '<ul class="list">' + activity.map((a) =>
          '<li><div class="list-body"><div class="list-title">' + escHtml(a.text) + '</div>' +
          '<div class="list-meta">' + escHtml(a.time) + '</div></div></li>').join('') + '</ul>'
        : (!activityError ? '<p class="empty">Belum ada aktivitas.</p>' : '')) + '</div>';
  $$('[data-export]').forEach((b) => b.addEventListener('click', () => exportCsv(b.dataset.export)));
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
    notice('Di ForgeBase, tiap situs hanyalah baris di proyek ini — tidak ada kredensial situs eksternal. ' +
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
    '<p class="muted">Situs baru langsung terhubung — datanya tersimpan di proyek ForgeBase ini.</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelAddSite">Batal</button>' +
    '<button type="submit" class="btn">Simpan Situs</button></div></form>');
  $('#cancelAddSite').addEventListener('click', closeModal);
  $('#addSiteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    // Slug Edge Function hanya boleh huruf kecil, angka, underscore.
    const slug = String(fd.get('slug') || '').trim().toLowerCase().replace(/-/g, '_').replace(/[^a-z0-9_]/g, '');
    const type = fd.get('type');
    try {
      await api('/sites', { method: 'POST', body: {
        name: fd.get('name'), slug, domain: fd.get('domain'), type, site_type: type,
      } });
      closeModal();
      toast('Situs "' + fd.get('name') + '" ditambahkan (belum terhubung).');
      renderSites();
    } catch (err) {
      toast('Gagal menambahkan situs: ' + err.message, true);
    }
  });
}

/* ---------- Novel ---------- */
async function renderNovels(param) {
  if (param) { renderNovelDetail(param); return; }
  const app = $('#app');
  const novels = await api('/novels');
  app.innerHTML = pageHead('Novel', fmtNum(novels.length) + ' novel di ' + getActiveSite().name) +
    siteGuard() +
    '<div class="toolbar"><input type="search" id="novelSearch" placeholder="Cari judul atau penulis..." aria-label="Cari novel">' +
    '<select id="novelFilter" aria-label="Filter status"><option value="">Semua status</option><option>Berlanjut</option><option>Tamat</option><option>Hiatus</option></select>' +
    '<select id="novelSchedule" aria-label="Filter jadwal tayang"><option value="">Semua jadwal</option><option value="scheduled">Terjadwal (belum tayang)</option><option value="live">Sudah tayang</option></select></div>' +
    '<div class="card"><div class="table-wrap"><table><thead><tr>' +
    '<th>Judul</th><th>Penulis</th><th>Status</th><th class="num">Bab</th><th class="num">Dibaca</th><th>Premium</th><th>Aksi</th>' +
    '</tr></thead><tbody id="novelRows"></tbody></table></div></div>';

  const draw = () => {
    const q = ($('#novelSearch').value || '').toLowerCase();
    const f = $('#novelFilter').value;
    const sched = $('#novelSchedule').value;
    const now = Date.now();
    const rows = novels.filter((n) =>
      (!q || n.title.toLowerCase().includes(q) || n.author.toLowerCase().includes(q)) &&
      (!f || n.status === f) &&
      (!sched || (sched === 'scheduled' ? (n.publish_at && new Date(n.publish_at).getTime() > now) : (!n.publish_at || new Date(n.publish_at).getTime() <= now))));
    $('#novelRows').innerHTML = rows.length ? rows.map((n) =>
      '<tr class="row-click" data-novel="' + n.id + '"><td><strong>' + escHtml(n.title) + '</strong><br><small>' + escHtml(n.genre) + ' · ★ ' + n.rating + '</small></td>' +
      '<td>' + escHtml(n.author) + '</td><td>' + statusBadge(n.status) + '</td>' +
      '<td class="num">' + n.chapters + '</td><td class="num">' + fmtNum(n.reads) + '</td>' +
      '<td>' + (n.premium ? '<span class="badge badge-amber">Premium</span>' : '<span class="badge badge-gray">Gratis</span>') + '</td>' +
      '<td>' + (n.status === 'suspended'
        ? '<button class="btn btn-small btn-success" type="button" data-unsuspend-novel="' + escHtml(n.id) + '">Pulihkan</button>'
        : '<button class="btn btn-small btn-danger" type="button" data-suspend-novel="' + escHtml(n.id) + '">Tangguhkan</button>') + ' ' +
        (n.premium
          ? '<button class="btn btn-small" type="button" data-unpremium-novel="' + escHtml(n.id) + '">Jadikan Gratis</button>'
          : '<button class="btn btn-small" type="button" data-premium-novel="' + escHtml(n.id) + '">Jadikan Premium</button>') + '</td></tr>'
    ).join('') : '<tr><td colspan="7" class="empty">Tidak ada novel yang cocok.</td></tr>';
    /* Klik baris -> detail; klik tombol aksi (Tangguhkan/Pulihkan)
       tidak boleh ikut menavigasi. */
    $$('#novelRows [data-novel]').forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      location.hash = '#/novel/' + tr.dataset.novel;
    }));
    $$('#novelRows [data-suspend-novel]').forEach((b) => b.addEventListener('click', () => {
      const n = novels.find((x) => String(x.id) === b.dataset.suspendNovel);
      if (n) showNovelSuspendConfirm(n, () => renderNovels());
    }));
    $$('#novelRows [data-unsuspend-novel]').forEach((b) => b.addEventListener('click', () => {
      const n = novels.find((x) => String(x.id) === b.dataset.unsuspendNovel);
      if (n) showNovelUnsuspendConfirm(n, () => renderNovels());
    }));
    $$('#novelRows [data-premium-novel]').forEach((b) => b.addEventListener('click', () => {
      const n = novels.find((x) => String(x.id) === b.dataset.premiumNovel);
      if (n) showNovelPremiumForm(n, () => renderNovels());
    }));
    $$('#novelRows [data-unpremium-novel]').forEach((b) => b.addEventListener('click', () => {
      const n = novels.find((x) => String(x.id) === b.dataset.unpremiumNovel);
      if (n) showNovelUnpremiumConfirm(n, () => renderNovels());
    }));
  };
  $('#novelSearch').addEventListener('input', draw);
  $('#novelFilter').addEventListener('change', draw);
  $('#novelSchedule').addEventListener('change', draw);
  draw();
}

async function renderNovelDetail(id) {
  const app = $('#app');
  const novel = await api('/novels/' + id);
  if (!novel) { app.innerHTML = pageHead('Novel tidak ditemukan', '') + '<p class="empty">Novel dengan id tersebut tidak ada.</p><p><a href="#/novel">← Kembali ke daftar novel</a></p>'; return; }
  /* Daftar bab NYATA dari Edge (GET /novels/:id/chapters). Bila
     endpoint belum tersedia, tampilkan keadaan itu secara jujur —
     jangan pernah lagi merakit daftar bab palsu dari angka. */
  let chapters = null;
  let chaptersError = '';
  try {
    chapters = await api('/novels/' + id + '/chapters');
  } catch (err) {
    chapters = null;
    chaptersError = err.message;
  }
  const list = (Array.isArray(chapters) ? chapters : []).slice()
    .sort((a, b) => (a.chapter_number || 0) - (b.chapter_number || 0));
  const totalBab = chapters === null ? novel.chapters : list.length;
  /* Nilai awal kolom harga massal = harga yang PALING BANYAK dipakai
     bab berbayar saat ini (bukan default 3). Diambil dari data bab
     yang tersimpan, jadi tetap benar setelah muat ulang halaman —
     klik Terapkan ulang menerapkan harga yang sama, bukan kembali
     ke 3. Seri: harga bab berbayar pertama (Bab 6). */
  const paidPriceCounts = new Map();
  list
    .filter((c) => (c.chapter_number || 0) >= 6 && c.coin_price != null)
    .forEach((c) => {
      const p = Number(c.coin_price);
      paidPriceCounts.set(p, (paidPriceCounts.get(p) || 0) + 1);
    });
  let bulkDefault = lastBulkPrice;
  let bulkBest = -1;
  paidPriceCounts.forEach((n, p) => {
    if (n > bulkBest) { bulkBest = n; bulkDefault = p; }
  });
  const suspended = novel.status === 'suspended';
  const chapterPriceLabel = (c) => {
    if (c.coin_price == null) return '–';
    if (Number(c.coin_price) === 0) return 'Gratis';
    return fmtNum(Number(c.coin_price)) + ' koin';
  };

  app.innerHTML = pageHead(novel.title, 'oleh ' + novel.author) +
    '<p><a href="#/novel">← Kembali ke daftar novel</a></p>' +
    '<p><button class="btn" id="btnEditNovel" type="button">Edit</button> ' +
    (suspended
      ? '<button class="btn btn-success" id="btnUnsuspendNovel" type="button">Pulihkan</button> '
      : '<button class="btn btn-danger" id="btnSuspendNovel" type="button">Tangguhkan</button> ') +
    (novel.premium
      ? '<button class="btn" id="btnUnpremiumNovel" type="button">Jadikan Gratis</button> '
      : '<button class="btn" id="btnPremiumNovel" type="button">Jadikan Premium</button> ') +
    '<button class="btn" id="btnGrantContractNovel" type="button">Beri Kontrak</button> ' +
    '<button class="btn btn-danger" id="btnDeleteNovel" type="button">Hapus Novel</button></p>' +
    '<div class="card"><dl class="kv">' +
    '<dt>Penulis</dt><dd>' + escHtml(novel.author) + '</dd>' +
    '<dt>Genre</dt><dd>' + escHtml(novel.genre) + '</dd>' +
    '<dt>Status</dt><dd>' + statusBadge(novel.status) + '</dd>' +
    (suspended && novel.suspended_reason ? '<dt>Alasan penangguhan</dt><dd>' + escHtml(novel.suspended_reason) + '</dd>' : '') +
    (suspended && novel.suspended_at ? '<dt>Ditangguhkan pada</dt><dd>' + escHtml(novel.suspended_at) + '</dd>' : '') +
    '<dt>Rating</dt><dd>★ ' + novel.rating + ' / 5</dd>' +
    '<dt>Total bab</dt><dd>' + totalBab + ' bab</dd>' +
    '<dt>Total dibaca</dt><dd>' + fmtNum(novel.reads) + ' kali</dd>' +
    '<dt>Premium</dt><dd>' + (novel.premium ? 'Ya' : 'Tidak') + '</dd>' +
    '<dt>Harga koin</dt><dd>Per bab, tercantum di daftar bab di bawah · 1 koin = Rp100</dd>' +
    '</dl></div>' +
    '<div class="card"><div class="card-head"><h2>Daftar bab</h2><small>' + totalBab + ' bab</small></div>' +
    (chapters === null
      ? '<p class="empty">Daftar bab gagal dimuat: ' + escHtml(chaptersError) + '</p>'
      : (list.length === 0
        ? '<p class="empty">Belum ada bab.</p>'
        : '<div class="bulk-price"><label>Harga semua bab berbayar (Bab 6 ke atas): <input type="number" id="bulkPrice" min="1" value="' + bulkDefault + '" style="width:64px"> koin</label> <button class="btn btn-small" id="btnBulkPrice" type="button">Terapkan ke semua bab berbayar</button> <small class="muted">Bab 1–5 selalu gratis. 1 koin = Rp100.</small></div>' +
          '<div class="table-wrap"><table><thead><tr><th>Bab</th><th>Judul</th><th>Status</th><th class="num">Harga</th><th class="num">Jumlah kata</th><th>Aksi</th></tr></thead><tbody>' +
          list.map((c) =>
            '<tr><td>Bab ' + (c.chapter_number != null ? c.chapter_number : '–') + '</td>' +
            '<td><strong>' + escHtml(c.title || '(tanpa judul)') + '</strong>' +
            (c.status === 'suspended' && c.suspended_reason ? '<br><small>Alasan: ' + escHtml(c.suspended_reason) + '</small>' : '') + '</td>' +
            '<td>' + chapterStatusBadge(c.status) + '</td>' +
            '<td class="num"><input type="number" min="0" step="1" value="' + (c.coin_price == null ? '' : Number(c.coin_price)) + '" placeholder="3" data-price-input="' + escHtml(c.id) + '" style="width:60px" aria-label="Harga bab ' + (c.chapter_number != null ? c.chapter_number : '') + '"> koin <button class="btn btn-small" type="button" data-save-price="' + escHtml(c.id) + '">Simpan</button></td>' +
            '<td class="num">' + (c.word_count != null ? fmtNum(Number(c.word_count)) : '–') + '</td>' +
            '<td><button class="btn btn-small" type="button" data-view-chapter="' + escHtml(c.id) + '">Lihat Isi</button> ' +
            (c.status === 'suspended'
              ? '<button class="btn btn-small btn-success" type="button" data-unsuspend-chapter="' + escHtml(c.id) + '">Pulihkan</button> '
              : '<button class="btn btn-small btn-danger" type="button" data-suspend-chapter="' + escHtml(c.id) + '">Tangguhkan</button> ') +
            '<button class="btn btn-small btn-danger" type="button" data-del-chapter="' + escHtml(c.id) + '">Hapus</button></td></tr>').join('') +
          '</tbody></table></div>')) + '</div>';

  $('#btnEditNovel').addEventListener('click', () => showNovelEditForm(novel));
  $('#btnDeleteNovel').addEventListener('click', () => showNovelDeleteConfirm(novel));
  const suspendBtn = $('#btnSuspendNovel');
  if (suspendBtn) suspendBtn.addEventListener('click', () => showNovelSuspendConfirm(novel));
  const unsuspendBtn = $('#btnUnsuspendNovel');
  if (unsuspendBtn) unsuspendBtn.addEventListener('click', () => showNovelUnsuspendConfirm(novel));
  const premiumBtn = $('#btnPremiumNovel');
  if (premiumBtn) premiumBtn.addEventListener('click', () => showNovelPremiumForm(novel));
  const unpremiumBtn = $('#btnUnpremiumNovel');
  if (unpremiumBtn) unpremiumBtn.addEventListener('click', () => showNovelUnpremiumConfirm(novel));
  const grantContractBtn = $('#btnGrantContractNovel');
  if (grantContractBtn) grantContractBtn.addEventListener('click', () => showGrantContractModal({ id: novel.author_id, name: novel.author, username: novel.author_username || '' }, novel.id));
  const bulkBtn = $('#btnBulkPrice');
  if (bulkBtn) bulkBtn.addEventListener('click', async () => {
    const price = Number(($('#bulkPrice') || {}).value);
    if (!Number.isInteger(price) || price < 1) { toast('Harga harus minimal 1 koin.', true); return; }
    bulkBtn.disabled = true;
    try {
      const res = await api('/novels/' + novel.id + '/chapters/prices', { method: 'POST', body: { price, from_chapter: 6 } });
      lastBulkPrice = price;
      toast('Harga ' + (res.updated != null ? res.updated : 'semua') + ' bab berbayar disamakan jadi ' + price + ' koin.');
      renderNovelDetail(novel.id);
    } catch (err) {
      toast('Gagal menyamakan harga bab: ' + err.message, true);
      bulkBtn.disabled = false;
    }
  });
  $$('[data-save-price]').forEach((b) => b.addEventListener('click', async () => {
    const input = document.querySelector('[data-price-input="' + b.dataset.savePrice + '"]');
    const price = Number(input ? input.value : NaN);
    if (!Number.isInteger(price) || price < 0) { toast('Harga harus 0 koin atau lebih (0 = gratis).', true); return; }
    const c = findChapter(b.dataset.savePrice);
    b.disabled = true;
    try {
      await api('/novels/' + novel.id + '/chapters/' + b.dataset.savePrice, { method: 'PATCH', body: { coin_price: price } });
      toast('Harga Bab ' + (c && c.chapter_number != null ? c.chapter_number : '') + ' diubah jadi ' + price + ' koin.');
      renderNovelDetail(novel.id);
    } catch (err) {
      toast('Gagal mengubah harga bab: ' + err.message, true);
      b.disabled = false;
    }
  }));
  const findChapter = (cid) => list.find((c) => String(c.id) === String(cid));
  $$('[data-view-chapter]').forEach((b) => b.addEventListener('click', () => {
    const c = findChapter(b.dataset.viewChapter);
    if (c) showChapterContent(novel, c);
  }));
  $$('[data-suspend-chapter]').forEach((b) => b.addEventListener('click', () => {
    const c = findChapter(b.dataset.suspendChapter);
    if (c) showChapterSuspendConfirm(novel, c);
  }));
  $$('[data-unsuspend-chapter]').forEach((b) => b.addEventListener('click', () => {
    const c = findChapter(b.dataset.unsuspendChapter);
    if (c) showChapterUnsuspendConfirm(novel, c);
  }));
  $$('[data-del-chapter]').forEach((b) => b.addEventListener('click', () => {
    const c = findChapter(b.dataset.delChapter);
    if (c) showChapterDeleteConfirm(novel, c);
  }));
}

/* Form edit novel: PATCH /novels/:id. Status moderasi memakai
   nilai kolom status ('pending','approved','rejected','draft');
   bila data lama memakai status 'Berlanjut'/'Tamat', default ke
   'approved' supaya tidak berubah diam-diam. */
function showNovelEditForm(novel) {
  const statusOptions = ['pending', 'approved', 'rejected', 'draft'];
  const curStatus = statusOptions.includes(novel.status) ? novel.status : 'approved';
  const curNovelStatus = novel.novel_status || (novel.status === 'Tamat' ? 'Tamat' : 'Berlanjut');
  const statusSelect = statusOptions.map((s) =>
    '<option value="' + s + '"' + (s === curStatus ? ' selected' : '') + '>' + s + '</option>').join('');
  openModal('Edit Novel — ' + novel.title,
    '<form id="editNovelForm">' +
    '<div class="form-field"><label>Judul<input name="title" required value="' + escHtml(novel.title) + '"></label></div>' +
    '<div class="form-field"><label>Sinopsis<textarea name="synopsis" rows="3">' + escHtml(novel.synopsis || '') + '</textarea></label></div>' +
    '<div class="form-field"><label>Genre<input name="genre" value="' + escHtml(novel.genre || '') + '"></label></div>' +
    '<div class="form-grid">' +
    '<div class="form-field"><label>Status<select name="status">' + statusSelect + '</select></label></div>' +
    '<div class="form-field"><label>Status novel<select name="novel_status">' +
    '<option' + (curNovelStatus === 'Berlanjut' ? ' selected' : '') + '>Berlanjut</option>' +
    '<option' + (curNovelStatus === 'Tamat' ? ' selected' : '') + '>Tamat</option></select></label></div>' +
    '</div>' +
    '<div class="form-field"><label><input name="is_premium" type="checkbox"' + (novel.premium ? ' checked' : '') + '> Premium</label></div>' +
    '<div class="form-field"><label><input name="is_mature" type="checkbox"' + (novel.is_mature ? ' checked' : '') + '> Label dewasa</label></div>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelEditNovel">Batal</button>' +
    '<button type="submit" class="btn">Simpan Perubahan</button></div></form>');
  $('#cancelEditNovel').addEventListener('click', closeModal);
  $('#editNovelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/novels/' + novel.id, { method: 'PATCH', body: {
        title: String(fd.get('title') || '').trim(),
        synopsis: String(fd.get('synopsis') || ''),
        genre: String(fd.get('genre') || ''),
        status: fd.get('status'),
        novel_status: fd.get('novel_status'),
        is_premium: fd.get('is_premium') === 'on',
        is_mature: fd.get('is_mature') === 'on',
      } });
      closeModal();
      toast('Novel diperbarui.');
      renderNovelDetail(novel.id);
    } catch (err) {
      toast('Gagal menyimpan novel: ' + err.message, true);
    }
  });
}

/* Konfirmasi hapus novel — WAJIB untuk aksi destruktif. Menyebut
   judul + semua yang ikut terhapus sebelum admin mengonfirmasi. */
function showNovelDeleteConfirm(novel) {
  const n = Number(novel.chapters) || 0;
  const scopeLine = n > 0
    ? 'Novel ini beserta <strong>SELURUH babnya (' + n + ' bab)</strong> akan dihapus.'
    : 'Novel ini (tidak ada bab) akan dihapus.';
  openModal('Hapus Novel — ' + novel.title,
    '<form id="deleteNovelForm">' +
    '<p>Yakin ingin menghapus novel <strong>' + escHtml(novel.title) + '</strong>' +
    (n > 0 ? ' beserta <strong>SELURUH babnya (' + n + ' bab)</strong>' : ' (tidak ada bab)') + '?</p>' +
    '<p>' + scopeLine + ' Yang ikut terhapus: semua bab, komentar, ulasan, bookmark, pengajuan kontrak, ' +
    'dan riwayat unlock/royalti terkait novel ini. Laporan terkait novel ini juga dihapus, ' +
    'dan draf terkait menjadi tanpa novel. Tindakan ini tidak bisa dibatalkan.</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelDeleteNovel">Batal</button>' +
    '<button type="submit" class="btn btn-danger">Ya, Hapus Novel</button></div></form>');
  $('#cancelDeleteNovel').addEventListener('click', closeModal);
  $('#deleteNovelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/novels/' + novel.id, { method: 'DELETE' });
      closeModal();
      toast('Novel "' + novel.title + '" dihapus.');
      location.hash = '#/novel';
    } catch (err) {
      toast('Gagal menghapus novel: ' + err.message, true);
    }
  });
}

/* Konfirmasi tangguhkan novel — alasan WAJIB (pola showAuthorBlockConfirm).
   Novel tidak tampil publik sampai dipulihkan, tapi tidak terhapus dan
   pemiliknya tetap bisa mengedit. onDone default: muat ulang detail novel. */
function showNovelSuspendConfirm(novel, onDone) {
  const done = typeof onDone === 'function' ? onDone : () => renderNovelDetail(novel.id);
  openModal('Tangguhkan Novel — ' + novel.title,
    '<form id="suspendNovelForm">' +
    '<p>Yakin ingin menangguhkan novel <strong>' + escHtml(novel.title) + '</strong>?</p>' +
    '<p>Novel tidak tampil publik sampai dipulihkan, tapi <strong>tidak terhapus</strong> dan pemiliknya tetap bisa mengedit.</p>' +
    '<div class="form-field"><label>Alasan penangguhan<textarea name="reason" rows="3" required placeholder="cth. Melanggar Syarat Layanan: konten plagiat."></textarea></label></div>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelSuspendNovel">Batal</button>' +
    '<button type="submit" class="btn btn-danger">Tangguhkan Novel</button></div></form>');
  $('#cancelSuspendNovel').addEventListener('click', closeModal);
  $('#suspendNovelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = String(new FormData(e.target).get('reason') || '').trim();
    if (!reason) { toast('Alasan penangguhan wajib diisi.', true); return; }
    try {
      await api('/novels/' + novel.id + '/suspend', { method: 'POST', body: { reason } });
      closeModal();
      toast('Novel "' + novel.title + '" ditangguhkan.');
      done();
    } catch (err) {
      toast('Gagal menangguhkan novel: ' + err.message, true);
    }
  });
}

/* Konfirmasi pulihkan novel — tanpa alasan (pola showAuthorUnblockConfirm). */
function showNovelUnsuspendConfirm(novel, onDone) {
  const done = typeof onDone === 'function' ? onDone : () => renderNovelDetail(novel.id);
  openModal('Pulihkan Novel — ' + novel.title,
    '<form id="unsuspendNovelForm">' +
    '<p>Yakin ingin memulihkan novel <strong>' + escHtml(novel.title) + '</strong>?</p>' +
    '<p>Novel kembali tampil publik sebagai approved.</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelUnsuspendNovel">Batal</button>' +
    '<button type="submit" class="btn btn-success">Pulihkan Novel</button></div></form>');
  $('#cancelUnsuspendNovel').addEventListener('click', closeModal);
  $('#unsuspendNovelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/novels/' + novel.id + '/unsuspend', { method: 'POST', body: {} });
      closeModal();
      toast('Novel "' + novel.title + '" dipulihkan.');
      done();
    } catch (err) {
      toast('Gagal memulihkan novel: ' + err.message, true);
    }
  });
}

/* Jadikan Premium (admin, tanpa permintaan penulis) — harga PER BAB
   diatur di sini (tabel harga tiap bab berbayar; Bab 1-5 selalu
   gratis) + beri kontrak ke penulis supaya lencana kontrak dan
   halaman Penghasilan aktif (dipakai untuk menguji rantai kontrak:
   buka bab berbayar -> royalti 70% tercatat). onDone default: muat
   ulang detail novel. */
async function showNovelPremiumForm(novel, onDone) {
  const done = typeof onDone === 'function' ? onDone : () => renderNovelDetail(novel.id);
  openModal('Jadikan Premium — ' + novel.title, '<p class="muted">Memuat daftar bab…</p>');
  let chapters = [];
  try {
    const rows = await api('/novels/' + novel.id + '/chapters');
    chapters = (Array.isArray(rows) ? rows : []).slice().sort((a, b) => (a.chapter_number || 0) - (b.chapter_number || 0));
  } catch (err) {
    openModal('Jadikan Premium — ' + novel.title,
      '<p>Daftar bab gagal dimuat: ' + escHtml(err.message) + '</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="closePremiumLoadFail">Tutup</button></div>');
    $('#closePremiumLoadFail').addEventListener('click', closeModal);
    return;
  }
  const paid = chapters.filter((c) => (c.chapter_number || 0) >= 6);
  const priceRows = paid.map((c) =>
    '<div style="display:flex;gap:8px;align-items:center;padding:4px 0;border-bottom:1px solid var(--line)">' +
    '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Bab ' + (c.chapter_number != null ? c.chapter_number : '–') + ' — ' + escHtml(c.title || '(tanpa judul)') + '</span>' +
    '<input type="number" min="0" step="1" value="' + (c.coin_price == null ? 3 : Number(c.coin_price)) + '" data-premium-price="' + (c.chapter_number != null ? c.chapter_number : '') + '" style="width:64px"> koin</div>').join('');
  openModal('Jadikan Premium — ' + novel.title,
    '<form id="premiumNovelForm">' +
    '<p>Novel <strong>' + escHtml(novel.title) + '</strong> akan jadi <strong>Premium</strong> tanpa perlu penulis mengajukan kontrak.</p>' +
    '<p>Bab 1–5 tetap gratis. Atur harga tiap bab berbayar di bawah (0 = gratis).</p>' +
    '<div class="form-field"><label>Harga seragam semua bab berbayar (koin, bebas — tanpa batas)<input id="premiumFlatPrice" type="number" min="1" step="1" value="3" required></label>' +
    '<button type="button" class="btn btn-small" id="premiumApplyFlat">Samakan semua bab berbayar</button></div>' +
    (paid.length
      ? '<div style="max-height:260px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:4px 10px;margin-bottom:12px">' + priceRows + '</div>'
      : '<p class="muted">Novel ini belum punya bab berbayar (kurang dari 6 bab) — semua bab tetap gratis.</p>') +
    '<div class="form-field"><label><input name="grant_contract" type="checkbox" checked> Beri kontrak ke penulis novel ini</label><p class="muted">Penulis dapat lencana Penulis Kontrak dan bisa melihat halaman Penghasilan. Tanpa ini, royalti tetap tercatat tapi penulis tidak bisa melihatnya. Bila novel ini sudah punya kontrak, tidak dibuat lagi.</p></div>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelPremiumNovel">Batal</button>' +
    '<button type="submit" class="btn">Jadikan Premium</button></div></form>');
  $('#cancelPremiumNovel').addEventListener('click', closeModal);
  $('#premiumApplyFlat').addEventListener('click', () => {
    const v = Number(($('#premiumFlatPrice') || {}).value);
    if (!Number.isInteger(v) || v < 1) { toast('Harga seragam harus minimal 1 koin.', true); return; }
    document.querySelectorAll('[data-premium-price]').forEach((inp) => { inp.value = v; });
  });
  $('#premiumNovelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const price = Number(($('#premiumFlatPrice') || {}).value);
    if (!Number.isInteger(price) || price < 1) { toast('Harga seragam harus minimal 1 koin.', true); return; }
    const prices = [];
    let bad = false;
    document.querySelectorAll('[data-premium-price]').forEach((inp) => {
      const n = Number(inp.dataset.premiumPrice);
      const p = Number(inp.value);
      if (!Number.isInteger(p) || p < 0) bad = true;
      else prices.push({ chapter_number: n, coin_price: p });
    });
    if (bad) { toast('Harga tiap bab harus 0 koin atau lebih.', true); return; }
    try {
      const res = await api('/novels/' + novel.id + '/premium', { method: 'POST', body: { premium: true, price, prices, grant_contract: fd.get('grant_contract') === 'on' } });
      closeModal();
      toast('Novel "' + novel.title + '" kini Premium (harga ' + prices.length + ' bab diatur' + (res.contract === 'granted' ? ', kontrak diberikan' : res.contract === 'already' ? ', kontrak sudah ada' : res.contract === 'failed' ? ', TAPI kontrak GAGAL diberikan' : '') + ').');
      done();
    } catch (err) {
      toast('Gagal menjadikan Premium: ' + err.message, true);
    }
  });
}

/* Kembalikan novel Premium ke Gratis — harga bab + kontrak dibiarkan. */
function showNovelUnpremiumConfirm(novel, onDone) {
  const done = typeof onDone === 'function' ? onDone : () => renderNovelDetail(novel.id);
  openModal('Jadikan Gratis — ' + novel.title,
    '<form id="unpremiumNovelForm">' +
    '<p>Novel <strong>' + escHtml(novel.title) + '</strong> kembali <strong>Gratis</strong> — semua bab bisa dibaca tanpa koin.</p>' +
    '<p>Harga bab yang sudah diatur tetap tersimpan (dipakai lagi bila novel dijadikan Premium). Kontrak penulis, bila ada, tetap berlaku.</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelUnpremiumNovel">Batal</button>' +
    '<button type="submit" class="btn">Jadikan Gratis</button></div></form>');
  $('#cancelUnpremiumNovel').addEventListener('click', closeModal);
  $('#unpremiumNovelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/novels/' + novel.id + '/premium', { method: 'POST', body: { premium: false } });
      closeModal();
      toast('Novel "' + novel.title + '" kembali Gratis.');
      done();
    } catch (err) {
      toast('Gagal menjadikan Gratis: ' + err.message, true);
    }
  });
}

/* Modal isi bab lengkap (GET satu bab) — teks bisa di-scroll. */
async function showChapterContent(novel, chapter) {
  const label = 'Bab ' + (chapter.chapter_number != null ? chapter.chapter_number : '–') + ' — ' + (chapter.title || '');
  openModal(label, '<p class="muted">Memuat isi bab…</p>');
  try {
    const full = await api('/novels/' + novel.id + '/chapters/' + chapter.id);
    const c = full || chapter;
    const price = c.coin_price == null ? '–' : (Number(c.coin_price) === 0 ? 'Gratis' : fmtNum(Number(c.coin_price)) + ' koin');
    openModal('Bab ' + (c.chapter_number != null ? c.chapter_number : '–') + ' — ' + (c.title || ''),
      '<div style="max-height:60vh;overflow:auto;white-space:pre-wrap">' + escHtml(c.content || 'Isi bab kosong.') + '</div>' +
      '<p class="muted">Harga: ' + escHtml(price) + ' · Status: ' + escHtml(c.status || '–') + '</p>');
  } catch (err) {
    openModal(label, '<p>Isi bab gagal dimuat: ' + escHtml(err.message) + '</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="closeChapterContent">Tutup</button></div>');
    $('#closeChapterContent').addEventListener('click', closeModal);
  }
}

/* Konfirmasi tangguhkan satu bab — alasan WAJIB. */
function showChapterSuspendConfirm(novel, chapter) {
  const label = 'Bab ' + (chapter.chapter_number != null ? chapter.chapter_number : '–') + ' — ' + (chapter.title || '');
  openModal('Tangguhkan Bab — ' + label,
    '<form id="suspendChapterForm">' +
    '<p>Yakin ingin menangguhkan <strong>' + escHtml(label) + '</strong> dari novel <strong>' + escHtml(novel.title) + '</strong>?</p>' +
    '<p>Bab tidak tampil publik sampai dipulihkan, tapi isinya <strong>tidak terhapus</strong>. Novelnya tetap ada.</p>' +
    '<div class="form-field"><label>Alasan penangguhan<textarea name="reason" rows="3" required placeholder="cth. Melanggar Syarat Layanan: konten plagiat."></textarea></label></div>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelSuspendChapter">Batal</button>' +
    '<button type="submit" class="btn btn-danger">Tangguhkan Bab</button></div></form>');
  $('#cancelSuspendChapter').addEventListener('click', closeModal);
  $('#suspendChapterForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = String(new FormData(e.target).get('reason') || '').trim();
    if (!reason) { toast('Alasan penangguhan wajib diisi.', true); return; }
    try {
      await api('/novels/' + novel.id + '/chapters/' + chapter.id + '/suspend', { method: 'POST', body: { reason } });
      closeModal();
      toast(label + ' ditangguhkan.');
      renderNovelDetail(novel.id);
    } catch (err) {
      toast('Gagal menangguhkan bab: ' + err.message, true);
    }
  });
}

/* Konfirmasi pulihkan satu bab — tanpa alasan. */
function showChapterUnsuspendConfirm(novel, chapter) {
  const label = 'Bab ' + (chapter.chapter_number != null ? chapter.chapter_number : '–') + ' — ' + (chapter.title || '');
  openModal('Pulihkan Bab — ' + label,
    '<form id="unsuspendChapterForm">' +
    '<p>Yakin ingin memulihkan <strong>' + escHtml(label) + '</strong> dari novel <strong>' + escHtml(novel.title) + '</strong>?</p>' +
    '<p>Bab kembali tampil publik sebagai approved.</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelUnsuspendChapter">Batal</button>' +
    '<button type="submit" class="btn btn-success">Pulihkan Bab</button></div></form>');
  $('#cancelUnsuspendChapter').addEventListener('click', closeModal);
  $('#unsuspendChapterForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/novels/' + novel.id + '/chapters/' + chapter.id + '/unsuspend', { method: 'POST', body: {} });
      closeModal();
      toast(label + ' dipulihkan.');
      renderNovelDetail(novel.id);
    } catch (err) {
      toast('Gagal memulihkan bab: ' + err.message, true);
    }
  });
}

/* Konfirmasi hapus satu bab — WAJIB untuk aksi destruktif. Menegaskan
   HANYA bab itu yang terhapus; novelnya tetap ada. */
function showChapterDeleteConfirm(novel, chapter) {
  const label = 'Bab ' + (chapter.chapter_number != null ? chapter.chapter_number : '–') + ' — ' + (chapter.title || '');
  openModal('Hapus Bab — ' + label,
    '<form id="deleteChapterForm">' +
    '<p>Yakin ingin menghapus <strong>' + escHtml(label) + '</strong> dari novel <strong>' + escHtml(novel.title) + '</strong>?</p>' +
    '<p><strong>HANYA bab ini yang terhapus.</strong> Novelnya tetap ada beserta bab-bab lainnya. ' +
    'Tindakan ini tidak bisa dibatalkan.</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelDeleteChapter">Batal</button>' +
    '<button type="submit" class="btn btn-danger">Ya, Hapus Bab</button></div></form>');
  $('#cancelDeleteChapter').addEventListener('click', closeModal);
  $('#deleteChapterForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/novels/' + novel.id + '/chapters/' + chapter.id, { method: 'DELETE' });
      closeModal();
      toast(label + ' dihapus.');
      renderNovelDetail(novel.id);
    } catch (err) {
      toast('Gagal menghapus bab: ' + err.message, true);
    }
  });
}

/* Pengaman bila Edge gagal memperkaya novel_count/total_reads:
   hitung dari daftar novel (cocok author_id, fallback author_name
   vs display_name/username). Dipakai bila angka Edge 0/undefined. */
function authorNovelStats(author, novels) {
  const id = author.id;
  const names = [author.display_name, author.name, author.username].filter(Boolean);
  const mine = (novels || []).filter((n) =>
    (id != null && n.author_id != null && String(n.author_id) === String(id)) ||
    (n.author_id == null && names.some((nm) => nm && (n.author_name === nm || n.author === nm))));
  return {
    novels: mine.length,
    reads: mine.reduce((s, n) => s + (Number(n.read_count != null ? n.read_count : n.reads) || 0), 0),
  };
}

/* ---------- Penulis ---------- */
async function renderAuthors() {
  const app = $('#app');
  const loaded = await Promise.all([api('/authors'), api('/novels').catch(() => [])]);
  const authors = loaded[0] || [];
  const novels = loaded[1] || [];
  app.innerHTML = pageHead('Penulis', fmtNum(authors.length) + ' penulis terdaftar') +
    siteGuard() +
    '<div class="card"><div class="table-wrap"><table><thead><tr>' +
    '<th>Nama</th><th>Username</th><th class="num">Novel</th><th class="num">Total Dibaca</th><th>Label</th><th>VIP</th><th>Bergabung</th><th>Aksi</th>' +
    '</tr></thead><tbody>' + authors.map((a) => {
      /* Angka Edge diutamakan bila > 0; bila 0/undefined, pakai
         hitungan client-side dari daftar novel. */
      const stats = authorNovelStats(a, novels);
      const novelCount = a.novels > 0 ? a.novels : stats.novels;
      const totalReads = a.reads > 0 ? a.reads : stats.reads;
      return '<tr><td><span class="author-cell">' + avatarHtml(a, 32) + '<span class="author-name-id"><strong>' + escHtml(a.name) + '</strong>' +
      (shortId(a.id) ? '<small class="short-id">' + escHtml(shortIdLabel(a.id)) + '</small>' : '') + '</span></span>' +
      (a.is_banned ? ' <span class="badge badge-red">Diblokir</span>' : '') + '</td><td>@' + escHtml(a.username) + '</td>' +
      '<td class="num">' + novelCount + '</td><td class="num">' + fmtNum(totalReads) + '</td>' +
      '<td>' + statusBadge(a.label) + '</td>' +
      '<td>' + (a.vip_level
        ? '<span class="badge badge-amber">VIP ' + escHtml(a.vip_level) + '</span>' + (a.vip_frame ? '<br><small>' + escHtml(a.vip_frame) + '</small>' : '')
        : '<span class="muted">—</span>') + '</td>' +
      '<td>' + escHtml(a.joined) + '</td>' +
      '<td>' + (a.is_banned
        ? '<button class="btn btn-small btn-success" type="button" data-unblock-author="' + escHtml(a.id) + '" data-author-name="' + escHtml(a.name) + '" data-author-username="' + escHtml(a.username) + '">Buka Blokir</button> '
        : '<button class="btn btn-small btn-danger" type="button" data-block-author="' + escHtml(a.id) + '" data-author-name="' + escHtml(a.name) + '" data-author-username="' + escHtml(a.username) + '">Blokir</button> ') +
      '<button class="btn btn-small" type="button" data-vip-author="' + escHtml(a.id) + '" data-author-name="' + escHtml(a.name) + '" data-author-username="' + escHtml(a.username) + '" data-author-vip="' + escHtml(a.vip_level || '') + '" data-author-cover="' + escHtml(a.name_cover || '') + '">Beri VIP</button> ' +
      '<button class="btn btn-small" type="button" data-contract-author="' + escHtml(a.id) + '" data-author-name="' + escHtml(a.name) + '" data-author-username="' + escHtml(a.username) + '">Beri Kontrak</button> ' +
      '<button class="btn btn-small btn-danger" type="button" data-del-author="' + escHtml(a.id) + '" data-author-name="' + escHtml(a.name) + '" data-author-username="' + escHtml(a.username) + '">Hapus</button></td></tr>';
    }).join('') +
    '</tbody></table></div></div>' +
    notice('Label: <strong>Penulis Nara</strong> = penulis kontrak Nara Novel, ' +
    '<strong>Penulis Lepas</strong> = menulis tanpa kontrak, <strong>Pembaca</strong> = akun pembaca biasa. ' +
    'Kolom VIP menampilkan level efektif (override admin atau hitungan top-up). ' +
    '<strong>Beri VIP</strong> dipakai admin untuk penulis yang banyak berkontribusi — ' +
    'sampul nama + bingkai avatar penulis mengikuti level yang diberikan. ' +
    'Lihat semua sampul di halaman <strong>Sampul Nama</strong>.', 'penulis-label');

  $$('[data-del-author]').forEach((b) => b.addEventListener('click', () => showAuthorDeleteConfirm(b)));
  $$('[data-block-author]').forEach((b) => b.addEventListener('click', () => showAuthorBlockConfirm(b)));
  $$('[data-unblock-author]').forEach((b) => b.addEventListener('click', () => showAuthorUnblockConfirm(b)));
  $$('[data-vip-author]').forEach((b) => b.addEventListener('click', () => showAuthorVipModal(b)));
  $$('[data-contract-author]').forEach((b) => b.addEventListener('click', () => showGrantContractModal({ id: b.dataset.contractAuthor, name: b.dataset.authorName, username: b.dataset.authorUsername })));
}

/* Konfirmasi hapus penulis — WAJIB untuk aksi destruktif. Novel
   mereka TETAP ADA (penulis jadi kosong); yang ikut terhapus hanya
   data milik penulis itu. Untuk blokir (tanpa hapus), pakai
   showAuthorBlockConfirm di bawah — kolom authors.is_banned. */
function showAuthorDeleteConfirm(btn) {
  const id = btn.dataset.delAuthor;
  const name = btn.dataset.authorName || '';
  const username = btn.dataset.authorUsername || '';
  const label = name + (username ? ' (@' + username + ')' : '');
  openModal('Hapus Penulis — ' + (name || username || id),
    '<form id="deleteAuthorForm">' +
    '<p>Yakin ingin menghapus penulis <strong>' + escHtml(label) + '</strong>?</p>' +
    '<p>Novel mereka <strong>tetap ada</strong> (penulisnya jadi kosong). Yang ikut terhapus: ' +
    'dompet + seluruh riwayat koin, klaim misi, pengajuan kontrak, progres baca, ' +
    'dan pesan chat penulis ini. Tindakan ini tidak bisa dibatalkan.</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelDeleteAuthor">Batal</button>' +
    '<button type="submit" class="btn btn-danger">Ya, Hapus Penulis</button></div></form>');
  $('#cancelDeleteAuthor').addEventListener('click', closeModal);
  $('#deleteAuthorForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/authors/' + id, { method: 'DELETE' });
      closeModal();
      toast('Penulis "' + (name || username || id) + '" dihapus.');
      renderAuthors();
    } catch (err) {
      toast('Gagal menghapus penulis: ' + err.message, true);
    }
  });
}

/* Konfirmasi blokir penulis — alasan WAJIB. Penulis yang diblokir
   tetap ada (novelnya tetap ada); statusnya is_banned = true. */
function showAuthorBlockConfirm(btn) {
  const id = btn.dataset.blockAuthor;
  const name = btn.dataset.authorName || '';
  const username = btn.dataset.authorUsername || '';
  const label = name + (username ? ' (@' + username + ')' : '');
  openModal('Blokir Penulis — ' + (name || username || id),
    '<form id="blockAuthorForm">' +
    '<p>Yakin ingin memblokir penulis <strong>' + escHtml(label) + '</strong>?</p>' +
    '<div class="form-field"><label>Alasan blokir<textarea name="reason" rows="3" required placeholder="cth. Melanggar Syarat Layanan: spam di chat."></textarea></label></div>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelBlockAuthor">Batal</button>' +
    '<button type="submit" class="btn btn-danger">Blokir Penulis</button></div></form>');
  $('#cancelBlockAuthor').addEventListener('click', closeModal);
  $('#blockAuthorForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = String(new FormData(e.target).get('reason') || '').trim();
    if (!reason) { toast('Alasan blokir wajib diisi.', true); return; }
    try {
      await api('/authors/' + id + '/block', { method: 'POST', body: { reason } });
      closeModal();
      toast('Penulis "' + (name || username || id) + '" diblokir.');
      renderAuthors();
    } catch (err) {
      toast('Gagal memblokir penulis: ' + err.message, true);
    }
  });
}

/* Konfirmasi buka blokir penulis — tanpa alasan. */
function showAuthorUnblockConfirm(btn) {
  const id = btn.dataset.unblockAuthor;
  const name = btn.dataset.authorName || '';
  const username = btn.dataset.authorUsername || '';
  const label = name + (username ? ' (@' + username + ')' : '');
  openModal('Buka Blokir Penulis — ' + (name || username || id),
    '<form id="unblockAuthorForm">' +
    '<p>Yakin ingin membuka blokir penulis <strong>' + escHtml(label) + '</strong>?</p>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelUnblockAuthor">Batal</button>' +
    '<button type="submit" class="btn btn-success">Buka Blokir</button></div></form>');
  $('#cancelUnblockAuthor').addEventListener('click', closeModal);
  $('#unblockAuthorForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/authors/' + id + '/unblock', { method: 'POST', body: {} });
      closeModal();
      toast('Blokir penulis "' + (name || username || id) + '" dibuka.');
      renderAuthors();
    } catch (err) {
      toast('Gagal membuka blokir penulis: ' + err.message, true);
    }
  });
}

/* Beri/cabut VIP manual ke penulis pilihan — keputusan admin (mis.
   penulis yang banyak berkontribusi). Level 1-10 memberi vip_override
   + avatar_border = level (sampul nama + bingkai avatar mengikuti
   level ini); level 0 menghapus VIP manual — VIP kembali dihitung
   otomatis dari total top-up penulis. */
function showAuthorVipModal(btn) {
  const id = btn.dataset.vipAuthor;
  const name = btn.dataset.authorName || '';
  const username = btn.dataset.authorUsername || '';
  const current = parseInt(btn.dataset.authorVip || '0', 10) || 0;
  const manualCover = btn.dataset.authorCover || '';
  const label = name + (username ? ' (@' + username + ')' : '');
  const options = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((lv) =>
    '<option value="' + lv + '"' + (lv === current ? ' selected' : '') + '>VIP ' + lv + '</option>').join('');
  openModal('Beri VIP — ' + (name || username || id),
    '<form id="vipAuthorForm">' +
    '<p>Beri VIP ke <strong>' + escHtml(label) + '</strong>. Sampul nama + bingkai avatar penulis ' +
    'akan mengikuti level yang dipilih (lihat halaman <strong>Sampul Nama</strong>).</p>' +
    '<p class="muted">VIP saat ini: ' + (current ? '<strong>VIP ' + current + '</strong>' : 'belum VIP') + '.' +
    (manualCover ? ' Sampul manual: <strong>' + escHtml(coverLabel(manualCover)) + '</strong>.' : '') + '</p>' +
    '<div class="form-field"><label>Level VIP<select name="level">' + options + '</select></label></div>' +
    '<div class="form-field"><label>Catatan (opsional)<input name="reason" type="text" placeholder="cth. Penulis aktif, 20 novel, 1 jt dibaca"></label></div>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelVipAuthor">Batal</button>' +
    (current ? '<button type="button" class="btn btn-danger" id="revokeVipAuthor">Hapus VIP</button>' : '') +
    (manualCover ? '<button type="button" class="btn btn-ghost" id="revokeCoverAuthor">Hapus Sampul Manual</button>' : '') +
    '<button type="submit" class="btn btn-p">Beri VIP</button></div></form>');
  $('#cancelVipAuthor').addEventListener('click', closeModal);
  const revokeCoverBtn = $('#revokeCoverAuthor');
  if (revokeCoverBtn) {
    revokeCoverBtn.addEventListener('click', async () => {
      try {
        await api('/authors/' + id + '/name-cover', { method: 'POST', body: { cover: null } });
        closeModal();
        toast('Sampul manual penulis "' + (name || username || id) + '" dicabut (sampul kembali mengikuti VIP/status otomatis).');
        renderAuthors();
      } catch (err) {
        toast('Gagal mencabut sampul: ' + err.message, true);
      }
    });
  }
  const revokeBtn = $('#revokeVipAuthor');
  if (revokeBtn) {
    revokeBtn.addEventListener('click', async () => {
      try {
        await api('/authors/' + id + '/vip', { method: 'POST', body: { level: 0 } });
        closeModal();
        toast('VIP penulis "' + (name || username || id) + '" dihapus (kembali ke hitungan top-up).');
        renderAuthors();
      } catch (err) {
        toast('Gagal menghapus VIP: ' + err.message, true);
      }
    });
  }
  $('#vipAuthorForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const level = parseInt(String(fd.get('level') || '0'), 10) || 0;
    const reason = String(fd.get('reason') || '').trim();
    if (level < 1 || level > 10) { toast('Pilih level VIP 1-10.', true); return; }
    try {
      await api('/authors/' + id + '/vip', { method: 'POST', body: { level, reason } });
      closeModal();
      toast('Penulis "' + (name || username || id) + '" diberi VIP ' + level + '.');
      renderAuthors();
    } catch (err) {
      toast('Gagal memberi VIP: ' + err.message, true);
    }
  });
}

/* Beri Kontrak langsung (UJI COBA) — admin memberi kontrak ke
   penulis mana pun tanpa pengajuan dan tanpa syarat situs
   (1.000 pembaca / 5.000 kata), supaya semua fitur (lencana Penulis
   Kontrak, halaman Penghasilan, royalti) bisa diuji. Kontrak di
   sistem ini terikat ke satu novel, jadi admin memilih satu novel
   milik penulis itu; penulis tanpa novel tidak bisa dikontrak.
   preselectedNovelId: novel yang sudah dipilih (dari halaman detail
   novel). Untuk membatalkan kontrak yang diberikan, tolak lewat
   halaman Tinjau Kontrak. */
async function showGrantContractModal(author, preselectedNovelId) {
  const label = (author.name || '') + (author.username ? ' (@' + author.username + ')' : '');
  openModal('Beri Kontrak — ' + (author.name || author.username || author.id),
    '<p class="muted">Memuat novel penulis…</p>');
  let novels = [];
  try {
    const rows = await api('/novels');
    novels = (Array.isArray(rows) ? rows : []).filter((n) => n.author_id === author.id);
  } catch (err) {
    openModal('Beri Kontrak — ' + (author.name || author.username || author.id),
      '<p>Daftar novel gagal dimuat: ' + escHtml(err.message) + '</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="closeGrantContractFail">Tutup</button></div>');
    $('#closeGrantContractFail').addEventListener('click', closeModal);
    return;
  }
  if (!novels.length) {
    openModal('Beri Kontrak — ' + (author.name || author.username || author.id),
      '<p>Penulis ini <strong>belum punya novel</strong>. Kontrak di sistem ini terikat ke satu novel, jadi kontrak hanya bisa diberikan ke penulis yang sudah punya novel.</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="closeGrantContractEmpty">Tutup</button></div>');
    $('#closeGrantContractEmpty').addEventListener('click', closeModal);
    return;
  }
  openModal('Beri Kontrak — ' + (author.name || author.username || author.id),
    '<form id="grantContractForm">' +
    '<p>Beri kontrak langsung ke <strong>' + escHtml(label) + '</strong> tanpa pengajuan dan tanpa syarat 1.000 pembaca / 5.000 kata — <strong>khusus uji coba</strong> semua fitur (lencana Penulis Kontrak, halaman Penghasilan, royalti).</p>' +
    '<div class="form-field"><label>Novel yang dikontrak<select name="novel_id" required>' +
    novels.map((n) => '<option value="' + escHtml(n.id) + '"' + (preselectedNovelId === n.id ? ' selected' : '') + '>' + escHtml(n.title || '(tanpa judul)') + ' — ' + fmtNum(n.reads || 0) + ' dibaca</option>').join('') +
    '</select></label></div>' +
    '<div class="form-field"><label>Catatan (opsional)<input name="note" type="text" placeholder="cth. Kontrak uji coba"></label></div>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelGrantContract">Batal</button>' +
    '<button type="submit" class="btn">Beri Kontrak</button></div></form>');
  $('#cancelGrantContract').addEventListener('click', closeModal);
  $('#grantContractForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const novelId = String(fd.get('novel_id') || '');
    const note = String(fd.get('note') || '').trim();
    const novel = novels.find((n) => n.id === novelId);
    try {
      const res = await api('/authors/' + author.id + '/contract', { method: 'POST', body: { novel_id: novelId, note: note || undefined } });
      closeModal();
      if (res.contract === 'already') {
        toast('Penulis ini SUDAH punya kontrak untuk novel "' + (novel ? novel.title : novelId) + '" — tidak dibuat lagi.');
      } else {
        toast('Kontrak diberikan ke "' + (author.name || author.username || author.id) + '" untuk novel "' + (novel ? novel.title : novelId) + '".');
      }
      if (typeof renderAuthors === 'function') renderAuthors();
    } catch (err) {
      toast('Gagal memberi kontrak: ' + err.message, true);
    }
  });
}

/* ---------- Sampul Nama ---------- */
/* Daftar sampul nama (tanpa teks — nama ditaruh situs di atas gambar).
   File ada di assets/name-covers/ repo CMS ini. 'ready' = gambar sudah
   ada; yang belum dibuat tampil sebagai kartu "segera dibuat" supaya
   admin tahu set lengkapnya. */
const NAME_COVERS = [
  { key: 'vip-1', label: 'VIP 1', file: 'assets/name-covers/vip-1.webp', ready: true, desc: 'Biru gelap, garis tipis, glow redup.' },
  { key: 'vip-2', label: 'VIP 2', file: 'assets/name-covers/vip-2.webp', ready: true, desc: 'Biru terang, gelombang sangat halus.' },
  { key: 'vip-3', label: 'VIP 3', file: 'assets/name-covers/vip-3.webp', ready: true, desc: 'Teal, gelombang halus, glow ringan.' },
  { key: 'vip-4', label: 'VIP 4', file: 'assets/name-covers/vip-4.webp', ready: true, desc: 'Hijau emerald, gelombang ringan.' },
  { key: 'vip-5', label: 'VIP 5', file: 'assets/name-covers/vip-5.webp', ready: true, desc: 'Ungu, gelombang sedang, cahaya jelas.' },
  { key: 'vip-6', label: 'VIP 6', file: 'assets/name-covers/vip-6.webp', ready: true, desc: 'Magenta, gelombang sedang + sedikit sinar.' },
  { key: 'vip-7', label: 'VIP 7', file: 'assets/name-covers/vip-7.webp', ready: true, desc: 'Merah crimson, gelombang kuat, sinar.' },
  { key: 'vip-8', label: 'VIP 8', file: 'assets/name-covers/vip-8.webp', ready: true, desc: 'Oranye, gelombang kuat + partikel.' },
  { key: 'vip-9', label: 'VIP 9', file: 'assets/name-covers/vip-9.webp', ready: true, desc: 'Emas-putih, gelombang besar, sangat terang.' },
  { key: 'vip-10', label: 'VIP 10', file: 'assets/name-covers/vip-10.webp', ready: true, desc: 'Ungu + emas, dua lapis cahaya, paling megah.' },
  { key: 'penulis-biasa', label: 'Penulis Biasa', file: 'assets/name-covers/penulis-biasa.webp', ready: true, desc: 'Kotak biasa, warna ungu saja — tanpa cahaya.' },
  { key: 'penulis-kontrak', label: 'Penulis Kontrak', file: 'assets/name-covers/penulis-kontrak.webp', ready: true, desc: 'Kotak biasa, warna emas saja — tanpa cahaya.' },
];

/* Label sampul dari kuncinya (vip-5 -> 'VIP 5', dst.) — dipakai
   log aktivitas + modal pemberian. */
function coverLabel(key) {
  const c = NAME_COVERS.find((x) => x.key === key);
  return c ? c.label : (key || '');
}

function renderNameCovers() {
  const app = $('#app');
  const cards = NAME_COVERS.map((c) => {
    if (!c.ready) {
      return '<div class="cover-card cover-soon"><div class="cover-preview cover-empty"><span>Segera dibuat</span></div>' +
        '<div class="cover-meta"><strong>' + escHtml(c.label) + '</strong><small>' + escHtml(c.desc) + '</small></div></div>';
    }
    return '<div class="cover-card cover-clickable" role="button" tabindex="0" data-give-cover="' + escHtml(c.key) + '" title="Klik untuk memberikan sampul ini ke penulis"><div class="cover-preview" style="background-image:url(\'' + escHtml(c.file) + '\')">' +
      '<span class="cover-name">Nama Penulis</span></div>' +
      '<div class="cover-meta"><strong>' + escHtml(c.label) + '</strong><small>' + escHtml(c.desc) + '</small>' +
      '<small class="muted">' + escHtml(c.file) + '</small>' +
      '<button type="button" class="btn btn-small cover-give-btn" data-give-cover="' + escHtml(c.key) + '">Beri Sampul</button></div></div>';
  }).join('');
  app.innerHTML = pageHead('Sampul Nama', NAME_COVERS.filter((c) => c.ready).length + ' dari ' + NAME_COVERS.length + ' sampul siap') +
    siteGuard() +
    notice('Sampul nama = latar di belakang teks nama (tanpa teks di gambarnya — nama ditaruh situs di atas gambar). ' +
    'Tiap level VIP beda warna + gelombang + cahayanya; makin tinggi makin megah. ' +
    'Penulis biasa &amp; kontrak pakai kotak biasa, warna saja. ' +
    '<strong>Klik sampul untuk memberikannya</strong> ke penulis pilihan — sampul langsung terpasang di nama akun penulis di website Nara Novel. ' +
    'Sampul VIP sekaligus memberi status VIP (sampul + bingkai avatar); sampul Penulis Kontrak hanya visual, tidak mengubah kontrak.', 'sampul-info') +
    '<div class="cover-grid">' + cards + '</div>';
  /* Klik kartu (atau tombolnya) -> modal pemberian sampul. */
  app.querySelectorAll('.cover-clickable').forEach((el) => {
    const open = () => showGiveCoverModal(el.getAttribute('data-give-cover'));
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  });
}

/* ---------- Beri Sampul (klik sampul -> pilih penulis) ---------- */
async function showGiveCoverModal(coverKey) {
  const cover = NAME_COVERS.find((c) => c.key === coverKey);
  if (!cover) return;
  const isVip = coverKey.indexOf('vip-') === 0;
  const level = isVip ? parseInt(coverKey.slice(4), 10) : (coverKey === 'penulis-biasa' ? 0 : null);
  let authors = [];
  try { authors = await api('/authors'); } catch (e) { authors = []; }
  const effect = isVip
    ? 'Penulis ini akan diberi <strong>VIP ' + level + '</strong> (sampul nama + bingkai avatar VIP ' + level + ') dan sampul ini langsung terpasang di nama akunnya di Nara Novel.'
    : coverKey === 'penulis-biasa'
      ? 'Sampul Penulis Biasa akan dipasang di nama akun penulis ini dan VIP manualnya dihapus (kembali ke hitungan top-up).'
      : 'Sampul Penulis Kontrak akan dipasang di nama akun penulis ini. Hanya visual — status kontrak penulis TIDAK berubah (kontrak tetap lewat Tinjau Kontrak).';
  openModal('Beri Sampul — ' + cover.label,
    '<div class="cover-preview" style="background-image:url(\'' + escHtml(cover.file) + '\');margin-bottom:10px"><span class="cover-name">Nama Penulis</span></div>' +
    '<p>' + effect + '</p>' +
    '<div class="form-field"><label>Cari penulis<input type="search" id="giveCoverSearch" placeholder="Cari nama, @username, atau email..." aria-label="Cari penulis"></label></div>' +
    '<div class="form-field"><label>Penerima</label><div id="giveCoverSelected"></div><div id="giveCoverResults" class="grant-results" role="listbox" aria-label="Hasil pencarian penulis"></div></div>' +
    '<div class="form-field"><label>Catatan (opsional)<input id="giveCoverReason" type="text" placeholder="cth. Penulis aktif, 20 novel"></label></div>' +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelGiveCover">Batal</button>' +
    '<button type="button" class="btn btn-p" id="confirmGiveCover">Berikan Sampul</button></div>');
  $('#cancelGiveCover').addEventListener('click', closeModal);
  let selectedCoverAuthorId = null;
  const drawCoverResults = () => {
    const q = String($('#giveCoverSearch').value || '').toLowerCase();
    const list = (Array.isArray(authors) ? authors : []).filter((a) => {
      if (!q) return true;
      const hay = [a.display_name, a.name, a.username, a.email, a.id].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
    const box = $('#giveCoverResults');
    box.innerHTML = list.length ? list.slice(0, 100).map((a) => {
      const sel = String(a.id) === String(selectedCoverAuthorId);
      return '<button type="button" class="grant-result' + (sel ? ' selected' : '') + '" data-author-id="' + escHtml(a.id) + '" role="option" aria-selected="' + sel + '">' +
        avatarHtml(a, 40) +
        '<span class="grant-result-meta"><strong>' + escHtml(a.name || '-') +
        (a.is_banned ? ' <span class="badge badge-red">Diblokir</span>' : '') + '</strong>' +
        '<small>' + (a.username ? '@' + escHtml(a.username) : '') + (a.email ? ' · ' + escHtml(a.email) : '') + '</small>' +
        (shortId(a.id) ? '<small class="short-id">' + escHtml(shortIdLabel(a.id)) + '</small>' : '') +
        (a.vip_level ? '<small>VIP ' + escHtml(a.vip_level) + '</small>' : '') +
        (a.name_cover ? '<small>Sampul saat ini: ' + escHtml(coverLabel(a.name_cover)) + '</small>' : '') +
        '</span></button>';
    }).join('') : '<p class="empty">Tidak ada penulis yang cocok.</p>';
    const selBox = $('#giveCoverSelected');
    const selAuthor = (Array.isArray(authors) ? authors : []).find((a) => String(a.id) === String(selectedCoverAuthorId));
    selBox.innerHTML = selAuthor
      ? '<div class="grant-selected">' + avatarHtml(selAuthor, 40) +
        '<span class="grant-result-meta"><strong>Penerima: ' + escHtml(selAuthor.name || '-') + '</strong>' +
        '<small>' + (selAuthor.username ? '@' + escHtml(selAuthor.username) : '') + (selAuthor.email ? ' · ' + escHtml(selAuthor.email) : '') + '</small>' +
        (shortId(selAuthor.id) ? '<small class="short-id">' + escHtml(shortIdLabel(selAuthor.id)) + '</small>' : '') + '</span></div>'
      : '<p class="muted">Belum ada penerima dipilih — ketik nama lalu klik salah satu hasil.</p>';
  };
  $('#giveCoverResults').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-author-id]');
    if (!btn) return;
    selectedCoverAuthorId = btn.getAttribute('data-author-id');
    drawCoverResults();
  });
  $('#giveCoverSearch').addEventListener('input', drawCoverResults);
  drawCoverResults();
  $('#confirmGiveCover').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (!selectedCoverAuthorId) { toast('Pilih penerima dulu.', true); return; }
    const reason = String($('#giveCoverReason').value || '').trim();
    const target = (Array.isArray(authors) ? authors : []).find((a) => String(a.id) === String(selectedCoverAuthorId));
    btn.disabled = true;
    btn.textContent = 'Mengirim...';
    try {
      await api('/authors/' + selectedCoverAuthorId + '/name-cover', {
        method: 'POST',
        body: { cover: coverKey, level: level, reason: reason },
      });
      closeModal();
      toast('Sampul ' + cover.label + ' diberikan ke ' + (target ? (target.name || target.username || '') : '') + ' — langsung terpasang di nama akunnya di Nara Novel.');
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Berikan Sampul';
      toast('Gagal memberi sampul: ' + err.message, true);
    }
  });
}

/* ---------- Tinjau Kontrak ---------- */
/* ---------- Penulis Kontrak (HALAMAN TERPISAH dari Penulis) ----------
   Supaya admin mudah mencari penulis yang dikontrak + melihat berapa
   koin yang sudah mereka hasilkan — tanpa mengaduk halaman Penulis.
   Data dari Edge GET /sites/:slug/contracted-authors (sudah diurutkan
   penghasilan terbesar dulu). Royalti = author_share koin (70% dari
   koin yang dibelanjakan pembaca untuk buka bab). */
function contractedAuthorCard(a) {
  const name = a.display_name || a.username || '-';
  const vip = vipEffectiveLevel(a);
  const koin = Number(a.total_royalty_koin) || 0;
  const contracts = Array.isArray(a.contracts) ? a.contracts : [];
  const searchText = [name, a.username, a.email, shortId(a.author_id)]
    .concat(contracts.map((c) => c.novel_title || '')).join(' ');
  /* Baris identitas: email HANYA ditampilkan bila ada — penulis bot
     tidak punya email di tabel, dan menampilkan "-" di tengah baris
     terlihat seperti kolom kosong yang rusak. */
  const identParts = ['@' + escHtml(a.username || '-')];
  if (a.email) identParts.push(escHtml(a.email));
  identParts.push(escHtml(shortIdLabel(a.author_id)));
  return '<div class="card" data-contracted-row data-search="' + escHtml(searchText) + '">' +
    '<div class="list-row" style="display:flex;gap:12px;align-items:flex-start">' +
    avatarHtml(a, 48) +
    '<div style="flex:1;min-width:0">' +
    '<div style="font-weight:600;font-size:16px">' + escHtml(name) + ' ' + statusBadge('Penulis Nara') + (vip > 0 ? ' <span class="badge badge-blue">VIP ' + vip + '</span>' : '') + (a.is_banned ? ' ' + statusBadge('Diblokir') : '') + '</div>' +
    '<div class="muted" style="font-size:13px">' + identParts.join(' · ') + '</div>' +
    '<div style="margin-top:8px">' + contracts.map((c) =>
      '<div style="font-size:13px">📖 <strong>' + escHtml(c.novel_title || '-') + '</strong> · dikontrak ' + escHtml(String(c.contracted_at || '').slice(0, 10) || '-') + ' · ' + fmtNum(c.novel_reads || 0) + ' dibaca' + (c.review_note ? ' · <span class="muted">' + escHtml(c.review_note) + '</span>' : '') + '</div>'
    ).join('') + '</div>' +
    '</div>' +
    '<div style="text-align:right;min-width:150px">' +
    '<div style="font-size:22px;font-weight:700;color:#059669">' + fmtNum(koin) + ' koin</div>' +
    '<div class="muted" style="font-size:13px">' + fmtRp(Math.round(koin * 100)) + '</div>' +
    '<div class="muted" style="font-size:13px;margin-top:4px">' + fmtNum(a.royalty_count || 0) + ' bab dibuka berbayar · ' + fmtNum(a.total_reads || 0) + ' total dibaca</div>' +
    (a.last_royalty_at ? '<div class="muted" style="font-size:12px">Royalti terakhir ' + escHtml(String(a.last_royalty_at).slice(0, 10)) + '</div>' : '') +
    '</div></div></div>';
}
async function renderContractedAuthors() {
  const app = $('#app');
  let list = [];
  try {
    list = await api('/contracted-authors');
  } catch (e) {
    app.innerHTML = pageHead('Penulis Kontrak', 'Gagal memuat') + siteGuard() +
      '<div class="card"><p class="empty">Gagal memuat penulis kontrak: ' + escHtml(e.message) + '</p></div>';
    return;
  }
  const totalKoin = list.reduce((s, a) => s + (Number(a.total_royalty_koin) || 0), 0);
  const totalUnlock = list.reduce((s, a) => s + (Number(a.royalty_count) || 0), 0);
  app.innerHTML = pageHead('Penulis Kontrak', list.length + ' penulis dikontrak · ' + fmtNum(totalKoin) + ' koin royalti (' + fmtRp(Math.round(totalKoin * 100)) + ') · ' + fmtNum(totalUnlock) + ' bab dibuka') + siteGuard() +
    '<div class="card"><p class="muted">Halaman ini KHUSUS penulis yang sudah dikontrak — terpisah dari halaman Penulis supaya mudah dicari. Diurutkan dari penghasilan royalti terbesar. Royalti = 70% dari koin yang dibelanjakan pembaca untuk membuka bab (1 koin = Rp100). Penulis yang kontraknya dicabut hilang dari daftar ini.</p>' +
    '<div class="form-field"><label>Cari penulis / novel<input id="contractedSearch" type="search" placeholder="cth. Sari Wulandari atau Jendela"></label></div></div>' +
    (list.length
      ? '<div id="contractedList">' + list.map(contractedAuthorCard).join('') + '</div>'
      : '<div class="card"><p class="empty">Belum ada penulis kontrak. Beri kontrak lewat halaman Penulis → "Beri Kontrak" atau detail novel → "Jadikan Premium".</p></div>');
  const q = $('#contractedSearch');
  if (q) q.addEventListener('input', () => {
    const needle = q.value.trim().toLowerCase();
    $$('#contractedList [data-contracted-row]').forEach((row) => {
      row.style.display = !needle || (row.dataset.search || '').toLowerCase().includes(needle) ? '' : 'none';
    });
  });
  refreshBadges();
}

async function renderContracts() {
  const app = $('#app');
  const contracts = await api('/contracts');
  const pending = contracts.filter((c) => c.status === 'pending');
  const done = contracts.filter((c) => c.status !== 'pending');
  app.innerHTML = pageHead('Tinjau Kontrak', pending.length + ' pengajuan menunggu keputusan') +
    siteGuard() +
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
      statusBadge(c.status) +
      (c.status === 'disetujui' ? ' <div class="list-actions"><button class="btn btn-small btn-danger" type="button" data-revoke="' + c.id + '">Cabut Kontrak</button></div>' : '') + '</li>').join('') + '</ul></div>' : '');

  $$('[data-approve]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api('/contracts/' + b.dataset.approve + '/approve', { method: 'POST' });
      toast('Kontrak disetujui.');
      renderContracts();
    } catch (e) {
      toast('Gagal menyetujui kontrak: ' + e.message, true);
    }
  }));
  $$('[data-reject]').forEach((b) => b.addEventListener('click', () => {
    const c = contracts.find((x) => x.id === b.dataset.reject);
    openModal('Tolak Kontrak — ' + (c ? c.novel : ''),
      '<form id="rejectForm"><div class="form-field"><label>Alasan penolakan<textarea name="review_note" rows="3" required placeholder="cth. Retensi pembaca di bawah standar kontrak."></textarea></label></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelReject">Batal</button>' +
      '<button type="submit" class="btn btn-danger">Tolak Kontrak</button></div></form>');
    $('#cancelReject').addEventListener('click', closeModal);
    $('#rejectForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/contracts/' + b.dataset.reject + '/reject', { method: 'POST', body: { review_note: new FormData(e.target).get('review_note') } });
        closeModal();
        toast('Kontrak ditolak.');
        renderContracts();
      } catch (err) {
        toast('Gagal menolak kontrak: ' + err.message, true);
      }
    });
  }));
  /* Cabut kontrak yang SUDAH disetujui (mis. kontrak uji coba selesai
     atau pemberian yang keliru) — memakai rute tolak yang sama; alasan
     boleh kosong. */
  $$('[data-revoke]').forEach((b) => b.addEventListener('click', () => {
    const c = contracts.find((x) => x.id === b.dataset.revoke);
    openModal('Cabut Kontrak — ' + (c ? c.novel : ''),
      '<form id="revokeForm"><p>Kontrak <strong>' + escHtml(c ? c.novel : '') + '</strong> (' + escHtml(c ? c.author : '') + ') akan dicabut: status jadi <strong>ditolak</strong>, lencana Penulis Kontrak penulis hilang, dan novel bisa diajukan kontrak lagi.</p>' +
      '<div class="form-field"><label>Alasan pencabutan (opsional)<textarea name="review_note" rows="3" placeholder="cth. Kontrak uji coba selesai."></textarea></label></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelRevoke">Batal</button>' +
      '<button type="submit" class="btn btn-danger">Cabut Kontrak</button></div></form>');
    $('#cancelRevoke').addEventListener('click', closeModal);
    $('#revokeForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const note = String(new FormData(e.target).get('review_note') || '').trim();
      try {
        await api('/contracts/' + b.dataset.revoke + '/reject', { method: 'POST', body: { review_note: note || undefined } });
        closeModal();
        toast('Kontrak dicabut.');
        renderContracts();
      } catch (err) {
        toast('Gagal mencabut kontrak: ' + err.message, true);
      }
    });
  }));
  refreshBadges();
}

/* ---------- Chat Global ---------- */
async function renderChat() {
  const app = $('#app');
  /* Pesan yang sudah dihapus (deleted === true) jangan ditampilkan. */
  const messages = (await api('/chat')).filter((m) => m.deleted !== true);
  app.innerHTML = pageHead('Chat Global', 'Moderasi pesan chat global ' + getActiveSite().name) +
    siteGuard() +
    '<div class="card"><ul class="list">' + (messages.length ? messages.map((m) => {
      /* Bisukan menarget PENGGUNA (author_id), bukan id pesan. */
      const muteId = m.author_id || m.user_id || '';
      return '<li><div class="list-body"><div class="list-title">@' + escHtml(m.user) +
      (m.muted ? ' <span class="badge badge-red">Dibisukan' + (m.muteUntil ? ' · ' + escHtml(m.muteUntil) : '') + '</span>' : '') + '</div>' +
      '<div>' + escHtml(m.text) + '</div>' +
      '<div class="list-meta">' + escHtml(m.time) + '</div></div>' +
      '<div class="list-actions">' +
      '<button class="btn btn-small btn-ghost" type="button" data-mute="' + escHtml(muteId) + '" data-user="' + escHtml(m.user) + '"' + ((m.muted || !muteId) ? ' disabled' : '') + '>Bisukan</button>' +
      '<button class="btn btn-small btn-danger" type="button" data-del-msg="' + m.id + '">Hapus</button>' +
      '</div></li>';
    }).join('') : '<p class="empty">Belum ada pesan.</p>') + '</ul></div>';

  $$('[data-del-msg]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api('/chat/' + b.dataset.delMsg + '/delete', { method: 'POST' });
      toast('Pesan dihapus.');
      renderChat();
    } catch (e) {
      toast('Gagal menghapus pesan: ' + e.message, true);
    }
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
      try {
        await api('/chat/' + b.dataset.mute + '/mute', { method: 'POST', body: { duration: new FormData(e.target).get('duration') } });
        closeModal();
        toast('@' + b.dataset.user + ' dibisukan.');
        renderChat();
      } catch (err) {
        toast('Gagal membisukan: ' + err.message, true);
      }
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
    siteGuard() +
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
    try {
      await api('/reports/' + b.dataset.resolve + '/resolve', { method: 'POST' });
      toast('Laporan diselesaikan.');
      renderReports();
    } catch (e) {
      toast('Gagal menyelesaikan laporan: ' + e.message, true);
    }
  }));
  $$('[data-reject-report]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api('/reports/' + b.dataset.rejectReport + '/reject', { method: 'POST' });
      toast('Laporan ditolak.');
      renderReports();
    } catch (e) {
      toast('Gagal menolak laporan: ' + e.message, true);
    }
  }));
  refreshBadges();
}

/* Jumlahkan amount secara numerik. Amount nyata adalah angka polos
   (mis. 1500) — JANGAN mensyaratkan string "Rp". String "Rp 1.500"
   atau "5 koin" juga tetap terurai ke angkanya. */
function parseRpAmount(s) {
  if (s == null || s === '') return 0;
  if (typeof s === 'number') return isNaN(s) ? 0 : s;
  const n = Number(String(s).replace(/[^0-9-]/g, ''));
  return isNaN(n) ? 0 : n;
}

/* Hasil pemberian koin terakhir — ditampilkan lagi di bawah form
   setelah renderCoins() di-render ulang pasca-grant. */
let lastGrantResult = null;

async function renderCoins() {
  const app = $('#app');
  /* Respons koin boleh membawa warnings[] bila kolom situs berbeda —
     tampilkan apa adanya sebagai peringatan kecil, jangan crash. */
  lastApiWarnings = [];
  const txs = await api('/transactions');
  const coinWarnings = lastApiWarnings.slice();
  let authors = [];
  let authorsError = false;
  try { authors = await api('/authors'); } catch (e) { authorsError = true; }
  let novels = [];
  try { novels = await api('/novels'); } catch (e) { novels = []; }
  /* Royalti dibaca dari tabel author_royalties (bukan dari transaksi):
     total author_share koin x Rp100. Bila fetch gagal, royalties
     null dan halaman menampilkan keadaan itu secara jujur. */
  let royalties = null;
  let royaltiesError = false;
  try { royalties = await api('/royalties'); } catch (e) { royaltiesError = true; }
  const royaltyRows = Array.isArray(royalties) ? royalties : [];
  const totalRoyaltyRp = royaltyRows.reduce((sum, r) => sum + parseRpAmount(r.author_share), 0) * 100;
  const coinTxs = txs.filter((t) => String(t.currency || 'koin').toLowerCase() === 'koin');

  const authorName = (authorId) => {
    const a = authors.find((x) => x.id != null && String(x.id) === String(authorId));
    if (a) return a.name || (a.username ? '@' + a.username : '-');
    return displayUserName(authorId);
  };
  const royaltyDetail = (r) => {
    const parts = [];
    const n = novels.find((x) => x.id != null && String(x.id) === String(r.novel_id));
    if (n) parts.push(n.title);
    if (r.chapter_number != null) parts.push('Bab ' + r.chapter_number);
    return parts.length ? parts.join(' · ') : '-';
  };

  /* Detail transaksi: Edge sudah memetakan detail ("Judul Novel ·
     Bab N", atau "Pemberian admin: <alasan>" untuk admin_grant) —
     pakai apa adanya. Bila belum (detail kosong), petakan ref_id
     "<uuid>:<nomor>" memakai daftar novel yang sudah dimuat;
     bila novel tidak ketemu, "Buka bab N"; bila ref_id bukan pola
     itu, label jenis dari source. Jangan pernah tampilkan UUID
     mentah atau string source mentah ("admin_grant"). */
  const txDetail = (t) => {
    const src = String(t.source || t.kind || t.type || '').trim();
    /* admin_grant: alasan pemberian ada di ref_id. Edge baru sudah
       memetakan detail ke "Pemberian admin: <alasan>" — pakai apa
       adanya. Bila Edge lama (detail = alasan mentah, atau detail
       = string source mentah), petakan di sini. */
    if (src === 'admin_grant') {
      const d = String(t.detail || '').trim();
      if (/^pemberian admin/i.test(d)) return d;
      const reason = String(t.ref_id || '').trim();
      if (reason && !isUuid(reason)) return 'Pemberian admin: ' + reason;
      if (d && d.toLowerCase() !== 'admin_grant' && !isUuid(d)) return 'Pemberian admin: ' + d;
      return 'Pemberian admin';
    }
    const d = String(t.detail || '').trim();
    if (d && !/^ref:/i.test(d) && !isUuid(d)) return d;
    const ref = String(t.ref_id || '');
    const m = ref.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d+)$/i);
    if (m) {
      const n = novels.find((x) => x.id != null && String(x.id) === m[1]);
      return n ? n.title + ' · Bab ' + m[2] : 'Buka bab ' + m[2];
    }
    return txSourceLabel(t);
  };

  /* ---- Form "Beri Koin" ---- */
  const grantAuthors = authors.filter((a) => a.id != null);
  /* Dompet per penulis (saldo saat ini untuk kartu konfirmasi).
     wallets = null bila Edge belum mengizinkan tabel coin_wallets
     (butuh redeploy Edge terbaru) — saldo tampil '-' secara jujur,
     pemberian tetap jalan. */
  let wallets = null;
  try {
    const wrows = await api('/wallets');
    wallets = {};
    (Array.isArray(wrows) ? wrows : []).forEach((w) => {
      if (w && w.author_id != null) wallets[String(w.author_id)] = w;
    });
  } catch (e) { wallets = null; }
  const walletOf = (authorId) => (wallets ? wallets[String(authorId)] || null : null);
  const grantOptions = (q) => {
    const query = String(q || '').toLowerCase();
    return grantAuthors.filter((a) => {
      if (!query) return true;
      /* ID juga bisa diketik untuk mencari (a.id = UUID penulis):
         berguna bila ada dua akun bernama sama. */
      const hay = [a.display_name, a.name, a.username, a.email, a.id].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(query);
    });
  };
  /* Kartu konfirmasi sebelum POST: foto BESAR + nama + username +
     saldo saat ini, supaya admin memeriksa sekali lagi bahwa itu
     orang yang benar. POST hanya terjadi dari tombol konfirmasi
     di modal ini — submit form hanya membuka modal. */
  const showGrantConfirm = (g) => {
    const a = g.author || {};
    const w = walletOf(g.authorId);
    const balanceLine = w
      ? fmtNum(Number(w.balance) || 0) + ' koin · ' + fmtNum(Number(w.diamond_balance) || 0) + ' diamond'
      : 'Belum bisa dimuat (Edge perlu redeploy terbaru)';
    openModal('Konfirmasi Beri Koin',
      '<div class="grant-confirm">' + avatarHtml(a, 72) +
      '<div><strong style="font-size:17px">' + escHtml(a.name || g.authorId) + '</strong><br>' +
      '<span class="muted">' + (a.username ? '@' + escHtml(a.username) : '') + (a.email ? ' · ' + escHtml(a.email) : '') + (g.authorId ? ' · ' + escHtml(shortIdLabel(g.authorId)) : '') + '</span></div></div>' +
      '<p>Saldo saat ini: <strong>' + escHtml(balanceLine) + '</strong></p>' +
      '<p>Akan diberikan: <strong>' + fmtNum(g.amount) + ' ' + escHtml(g.currency) + '</strong></p>' +
      '<p>Alasan: <strong>' + escHtml(g.reason) + '</strong></p>' +
      '<p class="muted">Pastikan foto, nama, ID, dan saldo di atas adalah orang yang benar. Pemberian tercatat di riwayat transaksi dan audit.</p>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelGrantConfirm">Batal / Ganti penerima</button>' +
      '<button type="button" class="btn" id="confirmGrant">Ya, Beri Koin</button></div>');
    $('#cancelGrantConfirm').addEventListener('click', closeModal);
    $('#confirmGrant').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Mengirim...';
      try {
        const res = await api('/coins/grant', { method: 'POST', body: { author_id: g.authorId, amount: g.amount, reason: g.reason, currency: g.currency } });
        const newBalance = g.currency === 'diamond' ? res.diamond_balance : res.balance;
        lastGrantResult = {
          author: authorName(g.authorId), amount: g.amount, currency: g.currency,
          balanceKoin: res.balance != null ? Number(res.balance) : null,
          balanceDiamond: res.diamond_balance != null ? Number(res.diamond_balance) : null,
        };
        closeModal();
        toast('Berhasil memberi ' + fmtNum(g.amount) + ' ' + g.currency + ' ke ' + authorName(g.authorId) +
          '. Saldo baru: ' + (newBalance != null ? fmtNum(newBalance) : '–') + ' ' + g.currency + '.');
        renderCoins();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Ya, Beri Koin';
        toast('Gagal memberi koin: ' + err.message, true);
      }
    });
  };
  const grantCard = '<div class="card"><div class="card-head"><h2>Beri Koin</h2></div>' +
    '<p class="muted">Pemberian koin/diamond gratis oleh admin, mis. untuk akun uji coba — ' +
    'tanpa top-up atau payment gateway. Tercatat di riwayat transaksi dan audit. ' +
    'Periksa foto profil penerima sebelum mengirim — banyak akun bisa punya nama yang sama.</p>' +
    (authorsError
      ? '<p class="empty">Daftar penulis gagal dimuat — pemberian koin tidak tersedia. Muat ulang halaman.</p>'
      : '<form id="grantForm">' +
        '<div class="form-field"><label>Cari penerima<input type="search" id="grantSearch" placeholder="Cari nama, @username, atau email..." aria-label="Cari penerima"></label></div>' +
        '<div class="form-field"><label>Penerima</label>' +
        '<div id="grantSelected"></div>' +
        '<div id="grantResults" class="grant-results" role="listbox" aria-label="Hasil pencarian penerima"></div></div>' +
        '<input type="hidden" name="author_id" id="grantAuthorId">' +
        '<div class="form-grid">' +
        '<div class="form-field"><label>Jumlah<input name="amount" type="number" min="1" step="1" required placeholder="cth. 100"></label></div>' +
        '<div class="form-field"><label>Mata uang<select name="currency"><option value="koin" selected>Koin</option><option value="diamond">Diamond</option></select></label></div>' +
        '</div>' +
        '<div class="form-field"><label>Alasan / catatan<input name="reason" type="text" required minlength="3" placeholder="cth. akun uji coba"></label></div>' +
        (lastGrantResult
          ? '<p><strong>Berhasil:</strong> ' + fmtNum(lastGrantResult.amount) + ' ' + escHtml(lastGrantResult.currency) +
            ' diberikan ke ' + escHtml(lastGrantResult.author) + '. Saldo baru: ' +
            (lastGrantResult.balanceKoin != null ? fmtNum(lastGrantResult.balanceKoin) + ' koin' : '–') +
            (lastGrantResult.balanceDiamond != null ? ' · ' + fmtNum(lastGrantResult.balanceDiamond) + ' diamond' : '') + '.</p>'
          : '') +
        '<button type="submit" class="btn">Periksa &amp; Beri Koin</button></form>') +
    '</div>';

  app.innerHTML = pageHead('Koin, Diamond & Royalti', 'Kurs: 1 koin = Rp100 · 3 diamond = 1 koin') +
    siteGuard() +
    notice(coinWarnings.length
      ? 'Perhatian dari server: ' + coinWarnings.map((w) => escHtml(w)).join(' · ')
      : '', 'coin-warnings', 'warning') +
    '<div class="stat-grid">' +
      statCard('Total Transaksi', fmtNum(txs.length), 'dari data situs') +
      statCard('Transaksi Koin', fmtNum(coinTxs.length), 'koin') +
      (royaltiesError
        ? statCard('Royalti Dibayarkan', '–', 'gagal dimuat')
        : statCard('Royalti Dibayarkan', fmtRp(totalRoyaltyRp), royaltyRows.length + ' pembayaran')) +
      statCard('Harga per bab', '3 koin', 'harga default · 5 bab pertama gratis') +
    '</div>' +
    grantCard +
    '<div class="card"><div class="card-head"><h2>Royalti penulis</h2></div>' +
    (royaltiesError
      ? '<p class="empty">Data royalti gagal dimuat — coba muat ulang halaman.</p>'
      : royaltyRows.length
        ? '<div class="table-wrap"><table><thead><tr><th>Penerima</th><th>Detail</th><th>Tanggal</th><th class="num">Jumlah</th></tr></thead><tbody>' +
          royaltyRows.map((r) =>
            '<tr><td>' + escHtml(authorName(r.author_id)) + '</td><td>' + escHtml(royaltyDetail(r)) + '</td><td>' + escHtml(r.created_at || '') + '</td>' +
            '<td class="num">' + fmtNum(Number(r.author_share) || 0) + ' koin</td></tr>').join('') +
          '</tbody></table></div>'
        : '<p class="empty">Belum ada pembayaran royalti.</p>') +
    '<p class="muted" style="margin-top:12px">Royalti dihitung dari tabel author_royalties: total author_share koin × Rp100.</p></div>' +
    '<div class="card"><div class="card-head"><h2>Transaksi terakhir</h2></div>' +
    (txs.length
      ? '<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Pengguna</th><th>Jenis</th><th>Detail</th><th class="num">Jumlah</th></tr></thead><tbody>' +
        txs.map((t) => {
          const userLabel = displayUserName(t.user);
          /* ID pendek hanya bila nama berhasil diurai: bila user
             masih UUID mentah, displayUserName sudah menampilkan
             '@' + 8 karakter pertama — jangan tampil ganda. */
          const uid = (t.author_id && String(t.user) !== String(t.author_id)) ? shortIdLabel(t.author_id) : '';
          return '<tr><td>' + escHtml(t.date) + '</td><td>' + (userLabel === '-' ? '-' : '@' + escHtml(userLabel)) +
          (uid ? '<br><small class="muted short-id">' + escHtml(uid) + '</small>' : '') + '</td><td>' + escHtml(t.type) + '</td>' +
          '<td>' + escHtml(txDetail(t)) + '</td><td class="num">' + escHtml(t.amount) + '</td></tr>';
        }).join('') +
        '</tbody></table></div>'
      : '<p class="empty">Belum ada transaksi.</p>') + '</div>';

  /* ---- Wiring form "Beri Koin" ---- */
  const grantForm = $('#grantForm');
  if (grantForm) {
    /* <select> tidak bisa menampilkan gambar — penerima dipilih
       dari daftar hasil yang tiap barisnya membawa foto profil
       asli + nama + username + email + saldo. */
    let selectedGrantAuthorId = null;
    const drawGrantResults = () => {
      const box = $('#grantResults');
      const list = grantOptions($('#grantSearch').value || '');
      box.innerHTML = list.length ? list.slice(0, 100).map((a) => {
        const w = walletOf(a.id);
        const sel = String(a.id) === String(selectedGrantAuthorId);
        return '<button type="button" class="grant-result' + (sel ? ' selected' : '') + '" data-author-id="' + escHtml(a.id) + '" role="option" aria-selected="' + sel + '">' +
          avatarHtml(a, 40) +
          '<span class="grant-result-meta"><strong>' + escHtml(a.name || '-') +
          (a.is_banned ? ' <span class="badge badge-red">Diblokir</span>' : '') + '</strong>' +
          '<small>' + (a.username ? '@' + escHtml(a.username) : '') + (a.email ? ' · ' + escHtml(a.email) : '') + '</small>' +
          (shortId(a.id) ? '<small class="short-id">' + escHtml(shortIdLabel(a.id)) + '</small>' : '') +
          (w ? '<small>Saldo: ' + fmtNum(Number(w.balance) || 0) + ' koin · ' + fmtNum(Number(w.diamond_balance) || 0) + ' diamond</small>' : '') +
          '</span></button>';
      }).join('') : '<p class="empty">Tidak ada penulis yang cocok.</p>';
      /* Penerima terpilih tetap terlihat walau hasil disaring. */
      const selBox = $('#grantSelected');
      const selAuthor = grantAuthors.find((a) => String(a.id) === String(selectedGrantAuthorId));
      selBox.innerHTML = selAuthor
        ? '<div class="grant-selected">' + avatarHtml(selAuthor, 40) +
          '<span class="grant-result-meta"><strong>Penerima: ' + escHtml(selAuthor.name || '-') + '</strong>' +
          '<small>' + (selAuthor.username ? '@' + escHtml(selAuthor.username) : '') + (selAuthor.email ? ' · ' + escHtml(selAuthor.email) : '') + '</small>' +
          (shortId(selAuthor.id) ? '<small class="short-id">' + escHtml(shortIdLabel(selAuthor.id)) + '</small>' : '') + '</span></div>'
        : '<p class="muted">Belum ada penerima dipilih — ketik nama lalu klik salah satu hasil.</p>';
      $('#grantAuthorId').value = selectedGrantAuthorId || '';
    };
    $('#grantResults').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-author-id]');
      if (!btn) return;
      selectedGrantAuthorId = btn.getAttribute('data-author-id');
      drawGrantResults();
    });
    $('#grantSearch').addEventListener('input', drawGrantResults);
    drawGrantResults();
    /* Submit form HANYA membuka kartu konfirmasi (validasi jumlah /
       alasan / mata uang tetap seperti sebelumnya); POST grant
       terjadi dari tombol "Ya, Beri Koin" di modal konfirmasi. */
    grantForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const authorId = String(fd.get('author_id') || '');
      const amount = Number(fd.get('amount'));
      const reason = String(fd.get('reason') || '').trim();
      const currency = fd.get('currency') || 'koin';
      if (!authorId) { toast('Pilih penerima dulu.', true); return; }
      if (!Number.isFinite(amount) || Math.floor(amount) !== amount || amount < 1) {
        toast('Jumlah harus bilangan bulat minimal 1.', true);
        return;
      }
      if (reason.length < 3) { toast('Alasan minimal 3 karakter.', true); return; }
      const author = grantAuthors.find((a) => String(a.id) === String(authorId));
      showGrantConfirm({ author, authorId, amount, reason, currency });
    });
  }
}

/* ---------- Banner & Event (CRUD nyata) ---------- */
/* ---------- Keuangan (laporan untuk PUSAT) ----------
   Bukan cuma penghasilan penulis: berapa koin dibelanjakan pembaca,
   berapa bagian platform (30%), berapa royalti penulis (70%), berapa
   top-up uang asli masuk, berapa koin gratis keluar, berapa koin
   beredar. Nilai Rp = koin x Rp100; uang tunai asli HANYA dari top-up
   (gateway belum aktif). */
let financeDays = null;
async function renderFinance() {
  const app = $('#app');
  let f = null;
  try {
    f = await api('/finance', { days: financeDays });
  } catch (e) {
    app.innerHTML = pageHead('Keuangan', 'Gagal memuat') + siteGuard() +
      '<div class="card"><p class="empty">Gagal memuat laporan keuangan: ' + escHtml(e.message) + '</p></div>';
    return;
  }
  if (!f) {
    app.innerHTML = pageHead('Keuangan', 'Tidak ada data') + siteGuard() +
      '<div class="card"><p class="empty">Server tidak mengembalikan data keuangan.</p></div>';
    return;
  }
  const t = f.totals || {};
  /* Label periode dari pilihan pengguna (state), bukan dari hasil
     fetch — supaya subjudul langsung berubah saat pilihan diganti,
     tidak tertinggal satu langkah menunggu fetch selesai. */
  const periodLabel = financeDays == null ? 'Semua waktu' : financeDays === 1 ? 'Hari ini' : financeDays + ' hari terakhir';
  const moneyRow = (rows, cols) => rows.length
    ? '<div class="table-wrap"><table><thead><tr>' + cols.map((c) => '<th>' + escHtml(c) + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'
    : '<p class="empty">Belum ada data pada periode ini.</p>';
  app.innerHTML = pageHead('Keuangan', 'Laporan keuangan platform — ' + periodLabel) + siteGuard() +
    '<div class="card"><p class="muted">Nilai Rp di sini = koin × Rp100 (nilai tukar koin). <strong>Uang tunai asli yang masuk ke platform HANYA dari top-up</strong> — payment gateway belum aktif (NPWP masih diurus), jadi top-up masih Rp0. Bagian platform 30% adalah koin yang tersimpan di sistem, bukan uang yang sudah dicairkan.</p>' +
    '<div class="form-field"><label>Periode<select id="financeDays">' +
    '<option value=""' + (financeDays == null ? ' selected' : '') + '>Semua waktu</option>' +
    '<option value="1"' + (financeDays === 1 ? ' selected' : '') + '>Hari ini</option>' +
    '<option value="7"' + (financeDays === 7 ? ' selected' : '') + '>7 hari terakhir</option>' +
    '<option value="30"' + (financeDays === 30 ? ' selected' : '') + '>30 hari terakhir</option></select></label></div></div>' +
    '<div class="stat-grid">' +
    statCard('Koin dibelanjakan pembaca', fmtNum(t.spent_koin || 0) + ' koin', fmtRp(t.spent_rp || 0) + ' · ' + fmtNum(t.unlock_count || 0) + ' bab dibuka') +
    statCard('Bagian platform (30%)', fmtNum(t.platform_koin || 0) + ' koin', fmtRp(t.platform_rp || 0)) +
    statCard('Royalti penulis (70%)', fmtNum(t.royalty_koin || 0) + ' koin', fmtRp(t.royalty_rp || 0)) +
    statCard('Top-up uang asli masuk', fmtNum(t.topup_koin || 0) + ' koin', 'Gateway belum aktif — belum ada uang masuk') +
    statCard('Koin gratis keluar (admin)', fmtNum(t.grant_koin || 0) + ' koin', 'Pemberian admin · referral ' + fmtNum(t.referral_koin || 0) + ' koin') +
    statCard('Koin beredar (saldo dompet)', fmtNum(t.circulation_koin || 0) + ' koin', fmtNum(t.wallets || 0) + ' dompet · diamond beredar ' + fmtNum(t.circulation_diamond || 0)) +
    '</div>' +
    '<div class="card"><div class="card-head"><h2>Per Novel</h2></div>' +
    moneyRow((f.per_novel || []).map((n) =>
      '<tr><td>' + escHtml(n.novel_title) + '</td><td class="num">' + fmtNum(n.spent_koin) + '</td><td class="num">' + fmtNum(n.platform_koin) + '</td><td class="num">' + fmtNum(n.royalty_koin) + '</td><td class="num">' + fmtNum(n.unlocks) + '</td></tr>'
    ), ['Novel', 'Dibelanjakan (koin)', 'Platform 30% (koin)', 'Royalti 70% (koin)', 'Bab dibuka']) + '</div>' +
    '<div class="card"><div class="card-head"><h2>Per Penulis (royalti)</h2></div>' +
    moneyRow((f.per_author || []).map((a) =>
      '<tr><td>' + escHtml(a.author_name) + '</td><td class="num">' + fmtNum(a.royalty_koin) + ' koin</td><td class="num">' + fmtRp(a.royalty_rp) + '</td><td class="num">' + fmtNum(a.unlocks) + '</td></tr>'
    ), ['Penulis', 'Royalti (koin)', 'Royalti (Rp)', 'Bab dibuka']) + '</div>' +
    '<div class="card"><div class="card-head"><h2>Arus koin per jenis</h2></div>' +
    moneyRow((f.by_source || []).map((s) =>
      '<tr><td>' + escHtml(txSourceLabel(s)) + '</td><td class="num">' + (Number(s.koin) >= 0 ? '+' : '') + fmtNum(s.koin) + ' koin</td><td class="num">' + (Number(s.diamond) ? ((Number(s.diamond) >= 0 ? '+' : '') + fmtNum(s.diamond) + ' diamond') : '—') + '</td><td class="num">' + fmtNum(s.count) + '</td></tr>'
    ), ['Jenis', 'Koin', 'Diamond', 'Transaksi']) + '</div>' +
    '<div class="card"><div class="card-head"><h2>Harian</h2></div>' +
    moneyRow((f.daily || []).map((d) =>
      '<tr><td>' + escHtml(d.day) + '</td><td class="num">' + fmtNum(d.spent_koin) + '</td><td class="num">' + fmtNum(d.platform_koin) + '</td><td class="num">' + fmtNum(d.royalty_koin) + '</td><td class="num">' + fmtNum(d.unlocks) + '</td></tr>'
    ), ['Tanggal', 'Dibelanjakan (koin)', 'Platform (koin)', 'Royalti (koin)', 'Bab dibuka']) + '</div>' +
    ((f.warnings && f.warnings.length) ? '<p class="muted">' + escHtml(f.warnings.join(' ')) + '</p>' : '');
  const sel = $('#financeDays');
  if (sel) sel.addEventListener('change', () => {
    financeDays = sel.value ? Number(sel.value) : null;
    renderFinance();
  });
  refreshBadges();
}

/* ---------- Komentar (moderasi) ----------
   Situs hanya menampilkan komentar status=approved, jadi
   "Sembunyikan" (status rejected) langsung hilang dari situs dan
   bisa dipulihkan; "Hapus" menghapus permanen (suka ikut terhapus). */
let commentStatusFilter = '';
let commentQuery = '';
async function renderComments() {
  const app = $('#app');
  const qs = '?limit=100' + (commentStatusFilter ? '&status=' + encodeURIComponent(commentStatusFilter) : '') + (commentQuery ? '&q=' + encodeURIComponent(commentQuery) : '');
  let comments = [];
  try { comments = await api('/comments' + qs); } catch (e) {
    app.innerHTML = pageHead('Komentar', 'Gagal memuat') + siteGuard() +
      '<div class="card"><p class="empty">Gagal memuat komentar: ' + escHtml(e.message) + '</p></div>';
    return;
  }
  app.innerHTML = pageHead('Komentar', comments.length + ' komentar terbaru') + siteGuard() +
    '<div class="card"><div class="toolbar"><input type="search" id="commentSearch" placeholder="Cari penulis, isi, atau judul novel..." value="' + escHtml(commentQuery) + '">' +
    '<select id="commentFilter" aria-label="Filter status"><option value="">Semua status</option>' +
    '<option value="approved"' + (commentStatusFilter === 'approved' ? ' selected' : '') + '>Ditampilkan</option>' +
    '<option value="rejected"' + (commentStatusFilter === 'rejected' ? ' selected' : '') + '>Disembunyikan</option>' +
    '<option value="pending"' + (commentStatusFilter === 'pending' ? ' selected' : '') + '>Menunggu</option></select></div>' +
    (comments.length ? '<ul class="list">' + comments.map((c) =>
      '<li><div class="list-body"><div class="list-title">' + escHtml(c.author_name || '-') + ' <span class="muted">di</span> ' + escHtml(c.novel_title || '-') + '</div>' +
      '<div>' + escHtml(c.content || '') + '</div>' +
      '<div class="list-meta">' + escHtml((c.created_at || '').slice(0, 10)) + ' · ' + escHtml(c.status || '') + '</div></div>' +
      '<div class="list-actions">' +
      (c.status === 'rejected'
        ? '<button class="btn btn-small btn-success" type="button" data-restore-comment="' + escHtml(c.id) + '">Pulihkan</button>'
        : '<button class="btn btn-small btn-ghost" type="button" data-hide-comment="' + escHtml(c.id) + '">Sembunyikan</button>') +
      ' <button class="btn btn-small btn-danger" type="button" data-del-comment="' + escHtml(c.id) + '">Hapus</button>' +
      '</div></li>').join('') + '</ul>' : '<p class="empty">Tidak ada komentar pada filter ini.</p>') + '</div>';
  $('#commentSearch').addEventListener('input', (e) => { commentQuery = e.target.value; });
  $('#commentSearch').addEventListener('change', () => renderComments());
  $('#commentFilter').addEventListener('change', (e) => { commentStatusFilter = e.target.value; renderComments(); });
  $$('[data-hide-comment]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('/comments/' + b.dataset.hideComment + '/hide', { method: 'POST' }); toast('Komentar disembunyikan dari situs.'); renderComments(); }
    catch (e) { toast('Gagal menyembunyikan komentar: ' + e.message, true); }
  }));
  $$('[data-restore-comment]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('/comments/' + b.dataset.restoreComment + '/restore', { method: 'POST' }); toast('Komentar dipulihkan.'); renderComments(); }
    catch (e) { toast('Gagal memulihkan komentar: ' + e.message, true); }
  }));
  $$('[data-del-comment]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Hapus komentar ini permanen? Suka pada komentar ini ikut terhapus.')) return;
    try { await api('/comments/' + b.dataset.delComment + '/delete', { method: 'POST' }); toast('Komentar dihapus.'); renderComments(); }
    catch (e) { toast('Gagal menghapus komentar: ' + e.message, true); }
  }));
  refreshBadges();
}

/* ---------- Pengumuman (notifikasi ke semua pengguna) ---------- */
async function renderAnnouncements() {
  const app = $('#app');
  let userCount = null;
  try { const authors = await api('/authors'); userCount = Array.isArray(authors) ? authors.length : null; } catch (e) { userCount = null; }
  app.innerHTML = pageHead('Pengumuman', 'Kirim notifikasi ke semua pengguna situs') + siteGuard() +
    '<div class="card"><p class="muted">Pengumuman muncul di daftar notifikasi setiap pengguna' + (userCount != null ? ' (' + fmtNum(userCount) + ' pengguna terdaftar)' : '') + ' beserta lencana angka di ikon notifikasi. Pakai untuk kabar penting: event, pemeliharaan, atau aturan baru. Bukan untuk iklan.</p>' +
    '<form id="announceForm">' +
    '<div class="form-field"><label>Judul pengumuman<input name="title" required maxlength="200" placeholder="cth. Pemeliharaan terjadwal malam ini"></label></div>' +
    '<div class="form-field"><label>Isi pengumuman<textarea name="body" rows="4" required maxlength="2000" placeholder="Tulis isi pengumuman..."></textarea></label></div>' +
    '<div class="form-field"><label>Buka halaman (opsional)<select name="link"><option value="">Tidak ada tautan</option><option value="beranda">Beranda</option><option value="jelajahi">Jelajahi Novel</option><option value="peringkat">Peringkat</option><option value="event">Event</option><option value="tulis">Tulis Cerita</option><option value="akun">Akun</option></select></label></div>' +
    '<div class="modal-actions"><button type="submit" class="btn">Kirim ke Semua Pengguna</button></div></form></div>';
  $('#announceForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const title = String(fd.get('title') || '').trim();
    const body = String(fd.get('body') || '').trim();
    if (!title || !body) { toast('Judul dan isi pengumuman wajib diisi.', true); return; }
    if (!confirm('Kirim pengumuman "' + title + '" ke SEMUA pengguna situs?')) return;
    try {
      const r = await api('/announcements', { method: 'POST', body: { title, body, link: String(fd.get('link') || '') } });
      toast('Pengumuman terkirim ke ' + fmtNum(r && r.sent != null ? r.sent : 0) + ' pengguna.');
      e.target.reset();
    } catch (err) { toast('Gagal mengirim pengumuman: ' + err.message, true); }
  });
  refreshBadges();
}

/* ---------- Log Aktivitas (audit lengkap) ---------- */
let activityQuery = '';
async function renderActivityLog() {
  const app = $('#app');
  let rows = [];
  try { rows = await api('/activity?limit=200'); } catch (e) {
    app.innerHTML = pageHead('Log Aktivitas', 'Gagal memuat') + siteGuard() +
      '<div class="card"><p class="empty">Gagal memuat log: ' + escHtml(e.message) + '</p></div>';
    return;
  }
  const q = activityQuery.trim().toLowerCase();
  const shown = rows.filter((a) => !q || String(a.text || '').toLowerCase().includes(q) || String(a.admin || '').toLowerCase().includes(q));
  app.innerHTML = pageHead('Log Aktivitas', shown.length + ' dari ' + rows.length + ' aktivitas terakhir') + siteGuard() +
    '<div class="card"><div class="toolbar"><input type="search" id="activitySearch" placeholder="Cari aksi atau admin..." value="' + escHtml(activityQuery) + '"></div>' +
    (shown.length ? '<ul class="list">' + shown.map((a) =>
      '<li><div class="list-body"><div class="list-title">' + escHtml(a.text || a.action || '') + '</div>' +
      '<div class="list-meta">' + escHtml(a.time || '') + (a.admin ? ' · ' + escHtml(a.admin) : '') + '</div></div></li>').join('') + '</ul>'
      : '<p class="empty">Tidak ada aktivitas yang cocok.</p>') + '</div>';
  $('#activitySearch').addEventListener('input', (e) => { activityQuery = e.target.value; renderActivityLog(); });
  refreshBadges();
}

/* ---------- Ekspor data (CSV untuk pusat) ---------- */
function downloadCsv(filename, cols, rows) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = cols.map(esc).join(',') + '\n' + rows.map((r) => r.map(esc).join(',')).join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
async function exportCsv(kind) {
  try {
    if (kind === 'novel') {
      const novels = await api('/novels');
      downloadCsv('novel-' + new Date().toISOString().slice(0, 10) + '.csv',
        ['Judul', 'Penulis', 'Status', 'Genre', 'Bab', 'Dibaca', 'Premium'],
        novels.map((n) => [n.title, n.author, n.status, n.genre, n.chapters, n.reads, n.premium ? 'Ya' : 'Tidak']));
    } else if (kind === 'penulis') {
      const authors = await api('/authors');
      downloadCsv('penulis-' + new Date().toISOString().slice(0, 10) + '.csv',
        ['Nama', 'Username', 'Email', 'ID', 'Label', 'VIP', 'Novel', 'Dibaca', 'Diblokir'],
        authors.map((a) => [a.name, a.username, a.email || '', a.id, a.label || '', a.vip_level || 0, a.novel_count || 0, a.total_reads || 0, a.is_banned ? 'Ya' : 'Tidak']));
    } else if (kind === 'transaksi') {
      const txs = await api('/transactions');
      downloadCsv('transaksi-koin-' + new Date().toISOString().slice(0, 10) + '.csv',
        ['Tanggal', 'Pengguna', 'Jenis', 'Detail', 'Jumlah', 'Mata uang'],
        txs.map((t) => [String(t.date || '').slice(0, 10), t.user || '', txSourceLabel(t.source || t.type || ''), t.detail || '', t.amount, t.currency || 'koin']));
    } else if (kind === 'royalti') {
      const royalties = await api('/royalties');
      const authors = await api('/authors');
      const novels = await api('/novels');
      const an = (id) => { const a = authors.find((x) => String(x.id) === String(id)); return a ? (a.name || a.username || '') : String(id || ''); };
      const nn = (id) => { const n = novels.find((x) => String(x.id) === String(id)); return n ? n.title : String(id || ''); };
      downloadCsv('royalti-' + new Date().toISOString().slice(0, 10) + '.csv',
        ['Penulis', 'Novel', 'Bab', 'Koin dibelanjakan', 'Royalti penulis (koin)', 'Tanggal'],
        royalties.map((r) => [an(r.author_id), nn(r.novel_id), r.chapter_number, r.coins_spent, r.author_share, String(r.created_at || '').slice(0, 10)]));
    }
    toast('File CSV diunduh.');
  } catch (e) { toast('Gagal mengekspor: ' + e.message, true); }
}

async function renderBanners() {
  const app = $('#app');
  const loaded = await Promise.all([api('/banners'), api('/events')]);
  const banners = loaded[0] || [];
  const events = loaded[1] || [];
  const items = banners.concat(events).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  bannerCache = items;
  app.innerHTML = pageHead('Banner & Event', fmtNum(items.length) + ' banner/event terdaftar', '<button class="btn" id="btnAddBanner" type="button">Tambah Banner / Event</button>') +
    siteGuard() +
    '<p class="muted">Banner tampil sesuai <b>Penempatan</b>-nya: Beranda = carousel utama, Beranda 2 = banner kedua di bawah "Novel Terbaru", sisanya = gambar header halaman terkait (menggantikan gambar bawaan situs). Event yang aktif tampil di halaman Event dan sebagai teks berjalan (ticker) di beranda — ticker hanya menampilkan 2 event pertama (Urutan terkecil), jadi atur Urutan event jadi 0 atau 1 supaya muncul di ticker.</p>' +
    '<div class="card"><ul class="list">' + (items.length ? items.map((b) => {
      const dateRange = (b.starts_at || b.ends_at)
        ? 'Berlaku: ' + (b.starts_at ? escHtml(String(b.starts_at).slice(0, 10)) : '—') + ' – ' + (b.ends_at ? escHtml(String(b.ends_at).slice(0, 10)) : '—')
        : (b.until ? 'Sampai ' + escHtml(b.until) : '');
      return '<li><div class="list-body">' +
      (b.kind === 'Banner' && b.image_url ? '<div><img src="' + escHtml(b.image_url) + '" alt="" style="max-width:220px;max-height:110px;border-radius:8px;margin-bottom:6px" loading="lazy"></div>' : '') +
      '<div class="list-title">' + escHtml(b.title) + ' ' +
      '<span class="badge ' + (b.kind === 'Banner' ? 'badge-blue' : 'badge-amber') + '">' + escHtml(b.kind) + '</span>' +
      (b.badge ? ' <span class="badge">' + escHtml(b.badge) + '</span>' : '') + '</div>' +
      (b.description ? '<div>' + escHtml(b.description) + '</div>' : '') +
      '<div class="list-meta">' + dateRange +
      (b.link_url ? ' · <a href="' + escHtml(b.link_url) + '" target="_blank" rel="noopener">Tautan</a>' : '') +
      (b.kind === 'Banner' && (b.btn1_text || b.btn2_text) ? ' · Tombol: ' + escHtml([b.btn1_text, b.btn2_text].filter(Boolean).join(' / ')) : '') +
      ' · Urutan: ' + (b.sort_order || 0) + (b.kind === 'Banner' ? ' · Penempatan: ' + escHtml(placementLabel(b.placement)) : '') + '</div></div>' +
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

/* ============================================================
   Tampilan Situs (#/tampilan) — latar + teks + pengaturan situs
   ============================================================ */
/* Teks situs yang bisa diubah admin — kunci harus sama dengan
   data-site-text di index.html situs Nara. */
const SITE_TEXT_KEYS = [
  { key: 'text.home.trending', label: 'Beranda — judul seksi pertama', def: 'Trending Minggu Ini' },
  { key: 'text.home.new', label: 'Beranda — judul seksi kedua', def: 'Novel Terbaru' },
  { key: 'text.home.top', label: 'Beranda — judul seksi ketiga', def: 'Peringkat Teratas' },
  { key: 'text.page.jelajahi', label: 'Halaman — judul "Jelajahi Novel"', def: 'Jelajahi Novel' },
  { key: 'text.page.peringkat', label: 'Halaman — judul "Peringkat Novel"', def: 'Peringkat Novel' },
  { key: 'text.page.event', label: 'Halaman — judul "Semua Event"', def: 'Semua Event' },
  { key: 'text.page.tulis', label: 'Halaman — judul "Tulis Novel"', def: 'Tulis Novel' },
  { key: 'text.page.perpustakaan', label: 'Halaman — judul "Perpustakaan Saya"', def: 'Perpustakaan Saya' },
  { key: 'text.page.akun', label: 'Halaman — judul "Akun & Pengaturan"', def: 'Akun & Pengaturan' },
  { key: 'text.ticker.label', label: 'Ticker — label kecil di beranda', def: 'INFO' },
  { key: 'text.site.tagline', label: 'Footer — kalimat pembuka', def: 'Platform baca & tulis novel oleh SB_Media' },
];

async function renderSiteAppearance() {
  const app = $('#app');
  const settings = await api('/settings');
  const get = (k) => (settings && settings[k] != null ? settings[k] : '');
  const bgDesktop = String(get('bg_desktop') || '');
  const bgMobile = String(get('bg_mobile') || '');
  const otherKeys = Object.keys(settings || {}).filter((k) => k !== 'bg_desktop' && k !== 'bg_mobile' && !SITE_TEXT_KEYS.some((t) => t.key === k));
  app.innerHTML = pageHead('Tampilan Situs', 'Latar, teks, dan pengaturan lain yang tampil di website', '') + siteGuard() +
  '<div class="card"><h3>Gambar latar situs</h3>' +
  '<p class="muted">Latar polos situs diganti gambar pilihanmu. <b>PC</b> tampil di layar lebar (komputer/tablet), <b>Ponsel</b> tampil di HP — jadi gambar yang cocok di HP tidak terpotong di PC dan sebaliknya. Kalau hanya satu yang diisi, gambar itu dipakai di keduanya. Pilih gambar yang tidak terlalu ramai supaya teks tetap terbaca.</p>' +
  ['desktop', 'mobile'].map((dev) => {
    const key = dev === 'desktop' ? 'bg_desktop' : 'bg_mobile';
    const cur = dev === 'desktop' ? bgDesktop : bgMobile;
    const label = dev === 'desktop' ? 'PC (layar lebar)' : 'Ponsel (layar kecil)';
    return '<div class="form-field"><label>' + label + ' — unggah gambar<input type="file" id="bgFile-' + dev + '" accept="image/jpeg,image/png,image/webp,image/gif"></label>' +
    '<div id="bgPreview-' + dev + '" style="margin-top:6px">' + (cur ? '<img src="' + escHtml(cur) + '" alt="" style="max-width:100%;max-height:160px;border-radius:8px">' : '<span class="muted">Belum ada gambar — situs pakai latar polos.</span>') + '</div>' +
    '<p class="muted" id="bgStatus-' + dev + '">Pilih gambar — otomatis diunggah dan langsung dipakai situs. Maks ~3,5 MB.</p>' +
    (cur ? '<button class="btn btn-small btn-ghost" type="button" data-bg-clear="' + key + '">Hapus latar ' + label + ' (kembali polos)</button>' : '') +
    '</div>';
  }).join('') + '</div>' +
  '<div class="card"><h3>Teks di website</h3>' +
  '<p class="muted">Ubah judul dan kalimat yang tampil di situs. Kosongkan untuk kembali ke teks bawaan.</p>' +
  '<form id="siteTextsForm">' +
  SITE_TEXT_KEYS.map((t) => {
    const cur = get(t.key);
    const shown = typeof cur === 'string' && cur ? cur : t.def;
    const isCustom = typeof cur === 'string' && cur !== '' && cur !== t.def;
    return '<div class="form-field"><label>' + escHtml(t.label) + '<input name="' + escHtml(t.key) + '" value="' + escHtml(shown) + '" placeholder="' + escHtml(t.def) + '"></label>' +
    (isCustom ? '<span class="muted">Diubah dari bawaan — kosongkan lalu simpan untuk kembali ke bawaan.</span>' : '') + '</div>';
  }).join('') +
  '<div class="modal-actions"><button type="submit" class="btn">Simpan semua teks</button></div></form></div>' +
  '<div class="card"><h3>Semua pengaturan</h3>' +
  '<p class="muted">Daftar lengkap kunci pengaturan situs (termasuk yang belum punya editor khusus di atas). Kunci baru yang ditambahkan di sini akan dibaca situs bila kodenya mengenalinya.</p>' +
  (otherKeys.length ? '<ul class="list">' + otherKeys.map((k) => '<li><div class="list-body"><div class="list-title">' + escHtml(k) + '</div><div>' + escHtml(typeof settings[k] === 'string' ? settings[k] : JSON.stringify(settings[k])) + '</div></div><div class="list-actions"><button class="btn btn-small btn-danger" type="button" data-setting-del="' + escHtml(k) + '">Hapus</button></div></li>').join('') + '</ul>' : '<p class="empty">Tidak ada pengaturan lain.</p>') +
  '<form id="settingAddForm" style="margin-top:12px"><div class="form-grid"><div class="form-field"><label>Kunci baru<input name="key" required placeholder="cth. text.home.judul"></label></div><div class="form-field"><label>Nilai<input name="value" required placeholder="cth. Judul Baru"></label></div></div><div class="modal-actions"><button type="submit" class="btn">Tambah pengaturan</button></div></form></div>';

  /* Unggah latar: pilih file -> unggah -> simpan sebagai pengaturan. */
  ['desktop', 'mobile'].forEach((dev) => {
    const key = dev === 'desktop' ? 'bg_desktop' : 'bg_mobile';
    const input = $('#bgFile-' + dev);
    if (!input) return;
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      if (!f) return;
      const statusEl = $('#bgStatus-' + dev);
      const previewEl = $('#bgPreview-' + dev);
      if (f.size > 3500000) { if (statusEl) statusEl.textContent = 'Gambar terlalu besar — maks ~3,5 MB.'; return; }
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || '');
        if (previewEl) previewEl.innerHTML = '<img src="' + escHtml(dataUrl) + '" alt="" style="max-width:100%;max-height:160px;border-radius:8px">';
        if (statusEl) statusEl.textContent = 'Mengunggah ' + f.name + '…';
        try {
          const b64 = (dataUrl.split(',')[1] || '');
          const r = await api('/uploads', { method: 'POST', body: { filename: f.name, content_type: f.type, data: b64, bucket: 'covers', prefix: 'backgrounds/' } });
          const url = r && r.url;
          if (!url) throw new Error('Server tidak mengembalikan URL gambar.');
          await api('/settings', { method: 'PUT', body: { key, value: url } });
          if (statusEl) statusEl.textContent = 'Latar ' + (dev === 'desktop' ? 'PC' : 'ponsel') + ' disimpan — langsung tampil di situs.';
          toast('Latar situs disimpan.');
          renderSiteAppearance();
        } catch (err) {
          if (statusEl) statusEl.textContent = 'Gagal: ' + err.message;
        }
      };
      reader.readAsDataURL(f);
    });
  });
  $$('[data-bg-clear]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api('/settings/' + encodeURIComponent(b.dataset.bgClear), { method: 'DELETE' });
      toast('Latar dihapus — situs kembali polos.');
      renderSiteAppearance();
    } catch (e) { toast('Gagal menghapus: ' + e.message, true); }
  }));
  $('#siteTextsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      for (const t of SITE_TEXT_KEYS) {
        const v = String(fd.get(t.key) || '').trim();
        if (!v || v === t.def) {
          if (get(t.key)) await api('/settings/' + encodeURIComponent(t.key), { method: 'DELETE' });
        } else {
          await api('/settings', { method: 'PUT', body: { key: t.key, value: v } });
        }
      }
      toast('Teks situs disimpan.');
      renderSiteAppearance();
    } catch (err) { toast('Gagal menyimpan teks: ' + err.message, true); }
  });
  $$('[data-setting-del]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api('/settings/' + encodeURIComponent(b.dataset.settingDel), { method: 'DELETE' });
      toast('Pengaturan dihapus.');
      renderSiteAppearance();
    } catch (e) { toast('Gagal menghapus: ' + e.message, true); }
  }));
  $('#settingAddForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/settings', { method: 'PUT', body: { key: String(fd.get('key') || '').trim(), value: String(fd.get('value') || '') } });
      toast('Pengaturan ditambahkan.');
      renderSiteAppearance();
    } catch (err) { toast('Gagal menambah: ' + err.message, true); }
  });
}

/* '2026-12-01' -> '2026-12-01T00:00' supaya bisa diisi ke input
   datetime-local; nilai datetime penuh dibiarkan apa adanya. */
function toDatetimeLocal(v) {
  const s = String(v || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T00:00';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 16);
  return s;
}

/* Form tambah/edit banner/event — field mengikuti jenisnya (kolom
   tabel situs): banner = lencana + subjudul + gambar + 2 tombol;
   event = isi (judul + isi tampil di halaman Event dan sebagai teks
   berjalan/ticker di beranda). */
const BANNER_TARGET_OPTIONS = ['beranda', 'jelajahi', 'peringkat', 'event', 'tulis', 'perpustakaan', 'akun'];
/* Penempatan banner — di mana banner tampil di situs. */
const BANNER_PLACEMENT_OPTIONS = [
  ['home', 'Beranda — carousel utama'],
  ['home-2', 'Beranda 2 — banner kedua di beranda'],
  ['jelajahi', 'Jelajahi — gambar header halaman'],
  ['peringkat', 'Peringkat — gambar header halaman'],
  ['tulis', 'Tulis — gambar header halaman'],
  ['perpustakaan', 'Perpustakaan — gambar header halaman'],
  ['akun', 'Akun — gambar header halaman'],
  ['event', 'Event — gambar header halaman'],
];
function placementLabel(pl) {
  const f = BANNER_PLACEMENT_OPTIONS.find((x) => x[0] === pl);
  return f ? f[1] : (pl || 'home');
}
function showBannerForm(item) {
  const isEdit = !!item;
  const curKind = isEdit ? item.kind : 'Banner';
  const targetOptions = (cur) => BANNER_TARGET_OPTIONS.map((t) =>
    '<option value="' + t + '"' + (t === cur ? ' selected' : '') + '>' + t + '</option>').join('');
  openModal(isEdit ? 'Edit Banner / Event' : 'Tambah Banner / Event',
    '<form id="bannerForm">' +
    '<div class="form-field"><label>Judul<input name="title" required value="' + escHtml(item ? item.title : '') + '" placeholder="cth. Pemilihan Penulis Terbaik"></label></div>' +
    '<div class="form-grid">' +
    '<div class="form-field"><label>Jenis<select name="kind" id="bannerKindSelect"' + (isEdit ? ' disabled' : '') + '>' +
    '<option' + (curKind === 'Banner' ? ' selected' : '') + '>Banner</option>' +
    '<option' + (curKind === 'Event' ? ' selected' : '') + '>Event</option></select></label></div>' +
    '<div class="form-field"><label>Urutan tampil<input name="sort_order" type="number" min="0" step="1" value="' + (item ? (item.sort_order || 0) : 0) + '"></label></div>' +
    '</div>' +
    '<div data-kind-section="Banner">' +
    '<div class="form-field"><label>Penempatan — di mana banner ini tampil<select name="placement">' +
    BANNER_PLACEMENT_OPTIONS.map((o) => '<option value="' + o[0] + '"' + ((item ? (item.placement || 'home') : 'home') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
    '</select></label><p class="muted">Beranda 2 = banner kedua di bawah "Novel Terbaru". Gambar header = gambar besar di atas halaman terkait (menggantikan gambar bawaan situs).</p></div>' +
    '<div class="form-field"><label>Lencana (teks kecil di atas judul)<input name="badge" value="' + escHtml(item ? item.badge : '') + '" placeholder="cth. ★ EVENT UTAMA • SETIAP 3 BULAN"></label></div>' +
    '<div class="form-field"><label>Subjudul<textarea name="subtitle" rows="2" placeholder="cth. Juara 1 Rp 5.000.000 + Kontrak Penerbitan SB_Media.">' + escHtml(item ? item.subtitle : '') + '</textarea></label></div>' +
    '<div class="form-field"><label>Gambar banner — unggah langsung dari perangkat<input type="file" id="bannerImgFile" accept="image/jpeg,image/png,image/webp,image/gif"></label>' +
    '<div id="bannerImgPreview" style="margin-top:6px">' + (item && item.image_url ? '<img src="' + escHtml(item.image_url) + '" alt="" style="max-width:100%;max-height:160px;border-radius:8px">' : '') + '</div>' +
    '<p class="muted" id="bannerImgStatus">Pilih gambar — otomatis diunggah ke situs dan URL-nya terisi sendiri. Maks ~3,5 MB (JPG/PNG/WebP/GIF).</p>' +
    '<progress id="bannerImgProgress" value="0" max="100" style="width:100%;display:none"></progress></div>' +
    '<div class="form-field"><label>atau tempel URL gambar<input name="image_url" id="bannerImgUrl" type="url" value="' + escHtml(item ? item.image_url : '') + '" placeholder="https://…"></label></div>' +
    '<div class="form-grid">' +
    '<div class="form-field"><label>Tombol 1 — teks<input name="btn1_text" value="' + escHtml(item ? item.btn1_text : '') + '" placeholder="cth. Ikut Event →"></label></div>' +
    '<div class="form-field"><label>Tombol 1 — tujuan<select name="btn1_target">' + targetOptions(item ? item.btn1_target : 'tulis') + '</select></label></div>' +
    '</div>' +
    '<div class="form-grid">' +
    '<div class="form-field"><label>Tombol 2 — teks<input name="btn2_text" value="' + escHtml(item ? item.btn2_text : '') + '" placeholder="cth. Lihat Syarat"></label></div>' +
    '<div class="form-field"><label>Tombol 2 — tujuan<select name="btn2_target">' + targetOptions(item ? item.btn2_target : 'event') + '</select></label></div>' +
    '</div>' +
    '</div>' +
    '<div data-kind-section="Event">' +
    '<div class="form-field"><label>Isi event<textarea name="description" rows="4" placeholder="cth. Periode: 1-31 Desember. Hadiah: Juara 1 Rp 5.000.000…">' + escHtml(item ? (item.body || item.description) : '') + '</textarea></label>' +
    '<p class="muted">Isi event tampil di halaman Event dan sebagai teks berjalan (ticker) di beranda. Baris "Periode: ..." di isi ikut terbaca di ticker.</p></div>' +
    '</div>' +
    '<div class="form-field"><label><input name="is_active" type="checkbox"' + ((!item || item.active) ? ' checked' : '') + '> Aktif</label></div>' +
    (isEdit ? '<p class="muted">Jenis (Banner/Event) tidak bisa diubah setelah dibuat — hapus lalu buat baru bila perlu ganti jenis.</p>' : '') +
    '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="cancelBanner">Batal</button>' +
    '<button type="submit" class="btn" id="bannerSaveBtn">' + (isEdit ? 'Simpan Perubahan' : 'Tambah') + '</button></div></form>');
  const syncKind = () => {
    const sel = document.querySelector('#bannerKindSelect');
    const k = isEdit ? item.kind : (sel ? sel.value : 'Banner');
    document.querySelectorAll('[data-kind-section]').forEach((el) => {
      el.style.display = el.dataset.kindSection === k ? '' : 'none';
    });
  };
  syncKind();
  const kindSel = document.querySelector('#bannerKindSelect');
  if (kindSel) kindSel.addEventListener('change', syncKind);
  /* Unggah gambar langsung: pilih file -> tampilkan pratinjau -> unggah
     ke Storage situs lewat Edge -> URL publik terisi otomatis di kolom
     URL (kolom manual tetap ada sebagai cadangan). */
  const fileInput = document.querySelector('#bannerImgFile');
  const urlInput = document.querySelector('#bannerImgUrl');
  const statusEl = document.querySelector('#bannerImgStatus');
  const previewEl = document.querySelector('#bannerImgPreview');
  const progressEl = document.querySelector('#bannerImgProgress');
  const saveBtn = document.querySelector('#bannerSaveBtn');
  /* Kunci simpan selama unggahan berjalan — mencegah race: submit yang
     terkirim sebelum URL baru terisi akan menyimpan URL lama, lalu
     renderBanners() membaca ulang dari DB sehingga gambar tampak
     "kembali ke gambar awal". */
  let bannerUploading = false;
  let bannerUploadFailed = false;
  /* URL yang terakhir gagal diunggah — dipakai untuk membedakan "user
     menempel URL manual sesudah gagal" (boleh simpan) dari "URL masih
     yang lama" (tolak simpan). */
  let bannerFailedUrlAt = '';
  const setUploadLock = (locked) => {
    bannerUploading = locked;
    if (saveBtn) saveBtn.disabled = locked;
    if (fileInput) fileInput.disabled = locked;
  };
  const setProgress = (pct) => {
    if (!progressEl) return;
    if (pct == null) { progressEl.style.display = 'none'; progressEl.value = 0; return; }
    progressEl.style.display = '';
    progressEl.value = pct;
  };
  if (urlInput) urlInput.addEventListener('input', () => {
    /* User menempel/mengetik URL manual sesudah kegagalan unggahan —
       itu URL yang disengaja, jadi hapus penanda gagal. */
    if (bannerUploadFailed && urlInput.value !== bannerFailedUrlAt) bannerUploadFailed = false;
  });
  if (fileInput) fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > 3500000) {
      if (statusEl) statusEl.textContent = 'Gambar terlalu besar — maks ~3,5 MB.';
      return;
    }
    /* Pratinjau lokal saja (FileReader TIDAK dipakai untuk unggah —
       file asli dikirim langsung sebagai multipart). */
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (previewEl) previewEl.innerHTML = '<img src="' + escHtml(dataUrl) + '" alt="" style="max-width:100%;max-height:160px;border-radius:8px">';
    };
    reader.readAsDataURL(f);
    /* Unggah langsung dengan XHR multipart ke Storage — fetch tidak
       punya event progres unggahan. Header auth SAMA seperti rest():
       apikey bila diisi + JWT sesi. FormData hanya berisi field `file`
       (File asli, bukan base64). */
    const fdUp = new FormData();
    fdUp.append('file', f, f.name);
    const xhr = new XMLHttpRequest();
    setUploadLock(true);
    bannerUploadFailed = false;
    setProgress(0);
    if (statusEl) statusEl.textContent = 'Mengunggah ' + f.name + '… 0%';
    xhr.open('POST', FB_BASE + '/storage/v1/' + FB_REF + '/buckets/covers/upload', true);
    if (FB_APIKEY) xhr.setRequestHeader('apikey', FB_APIKEY);
    const session = getSession();
    if (session && session.token) xhr.setRequestHeader('Authorization', 'Bearer ' + session.token);
    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable) return;
      const pct = Math.round((ev.loaded / ev.total) * 100);
      setProgress(pct);
      if (statusEl) statusEl.textContent = 'Mengunggah ' + f.name + '… ' + pct + '%';
    };
    xhr.onload = () => {
      setUploadLock(false);
      setProgress(null);
      let up = null;
      try { up = JSON.parse(xhr.responseText || '{}'); } catch (e) { up = null; }
      if (xhr.status < 200 || xhr.status >= 300) {
        bannerUploadFailed = true;
        bannerFailedUrlAt = urlInput ? urlInput.value : '';
        if (statusEl) statusEl.textContent = 'Gagal mengunggah: ' + ((up && up.error) || ('HTTP ' + xhr.status)) + ' — coba tempel URL manual di bawah.';
        return;
      }
      /* Respons Storage: { path, url, size, mime } — url RELATIF tanpa
         host, path = nama akhir sesudah rename duplikat (file-2.png…).
         Jangan konstruksi manual `prefix + filename`: prefix
         'banners/' tidak ada di Storage. */
      const relUrl = up && up.url ? String(up.url) : '';
      const storedPath = up && up.path ? String(up.path) : '';
      const absUrl = relUrl
        ? (relUrl.indexOf('http') === 0 ? relUrl : FB_BASE + (relUrl.charAt(0) === '/' ? relUrl : '/' + relUrl))
        : '';
      if (!absUrl) {
        bannerUploadFailed = true;
        bannerFailedUrlAt = urlInput ? urlInput.value : '';
        if (statusEl) statusEl.textContent = 'Gagal mengunggah: server tidak mengembalikan URL gambar — coba tempel URL manual di bawah.';
        return;
      }
      bannerUploadFailed = false;
      if (urlInput) urlInput.value = absUrl;
      if (statusEl) {
        const renamed = storedPath && storedPath !== f.name;
        statusEl.textContent = renamed
          ? 'Gambar terunggah — disimpan sebagai ' + storedPath + ' (nama sudah ada), URL terisi otomatis.'
          : 'Gambar terunggah — URL terisi otomatis.';
      }
    };
    xhr.onerror = () => {
      setUploadLock(false);
      setProgress(null);
      bannerUploadFailed = true;
      bannerFailedUrlAt = urlInput ? urlInput.value : '';
      if (statusEl) statusEl.textContent = 'Gagal mengunggah: jaringan/server tidak merespons — coba tempel URL manual di bawah.';
    };
    xhr.send(fdUp);
  });
  $('#cancelBanner').addEventListener('click', closeModal);
  $('#bannerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    /* Jangan simpan selagi unggahan gambar masih berjalan — URL baru
       belum terisi, submit akan menyimpan URL lama. */
    if (bannerUploading) {
      toast('Tunggu unggahan gambar selesai…', true);
      return;
    }
    /* Unggahan terakhir gagal dan URL tidak diubah manual sesudahnya —
       jangan biarkan toast sukses menutupi kegagalan upload. */
    if (bannerUploadFailed) {
      toast('Unggahan gambar gagal — tempel URL gambar manual atau pilih ulang gambar sebelum menyimpan.', true);
      return;
    }
    const fd = new FormData(e.target);
    const kind = isEdit ? item.kind : fd.get('kind');
    const body = {
      kind,
      placement: fd.get('placement') || 'home',
      title: fd.get('title'),
      badge: fd.get('badge') || '',
      subtitle: fd.get('subtitle') || '',
      description: fd.get('description') || '',
      image_url: fd.get('image_url') || '',
      btn1_text: fd.get('btn1_text') || '',
      btn1_target: fd.get('btn1_target') || 'tulis',
      btn2_text: fd.get('btn2_text') || '',
      btn2_target: fd.get('btn2_target') || 'event',
      sort_order: Number(fd.get('sort_order')) || 0,
      is_active: fd.get('is_active') === 'on',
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
/* Masuk (login email ForgeBase bila belum ada sesi). */
enterApp();
