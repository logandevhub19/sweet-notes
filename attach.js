// Attachments: voice note + photos in the editor, and showing them in the reader

const A = { items: [], rec: null, tick: null };
const MAX_VOICE = 8 * 1024 * 1024, MAX_PHOTOS = 4;
const WAVES = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/></svg>';
const STOPSQ = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="3" fill="currentColor" stroke="none"/></svg>';
const rid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const attErr = t => { $("att-err").textContent = t || ""; };
const isBlob = a => a.url && a.url.startsWith("blob:");

function attSummary() {
  const v = A.items.filter(a => a.kind === "voice").length, p = A.items.filter(a => a.kind === "photo").length;
  const parts = [];
  if (v) parts.push("1 voice note");
  if (p) parts.push(`${p} ${p === 1 ? "photo" : "photos"}`);
  return parts.length ? "Attached: " + parts.join(", ") : "";
}

// ---------- editor ----------
function attReset(keepUi) {
  if (A.rec && A.rec.state === "recording") A.rec.stop();
  clearInterval(A.tick);
  A.items.forEach(a => { if (isBlob(a)) URL.revokeObjectURL(a.url); });
  A.items = []; attErr("");
  if (!keepUi) attRender();
}
async function attOpen() {
  attReset(true);
  if (!ed.id) { attRender(); return; }
  const id = ed.id;
  const { data, error } = await sb.from("letter_attachments").select("id,kind,path,mime,size").eq("letter_id", id).order("created_at");
  if (error || ed.id !== id) { attRender(); return; }
  A.items = data || [];
  if (A.items.length) {
    const { data: urls } = await sb.storage.from("letters").createSignedUrls(A.items.map(a => a.path), 3600);
    (urls || []).forEach(u => { const it = A.items.find(a => a.path === u.path); if (it && u.signedUrl) it.url = u.signedUrl; });
  }
  attRender();
}
function attRender() {
  const v = A.items.find(a => a.kind === "voice"), photos = A.items.filter(a => a.kind === "photo");
  const recording = !!(A.rec && A.rec.state === "recording");
  $("vr-state").textContent = recording ? "Recording… tap to stop" : v ? "Voice note added" : "Add a voice note";
  if (!recording) $("vr-time").textContent = v ? "Tap to record a new one" : "Record as long as you like";
  $("vr-btn").classList.toggle("on", recording);
  $("vr-btn").innerHTML = recording ? STOPSQ : WAVES;
  const p = $("vr-player");
  p.hidden = !(v && v.url && !recording);
  if (v && v.url) { if (p.getAttribute("src") !== v.url) p.src = v.url; } else p.removeAttribute("src");
  $("vr-remove").hidden = !v || recording;
  $("ph-add").disabled = photos.length >= MAX_PHOTOS;
  $("ph-add").textContent = photos.length ? `Add photos (${photos.length}/${MAX_PHOTOS})` : "Add photos";
  $("ph-grid").replaceChildren(...photos.map(a => {
    const t = mk("div", "pth"), img = document.createElement("img");
    img.alt = "Attached photo"; if (a.url) img.src = a.url;
    const b = mk("button", "pdel", "×"); b.type = "button"; b.setAttribute("aria-label", "Remove photo");
    b.onclick = () => busy(b, () => attRemove(a), $("att-err"));
    t.append(img, b); return t;
  }));
}

async function ensureDraft() {
  for (let i = 0; i < 2 && !ed.id; i++) { await saveDraft(true); while (ed.saving) await sleep(80); }
  if (!ed.id) throw new Error("Can’t save right now. Check your connection and try again.");
  return ed.id;
}
async function attUpload(kind, blob, ext, ct) {
  const id = await ensureDraft();
  const path = `${state.profile.id}/${id}/${rid()}.${ext}`;
  const up = await sb.storage.from("letters").upload(path, blob, { contentType: ct, upsert: false });
  if (up.error) throw up.error;
  const { data, error } = await sb.rpc("add_attachment", { p_letter: id, p_kind: kind, p_path: path, p_size: blob.size, p_mime: ct });
  if (error) { await sb.storage.from("letters").remove([path]); throw error; }
  if (kind === "voice") {   // the new voice note replaced the old one
    A.items.filter(a => a.kind === "voice").forEach(a => { if (isBlob(a)) URL.revokeObjectURL(a.url); });
    A.items = A.items.filter(a => a.kind !== "voice");
    if (data && data.replaced) await sb.storage.from("letters").remove([data.replaced]);
  }
  A.items.push({ id: data.id, kind, path, mime: ct, size: blob.size, url: URL.createObjectURL(blob) });
}
async function attRemove(a) {
  if (!a) return;
  const { data, error } = await sb.rpc("remove_attachment", { p_id: a.id });
  if (error) throw error;
  await sb.storage.from("letters").remove([data || a.path]);
  if (isBlob(a)) URL.revokeObjectURL(a.url);
  A.items = A.items.filter(x => x !== a); attRender();
}

const pickMime = () => {
  if (!window.MediaRecorder) return "";
  return ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find(t => MediaRecorder.isTypeSupported(t)) || "";
};
const extFor = t => (t.includes("mp4") ? "m4a" : t.includes("ogg") ? "ogg" : "webm");

async function toggleRecord() {
  attErr("");
  if (A.rec && A.rec.state === "recording") { A.rec.stop(); return; }
  if (!window.MediaRecorder || !navigator.mediaDevices) throw new Error("This browser can’t record audio.");
  await ensureDraft();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { throw new Error("Microphone access is blocked. Allow it in your browser settings and try again."); }
  const mime = pickMime(), parts = [], t0 = Date.now(); let size = 0;
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
  A.rec = rec;
  rec.ondataavailable = e => {
    if (!e.data.size) return;
    parts.push(e.data); size += e.data.size;
    if (size > MAX_VOICE * 0.95 && rec.state === "recording") { rec.stop(); attErr("That’s the longest a voice note can be here, so it stopped."); }
  };
  rec.onstop = async () => {
    clearInterval(A.tick); stream.getTracks().forEach(t => t.stop()); A.rec = null;
    const type = (rec.mimeType || mime || "audio/webm").split(";")[0];
    const blob = new Blob(parts, { type });
    $("vr-btn").classList.remove("on"); $("vr-btn").disabled = true; $("vr-state").textContent = "Saving voice note…";
    try {
      if (!blob.size) throw new Error("Nothing was recorded. Try again.");
      await attUpload("voice", blob, extFor(type), type);
    } catch (e) { attErr(niceError(e)); }
    $("vr-btn").disabled = false; attRender();
  };
  rec.start(1000);
  A.tick = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    $("vr-time").textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }, 250);
  attRender();
}

async function addPhotos(files) {
  const room = MAX_PHOTOS - A.items.filter(a => a.kind === "photo").length;
  const list = files.slice(0, room);
  let msg = files.length > room ? `Only ${MAX_PHOTOS} photos fit in one letter, so I added the first ${room}.` : "";
  for (const f of list) {
    try {
      if (!f.type.startsWith("image/")) throw new Error("Choose an image file.");
      await attUpload("photo", await resizeImage(f, 1600), "jpg", "image/jpeg");
      attRender();
    } catch (e) { msg = niceError(e); }
  }
  attErr(msg);
}

// ---------- cleaning up files when a letter is deleted ----------
async function attPaths(letterId) {
  const { data } = await sb.from("letter_attachments").select("path").eq("letter_id", letterId);
  return (data || []).map(r => r.path);
}
async function attRemoveFiles(paths) {
  if (!paths.length) return;
  try { await sb.storage.from("letters").remove(paths); } catch (e) { /* best effort */ }
}

// ---------- reader ----------
async function showAttachments(o) {
  const box = $("rd-att"); box.replaceChildren();
  try {
    let list;
    if (o.mode === "in") list = o.d.attachments || [];
    else {
      const { data, error } = await sb.from("letter_attachments").select("id,kind,path,mime").eq("letter_id", o.x.id).order("created_at");
      if (error) throw error; list = data || [];
    }
    if (!list.length) return;
    const { data: urls, error } = await sb.storage.from("letters").createSignedUrls(list.map(a => a.path), 3600);
    if (error) throw error;
    if (L.reading !== o) return;   // the reader moved on
    const map = new Map(urls.map(u => [u.path, u.signedUrl]));
    list.filter(a => a.kind === "voice").forEach(a => {
      const url = map.get(a.path); if (!url) return;
      const audio = document.createElement("audio");
      audio.controls = true; audio.preload = "metadata"; audio.src = url;
      const fallback = mk("p", "sub", "This device can’t play that voice note. ");
      const link = mk("a", "", "Download it"); link.href = url; link.target = "_blank"; link.rel = "noopener";
      fallback.append(link); fallback.hidden = true;
      audio.onerror = () => { fallback.hidden = false; };
      box.append(audio, fallback);
    });
    list.filter(a => a.kind === "photo").forEach(a => {
      const url = map.get(a.path); if (!url) return;
      const img = document.createElement("img"); img.src = url; img.alt = "Photo attached to this letter"; img.loading = "lazy";
      box.append(img);
    });
  } catch (e) { box.append(mk("p", "sub", "Couldn’t load the attachments. " + niceError(e))); }
}

function setupAttach() {
  $("vr-btn").onclick = () => busy($("vr-btn"), toggleRecord, $("att-err"));
  $("vr-remove").onclick = () => busy($("vr-remove"), () => attRemove(A.items.find(a => a.kind === "voice")), $("att-err"));
  $("ph-add").onclick = () => $("ph-input").click();
  $("ph-input").onchange = () => {
    const f = [...$("ph-input").files]; $("ph-input").value = "";
    if (f.length) busy($("ph-add"), () => addPhotos(f));
  };
}
