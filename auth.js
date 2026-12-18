// Sign in + connect screens
let sb, partner = null, poll;
const SCREENS = ["auth", "connect", "write", "box"];
function show(which) {
  SCREENS.forEach(id => $(id).hidden = id !== which);
  $("bar").hidden = which === "auth";
  if (which !== "connect") clearInterval(poll);
}
const say = (id, t) => { $(id).textContent = t; };

async function route() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { partner = null; show("auth"); return; }
  const { data } = await sb.rpc("my_partner");
  partner = data && data[0] ? data[0] : null;
  if (!partner) {
    $("who").textContent = "Not connected yet";
    if ($("connect").hidden) { show("connect"); poll = setInterval(route, 4000); }
    return;
  }
  $("who").textContent = "Connected with " + partner.name + " 💞";
  $("to").value = partner.name || "";
  list();
  if ($("write").hidden && $("box").hidden) show("write");
}

function init() {
  if (typeof supabase === "undefined") { show("auth"); say("authmsg", "Couldn’t load Supabase. Check your internet and refresh."); return; }
  if (!window.CONFIG || CONFIG.SUPABASE_URL.includes("YOUR-PROJECT") || CONFIG.SUPABASE_KEY.includes("YOUR_KEY")) {
    show("auth"); say("authmsg", "Add your Supabase URL and publishable key in config.js first."); return;
  }
  sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY);

  $("signin").onclick = async () => {
    const email = $("em").value.trim(), password = $("pw").value;
    if (!email || !password) { say("authmsg", "Add your email and password."); return; }
    say("authmsg", "Signing in…");
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) { say("authmsg", error.message); return; }
    say("authmsg", ""); route();
  };

  $("signup").onclick = async () => {
    const email = $("em").value.trim(), password = $("pw").value, name = $("nm").value.trim();
    if (!email || !password || !name) { say("authmsg", "Add your email, a password and your name."); return; }
    if (password.length < 6) { say("authmsg", "Use at least 6 characters for the password."); return; }
    say("authmsg", "Creating your account…");
    const { data, error } = await sb.auth.signUp({ email, password });
    if (error) { say("authmsg", error.message); return; }
    if (!data.session) { say("authmsg", "Check your email to confirm, then sign in."); return; }
    await sb.from("profiles").update({ name }).eq("id", data.user.id);
    say("authmsg", ""); route();
  };

  $("out").onclick = async () => { await sb.auth.signOut(); $("codebox").hidden = true; route(); };

  $("mkcode").onclick = async () => {
    say("cmsg", "");
    const { data, error } = await sb.rpc("create_invite");
    if (error) { say("cmsg", error.message); return; }
    $("code").textContent = data; $("codebox").hidden = false;
  };

  $("copy").onclick = async () => {
    try { await navigator.clipboard.writeText($("code").textContent); say("cmsg", "Copied!"); }
    catch (e) { say("cmsg", "Couldn’t copy. Select the code and copy it yourself."); }
  };

  $("join").onclick = async () => {
    const c = $("incode").value.trim();
    if (!c) { say("cmsg", "Type your partner’s code first."); return; }
    const { error } = await sb.rpc("accept_invite", { c });
    if (error) { say("cmsg", "That code didn’t work. Check it or ask for a new one."); return; }
    say("cmsg", ""); route();
  };

  route();
}
init();
