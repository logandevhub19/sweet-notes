// Onboarding + sign in / sign up / password reset / email verification

// ---------- Onboarding ----------
let obIndex = 0;
function obGo(i) {
  obIndex = i;
  $$("#onboarding .ob").forEach((a, n) => { a.hidden = n !== i; });
  $$("#onboarding .dots i").forEach((d, n) => d.classList.toggle("on", n === i));
  $("ob-next").textContent = i === 2 ? "Get started" : "Continue";
}
function finishOnboarding() { store.set("ow_onboarded", "1"); route(); }

// ---------- Auth screens ----------
const AUTH_PANELS = { signin: "f-signin", signup: "f-signup", forgot: "f-forgot", reset: "f-reset", verify: "p-verify" };
function authMode(mode) {
  Object.values(AUTH_PANELS).forEach(id => { $(id).hidden = true; });
  $(AUTH_PANELS[mode]).hidden = false;
  $$("#auth .err").forEach(e => { e.textContent = ""; });
  $("fo-msg").textContent = ""; $("ve-msg").textContent = "";
  if (mode === "verify") $("ve-email").textContent = state.pendingEmail || "your email";
  const first = $(AUTH_PANELS[mode]).querySelector("input");
  if (first && matchMedia("(pointer:fine)").matches) setTimeout(() => first.focus(), 50);
}

function onSubmit(formId, errId, fn) {
  const form = $(formId);
  form.addEventListener("submit", ev => {
    ev.preventDefault();
    busy(form.querySelector("button[type=submit]"), () => fn(form), $(errId));
  });
}

function setupAuth() {
  $("ob-next").onclick = () => (obIndex < 2 ? obGo(obIndex + 1) : finishOnboarding());
  $("ob-skip").onclick = finishOnboarding;
  $$("[data-go]").forEach(b => { b.onclick = () => authMode(b.dataset.go); });

  onSubmit("f-signin", "si-err", async () => {
    const email = $("si-email").value.trim(), password = $("si-pw").value;
    if (!email || !password) throw new Error("Enter your email and password.");
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      if (/not confirmed/i.test(error.message)) { state.pendingEmail = email; authMode("verify"); return; }
      throw error;
    }
    $("si-pw").value = "";
    await route();
  });

  onSubmit("f-signup", "su-err", async () => {
    const name = $("su-name").value.trim(), email = $("su-email").value.trim(), password = $("su-pw").value;
    if (!name) throw new Error("Add the name your partner will see.");
    if (name.length > 40) throw new Error("Keep your name under 40 characters.");
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Enter a valid email address.");
    if (password.length < 8) throw new Error("Use at least 8 characters for your password.");
    const { data, error } = await sb.auth.signUp({
      email, password, options: { data: { name }, emailRedirectTo: location.origin }
    });
    if (error) throw error;
    if (data.user && data.user.identities && data.user.identities.length === 0)
      throw new Error("An account with that email already exists. Try signing in.");
    $("su-pw").value = "";
    if (!data.session) { state.pendingEmail = email; authMode("verify"); return; }
    await route();
  });

  onSubmit("f-forgot", "fo-err", async () => {
    const email = $("fo-email").value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Enter the email you signed up with.");
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
    if (error) throw error;
    $("fo-msg").textContent = "If that email has an account, a reset link is on its way.";
  });

  onSubmit("f-reset", "re-err", async () => {
    const pw = $("re-pw").value, pw2 = $("re-pw2").value;
    if (pw.length < 8) throw new Error("Use at least 8 characters.");
    if (pw !== pw2) throw new Error("The two passwords don’t match.");
    const { error } = await sb.auth.updateUser({ password: pw });
    if (error) throw error;
    $("re-pw").value = $("re-pw2").value = "";
    state.recovering = false;
    toast("Password updated");
    await route();
  });

  $("ve-resend").onclick = () => busy($("ve-resend"), async () => {
    const { error } = await sb.auth.resend({ type: "signup", email: state.pendingEmail, options: { emailRedirectTo: location.origin } });
    if (error) throw error;
    $("ve-msg").textContent = "Sent again. Check your inbox and spam folder.";
  }, $("ve-msg"));
}
