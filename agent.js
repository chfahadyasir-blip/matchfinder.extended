/*
 * matchfinder® — Match AI (built-in Sialkot fixture assistant)
 * ---------------------------------------------------------------------------
 * A small, dependency-free assistant that reads the same live board data the
 * rest of the app uses (ctx passed in by js/app.js) and answers in plain
 * English: open slots in Sialkot, the top Sialkot ground network, pending
 * requests, contacts, Match AI ground finalisation, lineup / after-match
 * posters, plans, the leaderboard & Top 8 tournament, and password recovery.
 *
 * Optional: set AGENT_URL in js/config.js to POST
 *   { message, history, context }  →  { text }
 * to your own HTTPS endpoint (e.g. a serverless function holding an LLM key).
 * If the endpoint fails or times out, the built-in assistant answers instead.
 * Only non-sensitive context is sent: no phone numbers, no emails, no IDs.
 */
window.MF_AGENT = (function () {
  "use strict";

  var cfg = window.MF_CONFIG || {};
  var mounted = false;
  var opts = null;
  var busy = false;
  var gen = 0;
  var history = [];
  var els = {};

  /* ------------------------------------------------------------- dom helpers */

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
        else if (k === "dataset") Object.keys(v).forEach(function (dk) { node.dataset[dk] = v[dk]; });
        else if (v === true) node.setAttribute(k, "");
        else node.setAttribute(k, String(v));
      });
    }
    append(node, children);
    return node;
  }

  function icon(name) {
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    var use = document.createElementNS(NS, "use");
    use.setAttribute("href", "#i-" + name);
    svg.appendChild(use);
    return svg;
  }

  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function removeNode(node) { if (node && node.parentNode) node.parentNode.removeChild(node); }
  function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function has(arr, val) { return !!arr && arr.indexOf(val) !== -1; }

  /* ---------------------------------------------------------------- date utils */

  var DOWS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var DOW_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MON_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  function pad2(n) { return String(n).padStart(2, "0"); }
  function todayPK() { return new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10); }
  function addDays(day, n) {
    var d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function parseDay(day) {
    var p = String(day || "").split("-");
    return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
  }
  function diffDays(a, b) { return Math.round((parseDay(a) - parseDay(b)) / 86400000); }
  function dayInfo(day) {
    var d = parseDay(day);
    var idx = d.getUTCDay();
    return {
      dow: DOWS[idx],
      dowLong: DOW_FULL[idx],
      num: d.getUTCDate(),
      mon: MONS[d.getUTCMonth()],
      monLong: MON_FULL[d.getUTCMonth()],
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
    return info.dowLong + " " + info.num + " " + info.mon;
  }
  function toMin(time) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(time || ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  }
  function timeLabel(time) {
    var mins = toMin(time);
    var h = Math.floor(mins / 60) % 24, m = mins % 60;
    var suffix = h >= 12 ? "PM" : "AM";
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ":" + pad2(m) + " " + suffix;
  }
  function timeRange(open, close) {
    return timeLabel(open) + " – " + timeLabel(close);
  }
  function pkNowMinutes() {
    var pk = new Date(Date.now() + 5 * 3600 * 1000);
    return pk.getUTCHours() * 60 + pk.getUTCMinutes();
  }
  function whenText(slot) {
    if (!slot) return "Date to be confirmed";
    return dayRel(slot.day) + " · " + timeLabel(slot.time);
  }

  /* ------------------------------------------------------------------ helpers */

  function cityName() { return cfg.CITY || "Sialkot"; }
  function formatRs(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) return "Rs 0";
    return "Rs " + v.toLocaleString("en-US");
  }
  function formatPhone(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.length === 11 && d.indexOf("03") === 0) return d.slice(0, 4) + " " + d.slice(4, 11);
    return String(phone || "");
  }
  function planById(id) {
    var plans = cfg.PLANS || [];
    for (var i = 0; i < plans.length; i++) if (plans[i].id === id) return plans[i];
    return null;
  }
  function paidPlans() {
    return (cfg.PLANS || []).filter(function (p) { return p && p.id !== "free" && Number(p.price) > 0; });
  }
  function planLimitOf(p) {
    var n = Number(p && p.matchLimit);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function planDiscountOf(p) {
    var n = Number(p && p.groundDiscountPct);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function planLabelOf(ctx) {
    if (ctx.isAdmin) return "Admin";
    if (ctx.isPro) return (ctx.plan && ctx.plan.name ? ctx.plan.name : "Paid") + " plan";
    return "Free demo";
  }
  function topGrounds() { return cfg.TOP_GROUNDS || []; }
  function groundOpenNow(g) {
    var mins = pkNowMinutes();
    var o = toMin(g.open), c = toMin(g.close);
    if (c <= o) return mins >= o || mins <= c;
    return mins >= o && mins <= c;
  }
  function indexBy(list) {
    var map = {};
    (list || []).forEach(function (row) { if (row && row.id) map[row.id] = row; });
    return map;
  }
  function detailFor(ctx, challengeId) {
    var list = (ctx.me && ctx.me.matchDetails) || [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].challenge_id === challengeId) return list[i];
    return null;
  }

  function acceptedMatches(ctx) {
    if (!ctx || !ctx.user) return [];
    var myId = ctx.user.id;
    var clubs = indexBy(ctx.board && ctx.board.clubs);
    var slots = indexBy(ctx.board && ctx.board.slots);
    var today = todayPK();
    var out = [];
    ((ctx.me && ctx.me.challenges) || []).forEach(function (c) {
      if (c.status !== "accepted") return;
      var rivalId = c.from_club === myId ? c.to_club : c.from_club;
      var rival = clubs[rivalId];
      if (!rival) return;
      out.push({ challenge: c, rival: rival, slot: slots[c.slot_id] || null });
    });
    out.sort(function (a, b) {
      var aPast = !a.slot || a.slot.day < today;
      var bPast = !b.slot || b.slot.day < today;
      if (aPast !== bPast) return aPast ? 1 : -1;
      var ad = a.slot ? a.slot.day + "T" + a.slot.time : "";
      var bd = b.slot ? b.slot.day + "T" + b.slot.time : "";
      return aPast ? (ad < bd ? 1 : ad > bd ? -1 : 0) : (ad < bd ? -1 : ad > bd ? 1 : 0);
    });
    return out;
  }

  function computeStandings(ctx) {
    var stats = {};
    ((ctx.board && ctx.board.clubs) || []).forEach(function (c) {
      if (c && c.kind !== "ground") stats[c.id] = { club: c, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, pts: 0 };
    });
    ((ctx.board && ctx.board.results) || []).forEach(function (r) {
      if (!r) return;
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

  function defaultSuggestions(ctx) {
    var out = [];
    var club = ctx && ctx.myClub;
    var acc = (ctx && ctx.user && ctx.board) ? acceptedMatches(ctx) : [];
    if (club && club.kind === "ground") {
      out.push("Show my open ground slots");
      out.push("Check my pending requests");
      out.push("How much is Starter and Pro?");
    } else if (club) {
      if (acc.length) out.push("Finalise my match ground");
      out.push("Find an open slot tonight");
      out.push("Show top Sialkot grounds");
    } else {
      out.push("Find an open slot tonight");
      out.push("Show top Sialkot grounds");
      out.push("How does Match AI work?");
    }
    out.push("Show the Sialkot leaderboard");
    out.push("How much is Starter and Pro?");
    var seen = {}, res = [];
    out.forEach(function (s) { if (s && !seen[s]) { seen[s] = 1; res.push(s); } });
    return res.slice(0, 4);
  }

  /* --------------------------------------------------------------- rendering */

  function scrollBottom() {
    if (!els.chat) return;
    els.chat.scrollTop = els.chat.scrollHeight;
  }

  function renderSuggestions(list) {
    if (!els.suggest) return;
    clear(els.suggest);
    (list || []).slice(0, 4).forEach(function (text) {
      var chip = el("button", { type: "button", class: "suggest-chip", text: text });
      chip.addEventListener("click", function () { send(text); });
      els.suggest.appendChild(chip);
    });
  }

  function addUser(text) {
    var bubble = el("div", { class: "msg-bubble" }, el("div", { class: "msg-text", text: text }));
    var msg = el("div", { class: "msg msg--user" }, [
      el("div", { class: "msg-avatar" }, icon("user")),
      bubble
    ]);
    els.chat.appendChild(msg);
    scrollBottom();
  }

  function renderItem(it) {
    var head = el("div", { class: "agent-item-head" }, el("div", { class: "agent-item-title", text: it.title }));
    if (it.pill) head.appendChild(it.pill);
    var box = el("div", { class: "agent-item" }, head);
    if (it.meta) box.appendChild(el("div", { class: "agent-item-meta", text: it.meta }));
    if (it.buttons && it.buttons.length) {
      var row = el("div", { class: "agent-item-actions" });
      it.buttons.forEach(function (b) {
        var tone = b.tone === "outline" ? "btn-outline" : b.tone === "lime" ? "btn-lime" : "btn-dark";
        var btn = el("button", { type: "button", class: "btn btn-sm " + tone });
        if (b.icon) btn.appendChild(icon(b.icon));
        btn.appendChild(el("span", { text: b.label }));
        btn.addEventListener("click", function () {
          if (busy) return;
          try { b.onClick(); } catch (e) { /* ignore */ }
        });
        row.appendChild(btn);
      });
      box.appendChild(row);
    }
    return box;
  }

  function addBot(reply) {
    var bubble = el("div", { class: "msg-bubble" }, el("div", { class: "msg-text", text: reply.text }));
    if (reply.items && reply.items.length) {
      var wrap = el("div", { class: "msg-items" });
      reply.items.forEach(function (it) { wrap.appendChild(renderItem(it)); });
      bubble.appendChild(wrap);
    }
    var msg = el("div", { class: "msg msg--bot" }, [
      el("div", { class: "msg-avatar" }, icon("spark")),
      bubble
    ]);
    els.chat.appendChild(msg);
    scrollBottom();
    history.push({ role: "assistant", text: reply.text });
    if (history.length > 16) history = history.slice(-16);
    renderSuggestions(reply.suggestions);
  }

  function showTyping() {
    var dots = el("span", { class: "typing-dots", "aria-label": "Match AI is typing" }, [el("span"), el("span"), el("span")]);
    var node = el("div", { class: "msg msg--bot" }, [
      el("div", { class: "msg-avatar" }, icon("spark")),
      el("div", { class: "msg-bubble" }, dots)
    ]);
    els.chat.appendChild(node);
    scrollBottom();
    return node;
  }

  function setSendState(disabled) {
    if (els.send) els.send.disabled = !!disabled;
    if (els.input) els.input.disabled = !!disabled;
  }

  /* ------------------------------------------------------------ send pipeline */

  function send(raw) {
    if (!mounted || !opts || busy) return;
    var text = String(raw === null || raw === undefined ? "" : raw).trim().slice(0, 300);
    if (!text) return;
    busy = true;
    setSendState(true);
    clear(els.suggest);
    addUser(text);
    history.push({ role: "user", text: text });
    if (history.length > 16) history = history.slice(-16);
    var typing = showTyping();
    var token = gen;
    var ctx = opts.getContext();
    respond(text, ctx, token).then(function (reply) {
      if (token !== gen) return;
      removeNode(typing);
      addBot(reply);
      busy = false;
      setSendState(false);
      if (els.input && document.activeElement !== els.input) {
        try { els.input.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }
    }).catch(function () {
      if (token !== gen) return;
      removeNode(typing);
      addBot({ text: "Something went wrong while reading the Sialkot board. Please try again in a moment.", suggestions: defaultSuggestions(ctx) });
      busy = false;
      setSendState(false);
    });
  }

  async function respond(text, ctx, token) {
    var url = String(cfg.AGENT_URL || "").trim();
    if (url && (/^https:\/\//i.test(url) || /^http:\/\/localhost(:\d+)?(\/|$)/i.test(url))) {
      try {
        var ext = await askExternal(url, text, ctx);
        if (ext && token === gen) return ext;
      } catch (e) { /* fall through to built-in assistant */ }
    }
    await wait(220 + Math.min(360, text.length * 6));
    try { return builtIn(text, ctx); }
    catch (e) {
      return {
        text: "I hit a snag reading the board just now. Try asking about open slots, top Sialkot grounds, ground finalisation, the leaderboard or your posters.",
        suggestions: defaultSuggestions(ctx)
      };
    }
  }

  function externalContext(ctx) {
    var clubs = indexBy(ctx.board.clubs);
    var today = todayPK();
    var slots = ctx.board.slots.filter(function (s) {
      var c = clubs[s.club_id];
      return c && !s.taken && s.day >= today;
    }).slice(0, 40).map(function (s) {
      var c = clubs[s.club_id];
      return { club: c.name, kind: c.kind, city: c.city, day: s.day, time: s.time, note: s.note || "" };
    });
    var fixtures = (ctx.board.fixtures || []).filter(function (f) { return f && f.day >= today; }).slice(0, 12).map(function (f) {
      return { home: f.team_a_name || f.home_name || "", away: f.team_b_name || f.away_name || "", day: f.day, time: f.time, venue: f.venue || "", finalised: !!f.finalised };
    });
    var mine = acceptedMatches(ctx).slice(0, 10).map(function (m) {
      return { rival: m.rival.name, day: m.slot ? m.slot.day : "", time: m.slot ? m.slot.time : "" };
    });
    var ch = (ctx.me && ctx.me.challenges) || [];
    var bk = (ctx.me && ctx.me.bookings) || [];
    var myId = ctx.user.id;
    return {
      today: today,
      city: cityName(),
      account: {
        kind: ctx.myClub ? ctx.myClub.kind : "",
        club: ctx.myClub ? ctx.myClub.name : "",
        city: ctx.myClub ? ctx.myClub.city : cityName(),
        plan: planLabelOf(ctx)
      },
      plans: paidPlans().map(function (p) {
        return { name: p.name, price: p.price, days: p.days, matchLimit: p.matchLimit, groundDiscountPct: p.groundDiscountPct, ai: !!p.ai };
      }),
      topGrounds: topGrounds().slice(0, 8).map(function (g) {
        return { name: g.name, area: g.area, open: g.open, close: g.close, price: g.price, surface: g.surface };
      }),
      openSlots: slots,
      liveFixtures: fixtures,
      myAcceptedMatches: mine,
      pending: {
        incomingChallenges: ch.filter(function (c) { return c.to_club === myId && c.status === "pending"; }).length,
        outgoingChallenges: ch.filter(function (c) { return c.from_club === myId && c.status === "pending"; }).length,
        incomingBookings: bk.filter(function (b) { return b.ground_id === myId && b.status === "pending"; }).length,
        outgoingBookings: bk.filter(function (b) { return b.club_id === myId && b.status === "pending"; }).length
      }
    };
  }

  async function askExternal(url, message, ctx) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, 12000);
    try {
      var res = await window.fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: message, history: history.slice(-8), context: externalContext(ctx) }),
        signal: ctl.signal
      });
      if (!res.ok) return null;
      var data = await res.json();
      if (data && typeof data.text === "string" && data.text.trim()) {
        return { text: data.text.trim().slice(0, 4000), items: [], suggestions: defaultSuggestions(ctx) };
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /* -------------------------------------------------- status pill (expanded) */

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

  /* ---------------------------------------------------------- text parsing */

  var WEEKDAYS = {
    sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
    sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6
  };
  var WEEKDAY_KEYS = Object.keys(WEEKDAYS).sort(function (a, b) { return b.length - a.length; });

  function parseDayFilter(text) {
    var lower = " " + String(text).toLowerCase() + " ";
    var today = todayPK();
    if (/\bweekend\b/.test(lower)) {
      var dow = parseDay(today).getUTCDay();
      if (dow === 0) return { days: [today], label: "this weekend (today)" };
      var untilSat = (6 - dow + 7) % 7;
      var sat = addDays(today, untilSat);
      var sun = addDays(today, untilSat + 1);
      return { days: [sat, sun], label: "this weekend (" + dayInfo(sat).short + " – " + dayInfo(sun).short + ")" };
    }
    if (/\btonight\b/.test(lower) || /\btoday\b/.test(lower)) return { days: [today], label: "today" };
    if (/\btomorrow\b/.test(lower)) return { days: [addDays(today, 1)], label: "tomorrow" };
    for (var i = 0; i < WEEKDAY_KEYS.length; i++) {
      var key = WEEKDAY_KEYS[i];
      if (new RegExp("\\b" + key + "\\b").test(lower)) {
        var cur = parseDay(today).getUTCDay();
        var delta = (WEEKDAYS[key] - cur + 7) % 7;
        var day = addDays(today, delta);
        var info = dayInfo(day);
        return { days: [day], label: delta === 0 ? "today (" + info.dowLong + ")" : "on " + info.dowLong + " " + info.num + " " + info.mon };
      }
    }
    return null;
  }

  function timeWindowAround(center) {
    var c = ((center % 1440) + 1440) % 1440;
    return {
      from: (c - 90 + 1440) % 1440,
      to: (c + 90) % 1440,
      label: "around " + timeLabel(pad2(Math.floor(c / 60)) + ":" + pad2(c % 60))
    };
  }

  function parseTimeFilter(text) {
    var lower = " " + String(text).toLowerCase() + " ";
    var m = /\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/.exec(lower);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) {
      var hours = Number(m[1]) % 12 + (m[3] === "pm" ? 12 : 0);
      return timeWindowAround(hours * 60 + (m[2] ? Number(m[2]) : 0));
    }
    var m24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(lower);
    if (m24) return timeWindowAround(Number(m24[1]) * 60 + Number(m24[2]));
    if (/\bmorning\b/.test(lower)) return { from: 300, to: 719, label: "in the morning" };
    if (/\bafternoon\b/.test(lower)) return { from: 720, to: 1019, label: "in the afternoon" };
    if (/\bevening\b/.test(lower)) return { from: 1020, to: 1259, label: "in the evening" };
    if (/\bnight\b/.test(lower)) return { from: 1200, to: 1439, label: "at night" };
    return null;
  }

  function inTimeWindow(mins, w) {
    if (w.from <= w.to) return mins >= w.from && mins <= w.to;
    return mins >= w.from || mins <= w.to;
  }

  function parseSides(text) {
    var m = /\b(\d{1,2})\s*-?\s*a\s*-?\s*side\b/i.exec(String(text));
    return m ? Number(m[1]) : null;
  }

  function parseSurface(text) {
    var lower = String(text).toLowerCase();
    if (/\bfloodlights?\b|\bunder lights\b|\blit\b/.test(lower)) return { key: "light", label: "under floodlights" };
    if (/\bindoor\b/.test(lower)) return { key: "indoor", label: "indoor" };
    if (/\bnatural grass\b|\bgrass\b/.test(lower)) return { key: "grass", label: "on grass" };
    return null;
  }

  function parseFilters(text) {
    return {
      city: /\bsialkot\b/i.test(String(text)) ? cityName() : "",
      dayF: parseDayFilter(text),
      timeF: parseTimeFilter(text),
      sides: parseSides(text),
      surface: parseSurface(text)
    };
  }

  function filterDesc(f) {
    var parts = [];
    if (f.city) parts.push("in " + f.city);
    if (f.dayF) parts.push(f.dayF.label);
    if (f.timeF) parts.push(f.timeF.label);
    if (f.sides !== null && f.sides !== undefined) parts.push(f.sides + "-a-side");
    if (f.surface) parts.push(f.surface.label);
    return parts.join(" · ");
  }

  function searchOpenSlots(ctx, kind, filters) {
    var clubs = indexBy(ctx.board.clubs);
    var myId = ctx.user.id;
    var today = todayPK();
    var nowMin = pkNowMinutes();
    var out = [];
    (ctx.board.slots || []).forEach(function (s) {
      var c = clubs[s.club_id];
      if (!c || c.kind !== kind) return;
      if (s.taken || s.club_id === myId) return;
      if (s.day < today) return;
      if (s.day === today && toMin(s.time) <= nowMin) return;
      if (filters.city && String(c.city || "").toLowerCase() !== filters.city.toLowerCase()) return;
      if (filters.dayF && filters.dayF.days.indexOf(s.day) === -1) return;
      if (filters.timeF && !inTimeWindow(toMin(s.time), filters.timeF)) return;
      if (filters.sides !== null && filters.sides !== undefined) {
        var rx = new RegExp("(^|[^0-9])" + filters.sides + "\\s*-?\\s*a\\s*-?\\s*side");
        if (!rx.test(String(s.note || "").toLowerCase())) return;
      }
      if (filters.surface && String(s.note || "").toLowerCase().indexOf(filters.surface.key) === -1) return;
      out.push({ slot: s, club: c });
    });
    out.sort(function (a, b) {
      var ad = a.slot.day + " " + a.slot.time;
      var bd = b.slot.day + " " + b.slot.time;
      return ad < bd ? -1 : ad > bd ? 1 : 0;
    });
    return out;
  }

  function findMyResult(ctx, accepted) {
    var byChallenge = {};
    (ctx.board.results || []).forEach(function (r) { if (r && r.challenge_id) byChallenge[r.challenge_id] = r; });
    var best = null;
    accepted.forEach(function (m) {
      var r = byChallenge[m.challenge.id];
      if (!r) return;
      if (!best) { best = { match: m, result: r }; return; }
      var rd = String(r.day || "");
      var bd = String(best.result.day || "");
      if (rd > bd || (rd === bd && String(r.created_at || "") > String(best.result.created_at || ""))) best = { match: m, result: r };
    });
    return best;
  }

  /* ------------------------------------------------------- plan helpers (chat) */

  function planItems(ctx) {
    return paidPlans().map(function (p) {
      var current = !!(ctx.isPro && ctx.me && ctx.me.sub && ctx.me.sub.plan === p.id);
      var label = current ? "Extend " + p.name : (ctx.isPro ? "Switch to " + p.name : "Get " + p.name);
      return {
        title: p.name + " · " + formatRs(p.price),
        meta: (p.days || 30) + " days · " + planLimitOf(p) + " matches/month · " + planDiscountOf(p) + "% off grounds · Match AI & posters",
        pill: current ? textPill("lime", "Current plan") : (p.featured ? textPill("lime", "Most popular") : textPill("muted", "Plan")),
        buttons: [{
          label: label, icon: "card", tone: p.featured ? "lime" : "dark",
          onClick: function () { opts.actions.openCheckout(p.id); }
        }]
      };
    });
  }

  function planGateReply(ctx, what) {
    var starter = planById("starter"), pro = planById("pro");
    var summary = "";
    if (starter) summary += "Starter is " + formatRs(starter.price) + " (" + planLimitOf(starter) + " matches a month, " + planDiscountOf(starter) + "% off grounds)";
    if (pro) summary += (summary ? " and " : "") + "Pro is " + formatRs(pro.price) + " (" + planLimitOf(pro) + " matches a month, " + planDiscountOf(pro) + "% off grounds)";
    return {
      text: what + " need Starter or Pro. " + summary + ". Both include Match AI and posters. Free is a demo preview only — no real matches can be held on it. Pick a plan and I'll open checkout for you.",
      items: planItems(ctx),
      suggestions: ["How does Match AI work?", "Show top Sialkot grounds", "Find an open slot tonight"]
    };
  }

  /* ------------------------------------------------------------ reply builders */

  function requestsReply(ctx) {
    var myId = ctx.user.id;
    var clubs = indexBy(ctx.board.clubs);
    var slots = indexBy(ctx.board.slots);
    var incoming = [], outgoing = [];
    ((ctx.me && ctx.me.challenges) || []).forEach(function (c) {
      if (c.status !== "pending") return;
      if (c.to_club === myId) incoming.push(c);
      else if (c.from_club === myId) outgoing.push(c);
    });
    var byNew = function (a, b) { return String(b.created_at || "").localeCompare(String(a.created_at || "")); };
    incoming.sort(byNew);
    outgoing.sort(byNew);
    var items = [];
    incoming.slice(0, 4).forEach(function (c) {
      var from = clubs[c.from_club];
      var s = slots[c.slot_id];
      items.push({
        title: (from ? from.name : "A club") + " challenged you",
        meta: whenText(s) + (c.message ? " · " + c.message : ""),
        pill: statusPill("pending"),
        buttons: [
          { label: "Accept", icon: "check", tone: "lime", onClick: function () { opts.actions.respondChallenge(c.id, "accepted"); } },
          { label: "Decline", icon: "x", tone: "outline", onClick: function () { opts.actions.respondChallenge(c.id, "declined"); } }
        ]
      });
    });
    outgoing.slice(0, 4).forEach(function (c) {
      var to = clubs[c.to_club];
      var s = slots[c.slot_id];
      items.push({
        title: "Waiting on " + (to ? to.name : "a club"),
        meta: whenText(s) + " · challenge sent" + (c.message ? " · " + c.message : ""),
        pill: statusPill("pending"),
        buttons: [
          { label: "Cancel challenge", icon: "x", tone: "outline", onClick: function () { opts.actions.cancelChallenge(c.id); } }
        ]
      });
    });
    if (!items.length) {
      var acc = ((ctx.me && ctx.me.challenges) || []).filter(function (c) { return c.status === "accepted"; }).length;
      return {
        text: "You have no pending challenges right now." + (acc ? " You do have " + acc + " agreed fixture" + (acc === 1 ? "" : "s") + " — ask me to “show my matches”." : " Find an open Sialkot slot and send a challenge to get a game going."),
        suggestions: defaultSuggestions(ctx)
      };
    }
    return {
      text: "Pending challenges: " + incoming.length + " incoming, " + outgoing.length + " sent and waiting. You can answer them right here:",
      items: items,
      suggestions: defaultSuggestions(ctx)
    };
  }

  function bookingsReply(ctx) {
    var myId = ctx.user.id;
    var clubs = indexBy(ctx.board.clubs);
    var slots = indexBy(ctx.board.slots);
    var myKind = ctx.myClub ? ctx.myClub.kind : "club";
    var incoming = [], outgoing = [];
    ((ctx.me && ctx.me.bookings) || []).forEach(function (b) {
      if (b.status !== "pending") return;
      if (b.ground_id === myId) incoming.push(b);
      else if (b.club_id === myId) outgoing.push(b);
    });
    var byNew = function (a, b) { return String(b.created_at || "").localeCompare(String(a.created_at || "")); };
    incoming.sort(byNew);
    outgoing.sort(byNew);
    var items = [];
    incoming.slice(0, 4).forEach(function (b) {
      var c = clubs[b.club_id];
      var s = slots[b.slot_id];
      items.push({
        title: (c ? c.name : "A club") + " wants to book your ground",
        meta: whenText(s) + (b.message ? " · " + b.message : ""),
        pill: statusPill("pending"),
        buttons: [
          { label: "Accept", icon: "check", tone: "lime", onClick: function () { opts.actions.respondBooking(b.id, "accepted"); } },
          { label: "Decline", icon: "x", tone: "outline", onClick: function () { opts.actions.respondBooking(b.id, "declined"); } }
        ]
      });
    });
    outgoing.slice(0, 4).forEach(function (b) {
      var g = clubs[b.ground_id];
      var s = slots[b.slot_id];
      items.push({
        title: "Request sent to " + (g ? g.name : "a ground"),
        meta: whenText(s) + " · waiting for the ground to confirm" + (b.message ? " · " + b.message : ""),
        pill: statusPill("pending"),
        buttons: [
          { label: "Cancel request", icon: "x", tone: "outline", onClick: function () { opts.actions.cancelBooking(b.id); } }
        ]
      });
    });
    if (!items.length) {
      return {
        text: myKind === "ground"
          ? "No pending booking requests on your ground right now. When a club requests an open hour, it shows up here and in your Inbox."
          : "You have no pending ground requests. Ask me to “show open grounds this weekend” to find a Sialkot pitch, or ask “show top Sialkot grounds” for Match AI's partner network.",
        suggestions: defaultSuggestions(ctx)
      };
    }
    return {
      text: "Pending ground requests: " + incoming.length + " incoming and " + outgoing.length + " waiting on a reply. You can act on them right here:",
      items: items,
      suggestions: defaultSuggestions(ctx)
    };
  }

  function slotsReply(ctx) {
    var myId = ctx.user.id;
    var today = todayPK();
    var isGround = ctx.myClub && ctx.myClub.kind === "ground";
    var mine = (ctx.board.slots || []).filter(function (s) { return s.club_id === myId; });
    if (!mine.length) {
      return {
        text: "You haven't posted any slots yet. Open My club to post your first open " + (isGround ? "hour" : "time") + " — it takes a few seconds.",
        suggestions: ["Open my club", "Show top Sialkot grounds", "Show the Sialkot leaderboard"]
      };
    }
    var openCount = mine.filter(function (s) { return !s.taken && s.day >= today; }).length;
    mine.sort(function (a, b) {
      var aState = a.taken ? 2 : a.day < today ? 1 : 0;
      var bState = b.taken ? 2 : b.day < today ? 1 : 0;
      if (aState !== bState) return aState - bState;
      var ad = a.day + " " + a.time, bd = b.day + " " + b.time;
      if (aState === 0) return ad < bd ? -1 : ad > bd ? 1 : 0;
      return ad < bd ? 1 : ad > bd ? -1 : 0;
    });
    var items = mine.slice(0, 5).map(function (s) {
      var state = s.taken ? "taken" : s.day < today ? "expired" : "open";
      return {
        title: dayRel(s.day) + " · " + timeLabel(s.time),
        meta: s.note || "No note added",
        pill: statusPill(state),
        buttons: state === "open" ? [{ label: "Manage slots", icon: "sliders", tone: "outline", onClick: function () { opts.actions.navigate("club"); } }] : []
      };
    });
    return {
      text: "You have " + mine.length + " posted slot" + (mine.length === 1 ? "" : "s") + " — " + openCount + " open and live on the Sialkot board right now." + (mine.length > 5 ? " Showing the first 5:" : ""),
      items: items,
      suggestions: ["Open my club", isGround ? "Check my pending requests" : "Find an open slot tonight", "How much is Starter and Pro?"]
    };
  }

  function profileReply(ctx) {
    var club = ctx.myClub;
    if (!club) {
      return {
        text: "You don't have a club or ground profile yet. Open My club to create one — it takes about a minute and you can start posting slots right away.",
        suggestions: ["Open my club", "How much is Starter and Pro?", "Find an open slot tonight"]
      };
    }
    var meta = (club.kind === "ground" ? "Ground / pitch" : "Football club") + " · " + (club.city || cityName());
    if (club.address) meta += " · " + club.address;
    if (club.kind === "ground" && club.price) meta += " · " + club.price;
    if (club.contact) meta += " · " + club.contact;
    var items = [{
      title: club.name,
      meta: meta + " · public profile",
      pill: textPill(ctx.isPro || ctx.isAdmin ? "lime" : "muted", planLabelOf(ctx)),
      buttons: [{ label: "Open My club", icon: "edit", tone: "lime", onClick: function () { opts.actions.navigate("club"); } }]
    }];
    return {
      text: "Here's your public profile. Your phone number stays private and is only shared with a club or ground after a match or booking is accepted.",
      items: items,
      suggestions: ["Show my posted slots", "How much is Starter and Pro?", "Show my matches"]
    };
  }

  function plansReply(ctx) {
    var status;
    if (ctx.isAdmin) {
      status = "You're signed in as the site admin — Starter and Pro features are unlocked for you.";
    } else if (ctx.isPro) {
      var sub = ctx.me && ctx.me.sub;
      var left = sub && sub.until ? Math.max(0, diffDays(sub.until, todayPK())) : 0;
      var name = (ctx.plan && ctx.plan.name) || (sub && planById(sub.plan) && planById(sub.plan).name) || "Paid";
      var lim = planLimitOf(ctx.plan);
      var disc = planDiscountOf(ctx.plan);
      status = "You're on " + name + (sub && sub.until ? " (" + left + " " + (left === 1 ? "day" : "days") + " left, active until " + dayInfo(sub.until).num + " " + dayInfo(sub.until).mon + " " + dayInfo(sub.until).year + ")" : "") +
        " — " + lim + " matches a month, " + disc + "% off Sialkot grounds, Match AI and posters are switched on.";
    } else {
      var st = planById("starter"), pr = planById("pro");
      status = "You're on the Free demo preview — you can browse Sialkot slots, top grounds and the leaderboard and try Match AI, but no real matches can be held on Free.";
      if (st) status += " Starter is " + formatRs(st.price) + ": " + planLimitOf(st) + " matches a month, " + planDiscountOf(st) + "% off grounds and Match AI.";
      if (pr) status += " Pro is " + formatRs(pr.price) + ": " + planLimitOf(pr) + " matches a month, " + planDiscountOf(pr) + "% off grounds and priority Match AI.";
    }
    return {
      text: status + "\n\nPayments go to " + ((cfg.PAY && cfg.PAY.method) || "JazzCash / Easypaisa / bank transfer") + " and switch on as soon as the site admin verifies your transaction ID.",
      items: planItems(ctx),
      suggestions: ["Finalise my match ground", "Show top Sialkot grounds", "Show the Sialkot leaderboard"]
    };
  }

  function workflowReply(ctx) {
    var club = ctx.myClub;
    var items = [];
    var acc = acceptedMatches(ctx);
    if (club && club.kind === "club" && acc.length) {
      items.push({
        title: "Start with " + (club.name || "your club") + " vs " + acc[0].rival.name,
        meta: acc[0].slot ? whenText(acc[0].slot) : "Accepted challenge",
        pill: textPill(ctx.isPro ? "lime" : "muted", ctx.isPro ? "Ready" : "Starter / Pro"),
        buttons: [{
          label: ctx.isPro ? "Finalise ground with Match AI" : "See Starter & Pro",
          icon: ctx.isPro ? "spark" : "card",
          tone: "lime",
          onClick: function () { if (ctx.isPro) opts.actions.openFinalise(acc[0].challenge.id); else opts.actions.navigate("plans"); }
        }]
      });
    } else {
      items.push({
        title: "Open Matches",
        meta: "Accepted challenges live here — tap “Finalise ground with Match AI” on any of them.",
        pill: textPill("muted", "Matchday"),
        buttons: [{ label: "Open Matches", icon: "trophy", tone: "lime", onClick: function () { opts.actions.navigate("matches"); } }]
      });
    }
    return {
      text: "Match AI runs your matchday in four steps in Sialkot:\n" +
        "1. Team details — both teams share logo, name, phone and location.\n" +
        "2. AI ground search — Match AI checks live ground slots and the top Sialkot grounds' free hours, picks the best one for the plan discount and tells both teams when the ground is finalised.\n" +
        "3. Squads & poster — Match AI asks both teams for player names, positions and photos, then designs the lineup poster.\n" +
        "4. Match day — after full time, send the score line and Match AI creates the after-match poster.\n" +
        "Starter (Rs 299) and Pro (Rs 499) include the whole flow; Free is a demo preview only.",
      items: items,
      suggestions: ["Show top Sialkot grounds", "Show the Sialkot leaderboard", "How much is Starter and Pro?"]
    };
  }

  function finaliseReply(ctx) {
    if (!ctx.isPro) {
      return planGateReply(ctx, "Ground finalisation with Match AI");
    }
    if (!ctx.myClub || ctx.myClub.kind !== "club") {
      return {
        text: "Ground finalisation is for club accounts. Ground accounts receive booking requests from clubs in the Inbox.",
        suggestions: defaultSuggestions(ctx)
      };
    }
    var acc = acceptedMatches(ctx);
    if (!acc.length) {
      return {
        text: "Ground finalisation starts from an accepted challenge. Find an open Sialkot slot, send a challenge and once it's accepted come back and say “finalise my match ground”.",
        suggestions: ["Find an open slot tonight", "Show top Sialkot grounds", "Show the Sialkot leaderboard"]
      };
    }
    var next = acc.filter(function (m) { return m.slot && m.slot.day >= todayPK(); })[0] || acc[0];
    try { opts.actions.openFinalise(next.challenge.id); } catch (e) { /* ignore */ }
    var md = detailFor(ctx, next.challenge.id);
    var state = "";
    if (md) {
      var total = ((md.squad_a || []).length) + ((md.squad_b || []).length);
      if (md.status === "squads_ready" || total > 0) state = " The ground is finalised — your squads and lineup poster are next.";
      else if (md.status === "ground_finalised") state = " Your ground is finalised — this picks up at the squads & poster step.";
      else if (md.team_a_name || md.team_b_name) state = " Team details are saved — continuing from the AI ground search.";
    }
    return {
      text: "Opening Match AI ground finalisation for you vs " + next.rival.name + (next.slot ? " (" + whenText(next.slot) + ")" : "") + "." + state +
        " Step 1 asks both teams for logo, name, phone and location; Match AI then checks live ground slots and the top Sialkot grounds' free hours and confirms the ground.",
      suggestions: ["How does Match AI work?", "Show top Sialkot grounds", "Show my matches"]
    };
  }

  function topGroundsReply(ctx) {
    var grounds = topGrounds();
    if (!grounds.length) {
      return {
        text: "No partner grounds are configured yet. Ask me to “show open grounds this weekend” to see live ground slots on the board.",
        suggestions: defaultSuggestions(ctx)
      };
    }
    var canFinalise = ctx.myClub && ctx.myClub.kind === "club";
    var nowOpen = grounds.filter(groundOpenNow).length;
    var items = [];
    if (canFinalise) {
      items.push({
        title: "Finalise your match ground with Match AI",
        meta: "Both teams' details → free Sialkot ground → squads & lineup poster → score → after-match poster",
        pill: textPill(ctx.isPro ? "lime" : "muted", ctx.isPro ? "Start" : "Starter / Pro"),
        buttons: [{
          label: ctx.isPro ? "Finalise ground" : "See Starter & Pro",
          icon: ctx.isPro ? "spark" : "card",
          tone: "lime",
          onClick: function () {
            if (!ctx.isPro) { opts.actions.navigate("plans"); return; }
            try { opts.actions.openFinaliseForNext(); } catch (e) { opts.actions.navigate("matches"); }
          }
        }]
      });
    }
    grounds.forEach(function (g) {
      var open = groundOpenNow(g);
      items.push({
        title: g.name + " · " + g.area,
        meta: timeRange(g.open, g.close) + " · " + g.surface + " · " + g.price + " · " + g.address,
        pill: open ? textPill("lime", "Open now") : textPill("muted", "Closed now")
      });
    });
    var live = searchOpenSlots(ctx, "ground", { city: "", dayF: null, timeF: null, sides: null, surface: null });
    var starter = planById("starter"), pro = planById("pro");
    var disc = "";
    if (starter) disc += " Starter teams get " + planDiscountOf(starter) + "% off";
    if (pro) disc += (disc ? " and" : "") + " Pro teams get " + planDiscountOf(pro) + "% off";
    return {
      text: "Matchfinder's top Sialkot grounds — " + nowOpen + " of " + grounds.length + " open right now. Match AI checks these partner grounds' free hours together with live ground slots when it finalises your match." +
        (live.length ? " There " + (live.length === 1 ? "is 1 live ground slot" : "are " + live.length + " live ground slots") + " posted on the board too." : "") +
        (disc ? disc + "." : ""),
      items: items,
      suggestions: canFinalise
        ? ["Finalise my match ground", "Show open grounds this weekend", "Show the Sialkot leaderboard"]
        : ["Show open grounds this weekend", "Show the Sialkot leaderboard", "How much is Starter and Pro?"]
    };
  }

  function leaderboardReply(ctx) {
    var rows = computeStandings(ctx).filter(function (r) { return r.played > 0; });
    var items = rows.slice(0, 8).map(function (r, i) {
      var rank = i + 1;
      return {
        title: "#" + rank + " · " + r.club.name,
        meta: r.played + " played · " + r.won + "W " + r.drawn + "D " + r.lost + "L · " + r.gf + "–" + r.ga + " goals",
        pill: textPill(rank <= 3 ? "lime" : "muted", r.pts + " pts")
      };
    });
    var actionItem = {
      title: "Sialkot Leaderboard & Top 8 Tournament",
      meta: "Win = 3 pts, draw = 1 pt. The top 8 teams after one month qualify for the knockout cup.",
      pill: textPill("lime", "Top 8 cup"),
      buttons: [{
        label: "Open leaderboard", icon: "trophy", tone: "lime",
        onClick: function () { opts.actions.navigate("leaderboard"); }
      }]
    };
    items.unshift(actionItem);
    var text = rows.length
      ? "Here's the Sialkot leaderboard — " + rows.length + " team" + (rows.length === 1 ? "" : "s") + " with results so far. After one month, the top 8 teams qualify for the knockout tournament."
      : "No match results are logged yet, so the leaderboard is empty. Every saved result updates team wins, draws, losses and points — and after one month the top 8 teams qualify for the knockout tournament.";
    return { text: text, items: items.slice(0, 9), suggestions: ["What's ongoing in Sialkot?", "Show top Sialkot grounds", "Show my matches"] };
  }

  function liveReply(ctx) {
    var today = todayPK();
    var fixtures = (ctx.board.fixtures || []).slice().filter(function (f) { return f && f.day; }).sort(function (a, b) {
      return (String(a.day) + "|" + String(a.time || "").slice(0, 5)).localeCompare(String(b.day) + "|" + String(b.time || "").slice(0, 5));
    }).filter(function (f) { return f.day >= today; });
    var items = fixtures.slice(0, 4).map(function (f) {
      var a = f.team_a_name || f.home_name || "Challenger";
      var b = f.team_b_name || f.away_name || "Host";
      return {
        title: a + " vs " + b,
        meta: dayRel(f.day) + " · " + timeLabel(f.time) + " · " + (f.venue || cityName()) + (f.address ? " · " + f.address : ""),
        pill: f.finalised ? statusPill("accepted") : statusPill("open")
      };
    });
    var rows = computeStandings(ctx).filter(function (r) { return r.won > 0; }).slice(0, 4);
    if (rows.length) {
      items.push({
        title: "Most wins: " + rows[0].club.name,
        meta: rows.map(function (r, i) { return "#" + (i + 1) + " " + r.club.name + " (" + r.won + ")"; }).join(" · "),
        pill: textPill("lime", "Team wins"),
        buttons: [{ label: "Home page", icon: "ball", tone: "outline", onClick: function () { opts.actions.navigate("find"); } }]
      });
    }
    var text = fixtures.length
      ? "Ongoing & upcoming matches in Sialkot — the same live strip shown on the home page for visitors. " + (rows.length ? "Top win record: " + rows[0].club.name + " with " + rows[0].won + " win" + (rows[0].won === 1 ? "" : "s") + "." : "Team wins will appear here as soon as results are logged.")
      : "No ongoing matches on the Sialkot board right now. When a challenge is accepted, the fixture shows up on the home page for everyone to see." + (rows.length ? " Top win record so far: " + rows[0].club.name + " with " + rows[0].won + " win" + (rows[0].won === 1 ? "" : "s") + "." : "");
    return {
      text: text,
      items: items.slice(0, 5),
      suggestions: ["Show the Sialkot leaderboard", "Find an open slot tonight", "Show top Sialkot grounds"]
    };
  }

  function forgotReply(ctx) {
    var support = cfg.SUPPORT_EMAIL || "the site admin";
    return {
      text: "No problem. To reset your password:\n" +
        "1. Open Log in and tap “Forgot password?” under the password field.\n" +
        "2. Enter the email you signed up with and send the reset link.\n" +
        "3. Open the link in your inbox and choose a new password (at least 8 characters).\n" +
        "4. Log in again with the new password.\n" +
        "If the email doesn't arrive in a few minutes, check spam or contact " + support + ".",
      items: [{
        title: ctx.user ? "You're already logged in" : "Reset your password",
        meta: ctx.user ? "You can still open Log in to reset the password for another account." : "Uses the secure email link from matchfinder.",
        pill: textPill("muted", "Account help"),
        buttons: [{
          label: ctx.user ? "Open Log in" : "Open Log in & reset",
          icon: "lock", tone: "lime",
          onClick: function () { if (typeof opts.actions.openAuth === "function") opts.actions.openAuth("log"); }
        }]
      }],
      suggestions: defaultSuggestions(ctx)
    };
  }

  function postersReply(ctx, wantsResult) {
    if (!ctx.isPro) {
      return planGateReply(ctx, wantsResult ? "After-match posters" : "Lineup posters");
    }
    var accepted = acceptedMatches(ctx);
    var myName = ctx.myClub ? ctx.myClub.name : "";
    if (wantsResult) {
      var foundRes = findMyResult(ctx, accepted);
      if (foundRes) {
        try { opts.actions.openPoster("result", { resultId: foundRes.result.id }); } catch (e) { /* ignore */ }
        return {
          text: "Opening the after-match poster for " + (myName ? myName + " vs " : "") + foundRes.match.rival.name + (foundRes.match.slot ? " (" + whenText(foundRes.match.slot) + ")" : "") + " — " + foundRes.result.from_goals + "–" + foundRes.result.to_goals + ". Tweak the scorers or MOTM, then download or share the PNG.",
          suggestions: defaultSuggestions(ctx)
        };
      }
      return {
        text: accepted.length
          ? "None of your agreed matches have a score yet. Log the result from Matches (or ask me to “log a result”) and Match AI will design the after-match poster with both logos, the score line and the venue."
          : "You don't have an agreed match with a result yet. Once a challenge is accepted and the score is logged, I can turn it into an after-match poster.",
        suggestions: defaultSuggestions(ctx)
      };
    }
    if (accepted.length) {
      var next = accepted.filter(function (m) { return m.slot && m.slot.day >= todayPK(); })[0] || accepted[0];
      var md = detailFor(ctx, next.challenge.id);
      var aN = (md && md.squad_a ? md.squad_a.length : 0), bN = (md && md.squad_b ? md.squad_b.length : 0);
      try { opts.actions.openPoster("lineup", { challengeId: next.challenge.id }); } catch (e) { /* ignore */ }
      var detail = (aN + bN) > 0
        ? " Both squads from Match AI finalisation are loaded — " + aN + " + " + bN + " players with positions and photos" + (md && md.ground_name ? ", ground " + md.ground_name : "") + "."
        : " Add your starting XI, positions and photos (or run “Finalise my match ground” first to collect both squads with Match AI).";
      return {
        text: "Opening the lineup poster studio for " + (myName ? myName + " vs " : "") + next.rival.name + (next.slot ? " (" + whenText(next.slot) + ")" : "") + "." + detail + " Download or share the PNG when it looks right.",
        suggestions: defaultSuggestions(ctx)
      };
    }
    return {
      text: "Posters unlock once a challenge is accepted. You don't have an agreed match yet — find an open slot, send a challenge, and once it's accepted ask me to “open my lineup poster”.",
      suggestions: defaultSuggestions(ctx)
    };
  }

  function resultLogReply(ctx) {
    if (!ctx.isPro) return planGateReply(ctx, "Saving results and after-match posters");
    var accepted = acceptedMatches(ctx);
    if (!accepted.length) {
      return {
        text: "No agreed fixtures to log yet. Once a challenge is accepted, you (or the other club) can add the score from Matches.",
        suggestions: defaultSuggestions(ctx)
      };
    }
    var byChallenge = {};
    (ctx.board.results || []).forEach(function (r) { if (r && r.challenge_id) byChallenge[r.challenge_id] = r; });
    var target = null;
    for (var i = accepted.length - 1; i >= 0; i--) {
      if (!byChallenge[accepted[i].challenge.id]) { target = accepted[i]; break; }
    }
    var editing = false;
    if (!target) { target = accepted[accepted.length - 1]; editing = true; }
    try { opts.actions.openResult(target.challenge.id); } catch (e) { /* ignore */ }
    return {
      text: (editing ? "Every agreed fixture already has a result, so I'm opening the latest one (" : "Opening the result form for ") + target.rival.name + " · " + whenText(target.slot) + (editing ? ") to edit." : ". Enter both scores, scorers and the man of the match — the after-match poster is created right after."),
      suggestions: defaultSuggestions(ctx)
    };
  }

  function slotsSearchReply(ctx, filters) {
    var myId = ctx.user.id;
    var myKind = ctx.myClub ? ctx.myClub.kind : "club";
    var found = searchOpenSlots(ctx, "club", filters);
    var desc = filterDesc(filters);
    var all = searchOpenSlots(ctx, "club", { city: "", dayF: null, timeF: null, sides: null, surface: null });
    if (!found.length) {
      var none = "I couldn't find an open club slot" + (desc ? " (" + desc + ")" : "") + ".";
      if (all.length && desc) none += " There " + (all.length === 1 ? "is 1 open slot" : "are " + all.length + " open slots") + " on the Sialkot board overall — try “show all open slots” or loosen the filters.";
      else if (!all.length) none += " No Sialkot clubs have posted open slots yet. Check back soon, or post your own availability from My club.";
      return { text: none, suggestions: desc ? ["Show all open slots", "Any open slots tonight?", "Show top Sialkot grounds"] : defaultSuggestions(ctx) };
    }
    var items = found.slice(0, 3).map(function (row) {
      var s = row.slot, c = row.club;
      var existing = null;
      ((ctx.me && ctx.me.challenges) || []).forEach(function (ch) { if (ch.from_club === myId && ch.slot_id === s.id) existing = ch; });
      var pill, buttons = [];
      if (existing) {
        pill = statusPill(existing.status === "accepted" ? "accepted" : existing.status === "declined" ? "declined" : "pending");
      } else {
        pill = statusPill("open");
        if (myKind === "club") {
          if (ctx.isPro) buttons.push({ label: "Send challenge", icon: "zap", tone: "lime", onClick: function () { opts.actions.openChallenge(s.id); } });
          else buttons.push({ label: "Unlock with Starter / Pro", icon: "lock", tone: "outline", onClick: function () { opts.actions.navigate("plans"); } });
        }
      }
      var meta = dayRel(s.day) + " · " + timeLabel(s.time) + " · " + cityName() + (s.note ? " · " + s.note : "");
      return { title: c.name, meta: meta, pill: pill, buttons: buttons };
    });
    var text = (found.length === 1 ? "I found 1 open slot" : "I found " + found.length + " open slots") + (desc ? " (" + desc + ")" : "") + (found.length > 3 ? " — here are the first 3:" : ":");
    if (myKind !== "club") text += " Ground accounts can browse the board but can't send challenges.";
    else if (!ctx.isPro) text += " Free is a demo preview — no real matches can be held. Starter (Rs 299) or Pro (Rs 499) unlocks challenges.";
    return {
      text: text,
      items: items,
      suggestions: found.length > 3 ? ["Show all open slots", "Any open slots tomorrow?", "Show top Sialkot grounds"] : defaultSuggestions(ctx)
    };
  }

  function groundsSearchReply(ctx, filters) {
    var found = searchOpenSlots(ctx, "ground", filters);
    var desc = filterDesc(filters);
    var all = searchOpenSlots(ctx, "ground", { city: "", dayF: null, timeF: null, sides: null, surface: null });
    if (!found.length) {
      var none = "I couldn't find an open ground slot" + (desc ? " (" + desc + ")" : "") + ".";
      if (all.length && desc) none += " There " + (all.length === 1 ? "is 1 ground slot" : "are " + all.length + " ground slots") + " open on the Sialkot board overall — try “show all open grounds” or loosen the filters.";
      else if (!all.length) none += " No Sialkot grounds have posted open hours yet — but Match AI can still check the top Sialkot grounds' free hours when it finalises your match.";
      return { text: none, suggestions: desc ? ["Show all open grounds", "Show top Sialkot grounds", "Find an open slot tonight"] : defaultSuggestions(ctx) };
    }
    var canBook = ctx.myClub && ctx.myClub.kind === "club";
    var items = found.slice(0, 3).map(function (row) {
      var s = row.slot, g = row.club;
      var buttons = [];
      if (canBook) {
        if (ctx.isPro) {
          buttons.push({ label: "Request booking", icon: "send", tone: "lime", onClick: function () { opts.actions.openBooking(s.id); } });
        } else {
          buttons.push({ label: "Unlock with Starter / Pro", icon: "lock", tone: "outline", onClick: function () { opts.actions.navigate("plans"); } });
        }
      }
      var meta = dayRel(s.day) + " · " + timeLabel(s.time) + " · " + (g.address || cityName()) + (s.note ? " · " + s.note : "");
      return { title: g.name + (g.price ? " · " + g.price : ""), meta: meta, pill: statusPill("open"), buttons: buttons };
    });
    var text = (found.length === 1 ? "I found 1 open ground slot" : "I found " + found.length + " open ground slots") + (desc ? " (" + desc + ")" : "") + (found.length > 3 ? " — here are the first 3:" : ":");
    if (canBook && !ctx.isPro) text += "\nGround requests are included with Starter (Rs 299) and Pro (Rs 499) — Free is a demo preview only.";
    if (ctx.myClub && ctx.myClub.kind === "ground") text += "\nGround accounts receive booking requests in the Inbox.";
    text += "\nAsk “show top Sialkot grounds” to see Match AI's partner ground network.";
    var sugg = found.length > 3 ? ["Show all open grounds", "Show top Sialkot grounds", "Find an open slot tonight"] : defaultSuggestions(ctx);
    return { text: text, items: items, suggestions: sugg };
  }

  /* ------------------------------------------------------------ main router */

  function builtIn(message, ctx) {
    var raw = String(message || "").trim();
    var lower = raw.toLowerCase();
    var myId = ctx.user.id;
    var club = ctx.myClub;
    var myKind = club ? club.kind : "club";
    var suggestions = defaultSuggestions(ctx);
    var acc = acceptedMatches(ctx);

    /* greetings & thanks */
    if (/^(hi+|hello+|hey+|yo|hiya|salam+|salaam+|assalam[ou\s]*alaikum|assalamualaikum|aoa|good (morning|afternoon|evening))[\s!,.?]*$/.test(lower)) {
      return {
        text: "Wa alaikum assalam" + (club ? ", " + club.name : "") + "! Tell me what you need — for example “find an open slot in Sialkot tonight”, “show top Sialkot grounds”, “finalise my match ground” or “show the leaderboard”.",
        suggestions: suggestions
      };
    }
    if (/^(thanks?|thank you|shukriya|jazakallah|great|awesome|perfect|nice|cool|ok|okay|alright|got it)[\s!,.?]*$/.test(lower)) {
      return { text: "Anytime. Good luck out there — I'm here whenever you need the next Sialkot fixture.", suggestions: suggestions };
    }

    /* password help */
    if (/\b(forgot(?:ten)?\s+password|reset\s+(?:my\s+|the\s+)?password|password\s+reset|change\s+(?:my\s+)?password|recover\s+(?:my\s+)?account|(?:can'?t|cannot|unable to)\s+(?:log\s?in|sign\s?in)|locked out)\b/.test(lower)) {
      return forgotReply(ctx);
    }

    /* how Match AI works + help */
    if (/^(help|commands|features|menu|what can you do|what do you do)[\s!?.]*$/.test(lower) ||
      /\b(what can you do|what do you do|commands|features|how (?:do|does|can|will) (?:you|this|it|match ?ai|ai|the [a-z-]+) work|how (?:do|does|can|will) [a-z ]+ work|what is match ?ai|about match ?ai|step by step|workflow|explain|guide me)\b/.test(lower)) {
      return workflowReply(ctx);
    }
    if (/\b(finali[sz]e|finali[sz]ation|finali[sz]ed|confirm (?:a |the |my )?ground|lock (?:in )?(?:a |the |my )?ground)\b/.test(lower)) {
      return finaliseReply(ctx);
    }

    /* leaderboard & top 8 tournament */
    if (/\b(leaderboard|leader board|standings|top[ -]?8|top eight|tournament|knockout|league table|points table|rankings?|rank|qualifiers?|monthly cup|the cup)\b/.test(lower)) {
      return leaderboardReply(ctx);
    }

    /* live / ongoing matches & team wins */
    if (/\b(ongoing|team wins|most wins|live (?:matches|games|fixtures|scores?|now|right now)|who(?:'s| is) playing|what(?:'s| is) on (?:today|tonight)|sialkot live)\b/.test(lower)) {
      return liveReply(ctx);
    }

    /* posters */
    if (/\b(poster|posters|line-?up|graphic|flyer|design)\b/.test(lower)) {
      return postersReply(ctx, /\b(result|score|full[\s-]?time|final|after-?match)\b/.test(lower));
    }

    /* contacts for agreed fixtures */
    if (/\b(contacts?|phones?|numbers?|whatsapp|whats app|call|rival|opponent|who am i playing|who are we playing)\b/.test(lower)) {
      if (!acc.length) {
        return {
          text: "No contact numbers are unlocked yet. Phone numbers only become visible to both sides after a challenge or ground request is accepted.",
          suggestions: suggestions
        };
      }
      var anyPhone = false;
      var itemsC = acc.slice(0, 5).map(function (m) {
        var phone = (ctx.contacts && ctx.contacts[m.rival.id]) || "";
        if (phone) anyPhone = true;
        var btns = [];
        if (phone) {
          var waText = "Assalam o Alaikum! This is " + (club ? club.name : "a club") + " from matchfinder about our match" + (m.slot ? " on " + dayRel(m.slot.day) + " at " + timeLabel(m.slot.time) : "") + ".";
          btns.push({ label: "WhatsApp", icon: "whatsapp", tone: "lime", onClick: function () { opts.actions.openWhatsApp(phone, waText); } });
        }
        btns.push({ label: "Open matches", icon: "trophy", tone: "outline", onClick: function () { opts.actions.navigate("matches"); } });
        return {
          title: m.rival.name + (phone ? " · " + formatPhone(phone) : ""),
          meta: whenText(m.slot) + (phone ? " · number unlocked" : " · no phone number shared yet"),
          pill: statusPill("accepted"),
          buttons: btns
        };
      });
      return {
        text: anyPhone
          ? "These are your agreed fixtures — contact numbers are unlocked for both sides:"
          : "These are your agreed fixtures. The other side hasn't shared a phone number yet, but you can still reach them from Matches:",
        items: itemsC,
        suggestions: suggestions
      };
    }

    /* my matches */
    if (/\b(my (matches|fixtures?|games?|schedule)|(show|list|view|see) (my |the )?(matches|fixtures|schedule)|accepted (matches|fixtures|challenges)|agreed (matches|fixtures)|upcoming (matches|fixtures|games)|when (do|am) i (play|playing)|next (match|game|fixture)|my next (match|game))\b/.test(lower)) {
      if (!acc.length) {
        return {
          text: myKind === "ground"
            ? "Ground accounts don't play fixtures — bookings arrive in your Inbox. Ask me to “check my pending requests” or “show my open ground slots”."
            : "No agreed fixtures yet. When another club accepts your challenge (or you accept theirs), the fixture and contact number show up here and under Matches.",
          suggestions: suggestions
        };
      }
      var byCh = {};
      (ctx.board.results || []).forEach(function (r) { if (r && r.challenge_id) byCh[r.challenge_id] = r; });
      var itemsM = acc.slice(0, 4).map(function (m) {
        var r = byCh[m.challenge.id];
        var md = detailFor(ctx, m.challenge.id);
        var btns = [];
        if (ctx.isPro) {
          if (!m.slot || m.slot.day >= todayPK() || !r) {
            btns.push({ label: md && (md.status === "ground_finalised" || md.status === "teams_ready") ? "Continue finalisation" : "Finalise ground", icon: "spark", tone: "lime", onClick: function () { opts.actions.openFinalise(m.challenge.id); } });
          }
          if (r) {
            btns.push({ label: "Result poster", icon: "trophy", tone: "lime", onClick: function () { opts.actions.openPoster("result", { resultId: r.id }); } });
            btns.push({ label: "Edit result", icon: "edit", tone: "outline", onClick: function () { opts.actions.openResult(m.challenge.id); } });
          } else {
            btns.push({ label: "Add result", icon: "whistle", tone: "outline", onClick: function () { opts.actions.openResult(m.challenge.id); } });
          }
        } else {
          btns.push({ label: "Unlock with Starter / Pro", icon: "lock", tone: "outline", onClick: function () { opts.actions.navigate("plans"); } });
        }
        var meta = whenText(m.slot) + (m.slot && m.slot.note ? " · " + m.slot.note : "");
        if (md && md.ground_name) meta += " · " + md.ground_name;
        if (r) meta += " · Final score " + r.from_goals + "–" + r.to_goals;
        return {
          title: (club ? club.name + " vs " : "vs ") + m.rival.name,
          meta: meta,
          pill: statusPill("accepted"),
          buttons: btns
        };
      });
      return {
        text: "You have " + acc.length + " agreed fixture" + (acc.length === 1 ? "" : "s") + ". Next up: " + acc[0].rival.name + ", " + whenText(acc[0].slot) + "." + (ctx.isPro ? " Use Match AI to finalise the ground, collect squads and build posters." : " Free cannot hold real matches — upgrade to Starter or Pro to finalise grounds and log results."),
        items: itemsM,
        suggestions: suggestions
      };
    }

    /* log or edit a result */
    if (/\b(add|log|record|enter|update|edit|save|post)\b[^.]*\b(result|score|scorers?|score ?line)\b|\b(full-?time|final score|match result|score line)\b/.test(lower)) {
      return resultLogReply(ctx);
    }

    /* ground booking / requests summaries */
    if (/\b(ground requests?|bookings?|booked( a| an)?( slot| ground| pitch)?|booking status)\b/.test(lower)) {
      return bookingsReply(ctx);
    }

    /* my profile */
    if (/\b(profile|my club|my ground)\b/.test(lower) && !/\b(slots?|hours|availability|bookings?|requests?|top|best)\b/.test(lower)) {
      return profileReply(ctx);
    }

    /* my posted slots */
    if (/\b(my (?:open )?(?:ground |posted )?slots?|my availability|posted slots?|my open hours|open hours|my hours)\b/.test(lower)) {
      return slotsReply(ctx);
    }

    /* show the full boards */
    if (/\b(show|see|open|view|browse) (me )?(all|the full|full) (open )?(slots?|board|discover)\b/.test(lower)) {
      try { opts.actions.navigate("find"); } catch (e) { /* ignore */ }
      return {
        text: "Opening the full Discover board with every open Sialkot slot. Use the date filter there to narrow it down.",
        suggestions: ["Find an open slot tonight", "Show top Sialkot grounds", "Show my matches"]
      };
    }
    if (/\b(show|see|open|view|browse) (me )?(all|the full|full) (open )?(grounds?|pitches?)\b/.test(lower)) {
      try { opts.actions.navigate("grounds"); } catch (e) { /* ignore */ }
      return {
        text: "Opening the full Sialkot Grounds board with every open pitch slot.",
        suggestions: ["Show top Sialkot grounds", "Any grounds open tomorrow?", "Check my pending requests"]
      };
    }

    /* top Sialkot grounds (partner network) */
    if (/\b(top|best|partner|premium|recommended|network)\b[^.]*\b(grounds?|pitches?|turfs?|venues?)\b|\bgrounds?\b[^.]*\b(top|best|network)\b|\bpartner grounds?\b/.test(lower)) {
      return topGroundsReply(ctx);
    }

    /* grounds search */
    if (/\b(grounds?|pitches?|venues?|turf)\b/.test(lower) || /\b(book|rent|reserve)\b[^.]*\b(slot|pitch|ground|venue)\b/.test(lower)) {
      return groundsSearchReply(ctx, parseFilters(raw));
    }

    /* pending requests / inbox */
    if (/\b(inbox|pending|requests?|replies|reply|responses?|awaiting|waiting|who challenged|sent|incoming|outgoing)\b/.test(lower)) {
      if (myKind === "ground") return bookingsReply(ctx);
      return requestsReply(ctx);
    }

    /* plans & billing */
    if (/\b(plans?|pricing|prices?|cost|how much|upgrade|starter|pro|subscription|billing|payments?|pay|limits?|membership|renew|extend|discount|demo|free plan|membership fee|fees?)\b/.test(lower)) {
      return plansReply(ctx);
    }

    /* open slot search (clubs) */
    var filters = parseFilters(raw);
    var hasSearchWords = /\b(find|search|looking|look|need|want|show|browse|list|open|available|availability|slots?|games?|match|matches|play|playing|team|teams|challenge|tonight|tomorrow|weekend|morning|afternoon|evening|night|side|a-side|football|fixtures?)\b/.test(lower);
    var hasFilters = !!(filters.city || filters.dayF || filters.timeF || filters.sides !== null || filters.surface);
    if (hasSearchWords || hasFilters) {
      return slotsSearchReply(ctx, filters);
    }

    return {
      text: "I'm not sure I caught that one. I can find Sialkot slots, list the top Sialkot grounds, explain Match AI ground finalisation, check your requests, build posters, show the leaderboard or help you reset your password — try one of these:",
      suggestions: suggestions
    };
  }

  /* ------------------------------------------------------------ lifecycle */

  function startConversation() {
    clear(els.chat);
    history = [];
    busy = false;
    setSendState(false);
    var ctx = opts.getContext();
    var club = ctx.myClub;
    var hello = "Assalam o Alaikum" + (club ? ", " + club.name : "") + "! I'm Match AI, your Sialkot match secretary.";
    var text = hello + "\n\nI read the live board — open slots, top Sialkot grounds, accepted matches, results and the leaderboard — and help you finalise grounds, collect squads, design lineup & after-match posters and log scores. What are we sorting out?";
    addBot({ text: text, suggestions: defaultSuggestions(ctx) });
  }

  function reset() {
    if (!mounted) return;
    gen++;
    startConversation();
    if (els.input) els.input.value = "";
  }

  function init(options) {
    opts = options;
    if (mounted) return;
    mounted = true;
    els.chat = document.getElementById("agentChat");
    els.suggest = document.getElementById("agentSuggest");
    els.form = document.getElementById("agentForm");
    els.input = document.getElementById("agentInput");
    els.send = document.getElementById("agentSendBtn");
    els.clearBtn = document.getElementById("agentClearBtn");
    if (!els.chat || !els.form || !els.input) { mounted = false; return; }
    els.form.addEventListener("submit", function (e) {
      e.preventDefault();
      var value = els.input.value;
      if (!String(value).trim()) return;
      els.input.value = "";
      send(value);
    });
    if (els.clearBtn) els.clearBtn.addEventListener("click", function () { reset(); });
    startConversation();
  }

  return {
    init: init,
    reset: reset,
    send: send
  };
})();
