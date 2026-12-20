// Push notifications (Web Push): turn on/off for this device, send a test

const P = { sub: null };
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const onIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const vapidKey = () => (window.CONFIG && CONFIG.VAPID_PUBLIC_KEY && !/YOUR/.test(CONFIG.VAPID_PUBLIC_KEY)) ? CONFIG.VAPID_PUBLIC_KEY : "";

function keyBytes(b64) {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
async function swReady() { await navigator.serviceWorker.register("sw.js"); return navigator.serviceWorker.ready; }

async function saveSub(sub) {
  const j = sub.toJSON();
  const { error } = await sb.rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
  if (error) throw error;
  // remember this device's time zone so quiet hours work on the server
  try {
    await sb.from("notification_prefs").upsert({ user_id: state.profile.id, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
  } catch (e) { /* not critical */ }
}

function renderPush() {
  const st = $("pu-status"), btn = $("pu-btn"), test = $("pu-test"), help = $("pu-help");
  btn.hidden = test.hidden = true; help.textContent = "";
  if (!vapidKey()) { st.textContent = "Push isn’t set up for this app yet."; return; }
  if (onIOS() && !isStandalone()) {
    st.textContent = "Not available in the browser on iPhone.";
    help.textContent = "To get lock-screen notifications, add Sweet Notes to your Home Screen: tap the Share button, choose Add to Home Screen, then open it from your Home Screen and turn this on there.";
    return;
  }
  if (!pushSupported()) { st.textContent = "This browser doesn’t support push notifications."; return; }
  if (Notification.permission === "denied") {
    st.textContent = "Blocked for this device.";
    help.textContent = "Allow notifications for Sweet Notes in your device or browser settings, then come back here.";
    return;
  }
  btn.hidden = false;
  if (P.sub) { st.textContent = "On for this device."; btn.textContent = "Turn off on this device"; test.hidden = false; }
  else { st.textContent = "Off on this device."; btn.textContent = "Turn on push notifications"; }
}

async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied" ? "Notifications are blocked. Allow them in your settings, then try again." : "Permission wasn’t granted.");
  const reg = await swReady();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidKey()) });
  await saveSub(sub);
  P.sub = sub; renderPush(); toast("Push notifications are on");
}
async function disablePush() {
  const sub = P.sub; if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  await sb.rpc("remove_push_subscription", { p_endpoint: endpoint });
  P.sub = null; renderPush(); toast("Push notifications are off");
}

async function pushInit() {
  P.sub = null;
  if (vapidKey() && pushSupported() && Notification.permission === "granted") {
    try {
      const reg = await swReady();
      P.sub = await reg.pushManager.getSubscription();
      if (P.sub) await saveSub(P.sub);   // keep the server's copy fresh
    } catch (e) { /* show it as off */ }
  }
  renderPush();
}

function setupPush() {
  $("pu-btn").onclick = () => busy($("pu-btn"), () => (P.sub ? disablePush() : enablePush()), $("pu-err"));
  $("pu-test").onclick = () => busy($("pu-test"), async () => {
    const { error } = await sb.rpc("send_test_push"); if (error) throw error;
    toast("Test sent. It should arrive in a few seconds.");
  }, $("pu-err"));
}
