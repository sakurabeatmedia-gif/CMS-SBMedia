-- Migrasi 3 — CMS SB Media: GRANT ke service_role untuk semua tabel CMS.
--
-- Masalah (log Edge Function cms-api, 2026-12-01):
--   login Google gagal dengan "gagal simpan sesi: 403 permission denied
--   for table cms_sessions" (kode 42501, hint: GRANT SELECT, INSERT ON
--   public.cms_sessions TO service_role).
--
-- Penyebab: migrasi 1 (20261201_cms_init.sql) dan migrasi 2
-- (20261201_cms_banners_events.sql) membuat tabel + mengaktifkan RLS +
-- policy USING (false), tapi TIDAK PERNAH memberi GRANT ke role
-- service_role. Di Postgres, RLS yang di-bypass service_role HANYA
-- melewati policy — hak akses tabel (GRANT) tetap harus ada. Tanpa
-- GRANT ini, Edge Function yang memakai service_role key tidak bisa
-- SELECT/INSERT/UPDATE/DELETE ke tabel CMS sama sekali, jadi login
-- (simpan sesi), audit log, banner, event, dan baca situs/admin
-- semuanya gagal 403. Ini mengenai SEMUA tabel cms_*, bukan cuma
-- cms_sessions.
--
-- Perbaikan: beri GRANT ke service_role saja. RLS/policy TIDAK diubah
-- (policy USING (false) tetap menolak akses langsung), dan TIDAK ada
-- hak untuk anon/authenticated — browser langsung tetap ditolak.
-- Idempotent: GRANT boleh dijalankan berulang kali.

grant select, insert, update, delete on table
  public.cms_sites,
  public.cms_admins,
  public.cms_audit_log,
  public.cms_banners,
  public.cms_events,
  public.cms_sessions
to service_role;
