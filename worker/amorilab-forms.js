/**
 * AMORIlab form handler (Cloudflare Worker)
 * -----------------------------------------
 * Receives the 3D print request form and the store "Request to buy" form from w3fde.com,
 * checks the Cloudflare Turnstile token, and emails the submission through Resend.
 * Model files from the print form (STL, 3MF, OBJ, STEP, photos, PDFs) arrive as attachments.
 *
 * Settings (wrangler secret put / Worker > Settings > Variables and Secrets):
 *   TURNSTILE_SECRET  (Secret)  Turnstile secret key
 *   RESEND_API_KEY    (Secret)  Resend API key
 *   TO_EMAIL          (Secret)  where submissions go (kept secret so it is not in the public repo)
 *   FROM_EMAIL        (Text)    sender, e.g. Crafts by Whit <prints@w3fde.com> (domain verified in Resend)
 *   ALLOWED_ORIGINS   (Text)    comma-separated, e.g. https://w3fde.com,https://www.w3fde.com
 */

const MAX_FIELDS = 30;
const MAX_FIELD_CHARS = 8000;
const MAX_FILES = 5;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const FILE_TYPES = ["stl", "3mf", "obj", "step", "stp", "png", "jpg", "jpeg", "pdf"];
const FORMS = {
  print: { subject: "3D print request", files: true },
  order: { subject: "Store order request", files: false },
};

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    const okOrigin = allowed.includes(origin);
    const cors = {
      "Access-Control-Allow-Origin": okOrigin ? origin : allowed[0] || "",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Accept",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    const reply = (status, body) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply(405, { success: false, message: "Use POST." });
    if (!okOrigin) return reply(403, { success: false, message: "This form can only be sent from w3fde.com." });

    for (const key of ["TURNSTILE_SECRET", "RESEND_API_KEY", "TO_EMAIL", "FROM_EMAIL"]) {
      if (!env[key]) return reply(500, { success: false, message: "The form service isn't fully set up yet." });
    }

    let form;
    try {
      form = await request.formData();
    } catch {
      return reply(400, { success: false, message: "The form data could not be read." });
    }

    // Honeypot: people never fill the hidden "_honey" field. Pretend it worked.
    if (String(form.get("_honey") || "").trim()) return reply(200, { success: true });

    const kind = String(form.get("_form") || "");
    const def = FORMS[kind];
    if (!def) return reply(400, { success: false, message: "Unknown form." });

    // Turnstile check
    const token = String(form.get("cf-turnstile-response") || "");
    if (!token) return reply(400, { success: false, message: "Please complete the security check." });
    const verify = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET,
        response: token,
        remoteip: request.headers.get("CF-Connecting-IP") || "",
      }),
    }).then((r) => r.json()).catch(() => ({ success: false }));
    if (!verify.success) return reply(403, { success: false, message: "The security check didn't pass." });

    // Fields and files
    const fields = [];
    const files = [];
    let totalBytes = 0;
    for (const [name, value] of form.entries()) {
      if (typeof value === "object" && value !== null && "arrayBuffer" in value) {
        if (!value.size) continue;
        if (!def.files) return reply(400, { success: false, message: "Files can't be attached to this form." });
        const ext = (String(value.name).split(".").pop() || "").toLowerCase();
        if (!FILE_TYPES.includes(ext)) return reply(400, { success: false, message: value.name + " isn't a supported file type." });
        if (files.length >= MAX_FILES) return reply(400, { success: false, message: "Please attach no more than " + MAX_FILES + " files." });
        totalBytes += value.size;
        if (totalBytes > MAX_TOTAL_BYTES) return reply(413, { success: false, message: "The files are over 25 MB together." });
        files.push({ filename: safeName(value.name, files.length + 1, ext), content: toBase64(await value.arrayBuffer()) });
        continue;
      }
      if (name === "cf-turnstile-response" || (name.startsWith("_") && name !== "_replyto")) continue;
      if (fields.length >= MAX_FIELDS) break;
      fields.push([name === "_replyto" ? "Email" : name.slice(0, 80), String(value).slice(0, MAX_FIELD_CHARS)]);
    }

    const replyTo = String(form.get("_replyto") || "").trim();
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(replyTo)) {
      return reply(400, { success: false, message: "Please enter a valid email address." });
    }
    const who = clean(String(form.get("Name") || "someone"), 80);
    const item = kind === "order" ? " · " + clean(String(form.get("Item") || ""), 100) : "";
    const subject = def.subject + " from " + who + item;

    const to = recipients(env.TO_EMAIL);
    if (!to.length) {
      console.log("TO_EMAIL has no usable address", describeShape(env.TO_EMAIL));
      return reply(500, { success: false, message: "The form service isn't fully set up yet." });
    }

    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.FROM_EMAIL,
        to,
        reply_to: replyTo,
        subject,
        html: emailHtml(subject, fields, files),
        text: fields.map(([k, v]) => k + ": " + v).join("\n\n") + (files.length ? "\n\nFiles attached: " + files.map((f) => f.filename).join(", ") : ""),
        attachments: files.length ? files : undefined,
      }),
    });
    if (!sent.ok) {
      console.log("Resend error", sent.status, await sent.text().catch(() => ""));
      return reply(502, { success: false, message: "The request couldn't be sent right now." });
    }
    return reply(200, { success: true });
  },
};

// Accepts "a@x.com", "a@x.com, b@y.com", "a@x.com; b@y.com", quoted values, "Name <a@x.com>" and "mailto:a@x.com".
function recipients(raw) {
  const found = String(raw || "").match(/[^\s@<>,;:"'()]+@[^\s@<>,;:"'()]+\.[^\s@<>,;:"'()]+/g) || [];
  return [...new Set(found.map((s) => s.replace(/^mailto:/i, "")))];
}

// Describes a malformed TO_EMAIL for the log without revealing the address itself.
function describeShape(raw) {
  const s = String(raw || "");
  return JSON.stringify({ length: s.length, atSigns: (s.match(/@/g) || []).length, hasQuotes: /["']/.test(s), hasSpaces: /\s/.test(s) });
}

function clean(s, max) {
  return s.replace(/[\r\n]+/g, " ").trim().slice(0, max);
}

function safeName(name, n, ext) {
  const base = String(name || "").replace(/[^\w.\- ]+/g, "_").slice(0, 100);
  return base || "file-" + n + "." + ext;
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function emailHtml(subject, fields, files) {
  const rows = fields.map(([k, v]) =>
    '<tr><th align="left" valign="top" style="padding:8px 12px;background:#f1f5f3;border:1px solid #dde4e0;width:30%;font-weight:600">' + esc(k) +
    '</th><td style="padding:8px 12px;border:1px solid #dde4e0;white-space:pre-wrap">' + esc(v) + "</td></tr>").join("");
  const fileNote = files.length
    ? '<p style="font-size:14px"><strong>Attached:</strong> ' + files.map((f) => esc(f.filename)).join(", ") + "</p>"
    : "";
  return '<div style="font-family:Arial,sans-serif;color:#221c15;max-width:680px">' +
    '<div style="background:#7a6446;color:#fff;padding:14px 18px;border-radius:6px 6px 0 0"><strong>' + esc(subject) + "</strong></div>" +
    '<table cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;margin-top:12px;font-size:14px">' + rows + "</table>" +
    fileNote +
    '<p style="font-size:12px;color:#6b7770;margin-top:16px">Sent from w3fde.com. Verified with Cloudflare Turnstile. Reply to this email to answer the customer.</p></div>';
}
