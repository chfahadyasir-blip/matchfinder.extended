/*
 * matchfinder® — local demo backend
 * ---------------------------------------------------------------------------
 * Used only when the site runs in demo mode (?demo=1 or placeholder config).
 * It mirrors the Supabase schema and business rules inside localStorage:
 *   • one club/ground per account, unique names, private phone numbers
 *   • Sialkot-only platform (new profiles are locked to Sialkot)
 *   • Free plan is a demo preview: no real matches can be held
 *   • Starter: Rs 299 / 30 days, 6 matches a month, 10% ground discount
 *   • Pro:     Rs 499 / 30 days, 25 matches a month, 20% ground discount
 *   • accepting a request locks the slot and declines rivals
 *   • payments extend a paid plan only after approval (instant in demo)
 *   • results can be written only by the two clubs in an accepted match
 *   • Match AI ground finalisation, squads, fixtures & leaderboard data
 *
 * Demo data is disposable and stays in this browser. It is NOT production
 * storage and never talks to the network.
 */
window.MF_DEMO = (function () {
  "use strict";

  var DB_KEY = "mf_demo_db_v1";
  var DB_VERSION = 2;
  var dbCache = null;
  var storageOk = true;

  var IDS = {
    SU: "a0000000-0000-4000-8000-000000000001",
    AV: "a0000000-0000-4000-8000-000000000002",
    CW: "a0000000-0000-4000-8000-000000000003",
    DD: "a0000000-0000-4000-8000-000000000004",
    MT: "a0000000-0000-4000-8000-000000000005",
    PR: "a0000000-0000-4000-8000-000000000006",
    KK: "a0000000-0000-4000-8000-000000000007",
    MX: "a0000000-0000-4000-8000-000000000008",
    HV: "a0000000-0000-4000-8000-000000000009",
    GR: "a0000000-0000-4000-8000-000000000010",
    G1: "b0000000-0000-4000-8000-000000000001",
    G2: "b0000000-0000-4000-8000-000000000002",
    G3: "b0000000-0000-4000-8000-000000000003",
    G4: "b0000000-0000-4000-8000-000000000004",
    G5: "b0000000-0000-4000-8000-000000000005",
    G6: "b0000000-0000-4000-8000-000000000006",
    G7: "b0000000-0000-4000-8000-000000000007",
    G8: "b0000000-0000-4000-8000-000000000008"
  };

  /* Backwards compatible aliases for older demo tooling. */
  IDS.LHR = IDS.SU;
  IDS.MTA = IDS.G1;

  /* ---------------------------------------------------------------- helpers */

  function pad(n) { return String(n).padStart(2, "0"); }

  function todayPK() {
    return new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function addDays(day, n) {
    var d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  function nowISO() { return new Date().toISOString(); }

  function hoursAgo(h) { return new Date(Date.now() - h * 3600 * 1000).toISOString(); }
  function daysAgo(d) { return new Date(Date.now() - d * 86400 * 1000).toISOString(); }

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  function fail(message, code) {
    var e = new Error(message);
    e.code = code || "P0001";
    throw e;
  }

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    var b = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(b);
    else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return pad(x.toString(16)); }).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }

  function normalizePhone(raw) {
    var digits = String(raw == null ? "" : raw).replace(/\D/g, "");
    if (digits.length === 14 && digits.indexOf("0092") === 0) digits = "0" + digits.slice(4);
    else if (digits.length === 12 && digits.indexOf("92") === 0) digits = "0" + digits.slice(2);
    return /^03\d{9}$/.test(digits) ? digits : "";
  }

  function hashPass(pw, salt) {
    var s = String(salt) + "|" + String(pw) + "|matchfinder-demo";
    var h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 ^= c; h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + i; h2 = Math.imul(h2 ^ (h2 >>> 13), 0x85ebca6b);
    }
    return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
  }

  function pkNow() {
    return new Date(Date.now() + 5 * 3600 * 1000);
  }

  function pkMonthStartMs() {
    var pk = pkNow();
    return Date.parse(pk.getUTCFullYear() + "-" + pad(pk.getUTCMonth() + 1) + "-01T00:00:00+05:00");
  }

  function pkMonthKey() {
    var pk = pkNow();
    return pk.getUTCFullYear() + "-" + pad(pk.getUTCMonth() + 1);
  }

  function pkTimeOffset(mins) {
    var pk = pkNow();
    var total = pk.getUTCHours() * 60 + pk.getUTCMinutes() + mins;
    total = Math.max(0, Math.min(23 * 60 + 55, Math.round(total / 5) * 5));
    return pad(Math.floor(total / 60)) + ":" + pad(total % 60);
  }

  /* A date inside the current PK month, `back` days before today (clamped to the 1st). */
  function monthDayBack(back) {
    var t = todayPK();
    var first = t.slice(0, 8) + "01";
    var d = addDays(t, -Math.abs(back));
    return d < first ? first : d;
  }

  function fill(str, a, b) {
    return String(str || "").replace(/\{a\}/g, a).replace(/\{b\}/g, b);
  }

  function planConfig(planId) {
    var plans = (window.MF_CONFIG && window.MF_CONFIG.PLANS) || [];
    for (var i = 0; i < plans.length; i++) if (plans[i].id === planId) return plans[i];
    return null;
  }

  function paidPlans() {
    var plans = (window.MF_CONFIG && window.MF_CONFIG.PLANS) || [];
    return plans.filter(function (p) { return p && p.id !== "free" && Number(p.price) > 0; });
  }

  function adminEmail() {
    return String((window.MF_CONFIG && window.MF_CONFIG.ADMIN_EMAIL) || "").trim().toLowerCase();
  }

  function configCity() {
    return String((window.MF_CONFIG && window.MF_CONFIG.CITY) || "Sialkot").trim() || "Sialkot";
  }

  function freeLimit() {
    return 0;
  }

  /* ------------------------------------------------------------------- seed */

  var SEED_PASSWORD = "demo1234";
  var SEED_SALT = "mf-demo-salt";

  function buildSeed() {
    var t = todayPK();
    var day = function (n) { return addDays(t, n); };
    var pwHash = hashPass(SEED_PASSWORD, SEED_SALT);
    var nowTime = pkTimeOffset(0);
    var liveTime = pkTimeOffset(-25);
    var soonTime = pkTimeOffset(50);
    var seed = {
      version: DB_VERSION,
      seededOn: t,
      sessionUserId: null,
      accounts: [
        { id: IDS.SU, email: "demo.club@matchfinder.pk", passHash: pwHash, salt: SEED_SALT, created_at: daysAgo(34) },
        { id: IDS.G1, email: "demo.ground@matchfinder.pk", passHash: pwHash, salt: SEED_SALT, created_at: daysAgo(30) }
      ],
      clubs: [
        { id: IDS.SU, name: "Sialkot United", city: "Sialkot", kind: "club", address: "Cantt · Home ground", price: "", contact: "@sialkotunited", created_at: daysAgo(34) },
        { id: IDS.AV, name: "Avengers FC", city: "Sialkot", kind: "club", address: "Paris Road · Home ground", price: "", contact: "@avengersfc", created_at: daysAgo(31) },
        { id: IDS.CW, name: "Cantt Warriors", city: "Sialkot", kind: "club", address: "Cantt · Garrison Road", price: "", contact: "@canttwarriors", created_at: daysAgo(28) },
        { id: IDS.DD, name: "Daska Dynamos", city: "Sialkot", kind: "club", address: "Daska Road · Home turf", price: "", contact: "@daskadynamos", created_at: daysAgo(26) },
        { id: IDS.MT, name: "Model Town FC", city: "Sialkot", kind: "club", address: "Model Town · Link Road", price: "", contact: "@modeltownfc", created_at: daysAgo(24) },
        { id: IDS.PR, name: "Paris Road FC", city: "Sialkot", kind: "club", address: "Paris Road · City centre", price: "", contact: "@parisroadfc", created_at: daysAgo(22) },
        { id: IDS.KK, name: "Kashmir Kings", city: "Sialkot", kind: "club", address: "Kashmir Road · Home court", price: "", contact: "@kashmirkings", created_at: daysAgo(21) },
        { id: IDS.MX, name: "Muradpur XI", city: "Sialkot", kind: "club", address: "Muradpur Chowk", price: "", contact: "@muradpurxi", created_at: daysAgo(19) },
        { id: IDS.HV, name: "Hill View FC", city: "Sialkot", kind: "club", address: "Hill View Road · Cantt", price: "", contact: "@hillviewfc", created_at: daysAgo(17) },
        { id: IDS.GR, name: "Garrison Rangers", city: "Sialkot", kind: "club", address: "Garrison Road · Cantt", price: "", contact: "@garrisonrangers", created_at: daysAgo(15) },
        { id: IDS.G1, name: "Jinnah Stadium Ground", city: "Sialkot", kind: "ground", address: "Jinnah Stadium, Sialkot Cantonment", price: "Rs 3,500 / hour", contact: "@jinnahstadium", created_at: daysAgo(30) },
        { id: IDS.G2, name: "Paris Road Football Turf", city: "Sialkot", kind: "ground", address: "Paris Road, near Allama Iqbal Chowk, Sialkot", price: "Rs 2,500 / hour", contact: "@parisroadturf", created_at: daysAgo(29) },
        { id: IDS.G3, name: "Model Town Football Court", city: "Sialkot", kind: "ground", address: "Model Town Link Road, Sialkot", price: "Rs 2,600 / hour", contact: "@modeltownturf", created_at: daysAgo(27) },
        { id: IDS.G4, name: "Daska Road Sports Complex", city: "Sialkot", kind: "ground", address: "Daska Road, Sialkot", price: "Rs 2,800 / hour", contact: "@daskasports", created_at: daysAgo(25) },
        { id: IDS.G5, name: "Kashmir Road Mini Arena", city: "Sialkot", kind: "ground", address: "Kashmir Road, Sialkot", price: "Rs 2,200 / hour", contact: "@kashmirarena", created_at: daysAgo(23) },
        { id: IDS.G6, name: "Garrison Football Ground", city: "Sialkot", kind: "ground", address: "Garrison Road, Sialkot Cantonment", price: "Rs 4,000 / hour", contact: "@garrisonground", created_at: daysAgo(20) },
        { id: IDS.G7, name: "Hill View Football Turf", city: "Sialkot", kind: "ground", address: "Hill View Road, Sialkot Cantonment", price: "Rs 3,000 / hour", contact: "@hillviewturf", created_at: daysAgo(18) },
        { id: IDS.G8, name: "Muradpur Sports Complex", city: "Sialkot", kind: "ground", address: "Muradpur Chowk, Sialkot", price: "Rs 2,400 / hour", contact: "@muradpursports", created_at: daysAgo(16) }
      ],
      club_private: [
        { id: IDS.SU, phone: "03001234567" },
        { id: IDS.AV, phone: "03011234567" },
        { id: IDS.CW, phone: "03021234567" },
        { id: IDS.DD, phone: "03031234567" },
        { id: IDS.MT, phone: "03041234567" },
        { id: IDS.PR, phone: "03051234567" },
        { id: IDS.KK, phone: "03061234567" },
        { id: IDS.MX, phone: "03071234567" },
        { id: IDS.HV, phone: "03081234567" },
        { id: IDS.GR, phone: "03091234567" },
        { id: IDS.G1, phone: "03219876543" },
        { id: IDS.G2, phone: "03218765432" },
        { id: IDS.G3, phone: "03217654321" },
        { id: IDS.G4, phone: "03216543210" },
        { id: IDS.G5, phone: "03215432109" },
        { id: IDS.G6, phone: "03214321098" },
        { id: IDS.G7, phone: "03213210987" },
        { id: IDS.G8, phone: "03212109876" }
      ],
      slots: [],
      challenges: [],
      bookings: [],
      payments: [
        { id: "f0000000-0000-4000-8000-000000000101", club_id: IDS.SU, plan: "pro", amount: 499, txn: "DEMO-SU-1042", sender: "03001234567", status: "approved", created_at: daysAgo(3) },
        { id: "f0000000-0000-4000-8000-000000000102", club_id: IDS.AV, plan: "starter", amount: 299, txn: "DEMO-AV-7781", sender: "03011234567", status: "pending", created_at: hoursAgo(3) },
        { id: "f0000000-0000-4000-8000-000000000103", club_id: IDS.CW, plan: "pro", amount: 499, txn: "DEMO-CW-5520", sender: "03021234567", status: "approved", created_at: daysAgo(9) }
      ],
      subs: [
        { id: IDS.SU, plan: "pro", until: day(27) },
        { id: IDS.AV, plan: "starter", until: day(19) },
        { id: IDS.CW, plan: "pro", until: day(22) }
      ],
      results: [],
      match_details: []
    };

    var slotSeq = 0, chSeq = 0, resSeq = 0;
    var sid = function () { slotSeq++; return "c0000000-0000-4000-8000-" + String(slotSeq).padStart(12, "0"); };
    var cid = function () { chSeq++; return "d0000000-0000-4000-8000-" + String(chSeq).padStart(12, "0"); };
    var rid = function () { resSeq++; return "f0000000-0000-4000-8000-" + String(resSeq).padStart(12, "0"); };
    slotSeq = 100; chSeq = 100;

    function addSlot(clubId, d, time, note, taken) {
      var s = { id: sid(), club_id: clubId, day: d, time: time, note: note, taken: !!taken, created_at: daysAgo(1) };
      seed.slots.push(s);
      return s;
    }
    function addAccepted(from, to, slot, message, when) {
      var c = { id: cid(), from_club: from, to_club: to, slot_id: slot.id, message: message, status: "accepted", created_at: when || daysAgo(2) };
      seed.challenges.push(c);
      return c;
    }
    function addResult(ch, d, a, b, scorers, motm, enteredBy) {
      var r = {
        id: rid(), challenge_id: ch.id, from_club: ch.from_club, to_club: ch.to_club, day: d,
        from_goals: a, to_goals: b, scorers: scorers, motm: motm,
        entered_by: enteredBy || ch.from_club, created_at: d + "T18:00:00.000Z", updated_at: d + "T18:00:00.000Z"
      };
      seed.results.push(r);
      return r;
    }

    /* ---- open club slots (Discover) ---- */
    var suOpen = addSlot(IDS.SU, day(1), "19:00", "7-a-side · Floodlights · Bibs provided", false);
    addSlot(IDS.AV, day(1), "20:00", "7-a-side · Bring your own ball", false);
    addSlot(IDS.CW, day(1), "18:30", "11-a-side · Full pitch · Changing rooms", false);
    addSlot(IDS.DD, day(2), "19:30", "9-a-side · Natural grass", false);
    addSlot(IDS.MT, day(1), "17:30", "7-a-side · FIFA turf · Bibs available", false);
    addSlot(IDS.PR, day(2), "21:00", "5-a-side · Futsal court · Floodlights", false);
    addSlot(IDS.KK, day(3), "18:00", "5-a-side · Indoor turf", false);
    addSlot(IDS.HV, day(1), "20:30", "7-a-side · Evening fixture", false);
    addSlot(IDS.MX, day(2), "19:00", "7-a-side · Home ground", false);
    addSlot(IDS.GR, day(3), "21:00", "11-a-side · Late kick-off under lights", false);

    /* ---- open ground slots (Grounds) from Sialkot's top grounds ---- */
    var g = function (i) { return [IDS.G1, IDS.G2, IDS.G3, IDS.G4, IDS.G5, IDS.G6, IDS.G7, IDS.G8][i]; };
    addSlot(g(0), day(1), "18:00", "11-a-side · Floodlights · Changing rooms", false);
    addSlot(g(0), day(2), "20:00", "11-a-side · Full pitch · Parking on site", false);
    addSlot(g(1), day(1), "19:00", "7-a-side · FIFA turf · Floodlights", false);
    addSlot(g(1), day(2), "21:00", "7-a-side · Late slot · Bibs included", false);
    addSlot(g(2), day(1), "17:00", "7-a-side · Covered dugouts", false);
    addSlot(g(2), day(2), "19:00", "7-a-side · Prime evening slot", false);
    addSlot(g(3), day(1), "20:00", "9-a-side · Natural grass", false);
    addSlot(g(4), day(2), "18:00", "5-a-side · Futsal turf", false);
    var g5Slot = addSlot(g(5), day(1), "21:00", "11-a-side · Floodlit main ground", false);
    addSlot(g(6), day(3), "19:30", "7-a-side · FIFA turf", false);
    addSlot(g(7), day(2), "17:30", "7-a-side · Evening slot", false);

    /* ---- ongoing / upcoming accepted fixtures (public home page) ---- */
    var liveSlotAv = addSlot(IDS.AV, day(0), liveTime, "Matchday · Home ground · Sialkot", true);
    var liveAv = addAccepted(IDS.AV, IDS.SU, liveSlotAv, "Rematch on the home turf — live this evening.", hoursAgo(5));
    var soonSlotCw = addSlot(IDS.CW, day(0), soonTime, "Matchday · Home ground · Cantt", true);
    var soonCw = addAccepted(IDS.CW, IDS.DD, soonSlotCw, "Evening 11-a-side under lights.", hoursAgo(7));
    var upSlotAv = addSlot(IDS.AV, day(2), "20:30", "Home ground · Sialkot", true);
    var upAv = addAccepted(IDS.MT, IDS.AV, upSlotAv, "Weekend friendly under lights.", hoursAgo(9));
    var upSlotPr = addSlot(IDS.PR, day(3), "19:00", "Home ground · Paris Road", true);
    var upPr = addAccepted(IDS.SU, IDS.PR, upSlotPr, "Let's run it back this week.", hoursAgo(11));

    /* ---- pending requests for demo accounts ---- */
    var pendingCh = {
      id: cid(), from_club: IDS.AV, to_club: IDS.SU, slot_id: suOpen.id,
      message: "Rematch under lights? 7-a-side, we'll bring the match ball and bibs.",
      status: "pending", created_at: hoursAgo(4)
    };
    seed.challenges.push(pendingCh);
    seed.challenges.push({
      id: cid(), from_club: IDS.SU, to_club: IDS.CW, slot_id: seed.slots.filter(function (s) { return s.club_id === IDS.CW && !s.taken; })[0].id,
      message: "Interested in an 11-a-side friendly this week?", status: "pending", created_at: hoursAgo(20)
    });
    seed.challenges.push({
      id: cid(), from_club: IDS.SU, to_club: IDS.GR, slot_id: seed.slots.filter(function (s) { return s.club_id === IDS.GR; })[0].id,
      message: "7-a-side friendly on your home ground?", status: "pending", created_at: hoursAgo(28)
    });

    seed.bookings.push({
      id: "e0000000-0000-4000-8000-000000000101", club_id: IDS.SU, ground_id: IDS.G1,
      slot_id: seed.slots.filter(function (s) { return s.club_id === IDS.G1 && !s.taken; })[0].id,
      message: "Need floodlights and changing rooms for a 9-a-side evening match.",
      status: "pending", created_at: hoursAgo(6)
    });

    /* ---- current-month results for the leaderboard (top 8 qualify) ---- */
    function played(from, to, dBack, a, b, scorers, motm, groundId, time) {
      var slot = addSlot(groundId || to, monthDayBack(dBack), time || "19:00", "Completed fixture · Sialkot", true);
      var ch = addAccepted(from, to, slot, "League fixture in Sialkot.", daysAgo(dBack + 2));
      addResult(ch, monthDayBack(dBack), a, b, scorers, motm, from);
    }
    // Avengers FC: 3 wins (9 pts)
    played(IDS.AV, IDS.CW, 14, 3, 1, "Hamza 18', 44', Saad 70' — Cantt: Rehan 33'", "Hamza Khan", IDS.G2, "19:00");
    played(IDS.AV, IDS.PR, 11, 2, 0, "Bilal 12', Hamza 61'", "Bilal Ahmed", IDS.G1, "18:00");
    played(IDS.AV, IDS.GR, 8, 1, 0, "Saad 55'", "Saad Iqbal", IDS.G6, "20:00");
    // Sialkot United: 2 wins, 1 draw (7 pts)
    played(IDS.SU, IDS.DD, 15, 2, 1, "Ali 22', Usman 68' — Daska: Zain 49'", "Ali Raza", IDS.G1, "18:00");
    played(IDS.SU, IDS.KK, 12, 1, 0, "Usman 74'", "Usman Tariq", IDS.G3, "19:00");
    played(IDS.SU, IDS.MT, 7, 2, 2, "Ali 9', Hamza 51' — Model Town: Talha 30', 80'", "Talha Mahmood", IDS.G3, "19:00");
    // Cantt Warriors: 2 wins, 1 loss (6 pts)
    played(IDS.CW, IDS.KK, 10, 3, 0, "Rehan 14', 38', Zain 66'", "Rehan Butt", IDS.G6, "20:00");
    played(IDS.CW, IDS.MX, 6, 2, 1, "Rehan 25', 58' — Muradpur: Faizan 72'", "Rehan Butt", IDS.G1, "18:00");
    // Daska Dynamos: 1 win, 2 draws (5 pts)
    played(IDS.DD, IDS.MT, 9, 1, 1, "Zain 40' — Model Town: Talha 65'", "Zain Abbas", IDS.G4, "20:00");
    played(IDS.DD, IDS.HV, 5, 2, 2, "Zain 21', 63' — Hill View: Shayan 12', 77'", "Zain Abbas", IDS.G4, "20:00");
    played(IDS.DD, IDS.MX, 3, 3, 1, "Zain 16', 35', Arham 70' — Muradpur: Faizan 48'", "Arham Malik", IDS.G4, "20:00");
    // Model Town FC: 1 win, 1 draw, 1 loss (4 pts)
    played(IDS.MT, IDS.PR, 6, 2, 0, "Talha 19', 72'", "Talha Mahmood", IDS.G3, "19:00");
    // Kashmir Kings: 1 win, 2 losses (3 pts)
    played(IDS.KK, IDS.HV, 4, 2, 1, "Kashif 28', 60' — Hill View: Shayan 51'", "Kashif Ali", IDS.G5, "18:00");
    // Paris Road FC: 1 win, 2 losses (3 pts)
    played(IDS.PR, IDS.HV, 2, 1, 0, "Rayan 67'", "Rayan Shah", IDS.G2, "19:00");
    // Hill View FC: 2 draws, 2 losses (2 pts)
    played(IDS.HV, IDS.MX, 1, 1, 1, "Shayan 35' — Muradpur: Faizan 59'", "Faizan Qureshi", IDS.G7, "19:30");

    // A couple of last-month results (only visible in the All-time board)
    var lastMonthDay = addDays(t.slice(0, 8) + "01", -4);
    var lmSlot = addSlot(IDS.SU, lastMonthDay, "19:00", "Previous month friendly", true);
    var lmCh = { id: cid(), from_club: IDS.SU, to_club: IDS.AV, slot_id: lmSlot.id, message: "Last month friendly", status: "accepted", created_at: daysAgo(40) };
    seed.challenges.push(lmCh);
    addResult(lmCh, lastMonthDay, 1, 2, "Ali 30' — Avengers: Hamza 15', 80'", "Hamza Khan", IDS.AV);

    return seed;
  }

  /* -------------------------------------------------------------- persistence */

  function save(db) {
    dbCache = db;
    if (!storageOk) return;
    try { window.localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) { storageOk = false; }
  }

  function getDb() {
    if (dbCache) return dbCache;
    var parsed = null;
    try {
      var raw = window.localStorage.getItem(DB_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch (e) { parsed = null; }
    if (!parsed || parsed.version !== DB_VERSION || !Array.isArray(parsed.clubs) || !Array.isArray(parsed.slots) || !Array.isArray(parsed.match_details)) {
      parsed = buildSeed();
      save(parsed);
    }
    dbCache = parsed;
    return dbCache;
  }

  function reset() {
    dbCache = buildSeed();
    save(dbCache);
    return true;
  }

  function getAccount(db) {
    if (!db.sessionUserId) return null;
    for (var i = 0; i < db.accounts.length; i++) if (db.accounts[i].id === db.sessionUserId) return db.accounts[i];
    return null;
  }

  function publicUser(acc) { return acc ? { id: acc.id, email: acc.email } : null; }

  function requireUser(db) {
    var acc = getAccount(db);
    if (!acc) fail("Please log in to continue.", "401");
    return acc;
  }

  function isAdminAcc(acc) {
    return !!acc && adminEmail() !== "" && String(acc.email).toLowerCase() === adminEmail();
  }

  function clubOf(db, id) {
    for (var i = 0; i < db.clubs.length; i++) if (db.clubs[i].id === id) return db.clubs[i];
    return null;
  }

  function slotOf(db, id) {
    for (var i = 0; i < db.slots.length; i++) if (db.slots[i].id === id) return db.slots[i];
    return null;
  }

  function challengeOf(db, id) {
    for (var i = 0; i < db.challenges.length; i++) if (db.challenges[i].id === id) return db.challenges[i];
    return null;
  }

  function isAdmin(db, acc) {
    return isAdminAcc(acc);
  }

  function activeSub(db, clubId) {
    var today = todayPK();
    var found = null;
    db.subs.forEach(function (s) {
      if (s && s.id === clubId && s.until >= today) found = s;
    });
    return found;
  }

  function isPaid(db, clubId, acc) {
    if (acc && isAdminAcc(acc)) return true;
    var sub = activeSub(db, clubId);
    if (!sub) return false;
    var plan = planConfig(sub.plan);
    return !!(plan && plan.id !== "free" && plan.days > 0);
  }

  function planOf(db, clubId, acc) {
    if (acc && isAdminAcc(acc)) return planConfig("pro");
    var sub = activeSub(db, clubId);
    var plan = sub ? planConfig(sub.plan) : null;
    return plan && plan.id !== "free" ? plan : null;
  }

  function requirePaid(db, acc, action) {
    var plan = planOf(db, acc.id, acc);
    if (!plan) {
      fail("Free plan is a demo preview and cannot " + (action || "hold real matches") + ". Upgrade to Starter (Rs 299) or Pro (Rs 499) to play real matches in Sialkot.", "P0001");
    }
    return plan;
  }

  function canSeeContact(db, acc, targetId) {
    if (!acc) return false;
    if (targetId === acc.id) return true;
    var i;
    for (i = 0; i < db.challenges.length; i++) {
      var c = db.challenges[i];
      if (c.status !== "accepted") continue;
      if ((c.from_club === acc.id && c.to_club === targetId) || (c.to_club === acc.id && c.from_club === targetId)) return true;
    }
    for (i = 0; i < db.bookings.length; i++) {
      var b = db.bookings[i];
      if (b.status !== "accepted") continue;
      if ((b.club_id === acc.id && b.ground_id === targetId) || (b.ground_id === acc.id && b.club_id === targetId)) return true;
    }
    return false;
  }

  function lockSlot(db, slot, keepType, keepId) {
    slot.taken = true;
    db.challenges.forEach(function (c) {
      if (c.slot_id === slot.id && c.status === "pending" && !(keepType === "challenge" && c.id === keepId)) c.status = "declined";
    });
    db.bookings.forEach(function (b) {
      if (b.slot_id === slot.id && b.status === "pending" && !(keepType === "booking" && b.id === keepId)) b.status = "declined";
    });
  }

  function validateSlotFields(day, time, note) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ""))) fail("Choose a valid date.", "23514");
    if (String(day) < todayPK()) fail("Choose today or a future date.", "23514");
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$/.test(String(time || ""))) fail("Choose a valid start time (HH:MM).", "23514");
    var n = String(note == null ? "" : note).trim();
    if (n.length > 200) fail("Keep the note under 200 characters.", "23514");
    return { day: String(day), time: String(time).slice(0, 5), note: n };
  }

  function nameTaken(db, name, exceptId) {
    var needle = String(name).trim().toLowerCase();
    for (var i = 0; i < db.clubs.length; i++) {
      if (db.clubs[i].id !== exceptId && String(db.clubs[i].name).trim().toLowerCase() === needle) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------- auth */

  function signUp(email, password) {
    var db = getDb();
    var em = String(email || "").trim().toLowerCase();
    var pw = String(password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) fail("Enter a valid email address.", "validation");
    if (pw.length < 8) fail("Use at least 8 characters for your password.", "validation");
    for (var i = 0; i < db.accounts.length; i++) {
      if (db.accounts[i].email === em) fail("An account with this email already exists. Log in instead.", "user_exists");
    }
    var salt = uuid().slice(0, 12);
    var acc = { id: uuid(), email: em, passHash: hashPass(pw, salt), salt: salt, created_at: nowISO() };
    db.accounts.push(acc);
    db.sessionUserId = acc.id;
    save(db);
    return Promise.resolve({ user: publicUser(acc), needsConfirmation: false });
  }

  function signIn(email, password) {
    var db = getDb();
    var em = String(email || "").trim().toLowerCase();
    var pw = String(password || "");
    for (var i = 0; i < db.accounts.length; i++) {
      var acc = db.accounts[i];
      if (acc.email === em) {
        if (acc.passHash !== hashPass(pw, acc.salt)) fail("Incorrect email or password.", "invalid_credentials");
        db.sessionUserId = acc.id;
        save(db);
        return Promise.resolve({ user: publicUser(acc) });
      }
    }
    return Promise.reject(Object.assign(new Error("Incorrect email or password."), { code: "invalid_credentials" }));
  }

  function signOut() {
    var db = getDb();
    db.sessionUserId = null;
    save(db);
    return Promise.resolve();
  }

  function getUser() {
    return Promise.resolve(publicUser(getAccount(getDb())));
  }

  function resetPassword(email) {
    var db = getDb();
    var em = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) fail("Enter a valid email address.", "validation");
    var found = null;
    db.accounts.forEach(function (a) { if (a.email === em) found = a; });
    if (!found) fail("No account is registered with that email address.", "user_not_found");
    return Promise.resolve({ ok: true, email: em, demo: true });
  }

  function updatePassword(email, password) {
    var db = getDb();
    var em = String(email || "").trim().toLowerCase();
    var pw = String(password || "");
    if (pw.length < 8) fail("Use at least 8 characters for your new password.", "validation");
    var found = null;
    db.accounts.forEach(function (a) { if (a.email === em) found = a; });
    if (!found) fail("That account could not be found.", "user_not_found");
    found.passHash = hashPass(pw, found.salt);
    save(db);
    return Promise.resolve({ ok: true });
  }

  /* ------------------------------------------------------------------ clubs */

  function createProfile(payload) {
    var db = getDb();
    var acc = requireUser(db);
    if (clubOf(db, acc.id)) fail("This account already has a club or ground profile.", "23505");
    var kind = payload.kind === "ground" ? "ground" : "club";
    var name = String(payload.name || "").trim();
    var city = configCity();
    if (name.length < 3 || name.length > 40) fail("Name must be 3 to 40 characters.", "23514");
    var phone = normalizePhone(payload.phone);
    if (!phone) fail("Enter a valid Pakistani mobile number, like 0300 1234567.", "23514");
    if (nameTaken(db, name, null)) fail("That name is already taken. Try another.", "23505");
    var club = { id: acc.id, name: name, city: city, kind: kind, address: "", price: "", contact: "", created_at: nowISO() };
    db.clubs.push(club);
    db.club_private.push({ id: acc.id, phone: phone });
    save(db);
    return Promise.resolve(clone(club));
  }

  function updateMine(patch) {
    var db = getDb();
    var acc = requireUser(db);
    var club = clubOf(db, acc.id);
    if (!club) fail("Create your club or ground profile first.", "404");
    var name = patch.name !== undefined ? String(patch.name).trim() : club.name;
    var city = configCity();
    var address = patch.address !== undefined ? String(patch.address).trim() : club.address;
    var price = patch.price !== undefined ? String(patch.price).trim() : club.price;
    var contact = patch.contact !== undefined ? String(patch.contact).trim() : club.contact;
    if (name.length < 3 || name.length > 40) fail("Name must be 3 to 40 characters.", "23514");
    if (address.length > 120) fail("Address must be under 120 characters.", "23514");
    if (price.length > 40) fail("Price must be under 40 characters.", "23514");
    if (contact.length > 60) fail("Contact must be under 60 characters.", "23514");
    if (nameTaken(db, name, club.id)) fail("That name is already taken. Try another.", "23505");
    club.name = name; club.city = city; club.address = address; club.price = price; club.contact = contact;
    save(db);
    return Promise.resolve(clone(club));
  }

  function updatePhone(phoneRaw) {
    var db = getDb();
    var acc = requireUser(db);
    if (!clubOf(db, acc.id)) fail("Create your club or ground profile first.", "404");
    var phone = normalizePhone(phoneRaw);
    if (!phone) fail("Enter a valid Pakistani mobile number, like 0300 1234567.", "23514");
    var row = null;
    for (var i = 0; i < db.club_private.length; i++) if (db.club_private[i].id === acc.id) row = db.club_private[i];
    if (row) row.phone = phone; else db.club_private.push({ id: acc.id, phone: phone });
    save(db);
    return Promise.resolve(phone);
  }

  /* ---------------------------------------------------------------- read ops */

  function publicFixtures(db) {
    var out = [];
    var resultChallenge = {};
    (db.results || []).forEach(function (r) { if (r && r.challenge_id) resultChallenge[r.challenge_id] = true; });
    var detailsByCh = {};
    (db.match_details || []).forEach(function (d) { if (d && d.challenge_id) detailsByCh[d.challenge_id] = d; });
    db.challenges.forEach(function (c) {
      if (!c || c.status !== "accepted" || resultChallenge[c.id]) return;
      var slot = slotOf(db, c.slot_id);
      var md = detailsByCh[c.id] || {};
      var groundSlotClub = slot ? clubOf(db, slot.club_id) : null;
      var from = clubOf(db, c.from_club), to = clubOf(db, c.to_club);
      var day = md.ground_name && md.day ? md.day : (slot ? slot.day : "");
      var time = md.ground_name && md.time ? md.time : (slot ? slot.time : "");
      if (!day) return;
      var finalised = !!(md.ground_name && md.status === "ground_finalised");
      var venue = finalised
        ? md.ground_name
        : (groundSlotClub ? groundSlotClub.name : (to ? to.name : "Sialkot"));
      out.push({
        id: c.id,
        home_club: c.from_club, away_club: c.to_club,
        home_name: from ? from.name : "Challenger",
        away_name: to ? to.name : "Host",
        slot_id: md.slot_id || (slot ? slot.id : null),
        day: day, time: time,
        venue: venue,
        address: finalised ? (md.ground_address || "Sialkot") : (groundSlotClub ? groundSlotClub.address : (to ? to.address : "")),
        city: configCity(),
        finalised: finalised,
        team_a_name: md.team_a_name || "", team_b_name: md.team_b_name || "",
        team_a_logo: md.team_a_logo || "", team_b_logo: md.team_b_logo || ""
      });
    });
    return out;
  }

  function boardLoad() {
    var db = getDb();
    return Promise.resolve({
      clubs: clone(db.clubs),
      slots: clone(db.slots),
      results: clone(db.results),
      fixtures: clone(publicFixtures(db))
    });
  }

  function meLoad() {
    var db = getDb();
    var acc = requireUser(db);
    var phoneRow = null, sub = null;
    db.club_private.forEach(function (p) { if (p.id === acc.id) phoneRow = p; });
    db.subs.forEach(function (s) { if (s.id === acc.id) sub = s; });
    var challenges = db.challenges.filter(function (c) { return c.from_club === acc.id || c.to_club === acc.id; });
    var bookings = db.bookings.filter(function (b) { return b.club_id === acc.id || b.ground_id === acc.id; });
    var payments = isAdminAcc(acc) ? db.payments.slice() : db.payments.filter(function (p) { return p.club_id === acc.id; });
    var myChIds = {};
    challenges.forEach(function (c) { myChIds[c.id] = true; });
    var details = (db.match_details || []).filter(function (d) { return d && myChIds[d.challenge_id]; });
    var desc = function (a, b) { return String(b.created_at || "").localeCompare(String(a.created_at || "")); };
    return Promise.resolve({
      phone: phoneRow ? phoneRow.phone : "",
      sub: clone(sub),
      challenges: clone(challenges.sort(desc)),
      bookings: clone(bookings.sort(desc)),
      payments: clone(payments.sort(desc)),
      match_details: clone(details)
    });
  }

  function contactsGet(ids) {
    var db = getDb();
    var acc = getAccount(db);
    var out = {};
    if (!acc) return Promise.resolve(out);
    (ids || []).forEach(function (id) {
      if (!canSeeContact(db, acc, id)) return;
      for (var i = 0; i < db.club_private.length; i++) {
        if (db.club_private[i].id === id) { out[id] = db.club_private[i].phone; return; }
      }
    });
    return Promise.resolve(out);
  }

  /* ------------------------------------------------------------------ slots */

  function slotCreate(payload) {
    var db = getDb();
    var acc = requireUser(db);
    var club = clubOf(db, acc.id);
    if (!club) fail("Create your club or ground profile first.", "404");
    var v = validateSlotFields(payload.day, payload.time, payload.note);
    var slot = { id: uuid(), club_id: acc.id, day: v.day, time: v.time, note: v.note, taken: false, created_at: nowISO() };
    db.slots.push(slot);
    save(db);
    return Promise.resolve(clone(slot));
  }

  function slotUpdate(id, payload) {
    var db = getDb();
    var acc = requireUser(db);
    var slot = slotOf(db, id);
    if (!slot || slot.club_id !== acc.id) fail("That slot could not be found.", "404");
    if (slot.taken) fail("This slot is already taken and cannot be edited.", "P0001");
    var v = validateSlotFields(payload.day, payload.time, payload.note);
    slot.day = v.day; slot.time = v.time; slot.note = v.note;
    save(db);
    return Promise.resolve(clone(slot));
  }

  function slotRemove(id) {
    var db = getDb();
    var acc = requireUser(db);
    var slot = slotOf(db, id);
    if (!slot || slot.club_id !== acc.id) fail("That slot could not be found.", "404");
    if (slot.taken) fail("Booked slots cannot be deleted.", "P0001");
    db.slots = db.slots.filter(function (s) { return s.id !== id; });
    db.challenges = db.challenges.filter(function (c) { return c.slot_id !== id; });
    db.bookings = db.bookings.filter(function (b) { return b.slot_id !== id; });
    save(db);
    return Promise.resolve(true);
  }

  /* ------------------------------------------------------------- challenges */

  function monthlyMatchCount(db, clubId) {
    var start = pkMonthStartMs();
    return db.challenges.filter(function (c) {
      return c.from_club === clubId && Date.parse(c.created_at) >= start;
    }).length;
  }

  function challengeCreate(payload) {
    var db = getDb();
    var acc = requireUser(db);
    var me = clubOf(db, acc.id);
    if (!me || me.kind !== "club") fail("Only club accounts can send challenges.", "23514");
    var plan = requirePaid(db, acc, "send challenges or hold real matches");
    var slot = slotOf(db, payload.slot_id);
    if (!slot) fail("That slot no longer exists.", "23503");
    if (slot.club_id !== payload.to_club) fail("That slot belongs to a different club.", "23514");
    if (payload.to_club === acc.id) fail("You cannot challenge your own slot.", "23514");
    var target = clubOf(db, payload.to_club);
    if (!target || target.kind !== "club") fail("That club could not be found.", "23503");
    if (slot.taken) fail("This slot is no longer open.", "P0001");
    for (var i = 0; i < db.challenges.length; i++) {
      if (db.challenges[i].slot_id === slot.id && db.challenges[i].from_club === acc.id) fail("You have already challenged for this slot.", "23505");
    }
    var used = monthlyMatchCount(db, acc.id);
    var limit = Number(plan.matchLimit) || 0;
    if (used >= limit) {
      fail(plan.name + " includes " + limit + " matches a month and you've used all " + limit + " for this month. Upgrade to Pro (25 matches, 20% off grounds) or wait for next month.", "P0001");
    }
    var ch = {
      id: uuid(), from_club: acc.id, to_club: payload.to_club, slot_id: slot.id,
      message: String(payload.message == null ? "" : payload.message).trim().slice(0, 200),
      status: "pending", created_at: nowISO()
    };
    db.challenges.push(ch);
    save(db);
    return Promise.resolve(clone(ch));
  }

  function challengeRespond(id, status) {
    var db = getDb();
    var acc = requireUser(db);
    if (status !== "accepted" && status !== "declined") fail("Unknown response.", "23514");
    var ch = challengeOf(db, id);
    if (!ch) fail("That challenge could not be found.", "404");
    if (ch.to_club !== acc.id) fail("Only the challenged club can answer this challenge.", "42501");
    if (ch.status !== "pending") fail("This challenge has already been answered.", "P0001");
    if (status === "accepted") {
      requirePaid(db, acc, "accept challenges and hold real matches");
      var slot = slotOf(db, ch.slot_id);
      if (!slot || slot.taken) fail("This slot is no longer open.", "P0001");
      ch.status = "accepted";
      lockSlot(db, slot, "challenge", ch.id);
    } else {
      ch.status = "declined";
    }
    save(db);
    return Promise.resolve(clone(ch));
  }

  function challengeCancel(id) {
    var db = getDb();
    var acc = requireUser(db);
    var ch = challengeOf(db, id);
    if (!ch || ch.from_club !== acc.id) fail("That challenge could not be found.", "404");
    if (ch.status !== "pending") fail("Only pending challenges can be cancelled.", "P0001");
    db.challenges = db.challenges.filter(function (c) { return c.id !== id; });
    save(db);
    return Promise.resolve(true);
  }

  /* --------------------------------------------------------------- bookings */

  function bookingCreate(payload) {
    var db = getDb();
    var acc = requireUser(db);
    var me = clubOf(db, acc.id);
    if (!me || me.kind !== "club") fail("Only club accounts can request grounds.", "23514");
    requirePaid(db, acc, "request grounds or hold real matches");
    var ground = clubOf(db, payload.ground_id);
    if (!ground || ground.kind !== "ground") fail("That ground could not be found.", "23503");
    var slot = slotOf(db, payload.slot_id);
    if (!slot) fail("That ground slot no longer exists.", "23503");
    if (slot.club_id !== payload.ground_id) fail("That slot belongs to a different ground.", "23514");
    if (slot.taken) fail("This ground slot is no longer free.", "P0001");
    for (var i = 0; i < db.bookings.length; i++) {
      if (db.bookings[i].slot_id === slot.id && db.bookings[i].club_id === acc.id) fail("You have already requested this slot.", "23505");
    }
    var b = {
      id: uuid(), club_id: acc.id, ground_id: payload.ground_id, slot_id: slot.id,
      message: String(payload.message == null ? "" : payload.message).trim().slice(0, 200),
      status: "pending", created_at: nowISO()
    };
    db.bookings.push(b);
    save(db);
    return Promise.resolve(clone(b));
  }

  function bookingRespond(id, status) {
    var db = getDb();
    var acc = requireUser(db);
    if (status !== "accepted" && status !== "declined") fail("Unknown response.", "23514");
    var b = null;
    db.bookings.forEach(function (x) { if (x.id === id) b = x; });
    if (!b) fail("That booking request could not be found.", "404");
    if (b.ground_id !== acc.id) fail("Only the ground can answer this request.", "42501");
    if (b.status !== "pending") fail("This request has already been answered.", "P0001");
    if (status === "accepted") {
      var slot = slotOf(db, b.slot_id);
      if (!slot || slot.taken) fail("This ground slot is no longer free.", "P0001");
      b.status = "accepted";
      lockSlot(db, slot, "booking", b.id);
    } else {
      b.status = "declined";
    }
    save(db);
    return Promise.resolve(clone(b));
  }

  function bookingCancel(id) {
    var db = getDb();
    var acc = requireUser(db);
    var b = null;
    db.bookings.forEach(function (x) { if (x.id === id) b = x; });
    if (!b || b.club_id !== acc.id) fail("That ground request could not be found.", "404");
    if (b.status !== "pending") fail("Only pending requests can be cancelled.", "P0001");
    db.bookings = db.bookings.filter(function (x) { return x.id !== id; });
    save(db);
    return Promise.resolve(true);
  }

  /* --------------------------------------------------------------- payments */

  function applyPlan(db, clubId, planId) {
    var plan = planConfig(planId);
    var days = plan && plan.days > 0 ? plan.days : 30;
    var today = todayPK();
    var existing = null;
    db.subs.forEach(function (s) { if (s.id === clubId) existing = s; });
    if (existing) {
      var base = existing.until > today ? existing.until : today;
      existing.plan = planId;
      existing.until = addDays(base, days);
    } else {
      db.subs.push({ id: clubId, plan: planId, until: addDays(today, days) });
    }
  }

  function paymentCreate(payload) {
    var db = getDb();
    var acc = requireUser(db);
    if (!clubOf(db, acc.id)) fail("Create your club or ground profile first.", "404");
    var plan = planConfig(payload.plan);
    if (!plan || plan.id === "free" || plan.days <= 0) fail("Choose Starter or Pro to continue.", "23514");
    var amount = Number(payload.amount);
    if (!Number.isInteger(amount) || amount !== plan.price) fail("Amount does not match the current plan price.", "23514");
    var txn = String(payload.txn == null ? "" : payload.txn).trim();
    var sender = String(payload.sender == null ? "" : payload.sender).trim();
    if (txn.length < 6 || txn.length > 60) fail("Enter the transaction ID from your payment confirmation (6+ characters).", "23514");
    if (sender.length < 7) fail("Enter the number you paid from.", "23514");
    var upper = txn.toUpperCase();
    for (var i = 0; i < db.payments.length; i++) {
      if (String(db.payments[i].txn).trim().toUpperCase() === upper) fail("That transaction ID has already been submitted.", "23505");
    }
    var p = { id: uuid(), club_id: acc.id, plan: plan.id, amount: amount, txn: txn, sender: sender, status: "pending", created_at: nowISO() };
    // Local demo only: there is no admin queue in the browser preview, so
    // demo payments activate instantly. Live payments always wait for admin.
    p.status = "approved";
    applyPlan(db, acc.id, plan.id);
    db.payments.push(p);
    save(db);
    return Promise.resolve(clone(p));
  }

  function paymentReview(id, status) {
    var db = getDb();
    var acc = requireUser(db);
    if (!isAdminAcc(acc)) fail("Only the site admin can review payments.", "42501");
    if (status !== "approved" && status !== "rejected") fail("Unknown review status.", "23514");
    var p = null;
    db.payments.forEach(function (x) { if (x.id === id) p = x; });
    if (!p) fail("That payment could not be found.", "404");
    if (p.status !== "pending") fail("This payment has already been reviewed.", "P0001");
    p.status = status;
    if (status === "approved") applyPlan(db, p.club_id, p.plan);
    save(db);
    return Promise.resolve(clone(p));
  }

  /* ---------------------------------------------------------------- results */

  function resultSave(existingId, payload) {
    var db = getDb();
    var acc = requireUser(db);
    var ch = null;
    db.challenges.forEach(function (c) { if (c.id === payload.challenge_id) ch = c; });
    if (existingId) {
      var existing = null;
      db.results.forEach(function (r) { if (r.id === existingId) existing = r; });
      if (!existing) fail("That result could not be found.", "404");
      if (existing.challenge_id !== payload.challenge_id) fail("The match of a result cannot be changed.", "42501");
      ch = null;
      db.challenges.forEach(function (c) { if (c.id === existing.challenge_id) ch = c; });
    }
    if (!ch) fail("Match not found.", "23503");
    if (ch.status !== "accepted") fail("Results can only be added for accepted matches.", "42501");
    if (ch.from_club !== acc.id && ch.to_club !== acc.id) fail("Only the two clubs in a match can add its result.", "42501");

    var a = Number(payload.from_goals), b = Number(payload.to_goals);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || a > 99 || b < 0 || b > 99) fail("Enter a score between 0 and 99 for both teams.", "23514");
    var scorers = String(payload.scorers == null ? "" : payload.scorers).trim().slice(0, 240);
    var motm = String(payload.motm == null ? "" : payload.motm).trim().slice(0, 80);
    var now = nowISO();

    if (existingId) {
      var row = null;
      db.results.forEach(function (r) { if (r.id === existingId) row = r; });
      row.from_goals = a; row.to_goals = b; row.scorers = scorers; row.motm = motm; row.updated_at = now; row.entered_by = acc.id;
      save(db);
      return Promise.resolve(clone(row));
    }
    for (var i = 0; i < db.results.length; i++) {
      if (db.results[i].challenge_id === ch.id) fail("A result already exists for this match. Refresh and edit it.", "23505");
    }
    var md = null;
    (db.match_details || []).forEach(function (d) { if (d.challenge_id === ch.id) md = d; });
    var slot = slotOf(db, ch.slot_id);
    var res = {
      id: uuid(), challenge_id: ch.id, from_club: ch.from_club, to_club: ch.to_club,
      day: md && md.day ? md.day : (slot ? slot.day : todayPK()),
      from_goals: a, to_goals: b, scorers: scorers, motm: motm,
      entered_by: acc.id, created_at: now, updated_at: now
    };
    db.results.push(res);
    if (md && md.status === "ground_finalised") {
      md.status = "result_recorded";
      md.updated_at = now;
    }
    save(db);
    return Promise.resolve(clone(res));
  }

  /* --------------------------------------------- Match AI finalisation flow */

  function requireAccepted(db, acc, challengeId) {
    var ch = challengeOf(db, challengeId);
    if (!ch) fail("That match could not be found.", "404");
    if (ch.status !== "accepted") fail("Only accepted matches can be finalised.", "P0001");
    if (ch.from_club !== acc.id && ch.to_club !== acc.id) fail("Only the two clubs in this match can finalise it.", "42501");
    return ch;
  }

  function validImageOrEmpty(v, label, max) {
    var s = String(v == null ? "" : v);
    if (!s) return "";
    if (!/^data:image\/(png|jpe?g|webp);base64,/i.test(s)) fail(label + " must be a PNG, JPG or WebP image.", "23514");
    if (s.length > (max || 400000)) fail(label + " is too large. Use a smaller image.", "23514");
    return s;
  }

  function cleanPlayers(list, label) {
    if (!Array.isArray(list)) return [];
    if (list.length > 18) fail(label + " can have at most 18 players.", "23514");
    return list.map(function (p) {
      p = p && typeof p === "object" ? p : {};
      return {
        name: String(p.name == null ? "" : p.name).trim().slice(0, 40),
        position: String(p.position == null ? "" : p.position).trim().slice(0, 12),
        photo: validImageOrEmpty(p.photo, label + " player photo", 250000)
      };
    }).filter(function (p) { return p.name; });
  }

  function findDetails(db, challengeId) {
    var found = null;
    (db.match_details || []).forEach(function (d) { if (d.challenge_id === challengeId) found = d; });
    return found;
  }

  function matchesSave(payload) {
    var db = getDb();
    var acc = requireUser(db);
    var ch = requireAccepted(db, acc, payload && payload.challenge_id);
    var md = findDetails(db, ch.id);
    var now = nowISO();
    if (!md) {
      md = {
        challenge_id: ch.id, team_a_name: "", team_a_logo: "", team_a_phone: "", team_a_location: "",
        team_b_name: "", team_b_logo: "", team_b_phone: "", team_b_location: "",
        preferred_day: "", preferred_time: "", ground_name: "", ground_address: "", day: "", time: "",
        slot_id: null, ground_price: "", price_original: 0, price_final: 0, discount_pct: 0,
        squad_a: [], squad_b: [], status: "details", created_at: now, updated_at: now
      };
      db.match_details.push(md);
    }
    var texts = {
      team_a_name: 60, team_a_location: 100, team_b_name: 60, team_b_location: 100,
      preferred_day: 10, preferred_time: 5
    };
    Object.keys(texts).forEach(function (k) {
      if (payload[k] !== undefined) md[k] = String(payload[k] == null ? "" : payload[k]).trim().slice(0, texts[k]);
    });
    if (payload.team_a_logo !== undefined) md.team_a_logo = validImageOrEmpty(payload.team_a_logo, "Team A logo");
    if (payload.team_b_logo !== undefined) md.team_b_logo = validImageOrEmpty(payload.team_b_logo, "Team B logo");
    if (payload.team_a_phone !== undefined) {
      var pa = normalizePhone(payload.team_a_phone);
      if (!pa) fail("Team A needs a valid Pakistani phone number, like 0300 1234567.", "23514");
      md.team_a_phone = pa;
    }
    if (payload.team_b_phone !== undefined) {
      var pb = normalizePhone(payload.team_b_phone);
      if (!pb) fail("Team B needs a valid Pakistani phone number, like 0300 1234567.", "23514");
      md.team_b_phone = pb;
    }
    if (payload.squad_a !== undefined) md.squad_a = cleanPlayers(payload.squad_a, "Team A squad");
    if (payload.squad_b !== undefined) md.squad_b = cleanPlayers(payload.squad_b, "Team B squad");
    if (md.status === "details") {
      var ready = md.team_a_name && md.team_b_name && md.team_a_phone && md.team_b_phone && md.team_a_location && md.team_b_location;
      if (ready) md.status = "teams_ready";
    }
    if (payload.status === "squads_ready" || (md.status === "ground_finalised" && (md.squad_a.length || md.squad_b.length))) {
      if (md.status === "ground_finalised" || md.status === "squads_ready") md.status = "squads_ready";
    }
    md.updated_at = now;
    save(db);
    return Promise.resolve(clone(md));
  }

  function matchesFinalize(payload) {
    payload = payload || {};
    var db = getDb();
    var acc = requireUser(db);
    var ch = requireAccepted(db, acc, payload.challenge_id);
    var plan = requirePaid(db, acc, "finalise match grounds");
    var md = findDetails(db, ch.id);
    var now = nowISO();
    if (!md) {
      md = {
        challenge_id: ch.id, team_a_name: "", team_a_logo: "", team_a_phone: "", team_a_location: "",
        team_b_name: "", team_b_logo: "", team_b_phone: "", team_b_location: "",
        preferred_day: "", preferred_time: "", ground_name: "", ground_address: "", day: "", time: "",
        slot_id: null, ground_price: "", price_original: 0, price_final: 0, discount_pct: 0,
        squad_a: [], squad_b: [], status: "details", created_at: now, updated_at: now
      };
      db.match_details.push(md);
    }

    var teamKeys = ["team_a_name", "team_a_logo", "team_a_location", "team_b_name", "team_b_logo", "team_b_location", "preferred_day", "preferred_time"];
    teamKeys.forEach(function (k) { if (payload[k] !== undefined) md[k] = String(payload[k] == null ? "" : payload[k]).trim().slice(0, k.indexOf("logo") !== -1 ? 400000 : 100); });
    if (payload.team_a_phone !== undefined) { var pa = normalizePhone(payload.team_a_phone); if (!pa) fail("Team A needs a valid phone number.", "23514"); md.team_a_phone = pa; }
    if (payload.team_b_phone !== undefined) { var pb = normalizePhone(payload.team_b_phone); if (!pb) fail("Team B needs a valid phone number.", "23514"); md.team_b_phone = pb; }
    if (payload.team_a_logo !== undefined) md.team_a_logo = validImageOrEmpty(payload.team_a_logo, "Team A logo");
    if (payload.team_b_logo !== undefined) md.team_b_logo = validImageOrEmpty(payload.team_b_logo, "Team B logo");

    var discount = Math.max(0, Math.min(50, Number(plan.groundDiscountPct) || 0));
    var slot = null, ground = null, day, time, groundName, groundAddress, groundPrice, priceOriginal;
    if (payload.slot_id) {
      slot = slotOf(db, payload.slot_id);
      if (!slot) fail("That ground slot no longer exists — ask Match AI to search again.", "404");
      if (slot.taken) fail("That ground slot was just taken. Ask Match AI to find another free slot.", "P0001");
      ground = clubOf(db, slot.club_id);
      if (!ground || ground.kind !== "ground") fail("That ground slot could not be found.", "404");
      day = slot.day; time = slot.time.slice(0, 5);
      groundName = ground.name; groundAddress = ground.address || ground.city || configCity();
      groundPrice = ground.price || "";
      priceOriginal = Number(String(groundPrice).replace(/[^0-9.]/g, "")) || 0;
      lockSlot(db, slot, null, null);
      db.bookings.push({
        id: uuid(), club_id: ch.from_club, ground_id: ground.id, slot_id: slot.id,
        message: "Ground finalised by Match AI for " + (md.team_a_name || "challenger") + " vs " + (md.team_b_name || "host") + ".",
        status: "accepted", discount_pct: discount, created_at: now
      });
    } else {
      day = String(payload.day || "").slice(0, 10);
      time = String(payload.time || "").slice(0, 5);
      groundName = String(payload.ground_name || "").trim().slice(0, 80);
      groundAddress = String(payload.ground_address || "").trim().slice(0, 120);
      groundPrice = String(payload.ground_price || "").trim().slice(0, 40);
      priceOriginal = Math.max(0, Number(payload.price_original) || 0);
      if (!groundName || !groundAddress) fail("Choose a Sialkot ground to finalise.", "23514");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < todayPK()) fail("Choose today or a future match date.", "23514");
      if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) fail("Choose a valid kick-off time.", "23514");
      if (!priceOriginal) priceOriginal = Number(String(groundPrice).replace(/[^0-9.]/g, "")) || 0;
    }
    var priceFinal = discount > 0 && priceOriginal > 0 ? Math.round(priceOriginal * (1 - discount / 100)) : priceOriginal;
    md.ground_name = groundName;
    md.ground_address = groundAddress;
    md.day = day;
    md.time = time;
    md.slot_id = slot ? slot.id : null;
    md.ground_price = groundPrice;
    md.price_original = priceOriginal;
    md.price_final = priceFinal;
    md.discount_pct = discount;
    md.status = "ground_finalised";
    md.updated_at = now;
    save(db);
    return Promise.resolve(clone(md));
  }

  /* --------------------------------------------------------------- payments */

  return {
    IDS: IDS,
    SEED_ACCOUNTS: [
      { label: "Sialkot United (Pro club)", email: "demo.club@matchfinder.pk" },
      { label: "Jinnah Stadium (Ground)", email: "demo.ground@matchfinder.pk" }
    ],
    SEED_PASSWORD: SEED_PASSWORD,
    reset: reset,
    auth: { signUp: signUp, signIn: signIn, signOut: signOut, getUser: getUser, resetPassword: resetPassword, updatePassword: updatePassword },
    clubs: { createProfile: createProfile, updateMine: updateMine, updatePhone: updatePhone },
    board: { load: boardLoad },
    me: { load: meLoad },
    contacts: { get: contactsGet },
    slots: { create: slotCreate, update: slotUpdate, remove: slotRemove },
    challenges: { create: challengeCreate, respond: challengeRespond, cancel: challengeCancel },
    bookings: { create: bookingCreate, respond: bookingRespond, cancel: bookingCancel },
    payments: { create: paymentCreate, review: paymentReview },
    results: { save: resultSave },
    matches: { save: matchesSave, finalize: matchesFinalize }
  };
})();
