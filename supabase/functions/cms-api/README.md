# cms-api — Edge Function backend CMS multi-situs SB Media

Backend saja. Frontend ada di `index.html` / `app.js` / `style.css` (bukan di folder ini).

## Cara kerja singkat

- Satu CMS, banyak situs. Satu login admin (`ADMIN_EMAIL`).
- Semua request (kecuali `GET /health`) wajib membawa header
  `Authorization: Bearer <token>` — token sesi Supabase Auth proyek CMS.
  Email dari token harus sama dengan `ADMIN_EMAIL`, kalau tidak: 403.
- Kredensial tiap situs (URL + anon key Supabase situs itu) **hanya**
  dibaca dari secrets server: `SITE_<SLUG_UPPER>_URL` /
  `SITE_<SLUG_UPPER>_ANON_KEY`. Contoh: `SITE_NARA_NOVEL_URL`.
  Tabel `cms_sites` hanya menyimpan metadata — jangan taruh key di DB.
- Setiap aksi admin (approve/reject kontrak, hapus/mute chat, resolve
  laporan, tambah situs) ditulis ke `cms_audit_log`.

## Secrets yang harus disetel

```bash
supabase secrets set \
  SUPABASE_URL="https://<ref-proyek-CMS>.supabase.co" \
  SUPABASE_ANON_KEY="<anon key proyek CMS>" \
  SUPABASE_SERVICE_ROLE_KEY="<service_role key proyek CMS>" \
  ADMIN_EMAIL="dewikarina036@gmail.com" \
  SITE_NARA_NOVEL_URL="https://omjfsrkzhmmfwxhrpvww.supabase.co" \
  SITE_NARA_NOVEL_ANON_KEY="<anon key proyek Nara Novel>"
# Login Google (v0.2) — dari Google Cloud Console, OAuth client tipe Web;
# redirect URI yang didaftarkan HARUS sama dengan GOOGLE_REDIRECT_URI.
supabase secrets set \
  GOOGLE_CLIENT_ID="<client id OAuth Web>" \
  GOOGLE_CLIENT_SECRET="<client secret OAuth Web>" \
  GOOGLE_REDIRECT_URI="https://cms.sbmedia.my.id/auth/callback"
# Tambah situs baru: SITE_<SLUG_UPPER>_URL + SITE_<SLUG_UPPER>_ANON_KEY
# Demo lokal saja (JANGAN di produksi): CMS_DEMO_AUTH=true
```

Dapatkan nilai proyek CMS dari Dashboard Supabase proyek CMS baru
(Settings → API). Nilai Nara Novel dari proyek `omjfsrkzhmmfwxhrpvww`.

## Deploy

```bash
cd ~/workspace/cms-sbmedia
supabase link --project-ref <ref-proyek-CMS>
supabase db push            # jalankan migrasi 20261201_cms_init.sql
supabase functions deploy cms-api
```

## Cek

```bash
curl https://<ref-proyek-CMS>.supabase.co/functions/v1/cms-api/health
# {"ok":true,"service":"cms-api",...}

curl https://<ref-proyek-CMS>.supabase.co/functions/v1/cms-api/sites \
  -H "Authorization: Bearer <token admin>"
```

## Endpoint

| Method | Rute | Keterangan |
|---|---|---|
| GET | `/health` | Tanpa auth |
| GET | `/auth/google/url?state=...` | Tanpa auth; URL authorize Google. 501 `{error:"google_oauth_not_configured"}` bila secrets Google belum disetel |
| GET | `/auth/google/callback?code=&state=` | Tanpa auth; tukar code -> verifikasi id_token -> tolak bila email != ADMIN_EMAIL -> kembalikan `{token:"cms_...", email, expires_at}` (sesi 7 hari, hash disimpan di `cms_sessions`) |
| GET | `/sites` | Daftar situs (dari `cms_sites`) |
| POST | `/sites` | Tambah metadata situs `{slug, name, domain, site_type}` |
| GET | `/sites/:slug/stats` | Hitung novels/authors/chapters/kontrak pending |
| GET | `/sites/:slug/activity` | 50 aktivitas terakhir situs dari `cms_audit_log` (site tidak ada -> `[]`) |
| GET | `/activity?site=<slug>` | Sama; tanpa `site` = 50 aktivitas terakhir semua situs |
| GET | `/sites/:slug/banners` | Daftar banner situs (urut `sort_order`, lalu terbaru) |
| POST | `/sites/:slug/banners` | Tambah banner `{title, description?, image_url?, link_url?, sort_order?, is_active?, starts_at?, ends_at?}` |
| PATCH | `/sites/:slug/banners/:id` | Ubah banner (field yang dikirim saja) |
| DELETE | `/sites/:slug/banners/:id` | Hapus banner |
| GET | `/sites/:slug/events` | Daftar event situs |
| POST | `/sites/:slug/events` | Tambah event (body sama seperti banner) |
| PATCH | `/sites/:slug/events/:id` | Ubah event |
| DELETE | `/sites/:slug/events/:id` | Hapus event |
| GET | `/sites/:slug/table/:table` | Proxy baca (whitelist: novels, chapters, authors, contract_applications, chat_messages, reports, coin_transactions). `coin_transactions` defensif: baris apa adanya + `warnings[]` kolom yang hilang |
| GET | `/contracts/pending?site=nara_novel` | Kontrak pending (+ judul novel & nama author bila bisa) |
| POST | `/contracts/:id/approve` | `status=approved`, `reviewed_by/at` |
| POST | `/contracts/:id/reject` | `status=rejected`, `reviewed_by/at` |
| POST | `/chat/:id/delete` | Soft-delete lalu fallback hard-delete |
| POST | `/chat/:id/mute` | Body `{hours: 1–720}`; 501 jujur bila tabel `chat_mutes` tak ada |
| GET | `/reports?site=nara_novel` | Daftar laporan |
| POST | `/reports/:id/resolve` | `status=resolved`, `resolved_by/at` |
| POST | `/reports/:id/reject` | `status=rejected`, `resolved_by/at` |

Semua error berbentuk `{ok:false, error:"..."}`. Secret tidak pernah
muncul di respons atau pesan error.
