-- ============================================================
-- CMS SB Media — migrasi awal (20261201_cms_init.sql)
-- Proyek Supabase BARU khusus CMS (bukan proyek Nara Novel).
-- Satu CMS, banyak situs. Satu panel, satu login, pengalih situs.
-- Situs pertama: Nara Novel (slug: nara_novel).
-- ============================================================
-- CATATAN KEAMANAN (baca dulu):
-- Kredensial situs (URL + anon key Supabase tiap situs) TIDAK
-- disimpan di sini. TIDAK ada kolom url/key/secret di tabel mana pun.
-- Kredensial dibaca Edge Function cms-api dari SECRETS server
-- (Deno.env): SITE_<SLUG_UPPER>_URL dan SITE_<SLUG_UPPER>_ANON_KEY
-- contoh: SITE_NARA_NOVEL_URL, SITE_NARA_NOVEL_ANON_KEY.
-- Tabel cms_sites hanya menyimpan METADATA (slug, nama, domain, jenis).
-- Jangan pernah menambahkan kolom kredensial ke tabel ini.
--
-- CATATAN LAIN:
-- - JANGAN verifikasi PBKDF2 di SQL (pernah timeout PostgREST ~8 detik).
--   Verifikasi kata sandi / token dilakukan di Edge Function, bukan di SQL.
-- - Jangan simpan kata sandi di file/migrasi mana pun.
-- ============================================================

-- ---------- cms_sites: metadata situs yang dikelola CMS ----------
create table if not exists public.cms_sites (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,
  name       text not null,
  domain     text,
  site_type  text not null default 'lainnya'
             check (site_type in ('novel', 'blog', 'game', 'lainnya')),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

comment on table public.cms_sites is
  'Metadata situs yang dikelola CMS multi-situs. HANYA metadata — kredensial (URL + anon key) disimpan sebagai secrets Edge Function SITE_<SLUG>_URL / SITE_<SLUG>_ANON_KEY, bukan di tabel ini.';
comment on column public.cms_sites.slug is 'Slug unik, huruf kecil + underscore, contoh: nara_novel. Dipakai untuk nama secret SITE_<SLUG_UPPER>_URL.';
comment on column public.cms_sites.site_type is 'Jenis situs: novel | blog | game | lainnya.';

create index if not exists idx_cms_sites_slug      on public.cms_sites (slug);
create index if not exists idx_cms_sites_is_active on public.cms_sites (is_active);

-- Seed: situs pertama — Nara Novel.
insert into public.cms_sites (slug, name, domain, site_type, is_active)
values ('nara_novel', 'Nara Novel', 'novel.sbmedia.my.id', 'novel', true)
on conflict (slug) do nothing;

-- ---------- cms_admins: siapa yang boleh masuk CMS ----------
create table if not exists public.cms_admins (
  id           uuid primary key default gen_random_uuid(),
  email        text not null unique,
  display_name text,
  created_at   timestamptz not null default now()
);

comment on table public.cms_admins is
  'Daftar admin CMS. Admin ditentukan dari EMAIL (bukan username). Saat ini hanya satu admin: dewikarina036@gmail.com. Edge Function memeriksa email dari token Supabase Auth terhadap ADMIN_EMAIL / tabel ini.';

create index if not exists idx_cms_admins_email on public.cms_admins (email);

-- Seed: satu-satunya admin.
insert into public.cms_admins (email, display_name)
values ('dewikarina036@gmail.com', 'Dewi Karina')
on conflict (email) do nothing;

-- ---------- cms_audit_log: jejak semua aksi admin ----------
create table if not exists public.cms_audit_log (
  id          uuid primary key default gen_random_uuid(),
  admin_email text not null,
  action      text not null,
  site_slug   text,
  target_type text,
  target_id   text,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

comment on table public.cms_audit_log is
  'Jejak audit semua aksi admin lewat Edge Function cms-api (approve/reject kontrak, hapus/mute chat, resolve laporan, tambah situs, dst). Ditulis oleh Edge Function memakai service_role key. Jangan pernah isi kolom ini dengan secret/kata sandi.';
comment on column public.cms_audit_log.detail is 'Detail aksi sebagai JSON (mis. {status:"approved"}). Dilarang berisi kredensial.';

create index if not exists idx_cms_audit_log_admin_email on public.cms_audit_log (admin_email);
create index if not exists idx_cms_audit_log_site_slug   on public.cms_audit_log (site_slug);
create index if not exists idx_cms_audit_log_action      on public.cms_audit_log (action);
create index if not exists idx_cms_audit_log_created_at  on public.cms_audit_log (created_at desc);

-- ---------- Row Level Security ----------
-- Prinsip: TIDAK ADA akses langsung dari browser/klien ke tabel ini.
-- Semua akses hanya lewat Edge Function cms-api yang memakai
-- service_role key (service_role melewati RLS). Policy di bawah ini
-- sengaja menolak authenticated dan anon (USING (false)) supaya
-- kalau ada yang mencoba query langsung via PostgREST, ditolak.
alter table public.cms_sites     enable row level security;
alter table public.cms_admins    enable row level security;
alter table public.cms_audit_log enable row level security;

drop policy if exists cms_sites_no_direct_access     on public.cms_sites;
drop policy if exists cms_admins_no_direct_access    on public.cms_admins;
drop policy if exists cms_audit_log_no_direct_access on public.cms_audit_log;

-- Akses hanya lewat Edge Function (service_role). Klien langsung ditolak.
create policy cms_sites_no_direct_access on public.cms_sites
  for all using (false) with check (false);
create policy cms_admins_no_direct_access on public.cms_admins
  for all using (false) with check (false);
create policy cms_audit_log_no_direct_access on public.cms_audit_log
  for all using (false) with check (false);
