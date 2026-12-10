/* global process */
/**
 * "Request a demo" on myfintracker.com/contact.
 *
 * Each request is saved to public.demo_requests (supabase/163) and emailed to the
 * support inbox through Resend, with Reply-To set to the visitor's email when given.
 * Either one succeeding counts as received, so a lead is never lost to one outage.
 *
 * Env (Vercel):
 *   RESEND_API_KEY      – required for the email
 *   DEMO_REQUEST_TO     – inbox, default support@myfintracker.com
 *   DEMO_REQUEST_FROM   – sender on a Resend-verified domain,
 *                         default "MyFinTracker <support@myfintracker.com>"
 *   SUPABASE_SERVICE_ROLE_KEY + VITE_SUPABASE_URL – for saving the row
 */

const readEnv = key => String(process.env[key] || "").trim();

export const DEMO_LIMITS = { name: 80, business: 120, phone: 20, email: 120, message: 2000 };

const clean = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const cleanMessage = (value, max) => String(value ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);

/** Validates and trims the form. Returns { ok, value } or { ok: false, error }. honeypot → { ok, spam }. */
export function parseDemoRequest(body = {}) {
  if (String(body.website || "").trim()) return { ok: true, spam: true };
  const value = {
    name: clean(body.name, DEMO_LIMITS.name),
    business: clean(body.business, DEMO_LIMITS.business),
    phone: clean(body.phone, DEMO_LIMITS.phone),
    email: clean(body.email, DEMO_LIMITS.email).toLowerCase(),
    message: cleanMessage(body.message, DEMO_LIMITS.message),
  };
  if (!value.name || !value.business || !value.phone || !value.message) {
    return { ok: false, error: "Please fill in your name, business, phone and what the demo should cover." };
  }
  const digits = value.phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15 || /[^\d\s+()-]/.test(value.phone)) {
    return { ok: false, error: "Enter a valid phone number." };
  }
  if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) {
    return { ok: false, error: "Enter a valid email address, or leave it blank." };
  }
  return { ok: true, value };
}

const escapeHtml = text => String(text).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

/** The Resend payload for one request. */
export function demoEmail(request, { to, from } = {}) {
  const rows = [
    ["Name", request.name],
    ["Business", request.business],
    ["Phone", request.phone],
    ["Email", request.email || "—"],
  ];
  const text = [...rows.map(([k, v]) => `${k}: ${v}`), "", "What the demo should cover:", request.message].join("\n");
  const html = `<p><strong>New demo request from myfintracker.com</strong></p>
<table cellpadding="4">${rows.map(([k, v]) => `<tr><td><strong>${k}</strong></td><td>${escapeHtml(v)}</td></tr>`).join("")}</table>
<p><strong>What the demo should cover:</strong></p>
<p style="white-space:pre-wrap">${escapeHtml(request.message)}</p>`;
  return {
    from: from || "MyFinTracker <support@myfintracker.com>",
    to: [to || "support@myfintracker.com"],
    subject: `Demo request: ${request.business} (${request.name})`,
    text,
    html,
    ...(request.email ? { reply_to: request.email } : {}),
  };
}

async function saveRequest(request, meta) {
  const url = readEnv("VITE_SUPABASE_URL");
  const key = readEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return { ok: false, error: "Supabase not configured" };
  const response = await fetch(`${url}/rest/v1/demo_requests`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ ...request, email: request.email || null, ...meta }),
  });
  if (!response.ok) return { ok: false, error: `save ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}` };
  return { ok: true };
}

async function sendEmail(request) {
  const key = readEnv("RESEND_API_KEY");
  if (!key) return { ok: false, error: "RESEND_API_KEY not set" };
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(demoEmail(request, { to: readEnv("DEMO_REQUEST_TO"), from: readEnv("DEMO_REQUEST_FROM") })),
  });
  if (!response.ok) return { ok: false, error: `resend ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}` };
  return { ok: true };
}

/** POST /api/contact/demo (rewritten to /api/auth/signup?demo=1 to stay within the Hobby function limit). */
export async function handleDemoRequest(req, res, deps = { saveRequest, sendEmail }) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const parsed = parseDemoRequest(req.body || {});
  if (parsed.spam) return res.status(200).json({ ok: true });
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });

  const host = String(req.headers?.host || "").slice(0, 120);
  const emailed = await deps.sendEmail(parsed.value).catch(error => ({ ok: false, error: error.message }));
  const saved = await deps.saveRequest(parsed.value, { source_host: host, emailed: emailed.ok })
    .catch(error => ({ ok: false, error: error.message }));
  if (!saved.ok) console.error("[demo-request] not saved:", saved.error);
  if (!emailed.ok) console.error("[demo-request] email not sent:", emailed.error);
  if (!saved.ok && !emailed.ok) {
    return res.status(502).json({ error: "We couldn't send your request just now. Please try again, or email support@myfintracker.com." });
  }
  // emailed tells support (and the browser's network tab) whether the email went out.
  return res.status(200).json({ ok: true, emailed: emailed.ok });
}
