/* 吉田町Webハザードマップ 設定 */
window.WHM_CONFIG = {
  // Google Maps JavaScript API キー（Maps JavaScript API・Geocoding を有効化したもの）
  // 未設定でも地図は動作します（背景地図は地理院タイルのみ、住所検索は国土地理院APIを使用）。
  // 設定すると「Google 地図／Google 航空写真」の背景と Google の住所検索が使えます。
  GOOGLE_MAPS_API_KEY: "",

  // 初期表示（吉田町役場付近）と全域表示の範囲
  center: [34.7735, 138.2572],
  zoom: 14,
  homeBounds: [[34.7404, 138.2236], [34.8029, 138.2943]],

  // 町外（隣接市町）を淡く表示するマスクの不透明度
  maskOpacity: 0.45,

  // 一時情報（通行止め等）の GeoJSON。住民向け画面はここを読む（CloudFront 配信の同じファイル）
  NOTICES_URL: "data/notices.geojson",

  // 管理者向け画面の保存先
  //   storage: "local" … 開発用（tools/dev_server.py が PUT を受けて data/notices.geojson を上書き）
  //   storage: "s3"    … 本番（Cognito でログインし、S3 の data/notices.geojson に直接保存）
  //   値は aws/template.yaml のスタック出力（Outputs）を転記する
  ADMIN: {
    storage: "demo",
    region: "ap-northeast-1",
    userPoolId: "",        // 例 ap-northeast-1_XXXXXXXXX
    userPoolClientId: "",  // 例 1a2b3c4d5e6f7g8h9i0j
    identityPoolId: "",    // 例 ap-northeast-1:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
    bucket: "",            // 例 yoshida-whm-site-123456789012
    key: "data/notices.geojson",
    historyPrefix: "data/notices-history/",
  },

  // 対応言語（表示順）
  languages: ["ja", "en", "zh-Hans", "zh-Hant", "pt"],
};
