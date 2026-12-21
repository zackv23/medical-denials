// Shared helpers. All dynamic text is inserted via esc() or textContent (EDI data is untrusted).
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
// Clerk sign-in: loaded only when the server has a publishable key (/api/config).
let _cfg, _clerk;
async function config() { return (_cfg ??= await fetch("/api/config").then((r) => r.json()).catch(() => ({}))); }
async function clerk() {
  if (_clerk !== undefined) return _clerk;
  const c = await config();
  if (!c.clerk_publishable_key || !c.clerk_frontend_api) return (_clerk = null);
  await new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = `${c.clerk_frontend_api}/npm/@clerk/clerk-js@5/dist/clerk.browser.js`;
    s.async = true; s.crossOrigin = "anonymous"; s.dataset.clerkPublishableKey = c.clerk_publishable_key;
    s.onload = res; s.onerror = () => rej(new Error("Could not load sign-in"));
    document.head.appendChild(s);
  });
  await window.Clerk.load();
  return (_clerk = window.Clerk);
}
async function logout() {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  const ck = await clerk().catch(() => null);
  if (ck?.session) await ck.signOut();
  location.href = "/";
}
async function api(path, opts = {}) {
  const o = { credentials: "same-origin", ...opts };
  const ck = await clerk().catch(() => null);
  if (ck?.session) o.headers = { authorization: "Bearer " + (await ck.session.getToken()), ...o.headers };
  if (o.body && !(o.body instanceof FormData)) { o.headers = { "content-type": "application/json", ...o.headers }; o.body = JSON.stringify(o.body); }
  const r = await fetch(path, o);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || "Request failed"); e.status = r.status; e.data = data; throw e; }
  return data;
}
function show(el, text, kind = "err") { el.className = "msg " + kind; el.textContent = text; el.hidden = false; }
async function me({ required = true } = {}) {
  try { return await api("/api/me"); }
  catch (e) {
    if (required && e.status === 401) location.href = "/login.html?next=" + encodeURIComponent(location.pathname + location.hash);
    if (required && e.status === 403 && e.data?.error === "onboarding_required") location.href = "/signup.html";
    return null;
  }
}
function nav(user, here) {
  const links = user
    ? [["/dashboard.html", "Dashboard"], ["/upload.html", "Upload claims"], ["/integrations.html", "Integrations & AI"], ["/hipaa.html", "HIPAA form"], ["/billing.html", "Billing"], ["/account.html", "Account"]]
    : [["/protocol.html", "Protocol"], ["/#pricing", "Pricing"], ["/login.html", "Log in"]];
  document.getElementById("nav").innerHTML =
    `<a class="logo" href="/">Pro<b>claim</b></a><nav aria-label="Main">` +
    links.map(([h, t]) => `<a href="${h}" ${here === h ? 'aria-current="page"' : ""}>${t}</a>`).join("") + `</nav>` +
    (user ? `<button class="btn ghost sm" id="logout">Log out</button>` : `<a class="btn sm" href="/signup.html">Sign up</a>`);
  const lo = document.getElementById("logout");
  if (lo) lo.onclick = logout;
}

// Same-origin path from ?next= (used after login/signup).
function nextPath(fallback) { const n = new URLSearchParams(location.search).get("next") || ""; return /^\/(?!\/)/.test(n) ? n : fallback; }

// Clerk components styled to the Proclaim brand (login, sign-up).
const CLERK_LOOK = {
  variables: { colorPrimary: "#c8202f", colorText: "#12284a", colorTextSecondary: "#5a6478", colorBackground: "#ffffff",
    colorInputText: "#12284a", fontFamily: "'Public Sans', system-ui, sans-serif", borderRadius: "6px", fontSize: "16px" },
  elements: { rootBox: { width: "100%" }, cardBox: { width: "100%", boxShadow: "none", border: "0" }, card: { boxShadow: "none", border: "0" },
    headerTitle: { display: "none" }, headerSubtitle: { display: "none" }, footer: { display: "none" } },
};
