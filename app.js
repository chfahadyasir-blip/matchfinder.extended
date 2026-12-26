/*
 * matchfinder® — application controller
 * ---------------------------------------------------------------------------
 * Plain browser JavaScript. No frameworks, no build step, no inline handlers.
 * All DOM is built with createElement / textContent — never raw HTML strings.
 *
 * Views: find · grounds · agent · matches · club · inbox · plans · admin
 * Data:  window.MF_API (Supabase in live mode, localStorage in demo mode)
 * AI:    window.MF_AGENT  ·  Posters: window.MF_POSTER  ·  Hero: js/hero3d.js
 */
(function () {
  console.log("app.js loaded");
  "use strict";

  var API = window.MF_API;
  var CFG = window.MF_CONFIG || {};
  if (!API) return;

  var VIEWS = ["find", "grounds", "leaderboard", "agent", "matches", "club", "inbox", "plans", "admin"];
  var PENDING_KEY = "mf_pending_profile_v1";
  var TITLES = {
    find: "matchfinder® — Find a match. Book a ground. Play tonight.",
    grounds: "Grounds — matchfinder®",
    leaderboard: "Leaderboard & Top 8 Tournament — matchfinder®",
    agent: "Match AI — matchfinder®",
    matches: "Matches & results — matchfinder®",
    club: "My club — matchfinder®",
    inbox: "Inbox — matchfinder®",
    plans: "Plans & billing — matchfinder®",
    admin: "Payment admin — matchfinder®"
  };
  var DEFAULT_TITLE = TITLES.find;

  var state = {
    ready: false,
    loading: true,
    boardError: "",
    user: null,
    myClub: null,
    phone: "",
    sub: null,
    challenges: [],
    bookings: [],
    payments: [],
    clubs: [],
    slots: [],
    results: [],
    fixtures: [],
    matchDetails: [],
    contacts: {},
    isAdmin: false,
    isPro: false,
    plan: null,
    view: "find",
    inboxTab: "incoming",
    editingProfile: false,
    pendingIntent: null,
    checkoutPlan: "",
    challengeTarget: null,
    bookingTarget: null,
    slotEditingId: null,
    resultEditing: null,
    finalise: null,
    confirmOnOk: null,
    confirmBusy: false,
    authMode: "reg",
    authBusy: false
  };

  var els = {};
  var confirmErrorDefault = "";
  var agentMounted = false;
  var agentKey = "";

  /* ==========================================================================
     DOM helpers
     ========================================================================== */

  function $(id) { return document.getElementById(id); }

  function append(node, children) {
    if (children === null || children === undefined || children === false) return;
    if (Array.isArray(children)) { children.forEach(function (c) { append(node, c); }); return; }
    if (children instanceof Node) { node.appendChild(children); return; }
    node.appendChild(document.createTextNode(String(children)));
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "value") node.value = v;
        else if (k === "checked") node.checked = !!v;
        else if (k === "selected") node.selected = !!v;
        else if (k === "dataset") Object.keys(v).forEach(function (dk) { node.dataset[dk] = v[dk]; });
        else if (k === "onClick" && typeof v === "function") node.addEventListener("click", v);
        else if (k === "onInput" && typeof v === "function") node.addEventListener("input", v);
        else if (k === "onChange" && typeof v === "function") node.addEventListener("change", v);
        else if (v === true) node.setAttribute(k, "");
        else node.setAttribute(k, String(v));
      });
    }
    append(node, children);
    return node;
  }

  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function setChildren(node, children) { if (!node) return; clear(node); append(node, children); }

  function icon(name, cls) {
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "icon" + (cls ? " " + cls : ""));
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var use = document.createElementNS(NS, "use");
    use.setAttribute("href", "#i-" + name);
    svg.appendChild(use);
    return svg;
  }

  function button(opts) {
    var size = opts.size ? " btn-" + opts.size : "";
    var cls = "btn btn-" + (opts.tone || "dark") + size + (opts.block ? " btn-block" : "") + (opts.className ? " " + opts.className : "");
    var b = el("button", { type: "button", class: cls });
    if (opts.icon) b.appendChild(icon(opts.icon));
    b.appendChild(el("span", { text: opts.label }));
    if (opts.disabled) b.disabled = true;
    if (typeof opts.onClick === "function") b.addEventListener("click", opts.onClick);
    return b;
  }

  function waButton(phone, text, label, size) {
    var a = el("a", {
      class: "btn btn-wa btn-" + (size || "sm"),
      href: waLink(phone, text),
      target: "_blank",
      rel: "noopener"
    }, [icon("whatsapp"), el("span", { text: label || "WhatsApp" })]);
    return a;
  }

  function toast(message, kind) {
    var box = $("toasts");
    if (!box) return;
    var tone = kind === "error" ? "error" : kind === "info" ? "info" : "ok";
    var ic = tone === "error" ? "x" : tone === "info" ? "info" : "check";
    var node = el("div", { class: "toast" + (tone === "ok" ? "" : " toast--" + tone), role: tone === "error" ? "alert" : "status" }, [
      icon(ic),
      el("span", { text: String(message || "") })
    ]);
    while (box.children.length >= 4) box.removeChild(box.firstChild);
    box.appendChild(node);
    var timer = setTimeout(function () {
      node.classList.add("is-leaving");
      setTimeout(function () { if (node.parentNode === box) box.removeChild(node); }, 240);
    }, tone === "error" ? 5600 : 4400);
    node.addEventListener("click", function () {
      clearTimeout(timer);
      if (node.parentNode === box) box.removeChild(node);
    });
  }

  function errMsg(err, fallback) {
    if (err && typeof err.message === "string" && err.message.trim()) return err.message;
    if (typeof err === "string" && err.trim()) return err;
    return fallback || "Something went wrong. Please try again.";
  }

  function withBtnLoading(btn, fn) {
    if (btn && btn.classList.contains("is-loading")) return Promise.resolve();
    if (btn) { btn.classList.add("is-loading"); btn.setAttribute("aria-busy", "true"); }
    var done = function () {
      if (btn) { btn.classList.remove("is-loading"); btn.removeAttribute("aria-busy"); }
    };
    return Promise.resolve().then(fn).then(function (v) { done(); return v; }, function (e) { done(); throw e; });
  }

  function setFormMessage(node, msg, opts) {
    if (!node) return;
    opts = opts || {};
    clear(node);
    node.hidden = false;
    node.classList.toggle("is-ok", !!opts.ok);
    append(node, msg);
    if (opts.linkLabel && typeof opts.onLink === "function") {
      append(node, " ");
      var link = el("button", { type: "button", class: "link-btn", text: opts.linkLabel });
      link.addEventListener("click", opts.onLink);
      node.appendChild(link);
    }
  }

  function hideFormMessage(node) {
    if (!node) return;
    node.hidden = true;
    node.classList.remove("is-ok");
    clear(node);
  }

  /* ---------------------------------------------------------------- dialogs */

  function openDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    syncBodyScroll();
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === "function") { if (dialog.open) dialog.close(); }
    else dialog.removeAttribute("open");
    syncBodyScroll();
  }

  function syncBodyScroll() {
    var open = document.querySelectorAll("dialog[open]").length;
    document.body.classList.toggle("no-scroll", open > 0);
  }

  function askConfirm(opts) {
    opts = opts || {};
    var dlg = els.confirmDialog;
    if (!dlg) return;
    state.confirmOnOk = typeof opts.onOk === "function" ? opts.onOk : null;
    state.confirmBusy = false;
    confirmErrorDefault = "";
    hideFormMessage(els.confirmError);
    els.confirmTitle.textContent = opts.title || "Are you sure?";
    els.confirmText.textContent = opts.text || "";
    var tone = opts.tone === "danger" ? "danger" : opts.tone === "info" ? "info" : "lime";
    var iconName = opts.icon || (tone === "danger" ? "trash" : tone === "info" ? "info" : "check");
    clear(els.confirmIcon);
    els.confirmIcon.className = "confirm-icon" + (tone === "danger" ? " is-danger" : tone === "info" ? " is-info" : "");
    els.confirmIcon.appendChild(icon(iconName));
    els.confirmOk.className = "btn " + (tone === "danger" ? "btn-danger" : tone === "info" ? "btn-dark" : "btn-lime");
    els.confirmOk.textContent = opts.okLabel || "Confirm";
    els.confirmOk.disabled = false;
    els.confirmOk.classList.remove("is-loading");
    els.confirmCancel.textContent = opts.cancelLabel || "Cancel";
    els.confirmCancel.disabled = false;
    els.confirmCancel.hidden = opts.hideCancel === true;
    openDialog(dlg);
    try { els.confirmCancel.hidden ? els.confirmOk.focus() : els.confirmCancel.focus(); } catch (e) { /* ignore */ }
  }

  function handleConfirmOk() {
    if (!state.confirmOnOk || state.confirmBusy) return;
    var fn = state.confirmOnOk;
    state.confirmBusy = true;
    hideFormMessage(els.confirmError);
    els.confirmOk.classList.add("is-loading");
    els.confirmCancel.disabled = true;
    Promise.resolve().then(fn).then(function () {
      state.confirmBusy = false;
      state.confirmOnOk = null;
      els.confirmOk.classList.remove("is-loading");
      els.confirmCancel.disabled = false;
      closeDialog(els.confirmDialog);
    }, function (err) {
      state.confirmBusy = false;
      els.confirmOk.classList.remove("is-loading");
      els.confirmCancel.disabled = false;
      setFormMessage(els.confirmError, errMsg(err, "That action could not be completed."));
    });
  }

  /* ------------------------------------------------------------ date & time */

  var DOWS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var DOW_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MON_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  function pad2(n) { return String(n).padStart(2, "0"); }

  function todayPK() {
    return new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function parseDay(day) {
    var p = String(day || "").split("-");
    if (p.length !== 3) return new Date(Date.UTC(2026, 0, 1));
    return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
  }
  function addDays(day, n) {
    var d = parseDay(day);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function diffDays(a, b) { return Math.round((parseDay(a) - parseDay(b)) / 86400000); }
  function dayInfo(day) {
    var d = parseDay(day);
    var idx = d.getUTCDay();
    return {
      dow: DOWS[idx], dowLong: DOW_FULL[idx],
      num: d.getUTCDate(), mon: MONS[d.getUTCMonth()], monLong: MON_FULL[d.getUTCMonth()],
      year: d.getUTCFullYear(),
      short: DOWS[idx] + " " + d.getUTCDate() + " " + MONS[d.getUTCMonth()]
    };
  }
  function dayRel(day) {
    var t = todayPK();
    if (day === t) return "Today";
    if (day === addDays(t, 1)) return "Tomorrow";
    if (day === addDays(t, -1)) return "Yesterday";
    var info = dayInfo(day);
    var y = info.year !== parseDay(t).getUTCFullYear() ? " " + info.year : "";
    return info.dowLong + " " + info.num + " " + info.mon + y;
  }
  function dayFull(day) {
    if (!day) return "";
    var i = dayInfo(day);
    return i.dowLong + " " + i.num + " " + i.monLong + " " + i.year;
  }
  function toMin(time) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(time || ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  }
  function timeLabel(time) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(time || ""));
    if (!m) return String(time || "");
    var h = Number(m[1]);
    var suffix = h >= 12 ? "PM" : "AM";
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ":" + m[2] + " " + suffix;
  }
  function pkNowMinutes() {
    var pk = new Date(Date.now() + 5 * 3600 * 1000);
    return pk.getUTCHours() * 60 + pk.getUTCMinutes();
  }
  function isPastSlot(slot) {
    if (!slot) return true;
    var today = todayPK();
    if (slot.day < today) return true;
    if (slot.day === today && toMin(slot.time) <= pkNowMinutes()) return true;
    return false;
  }
  function normalizeTimeInput(value) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(value || ""));
    if (!m) return "";
    var h = Number(m[1]), mi = Number(m[2]);
    if (h < 0 || h > 23 || mi < 0 || mi > 59) return "";
    return pad2(h) + ":" + pad2(mi);
  }
  function formatDateTime(iso) {
    var t = Date.parse(iso);
    if (!Number.isFinite(t)) return "—";
    var d = new Date(t + 5 * 3600 * 1000);
    var day = d.toISOString().slice(0, 10);
    var info = dayInfo(day);
    var h = d.getUTCHours(), mi = d.getUTCMinutes();
    var suffix = h >= 12 ? "PM" : "AM";
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return info.num + " " + info.mon + " " + info.year + " · " + h12 + ":" + pad2(mi) + " " + suffix;
  }

  /* ------------------------------------------------------- phone / money / misc */

  function formatPhone(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.length === 11 && d.indexOf("03") === 0) return d.slice(0, 4) + " " + d.slice(4);
    return String(phone || "");
  }
  function waLink(phone, text) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.length === 11 && d.indexOf("03") === 0) d = "92" + d.slice(1);
    return "https://wa.me/" + d + "?text=" + encodeURIComponent(text || "");
  }
  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "MF";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  function formatRs(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) return "Rs 0";
    return "Rs " + v.toLocaleString("en-US");
  }
  function plural(n, one, many) { return n === 1 ? one : (many || one + "s"); }
  function freeLimit() {
    var n = Number(CFG.FREE_CHALLENGES);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function planById(id) {
    var plans = CFG.PLANS || [];
    for (var i = 0; i < plans.length; i++) if (plans[i].id === id) return plans[i];
    return null;
  }
  function freePlan() {
    return planById("free") || { id: "free", name: "Free", price: 0, days: 0, matchLimit: 0, groundDiscountPct: 0, ai: false, demoOnly: true };
  }
  function activePlan() {
    if (!state.user) return freePlan();
    if (state.isAdmin) return planById("pro") || freePlan();
    var p = state.sub && state.sub.plan ? planById(state.sub.plan) : null;
    if (p && p.id !== "free" && state.sub.until && state.sub.until >= todayPK()) return p;
    return freePlan();
  }
  function planIsPaid(p) { return !!(p && p.id !== "free" && Number(p.price) > 0); }
  function planMatchLimit(p) {
    var n = Number(p && p.matchLimit);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function planDiscount(p) {
    var n = Number(p && p.groundDiscountPct);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function planDisplayName(id) {
    var p = planById(id);
    if (!p) return String(id || "Plan");
    return p.name + (p.price > 0 ? " · " + p.days + " days" : "");
  }
  function planShortName(id) {
    var p = planById(id);
    return p ? p.name : String(id || "Plan");
  }
  function planLabel() {
    if (state.isAdmin) return "Admin";
    if (!state.user) return "";
    var p = activePlan();
    if (planIsPaid(p)) return p.name + " plan";
    return "Free demo";
  }
  function upgradePlanId() {
    var pro = planById("pro");
    return pro ? pro.id : "starter";
  }
  function monthlyChallengeCount() {
    if (!state.user) return 0;
    var pk = new Date(Date.now() + 5 * 3600 * 1000);
    var start = Date.UTC(pk.getUTCFullYear(), pk.getUTCMonth(), 1) - 5 * 3600 * 1000;
    var end = Date.UTC(pk.getUTCFullYear(), pk.getUTCMonth() + 1, 1) - 5 * 3600 * 1000;
    return state.challenges.filter(function (c) {
      if (c.from_club !== state.user.id) return false;
      var t = Date.parse(c.created_at);
      return Number.isFinite(t) && t >= start && t < end;
    }).length;
  }
  function subDaysLeft() {
    if (!state.sub || !state.sub.until) return 0;
    return Math.max(0, diffDays(state.sub.until, todayPK()));
  }
  function payIsPlaceholder() {
    var pay = CFG.PAY || {};
    return !pay.account || !pay.name || /X{4,}/i.test(String(pay.account)) || /your account title/i.test(String(pay.name));
  }
  function slugText(text) {
    return String(text || "club").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "club";
  }

  /* ==========================================================================
     Derived data
     ========================================================================== */

  function rebuildMaps() {
    var cm = {}, sm = {}, rc = {};
    state.clubs.forEach(function (c) { if (c && c.id) cm[c.id] = c; });
    state.slots.forEach(function (s) { if (s && s.id) sm[s.id] = s; });
    state.results.forEach(function (r) { if (r && r.challenge_id) rc[r.challenge_id] = r; });
    state.clubMap = cm;
    state.slotMap = sm;
    state.resultByChallenge = rc;
  }
  function clubById(id) { return (state.clubMap && state.clubMap[id]) || state.clubs.filter(function (c) { return c.id === id; })[0] || null; }
  function slotById(id) { return (state.slotMap && state.slotMap[id]) || state.slots.filter(function (s) { return s.id === id; })[0] || null; }
  function resultForChallenge(id) { return (state.resultByChallenge && state.resultByChallenge[id]) || state.results.filter(function (r) { return r.challenge_id === id; })[0] || null; }

  function applyMe(me) {
    state.phone = (me && me.phone) || "";
    state.sub = (me && me.sub) || null;
    state.challenges = (me && me.challenges) || [];
    state.bookings = (me && me.bookings) || [];
    state.payments = (me && me.payments) || [];
    state.matchDetails = (me && me.match_details) || [];
  }
  function clearMe() {
    state.phone = "";
    state.sub = null;
    state.challenges = [];
    state.bookings = [];
    state.payments = [];
    state.matchDetails = [];
    state.contacts = {};
  }
  function syncDerived() {
    state.myClub = state.user ? clubById(state.user.id) : null;
    state.isAdmin = !!state.user && API.isAdminEmail(state.user.email);
    var plan = activePlan();
    state.plan = plan;
    state.isPro = !!(state.user && planIsPaid(plan));
  }
  function matchDetailsFor(challengeId) {
    if (!challengeId) return null;
    return state.matchDetails.filter(function (d) { return d && d.challenge_id === challengeId; })[0] || null;
  }

  async function loadUnlockedContacts() {
    if (!state.user) { state.contacts = {}; return; }
    var myId = state.user.id;
    var ids = [];
    state.challenges.forEach(function (c) {
      if (c.status !== "accepted") return;
      var other = c.from_club === myId ? c.to_club : c.from_club;
      if (other && other !== myId) ids.push(other);
    });
    state.bookings.forEach(function (b) {
      if (b.status !== "accepted") return;
      var other = b.club_id === myId ? b.ground_id : b.club_id;
      if (other && other !== myId) ids.push(other);
    });
    ids = ids.filter(function (v, i) { return ids.indexOf(v) === i; });
    if (!ids.length) { state.contacts = {}; return; }
    try {
      var map = await API.contacts.get(ids);
      state.contacts = map && typeof map === "object" ? map : {};
    } catch (e) {
      state.contacts = {};
    }
  }

  async function refreshData() {
    var board = await API.board.load();
    state.clubs = (board && board.clubs) || [];
    state.slots = (board && board.slots) || [];
    state.results = (board && board.results) || [];
    state.fixtures = (board && board.fixtures) || [];
    state.boardError = "";
    rebuildMaps();
    if (state.user) {
      var me = await API.me.load();
      applyMe(me);
    } else {
      clearMe();
    }
    syncDerived();
    await loadUnlockedContacts();
  }

  /* ------------------------------------------------------ pending profile */

  function getPendingProfile() {
    try {
      var raw = window.localStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      var p = JSON.parse(raw);
      return p && p.email && p.name && p.city && p.phone ? p : null;
    } catch (e) { return null; }
  }
  function getPendingProfileFor(email) {
    var p = getPendingProfile();
    var em = String(email || "").trim().toLowerCase();
    return p && p.email === em ? p : null;
  }
  function storePendingProfile(p) {
    try { window.localStorage.setItem(PENDING_KEY, JSON.stringify(p)); } catch (e) { /* storage unavailable */ }
  }
  function clearPendingProfile() {
    try { window.localStorage.removeItem(PENDING_KEY); } catch (e) { /* ignore */ }
  }

  /* ==========================================================================
     Shared UI builders
     ========================================================================== */

  var PILL_MAP = {
    accepted: { kind: "accepted", label: "Accepted", ic: "check" },
    approved: { kind: "open", label: "Approved", ic: "check" },
    pending: { kind: "pending", label: "Pending", ic: null },
    declined: { kind: "declined", label: "Declined", ic: "x" },
    rejected: { kind: "danger", label: "Rejected", ic: "x" },
    open: { kind: "open", label: "Open", ic: null },
    taken: { kind: "ink", label: "Booked", ic: "lock" },
    expired: { kind: "declined", label: "Expired", ic: null }
  };

  function statusPill(status) {
    var m = PILL_MAP[status] || { kind: "muted", label: String(status), ic: null };
    var pill = el("span", { class: "status-pill status-pill--" + m.kind });
    if (m.ic) pill.appendChild(icon(m.ic)); else pill.appendChild(el("span", { class: "status-dot" }));
    pill.appendChild(el("span", { text: m.label }));
    return pill;
  }

  function textPill(kind, label) {
    return el("span", { class: "status-pill status-pill--" + kind }, el("span", { text: label }));
  }

  function clubAvatar(club, extra) {
    var cls = "avatar" + (extra ? " " + extra : "") + (club && club.kind === "ground" ? " avatar--ground" : "");
    return el("span", { class: cls, "aria-hidden": "true", text: initials(club ? club.name : "MF") });
  }

  function contactChip(phone) {
    return el("span", { class: "contact-chip" }, [icon("phone"), document.createTextNode(formatPhone(phone))]);
  }

  function emptyState(o) {
    var box = el("div", { class: "empty" + (o.left ? " empty--left" : "") });
    var icCls = o.tone === "lime" ? " empty-icon--lime" : o.tone === "danger" ? " empty-icon--danger" : "";
    box.appendChild(el("span", { class: "empty-icon" + icCls }, icon(o.icon || "ball")));
    box.appendChild(el("h3", { class: "empty-title", text: o.title }));
    if (o.text) box.appendChild(el("p", { class: "empty-text", text: o.text }));
    if (o.actions && o.actions.length) {
      var row = el("div", { class: "empty-actions" });
      o.actions.forEach(function (a) { row.appendChild(button(a)); });
      box.appendChild(row);
    }
    return box;
  }

  function noticeBar(text, tone, iconName) {
    return el("div", { class: "notice-bar" + (tone === "lime" ? " notice-bar--lime" : "") }, [
      icon(iconName || "info"),
      el("span", { text: text })
    ]);
  }

  function authWall(o) {
    var wall = el("div", { class: "auth-wall" }, [
      el("p", { class: "eyebrow" }, [el("span", { class: "eyebrow-mark" }), o.eyebrow || "Members"]),
      el("h2", { text: o.title }),
      el("p", { text: o.text })
    ]);
    var row = el("div", { class: "empty-actions" });
    (o.buttons || []).forEach(function (b) { row.appendChild(button(b)); });
    wall.appendChild(row);
    return wall;
  }

  function openAuthButton(label, tab) {
    return { label: label, icon: "user", tone: "lime", onClick: function () { openAuth(tab || "log"); } };
  }
  function goButton(label, view, tone, iconName) {
    return { label: label, icon: iconName, tone: tone || "dark", onClick: function () { navigate(view); } };
  }

  function slotDateBlock(day) {
    var info = dayInfo(day);
    return el("div", { class: "slot-date", "aria-hidden": "true" }, [
      el("span", { class: "slot-date-day", text: info.dow }),
      el("strong", { class: "slot-date-num", text: String(info.num) }),
      el("span", { class: "slot-date-mon", text: info.mon })
    ]);
  }

  function clubTeamLine(club, subNodes) {
    return el("div", { class: "slot-team" }, [
      clubAvatar(club),
      el("div", null, [
        el("strong", { class: "slot-name", text: club.name }),
        el("span", { class: "slot-sub" }, subNodes)
      ])
    ]);
  }

  function targetCard(slot, club) {
    var wrap = el("div");
    wrap.appendChild(el("div", { class: "target-top" }, [
      clubTeamLine(club, [icon("pin"), club.city || "Sialkot"]),
      statusPill("open")
    ]));
    var when = el("div", { class: "target-when" });
    when.appendChild(el("span", null, [icon("calendar"), dayRel(slot.day) + " · " + dayInfo(slot.day).short]));
    when.appendChild(el("span", null, [icon("clock"), timeLabel(slot.time)]));
    if (club.address) when.appendChild(el("span", null, [icon("pin"), club.address]));
    wrap.appendChild(when);
    if (slot.note) wrap.appendChild(el("div", { class: "target-note", text: slot.note }));
    return wrap;
  }

  function matchPayloadFor(club) {
    return club;
  }

  /* ==========================================================================
     Routing, header & global render
     ========================================================================== */

  function normalizeView(view) {
    var v = String(view || "").toLowerCase();
    return VIEWS.indexOf(v) !== -1 ? v : "find";
  }

  function applyView(view, opts) {
    console.log("Applying view:", view);
    opts = opts || {};
    view = normalizeView(view);
    console.log("Normalized view:", view);
    if (view === "admin" && !state.isAdmin) view = "find";
    state.view = view;
    var sections = document.querySelectorAll(".view");
    Array.prototype.forEach.call(sections, function (sec) {
      sec.hidden = sec.dataset.view !== view;
    });
    var hero = $("hero"), live = $("liveWrap");
    if (hero) hero.hidden = view !== "find";
    if (live) live.hidden = view !== "find";
    var navs = document.querySelectorAll("[data-nav]");
    Array.prototype.forEach.call(navs, function (n) {
      var active = n.dataset.nav === view;
      n.classList.toggle("is-active", active);
      if (n.classList.contains("nav-link") || n.classList.contains("tab-item")) {
        if (active) n.setAttribute("aria-current", "page"); else n.removeAttribute("aria-current");
      }
    });
    document.title = TITLES[view] || DEFAULT_TITLE;
    closeUserMenu();
    renderView(view);
    if (!opts.keepScroll) {
      try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
    }
  }

  function navigate(view) {
    view = normalizeView(view);
    if (view === "admin" && !state.isAdmin) {
      toast("Payment admin is only available to the site owner.", "error");
      view = "find";
    }
    closeUserMenu();
    var target = "#" + view;
    if (location.hash === target) {
      applyView(view);
    } else {
      location.hash = target;
      applyView(view);
    }
  }

  function routeFromHash() {
    var raw = String(location.hash || "").replace(/^#\/?/, "").split(/[?&]/)[0].toLowerCase();
    var view = VIEWS.indexOf(raw) !== -1 ? raw : "find";
    if (view === "admin" && !state.isAdmin) {
      toast("Payment admin is only available to the site owner.", "error");
      view = "find";
      try { history.replaceState(null, "", "#find"); }
      catch (e) { location.hash = "#find"; }
    }
    applyView(view);
  }

  function renderView(view) {
    if (view === "find") renderFind();
    else if (view === "grounds") renderGrounds();
    else if (view === "leaderboard") renderLeaderboard();
    else if (view === "agent") renderAgentView();
    else if (view === "matches") renderMatches();
    else if (view === "club") renderClub();
    else if (view === "inbox") renderInbox();
    else if (view === "plans") renderPlans();
    else if (view === "admin") renderAdmin();
  }

  function renderAll() {
    renderHeader();
    renderBoardChrome();
    renderMarketing();
    renderView(state.view);
  }

  function setUserMenu(open) {
    var menu = $("userDropdown"), chip = $("userChip");
    if (!menu || !chip) return;
    menu.hidden = !open;
    chip.setAttribute("aria-expanded", open ? "true" : "false");
  }
  function closeUserMenu() {
    var menu = $("userDropdown");
    if (menu && !menu.hidden) setUserMenu(false);
  }

  function inboxPendingCount() {
    if (!state.user) return 0;
    var myId = state.user.id;
    var ch = state.challenges.filter(function (c) { return c.to_club === myId && c.status === "pending"; }).length;
    var bk = state.bookings.filter(function (b) { return b.ground_id === myId && b.status === "pending"; }).length;
    return ch + bk;
  }

  function setHeroPrimaryLabel() {
    var btn = $("heroPrimaryBtn");
    if (!btn) return;
    var label = !state.user ? "Create your club" : !state.myClub ? "Finish your club setup" : "Open My club";
    setChildren(btn, [icon(state.user ? "arrow-right" : "plus"), el("span", { text: label })]);
  }

  function renderHeader() {
    var login = $("headerLoginBtn"), menu = $("userMenu");
    if (login) login.hidden = !!state.user;
    if (menu) menu.hidden = !state.user;
    var adminBtn = $("headerAdminBtn"), menuAdmin = $("menuAdminBtn");
    if (adminBtn) adminBtn.hidden = !state.isAdmin;
    if (menuAdmin) menuAdmin.hidden = !state.isAdmin;
    var badge = inboxPendingCount();
    var navCount = $("navInboxCount"), tabCount = $("tabInboxCount");
    [navCount, tabCount].forEach(function (node) {
      if (!node) return;
      if (badge > 0 && state.user) {
        node.hidden = false;
        node.textContent = badge > 99 ? "99+" : String(badge);
      } else {
        node.hidden = true;
        node.textContent = "0";
      }
    });
    if (state.user) {
      var clubName = state.myClub ? state.myClub.name : "Set up your club";
      var chipName = $("userChipName"), chipPlan = $("userChipPlan"), avatar = $("userAvatar");
      if (chipName) chipName.textContent = clubName;
      if (chipPlan) chipPlan.textContent = planLabel();
      if (avatar) {
        avatar.textContent = initials(state.myClub ? state.myClub.name : state.user.email);
        avatar.classList.toggle("avatar--ground", !!(state.myClub && state.myClub.kind === "ground"));
      }
      var menuName = $("menuName"), menuEmail = $("menuEmail"), clubLabel = $("menuClubLabel");
      if (menuName) menuName.textContent = clubName;
      if (menuEmail) menuEmail.textContent = state.user.email || "";
      if (clubLabel) clubLabel.textContent = state.myClub ? (state.myClub.kind === "ground" ? "My ground" : "My club") : "Set up your club";
    } else {
      var dropdown = $("userDropdown");
      if (dropdown) dropdown.hidden = true;
    }
    setHeroPrimaryLabel();
  }

  function renderBoardChrome() {
    // live stats
    var today = todayPK();
    var clubs = state.clubs;
    var openSlots = state.slots.filter(function (s) {
      return !s.taken && s.day >= today && state.clubMap[s.club_id];
    });
    var cities = {};
    clubs.forEach(function (c) { if (c.city) cities[String(c.city).trim().toLowerCase()] = true; });
    var values = {
      statClubs: clubs.filter(function (c) { return c.kind !== "ground"; }).length,
      statSlots: openSlots.length,
      statGrounds: clubs.filter(function (c) { return c.kind === "ground"; }).length,
      statCities: Object.keys(cities).length
    };
    Object.keys(values).forEach(function (id) {
      var node = $(id);
      if (node) node.textContent = state.loading ? "—" : values[id].toLocaleString("en-US");
    });

    // marquee (rebuilt only when the club list changes so the animation is smooth)
    var track = $("marqueeTrack");
    if (!track) return;
    var names = clubs.map(function (c) { return c.name; }).filter(Boolean).slice(0, 10);
    var filler = ["Find a match", "Book a ground", "Play tonight", "7-a-side", "11-a-side", "Floodlights", "Sialkot league", "Sialkot football"];
    var items = names.slice();
    filler.forEach(function (f) { if (items.length < 8) items.push(f); });
    var sig = items.join("|");
    if (state._marqueeSig === sig) return;
    state._marqueeSig = sig;
    clear(track);
    var group = function () {
      var g = el("div", { class: "marquee-group" });
      items.forEach(function (name) {
        g.appendChild(el("span", { class: "marquee-item" }, [
          el("span", { class: "marquee-diamond", "aria-hidden": "true" }),
          el("span", { text: name })
        ]));
      });
      return g;
    };
    track.appendChild(group());
    track.appendChild(group());
  }

  function renderSkeletonList(container, count) {
    if (!container) return;
    clear(container);
    for (var i = 0; i < count; i++) {
      container.appendChild(el("div", { class: "skeleton-card", "aria-hidden": "true" }, [
        el("div", { class: "sk-row" }, [
          el("div", { class: "sk sk-avatar" }),
          el("div", { class: "sk-stack" }, [
            el("div", { class: "sk sk-line sk-line--lg" }),
            el("div", { class: "sk sk-line sk-line--sm" })
          ]),
          el("div", { class: "sk sk-pill" })
        ]),
        el("div", { class: "sk sk-panel" }),
        el("div", { class: "sk-row" }, [
          el("div", { class: "sk sk-line sk-line--md" }),
          el("div", { class: "sk sk-pill" })
        ])
      ]));
    }
  }

  /* ==========================================================================
     Authentication
     ========================================================================== */

  function selectedAuthKind() {
    var r = document.querySelector('input[name="authKind"]:checked');
    return r && r.value === "ground" ? "ground" : "club";
  }

  function syncAuthKindCopy() {
    var ground = selectedAuthKind() === "ground";
    if (els.authNameLabel) els.authNameLabel.textContent = ground ? "Ground name" : "Club name";
    if (els.authName) els.authName.placeholder = ground ? "e.g. Model Town Arena" : "e.g. Sialkot United";
  }

  function syncAuthModeCopy() {
    var mode = state.authMode === "reset" ? "reset" : state.authMode === "log" ? "log" : "reg";
    var reg = mode === "reg", reset = mode === "reset";
    if (els.authRegFields) els.authRegFields.hidden = !reg;
    if (els.authPasswordField) els.authPasswordField.hidden = reset;
    if (els.authResetLink) els.authResetLink.hidden = mode !== "log";
    if (els.authResetNote) els.authResetNote.hidden = !reset;
    if (els.authTabReg) {
      els.authTabReg.classList.toggle("is-active", reg);
      els.authTabReg.setAttribute("aria-selected", reg ? "true" : "false");
    }
    if (els.authTabLog) {
      els.authTabLog.classList.toggle("is-active", mode === "log");
      els.authTabLog.setAttribute("aria-selected", mode === "log" ? "true" : "false");
    }
    if (els.authTabReset) {
      els.authTabReset.classList.toggle("is-active", reset);
      els.authTabReset.setAttribute("aria-selected", reset ? "true" : "false");
    }
    if (els.authSubmit) els.authSubmit.disabled = !!state.authBusy;
    if (els.authEyebrow) els.authEyebrow.textContent = reg ? "Join matchfinder" : reset ? "Account help" : "Welcome back";
    if (els.authTitle) els.authTitle.textContent = reg ? "Create your account" : reset ? "Reset your password" : "Log in to your account";
    if (els.authSubmit) setChildren(els.authSubmit, [document.createTextNode(reg ? "Create account" : reset ? "Send reset link" : "Log in"), icon(reset ? "send" : "arrow-right")]);
    if (els.authPassword) {
      els.authPassword.placeholder = reg ? "At least 8 characters" : "Your password";
      els.authPassword.autocomplete = reg ? "new-password" : "current-password";
      if (reg) els.authPassword.setAttribute("minlength", "8"); else els.authPassword.removeAttribute("minlength");
    }
    if (els.authFineprint) {
      els.authFineprint.textContent = reg
        ? "By creating an account you agree to keep fixtures fair and show up to agreed matches. Your phone number is stored privately and shared only with teams or clubs you have an accepted match or booking with."
        : reset
          ? "Enter the email you signed up with. We'll send a secure link to choose a new password. Free accounts are demo previews — paid plans let you hold Sialkot matches."
          : "Use the email and password you signed up with. Phone numbers stay private and only unlock after a challenge or ground request is accepted.";
    }
    syncAuthKindCopy();
  }

  function setAuthMode(mode) {
    state.authMode = mode === "log" ? "log" : mode === "reset" ? "reset" : "reg";
    syncAuthModeCopy();
    hideFormMessage(els.authError);
  }

  function resetAuthForm() {
    if (!els.authForm) return;
    els.authForm.reset();
    if (els.authPassword) els.authPassword.type = "password";
    if (els.authPwToggle) {
      els.authPwToggle.textContent = "Show";
      els.authPwToggle.setAttribute("aria-label", "Show password");
    }
    hideFormMessage(els.authError);
    syncAuthKindCopy();
  }

  function prefillAuthForm() {
    var pending = getPendingProfile();
    if (els.authName) els.authName.value = pending ? pending.name : "";
    if (els.authCity) els.authCity.value = "Sialkot";
    if (els.authPhone) els.authPhone.value = pending ? pending.phone : "";
    if (els.authEmail) els.authEmail.value = pending ? pending.email : "";
    if (els.authPassword) els.authPassword.value = "";
    var wanted = pending && pending.kind === "ground" ? "ground" : "club";
    Array.prototype.forEach.call(document.querySelectorAll('input[name="authKind"]'), function (r) {
      r.checked = r.value === wanted;
    });
    syncAuthKindCopy();
  }

  function openAuth(mode) {
    if (state.user) { toast("You're already logged in.", "info"); return; }
    hideFormMessage(els.authError);
    prefillAuthForm();
    state.authMode = mode === "reg" ? "reg" : mode === "reset" ? "reset" : "log";
    syncAuthModeCopy();
    openDialog(els.authDialog);
    var target = state.authMode === "reg" ? els.authName : els.authEmail;
    if (target) { try { target.focus(); } catch (e) { /* ignore */ } }
  }

  function showPendingProfileNotice() {
    var pending = getPendingProfile();
    if (els.authRegFields) {
      // nothing visual to toggle; kept for symmetry with copy helpers
    }
    if (pending && els.authEmail && !els.authEmail.value) els.authEmail.value = pending.email;
  }

  function renderDemoBox() {
    if (!API.isDemo() || !els.authDialog) return;
    var body = els.authDialog.querySelector(".modal-body");
    if (!body || body.querySelector(".demo-box")) return;
    var accounts = typeof API.demoAccounts === "function" ? API.demoAccounts() : [];
    if (!accounts.length) return;
    var box = el("div", { class: "demo-box" }, [
      el("div", { class: "demo-title" }, [icon("spark"), el("span", { text: "Demo mode — instant preview accounts" })])
    ]);
    var row = el("div", { class: "demo-accounts" });
    accounts.forEach(function (acc) {
      var b = el("button", { type: "button", class: "demo-btn" }, [icon("user"), el("span", { text: acc.label })]);
      b.addEventListener("click", function () { demoSignIn(acc, b); });
      row.appendChild(b);
    });
    box.appendChild(row);
    box.appendChild(el("p", {
      class: "demo-note",
      text: "Local browser preview only — these accounts live on this device and never touch the live Supabase project. You can also create your own account above."
    }));
    body.appendChild(box);
  }

  async function demoSignIn(acc, btn) {
    if (state.authBusy) return;
    setAuthMode("log");
    if (els.authEmail) els.authEmail.value = acc.email;
    if (els.authPassword) els.authPassword.value = acc.password;
    hideFormMessage(els.authError);
    state.authBusy = true;
    try {
      await withBtnLoading(btn, async function () {
        var res = await API.auth.signIn(acc.email, acc.password);
        resetAuthForm();
        await finishSignedIn({ fresh: false, user: res.user });
      });
    } catch (err) {
      setFormMessage(els.authError, errMsg(err, "Demo login failed. Please try again."));
    } finally {
      state.authBusy = false;
    }
  }

  function validateAuthFields(mode) {
    var email = String(els.authEmail ? els.authEmail.value : "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return { error: "Enter a valid email address, like you@example.com.", field: els.authEmail };
    }
    if (mode === "reset") return { email: email, mode: "reset" };
    var pw = String(els.authPassword ? els.authPassword.value : "");
    if (!pw) return { error: "Enter your password.", field: els.authPassword };
    if (mode === "reg" && pw.length < 8) {
      return { error: "Use at least 8 characters for your password.", field: els.authPassword };
    }
    if (mode === "reg") {
      var name = String(els.authName ? els.authName.value : "").trim();
      if (name.length < 3 || name.length > 40) {
        return { error: "Enter your club or ground name (3–40 characters).", field: els.authName };
      }
      var city = "Sialkot";
      var phone = typeof API.normalizePakPhone === "function" ? API.normalizePakPhone(els.authPhone ? els.authPhone.value : "") : "";
      if (!phone) {
        return { error: "Enter a valid Pakistani mobile number, like 0300 1234567.", field: els.authPhone };
      }
      return { email: email, password: pw, kind: selectedAuthKind(), name: name, city: city, phone: phone };
    }
    if (pw.length < 8) return { error: "Enter your password (at least 8 characters).", field: els.authPassword };
    return { email: email, password: pw };
  }

  function handleAuthSubmit(e) {
    if (e) e.preventDefault();
    if (state.authBusy) return;
    hideFormMessage(els.authError);
    var mode = state.authMode === "reset" ? "reset" : state.authMode === "log" ? "log" : "reg";
    var v = validateAuthFields(mode);
    if (v.error) {
      setFormMessage(els.authError, v.error);
      if (v.field) { try { v.field.focus(); } catch (err) { /* ignore */ } }
      return;
    }
    state.authBusy = true;
    var btn = els.authSubmit;
    withBtnLoading(btn, async function () {
      try {
        if (mode === "reset") {
          await API.auth.resetPassword(v.email);
          setFormMessage(
            els.authError,
            API.isDemo()
              ? "Demo preview: a reset link can't be emailed from this device. Reset the demo or sign up with a new account — live mode emails you a secure link. Click below to return to log in."
              : "If an account exists for " + v.email + ", a secure password reset link is on its way. Open it on this device to choose a new password.",
            {
              ok: true,
              linkLabel: "Back to log in",
              onLink: function () {
                setAuthMode("log");
                hideFormMessage(els.authError);
                if (els.authEmail) els.authEmail.value = v.email;
                if (els.authPassword) { els.authPassword.value = ""; try { els.authPassword.focus(); } catch (err) { /* ignore */ } }
              }
            }
          );
          return;
        }
        if (mode === "reg") {
          var res = await API.auth.signUp(v.email, v.password);
          if (!res || res.needsConfirmation || !res.user) {
            storePendingProfile({ email: v.email, kind: v.kind, name: v.name, city: v.city, phone: v.phone, at: Date.now() });
            if (els.authPassword) els.authPassword.value = "";
            setFormMessage(
              els.authError,
              "Account created. Check your email to confirm it, then log in — we'll finish your " + (v.kind === "ground" ? "ground" : "club") + " profile automatically.",
              {
                ok: true,
                linkLabel: "Go to login",
                onLink: function () {
                  setAuthMode("log");
                  hideFormMessage(els.authError);
                  if (els.authEmail) els.authEmail.value = v.email;
                  if (els.authPassword) { els.authPassword.value = ""; try { els.authPassword.focus(); } catch (err) { /* ignore */ } }
                }
              }
            );
            return;
          }
          state.user = { id: res.user.id, email: res.user.email || v.email };
          var profileErr = "";
          try {
            await API.clubs.createProfile({ kind: v.kind, name: v.name, city: v.city, phone: v.phone });
            clearPendingProfile();
          } catch (err) {
            profileErr = errMsg(err, "We couldn't finish your profile yet.");
            storePendingProfile({ email: v.email, kind: v.kind, name: v.name, city: v.city, phone: v.phone, at: Date.now() });
          }
          resetAuthForm();
          await finishSignedIn({ fresh: true, profileErr: profileErr, kind: v.kind });
          return;
        }
        var login = await API.auth.signIn(v.email, v.password);
        resetAuthForm();
        await finishSignedIn({ fresh: false, user: login.user });
      } catch (err) {
        setFormMessage(els.authError, errMsg(err, "Authentication failed. Please try again."));
      }
    }).finally(function () { state.authBusy = false; });
  }

  /* ------------------------------------------------------- password recovery */

  function openRecoveryDialog(note) {
    if (!els.recoveryDialog) return;
    state.authBusy = false;
    if (els.recoveryPassword) els.recoveryPassword.value = "";
    if (els.recoveryConfirm) els.recoveryConfirm.value = "";
    hideFormMessage(els.recoveryError);
    if (note && els.recoveryError) {
      setFormMessage(els.recoveryError, "This recovery link could not be verified. Request a fresh one from Log in → Forgot password.");
    }
    openDialog(els.recoveryDialog);
    if (els.recoveryPassword && !note) { try { els.recoveryPassword.focus(); } catch (e) { /* ignore */ } }
  }

  function handleRecoverySubmit(e) {
    if (e) e.preventDefault();
    if (state.authBusy) return;
    hideFormMessage(els.recoveryError);
    var pw = String(els.recoveryPassword ? els.recoveryPassword.value : "");
    var pw2 = String(els.recoveryConfirm ? els.recoveryConfirm.value : "");
    if (pw.length < 8) { setFormMessage(els.recoveryError, "Use at least 8 characters for your new password."); try { els.recoveryPassword.focus(); } catch (er) { /* ignore */ } return; }
    if (pw !== pw2) { setFormMessage(els.recoveryError, "The two passwords don't match. Type them again."); try { els.recoveryConfirm.focus(); } catch (er) { /* ignore */ } return; }
    state.authBusy = true;
    withBtnLoading(els.recoverySubmit, async function () {
      try {
        await API.auth.updatePassword(pw);
      } catch (err) {
        setFormMessage(els.recoveryError, errMsg(err, "Could not update your password. Request a fresh reset link and try again."));
        return;
      }
      API.auth.clearRecovery();
      API.auth.clearResetEmail();
      closeDialog(els.recoveryDialog);
      try { await API.auth.signOut(); } catch (err2) { /* ignore */ }
      state.user = null;
      clearMe();
      state.myClub = null;
      toast("Password updated. Log in with your new password.", "ok");
      openAuth("log");
    }).finally(function () { state.authBusy = false; });
  }

  async function completePendingProfile(silent) {
    if (!state.user || state.myClub) return false;
    var pending = getPendingProfileFor(state.user.email);
    if (!pending) return false;
    try {
      await API.clubs.createProfile({ kind: pending.kind, name: pending.name, city: pending.city, phone: pending.phone });
    } catch (err) {
      if (!silent) toast(errMsg(err, "Could not finish your profile setup."), "error");
      return false;
    }
    clearPendingProfile();
    try {
      await refreshData();
      state.boardError = "";
    } catch (err) {
      state.boardError = errMsg(err, "Could not load the live board. Check your connection and try again.");
    }
    if (!silent) toast("Your profile is ready.", "ok");
    return true;
  }

  async function finishSignedIn(opts) {
    opts = opts || {};
    var user = opts.user || state.user;
    if (!user) return;
    state.user = { id: user.id, email: user.email || "" };
    agentKey = "";
    state.editingProfile = false;
    if (els.authDialog && els.authDialog.open) closeDialog(els.authDialog);
    try {
      await refreshData();
      state.boardError = "";
    } catch (err) {
      state.boardError = errMsg(err, "Could not load the live board. Check your connection and try again.");
    }
    state.loading = false;
    if (!opts.fresh) await completePendingProfile(true);
    renderHeader();
    renderBoardChrome();
    if (opts.fresh) {
      var hadIntent = !!state.pendingIntent;
      if (hadIntent) {
        if (state.view === "admin" && !state.isAdmin) applyView("find");
        else renderView(state.view);
      } else {
        navigate("club");
      }
      if (opts.profileErr) {
        toast("Your account is ready, but we couldn't finish your profile: " + opts.profileErr + " Pick an available name to finish setup.", "error");
      } else if (state.myClub) {
        toast((state.myClub.kind === "ground" ? "Your ground is live on Grounds." : "Your club is live on Discover.") + " Welcome to matchfinder!", "ok");
      } else if (!state.pendingIntent) {
        toast("Your account is ready. Finish setting up your profile below.", "info");
      }
      if (hadIntent) await processPendingIntent();
      return;
    }
    if (state.view === "admin" && !state.isAdmin) navigate("find");
    else renderView(state.view);
    if (!opts.silent) toast(state.myClub ? "Welcome back, " + state.myClub.name + "." : "Welcome back.", "ok");
    await processPendingIntent();
  }

  async function handleSignOut() {
    closeUserMenu();
    try { await API.auth.signOut(); } catch (e) { /* session is cleared locally either way */ }
    state.user = null;
    clearMe();
    state.myClub = null;
    state.isAdmin = false;
    state.isPro = false;
    state.contacts = {};
    state.editingProfile = false;
    state.pendingIntent = null;
    state.challengeTarget = null;
    state.bookingTarget = null;
    state.resultEditing = null;
    state.slotEditingId = null;
    state.authMode = "reg";
    agentKey = "";
    if (els.authDialog && els.authDialog.open) closeDialog(els.authDialog);
    renderHeader();
    renderBoardChrome();
    if (state.view === "admin") navigate("find");
    else renderView(state.view);
    toast("You're logged out.", "info");
  }

  async function processPendingIntent() {
    var intent = state.pendingIntent;
    if (!intent || !state.user) return;
    if (!state.myClub) {
      toast("Finish setting up your profile first — we'll bring you straight back.", "info");
      navigate("club");
      return;
    }
    state.pendingIntent = null;
    if (intent.type === "checkout") openCheckout(intent.planId);
    else if (intent.type === "challenge") openChallenge(intent.slotId);
    else if (intent.type === "booking") openBooking(intent.slotId);
  }

  /* ==========================================================================
     Shared refresh helpers
     ========================================================================== */

  async function reloadBoard(btn) {
    await withBtnLoading(btn, async function () {
      try {
        await refreshData();
        state.loading = false;
        toast("Board refreshed.", "ok");
      } catch (err) {
        state.loading = false;
        var em = errMsg(err, "Could not refresh the board. Check your connection.");
        toast(em, "error");
        if (!state.clubs.length) state.boardError = em;
      }
      renderHeader();
      renderBoardChrome();
      renderView(state.view);
      syncAgentState();
    });
  }

  async function syncAfterChange() {
    try {
      await refreshData();
      state.boardError = "";
    } catch (err) {
      toast("Saved, but we couldn't refresh the latest board. Pull refresh to try again.", "error");
    }
    state.loading = false;
    renderHeader();
    renderBoardChrome();
    renderView(state.view);
    syncAgentState();
  }

  function boardErrorState(retry) {
    return emptyState({
      icon: "info",
      tone: "danger",
      title: "We couldn't load the live board",
      text: state.boardError || "Check your connection and try again.",
      actions: [{ label: "Try again", icon: "refresh", tone: "dark", onClick: retry }]
    });
  }

  function normText(v) { return String(v == null ? "" : v).trim().toLowerCase(); }

  function dayLine(day) {
    var rel = dayRel(day);
    var info = dayInfo(day);
    if (rel === "Today" || rel === "Tomorrow" || rel === "Yesterday") {
      return rel + " · " + info.dowLong + " " + info.num + " " + info.mon;
    }
    return dayFull(day);
  }

  function slotWhenText(slot) {
    if (!slot) return "this slot";
    return dayLine(slot.day) + " at " + timeLabel(slot.time);
  }

  function fillCitySelect(select, list) {
    if (!select) return;
    var seen = {}, cities = [];
    (list || []).forEach(function (c) {
      var raw = String((c && c.city) || "").trim();
      var key = raw.toLowerCase();
      if (!raw || seen[key]) return;
      seen[key] = true;
      cities.push(raw);
    });
    cities.sort(function (a, b) { return a.localeCompare(b); });
    var sig = cities.join("|");
    if (select.dataset.sig === sig) return;
    var current = normText(select.value);
    select.dataset.sig = sig;
    clear(select);
    select.appendChild(el("option", { value: "", text: "All cities" }));
    cities.forEach(function (city) {
      select.appendChild(el("option", { value: city.toLowerCase(), text: city }));
    });
    select.value = cities.some(function (c) { return c.toLowerCase() === current; }) ? current : "";
  }

  function setListMeta(node, strongText, rest) {
    if (!node) return;
    setChildren(node, [el("span", null, [el("strong", { text: strongText }), " " + rest])]);
  }

  function boardSlots(kind, q, city, day) {
    var today = todayPK();
    var myId = state.myClub ? state.myClub.id : "";
    var query = normText(q).split(/\s+/).filter(Boolean);
    var cityKey = normText(city);
    return state.slots.filter(function (s) {
      if (!s || s.taken) return false;
      if (myId && s.club_id === myId) return false;
      var club = clubById(s.club_id);
      if (!club) return false;
      var isGround = club.kind === "ground";
      if (kind === "club" ? isGround : !isGround) return false;
      if (s.day < today || isPastSlot(s)) return false;
      if (day && s.day !== day) return false;
      if (cityKey && normText(club.city) !== cityKey) return false;
      if (query.length) {
        var hay = normText([club.name, club.city, club.address, s.note].join(" "));
        for (var i = 0; i < query.length; i++) if (hay.indexOf(query[i]) === -1) return false;
      }
      return true;
    }).sort(function (a, b) {
      var ka = a.day + "|" + String(a.time).slice(0, 5);
      var kb = b.day + "|" + String(b.time).slice(0, 5);
      if (ka !== kb) return ka < kb ? -1 : 1;
      return String(a.created_at || "").localeCompare(String(b.created_at || ""));
    });
  }

  function myChallengeForSlot(slotId) {
    if (!state.user) return null;
    return state.challenges.filter(function (c) { return c.slot_id === slotId && c.from_club === state.user.id; })[0] || null;
  }
  function myBookingForSlot(slotId) {
    if (!state.user) return null;
    return state.bookings.filter(function (b) { return b.slot_id === slotId && b.club_id === state.user.id; })[0] || null;
  }

  /* ==========================================================================
     Discover (open club slots) & Grounds
     ========================================================================== */

  function buildSlotCard(slot, club, kind) {
    var card = el("article", { class: "slot-card" });
    var existing = kind === "club" ? myChallengeForSlot(slot.id) : myBookingForSlot(slot.id);

    var top = el("div", { class: "slot-card-top" });
    top.appendChild(clubTeamLine(club, [
      icon("pin"),
      el("span", { text: club.city || "Sialkot" }),
      el("span", { class: "dot-sep", "aria-hidden": "true" }),
      el("span", { text: kind === "ground" ? "Ground" : "Club" })
    ]));
    top.appendChild(existing ? statusPill(existing.status) : statusPill("open"));
    card.appendChild(top);

    var when = el("div", { class: "slot-when" });
    when.appendChild(slotDateBlock(slot.day));
    var copy = el("div", { class: "slot-when-copy" });
    copy.appendChild(el("strong", { text: timeLabel(slot.time) }));
    copy.appendChild(el("span", { class: "slot-daylong", text: dayLine(slot.day) }));
    if (slot.note) copy.appendChild(el("span", { class: "slot-note", text: slot.note }));
    when.appendChild(copy);
    card.appendChild(when);

    var foot = el("div", { class: "slot-foot" });
    foot.appendChild(el("span", { class: "slot-place" }, [
      icon("pin"),
      el("span", { text: club.address ? club.address + ", " + club.city : (club.city || "Sialkot") })
    ]));
    if (kind === "ground" && club.price) foot.appendChild(el("span", { class: "slot-price", text: club.price }));

    if (existing) {
      var pending = existing.status === "pending";
      var declined = existing.status === "declined";
      var lab = pending ? (kind === "club" ? "Challenge pending" : "Request pending") : declined ? "Declined" : "Accepted";
      var dis = button({
        label: lab,
        icon: pending ? "clock" : declined ? "x" : "check",
        tone: "outline",
        size: "sm",
        disabled: true
      });
      dis.title = kind === "club" ? "Track this challenge in your Inbox." : "Track this request in your Inbox.";
      foot.appendChild(dis);
    } else if (!state.user) {
      foot.appendChild(button({
        label: kind === "club" ? "Log in to challenge" : "Log in to request",
        icon: kind === "club" ? "zap" : "send",
        tone: "lime",
        size: "sm",
        onClick: function () {
          state.pendingIntent = { type: kind === "club" ? "challenge" : "booking", slotId: slot.id };
          openAuth("log");
        }
      }));
    } else if (!state.myClub) {
      foot.appendChild(button({
        label: "Set up your club", icon: "club", tone: "dark", size: "sm",
        onClick: function () { navigate("club"); }
      }));
    } else if (state.myClub.kind !== "club") {
      var clubsOnly = button({ label: "Clubs only", icon: "lock", tone: "outline", size: "sm", disabled: true });
      clubsOnly.title = kind === "club" ? "Only football club accounts can send challenges." : "Only club accounts can request grounds.";
      foot.appendChild(clubsOnly);
    } else if (kind === "club") {
      foot.appendChild(button({
        label: "Challenge", icon: "zap", tone: "lime", size: "sm",
        onClick: function () { openChallenge(slot.id); }
      }));
    } else if (!state.isPro) {
      foot.appendChild(button({
        label: "Request · Starter / Pro", icon: "lock", tone: "dark", size: "sm",
        onClick: function () {
          state.pendingIntent = { type: "booking", slotId: slot.id };
          navigate("plans");
          toast("Ground requests are available on Starter (Rs 299) and Pro (Rs 499). Free is a demo preview only.", "info");
        }
      }));
    } else {
      foot.appendChild(button({
        label: "Request slot", icon: "send", tone: "lime", size: "sm",
        onClick: function () { openBooking(slot.id); }
      }));
    }

    card.appendChild(foot);
    return card;
  }

  function clearFindFilters() {
    if (els.findSearch) els.findSearch.value = "";
    if (els.findCity) els.findCity.value = "";
    if (els.findDay) els.findDay.value = "";
    renderFind();
  }

  function clearGroundFilters() {
    if (els.groundSearch) els.groundSearch.value = "";
    if (els.groundCity) els.groundCity.value = "";
    if (els.groundDay) els.groundDay.value = "";
    renderGrounds();
  }

  function renderFind() {
    updateOngoingWinsBanner();
    var list = els.findList;
    if (!list) return;
    fillCitySelect(els.findCity, state.clubs.filter(function (c) { return c.kind !== "ground"; }));
    if (state.loading) {
      if (els.findMeta) els.findMeta.textContent = "Loading open slots…";
      renderSkeletonList(list, 6);
      return;
    }
    if (state.boardError && !state.slots.length && !state.clubs.length) {
      if (els.findMeta) els.findMeta.textContent = "";
      setChildren(list, [boardErrorState(function () { reloadBoard(els.findRefreshBtn); })]);
      return;
    }
    var f = {
      q: els.findSearch ? els.findSearch.value : "",
      city: els.findCity ? els.findCity.value : "",
      day: els.findDay ? els.findDay.value : ""
    };
    var filtered = !!(normText(f.q) || f.city || f.day);
    var slots = boardSlots("club", f.q, f.city, f.day);
    if (slots.length) {
      setListMeta(els.findMeta, String(slots.length), "open " + plural(slots.length, "slot") + (filtered ? " match your filters" : " from clubs across Sialkot"));
    } else if (els.findMeta) {
      els.findMeta.textContent = "";
    }
    clear(list);
    if (!slots.length) {
      if (filtered) {
        list.appendChild(emptyState({
          icon: "search",
          title: "No slots match those filters",
          text: "Try a different city, date or search word — or clear the filters to see every open slot.",
          actions: [{ label: "Clear filters", icon: "x", tone: "dark", onClick: clearFindFilters }]
        }));
      } else {
        list.appendChild(emptyState({
          icon: "ball",
          tone: "lime",
          title: "No open slots yet",
          text: state.user
            ? "Be the first on the board — post when your team is free and let other clubs challenge you for the game."
            : "Open slots appear here as soon as clubs post them. Create a free club account to post yours.",
          actions: state.user
            ? [goButton("Open My club", "club", "lime", "plus")]
            : [openAuthButton("Create your club", "reg"), goButton("Browse grounds", "grounds", "outline", "ground")]
        }));
      }
      return;
    }
    slots.forEach(function (s) {
      list.appendChild(buildSlotCard(s, clubById(s.club_id), "club"));
    });
  }

  function renderGrounds() {
    var list = els.groundList;
    if (!list) return;
    fillCitySelect(els.groundCity, state.clubs.filter(function (c) { return c.kind === "ground"; }));
    if (state.loading) {
      if (els.groundMeta) els.groundMeta.textContent = "Loading grounds…";
      renderSkeletonList(list, 4);
      return;
    }
    if (state.boardError && !state.slots.length && !state.clubs.length) {
      if (els.groundMeta) els.groundMeta.textContent = "";
      setChildren(list, [boardErrorState(function () { reloadBoard(els.groundsRefreshBtn); })]);
      return;
    }
    var f = {
      q: els.groundSearch ? els.groundSearch.value : "",
      city: els.groundCity ? els.groundCity.value : "",
      day: els.groundDay ? els.groundDay.value : ""
    };
    var filtered = !!(normText(f.q) || f.city || f.day);
    var slots = boardSlots("ground", f.q, f.city, f.day);
    if (slots.length) {
      setListMeta(els.groundMeta, String(slots.length), "open ground " + plural(slots.length, "slot") + (filtered ? " match your filters" : " ready to book"));
    } else if (els.groundMeta) {
      els.groundMeta.textContent = "";
    }
    clear(list);
    if (!slots.length) {
      if (filtered) {
        list.appendChild(emptyState({
          icon: "search",
          title: "No grounds match those filters",
          text: "Try another city or date — or clear the filters to see every pitch with free time.",
          actions: [{ label: "Clear filters", icon: "x", tone: "dark", onClick: clearGroundFilters }]
        }));
      } else {
        var actions = [];
        if (state.user && state.myClub && state.myClub.kind === "ground") actions.push(goButton("Post open hours", "club", "lime", "plus"));
        else if (state.user) actions.push(goButton("See plans", "plans", "dark", "card"));
        else actions.push(openAuthButton("Create a ground account", "reg"));
        list.appendChild(emptyState({
          icon: "ground",
          tone: "lime",
          title: "No open ground slots yet",
          text: "Grounds post their free hours here. If you run a pitch in Sialkot, list it free — Starter and Pro clubs can then request slots in one tap.",
          actions: actions
        }));
      }
      return;
    }
    slots.forEach(function (s) {
      list.appendChild(buildSlotCard(s, clubById(s.club_id), "ground"));
    });
  }

  function pkMonthKey(day) {
    return String(day || todayPK()).slice(0, 7);
  }
  function monthLabel(key) {
    var parts = String(key || "").split("-");
    var idx = Number(parts[1]) - 1;
    var name = MON_FULL[idx] || "";
    return (name ? name + " " : "") + (parts[0] || "");
  }
  function computeStandings(monthKey) {
    var stats = {};
    state.clubs.filter(function (c) { return c.kind !== "ground"; }).forEach(function (c) {
      stats[c.id] = { club: c, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, pts: 0 };
    });
    state.results.forEach(function (r) {
      if (!r) return;
      if (monthKey && String(r.day || "").slice(0, 7) !== monthKey) return;
      var a = stats[r.from_club], b = stats[r.to_club];
      var ag = Number(r.from_goals) || 0, bg = Number(r.to_goals) || 0;
      if (a) {
        a.played++; a.gf += ag; a.ga += bg;
        if (ag > bg) { a.won++; a.pts += 3; } else if (ag === bg) { a.drawn++; a.pts += 1; } else { a.lost++; }
      }
      if (b) {
        b.played++; b.gf += bg; b.ga += ag;
        if (bg > ag) { b.won++; b.pts += 3; } else if (ag === bg) { b.drawn++; b.pts += 1; } else { b.lost++; }
      }
    });
    return Object.keys(stats).map(function (id) { return stats[id]; }).sort(function (a, b) {
      if (b.pts !== a.pts) return b.pts - a.pts;
      var gdA = a.gf - a.ga, gdB = b.gf - b.ga;
      if (gdB !== gdA) return gdB - gdA;
      if (b.won !== a.won) return b.won - a.won;
      if (b.gf !== a.gf) return b.gf - a.gf;
      return String(a.club.name || "").localeCompare(String(b.club.name || ""));
    });
  }

  function updateOngoingWinsBanner() {
    var host = $("ongoingWinsContent");
    if (!host) return;
    clear(host);
    if (state.loading) {
      host.appendChild(el("p", { class: "home-live-empty", text: "Loading Sialkot matches and team wins…" }));
      return;
    }
    var wrap = el("div", { class: "home-live-grid" });

    /* ---- Ongoing & upcoming matches (public fixtures) ---- */
    var colMatches = el("div", { class: "home-live-col" });
    colMatches.appendChild(el("h4", { class: "home-live-head" }, [icon("ball"), el("span", { text: "Ongoing matches in Sialkot" })]));
    var today = todayPK();
    var fixtures = (state.fixtures || []).slice().sort(function (a, b) {
      var ka = String(a.day || "") + "|" + String(a.time || "").slice(0, 5);
      var kb = String(b.day || "") + "|" + String(b.time || "").slice(0, 5);
      return ka.localeCompare(kb);
    });
    var upcoming = fixtures.filter(function (f) { return f && f.day && f.day >= today; });
    var shown = upcoming.slice(0, 4);
    if (!shown.length) {
      colMatches.appendChild(el("p", { class: "home-live-empty", text: "No matches on the board right now. Accepted challenges in Sialkot appear here for everyone to see." }));
    } else {
      var mlist = el("div", { class: "home-fixture-list" });
      shown.forEach(function (f) {
        var aName = f.team_a_name || f.home_name || "Challenger";
        var bName = f.team_b_name || f.away_name || "Host";
        var isToday = f.day === today;
        var row = el("div", { class: "home-fixture" + (isToday ? " home-fixture--today" : "") });
        row.appendChild(el("div", { class: "home-fixture-top" }, [
          textPill(isToday ? "lime" : "muted", isToday ? "Today" : dayRel(f.day)),
          el("span", { class: "home-fixture-time", text: timeLabel(f.time) }),
          textPill(f.finalised ? "accepted" : "open", f.finalised ? "Ground finalised" : "Scheduled")
        ]));
        row.appendChild(el("div", { class: "home-fixture-teams" }, [
          el("strong", { text: aName }),
          el("span", { class: "home-fixture-vs", "aria-hidden": "true", text: "vs" }),
          el("strong", { text: bName })
        ]));
        row.appendChild(el("div", { class: "home-fixture-venue" }, [
          icon("pin"),
          el("span", { text: (f.venue || "Sialkot") + (f.address ? " · " + f.address : "") })
        ]));
        mlist.appendChild(row);
      });
      colMatches.appendChild(mlist);
    }
    if (state.fixtures && state.fixtures.length > shown.length) {
      colMatches.appendChild(button({ label: "See leaderboard & fixtures", icon: "arrow-right", tone: "ghost", size: "sm", onClick: function () { navigate("leaderboard"); } }));
    }
    wrap.appendChild(colMatches);

    /* ---- Team wins ---- */
    var colWins = el("div", { class: "home-live-col" });
    colWins.appendChild(el("h4", { class: "home-live-head" }, [icon("trophy"), el("span", { text: "Most wins this season" })]));
    var table = computeStandings();
    var winners = table.filter(function (t) { return t.won > 0; }).sort(function (a, b) {
      if (b.won !== a.won) return b.won - a.won;
      if (b.pts !== a.pts) return b.pts - a.pts;
      return (b.gf - b.ga) - (a.gf - a.ga);
    }).slice(0, 4);
    if (!winners.length) {
      colWins.appendChild(el("p", { class: "home-live-empty", text: "No results recorded yet. When matches finish, every win, draw and loss updates the Sialkot leaderboard." }));
    } else {
      var wlist = el("ol", { class: "home-wins-list" });
      winners.forEach(function (t, i) {
        wlist.appendChild(el("li", { class: "home-win" }, [
          el("span", { class: "home-win-rank", text: "#" + (i + 1) }),
          clubAvatar(t.club, "avatar--sm"),
          el("span", { class: "home-win-name", text: t.club.name }),
          el("span", { class: "home-win-stats", text: t.won + " " + plural(t.won, "win") + " · " + t.drawn + "D · " + t.lost + "L" }),
          el("b", { class: "home-win-pts", text: t.pts + " pts" })
        ]));
      });
      colWins.appendChild(wlist);
    }
    if (table.length) {
      colWins.appendChild(button({ label: "Open Sialkot leaderboard", icon: "trophy", tone: "lime", size: "sm", onClick: function () { navigate("leaderboard"); } }));
    }
    wrap.appendChild(colWins);

    host.appendChild(wrap);
  }

  function lbCell(text, cls) {
    return el("td", { class: cls || "", text: String(text) });
  }

  function renderLeaderboard() {
    var host = els.leaderboardContent;
    if (!host) return;
    clear(host);
    if (state.loading) {
      host.appendChild(el("div", { class: "panel" }, [el("p", { class: "panel-sub", text: "Loading Sialkot standings…" })]));
      return;
    }
    if (state.boardError && !state.clubs.length) {
      host.appendChild(boardErrorState(function () { reloadBoard(els.leaderboardRefreshBtn); }));
      return;
    }

    var monthKey = pkMonthKey();
    var all = computeStandings();
    var monthRows = computeStandings(monthKey);
    var monthResults = state.results.filter(function (r) { return String((r && r.day) || "").slice(0, 7) === monthKey; });
    var seeds = monthRows.slice(0, 8);

    /* ---------------- summary ---------------- */
    var summary = el("div", { class: "lb-summary" });
    var stat = function (value, label) {
      return el("div", { class: "lb-stat" }, [
        el("strong", { class: "lb-stat-value", text: String(value) }),
        el("span", { class: "lb-stat-label", text: label })
      ]);
    };
    summary.appendChild(stat(monthLabel(monthKey), "League month"));
    summary.appendChild(stat(monthResults.length, "Results this month"));
    summary.appendChild(stat(seeds.length >= 8 ? "8 / 8" : seeds.length + " / 8", "Top-8 cup spots"));
    summary.appendChild(stat(all.filter(function (t) { return t.won > 0; }).length, "Teams with wins"));
    host.appendChild(summary);

    /* ---------------- table ---------------- */
    var wrap = el("div", { class: "lb-table-wrap" });
    var table = el("table", { class: "lb-table" });
    var thead = el("thead");
    var headRow = el("tr");
    [["#", "lb-col-rank"], ["Club", "lb-col-club"], ["P", ""], ["W", "lb-w"], ["D", "lb-d"], ["L", "lb-l"], ["GF", ""], ["GA", ""], ["GD", ""], ["Pts", "lb-col-pts"]].forEach(function (h) {
      headRow.appendChild(el("th", { class: h[1], scope: "col", text: h[0] }));
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = el("tbody");
    if (!monthRows.length) {
      tbody.appendChild(el("tr", null, [el("td", { class: "lb-empty", colspan: "10", text: "No clubs on the board yet. Sialkot clubs appear here as they join." })]));
    } else {
      monthRows.forEach(function (t, idx) {
        var rank = idx + 1;
        var gd = t.gf - t.ga;
        var tr = el("tr", { class: "lb-row" + (rank <= 8 ? " lb-row--top8" : "") });
        var rankCell = el("td", { class: "lb-rank" });
        rankCell.appendChild(el("span", { class: "lb-rank-num", text: "#" + rank }));
        if (rank <= 8) rankCell.appendChild(textPill("lime", "Top 8"));
        tr.appendChild(rankCell);
        var clubCell = el("td", { class: "lb-club" });
        clubCell.appendChild(el("div", { class: "lb-club-box" }, [
          clubAvatar(t.club, "avatar--sm"),
          el("div", { class: "lb-club-copy" }, [
            el("strong", { text: t.club.name }),
            el("span", { text: t.club.address || t.club.city || "Sialkot" })
          ])
        ]));
        tr.appendChild(clubCell);
        tr.appendChild(lbCell(t.played, "lb-num"));
        tr.appendChild(lbCell(t.won, "lb-num lb-w"));
        tr.appendChild(lbCell(t.drawn, "lb-num lb-d"));
        tr.appendChild(lbCell(t.lost, "lb-num lb-l"));
        tr.appendChild(lbCell(t.gf, "lb-num"));
        tr.appendChild(lbCell(t.ga, "lb-num"));
        tr.appendChild(lbCell((gd > 0 ? "+" : "") + gd, "lb-num"));
        tr.appendChild(lbCell(t.pts, "lb-num lb-pts"));
        tbody.appendChild(tr);
      });
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    host.appendChild(wrap);

    if (monthResults.length) {
      host.appendChild(el("div", { class: "sub-head sub-head--spaced" }, [
        el("h3", { text: "Latest results in " + monthLabel(monthKey) }),
        el("p", { class: "sub-lede", text: "Every win, draw and loss counts toward the monthly standings." })
      ]));
      var rgrid = el("div", { class: "results-grid" });
      monthResults.slice().sort(function (a, b) {
        var da = String(a.day || ""), db = String(b.day || "");
        if (da !== db) return db.localeCompare(da);
        return String(b.created_at || "").localeCompare(String(a.created_at || ""));
      }).slice(0, 6).forEach(function (r) { rgrid.appendChild(resultCard(r)); });
      host.appendChild(rgrid);
    }

    /* ---------------- Top 8 knockout bracket ---------------- */
    var cup = el("section", { class: "cup", "aria-labelledby": "cupTitle" });
    cup.appendChild(el("div", { class: "cup-head" }, [
      el("span", { class: "cup-icon" }, icon("trophy")),
      el("div", null, [
        el("h3", { id: "cupTitle", class: "cup-title", text: "Top 8 knockout — " + monthLabel(monthKey) }),
        el("p", {
          class: "cup-sub",
          text: "After one month of Sialkot league fixtures, the top 8 teams in the standings qualify for the championship knockout: 1 v 8, 4 v 5, 2 v 7, 3 v 6."
        })
      ])
    ]));

    var qualifiers = el("div", { class: "cup-qualifiers" });
    for (var qi = 0; qi < 8; qi++) {
      var q = seeds[qi];
      qualifiers.appendChild(el("div", { class: "cup-qualifier" + (q ? "" : " cup-qualifier--empty") }, [
        el("span", { class: "cup-seed", text: "Seed " + (qi + 1) }),
        el("strong", { text: q ? q.club.name : "Open spot" }),
        el("span", { class: "cup-qmeta", text: q ? q.pts + " pts · " + q.won + "W " + q.drawn + "D " + q.lost + "L" : "Awaiting league results" })
      ]));
    }
    cup.appendChild(qualifiers);

    if (seeds.length < 8) {
      cup.appendChild(noticeBar("The top 8 qualify once at least 8 Sialkot clubs have league results this month — " + seeds.length + " of 8 spots are on the board so far.", "", "info"));
    }

    var qfPairs = [[0, 7], [3, 4], [1, 6], [2, 5]];
    var bracket = el("div", { class: "cup-bracket" });
    var qfCol = el("div", { class: "cup-round" });
    qfCol.appendChild(el("h4", { class: "cup-round-title", text: "Quarter-finals" }));
    qfPairs.forEach(function (pair, i) {
      var hi = seeds[pair[0]], lo = seeds[pair[1]];
      qfCol.appendChild(el("div", { class: "cup-tie" }, [
        el("div", { class: "cup-tie-team" }, [
          el("span", { class: "cup-tie-seed", text: "#" + (pair[0] + 1) }),
          el("strong", { text: hi ? hi.club.name : "TBD" })
        ]),
        el("div", { class: "cup-tie-team cup-tie-team--away" }, [
          el("span", { class: "cup-tie-seed", text: "#" + (pair[1] + 1) }),
          el("strong", { text: lo ? lo.club.name : "TBD" })
        ]),
        el("span", { class: "cup-tie-tag", text: "QF" + (i + 1) })
      ]));
    });
    bracket.appendChild(qfCol);

    var sfCol = el("div", { class: "cup-round" });
    sfCol.appendChild(el("h4", { class: "cup-round-title", text: "Semi-finals" }));
    [["QF1", "QF2"], ["QF3", "QF4"]].forEach(function (pair, i) {
      sfCol.appendChild(el("div", { class: "cup-tie cup-tie--placeholder" }, [
        el("div", { class: "cup-tie-team" }, [el("span", { class: "cup-tie-seed", text: "W" }), el("strong", { text: "Winner " + pair[0] })]),
        el("div", { class: "cup-tie-team cup-tie-team--away" }, [el("span", { class: "cup-tie-seed", text: "W" }), el("strong", { text: "Winner " + pair[1] })]),
        el("span", { class: "cup-tie-tag", text: "SF" + (i + 1) })
      ]));
    });
    bracket.appendChild(sfCol);

    var fCol = el("div", { class: "cup-round cup-round--final" });
    fCol.appendChild(el("h4", { class: "cup-round-title", text: "Final" }));
    fCol.appendChild(el("div", { class: "cup-tie cup-tie--final" }, [
      el("div", { class: "cup-tie-team" }, [el("span", { class: "cup-tie-seed", text: "W" }), el("strong", { text: "Winner SF1" })]),
      el("div", { class: "cup-tie-team cup-tie-team--away" }, [el("span", { class: "cup-tie-seed", text: "W" }), el("strong", { text: "Winner SF2" })]),
      el("span", { class: "cup-tie-tag", text: "FINAL" })
    ]));
    fCol.appendChild(el("div", { class: "cup-trophy-box" }, [
      icon("trophy"),
      el("div", null, [
        el("strong", { text: "Sialkot champion" }),
        el("span", { text: "Crowned after the knockout final" })
      ])
    ]));
    bracket.appendChild(fCol);
    cup.appendChild(bracket);
    host.appendChild(cup);
  }

  /* ==========================================================================
     Challenge & ground-request dialogs
     ========================================================================== */

  function openChallenge(slotId) {
    var slot = slotById(slotId);
    if (!slot || slot.taken || isPastSlot(slot)) {
      toast("That slot is no longer open. Refreshing the board…", "info");
      reloadBoard(null);
      return;
    }
    var target = clubById(slot.club_id);
    if (!target || target.kind === "ground") {
      toast("That club slot could not be found.", "error");
      return;
    }
    if (!state.user) {
      state.pendingIntent = { type: "challenge", slotId: slotId };
      openAuth("log");
      return;
    }
    if (!state.myClub) {
      state.pendingIntent = { type: "challenge", slotId: slotId };
      toast("Set up your club profile first — then send the challenge.", "info");
      navigate("club");
      return;
    }
    if (state.myClub.kind !== "club") {
      toast("Only football club accounts can send challenges.", "error");
      return;
    }
    if (target.id === state.myClub.id) {
      toast("You can't challenge your own slot.", "error");
      return;
    }
    if (myChallengeForSlot(slot.id)) {
      toast("You've already challenged for this slot. Track it in your Inbox.", "info");
      return;
    }
    if (!state.isPro) {
      state.pendingIntent = { type: "challenge", slotId: slot.id };
      navigate("plans");
      toast("The Free plan is a demo preview — no real matches can be held. Pick Starter (Rs 299 · 6 matches/month) or Pro (Rs 499 · 25 matches/month) to challenge teams.", "info");
      return;
    }
    var lim = planMatchLimit(state.plan);
    if (lim > 0 && monthlyChallengeCount() >= lim) {
      navigate("plans");
      toast(state.plan.name + " includes " + lim + " matches a month and you've used them all. Switch to Pro (Rs 499 · 25 matches/month) or wait until next month.", "info");
      return;
    }
    state.challengeTarget = slot.id;
    if (els.challengeTitle) els.challengeTitle.textContent = "Challenge " + target.name;
    setChildren(els.challengeSummary, [targetCard(slot, target)]);
    if (els.challengeMessage) els.challengeMessage.value = "";
    hideFormMessage(els.challengeError);
    if (els.challengeSubmit) { els.challengeSubmit.classList.remove("is-loading"); els.challengeSubmit.disabled = false; }
    openDialog(els.challengeDialog);
    if (els.challengeMessage) { try { els.challengeMessage.focus(); } catch (e) { /* ignore */ } }
  }

  function handleChallengeSubmit(e) {
    if (e) e.preventDefault();
    var slot = slotById(state.challengeTarget);
    var target = slot ? clubById(slot.club_id) : null;
    if (!slot || !target) {
      closeDialog(els.challengeDialog);
      toast("That slot is no longer available.", "error");
      reloadBoard(null);
      return;
    }
    var msg = String(els.challengeMessage ? els.challengeMessage.value : "").trim();
    if (msg.length > 200) {
      setFormMessage(els.challengeError, "Keep your message under 200 characters.");
      return;
    }
    hideFormMessage(els.challengeError);
    withBtnLoading(els.challengeSubmit, async function () {
      try {
        await API.challenges.create({ to_club: target.id, slot_id: slot.id, message: msg });
      } catch (err) {
        var em = errMsg(err, "Could not send your challenge.");
        if (err && err.code === "P0001" && /(free plan|starter|upgrade|monthly|limit)/i.test(em)) {
          setFormMessage(els.challengeError, em, {
            linkLabel: "See plans",
            onLink: function () {
              closeDialog(els.challengeDialog);
              state.pendingIntent = { type: "challenge", slotId: slot.id };
              navigate("plans");
            }
          });
        } else {
          setFormMessage(els.challengeError, em);
        }
        return;
      }
      closeDialog(els.challengeDialog);
      state.challengeTarget = null;
      if (els.challengeMessage) els.challengeMessage.value = "";
      toast("Challenge sent to " + target.name + ". Numbers unlock when they accept.", "ok");
      await syncAfterChange();
    });
  }

  function openBooking(slotId) {
    var slot = slotById(slotId);
    if (!slot || slot.taken || isPastSlot(slot)) {
      toast("That slot is no longer free. Refreshing the board…", "info");
      reloadBoard(null);
      return;
    }
    var ground = clubById(slot.club_id);
    if (!ground || ground.kind !== "ground") {
      toast("That ground slot could not be found.", "error");
      return;
    }
    if (!state.user) {
      state.pendingIntent = { type: "booking", slotId: slotId };
      openAuth("log");
      return;
    }
    if (!state.myClub) {
      state.pendingIntent = { type: "booking", slotId: slotId };
      toast("Set up your club profile first — then request the ground.", "info");
      navigate("club");
      return;
    }
    if (state.myClub.kind !== "club") {
      toast("Only club accounts can request grounds.", "error");
      return;
    }
    if (ground.id === state.myClub.id) return;
    if (!state.isPro) {
      state.pendingIntent = { type: "booking", slotId: slot.id };
      navigate("plans");
      toast("Ground requests are available on Starter (Rs 299) and Pro (Rs 499). Free is a demo preview only.", "info");
      return;
    }
    if (myBookingForSlot(slot.id)) {
      toast("You've already requested this slot. Track it in your Inbox.", "info");
      return;
    }
    state.bookingTarget = slot.id;
    if (els.bookingTitle) els.bookingTitle.textContent = "Request " + ground.name;
    setChildren(els.bookingSummary, [targetCard(slot, ground)]);
    if (els.bookingMessage) els.bookingMessage.value = "";
    hideFormMessage(els.bookingError);
    if (els.bookingSubmit) { els.bookingSubmit.classList.remove("is-loading"); els.bookingSubmit.disabled = false; }
    openDialog(els.bookingDialog);
    if (els.bookingMessage) { try { els.bookingMessage.focus(); } catch (e) { /* ignore */ } }
  }

  function handleBookingSubmit(e) {
    if (e) e.preventDefault();
    var slot = slotById(state.bookingTarget);
    var ground = slot ? clubById(slot.club_id) : null;
    if (!slot || !ground) {
      closeDialog(els.bookingDialog);
      toast("That ground slot is no longer available.", "error");
      reloadBoard(null);
      return;
    }
    var msg = String(els.bookingMessage ? els.bookingMessage.value : "").trim();
    if (msg.length > 200) {
      setFormMessage(els.bookingError, "Keep your message under 200 characters.");
      return;
    }
    hideFormMessage(els.bookingError);
    withBtnLoading(els.bookingSubmit, async function () {
      try {
        await API.bookings.create({ ground_id: ground.id, slot_id: slot.id, message: msg });
      } catch (err) {
        var em = errMsg(err, "Could not send your ground request.");
        if (err && err.code === "P0001" && /(free plan|starter|pro|upgrade|limit)/i.test(em)) {
          setFormMessage(els.bookingError, em, {
            linkLabel: "See plans",
            onLink: function () {
              closeDialog(els.bookingDialog);
              state.pendingIntent = { type: "booking", slotId: slot.id };
              navigate("plans");
            }
          });
        } else {
          setFormMessage(els.bookingError, em);
        }
        return;
      }
      closeDialog(els.bookingDialog);
      state.bookingTarget = null;
      if (els.bookingMessage) els.bookingMessage.value = "";
      toast("Request sent to " + ground.name + ". Numbers unlock when they accept.", "ok");
      await syncAfterChange();
    });
  }

  /* ==========================================================================
     Respond / cancel helpers (shared by Inbox and Match AI)
     ========================================================================== */

  function respondChallenge(id, status) {
    var ch = state.challenges.filter(function (c) { return c.id === id; })[0];
    if (!ch) { toast("That challenge could not be found. Refresh and try again.", "error"); return; }
    if (ch.status !== "pending") { toast("This challenge has already been answered.", "info"); return; }
    var slot = slotById(ch.slot_id);
    var other = clubById(ch.from_club);
    var otherName = other ? other.name : "This club";
    if (status === "accepted") {
      if (!slot || slot.taken) {
        toast("This slot is no longer open, so the challenge can't be accepted.", "error");
        reloadBoard(null);
        return;
      }
      askConfirm({
        title: "Accept this challenge?",
        text: otherName + " proposed " + slotWhenText(slot) + ". Accepting locks the slot, unlocks phone numbers for both clubs and automatically declines any other pending requests for it.",
        okLabel: "Accept challenge",
        icon: "check",
        onOk: async function () {
          await API.challenges.respond(id, "accepted");
          await syncAfterChange();
          toast("Challenge accepted — contact numbers are unlocked.", "ok");
        }
      });
    } else {
      askConfirm({
        title: "Decline this challenge?",
        text: otherName + " proposed " + (slot ? slotWhenText(slot) : "this slot") + ". Their number stays private and the slot stays open for other clubs.",
        tone: "info",
        okLabel: "Decline challenge",
        cancelLabel: "Keep it",
        icon: "x",
        onOk: async function () {
          await API.challenges.respond(id, "declined");
          await syncAfterChange();
          toast("Challenge declined.", "info");
        }
      });
    }
  }

  function cancelChallenge(id) {
    var ch = state.challenges.filter(function (c) { return c.id === id; })[0];
    if (!ch) { toast("That challenge could not be found. Refresh and try again.", "error"); return; }
    if (ch.status !== "pending") { toast("Only pending challenges can be cancelled.", "info"); return; }
    var slot = slotById(ch.slot_id);
    var target = clubById(ch.to_club);
    askConfirm({
      title: "Cancel this challenge?",
      text: "Your challenge to " + (target ? target.name : "this club") + " for " + (slot ? slotWhenText(slot) : "this slot") + " will be withdrawn. You can send a new one if the slot is still open.",
      tone: "danger",
      okLabel: "Cancel challenge",
      cancelLabel: "Keep challenge",
      icon: "x",
      onOk: async function () {
        await API.challenges.cancel(id);
        await syncAfterChange();
        toast("Challenge cancelled.", "info");
      }
    });
  }

  function respondBooking(id, status) {
    var b = state.bookings.filter(function (x) { return x.id === id; })[0];
    if (!b) { toast("That ground request could not be found. Refresh and try again.", "error"); return; }
    if (b.status !== "pending") { toast("This ground request has already been answered.", "info"); return; }
    var slot = slotById(b.slot_id);
    var requester = clubById(b.club_id);
    var requesterName = requester ? requester.name : "This club";
    if (status === "accepted") {
      if (!slot || slot.taken) {
        toast("This ground slot is no longer free, so the request can't be accepted.", "error");
        reloadBoard(null);
        return;
      }
      askConfirm({
        title: "Accept this ground request?",
        text: requesterName + " requested your ground for " + slotWhenText(slot) + ". Accepting locks the slot, unlocks phone numbers for both of you and automatically declines other pending requests for it.",
        okLabel: "Accept request",
        icon: "check",
        onOk: async function () {
          await API.bookings.respond(id, "accepted");
          await syncAfterChange();
          toast("Ground request accepted — contact numbers are unlocked.", "ok");
        }
      });
    } else {
      askConfirm({
        title: "Decline this ground request?",
        text: requesterName + "'s request for " + (slot ? slotWhenText(slot) : "this slot") + " will be declined. Their number stays private and the slot stays free.",
        tone: "info",
        okLabel: "Decline request",
        cancelLabel: "Keep it",
        icon: "x",
        onOk: async function () {
          await API.bookings.respond(id, "declined");
          await syncAfterChange();
          toast("Ground request declined.", "info");
        }
      });
    }
  }

  function cancelBooking(id) {
    var b = state.bookings.filter(function (x) { return x.id === id; })[0];
    if (!b) { toast("That ground request could not be found. Refresh and try again.", "error"); return; }
    if (b.status !== "pending") { toast("Only pending requests can be cancelled.", "info"); return; }
    var slot = slotById(b.slot_id);
    var ground = clubById(b.ground_id);
    askConfirm({
      title: "Cancel this ground request?",
      text: "Your request to " + (ground ? ground.name : "this ground") + " for " + (slot ? slotWhenText(slot) : "this slot") + " will be withdrawn. You can request the slot again while it's still free.",
      tone: "danger",
      okLabel: "Cancel request",
      cancelLabel: "Keep request",
      icon: "x",
      onOk: async function () {
        await API.bookings.cancel(id);
        await syncAfterChange();
        toast("Ground request cancelled.", "info");
      }
    });
  }

  /* ==========================================================================
     Match AI
     ========================================================================== */

  function priceOf(planId) {
    var p = planById(planId);
    return p && Number.isFinite(Number(p.price)) ? Number(p.price) : 0;
  }
  function daysOf(planId) {
    var p = planById(planId);
    return p && Number.isFinite(Number(p.days)) ? Number(p.days) : 0;
  }

  function agentContext() {
    return {
      user: state.user,
      myClub: state.myClub,
      me: { challenges: state.challenges, bookings: state.bookings, sub: state.sub, plan: state.plan, matchDetails: state.matchDetails },
      plan: state.plan || activePlan(),
      isPro: state.isPro,
      isAdmin: state.isAdmin,
      city: (CFG.CITY || "Sialkot"),
      board: { clubs: state.clubs, slots: state.slots, results: state.results, fixtures: state.fixtures },
      contacts: state.contacts
    };
  }

  var agentActions = {
    navigate: function (view) { navigate(view); },
    openChallenge: function (slotOrId) {
      openChallenge(typeof slotOrId === "string" ? slotOrId : (slotOrId && slotOrId.id));
    },
    openBooking: function (slotOrId) {
      openBooking(typeof slotOrId === "string" ? slotOrId : (slotOrId && slotOrId.id));
    },
    openPoster: function (type, options) { openPosterStudio(type, options || {}); },
    openResult: function (challengeId) { openResultDialog(challengeId); },
    openFinalise: function (challengeId) { openFinaliseWizard(challengeId); },
    openFinaliseForNext: function () {
      var list = acceptedMatchList();
      if (!list.length) { toast("Accept a challenge first - then Match AI can finalise the ground.", "info"); navigate("find"); return; }
      var today = todayPK();
      var next = list.filter(function (m) { return m.slot && m.slot.day >= today; })[0] || list[0];
      openFinaliseWizard(next.challenge.id);
    },
    respondChallenge: function (id, status) { respondChallenge(id, status); },
    respondBooking: function (id, status) { respondBooking(id, status); },
    cancelChallenge: function (id) { cancelChallenge(id); },
    cancelBooking: function (id) { cancelBooking(id); },
    openCheckout: function (planId) { openCheckout(planId); },
    openAuth: function (mode) { openAuth(mode || "log"); },
    openWhatsApp: function (phone, text) { window.open(waLink(phone, text), "_blank", "noopener"); }
  };

  function syncAgentState() {
    if (!window.MF_AGENT || !agentMounted) return;
    if (!state.user) { agentKey = ""; return; }
    var key = [
      state.user.id,
      state.myClub ? state.myClub.id : "no-club",
      state.myClub ? state.myClub.kind : "",
      state.plan ? state.plan.id : "free",
      state.isPro ? "paid" : "demo",
      state.isAdmin ? "admin" : "user",
      String(state.results.length),
      String(state.fixtures.length),
      String(state.matchDetails.length)
    ].join("|");
    if (key !== agentKey) {
      agentKey = key;
      window.MF_AGENT.reset();
    }
  }

  function renderAgentView() {
    var locked = els.agentLocked, app = els.agentApp;
    if (!locked || !app) return;
    
    // ADMIN OVERRIDE: Admin does not need a paid plan for Match AI
    var hasAccess = state.isPro || state.isAdmin;
    
    var wall = null;
    if (state.loading) {
      wall = authWall({
        eyebrow: "Match AI",
        title: "Warming up Match AI…",
        text: "Loading the live Sialkot board and your account so Match AI can read them."
      });
    } else if (state.boardError && !state.clubs.length && !state.slots.length) {
      wall = authWall({
        eyebrow: "Match AI",
        title: "The live board didn't load",
        text: state.boardError || "Check your connection and try again.",
        buttons: [{ label: "Try again", icon: "refresh", tone: "lime", onClick: function () { reloadBoard(els.agentRefreshBtn); } }]
      });
    } else if (!state.user) {
      wall = authWall({
        eyebrow: "Match AI",
        title: "Match AI finds your next Sialkot fixture",
        text: "Log in to ask Match AI for open slots, free Sialkot grounds, your accepted matches, ground finalisation and poster shortcuts. Starter and Pro unlock the full assistant; Free is a demo preview.",
        buttons: [
          { label: "Log in", icon: "user", tone: "lime", onClick: function () { openAuth("log"); } },
          { label: "Create an account", icon: "plus", tone: "outline", onClick: function () { openAuth("reg"); } },
          goButton("See plans", "plans", "outline", "card")
        ]
      });
    } else if (!state.myClub) {
      wall = authWall({
        eyebrow: "One more step",
        title: "Finish your club setup to unlock Match AI",
        text: "Match AI reads your profile, slots and requests. Create your club or ground profile in Sialkot and it starts working straight away.",
        buttons: [goButton("Set up my club", "club", "lime", "club")]
      });
    } else if (!hasAccess) {
      wall = authWall({
        eyebrow: "Upgrade required",
        title: "Unlock Match AI",
        text: "Match AI requires a Starter or Pro plan to help finalise your matches and create posters. Your Free demo account is limited.",
        buttons: [
          goButton("See plans", "plans", "lime", "card")
        ]
      });
    }
    
    if (wall) {
      setChildren(locked, [wall]);
      locked.hidden = false;
      app.hidden = true;
      return;
    }
    locked.hidden = true;
    app.hidden = false;
    
    if (els.agentDemoNote) {
      // Admin doesn't get the demo note, others on Free/Starter/Pro might
      var showDemoNote = !hasAccess; 
      els.agentDemoNote.hidden = !showDemoNote;
      if (showDemoNote) {
        setChildren(els.agentDemoNote, [
          icon("info"),
          el("span", { text: "Demo preview — the Free plan lets you explore Match AI, but holding matches, finalising grounds and posters need Starter (Rs 299) or Pro (Rs 499)." }),
          button({ label: "See plans", icon: "card", tone: "lime", size: "sm", onClick: function () { navigate("plans"); } })
        ]);
      }
    }
    syncAgentState();
  }

  /* ==========================================================================
     Matches & results
     ========================================================================== */

  function acceptedMatchList() {
    if (!state.user) return [];
    var me = state.user.id;
    return state.challenges.filter(function (c) {
      return c.status === "accepted" && (c.from_club === me || c.to_club === me);
    }).map(function (c) {
      var rivalId = c.from_club === me ? c.to_club : c.from_club;
      return {
        challenge: c,
        slot: slotById(c.slot_id),
        rival: clubById(rivalId),
        isHost: c.to_club === me,
        result: resultForChallenge(c.id)
      };
    }).filter(function (m) { return !!m.rival; }).sort(function (a, b) {
      var pa = a.slot ? isPastSlot(a.slot) : true;
      var pb = b.slot ? isPastSlot(b.slot) : true;
      if (pa !== pb) return pa ? 1 : -1;
      if (!a.slot && !b.slot) return String(b.challenge.created_at || "").localeCompare(String(a.challenge.created_at || ""));
      if (!a.slot) return 1;
      if (!b.slot) return -1;
      var ka = a.slot.day + "|" + String(a.slot.time).slice(0, 5);
      var kb = b.slot.day + "|" + String(b.slot.time).slice(0, 5);
      return pa ? kb.localeCompare(ka) : ka.localeCompare(kb);
    });
  }

  function waMatchText(m, rival) {
    var my = state.myClub ? state.myClub.name : "Our club";
    var when = m.slot ? " for " + slotWhenText(m.slot) : "";
    return "Salam " + rival.name + "! " + my + " here — our matchfinder fixture is confirmed" + when + ". Let's sort out kits, ball and kick-off.";
  }

  function mdStatusLabel(md) {
    var s = md && md.status ? md.status : "details";
    if (s === "teams_ready") return "Teams sent to AI";
    if (s === "ground_finalised") return "Ground finalised";
    if (s === "squads_ready") return "Lineup ready";
    if (s === "result_recorded") return "Result recorded";
    return "Team details saved";
  }

  function matchCard(m) {
    var c = m.challenge, rival = m.rival, slot = m.slot, result = m.result, myClub = state.myClub;
    var md = matchDetailsFor(c.id);
    var from = clubById(c.from_club) || (m.isHost ? rival : myClub) || { name: "Challenger" };
    var to = clubById(c.to_club) || (m.isHost ? myClub : rival) || { name: "Host" };
    var card = el("article", { class: "match-card" });

    card.appendChild(el("div", { class: "match-top" }, [
      textPill(m.isHost ? "lime" : "muted", m.isHost ? "You host" : "You challenged"),
      result ? textPill("open", "Full time") : md ? textPill("accepted", mdStatusLabel(md)) : statusPill("accepted")
    ]));

    card.appendChild(el("div", { class: "match-teams" }, [
      el("div", { class: "match-team" }, [
        md && md.team_a_logo ? teamBadge(md.team_a_logo, from.name) : clubAvatar(from),
        el("strong", { text: (md && md.team_a_name) || from.name }),
        el("span", { text: "Challenger" })
      ]),
      el("span", { class: "match-vs", "aria-hidden": "true", text: "VS" }),
      el("div", { class: "match-team" }, [
        md && md.team_b_logo ? teamBadge(md.team_b_logo, to.name) : clubAvatar(to),
        el("strong", { text: (md && md.team_b_name) || to.name }),
        el("span", { text: "Host" })
      ])
    ]));

    var when = el("div", { class: "match-when" });
    if (md && md.day && md.ground_name) {
      when.appendChild(el("span", null, [icon("calendar"), dayLine(md.day)]));
      when.appendChild(el("span", null, [icon("clock"), timeLabel(md.time)]));
      when.appendChild(el("span", null, [icon("ground"), md.ground_name + (md.ground_address ? " · " + md.ground_address : "")]));
    } else if (slot) {
      when.appendChild(el("span", null, [icon("calendar"), dayLine(slot.day)]));
      when.appendChild(el("span", null, [icon("clock"), timeLabel(slot.time)]));
      when.appendChild(el("span", null, [icon("pin"), (to.address ? to.address + ", " : "") + (to.city || "Sialkot")]));
    } else {
      when.appendChild(el("span", null, [icon("info"), "Slot details are no longer available"]));
    }
    card.appendChild(when);

    if (md && md.ground_name && md.price_final > 0) {
      var cost = el("div", { class: "match-ground-cost" }, [
        icon("card"),
        el("span", {
          text: "Ground: " + formatRs(md.price_final) + (md.discount_pct ? " (" + md.discount_pct + "% " + state.plan.name + " discount, was " + formatRs(md.price_original) + ")" : "")
        })
      ]);
      card.appendChild(cost);
    }

    if (result) {
      card.appendChild(el("div", { class: "match-result-line" }, [
        el("span", { text: (md && md.team_a_name) || from.name }),
        el("b", { text: result.from_goals + " – " + result.to_goals }),
        el("span", { text: (md && md.team_b_name) || to.name }),
        el("span", { class: "sr-only", text: " full time" })
      ]));
    }

    var contact = el("div", { class: "match-contact" });
    var phone = state.contacts[rival.id] || "";
    if (phone) {
      contact.appendChild(el("span", { text: "Rival contact" }));
      contact.appendChild(contactChip(phone));
      contact.appendChild(waButton(phone, waMatchText(m, rival), "WhatsApp", "sm"));
    } else {
      contact.appendChild(el("span", { class: "lock-line" }, [icon("lock"), el("span", { text: "Contact details aren't loaded — refresh to try again." })]));
    }
    card.appendChild(contact);

    /* ---- Match AI finalisation block ---- */
    var aiBox = el("div", { class: "match-ai" });
    var mdStatus = md ? (md.status || "details") : "";
    var aiText = !md || mdStatus === "details"
      ? "Match AI collects both teams' logo, name, phone and location, then finds a free Sialkot ground."
      : mdStatus === "teams_ready"
        ? "Teams sent to Match AI — the ground search is ready to continue."
        : mdStatus === "ground_finalised"
          ? "Ground finalised — next, Match AI asks both teams for player positions and photos for the lineup poster."
          : "Lineup ready — " + ((md.squad_a || []).length + (md.squad_b || []).length) + " players in both squads. Add the score after full time for the after-match poster.";
    aiBox.appendChild(el("div", { class: "match-ai-copy" }, [
      el("span", { class: "match-ai-icon" }, icon("spark")),
      el("span", { text: aiText })
    ]));
    var aiActs = el("div", { class: "match-ai-actions" });
    if (state.isPro) {
      if (!md || mdStatus === "details" || mdStatus === "teams_ready") {
        aiActs.appendChild(button({
          label: md && mdStatus === "teams_ready" ? "Continue ground finalisation" : "Finalise ground with Match AI",
          icon: "spark", tone: "lime", size: "sm",
          onClick: function () { openFinaliseWizard(c.id); }
        }));
      } else if (mdStatus === "ground_finalised") {
        aiActs.appendChild(button({
          label: "Add squads & create lineup poster", icon: "users", tone: "lime", size: "sm",
          onClick: function () { openFinaliseWizard(c.id); }
        }));
      } else {
        aiActs.appendChild(button({
          label: "Lineup poster", icon: "spark", tone: "lime", size: "sm",
          onClick: function () { openPosterStudio("lineup", { challengeId: c.id }); }
        }));
        if (result) {
          aiActs.appendChild(button({
            label: "After-match poster", icon: "trophy", tone: "dark", size: "sm",
            onClick: function () { openPosterStudio("result", { challengeId: c.id }); }
          }));
        } else {
          aiActs.appendChild(button({
            label: "Update squads", icon: "edit", tone: "outline", size: "sm",
            onClick: function () { openFinaliseWizard(c.id); }
          }));
        }
      }
    } else {
      aiActs.appendChild(el("button", {
        type: "button", class: "btn btn-outline btn-sm", onClick: function () {
          goPro("Match AI ground finalisation and posters need Starter (Rs 299 · 6 matches/month) or Pro (Rs 499 · 25 matches/month). Free is a demo preview only.");
        }
      }, [icon("lock"), el("span", { text: "Match AI finalisation · Starter / Pro" })]));
    }
    aiBox.appendChild(aiActs);
    card.appendChild(aiBox);

    var actions = el("div", { class: "match-actions" });
    if (result) {
      actions.appendChild(button({ label: "Edit result", icon: "edit", tone: "outline", size: "sm", onClick: function () { openResultDialog(c.id); } }));
      if (state.isPro) {
        actions.appendChild(button({ label: "After-match poster", icon: "spark", tone: "dark", size: "sm", onClick: function () { openPosterStudio("result", { resultId: result.id, challengeId: c.id }); } }));
      }
    } else {
      actions.appendChild(button({ label: "Add result", icon: "whistle", tone: "outline", size: "sm", onClick: function () { openResultDialog(c.id); } }));
    }
    if (state.isPro && md && mdStatus !== "squads_ready" && mdStatus !== "ground_finalised") {
      /* poster shortcut is shown inside the Match AI block once the lineup is ready */
    }
    if (!state.isPro) {
      actions.appendChild(el("span", { class: "lock-line" }, [icon("lock"), el("span", { text: "Posters: Starter / Pro" })]));
    }
    card.appendChild(actions);
    return card;
  }

  function goPro(message) {
    navigate("plans");
    if (message) toast(message, "info");
  }

  /* ==========================================================================
     Match AI — ground finalisation wizard
     ========================================================================== */

  var FINALISE_STEPS = [
    { n: 1, label: "Team details" },
    { n: 2, label: "AI ground search" },
    { n: 3, label: "Squads & poster" },
    { n: 4, label: "Match day" }
  ];

  function findChallengeById(id) {
    return state.challenges.filter(function (c) { return c && c.id === id; })[0] || null;
  }

  function moneyNumber(text) {
    var n = Number(String(text === null || text === undefined ? "" : text).replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) ? n : 0;
  }

  function planPriceLine(original) {
    var plan = activePlan();
    var pct = planDiscount(plan);
    var orig = Math.max(0, Number(original) || 0);
    var fin = orig > 0 && pct > 0 ? Math.round(orig * (1 - pct / 100)) : orig;
    return { plan: plan, pct: pct, original: orig, final: fin, saved: Math.max(0, orig - fin) };
  }

  function teamBadge(logo, name, extra) {
    var box = el("span", { class: "team-badge" + (extra ? " " + extra : ""), "aria-hidden": "true" });
    if (logo) box.appendChild(el("img", { src: logo, alt: "", class: "team-badge-img" }));
    else box.appendChild(el("span", { class: "team-badge-mono", text: initials(name || "Team") }));
    return box;
  }

  function readImageAsDataUrl(file, maxBytes, label, cb) {
    if (!file) { cb(""); return; }
    var okTypes = ["image/png", "image/jpeg", "image/webp"];
    if (okTypes.indexOf(String(file.type || "").toLowerCase()) === -1) {
      cb(null, label + " must be a PNG, JPG or WebP image.");
      return;
    }
    if (file.size > maxBytes) {
      cb(null, label + " is too large (" + Math.round(file.size / 1024) + " KB). Use an image under " + Math.round(maxBytes / 1024) + " KB.");
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var res = String(reader.result || "");
      if (!/^data:image\/(png|jpeg|webp);base64,/i.test(res)) { cb(null, label + " could not be read as an image."); return; }
      cb(res);
    };
    reader.onerror = function () { cb(null, label + " could not be read. Try a smaller image."); };
    reader.readAsDataURL(file);
  }

  function searchSialkotGrounds(day, time) {
    var t = toMin(time);
    if (!Number.isFinite(t)) t = 18 * 60;
    var items = [];

    /* 1. Live open ground slots posted by Sialkot grounds on matchfinder */
    state.slots.forEach(function (s) {
      if (!s || s.taken || !s.day || s.day < todayPK()) return;
      var g = clubById(s.club_id);
      if (!g || g.kind !== "ground") return;
      var st = String(s.time || "").slice(0, 5);
      var price = g.price || "";
      items.push({
        key: "slot:" + s.id, slotId: s.id, source: "slot", groundId: g.id,
        groundName: g.name, area: g.address || g.city || "Sialkot", address: g.address || g.city || "Sialkot",
        day: s.day, time: st, price: price || "Ask ground", priceOriginal: moneyNumber(price),
        surface: g.kind === "ground" ? "Football ground · Sialkot" : "Football pitch", note: s.note || "",
        freeAtPreferred: s.day === day && st === time,
        rank: s.day === day ? (st === time ? 0 : 1) : 2
      });
    });

    /* 2. Partner network — top Sialkot grounds with their opening hours */
    (CFG.TOP_GROUNDS || []).forEach(function (g) {
      var open = toMin(g.open), close = toMin(g.close);
      if (close <= open) close += 1440;
      var free = (t >= open && t < close) || (t + 1440 >= open && t + 1440 < close);
      var pv = Number(g.priceValue) || 0;
      items.push({
        key: "partner:" + g.id, slotId: null, source: "partner", groundId: g.id,
        groundName: g.name, area: g.area || "Sialkot", address: g.address || "Sialkot",
        day: day, time: time, open: g.open, close: g.close,
        price: g.price || (formatRs(pv) + " / hour"), priceOriginal: pv,
        surface: g.surface || "Football pitch",
        freeAtPreferred: free, rank: free ? 3 : 4
      });
    });

    items.sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.source !== b.source) return a.source === "slot" ? -1 : 1;
      if (a.priceOriginal !== b.priceOriginal) return a.priceOriginal - b.priceOriginal;
      return String(a.groundName).localeCompare(String(b.groundName));
    });
    return { day: day, time: time, items: items };
  }

  function openFinaliseWizard(challengeId) {
    if (!state.user) { openAuth("log"); return; }
    if (!state.myClub) { toast("Finish setting up your profile first.", "info"); navigate("club"); return; }
    if (!state.isPro) {
      goPro("Match AI ground finalisation is included with Starter (Rs 299 · 6 matches/month) and Pro (Rs 499 · 25 matches/month). Free is a demo preview only.");
      return;
    }
    var ch = findChallengeById(challengeId);
    if (!ch || ch.status !== "accepted" || (ch.from_club !== state.user.id && ch.to_club !== state.user.id)) {
      toast("Only the two clubs in an accepted match can finalise its ground.", "error");
      return;
    }
    if (!els.finaliseDialog || !els.finaliseBody) { toast("The finalisation dialog is unavailable right now.", "error"); return; }

    var md = matchDetailsFor(ch.id) || {};
    var slot = slotById(ch.slot_id);
    var from = clubById(ch.from_club) || { name: "Challenger" };
    var to = clubById(ch.to_club) || { name: "Host" };
    var rivalId = ch.from_club === state.user.id ? ch.to_club : ch.from_club;
    var squadA = Array.isArray(md.squad_a) ? md.squad_a.map(function (p) { return { name: p.name || "", position: p.position || "MF", photo: p.photo || "" }; }) : [];
    var squadB = Array.isArray(md.squad_b) ? md.squad_b.map(function (p) { return { name: p.name || "", position: p.position || "MF", photo: p.photo || "" }; }) : [];
    var myPhone = state.phone || "";
    var step = 1;
    if (md.status === "teams_ready") step = 2;
    else if (md.status === "ground_finalised") step = 3;
    else if (md.status === "squads_ready" && squadA.length && squadB.length) step = 4;
    else if (md.status === "squads_ready") step = 3;

    state.finalise = {
      challengeId: ch.id,
      step: step,
      from: from, to: to,
      rivalPhone: state.contacts[rivalId] || "",
      day: md.day || (slot ? slot.day : addDays(todayPK(), 3)),
      time: md.time ? String(md.time).slice(0, 5) : (slot ? String(slot.time).slice(0, 5) : "18:00"),
      teams: {
        a: {
          name: md.team_a_name || from.name || "",
          logo: md.team_a_logo || "",
          phone: md.team_a_phone || (ch.from_club === state.user.id ? myPhone : (state.contacts[ch.from_club] || "")),
          location: md.team_a_location || "Sialkot"
        },
        b: {
          name: md.team_b_name || to.name || "",
          logo: md.team_b_logo || "",
          phone: md.team_b_phone || (ch.to_club === state.user.id ? myPhone : (state.contacts[ch.to_club] || "")),
          location: md.team_b_location || "Sialkot"
        }
      },
      search: null,
      selectedKey: "",
      squads: { a: squadA, b: squadB }
    };
    if (!state.finalise.squads.a.length) state.finalise.squads.a.push({ name: "", position: "MF", photo: "" });
    if (!state.finalise.squads.b.length) state.finalise.squads.b.push({ name: "", position: "MF", photo: "" });
    hideFormMessage(els.finaliseError);
    openDialog(els.finaliseDialog);
    renderFinaliseWizard();
  }

  function finaliseStepsBar(active) {
    var list = el("ol", { class: "fin-steps", "aria-label": "Match finalisation progress" });
    FINALISE_STEPS.forEach(function (s) {
      var stateCls = s.n < active ? " is-done" : s.n === active ? " is-active" : "";
      list.appendChild(el("li", { class: "fin-step" + stateCls, "aria-current": s.n === active ? "step" : null }, [
        el("span", { class: "fin-step-num", text: s.n < active ? "✓" : String(s.n) }),
        el("span", { class: "fin-step-label", text: s.label })
      ]));
    });
    return list;
  }

  function renderFinaliseWizard() {
    var f = state.finalise;
    if (!f || !els.finaliseBody) return;
    var host = els.finaliseBody;
    clear(host);
    if (els.finaliseTitle) els.finaliseTitle.textContent = (f.teams.a.name || f.from.name) + " vs " + (f.teams.b.name || f.to.name);
    if (els.finaliseSteps) setChildren(els.finaliseSteps, [finaliseStepsBar(f.step)]);
    if (f.step === 1) renderFinaliseTeams(host);
    else if (f.step === 2) renderFinaliseGrounds(host);
    else if (f.step === 3) renderFinaliseSquads(host);
    else renderFinaliseDone(host);
    var scroller = els.finaliseDialog ? els.finaliseDialog.querySelector(".modal-body") : null;
    if (scroller && typeof scroller.scrollTo === "function") { try { scroller.scrollTo(0, 0); } catch (e) { /* ignore */ } }
  }

  function teamFieldBlock(teamKey, title, roleText, t) {
    var wrap = el("div", { class: "fin-team" });
    var headBadge = teamBadge(t.logo, t.name || title, "team-badge--lg");
    var headName = el("strong", { text: title });
    var head = el("div", { class: "fin-team-head" }, [
      headBadge,
      el("div", null, [headName, el("span", { class: "fin-team-role", text: roleText })])
    ]);
    wrap.appendChild(head);

    var grid = el("div", { class: "fin-team-grid" });

    /* logo */
    var logoField = el("div", { class: "form-field fin-logo-field" });
    logoField.appendChild(el("span", { class: "label", text: "Team logo" }));
    var logoRow = el("div", { class: "fin-logo-row" });
    var preview = el("span", { class: "fin-logo-preview" });
    var logoNote = el("span", { class: "fin-logo-ok", text: t.logo ? "Logo ready" : "Optional — initials used" });
    function paintLogoPreview() {
      clear(preview);
      if (t.logo) preview.appendChild(el("img", { src: t.logo, alt: "" }));
      else preview.appendChild(el("span", { class: "team-badge-mono", text: initials(t.name || "Team") }));
      var hb = headBadge;
      clear(hb);
      if (t.logo) hb.appendChild(el("img", { src: t.logo, alt: "", class: "team-badge-img" }));
      else hb.appendChild(el("span", { class: "team-badge-mono", text: initials(t.name || "Team") }));
      logoNote.textContent = t.logo ? "Logo ready" : "Optional — initials used";
      logoNote.classList.toggle("is-ready", !!t.logo);
    }
    var fid = "finLogoFile" + teamKey;
    var file = el("input", { type: "file", id: fid, accept: "image/png,image/jpeg,image/webp", class: "fin-file" });
    file.addEventListener("change", function () {
      var picked = file.files && file.files[0];
      if (!picked) return;
      readImageAsDataUrl(picked, 400000, "Team logo", function (data, err) {
        if (err) { setFormMessage(els.finaliseError, err); file.value = ""; return; }
        hideFormMessage(els.finaliseError);
        t.logo = data;
        paintLogoPreview();
      });
    });
    var pickBtn = el("label", { class: "btn btn-outline btn-sm fin-file-btn", for: fid }, [icon("share"), el("span", { text: "Upload logo" })]);
    logoRow.appendChild(preview);
    logoRow.appendChild(file);
    logoRow.appendChild(pickBtn);
    logoField.appendChild(logoRow);
    logoField.appendChild(logoNote);
    logoField.appendChild(el("span", { class: "field-hint", text: "PNG, JPG or WebP under 400 KB." }));
    grid.appendChild(logoField);

    var nameInput = el("input", { type: "text", id: "finalName" + teamKey, maxlength: "60", placeholder: "Team name", value: t.name || "", autocomplete: "off" });
    nameInput.addEventListener("input", function () {
      t.name = nameInput.value;
      paintLogoPreview();
    });
    grid.appendChild(fieldNode("Team name", nameInput, { hint: "Shown on the lineup and after-match posters." }));

    var phoneInput = el("input", { type: "tel", id: "finalPhone" + teamKey, maxlength: "20", placeholder: "0300 1234567", value: t.phone || "", autocomplete: "off", inputmode: "tel" });
    phoneInput.addEventListener("input", function () { t.phone = phoneInput.value; });
    grid.appendChild(fieldNode("Phone number", phoneInput, { hint: "Private. Match AI uses it to WhatsApp ground and squad requests." }));

    var locInput = el("input", { type: "text", id: "finalLocation" + teamKey, maxlength: "100", placeholder: "Area in Sialkot", value: t.location || "", autocomplete: "off" });
    locInput.addEventListener("input", function () { t.location = locInput.value; });
    grid.appendChild(fieldNode("Location", locInput, { full: true, hint: "Neighbourhood or home ground in Sialkot, e.g. Cantt · Garrison Road." }));

    wrap.appendChild(grid);
    paintLogoPreview();
    return wrap;
  }

  function renderFinaliseTeams(host) {
    var f = state.finalise;
    var ch = findChallengeById(f.challengeId);
    host.appendChild(el("div", { class: "fin-intro" }, [
      el("span", { class: "fin-intro-icon" }, icon("spark")),
      el("div", null, [
        el("strong", { text: "Step 1 · Ask both teams for their logo, name, phone number and location" }),
        el("p", { text: "Match AI sends both teams' details to its ground finder, checks which Sialkot grounds are free at your preferred time and finalises the venue for both teams." })
      ])
    ]));

    var iAmFrom = !!(ch && ch.from_club === state.user.id);
    var rivalClub = iAmFrom ? f.to : f.from;
    var rivalKey = iAmFrom ? "B" : "A";
    var askRow = el("div", { class: "fin-ask" });
    var waMsg = "Salam " + (rivalClub.name || "team") + "! " + ((state.myClub && state.myClub.name) || "Our club") +
      " here — our matchfinder match is accepted. Please share your team logo, team name, phone number and location so Match AI can finalise a free ground for us in Sialkot.";
    if (f.rivalPhone) askRow.appendChild(waButton(f.rivalPhone, waMsg, "Ask " + (rivalClub.name || "rival") + " on WhatsApp", "sm"));
    else askRow.appendChild(el("span", { class: "lock-line" }, [icon("lock"), el("span", { text: (rivalClub.name || "Rival") + " phone hasn't loaded yet — refresh the board, or ask them in your team chat for their logo and location." })]));
    askRow.appendChild(el("span", { class: "fin-ask-hint", text: "Tip: ask the rival captain to WhatsApp their logo and location, then add both teams below." }));
    host.appendChild(askRow);

    var winRow = el("div", { class: "form-grid fin-window" });
    var dayInput = el("input", { type: "date", id: "finaliseDay", value: f.day, min: todayPK() });
    dayInput.addEventListener("change", function () { if (dayInput.value) f.day = dayInput.value; });
    winRow.appendChild(fieldNode("Preferred match day", dayInput, { hint: "Live Sialkot slots and partner grounds are checked for this day." }));
    var timeInput = el("input", { type: "time", id: "finaliseTime", value: f.time, step: "300" });
    timeInput.addEventListener("change", function () { if (timeInput.value) f.time = String(timeInput.value).slice(0, 5); });
    winRow.appendChild(fieldNode("Preferred kick-off time", timeInput, { hint: "24-hour. Partner grounds open from 15:00." }));
    host.appendChild(winRow);

    var teamsWrap = el("div", { class: "fin-teams" });
    teamsWrap.appendChild(teamFieldBlock("A", (f.teams.a.name || f.from.name) + " · challenger", "Team A · challenger", f.teams.a));
    teamsWrap.appendChild(teamFieldBlock("B", (f.teams.b.name || f.to.name) + " · host", "Team B · host", f.teams.b));
    host.appendChild(teamsWrap);

    host.appendChild(el("div", { class: "modal-actions fin-actions" }, [
      button({ label: "Cancel", tone: "ghost", onClick: function () { closeDialog(els.finaliseDialog); } }),
      el("button", { type: "button", class: "btn btn-lime", id: "finaliseSendBtn", onClick: function () { handleFinaliseTeams(); } }, [
        icon("spark"), el("span", { text: "Send both teams to Match AI" })
      ])
    ]));
  }

  function handleFinaliseTeams() {
    var f = state.finalise;
    if (!f) return;
    var errNode = els.finaliseError;
    hideFormMessage(errNode);
    var dayEl = $("finaliseDay"), timeEl = $("finaliseTime");
    if (dayEl && dayEl.value) f.day = dayEl.value;
    if (timeEl && timeEl.value) f.time = String(timeEl.value).slice(0, 5);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.day) || f.day < todayPK()) {
      setFormMessage(errNode, "Pick today or a future date for the match.");
      return;
    }
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(f.time)) {
      setFormMessage(errNode, "Pick a valid kick-off time (24-hour, e.g. 18:00).");
      return;
    }
    var problems = [];
    [["a", "Team A (" + f.from.name + ")"], ["b", "Team B (" + f.to.name + ")"]].forEach(function (pair) {
      var t = f.teams[pair[0]], label = pair[1];
      t.name = String(t.name || "").trim();
      t.location = String(t.location || "").trim();
      var phone = API.normalizePakPhone ? API.normalizePakPhone(t.phone || "") : String(t.phone || "").trim();
      if (t.name.length < 2 || t.name.length > 60) problems.push(label + " needs a team name (2–60 characters).");
      else if (!phone) problems.push(label + " needs a valid Pakistani phone number, like 0300 1234567.");
      else if (t.location.length < 2 || t.location.length > 100) problems.push(label + " needs a location (2–100 characters) — e.g. Cantt, Sialkot.");
      else t.phone = phone;
    });
    if (problems.length) { setFormMessage(errNode, problems[0]); return; }

    var btn = $("finaliseSendBtn");
    withBtnLoading(btn, async function () {
      try {
        await API.matches.save({
          challenge_id: f.challengeId,
          team_a_name: f.teams.a.name, team_a_logo: f.teams.a.logo || "", team_a_phone: f.teams.a.phone, team_a_location: f.teams.a.location,
          team_b_name: f.teams.b.name, team_b_logo: f.teams.b.logo || "", team_b_phone: f.teams.b.phone, team_b_location: f.teams.b.location,
          preferred_day: f.day, preferred_time: f.time
        });
      } catch (err) {
        setFormMessage(errNode, errMsg(err, "Could not send both teams' details to Match AI."));
        return;
      }
      f.search = searchSialkotGrounds(f.day, f.time);
      f.selectedKey = "";
      f.step = 2;
      try { await syncAfterChange(); } catch (e) { /* keep the local wizard state */ }
      renderFinaliseWizard();
      toast("Both teams sent to Match AI — searching Sialkot grounds.", "ok");
    });
  }

  function renderFinaliseGrounds(host) {
    var f = state.finalise;
    var search = f.search || (f.search = searchSialkotGrounds(f.day, f.time));
    var plan = activePlan();
    var pct = planDiscount(plan);

    host.appendChild(el("div", { class: "fin-intro" }, [
      el("span", { class: "fin-intro-icon" }, icon("spark")),
      el("div", null, [
        el("strong", { text: "Step 2 · Match AI ground check in Sialkot" }),
        el("p", {
          text: "Match AI checked live ground slots on matchfinder and the opening hours of Sialkot's top grounds for " + dayLine(search.day) + " at " + timeLabel(search.time) +
            ". Your " + plan.name + " plan takes " + pct + "% off the ground price. Pick the ground Match AI should finalise for both teams."
        })
      ])
    ]));

    var live = search.items.filter(function (it) { return it.source === "slot"; }).length;
    var freePartner = search.items.filter(function (it) { return it.source === "partner" && it.freeAtPreferred; }).length;
    host.appendChild(el("div", { class: "fin-ai-findings" }, [
      el("span", { class: "status-pill status-pill--accepted" }, [icon("check"), el("span", { text: search.items.length + " options found" })]),
      el("span", { class: "status-pill status-pill--open" }, [el("span", { text: live + " live " + plural(live, "slot") + " on matchfinder" })]),
      el("span", { class: "status-pill status-pill--open" }, [el("span", { text: freePartner + " partner " + plural(freePartner, "ground") + " open at kick-off" })])
    ]));

    host.appendChild(el("div", { class: "fin-refilter" }, [
      el("span", { class: "fin-refilter-label", text: "Not the right time?" }),
      button({ label: "Change day or time", icon: "clock", tone: "ghost", size: "sm", onClick: function () { f.step = 1; hideFormMessage(els.finaliseError); renderFinaliseWizard(); } })
    ]));

    if (!search.items.length) {
      host.appendChild(emptyState({
        icon: "ground", title: "No Sialkot grounds available right now",
        text: "No live ground slots or partner grounds could be checked. Try another day or time, or ask the other team to suggest a ground."
      }));
      host.appendChild(el("div", { class: "modal-actions fin-actions" }, [
        button({ label: "Back to team details", icon: "edit", tone: "ghost", onClick: function () { f.step = 1; renderFinaliseWizard(); } }),
        button({ label: "Close", tone: "outline", onClick: function () { closeDialog(els.finaliseDialog); } })
      ]));
      return;
    }

    var cards = [];
    var list = el("div", { class: "fin-ground-list", role: "radiogroup", "aria-label": "Sialkot ground options" });
    search.items.forEach(function (it) {
      var money = planPriceLine(it.priceOriginal);
      var card = el("button", {
        type: "button", class: "fin-ground" + (f.selectedKey === it.key ? " is-selected" : ""),
        role: "radio", "aria-checked": f.selectedKey === it.key ? "true" : "false"
      });

      var topRow = el("span", { class: "fin-ground-top" });
      var sourceLabel = it.source === "slot"
        ? "Live open slot" + (it.onDay ? (it.freeAtPreferred ? " · matches your time" : " · on your day") : " · another day")
        : (it.freeAtPreferred ? "Partner ground · open at kick-off" : "Partner ground · closed at kick-off");
      topRow.appendChild(textPill(it.source === "slot" ? (it.onDay ? "lime" : "open") : (it.freeAtPreferred ? "lime" : "muted"), sourceLabel));
      var priceBox = el("span", { class: "fin-ground-price" });
      if (money.pct > 0 && money.original > 0) {
        priceBox.appendChild(el("s", { text: formatRs(money.original) }));
        priceBox.appendChild(el("strong", { text: formatRs(money.final) }));
        priceBox.appendChild(el("span", { class: "fin-save", text: plan.name + " saves " + formatRs(money.saved) }));
      } else {
        priceBox.appendChild(el("strong", { text: it.price || "Ask ground" }));
      }
      topRow.appendChild(priceBox);
      card.appendChild(topRow);

      card.appendChild(el("span", { class: "fin-ground-name", text: it.groundName }));
      card.appendChild(el("span", { class: "fin-ground-meta" }, [icon("pin"), el("span", { text: it.address })]));
      var schedText = it.source === "slot"
        ? dayLine(it.day) + " · " + timeLabel(it.time) + (it.note ? " · " + it.note : "")
        : dayLine(it.day) + " · " + timeLabel(it.time) + " kick-off · open " + it.open + "–" + it.close;
      card.appendChild(el("span", { class: "fin-ground-meta" }, [icon("clock"), el("span", { text: schedText })]));
      card.appendChild(el("span", { class: "fin-ground-meta" }, [icon("ground"), el("span", { text: it.surface })]));
      if (it.source === "partner" && !it.freeAtPreferred) {
        card.appendChild(el("span", { class: "fin-ground-warn" }, [icon("info"), el("span", { text: "Outside opening hours at " + timeLabel(search.time) + " — Match AI suggests another kick-off time or the ground can still confirm manually." })]));
      }
      card.appendChild(el("span", { class: "fin-ground-pick", text: f.selectedKey === it.key ? "Selected for finalisation" : "Select this ground" }));
      card.addEventListener("click", function () {
        f.selectedKey = it.key;
        cards.forEach(function (c2) {
          var on = c2.getAttribute("data-key") === it.key;
          c2.classList.toggle("is-selected", on);
          c2.setAttribute("aria-checked", on ? "true" : "false");
          var pick = c2.querySelector(".fin-ground-pick");
          if (pick) pick.textContent = on ? "Selected for finalisation" : "Select this ground";
        });
        if (reserveBtn) reserveBtn.disabled = false;
      });
      card.setAttribute("data-key", it.key);
      cards.push(card);
      list.appendChild(card);
    });
    host.appendChild(list);

    var reserveBtn = el("button", { type: "button", class: "btn btn-lime", id: "finaliseReserveBtn", disabled: !f.selectedKey }, [
      icon("check"), el("span", { text: "Reserve & finalise ground" })
    ]);
    reserveBtn.addEventListener("click", function () { handleFinaliseGround(reserveBtn); });

    host.appendChild(el("div", { class: "modal-actions fin-actions" }, [
      button({ label: "Back to team details", icon: "edit", tone: "ghost", onClick: function () { f.step = 1; hideFormMessage(els.finaliseError); renderFinaliseWizard(); } }),
      el("span", { class: "fin-actions-spacer" }),
      button({ label: "Cancel", tone: "ghost", onClick: function () { closeDialog(els.finaliseDialog); } }),
      reserveBtn
    ]));
  }

  function handleFinaliseGround(btn) {
    var f = state.finalise;
    if (!f || !f.search) return;
    var errNode = els.finaliseError;
    hideFormMessage(errNode);
    var chosen = f.search.items.filter(function (it) { return it.key === f.selectedKey; })[0];
    if (!chosen) { setFormMessage(errNode, "Pick a Sialkot ground from the Match AI list first."); return; }
    var payload = {
      challenge_id: f.challengeId,
      team_a_name: f.teams.a.name, team_a_logo: f.teams.a.logo || "", team_a_phone: f.teams.a.phone, team_a_location: f.teams.a.location,
      team_b_name: f.teams.b.name, team_b_logo: f.teams.b.logo || "", team_b_phone: f.teams.b.phone, team_b_location: f.teams.b.location,
      preferred_day: f.day, preferred_time: f.time
    };
    if (chosen.source === "slot") {
      payload.slot_id = chosen.slotId;
    } else {
      payload.ground_name = chosen.groundName;
      payload.ground_address = chosen.address;
      payload.day = f.day;
      payload.time = f.time;
      payload.ground_price = chosen.price;
      payload.price_original = chosen.priceOriginal;
    }
    withBtnLoading(btn, async function () {
      try {
        await API.matches.finalize(payload);
      } catch (err) {
        var em = errMsg(err, "Could not finalise the ground. Please try again.");
        if (/taken|no longer exists/i.test(em)) {
          f.search = searchSialkotGrounds(f.day, f.time);
          f.selectedKey = "";
          renderFinaliseWizard();
          setFormMessage(els.finaliseError, em + " Match AI refreshed the Sialkot ground list.");
        } else {
          setFormMessage(errNode, em);
        }
        return;
      }
      f.step = 3;
      f.selectedKey = "";
      try { await syncAfterChange(); } catch (e) { /* keep the local wizard state */ }
      renderFinaliseWizard();
      toast("Ground finalised at " + chosen.groundName + ". Next: player positions and photos for the lineup poster.", "ok");
    });
  }

  function squadRow(teamKey, idx, player, f) {
    var row = el("div", { class: "fin-player" });
    row.appendChild(el("span", { class: "fin-player-num", text: String(idx + 1) }));

    var nameInput = el("input", { type: "text", class: "fin-player-name", maxlength: "40", placeholder: "Player name", value: player.name || "", "aria-label": "Player " + (idx + 1) + " name", autocomplete: "off" });
    nameInput.addEventListener("input", function () { player.name = nameInput.value; });
    row.appendChild(nameInput);

    var posSel = el("select", { class: "fin-player-pos", "aria-label": "Player " + (idx + 1) + " position" });
    ["GK", "DF", "MF", "FW", "SUB"].forEach(function (p) {
      var o = el("option", { value: p, text: p });
      if ((player.position || "MF") === p) o.selected = true;
      posSel.appendChild(o);
    });
    posSel.addEventListener("change", function () { player.position = posSel.value; });
    row.appendChild(posSel);

    var photoWrap = el("span", { class: "fin-player-photo" });
    if (player.photo) photoWrap.appendChild(el("img", { src: player.photo, alt: "" }));
    else photoWrap.appendChild(el("span", { class: "fin-player-photo-empty" }, icon("user")));
    row.appendChild(photoWrap);

    var fid = "finPlayerFile_" + teamKey + "_" + idx + "_" + Math.random().toString(36).slice(2, 7);
    var file = el("input", { type: "file", id: fid, accept: "image/png,image/jpeg,image/webp", class: "fin-file" });
    var lblText = el("span", { text: player.photo ? "Change" : "Photo" });
    var lbl = el("label", { class: "btn btn-outline btn-xs fin-file-btn", for: fid }, [icon("plus"), lblText]);
    file.addEventListener("change", function () {
      var picked = file.files && file.files[0];
      if (!picked) return;
      readImageAsDataUrl(picked, 250000, "Player photo", function (data, err) {
        if (err) { setFormMessage(els.finaliseError, err); file.value = ""; return; }
        hideFormMessage(els.finaliseError);
        player.photo = data;
        clear(photoWrap);
        photoWrap.appendChild(el("img", { src: data, alt: "" }));
        lblText.textContent = "Change";
      });
    });
    row.appendChild(file);
    row.appendChild(lbl);

    var rm = el("button", { type: "button", class: "icon-btn icon-btn--sm icon-btn--danger", "aria-label": "Remove player " + (idx + 1), title: "Remove player" }, icon("trash"));
    rm.addEventListener("click", function () {
      f.squads[teamKey].splice(idx, 1);
      var listNode = $("finSquadList" + teamKey);
      if (listNode) paintSquadList(teamKey, listNode);
    });
    row.appendChild(rm);
    return row;
  }

  function paintSquadList(teamKey, listNode) {
    var f = state.finalise;
    if (!f || !listNode) return;
    clear(listNode);
    var squad = f.squads[teamKey] || [];
    if (!squad.length) listNode.appendChild(el("p", { class: "fin-squad-empty", text: "No players yet — add at least one player, or paste names as you collect them on WhatsApp." }));
    squad.forEach(function (pl, i) { listNode.appendChild(squadRow(teamKey, i, pl, f)); });
    var counter = $("finSquadCount" + teamKey);
    if (counter) counter.textContent = squad.length + " / 18 players";
  }

  function squadEditor(teamKey, label, teamState) {
    var f = state.finalise;
    var box = el("section", { class: "fin-squad", "aria-label": label + " squad" });
    var head = el("div", { class: "fin-squad-head" }, [
      teamBadge(teamState.logo, teamState.name || label),
      el("div", { class: "fin-squad-title" }, [
        el("strong", { text: teamState.name || label }),
        el("span", { id: "finSquadCount" + teamKey, text: (f.squads[teamKey] || []).length + " / 18 players" })
      ])
    ]);
    box.appendChild(head);
    var cols = el("div", { class: "fin-player-head", "aria-hidden": "true" }, [
      el("span", { text: "#" }), el("span", { text: "Name" }), el("span", { text: "Pos" }), el("span", { text: "Photo" }), el("span", null), el("span", null)
    ]);
    box.appendChild(cols);
    var list = el("div", { class: "fin-squad-list", id: "finSquadList" + teamKey });
    box.appendChild(list);
    paintSquadList(teamKey, list);
    var addBtn = button({
      label: "Add player", icon: "plus", tone: "outline", size: "sm",
      onClick: function () {
        if ((f.squads[teamKey] || []).length >= 18) { setFormMessage(els.finaliseError, "Each squad can list up to 18 players."); return; }
        hideFormMessage(els.finaliseError);
        f.squads[teamKey].push({ name: "", position: "MF", photo: "" });
        paintSquadList(teamKey, list);
        var inputs = list.querySelectorAll(".fin-player-name");
        if (inputs.length) { try { inputs[inputs.length - 1].focus(); } catch (e) { /* ignore */ } }
      }
    });
    box.appendChild(el("div", { class: "fin-squad-foot" }, [
      addBtn,
      el("span", { class: "field-hint", text: "PNG, JPG or WebP photos under 250 KB. Position: GK, DF, MF, FW or SUB." })
    ]));
    return box;
  }

  function renderFinaliseSquads(host) {
    var f = state.finalise;
    var md = matchDetailsFor(f.challengeId) || {};
    var groundName = md.ground_name || "the finalised ground";
    var groundAddr = md.ground_address || "Sialkot";
    var day = md.day || f.day, time = md.time || f.time;

    host.appendChild(el("div", { class: "fin-intro" }, [
      el("span", { class: "fin-intro-icon" }, icon("spark")),
      el("div", null, [
        el("strong", { text: "Step 3 · Match AI asks both teams for player positions and pictures" }),
        el("p", { text: "Ground finalised. Send the WhatsApp request to both teams, add each player's name, position and photo, then Match AI creates the lineup poster." })
      ])
    ]));

    var gcard = el("div", { class: "fin-ground-final" });
    gcard.appendChild(el("div", { class: "fin-ground-final-icon" }, icon("ground")));
    var gcopy = el("div", { class: "fin-ground-final-copy" }, [
      el("span", { class: "fin-ground-final-tag", text: "✓ Ground finalised" }),
      el("strong", { text: groundName }),
      el("span", { text: groundAddr + " · " + dayLine(day) + " at " + timeLabel(time) })
    ]);
    gcard.appendChild(gcopy);
    if (md.price_final > 0) {
      var save = Math.max(0, (Number(md.price_original) || 0) - (Number(md.price_final) || 0));
      gcard.appendChild(el("div", { class: "fin-ground-final-price" }, [
        (Number(md.price_original) || 0) > (Number(md.price_final) || 0) ? el("s", { text: formatRs(md.price_original) }) : null,
        el("strong", { text: formatRs(md.price_final) }),
        md.discount_pct ? el("span", { text: md.discount_pct + "% " + (state.plan ? state.plan.name : "plan") + " discount" + (save > 0 ? " · saved " + formatRs(save) : "") }) : null
      ]));
    } else if (md.ground_price) {
      gcard.appendChild(el("div", { class: "fin-ground-final-price" }, [el("strong", { text: md.ground_price })]));
    }
    host.appendChild(gcard);

    var ask = el("div", { class: "fin-ask fin-ask--squads" });
    var scoreAsk = function (teamName, phone) {
      var msg = "Match AI · " + groundName + " (" + groundAddr + ") is finalised for " + dayLine(day) + " at " + timeLabel(time) +
        ". " + teamName + ": please send your player list — name, position (GK/DF/MF/FW/SUB) and a clear photo of each player — so Match AI can create the lineup poster.";
      return waButton(phone, msg, "WhatsApp " + (teamName || "team"), "sm");
    };
    if (md.team_a_phone) ask.appendChild(scoreAsk(md.team_a_name || f.teams.a.name, md.team_a_phone));
    if (md.team_b_phone) ask.appendChild(scoreAsk(md.team_b_name || f.teams.b.name, md.team_b_phone));
    host.appendChild(ask);

    var squads = el("div", { class: "fin-squads" });
    squads.appendChild(squadEditor("a", "Team A · " + (f.from.name || "Challenger"), { name: md.team_a_name || f.teams.a.name || f.from.name, logo: md.team_a_logo || f.teams.a.logo || "" }));
    squads.appendChild(squadEditor("b", "Team B · " + (f.to.name || "Host"), { name: md.team_b_name || f.teams.b.name || f.to.name, logo: md.team_b_logo || f.teams.b.logo || "" }));
    host.appendChild(squads);

    var saveBtn = el("button", { type: "button", class: "btn btn-lime", id: "finaliseSquadBtn", onClick: function () { handleFinaliseSquads(saveBtn); } }, [
      icon("spark"), el("span", { text: "Save squads & create lineup poster" })
    ]);
    host.appendChild(el("div", { class: "modal-actions fin-actions" }, [
      button({ label: "Cancel", tone: "ghost", onClick: function () { closeDialog(els.finaliseDialog); } }),
      saveBtn
    ]));
  }

  function cleanSquadForSave(squad) {
    return (squad || []).map(function (p) {
      return {
        name: String((p && p.name) || "").trim().slice(0, 40),
        position: String((p && p.position) || "MF").trim().toUpperCase().slice(0, 4) || "MF",
        photo: (p && p.photo) || ""
      };
    }).filter(function (p) { return p.name || p.photo; });
  }

  function handleFinaliseSquads(btn) {
    var f = state.finalise;
    if (!f) return;
    var errNode = els.finaliseError;
    hideFormMessage(errNode);
    var a = cleanSquadForSave(f.squads.a), b = cleanSquadForSave(f.squads.b);
    var nameA = f.teams.a.name || f.from.name || "Team A";
    var nameB = f.teams.b.name || f.to.name || "Team B";
    if (!a.length) { setFormMessage(errNode, "Add at least one player for " + nameA + " — name, position and photo (photo optional)."); return; }
    if (!b.length) { setFormMessage(errNode, "Add at least one player for " + nameB + " — name, position and photo (photo optional)."); return; }
    if (a.length > 18 || b.length > 18) { setFormMessage(errNode, "Keep each squad to 18 players or fewer."); return; }
    var shortName = a.concat(b).some(function (p) { return p.name.length < 2; });
    if (shortName) { setFormMessage(errNode, "Every player needs a name of at least 2 characters. Remove blank rows or fill them in."); return; }

    withBtnLoading(btn, async function () {
      try {
        await API.matches.save({ challenge_id: f.challengeId, squad_a: a, squad_b: b, status: "squads_ready" });
      } catch (err) {
        setFormMessage(errNode, errMsg(err, "Could not save the squads."));
        return;
      }
      f.squads.a = a; f.squads.b = b;
      f.step = 4;
      try { await syncAfterChange(); } catch (e) { /* keep going */ }
      renderFinaliseWizard();
      toast("Squads saved — Match AI is creating your lineup poster.", "ok");
      closeDialog(els.finaliseDialog);
      openPosterStudio("lineup", { challengeId: f.challengeId });
    });
  }

  function renderFinaliseDone(host) {
    var f = state.finalise;
    var md = matchDetailsFor(f.challengeId) || {};
    var groundName = md.ground_name || "Ground";
    var groundAddr = md.ground_address || "Sialkot";
    var day = md.day || f.day, time = md.time || f.time;
    var countA = (md.squad_a || f.squads.a || []).length;
    var countB = (md.squad_b || f.squads.b || []).length;

    host.appendChild(el("div", { class: "fin-done" }, [
      el("span", { class: "fin-done-icon" }, icon("trophy")),
      el("div", null, [
        el("strong", { text: "Fixture finalised by Match AI" }),
        el("p", { text: "Ground locked, both squads saved and the lineup poster is ready to share. Now it's time to play." })
      ])
    ]));

    var summary = el("div", { class: "fin-summary" });
    summary.appendChild(el("div", { class: "fin-summary-teams" }, [
      teamBadge(md.team_a_logo, md.team_a_name || f.teams.a.name, "team-badge--lg"),
      el("div", { class: "fin-summary-team" }, [el("strong", { text: md.team_a_name || f.teams.a.name || "Team A" }), el("span", { text: countA + " " + plural(countA, "player") + (md.team_a_location ? " · " + md.team_a_location : "") })]),
      el("span", { class: "fin-summary-vs", text: "VS" }),
      el("div", { class: "fin-summary-team fin-summary-team--right" }, [el("strong", { text: md.team_b_name || f.teams.b.name || "Team B" }), el("span", { text: countB + " " + plural(countB, "player") + (md.team_b_location ? " · " + md.team_b_location : "") })]),
      teamBadge(md.team_b_logo, md.team_b_name || f.teams.b.name, "team-badge--lg")
    ]));
    var rows = [
      { icon: "ground", label: "Ground", value: groundName + " · " + groundAddr },
      { icon: "calendar", label: "Kick-off", value: dayLine(day) + " at " + timeLabel(time) },
      { icon: "card", label: "Ground cost", value: md.price_final > 0 ? formatRs(md.price_final) + (md.discount_pct ? " after " + md.discount_pct + "% " + (state.plan ? state.plan.name : "plan") + " discount" + (md.price_original > md.price_final ? " (was " + formatRs(md.price_original) + ")" : "") : "") : (md.ground_price || "See ground") }
    ];
    rows.forEach(function (r) {
      summary.appendChild(el("div", { class: "fin-summary-row" }, [icon(r.icon), el("span", { class: "fin-summary-label", text: r.label }), el("strong", { text: r.value })]));
    });
    host.appendChild(summary);

    host.appendChild(el("div", { class: "fin-next" }, [
      el("h4", { text: "After the final whistle" }),
      el("p", { text: "Match AI asks both clubs for the score line. Save the result on this match and the after-match poster opens automatically with the score, scorers and man of the match." }),
      (function () {
        var row = el("div", { class: "fin-ask" });
        var msg = "Match AI: full-time at " + groundName + "! " + (md.team_a_name || f.teams.a.name) + " vs " + (md.team_b_name || f.teams.b.name) +
          " — please send the final score line, goalscorers and your man of the match for the after-match poster.";
        if (md.team_a_phone) row.appendChild(waButton(md.team_a_phone, msg, "Ask " + (md.team_a_name || "Team A") + " for the score", "sm"));
        if (md.team_b_phone) row.appendChild(waButton(md.team_b_phone, msg, "Ask " + (md.team_b_name || "Team B") + " for the score", "sm"));
        return row;
      })()
    ]));

    host.appendChild(el("div", { class: "modal-actions fin-actions" }, [
      button({ label: "Close", tone: "ghost", onClick: function () { closeDialog(els.finaliseDialog); } }),
      button({ label: "Add result", icon: "whistle", tone: "outline", onClick: function () { closeDialog(els.finaliseDialog); openResultDialog(f.challengeId); } }),
      button({ label: "Open lineup poster", icon: "spark", tone: "lime", onClick: function () { openPosterStudio("lineup", { challengeId: f.challengeId }); } })
    ]));
  }

  function resultCard(r) {
    var from = clubById(r.from_club) || { name: "Challenger" };
    var to = clubById(r.to_club) || { name: "Host" };
    var card = el("article", { class: "result-card" });
    card.appendChild(el("div", { class: "result-top" }, [
      el("span", { class: "result-date", text: dayLine(r.day || todayPK()) }),
      textPill("open", "Full time")
    ]));
    card.appendChild(el("div", { class: "result-board" }, [
      el("div", { class: "result-side" }, [el("strong", { text: from.name }), el("span", { text: "Challenger" })]),
      el("span", { class: "result-score", text: r.from_goals + " – " + r.to_goals }),
      el("div", { class: "result-side result-side--right" }, [el("strong", { text: to.name }), el("span", { text: "Host" })])
    ]));
    if (r.scorers || r.motm) {
      var details = el("div", { class: "result-details" });
      if (r.scorers) details.appendChild(el("div", { class: "result-scorers" }, [el("strong", { text: "Goals: " }), document.createTextNode(r.scorers)]));
      if (r.motm) details.appendChild(el("div", { class: "result-motm" }, [icon("star"), el("span", { text: "MOTM · " + r.motm })]));
      card.appendChild(details);
    }
    return card;
  }

  function renderRecentResults() {
    var list = els.recentResultsList;
    if (!list) return;
    clear(list);
    if (state.loading) { renderSkeletonList(list, 3); return; }
    if (state.isAdmin && API.setupWarning === "results") {
      list.appendChild(el("div", { class: "span-all" }, [
        noticeBar("The results table isn't set up yet. Run supabase-secure.sql in your Supabase SQL editor to enable saving match results and the Sialkot leaderboard.", null, "info")
      ]));
    }
    var results = state.results.slice().sort(function (a, b) {
      var da = String(a.day || ""), db = String(b.day || "");
      if (da !== db) return db.localeCompare(da);
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    }).slice(0, 9);
    if (!results.length) {
      list.appendChild(emptyState({
        icon: "trophy", tone: "lime", title: "No results yet",
        text: "When Sialkot matches are played, their scores and standout players appear here and update the leaderboard."
      }));
      return;
    }
    results.forEach(function (r) { list.appendChild(resultCard(r)); });
  }

  function renderMatches() {
    var list = els.myMatchesList;
    if (list) {
      if (state.loading) {
        renderSkeletonList(list, 3);
      } else if (!state.user) {
        clear(list);
        list.appendChild(el("div", { class: "span-all" }, [authWall({
          eyebrow: "Matchday",
          title: "Log in to see your matches",
          text: "Accepted challenges, unlocked phone numbers, Match AI ground finalisation, lineup posters and results live here once you're signed in.",
          buttons: [
            { label: "Log in", icon: "user", tone: "lime", onClick: function () { openAuth("log"); } },
            { label: "Create an account", icon: "plus", tone: "outline", onClick: function () { openAuth("reg"); } }
          ]
        })]));
      } else if (!state.myClub) {
        clear(list);
        list.appendChild(emptyState({
          icon: "club", tone: "lime", title: "Set up your profile to start playing",
          text: "Create your club or ground profile, then accept a challenge or ground request and it will appear here.",
          actions: [goButton("Set up my club", "club", "lime", "club")]
        }));
      } else {
        var matches = acceptedMatchList();
        clear(list);
        if (!matches.length) {
          if (state.myClub.kind === "ground") {
            list.appendChild(emptyState({
              icon: "ground", tone: "lime", title: "No confirmed bookings yet",
              text: "When you accept a ground request from a club, the booking is locked in. You'll find it with their contact details in Inbox → Ground requests.",
              actions: [{ label: "Open ground requests", icon: "inbox", tone: "dark", onClick: function () { state.inboxTab = "bookings"; navigate("inbox"); } }]
            }));
          } else {
            list.appendChild(emptyState({
              icon: "whistle", tone: "lime", title: "No accepted matches yet",
              text: "When a club accepts your challenge — or you accept theirs — the fixture appears here with contact details, Match AI ground finalisation, lineup poster and result tools.",
              actions: [goButton("Find a club to challenge", "find", "dark", "search"), goButton("Open inbox", "inbox", "outline", "inbox")]
            }));
          }
        } else {
          matches.forEach(function (m) { list.appendChild(matchCard(m)); });
        }
      }
    }
    renderRecentResults();
  }

  function resultSummaryCard(from, to, slot) {
    var wrap = el("div");
    wrap.appendChild(el("div", { class: "target-top" }, [
      el("div", { class: "slot-team" }, [
        clubAvatar(from),
        el("div", null, [el("strong", { class: "slot-name", text: from.name }), el("span", { class: "slot-sub", text: "Challenger" })])
      ]),
      el("span", { class: "match-vs", "aria-hidden": "true", text: "VS" }),
      el("div", { class: "slot-team" }, [
        clubAvatar(to),
        el("div", null, [el("strong", { class: "slot-name", text: to.name }), el("span", { class: "slot-sub", text: "Host" })])
      ])
    ]));
    if (slot) {
      var when = el("div", { class: "target-when" });
      when.appendChild(el("span", null, [icon("calendar"), dayLine(slot.day)]));
      when.appendChild(el("span", null, [icon("clock"), timeLabel(slot.time)]));
      wrap.appendChild(when);
    }
    return wrap;
  }

  function openResultDialog(challengeId) {
    if (!state.user) { openAuth("log"); return; }
    if (!state.myClub) { toast("Finish setting up your profile first.", "info"); navigate("club"); return; }
    var ch = findChallengeById(challengeId);
    if (!ch || ch.status !== "accepted" || (ch.from_club !== state.user.id && ch.to_club !== state.user.id)) {
      toast("Only the two clubs in an accepted match can add its result.", "error");
      return;
    }
    var existing = resultForChallenge(ch.id);
    var slot = slotById(ch.slot_id);
    var md = matchDetailsFor(ch.id) || {};
    var from = clubById(ch.from_club) || { name: "Challenger" };
    var to = clubById(ch.to_club) || { name: "Host" };
    state.resultEditing = ch.id;
    if (els.resultTitle) els.resultTitle.textContent = existing ? "Edit match result" : "Add match result";
    if (els.resultLabelA) els.resultLabelA.textContent = (md.team_a_name || from.name) + " goals";
    if (els.resultLabelB) els.resultLabelB.textContent = (md.team_b_name || to.name) + " goals";
    setChildren(els.resultSummary, [resultSummaryCard(from, to, slot)]);
    if (els.resultA) els.resultA.value = existing ? String(existing.from_goals) : "";
    if (els.resultB) els.resultB.value = existing ? String(existing.to_goals) : "";
    if (els.resultScorers) els.resultScorers.value = existing ? (existing.scorers || "") : "";
    if (els.resultMotm) els.resultMotm.value = existing ? (existing.motm || "") : "";
    hideFormMessage(els.resultError);
    if (els.resultSubmit) {
      els.resultSubmit.classList.remove("is-loading");
      els.resultSubmit.disabled = false;
      setChildren(els.resultSubmit, [icon("check"), el("span", { text: existing ? "Save changes" : "Save result" })]);
    }
    openDialog(els.resultDialog);
    try { els.resultA.focus(); } catch (e) { /* ignore */ }
  }

  function handleResultSubmit(e) {
    if (e) e.preventDefault();
    if (!state.user) { openAuth("log"); return; }
    if (!state.isPro) {
      goPro("Saving results, the leaderboard and after-match posters need Starter (Rs 299 · 6 matches/month) or Pro (Rs 499 · 25 matches/month).");
      return;
    }
    var ch = findChallengeById(state.resultEditing);
    if (!ch) { setFormMessage(els.resultError, "This match could not be found. Refresh and try again."); return; }
    var md = matchDetailsFor(ch.id) || {};
    var fromName = md.team_a_name || (clubById(ch.from_club) || {}).name || "the challenger";
    var toName = md.team_b_name || (clubById(ch.to_club) || {}).name || "the host";
    var aRaw = String(els.resultA ? els.resultA.value : "").trim();
    var bRaw = String(els.resultB ? els.resultB.value : "").trim();
    if (!/^\d{1,2}$/.test(aRaw)) {
      setFormMessage(els.resultError, "Enter a whole-number score from 0 to 99 for " + fromName + ".");
      try { els.resultA.focus(); } catch (err) { /* ignore */ }
      return;
    }
    if (!/^\d{1,2}$/.test(bRaw)) {
      setFormMessage(els.resultError, "Enter a whole-number score from 0 to 99 for " + toName + ".");
      try { els.resultB.focus(); } catch (err) { /* ignore */ }
      return;
    }
    var a = Number(aRaw), b = Number(bRaw);
    if (a > 99 || b > 99) { setFormMessage(els.resultError, "Scores must be between 0 and 99."); return; }
    var scorers = String(els.resultScorers ? els.resultScorers.value : "").trim();
    if (scorers.length > 200) { setFormMessage(els.resultError, "Keep goals and scorers under 200 characters."); return; }
    var motm = String(els.resultMotm ? els.resultMotm.value : "").trim();
    if (motm.length > 60) { setFormMessage(els.resultError, "Keep man of the match under 60 characters."); return; }
    var existing = resultForChallenge(ch.id);
    var slot = slotById(ch.slot_id);
    var payload = {
      challenge_id: ch.id,
      from_club: ch.from_club,
      to_club: ch.to_club,
      day: existing && existing.day ? existing.day : (md.day || (slot ? slot.day : todayPK())),
      from_goals: a,
      to_goals: b,
      scorers: scorers,
      motm: motm
    };
    hideFormMessage(els.resultError);
    withBtnLoading(els.resultSubmit, async function () {
      try {
        await API.results.save(existing ? existing.id : null, payload);
      } catch (err) {
        setFormMessage(els.resultError, errMsg(err, "Could not save the result."));
        return;
      }
      closeDialog(els.resultDialog);
      state.resultEditing = null;
      toast(existing ? "Result updated — the Sialkot leaderboard is up to date." : "Result saved. Match AI is creating the after-match poster.", "ok");
      try { await syncAfterChange(); } catch (err2) { /* poster can still open with loaded data */ }
      if (state.isPro) {
        try { openPosterStudio("result", { challengeId: ch.id, auto: true }); } catch (err3) { /* ignore poster errors */ }
      }
    });
  }

  function openPosterStudio(type, options) {
    options = options || {};
    if (!state.user) { openAuth("log"); return; }
    if (!state.myClub) { toast("Finish setting up your profile first.", "info"); navigate("club"); return; }
    if (!state.isPro) {
      goPro("Poster studio is included with Starter (Rs 299 · 6 matches/month) and Pro (Rs 499 · 25 matches/month). Free is a demo preview only.");
      return;
    }
    if (!window.MF_POSTER) { toast("Poster studio is unavailable right now.", "error"); return; }

    if (type === "result") {
      var res = options.resultId ? state.results.filter(function (r) { return r.id === options.resultId; })[0] : null;
      if (!res && options.challengeId) res = resultForChallenge(options.challengeId);
      if (!res) { toast("Save a result first — then Match AI can design the after-match poster.", "info"); return; }
      var rch = findChallengeById(res.challenge_id);
      var rmd = matchDetailsFor(res.challenge_id) || {};
      var leftClub = clubById(res.from_club) || (rch && clubById(rch.from_club)) || { name: "Challenger", city: "Sialkot" };
      var rightClub = clubById(res.to_club) || (rch && clubById(rch.to_club)) || { name: "Host", city: "Sialkot" };
      var rslot = rch ? slotById(rch.slot_id) : null;
      var rslotGround = rslot ? clubById(rslot.club_id) : null;
      var rday = res.day || rmd.day || (rslot && rslot.day) || "";
      window.MF_POSTER.open({
        type: "result",
        left: { name: rmd.team_a_name || leftClub.name, logo: rmd.team_a_logo || "", city: leftClub.city || "Sialkot" },
        right: { name: rmd.team_b_name || rightClub.name, logo: rmd.team_b_logo || "", city: rightClub.city || "Sialkot" },
        scoreA: res.from_goals,
        scoreB: res.to_goals,
        day: rday,
        time: rmd.time || (rslot ? rslot.time : ""),
        ground: rmd.ground_name || (rslotGround ? rslotGround.name : ""),
        address: rmd.ground_address || "",
        city: (CFG.CITY || "Sialkot"),
        scorers: res.scorers || "",
        motm: res.motm || "",
        auto: !!options.auto
      });
      return;
    }

    var challenge = options.challengeId ? findChallengeById(options.challengeId) : null;
    if (!challenge || challenge.status !== "accepted") {
      toast("Choose an accepted match to design its lineup poster.", "info");
      return;
    }
    var md = matchDetailsFor(challenge.id);
    var fromC = clubById(challenge.from_club) || { name: "Challenger", city: "Sialkot" };
    var toC = clubById(challenge.to_club) || { name: "Host", city: "Sialkot" };
    var lslot = slotById(challenge.slot_id);
    var groundSlotClub = lslot ? clubById(lslot.club_id) : null;
    var squadA = (md && Array.isArray(md.squad_a)) ? md.squad_a : [];
    var squadB = (md && Array.isArray(md.squad_b)) ? md.squad_b : [];

    if (md && (squadA.length || squadB.length)) {
      window.MF_POSTER.open({
        type: "lineup",
        teamA: { name: md.team_a_name || fromC.name, logo: md.team_a_logo || "", location: md.team_a_location || "" },
        teamB: { name: md.team_b_name || toC.name, logo: md.team_b_logo || "", location: md.team_b_location || "" },
        squadA: squadA,
        squadB: squadB,
        ground: md.ground_name || (groundSlotClub ? groundSlotClub.name : (toC.name + " home ground")),
        address: md.ground_address || (groundSlotClub ? groundSlotClub.address : ""),
        day: md.day || (lslot ? lslot.day : ""),
        time: md.time || (lslot ? lslot.time : ""),
        city: (CFG.CITY || "Sialkot"),
        challengeId: challenge.id
      });
      return;
    }

    /* Legacy single-team lineup posters (before Match AI finalisation) */
    var rivalId = challenge.from_club === state.user.id ? challenge.to_club : challenge.from_club;
    var rival = clubById(rivalId) || { name: "Opponent", city: "Sialkot" };
    window.MF_POSTER.open({
      type: "lineup",
      myClub: state.myClub,
      rival: rival,
      slot: lslot
        ? { day: lslot.day, time: lslot.time, note: lslot.note || "", address: state.myClub.address || "", city: state.myClub.city || "Sialkot" }
        : { day: "", time: "", note: "", address: state.myClub.address || "", city: state.myClub.city || "Sialkot" },
      challengeId: challenge.id
    });
  }

  /* ==========================================================================
     Inbox
     ========================================================================== */

  function lockLine(text) {
    return el("span", { class: "lock-line" }, [icon("lock"), el("span", { text: text })]);
  }

  function waivedContact(phone, waText, note) {
    var box = el("div", { class: "request-contact" });
    box.appendChild(contactChip(phone));
    box.appendChild(waButton(phone, waText, "WhatsApp", "sm"));
    if (note) box.appendChild(el("span", { class: "contact-note", text: note }));
    return box;
  }

  function challengeInboxCard(c, dir) {
    var incoming = dir === "incoming";
    var otherId = incoming ? c.from_club : c.to_club;
    var other = clubById(otherId) || { name: "Unknown club", city: "", id: otherId };
    var slot = slotById(c.slot_id);
    var card = el("article", { class: "request-card" });

    card.appendChild(el("div", { class: "request-head" }, [
      clubTeamLine(other, [
        icon("pin"), other.city || "Sialkot",
        el("span", { class: "dot-sep", "aria-hidden": "true" }),
        el("span", { text: incoming ? "challenged your slot" : "your challenge" })
      ]),
      statusPill(c.status)
    ]));

    var when = el("div", { class: "request-when" });
    if (slot) {
      when.appendChild(el("span", null, [icon("calendar"), dayLine(slot.day)]));
      when.appendChild(el("span", null, [icon("clock"), timeLabel(slot.time)]));
    } else {
      when.appendChild(el("span", null, [icon("info"), "Slot removed"]));
    }
    when.appendChild(el("span", null, [icon("send"), (incoming ? "Received " : "Sent ") + formatDateTime(c.created_at)]));
    card.appendChild(when);

    if (c.message) card.appendChild(el("div", { class: "request-msg", text: "“" + c.message + "”" }));

    var foot = el("div", { class: "request-foot" });
    var phone = state.contacts[other.id] || "";
    var waText = "Salam " + other.name + "! " + state.myClub.name + " here — challenge accepted" +
      (slot ? " for " + slotWhenText(slot) : "") + ". Let's confirm kits, ball and kick-off.";
    if (c.status === "accepted") {
      if (phone) foot.appendChild(waivedContact(phone, waText, "Numbers unlocked for both clubs."));
      else foot.appendChild(lockLine("Contact details aren't loaded — refresh to try again."));
    } else if (c.status === "pending") {
      foot.appendChild(lockLine(incoming ? "The challenger's number unlocks when you accept." : "Waiting for " + other.name + " to accept — numbers unlock together."));
    } else {
      foot.appendChild(lockLine("Declined — phone numbers stay private."));
    }

    var actions = el("div", { class: "request-actions" });
    if (c.status === "pending" && incoming) {
      actions.appendChild(button({ label: "Accept", icon: "check", tone: "lime", size: "sm", onClick: function () { respondChallenge(c.id, "accepted"); } }));
      actions.appendChild(button({ label: "Decline", icon: "x", tone: "outline", size: "sm", onClick: function () { respondChallenge(c.id, "declined"); } }));
    } else if (c.status === "pending") {
      actions.appendChild(button({ label: "Cancel challenge", icon: "x", tone: "outline", size: "sm", onClick: function () { cancelChallenge(c.id); } }));
    } else if (c.status === "accepted") {
      actions.appendChild(button({ label: "Open match", icon: "trophy", tone: "dark", size: "sm", onClick: function () { navigate("matches"); } }));
    } else if (!incoming) {
      actions.appendChild(button({ label: "Find another slot", icon: "search", tone: "dark", size: "sm", onClick: function () { navigate("find"); } }));
    }
    if (actions.childNodes.length) foot.appendChild(actions);
    card.appendChild(foot);
    return card;
  }

  function bookingInboxCard(b) {
    var incoming = b.ground_id === state.user.id;
    var otherId = incoming ? b.club_id : b.ground_id;
    var other = clubById(otherId) || { name: "Unknown account", city: "", id: otherId };
    var slot = slotById(b.slot_id);
    var card = el("article", { class: "request-card" });

    card.appendChild(el("div", { class: "request-head" }, [
      clubTeamLine(other, [
        icon("pin"), other.city || "Sialkot",
        el("span", { class: "dot-sep", "aria-hidden": "true" }),
        el("span", { text: incoming ? "wants to book your ground" : "your ground request" })
      ]),
      statusPill(b.status)
    ]));

    var when = el("div", { class: "request-when" });
    if (slot) {
      when.appendChild(el("span", null, [icon("calendar"), dayLine(slot.day)]));
      when.appendChild(el("span", null, [icon("clock"), timeLabel(slot.time)]));
    } else {
      when.appendChild(el("span", null, [icon("info"), "Slot removed"]));
    }
    if (!incoming && other.price) when.appendChild(el("span", null, [icon("card"), other.price]));
    when.appendChild(el("span", null, [icon("send"), "Requested " + formatDateTime(b.created_at)]));
    card.appendChild(when);

    if (b.message) card.appendChild(el("div", { class: "request-msg", text: "“" + b.message + "”" }));

    var foot = el("div", { class: "request-foot" });
    var phone = state.contacts[other.id] || "";
    var mine = state.myClub ? state.myClub.name : "Our club";
    var waText = incoming
      ? "Salam " + other.name + "! " + mine + " here — your ground booking is confirmed" + (slot ? " for " + slotWhenText(slot) : "") + ". See you at the pitch."
      : "Salam " + other.name + "! " + mine + " here — our ground booking is confirmed" + (slot ? " for " + slotWhenText(slot) : "") + ". Please share entry and kit details.";
    if (b.status === "accepted") {
      if (phone) foot.appendChild(waivedContact(phone, waText, "Numbers unlocked for both sides."));
      else foot.appendChild(lockLine("Contact details aren't loaded — refresh to try again."));
    } else if (b.status === "pending") {
      foot.appendChild(lockLine(incoming ? "The club's number unlocks when you accept." : "The ground's number unlocks when they accept."));
    } else {
      foot.appendChild(lockLine("Declined — phone numbers stay private."));
    }

    var actions = el("div", { class: "request-actions" });
    if (b.status === "pending" && incoming) {
      actions.appendChild(button({ label: "Accept request", icon: "check", tone: "lime", size: "sm", onClick: function () { respondBooking(b.id, "accepted"); } }));
      actions.appendChild(button({ label: "Decline", icon: "x", tone: "outline", size: "sm", onClick: function () { respondBooking(b.id, "declined"); } }));
    } else if (b.status === "pending") {
      actions.appendChild(button({ label: "Cancel request", icon: "x", tone: "outline", size: "sm", onClick: function () { cancelBooking(b.id); } }));
    } else if (b.status === "accepted") {
      if (incoming) actions.appendChild(button({ label: "My ground", icon: "ground", tone: "dark", size: "sm", onClick: function () { navigate("club"); } }));
      else actions.appendChild(button({ label: "Browse grounds", icon: "ground", tone: "dark", size: "sm", onClick: function () { navigate("grounds"); } }));
    } else if (!incoming) {
      actions.appendChild(button({ label: "Browse grounds", icon: "ground", tone: "dark", size: "sm", onClick: function () { navigate("grounds"); } }));
    }
    if (actions.childNodes.length) foot.appendChild(actions);
    card.appendChild(foot);
    return card;
  }

  function inboxEmpty(tab) {
    var myKind = state.myClub ? state.myClub.kind : "club";
    if (tab === "incoming") {
      if (myKind === "ground") {
        return emptyState({
          icon: "inbox", tone: "lime", title: "Challenges are for club slots",
          text: "Grounds receive booking requests in the Ground requests tab. Post your open hours from My ground so Starter and Pro teams can request them.",
          actions: [
            { label: "View ground requests", icon: "ground", tone: "lime", onClick: function () { state.inboxTab = "bookings"; renderInbox(); } },
            goButton("Post open hours", "club", "outline", "plus")
          ]
        });
      }
      return emptyState({
        icon: "inbox", tone: "lime", title: "No incoming challenges yet",
        text: "When another club challenges one of your open slots it lands here. Accepting locks the slot, declines rival requests and unlocks phone numbers.",
        actions: [
          goButton("Post an open slot", "club", "lime", "plus"),
          { label: "View sent challenges", icon: "send", tone: "outline", onClick: function () { state.inboxTab = "sent"; renderInbox(); } }
        ]
      });
    }
    if (tab === "sent") {
      if (myKind === "ground") {
        return emptyState({
          icon: "send", title: "Grounds don't send challenges",
          text: "Your account receives ground requests from clubs instead. Manage them from the Ground requests tab.",
          actions: [{ label: "View ground requests", icon: "ground", tone: "lime", onClick: function () { state.inboxTab = "bookings"; renderInbox(); } }]
        });
      }
      return emptyState({
        icon: "send", tone: "lime", title: "No sent challenges yet",
        text: "Find an open slot from another club and send a challenge. Once they accept, their number unlocks here and the fixture moves to Matches.",
        actions: [goButton("Find open slots", "find", "lime", "search")]
      });
    }
    if (myKind === "ground") {
      return emptyState({
        icon: "ground", tone: "lime", title: "No ground requests yet",
        text: "When clubs request one of your open ground slots, it appears here for you to accept or decline.",
        actions: [goButton("Post open hours", "club", "lime", "plus")]
      });
    }
    return emptyState({
      icon: "ground", tone: "lime", title: "No ground requests yet",
      text: state.isPro
        ? "Find a ground with free time under Grounds, request the slot and the ground confirms it in one tap. Match AI can also finalise the ground for you."
        : "Ground requests are available on Starter (Rs 299 · 6 matches/month) and Pro (Rs 499 · 25 matches/month). Free is a demo preview only.",
      actions: state.isPro
        ? [goButton("Browse grounds", "grounds", "lime", "ground")]
        : [goButton("See Starter & Pro", "plans", "lime", "spark"), goButton("Browse grounds", "grounds", "outline", "ground")]
    });
  }

  function renderInbox() {
    var list = els.inboxList;
    if (!list) return;
    var incoming = [], sent = [], bookings = [];
    if (state.user) {
      var myId = state.user.id;
      state.challenges.forEach(function (c) {
        if (c.to_club === myId) incoming.push(c);
        else if (c.from_club === myId) sent.push(c);
      });
      state.bookings.forEach(function (b) {
        if (b.ground_id === myId || b.club_id === myId) bookings.push(b);
      });
      var byNew = function (a, b) { return String(b.created_at || "").localeCompare(String(a.created_at || "")); };
      incoming.sort(byNew); sent.sort(byNew); bookings.sort(byNew);
    }
    if (["incoming", "sent", "bookings"].indexOf(state.inboxTab) === -1) state.inboxTab = "incoming";
    if (els.countIncoming) els.countIncoming.textContent = String(incoming.length);
    if (els.countSent) els.countSent.textContent = String(sent.length);
    if (els.countBookings) els.countBookings.textContent = String(bookings.length);
    [[els.tabIncoming, "incoming"], [els.tabSent, "sent"], [els.tabBookings, "bookings"]].forEach(function (pair) {
      if (!pair[0]) return;
      var active = state.inboxTab === pair[1];
      pair[0].classList.toggle("is-active", active);
      pair[0].setAttribute("aria-selected", active ? "true" : "false");
    });

    clear(list);
    if (state.loading) { renderSkeletonList(list, 3); return; }
    if (!state.user) {
      list.appendChild(el("div", { class: "span-all" }, [authWall({
        eyebrow: "Inbox",
        title: "Challenges and ground requests, in one place",
        text: "Log in to answer challenges, accept ground bookings and unlock contact numbers once both sides agree.",
        buttons: [
          { label: "Log in", icon: "user", tone: "lime", onClick: function () { openAuth("log"); } },
          { label: "Create an account", icon: "plus", tone: "outline", onClick: function () { openAuth("reg"); } }
        ]
      })]));
      return;
    }
    if (!state.myClub) {
      list.appendChild(emptyState({
        icon: "club", tone: "lime", title: "Set up your profile to use your inbox",
        text: "Challenges and ground requests need a club or ground profile first.",
        actions: [goButton("Set up my profile", "club", "lime", "club")]
      }));
      return;
    }
    if (state.inboxTab === "incoming") {
      if (!incoming.length) list.appendChild(inboxEmpty("incoming"));
      else incoming.forEach(function (c) { list.appendChild(challengeInboxCard(c, "incoming")); });
    } else if (state.inboxTab === "sent") {
      if (!sent.length) list.appendChild(inboxEmpty("sent"));
      else sent.forEach(function (c) { list.appendChild(challengeInboxCard(c, "sent")); });
    } else {
      if (!bookings.length) list.appendChild(inboxEmpty("bookings"));
      else bookings.forEach(function (b) { list.appendChild(bookingInboxCard(b)); });
    }
  }

  /* ==========================================================================
     My club / My ground
     ========================================================================== */

  function fieldNode(labelText, inputNode, opt) {
    opt = opt || {};
    var cls = "form-field" + (opt.full ? " form-field--full" : "") + (opt.className ? " " + opt.className : "");
    var lab = el("label", { class: cls });
    var head = el("span", { class: "label" }, [document.createTextNode(labelText)]);
    if (opt.optional) head.appendChild(el("span", { class: "label-opt", text: "optional" }));
    lab.appendChild(head);
    lab.appendChild(inputNode);
    if (opt.hint) lab.appendChild(el("span", { class: "field-hint", text: opt.hint }));
    return lab;
  }

  function buildSetupCard() {
    var pending = getPendingProfileFor(state.user.email);
    var kind = pending && pending.kind === "ground" ? "ground" : "club";
    var wrap = el("div", { class: "club-layout" });
    var panel = el("section", { class: "panel setup-card" });

    var title = el("h3", { class: "panel-title", text: kind === "ground" ? "Create your ground profile" : "Create your club profile" });
    panel.appendChild(el("div", { class: "panel-head" }, [
      el("div", null, [
        title,
        el("p", { class: "panel-sub", text: "Your public listing on matchfinder. It takes about a minute — you can edit everything later." })
      ])
    ]));

    var form = el("form", { id: "setupForm", novalidate: true });
    var kindSel = el("select", { id: "setupKind" }, [
      el("option", { value: "club", text: "Football club — post slots and send challenges", selected: kind === "club" }),
      el("option", { value: "ground", text: "Ground / pitch — list open hours and take requests", selected: kind === "ground" })
    ]);
    var nameIn = el("input", {
      type: "text", id: "setupName", maxlength: "40", autocomplete: "organization",
      placeholder: kind === "ground" ? "e.g. Model Town Arena" : "e.g. Sialkot United",
      value: pending ? pending.name : ""
    });
    var cityIn = el("input", {
      type: "text", id: "setupCity", maxlength: "40", autocomplete: "address-level2",
      placeholder: "Sialkot", value: "Sialkot", readonly: true
    });
    var phoneIn = el("input", {
      type: "tel", id: "setupPhone", maxlength: "20", autocomplete: "tel", inputmode: "tel",
      placeholder: "0300 1234567", value: pending ? pending.phone : ""
    });

    var grid = el("div", { class: "form-grid" });
    grid.appendChild(fieldNode("Account type", kindSel, { full: true }));
    grid.appendChild(fieldNode(kind === "ground" ? "Ground name" : "Club name", nameIn, { hint: "Shown publicly. Must be unique on matchfinder." }));
    grid.appendChild(fieldNode("City", cityIn, { hint: "matchfinder is Sialkot-only for now." }));
    grid.appendChild(fieldNode("Phone number · private", phoneIn, { full: true, hint: "Only shared with teams or grounds after you accept a match or booking." }));
    form.appendChild(grid);

    var err = el("div", { class: "form-msg", id: "setupError", role: "alert", hidden: true });
    form.appendChild(err);
    form.appendChild(el("button", { type: "submit", class: "btn btn-lime btn-lg btn-block", id: "setupSubmit" }, [
      icon("arrow-right"),
      el("span", { text: "Create my profile" })
    ]));
    form.appendChild(el("p", { class: "form-fineprint", text: "You can change your name, city, address and phone at any time from My club." }));

    kindSel.addEventListener("change", function () {
      var g = kindSel.value === "ground";
      nameIn.placeholder = g ? "e.g. Model Town Arena" : "e.g. Sialkot United";
      title.textContent = g ? "Create your ground profile" : "Create your club profile";
    });
    form.addEventListener("submit", handleSetupSubmit);
    panel.appendChild(form);
    wrap.appendChild(panel);
    return wrap;
  }

  function handleSetupSubmit(e) {
    if (e) e.preventDefault();
    var kindEl = $("setupKind"), nameEl = $("setupName"), cityEl = $("setupCity"), phoneEl = $("setupPhone");
    var errEl = $("setupError"), btn = $("setupSubmit");
    if (!kindEl || !nameEl || !cityEl || !phoneEl || !btn) return;
    var kind = kindEl.value === "ground" ? "ground" : "club";
    var name = nameEl.value.trim(), city = "Sialkot";
    var phone = API.normalizePakPhone(phoneEl.value);
    if (name.length < 3 || name.length > 40) { setFormMessage(errEl, "Enter a name between 3 and 40 characters."); try { nameEl.focus(); } catch (er) { /* ignore */ } return; }
    if (!phone) { setFormMessage(errEl, "Enter a valid Pakistani mobile number, like 0300 1234567."); try { phoneEl.focus(); } catch (er) { /* ignore */ } return; }
    hideFormMessage(errEl);
    withBtnLoading(btn, async function () {
      try {
        await API.clubs.createProfile({ kind: kind, name: name, city: city, phone: phone });
      } catch (err) {
        setFormMessage(errEl, errMsg(err, "Could not create your profile."));
        return;
      }
      clearPendingProfile();
      toast(kind === "ground" ? "Your ground is live on Grounds." : "Your club is live on Discover.", "ok");
      await syncAfterChange();
      if (state.pendingIntent) await processPendingIntent();
    });
  }

  function buildProfileCard() {
    var club = state.myClub;
    var card = el("aside", { class: "profile-card" });
    if (state.editingProfile) {
      card.appendChild(buildProfileEditForm(club));
      return card;
    }
    var kindLabel = club.kind === "ground" ? "Ground / pitch" : "Football club";
    var planText = state.isAdmin ? "Admin" : state.isPro ? (state.plan ? state.plan.name + " plan" : "Paid plan") : "Free demo";
    card.appendChild(el("div", { class: "profile-head" }, [
      clubAvatar(club, "avatar--lg"),
      el("div", null, [
        el("h3", { class: "profile-name", text: club.name }),
        el("div", { class: "profile-badges" }, [
          textPill("lime", kindLabel),
          textPill(state.isAdmin || state.isPro ? "open" : "muted", planText)
        ])
      ])
    ]));

    var meta = el("div", { class: "profile-meta" });
    var metaRow = function (ic, label, value, muted, extra) {
      var copy = el("div", { class: "meta-copy" }, [
        el("span", { class: "meta-label", text: label }),
        el("span", { class: "meta-value" + (muted ? " meta-value--muted" : ""), text: value })
      ]);
      if (extra) copy.appendChild(el("span", { class: "meta-value meta-value--muted", text: extra }));
      return el("div", { class: "meta-row" }, [el("span", { class: "meta-icon" }, icon(ic)), copy]);
    };
    meta.appendChild(metaRow("pin", "City", club.city || "Not set", !club.city));
    if (club.address) meta.appendChild(metaRow("pin", "Address", club.address));
    if (club.kind === "ground") meta.appendChild(metaRow("card", "Slot price", club.price || "Not listed yet", !club.price));
    if (club.contact) meta.appendChild(metaRow("phone", club.kind === "ground" ? "Booking note" : "Contact note", club.contact));
    meta.appendChild(metaRow("phone", "Phone · private", state.phone ? formatPhone(state.phone) : "Not set", !state.phone, "Shared only after an accepted match or ground booking."));
    meta.appendChild(metaRow("user", "Signed in as", state.user.email || "", false));
    card.appendChild(meta);

    var actions = el("div", { class: "profile-actions" });
    actions.appendChild(button({
      label: "Edit profile", icon: "edit", tone: "outline", size: "sm",
      onClick: function () {
        state.editingProfile = true;
        renderClub();
        var f = $("editName");
        if (f) { try { f.focus(); } catch (e) { /* ignore */ } }
      }
    }));
    if (!state.isPro) {
      actions.appendChild(button({
        label: "Upgrade to Starter or Pro", icon: "spark", tone: "lime", size: "sm",
        onClick: function () { navigate("plans"); }
      }));
    }
    card.appendChild(actions);
    return card;
  }

  function buildProfileEditForm(club) {
    var form = el("form", { class: "profile-edit", id: "editForm", novalidate: true });
    form.appendChild(el("div", { class: "profile-head" }, [
      clubAvatar(club, "avatar--lg"),
      el("div", null, [
        el("h3", { class: "profile-name", text: "Edit profile" }),
        el("div", { class: "profile-badges" }, [textPill("lime", club.kind === "ground" ? "Ground / pitch" : "Football club")])
      ])
    ]));

    var nameIn = el("input", { type: "text", id: "editName", maxlength: "40", autocomplete: "organization", value: club.name || "" });
    var cityIn = el("input", { type: "text", id: "editCity", maxlength: "40", autocomplete: "address-level2", value: "Sialkot", readonly: true });
    var addrIn = el("input", { type: "text", id: "editAddress", maxlength: "120", value: club.address || "", placeholder: "Street, block or landmark" });
    var contactIn = el("input", {
      type: "text", id: "editContact", maxlength: "60", value: club.contact || "",
      placeholder: club.kind === "ground" ? "e.g. Call after 5pm · Parking at gate 2" : "e.g. Captain Ahmed · WhatsApp preferred"
    });
    var phoneIn = el("input", {
      type: "tel", id: "editPhone", maxlength: "20", inputmode: "tel", autocomplete: "tel",
      value: state.phone ? formatPhone(state.phone) : "", placeholder: "0300 1234567"
    });

    var grid = el("div", { class: "form-grid" });
    grid.appendChild(fieldNode("Name", nameIn));
    grid.appendChild(fieldNode("City", cityIn));
    grid.appendChild(fieldNode("Address", addrIn, { optional: true, full: true }));
    if (club.kind === "ground") {
      grid.appendChild(fieldNode("Slot price", el("input", {
        type: "text", id: "editPrice", maxlength: "40", value: club.price || "", placeholder: "e.g. Rs 2,500 per hour"
      }), { optional: true, full: true, hint: "Shown on your ground cards in Grounds." }));
    }
    grid.appendChild(fieldNode(club.kind === "ground" ? "Booking note" : "Contact note", contactIn, { optional: true, full: true }));
    grid.appendChild(fieldNode("Phone number · private", phoneIn, { full: true, hint: "Unlocked only for clubs you have an accepted match or booking with." }));
    form.appendChild(grid);

    var err = el("div", { class: "form-msg", id: "editError", role: "alert", hidden: true });
    form.appendChild(err);

    var acts = el("div", { class: "form-actions" });
    var save = el("button", { type: "submit", class: "btn btn-lime", id: "editSubmit" }, [icon("check"), el("span", { text: "Save changes" })]);
    var cancel = el("button", { type: "button", class: "btn btn-outline", id: "editCancel" }, [el("span", { text: "Cancel" })]);
    acts.appendChild(save);
    acts.appendChild(cancel);
    form.appendChild(acts);
    cancel.addEventListener("click", function () {
      state.editingProfile = false;
      renderClub();
    });
    form.addEventListener("submit", handleProfileEditSubmit);
    return form;
  }

  function handleProfileEditSubmit(e) {
    if (e) e.preventDefault();
    var club = state.myClub;
    if (!club) return;
    var nameEl = $("editName"), cityEl = $("editCity"), addrEl = $("editAddress");
    var contactEl = $("editContact"), phoneEl = $("editPhone"), priceEl = $("editPrice");
    var errEl = $("editError"), btn = $("editSubmit");
    if (!nameEl || !cityEl || !phoneEl || !btn) return;
    var name = nameEl.value.trim(), city = "Sialkot";
    var address = addrEl ? addrEl.value.trim() : (club.address || "");
    var contact = contactEl ? contactEl.value.trim() : (club.contact || "");
    var price = priceEl ? priceEl.value.trim() : (club.price || "");
    var phone = API.normalizePakPhone(phoneEl.value);
    if (name.length < 3 || name.length > 40) { setFormMessage(errEl, "Name must be 3 to 40 characters."); try { nameEl.focus(); } catch (er) { /* ignore */ } return; }
    if (city.length < 2 || city.length > 40) { setFormMessage(errEl, "City must be 2 to 40 characters."); try { cityEl.focus(); } catch (er) { /* ignore */ } return; }
    if (address.length > 120) { setFormMessage(errEl, "Address must be under 120 characters."); return; }
    if (club.kind === "ground" && price.length > 40) { setFormMessage(errEl, "Slot price must be under 40 characters."); return; }
    if (contact.length > 60) { setFormMessage(errEl, "Contact note must be under 60 characters."); return; }
    if (!phone) { setFormMessage(errEl, "Enter a valid Pakistani mobile number, like 0300 1234567."); try { phoneEl.focus(); } catch (er) { /* ignore */ } return; }
    var phoneChanged = phone !== state.phone;
    var patch = { name: name, city: city, address: address, contact: contact };
    if (club.kind === "ground") patch.price = price;
    hideFormMessage(errEl);
    withBtnLoading(btn, async function () {
      try {
        await API.clubs.updateMine(patch);
      } catch (err) {
        setFormMessage(errEl, errMsg(err, "Could not save your profile."));
        return;
      }
      if (phoneChanged) {
        try {
          await API.clubs.updatePhone(phone);
        } catch (err) {
          setFormMessage(errEl, errMsg(err, "Profile details were saved, but the phone number couldn't be updated. Try saving again."));
          return;
        }
      }
      state.phone = phone;
      state.editingProfile = false;
      toast("Profile updated.", "ok");
      await syncAfterChange();
    });
  }

  function buildPostSlotPanel() {
    var ground = state.myClub.kind === "ground";
    var today = todayPK();
    var panel = el("section", { class: "panel" });
    panel.appendChild(el("div", { class: "panel-head" }, [
      el("div", null, [
        el("h3", { class: "panel-title", text: ground ? "Post open hours" : "Post an open slot" }),
        el("p", {
          class: "panel-sub",
          text: ground
            ? "Starter and Pro clubs can request this slot. It disappears from Grounds once you accept a request."
            : "Your slot appears on Discover instantly. It closes the moment a challenge is accepted."
        })
      ])
    ]));
    var form = el("form", { class: "post-slot-form", id: "postSlotForm", novalidate: true });
    var dayIn = el("input", { type: "date", id: "postDay", min: today, value: today });
    var timeIn = el("input", { type: "time", id: "postTime" });
    var noteIn = el("textarea", {
      id: "postNote", rows: "1", maxlength: "200",
      placeholder: ground ? "e.g. 7-a-side · Floodlights · Rs 2,500 per hour" : "e.g. 7-a-side · Full pitch · Bring bibs"
    });
    form.appendChild(fieldNode("Date", dayIn));
    form.appendChild(fieldNode("Start time", timeIn));
    form.appendChild(fieldNode("Note", noteIn, { optional: true, full: true, className: "post-note" }));
    form.appendChild(el("button", { type: "submit", class: "btn btn-lime", id: "postSubmit" }, [
      icon("plus"),
      el("span", { text: ground ? "Post open hours" : "Post open slot" })
    ]));
    form.addEventListener("submit", handlePostSlotSubmit);
    panel.appendChild(form);
    return panel;
  }

  function handlePostSlotSubmit(e) {
    if (e) e.preventDefault();
    var dayEl = $("postDay"), timeEl = $("postTime"), noteEl = $("postNote"), btn = $("postSubmit");
    if (!dayEl || !timeEl || !btn) return;
    var day = String(dayEl.value || "").trim();
    var time = normalizeTimeInput(timeEl.value);
    var note = String(noteEl ? noteEl.value : "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { toast("Choose a valid date for your slot.", "error"); try { dayEl.focus(); } catch (er) { /* ignore */ } return; }
    if (day < todayPK()) { toast("Choose today or a future date.", "error"); try { dayEl.focus(); } catch (er) { /* ignore */ } return; }
    if (!time) { toast("Choose a start time for your slot.", "error"); try { timeEl.focus(); } catch (er) { /* ignore */ } return; }
    if (note.length > 200) { toast("Keep the note under 200 characters.", "error"); return; }
    if (isPastSlot({ day: day, time: time })) {
      toast("That time has already passed in Pakistan. Pick a later time today or choose another date.", "error");
      try { timeEl.focus(); } catch (er) { /* ignore */ }
      return;
    }
    var mine = state.myClub;
    withBtnLoading(btn, async function () {
      try {
        await API.slots.create({ day: day, time: time, note: note });
      } catch (err) {
        toast(errMsg(err, "Could not post the slot."), "error");
        return;
      }
      toast(mine && mine.kind === "ground" ? "Open hours posted to Grounds." : "Slot posted to Discover.", "ok");
      await syncAfterChange();
    });
  }

  function mySlotGroup(slot, today) {
    if (slot.taken) return 1;
    if (slot.day < today || isPastSlot(slot)) return 2;
    return 0;
  }

  function buildSlotsPanel() {
    var myId = state.myClub.id;
    var today = todayPK();
    var mine = state.slots.filter(function (s) { return s.club_id === myId; }).sort(function (a, b) {
      var ga = mySlotGroup(a, today), gb = mySlotGroup(b, today);
      if (ga !== gb) return ga - gb;
      var ka = a.day + "|" + String(a.time).slice(0, 5);
      var kb = b.day + "|" + String(b.time).slice(0, 5);
      return ga === 2 ? kb.localeCompare(ka) : ka.localeCompare(kb);
    });
    var openCount = mine.filter(function (s) { return mySlotGroup(s, today) === 0; }).length;

    var panel = el("section", { class: "panel" });
    panel.appendChild(el("div", { class: "panel-head" }, [
      el("div", null, [
        el("h3", { class: "panel-title", text: "Your posted slots" }),
        el("p", {
          class: "panel-sub",
          text: openCount + " open " + plural(openCount, "slot") + " · booked and expired slots stay here for your records."
        })
      ]),
      textPill("lime", openCount + " open")
    ]));

    if (!mine.length) {
      panel.appendChild(emptyState({
        left: true,
        icon: "calendar",
        title: "No slots posted yet",
        text: "Post your first open slot above. It shows up under " + (state.myClub.kind === "ground" ? "Grounds" : "Discover") + " straight away."
      }));
      return panel;
    }

    var rows = el("div", { class: "slot-rows" });
    mine.forEach(function (slot) {
      var info = dayInfo(slot.day);
      var group = mySlotGroup(slot, today);
      var stamp = info.dow + " " + info.num + " " + info.mon + " at " + timeLabel(slot.time);
      var title = el("div", { class: "slot-row-title" });
      title.appendChild(el("span", { text: info.dow + " " + info.num + " " + info.mon + " · " + timeLabel(slot.time) }));
      if (slot.taken) title.appendChild(statusPill("taken"));
      else if (group === 2) title.appendChild(textPill("declined", "Expired"));
      else title.appendChild(statusPill("open"));
      var noteText = slot.note || (group === 0 ? "No note added" : "");
      var copy = el("div", { class: "slot-row-copy" }, [
        title,
        el("span", { class: "slot-row-note", text: noteText })
      ]);
      var row = el("div", { class: "slot-row" }, [
        el("div", { class: "slot-row-date" }, [el("strong", { text: String(info.num) }), el("span", { text: info.mon })]),
        copy
      ]);
      if (!slot.taken && slot.day >= today) {
        var acts = el("div", { class: "slot-row-actions" });
        var editBtn = el("button", {
          type: "button", class: "icon-btn icon-btn--sm", title: "Edit slot",
          "aria-label": "Edit slot on " + stamp
        }, icon("edit"));
        editBtn.addEventListener("click", function () { openSlotDialog(slot); });
        var delBtn = el("button", {
          type: "button", class: "icon-btn icon-btn--sm icon-btn--danger", title: "Delete slot",
          "aria-label": "Delete slot on " + stamp
        }, icon("trash"));
        delBtn.addEventListener("click", function () { deleteSlot(slot); });
        acts.appendChild(editBtn);
        acts.appendChild(delBtn);
        row.appendChild(acts);
      }
      rows.appendChild(row);
    });
    panel.appendChild(rows);
    return panel;
  }

  function renderClub() {
    var host = els.clubContent;
    if (!host) return;
    var ground = !!(state.user && state.myClub && state.myClub.kind === "ground");
    if (els.clubTitle) els.clubTitle.textContent = ground ? "My ground" : "My club";
    if (els.clubLede) {
      els.clubLede.textContent = state.user && state.myClub
        ? (ground ? "Your public ground profile, private phone and posted open hours." : "Your public club profile, private phone and posted open slots.")
        : "Your public profile, contact details and posted slots.";
    }
    clear(host);
    if (state.loading) {
      host.appendChild(el("div", { class: "panel" }, [el("p", { class: "panel-sub", text: "Loading your club…" })]));
      return;
    }
    if (!state.user) {
      host.appendChild(authWall({
        eyebrow: "Account",
        title: "Your club, your ground, your rules",
        text: "Create a free account to browse open slots, post your availability and preview how matchfinder works. Starter and Pro unlock real matches, ground requests and full Match AI.",
        buttons: [
          { label: "Create your account", icon: "plus", tone: "lime", onClick: function () { openAuth("reg"); } },
          { label: "Log in", icon: "user", tone: "outline", onClick: function () { openAuth("log"); } }
        ]
      }));
      return;
    }
    if (!state.myClub) {
      host.appendChild(buildSetupCard());
      return;
    }
    if (state.boardError && !state.clubs.length) {
      host.appendChild(boardErrorState(function () { reloadBoard(null); }));
      return;
    }

    var layout = el("div", { class: "club-layout" });
    layout.appendChild(buildProfileCard());
    var main = el("div", { class: "club-main" });
    if (state.myClub.kind === "club" && !state.isPro) {
      main.appendChild(el("div", { class: "pro-banner" }, [
        el("strong", { text: "Unlock real matches, Match AI & posters" }),
        el("p", {
          text: "Free is a demo preview — no real matches can be held. Starter is " + formatRs(priceOf("starter")) + " for " + daysOf("starter") + " days: " +
            planMatchLimit(planById("starter")) + " matches a month, " + planDiscount(planById("starter")) + "% off grounds and Match AI. Pro is " +
            formatRs(priceOf("pro")) + ": " + planMatchLimit(planById("pro")) + " matches a month, " + planDiscount(planById("pro")) + "% off grounds and priority Match AI."
        }),
        button({ label: "See Starter & Pro", icon: "spark", tone: "dark", size: "sm", onClick: function () { navigate("plans"); } })
      ]));
    }
    main.appendChild(buildPostSlotPanel());
    main.appendChild(buildSlotsPanel());
    layout.appendChild(main);
    host.appendChild(layout);
  }

  function openSlotDialog(slot) {
    if (!slot || !state.myClub || slot.club_id !== state.myClub.id) return;
    if (slot.taken) { toast("Booked slots can't be edited.", "info"); return; }
    if (slot.day < todayPK()) { toast("This slot has expired. Post a new one instead.", "info"); return; }
    state.slotEditingId = slot.id;
    if (els.slotDialogTitle) els.slotDialogTitle.textContent = "Edit slot";
    if (els.slotDay) { els.slotDay.min = todayPK(); els.slotDay.value = slot.day; }
    if (els.slotTime) els.slotTime.value = String(slot.time || "").slice(0, 5);
    if (els.slotNote) els.slotNote.value = slot.note || "";
    hideFormMessage(els.slotError);
    if (els.slotSubmit) { els.slotSubmit.classList.remove("is-loading"); els.slotSubmit.disabled = false; }
    openDialog(els.slotDialog);
    try { els.slotDay.focus(); } catch (e) { /* ignore */ }
  }

  function handleSlotSubmit(e) {
    if (e) e.preventDefault();
    var id = state.slotEditingId;
    var slot = id ? slotById(id) : null;
    if (!slot || !state.myClub || slot.club_id !== state.myClub.id) {
      closeDialog(els.slotDialog);
      toast("That slot could not be found. Refresh and try again.", "error");
      return;
    }
    var day = String(els.slotDay ? els.slotDay.value : "").trim();
    var time = normalizeTimeInput(els.slotTime ? els.slotTime.value : "");
    var note = String(els.slotNote ? els.slotNote.value : "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { setFormMessage(els.slotError, "Choose a valid date."); return; }
    if (day < todayPK()) { setFormMessage(els.slotError, "Choose today or a future date."); return; }
    if (!time) { setFormMessage(els.slotError, "Choose a start time."); return; }
    if (note.length > 200) { setFormMessage(els.slotError, "Keep the note under 200 characters."); return; }
    if (isPastSlot({ day: day, time: time })) {
      setFormMessage(els.slotError, "That time has already passed in Pakistan. Pick a later time today or another date.");
      return;
    }
    hideFormMessage(els.slotError);
    withBtnLoading(els.slotSubmit, async function () {
      try {
        await API.slots.update(id, { day: day, time: time, note: note });
      } catch (err) {
        setFormMessage(els.slotError, errMsg(err, "Could not update the slot."));
        return;
      }
      closeDialog(els.slotDialog);
      state.slotEditingId = null;
      toast("Slot updated.", "ok");
      await syncAfterChange();
    });
  }

  function deleteSlot(slot) {
    if (!slot || !state.myClub || slot.club_id !== state.myClub.id) return;
    if (slot.taken) { toast("Booked slots can't be deleted.", "info"); return; }
    if (slot.day < todayPK()) { toast("Expired slots can't be deleted.", "info"); return; }
    askConfirm({
      title: "Delete this slot?",
      text: "Delete " + slotWhenText(slot) + "? Any pending challenges or ground requests for it are removed too. This can't be undone.",
      tone: "danger",
      okLabel: "Delete slot",
      cancelLabel: "Keep slot",
      icon: "trash",
      onOk: async function () {
        await API.slots.remove(slot.id);
        await syncAfterChange();
        toast("Slot deleted.", "info");
      }
    });
  }

  /* ==========================================================================
     Plans, checkout & payment admin
     ========================================================================== */

  function buildPlanCta(plan) {
    var id = plan.id;
    var featured = !!plan.featured;
    var label = "", tone = "dark", disabled = false, iconName = "arrow-right", action = null;
    if (id === "free") {
      if (!state.user) {
        label = "Create free account"; tone = "outline"; iconName = "plus";
        action = function () { openAuth("reg"); };
      } else {
        label = state.isPro ? "Free demo plan" : "Current plan"; tone = "outline"; iconName = "check"; disabled = true;
      }
    } else if (!state.user) {
      label = "Choose " + planShortName(id); tone = featured ? "lime" : "dark"; iconName = "spark";
      action = function () {
        state.pendingIntent = { type: "checkout", planId: id };
        openAuth("reg");
      };
    } else if (state.isAdmin) {
      label = "Admin access"; tone = featured ? "lime" : "outline"; iconName = "shield"; disabled = true;
    } else if (state.isPro && state.sub && state.sub.plan === id) {
      label = "Current plan"; tone = featured ? "lime" : "outline"; iconName = "check"; disabled = true;
    } else if (state.isPro) {
      label = "Switch to " + planShortName(id); tone = featured ? "lime" : "outline"; iconName = "arrow-right";
      action = function () { openCheckout(id); };
    } else {
      label = "Get " + planShortName(id); tone = featured ? "lime" : "dark"; iconName = "spark";
      action = function () { openCheckout(id); };
    }
    return button({ label: label, icon: iconName, tone: tone, size: "lg", block: true, disabled: disabled, onClick: action, className: "plan-cta" });
  }

  function planCard(plan) {
    var featured = !!plan.featured;
    var card = el("article", { class: "plan-card" + (featured ? " plan-card--featured" : "") });
    var badgeIcon = plan.badgeIcon || (featured ? "star" : plan.id === "free" ? "info" : "check");
    var badgeText = plan.badge || (plan.id === "free" ? "Demo preview" : featured ? "Most popular" : "Plan");
    card.appendChild(el("span", { class: "plan-badge" }, [icon(badgeIcon), el("span", { text: badgeText })]));
    card.appendChild(el("h3", { class: "plan-name", text: plan.name }));
    card.appendChild(el("p", { class: "plan-tagline", text: plan.tagline || "" }));
    var price = Number(plan.price) || 0;
    var days = Number(plan.days) || 0;
    card.appendChild(el("div", { class: "plan-price" }, [
      el("strong", { text: formatRs(price) }),
      el("span", { text: plan.id === "free" ? "demo only" : "PKR / " + days + " days" })
    ]));
    if (plan.id !== "free") {
      var stats = el("div", { class: "plan-stats" });
      stats.appendChild(el("span", { text: planMatchLimit(plan) + " matches / month" }));
      if (planDiscount(plan) > 0) stats.appendChild(el("span", { text: planDiscount(plan) + "% off grounds" }));
      if (plan.ai) stats.appendChild(el("span", { text: "Match AI included" }));
      card.appendChild(stats);
    }
    var perks = el("ul", { class: "plan-perks" });
    (plan.perks || []).forEach(function (perk) {
      perks.appendChild(el("li", null, [icon("check"), el("span", { text: String(perk) })]));
    });
    card.appendChild(perks);
    card.appendChild(buildPlanCta(plan));
    return card;
  }

  function planStatusStrip() {
    if (!state.user) return null;
    var copy = el("div", { class: "plan-status-copy" });
    var pill, cta = null;
    if (state.isAdmin) {
      copy.appendChild(el("strong", { text: "Admin account" }));
      copy.appendChild(el("span", { text: "Full access to every Starter and Pro feature plus payment review. You don't need a subscription." }));
      pill = textPill("lime", "Admin");
    } else if (state.isPro && state.sub) {
      var left = subDaysLeft();
      copy.appendChild(el("strong", { text: (state.plan ? state.plan.name : planShortName(state.sub.plan)) + " plan is active" }));
      copy.appendChild(el("span", {
        text: planDisplayName(state.sub.plan) + " · " + left + " " + plural(left, "day") + " remaining (until " + dayFull(state.sub.until) + "). Choosing a plan again extends your access."
      }));
      pill = textPill("lime", "Active");
    } else {
      copy.appendChild(el("strong", { text: "You're on the Free demo preview" }));
      copy.appendChild(el("span", {
        text: "Free lets you explore matchfinder, but no real matches can be held. Starter is Rs 299 for 6 matches a month with 10% off grounds; Pro is Rs 499 for 25 matches with 20% off. Both include Match AI."
      }));
      pill = textPill("muted", "Free demo");
      cta = button({ label: "See plans", icon: "spark", tone: "lime", size: "sm", onClick: function () { openCheckout(upgradePlanId()); } });
    }
    var strip = el("div", { class: "plan-status" }, [copy]);
    strip.appendChild(cta || pill);
    return strip;
  }

  function renderPlans() {
    var host = els.plansContent;
    if (!host) return;
    clear(host);
    if (state.loading) {
      host.appendChild(el("div", { class: "panel" }, [el("p", { class: "panel-sub", text: "Loading plans…" })]));
      return;
    }
    var strip = planStatusStrip();
    if (strip) host.appendChild(strip);

    var grid = el("div", { class: "plans-grid" });
    (CFG.PLANS || []).forEach(function (plan) { grid.appendChild(planCard(plan)); });
    host.appendChild(grid);

    var paidPlans = (CFG.PLANS || []).filter(function (p) { return planIsPaid(p); });
    host.appendChild(el("p", {
      class: "plans-note",
      text: "Prices are in Pakistani Rupees (PKR). " + paidPlans.map(function (p) {
        return p.name + " is " + formatRs(p.price) + " for " + p.days + " days: " + planMatchLimit(p) + " matches a month and " + planDiscount(p) + "% off partner grounds";
      }).join(" · ") + ". Plans run from the day your payment is approved, and choosing a plan again extends your access. Free is a demo preview only — no real matches can be held."
    }));

    if (state.user) {
      var uid = state.user.id;
      host.appendChild(el("div", { class: "sub-head sub-head--spaced" }, [
        el("h3", { text: "Payment history" }),
        el("p", { class: "sub-lede", text: "Every payment you've submitted, newest first, with its review status." })
      ]));
      var mine = state.payments.filter(function (p) { return p.club_id === uid; }).sort(function (a, b) {
        return String(b.created_at || "").localeCompare(String(a.created_at || ""));
      });
      var list = el("div", { class: "admin-list", id: "paymentHistory" });
      if (!mine.length) {
        list.appendChild(emptyState({
          left: true, icon: "card", title: "No payments yet",
          text: "When you submit a Starter or Pro payment it shows up here while it's being reviewed."
        }));
      } else {
        mine.forEach(function (p) { list.appendChild(paymentCard(p, { actions: false })); });
      }
      host.appendChild(list);
    }
  }

  function openCheckout(planId) {
    var plan = planById(planId);
    if (!plan || plan.id === "free") { toast("Choose Starter or Pro to continue.", "info"); return; }
    if (!state.user) {
      state.pendingIntent = { type: "checkout", planId: plan.id };
      openAuth("reg");
      return;
    }
    if (!state.myClub) {
      state.pendingIntent = { type: "checkout", planId: plan.id };
      toast("Finish setting up your club first — then we'll open checkout for " + planShortName(plan.id) + ".", "info");
      navigate("club");
      return;
    }
    state.checkoutPlan = plan.id;
    if (els.checkoutTitle) els.checkoutTitle.textContent = "Checkout · " + planShortName(plan.id);
    renderCheckoutForm(plan);
    openDialog(els.checkoutDialog);
    var first = $("paySender");
    if (first) { try { first.focus(); } catch (e) { /* ignore */ } }
  }

  function renderCheckoutForm(plan) {
    var body = els.checkoutBody;
    if (!body) return;
    clear(body);
    var pay = CFG.PAY || {};
    var demo = API.isDemo();
    var form = el("form", { id: "checkoutForm", novalidate: true });

    form.appendChild(el("div", { class: "checkout-plan" }, [
      el("div", null, [
        el("span", { text: state.isPro && state.sub && !state.isAdmin ? "Extends your current " + planShortName(state.sub.plan) + " plan" : "matchfinder plan" }),
        el("strong", { text: planDisplayName(plan.id) })
      ]),
      el("b", { text: formatRs(plan.price) })
    ]));
    form.appendChild(el("p", {
      class: "form-fineprint",
      text: "Includes " + planMatchLimit(plan) + " matches this month, " + planDiscount(plan) + "% off partner grounds in Sialkot and Match AI with lineup & after-match posters."
    }));

    var box = el("div", { class: "pay-box" });
    box.appendChild(el("div", { class: "pay-box-title", text: "Pay manually" }));
    box.appendChild(el("div", { class: "pay-row" }, [el("span", { text: "Method" }), el("strong", { text: pay.method || "Easypaisa / JazzCash / Bank transfer" })]));
    box.appendChild(el("div", { class: "pay-row" }, [el("span", { text: "Account number" }), el("strong", { text: pay.account || "—" })]));
    box.appendChild(el("div", { class: "pay-row" }, [el("span", { text: "Account title" }), el("strong", { text: pay.name || "—" })]));
    box.appendChild(el("div", { class: "pay-row" }, [el("span", { text: "Amount" }), el("strong", { text: formatRs(plan.price) + " · " + plan.days + " days" })]));
    box.appendChild(el("p", { class: "pay-note", text: pay.note || "Send the exact amount, then paste the transaction ID from your payment SMS." }));
    form.appendChild(box);

    if (payIsPlaceholder()) {
      form.appendChild(el("div", { class: "pay-warning", role: "note" }, [
        icon("info"),
        el("span", { text: "These payment details are still placeholders. Replace PAY in js/config.js with your real account number and title before accepting real payments." })
      ]));
    }
    if (demo) {
      form.appendChild(el("div", { class: "pay-warning", role: "note" }, [
        icon("spark"),
        el("span", { text: "Demo mode: no real money moves. Submitting this form activates " + plan.name + " instantly on this device so you can preview it." })
      ]));
    }

    var grid = el("div", { class: "form-grid" });
    grid.appendChild(fieldNode("Sender number or account name", el("input", {
      type: "text", id: "paySender", maxlength: "60", autocomplete: "off", placeholder: "0300 1234567 or your name"
    }), { full: true, hint: "The mobile number or name shown on your payment receipt." }));
    grid.appendChild(fieldNode("Transaction ID", el("input", {
      type: "text", id: "payTxn", maxlength: "60", autocomplete: "off", placeholder: "e.g. 12345678901"
    }), { full: true, hint: "6–60 characters, exactly as printed on your confirmation SMS." }));
    form.appendChild(grid);

    form.appendChild(el("div", { class: "form-msg", id: "payError", role: "alert", hidden: true }));
    form.appendChild(el("button", { type: "submit", class: "btn btn-lime btn-lg btn-block", id: "paySubmit" }, [
      icon("card"),
      el("span", { text: demo ? "Submit & activate " + plan.name + " (demo)" : "Submit payment for approval" })
    ]));
    form.appendChild(el("p", {
      class: "form-fineprint",
      text: demo
        ? "Demo mode approves instantly — live mode waits for the site admin to verify your transaction ID."
        : "Your plan switches on after the site admin verifies the transaction ID against the account statement. Track the status under Payment history below."
    }));

    form.addEventListener("submit", handleCheckoutSubmit);
    body.appendChild(form);
  }

  function handleCheckoutSubmit(e) {
    if (e) e.preventDefault();
    var plan = planById(state.checkoutPlan);
    var senderEl = $("paySender"), txnEl = $("payTxn"), errEl = $("payError"), btn = $("paySubmit");
    if (!plan || plan.id === "free" || !senderEl || !txnEl || !btn) return;
    var rawSender = senderEl.value.trim();
    var txn = txnEl.value.trim().toUpperCase();
    var sender = rawSender;
    if (/^[0-9+\-\s()]+$/.test(rawSender)) {
      sender = API.normalizePakPhone(rawSender);
      if (!sender) {
        setFormMessage(errEl, "Enter a valid Pakistani mobile number like 0300 1234567, or the full name on the account.");
        try { senderEl.focus(); } catch (er) { /* ignore */ }
        return;
      }
    } else if (rawSender.length < 7) {
      setFormMessage(errEl, "Enter the number you paid from, or the full account name (at least 7 characters).");
      try { senderEl.focus(); } catch (er) { /* ignore */ }
      return;
    }
    if (rawSender.length > 60) { setFormMessage(errEl, "Keep the sender under 60 characters."); return; }
    if (sender.length < 7) {
      setFormMessage(errEl, "Enter the number you paid from, or the full account name (at least 7 characters).");
      try { senderEl.focus(); } catch (er) { /* ignore */ }
      return;
    }
    if (txn.length < 6) {
      setFormMessage(errEl, "Enter the transaction ID from your payment confirmation (6+ characters).");
      try { txnEl.focus(); } catch (er) { /* ignore */ }
      return;
    }
    if (txn.length > 60) { setFormMessage(errEl, "Transaction ID must be 60 characters or fewer."); return; }
    hideFormMessage(errEl);
    withBtnLoading(btn, async function () {
      var created;
      try {
        created = await API.payments.create({ plan: plan.id, amount: plan.price, txn: txn, sender: sender });
      } catch (err) {
        setFormMessage(errEl, errMsg(err, "Could not submit your payment."));
        return;
      }
      var intent = state.pendingIntent;
      state.pendingIntent = null;
      await syncAfterChange();
      renderCheckoutSuccess(plan, created, intent);
    });
  }

  function renderCheckoutSuccess(plan, payment, intent) {
    var body = els.checkoutBody;
    if (!body) return;
    clear(body);
    var demo = API.isDemo();
    var approved = !!(payment && payment.status === "approved");
    if (els.checkoutTitle) els.checkoutTitle.textContent = approved ? planShortName(plan.id) + " is active" : "Payment submitted";
    var box = el("div", { class: "checkout-success" });
    box.appendChild(el("span", { class: "success-icon" }, icon(approved ? "check" : "clock")));
    box.appendChild(el("h3", { text: approved ? "You're on " + plan.name + "!" : "Payment submitted for review" }));
    var msg;
    if (approved) {
      var left = subDaysLeft();
      msg = planDisplayName(plan.id) + " is now active" + (state.sub && state.sub.until ? " until " + dayFull(state.sub.until) + " (" + left + " " + plural(left, "day") + ")" : "") +
        ". You've unlocked " + planMatchLimit(plan) + " matches a month, " + planDiscount(plan) + "% off partner grounds in Sialkot and Match AI with lineup & after-match posters.";
      if (demo) msg += " Demo transaction " + ((payment && payment.txn) || "") + " was approved instantly on this device — no real money moved.";
    } else {
      msg = "We've saved transaction " + ((payment && payment.txn) || "") + " for " + planDisplayName(plan.id) + " (" + formatRs(plan.price) + "). " +
        "The site admin checks each payment against the account statement and then approves it — " + plan.name + " switches on for " + plan.days +
        " days (extending from your current expiry if you have one). Track it under Payment history.";
    }
    box.appendChild(el("p", { text: msg }));

    var actions = el("div", { class: "empty-actions" });
    if (intent && (intent.type === "challenge" || intent.type === "booking") && approved) {
      actions.appendChild(button({
        label: intent.type === "challenge" ? "Now send your challenge" : "Now request your ground",
        icon: "arrow-right", tone: "lime", size: "lg",
        onClick: function () {
          closeDialog(els.checkoutDialog);
          if (intent.type === "challenge") openChallenge(intent.slotId); else openBooking(intent.slotId);
        }
      }));
    } else if (!approved) {
      actions.appendChild(button({
        label: "Back to plans", icon: "card", tone: "dark", size: "lg",
        onClick: function () { closeDialog(els.checkoutDialog); }
      }));
    } else {
      actions.appendChild(button({
        label: "Explore Match AI", icon: "spark", tone: "lime", size: "lg",
        onClick: function () { closeDialog(els.checkoutDialog); navigate("agent"); }
      }));
    }
    if (approved) {
      actions.appendChild(button({
        label: "View payment history", icon: "card", tone: "outline", size: "lg",
        onClick: function () {
          closeDialog(els.checkoutDialog);
          var hist = $("paymentHistory");
          if (hist && typeof hist.scrollIntoView === "function") {
            try { hist.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* ignore */ }
          }
        }
      }));
    }
    box.appendChild(actions);
    body.appendChild(box);
  }

  function paymentCard(p, opts) {
    opts = opts || {};
    var club = clubById(p.club_id);
    var clubName = club ? club.name : "Unknown club";
    var clubMeta = club
      ? ((club.city ? club.city + " · " : "") + (club.kind === "ground" ? "Ground / pitch" : "Football club"))
      : "Profile not found";
    var card = el("article", { class: "admin-card" });
    card.appendChild(el("div", { class: "admin-card-head" }, [
      el("div", { class: "admin-who" }, [
        clubAvatar(club || { name: clubName }),
        el("div", null, [el("strong", { text: clubName }), el("span", { text: clubMeta })])
      ]),
      statusPill(p.status)
    ]));
    var field = function (label, value, full, mono) {
      return el("div", { class: "admin-field" + (full ? " admin-field--full" : "") }, [
        el("span", { class: "admin-field-label", text: label }),
        el("span", { class: "admin-field-value" + (mono ? " mono" : ""), text: value })
      ]);
    };
    var planInfo = planById(p.plan);
    var grid = el("div", { class: "admin-grid" });
    grid.appendChild(field("Plan", planDisplayName(p.plan), false, false));
    grid.appendChild(field("Amount", formatRs(p.amount), false, false));
    grid.appendChild(field("Sender", formatPhone(p.sender) || "—", false, false));
    grid.appendChild(field("Transaction ID", p.txn || "—", false, true));
    grid.appendChild(field("Submitted", formatDateTime(p.created_at), true, false));
    card.appendChild(grid);
    if (opts.actions && p.status === "pending") {
      card.appendChild(el("div", { class: "admin-actions" }, [
        button({ label: "Reject", icon: "x", tone: "outline", size: "sm", onClick: function () { rejectPayment(p); } }),
        button({ label: "Approve", icon: "check", tone: "lime", size: "sm", onClick: function () { approvePayment(p); } })
      ]));
    }
    return card;
  }

  function approvePayment(p) {
    var club = clubById(p.club_id);
    var name = club ? club.name : "this club";
    var days = daysOf(p.plan) || 30;
    askConfirm({
      title: "Approve this payment?",
      text: "Approve " + formatRs(p.amount) + " from " + name + " for " + planDisplayName(p.plan) + "? " + planShortName(p.plan) + " switches on for " + days +
        " days — extending from their current expiry if it's still active.",
      okLabel: "Approve payment",
      icon: "check",
      onOk: async function () {
        await API.payments.review(p.id, "approved");
        await syncAfterChange();
        toast("Payment approved — " + planShortName(p.plan) + " is active for " + name + ".", "ok");
      }
    });
  }

  function rejectPayment(p) {
    var club = clubById(p.club_id);
    var name = club ? club.name : "this club";
    askConfirm({
      title: "Reject this payment?",
      text: "Reject " + formatRs(p.amount) + " from " + name + " (transaction " + p.txn + ")? Their plan won't change. They can submit a corrected transaction ID.",
      tone: "danger",
      okLabel: "Reject payment",
      cancelLabel: "Keep pending",
      icon: "x",
      onOk: async function () {
        await API.payments.review(p.id, "rejected");
        await syncAfterChange();
        toast("Payment rejected.", "info");
      }
    });
  }

  function renderAdmin() {
    var host = els.adminContent;
    if (!host) return;
    clear(host);
    if (!state.isAdmin) return;
    if (state.loading) {
      host.appendChild(el("div", { class: "panel" }, [el("p", { class: "panel-sub", text: "Loading payments…" })]));
      return;
    }
    var all = state.payments.slice().sort(function (a, b) {
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
    var pending = all.filter(function (p) { return p.status === "pending"; });
    var approved = all.filter(function (p) { return p.status === "approved"; });
    var rejected = all.filter(function (p) { return p.status === "rejected"; });
    var collected = approved.reduce(function (sum, p) { return sum + (Number(p.amount) || 0); }, 0);

    host.appendChild(el("div", { class: "admin-summary" }, [
      el("div", { class: "mini-stat" }, [el("span", { class: "mini-stat-value", text: String(pending.length) }), el("span", { class: "mini-stat-label", text: "Pending review" })]),
      el("div", { class: "mini-stat" }, [el("span", { class: "mini-stat-value", text: String(approved.length) }), el("span", { class: "mini-stat-label", text: "Approved payments" })]),
      el("div", { class: "mini-stat" }, [el("span", { class: "mini-stat-value", text: formatRs(collected) }), el("span", { class: "mini-stat-label", text: "Collected (PKR)" })])
    ]));

    host.appendChild(el("div", { class: "sub-head" }, [
      el("h3", { text: "Pending payments" }),
      el("p", {
        class: "sub-lede",
        text: pending.length
          ? "Match each transaction ID against your Easypaisa, JazzCash or bank statement, then approve to switch on Starter or Pro."
          : "Nothing is waiting for review right now."
      })
    ]));
    var pendingList = el("div", { class: "admin-list" });
    if (!pending.length) {
      pendingList.appendChild(emptyState({ left: true, icon: "check", tone: "lime", title: "All caught up", text: "New payment submissions appear here for review." }));
    } else {
      pending.forEach(function (p) { pendingList.appendChild(paymentCard(p, { actions: true })); });
    }
    host.appendChild(pendingList);

    host.appendChild(el("div", { class: "sub-head sub-head--spaced" }, [
      el("h3", { text: "Reviewed payments" }),
      el("p", { class: "sub-lede", text: approved.length + " approved · " + rejected.length + " rejected" })
    ]));
    var reviewed = all.filter(function (p) { return p.status !== "pending"; });
    var hist = el("div", { class: "admin-list" });
    if (!reviewed.length) {
      hist.appendChild(emptyState({ left: true, icon: "card", title: "No reviewed payments yet", text: "Approved and rejected payments are kept here with their transaction IDs." }));
    } else {
      reviewed.forEach(function (p) { hist.appendChild(paymentCard(p, { actions: false })); });
    }
    host.appendChild(hist);
  }

  /* === APP_CHUNK_8 === */

  function collectEls() {
    Array.prototype.forEach.call(document.querySelectorAll("[id]"), function (node) {
      if (node.id) els[node.id] = node;
    });
  }

  function bindEvents() {
    console.log("Binding events...");
    if (els.headerLoginBtn) els.headerLoginBtn.addEventListener("click", function () { openAuth("log"); });
    if (els.userChip) els.userChip.addEventListener("click", function (e) {
      e.stopPropagation();
      var menu = $("userDropdown");
      setUserMenu(!!(menu && menu.hidden));
    });
    if (els.logoutBtn) els.logoutBtn.addEventListener("click", function () { handleSignOut(); });

    document.addEventListener("click", function (e) {
      var t = e.target instanceof Element ? e.target : null;
      if (!t) return;
      var navEl = t.closest("[data-nav]");
      if (navEl) {
        var v = navEl.getAttribute("data-nav");
        console.log("Navigating to:", v, "TagName:", navEl.tagName);
        if (v) {
          if (navEl.tagName === "A") e.preventDefault();
          navigate(v);
        }
        closeUserMenu();
        return;
      }
      if (!t.closest("#userMenu")) closeUserMenu();
    });

    if (els.heroPrimaryBtn) els.heroPrimaryBtn.addEventListener("click", function () {
      if (!state.user) openAuth("reg");
      else if (!state.myClub) navigate("club");
      else navigate("club");
    });
    if (els.heroSecondaryBtn) els.heroSecondaryBtn.addEventListener("click", function () {
      if (state.view !== "find") navigate("find");
      var target = $("findTitle");
      if (target && typeof target.scrollIntoView === "function") {
        try { target.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* ignore */ }
      }
    });

    /* auth */
    if (els.authForm) els.authForm.addEventListener("submit", handleAuthSubmit);
    if (els.authTabReg) els.authTabReg.addEventListener("click", function () { setAuthMode("reg"); });
    if (els.authTabLog) els.authTabLog.addEventListener("click", function () { setAuthMode("log"); });
    if (els.authTabReset) els.authTabReset.addEventListener("click", function () { setAuthMode("reset"); });
    if (els.authResetLink) els.authResetLink.addEventListener("click", function () {
      if (els.authEmail && els.authEmail.value) state.resetEmailHint = els.authEmail.value.trim();
      setAuthMode("reset");
      if (els.authEmail) { try { els.authEmail.focus(); } catch (e) { /* ignore */ } }
    });
    if (els.recoveryForm) els.recoveryForm.addEventListener("submit", handleRecoverySubmit);
    if (els.authPwToggle) els.authPwToggle.addEventListener("click", function () {
      if (!els.authPassword) return;
      var show = els.authPassword.type === "password";
      els.authPassword.type = show ? "text" : "password";
      els.authPwToggle.textContent = show ? "Hide" : "Show";
      els.authPwToggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="authKind"]'), function (r) {
      r.addEventListener("change", syncAuthKindCopy);
    });

    /* search & filters */
    if (els.findForm) els.findForm.addEventListener("submit", function (e) { e.preventDefault(); });
    if (els.findSearch) els.findSearch.addEventListener("input", function () { renderFind(); });
    if (els.findCity) els.findCity.addEventListener("change", function () { renderFind(); });
    if (els.findDay) els.findDay.addEventListener("change", function () { renderFind(); });
    if (els.findClear) els.findClear.addEventListener("click", clearFindFilters);
    if (els.findRefreshBtn) els.findRefreshBtn.addEventListener("click", function () { reloadBoard(els.findRefreshBtn); });

    if (els.groundFilters) els.groundFilters.addEventListener("submit", function (e) { e.preventDefault(); });
    if (els.groundSearch) els.groundSearch.addEventListener("input", function () { renderGrounds(); });
    if (els.groundCity) els.groundCity.addEventListener("change", function () { renderGrounds(); });
    if (els.groundDay) els.groundDay.addEventListener("change", function () { renderGrounds(); });
    if (els.groundClear) els.groundClear.addEventListener("click", clearGroundFilters);
    if (els.groundsRefreshBtn) els.groundsRefreshBtn.addEventListener("click", function () { reloadBoard(els.groundsRefreshBtn); });

    /* dialogs & forms */
    document.addEventListener("click", function (e) {
      var t = e.target instanceof Element ? e.target : null;
      if (!t) return;
      var closer = t.closest("[data-close-dialog]");
      if (closer) {
        var dlg = closer.closest("dialog");
        if (dlg) closeDialog(dlg);
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll("dialog.modal"), function (dlg) {
      dlg.addEventListener("click", function (e) {
        if (e.target === dlg) closeDialog(dlg);
      });
      dlg.addEventListener("close", function () {
        syncBodyScroll();
        if (dlg === els.confirmDialog) {
          state.confirmOnOk = null;
          state.confirmBusy = false;
          if (els.confirmOk) { els.confirmOk.classList.remove("is-loading"); els.confirmOk.disabled = false; }
        }
      });
    });
    if (els.confirmOk) els.confirmOk.addEventListener("click", handleConfirmOk);
    if (els.confirmCancel) els.confirmCancel.addEventListener("click", function () { closeDialog(els.confirmDialog); });

    if (els.challengeForm) els.challengeForm.addEventListener("submit", handleChallengeSubmit);
    if (els.bookingForm) els.bookingForm.addEventListener("submit", handleBookingSubmit);
    if (els.slotForm) els.slotForm.addEventListener("submit", handleSlotSubmit);
    if (els.resultForm) els.resultForm.addEventListener("submit", handleResultSubmit);

    if (els.tabIncoming) els.tabIncoming.addEventListener("click", function () { state.inboxTab = "incoming"; renderInbox(); });
    if (els.tabSent) els.tabSent.addEventListener("click", function () { state.inboxTab = "sent"; renderInbox(); });
    if (els.tabBookings) els.tabBookings.addEventListener("click", function () { state.inboxTab = "bookings"; renderInbox(); });
    if (els.inboxRefreshBtn) els.inboxRefreshBtn.addEventListener("click", function () { reloadBoard(els.inboxRefreshBtn); });
    if (els.matchesRefreshBtn) els.matchesRefreshBtn.addEventListener("click", function () { reloadBoard(els.matchesRefreshBtn); });
    if (els.adminRefreshBtn) els.adminRefreshBtn.addEventListener("click", function () { reloadBoard(els.adminRefreshBtn); });
    if (els.leaderboardRefreshBtn) els.leaderboardRefreshBtn.addEventListener("click", function () { reloadBoard(els.leaderboardRefreshBtn); });
  }

  function initModules() {
    if (window.MF_POSTER && typeof window.MF_POSTER.init === "function") {
      window.MF_POSTER.init({ toast: toast });
    }
    if (window.MF_AGENT && typeof window.MF_AGENT.init === "function") {
      window.MF_AGENT.init({ getContext: agentContext, actions: agentActions });
      agentMounted = true;
    }
    if (window.MF_HERO3D && typeof window.MF_HERO3D.mount === "function") {
      try { window.MF_HERO3D.mount(); } catch (e) { /* fallback image/SVG remains */ }
    }
  }

  function renderMarketing() {
    var host = $("wsPrice");
    if (!host) return;
    clear(host);
    // Marketing only shows paid plans
  }

  async function boot() {
    console.log("Booting...");
    collectEls();
    state.findForm = $("findFilters");
    state.groundFilters = $("groundFilters");
    renderDemoBox();
    bindEvents();
    initModules();
    renderHeader();
    renderBoardChrome();
    renderSkeletonList(els.findList, 6);
    if (els.findMeta) els.findMeta.textContent = "Loading open slots…";
    try {
      await API.init();
    } catch (e) { /* demo fallback still boots */ }

    try {
      var u = await API.auth.getUser();
      state.user = u && u.id ? { id: u.id, email: u.email || "" } : null;
    } catch (e) { state.user = null; }

    try {
      await refreshData();
      state.boardError = "";
    } catch (err) {
      state.boardError = errMsg(err, "Could not load the live board. Check your connection and try again.");
    }
    var recoveryFailed = "";
    try {
      if (API.auth.isRecovery && API.auth.isRecovery()) {
        recoveryFailed = (API.auth.recoveryNote && API.auth.recoveryNote()) || "";
        if (recoveryFailed) API.auth.clearRecovery();
        else openRecoveryDialog("");
      }
    } catch (e) { /* ignore recovery parse errors */ }

    state.loading = false;
    renderDemoBox();
    renderAll();
    if (recoveryFailed) {
      // A recovery link failed to verify — explain in the auth dialog.
      openAuth("log");
      setFormMessage(els.authError, "This password recovery link is invalid or has expired. Enter your email and use Forgot password to request a new one.");
    }
    routeFromHash();
    window.addEventListener("hashchange", routeFromHash);

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeUserMenu();
    });
    window.addEventListener("focus", function () {
      // no-op: keeps session refresh logic inside API lazy
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.user) {
        // keep socket-free API fresh when returning to the tab
        setTimeout(function () {
          if (!document.hidden && state.user) syncAfterChange();
        }, 250);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
