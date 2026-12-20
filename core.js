// Core helpers: DOM, storage, errors, theme, Supabase client, shared data
const $ = id => document.getElementById(id);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const state = { session: null, profile: null, partner: null, invite: null, preview: null, pendingEmail: "", recovering: false };
let sb = null;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
};
const tmp = {
  get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} },
  del(k) { try { sessionStorage.removeItem(k); } catch (e) {} }
};

// Invite links look like https://yoursite/?invite=CODE. Keep the code, clean the address bar.
(function () {
  try {
    const code = new URLSearchParams(location.search).get("invite");
    if (code) { tmp.set("ow_invite", code.slice(0, 16)); history.replaceState(null, "", location.pathname); }
  } catch (e) {}
})();

// What did the email link bring us here for? Read it before Supabase cleans the address bar.
const urlInfo = { recovery: false, error: "" };
(function () {
  try {
    const raw = location.hash.replace(/^#/, "") || location.search.replace(/^\?/, "");
    const p = new URLSearchParams(raw);
    if (p.get("type") === "recovery") urlInfo.recovery = true;
    if (p.get("error") || p.get("error_code"))
      urlInfo.error = p.get("error_description") || "That link didn’t work.";
  } catch (e) {}
})();

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else e.setAttribute(k, v);
  }
  kids.flat().forEach(c => e.append(c));
  return e;
}

function toast(msg, kind = "") {
  const t = el("div", { class: "toast " + kind, text: msg });
  $("toasts").append(t);
  setTimeout(() => t.classList.add("out"), 3800);
  setTimeout(() => t.remove(), 4300);
}

function niceError(e) {
  const m = (e && e.message) || String(e);
  if (!navigator.onLine || /failed to fetch|networkerror|load failed|network request failed/i.test(m))
    return "Can’t reach the server. Check your connection and try again.";
  if (/invalid login/i.test(m)) return "That email and password don’t match.";
  if (/rate limit|too many|security purposes/i.test(m)) return "Too many tries. Wait a minute and try again.";
  if (/jwt expired|not signed in|refresh token/i.test(m)) return "Your session expired. Please sign in again.";
  return m;
}

// Runs fn with the button disabled. Errors show in errEl (if given) or as a toast.
async function busy(btn, fn, errEl) {
  if (!btn || btn.disabled) return;
  btn.disabled = true; btn.setAttribute("aria-busy", "true");
  if (errEl) errEl.textContent = "";
  try { return await fn(); }
  catch (e) {
    const msg = niceError(e);
    if (errEl) errEl.textContent = msg; else toast(msg, "bad");
    if (/session expired/i.test(msg)) { try { await sb.auth.signOut(); } catch (x) {} route(); }
  }
  finally { btn.disabled = false; btn.removeAttribute("aria-busy"); }
}

function applyTheme() {
  const pref = store.get("ow_theme") || "system";
  if (pref === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", pref);
  $$("[data-theme-pref]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.themePref === pref)));
}

const SCREENS = ["splash", "onboarding", "auth", "connect", "error", "shell"];
function showScreen(name) {
  SCREENS.forEach(s => { $(s).hidden = s !== name; });
  window.scrollTo(0, 0);
}

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
function longDate() {
  return new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}
function since(iso) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days < 1) return "today";
  if (days < 60) return days + (days === 1 ? " day" : " days");
  const months = Math.floor(days / 30.44);
  if (months < 24) return months + " months";
  const y = Math.floor(days / 365.25), m = Math.floor((days - y * 365.25) / 30.44);
  return y + (y === 1 ? " year" : " years") + (m ? `, ${m} ${m === 1 ? "month" : "months"}` : "");
}
function timeLeft(iso) {
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return "expired";
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  return h >= 1 ? `${h} h ${m} min` : `${Math.max(m, 1)} min`;
}

function initClient() {
  if (typeof supabase === "undefined") return "Couldn’t load the app. Check your connection and refresh.";
  if (!window.CONFIG || /YOUR/.test(CONFIG.SUPABASE_URL + CONFIG.SUPABASE_KEY))
    return "Add your Supabase URL and publishable key in config.js first.";
  sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  return null;
}

// Loads the signed-in user's profile and partner into `state`.
async function loadMe() {
  const { data: { session } } = await sb.auth.getSession();
  state.session = session;
  if (!session) { state.profile = null; state.partner = null; return; }
  const { data: prof, error } = await sb.from("profiles")
    .select("id,name,avatar_path,couple_id,distance_unit").eq("id", session.user.id).single();
  if (error) throw error;
  state.profile = prof;
  if (prof.couple_id) {
    const { data, error: e2 } = await sb.rpc("my_partner");
    if (e2) throw e2;
    state.partner = data && data[0] ? data[0] : null;
  } else state.partner = null;
}

// Profile pictures live in a private bucket, so we use short-lived signed links.
const avatarCache = new Map();
async function avatarUrl(path) {
  if (!path) return null;
  const hit = avatarCache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await sb.storage.from("avatars").createSignedUrl(path, 3600);
  if (error || !data) return null;
  avatarCache.set(path, { url: data.signedUrl, exp: Date.now() + 3000 * 1000 });
  return data.signedUrl;
}
async function paintAvatar(node, name, path) {
  node.replaceChildren();
  node.textContent = (name || "?").trim().charAt(0).toUpperCase();
  const url = await avatarUrl(path);
  if (url) { const img = new Image(); img.alt = ""; img.onload = () => node.replaceChildren(img); img.src = url; }
}
