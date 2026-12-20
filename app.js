// App: routing, connect/invite flow, home, settings, boot

let currentTab = "home";

// ---------- Routing ----------
async function route() {
  if (state.recovering) { showScreen("auth"); authMode("reset"); return; }
  try { await loadMe(); }
  catch (e) {
    if (state.session) { $("er-msg").textContent = niceError(e); showScreen("error"); return; }
  }
  if (!state.session || !state.profile || !state.profile.couple_id) lettersReset(); distanceReset(); accountReset();
  if (!state.session) {
    if (!store.get("ow_onboarded")) { showScreen("onboarding"); obGo(0); }
    else { showScreen("auth"); authMode("signin"); }
    return;
  }
  if (!state.profile || !state.profile.couple_id) { showScreen("connect"); await connectInit(); return; }
  showScreen("shell");
  await shellInit();
}

// ---------- Connect ----------
function showConnectTab(tab) {
  $$("[data-ctab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.ctab === tab)));
  $("cp-invite").hidden = tab !== "invite";
  $("f-join").hidden = tab !== "join";
}
function hidePreview() { $("preview-card").hidden = true; $("connect-main").hidden = false; }

async function connectInit() {
  hidePreview(); showConnectTab("invite");
  $("j-err").textContent = "";
  await refreshInvite();
  const code = tmp.get("ow_invite");
  if (code) {
    tmp.del("ow_invite");
    showConnectTab("join"); $("j-code").value = code.toUpperCase();
    try { await openPreview(code); } catch (e) { $("j-err").textContent = niceError(e); }
  }
}
async function refreshInvite() {
  const { data, error } = await sb.rpc("my_invite");
  if (error) { toast(niceError(error), "bad"); return; }
  state.invite = data; renderInvite();
}
function inviteLink(code) { return location.origin + location.pathname + "?invite=" + encodeURIComponent(code); }
function renderInvite() {
  const inv = state.invite && new Date(state.invite.expires_at) > new Date() ? state.invite : null;
  $("inv-empty").hidden = !!inv; $("inv-active").hidden = !inv;
  if (inv) { $("inv-code").textContent = inv.code; $("inv-exp").textContent = "Expires in " + timeLeft(inv.expires_at); }
}
async function openPreview(code) {
  const { data, error } = await sb.rpc("preview_invite", { c: code });
  if (error) throw error;
  state.preview = { code, ...data };
  $("pv-title").textContent = `${data.from_name} wants to connect with you`;
  $("pv-sub").textContent = "If you accept, your two accounts will be linked and you can start sending letters. You can disconnect at any time. This invite expires in " + timeLeft(data.expires_at) + ".";
  $("connect-main").hidden = true; $("preview-card").hidden = false;
}

function setupConnect() {
  $$("[data-ctab]").forEach(b => { b.onclick = () => showConnectTab(b.dataset.ctab); });
  $("c-signout").onclick = signOut;

  const create = async () => {
    const { data, error } = await sb.rpc("create_invite");
    if (error) throw error;
    state.invite = data; renderInvite();
  };
  $("inv-create").onclick = () => busy($("inv-create"), create);
  $("inv-regen").onclick = () => busy($("inv-regen"), async () => { await create(); toast("New code created. The old one no longer works."); });
  $("inv-cancel").onclick = () => busy($("inv-cancel"), async () => {
    const { error } = await sb.rpc("cancel_invite");
    if (error) throw error;
    state.invite = null; renderInvite(); toast("Invitation cancelled");
  });
  $("inv-copy").onclick = () => busy($("inv-copy"), async () => {
    try { await navigator.clipboard.writeText(inviteLink(state.invite.code)); toast("Link copied"); }
    catch (e) { toast("Couldn’t copy. Share the code instead.", "bad"); }
  });
  if (navigator.share) {
    $("inv-share").hidden = false;
    $("inv-share").onclick = async () => {
      try { await navigator.share({ title: "Sweet Notes", text: "I’d like to connect with you on Sweet Notes.", url: inviteLink(state.invite.code) }); }
      catch (e) { /* cancelled */ }
    };
  }

  onSubmit("f-join", "j-err", async () => {
    const code = $("j-code").value.trim();
    if (!code) throw new Error("Type your partner’s code first.");
    await openPreview(code);
  });
  $("pv-back").onclick = hidePreview;
  $("pv-accept").onclick = () => busy($("pv-accept"), async () => {
    const { error } = await sb.rpc("accept_invite", { c: state.preview.code });
    if (error) throw error;
    toast("You’re connected");
    await route();
  });
  $("pv-decline").onclick = () => busy($("pv-decline"), async () => {
    const { error } = await sb.rpc("decline_invite", { c: state.preview.code });
    if (error) throw error;
    $("j-code").value = ""; hidePreview(); toast("Invitation declined");
  });
}

// ---------- Shell: Home + tabs ----------
function showTab(name) {
  currentTab = name; store.set("ow_tab", name);
  $$(".view").forEach(v => { v.hidden = v.id !== "v-" + name; });
  $$(".tabbar [data-tab]").forEach(b => {
    if (b.dataset.tab === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  window.scrollTo(0, 0);
  if (name === "letters" && typeof lettersRefresh === "function") lettersRefresh();
  if (name === "distance" && typeof distanceRefresh === "function") distanceRefresh();
}
async function shellInit() {
  renderHome(); renderSettings();
  showTab(store.get("ow_tab") || "home");
  lettersInit(); distanceInit(); accountInit(); pushInit();
}
function renderHome() {
  const me = state.profile, pt = state.partner;
  $("h-date").textContent = longDate();
  $("h-greet").textContent = `${greeting()}, ${me.name}`;
  $("h-me-name").textContent = me.name;
  $("h-pt-name").textContent = pt ? pt.name : "";
  const s = pt ? since(pt.connected_since) : "";
  $("h-since").textContent = !pt ? "" : s === "today" ? "You connected today" : "Connected for " + s;
  paintAvatar($("h-me-av"), me.name, me.avatar_path);
  if (pt) paintAvatar($("h-pt-av"), pt.name, pt.avatar_path);
  if (typeof renderDistance === "function") renderDistance();
}

// ---------- Settings ----------
function renderSettings() {
  const me = state.profile, pt = state.partner;
  $("st-name").value = me.name;
  $("st-email").textContent = state.session.user.email;
  $("st-photo-rm").hidden = !me.avatar_path;
  paintAvatar($("st-av"), me.name, me.avatar_path);
  if (pt) {
    $("st-pt-name").textContent = pt.name;
    $("st-pt-since").textContent = "Since " + new Date(pt.connected_since).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    $("dd-name").textContent = pt.name;
  }
  applyTheme();
}

function resizeImage(file, max) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => (b ? resolve(b) : reject(new Error("Couldn’t process that photo."))), "image/jpeg", 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn’t read that photo. Try a JPG or PNG.")); };
    img.src = url;
  });
}

async function signOut() {
  await sb.auth.signOut();
  state.session = state.profile = state.partner = null;
  $("st-newpw").value = "";
  await route();
}

function setupSettings() {
  $$(".tabbar [data-tab]").forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
  $$("[data-theme-pref]").forEach(b => { b.onclick = () => { store.set("ow_theme", b.dataset.themePref); applyTheme(); }; });
  $("st-out").onclick = signOut;
  $("er-out").onclick = signOut;
  $("er-retry").onclick = () => route();

  onSubmit("f-profile", "st-name-err", async () => {
    const name = $("st-name").value.trim();
    if (!name) throw new Error("Your name can’t be empty.");
    if (name.length > 40) throw new Error("Keep your name under 40 characters.");
    const { error } = await sb.from("profiles").update({ name }).eq("id", state.profile.id);
    if (error) throw error;
    state.profile.name = name; renderHome(); toast("Name saved");
  });

  $("st-photo-btn").onclick = () => $("st-photo").click();
  $("st-photo").onchange = () => {
    const f = $("st-photo").files[0]; $("st-photo").value = "";
    if (!f) return;
    busy($("st-photo-btn"), async () => {
      if (!f.type.startsWith("image/")) throw new Error("Choose an image file.");
      const blob = await resizeImage(f, 512);
      const path = `${state.profile.id}/avatar.jpg`;
      const up = await sb.storage.from("avatars").upload(path, blob, { upsert: true, contentType: "image/jpeg" });
      if (up.error) throw up.error;
      const { error } = await sb.from("profiles").update({ avatar_path: path }).eq("id", state.profile.id);
      if (error) throw error;
      avatarCache.delete(path); state.profile.avatar_path = path;
      renderSettings(); renderHome(); toast("Photo updated");
    });
  };
  $("st-photo-rm").onclick = () => busy($("st-photo-rm"), async () => {
    const path = state.profile.avatar_path;
    const { error } = await sb.from("profiles").update({ avatar_path: null }).eq("id", state.profile.id);
    if (error) throw error;
    if (path) { await sb.storage.from("avatars").remove([path]); avatarCache.delete(path); }
    state.profile.avatar_path = null; renderSettings(); renderHome(); toast("Photo removed");
  });

  onSubmit("f-email", "st-email-err", async () => {
    const email = $("st-newemail").value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Enter a valid email address.");
    const { error } = await sb.auth.updateUser({ email }, { emailRedirectTo: location.origin });
    if (error) throw error;
    $("st-newemail").value = "";
    toast("Check your inbox to confirm the new email");
  });
  onSubmit("f-pw", "st-pw-err", async () => {
    const pw = $("st-newpw").value;
    if (pw.length < 8) throw new Error("Use at least 8 characters.");
    const { error } = await sb.auth.updateUser({ password: pw });
    if (error) throw error;
    $("st-newpw").value = ""; toast("Password changed");
  });

  $("st-disc").onclick = () => $("dlg-disc").showModal();
  $("dd-cancel").onclick = () => $("dlg-disc").close();
  $("dd-confirm").onclick = () => busy($("dd-confirm"), async () => {
    const { error } = await sb.rpc("disconnect_partner");
    if (error) throw error;
    $("dlg-disc").close(); toast("You’ve disconnected");
    await route();
  });
}

// ---------- Boot ----------
function watch() {
  const tick = async () => {
    if (document.hidden || !state.session || state.recovering || !sb) return;
    try {
      const { data } = await sb.from("profiles").select("couple_id").eq("id", state.session.user.id).single();
      if (data && data.couple_id !== state.profile.couple_id) { await route(); return; }
      if (!$("connect").hidden) renderInvite();
      lettersTick(); distanceTick(); notifTick();
    } catch (e) { /* offline: try again next time */ }
  };
  setInterval(tick, 5000);
  document.addEventListener("visibilitychange", tick);
}

async function boot() {
  applyTheme();
  const syncOnline = () => { $("offline").hidden = navigator.onLine; };
  addEventListener("online", syncOnline); addEventListener("offline", syncOnline); syncOnline();
  setupAuth(); setupConnect(); setupSettings(); setupLetters(); setupDistance(); setupAttach(); setupAccount(); setupPush();

  const wait = new Promise(r => setTimeout(r, 1200));
  const err = initClient();
  if (err) { await wait; showScreen("auth"); authMode("signin"); $("si-err").textContent = err; return; }

  if (urlInfo.recovery) state.recovering = true;
  sb.auth.onAuthStateChange(event => {
    if (event === "PASSWORD_RECOVERY") { state.recovering = true; setTimeout(route, 0); }
    else if (event === "SIGNED_OUT") setTimeout(route, 0);
  });
  await wait;
  if (urlInfo.error) {
    history.replaceState(null, "", location.pathname);
    showScreen("auth"); authMode("forgot");
    $("fo-err").textContent = "That link expired or was already used. Request a new one below.";
    watch(); return;
  }
  await route();
  watch();
}
boot();
