// Distance: the line (Home + Distance tab), city picker, units

const D = { info: null, loaded: false, loading: false, cities: null, cityLoad: null, tickN: 0, chosen: null, painted: "" };
const MAX_MI = 12500;   // roughly the farthest two places on Earth can be
const unit = () => (state.profile && state.profile.distance_unit) || "mi";

const regionNames = (() => { try { return new Intl.DisplayNames(undefined, { type: "region" }); } catch (e) { return null; } })();
const ccCache = {};
function countryName(cc) {
  if (ccCache[cc]) return ccCache[cc];
  let n = cc; try { n = (regionNames && regionNames.of(cc)) || cc; } catch (e) {}
  return (ccCache[cc] = n);
}
const norm = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const cityLabel = c => `${c[0]}${c[1] ? ", " + c[1] : ""}, ${countryName(c[2])}`;

function distText(mi) {
  if (mi < 1) return "Together";
  const km = unit() === "km", v = km ? mi * 1.609344 : mi;
  return `${v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString()} ${km ? "km" : "miles"} apart`;
}
function applyLine(line, frac, dashed, together) {
  line.style.setProperty("--pct", String(frac));
  line.classList.toggle("dashed", dashed);
  line.classList.toggle("together", together);
}

function renderDistance() {
  const me = state.profile, pt = state.partner;
  if (!me || !pt) return;
  const info = D.info || {}, mi = info.miles;
  let big = "", sub = "", frac = 0.55, dashed = true, together = false;
  if (!D.loaded) sub = "Loading…";
  else if (mi != null) {
    dashed = false; together = mi < 1;
    frac = together ? 0 : Math.min(1, Math.sqrt(mi / MAX_MI));   // gentle curve: short trips still look short
    big = distText(mi);
    const ts = [info.my_updated, info.partner_updated].filter(Boolean).map(t => new Date(t).getTime());
    sub = "Last updated " + fmtDateTime(new Date(Math.max(...ts)).toISOString());
  } else if (info.my_city) { big = `Waiting for ${pt.name}`; sub = `${pt.name} hasn’t added their city yet.`; }
  else { big = "Add your city"; sub = "Choose your city to see how far apart you are."; }

  $("h-dist").textContent = big;
  ["h-dline", "d-line"].forEach(id => applyLine($(id), frac, dashed, together));
  $("d-big").textContent = big; $("d-sub").textContent = sub;
  $("d-me-name").textContent = me.name; $("d-pt-name").textContent = pt.name;
  $("d-me-city").textContent = info.my_city || "No city yet";
  $("d-pt-city").textContent = info.partner_city || "No city yet";
  $("d-mycity").textContent = info.my_city ? `Your city: ${info.my_city}` : "You haven’t chosen a city yet.";
  $("d-set").textContent = info.my_city ? "Change city" : "Choose your city";
  $("d-clear").hidden = !info.my_city;
  $$("[data-unit]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.unit === unit())));
  const key = [me.name, me.avatar_path, pt.name, pt.avatar_path].join("|");
  if (key !== D.painted) {   // repaint pictures only when something changed (no flicker)
    D.painted = key;
    paintAvatar($("d-me-av"), me.name, me.avatar_path); paintAvatar($("d-pt-av"), pt.name, pt.avatar_path);
  }
}

async function loadDistance(silent) {
  if (D.loading || !state.partner) return;
  D.loading = true;
  try {
    const { data, error } = await sb.rpc("couple_distance");
    if (error) throw error;
    D.info = data || {}; D.loaded = true; renderDistance();
  } catch (e) { if (!silent) toast(niceError(e), "bad"); }
  finally { D.loading = false; }
}
function distanceInit() { D.loaded = false; D.info = null; renderDistance(); loadDistance(); }
function distanceRefresh() { loadDistance(true); }
function distanceTick() { if (state.session && !$("shell").hidden && ++D.tickN % 6 === 0) loadDistance(true); }
function distanceReset() { D.info = null; D.loaded = false; D.painted = ""; $("citypick").hidden = true; }

async function setUnit(u) {
  if (u === unit()) return;
  const { error } = await sb.from("profiles").update({ distance_unit: u }).eq("id", state.profile.id);
  if (error) throw error;
  state.profile.distance_unit = u; renderDistance();
}

// ---------- city picker ----------
function ensureCities() {
  if (D.cities) return Promise.resolve();
  if (!D.cityLoad) {
    $("cy-msg").textContent = "Loading cities…";
    D.cityLoad = (async () => {
      const r = await fetch("cities.json");
      if (!r.ok) throw new Error("Couldn’t load the city list.");
      const rows = await r.json();
      rows.forEach(c => { c.n = norm(c[0]); c.h = norm(`${c[0]} ${c[1]} ${countryName(c[2])} ${c[2]}`); });
      D.cities = rows; $("cy-msg").textContent = "";
      if ($("cy-q").value.trim().length >= 2) renderCityResults();
    })().catch(e => { D.cityLoad = null; $("cy-msg").textContent = niceError(e) + " Close this and try again."; });
  }
  return D.cityLoad;
}
function openCityPicker() {
  D.chosen = null; $("cy-confirm").hidden = true; $("cy-search").hidden = false;
  $("cy-q").value = ""; $("cy-list").replaceChildren(); $("cy-msg").textContent = "";
  $("citypick").hidden = false; setBodyLock(true); $("citypick").scrollTop = 0;
  ensureCities();
  if (matchMedia("(pointer:fine)").matches) $("cy-q").focus();
}
function closeCityPicker() { $("citypick").hidden = true; setBodyLock(false); }

function searchCities(q) {
  const t = norm(q).split(/[\s,]+/).filter(Boolean);
  if (!t.length || !D.cities) return [];
  const out = [], seen = new Set();
  const take = c => { if (!seen.has(c) && out.length < 30) { seen.add(c); out.push(c); } };
  for (const c of D.cities) {   // the list is sorted biggest city first
    if (c.n.startsWith(t[0]) && t.slice(1).every(x => c.h.includes(x))) take(c);
    if (out.length >= 30) break;
  }
  if (out.length < 30) for (const c of D.cities) {
    if (t.every(x => c.h.includes(x))) take(c);
    if (out.length >= 30) break;
  }
  return out;
}
function renderCityResults() {
  const q = $("cy-q").value.trim(), list = $("cy-list");
  if (q.length < 2) { list.replaceChildren(); if (D.cities) $("cy-msg").textContent = "Type at least 2 letters."; return; }
  if (!D.cities) return;
  const res = searchCities(q);
  list.replaceChildren(...res.map(c => {
    const row = mk("div", "lrow"), b = mk("button", "lmain"); b.type = "button";
    b.append(mk("strong", "", c[0]), mk("small", "", cityLabel(c).slice(c[0].length + 2)));
    b.onclick = () => chooseCity(c);
    row.append(b); return row;
  }));
  $("cy-msg").textContent = res.length ? "" : "No match. Try a larger city nearby.";
}
function chooseCity(c) {
  D.chosen = c; $("cy-search").hidden = true; $("cy-confirm").hidden = false;
  $("cy-chosen").textContent = cityLabel(c); $("citypick").scrollTop = 0;
}
async function saveCity() {
  const c = D.chosen; if (!c) return;
  const { error } = await sb.rpc("set_my_city", { p_name: cityLabel(c), p_lat: c[3], p_lng: c[4] });
  if (error) throw error;
  closeCityPicker(); toast("City saved"); await loadDistance();
}
async function clearCity() {
  const ok = await askConfirm("Remove your city?", "Your partner won’t see your city or the distance until you add one again.", "Remove");
  if (!ok) return;
  const { error } = await sb.rpc("clear_my_city");
  if (error) throw error;
  toast("City removed"); await loadDistance();
}

function setupDistance() {
  $("d-set").onclick = openCityPicker;
  $("d-clear").onclick = () => busy($("d-clear"), clearCity);
  $("cy-close").onclick = closeCityPicker;
  let timer; $("cy-q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(renderCityResults, 120); });
  $("cy-save").onclick = () => busy($("cy-save"), saveCity);
  $("cy-other").onclick = () => { $("cy-confirm").hidden = true; $("cy-search").hidden = false; };
  $("h-to-dist").onclick = () => showTab("distance");
  $$("[data-unit]").forEach(b => { b.onclick = () => busy(b, () => setUnit(b.dataset.unit)); });
}
