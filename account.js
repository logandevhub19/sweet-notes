// Account: notifications (bell, center, settings), data download, account deletion, sessions

const N = { items: [], prefs: null, seen: new Set(), first: true, loading: false, tickN: 0 };
const PREF_DEFAULTS = { letters: true, unlocks: true, receipts: true, connection: true, show_titles: false, quiet_enabled: false, quiet_start: "22:00", quiet_end: "07:00" };
const prefs = () => Object.assign({}, PREF_DEFAULTS, N.prefs || {});

function inQuietHours() {
  const p = prefs(); if (!p.quiet_enabled) return false;
  const toMin = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  const now = new Date(), cur = now.getHours() * 60 + now.getMinutes(), s = toMin(p.quiet_start), e = toMin(p.quiet_end);
  return s === e ? false : s < e ? cur >= s && cur < e : cur >= s || cur < e;
}

// The server stores no letter text, only who/what/when. Wording is built here.
function notifText(n) {
  const d = n.data || {}, from = d.from_name || "Your partner";
  let title = "";
  if (prefs().show_titles && d.letter_id) {
    const it = L.inbox.find(x => x.id === d.letter_id);
    if (it && !it.locked && it.title) title = `“${it.title}”`;
  }
  switch (n.kind) {
    case "letter_received": return [`New letter from ${from}`, title || "Open your inbox to read it."];
    case "letter_sealed": return [`${from} sent you a sealed letter`, d.unlock_at ? "It opens " + fmtDateTime(d.unlock_at) + "." : "It opens at the time they chose."];
    case "letter_unlocked": return ["A sealed letter just opened", `From ${from}. ${title || "It’s ready to read."}`];
    case "letter_opened": return [`${from} opened your letter`, "They’ve read it."];
    case "partner_connected": return [`${d.name || "Your partner"} accepted your invitation`, "You’re connected."];
    case "partner_disconnected": return [`${d.name || "Your partner"} disconnected`, "Your connection has ended."];
    case "test": return ["Test notification", "Push notifications are working."];
    default: return ["Update", ""];
  }
}

// ---------- bell + notification center ----------
const unreadNotifs = () => N.items.filter(n => !n.read_at).length;
function renderNotifs() {
  const n = unreadNotifs(), b = $("bell-badge");
  b.hidden = !n; b.textContent = n > 9 ? "9+" : String(n);
  $("bell").setAttribute("aria-label", n ? `Notifications, ${n} unread` : "Notifications");
  if ($("notifs").hidden) return;
  $("nf-list").replaceChildren(...N.items.map(n => {
    const row = mk("div", "lrow" + (n.read_at ? "" : " unread")), main = mk("button", "lmain"); main.type = "button";
    const [t, body] = notifText(n);
    main.append(mk("strong", "", t), mk("small", "", body), mk("small", "st", fmtDateTime(n.created_at)));
    main.onclick = () => busy(main, () => openNotif(n));
    row.append(main); return row;
  }));
  $("nf-empty").hidden = N.items.length > 0;
  $("nf-readall").hidden = !n; $("nf-clear").hidden = !N.items.length;
}
async function loadNotifs(silent) {
  if (N.loading || !state.session) return;
  N.loading = true;
  try {
    const { data, error } = await sb.rpc("my_notifications");
    if (error) throw error;
    const items = data || [], fresh = items.filter(n => !n.read_at && !N.seen.has(n.id));
    items.forEach(n => N.seen.add(n.id));
    N.items = items; renderNotifs();
    if (!N.first && fresh.length) {
      if (!inQuietHours()) toast(fresh.length > 1 ? `${fresh.length} new notifications` : notifText(fresh[0])[0]);
      if (fresh.some(n => n.kind.startsWith("letter"))) loadLetters(true);
    }
    N.first = false;
  } catch (e) { if (!silent) toast(niceError(e), "bad"); }
  finally { N.loading = false; }
}
async function markRead(ids) {
  const { error } = await sb.rpc("mark_notifications_read", { p_ids: ids });
  if (error) throw error;
  const now = new Date().toISOString();
  N.items.forEach(n => { if (!ids || ids.includes(n.id)) n.read_at = n.read_at || now; });
  renderNotifs();
}
async function openNotif(n) {
  if (!n.read_at) await markRead([n.id]);
  $("notifs").hidden = true; setBodyLock(false);
  const lid = (n.data || {}).letter_id;
  if (n.kind === "letter_opened") { L.folder = "sent"; showTab("letters"); renderLetters(); }
  else if (n.kind.startsWith("letter_")) {
    L.folder = "inbox"; showTab("letters"); renderLetters();
    await loadLetters(true);
    const it = L.inbox.find(x => x.id === lid);
    if (it) { if (it.locked) openSealed(it); else await openReceived(it); }
  } else showTab("home");
}
function openNotifs() { $("notifs").hidden = false; setBodyLock(true); renderNotifs(); loadNotifs(true); }
function closeNotifs() { $("notifs").hidden = true; setBodyLock(false); }

// ---------- notification settings ----------
function renderPrefs() {
  const p = prefs();
  $("n-letters").checked = p.letters; $("n-unlocks").checked = p.unlocks;
  $("n-receipts").checked = p.receipts; $("n-connection").checked = p.connection;
  $("n-titles").checked = p.show_titles; $("n-quiet").checked = p.quiet_enabled;
  $("n-qstart").value = p.quiet_start; $("n-qend").value = p.quiet_end;
  $("n-times").hidden = !p.quiet_enabled;
}
async function savePrefs() {
  const p = {
    user_id: state.profile.id, letters: $("n-letters").checked, unlocks: $("n-unlocks").checked,
    receipts: $("n-receipts").checked, connection: $("n-connection").checked, show_titles: $("n-titles").checked,
    quiet_enabled: $("n-quiet").checked, quiet_start: $("n-qstart").value || "22:00", quiet_end: $("n-qend").value || "07:00",
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone, updated_at: new Date().toISOString()
  };
  const { error } = await sb.from("notification_prefs").upsert(p);
  if (error) throw error;
  N.prefs = p; renderPrefs(); renderNotifs(); toast("Saved");
}

// ---------- download my data ----------
async function exportData() {
  const { data, error } = await sb.rpc("export_my_data");
  if (error) throw error;
  const all = [...(data.letters_sent || []), ...(data.letters_received || [])].flatMap(l => l.attachments || []);
  if (all.length) {
    const { data: urls } = await sb.storage.from("letters").createSignedUrls(all.map(a => a.path), 3600);
    const map = new Map((urls || []).map(u => [u.path, u.signedUrl]));
    all.forEach(a => { a.download_url = map.get(a.path) || null; });
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = `sweet-notes-data-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
  toast("Your data is downloading");
}

// ---------- delete account ----------
function daCheck() { $("da-go").disabled = !($("da-pw").value && $("da-type").value.trim().toUpperCase() === "DELETE"); }
function openDelete() {
  $("da-pw").value = ""; $("da-type").value = ""; $("da-err").textContent = ""; daCheck();
  $("delacct").hidden = false; setBodyLock(true); $("delacct").scrollTop = 0;
}
function closeDelete() { $("delacct").hidden = true; setBodyLock(false); $("da-pw").value = ""; }
async function deleteAccount() {
  const { error: e1 } = await sb.auth.signInWithPassword({ email: state.session.user.email, password: $("da-pw").value });
  if (e1) throw new Error(/rate|too many/i.test(e1.message) ? e1.message : "That password isn’t right.");
  const { data, error } = await sb.rpc("prepare_account_deletion");
  if (error) throw error;
  if (data.paths && data.paths.length) await sb.storage.from("letters").remove(data.paths);
  if (data.avatar) await sb.storage.from("avatars").remove([data.avatar]);
  const { error: e2 } = await sb.rpc("delete_my_account");
  if (e2) throw e2;
  try { Object.keys(localStorage).filter(k => k.startsWith("ow_backup_")).forEach(k => localStorage.removeItem(k)); } catch (e) {}
  try { await sb.auth.signOut({ scope: "local" }); } catch (e) {}
  closeDelete(); state.session = state.profile = state.partner = null;
  await route(); toast("Your account was deleted");
}

// ---------- lifecycle ----------
async function accountInit() {
  N.first = true; N.seen = new Set();
  try {
    const { data } = await sb.from("notification_prefs").select("*").eq("user_id", state.profile.id).maybeSingle();
    N.prefs = data || null;
  } catch (e) { N.prefs = null; }
  renderPrefs(); await loadNotifs(true);
}
function notifTick() { if (state.session && !$("shell").hidden && ++N.tickN % 4 === 0) loadNotifs(true); }
function accountReset() {
  N.items = []; N.prefs = null; N.seen = new Set(); N.first = true;
  $("notifs").hidden = true; $("delacct").hidden = true; $("bell-badge").hidden = true;
}

function setupAccount() {
  $("bell").onclick = openNotifs; $("nf-close").onclick = closeNotifs;
  $("nf-readall").onclick = () => busy($("nf-readall"), () => markRead(null));
  $("nf-clear").onclick = () => busy($("nf-clear"), async () => {
    const { error } = await sb.rpc("clear_notifications"); if (error) throw error;
    N.items = []; renderNotifs();
  });
  ["n-letters", "n-unlocks", "n-receipts", "n-connection", "n-titles", "n-quiet", "n-qstart", "n-qend"].forEach(id => {
    $(id).onchange = () => savePrefs().catch(e => { toast(niceError(e), "bad"); renderPrefs(); });
  });
  $("ex-btn").onclick = () => busy($("ex-btn"), exportData, $("px-err"));
  $("ss-others").onclick = () => busy($("ss-others"), async () => {
    const { error } = await sb.auth.signOut({ scope: "others" }); if (error) throw error;
    toast("Signed out of your other devices");
  }, $("px-err"));
  $("st-del").onclick = openDelete; $("da-close").onclick = closeDelete;
  $("da-pw").addEventListener("input", daCheck); $("da-type").addEventListener("input", daCheck);
  $("da-go").onclick = () => busy($("da-go"), deleteAccount, $("da-err"));
}
