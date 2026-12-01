// ============================================================
// cms-api — Edge Function backend CMS multi-situs SB Media
// Deno (Supabase Edge Functions). Tanpa dependensi npm berat:
// hanya fetch global + Deno.env, supaya `deno check` lolos dan
// deploy cepat. Tidak ada import supabase-js.
//
// KEAMANAN — BACA DULU:
// - SEMUA key (anon key + URL Supabase tiap situs) disimpan di sisi
//   server sebagai SECRETS Edge Function (Deno.env), BUKAN di HTML/JS,
//   BUKAN plaintext di tabel DB. Tabel cms_sites hanya menyimpan
//   metadata (slug, nama, domain, jenis).
// - Kredensial per situs dibaca dari secret bernama:
//     SITE_<SLUG_UPPER>_URL dan SITE_<SLUG_UPPER>_ANON_KEY
//   contoh: SITE_NARA_NOVEL_URL, SITE_NARA_NOVEL_ANON_KEY.
//   Slug "nara_novel" -> prefix "NARA_NOVEL".
// - Secrets CMS sendiri: SUPABASE_URL, SUPABASE_ANON_KEY (untuk
//   verifikasi token Auth), SUPABASE_SERVICE_ROLE_KEY (untuk baca
//   cms_sites + tulis cms_audit_log), ADMIN_EMAIL.
// - JANGAN verifikasi PBKDF2 di SQL (pernah timeout PostgREST ~8 detik).
//   Token diverifikasi lewat Supabase Auth API, bukan di SQL.
// - Jangan pernah membocorkan secret di respons / pesan error / log.
// - Admin SATU akun: email Google dewikarina036@gmail.com.
//   Hanya email itu admin (ADMIN_EMAIL, default dewikarina036@gmail.com).
// ============================================================

const ADMIN_EMAIL_DEFAULT = "dewikarina036@gmail.com";

// Origin yang diizinkan CORS. Produksi: https://panel-acak.sbmedia.my.id
// (cms.sbmedia.my.id lama tetap diizinkan).
// localhost/127.0.0.1:8000 hanya untuk demo lokal.
const ALLOWED_ORIGINS = new Set([
  "https://panel-acak.sbmedia.my.id",
  "https://cms.sbmedia.my.id",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
]);

const TABLE_WHITELIST = new Set([
  "novels",
  "chapters",
  "authors",
  "contract_applications",
  "chat_messages",
  "reports",
  "coin_transactions",
  "coin_wallets",
  "author_royalties",
]);

// ---------- util ----------

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allow = ALLOWED_ORIGINS.has(origin)
    ? origin
    : "https://panel-acak.sbmedia.my.id";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-demo-admin",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Vary": "Origin",
  };
}

function json(
  req: Request,
  status: number,
  body: unknown,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}

function err(req: Request, status: number, message: string): Response {
  return json(req, status, { ok: false, error: message });
}

function getEnv(name: string): string {
  return (Deno.env.get(name) ?? "").trim();
}

function adminEmail(): string {
  return getEnv("ADMIN_EMAIL") || ADMIN_EMAIL_DEFAULT;
}

// ---------- sesi admin CMS (token "cms_...") ----------
// Pola yang dipakai ulang dari Nara Novel (tabel `sessions` di sana):
// token = "cms_" + 24 byte acak (hex), disimpan di tabel cms_sessions
// HANYA sebagai hash SHA-256 — token mentah tidak pernah ditulis ke DB.
// Bedanya dengan Nara Novel: tidak ada RPC SECURITY DEFINER, karena
// Edge Function CMS adalah satu-satunya pembaca/penulis tabel ini dan
// sudah memakai service_role key; RPC tambahan tidak memberi
// perlindungan ekstra di sini. TTL 7 hari (admin, bukan pembaca 30 hari).
const CMS_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Buat sesi admin baru; kembalikan token mentah + tanggal kedaluwarsa. */
async function createCmsSession(
  email: string,
): Promise<{ token: string; expiresAt: string } | null> {
  const base = cmsRestBase();
  const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) {
    console.error(
      "[cms-api] sesi gagal dibuat: SUPABASE_SERVICE_ROLE_KEY belum disetel",
    );
    return null;
  }
  const token = "cms_" + randomHex(24);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + CMS_SESSION_TTL_MS).toISOString();
  try {
    const res = await fetch(`${base}/cms_sessions`, {
      method: "POST",
      headers: cmsServiceHeaders(),
      body: JSON.stringify({
        admin_email: email,
        token_hash: tokenHash,
        expires_at: expiresAt,
      }),
    });
    if (!res.ok) {
      console.error(
        "[cms-api] gagal simpan sesi:",
        res.status,
        await res.text(),
      );
      return null;
    }
  } catch (e) {
    console.error("[cms-api] gagal simpan sesi:", e);
    return null;
  }
  return { token, expiresAt };
}

/** Verifikasi token "cms_...": kembalikan email admin bila sesi ada dan belum kedaluwarsa. */
async function verifyCmsSession(token: string): Promise<string | null> {
  const base = cmsRestBase();
  const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) return null;
  const tokenHash = await sha256Hex(token);
  let res: Response;
  try {
    res = await fetch(
      `${base}/cms_sessions?select=admin_email,expires_at&token_hash=eq.${
        encodeURIComponent(tokenHash)
      }&limit=1`,
      { headers: cmsServiceHeaders() },
    );
  } catch (e) {
    console.error("[cms-api] gagal verifikasi sesi cms_:", e);
    return null;
  }
  if (!res.ok) return null;
  let rows: { admin_email?: string; expires_at?: string }[];
  try {
    rows = (await res.json()) as {
      admin_email?: string;
      expires_at?: string;
    }[];
  } catch {
    return null;
  }
  const row = Array.isArray(rows) ? rows[0] : undefined;
  if (!row || !row.admin_email) return null;
  if (!row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) {
    // Sesi kedaluwarsa: hapus barisnya (best-effort, jangan gagalkan request).
    try {
      await fetch(
        `${base}/cms_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`,
        { method: "DELETE", headers: cmsServiceHeaders() },
      );
    } catch { /* abaikan */ }
    return null;
  }
  return row.admin_email;
}

// ---------- login Google (OAuth 2.0 Authorization Code Flow) ----------
// Pola yang dipakai ulang dari Nara Novel (GET /api/auth/google/url +
// POST /api/auth/google di sana): id_token TIDAK PERNAH dipercaya
// mentah-mentah — dicek lewat endpoint tokeninfo Google (aud harus sama
// dengan GOOGLE_CLIENT_ID, iss harus Google, exp belum lewat, email
// harus terverifikasi). Bedanya: CMS hanya menerima SATU email admin
// (ADMIN_EMAIL); akun Google lain ditolak 403, dan sesi yang dibuat
// adalah token "cms_..." (bukan "sess_...").
// Redirect URI default: https://panel-acak.sbmedia.my.id/ —
// Google mengembalikan ?code=...&state=... ke root, dan index.html
// yang menangani callback itu (tidak ada halaman statis /auth/callback
// di repo). Secrets GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET /
// GOOGLE_REDIRECT_URI hanya dibaca dari Deno.env; TIDAK ADA nilai
// secret di file ini.

function googleRedirectUri(): string {
  return getEnv("GOOGLE_REDIRECT_URI") ||
    "https://panel-acak.sbmedia.my.id/";
}

function googleAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: getEnv("GOOGLE_CLIENT_ID"),
    redirect_uri: googleRedirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + params.toString();
}

type GoogleProfile = { sub: string; email: string; name: string };

async function verifyGoogleIdToken(
  idToken: string,
): Promise<GoogleProfile | null> {
  let res: Response;
  try {
    res = await fetch(
      "https://oauth2.googleapis.com/tokeninfo?id_token=" +
        encodeURIComponent(idToken),
    );
  } catch {
    return null;
  }
  if (!res.ok) return null;
  let info: Record<string, unknown>;
  try {
    info = await res.json() as Record<string, unknown>;
  } catch {
    return null;
  }
  if (info.aud !== getEnv("GOOGLE_CLIENT_ID")) return null;
  const iss = String(info.iss || "");
  if (iss !== "https://accounts.google.com" && iss !== "accounts.google.com") {
    return null;
  }
  const exp = Number(info.exp) || 0;
  if (exp * 1000 <= Date.now()) return null;
  // tokeninfo memakai "email_verified"; userinfo memakai "verified_email".
  // Email WAJIB terverifikasi — bila status verifikasi tidak ada atau
  // "false", token ditolak.
  const verified = info.email_verified !== undefined
    ? info.email_verified
    : info.verified_email;
  if (verified === undefined || String(verified) !== "true") return null;
  const sub = String(info.sub || "");
  const email = String(info.email || "");
  if (!sub || !email) return null;
  return { sub, email, name: String(info.name || "") };
}

// ---------- auth admin ----------

interface AdminCtx {
  email: string;
}

/**
 * requireAdmin(req): verifikasi bahwa pemanggil adalah admin CMS.
 * Dua bentuk token diterima (keduanya Bearer):
 *  1. Token sesi CMS "cms_..." (hasil login Google via
 *     GET /auth/google/callback) — diverifikasi ke tabel cms_sessions
 *     (hash SHA-256, kedaluwarsa 7 hari).
 *  2. Token sesi Supabase Auth CMS — diverifikasi dengan memanggil
 *     Supabase Auth CMS: GET <SUPABASE_URL>/auth/v1/user.
 * Ambil email; tolak 401 bila tanpa token / token tidak valid,
 * tolak 403 bila email != ADMIN_EMAIL.
 *
 * MODE DEMO (HANYA untuk demo lokal):
 * Bila env CMS_DEMO_AUTH=true, izinkan header
 *   X-Demo-Admin: dewikarina036@gmail.com
 * tanpa token. INI HARUS MATI DI PRODUKSI (jangan set CMS_DEMO_AUTH
 * di secrets produksi). Demo ini ada supaya panel bisa dicoba lokal
 * sebelum proyek Supabase CMS + Auth selesai disiapkan.
 */
async function requireAdmin(
  req: Request,
): Promise<{ admin: AdminCtx } | { response: Response }> {
  // --- Mode demo lokal (MATI di produksi) ---
  if (getEnv("CMS_DEMO_AUTH") === "true") {
    const demo = (req.headers.get("x-demo-admin") ?? "").trim().toLowerCase();
    if (demo === adminEmail().toLowerCase()) {
      console.log("[cms-api] demo auth dipakai untuk", demo);
      return { admin: { email: demo } };
    }
    // Bila header demo tidak cocok, lanjut ke verifikasi token normal.
  }

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) {
    return { response: err(req, 401, "Token tidak ada. Silakan login dulu.") };
  }

  // --- Token sesi CMS "cms_..." (login Google) ---
  if (token.startsWith("cms_")) {
    const email = await verifyCmsSession(token);
    if (!email) {
      return {
        response: err(req, 401, "Sesi tidak valid atau sudah berakhir."),
      };
    }
    if (email.trim().toLowerCase() !== adminEmail().toLowerCase()) {
      console.log("[cms-api] akses ditolak untuk email non-admin:", email);
      return { response: err(req, 403, "Bukan admin CMS.") };
    }
    return { admin: { email: email.trim().toLowerCase() } };
  }

  // --- Token sesi Supabase Auth CMS ---
  const supabaseUrl = getEnv("SUPABASE_URL");
  const anonKey = getEnv("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    console.error("[cms-api] SUPABASE_URL / SUPABASE_ANON_KEY belum disetel");
    return { response: err(req, 500, "Konfigurasi server belum lengkap.") };
  }

  let res: Response;
  try {
    res = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
      },
    });
  } catch (e) {
    console.error("[cms-api] gagal menghubungi Auth:", e);
    return { response: err(req, 502, "Gagal memverifikasi sesi login.") };
  }

  if (!res.ok) {
    return { response: err(req, 401, "Sesi tidak valid atau sudah berakhir.") };
  }

  let user: { email?: string };
  try {
    user = (await res.json()) as { email?: string };
  } catch {
    return { response: err(req, 401, "Sesi tidak valid.") };
  }

  const email = (user.email ?? "").trim().toLowerCase();
  if (!email) {
    return { response: err(req, 401, "Sesi tidak valid.") };
  }
  if (email !== adminEmail().toLowerCase()) {
    console.log("[cms-api] akses ditolak untuk email non-admin:", email);
    return { response: err(req, 403, "Bukan admin CMS.") };
  }
  return { admin: { email } };
}

// ---------- kredensial situs (dari secrets, bukan DB) ----------

interface SiteCredentials {
  url: string;
  anonKey: string;
  /** Key service_role situs (opsional). Dipakai server-side saja bila ada,
      supaya proxy bisa membaca tabel yang RLS-nya menutup akses anon
      (mis. authors, contract_applications, reports, coin_transactions
      di Nara Novel). Tidak pernah dikirim ke browser. */
  serviceRoleKey?: string;
}

/** Key efektif untuk memanggil PostgREST situs: service_role bila ada,
    anon bila tidak. */
function siteEffectiveKey(creds: SiteCredentials): string {
  return creds.serviceRoleKey ?? creds.anonKey;
}

/**
 * siteCredentials(slug): baca kredensial situs dari secrets server.
 * Slug "nara_novel" -> SITE_NARA_NOVEL_URL / SITE_NARA_NOVEL_ANON_KEY,
 * plus opsional SITE_NARA_NOVEL_SERVICE_ROLE_KEY (bila disetel, proxy
 * memakai key itu agar bisa membaca tabel yang RLS-nya menutup anon;
 * ketiadaannya BUKAN error).
 * Return { error: "unknown_site" } bila slug tidak dikenal formatnya,
 * atau { error: "missing_secret" } bila secret belum disetel.
 * Pesan 500-nya jujur: "kredensial situs belum disetel sebagai secret".
 */
function siteCredentials(
  slug: string,
): { creds: SiteCredentials } | { error: "unknown_site" | "missing_secret" } {
  const clean = (slug ?? "").trim().toLowerCase();
  if (!/^[a-z0-9_]+$/.test(clean)) return { error: "unknown_site" };
  const prefix = `SITE_${clean.toUpperCase()}`;
  const url = getEnv(`${prefix}_URL`);
  const anonKey = getEnv(`${prefix}_ANON_KEY`);
  if (!url || !anonKey) return { error: "missing_secret" };
  const serviceRoleKey = getEnv(`${prefix}_SERVICE_ROLE_KEY`) || undefined;
  return {
    creds: {
      url: url.replace(/\/$/, ""),
      anonKey,
      ...(serviceRoleKey ? { serviceRoleKey } : {}),
    },
  };
}

// ---------- akses PostgREST CMS sendiri (service_role) ----------

function cmsRestBase(): string | null {
  const url = getEnv("SUPABASE_URL");
  if (!url) return null;
  return `${url.replace(/\/$/, "")}/rest/v1`;
}

function cmsServiceHeaders(): Record<string, string> {
  const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  };
}

/** Fetch generik ke PostgREST proyek CMS sendiri (service_role). */
async function cmsTableFetch(
  path: string,
  method: string,
  body?: unknown,
): Promise<{ status: number; data: unknown }> {
  const base = cmsRestBase();
  const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) {
    return {
      status: 500,
      data: { ok: false, error: "Konfigurasi server belum lengkap." },
    };
  }
  let res: Response;
  try {
    res = await fetch(`${base}/${path}`, {
      method,
      headers: cmsServiceHeaders(),
      body: method === "GET" || method === "DELETE"
        ? undefined
        : JSON.stringify(body ?? {}),
    });
  } catch (e) {
    console.error("[cms-api] cmsTableFetch gagal:", path, e);
    return {
      status: 502,
      data: { ok: false, error: "Gagal menghubungi database CMS." },
    };
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

// Skema coin_transactions Nara Novel: id/author_id/amount/source/
// ref_id/currency/created_at. Panel CMS menampilkan kolom
// date/user/type/detail — kolom-kolom itu DIPETAKAN dari skema Nara
// (bukan dihitung "yang hilang"): date <- created_at, user <-
// author_id, type/kind <- source, detail <- ref_id ?? source.
// Lalu user diperkaya dengan nama penulis (username/display_name)
// lewat lookup authors; author_id asli tetap tersimpan di baris.
// warnings hanya berisi kolom yang MASIH hilang setelah pemetaan
// (harusnya kosong untuk skema Nara). Lookup yang gagal tidak
// menggagalkan respons — baris kembali dengan user = author_id.
const COIN_DISPLAY_COLUMNS = ["date", "user", "type", "detail", "amount"];

async function normalizeCoinRows(
  site: string,
  data: unknown,
): Promise<{ rows: Record<string, unknown>[]; warnings: string[] }> {
  if (!Array.isArray(data)) {
    return { rows: [], warnings: ["unexpected_response"] };
  }
  const rows = data as Record<string, unknown>[];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    // Pemetaan dari skema Nara Novel ke kolom tampilan panel.
    if (r.date === undefined || r.date === null) r.date = r.created_at ?? null;
    if (r.user === undefined || r.user === null) r.user = r.author_id ?? null;
    if (r.type === undefined || r.type === null) r.type = r.source ?? null;
    if (r.kind === undefined || r.kind === null) r.kind = r.source ?? null;
    if (r.detail === undefined || r.detail === null) {
      r.detail = r.ref_id ?? r.source ?? null;
    }
    // currency dipertahankan apa adanya (koin/diamond).
  }
  // Perkaya user dengan nama penulis bila author_id-nya dikenal.
  try {
    const authorIds = [
      ...new Set(
        rows.map((r) => String(r.author_id ?? "")).filter(Boolean),
      ),
    ];
    if (authorIds.length) {
      const res = await proxyToSite(
        site,
        "authors",
        `select=id,username,display_name&id=in.(${authorIds.join(",")})`,
        "GET",
        null,
      );
      if (res.status < 400 && Array.isArray(res.data)) {
        const names = new Map<string, string>();
        for (const a of res.data as Record<string, unknown>[]) {
          const label = String(a.display_name ?? a.username ?? "").trim();
          if (label) names.set(String(a.id), label);
        }
        for (const r of rows) {
          const label = names.get(String(r.author_id ?? ""));
          // author_id asli tetap ada di baris; user diganti nama bila ketemu.
          if (label) r.user = label;
        }
      }
    }
  } catch (e) {
    console.error(
      "[cms-api] enrich nama penulis koin gagal, pakai author_id mentah:",
      e,
    );
  }
  const present = new Set<string>();
  for (const r of rows) {
    if (r && typeof r === "object") {
      for (const k of Object.keys(r)) present.add(k);
    }
  }
  // Petakan ref_id berpola "<uuid novel>:<nomor bab>" (sumber: RPC
  // unlock_chapter Nara, ref_id = novel_id || ':' || chapter_number)
  // menjadi teks "Judul Novel · Bab N" lewat SATU lookup novels.
  // ref_id tersimpan di DB TIDAK diubah — hanya kolom tampilan
  // `detail` yang diganti. Bila novel tidak ketemu: "Buka bab N".
  // Bila ref_id bukan pola itu, tampilkan label jenis dari source
  // (bukan ref_id mentah) — kecuali admin_grant, yang detail-nya
  // menjadi "Pemberian admin: <alasan dari ref_id>" (atau
  // "Pemberian admin" bila alasan kosong).
  const UUID_CHAPTER_RE =
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d+)$/i;
  const COIN_SOURCE_LABELS: Record<string, string> = {
    unlock_chapter: "Buka bab",
    mission_checkin: "Misi check-in",
    mission_read: "Misi baca",
    mission_like: "Misi like",
    mission_comment: "Misi komentar",
    referral: "Referral",
    referral_reward: "Referral",
    topup: "Top-up",
    top_up: "Top-up",
    admin_grant: "Pemberian admin",
    contract: "Kontrak",
    royalty: "Royalti",
  };
  try {
    const parsed: {
      row: Record<string, unknown>;
      novelId: string;
      n: string;
    }[] = [];
    for (const r of rows) {
      const ref = String(r.ref_id ?? "").trim();
      const m = UUID_CHAPTER_RE.exec(ref);
      if (m) parsed.push({ row: r, novelId: m[1], n: m[2] });
    }
    const titles = new Map<string, string>();
    if (parsed.length) {
      const novelIds = [...new Set(parsed.map((p) => p.novelId))];
      const res = await proxyToSite(
        site,
        "novels",
        `select=id,title&id=in.(${novelIds.join(",")})`,
        "GET",
        null,
      );
      if (res.status < 400 && Array.isArray(res.data)) {
        for (const n of res.data as Record<string, unknown>[]) {
          titles.set(String(n.id), String(n.title ?? ""));
        }
      }
    }
    for (const p of parsed) {
      const title = titles.get(p.novelId);
      p.row.detail = title ? `${title} · Bab ${p.n}` : `Buka bab ${p.n}`;
    }
    for (const r of rows) {
      if (parsed.some((p) => p.row === r)) continue;
      // admin_grant: ref_id menyimpan alasan pemberian admin (teks
      // manusiawi). Tampilkan "Pemberian admin: <alasan>"; bila
      // alasan kosong (baris lama tanpa ref_id), tampilkan
      // "Pemberian admin" — jangan pernah tampilkan string source
      // mentah "admin_grant" di kolom Detail.
      if (String(r.source ?? "") === "admin_grant") {
        const reason = String(r.ref_id ?? "").trim();
        r.detail = reason ? `Pemberian admin: ${reason}` : "Pemberian admin";
        continue;
      }
      const label = COIN_SOURCE_LABELS[String(r.source ?? "")] ??
        String(r.source ?? "");
      if (label) r.detail = label;
    }
  } catch (e) {
    console.error("[cms-api] petakan detail koin gagal:", e);
  }
  const missing = COIN_DISPLAY_COLUMNS.filter((c) => !present.has(c));
  if (missing.length) {
    console.log(
      "[cms-api] coin_transactions: kolom masih hilang setelah pemetaan:",
      missing.join(", "),
      "| kolom yang ada:",
      [...present].join(", ") || "(tidak ada baris)",
    );
  }
  return { rows, warnings: missing };
}

// ---------- validasi body banner/event ----------
// Field yang diizinkan: title (wajib saat POST), description, image_url,
// link_url, sort_order, is_active, starts_at, ends_at. Field lain diabaikan.
/* Validasi + normalisasi body banner/event untuk tabel SITUS
   (site_banners / site_events di proyek Nara — BUKAN tabel CMS).
   Banner: badge, title, subtitle, image_url (wajib saat buat),
   btn1_text/btn1_target, btn2_text/btn2_target (tujuan tombol hanya
   halaman internal situs). Event: title + body (isi event tampil di
   halaman Event DAN sebagai teks berjalan/ticker di beranda — judul
   + baris "Periode: ..." di body ikut terbaca ticker). Field lama
   (description/link_url/starts_at/ends_at) tidak ada di tabel situs
   dan diabaikan; description diterima sebagai alias subtitle/body. */
const BANNER_TARGETS = [
  "beranda",
  "jelajahi",
  "peringkat",
  "event",
  "tulis",
  "perpustakaan",
  "akun",
];
/* Penempatan banner: di mana banner tampil di situs. 'home' = carousel
   utama beranda; 'home-2' = banner kedua di beranda; sisanya = gambar
   header halaman terkait. Nilai lain ditolak ke 'home'. */
const BANNER_PLACEMENTS = [
  "home",
  "home-2",
  "jelajahi",
  "peringkat",
  "tulis",
  "perpustakaan",
  "akun",
  "event",
];
function parseBannerEventBody(
  body: Record<string, unknown>,
  requireTitle: boolean,
  kind: "banners" | "events",
): { data: Record<string, unknown> } | { error: string } {
  const data: Record<string, unknown> = {};
  if (body.title !== undefined || requireTitle) {
    const title = String(body.title ?? "").trim();
    if (!title) return { error: "Judul wajib diisi." };
    data.title = title.slice(0, 120);
  }
  if (body.sort_order !== undefined) {
    const n = Number(body.sort_order);
    if (!Number.isFinite(n)) return { error: "sort_order harus angka." };
    data.sort_order = Math.trunc(n);
  }
  if (body.is_active !== undefined) {
    data.is_active = body.is_active === true || body.is_active === "true";
  }
  if (kind === "banners") {
    if (body.badge !== undefined) {
      data.badge = String(body.badge ?? "").slice(0, 80);
    }
    if (body.subtitle !== undefined || body.description !== undefined) {
      data.subtitle = String(body.subtitle ?? body.description ?? "")
        .slice(0, 500);
    }
    if (body.image_url !== undefined || requireTitle) {
      const u = String(body.image_url ?? "").trim();
      if (!u) return { error: "URL gambar banner wajib diisi." };
      if (!/^https?:\/\//i.test(u)) {
        return { error: "URL gambar banner harus http(s)." };
      }
      data.image_url = u;
    }
    if (body.btn1_text !== undefined) {
      data.btn1_text = String(body.btn1_text ?? "").slice(0, 40);
    }
    if (body.btn1_target !== undefined) {
      const t = String(body.btn1_target ?? "").trim();
      data.btn1_target = BANNER_TARGETS.includes(t) ? t : "tulis";
    }
    if (body.btn2_text !== undefined) {
      data.btn2_text = String(body.btn2_text ?? "").slice(0, 40);
    }
    if (body.btn2_target !== undefined) {
      const t = String(body.btn2_target ?? "").trim();
      data.btn2_target = BANNER_TARGETS.includes(t) ? t : "event";
    }
    if (body.placement !== undefined) {
      const pl = String(body.placement ?? "").trim();
      data.placement = BANNER_PLACEMENTS.includes(pl) ? pl : "home";
    }
    if (requireTitle) {
      if (data.btn1_target === undefined) data.btn1_target = "tulis";
      if (data.btn2_target === undefined) data.btn2_target = "event";
      if (data.btn1_text === undefined) data.btn1_text = "";
      if (data.btn2_text === undefined) data.btn2_text = "";
      if (data.badge === undefined) data.badge = "";
      if (data.subtitle === undefined) data.subtitle = "";
      if (data.placement === undefined) data.placement = "home";
    }
  } else {
    if (body.body !== undefined || body.description !== undefined) {
      data.body = String(body.body ?? body.description ?? "").slice(0, 5000);
    }
    if (requireTitle && data.body === undefined) data.body = "";
  }
  return { data };
}
async function writeAudit(entry: {
  admin_email: string;
  action: string;
  site_slug?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  detail?: Record<string, unknown>;
}): Promise<void> {
  const base = cmsRestBase();
  const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) {
    console.error(
      "[cms-api] audit dilewati: SUPABASE_SERVICE_ROLE_KEY belum disetel",
    );
    return;
  }
  try {
    const res = await fetch(`${base}/cms_audit_log`, {
      method: "POST",
      headers: cmsServiceHeaders(),
      body: JSON.stringify({
        admin_email: entry.admin_email,
        action: entry.action,
        site_slug: entry.site_slug ?? null,
        target_type: entry.target_type ?? null,
        target_id: entry.target_id ?? null,
        detail: entry.detail ?? {},
      }),
    });
    if (!res.ok) {
      console.error(
        "[cms-api] gagal tulis audit:",
        res.status,
        await res.text(),
      );
    }
  } catch (e) {
    console.error("[cms-api] gagal tulis audit:", e);
  }
}

// ---------- proxy ke Supabase situs ----------

/**
 * proxyToSite: forward request ke PostgREST situs tujuan.
 * <site_url>/rest/v1/<table>?<queryString>, dengan apikey + Bearer key
 * situs itu (dari secret). Key yang dipakai adalah service_role bila
 * secret SITE_<SLUG>_SERVICE_ROLE_KEY ada, anon bila tidak — RLS Nara
 * Novel menutup akses anon untuk authors, contract_applications,
 * reports, dan coin_transactions, jadi tanpa service_role halaman
 * Penulis/Kontrak/Laporan/Koin tidak mendapat data nyata. Key hanya
 * hidup sebagai secret Edge Function dan tidak pernah dikirim ke browser.
 * Status + JSON dikembalikan apa adanya.
 * Jangan pernah memasukkan secret ke pesan error.
 */
async function proxyToSite(
  slug: string,
  table: string,
  queryString: string,
  method: string,
  body: unknown,
  preferOverride?: string,
): Promise<{ status: number; data: unknown }> {
  const found = siteCredentials(slug);
  if ("error" in found) {
    return {
      status: found.error === "unknown_site" ? 404 : 500,
      data: {
        ok: false,
        error: found.error === "unknown_site"
          ? "Situs tidak dikenal."
          : "Kredensial situs belum disetel sebagai secret.",
      },
    };
  }
  const { url } = found.creds;
  const key = siteEffectiveKey(found.creds);
  const qs = queryString ? `?${queryString}` : "";
  const target = `${url}/rest/v1/${table}${qs}`;
  const headers: Record<string, string> = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
  if (preferOverride) {
    headers["Prefer"] = preferOverride;
  } else if (method === "GET") {
    headers["Prefer"] = "count=exact";
  } else {
    // PATCH/POST/DELETE: minta representasi baris kembali supaya pemanggil
    // bisa memakai hasilnya (mis. PATCH novel -> novel hasil edit).
    // Tanpa ini PostgREST mengembalikan 204 tanpa body.
    headers["Prefer"] = "return=representation";
  }
  let res: Response;
  try {
    res = await fetch(target, {
      method,
      headers,
      body: method === "GET" || method === "DELETE"
        ? undefined
        : JSON.stringify(body ?? {}),
    });
  } catch (e) {
    console.error("[cms-api] proxy gagal ke", slug, table, e);
    return {
      status: 502,
      data: { ok: false, error: "Gagal menghubungi Supabase situs." },
    };
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  // Sertakan total count dari header Content-Range bila ada (untuk stats).
  const contentRange = res.headers.get("content-range");
  if (
    contentRange && data && typeof data === "object" && !Array.isArray(data)
  ) {
    (data as Record<string, unknown>).content_range = contentRange;
  }
  return { status: res.status, data };
}

/** Ambil count exact sebuah tabel situs via ?select=id&limit=0 + Prefer count=exact. */
async function siteTableCount(
  slug: string,
  table: string,
  extraQuery = "",
): Promise<number | null> {
  const found = siteCredentials(slug);
  if ("error" in found) return null;
  const { url } = found.creds;
  const key = siteEffectiveKey(found.creds);
  try {
    const res = await fetch(
      `${url}/rest/v1/${table}?select=id&limit=0${
        extraQuery ? `&${extraQuery}` : ""
      }`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Prefer: "count=exact",
        },
      },
    );
    const cr = res.headers.get("content-range") ?? "";
    const m = cr.match(/\/(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  } catch (e) {
    console.error("[cms-api] count gagal", slug, table, e);
    return null;
  }
}

/**
 * enrichContracts(site, rows): perkaya baris contract_applications
 * dengan novel_title (dari novels.title) + author_name (dari
 * authors.display_name ?? username). Bila lookup gagal, isi keduanya
 * dengan null — JANGAN pernah tampilkan UUID mentah sebagai nama;
 * frontend menampilkan '-' untuk null.
 */
async function enrichContracts(
  site: string,
  rows: Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const withNulls = (rs: Record<string, unknown>[]) =>
    rs.map((r) => ({
      ...r,
      novel_title: (r.novel_title as string | null) ?? null,
      author_name: (r.author_name as string | null) ?? null,
    }));
  try {
    const novelIds = [
      ...new Set(rows.map((r) => String(r.novel_id ?? "")).filter(Boolean)),
    ];
    const authorIds = [
      ...new Set(rows.map((r) => String(r.author_id ?? "")).filter(Boolean)),
    ];
    const titles = new Map<string, string>();
    const names = new Map<string, string>();
    if (novelIds.length) {
      const r = await proxyToSite(
        site,
        "novels",
        `select=id,title&id=in.(${novelIds.join(",")})`,
        "GET",
        null,
      );
      if (Array.isArray(r.data)) {
        for (const n of r.data as Record<string, unknown>[]) {
          titles.set(String(n.id), String(n.title ?? ""));
        }
      }
    }
    if (authorIds.length) {
      const r = await proxyToSite(
        site,
        "authors",
        `select=id,username,display_name,email&id=in.(${
          authorIds.join(",")
        })`,
        "GET",
        null,
      );
      if (Array.isArray(r.data)) {
        for (const a of r.data as Record<string, unknown>[]) {
          names.set(
            String(a.id),
            String(a.display_name ?? a.username ?? a.email ?? ""),
          );
        }
      }
    }
    return rows.map((r) => ({
      ...r,
      novel_title: titles.get(String(r.novel_id ?? "")) ?? null,
      author_name: names.get(String(r.author_id ?? "")) ?? null,
    }));
  } catch (e) {
    console.error(
      "[cms-api] enrich kontrak gagal, kembalikan baris dengan nama null:",
      e,
    );
    return withNulls(rows);
  }
}

// ---------- RPC + agregasi situs ----------

/** Panggil RPC PostgREST situs: POST <site_url>/rest/v1/rpc/<fn>. */
async function siteRpc(
  slug: string,
  fn: string,
  body: Record<string, unknown>,
): Promise<{ status: number; data: unknown }> {
  const found = siteCredentials(slug);
  if ("error" in found) {
    return {
      status: found.error === "unknown_site" ? 404 : 500,
      data: {
        ok: false,
        error: found.error === "unknown_site"
          ? "Situs tidak dikenal."
          : "Kredensial situs belum disetel sebagai secret.",
      },
    };
  }
  const { url } = found.creds;
  const key = siteEffectiveKey(found.creds);
  let res: Response;
  try {
    res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body ?? {}),
    });
  } catch (e) {
    console.error("[cms-api] rpc gagal ke", slug, fn, e);
    return {
      status: 502,
      data: { ok: false, error: "Gagal menghubungi Supabase situs." },
    };
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

/**
 * novelChapterCounts(slug): hitung bab per novel (SEMUA status —
 * admin perlu melihat pending juga).
 * Jalur utama: RPC Nara `novel_stats` (1 request, mengembalikan
 * {novel_id, chapter_count, review_count, avg_rating} per novel;
 * migrasi 2026-11-30, GRANT EXECUTE ke anon+authenticated).
 * Fallback bila RPC gagal/tidak ada: paginasi chapters
 * select=novel_id limit 1000 per halaman lalu hitung di Edge
 * (~7 halaman untuk ~6656 bab).
 * Kembalikan Map novel_id -> jumlah bab, atau null bila kedua jalur gagal.
 */
async function novelChapterCounts(
  slug: string,
): Promise<Map<string, number> | null> {
  // (1) RPC novel_stats.
  try {
    const rpc = await siteRpc(slug, "novel_stats", {});
    if (rpc.status < 400 && Array.isArray(rpc.data)) {
      if (rpc.data.length > 0) {
        const counts = new Map<string, number>();
        for (const r of rpc.data as Record<string, unknown>[]) {
          const id = String(r.novel_id ?? "");
          if (id) counts.set(id, Number(r.chapter_count) || 0);
        }
        return counts;
      }
      // RPC ada tapi mengembalikan 0 baris — aneh bila novel ada;
      // jangan percaya begitu saja, jatuh ke fallback REST.
      console.log(
        "[cms-api] novel_stats mengembalikan 0 baris, pakai fallback REST",
      );
    }
  } catch (e) {
    console.error("[cms-api] novel_stats gagal, pakai fallback REST:", e);
  }
  // (2) Fallback: paginasi chapters, hitung per novel_id di Edge.
  // WAJIB order=id: paginasi offset tanpa ORDER BY tidak stabil.
  try {
    const counts = new Map<string, number>();
    let offset = 0;
    for (let page = 0; page < 50; page++) {
      const res = await proxyToSite(
        slug,
        "chapters",
        `select=novel_id&order=id&limit=1000&offset=${offset}`,
        "GET",
        null,
      );
      if (res.status >= 400 || !Array.isArray(res.data)) {
        console.error(
          "[cms-api] fallback hitung bab gagal:",
          res.status,
          res.data,
        );
        return null;
      }
      for (const r of res.data as Record<string, unknown>[]) {
        const id = String(r.novel_id ?? "");
        if (!id) continue;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      if (res.data.length < 1000) break;
      offset += 1000;
    }
    return counts;
  } catch (e) {
    console.error("[cms-api] fallback hitung bab gagal:", e);
    return null;
  }
}

/**
 * isMissingColumnError: deteksi error PostgREST karena skema situs
 * belum punya kolom/status yang diminta (migrasi belum dijalankan):
 * PGRST204 (kolom tak dikenal), "column ... does not exist", atau
 * pelanggaran CHECK constraint (mis. status 'suspended' belum ada di
 * CHECK novels/chapters, kode Postgres 23514). Dipakai untuk menjawab
 * 501 yang jujur. Pemanggil harus sudah memverifikasi barisnya ada,
 * supaya 404 di sini berarti skema, bukan baris hilang.
 */
function isMissingColumnError(status: number, data: unknown): boolean {
  if (status === 404) return true;
  const msg = JSON.stringify(data ?? "");
  return /PGRST204|column .* does not exist|violates check constraint|check constraint|23514/i
    .test(msg);
}

/**
 * renderActivityText(action, detail, targetType): render teks aktivitas
 * yang terbaca manusiawi dari baris audit. Detail audit tetap mentah
 * di DB — fungsi ini hanya merender untuk tampilan. Semua nilai diambil
 * lewat String(...) dengan fallback aman; tidak pernah me-render
 * "[object Object]".
 */
function renderActivityText(
  action: string,
  detail: unknown,
  targetType: string | null,
): string {
  const d: Record<string, unknown> =
    (detail && typeof detail === "object" && !Array.isArray(detail))
      ? (detail as Record<string, unknown>)
      : {};
  const q = (v: unknown): string => {
    const s = String(v ?? "").trim();
    return s ? `"${s}"` : "";
  };
  const qt = (v: unknown): string => q(v) || '"tanpa judul"';
  const person = (v: unknown): string => {
    const s = String(v ?? "").trim();
    return s ? `@${s}` : "tanpa nama";
  };
  const who = person(d.username ?? d.display_name ?? d.author_name);
  const num = (v: unknown): number => Number(v) || 0;
  const chNo = String(d.chapter_number ?? "?");
  const reason = String(d.reason ?? d.note ?? "").trim();
  const withReason = (base: string): string =>
    reason ? `${base} (${reason})` : base;
  const fields = (Array.isArray(d.fields) ? d.fields : [])
    .map(String)
    .filter((f) => f && f !== "updated_at");
  const fieldsText = fields.length ? ` (field: ${fields.join(", ")})` : "";
  switch (action) {
    case "novel.delete":
      return `Menghapus novel ${qt(d.title)} (${num(d.comments_deleted)} komentar, ${num(d.reports_deleted)} laporan dihapus)`;
    case "novel.update":
      return `Mengubah novel${fieldsText}`;
    case "novel.suspend":
      return withReason(`Menangguhkan novel ${qt(d.title)}`);
    case "novel.unsuspend":
      return `Membuka penangguhan novel ${qt(d.title)}`;
    case "author.delete":
      return `Menghapus penulis ${who} (${num(d.novels_kept)} novel dipertahankan)`;
    case "author.block":
      return withReason(`Memblokir penulis ${who}`);
    case "author.unblock":
      return `Membuka blokir penulis ${who}`;
    case "author.vip.grant":
      return withReason(`Memberi VIP ${num(d.level)} ke penulis ${who}`);
    case "author.vip.revoke":
      return withReason(`Menghapus VIP penulis ${who}`);
    case "author.name_cover.grant": {
      const ck = String(d.cover ?? "").trim();
      const cl = ck.startsWith("vip-")
        ? `VIP ${ck.slice(4)}`
        : ck === "penulis-biasa"
        ? "Penulis Biasa"
        : ck === "penulis-kontrak"
        ? "Penulis Kontrak"
        : ck || "sampul";
      return withReason(`Memberi sampul ${cl} ke penulis ${who}`);
    }
    case "author.name_cover.revoke":
      return withReason(`Menghapus sampul manual penulis ${who}`);
    case "novel.premium.grant": {
      const ct = String(d.contract ?? "").trim();
      const ctNote = ct === "granted"
        ? ", kontrak penulis diberikan"
        : ct === "already"
        ? ", kontrak sudah ada"
        : ct === "failed"
        ? ", kontrak GAGAL diberikan"
        : "";
      return `Menjadikan novel ${qt(d.title)} Premium (${num(d.price)} koin/bab${ctNote})`;
    }
    case "novel.premium.revoke":
      return `Mengembalikan novel ${qt(d.title)} ke Gratis`;
    case "chapter.price.update":
      return `Mengubah harga Bab ${chNo} ${q(d.title)} (novel ${qt(d.novel_title)}) menjadi ${num(d.coin_price)} koin`;
    case "chapter.price.bulk":
      return `Menyamakan harga ${num(d.updated_count)} bab (novel ${qt(d.novel_title)}, dari Bab ${num(d.from_chapter)}) menjadi ${num(d.price)} koin/bab`;
    case "coins.grant": {
      const cur = String(d.currency ?? "koin").trim() || "koin";
      return withReason(`Memberi ${num(d.amount)} ${cur} ke ${who}`);
    }
    case "chapter.delete":
      return `Menghapus bab ${chNo} ${q(d.title)} dari novel ${qt(d.novel_title)}`;
    case "chapter.suspend":
      return withReason(
        `Menangguhkan bab ${chNo} ${q(d.title)} (novel ${qt(d.novel_title)})`,
      );
    case "chapter.unsuspend":
      return `Membuka penangguhan bab ${chNo} ${q(d.title)} (novel ${qt(d.novel_title)})`;
    case "contract.approved": {
      const what = d.novel_title ? ` novel ${qt(d.novel_title)}` : "";
      const w = (d.username || d.display_name || d.author_name)
        ? ` — ${who}`
        : "";
      return withReason(`Menyetujui kontrak${what}${w}`);
    }
    case "contract.grant":
      return withReason(
        `Memberi kontrak ke penulis ${q(d.display_name || d.username)} (novel ${qt(d.novel_title)})`,
      );
    case "contract.rejected": {
      const what = d.novel_title ? ` novel ${qt(d.novel_title)}` : "";
      const w = (d.username || d.display_name || d.author_name)
        ? ` — ${who}`
        : "";
      return withReason(`Menolak kontrak${what}${w}`);
    }
    case "upload.image":
      return `Mengunggah gambar ${q(d.path)}`;
    case "settings.update":
      return `Mengubah pengaturan situs ${q(d.key)}`;
    case "settings.delete":
      return `Menghapus pengaturan situs ${q(d.key)} (kembali ke default)`;
    case "comment.hide":
      return "Menyembunyikan komentar";
    case "comment.restore":
      return "Memulihkan komentar";
    case "comment.delete":
      return "Menghapus komentar";
    case "announcement.send":
      return `Mengirim pengumuman ${q(d.title)} ke ${num(d.count)} pengguna`;
    case "chat.delete":
      return "Menghapus pesan chat";
    case "chat.mute":
      return `Membisukan pengguna selama ${num(d.hours)} jam`;
    case "report.resolve":
      return "Menyelesaikan laporan";
    case "report.reject":
      return "Menolak laporan";
    case "banner.create":
      return `Menambah banner ${q(d.title)}`;
    case "banner.update":
      return `Mengubah banner${fieldsText}`;
    case "banner.delete":
      return `Menghapus banner ${q(d.title)}`;
    case "event.create":
      return `Menambah event ${q(d.title)}`;
    case "event.update":
      return `Mengubah event${fieldsText}`;
    case "event.delete":
      return `Menghapus event ${q(d.title)}`;
    case "site.create":
      return `Menambah situs ${q(d.name)}`;
    default:
      return targetType ? `${action} (${targetType})` : action;
  }
}

// ---------- handler ----------

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const t = await req.text();
    if (!t.trim()) return {};
    const parsed = JSON.parse(t) as unknown;
    return (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/$/, "") || "/";
  const method = req.method.toUpperCase();
  const queryString = url.search ? url.search.slice(1) : "";

  // Preflight CORS.
  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  // Health check — tanpa auth.
  if (path === "/health" || path === "/cms-api/health") {
    return json(req, 200, {
      ok: true,
      service: "cms-api",
      time: new Date().toISOString(),
    });
  }

  // Normalisasi: gateway Supabase kadang menyisakan segmen nama function
  // ("/cms-api/...") di depan path. Buang satu segmen itu bila ada,
  // supaya semua rute di bawah bekerja untuk kedua bentuk URL.
  const rawParts = path.split("/").filter(Boolean);
  const parts = rawParts[0] === "cms-api" ? rawParts.slice(1) : rawParts;
  // parts contoh: ["sites"], ["sites","nara_novel","stats"], ["contracts","123","approve"]

  // ----- Rute publik: login Google (tanpa auth) -----
  // GET /auth/google/url — kembalikan URL authorize Google.
  // Bila GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum disetel sebagai
  // secret, jawab 501 jujur {error:"google_oauth_not_configured"}.
  // JANGAN pernah membuat client ID/secret palsu.
  if (
    method === "GET" && parts.length === 3 && parts[0] === "auth" &&
    parts[1] === "google" && parts[2] === "url"
  ) {
    if (!getEnv("GOOGLE_CLIENT_ID") || !getEnv("GOOGLE_CLIENT_SECRET")) {
      return json(req, 501, {
        ok: false,
        error: "google_oauth_not_configured",
      });
    }
    const state = url.searchParams.get("state") ?? "";
    return json(req, 200, { ok: true, url: googleAuthUrl(state) });
  }

  // GET /auth/google/callback?code=&state= — tukar code -> token Google,
  // verifikasi id_token, tolak bila email != ADMIN_EMAIL, lalu buat
  // sesi "cms_..." (hash-nya disimpan di cms_sessions).
  if (
    method === "GET" && parts.length === 3 && parts[0] === "auth" &&
    parts[1] === "google" && parts[2] === "callback"
  ) {
    if (!getEnv("GOOGLE_CLIENT_ID") || !getEnv("GOOGLE_CLIENT_SECRET")) {
      return json(req, 501, {
        ok: false,
        error: "google_oauth_not_configured",
      });
    }
    const code = url.searchParams.get("code") ?? "";
    if (!code) return err(req, 400, "Kode login Google wajib diisi.");
    let tokenRes: Response;
    try {
      tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: getEnv("GOOGLE_CLIENT_ID"),
          client_secret: getEnv("GOOGLE_CLIENT_SECRET"),
          redirect_uri: googleRedirectUri(),
          grant_type: "authorization_code",
        }),
      });
    } catch (e) {
      console.error("[cms-api] tukar code Google gagal:", e);
      return err(req, 502, "Gagal menghubungi Google.");
    }
    if (!tokenRes.ok) {
      console.log(
        "[cms-api] tukar code Google ditolak, status:",
        tokenRes.status,
      );
      return err(req, 401, "Login Google gagal. Coba lagi.");
    }
    let tokenJson: Record<string, unknown>;
    try {
      tokenJson = await tokenRes.json() as Record<string, unknown>;
    } catch {
      return err(req, 401, "Login Google gagal. Coba lagi.");
    }
    const idToken = String(tokenJson.id_token || "");
    if (!idToken) return err(req, 401, "Login Google gagal. Coba lagi.");
    const profile = await verifyGoogleIdToken(idToken);
    if (!profile) return err(req, 401, "Login Google gagal. Coba lagi.");
    const email = profile.email.toLowerCase();
    if (email !== adminEmail().toLowerCase()) {
      console.log(
        "[cms-api] login Google ditolak untuk email non-admin:",
        email,
      );
      return err(req, 403, "Bukan admin CMS.");
    }
    const session = await createCmsSession(email);
    if (!session) return err(req, 500, "Gagal membuat sesi login.");
    await writeAudit({
      admin_email: email,
      action: "auth.google_login",
      site_slug: null,
      target_type: "session",
      target_id: null,
      detail: { provider: "google" },
    });
    return json(req, 200, {
      ok: true,
      token: session.token,
      email,
      expires_at: session.expiresAt,
    });
  }

  // Semua rute lain butuh admin.
  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;
  const admin = auth.admin;

  try {
    // ----- GET /sites — daftar situs dari cms_sites (service_role) -----
    if (method === "GET" && parts.length === 1 && parts[0] === "sites") {
      const base = cmsRestBase();
      const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
      if (!base || !key) {
        return err(req, 500, "Konfigurasi server belum lengkap.");
      }
      const res = await fetch(
        `${base}/cms_sites?select=id,slug,name,domain,site_type,is_active,created_at&order=created_at.asc`,
        { headers: cmsServiceHeaders() },
      );
      if (!res.ok) return err(req, 502, "Gagal membaca daftar situs.");
      const sites = await res.json();
      return json(req, 200, { ok: true, sites });
    }

    // ----- POST /sites — tambah metadata situs (bukan kredensial!) -----
    if (method === "POST" && parts.length === 1 && parts[0] === "sites") {
      const body = await readJsonBody(req);
      const slug = String(body.slug ?? "").trim().toLowerCase();
      const name = String(body.name ?? "").trim();
      const domain = String(body.domain ?? "").trim();
      const siteType = String(body.site_type ?? "lainnya").trim().toLowerCase();
      if (!/^[a-z0-9_]+$/.test(slug)) {
        return err(
          req,
          400,
          "Slug tidak valid: huruf kecil, angka, underscore saja (contoh: nara_novel).",
        );
      }
      if (!name) return err(req, 400, "Nama situs wajib diisi.");
      if (!["novel", "blog", "game", "lainnya"].includes(siteType)) {
        return err(
          req,
          400,
          "site_type harus novel, blog, game, atau lainnya.",
        );
      }
      const base = cmsRestBase();
      const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
      if (!base || !key) {
        return err(req, 500, "Konfigurasi server belum lengkap.");
      }
      const res = await fetch(`${base}/cms_sites`, {
        method: "POST",
        headers: cmsServiceHeaders(),
        body: JSON.stringify({
          slug,
          name,
          domain: domain || null,
          site_type: siteType,
        }),
      });
      if (!res.ok) {
        const t = await res.text();
        if (res.status === 409 || t.includes("duplicate")) {
          return err(req, 409, "Slug sudah dipakai situs lain.");
        }
        return err(req, 502, "Gagal menambah situs.");
      }
      const created = await res.json();
      await writeAudit({
        admin_email: admin.email,
        action: "site.create",
        site_slug: slug,
        target_type: "site",
        target_id: slug,
        detail: { name, domain, site_type: siteType },
      });
      return json(req, 201, {
        ok: true,
        site: Array.isArray(created) ? created[0] : created,
      });
    }

    // ----- GET /sites/:slug/stats -----
    if (
      method === "GET" && parts.length === 3 && parts[0] === "sites" &&
      parts[2] === "stats"
    ) {
      const slug = parts[1];
      const found = siteCredentials(slug);
      if ("error" in found) {
        return found.error === "unknown_site"
          ? err(req, 404, "Situs tidak dikenal.")
          : err(req, 500, "Kredensial situs belum disetel sebagai secret.");
      }
      // Agregat sederhana via count exact. Untuk situs non-novel,
      // tabel yang tidak ada menghasilkan null (bukan error).
      const [novels, authors, chapters] = await Promise.all([
        siteTableCount(slug, "novels"),
        siteTableCount(slug, "authors"),
        siteTableCount(slug, "chapters"),
      ]);
      const pendingContracts = await siteTableCount(
        slug,
        "contract_applications",
        "status=eq.pending",
      );
      return json(req, 200, {
        ok: true,
        site: slug,
        stats: {
          novels,
          authors,
          chapters,
          pending_contracts: pendingContracts,
        },
      });
    }

    // ----- GET /sites/:slug/activity dan GET /activity?site=<slug> -----
    // Baca cms_audit_log, 50 aktivitas terakhir (created_at desc).
    // Kalau site tidak ada (tidak ada baris audit untuk slug itu),
    // kembalikan [] — bukan error 500. Bila audit log belum bisa
    // dibaca, kembalikan [] + warnings (feed ini read-only).
    if (
      (method === "GET" && parts.length === 3 && parts[0] === "sites" &&
        parts[2] === "activity") ||
      (method === "GET" && parts.length === 1 && parts[0] === "activity")
    ) {
      const site = parts.length === 3
        ? parts[1]
        : (url.searchParams.get("site") ?? "").trim().toLowerCase();
      const siteFilter = site
        ? `site_slug=eq.${encodeURIComponent(site)}&`
        : "";
      const limitRaw = Number(url.searchParams.get("limit") ?? "50");
      const limit = Number.isInteger(limitRaw) && limitRaw > 0
        ? Math.min(limitRaw, 200)
        : 50;
      const { status, data } = await cmsTableFetch(
        `cms_audit_log?${siteFilter}select=id,site_slug,admin_email,action,target_type,target_id,detail,created_at&order=created_at.desc&limit=${limit}`,
        "GET",
      );
      if (status >= 400 || !Array.isArray(data)) {
        console.error("[cms-api] baca activity gagal:", status, data);
        return json(req, 200, {
          ok: true,
          activity: [],
          warnings: ["activity_unavailable"],
        });
      }
      const activity = (data as Record<string, unknown>[]).map((r) => ({
        id: r.id ?? null,
        site_slug: r.site_slug ?? null,
        actor_email: r.admin_email ?? null,
        action: r.action ?? null,
        entity: r.target_type ?? null,
        entity_id: r.target_id ?? null,
        detail: r.detail ?? {},
        // Teks terbaca manusiawi, dirender dari detail mentah —
        // detail tersimpan TIDAK diubah (audit harus tetap mentah).
        text: renderActivityText(
          String(r.action ?? ""),
          r.detail ?? {},
          r.target_type != null ? String(r.target_type) : null,
        ),
        created_at: r.created_at ?? null,
      }));
      return json(req, 200, { ok: true, activity });
    }

    // ----- GET /admin-export — ekspor 4 tabel CMS yang tidak punya rute API -----
    // Dipakai SATU KALI untuk migrasi ke ForgeBase (Des 2026): cms_admins,
    // cms_banners, cms_events, cms_sessions. Keempatnya hanya bisa dibaca
    // lewat service_role (RLS menutup akses anon) dan Edge Function ini
    // satu-satunya yang memegang key itu. Rute read-only, butuh admin
    // (requireAdmin di atas), tanpa audit (sama seperti /activity).
    // cms_sessions hanya berisi token_hash SHA-256 (token mentah tidak
    // pernah disimpan di DB), jadi aman diekspor apa adanya.
    if (method === "GET" && parts.length === 1 && parts[0] === "admin-export") {
      const tables = ["cms_admins", "cms_banners", "cms_events", "cms_sessions"] as const;
      const out: Record<string, unknown> = {};
      const counts: Record<string, number> = {};
      for (const t of tables) {
        const { status, data } = await cmsTableFetch(
          `${t}?select=*&order=created_at.desc&limit=1000`,
          "GET",
        );
        if (status >= 400 || !Array.isArray(data)) {
          return err(req, 502, `Gagal membaca tabel ${t}.`);
        }
        out[t] = data;
        counts[t] = data.length;
      }
      return json(req, 200, { ok: true, counts, tables: out });
    }

    // ----- Banner & Event (tabel SITUS: site_banners / site_events di proyek Nara) -----
    // Dulu rute ini membaca tabel CMS sendiri (cms_banners/cms_events)
    // yang kosong — makanya panel menampilkan "Belum ada banner/event"
    // padahal beranda situs sudah punya banner + event. Sekarang
    // membaca/menulis tabel situs yang sama dengan yang dibaca beranda.
    // GET /sites/:slug/banners|events — daftar, urut sort_order lalu terbaru.
    if (
      method === "GET" && parts.length === 3 && parts[0] === "sites" &&
      (parts[2] === "banners" || parts[2] === "events")
    ) {
      const slug = parts[1];
      const kind = parts[2];
      const table = kind === "banners" ? "site_banners" : "site_events";
      const { status, data } = await proxyToSite(
        slug,
        table,
        "select=*&order=sort_order.asc,created_at.asc,id.asc",
        "GET",
        null,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: `Gagal membaca ${kind}.`,
          data,
        });
      }
      return json(req, 200, {
        ok: true,
        site: slug,
        [kind]: Array.isArray(data) ? data : [],
      });
    }

    // POST /sites/:slug/banners|events — tambah.
    if (
      method === "POST" && parts.length === 3 && parts[0] === "sites" &&
      (parts[2] === "banners" || parts[2] === "events")
    ) {
      const slug = parts[1];
      const kind = parts[2];
      const singular = kind === "banners" ? "banner" : "event";
      const table = kind === "banners" ? "site_banners" : "site_events";
      const body = await readJsonBody(req);
      const parsed = parseBannerEventBody(body, true, kind);
      if ("error" in parsed) return err(req, 400, parsed.error);
      const { status, data } = await proxyToSite(
        slug,
        table,
        "",
        "POST",
        parsed.data,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: `Gagal menambah ${singular}.`,
          data,
        });
      }
      const created = (Array.isArray(data) ? data[0] : data) as
        | Record<string, unknown>
        | undefined;
      await writeAudit({
        admin_email: admin.email,
        action: `${singular}.create`,
        site_slug: slug,
        target_type: singular,
        target_id: created?.id != null ? String(created.id) : null,
        detail: { title: String(parsed.data.title ?? "") },
      });
      return json(req, 201, { ok: true, [singular]: created ?? null });
    }

    // PATCH /sites/:slug/banners|events/:id — ubah (judul boleh kosong = tidak diubah).
    if (
      method === "PATCH" && parts.length === 4 && parts[0] === "sites" &&
      (parts[2] === "banners" || parts[2] === "events")
    ) {
      const slug = parts[1];
      const kind = parts[2];
      const id = parts[3];
      const singular = kind === "banners" ? "banner" : "event";
      const table = kind === "banners" ? "site_banners" : "site_events";
      const body = await readJsonBody(req);
      const parsed = parseBannerEventBody(body, false, kind);
      if ("error" in parsed) return err(req, 400, parsed.error);
      if (Object.keys(parsed.data).length === 0) {
        return err(req, 400, "Tidak ada field yang diubah.");
      }
      const { status, data } = await proxyToSite(
        slug,
        table,
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        parsed.data,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: `Gagal mengubah ${singular}.`,
          data,
        });
      }
      const updated = (Array.isArray(data) ? data[0] : data) as
        | Record<string, unknown>
        | undefined;
      if (!updated) return err(req, 404, `${singular} tidak ditemukan.`);
      await writeAudit({
        admin_email: admin.email,
        action: `${singular}.update`,
        site_slug: slug,
        target_type: singular,
        target_id: id,
        detail: { fields: Object.keys(parsed.data) },
      });
      return json(req, 200, { ok: true, [singular]: updated });
    }

    // DELETE /sites/:slug/banners|events/:id — hapus.
    if (
      method === "DELETE" && parts.length === 4 && parts[0] === "sites" &&
      (parts[2] === "banners" || parts[2] === "events")
    ) {
      const slug = parts[1];
      const kind = parts[2];
      const id = parts[3];
      const singular = kind === "banners" ? "banner" : "event";
      const table = kind === "banners" ? "site_banners" : "site_events";
      const { status, data } = await proxyToSite(
        slug,
        table,
        `id=eq.${encodeURIComponent(id)}`,
        "DELETE",
        null,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: `Gagal menghapus ${singular}.`,
          data,
        });
      }
      const deleted = (Array.isArray(data) ? data[0] : data) as
        | Record<string, unknown>
        | undefined;
      if (!deleted) return err(req, 404, `${singular} tidak ditemukan.`);
      await writeAudit({
        admin_email: admin.email,
        action: `${singular}.delete`,
        site_slug: slug,
        target_type: singular,
        target_id: id,
        detail: { title: String(deleted.title ?? "") },
      });
      return json(req, 200, { ok: true, deleted: id });
    }

    // ----- Pengaturan situs (tabel site_settings di proyek Nara) -----
    // Latar situs (PC/ponsel) + teks yang bisa diubah admin.
    // GET /sites/:slug/settings — semua pengaturan sebagai {key: value}.
    if (
      method === "GET" && parts.length === 3 && parts[0] === "sites" &&
      parts[2] === "settings"
    ) {
      const slug = parts[1];
      const { status, data } = await proxyToSite(
        slug,
        "site_settings",
        "select=key,value&order=key.asc",
        "GET",
        null,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal membaca pengaturan situs.",
          data,
        });
      }
      const settings: Record<string, unknown> = {};
      for (const row of Array.isArray(data) ? data : []) {
        const r = row as Record<string, unknown>;
        settings[String(r.key)] = r.value;
      }
      return json(req, 200, { ok: true, site: slug, settings });
    }

    // PUT /sites/:slug/settings — simpan satu pengaturan {key, value}.
    // value boleh string/boolean/number (disimpan sebagai jsonb).
    if (
      method === "PUT" && parts.length === 3 && parts[0] === "sites" &&
      parts[2] === "settings"
    ) {
      const slug = parts[1];
      const body = await readJsonBody(req);
      const key = String(body.key ?? "").trim();
      if (!key || key.length > 120 || !/^[a-z0-9_.]+$/i.test(key)) {
        return err(
          req,
          400,
          "key pengaturan tidak valid (huruf/angka/_/., maks 120).",
        );
      }
      if (body.value === undefined) {
        return err(req, 400, "value wajib diisi.");
      }
      const { status, data } = await proxyToSite(
        slug,
        "site_settings",
        "",
        "POST",
        { key, value: body.value },
        "resolution=merge-duplicates,return=representation",
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal menyimpan pengaturan.",
          data,
        });
      }
      await writeAudit({
        admin_email: admin.email,
        action: "settings.update",
        site_slug: slug,
        target_type: "site_setting",
        target_id: key,
        detail: { key },
      });
      return json(req, 200, {
        ok: true,
        setting: Array.isArray(data) ? data[0] : data,
      });
    }

    // DELETE /sites/:slug/settings/:key — hapus (kembali ke default situs).
    if (
      method === "DELETE" && parts.length === 4 && parts[0] === "sites" &&
      parts[2] === "settings"
    ) {
      const slug = parts[1];
      const key = decodeURIComponent(parts[3]);
      const { status, data } = await proxyToSite(
        slug,
        "site_settings",
        `key=eq.${encodeURIComponent(key)}`,
        "DELETE",
        null,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal menghapus pengaturan.",
          data,
        });
      }
      await writeAudit({
        admin_email: admin.email,
        action: "settings.delete",
        site_slug: slug,
        target_type: "site_setting",
        target_id: key,
        detail: { key },
      });
      return json(req, 200, { ok: true });
    }

    // ----- POST /sites/:slug/uploads — unggah gambar langsung dari panel -----
    // Supaya admin TIDAK perlu lagi menempel URL Supabase secara manual
    // untuk gambar banner: pilih file di panel -> Edge mengunggahnya ke
    // Storage situs (bucket `covers`, folder `banners/`) memakai
    // service_role key server-side, lalu mengembalikan URL publiknya.
    // Body: { filename, content_type, data (base64 TANPA awalan data:),
    // bucket? (default "covers"), prefix? (default "banners/") }.
    // Batas: hanya gambar (jpeg/png/webp/gif), base64 maks 5 MB.
    if (
      method === "POST" && parts.length === 3 && parts[0] === "sites" &&
      parts[2] === "uploads"
    ) {
      const slug = parts[1];
      const body = await readJsonBody(req);
      const ALLOWED_TYPES: Record<string, string> = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
      };
      const contentType = String(body.content_type ?? "").toLowerCase();
      const ext = ALLOWED_TYPES[contentType];
      if (!ext) {
        return err(
          req,
          400,
          "Tipe gambar tidak didukung — pakai JPG, PNG, WebP, atau GIF.",
        );
      }
      const dataB64 = String(body.data ?? "").replace(
        /^data:image\/[a-z]+;base64,/i,
        "",
      );
      if (!dataB64 || dataB64.length > 5_000_000) {
        return err(
          req,
          400,
          "Data gambar kosong atau terlalu besar (maks ~3,5 MB).",
        );
      }
      let bytes: Uint8Array;
      try {
        const bin = atob(dataB64);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } catch (_e) {
        return err(req, 400, "Data gambar bukan base64 yang valid.");
      }
      const credsRes = siteCredentials(slug);
      if ("error" in credsRes) {
        return err(req, 500, "Kredensial situs belum disetel sebagai secret.");
      }
      const serviceKey = credsRes.creds.serviceRoleKey;
      if (!serviceKey) {
        return err(
          req,
          501,
          "Service role key situs belum disetel — unggah gambar belum bisa dipakai untuk situs ini.",
        );
      }
      const bucket = String(body.bucket ?? "covers").replace(/[^a-z0-9_-]/gi, "") || "covers";
      const prefix = String(body.prefix ?? "banners/")
        .replace(/^\/+|\/+$/g, "");
      const rand = Math.random().toString(36).slice(2, 10);
      const path = `${prefix ? prefix + "/" : ""}${Date.now()}-${rand}.${ext}`;
      const up = await fetch(
        `${credsRes.creds.url}/storage/v1/object/${bucket}/${path}`,
        {
          method: "POST",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": contentType,
            "x-upsert": "true",
          },
          body: bytes,
        },
      );
      if (!up.ok) {
        const msg = (await up.text().catch(() => "")).slice(0, 300);
        return json(req, 502, {
          ok: false,
          error: `Gagal mengunggah ke Storage situs (${up.status}). ${msg}`,
        });
      }
      await writeAudit({
        admin_email: admin.email,
        action: "upload.image",
        site_slug: slug,
        target_type: "storage_object",
        target_id: path,
        detail: { bucket, path, content_type: contentType },
      });
      return json(req, 200, {
        ok: true,
        url: `${credsRes.creds.url}/storage/v1/object/public/${bucket}/${path}`,
        path,
        bucket,
      });
    }

    // ----- GET /sites/:slug/table/:table — proxy baca generik -----
    if (
      method === "GET" && parts.length === 4 && parts[0] === "sites" &&
      parts[2] === "table"
    ) {
      const slug = parts[1];
      const table = parts[3];
      if (!TABLE_WHITELIST.has(table)) {
        return err(req, 400, `Tabel tidak diizinkan: ${table}.`);
      }
      const { status, data } = await proxyToSite(
        slug,
        table,
        queryString,
        "GET",
        null,
      );
      if (status >= 400 || !Array.isArray(data)) {
        return json(req, status, { ok: status < 400, data });
      }
      const rows = data as Record<string, unknown>[];
      // authors: tempel novel_count + total_reads per penulis.
      // Cocokkan author_id dulu; fallback cocokkan author_name novel
      // dengan display_name ATAU username penulis. Agregasi yang gagal
      // tidak menggagalkan respons — kembalikan baris mentah.
      if (table === "authors") {
        try {
          const novelsRes = await proxyToSite(
            slug,
            "novels",
            "select=author_id,author_name,read_count&limit=1000",
            "GET",
            null,
          );
          // Kontrak yang disetujui per penulis — untuk kolom Label.
          // (Dulu label tidak pernah dihitung di sini, jadi frontend
          // selalu jatuh ke 'Penulis Lepas', termasuk penulis yang
          // sudah dikontrak.)
          const contracted = new Set<string>();
          try {
            const contractsRes = await proxyToSite(
              slug,
              "contract_applications",
              "select=author_id&status=eq.approved&limit=1000",
              "GET",
              null,
            );
            if (Array.isArray(contractsRes.data)) {
              for (const c of contractsRes.data as Record<string, unknown>[]) {
                if (c.author_id != null) contracted.add(String(c.author_id));
              }
            }
          } catch (_e) {
            /* Label jatuh ke hitungan novel bila cek kontrak gagal. */
          }
          if (Array.isArray(novelsRes.data)) {
            const novels = novelsRes.data as Record<string, unknown>[];
            const enriched = rows.map((a) => {
              const mine = novels.filter((n) =>
                (n.author_id != null && String(n.author_id) === String(a.id)) ||
                (n.author_name != null &&
                  (String(n.author_name) === String(a.display_name ?? "") ||
                    String(n.author_name) === String(a.username ?? "")))
              );
              const isAdmin = String(a.email ?? "").toLowerCase() ===
                adminEmail().toLowerCase();
              return {
                ...a,
                novel_count: mine.length,
                total_reads: mine.reduce(
                  (sum, n) => sum + (Number(n.read_count) || 0),
                  0,
                ),
                // Label mengikuti aturan lencana situs Nara: kontrak
                // disetujui = Penulis Nara; punya novel tanpa kontrak
                // = Penulis Lepas; tanpa novel = Pembaca; admin = Admin.
                label: isAdmin
                  ? "Admin"
                  : contracted.has(String(a.id))
                  ? "Penulis Nara"
                  : mine.length > 0
                  ? "Penulis Lepas"
                  : "Pembaca",
              };
            });
            return json(req, status, { ok: true, data: enriched });
          }
        } catch (e) {
          console.error(
            "[cms-api] agregasi novel penulis gagal, kembalikan baris mentah:",
            e,
          );
        }
        return json(req, status, { ok: true, data: rows });
      }
      // contract_applications: perkaya seperti /contracts/pending.
      if (table === "contract_applications") {
        const enriched = await enrichContracts(slug, rows);
        return json(req, status, { ok: true, data: enriched });
      }
      // chat_messages: normalisasi ke nama kolom yang dipakai frontend
      // lama (username/user/message/text), kolom asli dipertahankan.
      // Skema Nara: author_username + body.
      if (table === "chat_messages") {
        const normalized = rows.map((r) => ({
          ...r,
          username: r.author_username ?? null,
          user: r.author_username ?? null,
          message: r.body ?? null,
          text: r.body ?? null,
        }));
        return json(req, status, { ok: true, data: normalized });
      }
      // coin_transactions: skema berbeda per situs — jangan crash bila
      // kolom hilang; petakan ke kolom tampilan + perkaya nama penulis.
      if (table === "coin_transactions") {
        const { rows: coinRows, warnings } = await normalizeCoinRows(
          slug,
          data,
        );
        return json(req, status, { ok: true, data: coinRows, warnings });
      }
      // novels: tempel chapter_count per novel (SEMUA status bab).
      // RPC novel_stats = 1 request; fallback = paginasi chapters.
      // read_count sudah ada di baris novels — dipertahankan apa adanya.
      // Bila kedua jalur hitung gagal, chapter_count = null (frontend
      // tampilkan '-'), jangan 0 yang menyesatkan.
      if (table === "novels") {
        const counts = await novelChapterCounts(slug);
        const enriched = rows.map((n) => {
          const id = String(n.id ?? "");
          return {
            ...n,
            chapter_count: counts && id ? (counts.get(id) ?? 0) : null,
          };
        });
        return json(req, status, { ok: true, data: enriched });
      }
      return json(req, status, { ok: status < 400, data });
    }

    // ----- DELETE /sites/:slug/novels/:id — hapus novel -----
    // chapters/reviews/comments/bookmarks/likes/kontrak/progres/unlock/
    // royalti ikut terhapus via ON DELETE CASCADE di Nara Novel; drafts
    // selamat (SET NULL); reports tidak punya FK jadi dibersihkan manual
    // di sini (laporan novel + laporan komentar-komentarnya) SEBELUM
    // novel dihapus, supaya tidak jadi yatim.
    if (
      method === "DELETE" && parts.length === 4 && parts[0] === "sites" &&
      parts[2] === "novels"
    ) {
      const slug = parts[1];
      const id = parts[3];
      // (a) Novel harus ada.
      const found = await proxyToSite(
        slug,
        "novels",
        `select=id,title&id=eq.${encodeURIComponent(id)}`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Novel tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa novel.",
            data: found.data,
          });
      }
      const novelRow = (Array.isArray(found.data) ? found.data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!novelRow) return err(req, 404, "Novel tidak ditemukan.");
      const title = String(novelRow.title ?? "");
      // (b) Kumpulkan id komentar novel ini, lalu hitung + hapus laporan
      // terkait (laporan komentar + laporan novel). Hitung dulu via GET
      // supaya angka audit akurat (DELETE tanpa body tidak mengembalikan
      // jumlah baris).
      let commentIds: string[] = [];
      const commentsRes = await proxyToSite(
        slug,
        "comments",
        `select=id&novel_id=eq.${encodeURIComponent(id)}&limit=1000`,
        "GET",
        null,
      );
      if (commentsRes.status === 404) {
        commentIds = [];
      } else if (
        commentsRes.status >= 400 || !Array.isArray(commentsRes.data)
      ) {
        return json(req, 502, {
          ok: false,
          error: "Gagal membaca komentar novel.",
          data: commentsRes.data,
        });
      } else {
        commentIds = (commentsRes.data as Record<string, unknown>[]).map(
          (c) => String(c.id),
        ).filter(Boolean);
      }
      let reportsDeleted = 0;
      const reportQueries: string[] = [
        `target_type=eq.novel&target_id=eq.${encodeURIComponent(id)}`,
      ];
      if (commentIds.length) {
        reportQueries.push(
          `target_type=eq.comment&target_id=in.(${commentIds.join(",")})`,
        );
      }
      for (const q of reportQueries) {
        const list = await proxyToSite(
          slug,
          "reports",
          `select=id&${q}`,
          "GET",
          null,
        );
        if (list.status === 404) continue; // tabel reports tak ada: lewati
        if (list.status >= 400 || !Array.isArray(list.data)) {
          return json(req, 502, {
            ok: false,
            error: "Gagal membaca laporan terkait novel.",
            data: list.data,
          });
        }
        const n = list.data.length;
        if (n === 0) continue;
        const del = await proxyToSite(slug, "reports", q, "DELETE", null);
        if (del.status >= 400) {
          return json(req, del.status, {
            ok: false,
            error: "Gagal menghapus laporan terkait novel.",
            data: del.data,
          });
        }
        reportsDeleted += n;
      }
      // (c) Hapus novel (CASCADE menangani anak-anaknya).
      const del = await proxyToSite(
        slug,
        "novels",
        `id=eq.${encodeURIComponent(id)}`,
        "DELETE",
        null,
      );
      if (del.status >= 400) {
        return json(req, del.status, {
          ok: false,
          error: "Gagal menghapus novel.",
          data: del.data,
        });
      }
      // (d) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: "novel.delete",
        site_slug: slug,
        target_type: "novel",
        target_id: id,
        detail: {
          title,
          comments_deleted: commentIds.length,
          reports_deleted: reportsDeleted,
        },
      });
      return json(req, 200, { ok: true, deleted: id, title });
    }

    // ----- PATCH /sites/:slug/novels/:id — edit novel -----
    // Field yang diizinkan: title (string tak kosong), synopsis, genre,
    // status (pending/approved/rejected/draft/suspended), novel_status
    // (Berlanjut/Tamat), is_premium (bool), is_mature (bool),
    // suspended_reason, suspended_at. UI tetap memakai rute suspend
    // khusus (alasan wajib + audit alasan tidak bisa ditegakkan lewat
    // PATCH generik ini).
    // Field lain diabaikan. Body kosong/tanpa field valid -> 400.
    if (
      method === "PATCH" && parts.length === 4 && parts[0] === "sites" &&
      parts[2] === "novels"
    ) {
      const slug = parts[1];
      const id = parts[3];
      const body = await readJsonBody(req);
      const patch: Record<string, unknown> = {};
      if (body.title !== undefined) {
        const title = String(body.title ?? "").trim();
        if (!title) return err(req, 400, "Judul tidak boleh kosong.");
        patch.title = title;
      }
      if (body.synopsis !== undefined) {
        patch.synopsis = String(body.synopsis ?? "").trim();
      }
      if (body.genre !== undefined) {
        patch.genre = String(body.genre ?? "").trim();
      }
      if (body.status !== undefined) {
        const st = String(body.status ?? "").trim();
        if (
          !["pending", "approved", "rejected", "draft", "suspended"].includes(
            st,
          )
        ) {
          return err(
            req,
            400,
            "status harus pending, approved, rejected, draft, atau suspended.",
          );
        }
        patch.status = st;
      }
      if (body.suspended_reason !== undefined) {
        const sr = String(body.suspended_reason ?? "").trim();
        patch.suspended_reason = sr || null;
      }
      if (body.suspended_at !== undefined) {
        const v = String(body.suspended_at ?? "").trim();
        if (!v) {
          patch.suspended_at = null;
        } else {
          const d = new Date(v);
          if (Number.isNaN(d.getTime())) {
            return err(req, 400, "suspended_at bukan tanggal valid.");
          }
          patch.suspended_at = d.toISOString();
        }
      }
      if (body.novel_status !== undefined) {
        const ns = String(body.novel_status ?? "").trim();
        if (ns !== "Berlanjut" && ns !== "Tamat") {
          return err(req, 400, "novel_status harus Berlanjut atau Tamat.");
        }
        patch.novel_status = ns;
      }
      for (const f of ["is_premium", "is_mature"]) {
        if (body[f] !== undefined) {
          if (typeof body[f] !== "boolean") {
            return err(req, 400, `${f} harus boolean.`);
          }
          patch[f] = body[f];
        }
      }
      if (Object.keys(patch).length === 0) {
        return err(req, 400, "Tidak ada field yang diubah.");
      }
      patch.updated_at = new Date().toISOString();
      const { status, data } = await proxyToSite(
        slug,
        "novels",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        patch,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal mengubah novel.",
          data,
        });
      }
      // PATCH mengembalikan representasi (array); [] = novel tidak ada.
      // Bila body kosong, ambil ulang via GET untuk memastikan.
      let novel = (Array.isArray(data) ? data[0] : data) as
        | Record<string, unknown>
        | undefined;
      if (!novel) {
        const again = await proxyToSite(
          slug,
          "novels",
          `select=*&id=eq.${encodeURIComponent(id)}`,
          "GET",
          null,
        );
        novel = (Array.isArray(again.data) ? again.data[0] : undefined) as
          | Record<string, unknown>
          | undefined;
        if (!novel) return err(req, 404, "Novel tidak ditemukan.");
      }
      await writeAudit({
        admin_email: admin.email,
        action: "novel.update",
        site_slug: slug,
        target_type: "novel",
        target_id: id,
        detail: { fields: Object.keys(patch) },
      });
      return json(req, 200, { ok: true, novel });
    }

    // ----- GET /sites/:slug/novels/:id/chapters — daftar bab novel -----
    // Tanpa `content` di daftar (ikuti pola Nara ?parts=meta); isi bab
    // hanya di rute satu bab. TANPA filter status (admin lihat semua
    // status; service-role lolos RLS).
    if (
      method === "GET" && parts.length === 5 && parts[0] === "sites" &&
      parts[2] === "novels" && parts[4] === "chapters"
    ) {
      const slug = parts[1];
      const id = parts[3];
      const found = await proxyToSite(
        slug,
        "novels",
        `select=id,title&id=eq.${encodeURIComponent(id)}`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Novel tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa novel.",
            data: found.data,
          });
      }
      const novelRow = (Array.isArray(found.data) ? found.data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!novelRow) return err(req, 404, "Novel tidak ditemukan.");
      const { status, data } = await proxyToSite(
        slug,
        "chapters",
        `select=id,chapter_number,title,coin_price,status,created_at&novel_id=eq.${
          encodeURIComponent(id)
        }&order=chapter_number.asc&limit=1000`,
        "GET",
        null,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal membaca daftar bab.",
          data,
        });
      }
      // Jumlah kata per bab: RPC Nara `chapter_word_counts(p_novel_id)`
      // mengembalikan {chapter_id, word_count} (migrasi
      // 2026-12-01-wordcounts, GRANT EXECUTE ke anon+authenticated).
      // Bila RPC gagal/belum ada di DB, word_count = null — frontend
      // tampilkan '–', bukan 0 yang menyesatkan.
      const wcMap = new Map<string, number>();
      try {
        const wc = await siteRpc(slug, "chapter_word_counts", {
          p_novel_id: id,
        });
        if (wc.status < 400 && Array.isArray(wc.data)) {
          for (const r of wc.data as Record<string, unknown>[]) {
            const wid = String(r.chapter_id ?? "");
            if (wid) wcMap.set(wid, Number(r.word_count) || 0);
          }
        } else {
          console.error(
            "[cms-api] chapter_word_counts gagal:",
            wc.status,
            wc.data,
          );
        }
      } catch (e) {
        console.error("[cms-api] chapter_word_counts gagal:", e);
      }
      const chapters = (Array.isArray(data) ? data : []).map((c) => {
        const row = c as Record<string, unknown>;
        const wc = wcMap.get(String(row.id ?? ""));
        return { ...row, word_count: wc === undefined ? null : wc };
      });
      return json(req, 200, {
        ok: true,
        novel: { id: novelRow.id, title: novelRow.title ?? "" },
        chapters,
      });
    }

    // ----- GET /sites/:slug/novels/:id/chapters/:chapterId — satu bab lengkap -----
    // Termasuk `content` (isi bab). Tanpa audit (baca saja).
    if (
      method === "GET" && parts.length === 6 && parts[0] === "sites" &&
      parts[2] === "novels" && parts[4] === "chapters"
    ) {
      const slug = parts[1];
      const id = parts[3];
      const chapterId = parts[5];
      const found = await proxyToSite(
        slug,
        "novels",
        `select=id,title&id=eq.${encodeURIComponent(id)}`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Novel tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa novel.",
            data: found.data,
          });
      }
      if (!Array.isArray(found.data) || found.data.length === 0) {
        return err(req, 404, "Novel tidak ditemukan.");
      }
      const { status, data } = await proxyToSite(
        slug,
        "chapters",
        `select=id,novel_id,chapter_number,title,content,coin_price,status,created_at&novel_id=eq.${
          encodeURIComponent(id)
        }&id=eq.${encodeURIComponent(chapterId)}&limit=1`,
        "GET",
        null,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal membaca bab.",
          data,
        });
      }
      const chapter = (Array.isArray(data) ? data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!chapter) return err(req, 404, "Bab tidak ditemukan.");
      return json(req, 200, { ok: true, chapter });
    }

    // ----- DELETE /sites/:slug/novels/:id/chapters/:chapterId — hapus bab -----
    // Hapus bab TIDAK menggeser chapter_number bab lain.
    // chapter_unlocks / author_royalties merujuk chapter_number (bukan
    // FK), jadi tidak ada anak manual yang perlu dihapus — dicatat di
    // audit saja.
    if (
      method === "DELETE" && parts.length === 6 && parts[0] === "sites" &&
      parts[2] === "novels" && parts[4] === "chapters"
    ) {
      const slug = parts[1];
      const id = parts[3];
      const chapterId = parts[5];
      // (a) Bab harus ada + milik novel ini.
      const found = await proxyToSite(
        slug,
        "chapters",
        `select=id,novel_id,chapter_number,title&novel_id=eq.${
          encodeURIComponent(id)
        }&id=eq.${encodeURIComponent(chapterId)}&limit=1`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Bab tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa bab.",
            data: found.data,
          });
      }
      const chapterRow = (Array.isArray(found.data) ? found.data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!chapterRow) return err(req, 404, "Bab tidak ditemukan.");
      const novelId = String(chapterRow.novel_id ?? "");
      let novelTitle = "";
      const novelRes = await proxyToSite(
        slug,
        "novels",
        `select=id,title&id=eq.${encodeURIComponent(novelId)}`,
        "GET",
        null,
      );
      if (Array.isArray(novelRes.data) && novelRes.data[0]) {
        novelTitle = String(
          (novelRes.data[0] as Record<string, unknown>).title ?? "",
        );
      }
      // (b) Hapus bab.
      const del = await proxyToSite(
        slug,
        "chapters",
        `id=eq.${encodeURIComponent(chapterId)}`,
        "DELETE",
        null,
      );
      if (del.status >= 400) {
        return json(req, del.status, {
          ok: false,
          error: "Gagal menghapus bab.",
          data: del.data,
        });
      }
      // (c) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: "chapter.delete",
        site_slug: slug,
        target_type: "chapter",
        target_id: chapterId,
        detail: {
          novel_id: novelId,
          novel_title: novelTitle,
          chapter_number: chapterRow.chapter_number ?? null,
          title: String(chapterRow.title ?? ""),
        },
      });
      return json(req, 200, {
        ok: true,
        deleted: chapterId,
        title: String(chapterRow.title ?? ""),
      });
    }

    // ----- POST /sites/:slug/novels/:id/premium — Jadikan Premium/Gratis (admin) -----
    // Admin membuat novel jadi Premium TANPA permintaan/kontrak dari
    // penulis (dipakai juga untuk menguji rantai kontrak: buka bab
    // berbayar -> royalti 70% tercatat di author_royalties).
    // Body: { premium (bool, wajib), price? (int >= 1, default 3,
    // harga bab berbayar — TANPA batas atas), prices? (harga PER BAB:
    // [{chapter_number, coin_price}] atau {"6": 2} — menggantikan
    // harga seragam untuk bab yang disebut), grant_contract? (bool,
    // default true) }.
    // premium=true: novels.is_premium=true; bab 1-5 dipaksa coin_price=0
    // (aturan situs: 5 bab pertama selalu gratis); bab 6+ disamakan ke
    // price. grant_contract=true: beri/terima kontrak penulis novel
    // ini (contract_applications status 'approved') supaya lencana
    // kontrak + halaman Penghasilan penulis aktif; bila sudah ada
    // pengajuan aktif (pending/approved) untuk novel ini, yang pending
    // diubah jadi approved, yang approved dibiarkan.
    // premium=false: is_premium=false saja (harga bab + kontrak
    // dibiarkan — kunci hilang karena is_premium false).
    if (
      method === "POST" && parts.length === 5 && parts[0] === "sites" &&
      parts[2] === "novels" && parts[4] === "premium"
    ) {
      const slug = parts[1];
      const id = parts[3];
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          .test(id)
      ) {
        return err(req, 400, "id novel wajib diisi (uuid).");
      }
      const body = await readJsonBody(req);
      if (typeof body.premium !== "boolean") {
        return err(req, 400, "premium (boolean) wajib diisi.");
      }
      const wantPremium = body.premium === true;
      let price = 3;
      if (body.price !== undefined && body.price !== null) {
        price = Number(body.price);
        if (!Number.isInteger(price) || price < 1) {
          return err(req, 400, "price harus bilangan bulat >= 1 koin.");
        }
      }
      // Harga per bab (opsional): [{chapter_number, coin_price}] atau
      // {"6": 2, "7": 5}. Bila ada, menggantikan harga seragam untuk
      // bab yang disebut; bab 6+ yang tidak disebut ikut harga seragam.
      let perChapter: { n: number; p: number }[] | null = null;
      if (body.prices !== undefined && body.prices !== null) {
        const raw = body.prices as unknown;
        const entries: [unknown, unknown][] = Array.isArray(raw)
          ? (raw as Record<string, unknown>[]).map((r) => [
            r?.chapter_number,
            r?.coin_price,
          ] as [unknown, unknown])
          : Object.entries(raw as Record<string, unknown>);
        perChapter = [];
        for (const [cn, cp] of entries) {
          const n = Number(cn);
          const p = Number(cp);
          if (!Number.isInteger(n) || n < 6) {
            return err(
              req,
              400,
              "prices: chapter_number harus bilangan bulat >= 6.",
            );
          }
          if (!Number.isInteger(p) || p < 0) {
            return err(
              req,
              400,
              "prices: coin_price harus bilangan bulat >= 0 koin.",
            );
          }
          perChapter.push({ n, p });
        }
        if (perChapter.length === 0) perChapter = null;
      }
      const grantContract = body.grant_contract !== false;
      // (a) Novel harus ada (ambil judul + author_id untuk kontrak).
      const foundNovel = await proxyToSite(
        slug,
        "novels",
        `select=id,title,author_id,is_premium&id=eq.${
          encodeURIComponent(id)
        }`,
        "GET",
        null,
      );
      if (foundNovel.status >= 400) {
        return foundNovel.status === 404
          ? err(req, 404, "Novel tidak ditemukan.")
          : json(req, foundNovel.status, {
            ok: false,
            error: "Gagal memeriksa novel.",
            data: foundNovel.data,
          });
      }
      if (!Array.isArray(foundNovel.data) || foundNovel.data.length === 0) {
        return err(req, 404, "Novel tidak ditemukan.");
      }
      const premNovel = foundNovel.data[0] as Record<string, unknown>;
      const premTitle = String(premNovel.title ?? "");
      const premAuthorId = String(premNovel.author_id ?? "");
      // (b) PATCH is_premium.
      const updNovel = await proxyToSite(
        slug,
        "novels",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        { is_premium: wantPremium, updated_at: new Date().toISOString() },
      );
      if (updNovel.status >= 400) {
        const msg = JSON.stringify(updNovel.data ?? "");
        if (
          updNovel.status === 404 ||
          /is_premium|column.*does not exist|PGRST204/i.test(msg)
        ) {
          return err(
            req,
            501,
            "Fitur Premium belum tersedia di situs ini (kolom is_premium belum ada di tabel novels — jalankan migrasi premium Nara).",
          );
        }
        return json(req, updNovel.status, {
          ok: false,
          error: "Gagal mengubah status Premium novel.",
          data: updNovel.data,
        });
      }
      let contract: string = "skipped";
      if (wantPremium) {
        // (c) Bab 1-5 gratis (0); bab 6+ sesuai harga (per bab bila
        // dikirim, kalau tidak harga seragam; bab 6+ yang tidak
        // disebut di prices ikut harga seragam).
        const freeUpd = await proxyToSite(
          slug,
          "chapters",
          `novel_id=eq.${encodeURIComponent(id)}&chapter_number=lte.5`,
          "PATCH",
          { coin_price: 0 },
        );
        let paidErr: { status: number; data: unknown } | null = null;
        if (freeUpd.status >= 400) paidErr = freeUpd;
        const applyPrice = async (filter: string, p: number) => {
          const r = await proxyToSite(
            slug,
            "chapters",
            `novel_id=eq.${encodeURIComponent(id)}&${filter}`,
            "PATCH",
            { coin_price: p },
          );
          if (r.status >= 400 && !paidErr) paidErr = r;
        };
        if (perChapter) {
          const byPrice = new Map<number, number[]>();
          for (const { n, p } of perChapter) {
            const arr = byPrice.get(p) ?? [];
            arr.push(n);
            byPrice.set(p, arr);
          }
          for (const [p, nums] of byPrice) {
            await applyPrice(`chapter_number=in.(${nums.join(",")})`, p);
          }
          const mentioned = new Set(perChapter.map((x) => x.n));
          const allCh = await proxyToSite(
            slug,
            "chapters",
            `select=chapter_number&novel_id=eq.${
              encodeURIComponent(id)
            }&chapter_number=gte.6`,
            "GET",
            null,
          );
          const unmentioned = (Array.isArray(allCh.data) ? allCh.data : [])
            .map((r) => Number((r as Record<string, unknown>).chapter_number))
            .filter((n) => Number.isInteger(n) && !mentioned.has(n));
          if (unmentioned.length > 0) {
            await applyPrice(
              `chapter_number=in.(${unmentioned.join(",")})`,
              price,
            );
          }
        } else {
          await applyPrice("chapter_number=gte.6", price);
        }
        if (paidErr) {
          const msg = JSON.stringify(paidErr.data ?? "");
          if (/coin_price|column.*does not exist|PGRST204/i.test(msg)) {
            return err(
              req,
              501,
              "Fitur Premium belum tersedia di situs ini (kolom coin_price belum ada di tabel chapters — jalankan migrasi premium Nara).",
            );
          }
          return json(req, 502, {
            ok: false,
            error: "Novel sudah Premium, tetapi harga bab gagal disamakan.",
            data: paidErr.data,
          });
        }
        // (d) Kontrak penulis (opsional, default ya).
        if (grantContract && premAuthorId) {
          const existing = await proxyToSite(
            slug,
            "contract_applications",
            `select=id,status&novel_id=eq.${encodeURIComponent(id)}` +
              `&status=in.(pending,approved)&limit=1`,
            "GET",
            null,
          );
          const exRow = (Array.isArray(existing.data)
            ? existing.data[0]
            : undefined) as Record<string, unknown> | undefined;
          if (exRow && String(exRow.status ?? "") === "approved") {
            contract = "already";
          } else if (exRow && String(exRow.status ?? "") === "pending") {
            const ap = await proxyToSite(
              slug,
              "contract_applications",
              `id=eq.${encodeURIComponent(String(exRow.id ?? ""))}`,
              "PATCH",
              {
                status: "approved",
                reviewed_at: new Date().toISOString(),
                review_note: "Disetujui admin lewat Jadikan Premium.",
              },
            );
            contract = ap.status >= 400 ? "failed" : "granted";
          } else {
            const ins = await proxyToSite(
              slug,
              "contract_applications",
              "",
              "POST",
              {
                novel_id: id,
                author_id: premAuthorId,
                status: "approved",
                reviewed_at: new Date().toISOString(),
                review_note: "Diberi admin lewat Jadikan Premium.",
              },
            );
            contract = ins.status >= 400 ? "failed" : "granted";
          }
        }
      }
      // (e) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: wantPremium ? "novel.premium.grant" : "novel.premium.revoke",
        site_slug: slug,
        target_type: "novel",
        target_id: id,
        detail: {
          title: premTitle,
          author_id: premAuthorId,
          price: wantPremium ? price : null,
          prices: wantPremium && perChapter ? perChapter.length : null,
          contract,
        },
      });
      return json(req, 200, {
        ok: true,
        novel: (Array.isArray(updNovel.data) ? updNovel.data[0] : updNovel.data) ??
          premNovel,
        premium: wantPremium,
        price: wantPremium ? price : null,
        prices: wantPremium && perChapter ? perChapter.length : null,
        contract,
      });
    }

    // ----- PATCH /sites/:slug/novels/:id/chapters/:chapterId — ubah harga satu bab -----
    // Body: { coin_price (int >= 0, wajib) }. 0 = bab gratis walau novel
    // Premium. TANPA batas atas (perintah pemilik 2026-12-01). Harga mengikuti aturan situs (1 koin = Rp100; diamond 3x).
    if (
      method === "PATCH" && parts.length === 6 && parts[0] === "sites" &&
      parts[2] === "novels" && parts[4] === "chapters"
    ) {
      const slug = parts[1];
      const id = parts[3];
      const chapterId = parts[5];
      const body = await readJsonBody(req);
      const coinPrice = Number(body.coin_price);
      if (
        body.coin_price === undefined ||
        !Number.isInteger(coinPrice) || coinPrice < 0
      ) {
        return err(req, 400, "coin_price harus bilangan bulat >= 0 koin.");
      }
      const foundCh = await proxyToSite(
        slug,
        "chapters",
        `select=id,novel_id,chapter_number,title,coin_price&novel_id=eq.${
          encodeURIComponent(id)
        }&id=eq.${encodeURIComponent(chapterId)}&limit=1`,
        "GET",
        null,
      );
      if (foundCh.status >= 400) {
        return foundCh.status === 404
          ? err(req, 404, "Bab tidak ditemukan.")
          : json(req, foundCh.status, {
            ok: false,
            error: "Gagal memeriksa bab.",
            data: foundCh.data,
          });
      }
      const chRow = (Array.isArray(foundCh.data) ? foundCh.data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!chRow) return err(req, 404, "Bab tidak ditemukan.");
      let chNovelTitle = "";
      const chNovelRes = await proxyToSite(
        slug,
        "novels",
        `select=id,title&id=eq.${encodeURIComponent(id)}`,
        "GET",
        null,
      );
      if (Array.isArray(chNovelRes.data) && chNovelRes.data[0]) {
        chNovelTitle = String(
          (chNovelRes.data[0] as Record<string, unknown>).title ?? "",
        );
      }
      const updCh = await proxyToSite(
        slug,
        "chapters",
        `id=eq.${encodeURIComponent(chapterId)}`,
        "PATCH",
        { coin_price: coinPrice },
      );
      if (updCh.status >= 400) {
        const msg = JSON.stringify(updCh.data ?? "");
        if (
          updCh.status === 404 ||
          /coin_price|column.*does not exist|PGRST204/i.test(msg)
        ) {
          return err(
            req,
            501,
            "Fitur Premium belum tersedia di situs ini (kolom coin_price belum ada di tabel chapters — jalankan migrasi premium Nara).",
          );
        }
        return json(req, updCh.status, {
          ok: false,
          error: "Gagal mengubah harga bab.",
          data: updCh.data,
        });
      }
      await writeAudit({
        admin_email: admin.email,
        action: "chapter.price.update",
        site_slug: slug,
        target_type: "chapter",
        target_id: chapterId,
        detail: {
          novel_id: id,
          novel_title: chNovelTitle,
          chapter_number: chRow.chapter_number ?? null,
          title: String(chRow.title ?? ""),
          coin_price: coinPrice,
        },
      });
      return json(req, 200, {
        ok: true,
        chapter: (Array.isArray(updCh.data) ? updCh.data[0] : updCh.data) ??
          chRow,
        coin_price: coinPrice,
      });
    }

    // ----- POST /sites/:slug/novels/:id/chapters/prices — samakan harga bab berbayar -----
    // Body: { price (int >= 1, wajib), from_chapter? (int, default 6) }.
    // TANPA batas atas (perintah pemilik 2026-12-01).
    // Mengubah coin_price SEMUA bab dengan nomor >= from_chapter jadi
    // price (bab di bawah itu tidak disentuh — 1-5 tetap gratis).
    if (
      method === "POST" && parts.length === 6 && parts[0] === "sites" &&
      parts[2] === "novels" && parts[4] === "chapters" &&
      parts[5] === "prices"
    ) {
      const slug = parts[1];
      const id = parts[3];
      const body = await readJsonBody(req);
      const price = Number(body.price);
      if (
        body.price === undefined ||
        !Number.isInteger(price) || price < 1
      ) {
        return err(req, 400, "price harus bilangan bulat >= 1 koin.");
      }
      let fromChapter = 6;
      if (body.from_chapter !== undefined && body.from_chapter !== null) {
        fromChapter = Number(body.from_chapter);
        if (!Number.isInteger(fromChapter) || fromChapter < 1) {
          return err(req, 400, "from_chapter harus bilangan bulat >= 1.");
        }
      }
      const novelRes = await proxyToSite(
        slug,
        "novels",
        `select=id,title&id=eq.${encodeURIComponent(id)}`,
        "GET",
        null,
      );
      if (novelRes.status >= 400) {
        return novelRes.status === 404
          ? err(req, 404, "Novel tidak ditemukan.")
          : json(req, novelRes.status, {
            ok: false,
            error: "Gagal memeriksa novel.",
            data: novelRes.data,
          });
      }
      if (!Array.isArray(novelRes.data) || novelRes.data.length === 0) {
        return err(req, 404, "Novel tidak ditemukan.");
      }
      const bulkTitle = String(
        (novelRes.data[0] as Record<string, unknown>).title ?? "",
      );
      const bulk = await proxyToSite(
        slug,
        "chapters",
        `novel_id=eq.${encodeURIComponent(id)}` +
          `&chapter_number=gte.${fromChapter}`,
        "PATCH",
        { coin_price: price },
      );
      if (bulk.status >= 400) {
        const msg = JSON.stringify(bulk.data ?? "");
        if (
          bulk.status === 404 ||
          /coin_price|column.*does not exist|PGRST204/i.test(msg)
        ) {
          return err(
            req,
            501,
            "Fitur Premium belum tersedia di situs ini (kolom coin_price belum ada di tabel chapters — jalankan migrasi premium Nara).",
          );
        }
        return json(req, bulk.status, {
          ok: false,
          error: "Gagal menyamakan harga bab.",
          data: bulk.data,
        });
      }
      const updatedCount = Array.isArray(bulk.data) ? bulk.data.length : 0;
      await writeAudit({
        admin_email: admin.email,
        action: "chapter.price.bulk",
        site_slug: slug,
        target_type: "novel",
        target_id: id,
        detail: {
          novel_title: bulkTitle,
          price,
          from_chapter: fromChapter,
          updated_count: updatedCount,
        },
      });
      return json(req, 200, {
        ok: true,
        price,
        from_chapter: fromChapter,
        updated: updatedCount,
      });
    }

    // ----- POST /sites/:slug/novels/:id/suspend | /unsuspend — tangguhkan/buka novel -----
    // Kolom di tabel novels (migrasi Nara): status 'suspended' +
    // suspended_reason text + suspended_at timestamptz. Bila migrasi
    // belum dijalankan, PATCH gagal dan dijawab 501 yang jujur —
    // jangan klaim sukses. Unsuspend mengembalikan status ke 'approved';
    // status sebelumnya tidak disimpan di novel — dicatat di audit.
    if (
      method === "POST" && parts.length === 5 && parts[0] === "sites" &&
      parts[2] === "novels" &&
      (parts[4] === "suspend" || parts[4] === "unsuspend")
    ) {
      const slug = parts[1];
      const id = parts[3];
      const isSuspend = parts[4] === "suspend";
      // (a) Novel harus ada.
      const found = await proxyToSite(
        slug,
        "novels",
        `select=id,title,status&id=eq.${encodeURIComponent(id)}`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Novel tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa novel.",
            data: found.data,
          });
      }
      const novelRow = (Array.isArray(found.data) ? found.data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!novelRow) return err(req, 404, "Novel tidak ditemukan.");
      const title = String(novelRow.title ?? "");
      const previousStatus = String(novelRow.status ?? "");
      // (b) Alasan wajib untuk suspend.
      let reason = "";
      if (isSuspend) {
        const body = await readJsonBody(req);
        reason = String(body.reason ?? "").trim();
        if (!reason) {
          return err(req, 400, "Alasan penangguhan wajib diisi.");
        }
      }
      // (c) PATCH status penangguhan.
      const patch = isSuspend
        ? {
          status: "suspended",
          suspended_reason: reason,
          suspended_at: new Date().toISOString(),
        }
        : { status: "approved", suspended_reason: null, suspended_at: null };
      const upd = await proxyToSite(
        slug,
        "novels",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        patch,
      );
      if (upd.status >= 400) {
        if (isMissingColumnError(upd.status, upd.data)) {
          return err(
            req,
            501,
            "Fitur penangguhan novel belum tersedia di situs ini (kolom suspended_reason / status 'suspended' belum ada di tabel novels — migrasi belum dijalankan).",
          );
        }
        return json(req, upd.status, {
          ok: false,
          error: isSuspend
            ? "Gagal menangguhkan novel."
            : "Gagal membuka penangguhan novel.",
          data: upd.data,
        });
      }
      const novel = (Array.isArray(upd.data) ? upd.data[0] : upd.data) as
        | Record<string, unknown>
        | undefined;
      // (d) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: isSuspend ? "novel.suspend" : "novel.unsuspend",
        site_slug: slug,
        target_type: "novel",
        target_id: id,
        detail: isSuspend
          ? { title, reason, previous_status: previousStatus }
          : { title, previous_status: previousStatus },
      });
      return json(req, 200, { ok: true, novel: novel ?? novelRow });
    }

    // ----- POST /sites/:slug/novels/:id/chapters/:chapterId/suspend | /unsuspend -----
    // Pola sama seperti suspend novel: kolom chapters (migrasi Nara):
    // status 'suspended' + suspended_reason + suspended_at. Bila
    // migrasi belum dijalankan, jawab 501 yang jujur.
    if (
      method === "POST" && parts.length === 7 && parts[0] === "sites" &&
      parts[2] === "novels" && parts[4] === "chapters" &&
      (parts[6] === "suspend" || parts[6] === "unsuspend")
    ) {
      const slug = parts[1];
      const id = parts[3];
      const chapterId = parts[5];
      const isSuspend = parts[6] === "suspend";
      // (a) Bab harus ada + milik novel ini.
      const found = await proxyToSite(
        slug,
        "chapters",
        `select=id,novel_id,chapter_number,title,status&novel_id=eq.${
          encodeURIComponent(id)
        }&id=eq.${encodeURIComponent(chapterId)}&limit=1`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Bab tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa bab.",
            data: found.data,
          });
      }
      const chapterRow = (Array.isArray(found.data) ? found.data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!chapterRow) return err(req, 404, "Bab tidak ditemukan.");
      const novelId = String(chapterRow.novel_id ?? "");
      const previousStatus = String(chapterRow.status ?? "");
      let novelTitle = "";
      const novelRes = await proxyToSite(
        slug,
        "novels",
        `select=id,title&id=eq.${encodeURIComponent(novelId)}`,
        "GET",
        null,
      );
      if (Array.isArray(novelRes.data) && novelRes.data[0]) {
        novelTitle = String(
          (novelRes.data[0] as Record<string, unknown>).title ?? "",
        );
      }
      // (b) Alasan wajib untuk suspend.
      let reason = "";
      if (isSuspend) {
        const body = await readJsonBody(req);
        reason = String(body.reason ?? "").trim();
        if (!reason) {
          return err(req, 400, "Alasan penangguhan wajib diisi.");
        }
      }
      // (c) PATCH status penangguhan.
      const patch = isSuspend
        ? {
          status: "suspended",
          suspended_reason: reason,
          suspended_at: new Date().toISOString(),
        }
        : { status: "approved", suspended_reason: null, suspended_at: null };
      const upd = await proxyToSite(
        slug,
        "chapters",
        `id=eq.${encodeURIComponent(chapterId)}`,
        "PATCH",
        patch,
      );
      if (upd.status >= 400) {
        if (isMissingColumnError(upd.status, upd.data)) {
          return err(
            req,
            501,
            "Fitur penangguhan bab belum tersedia di situs ini (kolom suspended_reason / status 'suspended' belum ada di tabel chapters — migrasi belum dijalankan).",
          );
        }
        return json(req, upd.status, {
          ok: false,
          error: isSuspend
            ? "Gagal menangguhkan bab."
            : "Gagal membuka penangguhan bab.",
          data: upd.data,
        });
      }
      const chapter = (Array.isArray(upd.data) ? upd.data[0] : upd.data) as
        | Record<string, unknown>
        | undefined;
      // (d) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: isSuspend ? "chapter.suspend" : "chapter.unsuspend",
        site_slug: slug,
        target_type: "chapter",
        target_id: chapterId,
        detail: isSuspend
          ? {
            novel_id: novelId,
            novel_title: novelTitle,
            chapter_number: chapterRow.chapter_number ?? null,
            title: String(chapterRow.title ?? ""),
            reason,
            previous_status: previousStatus,
          }
          : {
            novel_id: novelId,
            novel_title: novelTitle,
            chapter_number: chapterRow.chapter_number ?? null,
            title: String(chapterRow.title ?? ""),
            previous_status: previousStatus,
          },
      });
      return json(req, 200, { ok: true, chapter: chapter ?? chapterRow });
    }

    // ----- DELETE /sites/:slug/authors/:id — hapus penulis -----
    // Novel mereka SELAMAT (author_id ON DELETE SET NULL); dompet +
    // riwayat koin + kontrak + chat ikut CASCADE — itu semantik yang
    // sudah dipakai Nara Novel sendiri di admin_delete_author.
    // Blokir penulis BUKAN di sini, melainkan di rute
    // POST /sites/:slug/authors/:id/block|unblock di bawah
    // (kolom authors.is_banned / banned_reason / banned_at).
    if (
      method === "DELETE" && parts.length === 4 && parts[0] === "sites" &&
      parts[2] === "authors"
    ) {
      const slug = parts[1];
      const id = parts[3];
      // (a) Penulis harus ada.
      const found = await proxyToSite(
        slug,
        "authors",
        `select=id,username,display_name&id=eq.${encodeURIComponent(id)}`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Penulis tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa penulis.",
            data: found.data,
          });
      }
      const authorRow = (Array.isArray(found.data) ? found.data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!authorRow) return err(req, 404, "Penulis tidak ditemukan.");
      const username = String(authorRow.username ?? "");
      const displayName = String(authorRow.display_name ?? "");
      // (b) Hitung novel miliknya (akan selamat, author jadi null).
      let novelsKept = await siteTableCount(
        slug,
        "novels",
        `author_id=eq.${encodeURIComponent(id)}`,
      );
      if (novelsKept === null) {
        const list = await proxyToSite(
          slug,
          "novels",
          `select=id&author_id=eq.${encodeURIComponent(id)}&limit=1000`,
          "GET",
          null,
        );
        novelsKept = Array.isArray(list.data) ? list.data.length : 0;
      }
      // (c) Hapus penulis.
      const del = await proxyToSite(
        slug,
        "authors",
        `id=eq.${encodeURIComponent(id)}`,
        "DELETE",
        null,
      );
      if (del.status >= 400) {
        return json(req, del.status, {
          ok: false,
          error: "Gagal menghapus penulis.",
          data: del.data,
        });
      }
      // (d) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: "author.delete",
        site_slug: slug,
        target_type: "author",
        target_id: id,
        detail: {
          username,
          display_name: displayName,
          novels_kept: novelsKept,
        },
      });
      return json(req, 200, {
        ok: true,
        deleted: id,
        novels_kept: novelsKept,
      });
    }

    // ----- POST /sites/:slug/authors/:id/block | /unblock — blokir/buka blokir penulis -----
    // Kolom di tabel authors (migrasi Nara): is_banned boolean,
    // banned_reason text, banned_at timestamptz. Bila migrasi belum
    // dijalankan di Nara, PATCH gagal dan dijawab 501 yang jujur —
    // jangan klaim sukses.
    if (
      method === "POST" && parts.length === 5 && parts[0] === "sites" &&
      parts[2] === "authors" &&
      (parts[4] === "block" || parts[4] === "unblock")
    ) {
      const slug = parts[1];
      const id = parts[3];
      const isBlock = parts[4] === "block";
      // (a) Penulis harus ada.
      const found = await proxyToSite(
        slug,
        "authors",
        `select=id,username,display_name,is_banned&id=eq.${
          encodeURIComponent(id)
        }`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Penulis tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa penulis.",
            data: found.data,
          });
      }
      const authorRow = (Array.isArray(found.data) ? found.data[0] : undefined) as
        | Record<string, unknown>
        | undefined;
      if (!authorRow) return err(req, 404, "Penulis tidak ditemukan.");
      const username = String(authorRow.username ?? "");
      const displayName = String(authorRow.display_name ?? "");
      // (b) Alasan wajib untuk blokir.
      let reason = "";
      if (isBlock) {
        const body = await readJsonBody(req);
        reason = String(body.reason ?? "").trim();
        if (!reason) {
          return err(req, 400, "Alasan blokir wajib diisi.");
        }
      }
      // (c) PATCH status blokir.
      const patch = isBlock
        ? {
          is_banned: true,
          banned_reason: reason,
          banned_at: new Date().toISOString(),
        }
        : { is_banned: false, banned_reason: null, banned_at: null };
      const upd = await proxyToSite(
        slug,
        "authors",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        patch,
      );
      if (upd.status >= 400) {
        // Kolom belum ada di Nara (migrasi belum dijalankan):
        // PostgREST menolak kolom tak dikenal (PGRST204 / 400).
        // Penulis baru saja terverifikasi ada, jadi 404 di sini pun
        // berarti tabel/kolom belum tersedia, bukan penulis hilang.
        const msg = JSON.stringify(upd.data ?? "");
        if (
          upd.status === 404 ||
          /is_banned|banned_reason|banned_at|column.*does not exist|PGRST204/i
            .test(msg)
        ) {
          return err(
            req,
            501,
            "Fitur blokir penulis belum tersedia di situs ini (kolom is_banned belum ada di tabel authors — migrasi belum dijalankan).",
          );
        }
        return json(req, upd.status, {
          ok: false,
          error: isBlock
            ? "Gagal memblokir penulis."
            : "Gagal membuka blokir penulis.",
          data: upd.data,
        });
      }
      const author = (Array.isArray(upd.data) ? upd.data[0] : upd.data) as
        | Record<string, unknown>
        | undefined;
      // (d) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: isBlock ? "author.block" : "author.unblock",
        site_slug: slug,
        target_type: "author",
        target_id: id,
        detail: isBlock
          ? { username, display_name: displayName, reason }
          : { username, display_name: displayName },
      });
      return json(req, 200, { ok: true, author: author ?? authorRow });
    }

    // ----- POST /sites/:slug/coins/grant — beri koin/diamond gratis -----
    // Untuk pemberian gratis (mis. akun uji coba), TANPA top-up/gateway.
    // Body: { author_id (uuid wajib), amount (int > 0),
    // reason? (default "Pemberian koin oleh admin"),
    // currency? 'koin'|'diamond' (default 'koin') }.
    // Bila salah satu langkah gagal, jawab error jujur — jangan klaim
    // sukses sebagian (audit hanya ditulis bila SEMUA langkah sukses).
    if (
      method === "POST" && parts.length === 4 && parts[0] === "sites" &&
      parts[2] === "coins" && parts[3] === "grant"
    ) {
      const slug = parts[1];
      const body = await readJsonBody(req);
      const authorId = String(body.author_id ?? "").trim();
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          .test(authorId)
      ) {
        return err(req, 400, "author_id wajib diisi (uuid).");
      }
      const amount = Number(body.amount);
      if (!Number.isInteger(amount) || amount <= 0) {
        return err(req, 400, "amount harus bilangan bulat lebih dari 0.");
      }
      const reason = String(body.reason ?? "").trim() ||
        "Pemberian koin oleh admin";
      const currency = String(body.currency ?? "koin").trim().toLowerCase();
      if (currency !== "koin" && currency !== "diamond") {
        return err(req, 400, "currency harus 'koin' atau 'diamond'.");
      }
      // (a) Penulis harus ada (ambil username/display_name untuk audit,
      // supaya teks aktivitas bisa menampilkan nama, bukan UUID).
      const found = await proxyToSite(
        slug,
        "authors",
        `select=id,username,display_name&id=eq.${encodeURIComponent(authorId)}`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Penulis tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa penulis.",
            data: found.data,
          });
      }
      if (!Array.isArray(found.data) || found.data.length === 0) {
        return err(req, 404, "Penulis tidak ditemukan.");
      }
      const grantAuthor = found.data[0] as Record<string, unknown>;
      const grantUsername = String(grantAuthor.username ?? "");
      const grantDisplayName = String(grantAuthor.display_name ?? "");
      // (b) Baca dompet; buat bila belum ada, tambah bila sudah ada.
      const walletRes = await proxyToSite(
        slug,
        "coin_wallets",
        `select=author_id,balance,diamond_balance&author_id=eq.${
          encodeURIComponent(authorId)
        }`,
        "GET",
        null,
      );
      if (walletRes.status >= 400) {
        return json(req, walletRes.status, {
          ok: false,
          error: "Gagal membaca dompet koin.",
          data: walletRes.data,
        });
      }
      const walletRow = (Array.isArray(walletRes.data)
        ? walletRes.data[0]
        : undefined) as Record<string, unknown> | undefined;
      const oldBalance = Number(walletRow?.balance ?? 0) || 0;
      const oldDiamond = Number(walletRow?.diamond_balance ?? 0) || 0;
      const newBalance = currency === "koin"
        ? oldBalance + amount
        : oldBalance;
      const newDiamond = currency === "diamond"
        ? oldDiamond + amount
        : oldDiamond;
      if (newBalance < 0 || newDiamond < 0) {
        return err(req, 400, "Saldo hasil pemberian tidak boleh negatif.");
      }
      if (!walletRow) {
        const ins = await proxyToSite(slug, "coin_wallets", "", "POST", {
          author_id: authorId,
          balance: newBalance,
          diamond_balance: newDiamond,
        });
        if (ins.status >= 400) {
          return json(req, ins.status, {
            ok: false,
            error: "Gagal membuat dompet koin.",
            data: ins.data,
          });
        }
      } else {
        const upd = await proxyToSite(
          slug,
          "coin_wallets",
          `author_id=eq.${encodeURIComponent(authorId)}`,
          "PATCH",
          { balance: newBalance, diamond_balance: newDiamond },
        );
        if (upd.status >= 400) {
          return json(req, upd.status, {
            ok: false,
            error: "Gagal menambah saldo dompet.",
            data: upd.data,
          });
        }
      }
      // (c) Catat transaksi. Bila ini gagal, dompet SUDAH berubah —
      // sampaikan itu jujur di error, jangan klaim sukses.
      const tx = await proxyToSite(slug, "coin_transactions", "", "POST", {
        author_id: authorId,
        amount,
        source: "admin_grant",
        ref_id: reason,
        currency,
      });
      if (tx.status >= 400) {
        return json(req, tx.status, {
          ok: false,
          error: "Saldo dompet sudah ditambah, tetapi pencatatan transaksi gagal. Periksa dompet dan riwayat koin sebelum mengulang.",
          data: tx.data,
        });
      }
      // Baca ulang saldo akhir dari dompet (otoritatif).
      let finalBalance = newBalance;
      let finalDiamond = newDiamond;
      const again = await proxyToSite(
        slug,
        "coin_wallets",
        `select=balance,diamond_balance&author_id=eq.${
          encodeURIComponent(authorId)
        }`,
        "GET",
        null,
      );
      if (Array.isArray(again.data) && again.data[0]) {
        const w = again.data[0] as Record<string, unknown>;
        finalBalance = Number(w.balance ?? newBalance) || newBalance;
        finalDiamond = Number(w.diamond_balance ?? newDiamond) || newDiamond;
      }
      // (d) Audit + respons (hanya setelah semua langkah sukses).
      await writeAudit({
        admin_email: admin.email,
        action: "coins.grant",
        site_slug: slug,
        target_type: "coin_wallet",
        target_id: authorId,
        detail: {
          author_id: authorId,
          username: grantUsername,
          display_name: grantDisplayName,
          amount,
          currency,
          reason,
        },
      });
      return json(req, 200, {
        ok: true,
        author_id: authorId,
        amount,
        currency,
        balance: finalBalance,
        diamond_balance: finalDiamond,
      });
    }

    // ----- POST /sites/:slug/authors/:id/vip — beri/cabut VIP manual -----
    // Admin menentukan VIP penulis (mis. penulis yang banyak berkontribusi).
    // Body: { level (int 0-10, wajib), reason? (catatan admin, opsional) }.
    // level 1-10: vip_override = level, avatar_border = level — sampul nama
    // + bingkai avatar penulis mengikuti level ini (lihat halaman Sampul
    // Nama di panel). level 0: hapus VIP manual — vip_override = null,
    // avatar_border = 0, VIP kembali dihitung otomatis dari total_topup_rp.
    if (
      method === "POST" && parts.length === 5 && parts[0] === "sites" &&
      parts[2] === "authors" && parts[4] === "vip"
    ) {
      const slug = parts[1];
      const id = parts[3];
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          .test(id)
      ) {
        return err(req, 400, "id penulis wajib diisi (uuid).");
      }
      const body = await readJsonBody(req);
      const level = Number(body.level);
      if (!Number.isInteger(level) || level < 0 || level > 10) {
        return err(req, 400, "level harus bilangan bulat 0-10 (0 = hapus VIP).");
      }
      const reason = String(body.reason ?? "").trim();
      // (a) Penulis harus ada (ambil username/display_name untuk audit).
      const found = await proxyToSite(
        slug,
        "authors",
        `select=id,username,display_name,vip_override,avatar_border,name_cover,total_topup_rp&id=eq.${
          encodeURIComponent(id)
        }`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        return found.status === 404
          ? err(req, 404, "Penulis tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa penulis.",
            data: found.data,
          });
      }
      if (!Array.isArray(found.data) || found.data.length === 0) {
        return err(req, 404, "Penulis tidak ditemukan.");
      }
      const vipAuthor = found.data[0] as Record<string, unknown>;
      const vipUsername = String(vipAuthor.username ?? "");
      const vipDisplayName = String(vipAuthor.display_name ?? "");
      // (b) PATCH vip_override + avatar_border.
      const patch: Record<string, unknown> = level === 0
        ? { vip_override: null, avatar_border: 0 }
        : { vip_override: level, avatar_border: level };
      if (level === 0 && String(vipAuthor.name_cover ?? "").startsWith("vip-")) {
        // Sampul VIP manual ikut dicabut — kalau tidak, nama penulis
        // tetap memakai sampul VIP meski status VIP-nya sudah dihapus.
        patch.name_cover = null;
      }
      const upd = await proxyToSite(
        slug,
        "authors",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        patch,
      );
      if (upd.status >= 400) {
        // Kolom belum ada di Nara (migrasi VIP belum dijalankan):
        // PostgREST menolak kolom tak dikenal (PGRST204 / 400).
        const msg = JSON.stringify(upd.data ?? "");
        if (
          upd.status === 404 ||
          /vip_override|avatar_border|column.*does not exist|PGRST204/i
            .test(msg)
        ) {
          return err(
            req,
            501,
            "Fitur VIP belum tersedia di situs ini (kolom vip_override/avatar_border belum ada di tabel authors — migrasi VIP belum dijalankan).",
          );
        }
        return json(req, upd.status, {
          ok: false,
          error: level === 0
            ? "Gagal menghapus VIP penulis."
            : "Gagal memberi VIP ke penulis.",
          data: upd.data,
        });
      }
      const author = (Array.isArray(upd.data) ? upd.data[0] : upd.data) as
        | Record<string, unknown>
        | undefined;
      // (c) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: level === 0 ? "author.vip.revoke" : "author.vip.grant",
        site_slug: slug,
        target_type: "author",
        target_id: id,
        detail: {
          username: vipUsername,
          display_name: vipDisplayName,
          level,
          reason,
        },
      });
      return json(req, 200, {
        ok: true,
        author: author ?? vipAuthor,
        level,
      });
    }

    // ----- POST /sites/:slug/authors/:id/name-cover — beri/cabut sampul nama manual -----
    // Admin memberikan sampul nama ke penulis dari halaman Sampul Nama
    // (klik sampul -> pilih penulis). Sampul ini LANGSUNG terpasang di
    // nama akun penulis di website Nara (Edge Nara mengembalikan
    // authors.name_cover; situs menampilkannya, menang atas sampul
    // otomatis dari VIP/status).
    // Body: { cover (string|null), level? (int 0-10, opsional), reason? }.
    // - cover 'vip-1'..'vip-10': wajib disertai level yang sama —
    //   vip_override = level, avatar_border = level (sampul + bingkai
    //   + status VIP sekaligus, sama seperti Beri VIP).
    // - cover 'penulis-biasa': level 0 (hapus VIP manual).
    // - cover 'penulis-kontrak': tanpa level (hanya visual sampul;
    //   TIDAK mengubah kontrak — kontrak tetap lewat Tinjau Kontrak).
    // - cover null: cabut sampul manual (kembali ke otomatis).
    if (
      method === "POST" && parts.length === 5 && parts[0] === "sites" &&
      parts[2] === "authors" && parts[4] === "name-cover"
    ) {
      const slug = parts[1];
      const id = parts[3];
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          .test(id)
      ) {
        return err(req, 400, "id penulis wajib diisi (uuid).");
      }
      const body = (await readJsonBody(req)) ?? {};
      const cover = body.cover === null
        ? null
        : String(body.cover ?? "").trim();
      const COVERS = [
        "vip-1", "vip-2", "vip-3", "vip-4", "vip-5",
        "vip-6", "vip-7", "vip-8", "vip-9", "vip-10",
        "penulis-biasa", "penulis-kontrak",
      ];
      if (cover !== null && !COVERS.includes(cover)) {
        return err(
          req,
          400,
          "cover tidak dikenal (vip-1..vip-10, penulis-biasa, penulis-kontrak, atau null).",
        );
      }
      // level: bila ada, harus int 0-10. Sampul VIP wajib bawa level
      // yang sama; penulis-biasa = level 0; kontrak = tanpa level.
      let level: number | null = null;
      let levelGiven = false;
      if (body.level !== undefined && body.level !== null) {
        level = Number(body.level);
        if (!Number.isInteger(level) || level < 0 || level > 10) {
          return err(req, 400, "level harus bilangan bulat 0-10.");
        }
        levelGiven = true;
      }
      if (cover !== null && cover.startsWith("vip-")) {
        const want = Number(cover.slice(4));
        if (!levelGiven || level !== want) {
          return err(
            req,
            400,
            "sampul VIP harus disertai level yang sama (sampul vip-N = level N).",
          );
        }
      }
      if (cover === "penulis-biasa" && levelGiven && level !== 0) {
        return err(
          req,
          400,
          "sampul penulis biasa = hapus VIP (level harus 0).",
        );
      }
      const reason = String(body.reason ?? "").trim();
      // (a) Penulis harus ada (ambil username/display_name untuk audit).
      const found = await proxyToSite(
        slug,
        "authors",
        `select=id,username,display_name,name_cover,vip_override,avatar_border&id=eq.${
          encodeURIComponent(id)
        }`,
        "GET",
        null,
      );
      if (found.status >= 400) {
        const msgA = JSON.stringify(found.data ?? "");
        if (
          /name_cover|column.*does not exist|PGRST204/i.test(msgA)
        ) {
          return err(
            req,
            501,
            "Fitur sampul nama belum tersedia di situs ini (kolom name_cover belum ada di tabel authors — jalankan migrasi supabase-migration-2026-12-01-name-cover.sql di Supabase Nara).",
          );
        }
        return found.status === 404
          ? err(req, 404, "Penulis tidak ditemukan.")
          : json(req, found.status, {
            ok: false,
            error: "Gagal memeriksa penulis.",
            data: found.data,
          });
      }
      if (!Array.isArray(found.data) || found.data.length === 0) {
        return err(req, 404, "Penulis tidak ditemukan.");
      }
      const ncAuthor = found.data[0] as Record<string, unknown>;
      const ncUsername = String(ncAuthor.username ?? "");
      const ncDisplayName = String(ncAuthor.display_name ?? "");
      // (b) PATCH name_cover (+ vip_override/avatar_border bila level diberi).
      const patch: Record<string, unknown> = { name_cover: cover };
      if (levelGiven && level !== null) {
        patch.vip_override = level === 0 ? null : level;
        patch.avatar_border = level;
      }
      const upd = await proxyToSite(
        slug,
        "authors",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        patch,
      );
      if (upd.status >= 400) {
        // Kolom belum ada di Nara (migrasi name_cover belum dijalankan):
        // PostgREST menolak kolom tak dikenal (PGRST204 / 400).
        const msg = JSON.stringify(upd.data ?? "");
        if (
          upd.status === 404 ||
          /name_cover|column.*does not exist|PGRST204/i.test(msg)
        ) {
          return err(
            req,
            501,
            "Fitur sampul nama belum tersedia di situs ini (kolom name_cover belum ada di tabel authors — jalankan migrasi supabase-migration-2026-12-01-name-cover.sql di Supabase Nara).",
          );
        }
        return json(req, upd.status, {
          ok: false,
          error: cover === null
            ? "Gagal mencabut sampul nama penulis."
            : "Gagal memberi sampul nama ke penulis.",
          data: upd.data,
        });
      }
      const author = (Array.isArray(upd.data) ? upd.data[0] : upd.data) as
        | Record<string, unknown>
        | undefined;
      // (c) Audit + respons.
      await writeAudit({
        admin_email: admin.email,
        action: cover === null
          ? "author.name_cover.revoke"
          : "author.name_cover.grant",
        site_slug: slug,
        target_type: "author",
        target_id: id,
        detail: {
          username: ncUsername,
          display_name: ncDisplayName,
          cover,
          level: levelGiven ? level : null,
          reason,
        },
      });
      return json(req, 200, {
        ok: true,
        author: author ?? ncAuthor,
        cover,
        level: levelGiven ? level : null,
      });
    }

    // ----- GET /sites/:slug/contracted-authors — Penulis Kontrak -----
    // Halaman "Penulis Kontrak" (TERPISAH dari Penulis, supaya mudah
    // mencari yang dikontrak): siapa saja yang sudah dikontrak + berapa
    // koin yang sudah mereka hasilkan (royalti 70% dari unlock bab,
    // tabel author_royalties.author_share). Diurutkan penghasilan
    // terbesar dulu.
    if (
      method === "GET" && parts.length === 3 && parts[0] === "sites" &&
      parts[2] === "contracted-authors"
    ) {
      const slug = parts[1];
      // (a) Kontrak yang disetujui.
      const contractsRes = await proxyToSite(
        slug,
        "contract_applications",
        "select=id,novel_id,author_id,created_at,reviewed_at,review_note&status=eq.approved&order=reviewed_at.desc&limit=1000",
        "GET",
        null,
      );
      if (contractsRes.status >= 400) {
        if (isMissingColumnError(contractsRes.status, contractsRes.data)) {
          return err(
            req,
            501,
            "Tabel contract_applications belum ada di situs ini — jalankan migrasi kontrak dulu.",
          );
        }
        return json(req, contractsRes.status, {
          ok: false,
          error: "Gagal memuat kontrak.",
          data: contractsRes.data,
        });
      }
      const contracts = (
        Array.isArray(contractsRes.data) ? contractsRes.data : []
      ) as Record<string, unknown>[];
      // (b) Penulis + novel (judul + dibaca).
      const authorsRes = await proxyToSite(
        slug,
        "authors",
        "select=*&limit=1000",
        "GET",
        null,
      );
      const authors = (
        Array.isArray(authorsRes.data) ? authorsRes.data : []
      ) as Record<string, unknown>[];
      const novelsRes = await proxyToSite(
        slug,
        "novels",
        "select=id,title,author_id,read_count&limit=1000",
        "GET",
        null,
      );
      const novels = (
        Array.isArray(novelsRes.data) ? novelsRes.data : []
      ) as Record<string, unknown>[];
      const novelById = new Map(
        novels.map((n) => [String(n.id), n]),
      );
      // (c) Royalti per penulis (author_share koin). Bila tabel royalti
      // gagal dibaca, halaman tetap tampil dengan total 0 + penanda.
      let royaltiesUnavailable = false;
      const royaltyByAuthor = new Map<
        string,
        { total: number; count: number; last: string | null }
      >();
      const royRes = await proxyToSite(
        slug,
        "author_royalties",
        "select=author_id,novel_id,author_share,created_at&limit=1000",
        "GET",
        null,
      );
      if (royRes.status >= 400 || !Array.isArray(royRes.data)) {
        royaltiesUnavailable = true;
      } else {
        for (const r of royRes.data as Record<string, unknown>[]) {
          const aid = String(r.author_id ?? "");
          if (!aid) continue;
          const cur = royaltyByAuthor.get(aid) ??
            { total: 0, count: 0, last: null };
          cur.total += Number(r.author_share) || 0;
          cur.count += 1;
          const d = String(r.created_at ?? "");
          if (d && (!cur.last || d > cur.last)) cur.last = d;
          royaltyByAuthor.set(aid, cur);
        }
      }
      // (d) Kelompokkan per penulis.
      const byAuthor = new Map<string, Record<string, unknown>>();
      for (const c of contracts) {
        const aid = String(c.author_id ?? "");
        if (!aid) continue;
        const a = authors.find((x) => String(x.id) === aid);
        if (!byAuthor.has(aid)) {
          byAuthor.set(aid, {
            author_id: aid,
            display_name: a?.display_name ?? null,
            username: a?.username ?? null,
            email: a?.email ?? null,
            avatar_url: a?.avatar_url ?? null,
            vip_override: a?.vip_override ?? null,
            total_topup_rp: a?.total_topup_rp ?? null,
            is_banned: a?.is_banned ?? false,
            contracts: [],
            total_royalty_koin: 0,
            royalty_count: 0,
            last_royalty_at: null,
            total_reads: 0,
          });
        }
        const row = byAuthor.get(aid)!;
        const nv = novelById.get(String(c.novel_id ?? ""));
        (row.contracts as unknown[]).push({
          contract_id: c.id,
          novel_id: c.novel_id,
          novel_title: nv?.title ?? null,
          novel_reads: Number(nv?.read_count) || 0,
          contracted_at: c.reviewed_at ?? c.created_at ?? null,
          review_note: c.review_note ?? null,
        });
        row.total_reads = Number(row.total_reads) +
          (Number(nv?.read_count) || 0);
      }
      for (const [aid, row] of byAuthor) {
        const r = royaltyByAuthor.get(aid);
        if (r) {
          row.total_royalty_koin = Math.round(r.total * 100) / 100;
          row.royalty_count = r.count;
          row.last_royalty_at = r.last;
        }
      }
      const list = [...byAuthor.values()].sort((x, y) =>
        Number(y.total_royalty_koin) - Number(x.total_royalty_koin) ||
        String(y.contracts[0]?.contracted_at ?? "").localeCompare(
          String(x.contracts[0]?.contracted_at ?? ""),
        )
      );
      return json(req, 200, {
        ok: true,
        contracted_authors: list,
        royalties_unavailable: royaltiesUnavailable,
      });
    }

    // ----- Komentar: daftar + sembunyikan/pulihkan/hapus -----
    // Situs hanya menampilkan komentar status=approved, jadi
    // "sembunyikan" = status rejected (bisa dipulihkan), "hapus" =
    // DELETE beneran (comment_likes ikut terhapus via ON DELETE CASCADE).
    if (
      method === "GET" && parts.length === 3 && parts[0] === "sites" &&
      parts[2] === "comments"
    ) {
      const slug = parts[1];
      const statusFilter = (url.searchParams.get("status") ?? "").trim();
      const q = (url.searchParams.get("q") ?? "").trim();
      const limitRaw = Number(url.searchParams.get("limit") ?? "100");
      const limit = Number.isInteger(limitRaw) && limitRaw > 0
        ? Math.min(limitRaw, 200)
        : 100;
      const statusQs = ["approved", "rejected", "pending"].includes(statusFilter)
        ? `&status=eq.${statusFilter}`
        : "";
      const { status, data } = await proxyToSite(
        slug,
        "comments",
        `select=id,novel_id,author_id,author_name,content,status,created_at&order=created_at.desc&limit=${limit}${statusQs}`,
        "GET",
        null,
      );
      if (status >= 400 || !Array.isArray(data)) {
        return json(req, status >= 400 ? status : 500, {
          ok: false,
          error: "Gagal memuat komentar.",
          data,
        });
      }
      const rows = data as Record<string, unknown>[];
      const novelIds = [...new Set(rows.map((r) => String(r.novel_id ?? "")).filter(Boolean))];
      const titleById = new Map<string, string>();
      if (novelIds.length) {
        const novRes = await proxyToSite(
          slug,
          "novels",
          `select=id,title&id=in.(${novelIds.map((x) => encodeURIComponent(x)).join(",")})&limit=200`,
          "GET",
          null,
        );
        if (Array.isArray(novRes.data)) {
          for (const n of novRes.data as Record<string, unknown>[]) {
            titleById.set(String(n.id), String(n.title ?? "-"));
          }
        }
      }
      const needle = q.toLowerCase();
      const comments = rows
        .map((r) => ({
          id: r.id,
          novel_id: r.novel_id,
          novel_title: titleById.get(String(r.novel_id ?? "")) ?? "-",
          author_id: r.author_id,
          author_name: r.author_name,
          content: r.content,
          status: r.status,
          created_at: r.created_at,
        }))
        .filter((c) =>
          !needle ||
          String(c.author_name ?? "").toLowerCase().includes(needle) ||
          String(c.content ?? "").toLowerCase().includes(needle) ||
          String(c.novel_title ?? "").toLowerCase().includes(needle)
        );
      return json(req, 200, { ok: true, comments });
    }
    if (
      method === "POST" && parts.length === 5 && parts[0] === "sites" &&
      parts[2] === "comments" &&
      (parts[4] === "hide" || parts[4] === "restore" || parts[4] === "delete")
    ) {
      const slug = parts[1];
      const id = parts[3];
      const mode = parts[4];
      const action = mode === "hide"
        ? "comment.hide"
        : mode === "restore"
        ? "comment.restore"
        : "comment.delete";
      if (mode === "delete") {
        const { status, data } = await proxyToSite(
          slug,
          "comments",
          `id=eq.${encodeURIComponent(id)}`,
          "DELETE",
          null,
        );
        if (status >= 400) {
          return json(req, status, {
            ok: false,
            error: "Gagal menghapus komentar.",
            data,
          });
        }
      } else {
        const { status, data } = await proxyToSite(
          slug,
          "comments",
          `id=eq.${encodeURIComponent(id)}`,
          "PATCH",
          { status: mode === "hide" ? "rejected" : "approved" },
        );
        if (status >= 400) {
          return json(req, status, {
            ok: false,
            error: mode === "hide"
              ? "Gagal menyembunyikan komentar."
              : "Gagal memulihkan komentar.",
            data,
          });
        }
      }
      await writeAudit({
        admin_email: admin.email,
        action,
        site_slug: slug,
        target_type: "comment",
        target_id: id,
        detail: {},
      });
      return json(req, 200, { ok: true });
    }

    // ----- Pengumuman: kirim notifikasi ke SEMUA pengguna -----
    // Satu baris notifications per penulis (type 'announcement').
    // Situs menampilkan title/body/link di daftar notifikasi + badge.
    if (
      method === "POST" && parts.length === 3 && parts[0] === "sites" &&
      parts[2] === "announcements"
    ) {
      const slug = parts[1];
      const body = await readJsonBody(req);
      const title = String(body.title ?? "").trim();
      const content = String(body.body ?? "").trim();
      const link = String(body.link ?? "").trim();
      if (!title) return err(req, 400, "Judul pengumuman wajib diisi.");
      if (!content) return err(req, 400, "Isi pengumuman wajib diisi.");
      if (link && !/^(beranda|jelajahi|peringkat|event|tulis|perpustakaan|akun|\/novel\/[0-9a-f-]+)$/i.test(link)) {
        return err(req, 400, "Tautan pengumuman tidak dikenal.");
      }
      const auRes = await proxyToSite(
        slug,
        "authors",
        "select=id&limit=1000",
        "GET",
        null,
      );
      if (auRes.status >= 400 || !Array.isArray(auRes.data)) {
        return json(req, auRes.status >= 400 ? auRes.status : 500, {
          ok: false,
          error: "Gagal memuat daftar pengguna.",
          data: auRes.data,
        });
      }
      const ids = (auRes.data as Record<string, unknown>[]).map((a) => String(a.id));
      let sent = 0;
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100).map((author_id) => ({
          author_id,
          type: "announcement",
          title: title.slice(0, 200),
          body: content.slice(0, 2000),
          link: link || "",
          is_read: false,
        }));
        const ins = await proxyToSite(slug, "notifications", "", "POST", chunk);
        if (ins.status >= 400) {
          return json(req, ins.status, {
            ok: false,
            error: `Gagal mengirim pengumuman (terkirim ${sent} dari ${ids.length}).`,
            data: ins.data,
          });
        }
        sent += chunk.length;
      }
      await writeAudit({
        admin_email: admin.email,
        action: "announcement.send",
        site_slug: slug,
        target_type: "announcement",
        target_id: null,
        detail: { title, count: sent },
      });
      return json(req, 200, { ok: true, sent });
    }

    // ----- GET /sites/:slug/finance — Laporan Keuangan platform -----
    // Bukan cuma penghasilan penulis: ini laporan untuk PUSAT — berapa
    // koin dibelanjakan pembaca, berapa bagian platform (30%), berapa
    // royalti penulis (70%), berapa top-up uang asli masuk, berapa koin
    // gratis yang keluar (pemberian admin, referral, misi), dan berapa
    // koin beredar. Query ?days=N membatasi periode (default semua).
    // JUJUR soal uang: nilai Rp = koin x Rp100 (nilai tukar koin).
    // Uang tunai asli HANYA dari top-up — gateway belum aktif, jadi
    // top-up masih Rp0. Bagian platform 30% adalah koin di sistem,
    // bukan uang yang sudah dicairkan.
    if (
      method === "GET" && parts.length === 3 && parts[0] === "sites" &&
      parts[2] === "finance"
    ) {
      const slug = parts[1];
      const daysRaw = Number(url.searchParams.get("days") ?? "");
      const days = Number.isInteger(daysRaw) && daysRaw > 0 ? daysRaw : null;
      const cutoff = days
        ? new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
        : null;
      const dateFilter = cutoff
        ? `&created_at=gte.${encodeURIComponent(cutoff)}`
        : "";
      const warnings: string[] = [];
      // (a) Royalti: sumber kebenaran pembelanjaan pembaca.
      const royRes = await proxyToSite(
        slug,
        "author_royalties",
        `select=author_id,novel_id,coins_spent,author_share,created_at&order=created_at.desc&limit=1000${dateFilter}`,
        "GET",
        null,
      );
      if (royRes.status >= 400 || !Array.isArray(royRes.data)) {
        return json(req, royRes.status >= 400 ? royRes.status : 500, {
          ok: false,
          error: "Gagal memuat data royalti.",
          data: royRes.data,
        });
      }
      const royRows = royRes.data as Record<string, unknown>[];
      // (b) Transaksi koin/diamond per jenis (arus keluar-masuk).
      const txRes = await proxyToSite(
        slug,
        "coin_transactions",
        `select=source,amount,currency,created_at&order=created_at.desc&limit=1000${dateFilter}`,
        "GET",
        null,
      );
      const txRows = Array.isArray(txRes.data)
        ? txRes.data as Record<string, unknown>[]
        : [];
      if (txRes.status >= 400) warnings.push("Riwayat transaksi koin tidak bisa dimuat.");
      // (c) Saldo dompet saat ini (koin beredar) + nama novel/penulis.
      const walRes = await proxyToSite(
        slug,
        "coin_wallets",
        "select=author_id,balance,diamond_balance&limit=1000",
        "GET",
        null,
      );
      const walRows = Array.isArray(walRes.data)
        ? walRes.data as Record<string, unknown>[]
        : [];
      const novRes = await proxyToSite(
        slug,
        "novels",
        "select=id,title&limit=1000",
        "GET",
        null,
      );
      const novels = (Array.isArray(novRes.data) ? novRes.data : []) as
        Record<string, unknown>[];
      const novelTitle = new Map(
        novels.map((n) => [String(n.id), String(n.title ?? "-")]),
      );
      const auRes = await proxyToSite(
        slug,
        "authors",
        "select=id,display_name,username&limit=1000",
        "GET",
        null,
      );
      const authors = (Array.isArray(auRes.data) ? auRes.data : []) as
        Record<string, unknown>[];
      const authorName = new Map(
        authors.map((a) => [
          String(a.id),
          String(a.display_name || (a.username ? "@" + a.username : "-")),
        ]),
      );
      const r2 = (v: number) => Math.round(v * 100) / 100;
      // Total.
      let spentKoin = 0, royaltyKoin = 0, unlockCount = 0;
      const perNovel = new Map<string, { spent: number; royalty: number; unlocks: number }>();
      const perAuthor = new Map<string, { royalty: number; unlocks: number }>();
      const daily = new Map<string, { spent: number; royalty: number; unlocks: number }>();
      for (const r of royRows) {
        const spent = Number(r.coins_spent) || 0;
        const share = Number(r.author_share) || 0;
        spentKoin += spent;
        royaltyKoin += share;
        unlockCount += 1;
        const nid = String(r.novel_id ?? "");
        const pn = perNovel.get(nid) ?? { spent: 0, royalty: 0, unlocks: 0 };
        pn.spent += spent; pn.royalty += share; pn.unlocks += 1;
        perNovel.set(nid, pn);
        const aid = String(r.author_id ?? "");
        const pa = perAuthor.get(aid) ?? { royalty: 0, unlocks: 0 };
        pa.royalty += share; pa.unlocks += 1;
        perAuthor.set(aid, pa);
        const day = String(r.created_at ?? "").slice(0, 10) || "tanpa tanggal";
        const pd = daily.get(day) ?? { spent: 0, royalty: 0, unlocks: 0 };
        pd.spent += spent; pd.royalty += share; pd.unlocks += 1;
        daily.set(day, pd);
      }
      // Arus per jenis transaksi (koin + diamond dipisah).
      const bySource = new Map<string, { koin: number; diamond: number; count: number }>();
      let topupKoin = 0, grantKoin = 0, referralKoin = 0;
      for (const t of txRows) {
        const cur = String(t.currency || "koin").toLowerCase();
        const amt = Number(t.amount) || 0;
        const src = String(t.source ?? "lainnya");
        const bs = bySource.get(src) ?? { koin: 0, diamond: 0, count: 0 };
        if (cur === "diamond") bs.diamond += amt; else bs.koin += amt;
        bs.count += 1;
        bySource.set(src, bs);
        if (cur !== "diamond") {
          if (src === "topup" || src === "top_up") topupKoin += amt;
          if (src === "admin_grant") grantKoin += amt;
          if (src === "referral" || src === "referral_reward") referralKoin += amt;
        }
      }
      let circulationKoin = 0, circulationDiamond = 0;
      for (const w of walRows) {
        circulationKoin += Number(w.balance) || 0;
        circulationDiamond += Number(w.diamond_balance) || 0;
      }
      const finance = {
        period_days: days,
        totals: {
          spent_koin: r2(spentKoin),
          spent_rp: Math.round(spentKoin * 100),
          royalty_koin: r2(royaltyKoin),
          royalty_rp: Math.round(royaltyKoin * 100),
          platform_koin: r2(spentKoin - royaltyKoin),
          platform_rp: Math.round((spentKoin - royaltyKoin) * 100),
          unlock_count: unlockCount,
          topup_koin: r2(topupKoin),
          grant_koin: r2(grantKoin),
          referral_koin: r2(referralKoin),
          circulation_koin: r2(circulationKoin),
          circulation_diamond: r2(circulationDiamond),
          wallets: walRows.length,
        },
        per_novel: [...perNovel.entries()].map(([id, v]) => ({
          novel_id: id,
          novel_title: novelTitle.get(id) ?? "-",
          spent_koin: r2(v.spent),
          royalty_koin: r2(v.royalty),
          platform_koin: r2(v.spent - v.royalty),
          unlocks: v.unlocks,
        })).sort((a, b) => b.spent_koin - a.spent_koin),
        per_author: [...perAuthor.entries()].map(([id, v]) => ({
          author_id: id,
          author_name: authorName.get(id) ?? "-",
          royalty_koin: r2(v.royalty),
          royalty_rp: Math.round(v.royalty * 100),
          unlocks: v.unlocks,
        })).sort((a, b) => b.royalty_koin - a.royalty_koin),
        by_source: [...bySource.entries()].map(([source, v]) => ({
          source,
          koin: r2(v.koin),
          diamond: r2(v.diamond),
          count: v.count,
        })).sort((a, b) => Math.abs(b.koin) - Math.abs(a.koin)),
        daily: [...daily.entries()].map(([day, v]) => ({
          day,
          spent_koin: r2(v.spent),
          royalty_koin: r2(v.royalty),
          platform_koin: r2(v.spent - v.royalty),
          unlocks: v.unlocks,
        })).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 60),
        warnings,
      };
      return json(req, 200, { ok: true, finance });
    }

    // ----- GET /contracts/pending -----
    if (
      method === "GET" && parts.length === 2 && parts[0] === "contracts" &&
      parts[1] === "pending"
    ) {
      const site = (url.searchParams.get("site") ?? "nara_novel").trim()
        .toLowerCase();
      const qs = "select=*&status=eq.pending&order=created_at.desc&limit=50";
      const { status, data } = await proxyToSite(
        site,
        "contract_applications",
        qs,
        "GET",
        null,
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal membaca kontrak pending.",
          data,
        });
      }
      // Perkaya dengan judul novel + nama author; kalau gagal,
      // helper mengisi novel_title/author_name dengan null (bukan UUID)
      // dan respons tetap kembali (jangan gagalkan seluruh respons).
      const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
      const enriched = await enrichContracts(site, rows);
      return json(req, 200, { ok: true, site, contracts: enriched });
    }

    // ----- POST /contracts/:id/approve | /reject -----
    if (
      method === "POST" && parts.length === 3 && parts[0] === "contracts" &&
      (parts[2] === "approve" || parts[2] === "reject")
    ) {
      const id = parts[1];
      const body = await readJsonBody(req);
      const site = String(
        body.site ?? url.searchParams.get("site") ?? "nara_novel",
      ).trim().toLowerCase();
      const status = parts[2] === "approve" ? "approved" : "rejected";
      // Kolom review di contract_applications: status, reviewed_at,
      // review_note. TIDAK ada kolom reviewed_by (dulu sempat dikirim
      // dan ditolak PostgREST) — siapa yang menyetujui tercatat di
      // audit log (admin_email), bukan di baris kontrak.
      const { status: st, data } = await proxyToSite(
        site,
        "contract_applications",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        {
          status,
          reviewed_at: new Date().toISOString(),
          review_note: String(
            body.review_note ??
              (status === "approved"
                ? "Disetujui admin dari CMS."
                : "Ditolak admin dari CMS."),
          ),
        },
      );
      if (st >= 400) {
        return json(req, st, {
          ok: false,
          error: `Gagal ${
            status === "approved" ? "menyetujui" : "menolak"
          } kontrak.`,
          data,
        });
      }
      await writeAudit({
        admin_email: admin.email,
        action: `contract.${status}`,
        site_slug: site,
        target_type: "contract_application",
        target_id: id,
        // Detail lengkap supaya log aktivitas Dashboard bisa menulis
        // kalimat yang berguna (judul novel, penulis, alasan) — dulu
        // hanya {status} sehingga log cuma "Menolak kontrak" tanpa
        // konteks apa pun. Diambil dari baris kontrak hasil PATCH
        // (best-effort; bila gagal, log tetap tersimpan minimal).
        detail: await (async () => {
          const base: Record<string, unknown> = { status };
          try {
            const row = (Array.isArray(data) ? data[0] : null) as
              | Record<string, unknown>
              | null;
            const novelId = String(row?.novel_id ?? "");
            const authorId = String(row?.author_id ?? "");
            if (novelId) {
              const nv = await proxyToSite(
                site,
                "novels",
                `select=title&limit=1&id=eq.${encodeURIComponent(novelId)}`,
                "GET",
                null,
              );
              const nRow = (Array.isArray(nv.data) ? nv.data[0] : null) as
                | Record<string, unknown>
                | null;
              if (nRow?.title) base.novel_title = nRow.title;
            }
            if (authorId) {
              const au = await proxyToSite(
                site,
                "authors",
                `select=username,display_name&limit=1&id=eq.${encodeURIComponent(authorId)}`,
                "GET",
                null,
              );
              const aRow = (Array.isArray(au.data) ? au.data[0] : null) as
                | Record<string, unknown>
                | null;
              if (aRow?.username) base.username = aRow.username;
              if (aRow?.display_name) base.display_name = aRow.display_name;
            }
            if (row?.review_note) base.reason = row.review_note;
            else if (body.review_note) base.reason = body.review_note;
          } catch (_e) {
            /* Log tetap tersimpan dengan detail minimal. */
          }
          return base;
        })(),
      });
      return json(req, 200, { ok: true, contract: data });
    }

    // ----- POST /sites/:slug/authors/:id/contract — Beri Kontrak langsung -----
    // UJI COBA: admin memberi kontrak ke penulis mana pun TANPA
    // pengajuan dan TANPA syarat situs (1.000 pembaca / 5.000 kata),
    // supaya semua fitur (lencana Penulis Kontrak, halaman
    // Penghasilan, rantai royalti) bisa diuji end-to-end.
    // Kontrak di sistem ini TERIKAT ke satu novel (kolom
    // contract_applications.novel_id NOT NULL) — jadi admin memilih
    // satu novel milik penulis itu; penulis tanpa novel tidak bisa
    // dikontrak. Bila novel sudah punya pengajuan pending, pengajuan
    // itu langsung disetujui; bila sudah approved, tidak dibuat lagi.
    // Body: { novel_id (uuid, wajib), note? }.
    if (
      method === "POST" && parts.length === 5 && parts[0] === "sites" &&
      parts[2] === "authors" && parts[4] === "contract"
    ) {
      const slug = parts[1];
      const authorId = parts[3];
      const body = await readJsonBody(req);
      const novelId = String(body.novel_id ?? "").trim();
      if (!novelId) return err(req, 400, "novel_id wajib diisi.");
      const note = String(
        body.note ?? "Diberi admin lewat Beri Kontrak (uji coba).",
      );
      // (a) Penulis harus ada.
      const authChk = await proxyToSite(
        slug,
        "authors",
        `select=id,username,display_name&id=eq.${encodeURIComponent(authorId)}`,
        "GET",
        null,
      );
      const authorRow = (Array.isArray(authChk.data) ? authChk.data[0] : null) as
        | Record<string, unknown>
        | null;
      if (authChk.status >= 400 || !authorRow) {
        return err(req, 404, "Penulis tidak ditemukan.");
      }
      // (b) Novel harus ada dan milik penulis ini.
      const novChk = await proxyToSite(
        slug,
        "novels",
        `select=id,title,author_id&id=eq.${encodeURIComponent(novelId)}`,
        "GET",
        null,
      );
      const novelRow = (Array.isArray(novChk.data) ? novChk.data[0] : null) as
        | Record<string, unknown>
        | null;
      if (novChk.status >= 400 || !novelRow) {
        return err(req, 404, "Novel tidak ditemukan.");
      }
      if (String(novelRow.author_id ?? "") !== authorId) {
        return err(req, 400, "Novel bukan milik penulis ini.");
      }
      // (c) Pengajuan aktif yang sudah ada untuk novel ini?
      const exist = await proxyToSite(
        slug,
        "contract_applications",
        `select=id,status&novel_id=eq.${encodeURIComponent(novelId)}&status=in.(pending,approved)`,
        "GET",
        null,
      );
      if (exist.status >= 400) {
        const msg = JSON.stringify(exist.data ?? "");
        if (/contract_applications|column.*does not exist|PGRST204|42P01/i.test(msg)) {
          return err(
            req,
            501,
            "Fitur kontrak belum tersedia di situs ini (tabel contract_applications belum ada — jalankan migrasi kontrak Nara).",
          );
        }
        return json(req, 502, {
          ok: false,
          error: "Gagal memeriksa kontrak yang sudah ada.",
          data: exist.data,
        });
      }
      const active = (Array.isArray(exist.data) ? exist.data[0] : null) as
        | Record<string, unknown>
        | null;
      const reviewedAt = new Date().toISOString();
      let application: unknown = active;
      let outcome = "already";
      if (active && String(active.status) === "pending") {
        const upd = await proxyToSite(
          slug,
          "contract_applications",
          `id=eq.${encodeURIComponent(String(active.id))}`,
          "PATCH",
          { status: "approved", reviewed_at: reviewedAt, review_note: note },
        );
        if (upd.status >= 400) {
          return json(req, 502, {
            ok: false,
            error: "Gagal menyetujui pengajuan kontrak yang sudah ada.",
            data: upd.data,
          });
        }
        application = Array.isArray(upd.data) ? upd.data[0] : upd.data;
        outcome = "approved_pending";
      } else if (!active) {
        const ins = await proxyToSite(
          slug,
          "contract_applications",
          "",
          "POST",
          {
            novel_id: novelId,
            author_id: authorId,
            status: "approved",
            reviewed_at: reviewedAt,
            review_note: note,
          },
        );
        if (ins.status >= 400) {
          return json(req, ins.status, {
            ok: false,
            error: "Gagal memberi kontrak.",
            data: ins.data,
          });
        }
        application = Array.isArray(ins.data) ? ins.data[0] : ins.data;
        outcome = "granted";
      }
      await writeAudit({
        admin_email: admin.email,
        action: "contract.grant",
        site_slug: slug,
        target_type: "contract_application",
        target_id: (application as Record<string, unknown>)?.id != null
          ? String((application as Record<string, unknown>).id)
          : null,
        detail: {
          username: String(authorRow.username ?? ""),
          display_name: String(authorRow.display_name ?? authorRow.username ?? ""),
          novel_id: novelId,
          novel_title: String(novelRow.title ?? ""),
          note,
        },
      });
      return json(req, 200, { ok: true, contract: outcome, application });
    }

    // ----- POST /chat/:id/delete -----
    if (
      method === "POST" && parts.length === 3 && parts[0] === "chat" &&
      parts[2] === "delete"
    ) {
      const id = parts[1];
      const body = await readJsonBody(req);
      const site = String(
        body.site ?? url.searchParams.get("site") ?? "nara_novel",
      ).trim().toLowerCase();
      // Soft-delete: kolom yang benar di Nara Novel adalah `deleted`
      // (boolean). TIDAK ada kolom deleted_at, dan deleted_by tidak
      // dikirim (admin CMS hanya punya email, bukan uuid author).
      // Fallback: hapus baris bila PATCH gagal.
      const { status, data } = await proxyToSite(
        site,
        "chat_messages",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        { deleted: true },
      );
      if (status >= 400) {
        const del = await proxyToSite(
          site,
          "chat_messages",
          `id=eq.${encodeURIComponent(id)}`,
          "DELETE",
          null,
        );
        if (del.status >= 400) {
          return json(req, del.status, {
            ok: false,
            error: "Gagal menghapus pesan chat.",
            data: del.data,
          });
        }
      }
      await writeAudit({
        admin_email: admin.email,
        action: "chat.delete",
        site_slug: site,
        target_type: "chat_message",
        target_id: id,
        detail: {},
      });
      return json(req, 200, { ok: true, deleted: id, data });
    }

    // ----- POST /chat/:id/mute — :id adalah AUTHOR_ID (bukan id pesan).
    // Body: { hours: 1..720, reason?, site? }.
    // Skema Nara Novel chat_mutes: id, author_id, muted_until, reason,
    // created_by (uuid nullable). created_by diisi null — admin CMS
    // hanya punya email, bukan uuid author.
    if (
      method === "POST" && parts.length === 3 && parts[0] === "chat" &&
      parts[2] === "mute"
    ) {
      const id = parts[1];
      const body = await readJsonBody(req);
      const site = String(
        body.site ?? url.searchParams.get("site") ?? "nara_novel",
      ).trim().toLowerCase();
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          .test(id)
      ) {
        return err(req, 400, "id mute harus author_id (uuid).");
      }
      const hours = Number(body.hours ?? 24);
      if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
        return err(req, 400, "hours harus 1–720.");
      }
      const until = new Date(Date.now() + hours * 3600_000).toISOString();
      // Insert ke chat_mutes dengan kolom skema Nara yang benar.
      // Tidak ada fallback PATCH ke chat_messages: tabel itu tidak
      // punya kolom user_id/muted_until, jadi fallback lama hanya
      // menunda error yang sama.
      const attempt = await proxyToSite(site, "chat_mutes", "", "POST", {
        author_id: id,
        muted_until: until,
        reason: String(body.reason ?? "Muted dari CMS"),
        created_by: null,
      });
      if (attempt.status >= 400) {
        if (attempt.status === 404) {
          return err(
            req,
            501,
            "Fitur mute belum tersedia di situs ini (tabel chat_mutes tidak ada).",
          );
        }
        return json(req, attempt.status, {
          ok: false,
          error: "Gagal membisukan pengguna.",
          data: attempt.data,
        });
      }
      await writeAudit({
        admin_email: admin.email,
        action: "chat.mute",
        site_slug: site,
        target_type: "chat_user",
        target_id: id,
        detail: { hours, muted_until: until },
      });
      return json(req, 200, { ok: true, muted: id, hours, muted_until: until });
    }

    // ----- GET /reports -----
    if (method === "GET" && parts.length === 1 && parts[0] === "reports") {
      const site = (url.searchParams.get("site") ?? "nara_novel").trim()
        .toLowerCase();
      const statusFilter = url.searchParams.get("status");
      const qs = `select=*&order=created_at.desc&limit=50${
        statusFilter ? `&status=eq.${encodeURIComponent(statusFilter)}` : ""
      }`;
      // Tabel laporan di Nara Novel bernama "reports"; bila tidak ada,
      // jawab jujur 501 daripada mengarang data.
      const { status, data } = await proxyToSite(
        site,
        "reports",
        qs,
        "GET",
        null,
      );
      if (status === 404) {
        return err(req, 501, "Tabel laporan belum tersedia di situs ini.");
      }
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal membaca laporan.",
          data,
        });
      }
      return json(req, 200, { ok: true, site, reports: data });
    }

    // ----- POST /reports/:id/resolve -----
    if (
      method === "POST" && parts.length === 3 && parts[0] === "reports" &&
      parts[2] === "resolve"
    ) {
      const id = parts[1];
      const body = await readJsonBody(req);
      const site = String(
        body.site ?? url.searchParams.get("site") ?? "nara_novel",
      ).trim().toLowerCase();
      const { status, data } = await proxyToSite(
        site,
        "reports",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        {
          status: "resolved",
          resolved_by: admin.email,
          resolved_at: new Date().toISOString(),
          resolution_note: String(body.note ?? ""),
        },
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal menyelesaikan laporan.",
          data,
        });
      }
      await writeAudit({
        admin_email: admin.email,
        action: "report.resolve",
        site_slug: site,
        target_type: "report",
        target_id: id,
        detail: { note: String(body.note ?? "") },
      });
      return json(req, 200, { ok: true, report: data });
    }

    // ----- POST /reports/:id/reject -----
    if (
      method === "POST" && parts.length === 3 && parts[0] === "reports" &&
      parts[2] === "reject"
    ) {
      const id = parts[1];
      const body = await readJsonBody(req);
      const site = String(
        body.site ?? url.searchParams.get("site") ?? "nara_novel",
      ).trim().toLowerCase();
      const { status, data } = await proxyToSite(
        site,
        "reports",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        {
          status: "rejected",
          resolved_by: admin.email,
          resolved_at: new Date().toISOString(),
          resolution_note: String(body.note ?? ""),
        },
      );
      if (status >= 400) {
        return json(req, status, {
          ok: false,
          error: "Gagal menolak laporan.",
          data,
        });
      }
      await writeAudit({
        admin_email: admin.email,
        action: "report.reject",
        site_slug: site,
        target_type: "report",
        target_id: id,
        detail: { note: String(body.note ?? "") },
      });
      return json(req, 200, { ok: true, report: data });
    }

    return err(req, 404, "Rute tidak dikenal.");
  } catch (e) {
    console.error("[cms-api] error tak terduga:", e);
    return err(req, 500, "Terjadi kesalahan server.");
  }
}

Deno.serve(handle);
