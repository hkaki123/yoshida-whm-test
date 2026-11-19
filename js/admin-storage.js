/* 吉田町Webハザードマップ 管理者画面：保存先アダプタ
 *
 *  local … 開発用。tools/dev_server.py に PUT して data/notices.geojson を上書きする（ログインなし）
 *  s3    … 本番（A案）。Cognito ユーザープールでログイン → IDプールで一時認証情報を取得 →
 *          S3 の data/notices.geojson に署名付き（SigV4）で直接 PUT する。サーバー側のコードは不要。
 *
 *  同時編集対策：読込時の ETag を If-Match に付けて保存し、他の職員が先に保存していたら 412（conflict）にする。
 *  保存のたびに履歴（data/notices-history/日時_ユーザー.geojson）も残す。
 */
window.WHM_STORAGE = (function () {
  "use strict";
  const C = window.WHM_CONFIG.ADMIN;
  const enc = new TextEncoder();

  class StorageError extends Error {
    constructor(code, message) { super(message || code); this.code = code; }
  }
  const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const safeName = (s) => String(s || "user").replace(/[^\p{L}\p{N}_.-]/gu, "_").slice(0, 40);

  /* ============================================================ local（開発用） */
  const local = {
    mode: "local",
    user: null,
    async restore() {
      // 開発モード（ログインなし）はローカルでのみ使える
      if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
        throw new StorageError("config", "管理者画面の保存先が開発用（local）のままです。js/config.js の ADMIN.storage を \"s3\" にしてください。");
      }
      this.user = "開発モード"; return this.user;
    },
    async login() { return { user: await this.restore() }; },
    logout() {},
    async load() {
      const r = await fetch(C.key, { cache: "no-store" });
      if (r.status === 404) return { fc: { type: "FeatureCollection", features: [] }, etag: null };
      if (!r.ok) throw new StorageError("load", `読込に失敗しました（${r.status}）`);
      return { fc: await r.json(), etag: r.headers.get("ETag") };
    },
    async save(fc, etag) {
      const body = JSON.stringify(fc);
      const headers = { "Content-Type": "application/geo+json" };
      if (etag) headers["If-Match"] = etag; else headers["If-None-Match"] = "*";
      const r = await fetch(C.key, { method: "PUT", headers, body });
      if (r.status === 412) throw new StorageError("conflict");
      if (r.status === 501 || r.status === 405) throw new StorageError("save", "このサーバーは保存に対応していません。tools/dev_server.py で起動してください。");
      if (!r.ok) throw new StorageError("save", `保存に失敗しました（${r.status}）`);
      await fetch(`${C.historyPrefix}${stamp()}_${safeName(this.user)}.geojson`, { method: "PUT", headers: { "Content-Type": "application/geo+json" }, body }).catch(() => {});
      return r.headers.get("ETag");
    },
  };

  /* ============================================================ s3（本番・A案） */
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const sha256 = async (data) => hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data));
  async function hmac(key, data) {
    const k = await crypto.subtle.importKey("raw", typeof key === "string" ? enc.encode(key) : key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return crypto.subtle.sign("HMAC", k, enc.encode(data));
  }

  async function awsJson(service, target, body) {
    const host = service === "idp" ? `cognito-idp.${C.region}.amazonaws.com` : `cognito-identity.${C.region}.amazonaws.com`;
    const prefix = service === "idp" ? "AWSCognitoIdentityProviderService" : "AWSCognitoIdentityService";
    const r = await fetch(`https://${host}/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": `${prefix}.${target}` },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const type = String(j.__type || "").split("#").pop();
      const msg = {
        NotAuthorizedException: "ユーザー名またはパスワードが違います。",
        UserNotFoundException: "ユーザー名またはパスワードが違います。",
        PasswordResetRequiredException: "パスワードのリセットが必要です。管理担当者に連絡してください。",
        InvalidPasswordException: "パスワードの条件を満たしていません（8文字以上・大文字・小文字・数字・記号を含む）。",
        TooManyRequestsException: "試行回数が多すぎます。しばらく待ってから再度お試しください。",
      }[type] || j.message || `認証エラー（${r.status}）`;
      throw new StorageError(type || "auth", msg);
    }
    return j;
  }

  // S3 への SigV4 署名付きリクエスト
  async function s3Request(method, key, { body = "", headers = {} } = {}, creds) {
    const host = `${C.bucket}.s3.${C.region}.amazonaws.com`;
    const path = "/" + key.split("/").map(encodeURIComponent).join("/");
    const now = new Date();
    const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const date = amzDate.slice(0, 8);
    const payloadHash = await sha256(body);
    const h = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])),
      host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate, "x-amz-security-token": creds.sessionToken };
    const names = Object.keys(h).sort();
    const canonical = [method, path, "", names.map((n) => `${n}:${h[n]}`).join("\n") + "\n", names.join(";"), payloadHash].join("\n");
    const scope = `${date}/${C.region}/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256(canonical)].join("\n");
    let k = await hmac("AWS4" + creds.secretKey, date);
    k = await hmac(k, C.region); k = await hmac(k, "s3"); k = await hmac(k, "aws4_request");
    const sig = hex(await hmac(k, toSign));
    const send = { ...h, Authorization: `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${sig}` };
    delete send.host; // ブラウザが付与する
    return fetch(`https://${host}${path}`, { method, headers: send, body: method === "GET" ? undefined : body, cache: "no-store" });
  }

  const SS_KEY = "whm_admin_session";
  const s3 = {
    mode: "s3",
    user: null,
    _tokens: null, // { idToken, refreshToken, exp }
    _creds: null,  // { accessKeyId, secretKey, sessionToken, exp }

    _checkConfig() {
      const miss = ["region", "userPoolId", "userPoolClientId", "identityPoolId", "bucket"].filter((k) => !C[k]);
      if (miss.length) throw new StorageError("config", `js/config.js の ADMIN 設定が不足しています：${miss.join(", ")}`);
    },
    _setTokens(res, username) {
      const payload = JSON.parse(atob(res.IdToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      this._tokens = { idToken: res.IdToken, refreshToken: res.RefreshToken || (this._tokens && this._tokens.refreshToken), exp: payload.exp * 1000 };
      this.user = payload["cognito:username"] || username || payload.email;
      this._creds = null;
      try { sessionStorage.setItem(SS_KEY, JSON.stringify({ refreshToken: this._tokens.refreshToken, user: this.user })); } catch (e) { /* ignore */ }
    },
    async restore() {
      this._checkConfig();
      let saved = null;
      try { saved = JSON.parse(sessionStorage.getItem(SS_KEY) || "null"); } catch (e) { /* ignore */ }
      if (!saved || !saved.refreshToken) return null;
      try {
        const j = await awsJson("idp", "InitiateAuth", { AuthFlow: "REFRESH_TOKEN_AUTH", ClientId: C.userPoolClientId, AuthParameters: { REFRESH_TOKEN: saved.refreshToken } });
        this._tokens = { refreshToken: saved.refreshToken };
        this._setTokens(j.AuthenticationResult, saved.user);
        return this.user;
      } catch (e) { this.logout(); return null; }
    },
    async login(username, password) {
      this._checkConfig();
      const j = await awsJson("idp", "InitiateAuth", { AuthFlow: "USER_PASSWORD_AUTH", ClientId: C.userPoolClientId, AuthParameters: { USERNAME: username, PASSWORD: password } });
      if (j.ChallengeName === "NEW_PASSWORD_REQUIRED") {
        // 管理者が作成した直後のユーザーは初回に新しいパスワードを設定する
        return { challenge: "NEW_PASSWORD", complete: async (newPassword) => {
          const r = await awsJson("idp", "RespondToAuthChallenge", { ChallengeName: "NEW_PASSWORD_REQUIRED", ClientId: C.userPoolClientId, Session: j.Session, ChallengeResponses: { USERNAME: username, NEW_PASSWORD: newPassword } });
          this._setTokens(r.AuthenticationResult, username);
          return { user: this.user };
        } };
      }
      if (!j.AuthenticationResult) throw new StorageError("auth", `未対応の認証手順です：${j.ChallengeName}`);
      this._setTokens(j.AuthenticationResult, username);
      return { user: this.user };
    },
    logout() {
      this._tokens = this._creds = this.user = null;
      try { sessionStorage.removeItem(SS_KEY); } catch (e) { /* ignore */ }
    },
    async _credentials() {
      if (this._creds && this._creds.exp - Date.now() > 120000) return this._creds;
      if (!this._tokens) throw new StorageError("auth", "ログインしてください。");
      if (this._tokens.exp - Date.now() < 120000) {
        const j = await awsJson("idp", "InitiateAuth", { AuthFlow: "REFRESH_TOKEN_AUTH", ClientId: C.userPoolClientId, AuthParameters: { REFRESH_TOKEN: this._tokens.refreshToken } });
        this._setTokens(j.AuthenticationResult, this.user);
      }
      const logins = { [`cognito-idp.${C.region}.amazonaws.com/${C.userPoolId}`]: this._tokens.idToken };
      const { IdentityId } = await awsJson("identity", "GetId", { IdentityPoolId: C.identityPoolId, Logins: logins });
      const { Credentials: c } = await awsJson("identity", "GetCredentialsForIdentity", { IdentityId, Logins: logins });
      this._creds = { accessKeyId: c.AccessKeyId, secretKey: c.SecretKey, sessionToken: c.SessionToken, exp: c.Expiration * 1000 };
      return this._creds;
    },
    async load() {
      const r = await s3Request("GET", C.key, {}, await this._credentials());
      if (r.status === 404) return { fc: { type: "FeatureCollection", features: [] }, etag: null };
      if (r.status === 403) throw new StorageError("load", "読込の権限がありません（IAMロール・CORS設定を確認してください）。");
      if (!r.ok) throw new StorageError("load", `読込に失敗しました（${r.status}）`);
      return { fc: await r.json(), etag: r.headers.get("ETag") };
    },
    async save(fc, etag) {
      const creds = await this._credentials();
      const body = JSON.stringify(fc);
      const headers = { "Content-Type": "application/geo+json", "Cache-Control": "max-age=30" };
      if (etag) headers["If-Match"] = etag; else headers["If-None-Match"] = "*";
      const r = await s3Request("PUT", C.key, { body, headers }, creds);
      if (r.status === 412 || r.status === 409) throw new StorageError("conflict");
      if (r.status === 403) throw new StorageError("save", "保存の権限がありません（IAMロールを確認してください）。");
      if (!r.ok) throw new StorageError("save", `保存に失敗しました（${r.status}）`);
      await s3Request("PUT", `${C.historyPrefix}${stamp()}_${safeName(this.user)}.geojson`, { body, headers: { "Content-Type": "application/geo+json" } }, creds).catch(() => {});
      return r.headers.get("ETag");
    },
  };

  /* ============================================================ demo（テスト公開用） */
  // GitHub Pages など保存先のない静的公開で使う。ログインなしで画面の操作を試せるが、保存はしない。
  const demo = {
    mode: "demo",
    user: "テスト公開（保存不可）",
    async restore() { return this.user; },
    async login() { return { user: this.user }; },
    logout() {},
    load: local.load,
    async save() {
      throw new StorageError("save", "テスト公開版のため保存できません。描画・属性入力までの操作をお試しください。");
    },
  };

  return C.storage === "s3" ? s3 : C.storage === "demo" ? demo : local;
})();
