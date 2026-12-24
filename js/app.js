/* 吉田町Webハザードマップ 地図アプリ本体 */
(function () {
  "use strict";
  const CFG = window.WHM_CONFIG;
  const I = window.WHM_I18N;
  const t = I.t;
  const { AREA, CATEGORIES, LEGENDS, legendOf, colorOf } = window.WHM_LAYERS;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const HAS_GKEY = !!(CFG.GOOGLE_MAPS_API_KEY && CFG.GOOGLE_MAPS_API_KEY.trim());

  /* ================================================================ 状態 */
  const state = {
    cat: "eq",
    active: {},            // カテゴリID → Set(レイヤーID)
    opacity: 0.3,          // 透過率
    mask: true,
    shelters: true,
    sheltersAll: false,
    notices: true,
    musen: true,
    ky: new Set(), // 防災拠点（2013年時点）で表示する種別。古いデータのため初期は表示しない
    fukushi: false, // 福祉避難所も初期は表示しない（防災拠点ツリーの4番目）
    boundary: true,
    basemap: "pale",
    elev: false,
  };
  CATEGORIES.forEach((c) => { state.active[c.id] = new Set(c.defaults); });
  const hashCat = location.hash.replace("#", "");
  if (CATEGORIES.some((c) => c.id === hashCat)) state.cat = hashCat;

  /* ================================================================ 地図 */
  const map = L.map("map", {
    zoomControl: false,
    preferCanvas: !window.WHM_ADMIN, // 管理者画面は図形編集のため SVG 描画
    minZoom: 11,
    maxZoom: 18,
    maxBounds: [[34.60, 138.05], [34.95, 138.45]],
    attributionControl: true,
  }).setView(CFG.center, CFG.zoom);
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: "topleft" }).addTo(map);
  L.control.scale({ imperial: false, position: "bottomright", maxWidth: 140 }).addTo(map);

  map.createPane("maskPane").style.zIndex = 420;
  map.getPane("maskPane").style.pointerEvents = "none";
  map.createPane("linePane").style.zIndex = 430;
  map.getPane("linePane").style.pointerEvents = "none";
  map.createPane("noticePane").style.zIndex = 440;
  const canvasHazard = L.canvas({ padding: 0.3 });
  const canvasLine = L.canvas({ pane: "linePane", padding: 0.3 });
  const canvasMask = L.canvas({ pane: "maskPane", padding: 0.3 });

  /* ---- 背景地図 ---- */
  const gsiAttr = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>';
  const BASEMAPS = {
    pale: { label: "bm_pale", thumb: "pale", make: () => L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png", { maxNativeZoom: 18, maxZoom: 18, attribution: gsiAttr }) },
    std: { label: "bm_std", thumb: "std", make: () => L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png", { maxNativeZoom: 18, maxZoom: 18, attribution: gsiAttr }) },
    photo: { label: "bm_photo", thumb: "photo", make: () => L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg", { maxNativeZoom: 18, maxZoom: 18, attribution: gsiAttr }) },
    gmap: { label: "bm_gmap", thumb: "gmap", google: "roadmap" },
    gsat: { label: "bm_gsat", thumb: "gsat", google: "hybrid" },
  };
  let baseLayer = null;
  let gmapsPromise = null;

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src; s.async = true; s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }
  /* Google Maps JavaScript API と GoogleMutant（Leaflet 上に Google 地図を表示する公式API利用のプラグイン）を読み込む */
  function loadGoogle() {
    if (!HAS_GKEY) return Promise.reject(new Error("no key"));
    if (gmapsPromise) return gmapsPromise;
    gmapsPromise = new Promise((resolve, reject) => {
      window.__whmGmapsReady = resolve;
      const p = new URLSearchParams({
        key: CFG.GOOGLE_MAPS_API_KEY.trim(), language: I18N[I.lang].gmapLang, region: "JP",
        loading: "async", callback: "__whmGmapsReady",
      });
      loadScript("https://maps.googleapis.com/maps/api/js?" + p.toString()).catch(reject);
    }).then(() => loadScript("https://unpkg.com/leaflet.gridlayer.googlemutant@0.14.1/dist/Leaflet.GoogleMutant.js"));
    return gmapsPromise;
  }

  async function setBasemap(id) {
    const def = BASEMAPS[id];
    if (!def) return;
    if (def.google && !HAS_GKEY) return;
    let layer;
    if (def.google) {
      try {
        await loadGoogle();
        layer = L.gridLayer.googleMutant({ type: def.google, maxZoom: 18 });
      } catch (e) {
        toast(t("searchError"));
        return;
      }
    } else {
      layer = def.make();
    }
    if (baseLayer) map.removeLayer(baseLayer);
    baseLayer = layer.addTo(map);
    baseLayer.bringToBack();
    state.basemap = id;
    renderBasemapUI();
  }

  function renderBasemapUI() {
    $("bmBtn").className = "map-btn bm-btn thumb-" + BASEMAPS[state.basemap].thumb;
    $("bmLabel").textContent = t(BASEMAPS[state.basemap].label);
    $("bmMenu").innerHTML = `<div class="bm-title">${esc(t("basemap"))}</div>` + Object.entries(BASEMAPS).map(([id, d]) => {
      const disabled = d.google && !HAS_GKEY;
      return `<button type="button" class="bm-item${id === state.basemap ? " on" : ""}" data-bm="${id}" ${disabled ? "disabled" : ""}>
        <span class="bm-thumb thumb-${d.thumb}"></span><span>${esc(t(d.label))}${disabled ? `<small>${esc(t("bm_needKey"))}</small>` : ""}</span></button>`;
    }).join("");
  }
  $("bmBtn").addEventListener("click", (e) => { e.stopPropagation(); $("bmMenu").hidden = !$("bmMenu").hidden; });
  $("bmMenu").addEventListener("click", (e) => {
    const b = e.target.closest("[data-bm]");
    if (b && !b.disabled) { setBasemap(b.dataset.bm); $("bmMenu").hidden = true; }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".map-btns")) $("bmMenu").hidden = true; });

  /* ================================================================ データ */
  const cache = {};
  function loadData(file) {
    if (!cache[file]) {
      cache[file] = fetch(`data/${file}.geojson`).then((r) => {
        if (!r.ok) throw new Error(file);
        return r.json();
      }).then((gj) => { gj.features.forEach((f) => { f.bbox = bboxOf(f.geometry); }); return gj; });
    }
    return cache[file];
  }
  function bboxOf(g) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const walk = (c) => {
      if (typeof c[0] === "number") { if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0]; if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1]; }
      else c.forEach(walk);
    };
    walk(g.coordinates);
    return [x0, y0, x1, y1];
  }
  function ringContains(ring, x, y) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function polyContains(poly, x, y) {
    if (!ringContains(poly[0], x, y)) return false;
    for (let k = 1; k < poly.length; k++) if (ringContains(poly[k], x, y)) return false;
    return true;
  }
  function featureContains(f, x, y) {
    const b = f.bbox;
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false;
    const g = f.geometry;
    if (g.type === "Polygon") return polyContains(g.coordinates, x, y);
    if (g.type === "MultiPolygon") return g.coordinates.some((p) => polyContains(p, x, y));
    return false;
  }

  /* ================================================================ 想定区域レイヤー */
  const areaLayers = {}; // レイヤーID → L.GeoJSON
  function fillOpacity() { return 1 - state.opacity; }

  function styleFor(id) {
    const def = AREA[id];
    return (f) => {
      const v = def.fixed ? def.fixed : f.properties[def.prop];
      const lg = colorOf(id, v);
      if (!lg || lg.color === "transparent") return { stroke: false, fill: false };
      if (def.legend === "dosha_y" || def.legend === "dosha_r") {
        return { color: lg.line, weight: 1.6, fillColor: lg.color, fillOpacity: fillOpacity() * 0.75 };
      }
      if (def.legend === "collapse" || def.legend === "tk_collapse") {
        return { color: lg.color, weight: 2, fillColor: lg.color, fillOpacity: fillOpacity() * 0.55 };
      }
      if (def.legend === "shindo" || def.legend === "liquefaction") {
        return { color: "#ffffff", weight: 0.4, opacity: 0.6, fillColor: lg.color, fillOpacity: fillOpacity() };
      }
      return { stroke: false, fillColor: lg.color, fillOpacity: fillOpacity() };
    };
  }

  async function ensureArea(id) {
    if (areaLayers[id]) return areaLayers[id];
    const def = AREA[id];
    const gj = await loadData(def.file);
    areaLayers[id] = L.geoJSON(gj, { style: styleFor(id), interactive: false, renderer: canvasHazard });
    return areaLayers[id];
  }

  // 想定区域に付ける線（津波 町作成版の第1波到達時間）。線の中央に「n分」を出す
  const lineLayers = {};
  async function ensureLines(file) {
    if (lineLayers[file]) return lineLayers[file];
    const gj = await loadData(file);
    lineLayers[file] = L.geoJSON(gj, { renderer: canvasLine, interactive: false,
      style: { color: "#0b3d91", weight: 2.4, opacity: 0.9, dashArray: "8 5" },
      onEachFeature: (f, l) => l.bindTooltip(esc(t("arrMin", { v: f.properties.min })), { permanent: true, direction: "center", className: "arr-label" }) });
    return lineLayers[file];
  }

  function activeAreaIds() {
    return [...state.active[state.cat]].filter((id) => !AREA[id].preparing);
  }

  let syncToken = 0;
  async function syncAreas() {
    const token = ++syncToken;
    const want = activeAreaIds();
    for (const [id, lyr] of Object.entries(areaLayers)) {
      if (!want.includes(id) && map.hasLayer(lyr)) map.removeLayer(lyr);
    }
    const wantLines = want.map((id) => AREA[id].lines).filter(Boolean);
    for (const [file, lyr] of Object.entries(lineLayers)) {
      if (!wantLines.includes(file) && map.hasLayer(lyr)) map.removeLayer(lyr);
    }
    if (want.length) document.body.classList.add("loading");
    try {
      // 土砂はイエロー→レッドの順に重ねる
      for (const id of want) {
        const lyr = await ensureArea(id);
        if (token !== syncToken) return;
        lyr.setStyle(styleFor(id));
        if (!map.hasLayer(lyr)) lyr.addTo(map);
      }
      if (areaLayers.dosha_r && map.hasLayer(areaLayers.dosha_r)) areaLayers.dosha_r.bringToFront();
      for (const file of wantLines) {
        const lyr = await ensureLines(file);
        if (token !== syncToken) return;
        if (!map.hasLayer(lyr)) lyr.addTo(map);
      }
    } catch (e) {
      console.error(e);
      toast("data load error");
    } finally {
      if (token === syncToken) document.body.classList.remove("loading");
    }
    renderLegend();
  }

  /* ================================================================ 行政界・町外マスク */
  let boundaryLayer = null, maskLayer = null;
  async function initBoundary() {
    const [bd, mk] = await Promise.all([loadData("boundary"), loadData("mask")]);
    maskLayer = L.geoJSON(mk, { renderer: canvasMask, interactive: false,
      style: { stroke: false, fillColor: "#ffffff", fillOpacity: CFG.maskOpacity } });
    boundaryLayer = L.geoJSON(bd, { renderer: canvasLine, interactive: false,
      style: (f) => f.properties.name === "吉田町"
        ? { color: "#333", weight: 3.2, opacity: 0.85, fill: false, dashArray: "10 4 2 4" }
        : { color: "#666", weight: 1.6, opacity: 0.7, fill: false, dashArray: "6 4" } });
    syncCommon();
  }

  /* ================================================================ 避難場所 */
  let shelterLayer = null, shelterData = null;
  const HZ_KEYS = ["eq", "tsunami", "flood", "dosha", "takashio", "naisui", "fire"];

  function currentShelterHz() {
    const cat = CATEGORIES.find((c) => c.id === state.cat);
    const ids = [...state.active[state.cat]];
    for (const id of ids) if (AREA[id].shelterHz) return AREA[id].shelterHz;
    return cat.shelterHz;
  }
  const ICON_SHELTER = '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/><path d="M6 10v9h12v-9" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12.5" r="1.7" fill="#fff"/><path d="M12 14.5v4M10 16.5h4" stroke="#fff" stroke-width="1.6"/></svg>';
  const ICON_MUSEN = '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="#fff"/><path d="M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const ICON_TOWER ='<svg viewBox="0 0 24 24"><path d="M7 21L10 6h4l3 15" fill="none" stroke="#fff" stroke-width="2"/><path d="M6 6h12M8.5 13h7M7.6 17h8.8" stroke="#fff" stroke-width="1.8"/><path d="M12 2v4" stroke="#fff" stroke-width="2"/></svg>';
  const isTower = (p) => /津波避難タワー|避難タワー/.test(p.name);

  function shelterIcon(p, usable) {
    const cls = ["sh-ico", isTower(p) ? "tower" : "", usable ? "" : "ng", p.town ? "" : "out"].join(" ");
    return L.divIcon({ className: "", html: `<div class="${cls}">${isTower(p) ? ICON_TOWER : ICON_SHELTER}</div>`, iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -12] });
  }

  function shelterPopup(f) {
    const p = f.properties;
    const [lng, lat] = f.geometry.coordinates;
    const hz = currentShelterHz();
    const grid = HZ_KEYS.map((k) => `<li class="${p.ok[k] ? "ok" : "ng"}${k === hz ? " cur" : ""}"><span class="mk">${p.ok[k] ? "○" : "×"}</span>${esc(t("hz_" + k))}</li>`).join("");
    const route = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
    return `<div class="pp pp-shelter">
      <div class="pp-title">${esc(p.name)}</div>
      <div class="pp-sub">${esc(isTower(p) ? t("towerIcon") : t("shelterIcon"))}${p.town ? "" : `<span class="tag-out">${esc(t("outsideTown"))}</span>`}</div>
      <dl>
        <dt>${esc(t("pp_address"))}</dt><dd>${esc(p.addr)}</dd>
        ${p.cap ? `<dt>${esc(t("pp_cap"))}</dt><dd>${esc(t("pp_persons", { n: p.cap.toLocaleString() }))}</dd>` : ""}
      </dl>
      <div class="pp-h">${esc(t("pp_suit"))}</div>
      <ul class="suit">${grid}</ul>
      <a class="route-btn" href="${route}" target="_blank" rel="noopener">${esc(t("pp_routeBtn"))}</a>
      <p class="pp-note">${esc(t("pp_routeNote"))}</p>
    </div>`;
  }

  async function syncShelters() {
    if (!shelterData) shelterData = await loadData("shelters");
    if (shelterLayer) map.removeLayer(shelterLayer);
    if (!state.shelters) { shelterLayer = null; return; }
    const hz = currentShelterHz();
    shelterLayer = L.layerGroup();
    shelterData.features.forEach((f) => {
      if (!f.properties.town) return; // 吉田町以外の市町の避難場所は表示しない
      const usable = !!f.properties.ok[hz];
      if (!usable && !state.sheltersAll) return;
      const [lng, lat] = f.geometry.coordinates;
      const mk = L.marker([lat, lng], { icon: shelterIcon(f.properties, usable), title: f.properties.name, zIndexOffset: usable ? 100 : 0 });
      mk.bindPopup(() => shelterPopup(f), { maxWidth: 300, autoPanPaddingTopLeft: [10, 120] });
      shelterLayer.addLayer(mk);
    });
    shelterLayer.addTo(map);
  }

  /* ================================================================ 一時情報（通行止め等） */
  /* 図形種別（管理者画面で登録する kind）。色・記号は住民向け・管理者向けで共通 */
  const NOTICE_KINDS = {
    closure: { color: "#D7000F", sym: "✕", dash: "10 6" },
    caution: { color: "#F39800", sym: "!", dash: "6 6" },
    flooding: { color: "#0068B7", sym: "≈", dash: null },
    landslide: { color: "#8B5A2B", sym: "▲", dash: null },
    other: { color: "#7B2CBF", sym: "i", dash: null },
  };
  const kindOf = (p) => NOTICE_KINDS[p && p.kind] ? p.kind : "other";
  function noticeStyle(p) {
    const k = NOTICE_KINDS[kindOf(p)];
    return { color: k.color, weight: 6, opacity: 0.9, dashArray: k.dash, fillColor: k.color, fillOpacity: 0.25, lineCap: "butt" };
  }
  function noticeIcon(p) {
    const k = NOTICE_KINDS[kindOf(p)];
    return L.divIcon({ className: "", html: `<div class="nt-ico" style="--c:${k.color}">${k.sym}</div>`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -12] });
  }
  const fmtDate = (s) => {
    if (!s) return "";
    const d = new Date(s);
    if (isNaN(d)) return "";
    return d.toLocaleString(I18N[I.lang].htmlLang, { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  };
  function noticePopupHtml(p) {
    const k = NOTICE_KINDS[kindOf(p)];
    const desc = p["desc_" + I.lang] || p.desc || "";
    const period = p.from || p.to ? `${fmtDate(p.from)} ～ ${fmtDate(p.to)}` : "";
    return `<div class="pp pp-notice">
      <div class="pp-title" style="color:${k.color}">${esc(t("nk_" + kindOf(p)))}</div>
      ${desc ? `<p class="nt-desc">${esc(desc).replace(/\n/g, "<br>")}</p>` : ""}
      <dl>${period ? `<dt>${esc(t("nt_period"))}</dt><dd>${esc(period)}</dd>` : ""}
      ${p.updated ? `<dt>${esc(t("nt_updated"))}</dt><dd>${esc(fmtDate(p.updated))}</dd>` : ""}</dl>
    </div>`;
  }
  /* 公開中か（public が false でなく、掲載期間内） */
  function isPublished(p, now = Date.now()) {
    if (!p || p.public === false) return false;
    if (p.from && Date.parse(p.from) > now) return false;
    if (p.to && Date.parse(p.to) < now) return false;
    return true;
  }

  let noticeLayer = null, noticeCount = 0, noticeKinds = new Set();
  async function initNotices() {
    try {
      const url = CFG.NOTICES_URL || "data/notices.geojson";
      const r = await fetch(url, { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      const gj = await r.json();
      gj.features = (gj.features || []).filter((f) => isPublished(f.properties));
      noticeLayer = L.geoJSON(gj, {
        pane: "noticePane",
        style: (f) => noticeStyle(f.properties),
        pointToLayer: (f, ll) => L.marker(ll, { icon: noticeIcon(f.properties), pane: "noticePane" }),
        onEachFeature: (f, l) => l.bindPopup(() => noticePopupHtml(f.properties), { maxWidth: 300 }),
      });
      setNoticeLayer(noticeLayer, gj.features.map((f) => kindOf(f.properties)));
    } catch (e) { setNoticeLayer(null, []); }
  }
  /* 一時情報レイヤーを差し替える（管理者画面からも呼ぶ） */
  function setNoticeLayer(layer, kinds) {
    if (noticeLayer && noticeLayer !== layer) map.removeLayer(noticeLayer);
    noticeLayer = layer;
    noticeCount = kinds.length;
    noticeKinds = new Set(kinds);
    syncCommon();
    renderTree();
    renderLegend();
  }

  /* ================================================================ 防災行政無線（屋外拡声子局） */
  // data/bousai_musen.geojson（tools/build_data.py が data/source/bousai_musen.csv から作成）
  let musenLayer = null, musenCount = 0;
  const MUSEN_LABEL_ZOOM = 15;
  async function initMusen() {
    try {
      const gj = await loadData("bousai_musen");
      musenCount = gj.features.length;
      const icon = L.divIcon({ className: "", html: `<div class="sh-ico musen">${ICON_MUSEN}</div>`, iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -12] });
      musenLayer = L.layerGroup(gj.features.map((f) => {
        const p = f.properties || {};
        const [lng, lat] = f.geometry.coordinates;
        return L.marker([lat, lng], { icon, title: p.name || "", zIndexOffset: -100 })
          .bindTooltip(esc([p.no, p.name].filter(Boolean).join(" ")), { permanent: true, direction: "right", className: "musen-label", offset: [10, 0], interactive: false })
          .bindPopup(() => `<div class="pp">
          <div class="pp-title">${esc(p.name || t("musen"))}</div>
          <div class="pp-sub">${esc(t("musen"))}</div>
          <dl>${p.no ? `<dt>${esc(t("pp_musenNo"))}</dt><dd>${esc(p.no)}</dd>` : ""}
          ${p.addr ? `<dt>${esc(t("pp_location"))}</dt><dd>${esc(p.addr)}</dd>` : ""}
          ${p.note ? `<dt>${esc(t("pp_note"))}</dt><dd>${esc(p.note)}</dd>` : ""}</dl></div>`, { maxWidth: 280 });
      }));
    } catch (e) { musenCount = 0; musenLayer = null; }
    // 番号・子局名のラベルは、ズームが小さいと重なって読めないので拡大時（ズーム15以上）だけ出す
    const syncMusenLabel = () => map.getContainer().classList.toggle("musen-label-off", map.getZoom() < MUSEN_LABEL_ZOOM);
    map.on("zoomend", syncMusenLabel); syncMusenLabel();
    syncCommon();
    renderTree();
    renderLegend();
  }

  /* ================================================================ 福祉避難所 */
  // data/fukushi_hinanjo.geojson（tools/build_data.py が data/source/fukushi_hinanjo.csv から作成）
  const ICON_FUKUSHI = '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" fill="#fff"/><path d="M12 9.5v6M9 12.5h6" stroke="#a0522d" stroke-width="1.9" stroke-linecap="round"/></svg>';
  let fukushiLayer = null, fukushiCount = 0;
  function fukushiPopup(f) {
    const p = f.properties;
    const [lng, lat] = f.geometry.coordinates;
    const route = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
    return `<div class="pp pp-fukushi">
      <div class="pp-title">${esc(p.name)}</div>
      <div class="pp-sub">${esc(t("fk_" + p.kind))}</div>
      <p class="pp-fk">${esc(t("fk_note"))}</p>
      <dl>
        <dt>${esc(t("pp_address"))}</dt><dd>${esc(p.addr)}</dd>
        ${p.tel ? `<dt>${esc(t("pp_tel"))}</dt><dd><a href="tel:${esc(p.tel)}">${esc(p.tel)}</a></dd>` : ""}
        ${p.cap ? `<dt>${esc(t("pp_cap"))}</dt><dd>${esc(t("pp_persons", { n: p.cap.toLocaleString() }))}</dd>` : ""}
        ${p.zone && p.zone.length ? `<dt>${esc(t("fk_zone"))}</dt><dd>${esc(p.zone.map((k) => t("hz_" + k)).join(" / "))}</dd>` : ""}
      </dl>
      <a class="route-btn" href="${route}" target="_blank" rel="noopener">${esc(t("pp_routeBtn"))}</a>
      <p class="pp-note">${esc(t("pp_routeNote"))}</p>
    </div>`;
  }
  async function initFukushi() {
    try {
      const gj = await loadData("fukushi_hinanjo");
      fukushiCount = gj.features.length;
      // 指定緊急避難場所と同じ位置の施設があるため、アイコンを右へずらして重ならないようにする
      const icon = L.divIcon({ className: "", html: `<div class="sh-ico fukushi">${ICON_FUKUSHI}</div>`, iconSize: [26, 26], iconAnchor: [-11, 13], popupAnchor: [24, -12] });
      fukushiLayer = L.layerGroup(gj.features.map((f) => {
        const [lng, lat] = f.geometry.coordinates;
        return L.marker([lat, lng], { icon, title: f.properties.name, zIndexOffset: 50 })
          .bindPopup(() => fukushiPopup(f), { maxWidth: 300, autoPanPaddingTopLeft: [10, 120] });
      }));
    } catch (e) { fukushiCount = 0; fukushiLayer = null; }
    syncCommon();
    renderTree();
    renderLegend();
  }

  /* ================================================================ 防災拠点（2013年時点） */
  // data/kyoten.geojson（tools/build_data.py が統合マスタ 93_防災拠点_2013 から作成）
  const KY_ICON = {
    tbldg: '<svg viewBox="0 0 24 24"><path d="M7 21V8h10v13zM12 2.5l4.5 4h-9z" fill="#fff"/><path d="M9.5 11h2v2h-2zM12.5 11h2v2h-2zM9.5 15h2v2h-2zM12.5 15h2v2h-2z" fill="#a0522d"/></svg>',
    heli: '<svg viewBox="0 0 24 24"><path d="M7 5h3v5.5h4V5h3v14h-3v-5.5h-4V19H7z" fill="#fff"/></svg>',
    kyugo: '<svg viewBox="0 0 24 24"><path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z" fill="#fff"/></svg>',
    ido: '<svg viewBox="0 0 24 24"><path d="M12 3s5 6 5 9.5a5 5 0 0 1-10 0C7 9 12 3 12 3z" fill="#fff"/><path d="M4 21h16" stroke="#fff" stroke-width="2.2"/></svg>',
    haisui: '<svg viewBox="0 0 24 24"><path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z" fill="#fff"/></svg>',
    chosui: '<svg viewBox="0 0 24 24"><rect x="5" y="6" width="14" height="13" rx="2" fill="#fff"/><path d="M8 12.5c1.3-1 2.7 1 4 0s2.7 1 4 0" fill="none" stroke="#a0522d" stroke-width="1.6"/></svg>',
    volunteer: '<svg viewBox="0 0 24 24"><circle cx="8" cy="7" r="2.6" fill="#fff"/><circle cx="16" cy="7" r="2.6" fill="#fff"/><path d="M3.5 19v-4.5A3.5 3.5 0 0 1 7 11h2a3.5 3.5 0 0 1 3 1.7A3.5 3.5 0 0 1 15 11h2a3.5 3.5 0 0 1 3.5 3.5V19z" fill="#fff"/></svg>',
    kinsho: '<svg viewBox="0 0 24 24"><path d="M12 2.5c1 3.5 5.5 5.5 5.5 10.5a5.5 5.5 0 0 1-11 0c0-2.5 1.3-4 2.6-5.2.2 1.8 1 2.8 2 3.2C10.5 8 11 5 12 2.5z" fill="#fff"/></svg>',
    jieitai: '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.6-4.6 4.1 1.4 6L12 16.2 6.5 19.3l1.4-6-4.6-4.1 6.1-.6z" fill="#fff"/></svg>',
    keisatsu: '<svg viewBox="0 0 24 24"><path d="M12 2.5l7.5 3v6c0 4.6-3.2 8.3-7.5 10-4.3-1.7-7.5-5.4-7.5-10v-6z" fill="#fff"/></svg>',
    gate: '<svg viewBox="0 0 24 24"><path d="M4 5h3v15H4zM17 5h3v15h-3zM7 7h10v3H7zM7 12h10v3H7z" fill="#fff"/></svg>',
    hinanjo: '<svg viewBox="0 0 24 24"><path d="M3 11.5l9-7.5 9 7.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/><path d="M6 10.5V20h12v-9.5" fill="none" stroke="#fff" stroke-width="2"/></svg>',
    fukushi: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" fill="#fff"/></svg>',
    tower: '<svg viewBox="0 0 24 24"><path d="M7 21L10 6h4l3 15" fill="none" stroke="#fff" stroke-width="2"/><path d="M6 6h12M8.5 13h7" stroke="#fff" stroke-width="1.8"/></svg>',
    shinyo: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M12 8v8M8 12h8" stroke="#fff" stroke-width="2"/></svg>',
    gesui: '<svg viewBox="0 0 24 24"><path d="M3 9c3-2 6 2 9 0s6 2 9 0M3 14c3-2 6 2 9 0s6 2 9 0M3 19c3-2 6 2 9 0s6 2 9 0" fill="none" stroke="#fff" stroke-width="2"/></svg>',
  };
  // ツリーの並び順（町の指定、2026/12/23）。元データのファイル1つが1レイヤー
  const KY_ORDER = ["tower", "tbldg", "hinanjo", "fukushi", "kyugo", "volunteer", "kinsho", "jieitai", "keisatsu",
                    "heli", "ido", "gate", "chosui", "haisui", "shinyo", "gesui"];
  // 同じ位置に別の施設がある種別（第3配水場の井戸水と配水池、衛生センターと浄化センター）は右にずらして重ならないようにする
  const KY_SHIFT = { haisui: true, gesui: true };
  const kyLayers = {}; // 種別 → L.LayerGroup
  // ツリーに出す種別（福祉避難所は別データ fukushi_hinanjo を4番目に差し込む）
  const kyTreeKinds = () => KY_ORDER.filter((k) => (k === "fukushi" ? fukushiCount > 0 : kyotenKinds.includes(k)));
  const kyAllOn = () => state.ky.size === kyotenKinds.length && (!fukushiCount || state.fukushi);
  let kyotenKinds = [];
  function kyotenPopup(f) {
    const p = f.properties;
    return `<div class="pp pp-kyoten">
      <div class="pp-title">${esc(p.name)}</div>
      <div class="pp-sub">${esc(t("ky_" + p.kind))}</div>
      <p class="pp-ky">${esc(t("ky_note"))}</p>
      <dl>${p.addr ? `<dt>${esc(t("pp_address"))}</dt><dd>${esc(p.addr)}</dd>` : ""}
      ${p.detail ? `<dt>${esc(t("pp_detail"))}</dt><dd>${p.detail.split("／").map(esc).join("<br>")}</dd>` : ""}</dl></div>`;
  }
  async function initKyoten() {
    try {
      const gj = await loadData("kyoten");
      kyotenKinds = KY_ORDER.filter((k) => gj.features.some((f) => f.properties.kind === k));
      for (const k of kyotenKinds) {
        const icon = L.divIcon({ className: "", html: `<div class="sh-ico kyoten">${KY_ICON[k] || ""}</div>`, iconSize: [22, 22],
          iconAnchor: KY_SHIFT[k] ? [-13, 11] : [11, 11], popupAnchor: KY_SHIFT[k] ? [24, -11] : [0, -11] });
        kyLayers[k] = L.layerGroup(gj.features.filter((f) => f.properties.kind === k).map((f) => {
          const [lng, lat] = f.geometry.coordinates;
          return L.marker([lat, lng], { icon, title: f.properties.name, zIndexOffset: -50 })
            .bindPopup(() => kyotenPopup(f), { maxWidth: 300, autoPanPaddingTopLeft: [10, 120] });
        }));
      }
    } catch (e) { kyotenKinds = []; }
    syncCommon();
    renderTree();
    renderLegend();
  }

  function syncCommon() {
    if (maskLayer) state.mask ? maskLayer.addTo(map) : map.removeLayer(maskLayer);
    if (boundaryLayer) state.boundary ? boundaryLayer.addTo(map) : map.removeLayer(boundaryLayer);
    if (noticeLayer) state.notices ? noticeLayer.addTo(map) : map.removeLayer(noticeLayer);
    if (fukushiLayer) state.fukushi ? fukushiLayer.addTo(map) : map.removeLayer(fukushiLayer);
    if (musenLayer) state.musen ? musenLayer.addTo(map) : map.removeLayer(musenLayer);
    for (const [k, lyr] of Object.entries(kyLayers)) state.ky.has(k) ? lyr.addTo(map) : map.removeLayer(lyr);
  }

  /* ================================================================ UI：カテゴリ */
  function renderCats() {
    $("cats").innerHTML = CATEGORIES.map((c) => `
      <label class="cat cat-${c.id}${c.id === state.cat ? " on" : ""}">
        <input type="radio" name="cat" value="${c.id}" ${c.id === state.cat ? "checked" : ""}>
        <span>${esc(t(c.label))}</span>
      </label>`).join("");
  }
  $("cats").addEventListener("change", (e) => {
    if (e.target.name !== "cat") return;
    setCategory(e.target.value);
  });
  function setCategory(id) {
    state.cat = id;
    history.replaceState(null, "", location.pathname + location.search + "#" + id);
    document.body.dataset.cat = id;
    renderCats();
    renderTree();
    map.closePopup();
    syncAreas();
    syncShelters();
  }

  /* ================================================================ UI：レイヤーツリー */
  function treeItem(id, mode) {
    const def = AREA[id];
    const checked = state.active[state.cat].has(id);
    const type = mode === "radio" ? "radio" : "checkbox";
    const sw = def.preparing ? "" : swatch(id);
    return `<li class="${def.preparing ? "disabled" : ""}">
      <label><input type="${type}" name="area" value="${id}" ${checked ? "checked" : ""} ${def.preparing ? "disabled" : ""}>
      ${sw}<span class="nm">${esc(t("L_" + id))}${def.preparing ? `<em class="prep">${esc(t("preparing"))}</em>` : ""}</span></label></li>`;
  }
  function swatch(id) {
    const lg = legendOf(id).filter((x) => x.color !== "transparent");
    if (!lg.length) return "";
    const stops = lg.map((x, i) => `${x.color} ${(i / lg.length) * 100}% ${((i + 1) / lg.length) * 100}%`).join(",");
    return `<span class="sw" style="background:linear-gradient(90deg,${stops})"></span>`;
  }

  function renderTree() {
    const cat = CATEGORIES.find((c) => c.id === state.cat);
    const hz = currentShelterHz();
    const noneItem = cat.mode === "radio" && cat.items.some((id) => !AREA[id].preparing)
      ? `<li><label><input type="radio" name="area" value="" ${state.active[state.cat].size ? "" : "checked"}><span class="sw sw-none"></span><span class="nm">${esc(t("none"))}</span></label></li>` : "";
    $("tree").innerHTML = `
      <details open class="grp"><summary>${esc(t("grp_area"))}</summary>
        <ul>${cat.items.map((id) => treeItem(id, cat.mode)).join("")}${noneItem}</ul>
        ${cat.note ? `<p class="tree-note">${esc(t(cat.note))}</p>` : ""}
      </details>
      <details open class="grp"><summary>${esc(t("grp_common"))}</summary>
        <ul>
          <li><label><input type="checkbox" data-common="shelters" ${state.shelters ? "checked" : ""}>
            <span class="ico-mini">${ICON_SHELTER}</span><span class="nm">${esc(t("shelters", { hz: t("hzWhen_" + hz) }))}</span></label>
            <ul class="sub"><li><label><input type="checkbox" data-common="sheltersAll" ${state.sheltersAll ? "checked" : ""} ${state.shelters ? "" : "disabled"}>
              <span class="ico-mini ng">${ICON_SHELTER}</span><span class="nm">${esc(t("sheltersAll"))}</span></label></li></ul></li>
          <li><label><input type="checkbox" data-common="notices" ${state.notices ? "checked" : ""}>
            <span class="sw sw-notice"></span><span class="nm">${esc(t("notices"))}</span></label>
            ${noticeCount ? "" : `<p class="tree-note">${esc(t("noticesNone"))}</p>`}</li>
          <li><label><input type="checkbox" data-common="musen" ${state.musen ? "checked" : ""}>
            <span class="ico-mini musen">${ICON_MUSEN}</span><span class="nm">${esc(t("musen"))}</span></label>
            ${musenCount ? "" : `<p class="tree-note">${esc(t("musenNone"))}</p>`}</li>
          ${kyotenKinds.length || fukushiCount ? `<li class="ky-grp"><label><input type="checkbox" data-kyall="1" ${kyAllOn() ? "checked" : ""}>
            <span class="nm">${esc(t("kyoten"))}</span></label>
            <ul class="sub">${kyTreeKinds().map((k) => k === "fukushi"
              // 福祉避難所は地域防災計画（令和8年2月）の5件を使う（2013年データの2件はこれに含まれる）
              ? `<li><label><input type="checkbox" data-common="fukushi" ${state.fukushi ? "checked" : ""}>
                <span class="ico-mini fukushi">${ICON_FUKUSHI}</span><span class="nm">${esc(t("fukushi"))}</span></label></li>`
              : `<li><label><input type="checkbox" data-ky="${k}" ${state.ky.has(k) ? "checked" : ""}>
                <span class="ico-mini kyoten">${KY_ICON[k]}</span><span class="nm">${esc(t("ky_" + k))}</span></label></li>`).join("")}</ul></li>` : ""}
          <li><label><input type="checkbox" data-common="boundary" ${state.boundary ? "checked" : ""}>
            <span class="sw sw-boundary"></span><span class="nm">${esc(t("boundary"))}</span></label></li>
          <li><label><input type="checkbox" data-common="mask" ${state.mask ? "checked" : ""}>
            <span class="sw sw-mask"></span><span class="nm">${esc(t("mask"))}</span></label></li>
        </ul>
      </details>
      <p class="tree-hint">${esc(t("clickHint"))}</p>`;
    // 防災拠点の親チェックは、一部だけ表示しているとき「－」にする
    const kyAll = $("tree").querySelector("[data-kyall]");
    if (kyAll) kyAll.indeterminate = !kyAllOn() && (state.ky.size > 0 || (state.fukushi && fukushiCount > 0));
  }

  $("tree").addEventListener("change", (e) => {
    const el = e.target;
    if (el.name === "area") {
      const cat = CATEGORIES.find((c) => c.id === state.cat);
      const set = state.active[state.cat];
      if (cat.mode === "radio") { set.clear(); if (el.value) set.add(el.value); }
      else el.checked ? set.add(el.value) : set.delete(el.value);
      map.closePopup();
      syncAreas();
      syncShelters();
      renderTree();
    } else if (el.dataset.ky || el.dataset.kyall) {
      if (el.dataset.kyall) { state.ky = new Set(el.checked ? kyotenKinds : []); if (fukushiCount) state.fukushi = el.checked; }
      else el.checked ? state.ky.add(el.dataset.ky) : state.ky.delete(el.dataset.ky);
      syncCommon(); renderTree(); renderLegend();
    } else if (el.dataset.common) {
      state[el.dataset.common] = el.checked;
      if (el.dataset.common === "shelters" || el.dataset.common === "sheltersAll") { syncShelters(); renderTree(); }
      else { syncCommon(); renderLegend(); if (el.dataset.common === "fukushi") renderTree(); } // 防災拠点の親チェックを更新
    }
  });

  /* ---- 透過率 ---- */
  $("opacity").addEventListener("input", (e) => {
    state.opacity = +e.target.value / 100;
    $("opacityVal").textContent = e.target.value + "%";
    for (const [id, lyr] of Object.entries(areaLayers)) lyr.setStyle(styleFor(id));
  });

  /* ================================================================ UI：凡例 */
  function legendRows(id) {
    return legendOf(id).map((x) => {
      const box = x.color === "transparent"
        ? `<span class="lg-box empty"></span>`
        : `<span class="lg-box${x.hatch ? " hatch" : ""}" style="--c:${x.color};${x.line ? `border-color:${x.line}` : ""}"></span>`;
      return `<li>${box}${esc(x.label)}</li>`;
    }).join("");
  }
  function renderLegend() {
    const ids = activeAreaIds();
    const srcs = new Set();
    let html = "";
    if (!ids.length) html += `<p class="lg-empty">${esc(t("legendEmpty"))}</p>`;
    ids.forEach((id) => {
      srcs.add(AREA[id].src);
      const ln = AREA[id].lines ? `<li><span class="lg-line arr"></span>${esc(t("arrLine"))}</li>` : "";
      html += `<div class="lg-sec"><div class="lg-h">${esc(t("L_" + id))}</div><ul>${legendRows(id)}${ln}</ul></div>`;
    });
    html += `<div class="lg-sec"><ul>
      <li><span class="sh-ico sm">${ICON_SHELTER}</span>${esc(t("shelterIcon"))}</li>
      <li><span class="sh-ico sm tower">${ICON_TOWER}</span>${esc(t("towerIcon"))}</li>
      ${state.sheltersAll ? `<li><span class="sh-ico sm ng">${ICON_SHELTER}</span>${esc(t("shelterNg"))}</li>` : ""}
      ${state.fukushi && fukushiCount ? `<li><span class="sh-ico sm fukushi">${ICON_FUKUSHI}</span>${esc(t("fukushi"))}</li>` : ""}
      ${state.musen && musenCount ? `<li><span class="sh-ico sm musen">${ICON_MUSEN}</span>${esc(t("musen"))}</li>` : ""}
      ${kyotenKinds.filter((k) => state.ky.has(k)).map((k) => `<li><span class="sh-ico sm kyoten">${KY_ICON[k]}</span>${esc(t("ky_" + k))}</li>`).join("")}
      <li><span class="lg-line town"></span>${esc(t("town"))}</li>
      <li><span class="lg-box" style="--c:#fff;border-color:#bbb"></span>${esc(t("outsideTown"))}</li>
    </ul></div>`;
    if (noticeKinds.size && state.notices) {
      html += `<div class="lg-sec"><div class="lg-h">${esc(t("notices"))}</div><ul>${Object.keys(NOTICE_KINDS).filter((k) => noticeKinds.has(k)).map((k) =>
        `<li><span class="nt-ico sm" style="--c:${NOTICE_KINDS[k].color}">${NOTICE_KINDS[k].sym}</span>${esc(t("nk_" + k))}</li>`).join("")}</ul></div>`;
    }
    srcs.add("SRC_od");
    if (state.fukushi && fukushiCount) srcs.add("SRC_fukushi");
    if (state.ky.size) srcs.add("SRC_kyoten");
    html += `<div class="lg-src">${esc(t("source"))}：${[...srcs].map((s) => esc(t(s))).join(" ／ ")}</div>`;
    $("legendBody").innerHTML = html;
  }
  $("legendBtn").addEventListener("click", () => { $("legend").hidden = !$("legend").hidden; $("legendBtn").classList.toggle("on", !$("legend").hidden); });
  $("legendClose").addEventListener("click", () => { $("legend").hidden = true; $("legendBtn").classList.remove("on"); });

  /* ================================================================ 標高（国土地理院 標高API） */
  const elevCache = new Map();
  async function getElevation(lat, lng) {
    const key = lat.toFixed(5) + "," + lng.toFixed(5);
    if (elevCache.has(key)) return elevCache.get(key);
    const url = `https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php?lon=${lng}&lat=${lat}&outtype=JSON`;
    const p = fetch(url).then((r) => r.json()).then((j) => (typeof j.elevation === "number" ? j.elevation : null)).catch(() => null);
    elevCache.set(key, p);
    return p;
  }
  const fmtElev = (v) => (v == null ? t("pp_elevNA") : `${v.toFixed(1)} m`);

  /* 標高表示
   *  マウスのある端末（PC）… 地図上でマウスが指している位置の標高を、カーソル横と上部の枠に表示
   *  タッチ端末（スマホ等）… 地図中心に十字線を出し、中心の標高を表示（地図を動かして合わせる）
   */
  const canHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  let elevTimer = null, elevSeq = 0, elevPoint = null, elevValue;
  function elevBoxHtml(label, val) {
    return `<span>${esc(t(label))}</span><b>${esc(val)}</b>`;
  }
  async function updateCenterElev() {
    if (!state.elev || canHover) return;
    const c = map.getCenter();
    const seq = ++elevSeq;
    $("elevBox").innerHTML = elevBoxHtml("elevCenter", "…");
    const v = await getElevation(c.lat, c.lng);
    if (state.elev && seq === elevSeq) $("elevBox").innerHTML = elevBoxHtml("elevCenter", fmtElev(v));
  }
  function renderPointerElev() {
    if (!state.elev || !canHover) return;
    if (!elevPoint) {
      $("elevBox").innerHTML = `<span>${esc(t("elevHover"))}</span>`;
      $("elevTip").hidden = true;
      return;
    }
    const txt = elevValue === undefined ? "…" : fmtElev(elevValue);
    $("elevBox").innerHTML = elevBoxHtml("elevPointer", txt);
    $("elevTip").textContent = `${t("pp_elev")} ${txt}`;
  }
  function updateElevDisplay() { canHover ? renderPointerElev() : updateCenterElev(); }
  // PC では標高の枠を地図の左上（拡大縮小ボタンの右）に置く。上部バーが2段に折り返しても地図の上端に合わせる
  function placeElevBox() {
    $("elevBox").style.top = canHover ? ($("map").offsetTop + 10) + "px" : "";
  }
  window.addEventListener("resize", () => { if (state.elev) placeElevBox(); });

  $("elevBtn").addEventListener("click", () => {
    state.elev = !state.elev;
    $("elevBtn").classList.toggle("on", state.elev);
    $("elevBox").hidden = !state.elev;
    $("crosshair").hidden = !state.elev || canHover;
    document.body.classList.toggle("elev-on", state.elev && canHover);
    placeElevBox();
    if (!state.elev) { $("elevTip").hidden = true; elevPoint = null; }
    updateElevDisplay();
  });
  map.on("moveend", () => { if (!canHover) { clearTimeout(elevTimer); elevTimer = setTimeout(updateCenterElev, 250); } });

  if (canHover) {
    map.on("mousemove", (e) => {
      if (!state.elev) return;
      // カーソル横の吹き出しはすぐ動かし、標高の取得はマウスが止まってから（API への問い合わせを減らす）
      const p = e.containerPoint, r = $("map").getBoundingClientRect(), main = document.querySelector(".main").getBoundingClientRect();
      const tip = $("elevTip");
      tip.style.left = (p.x + r.left - main.left + 14) + "px";
      tip.style.top = (p.y + r.top - main.top + 16) + "px";
      tip.hidden = false;
      elevPoint = e.latlng;
      elevValue = undefined;
      renderPointerElev();
      clearTimeout(elevTimer);
      const seq = ++elevSeq;
      elevTimer = setTimeout(async () => {
        const v = await getElevation(e.latlng.lat, e.latlng.lng);
        if (state.elev && seq === elevSeq) { elevValue = v; renderPointerElev(); }
      }, 200);
    });
    map.on("mouseout", () => { if (state.elev) { elevPoint = null; ++elevSeq; renderPointerElev(); } });
  }

  /* ================================================================ 地点情報（クリック） */
  function describe(id, f) {
    const def = AREA[id];
    const p = f.properties;
    const lg = colorOf(id, def.fixed || p[def.prop]);
    switch (def.info) {
      case "depth": return [[t("pp_depth"), lg ? lg.label : "-"]];
      case "dur": return [[t("pp_dur"), lg ? lg.label : "-"]];
      case "col": return [[t("pp_col"), lg ? lg.label : "-"]];
      case "eq": return [[t("pp_shindo"), lg ? lg.label : p.s], [t("pp_si"), p.si]];
      case "lq": {
        const map = { "極めて高い": "lq_vh_s", "高い": "lq_h_s", "低い": "lq_l_s", "対象外（微地形）": "lq_x_s" };
        return [[t("pp_lq"), t(map[p.lq] || "lq_n_s")], ...(p.pl != null && p.pl > 0 ? [[t("pp_pl"), p.pl]] : [])];
      }
      case "dosha": {
        const ph = { "急傾斜地の崩壊": "ph_kyu", "土石流": "ph_doseki", "地すべり": "ph_jisuberi" }[p.type];
        return [[t(id === "dosha_r" ? "L_dosha_r" : "L_dosha_y"), ph ? t(ph) : p.type],
                [t("pp_areaName"), p.name || "-"], [t("pp_addr"), p.addr || "-"]];
      }
    }
    return [];
  }

  map.on("click", async (e) => {
    if (window.WHM_APP && window.WHM_APP.suppressClick && window.WHM_APP.suppressClick()) return; // 管理者画面の描画中など
    if (state.elev && e.originalEvent && e.originalEvent.target.closest && e.originalEvent.target.closest(".leaflet-marker-icon")) return;
    const { lat, lng } = e.latlng;
    const rows = [];
    const ids = activeAreaIds();
    for (const id of ids) {
      const gj = await loadData(AREA[id].file);
      const hits = gj.features.filter((f) => featureContains(f, lng, lat));
      // 区分コードが最大（＝最も危険側）のものを採用
      hits.sort((a, b) => String(b.properties[AREA[id].prop] ?? "").localeCompare(String(a.properties[AREA[id].prop] ?? "")));
      const titleRow = `<div class="pp-h">${esc(t("L_" + id))}</div>`;
      if (hits.length) rows.push(titleRow + "<dl>" + describe(id, hits[0]).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("") + "</dl>");
      else rows.push(titleRow + `<p class="pp-out">${esc(t("pp_outside"))}</p>`);
    }
    const popup = L.popup({ maxWidth: 300 }).setLatLng(e.latlng)
      .setContent(`<div class="pp"><div class="pp-title">${esc(t("pp_point"))}</div><dl><dt>${esc(t("pp_elev"))}</dt><dd class="elev">…</dd></dl>${rows.join("")}</div>`)
      .openOn(map);
    const v = await getElevation(lat, lng);
    const el = popup.getElement() && popup.getElement().querySelector(".elev");
    if (el) el.textContent = fmtElev(v);
  });

  /* ================================================================ 住所検索 */
  let searchMarker = null;
  async function geocodeGSI(q) {
    const r = await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(q));
    const j = await r.json();
    const hit = j.find((x) => /吉田町/.test(x.properties.title)) || j[0];
    return hit ? { lat: hit.geometry.coordinates[1], lng: hit.geometry.coordinates[0], label: hit.properties.title } : null;
  }
  async function geocodeGoogle(q) {
    await loadGoogle();
    const { Geocoder } = await google.maps.importLibrary("geocoding");
    const res = await new Geocoder().geocode({ address: q, region: "jp",
      bounds: { south: 34.70, west: 138.18, north: 34.84, east: 138.33 } });
    const r = res.results && res.results[0];
    return r ? { lat: r.geometry.location.lat(), lng: r.geometry.location.lng(), label: r.formatted_address } : null;
  }
  $("searchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    let q = $("searchInput").value.trim();
    if (!q) return;
    if (!/吉田町/.test(q)) q = "静岡県榛原郡吉田町" + q;
    try {
      let r = null;
      if (HAS_GKEY) { try { r = await geocodeGoogle(q); } catch (err) { r = null; } }
      if (!r) r = await geocodeGSI(q);
      if (!r) { toast(t("searchNoResult")); return; }
      if (searchMarker) map.removeLayer(searchMarker);
      searchMarker = L.marker([r.lat, r.lng], { zIndexOffset: 1000 })
        .bindTooltip(esc(r.label), { permanent: true, direction: "right", className: "search-label", offset: [10, -18] })
        .addTo(map);
      map.setView([r.lat, r.lng], 16);
      if (window.matchMedia("(max-width: 767px)").matches) $("searchBox").classList.remove("open");
    } catch (err) {
      console.error(err);
      toast(t("searchError"));
    }
  });
  $("searchToggle").addEventListener("click", () => {
    const mobile = window.matchMedia("(max-width: 767px)").matches;
    $("searchBox").classList.toggle(mobile ? "open" : "closed");
  });

  /* ================================================================ その他ツール */
  $("fullBtn").addEventListener("click", () => map.fitBounds(CFG.homeBounds));
  $("printBtn").addEventListener("click", () => {
    $("printHead").textContent = `${t("title")}　${t(CATEGORIES.find((c) => c.id === state.cat).label)}　${activeAreaIds().map((id) => t("L_" + id)).join("／")}`;
    $("legend").hidden = false;
    setTimeout(() => window.print(), 300);
  });
  const LocateCtl = L.Control.extend({
    options: { position: "topleft" },
    onAdd() {
      const b = L.DomUtil.create("a", "leaflet-bar-part locate-btn");
      const wrap = L.DomUtil.create("div", "leaflet-bar");
      wrap.appendChild(b);
      b.href = "#"; b.setAttribute("role", "button");
      b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 2l7 19-7-4-7 4z" fill="currentColor"/></svg>';
      L.DomEvent.on(b, "click", (ev) => { L.DomEvent.preventDefault(ev); L.DomEvent.stopPropagation(ev); map.locate({ setView: true, maxZoom: 17 }); });
      this._btn = b;
      return wrap;
    },
  });
  const locateCtl = new LocateCtl().addTo(map);
  let locMarker = null;
  map.on("locationfound", (e) => {
    if (locMarker) map.removeLayer(locMarker);
    locMarker = L.layerGroup([
      L.circle(e.latlng, { radius: e.accuracy, color: "#1a73e8", weight: 1, fillOpacity: 0.1 }),
      L.circleMarker(e.latlng, { radius: 7, color: "#fff", weight: 2, fillColor: "#1a73e8", fillOpacity: 1 }),
    ]).addTo(map);
  });
  map.on("locationerror", (e) => toast(e.message));

  /* ---- 左パネル開閉・スマホ用シート ---- */
  $("sideToggle").addEventListener("click", () => {
    const open = document.body.classList.toggle("tree-closed");
    $("sideToggle").setAttribute("aria-expanded", String(!open));
  });
  $("sheetBtn").addEventListener("click", () => document.body.classList.toggle("sheet-open"));
  const CollapseCtl = L.Control.extend({
    options: { position: "bottomleft" },
    onAdd() {
      const wrap = L.DomUtil.create("div", "leaflet-bar collapse-ctl");
      const b = L.DomUtil.create("a", "", wrap);
      b.href = "#"; b.setAttribute("role", "button"); b.innerHTML = "«";
      L.DomEvent.on(b, "click", (ev) => {
        L.DomEvent.preventDefault(ev); L.DomEvent.stopPropagation(ev);
        const c = document.body.classList.toggle("side-hidden");
        b.innerHTML = c ? "»" : "«";
        setTimeout(() => map.invalidateSize(), 220);
      });
      return wrap;
    },
  });
  new CollapseCtl().addTo(map);

  /* ---- トースト ---- */
  let toastTimer = null;
  function toast(msg) {
    $("toast").textContent = msg;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3500);
  }

  /* ================================================================ 言語切替 */
  function applyLanguage() {
    I.applyStatic();
    document.title = t("title") + (window.WHM_ADMIN ? "（管理者）" : "");
    locateCtl._btn.title = t("locateBtn");
    renderCats();
    renderTree();
    renderLegend();
    renderBasemapUI();
    updateElevDisplay();
    map.closePopup();
    if (shelterLayer) syncShelters();
    if (window.WHM_APP) window.WHM_APP.onLanguage.forEach((fn) => fn(I.lang));
    const u = new URL(location.href);
    u.searchParams.set("lang", I.lang);
    history.replaceState(null, "", u.pathname + u.search + u.hash);
  }
  I.buildSelect($("langSel"), (l) => { I.setLang(l); applyLanguage(); });

  window.WHM_MAP = map; // デバッグ・印刷用
  /* 管理者画面（admin.js）から使う共通部品 */
  window.WHM_APP = { map, t, esc, NOTICE_KINDS, kindOf, noticeStyle, noticeIcon, noticePopupHtml, isPublished, setNoticeLayer, toast,
    onLanguage: [] };
  /* ================================================================ 起動 */
  document.body.dataset.cat = state.cat;
  if (!window.matchMedia("(max-width: 767px)").matches) { $("legend").hidden = false; $("legendBtn").classList.add("on"); }
  applyLanguage();
  setBasemap("pale");
  initBoundary();
  if (!window.WHM_ADMIN) initNotices();
  initFukushi();
  initMusen();
  initKyoten();
  syncAreas();
  syncShelters();
  window.addEventListener("hashchange", () => {
    const h = location.hash.replace("#", "");
    if (h !== state.cat && CATEGORIES.some((c) => c.id === h)) setCategory(h);
  });
})();
