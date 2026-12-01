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
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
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

// ---------- normalisasi defensif coin_transactions ----------
// Skema coin_transactions BERBEDA-BEDA per situs (Nara Novel memakai
// id/author_id/amount/source/ref_id/created_at; situs lain bisa memakai
// nama kolom lain). JANGAN asumsikan skema situs mana pun: baris
// dikembalikan apa adanya, dan kolom yang biasa dipakai panel CMS untuk
// menampilkan transaksi dicatat di warnings[] bila tidak ada di baris
// mana pun. Tidak ada crash bila kolom hilang — hanya peringatan + log.
const COIN_DISPLAY_COLUMNS = ["date", "user", "type", "detail", "amount"];

function normalizeCoinRows(
  data: unknown,
): { rows: Record<string, unknown>[]; warnings: string[] } {
  if (!Array.isArray(data)) {
    return { rows: [], warnings: ["unexpected_response"] };
  }
  const rows = data as Record<string, unknown>[];
  const present = new Set<string>();
  for (const r of rows) {
    if (r && typeof r === "object") {
      for (const k of Object.keys(r)) present.add(k);
    }
  }
  const missing = COIN_DISPLAY_COLUMNS.filter((c) => !present.has(c));
  if (missing.length) {
    console.log(
      "[cms-api] coin_transactions: kolom tidak ada di baris mana pun:",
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
function parseBannerEventBody(
  body: Record<string, unknown>,
  requireTitle: boolean,
): { data: Record<string, unknown> } | { error: string } {
  const data: Record<string, unknown> = {};
  if (body.title !== undefined || requireTitle) {
    const title = String(body.title ?? "").trim();
    if (!title) return { error: "Judul wajib diisi." };
    data.title = title;
  }
  if (body.description !== undefined) {
    data.description = String(body.description ?? "").trim() || null;
  }
  if (body.image_url !== undefined) {
    data.image_url = String(body.image_url ?? "").trim() || null;
  }
  if (body.link_url !== undefined) {
    data.link_url = String(body.link_url ?? "").trim() || null;
  }
  if (body.sort_order !== undefined) {
    const n = Number(body.sort_order);
    if (!Number.isFinite(n)) return { error: "sort_order harus angka." };
    data.sort_order = Math.trunc(n);
  }
  if (body.is_active !== undefined) {
    data.is_active = body.is_active === true || body.is_active === "true";
  }
  for (const f of ["starts_at", "ends_at"]) {
    if (body[f] !== undefined) {
      const v = String(body[f] ?? "").trim();
      if (!v) {
        data[f] = null;
      } else {
        const d = new Date(v);
        if (Number.isNaN(d.getTime())) {
          return { error: `${f} bukan tanggal valid.` };
        }
        data[f] = d.toISOString();
      }
    }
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
  if (method === "GET") headers["Prefer"] = "count=exact";
  let res: Response;
  try {
    res = await fetch(target, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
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
      const { status, data } = await cmsTableFetch(
        `cms_audit_log?${siteFilter}select=id,site_slug,admin_email,action,target_type,target_id,detail,created_at&order=created_at.desc&limit=50`,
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
        created_at: r.created_at ?? null,
      }));
      return json(req, 200, { ok: true, activity });
    }

    // ----- Banner & Event (tabel CMS sendiri: cms_banners / cms_events) -----
    // GET /sites/:slug/banners|events — daftar, urut sort_order lalu terbaru.
    if (
      method === "GET" && parts.length === 3 && parts[0] === "sites" &&
      (parts[2] === "banners" || parts[2] === "events")
    ) {
      const slug = parts[1];
      const kind = parts[2];
      const table = kind === "banners" ? "cms_banners" : "cms_events";
      const { status, data } = await cmsTableFetch(
        `${table}?site_slug=eq.${
          encodeURIComponent(slug)
        }&select=*&order=sort_order.asc,created_at.desc`,
        "GET",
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
      const table = kind === "banners" ? "cms_banners" : "cms_events";
      const body = await readJsonBody(req);
      const parsed = parseBannerEventBody(body, true);
      if ("error" in parsed) return err(req, 400, parsed.error);
      const { status, data } = await cmsTableFetch(table, "POST", {
        site_slug: slug,
        ...parsed.data,
      });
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
      const table = kind === "banners" ? "cms_banners" : "cms_events";
      const body = await readJsonBody(req);
      const parsed = parseBannerEventBody(body, false);
      if ("error" in parsed) return err(req, 400, parsed.error);
      if (Object.keys(parsed.data).length === 0) {
        return err(req, 400, "Tidak ada field yang diubah.");
      }
      parsed.data.updated_at = new Date().toISOString();
      const { status, data } = await cmsTableFetch(
        `${table}?site_slug=eq.${encodeURIComponent(slug)}&id=eq.${
          encodeURIComponent(id)
        }`,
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
      const table = kind === "banners" ? "cms_banners" : "cms_events";
      const { status, data } = await cmsTableFetch(
        `${table}?site_slug=eq.${encodeURIComponent(slug)}&id=eq.${
          encodeURIComponent(id)
        }`,
        "DELETE",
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
      // coin_transactions: skema berbeda per situs — jangan crash bila
      // kolom hilang; kembalikan baris apa adanya + warnings[].
      if (
        table === "coin_transactions" && status < 400 && Array.isArray(data)
      ) {
        const { rows, warnings } = normalizeCoinRows(data);
        return json(req, status, { ok: true, data: rows, warnings });
      }
      return json(req, status, { ok: status < 400, data });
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
      // Coba perkaya dengan judul novel + nama author; kalau gagal,
      // kembalikan baris mentah (jangan gagalkan seluruh respons).
      const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
      let enriched = rows;
      try {
        const novelIds = [
          ...new Set(rows.map((r) => String(r.novel_id ?? "")).filter(Boolean)),
        ];
        const authorIds = [
          ...new Set(
            rows.map((r) => String(r.author_id ?? "")).filter(Boolean),
          ),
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
        enriched = rows.map((r) => ({
          ...r,
          novel_title: titles.get(String(r.novel_id ?? "")) ?? null,
          author_name: names.get(String(r.author_id ?? "")) ?? null,
        }));
      } catch (e) {
        console.error(
          "[cms-api] enrich kontrak gagal, kembalikan baris mentah:",
          e,
        );
      }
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
      const { status: st, data } = await proxyToSite(
        site,
        "contract_applications",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        {
          status,
          reviewed_by: admin.email,
          reviewed_at: new Date().toISOString(),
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
        detail: { status },
      });
      return json(req, 200, { ok: true, contract: data });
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
      // Soft-delete bila kolom ada; fallback: hapus baris.
      const { status, data } = await proxyToSite(
        site,
        "chat_messages",
        `id=eq.${encodeURIComponent(id)}`,
        "PATCH",
        { deleted_at: new Date().toISOString(), deleted_by: admin.email },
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

    // ----- POST /chat/:id/mute — body: { hours: 1..720, site? } -----
    if (
      method === "POST" && parts.length === 3 && parts[0] === "chat" &&
      parts[2] === "mute"
    ) {
      const id = parts[1];
      const body = await readJsonBody(req);
      const site = String(
        body.site ?? url.searchParams.get("site") ?? "nara_novel",
      ).trim().toLowerCase();
      const hours = Number(body.hours ?? 24);
      if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
        return err(req, 400, "hours harus 1–720.");
      }
      const until = new Date(Date.now() + hours * 3600_000).toISOString();
      // Coba tabel mute khusus dulu (chat_mutes); kalau tabel tak ada,
      // PostgREST mengembalikan 404/PGRST205 -> jawab 501 jujur.
      const attempt = await proxyToSite(site, "chat_mutes", "", "POST", {
        user_id: id,
        muted_until: until,
        muted_by: admin.email,
        reason: String(body.reason ?? "Muted dari CMS"),
      });
      if (attempt.status >= 400) {
        // Fallback: tandai di chat_messages bila kolom muted_until ada.
        const fb = await proxyToSite(
          site,
          "chat_messages",
          `user_id=eq.${encodeURIComponent(id)}`,
          "PATCH",
          { muted_until: until },
        );
        if (fb.status >= 400) {
          return err(
            req,
            501,
            "Fitur mute belum tersedia di situs ini (tabel chat_mutes tidak ada).",
          );
        }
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
