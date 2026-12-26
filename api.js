/*
 * matchfinder® — data layer
 * ---------------------------------------------------------------------------
 * One small API for two backends:
 *   • live  → Supabase Auth + PostgREST (publishable key only)
 *   • demo  → js/store.js (localStorage, great for previews and testing)
 *
 * Live mode never trusts the browser for privacy or workflow rules. Phone
 * numbers are protected by RLS, plan limits and payment approval are enforced
 * by database triggers in supabase-secure.sql.
 */
window.MF_API = (function () {
  "use strict";

  var cfg = window.MF_CONFIG || {};
  var SESSION_KEY = "mf_session_v1";
  var mode = "demo";
  var session = null;
  var initPromise = null;
  var refreshPromise = null;
  var setupWarning = "";
  var recovery = false;
  var recoveryEmail = "";
  var resetEmail = "";

  function recoveryRedirect() {
    try { return window.location.origin + window.location.pathname; } catch (e) { return ""; }
  }

  function captureRecoveryFromUrl() {
    try {
      var hash = String(window.location.hash || "").replace(/^#/, "");
      var search = String(window.location.search || "").replace(/^\?/, "");
      var hp = new URLSearchParams(hash);
      var sp = new URLSearchParams(search);
      var type = hp.get("type") || sp.get("type") || "";
      if (type !== "recovery") return;
      var access = hp.get("access_token") || sp.get("access_token") || "";
      var refresh = hp.get("refresh_token") || sp.get("refresh_token") || "";
      var expiresIn = Number(hp.get("expires_in") || sp.get("expires_in") || 3600);
      var errDesc = hp.get("error_description") || sp.get("error_description") || "";
      if (errDesc) {
        recoveryEmail = String(errDesc).slice(0, 180);
      } else if (access) {
        saveSession({ access_token: access, refresh_token: refresh, expires_in: expiresIn });
      }
      recovery = true;
      try {
        var cleanSearch = "";
        if (sp.get("demo") === "1") cleanSearch = "?demo=1";
        window.history.replaceState(null, "", window.location.pathname + cleanSearch);
      } catch (e2) { /* ignore */ }
    } catch (e) { /* ignore malformed URLs */ }
  }

  /* ------------------------------------------------------------ mode & config */

  function decodeJwtRole(key) {
    try {
      var parts = String(key).split(".");
      if (parts.length !== 3) return "";
      var b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var payload = JSON.parse(window.atob(b64));
      return payload && payload.role ? String(payload.role) : "";
    } catch (e) { return ""; }
  }

  function keyProblem(key) {
    if (!key || typeof key !== "string" || key.trim().length < 20) return "missing";
    if (/YOUR_|PLACEHOLDER|CHANGE_ME/i.test(key)) return "placeholder";
    if (key.indexOf("sb_secret_") === 0) return "secret";
    if (key.split(".").length === 3 && decodeJwtRole(key) === "service_role") return "secret";
    if (/^sb_publishable_/i.test(key)) return "";
    if (key.split(".").length === 3 && decodeJwtRole(key) !== "anon") return "unexpected";
    return "";
  }

  function configUsable() {
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_KEY) return false;
    if (/YOUR_|PLACEHOLDER|CHANGE_ME/i.test(String(cfg.SUPABASE_URL))) return false;
    try {
      var u = new URL(cfg.SUPABASE_URL);
      if (u.protocol !== "https:") return false;
    } catch (e) { return false; }
    return keyProblem(String(cfg.SUPABASE_KEY)) === "";
  }

  function forcedDemo() {
    try { return new URLSearchParams(window.location.search).get("demo") === "1"; } catch (e) { return false; }
  }

  function init() {
    if (initPromise) return initPromise;
    initPromise = (function () {
      var usable = configUsable();
      if (forcedDemo() || !usable) {
        mode = "demo";
        if (!forcedDemo() && cfg.SUPABASE_KEY) {
          var problem = keyProblem(String(cfg.SUPABASE_KEY));
          if (problem === "secret") console.warn("matchfinder: refusing to use a secret/service_role key. Running the local demo instead.");
        }
        return Promise.resolve({ mode: mode });
      }
      mode = "live";
      captureRecoveryFromUrl();
      session = loadStoredSession();
      var p = Promise.resolve();
      if (session && session.expires_at && session.expires_at <= Date.now() + 30000) {
        p = refreshSession().catch(function () { return false; });
      }
      return p.then(function () { return { mode: mode }; });
    })();
    return initPromise;
  }

  function impl() { return mode === "demo" ? window.MF_DEMO : live; }

  /* ------------------------------------------------------------------- errors */

  function mfError(message, code, status, details) {
    var e = new Error(message);
    e.code = code || "";
    e.status = status || 0;
    if (details !== undefined) e.details = details;
    return e;
  }

  function isMissingRelation(err) {
    return !!err && (err.status === 404 || err.code === "42P01" || err.code === "PGRST205" || /could not find the table|relation .* does not exist|schema cache/i.test(String(err.message || "")));
  }

  function isDuplicate(err) {
    if (!err) return false;
    return err.code === "23505" || /duplicate key|already exists|already been submitted/i.test(String(err.message || ""));
  }

  /* --------------------------------------------------------------- live fetch */

  function baseUrl() {
    return String(cfg.SUPABASE_URL || "").replace(/\/+$/, "");
  }

  function abortAfter(ms) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, ms);
    return { signal: ctl.signal, clear: function () { clearTimeout(timer); } };
  }

  async function rawFetch(url, opts, timeoutMs) {
    var ab = abortAfter(timeoutMs || 25000);
    try {
      return await window.fetch(url, Object.assign({}, opts, { signal: ab.signal }));
    } catch (err) {
      if (err && err.name === "AbortError") throw mfError("The request timed out. Check your connection and try again.", "timeout", 0);
      throw mfError("Could not reach the server. Check your connection and try again.", "network", 0);
    } finally {
      ab.clear();
    }
  }

  async function readBody(res) {
    var text = "";
    try { text = await res.text(); } catch (e) { text = ""; }
    if (!text) return null;
    try { return JSON.parse(text); } catch (e) { return text; }
  }

  /* --------------------------------------------------------------------- auth */

  function loadStoredSession() {
    try {
      var raw = window.localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || !s.access_token || !s.user || !s.user.id) return null;
      return s;
    } catch (e) { return null; }
  }

  function saveSession(data) {
    if (!data || !data.access_token) return null;
    var u = data.user || (data.session && data.session.user);
    if (!u || !u.id) return null;
    var expires = data.expires_at ? Number(data.expires_at) * 1000 : (Number(data.expires_in) ? Date.now() + Number(data.expires_in) * 1000 : Date.now() + 3600 * 1000);
    session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || "",
      expires_at: expires,
      user: { id: u.id, email: u.email || "" }
    };
    try { window.localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (e) { /* storage unavailable */ }
    return session;
  }

  function clearSession() {
    session = null;
    try { window.localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
  }

  function authMessage(data, fallback) {
    var code = (data && (data.error_code || data.code || data.error)) || "";
    var raw = (data && (data.msg || data.message || data.error_description || data.error)) || fallback || "Authentication failed.";
    raw = String(raw);
    if (code === "invalid_credentials" || /invalid login credentials/i.test(raw)) return "Incorrect email or password.";
    if (code === "user_already_exists" || /already registered|already been registered/i.test(raw)) return "An account with this email already exists. Log in instead.";
    if (code === "email_not_confirmed" || /email not confirmed/i.test(raw)) return "Please confirm your email first, then log in.";
    if (code === "weak_password" || /password should be|password is too short/i.test(raw)) return "That password is too weak. Use at least 8 characters.";
    if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit" || /rate limit/i.test(raw)) return "Too many attempts. Wait a minute and try again.";
    if (code === "signup_disabled" || /signups not allowed/i.test(raw)) return "New sign-ups are disabled on this project.";
    if (code === "email_address_invalid" || /unable to validate email/i.test(raw)) return "Enter a valid email address.";
    if (/invalid api key|no api key/i.test(raw)) return "Supabase rejected the API key. Check js/config.js.";
    return raw;
  }

  function authHeaders(extra) {
    return Object.assign({ apikey: cfg.SUPABASE_KEY, "Content-Type": "application/json" }, extra || {});
  }

  async function authRequest(path, opts) {
    var o = opts || {};
    var headers = authHeaders(o.headers);
    if (o.token) headers.Authorization = "Bearer " + o.token;
    var res = await rawFetch(baseUrl() + path, { method: o.method || "POST", headers: headers, body: o.body ? JSON.stringify(o.body) : undefined }, 25000);
    var data = await readBody(res);
    if (!res.ok) {
      throw mfError(authMessage(data, "Authentication failed (" + res.status + ")."), (data && (data.error_code || data.code)) || "auth_" + res.status, res.status);
    }
    return data;
  }

  function refreshSession() {
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async function () {
      if (!session || !session.refresh_token) return false;
      var rt = session.refresh_token;
      try {
        var res = await rawFetch(baseUrl() + "/auth/v1/token?grant_type=refresh_token", {
          method: "POST",
          headers: { apikey: cfg.SUPABASE_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: rt })
        }, 15000);
        var data = await readBody(res);
        if (!res.ok || !data || !data.access_token) {
          if (res.status >= 400 && res.status < 500) clearSession();
          return false;
        }
        saveSession(data);
        return true;
      } catch (e) {
        return false;
      }
    })().finally(function () { refreshPromise = null; });
    return refreshPromise;
  }

  async function rest(path, opts, retried) {
    var o = opts || {};
    var headers = { apikey: cfg.SUPABASE_KEY, Accept: "application/json" };
    var token = (session && session.access_token) || cfg.SUPABASE_KEY;
    headers.Authorization = "Bearer " + token;
    var body;
    if (o.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.body);
    }
    if (o.prefer) headers.Prefer = o.prefer;
    var res = await rawFetch(baseUrl() + "/rest/v1/" + path, { method: o.method || "GET", headers: headers, body: body }, 25000);
    var data = await readBody(res);
    if (res.status === 401 && !retried && session && session.refresh_token) {
      var ok = await refreshSession();
      if (ok) return rest(path, opts, true);
    }
    if (!res.ok) {
      var msg = (data && typeof data === "object" && (data.message || data.error_description || data.hint || data.error)) || ("Request failed (" + res.status + ").");
      var code = (data && typeof data === "object" && data.code) || ("http_" + res.status);
      throw mfError(String(msg), code, res.status, data && typeof data === "object" ? data.details : undefined);
    }
    return data;
  }

  function requireAuth() {
    if (!session || !session.user) throw mfError("Please log in to continue.", "401", 401);
    return session.user;
  }

  function normalizePakPhone(raw) {
    var d = String(raw == null ? "" : raw).replace(/\D/g, "");
    if (d.length === 14 && d.indexOf("0092") === 0) d = "0" + d.slice(4);
    else if (d.length === 12 && d.indexOf("92") === 0) d = "0" + d.slice(2);
    return /^03\d{9}$/.test(d) ? d : "";
  }

  /* ----------------------------------------------------------------- live auth */

  async function liveSignUp(email, password) {
    var data = await authRequest("/auth/v1/signup", { method: "POST", body: { email: email, password: password } });
    if (data && data.access_token && data.user) {
      saveSession(data);
      return { user: { id: session.user.id, email: session.user.email }, needsConfirmation: false };
    }
    if (data && data.session && data.session.access_token) {
      saveSession(data.session);
      return { user: { id: session.user.id, email: session.user.email }, needsConfirmation: false };
    }
    return { user: null, needsConfirmation: true };
  }

  async function liveSignIn(email, password) {
    var data = await authRequest("/auth/v1/token?grant_type=password", { method: "POST", body: { email: email, password: password } });
    if (!saveSession(data)) throw mfError("Could not sign you in. Please try again.", "auth");
    return { user: { id: session.user.id, email: session.user.email } };
  }

  async function liveSignOut() {
    var token = session && session.access_token;
    if (token) {
      try { await authRequest("/auth/v1/logout", { method: "POST", token: token }); } catch (e) { /* already expired or offline */ }
    }
    clearSession();
  }

  async function liveResetPassword(email) {
    var em = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) throw mfError("Enter a valid email address, like you@example.com.", "validation");
    await authRequest("/auth/v1/recover", { method: "POST", body: { email: em, redirect_to: recoveryRedirect() } });
    return { ok: true, email: em, demo: false };
  }

  async function liveUpdatePassword(password) {
    if (!session || !session.access_token) throw mfError("Open the reset link from your email again, then choose a new password.", "401", 401);
    var pw = String(password || "");
    if (pw.length < 8) throw mfError("Use at least 8 characters for your new password.", "validation");
    await authRequest("/auth/v1/user", { method: "PUT", token: session.access_token, body: { password: pw } });
    recovery = false;
    return { ok: true };
  }

  /* --------------------------------------------------------------- live clubs */

  async function liveCreateProfile(payload) {
    var u = requireAuth();
    var kind = payload.kind === "ground" ? "ground" : "club";
    var name = String(payload.name || "").trim();
    var city = String(cfg.CITY || "Sialkot");
    var phone = normalizePakPhone(payload.phone);
    if (!phone) throw mfError("Enter a valid Pakistani mobile number, like 0300 1234567.", "23514");
    var clubRow;
    try {
      var rows = await rest("clubs", {
        method: "POST",
        body: { id: u.id, kind: kind, name: name, city: city, address: "", price: "", contact: "" },
        prefer: "return=representation"
      });
      clubRow = Array.isArray(rows) ? rows[0] : rows;
    } catch (e) {
      if (isDuplicate(e)) throw mfError("That name is already taken. Try another.", "23505", e.status);
      throw e;
    }
    try {
      await rest("club_private", { method: "POST", body: { id: u.id, phone: phone }, prefer: "return=minimal" });
    } catch (e) {
      try { await rest("clubs?id=eq." + encodeURIComponent(u.id), { method: "DELETE", prefer: "return=minimal" }); } catch (ignore) { /* best-effort rollback */ }
      if (isDuplicate(e)) throw mfError("That name is already taken. Try another.", "23505", e.status);
      throw e;
    }
    return clubRow || { id: u.id, kind: kind, name: name, city: city, address: "", price: "", contact: "" };
  }

  async function liveUpdateMine(patch) {
    var u = requireAuth();
    var allowed = ["name", "address", "price", "contact"];
    var body = { city: String(cfg.CITY || "Sialkot") };
    allowed.forEach(function (key) { if (patch[key] !== undefined) body[key] = String(patch[key] == null ? "" : patch[key]).trim(); });
    try {
      var rows = await rest("clubs?id=eq." + encodeURIComponent(u.id), { method: "PATCH", body: body, prefer: "return=representation" });
      if (!rows || !rows.length) throw mfError("Your profile could not be updated.", "404");
      return rows[0];
    } catch (e) {
      if (isDuplicate(e)) throw mfError("That name is already taken. Try another.", "23505", e.status);
      throw e;
    }
  }

  async function liveUpdatePhone(phoneRaw) {
    var u = requireAuth();
    var phone = normalizePakPhone(phoneRaw);
    if (!phone) throw mfError("Enter a valid Pakistani mobile number, like 0300 1234567.", "23514");
    var rows = await rest("club_private?id=eq." + encodeURIComponent(u.id), { method: "PATCH", body: { phone: phone }, prefer: "return=representation" });
    if (!rows || !rows.length) {
      await rest("club_private", { method: "POST", body: { id: u.id, phone: phone }, prefer: "return=minimal" });
    }
    return phone;
  }

  /* ---------------------------------------------------------------- live reads */

  async function listSafe(path, fallback) {
    try { return await rest(path); } catch (e) { if (isMissingRelation(e)) return fallback; throw e; }
  }

  async function liveResultsLoad() {
    try {
      var rows = await rest("results?select=id,challenge_id,from_club,to_club,day,from_goals,to_goals,scorers,motm,created_at,updated_at&order=day.desc,created_at.desc&limit=60");
      return { rows: rows || [], missing: "" };
    } catch (e) {
      if (isMissingRelation(e)) return { rows: [], missing: "results" };
      // Older databases may not have the updated_at column yet.
      try {
        var legacyRows = await rest("results?select=id,challenge_id,from_club,to_club,day,from_goals,to_goals,scorers,motm,created_at&order=day.desc,created_at.desc&limit=60");
        return { rows: legacyRows || [], missing: "" };
      } catch (e2) {
        if (isMissingRelation(e2)) return { rows: [], missing: "results" };
        return { rows: [], missing: "" };
      }
    }
  }

  async function liveBoardLoad() {
    var missing = "";
    var resultsP = liveResultsLoad().then(function (r) { missing = r.missing; return r.rows; });
    var fixturesP = listSafe("public_fixtures?select=id,home_club,away_club,home_name,away_name,slot_id,day,time,venue,address,city,finalised,team_a_name,team_b_name,team_a_logo,team_b_logo&order=day.asc,time.asc&limit=60", null)
      .then(function (v) { if (v === null) { if (!missing) missing = "fixtures"; return []; } return v; })
      .catch(function () { if (!missing) missing = "fixtures"; return []; });
    var arr = await Promise.all([
      rest("clubs?select=id,name,city,kind,address,price,contact,created_at&order=created_at.asc&limit=2000"),
      rest("slots?select=id,club_id,day,time,note,taken,created_at&order=day.asc,time.asc&limit=3000"),
      resultsP,
      fixturesP
    ]);
    setupWarning = missing === "results" ? "results" : (missing === "fixtures" ? "fixtures" : "");
    return { clubs: arr[0] || [], slots: arr[1] || [], results: arr[2] || [], fixtures: arr[3] || [] };
  }

  function isAdminEmail(email) {
    var admin = String(cfg.ADMIN_EMAIL || "").trim().toLowerCase();
    return admin !== "" && String(email || "").trim().toLowerCase() === admin;
  }

  async function liveMeLoad() {
    var u = requireAuth();
    var enc = encodeURIComponent(u.id);
    var admin = isAdminEmail(u.email);
    var paymentPath = admin
      ? "payments?select=id,club_id,plan,amount,txn,sender,status,created_at&order=created_at.desc&limit=500"
      : "payments?select=id,club_id,plan,amount,txn,sender,status,created_at&club_id=eq." + enc + "&order=created_at.desc&limit=100";
    var r = await Promise.all([
      listSafe("club_private?select=phone&id=eq." + enc + "&limit=1", []),
      listSafe("subs?select=id,plan,until&id=eq." + enc + "&limit=1", []),
      listSafe("challenges?select=id,from_club,to_club,slot_id,message,status,created_at&or=(from_club.eq." + enc + ",to_club.eq." + enc + ")&order=created_at.desc&limit=500", []),
      listSafe("bookings?select=id,club_id,ground_id,slot_id,message,status,created_at&or=(club_id.eq." + enc + ",ground_id.eq." + enc + ")&order=created_at.desc&limit=500", []),
      listSafe(paymentPath, []),
      listSafe("match_details?select=*&order=updated_at.desc&limit=200", [])
    ]);
    return {
      phone: r[0] && r[0][0] ? r[0][0].phone : "",
      sub: r[1] && r[1][0] ? r[1][0] : null,
      challenges: r[2] || [],
      bookings: r[3] || [],
      payments: r[4] || [],
      match_details: r[5] || []
    };
  }

  async function liveContactsGet(ids) {
    if (!session || !session.user) return {};
    var clean = [];
    (ids || []).forEach(function (id) {
      if (typeof id === "string" && /^[a-zA-Z0-9-]+$/.test(id) && clean.indexOf(id) === -1) clean.push(id);
    });
    if (!clean.length) return {};
    try {
      var rows = await rest("club_private?select=id,phone&id=in.(" + clean.join(",") + ")&limit=" + clean.length);
      var out = {};
      (rows || []).forEach(function (r) { if (r && r.id) out[r.id] = r.phone; });
      return out;
    } catch (e) { return {}; }
  }

  /* ----------------------------------------------------------------- live write */

  async function liveSlotCreate(payload) {
    var u = requireAuth();
    var rows = await rest("slots", {
      method: "POST",
      body: { club_id: u.id, day: payload.day, time: payload.time, note: payload.note || "", taken: false },
      prefer: "return=representation"
    });
    return rows && rows[0];
  }

  async function liveSlotUpdate(id, payload) {
    var u = requireAuth();
    var rows = await rest("slots?id=eq." + encodeURIComponent(id) + "&club_id=eq." + encodeURIComponent(u.id) + "&taken=eq.false", {
      method: "PATCH",
      body: { day: payload.day, time: payload.time, note: payload.note || "" },
      prefer: "return=representation"
    });
    if (!rows || !rows.length) throw mfError("This slot is booked or no longer exists.", "P0001");
    return rows[0];
  }

  async function liveSlotRemove(id) {
    var u = requireAuth();
    var rows = await rest("slots?id=eq." + encodeURIComponent(id) + "&club_id=eq." + encodeURIComponent(u.id) + "&taken=eq.false", {
      method: "DELETE",
      prefer: "return=representation"
    });
    if (!rows || !rows.length) throw mfError("Booked slots cannot be deleted.", "P0001");
    return true;
  }

  async function liveChallengeCreate(payload) {
    var u = requireAuth();
    try {
      var rows = await rest("challenges", {
        method: "POST",
        body: { from_club: u.id, to_club: payload.to_club, slot_id: payload.slot_id, message: payload.message || "", status: "pending" },
        prefer: "return=representation"
      });
      return rows && rows[0];
    } catch (e) {
      if (isDuplicate(e)) throw mfError("You have already challenged for this slot.", "23505", e.status);
      throw e;
    }
  }

  async function liveChallengeRespond(id, status) {
    var u = requireAuth();
    var rows = await rest("challenges?id=eq." + encodeURIComponent(id) + "&to_club=eq." + encodeURIComponent(u.id) + "&status=eq.pending", {
      method: "PATCH",
      body: { status: status },
      prefer: "return=representation"
    });
    if (!rows || !rows.length) throw mfError("This challenge has already been answered.", "P0001");
    return rows[0];
  }

  async function liveChallengeCancel(id) {
    var u = requireAuth();
    var rows = await rest("challenges?id=eq." + encodeURIComponent(id) + "&from_club=eq." + encodeURIComponent(u.id) + "&status=eq.pending", {
      method: "DELETE",
      prefer: "return=representation"
    });
    if (!rows || !rows.length) throw mfError("Only pending challenges can be cancelled.", "P0001");
    return true;
  }

  async function liveBookingCreate(payload) {
    var u = requireAuth();
    try {
      var rows = await rest("bookings", {
        method: "POST",
        body: { club_id: u.id, ground_id: payload.ground_id, slot_id: payload.slot_id, message: payload.message || "", status: "pending" },
        prefer: "return=representation"
      });
      return rows && rows[0];
    } catch (e) {
      if (isDuplicate(e)) throw mfError("You have already requested this slot.", "23505", e.status);
      throw e;
    }
  }

  async function liveBookingRespond(id, status) {
    var u = requireAuth();
    var rows = await rest("bookings?id=eq." + encodeURIComponent(id) + "&ground_id=eq." + encodeURIComponent(u.id) + "&status=eq.pending", {
      method: "PATCH",
      body: { status: status },
      prefer: "return=representation"
    });
    if (!rows || !rows.length) throw mfError("This request has already been answered.", "P0001");
    return rows[0];
  }

  async function liveBookingCancel(id) {
    var u = requireAuth();
    var rows = await rest("bookings?id=eq." + encodeURIComponent(id) + "&club_id=eq." + encodeURIComponent(u.id) + "&status=eq.pending", {
      method: "DELETE",
      prefer: "return=representation"
    });
    if (!rows || !rows.length) throw mfError("Only pending requests can be cancelled.", "P0001");
    return true;
  }

  async function livePaymentCreate(payload) {
    var u = requireAuth();
    try {
      var rows = await rest("payments", {
        method: "POST",
        body: { club_id: u.id, plan: payload.plan, amount: payload.amount, txn: payload.txn, sender: payload.sender, status: "pending" },
        prefer: "return=representation"
      });
      return rows && rows[0];
    } catch (e) {
      if (isDuplicate(e)) throw mfError("That transaction ID has already been submitted.", "23505", e.status);
      throw e;
    }
  }

  async function livePaymentReview(id, status) {
    requireAuth();
    var rows = await rest("payments?id=eq." + encodeURIComponent(id) + "&status=eq.pending", {
      method: "PATCH",
      body: { status: status },
      prefer: "return=representation"
    });
    if (!rows || !rows.length) throw mfError("This payment has already been reviewed, or you do not have admin access.", "P0001");
    return rows[0];
  }

  async function liveResultSave(existingId, payload) {
    var u = requireAuth();
    try {
      if (existingId) {
        var rows = await rest("results?id=eq." + encodeURIComponent(existingId) + "&challenge_id=eq." + encodeURIComponent(payload.challenge_id), {
          method: "PATCH",
          body: { from_goals: payload.from_goals, to_goals: payload.to_goals, scorers: payload.scorers || "", motm: payload.motm || "" },
          prefer: "return=representation"
        });
        if (!rows || !rows.length) throw mfError("You cannot edit this result.", "42501");
        return rows[0];
      }
      var inserted = await rest("results", {
        method: "POST",
        body: {
          challenge_id: payload.challenge_id,
          from_club: payload.from_club,
          to_club: payload.to_club,
          day: payload.day,
          from_goals: payload.from_goals,
          to_goals: payload.to_goals,
          scorers: payload.scorers || "",
          motm: payload.motm || "",
          entered_by: u.id
        },
        prefer: "return=representation"
      });
      return inserted && inserted[0];
    } catch (e) {
      if (isDuplicate(e)) throw mfError("A result already exists for this match. Refresh and edit it.", "23505", e.status);
      throw e;
    }
  }

  async function liveMatchSave(payload) {
    requireAuth();
    payload = payload || {};
    if (!payload.challenge_id) throw mfError("Choose an accepted match first.", "validation");
    var body = { challenge_id: payload.challenge_id };
    ["team_a_name", "team_a_logo", "team_a_phone", "team_a_location", "team_b_name", "team_b_logo", "team_b_phone", "team_b_location", "preferred_day", "preferred_time", "squad_a", "squad_b", "status"].forEach(function (k) {
      if (payload[k] !== undefined) body[k] = payload[k];
    });
    ["squad_a", "squad_b"].forEach(function (k) { if (body[k] !== undefined && !Array.isArray(body[k])) body[k] = []; });
    try {
      var rows = await rest("match_details?on_conflict=challenge_id", {
        method: "POST",
        body: body,
        prefer: "resolution=merge-duplicates,return=representation"
      });
      var row = Array.isArray(rows) ? rows[0] : rows;
      if (!row) throw mfError("Could not save the match details.", "unavailable");
      return row;
    } catch (e) {
      if (isMissingRelation(e) || e.code === "PGRST205") throw mfError("Match finalisation isn't enabled yet. Run the updated supabase-secure.sql in Supabase.", "setup");
      throw e;
    }
  }

  async function liveMatchFinalize(payload) {
    requireAuth();
    payload = payload || {};
    var body = {
      p_challenge_id: payload.challenge_id || null,
      p_slot_id: payload.slot_id || null,
      p_ground_name: payload.ground_name || null,
      p_ground_address: payload.ground_address || null,
      p_day: payload.day || null,
      p_time: payload.time || null,
      p_ground_price: payload.ground_price || null,
      p_price_original: Number(payload.price_original) || 0,
      p_team_a_name: payload.team_a_name || null,
      p_team_a_logo: payload.team_a_logo || null,
      p_team_a_phone: payload.team_a_phone || null,
      p_team_a_location: payload.team_a_location || null,
      p_team_b_name: payload.team_b_name || null,
      p_team_b_logo: payload.team_b_logo || null,
      p_team_b_phone: payload.team_b_phone || null,
      p_team_b_location: payload.team_b_location || null,
      p_preferred_day: payload.preferred_day || null,
      p_preferred_time: payload.preferred_time || null
    };
    try {
      var data = await rest("rpc/finalize_match", { method: "POST", body: body });
      if (data && typeof data === "object" && data.ok === false) throw mfError(data.message || "Could not finalise the match ground.", "P0001");
      return data && data.match_details ? data.match_details : data;
    } catch (e) {
      if (isMissingRelation(e) || e.code === "PGRST202" || e.code === "PGRST205") throw mfError("Match finalisation isn't enabled yet. Run the updated supabase-secure.sql in Supabase.", "setup");
      throw e;
    }
  }

  var live = {
    auth: {
      signUp: liveSignUp,
      signIn: liveSignIn,
      signOut: liveSignOut,
      resetPassword: liveResetPassword,
      updatePassword: liveUpdatePassword,
      getUser: function () { return Promise.resolve(session && session.user ? { id: session.user.id, email: session.user.email } : null); }
    },
    clubs: { createProfile: liveCreateProfile, updateMine: liveUpdateMine, updatePhone: liveUpdatePhone },
    board: { load: liveBoardLoad },
    me: { load: liveMeLoad },
    contacts: { get: liveContactsGet },
    slots: { create: liveSlotCreate, update: liveSlotUpdate, remove: liveSlotRemove },
    challenges: { create: liveChallengeCreate, respond: liveChallengeRespond, cancel: liveChallengeCancel },
    bookings: { create: liveBookingCreate, respond: liveBookingRespond, cancel: liveBookingCancel },
    payments: { create: livePaymentCreate, review: livePaymentReview },
    results: { save: liveResultSave },
    matches: { save: liveMatchSave, finalize: liveMatchFinalize }
  };

  /* ------------------------------------------------------------------ public */

  function call(ns, fn, args) {
    var target = impl();
    if (!target || !target[ns] || typeof target[ns][fn] !== "function") {
      return Promise.reject(mfError("This action is not available right now.", "unavailable"));
    }
    try { return Promise.resolve(target[ns][fn].apply(target[ns], args || [])); }
    catch (e) { return Promise.reject(e); }
  }

  return {
    init: init,
    get mode() { return mode; },
    get setupWarning() { return setupWarning; },
    isDemo: function () { return mode === "demo"; },
    config: cfg,
    demoAccounts: function () {
      if (mode !== "demo" || !window.MF_DEMO) return [];
      return (window.MF_DEMO.SEED_ACCOUNTS || []).map(function (a) { return { label: a.label, email: a.email, password: window.MF_DEMO.SEED_PASSWORD }; });
    },
    resetDemo: function () {
      if (mode !== "demo" || !window.MF_DEMO) return Promise.resolve(false);
      window.MF_DEMO.reset();
      return Promise.resolve(true);
    },
    auth: {
      signUp: function (email, password) { return call("auth", "signUp", [email, password]); },
      signIn: function (email, password) { return call("auth", "signIn", [email, password]); },
      signOut: function () { return call("auth", "signOut", []); },
      getUser: function () { return call("auth", "getUser", []); },
      /* Demo keeps the email in a closure so updatePassword can find the account. */
      resetPassword: function (email) {
        resetEmail = String(email || "").trim().toLowerCase();
        return call("auth", "resetPassword", [email]);
      },
      updatePassword: function (password) {
        if (mode === "demo") return call("auth", "updatePassword", [resetEmail, password]);
        return call("auth", "updatePassword", [password]);
      },
      isRecovery: function () { return mode === "live" && recovery; },
      recoveryNote: function () { return recoveryEmail; },
      clearRecovery: function () { recovery = false; recoveryEmail = ""; },
      clearResetEmail: function () { resetEmail = ""; }
    },
    clubs: {
      createProfile: function (payload) { return call("clubs", "createProfile", [payload]); },
      updateMine: function (patch) { return call("clubs", "updateMine", [patch]); },
      updatePhone: function (phone) { return call("clubs", "updatePhone", [phone]); }
    },
    board: { load: function () { return call("board", "load", []); } },
    me: { load: function () { return call("me", "load", []); } },
    contacts: { get: function (ids) { return call("contacts", "get", [ids]); } },
    slots: {
      create: function (payload) { return call("slots", "create", [payload]); },
      update: function (id, payload) { return call("slots", "update", [id, payload]); },
      remove: function (id) { return call("slots", "remove", [id]); }
    },
    challenges: {
      create: function (payload) { return call("challenges", "create", [payload]); },
      respond: function (id, status) { return call("challenges", "respond", [id, status]); },
      cancel: function (id) { return call("challenges", "cancel", [id]); }
    },
    bookings: {
      create: function (payload) { return call("bookings", "create", [payload]); },
      respond: function (id, status) { return call("bookings", "respond", [id, status]); },
      cancel: function (id) { return call("bookings", "cancel", [id]); }
    },
    payments: {
      create: function (payload) { return call("payments", "create", [payload]); },
      review: function (id, status) { return call("payments", "review", [id, status]); }
    },
    results: { save: function (existingId, payload) { return call("results", "save", [existingId, payload]); } },
    matches: {
      save: function (payload) { return call("matches", "save", [payload]); },
      finalize: function (payload) { return call("matches", "finalize", [payload]); }
    },
    isAdminEmail: isAdminEmail,
    normalizePakPhone: normalizePakPhone
  };
})();
