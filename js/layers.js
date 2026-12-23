/* 吉田町Webハザードマップ レイヤー・ツリー定義
 * 想定区域は「1つずつ選択（radio）」、土砂の2区域と共通レイヤーは「重ねて表示（check）」。
 * 配色は国の手引き（水害ハザードマップ作成の手引き／津波浸水想定の設定の手引き）の配色を初期案とする。
 */
(function () {
  const t = (k, v) => WHM_I18N.t(k, v);
  const m = (v) => v + "m";
  const lt = (v) => t("lt", { v });
  const ge = (v) => t("ge", { v });
  const rg = (a, b) => t("range", { a, b });

  /* ---- 凡例（区分コード → 色・ラベル） ---- */
  const LEGENDS = {
    // 津波・高潮（8区分）
    depth8: () => [
      { c: 1, color: "#FFFFB3", label: lt(m(0.3)) },
      { c: 2, color: "#F7F5A9", label: rg(m(0.3), m(0.5)) },
      { c: 3, color: "#F8E1A6", label: rg(m(0.5), m(1.0)) },
      { c: 4, color: "#FFD8C0", label: rg(m(1.0), m(3.0)) },
      { c: 5, color: "#FFB7B7", label: rg(m(3.0), m(5.0)) },
      { c: 6, color: "#FF9191", label: rg(m(5.0), m(10)) },
      { c: 7, color: "#F285C9", label: rg(m(10), m(20)) },
      { c: 8, color: "#DC7ADC", label: ge(m(20)) },
    ],
    // 洪水（6区分）
    depth6: () => [
      { c: 1, color: "#F7F5A9", label: lt(m(0.5)) },
      { c: 2, color: "#FFD8C0", label: rg(m(0.5), m(3.0)) },
      { c: 3, color: "#FFB7B7", label: rg(m(3.0), m(5.0)) },
      { c: 4, color: "#FF9191", label: rg(m(5.0), m(10)) },
      { c: 5, color: "#F285C9", label: rg(m(10), m(20)) },
      { c: 6, color: "#DC7ADC", label: ge(m(20)) },
    ],
    duration: () => [
      { c: 1, color: "#A0D2FF", label: lt(t("h12")) },
      { c: 2, color: "#5FA3E8", label: rg(t("h12"), t("d1")) },
      { c: 3, color: "#2B64C4", label: rg(t("d1"), t("d3")) },
    ],
    // 高潮の浸水継続時間（3日〜1週間まで）
    duration4: () => [
      { c: 1, color: "#A0D2FF", label: lt(t("h12")) },
      { c: 2, color: "#5FA3E8", label: rg(t("h12"), t("d1")) },
      { c: 3, color: "#2B64C4", label: rg(t("d1"), t("d3")) },
      { c: 4, color: "#14317A", label: rg(t("d3"), t("w1")) },
    ],
    shindo: () => [
      { c: "6弱", color: "#FFB000", label: t("s6l") },
      { c: "6強", color: "#FF4B00", label: t("s6u") },
      { c: "7", color: "#A50021", label: t("s7") },
    ],
    liquefaction: () => [
      { c: "極めて高い", color: "#E60000", label: t("lq_vh") },
      { c: "高い", color: "#FF9A3C", label: t("lq_h") },
      { c: "低い", color: "#FFE96B", label: t("lq_l") },
      { c: "_none", color: "transparent", label: t("lq_n") },
    ],
    collapse: () => [
      { c: "hanran", color: "#E4007F", label: t("col_hanran"), hatch: true },
      { c: "shinshoku", color: "#7030A0", label: t("col_shinshoku"), hatch: true },
    ],
    tk_collapse: () => [
      { c: "ryutai", color: "#E4007F", label: t("col_ryutai"), hatch: true },
      { c: "etsuha", color: "#F08300", label: t("col_etsuha"), hatch: true },
    ],
    dosha_y: () => [{ c: "y", color: "#FFE100", label: t("L_dosha_y"), line: "#E6A800" }],
    dosha_r: () => [{ c: "r", color: "#E60012", label: t("L_dosha_r"), line: "#B0000E" }],
  };

  /* ---- 想定区域レイヤー ---- */
  // file: data/{file}.geojson / prop: 区分を持つ属性 / legend: LEGENDS のキー / src: 出典キー
  const AREA = {
    eq_kihon_s: { file: "eq_kihon", prop: "s", legend: "shindo", src: "SRC_shizuoka4", info: "eq" },
    eq_kihon_lq: { file: "eq_kihon", prop: "lq", legend: "liquefaction", src: "SRC_shizuoka4", info: "lq" },
    tsunami_pref: { file: "tsunami_pref", prop: "c", legend: "depth8", src: "SRC_shizuoka4", info: "depth", shelterHz: "tsunami" },
    tsunami_town: { file: "tsunami_town", prop: "c", legend: "depth8", src: "SRC_town_tsunami", info: "depth", shelterHz: "tsunami", lines: "tsunami_arrival" },
    flood_comp: { file: "flood_composite", prop: "c", legend: "depth6", src: "SRC_ksj_flood", info: "depth" },
    flood_yuhi: { file: "flood_yuhi", prop: "c", legend: "depth6", src: "SRC_ksj_flood", info: "depth" },
    flood_saka: { file: "flood_sakaguchiya", prop: "c", legend: "depth6", src: "SRC_ksj_flood", info: "depth" },
    flood_dur: { file: "flood_duration", prop: "c", legend: "duration", src: "SRC_ksj_flood", info: "dur" },
    flood_col: { file: "flood_collapse", prop: "c", legend: "collapse", src: "SRC_ksj_flood", info: "col" },
    dosha_y: { file: "dosha_yellow", legend: "dosha_y", src: "SRC_ksj_dosha", info: "dosha", fixed: "y" },
    dosha_r: { file: "dosha_red", legend: "dosha_r", src: "SRC_ksj_dosha", info: "dosha", fixed: "r" },
    tk_depth: { file: "takashio", prop: "c", legend: "depth8", src: "SRC_takashio", info: "depth" },
    tk_dur: { file: "takashio_duration", prop: "c", legend: "duration4", src: "SRC_takashio", info: "dur" },
    tk_col: { file: "takashio_collapse", prop: "c", legend: "tk_collapse", src: "SRC_takashio", info: "col" },
    naisui: { preparing: true },
  };

  /* ---- カテゴリ（上部タブ）とツリー ---- */
  // shelterHz: 避難場所の適否に使う災害種別（レイヤー側で上書き可）
  const CATEGORIES = [
    { id: "eq", label: "cat_eq", mode: "radio", shelterHz: "eq",
      items: ["eq_kihon_s", "eq_kihon_lq", "tsunami_pref", "tsunami_town"], // 陸側ケースは2026/12/23に削除
      defaults: ["tsunami_pref"] },
    { id: "flood", label: "cat_flood", mode: "radio", shelterHz: "flood",
      items: ["flood_comp", "flood_yuhi", "flood_saka", "flood_dur", "flood_col"], // 大井川・大幡川は対象外（2026/12/23）
      defaults: ["flood_comp"] },
    { id: "dosha", label: "cat_dosha", mode: "check", shelterHz: "dosha",
      items: ["dosha_y", "dosha_r"], defaults: ["dosha_y", "dosha_r"] },
    { id: "takashio", label: "cat_takashio", mode: "radio", shelterHz: "takashio",
      items: ["tk_depth", "tk_dur", "tk_col"], defaults: ["tk_depth"] },
    { id: "naisui", label: "cat_naisui", mode: "radio", shelterHz: "naisui",
      items: ["naisui"], defaults: [], note: "naisuiNote" },
  ];

  function legendOf(id) {
    const def = AREA[id];
    return def && def.legend ? LEGENDS[def.legend]() : [];
  }
  function colorOf(id, value) {
    const def = AREA[id];
    if (def.fixed) return LEGENDS[def.legend]()[0];
    return LEGENDS[def.legend]().find((x) => x.c === value) || null;
  }

  window.WHM_LAYERS = { LEGENDS, AREA, CATEGORIES, legendOf, colorOf };
})();
