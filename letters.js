// Letters: inbox, sent, drafts, editor (autosave), review + send, reader (opening animation)

const L = { inbox: [], sent: [], drafts: [], folder: "inbox", loaded: false, loading: false, tickN: 0, lastX: 0, reading: null, sealedId: null, revealTimer: null };
const ed = { id: null, version: 0, dirty: false, saving: false, again: false, timer: null };
const MAX_BODY = 20000;

// ---------- small helpers ----------
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const partnerName = () => (state.partner ? state.partner.name : "your partner");
const fmtDate = iso => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const fmtDateTime = iso => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
function countdown(iso) {
  let s = Math.max(0, Math.floor((new Date(iso) - Date.now()) / 1000));
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}
function unlockSpan(iso) { const s = mk("span", "", countdown(iso)); s.dataset.unlock = iso; return s; }
const localInput = d => { const p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const setBodyLock = on => document.body.classList.toggle("noscroll", on);

// Safe formatting: **bold**, *italic*, blank line = new paragraph. Built with DOM nodes, never innerHTML.
function inline(line, parent) {
  line.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g).forEach(part => {
    if (!part) return;
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) parent.append(mk("strong", "", part.slice(2, -2)));
    else if (part.length > 2 && part.startsWith("*") && part.endsWith("*")) parent.append(mk("em", "", part.slice(1, -1)));
    else parent.append(part);
  });
}
function setRich(node, text) {
  const frag = document.createDocumentFragment();
  text.split(/\n{2,}/).forEach(par => {
    const p = document.createElement("p");
    par.split("\n").forEach((line, i) => { if (i) p.append(document.createElement("br")); inline(line, p); });
    frag.append(p);
  });
  node.replaceChildren(frag);
}

function askConfirm(title, text, okLabel) {
  return new Promise(resolve => {
    const dlg = $("dlg-confirm");
    $("cf-title").textContent = title; $("cf-text").textContent = text; $("cf-ok").textContent = okLabel;
    dlg.onclose = () => resolve(false);
    $("cf-ok").onclick = () => { resolve(true); dlg.close(); };
    $("cf-cancel").onclick = () => { resolve(false); dlg.close(); };
    dlg.showModal();
  });
}

// ---------- loading + lists ----------
const unreadCount = () => L.inbox.filter(x => !x.locked && !x.opened_at && !x.is_archived).length;
function updateBadge() {
  const n = unreadCount(), b = $("tb-badge");
  b.hidden = !n; b.textContent = n > 9 ? "9+" : String(n); b.setAttribute("aria-label", n + " unread");
}

async function loadLetters(silent) {
  if (L.loading || !state.profile) return;
  L.loading = true;
  try {
    const uid = state.profile.id;
    const [inb, own] = await Promise.all([
      sb.rpc("my_inbox"),
      sb.from("letters").select("id,title,body,status,unlock_at,sent_at,opened_at,updated_at")
        .eq("sender", uid).order("updated_at", { ascending: false }).limit(300)
    ]);
    if (inb.error) throw inb.error;
    if (own.error) throw own.error;
    L.inbox = inb.data || [];
    const mine = own.data || [];
    L.sent = mine.filter(x => x.status === "sent").sort((a, b) => new Date(b.sent_at) - new Date(a.sent_at));
    L.drafts = mine.filter(x => x.status === "draft");
    L.loaded = true;
    renderLetters(); renderHomeLetters(); updateBadge();
    if (L.sealedId) {   // a sealed letter we were watching just unlocked
      const it = L.inbox.find(i => i.id === L.sealedId);
      if (it && !it.locked) { L.sealedId = null; closeReader(); openReceived(it); }
    }
  } catch (e) {
    if (!L.loaded) {
      const box = mk("div", "center");
      box.append(mk("p", "sub", niceError(e)));
      const retry = mk("button", "btn", "Try again"); retry.type = "button"; retry.onclick = () => loadLetters();
      box.append(retry); $("l-list").replaceChildren(box);
    } else if (!silent) toast(niceError(e), "bad");
  } finally { L.loading = false; }
}

function itemsFor(f) {
  const wrap = k => x => ({ k, x });
  if (f === "inbox") return L.inbox.filter(x => !x.is_archived).map(x => ({ k: "in", x, ts: x.sent_at }));
  if (f === "favorites") return L.inbox.filter(x => x.is_favorite && !x.locked).map(x => ({ k: "in", x, ts: x.sent_at }));
  if (f === "archived") return L.inbox.filter(x => x.is_archived).map(x => ({ k: "in", x, ts: x.sent_at }));
  if (f === "sent") return L.sent.map(x => ({ k: "sent", x, ts: x.sent_at }));
  return L.drafts.map(x => ({ k: "draft", x, ts: x.updated_at }));
}
const EMPTY = {
  inbox: "No letters yet. When your partner writes to you, they’ll appear here.",
  sent: "Nothing sent yet. Write your first letter.",
  drafts: "No drafts. Unfinished letters are saved here automatically.",
  favorites: "Favorite a letter and it will appear here.",
  archived: "Archived letters appear here."
};

function renderLetters() {
  $$("#l-chips button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.f === L.folder)));
  const nIn = $("l-chips").querySelector('[data-f="inbox"] .n'), nDr = $("l-chips").querySelector('[data-f="drafts"] .n');
  nIn.textContent = unreadCount() ? unreadCount() : ""; nDr.textContent = L.drafts.length ? L.drafts.length : "";
  if (!L.loaded) { $("l-list").replaceChildren(mk("p", "sub center", "Loading your letters…")); $("l-empty").hidden = true; return; }
  const q = $("l-search").value.trim().toLowerCase();
  let items = itemsFor(L.folder);
  if (q) items = items.filter(({ k, x }) => {
    const hay = k === "in" ? `${x.sender_name} ${x.title || ""}` : `${x.title} ${x.body}`;
    return hay.toLowerCase().includes(q);
  });
  items.sort((a, b) => (new Date(a.ts) - new Date(b.ts)) * ($("l-sort").value === "old" ? 1 : -1));
  $("l-list").replaceChildren(...items.map(rowFor));
  $("l-empty").hidden = items.length > 0;
  $("l-empty").textContent = q ? "No letters match your search." : EMPTY[L.folder];
}

function rowFor(it) {
  const x = it.x, row = mk("div", "lrow"), main = mk("button", "lmain");
  main.type = "button";
  const t = mk("strong"), s1 = mk("small"), s2 = mk("small", "st");
  let canDelete = false;
  if (it.k === "in") {
    if (x.locked) {
      t.textContent = `Sealed letter from ${x.sender_name}`;
      s1.textContent = "Opens " + fmtDateTime(x.unlock_at);
      s2.append("Opens in ", unlockSpan(x.unlock_at));
      main.onclick = () => openSealed(x);
    } else {
      t.textContent = x.title || "Untitled letter";
      s1.textContent = `From ${x.sender_name} · ${fmtDate(x.sent_at)}`;
      s2.textContent = x.opened_at ? "Opened" : "New";
      if (!x.opened_at) row.classList.add("unread");
      main.onclick = () => busy(main, () => openReceived(x));
    }
  } else if (it.k === "sent") {
    t.textContent = x.title || "Untitled letter";
    s1.textContent = `To ${partnerName()} · ${fmtDate(x.sent_at)}`;
    s2.textContent = x.opened_at ? "Opened " + fmtDateTime(x.opened_at)
      : x.unlock_at && new Date(x.unlock_at) > new Date() ? "Sealed until " + fmtDateTime(x.unlock_at)
      : "Delivered, not opened yet";
    canDelete = !x.opened_at;
    main.onclick = () => showReader({ mode: "out", d: x, x }, false);
  } else {
    t.textContent = x.title || "Untitled draft";
    s1.textContent = x.body.trim().slice(0, 70) || "Empty";
    s2.textContent = "Edited " + fmtDateTime(x.updated_at);
    canDelete = true;
    main.onclick = () => openEditor({ id: x.id, title: x.title, body: x.body });
  }
  main.append(t, s1, s2); row.append(main);
  if (canDelete) {
    const del = mk("button", "ldel link", "Delete"); del.type = "button";
    del.setAttribute("aria-label", "Delete " + (x.title || "letter"));
    del.onclick = () => busy(del, () => deleteLetter(x, it.k === "draft"));
    row.append(del);
  }
  return row;
}

async function deleteLetter(x, isDraft) {
  const ok = await askConfirm(isDraft ? "Delete this draft?" : "Delete this letter?",
    isDraft ? "This draft will be removed." : "Your partner hasn’t opened it yet. Deleting removes it for both of you, and it can’t be undone.", "Delete");
  if (!ok) return;
  const paths = await attPaths(x.id);
  const { data, error } = await sb.from("letters").delete().eq("id", x.id).select("id");
  if (error) throw error;
  if (data.length) await attRemoveFiles(paths);
  if (!data.length) toast("That letter was already opened, so it can’t be deleted.", "bad"); else toast("Deleted");
  await loadLetters();
}

function renderHomeLetters() {
  const n = unreadCount();
  $("h-unread").textContent = n ? `${n} unread ${n === 1 ? "letter" : "letters"}` : "No unread letters";
  const latest = L.inbox.find(x => !x.locked);
  $("h-recent").textContent = latest ? `Latest: “${latest.title || "Untitled letter"}” from ${latest.sender_name}` : "";
  const nx = L.inbox.filter(x => x.locked).sort((a, b) => new Date(a.unlock_at) - new Date(b.unlock_at))[0];
  const box = $("h-next"); box.replaceChildren();
  if (nx) box.append(`Next sealed letter from ${nx.sender_name} opens in `, unlockSpan(nx.unlock_at));
}

// ---------- reader ----------
async function openReceived(x) {
  const { data, error } = await sb.rpc("open_letter", { p_id: x.id });
  if (error) { toast(niceError(error), "bad"); if (/still sealed/i.test(error.message)) loadLetters(); return; }
  x.opened_at = data.opened_at; x.title = data.title;
  showReader({ mode: "in", d: data, x }, data.first_open);
  updateBadge(); renderLetters(); renderHomeLetters();
}
function readerButtons() {
  const x = L.reading && L.reading.x; if (!x || L.reading.mode !== "in") return;
  $("rd-fav").textContent = x.is_favorite ? "Remove favorite" : "Favorite";
  $("rd-arch").textContent = x.is_archived ? "Move to inbox" : "Archive";
}
function showReader(o, animate) {
  clearTimeout(L.revealTimer);
  L.reading = o; L.sealedId = null;
  $("reader").hidden = false; setBodyLock(true); $("reader").scrollTop = 0;
  const d = o.d, paper = $("rd-paper"), env = $("rd-env");
  $("rd-sealed").hidden = true; $("rd-actions").hidden = o.mode !== "in";
  $("rd-meta").textContent = o.mode === "in" ? `From ${d.from_name} · ${fmtDate(d.sent_at)}` : `To ${partnerName()} · ${fmtDate(d.sent_at)}`;
  $("rd-title").textContent = d.title || "Untitled letter";
  setRich($("rd-body"), d.body);
  $("rd-foot").textContent = o.mode === "out"
    ? (d.opened_at ? "Opened " + fmtDateTime(d.opened_at) : d.unlock_at && new Date(d.unlock_at) > new Date() ? "Sealed until " + fmtDateTime(d.unlock_at) : "Not opened yet")
    : "";
  readerButtons();
  showAttachments(o);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  paper.classList.remove("rise");
  if (animate && !reduce) {
    paper.hidden = true; env.hidden = false; env.classList.remove("open");
    void env.offsetWidth; env.classList.add("open");
    L.revealTimer = setTimeout(() => { env.hidden = true; paper.hidden = false; paper.classList.add("rise"); }, 1500);
  } else { env.hidden = true; paper.hidden = false; }
}
function openSealed(x) {
  clearTimeout(L.revealTimer);
  L.reading = null; L.sealedId = x.id;
  $("reader").hidden = false; setBodyLock(true);
  $("rd-paper").hidden = true; $("rd-actions").hidden = true;
  $("rd-env").hidden = false; $("rd-env").classList.remove("open");
  $("rd-sealed").hidden = false;
  $("rd-sealed-text").textContent = `A sealed letter from ${x.sender_name}. It opens on ${fmtDateTime(x.unlock_at)}.`;
  $("rd-sealed-count").replaceChildren("Opens in ", unlockSpan(x.unlock_at));
}
function closeReader() {
  $$("#rd-att audio").forEach(a => a.pause());
  clearTimeout(L.revealTimer);
  $("reader").hidden = true; setBodyLock(false); L.reading = null; L.sealedId = null;
}
async function flag(which) {
  const x = L.reading.x;
  const fav = which === "fav" ? !x.is_favorite : x.is_favorite;
  const arch = which === "arch" ? !x.is_archived : x.is_archived;
  const { error } = await sb.rpc("set_letter_flags", { p_id: x.id, p_fav: fav, p_arch: arch });
  if (error) throw error;
  x.is_favorite = fav; x.is_archived = arch;
  readerButtons(); renderLetters(); updateBadge();
  toast(which === "fav" ? (fav ? "Added to favorites" : "Removed from favorites") : (arch ? "Archived" : "Moved to inbox"));
}

// ---------- editor + autosave ----------
const backupKey = () => "ow_backup_" + (state.profile ? state.profile.id : "");
function backupDraft() { store.set(backupKey(), JSON.stringify({ id: ed.id, title: $("ed-title").value, body: $("ed-body").value, at: Date.now() })); }
function clearBackup() { store.set(backupKey(), ""); }
function readBackup() {
  try { const b = JSON.parse(store.get(backupKey()) || ""); return b && (b.title || b.body) ? b : null; } catch (e) { return null; }
}
function checkBackup() { $("l-backup").hidden = !readBackup(); }
function setStatus(t) { $("ed-status").textContent = t; }
function updateCounts() {
  const b = $("ed-body").value, w = b.trim() ? b.trim().split(/\s+/).length : 0;
  $("ed-count").textContent = `${w} ${w === 1 ? "word" : "words"} · ${b.length.toLocaleString()} / ${MAX_BODY.toLocaleString()}`;
}
function openEditor(d) {
  d = d || {};
  ed.id = d.id || null; ed.version = 0; ed.dirty = false; ed.again = false;
  $("ed-title").value = d.title || ""; $("ed-body").value = d.body || "";
  setStatus(ed.id ? "Draft" : ""); updateCounts();
  $("review").hidden = true; $("editor").hidden = false; setBodyLock(true); $("editor").scrollTop = 0;
  if (!ed.id && matchMedia("(pointer:fine)").matches) $("ed-title").focus();
  attOpen();
}
function edInput() {
  ed.version++; ed.dirty = true; backupDraft(); setStatus("Not saved yet"); updateCounts();
  clearTimeout(ed.timer); ed.timer = setTimeout(saveDraft, 1500);
}
async function saveDraft(force) {
  clearTimeout(ed.timer);
  if (ed.saving) { ed.again = true; return; }
  const title = $("ed-title").value.slice(0, 120), body = $("ed-body").value, v = ed.version;
  if (!force && !ed.id && !title.trim() && !body.trim()) { ed.dirty = false; clearBackup(); setStatus(""); return; }
  ed.saving = true; setStatus("Saving…");
  try {
    if (ed.id) {
      const { data, error } = await sb.from("letters").update({ title, body }).eq("id", ed.id).select("id");
      if (error) throw error;
      if (!data.length) ed.id = null;   // the draft no longer exists: save it as a new one
    }
    if (!ed.id) {
      const { data, error } = await sb.from("letters").insert({ couple_id: state.profile.couple_id, title, body }).select("id").single();
      if (error) throw error;
      ed.id = data.id;
    }
    if (ed.version === v) { ed.dirty = false; clearBackup(); setStatus("Saved"); }
  } catch (e) { setStatus("Saved on this device. We’ll retry when you’re back online."); }
  finally { ed.saving = false; if (ed.again) { ed.again = false; saveDraft(); } }
}
async function flushDraft() {
  clearTimeout(ed.timer);
  while (ed.saving) await sleep(80);
  if (ed.dirty) await saveDraft();
  while (ed.saving) await sleep(80);
  return !ed.dirty;
}
async function closeEditor() {
  const ok = await flushDraft();
  if (!ok) toast("Saved on this device only. Open Letters to restore it later.");
  $("editor").hidden = true; setBodyLock(false); attReset();
  await loadLetters(); checkBackup();
}
function wrapSel(mark) {
  const t = $("ed-body"), s = t.selectionStart, e = t.selectionEnd, sel = t.value.slice(s, e) || "text";
  t.value = t.value.slice(0, s) + mark + sel + mark + t.value.slice(e);
  t.focus(); t.setSelectionRange(s + mark.length, s + mark.length + sel.length);
  edInput();
}
async function discardDraft() {
  const ok = await askConfirm("Discard this draft?", "The draft will be deleted and can’t be recovered.", "Discard");
  if (!ok) return;
  clearTimeout(ed.timer); ed.dirty = false;
  while (ed.saving) await sleep(80);
  if (ed.id) {
    const paths = await attPaths(ed.id);
    const { error } = await sb.from("letters").delete().eq("id", ed.id);
    if (error) throw error;
    await attRemoveFiles(paths);
  }
  ed.id = null; clearBackup(); $("editor").hidden = true; setBodyLock(false); attReset();
  toast("Draft discarded"); await loadLetters(); checkBackup();
}

// ---------- review + send ----------
const deliveryChoice = () => document.querySelector('input[name="dl"]:checked').value;
async function goReview() {
  if (!$("ed-body").value.trim()) { toast("Write something first.", "bad"); return; }
  const ok = await flushDraft();
  if (!ok || !ed.id) { toast("Can’t save right now. Check your connection and try again.", "bad"); return; }
  $("rv-to").textContent = partnerName();
  $("rv-title").textContent = $("ed-title").value.trim() || "Untitled letter";
  setRich($("rv-body"), $("ed-body").value);
  $("rv-att").textContent = attSummary();
  document.querySelector('input[name="dl"][value="now"]').checked = true;
  const when = $("rv-when"); when.hidden = true; when.min = localInput(new Date(Date.now() + 120000));
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(9, 0, 0, 0);
  when.value = localInput(tomorrow);
  $("rv-err").textContent = ""; $("review").hidden = false; $("review").scrollTop = 0;
}
async function sendLetter() {
  let unlock = null;
  if (deliveryChoice() === "later") {
    const v = $("rv-when").value;
    if (!v) throw new Error("Choose a date and time.");
    const d = new Date(v);
    if (!(d.getTime() > Date.now() + 60000)) throw new Error("Choose a time at least a minute from now.");
    unlock = d.toISOString();
  }
  const { error } = await sb.rpc("send_letter", { p_id: ed.id, p_unlock: unlock });
  if (error) throw error;
  const sealed = unlock ? `Sealed until ${fmtDateTime(unlock)}` : "Letter sent";
  ed.id = null; ed.dirty = false; clearBackup();
  $("review").hidden = true; $("editor").hidden = true; setBodyLock(false); attReset();
  L.folder = "sent"; showTab("letters"); toast(sealed);
  await loadLetters();
}

// ---------- backup banner, ticker, setup ----------
function restoreBackup() {
  const b = readBackup(); if (!b) { checkBackup(); return; }
  openEditor({ id: b.id, title: b.title, body: b.body }); edInput();
}
function tickCountdowns() {
  let expired = false;
  $$("[data-unlock]").forEach(n => {
    if (new Date(n.dataset.unlock) <= Date.now()) { n.textContent = "now"; expired = true; }
    else n.textContent = countdown(n.dataset.unlock);
  });
  if (expired && Date.now() - L.lastX > 5000) { L.lastX = Date.now(); loadLetters(true); }
}
async function lettersInit() { L.loaded = false; renderLetters(); await loadLetters(); checkBackup(); }
function lettersRefresh() { if (L.loaded) loadLetters(true); checkBackup(); }
function lettersTick() {
  if (!state.session || $("shell").hidden || !$("editor").hidden) return;
  if (++L.tickN % 4 === 0) loadLetters(true);
}
function lettersReset() {
  L.inbox = []; L.sent = []; L.drafts = []; L.loaded = false; L.reading = null; L.sealedId = null;
  ["editor", "review", "reader"].forEach(id => { $(id).hidden = true; }); setBodyLock(false);
  if ($("tb-badge")) $("tb-badge").hidden = true;
}

function setupLetters() {
  $$("#l-chips button").forEach(b => { b.onclick = () => { L.folder = b.dataset.f; renderLetters(); }; });
  $("l-search").oninput = renderLetters; $("l-sort").onchange = renderLetters;
  $("l-write").onclick = () => openEditor(); $("h-write").onclick = () => openEditor();
  $("h-inbox").onclick = () => { L.folder = "inbox"; showTab("letters"); renderLetters(); };
  $("l-restore").onclick = restoreBackup;
  $("l-discard").onclick = () => { clearBackup(); checkBackup(); toast("Discarded"); };

  $("ed-title").addEventListener("input", edInput); $("ed-body").addEventListener("input", edInput);
  $("ed-bold").onclick = () => wrapSel("**"); $("ed-italic").onclick = () => wrapSel("*");
  $("ed-back").onclick = () => busy($("ed-back"), closeEditor);
  $("ed-next").onclick = () => busy($("ed-next"), goReview);
  $("ed-delete").onclick = () => busy($("ed-delete"), discardDraft);

  $("rv-back").onclick = () => { $("review").hidden = true; };
  $$('input[name="dl"]').forEach(r => { r.onchange = () => { $("rv-when").hidden = deliveryChoice() !== "later"; }; });
  $("rv-send").onclick = () => busy($("rv-send"), sendLetter, $("rv-err"));

  $("rd-close").onclick = closeReader;
  $("rd-fav").onclick = () => busy($("rd-fav"), () => flag("fav"));
  $("rd-arch").onclick = () => busy($("rd-arch"), () => flag("arch"));

  addEventListener("online", () => { if (!$("editor").hidden && ed.dirty) saveDraft(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && !$("editor").hidden && ed.dirty) saveDraft(); });
  setInterval(tickCountdowns, 1000);
}
