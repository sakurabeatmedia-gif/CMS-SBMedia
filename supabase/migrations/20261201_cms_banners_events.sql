-- ============================================================
-- CMS SB Media — migrasi v0.2 (20261201_cms_banners_events.sql)
-- Menutup celah G1–G4 (backend saja):
--   G1: tabel cms_banners + cms_events (konten per situs).
--   G2: tabel cms_sessions (sesi admin hasil login Google).
--   G3/G4: (kode Edge Function, lihat index.ts)
--
-- CATATAN KEAMANAN (baca dulu):
-- - Kredensial situs (URL + anon key Supabase tiap situs) TIDAK
--   disimpan di sini. TIDAK ada kolom url/key/secret di tabel mana pun.
-- - RLS aktif di semua tabel; policy USING (false) seperti tabel CMS
--   lain — akses hanya lewat Edge Function cms-api yang memakai
--   service_role key (service_role melewati RLS).
-- - Token sesi disimpan HANYA sebagai hash SHA-256 (kolom token_hash).
--   Token mentah ("cms_" + 24 byte acak) TIDAK PERNAH disimpan di DB,
--   mengikuti pola "sess_" Nara Novel (tabel sessions + hash SHA-256).
--   Pilihan desain: reuse pola Nara Novel (hash saja, tanpa RPC
--   SECURITY DEFINER) karena Edge Function CMS adalah satu-satunya
--   penulis/pembaca tabel ini dan sudah memakai service_role; RPC
--   tambahan tidak memberi perlindungan ekstra di sini.
-- - Jangan simpan kata sandi / client secret Google di file/migrasi
--   mana pun. GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET hanya ada
--   sebagai SECRETS Edge Function (Deno.env).
-- ============================================================

-- ---------- cms_banners: banner per situs ----------
create table if not exists public.cms_banners (
  id          uuid primary key default gen_random_uuid(),
  site_slug   text not null,
  title       text not null,
  description text,
  image_url   text,
  link_url    text,
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  starts_at   timestamptz,
  ends_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.cms_banners is
  'Banner per situs CMS (site_slug menandai pemiliknya). Ditulis/dibaca hanya lewat Edge Function cms-api (service_role). Kolom image_url/link_url hanya URL https biasa — bukan kredensial.';

create index if not exists idx_cms_banners_site_slug   on public.cms_banners (site_slug);
create index if not exists idx_cms_banners_site_active on public.cms_banners (site_slug, is_active, sort_order);

-- ---------- cms_events: event per situs ----------
create table if not exists public.cms_events (
  id          uuid primary key default gen_random_uuid(),
  site_slug   text not null,
  title       text not null,
  description text,
  image_url   text,
  link_url    text,
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  starts_at   timestamptz,
  ends_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.cms_events is
  'Event per situs CMS (site_slug menandai pemiliknya). Ditulis/dibaca hanya lewat Edge Function cms-api (service_role).';

create index if not exists idx_cms_events_site_slug   on public.cms_events (site_slug);
create index if not exists idx_cms_events_site_active on public.cms_events (site_slug, is_active, sort_order);

-- ---------- cms_sessions: sesi admin hasil login Google ----------
-- Satu baris per login. Token mentah TIDAK disimpan — hanya hash
-- SHA-256-nya (lihat createCmsSession/verifyCmsSession di index.ts).
-- Kedaluwarsa: 7 hari sejak dibuat (SESSION_TTL_MS di Edge Function).
create table if not exists public.cms_sessions (
  id          uuid primary key default gen_random_uuid(),
  admin_email text not null,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

comment on table public.cms_sessions is
  'Sesi admin CMS dari login Google (OAuth). Hanya hash SHA-256 token yang disimpan (token_hash); token mentah "cms_..." hanya diketahui pemegangnya dan tidak pernah ditulis ke DB. Kedaluwarsa 7 hari. Akses hanya lewat Edge Function cms-api (service_role).';
comment on column public.cms_sessions.token_hash is
  'Hash SHA-256 (hex) dari token sesi "cms_...". JANGAN isi dengan token mentah.';

create index if not exists idx_cms_sessions_token_hash  on public.cms_sessions (token_hash);
create index if not exists idx_cms_sessions_expires_at  on public.cms_sessions (expires_at);

-- ---------- Row Level Security ----------
-- Prinsip sama seperti tabel CMS lain: TIDAK ADA akses langsung dari
-- browser/klien. Semua akses hanya lewat Edge Function cms-api yang
-- memakai service_role key. Policy sengaja menolak authenticated
-- dan anon (USING (false)) supaya query langsung via PostgREST ditolak.
alter table public.cms_banners  enable row level security;
alter table public.cms_events   enable row level security;
alter table public.cms_sessions enable row level security;

drop policy if exists cms_banners_no_direct_access  on public.cms_banners;
drop policy if exists cms_events_no_direct_access   on public.cms_events;
drop policy if exists cms_sessions_no_direct_access on public.cms_sessions;

create policy cms_banners_no_direct_access on public.cms_banners
  for all using (false) with check (false);
create policy cms_events_no_direct_access on public.cms_events
  for all using (false) with check (false);
create policy cms_sessions_no_direct_access on public.cms_sessions
  for all using (false) with check (false);
