/* AMORIlab by W3FDE — site script
   Menu, print request form, store listings and store order form. */

// ---- Settings: fill these in once the forms Worker is deployed (see README) ----
const CONFIG = {
  // Where the forms Worker answers (worker/amorilab-forms.js).
  formsEndpoint: "https://forms.w3fde.com",
  // Cloudflare Turnstile site key (public). Leave empty until Turnstile is set up.
  turnstileSiteKey: "0x4AAAAAAG4fntHIorQazVIj",
};

const MAX_FILES = 5;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const FILE_TYPES = ["stl", "3mf", "obj", "step", "stp", "png", "jpg", "jpeg", "pdf"];

document.addEventListener("DOMContentLoaded", () => {
  setupNav();
  document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = new Date().getFullYear()));
  setupTurnstile();
  const printForm = document.getElementById("print-form");
  if (printForm) { setupFiles(printForm); setupForm(printForm); }
  if (document.getElementById("products")) setupStore();
  if (document.getElementById("gallery")) setupGallery();
});

/* ---------------- Navigation ---------------- */
function setupNav() {
  const page = document.body.dataset.page;
  document.querySelectorAll("[data-nav]").forEach((a) => {
    if (a.dataset.nav === page && !a.classList.contains("btn")) a.setAttribute("aria-current", "page");
  });
  const btn = document.querySelector(".menu-btn");
  const links = document.getElementById("nav-links");
  if (!btn || !links) return;
  btn.addEventListener("click", () => {
    const open = links.classList.toggle("open");
    btn.setAttribute("aria-expanded", String(open));
    btn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && links.classList.contains("open")) { links.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); btn.focus(); }
  });
}

/* ---------------- Turnstile (spam protection) ---------------- */
const widgets = new Map();
let turnstileReady = null;

function formsLive() {
  return Boolean(CONFIG.formsEndpoint && CONFIG.turnstileSiteKey);
}

function setupTurnstile() {
  if (!formsLive() || !document.querySelector("[data-turnstile]")) return;
  turnstileReady = new Promise((resolve) => {
    window.onTurnstileLoad = resolve;
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad";
    s.async = true;
    document.head.appendChild(s);
  });
  document.querySelectorAll("[data-turnstile]").forEach((el) => {
    if (!el.closest("dialog")) renderTurnstile(el);
  });
}

function renderTurnstile(el) {
  if (!turnstileReady || widgets.has(el)) return;
  widgets.set(el, null);
  turnstileReady.then(() => widgets.set(el, window.turnstile.render(el, {
    sitekey: CONFIG.turnstileSiteKey,
    "error-callback": (code) => {
      console.warn("Turnstile error", code);
      const form = el.closest("form");
      notify(form && form.querySelector(".notice"), "err",
        "The security check couldn't load. Please refresh the page and try again.");
      return true; // handled, so Turnstile doesn't throw
    },
  })));
}

// Photo paths from Pages CMS or typed by hand: make relative ones site-absolute.
function mediaUrl(src) {
  return /^(https?:)?\/\//.test(src) || src.startsWith("/") ? src : "/" + src;
}

/* ---------------- File picker (print form) ---------------- */
function setupFiles(form) {
  const input = form.querySelector("#p-files");
  const drop = form.querySelector("#drop");
  const list = form.querySelector("#file-list");
  form._files = [];

  const show = () => {
    list.replaceChildren(...form._files.map((f, i) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = `${f.name} (${formatBytes(f.size)})`;
      const rm = document.createElement("button");
      rm.type = "button"; rm.textContent = "Remove";
      rm.setAttribute("aria-label", `Remove ${f.name}`);
      rm.addEventListener("click", () => { form._files.splice(i, 1); show(); });
      li.append(name, rm);
      return li;
    }));
  };

  const add = (files) => {
    const note = form.querySelector(".notice");
    for (const f of files) {
      const ext = (f.name.split(".").pop() || "").toLowerCase();
      if (!FILE_TYPES.includes(ext)) { notify(note, "err", `${f.name} isn't a supported file type.`); continue; }
      if (form._files.length >= MAX_FILES) { notify(note, "err", `You can attach up to ${MAX_FILES} files.`); break; }
      const total = form._files.reduce((n, x) => n + x.size, 0) + f.size;
      if (total > MAX_TOTAL_BYTES) { notify(note, "err", "Those files are over 25 MB together. Paste a share link for large files."); continue; }
      form._files.push(f);
    }
    input.value = "";
    show();
  };

  input.addEventListener("change", () => add(input.files));
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("drag"); }));
  drop.addEventListener("drop", (e) => add(e.dataTransfer.files));
}

/* ---------------- Form submit (print + order) ---------------- */
function setupForm(form, onDone) {
  const note = form.querySelector(".notice");
  const button = form.querySelector('button[type="submit"]');

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    if (form.id === "print-form" && !form._files.length && !form.querySelector("#p-link").value.trim() && !form.querySelector("#p-details").value.trim()) {
      notify(note, "err", "Please attach a file, paste a link, or describe the part.");
      return;
    }
    if (!formsLive()) {
      notify(note, "info", "Online requests are still being set up. Please check back soon.");
      return;
    }

    const turnEl = form.querySelector("[data-turnstile]");
    const widgetId = widgets.get(turnEl);
    const token = widgetId != null && window.turnstile ? window.turnstile.getResponse(widgetId) : "";
    if (!token) { notify(note, "err", "Please complete the security check."); return; }

    const data = new FormData(form);
    data.delete("files");
    (form._files || []).forEach((f) => data.append("files", f, f.name));
    data.set("cf-turnstile-response", token);
    data.set("Page", location.href);

    button.disabled = true;
    const label = button.textContent;
    button.textContent = "Sending…";
    try {
      const res = await fetch(CONFIG.formsEndpoint, { method: "POST", body: data, headers: { Accept: "application/json" } });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.success) throw new Error(out.message || "The request couldn't be sent.");
      form.reset();
      if (form._files) { form._files = []; form.querySelector("#file-list").replaceChildren(); }
      notify(note, "ok", form.dataset.form === "order"
        ? "Thanks! Your request was sent. We'll email you to confirm the order."
        : "Thanks! Your print request was sent. We'll email you a quote, usually within 2 business days.");
      if (onDone) onDone();
    } catch (err) {
      notify(note, "err", `${err.message} Please try again in a few minutes.`);
    } finally {
      button.disabled = false;
      button.textContent = label;
      if (widgetId != null && window.turnstile) window.turnstile.reset(widgetId);
    }
  });
}

function notify(el, kind, msg) {
  if (!el) return;
  el.className = `notice show ${kind}`;
  el.textContent = msg;
}

/* ---------------- Store ---------------- */
const STATUS = {
  "in-stock": { label: "In stock", cls: "" },
  "made-to-order": { label: "Made to order", cls: "made" },
  "sold-out": { label: "Sold out", cls: "out" },
};

async function setupStore() {
  const grid = document.getElementById("products");
  const filters = document.getElementById("filters");
  const search = document.getElementById("store-search");
  let items = [];
  try {
    const res = await fetch("/data/products.json", { cache: "no-cache" });
    items = ((await res.json()).products || []).filter((p) => p && p.name && !p.hidden);
  } catch {
    grid.innerHTML = '<p class="empty">The store couldn\'t load. Please refresh the page.</p>';
    return;
  }

  const sampleNote = document.getElementById("sample-note");
  if (sampleNote) sampleNote.classList.toggle("show", items.some((p) => p.sample));

  const cats = ["All", ...new Set(items.map((p) => p.category).filter(Boolean))];
  let current = "All";
  filters.replaceChildren(...cats.map((c) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "filter"; b.textContent = c;
    b.setAttribute("aria-pressed", String(c === current));
    b.addEventListener("click", () => {
      current = c;
      filters.querySelectorAll(".filter").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      render();
    });
    return b;
  }));
  search.addEventListener("input", render);

  function render() {
    const q = search.value.trim().toLowerCase();
    const shown = items.filter((p) =>
      (current === "All" || p.category === current) &&
      (!q || `${p.name} ${p.description} ${p.category}`.toLowerCase().includes(q)));
    if (!shown.length) {
      grid.innerHTML = '<p class="empty">No items match. Try another search or category.</p>';
      return;
    }
    grid.replaceChildren(...shown.map(card));
  }
  render();

  const dialog = document.getElementById("order-dialog");
  const orderForm = document.getElementById("order-form");
  setupForm(orderForm);
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });

  function card(p) {
    const st = STATUS[p.status] || STATUS["in-stock"];
    const el = document.createElement("article");
    el.className = "product";

    const img = document.createElement("div");
    img.className = "product-img";
    if (p.image) {
      const i = document.createElement("img");
      i.src = mediaUrl(p.image); i.alt = p.name; i.loading = "lazy";
      img.append(i);
    } else {
      img.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.3 7L12 12l8.7-5M12 22V12"/></svg>';
    }
    const badge = document.createElement("span");
    badge.className = `stock ${st.cls}`;
    badge.textContent = st.label;
    img.append(badge);

    const body = document.createElement("div");
    body.className = "product-body";
    const cat = document.createElement("div"); cat.className = "product-cat"; cat.textContent = p.category || "";
    const h = document.createElement("h3"); h.textContent = p.name;
    const d = document.createElement("p"); d.textContent = p.description || "";
    const foot = document.createElement("div"); foot.className = "product-foot";
    const price = document.createElement("span"); price.className = "price"; price.textContent = money(p.price);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-primary btn-sm";
    const sold = p.status === "sold-out";
    btn.textContent = sold ? "Sold out" : "Request to buy";
    btn.disabled = sold;
    btn.addEventListener("click", () => openOrder(p));
    foot.append(price, btn);
    body.append(cat, h, d, foot);
    el.append(img, body);
    return el;
  }

  function openOrder(p) {
    document.getElementById("order-item").textContent = p.name;
    document.getElementById("order-price").textContent = money(p.price);
    document.getElementById("order-item-field").value = p.id ? `${p.name} (${p.id})` : p.name;
    document.getElementById("order-price-field").value = money(p.price);
    const note = orderForm.querySelector(".notice");
    note.className = "notice"; note.textContent = "";
    dialog.showModal();
    renderTurnstile(orderForm.querySelector("[data-turnstile]"));
  }
}

/* ---------------- Crafts by Whit gallery ---------------- */
const PIECE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.4 5 5.6.8-4 3.9.9 5.5L12 15.6 7.1 18.2 8 12.7 4 8.8 9.6 8z"/></svg>';

async function setupGallery() {
  const grid = document.getElementById("gallery");
  const filters = document.getElementById("gallery-filters");
  const count = document.getElementById("gallery-count");
  let pieces = [];
  try {
    const res = await fetch("/data/crafts.json", { cache: "no-cache" });
    pieces = ((await res.json()).pieces || []).filter((p) => p && p.title && !p.hidden);
  } catch {
    grid.innerHTML = '<p class="empty">The gallery couldn\'t load. Please refresh the page.</p>';
    return;
  }
  const note = document.getElementById("gallery-sample-note");
  if (note) note.classList.toggle("show", pieces.some((p) => p.sample));

  const cats = ["All", ...new Set(pieces.map((p) => p.category).filter(Boolean))];
  let current = "All";
  filters.replaceChildren(...cats.map((c) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "filter"; b.textContent = c;
    b.setAttribute("aria-pressed", String(c === current));
    b.addEventListener("click", () => {
      current = c;
      filters.querySelectorAll(".filter").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      render();
    });
    return b;
  }));

  const dialog = document.getElementById("piece-dialog");
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });

  function render() {
    const shown = pieces.filter((p) => current === "All" || p.category === current);
    count.textContent = `${shown.length} piece${shown.length === 1 ? "" : "s"}`;
    if (!shown.length) { grid.innerHTML = '<p class="empty">Nothing here yet. Check back soon!</p>'; return; }
    grid.replaceChildren(...shown.map((p) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "piece";
      b.setAttribute("aria-label", `View ${p.title}`);
      const thumb = document.createElement("div");
      thumb.className = "piece-thumb";
      thumb.append(pieceImage(p));
      const info = document.createElement("div");
      info.className = "piece-info";
      const cat = document.createElement("div"); cat.className = "product-cat"; cat.textContent = p.category || "";
      const h = document.createElement("h3"); h.textContent = p.title;
      info.append(cat, h);
      b.append(thumb, info);
      b.addEventListener("click", () => open(p));
      return b;
    }));
  }

  function open(p) {
    document.getElementById("piece-img").replaceChildren(pieceImage(p));
    document.getElementById("piece-cat").textContent = p.category || "";
    document.getElementById("piece-title").textContent = p.title;
    document.getElementById("piece-desc").textContent = p.description || "";
    dialog.showModal();
  }
  render();
}

function pieceImage(p) {
  if (p.image) {
    const i = document.createElement("img");
    i.src = mediaUrl(p.image); i.alt = p.title; i.loading = "lazy";
    return i;
  }
  const t = document.createElement("template");
  t.innerHTML = PIECE_ICON;
  return t.content.firstChild;
}

function money(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString("en-US", { style: "currency", currency: "USD" }) : "";
}

function formatBytes(b) {
  return b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}
