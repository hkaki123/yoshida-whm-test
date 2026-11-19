/* 吉田町Webハザードマップ 管理者画面：一時情報（通行止め等）の登録
 * 職員がポイント・ライン・ポリゴンを描画し、図形種別・説明・掲載期間を入力して保存する。
 * 保存先は data/notices.geojson（S3）。住民向け画面は同じファイルを読み、公開中のものだけ表示する。
 */
(function () {
  "use strict";
  const APP = window.WHM_APP;
  const ST = window.WHM_STORAGE;
  const { map, esc, NOTICE_KINDS, kindOf, noticeStyle, noticeIcon, noticePopupHtml, isPublished, toast } = APP;
  const $ = (id) => document.getElementById(id);

  const KIND_JA = { closure: "通行止め", caution: "通行注意・片側通行", flooding: "冠水", landslide: "土砂崩れ・倒木", other: "その他のお知らせ" };
  const GEOM_JA = { Point: "ポイント", LineString: "ライン", Polygon: "ポリゴン", MultiLineString: "ライン", MultiPolygon: "ポリゴン" };

  /* ================================================================ 状態 */
  const items = new Map();  // id → { layer, props, geomType }
  let etag = null;
  let dirty = false;
  let selectedId = null;
  let editingId = null;
  let busy = false;

  const svgRenderer = L.svg({ pane: "noticePane", padding: 0.3 });
  const group = L.featureGroup();

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  // datetime-local ⇔ ISO（+09:00 など端末のタイムゾーン付き）
  function toIso(v) {
    if (!v) return "";
    const d = new Date(v);
    if (isNaN(d)) return "";
    const off = -d.getTimezoneOffset();
    const pad = (n) => String(Math.abs(n)).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${off >= 0 ? "+" : "-"}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`;
  }
  function toLocalInput(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

  function statusOf(p) {
    const now = Date.now();
    if (p.public === false) return { key: "off", label: "非公開" };
    if (p.from && Date.parse(p.from) > now) return { key: "plan", label: "公開予定" };
    if (p.to && Date.parse(p.to) < now) return { key: "end", label: "期間終了" };
    return { key: "live", label: "公開中" };
  }

  /* ================================================================ 図形の見た目 */
  function styleLayer(it) {
    const p = it.props;
    const live = isPublished(p);
    const sel = it.props.id === selectedId;
    if (it.layer instanceof L.Marker) {
      it.layer.setIcon(noticeIcon(p));
      const el = it.layer.getElement();
      if (el) { el.classList.toggle("nt-sel", sel); el.classList.toggle("nt-off", !live); }
    } else {
      const s = noticeStyle(p);
      it.layer.setStyle({ ...s, opacity: live ? 0.9 : 0.45, fillOpacity: live ? 0.25 : 0.1, weight: sel ? 9 : 6 });
      const el = it.layer.getElement && it.layer.getElement();
      if (el) el.classList.toggle("nt-sel", sel);
    }
  }

  function attach(layer, props) {
    const geomType = layer.toGeoJSON().geometry.type;
    const it = { layer, props, geomType };
    items.set(props.id, it);
    layer.options.pane = "noticePane";
    if (!(layer instanceof L.Marker)) layer.options.renderer = svgRenderer;
    group.addLayer(layer);
    layer.on("click", (e) => { L.DomEvent.stopPropagation(e); select(props.id); });
    layer.on("pm:edit pm:dragend", () => { props._changed = true; markDirty(); });
    layer.bindTooltip(() => `${esc(KIND_JA[kindOf(props)])}${props.desc ? "：" + esc(props.desc.slice(0, 30)) : ""}`, { sticky: true, className: "nt-tip" });
    styleLayer(it);
    return it;
  }

  function featureToLayer(f) {
    const p = { ...f.properties };
    if (!p.id) p.id = uuid();
    let layer;
    if (f.geometry.type === "Point") {
      const [lng, lat] = f.geometry.coordinates;
      layer = L.marker([lat, lng], { icon: noticeIcon(p), pane: "noticePane" });
    } else {
      layer = L.geoJSON(f, { style: () => noticeStyle(p), renderer: svgRenderer, pane: "noticePane" }).getLayers()[0];
    }
    return attach(layer, p);
  }

  /* ================================================================ 読込・保存 */
  async function load() {
    busy = true; renderStatus("読込中…");
    try {
      const res = await ST.load();
      stopEdit();
      group.clearLayers();
      items.clear();
      selectedId = null;
      (res.fc.features || []).forEach((f) => { if (f && f.geometry) featureToLayer(f); });
      etag = res.etag;
      dirty = false;
      publish();
      renderList();
      renderForm();
    } catch (e) {
      console.error(e);
      toast(e.message || "読込に失敗しました");
    } finally {
      busy = false; renderStatus();
    }
  }

  function buildFC() {
    const now = toIso(new Date());
    return {
      type: "FeatureCollection",
      name: "yoshida_notices",
      updated: now,
      features: [...items.values()].map((it) => {
        const p = { ...it.props };
        if (p._changed) { p.updated = now; p.updatedBy = ST.user; }
        delete p._changed;
        p.geom = it.geomType;
        return { type: "Feature", properties: p, geometry: it.layer.toGeoJSON().geometry };
      }),
    };
  }

  async function save() {
    if (busy) return;
    stopEdit();
    const missing = [...items.values()].filter((it) => !it.props.desc || !it.props.desc.trim());
    if (missing.length && !confirm(`説明が未入力のデータが ${missing.length} 件あります。このまま保存しますか？`)) { select(missing[0].props.id); return; }
    busy = true; renderStatus("保存中…");
    try {
      const fc = buildFC();
      etag = await ST.save(fc, etag);
      items.forEach((it) => {
        const f = fc.features.find((x) => x.properties.id === it.props.id);
        if (f) { it.props.updated = f.properties.updated; it.props.updatedBy = f.properties.updatedBy; }
        delete it.props._changed;
      });
      dirty = false;
      toast("保存しました。住民向け画面に反映されます（最大30秒ほどかかる場合があります）。");
      renderList(); renderForm();
    } catch (e) {
      console.error(e);
      if (e.code === "conflict") {
        busy = false;
        if (confirm("他の職員が先に保存したため、保存できませんでした。\n最新のデータを読み込みますか？（この画面での未保存の変更は破棄されます）")) await load();
        return;
      }
      toast(e.message || "保存に失敗しました");
    } finally {
      busy = false; renderStatus();
    }
  }

  function markDirty() { dirty = true; publish(); renderStatus(); renderList(); }

  // 共通の「災害時の一時情報」レイヤーとしてツリー・凡例に反映
  function publish() {
    APP.setNoticeLayer(group, [...items.values()].map((it) => kindOf(it.props)));
  }

  /* ================================================================ 描画（Leaflet-Geoman） */
  map.pm.setGlobalOptions({
    snappable: true,
    snapDistance: 15,
    allowSelfIntersection: false,
    templineStyle: { color: NOTICE_KINDS.closure.color, weight: 4, dashArray: "6 6" },
    hintlineStyle: { color: NOTICE_KINDS.closure.color, dashArray: "4 6" },
    pathOptions: { ...noticeStyle({ kind: "closure" }), renderer: svgRenderer, pane: "noticePane" },
    markerStyle: { icon: noticeIcon({ kind: "closure" }), pane: "noticePane" },
  });
  map.pm.setLang("ja");
  const HINT = {
    Marker: "地図上をクリックしてポイントを置きます。",
    Line: "クリックで頂点を追加し、最後の点をもう一度クリック（またはダブルクリック）で確定します。Esc で中止。",
    Polygon: "クリックで頂点を追加し、最初の点をクリックで確定します。Esc で中止。",
  };
  document.querySelectorAll("[data-draw]").forEach((b) => b.addEventListener("click", () => {
    const shape = b.dataset.draw;
    const on = map.pm.globalDrawModeEnabled() && map.pm.Draw.getActiveShape() === shape;
    map.pm.disableDraw();
    stopEdit();
    if (!on) {
      map.closePopup();
      map.pm.enableDraw(shape, { finishOn: shape === "Line" ? "dblclick" : null, continueDrawing: false });
    }
    renderDrawState();
  }));
  map.on("pm:drawstart pm:drawend", renderDrawState);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { map.pm.disableDraw(); stopEdit(); renderDrawState(); } });

  map.on("pm:create", (e) => {
    const layer = e.layer;
    map.removeLayer(layer); // group に入れ直す
    const now = new Date();
    const props = { id: uuid(), kind: "closure", desc: "", desc_en: "", from: toIso(now), to: "", public: true,
      created: toIso(now), createdBy: ST.user, _changed: true };
    attach(layer, props);
    markDirty();
    select(props.id);
    setTimeout(() => $("fDesc").focus(), 50);
  });

  function renderDrawState() {
    const shape = map.pm.globalDrawModeEnabled() ? map.pm.Draw.getActiveShape() : null;
    document.querySelectorAll("[data-draw]").forEach((b) => b.classList.toggle("on", b.dataset.draw === shape));
    $("adHint").textContent = shape ? HINT[shape] : "ボタンを押してから地図上に描画します。登録した図形をクリックすると属性を編集できます。";
    document.body.classList.toggle("drawing", !!shape);
  }
  APP.suppressClick = () => map.pm.globalDrawModeEnabled() || !!editingId;

  /* ================================================================ 選択・属性フォーム */
  function select(id) {
    if (editingId && editingId !== id) stopEdit();
    const prev = selectedId;
    selectedId = id;
    if (prev && items.has(prev)) styleLayer(items.get(prev));
    if (id && items.has(id)) styleLayer(items.get(id));
    renderList();
    renderForm();
  }

  function startEdit(id) {
    const it = items.get(id);
    if (!it) return;
    stopEdit();
    editingId = id;
    it.layer.pm.enable({ allowSelfIntersection: false, draggable: true, snappable: true });
    renderForm();
  }
  function stopEdit() {
    if (!editingId) return;
    const it = items.get(editingId);
    editingId = null;
    if (it) it.layer.pm.disable();
    renderForm();
  }

  function renderForm() {
    const it = selectedId && items.get(selectedId);
    $("adForm").hidden = !it;
    if (!it) return;
    const p = it.props;
    $("adGeom").textContent = GEOM_JA[it.geomType] || it.geomType;
    $("fKind").value = kindOf(p);
    $("fDesc").value = p.desc || "";
    $("fDescEn").value = p.desc_en || "";
    $("fFrom").value = toLocalInput(p.from);
    $("fTo").value = toLocalInput(p.to);
    $("fPublic").checked = p.public !== false;
    const st = statusOf(p);
    $("adMeta").innerHTML = `<span class="st st-${st.key}">${st.label}</span>` +
      (p.updated ? ` 最終保存 ${esc(fmt(p.updated))}${p.updatedBy ? "（" + esc(p.updatedBy) + "）" : ""}` : " 未保存");
    $("adPreview").innerHTML = noticePopupHtml(p);
    $("fEdit").textContent = editingId === p.id ? "編集を終了" : "形状を編集";
    $("fEdit").classList.toggle("on", editingId === p.id);
  }

  $("fKind").innerHTML = Object.keys(NOTICE_KINDS).map((k) => `<option value="${k}">${KIND_JA[k]}</option>`).join("");
  function bindField(id, key, conv) {
    $(id).addEventListener("input", () => {
      const it = selectedId && items.get(selectedId);
      if (!it) return;
      it.props[key] = conv ? conv($(id)) : $(id).value;
      it.props._changed = true;
      styleLayer(it);
      markDirty();
      const st = statusOf(it.props);
      const badge = $("adMeta").querySelector(".st");
      if (badge) { badge.className = "st st-" + st.key; badge.textContent = st.label; }
      $("adPreview").innerHTML = noticePopupHtml(it.props);
    });
  }
  bindField("fKind", "kind");
  bindField("fDesc", "desc");
  bindField("fDescEn", "desc_en");
  bindField("fFrom", "from", (el) => toIso(el.value));
  bindField("fTo", "to", (el) => toIso(el.value));
  bindField("fPublic", "public", (el) => el.checked);
  $("fKind").addEventListener("change", () => $("fKind").dispatchEvent(new Event("input")));
  $("fPublic").addEventListener("change", () => $("fPublic").dispatchEvent(new Event("input")));
  $("fTo").addEventListener("change", () => {
    const it = selectedId && items.get(selectedId);
    if (it && it.props.from && it.props.to && Date.parse(it.props.to) < Date.parse(it.props.from)) toast("掲載終了が掲載開始より前になっています。");
  });

  $("fEdit").addEventListener("click", () => (editingId === selectedId ? stopEdit() : startEdit(selectedId)));
  $("fZoom").addEventListener("click", () => zoomTo(selectedId));
  $("fClose").addEventListener("click", () => { stopEdit(); select(null); });
  $("fDelete").addEventListener("click", () => {
    const it = selectedId && items.get(selectedId);
    if (!it) return;
    if (!confirm(`「${KIND_JA[kindOf(it.props)]}${it.props.desc ? "：" + it.props.desc.slice(0, 20) : ""}」を削除しますか？\n（「保存して住民向けに反映」を押すまでは確定しません）`)) return;
    stopEdit();
    group.removeLayer(it.layer);
    items.delete(selectedId);
    selectedId = null;
    markDirty();
    renderForm();
  });

  function zoomTo(id) {
    const it = items.get(id);
    if (!it) return;
    if (it.layer instanceof L.Marker) map.setView(it.layer.getLatLng(), Math.max(map.getZoom(), 16));
    else map.fitBounds(it.layer.getBounds(), { maxZoom: 17, padding: [40, 40] });
  }

  /* ================================================================ 一覧 */
  function renderList() {
    const filter = $("adFilter").value;
    const all = [...items.values()];
    $("adCount").textContent = all.length;
    const order = { live: 0, plan: 1, end: 2, off: 3 };
    const list = all
      .map((it) => ({ it, st: statusOf(it.props) }))
      .filter(({ st }) => filter === "all" || (filter === "live" ? st.key === "live" : st.key !== "live"))
      .sort((a, b) => order[a.st.key] - order[b.st.key] || String(b.it.props.from || "").localeCompare(String(a.it.props.from || "")));
    $("adList").innerHTML = list.length ? list.map(({ it, st }) => {
      const p = it.props;
      const k = NOTICE_KINDS[kindOf(p)];
      return `<li class="${p.id === selectedId ? "sel" : ""}" data-id="${esc(p.id)}">
        <span class="nt-ico sm" style="--c:${k.color}">${k.sym}</span>
        <div class="ad-li-body">
          <div class="ad-li-top"><b>${esc(KIND_JA[kindOf(p)])}</b><span class="geom">${esc(GEOM_JA[it.geomType] || "")}</span>
            <span class="st st-${st.key}">${st.label}</span>${p._changed ? '<span class="chg">未保存</span>' : ""}</div>
          <div class="ad-li-desc">${p.desc ? esc(p.desc) : '<span class="muted">（説明未入力）</span>'}</div>
          <div class="ad-li-period">${esc(fmt(p.from))} ～ ${esc(fmt(p.to)) || "終了未定"}</div>
        </div></li>`;
    }).join("") : `<li class="empty">登録されたデータはありません。</li>`;
  }
  $("adList").addEventListener("click", (e) => {
    const li = e.target.closest("li[data-id]");
    if (!li) return;
    select(li.dataset.id);
    zoomTo(li.dataset.id);
  });
  $("adFilter").addEventListener("change", renderList);

  function renderStatus(msg) {
    const el = $("adStatus");
    if (msg) { el.className = "ad-status busy"; el.textContent = msg; }
    else if (dirty) { el.className = "ad-status dirty"; el.textContent = "未保存の変更があります。「保存して住民向けに反映」を押すと公開されます。"; }
    else { el.className = "ad-status ok"; el.textContent = "保存済み（住民向け画面と同じ内容です）"; }
    $("adSave").disabled = busy || !dirty;
    $("adReload").disabled = busy;
  }

  $("adSave").addEventListener("click", save);
  $("adReload").addEventListener("click", async () => {
    if (dirty && !confirm("未保存の変更を破棄して、保存済みのデータを読み込みますか？")) return;
    await load();
  });
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  // 一覧の状態（公開中・期間終了など）を時間経過に合わせて更新
  setInterval(() => { if (items.size) { items.forEach(styleLayer); renderList(); } }, 60000);

  /* ================================================================ ログイン */
  let pending = null; // 新パスワード設定待ち
  function showLogin(show) {
    $("login").hidden = !show;
    document.body.classList.toggle("locked", show);
  }
  function loginError(msg) { $("loginErr").hidden = !msg; $("loginErr").textContent = msg || ""; }
  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    loginError("");
    $("loginBtn").disabled = true;
    try {
      let res;
      if (pending) {
        if ($("lNew").value !== $("lNew2").value) throw new Error("確認用のパスワードが一致しません。");
        res = await pending.complete($("lNew").value);
      } else {
        res = await ST.login($("lUser").value.trim(), $("lPass").value);
      }
      if (res.challenge === "NEW_PASSWORD") {
        pending = res;
        $("loginStep1").hidden = true; $("loginStep2").hidden = false;
        $("lNew").required = $("lNew2").required = true;
        $("loginBtn").textContent = "パスワードを設定してログイン";
        $("lNew").focus();
        return;
      }
      pending = null;
      $("lPass").value = $("lNew").value = $("lNew2").value = "";
      onLoggedIn();
    } catch (err) {
      loginError(err.message || "ログインに失敗しました。");
    } finally {
      $("loginBtn").disabled = false;
    }
  });
  $("adLogout").addEventListener("click", () => {
    if (dirty && !confirm("未保存の変更があります。破棄してログアウトしますか？")) return;
    ST.logout();
    dirty = false;
    group.clearLayers(); items.clear(); selectedId = null;
    publish(); renderList(); renderForm();
    if (ST.mode !== "s3") { location.reload(); return; }
    pending = null;
    $("loginStep1").hidden = false; $("loginStep2").hidden = true; $("loginBtn").textContent = "ログイン";
    showLogin(true);
  });

  function onLoggedIn() {
    showLogin(false);
    $("adUser").textContent = ST.mode === "local" ? "開発モード（ログインなし）" : ST.user;
    $("adLogout").hidden = ST.mode !== "s3";
    load();
  }

  /* ================================================================ 起動 */
  group.addTo(map);
  renderDrawState();
  renderStatus();
  renderList();
  APP.onLanguage.push(() => { publish(); });
  (async () => {
    try {
      const user = await ST.restore();
      if (user) onLoggedIn();
      else showLogin(true);
    } catch (e) {
      showLogin(true);
      loginError(e.message);
      $("loginBtn").disabled = true;
    }
  })();
})();
