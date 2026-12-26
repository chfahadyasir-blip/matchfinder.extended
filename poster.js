/*
 * matchfinder® — poster studio
 * ---------------------------------------------------------------------------
 * Draws two share-ready 1080×1350 posters on a single <canvas>:
 *   • Lineup poster  — Match AI squads for both teams, logos, ground, kick-off
 *   • Result poster  — final score, scorers, man of the match, ground
 * Download PNG, copy caption, native share (where supported) and WhatsApp.
 * Squad names are remembered per club in localStorage. No libraries.
 */
window.MF_POSTER = (function () {
  "use strict";

  var INK = "#0C0E0C", PAPER = "#F3F3EE", LIME = "#C8F53F", MUTED = "#5E6459", WHITE = "#FBFBF7";
  var SQUAD_KEY = "mf_squad_v1";

  var FORMATIONS = {
    "4-3-3": [
      ["GK", 0.5, 0.03],
      ["RB", 0.13, 0.24], ["CB", 0.38, 0.26], ["CB", 0.62, 0.26], ["LB", 0.87, 0.24],
      ["CM", 0.26, 0.54], ["CM", 0.5, 0.49], ["CM", 0.74, 0.54],
      ["RW", 0.16, 0.83], ["ST", 0.5, 0.86], ["LW", 0.84, 0.83]
    ],
    "4-4-2": [
      ["GK", 0.5, 0.03],
      ["RB", 0.13, 0.24], ["CB", 0.38, 0.26], ["CB", 0.62, 0.26], ["LB", 0.87, 0.24],
      ["RM", 0.12, 0.54], ["CM", 0.38, 0.5], ["CM", 0.62, 0.5], ["LM", 0.88, 0.54],
      ["ST", 0.37, 0.84], ["ST", 0.63, 0.84]
    ],
    "4-2-3-1": [
      ["GK", 0.5, 0.03],
      ["RB", 0.13, 0.22], ["CB", 0.38, 0.24], ["CB", 0.62, 0.24], ["LB", 0.87, 0.22],
      ["CDM", 0.36, 0.43], ["CDM", 0.64, 0.43],
      ["RW", 0.17, 0.65], ["CAM", 0.5, 0.63], ["LW", 0.83, 0.65],
      ["ST", 0.5, 0.86]
    ],
    "3-5-2": [
      ["GK", 0.5, 0.03],
      ["CB", 0.24, 0.25], ["CB", 0.5, 0.23], ["CB", 0.76, 0.25],
      ["RWB", 0.09, 0.52], ["CM", 0.3, 0.52], ["CM", 0.5, 0.48], ["CM", 0.7, 0.52], ["LWB", 0.91, 0.52],
      ["ST", 0.37, 0.84], ["ST", 0.63, 0.84]
    ],
    "3-4-3": [
      ["GK", 0.5, 0.03],
      ["CB", 0.24, 0.24], ["CB", 0.5, 0.22], ["CB", 0.76, 0.24],
      ["RM", 0.11, 0.53], ["CM", 0.38, 0.5], ["CM", 0.62, 0.5], ["LM", 0.89, 0.53],
      ["RW", 0.17, 0.84], ["ST", 0.5, 0.87], ["LW", 0.83, 0.84]
    ],
    "5-3-2": [
      ["GK", 0.5, 0.03],
      ["RWB", 0.07, 0.3], ["CB", 0.28, 0.25], ["CB", 0.5, 0.23], ["CB", 0.72, 0.25], ["LWB", 0.93, 0.3],
      ["CM", 0.27, 0.55], ["CM", 0.5, 0.5], ["CM", 0.73, 0.55],
      ["ST", 0.37, 0.85], ["ST", 0.63, 0.85]
    ]
  };
  var FORMATION_IDS = ["4-3-3", "4-4-2", "4-2-3-1", "3-5-2", "3-4-3", "5-3-2"];

  var els = {};
  var opts = {};
  var ready = false;
  var toast = function () {};
  var rafPending = false;
  var state = {
    type: "lineup",
    payload: null,
    formation: "4-3-3",
    players: [],
    scorers: "",
    motm: "",
    tag: "",
    caption: ""
  };
  var imgCache = {};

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
        else if (v === true) node.setAttribute(k, "");
        else node.setAttribute(k, String(v));
      });
    }
    append(node, children);
    return node;
  }

  function clearNode(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }

  function field(labelText, control, extraClass) {
    return el("label", { class: "form-field" + (extraClass ? " " + extraClass : "") }, [
      el("span", { class: "label", text: labelText }),
      control
    ]);
  }

  /* ---------------------------------------------------------------- date utils */

  var DOWS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var DOW_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MON_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  function parseDay(day) {
    var p = String(day || "2026-01-01").split("-");
    return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
  }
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
  function timeLabel(time) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(time || ""));
    if (!m) return "";
    var h = Number(m[1]);
    var suffix = h >= 12 ? "PM" : "AM";
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ":" + m[2] + " " + suffix;
  }

  /* ----------------------------------------------------------------- storage */

  function loadSquad(clubId) {
    try {
      var raw = window.localStorage.getItem(SQUAD_KEY);
      if (!raw) return [];
      var data = JSON.parse(raw);
      var arr = data && data[clubId];
      return Array.isArray(arr) ? arr.slice(0, 11).map(function (x) { return typeof x === "string" ? x : ""; }) : [];
    } catch (e) { return []; }
  }

  function saveSquad(clubId, names) {
    try {
      var raw = window.localStorage.getItem(SQUAD_KEY);
      var data = raw ? JSON.parse(raw) : {};
      if (!data || typeof data !== "object") data = {};
      data[clubId] = names.slice(0, 11);
      window.localStorage.setItem(SQUAD_KEY, JSON.stringify(data));
    } catch (e) { /* storage unavailable — posters still work */ }
  }

  function defaultSquad(clubId) {
    var saved = loadSquad(clubId);
    var out = [];
    for (var i = 0; i < 11; i++) out.push(saved[i] || "");
    return out;
  }

  /* ------------------------------------------------------------------ canvas */

  function font(weight, size) { return weight + " " + size + "px 'Inter Tight', 'Inter', system-ui, 'Segoe UI', Roboto, sans-serif"; }
  function mono(weight, size) { return weight + " " + size + "px 'JetBrains Mono', ui-monospace, Consolas, monospace"; }

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    var words = String(text === null || text === undefined ? "" : text).replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    if (!words.length) return [];
    var lines = [], cur = "";
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      var test = cur ? cur + " " + w : w;
      if (ctx.measureText(test).width <= maxWidth) { cur = test; continue; }
      if (cur) { lines.push(cur); cur = ""; }
      if (ctx.measureText(w).width <= maxWidth) { cur = w; continue; }
      var chunk = "";
      for (var c = 0; c < w.length; c++) {
        if (ctx.measureText(chunk + w[c]).width <= maxWidth) chunk += w[c];
        else { if (chunk) lines.push(chunk); chunk = w[c]; }
      }
      cur = chunk;
    }
    if (cur) lines.push(cur);
    if (maxLines && lines.length > maxLines) {
      var kept = lines.slice(0, maxLines);
      var last = kept[maxLines - 1];
      while (last.length > 1 && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -1);
      kept[maxLines - 1] = last.replace(/[\s,.;:-]+$/, "") + "…";
      return kept;
    }
    return lines;
  }

  function fitBlock(ctx, text, o) {
    var fam = o.mono ? mono : font;
    var lh = o.lineHeight || 1.1;
    var step = o.step || 2;
    var maxH = o.maxHeight || 1e9;
    for (var size = o.maxSize; size >= o.minSize; size -= step) {
      ctx.font = fam(o.weight || 800, size);
      var full = wrapLines(ctx, text, o.maxWidth, 0);
      if (full.length <= o.maxLines && full.length * size * lh <= maxH) {
        return { size: size, lines: full, lineHeight: size * lh };
      }
    }
    ctx.font = fam(o.weight || 800, o.minSize);
    return { size: o.minSize, lines: wrapLines(ctx, text, o.maxWidth, o.maxLines), lineHeight: o.minSize * lh };
  }

  function truncateLine(ctx, text, maxWidth) {
    var s = String(text === null || text === undefined ? "" : text).replace(/\s+/g, " ").trim();
    if (!s) return "";
    if (ctx.measureText(s).width <= maxWidth) return s;
    while (s.length > 1 && ctx.measureText(s + "…").width > maxWidth) s = s.slice(0, -1);
    return s.replace(/[\s,.;:·–-]+$/, "") + "…";
  }

  function fitOneLine(ctx, text, o) {
    var fam = o.mono ? mono : font;
    var weight = o.weight || 800;
    for (var size = o.maxSize; size >= o.minSize; size -= 1) {
      ctx.font = fam(weight, size);
      if (ctx.measureText(String(text || "")).width <= o.maxWidth) return { size: size, text: String(text || "") };
    }
    ctx.font = fam(weight, o.minSize);
    return { size: o.minSize, text: truncateLine(ctx, text, o.maxWidth) };
  }

  function pill(ctx, label, rightX, y, h, opts) {
    var o = opts || {};
    ctx.font = o.font || mono(700, o.size || 21);
    var padX = o.padX || 22;
    var textW = ctx.measureText(label).width;
    var w = textW + padX * 2;
    var x = o.align === "left" ? rightX : rightX - w;
    roundRect(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = o.bg || INK; ctx.fill();
    ctx.fillStyle = o.fg || LIME;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, x + w / 2, y + h / 2 + 1);
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    return { x: x, w: w };
  }

  function pillCentered(ctx, label, cx, y, h, o) {
    o = o || {};
    ctx.font = o.font || mono(700, o.size || 20);
    var w = ctx.measureText(label).width + (o.padX || 20) * 2;
    roundRect(ctx, cx - w / 2, y, w, h, h / 2);
    ctx.fillStyle = o.bg || LIME; ctx.fill();
    ctx.fillStyle = o.fg || INK;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, cx, y + h / 2 + 1);
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    return w;
  }

  /* ------------------------------------------------------------- image helpers */

  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  function getImg(src) {
    var key = String(src || "");
    if (!key) return null;
    var entry = imgCache[key];
    if (entry) return entry.img || null;
    entry = { img: null, loading: true };
    imgCache[key] = entry;
    try {
      var im = new Image();
      im.onload = function () {
        entry.img = im;
        entry.loading = false;
        scheduleDraw();
      };
      im.onerror = function () { entry.loading = false; };
      im.src = key;
    } catch (e) { entry.loading = false; }
    return null;
  }

  function drawCover(ctx, img, x, y, w, h) {
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return false;
    var scale = Math.max(w / iw, h / ih);
    var sw = w / scale, sh = h / scale;
    var sx = (iw - sw) / 2, sy = (ih - sh) / 2;
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    return true;
  }

  function drawAvatar(ctx, photo, name, cx, cy, r, o) {
    o = o || {};
    var img = getImg(photo);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath();
    if (img) {
      ctx.save();
      ctx.clip();
      drawCover(ctx, img, cx - r, cy - r, r * 2, r * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = o.bg || LIME; ctx.fill();
      ctx.fillStyle = o.fg || INK;
      ctx.font = font(800, Math.max(10, Math.round(r * 0.92)));
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(initials(name), cx, cy + 1);
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    }
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = o.ring || "rgba(12, 14, 12, 0.16)";
    ctx.lineWidth = o.ringWidth || 2;
    ctx.stroke();
    ctx.restore();
  }

  function drawBadge(ctx, logo, name, cx, cy, r, o) {
    drawAvatar(ctx, logo, name, cx, cy, r, o || {});
  }

  function normSquad(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (p) {
      if (typeof p === "string") return { name: p, position: "", photo: "" };
      return {
        name: String((p && p.name) || "").trim(),
        position: String((p && p.position) || "").trim(),
        photo: p && p.photo ? String(p.photo) : ""
      };
    }).filter(function (p) { return p.name || p.photo; });
  }

  /* -------------------------------------------------------------------- form */

  function playerInputs() {
    var list = els.form ? els.form.querySelectorAll(".poster-player-field input") : [];
    return Array.prototype.slice.call(list);
  }

  function formationCoords() {
    return FORMATIONS[state.formation] || FORMATIONS["4-3-3"];
  }

  function syncPlayerLabels() {
    var coords = formationCoords();
    var fields = els.form ? els.form.querySelectorAll(".poster-player-field") : [];
    Array.prototype.forEach.call(fields, function (f, i) {
      var label = f.querySelector(".poster-player-label");
      if (label && coords[i]) label.textContent = (i + 1) + " · " + coords[i][0];
      var input = f.querySelector("input");
      if (input) input.setAttribute("aria-label", "Player " + (i + 1) + " (" + (coords[i] ? coords[i][0] : "player") + ")");
    });
  }

  function renderDualLineupForm(p) {
    var form = els.form;
    form.dataset.type = "lineup-dual";
    var a = p.teamA || {};
    var b = p.teamB || {};
    var squadA = normSquad(p.squadA);
    var squadB = normSquad(p.squadB);

    form.appendChild(el("div", { class: "poster-section-title", text: "Fixture" }));
    var bits = [];
    if (p.day) bits.push(dayInfo(p.day).short);
    if (p.time) bits.push(timeLabel(p.time));
    if (p.ground) bits.push(p.ground);
    bits.push(p.city || "Sialkot");
    form.appendChild(el("p", {
      class: "poster-hint",
      text: (a.name || "Team A") + " vs " + (b.name || "Team B") + " · " + bits.filter(Boolean).join(" · ")
    }));

    form.appendChild(el("div", { class: "poster-section-title", text: "Squads" }));
    [[a, squadA], [b, squadB]].forEach(function (pair) {
      var team = pair[0], squad = pair[1];
      var block = el("div", { class: "poster-squad" });
      block.appendChild(el("p", { class: "poster-squad-name" }, [
        el("span", { text: team.name || "Team" }),
        el("span", { class: "poster-squad-count", text: squad.length + (squad.length === 1 ? " player" : " players") })
      ]));
      if (!squad.length) {
        block.appendChild(el("p", { class: "poster-hint", text: "No squad yet — add players from Matches → Update squads." }));
      } else {
        var list = el("ul", { class: "poster-squad-list" });
        squad.forEach(function (pl) {
          list.appendChild(el("li", null, [
            el("span", { class: "poster-squad-pos", text: (pl.position || "—").toUpperCase() }),
            el("span", { class: "poster-squad-player", text: pl.name || "Player" })
          ]));
        });
        block.appendChild(list);
      }
      form.appendChild(block);
    });
    form.appendChild(el("p", { class: "poster-hint", text: "Squads were collected by Match AI. To change a player, open Matches → Update squads, save, then reopen this poster." }));
    form.appendChild(el("div", { class: "poster-section-title", text: "Live preview" }));
    form.appendChild(el("p", { class: "poster-hint", text: "Download a 1080×1350 PNG, copy the caption or send it straight to WhatsApp." }));
  }

  function renderLineupForm() {
    var p = state.payload || {};
    if (p.teamA && p.teamB) { renderDualLineupForm(p); return; }

    var my = p.myClub || {};
    var rival = p.rival || {};
    var slot = p.slot || {};
    var players = state.players || [];
    var form = els.form;
    form.dataset.type = "lineup";

    form.appendChild(el("div", { class: "poster-section-title", text: "Fixture" }));
    form.appendChild(el("p", {
      class: "poster-hint",
      text: (my.name || "My club") + " vs " + (rival.name || "Opponent") +
        (slot.day ? " · " + dayInfo(slot.day).short + (slot.time ? " · " + timeLabel(slot.time) : "") : "")
    }));

    form.appendChild(el("div", { class: "poster-section-title", text: "Shape" }));
    var sel = el("select", { id: "posterFormation", "aria-label": "Formation" });
    FORMATION_IDS.forEach(function (f) {
      var opt = el("option", { value: f, text: f + (f === "4-3-3" ? "  ·  attacking" : f === "4-4-2" ? "  ·  classic" : f === "4-2-3-1" ? "  ·  control" : "") });
      if (f === state.formation) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener("change", function () {
      state.formation = sel.value;
      syncPlayerLabels();
      scheduleDraw();
    });
    form.appendChild(field("Formation", sel));

    form.appendChild(el("div", { class: "poster-section-title", text: "Starting XI" }));
    var grid = el("div", { class: "poster-players" });
    formationCoords().forEach(function (pos, i) {
      var input = el("input", {
        type: "text", maxlength: "22", placeholder: "Player name", autocomplete: "off",
        value: players[i] || ""
      });
      input.addEventListener("input", function () {
        state.players[i] = input.value;
        if (state.payload && state.payload.myClub && state.payload.myClub.id) saveSquad(state.payload.myClub.id, state.players);
        scheduleDraw();
      });
      grid.appendChild(el("label", { class: "poster-player-field" }, [
        el("span", { class: "poster-player-label", text: (i + 1) + " · " + pos[0] }),
        input
      ]));
    });
    form.appendChild(grid);
    form.appendChild(el("p", { class: "poster-hint", text: "Names stay saved on this device for your next lineup. Leave a spot blank and the poster shows the position only." }));
    form.appendChild(el("div", { class: "poster-section-title", text: "Live preview" }));
    form.appendChild(el("p", { class: "poster-hint", text: "The poster updates as you type. Download a 1080×1350 PNG, copy the caption or share it straight to WhatsApp." }));
  }

  function renderResultForm() {
    var p = state.payload || {};
    var form = els.form;
    form.dataset.type = "result";

    form.appendChild(el("div", { class: "poster-section-title", text: "Full-time" }));
    form.appendChild(el("p", {
      class: "poster-hint",
      text: (p.left && p.left.name ? p.left.name : "Challenger") + " " + p.scoreA + "–" + p.scoreB + " " + (p.right && p.right.name ? p.right.name : "Host") +
        (p.ground ? " · " + p.ground : "") +
        (p.day ? " · " + dayInfo(p.day).short : "")
    }));

    form.appendChild(el("div", { class: "poster-section-title", text: "Poster details" }));
    var fields = el("div", { class: "poster-fields" });

    var scorers = el("textarea", { maxlength: "240", rows: "3", placeholder: "e.g. Ali 12', Hamza 40', Usman 77' — Sialkot United: Bilal 25', Saad 66'" });
    scorers.value = state.scorers || "";
    scorers.addEventListener("input", function () { state.scorers = scorers.value; scheduleDraw(); });
    fields.appendChild(field("Goals & scorers", scorers, "form-field--full"));

    var motm = el("input", { type: "text", maxlength: "60", placeholder: "e.g. Hamza Khan", autocomplete: "off" });
    motm.value = state.motm || "";
    motm.addEventListener("input", function () { state.motm = motm.value; scheduleDraw(); });
    fields.appendChild(field("Man of the match", motm));

    var tag = el("input", { type: "text", maxlength: "32", placeholder: "e.g. Matchweek 4 · Sialkot", autocomplete: "off" });
    tag.value = state.tag || "";
    tag.addEventListener("input", function () { state.tag = tag.value; scheduleDraw(); });
    fields.appendChild(field("Match tag (optional)", tag));

    form.appendChild(fields);
    form.appendChild(el("p", { class: "poster-hint", text: "The score comes from the saved result — change it from Matches if needed. Match AI built this after-match poster from your finalised fixture." }));
  }

  function renderForm() {
    if (!els.form) return;
    clearNode(els.form);
    if (state.type === "result") renderResultForm();
    else renderLineupForm();
  }

  /* ------------------------------------------------------------- draw helpers */

  function polygon(ctx, cx, cy, r, sides, rot) {
    ctx.beginPath();
    for (var i = 0; i < sides; i++) {
      var a = (rot || 0) + i * Math.PI * 2 / sides;
      var x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function drawBallMark(ctx, x, y, size) {
    var r = size / 2;
    roundRect(ctx, x, y, size, size, size * 0.3);
    ctx.fillStyle = LIME; ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(2.2, size * 0.055); ctx.lineJoin = "round";
    var cx = x + r, cy = y + r, br = size * 0.29;
    ctx.beginPath(); ctx.arc(cx, cy, br, 0, Math.PI * 2); ctx.stroke();
    polygon(ctx, cx, cy, br * 0.43, 5, -Math.PI / 2);
    ctx.fillStyle = INK; ctx.fill();
    for (var i = 0; i < 5; i++) {
      var a = -Math.PI / 2 + i * Math.PI * 2 / 5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * br * 0.43, cy + Math.sin(a) * br * 0.43);
      ctx.lineTo(cx + Math.cos(a) * br * 0.96, cy + Math.sin(a) * br * 0.96);
      ctx.stroke();
    }
  }

  function drawStar(ctx, cx, cy, rOuter, rInner, fill) {
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + i * Math.PI / 5;
      var r = i % 2 === 0 ? rOuter : rInner;
      var x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
  }

  function drawPaper(ctx, W, H) {
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    // soft lime accent in the top-right corner
    var g = ctx.createRadialGradient(W - 40, -30, 20, W - 40, -30, 420);
    g.addColorStop(0, "rgba(200, 245, 63, 0.55)");
    g.addColorStop(1, "rgba(200, 245, 63, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, 520);
    // paper dots
    ctx.fillStyle = "rgba(12, 14, 12, 0.07)";
    for (var y = 24; y < H; y += 34) {
      for (var x = 26; x < W; x += 34) ctx.fillRect(x, y, 2, 2);
    }
    ctx.restore();
  }

  function drawHeader(ctx, W, tag) {
    drawBallMark(ctx, 64, 46, 48);
    ctx.fillStyle = INK;
    ctx.font = font(800, 38);
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    var word = "matchfinder";
    ctx.fillText(word, 126, 84);
    var ww = ctx.measureText(word).width;
    ctx.font = font(700, 19);
    ctx.fillText("®", 126 + ww + 3, 65);
    pill(ctx, tag, W - 64, 54, 42, { size: 21 });
  }

  function drawFooter(ctx, W, metaText) {
    ctx.strokeStyle = "rgba(12, 14, 12, 0.14)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(64, 1236); ctx.lineTo(W - 64, 1236); ctx.stroke();

    var meta = truncateLine(ctx, metaText, 700);
    ctx.fillStyle = MUTED;
    ctx.font = mono(700, 20);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.fillText(meta, 64, 1214);
    ctx.fillText("FIND · BOOK · PLAY", 64, 1283);
    ctx.textAlign = "right";
    ctx.fillText("matchfinder.pk", W - 64, 1214);
    ctx.fillStyle = INK;
    ctx.font = font(800, 27);
    ctx.fillText("matchfinder®", W - 64, 1283);
    ctx.textAlign = "left";
  }

  function drawPitch(ctx, x, y, w, h) {
    var r = 36;
    ctx.save();
    roundRect(ctx, x, y, w, h, r);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.clip();
    // soft mowing stripes
    for (var i = 0; i < 6; i++) {
      if (i % 2 === 0) continue;
      ctx.fillStyle = "rgba(255, 255, 255, 0.028)";
      ctx.fillRect(x + i * (w / 6), y, w / 6, h);
    }
    // soft lime floodlight in the top-left
    var g = ctx.createRadialGradient(x + 90, y + 40, 10, x + 90, y + 40, 420);
    g.addColorStop(0, "rgba(200, 245, 63, 0.16)");
    g.addColorStop(1, "rgba(200, 245, 63, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);

    var inset = 28;
    var ix = x + inset, iy = y + inset, iw = w - inset * 2, ih = h - inset * 2;
    var cx = ix + iw / 2, cy = iy + ih / 2;
    ctx.strokeStyle = "rgba(243, 243, 238, 0.22)";
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.strokeRect(ix, iy, iw, ih);
    ctx.beginPath(); ctx.moveTo(ix, cy); ctx.lineTo(ix + iw, cy); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, 78, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(243, 243, 238, 0.42)"; ctx.fill();
    // penalty boxes
    var boxW = 430, boxH = 118, sixW = 210, sixH = 46;
    ctx.strokeRect(cx - boxW / 2, iy, boxW, boxH);
    ctx.strokeRect(cx - sixW / 2, iy, sixW, sixH);
    ctx.strokeRect(cx - boxW / 2, iy + ih - boxH, boxW, boxH);
    ctx.strokeRect(cx - sixW / 2, iy + ih - sixH, sixW, sixH);
    ctx.beginPath(); ctx.arc(cx, iy + 92, 4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx, iy + ih - 92, 4, 0, Math.PI * 2); ctx.fill();
    // corner arcs
    var cr = 18;
    ctx.beginPath(); ctx.arc(ix, iy, cr, 0, Math.PI / 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(ix + iw, iy, cr, Math.PI / 2, Math.PI); ctx.stroke();
    ctx.beginPath(); ctx.arc(ix, iy + ih, cr, -Math.PI / 2, 0); ctx.stroke();
    ctx.beginPath(); ctx.arc(ix + iw, iy + ih, cr, Math.PI, Math.PI * 1.5); ctx.stroke();
    ctx.restore();
  }

  /* ------------------------------------------------------- legacy single XI */

  function drawLineup(ctx, W, H, p) {
    drawPaper(ctx, W, H);
    drawHeader(ctx, W, "LINEUP · " + state.formation);

    var my = p.myClub || {};
    var rival = p.rival || {};
    var slot = p.slot || {};
    var myName = String(my.name || "My club");
    var rivalName = String(rival.name || "Opponent");

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = MUTED;
    ctx.font = mono(700, 22);
    ctx.fillText("STARTING XI", 64, 164);

    var fit = fitOneLine(ctx, myName, { maxSize: 70, minSize: 42, maxWidth: 952, weight: 800 });
    ctx.font = font(800, fit.size);
    ctx.fillStyle = INK;
    ctx.fillText(fit.text, 64, 250);

    pill(ctx, "VS", 64, 274, 38, { align: "left", bg: INK, fg: LIME, size: 19, padX: 17 });
    var rfit = fitOneLine(ctx, rivalName, { maxSize: 34, minSize: 22, maxWidth: 800, weight: 700 });
    ctx.font = font(700, rfit.size);
    ctx.fillStyle = "#2E342B";
    ctx.fillText(rfit.text, 136, 303);

    var info = [];
    if (slot.day) {
      var di = dayInfo(slot.day);
      info.push(di.dowLong + " " + di.num + " " + di.mon);
    }
    if (slot.time) info.push(timeLabel(slot.time));
    if (my.city) info.push(my.city);
    ctx.font = font(600, 24);
    ctx.fillStyle = MUTED;
    var infoLine = truncateLine(ctx, info.join("  ·  "), 952);
    ctx.fillText(infoLine, 64, 347);

    var px = 64, py = 372, pw = 952, ph = 768;
    drawPitch(ctx, px, py, pw, ph);

    var coords = formationCoords();
    var players = state.players || [];
    ctx.textAlign = "center";
    coords.forEach(function (pos, i) {
      var tx = Math.max(0, Math.min(1, (pos[1] - 0.07) / 0.86));
      var ty = Math.max(0, Math.min(1, (pos[2] - 0.03) / 0.84));
      var cx = px + 110 + tx * (pw - 220);
      var cy = py + 106 + ty * (ph - 234);

      ctx.beginPath();
      ctx.arc(cx, cy, 34, 0, Math.PI * 2);
      ctx.fillStyle = LIME;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(12, 14, 12, 0.24)";
      ctx.stroke();

      ctx.fillStyle = INK;
      ctx.font = font(800, 24);
      ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), cx, cy + 1);

      var name = String(players[i] === null || players[i] === undefined ? "" : players[i]).trim();
      ctx.textBaseline = "alphabetic";
      if (name) {
        var nf = fitOneLine(ctx, name, { maxSize: 23, minSize: 14, maxWidth: 206, weight: 800 });
        ctx.font = font(800, nf.size);
        ctx.lineWidth = 5;
        ctx.strokeStyle = "rgba(12, 14, 12, 0.85)";
        ctx.lineJoin = "round";
        ctx.strokeText(nf.text, cx, cy + 62);
        ctx.fillStyle = PAPER;
        ctx.fillText(nf.text, cx, cy + 62);
      } else {
        ctx.font = mono(700, 17);
        ctx.fillStyle = "rgba(243, 243, 238, 0.58)";
        ctx.fillText(pos[0], cx, cy + 60);
      }
    });
    ctx.textAlign = "left";

    var footBits = [myName + " vs " + rivalName];
    if (slot.note) footBits.push(String(slot.note));
    if (my.city) footBits.push(String(my.city));
    drawFooter(ctx, W, footBits.join("  ·  "));
  }

  /* ---------------------------------------------------------- dual-team XI */

  function drawSquadColumn(ctx, team, squad, x, w, headY, rowsTop, rowH, maxRows) {
    var name = String(team.name || "Team");
    drawBadge(ctx, team.logo, name, x + 18, headY - 8, 18, { bg: LIME, fg: INK, ring: "rgba(12, 14, 12, 0.16)" });

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = INK;
    var nf = fitOneLine(ctx, name, { maxSize: 26, minSize: 17, maxWidth: w - 46, weight: 800 });
    ctx.font = font(800, nf.size);
    ctx.fillText(nf.text, x + 46, headY);

    var loc = String(team.location || "").trim();
    if (loc) {
      ctx.font = mono(700, 13);
      ctx.fillStyle = MUTED;
      ctx.fillText(truncateLine(ctx, loc.toUpperCase(), w - 46), x + 46, headY + 20);
    }

    var shown = Math.min(squad.length, 11);
    if (!squad.length) {
      ctx.font = font(500, 19);
      ctx.fillStyle = MUTED;
      ctx.fillText("Squad not added yet", x + 4, rowsTop + 32);
    }

    for (var i = 0; i < shown; i++) {
      var pl = squad[i];
      var rowY = rowsTop + i * rowH;
      var cy = rowY + rowH / 2;
      var r = Math.min(19, Math.max(11, rowH / 2 - 2));
      drawAvatar(ctx, pl.photo, pl.name || "Player", x + 20, cy, r, { bg: LIME, fg: INK, ring: "rgba(12, 14, 12, 0.14)" });

      var posLabel = String(pl.position || "").toUpperCase().slice(0, 5);
      var pillW = 0;
      if (posLabel) {
        ctx.font = mono(700, 12);
        pillW = Math.round(ctx.measureText(posLabel).width) + 18;
        roundRect(ctx, x + w - pillW, cy - 11, pillW, 22, 11);
        ctx.fillStyle = "rgba(12, 14, 12, 0.07)";
        ctx.fill();
        ctx.fillStyle = "#41473D";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(posLabel, x + w - pillW / 2, cy + 1);
        ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
      }

      var nameMax = Math.max(60, w - 54 - (pillW ? pillW + 14 : 0));
      var plName = fitOneLine(ctx, pl.name || "Player", { maxSize: 21, minSize: 13, maxWidth: nameMax, weight: 700 });
      ctx.font = font(700, plName.size);
      ctx.fillStyle = INK;
      ctx.fillText(plName.text, x + 48, cy + 7);

      if (i < shown - 1) {
        ctx.strokeStyle = "rgba(12, 14, 12, 0.08)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x + 48, rowY + rowH);
        ctx.lineTo(x + w, rowY + rowH);
        ctx.stroke();
      }
    }

    var subs = squad.slice(11);
    if (subs.length) {
      var subsY = rowsTop + rowH * maxRows + 24;
      ctx.font = mono(700, 13);
      ctx.fillStyle = MUTED;
      ctx.fillText("SUBS", x, subsY);
      var names = subs.map(function (s) { return s.name || "Player"; }).join(" · ");
      ctx.font = font(600, 16);
      ctx.fillStyle = "#2E342B";
      var lines = wrapLines(ctx, names, w - 4, 2);
      lines.forEach(function (line, li) {
        ctx.fillText(line, x, subsY + 22 + li * 20);
      });
    }
  }

  function drawDualLineup(ctx, W, H, p) {
    drawPaper(ctx, W, H);
    var city = String(p.city || "Sialkot");
    drawHeader(ctx, W, "LINEUP · " + city.toUpperCase());

    var a = p.teamA || {};
    var b = p.teamB || {};
    var aName = String(a.name || "Team A");
    var bName = String(b.name || "Team B");
    var squadA = normSquad(p.squadA);
    var squadB = normSquad(p.squadB);

    var px = 64, py = 146, pw = 952, ph = 344;
    ctx.save();
    roundRect(ctx, px, py, pw, ph, 34);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.clip();
    var g = ctx.createRadialGradient(px + pw - 30, py + 10, 10, px + pw - 30, py + 10, 460);
    g.addColorStop(0, "rgba(200, 245, 63, 0.22)");
    g.addColorStop(1, "rgba(200, 245, 63, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = "rgba(243, 243, 238, 0.08)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px + pw / 2, py + 26);
    ctx.lineTo(px + pw / 2, py + ph - 26);
    ctx.stroke();
    ctx.restore();

    drawBadge(ctx, a.logo, aName, 216, 250, 62, { bg: LIME, fg: INK, ring: "rgba(243, 243, 238, 0.28)" });
    drawBadge(ctx, b.logo, bName, 864, 250, 62, { bg: LIME, fg: INK, ring: "rgba(243, 243, 238, 0.28)" });
    pillCentered(ctx, "VS", 540, 228, 44, { bg: LIME, fg: INK, size: 19 });

    var nameOpts = { maxSize: 32, minSize: 18, maxWidth: 330, maxLines: 2, lineHeight: 1.12, weight: 800 };
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = PAPER;
    var af = fitBlock(ctx, aName, nameOpts);
    ctx.font = font(800, af.size);
    af.lines.forEach(function (line, i) { ctx.fillText(line, 216, 342 + i * af.lineHeight); });
    var bf = fitBlock(ctx, bName, nameOpts);
    ctx.font = font(800, bf.size);
    bf.lines.forEach(function (line, i) { ctx.fillText(line, 864, 342 + i * bf.lineHeight); });

    ctx.font = mono(700, 14);
    ctx.fillStyle = "rgba(200, 245, 63, 0.9)";
    ctx.fillText(truncateLine(ctx, String(a.location || city), 300), 216, 402);
    ctx.fillText(truncateLine(ctx, String(b.location || city), 300), 864, 402);

    ctx.strokeStyle = "rgba(243, 243, 238, 0.16)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px + 60, 420);
    ctx.lineTo(px + pw - 60, 420);
    ctx.stroke();

    var when = [];
    if (p.day) {
      var di = dayInfo(p.day);
      when.push(di.dowLong + " " + di.num + " " + di.mon);
    }
    if (p.time) when.push(timeLabel(p.time));
    ctx.font = mono(700, 19);
    ctx.fillStyle = LIME;
    ctx.fillText(truncateLine(ctx, when.join("  ·  ") || "Matchday to be confirmed", 840), px + pw / 2, 450);

    var venue = [];
    if (p.ground) venue.push(String(p.ground));
    if (p.address) venue.push(String(p.address));
    if (!venue.length) venue.push(city);
    ctx.font = font(600, 21);
    ctx.fillStyle = PAPER;
    ctx.fillText(truncateLine(ctx, venue.join("  ·  "), 840), px + pw / 2, 478);
    ctx.textAlign = "left";

    var colGap = 28;
    var colW = (pw - colGap) / 2;
    var colAX = px;
    var colBX = px + colW + colGap;
    var headY = 552;
    var rowsTop = 592;
    var maxRows = Math.max(1, Math.min(11, Math.max(squadA.length, squadB.length)));
    var rowH = Math.min(56, 536 / maxRows);

    drawSquadColumn(ctx, a, squadA, colAX, colW, headY, rowsTop, rowH, maxRows);
    drawSquadColumn(ctx, b, squadB, colBX, colW, headY, rowsTop, rowH, maxRows);

    var footBits = [aName + " vs " + bName];
    if (p.ground) footBits.push(String(p.ground));
    footBits.push(city);
    drawFooter(ctx, W, footBits.join("  ·  "));
  }

  /* ------------------------------------------------------------- result card */

  function drawResult(ctx, W, H, p) {
    drawPaper(ctx, W, H);
    drawHeader(ctx, W, "FULL-TIME");

    var city = String(p.city || "Sialkot");
    var leftName = String((p.left && p.left.name) || "Challenger");
    var rightName = String((p.right && p.right.name) || "Host");
    var scoreA = p.scoreA === null || p.scoreA === undefined ? "-" : String(p.scoreA);
    var scoreB = p.scoreB === null || p.scoreB === undefined ? "-" : String(p.scoreB);

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = MUTED;
    ctx.font = mono(700, 22);
    var tag = String(state.tag || "").trim() || "MATCH RESULT";
    ctx.fillText(truncateLine(ctx, tag, 952).toUpperCase(), 64, 164);

    // score panel
    var px = 64, py = 190, pw = 952, ph = 396;
    ctx.save();
    roundRect(ctx, px, py, pw, ph, 36);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.clip();
    var g = ctx.createRadialGradient(px + pw - 40, py + 10, 10, px + pw - 40, py + 10, 430);
    g.addColorStop(0, "rgba(200, 245, 63, 0.22)");
    g.addColorStop(1, "rgba(200, 245, 63, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(px, py, pw, ph);
    ctx.restore();

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.font = mono(700, 16);
    ctx.fillStyle = LIME;
    ctx.fillText("HOME", 272, 222);
    ctx.fillText("AWAY", 808, 222);

    drawBadge(ctx, p.left && p.left.logo, leftName, 272, 282, 56, { bg: LIME, fg: INK, ring: "rgba(243, 243, 238, 0.3)", ringWidth: 3 });
    drawBadge(ctx, p.right && p.right.logo, rightName, 808, 282, 56, { bg: LIME, fg: INK, ring: "rgba(243, 243, 238, 0.3)", ringWidth: 3 });

    var nameOpts = { maxSize: 31, minSize: 18, maxWidth: 336, maxLines: 2, lineHeight: 1.12, weight: 800 };
    var lf = fitBlock(ctx, leftName, nameOpts);
    ctx.font = font(800, lf.size);
    ctx.fillStyle = PAPER;
    lf.lines.forEach(function (line, i) { ctx.fillText(line, 272, 372 + i * lf.lineHeight); });
    var rf = fitBlock(ctx, rightName, nameOpts);
    ctx.font = font(800, rf.size);
    ctx.fillStyle = PAPER;
    rf.lines.forEach(function (line, i) { ctx.fillText(line, 808, 372 + i * rf.lineHeight); });

    // big scoreline
    ctx.textAlign = "left";
    ctx.font = font(800, 140);
    var wA = ctx.measureText(scoreA).width;
    var wB = ctx.measureText(scoreB).width;
    ctx.font = font(700, 90);
    var wDash = ctx.measureText("–").width;
    var gap = 30;
    var total = wA + gap + wDash + gap + wB;
    var startX = px + (pw - total) / 2;
    var baseY = 560;
    ctx.font = font(800, 140);
    ctx.fillStyle = LIME;
    ctx.fillText(scoreA, startX, baseY);
    ctx.fillStyle = "rgba(243, 243, 238, 0.42)";
    ctx.font = font(700, 90);
    ctx.fillText("–", startX + wA + gap, baseY - 26);
    ctx.font = font(800, 140);
    ctx.fillStyle = LIME;
    ctx.fillText(scoreB, startX + wA + gap + wDash + gap, baseY);
    ctx.textAlign = "left";

    // scorers card
    var sx = 64, sy = 606, sw = 952, sh = 324;
    roundRect(ctx, sx, sy, sw, sh, 28);
    ctx.fillStyle = WHITE; ctx.fill();
    ctx.strokeStyle = "rgba(12, 14, 12, 0.12)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = mono(700, 21);
    ctx.fillText("GOALS & SCORERS", sx + 36, sy + 50);
    var scorers = String(state.scorers || "").trim();
    if (scorers) {
      var sf = fitBlock(ctx, scorers, { maxSize: 32, minSize: 20, maxWidth: sw - 72, maxLines: 4, maxHeight: 200, lineHeight: 1.34, weight: 600 });
      ctx.font = font(600, sf.size);
      ctx.fillStyle = "#1F241D";
      sf.lines.forEach(function (line, i) {
        ctx.fillText(line, sx + 36, sy + 102 + i * sf.lineHeight);
      });
    } else {
      ctx.font = font(500, 27);
      ctx.fillStyle = MUTED;
      ctx.fillText("Scorers not added yet — edit this poster to list them.", sx + 36, sy + 110);
    }

    // MOTM card
    var mx = 64, my = 948, mw = 952, mh = 176;
    roundRect(ctx, mx, my, mw, mh, 28);
    ctx.fillStyle = LIME; ctx.fill();
    drawStar(ctx, mx + mw - 76, my + mh / 2, 40, 17, INK);
    ctx.fillStyle = "rgba(12, 14, 12, 0.66)";
    ctx.font = mono(700, 21);
    ctx.fillText("MAN OF THE MATCH", mx + 36, my + 54);
    var motm = String(state.motm || "").trim();
    if (motm) {
      var mf = fitOneLine(ctx, motm, { maxSize: 46, minSize: 26, maxWidth: 740, weight: 800 });
      ctx.font = font(800, mf.size);
      ctx.fillStyle = INK;
      ctx.fillText(mf.text, mx + 36, my + 124);
    } else {
      ctx.font = font(600, 32);
      ctx.fillStyle = "rgba(12, 14, 12, 0.45)";
      ctx.fillText("Not named yet", mx + 36, my + 122);
    }

    var bits = [];
    if (p.day) {
      var di = dayInfo(p.day);
      bits.push(di.dowLong + " " + di.num + " " + di.monLong + " " + di.year);
    }
    if (p.time) bits.push(timeLabel(p.time));
    if (p.ground) bits.push(String(p.ground));
    bits.push(city);
    drawFooter(ctx, W, bits.join("  ·  "));
  }

  /* --------------------------------------------------------------- captioning */

  function dateLine(day) {
    if (!day) return "";
    var di = dayInfo(day);
    return di.dowLong + " " + di.num + " " + di.monLong + " " + di.year;
  }

  function buildCaption() {
    var p = state.payload || {};
    var city = p.city || "Sialkot";
    var hashtags = "#SialkotFootball #matchfinder #PakistanFootball";
    var lines;

    if (state.type === "result") {
      var left = (p.left && p.left.name) || "Challenger";
      var right = (p.right && p.right.name) || "Host";
      lines = ["FULL-TIME: " + left + " " + p.scoreA + "–" + p.scoreB + " " + right];
      var sub = [dateLine(p.day), timeLabel(p.time), p.ground, city].filter(Boolean).join(" · ");
      if (sub) lines.push(sub);
      if (p.address) lines.push(String(p.address));
      var scorers = String(state.scorers || "").trim();
      if (scorers) lines.push("⚽ " + scorers);
      var motm = String(state.motm || "").trim();
      if (motm) lines.push("⭐ Man of the Match: " + motm);
      var tag = String(state.tag || "").trim();
      if (tag) lines.push(tag);
      lines.push("");
      lines.push((p.auto ? "After-match poster by Match AI · matchfinder®" : "After-match poster by matchfinder®") + " · " + hashtags);
      return lines.join("\n");
    }

    if (p.teamA && p.teamB) {
      var aName = p.teamA.name || "Team A";
      var bName = p.teamB.name || "Team B";
      lines = ["STARTING XI — " + aName + " vs " + bName];
      var fixture = [dateLine(p.day), timeLabel(p.time), p.ground, city].filter(Boolean).join(" · ");
      if (fixture) lines.push(fixture);
      if (p.address) lines.push(String(p.address));
      lines.push("");
      lines.push("Lineup poster by matchfinder® · " + hashtags);
      return lines.join("\n");
    }

    var my = p.myClub || {};
    var rival = p.rival || {};
    var slot = p.slot || {};
    lines = ["Starting XI — " + (my.name || "My club") + " vs " + (rival.name || "Opponent")];
    var legacyFixture = [dateLine(slot.day), timeLabel(slot.time), my.city || city].filter(Boolean).join(" · ");
    if (legacyFixture) lines.push(legacyFixture);
    if (slot.note) lines.push(slot.note);
    lines.push("Formation: " + state.formation);
    lines.push("");
    lines.push("Lineup poster by matchfinder® · " + hashtags);
    return lines.join("\n");
  }

  function updateCaption() {
    state.caption = buildCaption();
    if (els.caption) els.caption.value = state.caption;
    if (els.whatsapp) els.whatsapp.href = "https://wa.me/?text=" + encodeURIComponent(state.caption);
  }

  function drawCanvas() {
    if (!els.canvas) return;
    var ctx = els.canvas.getContext("2d");
    if (!ctx) return;
    var W = els.canvas.width || 1080, H = els.canvas.height || 1350;
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    try {
      if (state.type === "result") drawResult(ctx, W, H, state.payload || {});
      else if (state.payload && state.payload.teamA && state.payload.teamB) drawDualLineup(ctx, W, H, state.payload);
      else drawLineup(ctx, W, H, state.payload || {});
    } finally {
      ctx.restore();
    }
    updateCaption();
  }

  function scheduleDraw() {
    if (rafPending) return;
    rafPending = true;
    var run = function () {
      rafPending = false;
      drawCanvas();
    };
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  /* ----------------------------------------------------------------- actions */

  function slug(text) {
    return String(text || "poster").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 42) || "poster";
  }

  function currentFilename() {
    var p = state.payload || {};
    if (state.type === "result") {
      var who = ((p.left && p.left.name) || "match") + "-" + (p.scoreA != null ? p.scoreA : 0) + "-" + (p.scoreB != null ? p.scoreB : 0) + "-" + ((p.right && p.right.name) || "result");
      return "matchfinder-" + slug(who) + ".png";
    }
    if (p.teamA && p.teamB) {
      return "matchfinder-" + slug((p.teamA.name || "team-a") + "-vs-" + (p.teamB.name || "team-b")) + "-lineup.png";
    }
    return "matchfinder-" + slug(((p.myClub && p.myClub.name) || "club") + "-lineup") + ".png";
  }

  function canvasToBlob(canvas) {
    return new Promise(function (resolve) {
      if (canvas.toBlob) {
        canvas.toBlob(function (blob) { resolve(blob || null); }, "image/png");
        return;
      }
      try {
        var url = canvas.toDataURL("image/png");
        var bin = window.atob(url.split(",")[1]);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        resolve(new Blob([bytes], { type: "image/png" }));
      } catch (e) { resolve(null); }
    });
  }

  async function downloadPoster() {
    if (!els.canvas) return;
    drawCanvas();
    var blob = await canvasToBlob(els.canvas);
    if (!blob) { toast("Could not export the poster. Try a different browser.", "error"); return; }
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = currentFilename();
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 5000);
    toast("Poster downloaded as PNG.", "ok");
  }

  function legacyCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  async function copyCaption() {
    var text = state.caption || buildCaption();
    var ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; }
    }
    if (!ok) ok = legacyCopy(text);
    if (ok) toast("Caption copied — paste it with your poster.", "ok");
    else toast("Could not copy automatically. Select the caption and copy it.", "error");
  }

  async function sharePoster() {
    if (typeof navigator.share !== "function" || !els.canvas) {
      toast("Sharing is not supported in this browser. Download the poster instead.", "info");
      return;
    }
    drawCanvas();
    var caption = state.caption || buildCaption();
    try {
      var blob = await canvasToBlob(els.canvas);
      var file = null;
      if (blob && typeof File === "function") {
        try { file = new File([blob], currentFilename(), { type: "image/png" }); } catch (e) { file = null; }
      }
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "matchfinder poster", text: caption });
      } else {
        await navigator.share({ title: "matchfinder poster", text: caption });
      }
      toast("Shared.", "ok");
    } catch (e) {
      if (e && e.name === "AbortError") return;
      toast("Sharing did not complete. Download the poster instead.", "info");
    }
  }

  /* --------------------------------------------------------------- lifecycle */

  function init(options) {
    opts = options || {};
    if (typeof opts.toast === "function") toast = opts.toast;
    els.form = document.getElementById("posterForm");
    els.canvas = document.getElementById("posterCanvas");
    els.caption = document.getElementById("posterCaption");
    els.title = document.getElementById("posterTitle");
    els.download = document.getElementById("posterDownload");
    els.copy = document.getElementById("posterCopy");
    els.share = document.getElementById("posterShare");
    els.whatsapp = document.getElementById("posterWhatsApp");
    if (!els.form || !els.canvas) return;
    ready = true;

    els.form.addEventListener("submit", function (e) {
      e.preventDefault();
      drawCanvas();
    });
    if (els.download) els.download.addEventListener("click", function () { downloadPoster(); });
    if (els.copy) els.copy.addEventListener("click", function () { copyCaption(); });
    if (els.share) {
      if (typeof navigator.share === "function") els.share.hidden = false;
      els.share.addEventListener("click", function () { sharePoster(); });
    }
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") {
      document.fonts.ready.then(function () {
        if (els.canvas && state.payload) drawCanvas();
      }).catch(function () { /* ignore */ });
    }
  }

  function open(payload) {
    var data = payload && typeof payload === "object" ? payload : {};
    state.type = data.type === "result" ? "result" : "lineup";
    state.payload = data;
    if (state.type === "lineup") {
      state.formation = "4-3-3";
      if (data.teamA && data.teamB) {
        state.players = [];
      } else {
        var clubId = data.myClub && data.myClub.id ? data.myClub.id : "me";
        state.players = defaultSquad(clubId);
      }
    } else {
      state.scorers = data.scorers || "";
      state.motm = data.motm || "";
      state.tag = data.tag || "";
    }
    if (els.title) {
      els.title.textContent = state.type === "result" ? "After-match result poster" : "Lineup poster";
    }
    renderForm();
    drawCanvas();
    var dialog = document.getElementById("posterDialog");
    if (dialog && typeof dialog.showModal === "function" && !dialog.open) {
      dialog.showModal();
      var scroller = dialog.querySelector(".modal-body");
      if (scroller) scroller.scrollTop = 0;
    }
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") {
      document.fonts.ready.then(function () { if (state.payload) scheduleDraw(); }).catch(function () { /* ignore */ });
    }
  }

  return {
    init: init,
    open: open
  };
})();
