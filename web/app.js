// Trustcheck web app: vanilla JS, hash routing, no build step.
const app = document.getElementById("app");
const state = { city: "", sort: "trust", q: "" };
let map;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n, d = 1) => (n == null ? "–" : Number(n).toFixed(d));
const STATUS_ICON = { ok: "✓", warn: "!", bad: "×" };
const GRADE_COLOR = { A: "#1f7a55", B: "#1f6f5c", C: "#a8650b", D: "#b3372b" };

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).detail || msg; } catch {}
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return res.json();
}

function toast(msg) {
  const t = Object.assign(document.createElement("div"), { className: "toast", textContent: msg });
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}

function setNav(name) {
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === name));
}

// ---------- Router ----------
async function route() {
  if (map) { map.remove(); map = null; }
  const hash = location.hash.slice(1) || "/";
  window.scrollTo(0, 0);
  try {
    const m = hash.match(/^\/hotel\/(\d+)/);
    if (m) { setNav("hotels"); return await hotelPage(+m[1]); }
    if (hash.startsWith("/check")) { setNav("check"); return checkPage(); }
    if (hash.startsWith("/model")) { setNav("model"); return await modelPage(); }
    setNav("hotels");
    await listPage();
  } catch (e) {
    app.innerHTML = `<div class="card error">Something went wrong: ${esc(e.message)}</div>`;
  }
}
window.addEventListener("hashchange", route);

// ---------- Shared bits ----------
const grade = (g) => `<span class="grade" data-g="${esc(g?.letter)}" title="${esc(g?.label)}">${esc(g?.letter ?? "?")}</span>`;

function ring(score, letter) {
  const r = 44, c = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 104 104" role="img" aria-label="Trust score ${score} out of 100">
    <circle class="track" cx="52" cy="52" r="${r}"/>
    <circle class="val" cx="52" cy="52" r="${r}" stroke="${GRADE_COLOR[letter]}"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - score / 100)}"/>
    <text x="52" y="52">${score}</text></svg>`;
}

function signalsHTML(signals) {
  return signals.map((s) => {
    const ev = [...(s.evidence || [])];
    const issues = (s.issues || []).map((i) => `<div class="issue"><span class="tag ${i.severe ? "bad" : ""}">${esc(i.issue)}</span>
      <span class="small muted">${i.count} mentions${i.per_100 != null ? ` · ${i.per_100}/100 reviews vs ${i.baseline_per_100} typical` : ""}</span>
      ${i.evidence.map((q) => `<blockquote>${esc(q)}</blockquote>`).join("")}</div>`).join("");
    const extra = ev.length || issues ? `<details class="evidence"><summary>Show evidence</summary>
      ${ev.map((q) => `<blockquote>${esc(q)}</blockquote>`).join("")}${issues}</details>` : "";
    return `<div class="signal">
      <span class="dot ${s.status}" aria-label="${s.status}">${STATUS_ICON[s.status]}</span>
      <div><h3>${esc(s.label)}</h3><p>${esc(s.detail)}</p>${extra}</div>
      <span class="penalty">${s.penalty > 0 ? `−${fmt(s.penalty, 0)} pts` : "no penalty"}</span></div>`;
  }).join("");
}

function aspectsHTML(aspects, withFilter) {
  return aspects.map((a) => {
    const pct = Math.round(a.sentiment * 100);
    const total = a.praise + a.complaints;
    return `<div class="aspect">
      <div class="aspect-row"><b>${esc(a.label)}</b>
        <div class="bar" title="${pct}% positive mentions">${total ? `<i style="width:${pct}%"></i>` : ""}</div>
        <span class="num">${fmt(a.stars)}★</span></div>
      <div class="meta">${a.praise} praise · ${a.complaints} complaints
        ${withFilter && total ? ` · <button data-aspect="${a.aspect}" data-kind="complaints">read complaints</button>` : ""}</div>
    </div>`;
  }).join("");
}

function trendChart(trend, displayed) {
  if (trend.length < 2) return `<p class="muted small">Not enough dated reviews for a trend.</p>`;
  const W = 520, H = 180, P = { l: 34, r: 24, t: 12, b: 26 };
  const vals = trend.map((t) => t.score).concat(displayed);
  const lo = Math.floor(Math.min(...vals) - 0.3), hi = Math.ceil(Math.max(...vals) + 0.2);
  const x = (i) => P.l + (i * (W - P.l - P.r)) / (trend.length - 1);
  const y = (v) => P.t + ((hi - v) * (H - P.t - P.b)) / (hi - lo);
  const ticks = []; for (let v = lo; v <= hi; v += hi - lo > 3 ? 1 : 0.5) ticks.push(v);
  const path = trend.map((t, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(t.score).toFixed(1)}`).join("");
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Average guest score per quarter">
    ${ticks.map((v) => `<line class="axis" x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}"/><text class="lbl" x="${P.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("")}
    <line class="ref" x1="${P.l}" x2="${W - P.r}" y1="${y(displayed)}" y2="${y(displayed)}"/>
    <path class="line" d="${path}"/>
    ${trend.map((t, i) => `<circle class="pt" cx="${x(i)}" cy="${y(t.score)}" r="4"><title>${t.period}: ${t.score} (${t.n} reviews)</title></circle>
      <text class="lbl" x="${x(i)}" y="${H - 6}" text-anchor="middle">${t.period.replace("20", "'")}</text>`).join("")}
  </svg><div class="legend"><span><i></i>Guest average per quarter</span><span><i class="dash"></i>Listed score ${fmt(displayed)}</span></div></div>`;
}

// ---------- Hotels list ----------
async function listPage() {
  app.innerHTML = `<div class="skeleton"></div>`;
  const params = new URLSearchParams({ sort: state.sort });
  if (state.city) params.set("city", state.city);
  if (state.q) params.set("q", state.q);
  const [{ hotels, cities }, all] = await Promise.all([
    api(`/api/hotels?${params}`),
    api(`/api/hotels`),
  ]);
  const everyone = all.hotels;
  const flagged = everyone.filter((h) => ["C", "D"].includes(h.grade?.letter)).length;
  const drift = everyone.filter((h) => h.displayed_score - h.recent_score > 0.3).length;

  app.innerHTML = `
    <section class="hero">
      <span class="eyebrow">Hotel listing trust</span>
      <h1>Can you trust that 8.4?</h1>
      <p>We read every review, compare the listed score with what recent guests actually say,
        look for fake-review patterns and check listing photos against guest photos.</p>
    </section>
    <div class="stats">
      <div class="stat"><b>${everyone.length}</b><span>hotels in 6 cities</span></div>
      <div class="stat"><b>${everyone.reduce((s, h) => s + (h.n_reviews || 0), 0).toLocaleString()}</b><span>reviews analysed</span></div>
      <div class="stat"><b class="down">${flagged}</b><span>graded C or D</span></div>
      <div class="stat"><b class="down">${drift}</b><span>listed above recent guests</span></div>
    </div>
    <div class="toolbar">
      <div class="chips" role="group" aria-label="City">
        ${["", ...cities].map((c) => `<button class="chip" data-city="${esc(c)}" aria-pressed="${state.city === c}">${c || "All cities"}</button>`).join("")}
      </div>
      <input class="input grow" type="search" placeholder="Search hotels" value="${esc(state.q)}" aria-label="Search hotels">
      <select class="input" aria-label="Sort">
        <option value="trust">Most trustworthy</option><option value="risk">Most red flags</option>
        <option value="score">Highest listed score</option><option value="name">Name</option>
      </select>
    </div>
    <div class="layout">
      <div class="grid">${hotels.length ? hotels.map(hotelCard).join("") : `<div class="card empty">No hotels match.</div>`}</div>
      <div id="map" aria-label="Map of hotels"></div>
    </div>`;

  app.querySelector("select").value = state.sort;
  app.querySelectorAll("[data-city]").forEach((b) => b.onclick = () => { state.city = b.dataset.city; listPage(); });
  app.querySelector("select").onchange = (e) => { state.sort = e.target.value; listPage(); };
  let t;
  app.querySelector("input[type=search]").oninput = (e) => {
    clearTimeout(t);
    t = setTimeout(() => { state.q = e.target.value; listPage().then(() => app.querySelector("input[type=search]").focus()); }, 250);
  };
  drawMap(hotels);
}

function hotelCard(h) {
  const diff = h.recent_score - h.displayed_score;
  return `<a class="card hotel-card" href="#/hotel/${h.id}">
    <div class="top"><div><h3>${esc(h.name)}</h3><span class="small muted">${esc(h.city)}</span></div>${grade(h.grade)}</div>
    <div class="scores">
      <span><b>${fmt(h.displayed_score)}</b>listed</span>
      <span><b class="${diff < -0.3 ? "down" : diff > 0.3 ? "up" : ""}">${fmt(h.recent_score)}</b>recent guests</span>
      <span><b>${h.trust_score}</b>trust</span>
    </div>
    <div class="tags">${h.warnings.length ? h.warnings.map((w) => `<span class="tag">${esc(w)}</span>`).join("") : `<span class="tag ok">No red flags</span>`}</div>
  </a>`;
}

function drawMap(hotels) {
  const el = document.getElementById("map");
  if (!el || !window.L) return;
  const pts = hotels.filter((h) => h.lat && h.lng);
  map = L.map(el, { scrollWheelZoom: false });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 18,
  }).addTo(map);
  pts.forEach((h) => {
    const icon = L.divIcon({ className: "", html: `<div class="pin" style="background:${GRADE_COLOR[h.grade.letter]}">${h.grade.letter}</div>`, iconSize: [28, 28] });
    L.marker([h.lat, h.lng], { icon }).addTo(map)
      .bindPopup(`<b>${esc(h.name)}</b><br>Trust ${h.trust_score} · listed ${fmt(h.displayed_score)}<br><a href="#/hotel/${h.id}">Open report →</a>`);
  });
  if (pts.length) map.fitBounds(pts.map((h) => [h.lat, h.lng]), { padding: [30, 30], maxZoom: 14 });
  else map.setView([48.5, 7], 4);
}

// ---------- Hotel detail ----------
async function hotelPage(id) {
  app.innerHTML = `<div class="skeleton"></div>`;
  const h = await api(`/api/hotels/${id}`);
  renderHotel(h);
}

function renderHotel(h) {
  const a = h.analysis;
  const gap = a.displayed_score - a.recent_score;
  const maxType = Math.max(...a.traveler_types.map((t) => t.score), 10);
  app.innerHTML = `
    <a class="back" href="#/">← All hotels</a>
    <div class="detail-head">
      <div><span class="eyebrow">${esc(h.city)}</span><h1>${esc(h.name)}</h1>
        <div class="addr">${esc(h.address)} · ${h.total_reviews.toLocaleString()} reviews on Booking.com (${a.n_reviews} analysed)</div></div>
      <div class="card verdict">${ring(a.trust_score, a.grade.letter)}
        <div><div class="small muted">Trust grade ${a.grade.letter}</div><div class="label">${esc(a.grade.label)}</div></div></div>
    </div>
    <div class="trio">
      <div class="stat"><b>${fmt(a.displayed_score)}</b><span>Listed score</span></div>
      <div class="stat"><b class="${gap > 0.3 ? "down" : gap < -0.3 ? "up" : ""}">${fmt(a.recent_score)}</b><span>Recent guests (${gap >= 0 ? "−" : "+"}${fmt(Math.abs(gap))})</span></div>
      <div class="stat"><b>${fmt(a.text_score)}</b><span>What the review text says (model)</span></div>
    </div>
    <div class="card summary">${esc(a.summary.text)}<span class="src">${a.summary.source === "template" ? "Generated from the signals below" : `Written by ${esc(a.summary.source)} from the signals below`}</span></div>
    <div class="cols">
      <div>
        <section class="card section"><h2>Trust signals</h2>
          <p class="sub">Each check is compared with the average across all hotels in the dataset. The trust score is 100 minus the penalties.</p>
          ${signalsHTML(a.signals)}</section>
        <section class="card section" id="reviews"><h2>Reviews</h2>
          <p class="sub">Filter by topic, or search the text.</p>
          <div class="toolbar">
            <select class="input" id="f-aspect" aria-label="Topic"><option value="">Any topic</option>${a.aspects.map((x) => `<option value="${x.aspect}">${x.label}</option>`).join("")}</select>
            <select class="input" id="f-kind" aria-label="Type"><option value="all">Praise & complaints</option><option value="praise">Praise</option><option value="complaints">Complaints</option></select>
            <input class="input grow" id="f-q" type="search" placeholder="Search reviews, e.g. breakfast" aria-label="Search reviews">
          </div>
          <div id="review-list"><div class="skeleton"></div></div>
          <button class="btn ghost" id="more" hidden>Load more</button>
        </section>
      </div>
      <div>
        <section class="card section"><h2>What guests rate</h2>
          <p class="sub">Bar = share of positive mentions. ★ = model-estimated rating (1–5).</p>
          ${aspectsHTML(a.aspects, true)}</section>
        <section class="card section"><h2>Score over time</h2><p class="sub">Is it getting better or worse?</p>${trendChart(a.trend, a.displayed_score)}</section>
        <section class="card section"><h2>Who likes it</h2><p class="sub">Average score by traveller type.</p>
          ${a.traveler_types.map((t) => `<div class="hbar"><span>${esc(t.type)}</span><div class="track"><i style="width:${(t.score / maxType) * 100}%"></i></div><b>${fmt(t.score)}</b></div>`).join("") || `<p class="muted small">Not enough data.</p>`}</section>
        <section class="card section" id="photos"><h2>Photo check</h2>
          <p class="sub">Upload the hotel's listing photos and guest photos. CLIP compares them and tags issues.</p>
          ${photoPanel(h)}</section>
      </div>
    </div>`;

  wireReviews(h.id);
  wirePhotos(h);
  app.querySelectorAll("[data-aspect]").forEach((b) => b.onclick = () => {
    app.querySelector("#f-aspect").value = b.dataset.aspect;
    app.querySelector("#f-kind").value = b.dataset.kind;
    app.querySelector("#f-aspect").dispatchEvent(new Event("change"));
    document.getElementById("reviews").scrollIntoView({ behavior: "smooth" });
  });
}

function wireReviews(id) {
  const list = app.querySelector("#review-list"), more = app.querySelector("#more");
  let offset = 0, timer;
  async function load(reset) {
    if (reset) { offset = 0; list.innerHTML = `<div class="skeleton"></div>`; }
    const p = new URLSearchParams({ limit: 10, offset, kind: app.querySelector("#f-kind").value });
    const asp = app.querySelector("#f-aspect").value, q = app.querySelector("#f-q").value.trim();
    if (asp) p.set("aspect", asp);
    if (q) p.set("q", q);
    const { total, reviews } = await api(`/api/hotels/${id}/reviews?${p}`);
    const html = reviews.map(reviewHTML).join("");
    if (reset) list.innerHTML = html || `<div class="empty">No reviews match.</div>`;
    else list.insertAdjacentHTML("beforeend", html);
    offset += reviews.length;
    more.hidden = offset >= total;
  }
  ["#f-aspect", "#f-kind"].forEach((s) => app.querySelector(s).onchange = () => load(true));
  app.querySelector("#f-q").oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 250); };
  more.onclick = () => load(false);
  load(true);
}

function reviewHTML(r) {
  const who = [r.nationality, r.traveler_type, r.nights ? `${r.nights} nights` : null].filter(Boolean).join(" · ");
  const flags = [
    ...r.issues.map((i) => `<span class="tag bad">${esc(i)}</span>`),
    r.reviewer_count <= 1 ? `<span class="tag neutral">first review</span>` : "",
    r.score >= 9 && r.pred.overall <= 3.2 ? `<span class="tag">score ≠ text</span>` : "",
  ].join("");
  return `<article class="review">
    <div class="head"><span class="score">${fmt(r.score)}</span><span>${esc(r.review_date)}</span><span>${esc(who)}</span><span class="tags">${flags}</span></div>
    ${r.positive ? `<p class="pos">${esc(r.positive)}</p>` : ""}
    ${r.negative ? `<p class="neg">${esc(r.negative)}</p>` : ""}
  </article>`;
}

// ---------- Photos ----------
function photoPanel(h) {
  const by = (role) => h.photos.filter((p) => p.role === role);
  const rep = h.analysis.photos;
  const tagsFor = (role, i) => rep?.[`${role}_tags`]?.[i]?.[0]?.tag;
  const zone = (role, title, hint) => `<div>
    <label class="drop" data-role="${role}"><input type="file" accept="image/*" multiple>
      <b>${title}</b><span class="small muted">${hint}</span></label>
    <div class="thumbs">${by(role).map((p, i) => `<div class="thumb"><img src="${p.url}" alt="${role} photo" loading="lazy">
      <button data-del="${p.id}" aria-label="Remove photo">×</button>${tagsFor(role, i) ? `<span class="cap">${esc(tagsFor(role, i).replace(/^a /, ""))}</span>` : ""}</div>`).join("")}</div></div>`;
  let result = "";
  if (rep && rep.n_listing && rep.n_guest) {
    const s = h.analysis.signals.find((x) => x.key === "photo_mismatch");
    result = `<div class="signal" style="margin-top:12px"><span class="dot ${s.status}">${STATUS_ICON[s.status]}</span>
      <div><h3>${rep.match_score != null ? `Match ${Math.round(rep.match_score * 100)}%` : "Basic check"}</h3><p>${esc(s.detail)}</p></div>
      <span class="penalty">${s.penalty > 0 ? `−${fmt(s.penalty, 0)} pts` : "no penalty"}</span></div>`;
  } else if (rep) {
    result = `<p class="small muted" style="margin-top:12px">Add both listing and guest photos to run the comparison.</p>`;
  }
  return `<div class="photo-grid">${zone("listing", "Listing photos", "What the hotel shows")}${zone("guest", "Guest photos", "What guests saw")}</div>${result}`;
}

function wirePhotos(h) {
  app.querySelectorAll(".drop").forEach((zone) => {
    const input = zone.querySelector("input");
    const send = async (files) => {
      if (!files.length) return;
      const fd = new FormData();
      fd.append("role", zone.dataset.role);
      [...files].forEach((f) => fd.append("files", f));
      zone.querySelector("b").textContent = "Analysing…";
      try {
        await api(`/api/hotels/${h.id}/photos`, { method: "POST", body: fd });
        const y = window.scrollY;
        renderHotel(await api(`/api/hotels/${h.id}`));
        window.scrollTo(0, y);
        toast("Photos analysed");
      } catch (e) { toast(e.message); zone.querySelector("b").textContent = "Try again"; }
    };
    input.onchange = () => send(input.files);
    zone.ondragover = (e) => { e.preventDefault(); zone.classList.add("over"); };
    zone.ondragleave = () => zone.classList.remove("over");
    zone.ondrop = (e) => { e.preventDefault(); zone.classList.remove("over"); send(e.dataTransfer.files); };
  });
  app.querySelectorAll("[data-del]").forEach((b) => b.onclick = async (e) => {
    e.preventDefault();
    await api(`/api/photos/${b.dataset.del}`, { method: "DELETE" });
    const y = window.scrollY;
    renderHotel(await api(`/api/hotels/${h.id}`));
    window.scrollTo(0, y);
  });
}

// ---------- Check any listing ----------
const SAMPLE = `Photos made the room look huge, but it was tiny and the carpet was stained. Smelled of mould in the bathroom.

Great location, two minutes from the metro. Breakfast was fine but overpriced.

Staff were rude at check-in and the street noise kept us up all night. Not as advertised.

Clean room and comfortable bed, good value for the area.`;

function checkPage() {
  app.innerHTML = `
    <section class="hero"><span class="eyebrow">Any listing</span><h1>Check a listing yourself</h1>
      <p>Paste reviews from any site (Airbnb, Booking, Google). Add the listed score and photos if you have them.</p></section>
    <div class="cols">
      <form class="card form" id="check">
        <div class="field"><label for="rv">Reviews <span class="hint">· separate reviews with a blank line</span></label>
          <textarea class="input" id="rv" name="reviews" required placeholder="Paste reviews here…"></textarea></div>
        <div class="row">
          <div class="field"><label for="ls">Listed score <span class="hint">· out of 10, optional</span></label>
            <input class="input" id="ls" name="listed_score" type="number" min="0" max="10" step="0.1" placeholder="8.9"></div>
          <button type="button" class="btn ghost" id="sample">Use sample reviews</button>
        </div>
        <div class="photo-grid">
          <div class="field"><label>Listing photos</label><input class="input" type="file" name="listing_photos" accept="image/*" multiple></div>
          <div class="field"><label>Guest photos</label><input class="input" type="file" name="guest_photos" accept="image/*" multiple></div>
        </div>
        <div><button class="btn" type="submit">Check listing</button></div>
      </form>
      <div id="result"><div class="card empty">Results appear here.</div></div>
    </div>`;
  const form = app.querySelector("#check");
  app.querySelector("#sample").onclick = () => { form.reviews.value = SAMPLE; form.listed_score.value = "9.1"; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true; btn.textContent = "Checking…";
    const fd = new FormData(form);
    if (!form.listed_score.value) fd.delete("listed_score");
    try {
      const r = await api("/api/analyze", { method: "POST", body: fd });
      app.querySelector("#result").innerHTML = `
        <div class="card verdict" style="margin-bottom:16px">${ring(r.trust_score, r.grade.letter)}
          <div><div class="small muted">Trust grade ${r.grade.letter} · ${r.n_reviews} reviews · text reads like ${fmt(r.text_score)}/10</div>
          <div class="label">${esc(r.grade.label)}</div></div></div>
        <section class="card section"><h2>Signals</h2>${signalsHTML(r.signals)}</section>
        <section class="card section"><h2>What guests rate</h2>${aspectsHTML(r.aspects, false)}</section>`;
    } catch (err) {
      app.querySelector("#result").innerHTML = `<div class="card error">${esc(err.message)}</div>`;
    } finally { btn.disabled = false; btn.textContent = "Check listing"; }
  };
}

// ---------- How it works ----------
async function modelPage() {
  const m = await api("/api/model");
  const health = await api("/api/health");
  const rows = Object.entries(m.targets).map(([k, v]) => {
    const gain = Math.round((1 - v.mae / v.baseline_mae) * 100);
    return `<tr><td>${k.replace("_", " ")}</td><td>${v.mae}</td><td class="muted">${v.baseline_mae}</td>
      <td class="up">−${gain}%</td><td>${Math.round(v.within_1_star * 100)}%</td><td>${v.spearman}</td></tr>`;
  }).join("");
  const terms = m.top_terms.overall;
  app.innerHTML = `
    <section class="hero"><span class="eyebrow">How it works</span><h1>Three models, one transparent score</h1>
      <p>Nothing is a black box: every penalty is listed with the evidence behind it.</p></section>
    <div class="steps">
      <div class="card"><div class="n">1</div><h3>Read the reviews</h3><p class="small muted">A text model trained on ${m.n_train.toLocaleString()} TripAdvisor reviews with true per-topic stars predicts how guests rate cleanliness, rooms, location, value and sleep.</p></div>
      <div class="card"><div class="n">2</div><h3>Look for distortion</h3><p class="small muted">Listed score vs recent guests, 9+ scores with negative text, perfect scores from first-time accounts, and serious complaints above the dataset baseline.</p></div>
      <div class="card"><div class="n">3</div><h3>Check the photos</h3><p class="small muted">CLIP (${health.vision === "clip" ? "running" : "off, so basic pixel checks are used"}) embeds listing and guest photos, measures how well they match, and tags issues like mould or construction.</p></div>
    </div>
    <section class="card section"><h2>Text model accuracy</h2>
      <p class="sub">${esc(m.name)}. Held-out test set of ${m.n_test.toLocaleString()} reviews. Baseline = always predict the average rating.</p>
      <div style="overflow-x:auto"><table><thead><tr><th>Target</th><th>MAE (stars)</th><th>Baseline MAE</th><th>Error cut</th><th>Within 1★</th><th>Spearman</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>
    <section class="card section"><h2>What the model learned</h2><p class="sub">Phrases that push the overall rating up or down most.</p>
      <h3>Up</h3><div class="terms">${terms.positive.map((t) => `<span class="tag ok">${esc(t)}</span>`).join("")}</div>
      <h3 style="margin-top:12px">Down</h3><div class="terms">${terms.negative.map((t) => `<span class="tag bad">${esc(t)}</span>`).join("")}</div>
    </section>`;
}

route();
