// Trustcheck web app: vanilla JS, hash routing, no build step. Design rules: DESIGN.md.
const app = document.getElementById("app");
const state = { city: "", sort: "trust", q: "", tab: "find", showMap: false, pending: null, hotels: null };
let map;

// ---------- Helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n, d = 1) => (n == null || Number.isNaN(n) ? "–" : Number(n).toFixed(d));
const GRADE_COLOR = { A: "#12804a", B: "#0a66c2", C: "#b25a00", D: "#c3332b" };

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  bed: '<path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="1.6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.01"/>',
  bang: '<path d="M12 7v6M12 17v.01"/>',
  x: '<path d="M7 7l10 10M17 7L7 17"/>',
  map: '<path d="M9 4L3 6.5v13L9 17l6 3 6-2.5v-13L15 7z"/><path d="M9 4v13M15 7v13"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  upload: '<path d="M12 16V5M7.5 9.5L12 5l4.5 4.5M5 19h14"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6z"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 4.8a3.2 3.2 0 0 1 0 6.4M17.5 14.6c2.2.5 3.5 2.6 3.5 5.4"/>',
};
const icon = (name, cls = "") => `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

function scoreWord(s) {
  if (s >= 9) return "Superb";
  if (s >= 8.5) return "Excellent";
  if (s >= 8) return "Very good";
  if (s >= 7) return "Good";
  return "Fair";
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).detail || msg; } catch {}
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return res.json();
}

async function allHotels() {
  if (!state.hotels) state.hotels = (await api("/api/hotels")).hotels;
  return state.hotels;
}

function toast(msg) {
  const t = Object.assign(document.createElement("div"), { className: "toast", role: "status", textContent: msg });
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}

// Real OpenStreetMap thumbnail centred on a point: 2x2 tiles chosen so the point
// always has room to sit in the middle of the frame.
function thumb(lat, lng, zoom, cls = "", label = "", k = 2) {
  // k x k tiles; k=2 fits frames up to 512px wide, k=4 up to 768px.
  if (lat == null || lng == null) return `<div class="thumb ${cls}"></div>`;
  const n = 2 ** zoom;
  const fx = ((lng + 180) / 360) * n;
  const rad = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  const tx = Math.floor(fx), ty = Math.floor(fy), half = k / 2;
  const x0 = fx - tx < 0.5 ? tx - half : tx - half + 1, y0 = fy - ty < 0.5 ? ty - half : ty - half + 1;
  const px = (fx - x0) * 256, py = (fy - y0) * 256;
  const tiles = [];
  for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++)
    tiles.push(`<img src="https://tile.openstreetmap.org/${zoom}/${x0 + dx}/${y0 + dy}.png" alt="" loading="lazy" decoding="async">`);
  return `<div class="thumb ${cls}" role="img" aria-label="${esc(label || "Map of the location")}">
    <div class="tiles" style="grid-template-columns:repeat(${k},256px);width:${k * 256}px;height:${k * 256}px;left:calc(50% - ${px.toFixed(1)}px);top:calc(50% - ${py.toFixed(1)}px)">${tiles.join("")}</div>
    <svg class="pin" viewBox="0 0 26 34" aria-hidden="true"><path d="M13 33s11-10 11-19A11 11 0 0 0 2 14c0 9 11 19 11 19z"/></svg>
    <span class="credit">© OSM</span></div>`;
}

function setNav(name) {
  document.querySelectorAll("[data-nav]").forEach((a) => {
    a.classList.toggle("active", a.dataset.nav === name);
    if (a.dataset.nav === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
}

// ---------- Router ----------
let firstRoute = true;
async function route() {
  if (map) { map.remove(); map = null; }
  const hash = location.hash.slice(1) || "/";
  window.scrollTo(0, 0);
  try {
    const m = hash.match(/^\/hotel\/(\d+)/);
    if (m) { setNav("hotels"); await hotelPage(+m[1]); }
    else if (hash.startsWith("/check")) { setNav("check"); checkPage(); }
    else if (hash.startsWith("/model")) { setNav("model"); await modelPage(); }
    else { setNav("hotels"); await homePage(); }
  } catch (e) {
    app.innerHTML = `<div class="wrap"><div class="card error" style="margin:32px 0">Something went wrong: ${esc(e.message)}</div></div>`;
  }
  if (!firstRoute) app.focus({ preventScroll: true });
  firstRoute = false;
}
window.addEventListener("hashchange", route);

// ---------- Shared bits ----------
const gradeBadge = (g) => `<span class="grade" data-g="${esc(g?.letter)}"><i>${esc(g?.letter ?? "?")}</i>${esc(g?.label ?? "")}</span>`;

function ring(score, letter) {
  const r = 32, c = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 76 76" role="img" aria-label="Trust score ${score} out of 100">
    <circle class="track" cx="38" cy="38" r="${r}"/>
    <circle class="val" cx="38" cy="38" r="${r}" stroke="${GRADE_COLOR[letter]}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - score / 100)}"/>
    <text x="38" y="38">${score}</text></svg>`;
}

function signalsHTML(signals) {
  const ico = { ok: "check", warn: "bang", bad: "x" };
  return signals.map((s) => {
    const ev = s.evidence || [];
    const issues = (s.issues || []).map((i) => `<div class="issue"><span class="chip ${i.severe ? "bad" : "warn"}">${esc(i.issue)}</span>
      <span class="small muted"> ${i.count} mentions${i.per_100 != null ? ` · ${i.per_100} per 100 reviews (usual: ${i.baseline_per_100})` : ""}</span>
      ${i.evidence.map((q) => `<blockquote>${esc(q)}</blockquote>`).join("")}</div>`).join("");
    const extra = ev.length || issues ? `<details class="evidence"><summary>Show what guests said</summary>
      ${ev.map((q) => `<blockquote>${esc(q)}</blockquote>`).join("")}${issues}</details>` : "";
    return `<div class="signal">
      <span class="dot ${s.status}">${icon(ico[s.status])}<span class="sr-only">${s.status === "ok" ? "Passed" : s.status === "warn" ? "Warning" : "Problem"}</span></span>
      <div><h3>${esc(s.label)}</h3><p>${esc(s.detail)}</p>${extra}</div>
      <span class="penalty ${s.penalty > 0 ? "hit" : ""}">${s.penalty > 0 ? `−${fmt(s.penalty, 0)} pts` : "no penalty"}</span></div>`;
  }).join("");
}

function aspectsHTML(aspects, withFilter) {
  return aspects.map((a) => {
    const pct = Math.round(a.sentiment * 100);
    const total = a.praise + a.complaints;
    return `<div class="aspect">
      <div class="aspect-row"><span>${esc(a.label)}</span>
        <div class="bar" role="img" aria-label="${pct}% of mentions are positive">${total ? `<i style="width:${pct}%"></i>` : ""}</div>
        <span class="num">${fmt(a.stars)}★</span></div>
      <div class="meta">${a.praise} praise · ${a.complaints} complaints
        ${withFilter && a.complaints ? ` · <button type="button" data-aspect="${a.aspect}" data-kind="complaints">Read complaints</button>` : ""}</div>
    </div>`;
  }).join("");
}

function trendChart(trend, displayed) {
  if (trend.length < 2) return `<p class="muted small">Not enough dated reviews to show a trend.</p>`;
  const W = 520, H = 180, P = { l: 34, r: 24, t: 12, b: 26 };
  const vals = trend.map((t) => t.score).concat(displayed);
  const lo = Math.floor(Math.min(...vals) - 0.3), hi = Math.ceil(Math.max(...vals) + 0.2);
  const x = (i) => P.l + (i * (W - P.l - P.r)) / (trend.length - 1);
  const y = (v) => P.t + ((hi - v) * (H - P.t - P.b)) / (hi - lo);
  const ticks = []; for (let v = lo; v <= hi; v += hi - lo > 3 ? 1 : 0.5) ticks.push(v);
  const path = trend.map((t, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(t.score).toFixed(1)}`).join("");
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Average guest score per quarter, from ${trend[0].score} to ${trend.at(-1).score}">
    ${ticks.map((v) => `<line class="axis" x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}"/><text class="lbl" x="${P.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("")}
    <line class="ref" x1="${P.l}" x2="${W - P.r}" y1="${y(displayed)}" y2="${y(displayed)}"/>
    <path class="line" d="${path}"/>
    ${trend.map((t, i) => `<circle class="pt" cx="${x(i)}" cy="${y(t.score)}" r="4"><title>${t.period}: ${t.score} (${t.n} reviews)</title></circle>
      <text class="lbl" x="${x(i)}" y="${H - 6}" text-anchor="middle">${t.period.replace("20", "'")}</text>`).join("")}
  </svg><div class="legend"><span><i></i>Guest average each quarter</span><span><i class="dash"></i>Listed score ${fmt(displayed)}</span></div></div>`;
}

// ---------- Home ----------
async function homePage() {
  app.innerHTML = `<div class="wrap" style="padding:32px 16px"><div class="skeleton"></div></div>`;
  const hotels = await allHotels();
  const cities = [...new Set(hotels.map((h) => h.city))].sort();
  const reviews = hotels.reduce((s, h) => s + (h.n_reviews || 0), 0);
  const flagged = hotels.filter((h) => ["C", "D"].includes(h.grade?.letter)).sort((a, b) => a.trust_score - b.trust_score);
  const drift = hotels.filter((h) => h.displayed_score - h.recent_score > 0.3).length;

  app.innerHTML = `
    <section class="hero" aria-labelledby="hero-title">
      <div class="wrap">
        <div class="hero-copy">
          <h1 id="hero-title">Know the hotel before you book it</h1>
          <p>We read every review and compare the listed score with what recent guests really say, so a shiny 8.4 can't fool you.</p>
        </div>
        <div class="panel search">
          <div class="tabs" role="tablist" aria-label="Search options">
            <button class="tab" role="tab" id="tab-find" aria-controls="pane-find" data-tab="find">${icon("bed")}Find a hotel</button>
            <button class="tab" role="tab" id="tab-paste" aria-controls="pane-paste" data-tab="paste">${icon("chat")}Paste reviews</button>
          </div>
          <form class="tab-body" id="pane-find" role="tabpanel" aria-labelledby="tab-find">
            <div class="fields">
              <div class="field"><label for="f-city">City</label>
                <select id="f-city"><option value="">All 6 cities</option>${cities.map((c) => `<option>${esc(c)}</option>`).join("")}</select></div>
              <div class="field"><label for="f-q">Hotel name</label>
                <input id="f-q" type="search" placeholder="Any hotel" autocomplete="off" value="${esc(state.q)}"></div>
              <div class="field"><label for="f-sort">Sort by</label>
                <select id="f-sort"><option value="trust">Most trustworthy</option><option value="risk">Most red flags</option>
                  <option value="score">Highest listed score</option><option value="drop">Biggest score drop</option></select></div>
              <button class="btn btn-primary btn-lg" type="submit">${icon("search")}Search</button>
            </div>
          </form>
          <form class="tab-body" id="pane-paste" role="tabpanel" aria-labelledby="tab-paste" hidden>
            <div class="paste">
              <div class="field"><label for="p-reviews">Reviews from any site <span class="hint">· leave a blank line between reviews</span></label>
                <textarea id="p-reviews" required placeholder="Paste a few reviews from Booking, Airbnb, Google…"></textarea></div>
              <div class="side">
                <div class="field"><label for="p-score">Listed score</label><input id="p-score" type="number" min="0" max="10" step="0.1" placeholder="8.9"></div>
                <button class="btn btn-primary btn-lg" type="submit">${icon("search")}Check</button>
              </div>
            </div>
          </form>
          <div class="facts" aria-label="About the data">
            <span>${icon("bed", "sm")}<b>${hotels.length}</b> hotels in ${cities.length} cities</span>
            <span>${icon("chat", "sm")}<b>${reviews.toLocaleString()}</b> reviews read</span>
            <span>${icon("alert", "sm")}<b>${flagged.length}</b> graded C or D</span>
            <span>${icon("users", "sm")}<b>${drift}</b> listed above what recent guests give</span>
          </div>
        </div>
      </div>
    </section>

    <div class="wrap after-hero">
      ${flagged.length ? `<section class="section" aria-labelledby="flags-title">
        <div class="section-head"><div><h2 id="flags-title">Red flags right now</h2>
          <p>These listings look better than their recent reviews. Check before you book.</p></div></div>
        <div class="strip">${flagged.map(dealCard).join("")}</div>
      </section>` : ""}

      <section class="section" aria-labelledby="cities-title">
        <div class="section-head"><div><h2 id="cities-title">Browse by city</h2><p>Pick a city to see its hotels, from great to questionable.</p></div></div>
        <div class="cities">${cities.map((c) => cityTile(c, hotels.filter((h) => h.city === c))).join("")}</div>
      </section>

      <section class="section" id="results" aria-labelledby="results-title">
        <div class="section-head">
          <div><h2 id="results-title">All hotels</h2><p id="results-sub"></p></div>
          <button class="btn btn-secondary btn-sm" type="button" id="map-toggle" aria-pressed="${state.showMap}">${icon(state.showMap ? "list" : "map", "sm")}<span>${state.showMap ? "Hide map" : "Show map"}</span></button>
        </div>
        <div id="map" ${state.showMap ? "" : "hidden"}></div>
        <div class="results" id="results-list"></div>
      </section>
    </div>`;

  // Tabs (click + arrow keys)
  const tabs = [...app.querySelectorAll(".tab")];
  const selectTab = (name, focus) => {
    state.tab = name;
    tabs.forEach((t) => {
      const on = t.dataset.tab === name;
      t.setAttribute("aria-selected", on); t.tabIndex = on ? 0 : -1;
      app.querySelector(`#pane-${t.dataset.tab}`).hidden = !on;
      if (on && focus) t.focus();
    });
  };
  tabs.forEach((t, i) => {
    t.onclick = () => selectTab(t.dataset.tab);
    t.onkeydown = (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        selectTab(tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length].dataset.tab, true);
      }
    };
  });
  selectTab(state.tab);

  const fCity = app.querySelector("#f-city"), fSort = app.querySelector("#f-sort"), fQ = app.querySelector("#f-q");
  fCity.value = state.city; fSort.value = state.sort;
  const apply = () => { state.city = fCity.value; state.sort = fSort.value; state.q = fQ.value.trim(); renderResults(); };
  fCity.onchange = apply; fSort.onchange = apply;
  let t; fQ.oninput = () => { clearTimeout(t); t = setTimeout(apply, 200); };
  app.querySelector("#pane-find").onsubmit = (e) => { e.preventDefault(); apply(); document.getElementById("results").scrollIntoView({ behavior: "smooth" }); };

  app.querySelector("#pane-paste").onsubmit = (e) => {
    e.preventDefault();
    state.pending = { reviews: app.querySelector("#p-reviews").value, score: app.querySelector("#p-score").value };
    location.hash = "#/check";
  };

  app.querySelectorAll("[data-city]").forEach((b) => b.onclick = () => {
    state.city = state.city === b.dataset.city ? "" : b.dataset.city;
    fCity.value = state.city;
    renderResults();
    document.getElementById("results").scrollIntoView({ behavior: "smooth" });
  });

  app.querySelector("#map-toggle").onclick = (e) => {
    state.showMap = !state.showMap;
    const btn = e.currentTarget;
    btn.setAttribute("aria-pressed", state.showMap);
    btn.innerHTML = `${icon(state.showMap ? "list" : "map", "sm")}<span>${state.showMap ? "Hide map" : "Show map"}</span>`;
    app.querySelector("#map").hidden = !state.showMap;
    renderResults();
  };

  renderResults();
}

function filtered() {
  let list = state.hotels.slice();
  if (state.city) list = list.filter((h) => h.city === state.city);
  if (state.q) list = list.filter((h) => h.name.toLowerCase().includes(state.q.toLowerCase()));
  const by = {
    trust: (a, b) => b.trust_score - a.trust_score || b.displayed_score - a.displayed_score,
    risk: (a, b) => a.trust_score - b.trust_score,
    score: (a, b) => b.displayed_score - a.displayed_score,
    drop: (a, b) => (b.displayed_score - b.recent_score) - (a.displayed_score - a.recent_score),
  }[state.sort];
  return list.sort(by);
}

function renderResults() {
  const list = filtered();
  const title = state.city ? `Hotels in ${state.city}` : "All hotels";
  app.querySelector("#results-title").textContent = title;
  app.querySelector("#results-sub").textContent = `${list.length} ${list.length === 1 ? "hotel" : "hotels"}${state.q ? ` matching “${state.q}”` : ""}`;
  app.querySelectorAll("[data-city]").forEach((b) => b.setAttribute("aria-pressed", state.city === b.dataset.city));
  app.querySelector("#results-list").innerHTML = list.length ? list.map(resultRow).join("")
    : `<div class="card empty">No hotels match. Try another city or clear the name.</div>`;
  if (state.showMap) drawMap(list);
}

function dealCard(h) {
  const gap = h.displayed_score - h.recent_score;
  return `<a class="card deal" href="#/hotel/${h.id}">
    <span class="ribbon">Red flags</span>
    ${thumb(h.lat, h.lng, 15, "", `Map of ${h.name}`)}
    <div class="deal-body"><h3>${esc(h.name)}</h3><span class="small muted">${esc(h.city)}</span>
      <span class="small">Listed <b class="num">${fmt(h.displayed_score)}</b> · guests now <b class="num ${gap > 0.3 ? "fell" : ""}">${fmt(h.recent_score)}</b></span>
      <span>${gradeBadge(h.grade)}</span></div>
  </a>`;
}

function cityTile(city, hotels) {
  const pts = hotels.filter((h) => h.lat);
  const lat = pts.reduce((s, h) => s + h.lat, 0) / pts.length, lng = pts.reduce((s, h) => s + h.lng, 0) / pts.length;
  const avg = Math.round(hotels.reduce((s, h) => s + h.trust_score, 0) / hotels.length);
  return `<button class="city" type="button" data-city="${esc(city)}" aria-pressed="${state.city === city}">
    ${thumb(lat, lng, 12, "", `Map of ${city}`)}
    <span class="city-label"><b>${esc(city)}</b><span>${hotels.length} hotels · avg trust ${avg}</span></span>
  </button>`;
}

function resultRow(h) {
  const gap = h.recent_score - h.displayed_score;
  return `<a class="card row" href="#/hotel/${h.id}">
    ${thumb(h.lat, h.lng, 15, "", `Map of ${h.name}`)}
    <div class="row-main">
      <h3>${esc(h.name)}</h3>
      <span class="addr">${icon("pin", "sm")}${esc(h.address)}</span>
      <div class="chips">${h.warnings.length ? h.warnings.map((w) => `<span class="chip warn">${esc(w)}</span>`).join("")
        : `<span class="chip good">${icon("check", "sm")}No red flags</span>`}</div>
    </div>
    <div class="row-side">
      <div class="scorebox"><div><div class="word">${scoreWord(h.displayed_score)}</div><div class="sub">${h.total_reviews.toLocaleString()} reviews</div></div>
        <span class="score" aria-label="Listed score ${fmt(h.displayed_score)}">${fmt(h.displayed_score)}</span></div>
      <div class="side-line"><span>Recent guests</span><b class="${gap < -0.3 ? "down" : ""}">${fmt(h.recent_score)}</b></div>
      <div class="side-line"><span>Trust score</span><b>${h.trust_score}/100</b></div>
      <div class="side-badge">${gradeBadge(h.grade)}</div>
    </div>
  </a>`;
}

function drawMap(hotels) {
  const el = document.getElementById("map");
  if (!el || !window.L) return;
  if (map) { map.remove(); map = null; }
  const pts = hotels.filter((h) => h.lat && h.lng);
  map = L.map(el, { scrollWheelZoom: false });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 18,
  }).addTo(map);
  pts.forEach((h) => {
    const ic = L.divIcon({ className: "", html: `<div class="mpin" style="background:${GRADE_COLOR[h.grade.letter]}">${h.grade.letter}</div>`, iconSize: [30, 30] });
    L.marker([h.lat, h.lng], { icon: ic, title: h.name }).addTo(map)
      .bindPopup(`<b>${esc(h.name)}</b><br>Listed ${fmt(h.displayed_score)} · trust ${h.trust_score}<br><a href="#/hotel/${h.id}">See the report</a>`);
  });
  if (pts.length) map.fitBounds(pts.map((h) => [h.lat, h.lng]), { padding: [30, 30], maxZoom: 14 });
  else map.setView([48.5, 7], 4);
}

// ---------- Hotel report ----------
async function hotelPage(id) {
  app.innerHTML = `<div class="wrap" style="padding:32px 16px"><div class="skeleton"></div></div>`;
  renderHotel(await api(`/api/hotels/${id}`));
}

function renderHotel(h) {
  const a = h.analysis;
  const gap = a.displayed_score - a.recent_score;
  const maxType = Math.max(...a.traveler_types.map((t) => t.score), 10);
  const issues = a.signals.filter((s) => s.status !== "ok").length;
  app.innerHTML = `<div class="wrap">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Hotels</a><span aria-hidden="true">›</span>
      <a href="#/" data-crumb-city="${esc(h.city)}">${esc(h.city)}</a><span aria-hidden="true">›</span><span aria-current="page">${esc(h.name)}</span></nav>

    <div class="hotel-head">
      <div class="card hotel-title">
        <h1>${esc(h.name)}</h1>
        <span class="addr">${icon("pin", "sm")}${esc(h.address)}</span>
        <div class="chips">${a.signals.filter((s) => s.status !== "ok").map((s) => `<span class="chip ${s.status}">${esc(s.label)}</span>`).join("")
          || `<span class="chip good">${icon("check", "sm")}No red flags</span>`}</div>
        <div class="scorebox" style="justify-content:flex-start;text-align:left">
          <span class="score">${fmt(a.displayed_score)}</span>
          <div><div class="word">${scoreWord(a.displayed_score)} on Booking.com</div><div class="sub">${h.total_reviews.toLocaleString()} reviews · we read the latest ${a.n_reviews}</div></div>
        </div>
      </div>
      <div class="card verdict">
        <div class="top">${ring(a.trust_score, a.grade.letter)}
          <div><div class="small muted">Trust grade ${a.grade.letter}</div><div class="label">${esc(a.grade.label)}</div>
          <div class="small muted">${issues ? `${issues} ${issues === 1 ? "check needs" : "checks need"} attention` : "All checks passed"}</div></div></div>
        <a class="btn btn-secondary btn-sm" href="#signals">See why</a>
      </div>
    </div>

    <nav class="secnav" aria-label="Report sections">
      <a href="#overview">Overview</a><a href="#signals">Trust checks</a><a href="#ratings">Ratings</a><a href="#reviews">Reviews</a><a href="#photos">Photos</a>
    </nav>

    <section id="overview" aria-label="Overview">
      <div class="trio">
        <div class="card stat"><b>${fmt(a.displayed_score)}</b><span>Listed score</span></div>
        <div class="card stat"><b class="${gap > 0.3 ? "down" : gap < -0.3 ? "up" : ""}">${fmt(a.recent_score)}</b><span>Recent guests (${gap >= 0 ? "−" : "+"}${fmt(Math.abs(gap))})</span></div>
        <div class="card stat"><b>${fmt(a.text_score)}</b><span>What the reviews read like</span></div>
        ${thumb(h.lat, h.lng, 15, "", `Map of ${h.name}`, 4)}
      </div>
      <div class="card summary">${icon("spark")}<div>${esc(a.summary.text)}
        <span class="src">${a.summary.source === "template" ? "Summary generated from the checks below" : `Written by ${esc(a.summary.source)} from the checks below`}</span></div></div>
    </section>

    <div class="cols">
      <div>
        <section class="card box" id="signals"><h2>Trust checks</h2>
          <p class="sub">Each check is compared with the average across all hotels we track. The trust score starts at 100 and loses the points shown.</p>
          ${signalsHTML(a.signals)}</section>
        <section class="card box" id="reviews"><h2>Guest reviews</h2>
          <p class="sub">Filter by topic, or search for anything, like “breakfast”.</p>
          <div class="toolbar" style="margin-bottom:6px">
            <label class="sr-only" for="r-aspect">Topic</label>
            <select class="select" id="r-aspect"><option value="">Any topic</option>${a.aspects.map((x) => `<option value="${x.aspect}">${x.label}</option>`).join("")}</select>
            <label class="sr-only" for="r-kind">Type</label>
            <select class="select" id="r-kind"><option value="all">Praise and complaints</option><option value="praise">Praise only</option><option value="complaints">Complaints only</option></select>
            <label class="sr-only" for="r-q">Search reviews</label>
            <input class="input" id="r-q" type="search" placeholder="Search reviews" style="flex:1 1 180px">
          </div>
          <div id="review-list"><div class="skeleton"></div></div>
          <button class="btn btn-secondary btn-sm" id="more" type="button" hidden>Show more reviews</button>
        </section>
      </div>
      <div>
        <section class="card box" id="ratings"><h2>What guests rate</h2>
          <p class="sub">Bar: share of positive mentions. Stars: our model's estimate out of 5.</p>
          ${aspectsHTML(a.aspects, true)}</section>
        <section class="card box"><h2>Score over time</h2><p class="sub">Is it getting better or worse?</p>${trendChart(a.trend, a.displayed_score)}</section>
        <section class="card box"><h2>Who likes it most</h2><p class="sub">Average score by type of traveller.</p>
          ${a.traveler_types.map((t) => `<div class="hbar"><span>${esc(t.type)}</span><div class="track"><i style="width:${(t.score / maxType) * 100}%"></i></div><b>${fmt(t.score)}</b></div>`).join("") || `<p class="muted small">Not enough data.</p>`}</section>
        <section class="card box" id="photos"><h2>Photo check</h2>
          <p class="sub">Add the hotel's listing photos and some guest photos. We compare them and flag anything that doesn't match.</p>
          ${photoPanel(h)}</section>
      </div>
    </div>
  </div>`;

  app.querySelector("[data-crumb-city]").onclick = () => { state.city = h.city; };
  wireReviews(h.id);
  wirePhotos(h);
  app.querySelectorAll("[data-aspect]").forEach((b) => b.onclick = () => {
    app.querySelector("#r-aspect").value = b.dataset.aspect;
    app.querySelector("#r-kind").value = b.dataset.kind;
    app.querySelector("#r-aspect").dispatchEvent(new Event("change"));
    document.getElementById("reviews").scrollIntoView({ behavior: "smooth" });
  });
  // Section links scroll without changing the route.
  app.querySelectorAll('.secnav a, a[href="#signals"]').forEach((l) => l.onclick = (e) => {
    e.preventDefault();
    const target = document.querySelector(l.getAttribute("href"));
    target.scrollIntoView({ behavior: "smooth" });
    target.setAttribute("tabindex", "-1"); target.focus({ preventScroll: true });
  });
}

function wireReviews(id) {
  const list = app.querySelector("#review-list"), more = app.querySelector("#more");
  let offset = 0, timer;
  async function load(reset) {
    if (reset) { offset = 0; list.innerHTML = `<div class="skeleton"></div>`; }
    const p = new URLSearchParams({ limit: 10, offset, kind: app.querySelector("#r-kind").value });
    const asp = app.querySelector("#r-aspect").value, q = app.querySelector("#r-q").value.trim();
    if (asp) p.set("aspect", asp);
    if (q) p.set("q", q);
    const { total, reviews } = await api(`/api/hotels/${id}/reviews?${p}`);
    const html = reviews.map(reviewHTML).join("");
    if (reset) list.innerHTML = html || `<div class="empty">No reviews match.</div>`;
    else list.insertAdjacentHTML("beforeend", html);
    offset += reviews.length;
    more.hidden = offset >= total;
  }
  ["#r-aspect", "#r-kind"].forEach((s) => app.querySelector(s).onchange = () => load(true));
  app.querySelector("#r-q").oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 250); };
  more.onclick = () => load(false);
  load(true);
}

function reviewHTML(r) {
  const who = [r.nationality, r.traveler_type, r.nights ? `${r.nights} ${r.nights === 1 ? "night" : "nights"}` : null].filter(Boolean).join(" · ");
  const flags = [
    ...r.issues.map((i) => `<span class="chip bad">${esc(i)}</span>`),
    r.reviewer_count <= 1 ? `<span class="chip">First review</span>` : "",
    r.score >= 9 && r.pred.overall <= 3.2 ? `<span class="chip warn">Score doesn't match text</span>` : "",
  ].join("");
  return `<article class="review">
    <div class="head"><span class="score">${fmt(r.score)}</span><span>${esc(r.review_date)}</span><span>${esc(who)}</span>${flags}</div>
    ${r.positive ? `<p class="pos">${esc(r.positive)}</p>` : ""}
    ${r.negative ? `<p class="neg">${esc(r.negative)}</p>` : ""}
  </article>`;
}

// ---------- Photos ----------
function photoPanel(h) {
  const by = (role) => h.photos.filter((p) => p.role === role);
  const rep = h.analysis.photos;
  const tagFor = (role, i) => rep?.[`${role}_tags`]?.[i]?.[0]?.tag;
  const zone = (role, title, hint) => `<div>
    <label class="drop" data-role="${role}">${icon("upload")}<input type="file" accept="image/*" multiple>
      <b>${title}</b><span class="small">${hint}</span></label>
    <div class="photos">${by(role).map((p, i) => `<div class="photo"><img src="${p.url}" alt="${role} photo ${i + 1}" loading="lazy">
      <button type="button" data-del="${p.id}" aria-label="Remove ${role} photo ${i + 1}">${icon("x", "sm")}</button>
      ${tagFor(role, i) ? `<span class="cap">${esc(tagFor(role, i).replace(/^a /, ""))}</span>` : ""}</div>`).join("")}</div></div>`;
  let result = "";
  if (rep && rep.n_listing && rep.n_guest) {
    const s = h.analysis.signals.find((x) => x.key === "photo_mismatch");
    result = signalsHTML([{ ...s, label: rep.match_score != null ? `Photos match ${Math.round(rep.match_score * 100)}%` : "Basic photo check" }]);
  } else if (rep) {
    result = `<p class="small muted" style="margin-top:12px">Add both listing and guest photos to compare them.</p>`;
  }
  return `<div class="photo-grid">${zone("listing", "Listing photos", "What the hotel shows")}${zone("guest", "Guest photos", "What guests saw")}</div><div style="margin-top:8px">${result}</div>`;
}

function wirePhotos(h) {
  app.querySelectorAll(".drop").forEach((zone) => {
    const input = zone.querySelector("input");
    const send = async (files) => {
      if (!files.length) return;
      const fd = new FormData();
      fd.append("role", zone.dataset.role);
      [...files].forEach((f) => fd.append("files", f));
      zone.querySelector("b").textContent = "Checking photos…";
      try {
        await api(`/api/hotels/${h.id}/photos`, { method: "POST", body: fd });
        const y = window.scrollY;
        renderHotel(await api(`/api/hotels/${h.id}`));
        window.scrollTo(0, y);
        toast("Photos checked");
      } catch (e) { toast(e.message); zone.querySelector("b").textContent = "Try again"; }
    };
    input.onchange = () => send(input.files);
    zone.ondragover = (e) => { e.preventDefault(); zone.classList.add("over"); };
    zone.ondragleave = () => zone.classList.remove("over");
    zone.ondrop = (e) => { e.preventDefault(); zone.classList.remove("over"); send(e.dataTransfer.files); };
  });
  app.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    await api(`/api/photos/${b.dataset.del}`, { method: "DELETE" });
    const y = window.scrollY;
    renderHotel(await api(`/api/hotels/${h.id}`));
    window.scrollTo(0, y);
  });
}

// ---------- Check a listing ----------
const SAMPLE = `Photos made the room look huge, but it was tiny and the carpet was stained. Smelled of mould in the bathroom.

Great location, two minutes from the metro. Breakfast was fine but overpriced.

Staff were rude at check-in and the street noise kept us up all night. Not as advertised.

Clean room and comfortable bed, good value for the area.`;

function checkPage() {
  app.innerHTML = `
    <section class="page-hero"><div class="wrap"><h1>Check any listing</h1>
      <p>Paste reviews from any site: Airbnb, Booking, Google. Add the listed score and photos if you have them.</p></div></section>
    <div class="wrap check-grid">
      <form class="card form" id="check">
        <div class="field"><label for="rv">Reviews <span class="hint">· leave a blank line between reviews</span></label>
          <textarea id="rv" name="reviews" required rows="9" placeholder="Paste reviews here…"></textarea></div>
        <div class="form-row">
          <div class="field"><label for="ls">Listed score <span class="hint">· out of 10</span></label>
            <input id="ls" name="listed_score" type="number" min="0" max="10" step="0.1" placeholder="Optional"></div>
          <button type="button" class="btn btn-secondary" id="sample">Try sample reviews</button>
        </div>
        <div class="form-row">
          <div class="field"><span class="label" id="lp-l">Listing photos</span><input class="file" type="file" name="listing_photos" accept="image/*" multiple aria-labelledby="lp-l"></div>
          <div class="field"><span class="label" id="gp-l">Guest photos</span><input class="file" type="file" name="guest_photos" accept="image/*" multiple aria-labelledby="gp-l"></div>
        </div>
        <div><button class="btn btn-primary btn-lg" type="submit">${icon("search")}Check listing</button></div>
      </form>
      <div id="result" aria-live="polite"><div class="card empty">Your trust grade will show up here.</div></div>
    </div>`;
  const form = app.querySelector("#check");
  app.querySelector("#sample").onclick = () => { form.reviews.value = SAMPLE; form.listed_score.value = "9.1"; form.reviews.focus(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true; btn.lastChild.textContent = "Checking…";
    const fd = new FormData(form);
    if (!form.listed_score.value) fd.delete("listed_score");
    try {
      const r = await api("/api/analyze", { method: "POST", body: fd });
      app.querySelector("#result").innerHTML = `
        <div class="card verdict-inline">${ring(r.trust_score, r.grade.letter)}
          <div><div class="small muted">${r.n_reviews} reviews · they read like ${fmt(r.text_score)} out of 10</div>
          <div class="verdict label" style="padding:0;font-size:20px;font-weight:800">${esc(r.grade.label)}</div>${gradeBadge(r.grade)}</div></div>
        <section class="card box"><h2>Trust checks</h2>${signalsHTML(r.signals)}</section>
        <section class="card box"><h2>What guests rate</h2>${aspectsHTML(r.aspects, false)}</section>`;
    } catch (err) {
      app.querySelector("#result").innerHTML = `<div class="card error">${esc(err.message)}</div>`;
    } finally { btn.disabled = false; btn.lastChild.textContent = "Check listing"; }
  };
  if (state.pending) {
    form.reviews.value = state.pending.reviews;
    form.listed_score.value = state.pending.score;
    state.pending = null;
    form.requestSubmit();
  }
}

// ---------- How it works ----------
async function modelPage() {
  const [m, health] = await Promise.all([api("/api/model"), api("/api/health")]);
  const rows = Object.entries(m.targets).map(([k, v]) => {
    const gain = Math.round((1 - v.mae / v.baseline_mae) * 100);
    return `<tr><td>${k.replace("_", " ")}</td><td>${v.mae}</td><td class="muted">${v.baseline_mae}</td>
      <td class="up">−${gain}%</td><td>${Math.round(v.within_1_star * 100)}%</td><td>${v.spearman}</td></tr>`;
  }).join("");
  const terms = m.top_terms.overall;
  app.innerHTML = `
    <section class="page-hero"><div class="wrap"><h1>How Trustcheck works</h1>
      <p>Three steps, one score, and every point it loses comes with the reviews behind it.</p></div></section>
    <div class="wrap" style="padding-bottom:48px">
      <div class="steps">
        <div class="card step"><span class="n">1</span><h3>Read the reviews</h3><p>A text model trained on ${m.n_train.toLocaleString()} TripAdvisor reviews, each with real star ratings per topic, estimates how guests rate cleanliness, rooms, location, value and sleep.</p></div>
        <div class="card step"><span class="n">2</span><h3>Look for distortion</h3><p>Listed score against recent guests, 9+ scores with negative text, perfect scores from first-time accounts, and serious complaints showing up more than usual.</p></div>
        <div class="card step"><span class="n">3</span><h3>Check the photos</h3><p>${health.vision === "clip"
          ? "CLIP compares listing photos with guest photos and tags issues like mould or a construction view."
          : "Photos are compared on brightness, colour and sharpness. On this free server the CLIP model is switched off."}</p></div>
      </div>
      <section class="card box"><h2>How accurate is the text model?</h2>
        <p class="sub">${esc(m.name)}, tested on ${m.n_test.toLocaleString()} reviews it never saw. Baseline: always guess the average rating.</p>
        <div style="overflow-x:auto"><table><thead><tr><th>Topic</th><th>Avg error (stars)</th><th>Baseline</th><th>Error cut</th><th>Within 1★</th><th>Spearman</th></tr></thead><tbody>${rows}</tbody></table></div>
      </section>
      <section class="card box"><h2>What the model learned</h2><p class="sub">Phrases that push the overall rating up or down the most.</p>
        <h3>Pushes it up</h3><div class="terms">${terms.positive.map((t) => `<span class="chip good">${esc(t)}</span>`).join("")}</div>
        <h3>Pulls it down</h3><div class="terms">${terms.negative.map((t) => `<span class="chip bad">${esc(t)}</span>`).join("")}</div>
      </section>
    </div>`;
}

route();
