/* Terrapin — a simple, private daily weight tracker.
   Everything is stored on this device only (localStorage). No accounts, no server. */
(function () {
  'use strict';

  // The beta copy (eddiedemo.github.io/terrapin-beta) keeps its own data: every GitHub Pages site shares one
  // browser storage, so the beta must never read or write the real app's. It starts from a copy of it.
  var LIVE_KEY = 'purpleturtle.v1'; // kept from the app's old name so existing weigh-ins carry over
  var IS_BETA = /\/terrapin-beta\//.test(location.pathname);
  var KEY = IS_BETA ? 'purpleturtle.beta.v1' : LIVE_KEY;
  var VERSION = '2.89';
  if (IS_BETA) { try { if (!localStorage.getItem(KEY) && localStorage.getItem(LIVE_KEY)) { localStorage.setItem(KEY, localStorage.getItem(LIVE_KEY)); localStorage.setItem(KEY + '.copied', new Date().toISOString()); } } catch (e) {} }
  var LB = 0.45359237;          // kg per lb
  var KCAL_PER_KG = 7700;       // approx. energy in 1 kg of body-weight change
  var KCAL_RANGE = [5000, 7700]; // energy in 1 kg of weight change: lower when part of it is muscle, water and glycogen, higher when it's mostly fat
  function kcalRange(kgWeek) { var r = KCAL_RANGE.map(function (k) { return Math.round(Math.abs(kgWeek) * k / 7 / 10) * 10; }); return r[0] === r[1] ? r[0].toLocaleString('en-GB') : r[0].toLocaleString('en-GB') + '–' + r[1].toLocaleString('en-GB'); } // the same range everywhere
  var ALPHA = 0.1;
  var BETA = 0.05;              // faster trend: how quickly it learns your direction              // trend smoothing: how much say each new weigh-in gets

  // ======================================================================
  // State
  // ======================================================================
  function defaults() {
    return { v: 1, profile: null, theme: 'auto', tone: 'calm', weights: [], skipped: '', ui: { range: '1m', section: 'weight' } };
  }
  var S = load();
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var s = JSON.parse(raw), d = defaults();
        s.weights = Array.isArray(s.weights) ? s.weights : [];
        s.ui = Object.assign(d.ui, s.ui || {});
        // 2.36: the old Your bests period now scopes the whole Trophies tab, so start everyone on All time once
        if (!s.ui.scope236) { s.ui.bestWin = 'all'; s.ui.scope236 = 1; }
        s.ui.bestEx = null; s.ui.bestWin = 'all'; s.ui.volKind = 'cycle'; s.ui.volSel = null; s.ui.exVolSel = null; // Trophies filters last one visit, so you never come back to a filter you forgot
        if (s.training && planIds(s.training)) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }
        s.theme = s.theme || 'auto';
        s.tone = s.tone || 'calm';
        if (s.gymStd === 'off') s.gymStd = s.dotsSex === 'm' || s.dotsSex === 'f' ? s.dotsSex : null; // 2.67: benchmarks can't be switched off; DOTS's choice carries over, otherwise Lifts asks again
        return s;
      }
    } catch (e) {}
    return defaults();
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) { toast('Couldn’t save on this device', 'err'); }
    if (S.ui && !S.ui.persistAsked) askPersist();
  }

  // ======================================================================
  // Dates & numbers
  // ======================================================================
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function pad(n) { return String(n).padStart(2, '0'); }
  function todayISO() { var t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); }
  function dn(iso) { var p = iso.split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5); }
  function isoOf(n) { var t = new Date(n * 864e5); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()); }
  function fmtDay(iso, dow) {
    var p = iso.split('-'), t = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return (dow ? DAYS[t.getUTCDay()] + ' ' : '') + t.getUTCDate() + ' ' + MONTHS[t.getUTCMonth()];
  }
  function num(v) { var x = parseFloat(String(v).replace(',', '.')); return isNaN(x) ? null : x; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function units() { return S.profile ? S.profile.units : 'kg'; }

  // ---- Units: everything is stored in kg; shown in the person's units ----
  function toLb(kg) { return kg / LB; }
  function stParts(kg) {
    var lb = toLb(kg), st = Math.floor(lb / 14), rem = Math.round((lb - st * 14) * 10) / 10;
    if (rem >= 14) { st++; rem = 0; }
    return { st: st, lb: rem };
  }
  function fmtW(kg, u) {
    u = u || units();
    if (u === 'lb') return toLb(kg).toFixed(1) + ' lb';
    if (u === 'st') { var p = stParts(kg); return p.st + ' st ' + p.lb.toFixed(1) + ' lb'; }
    return kg.toFixed(1) + ' kg';
  }
  function bigW(kg) { // hero number: big digits, small units
    var u = units();
    if (u === 'lb') return toLb(kg).toFixed(1) + '<small>lb</small>';
    if (u === 'st') { var p = stParts(kg); return '<span>' + p.st + '<small>st</small></span><span>' + p.lb.toFixed(1) + '<small>lb</small></span>'; }
    return kg.toFixed(1) + '<small>kg</small>';
  }
  function fmtDelta(kg) { // a change, always in kg or lb
    var u = units();
    return u === 'kg' ? Math.abs(kg).toFixed(1) + ' kg' : Math.abs(toLb(kg)).toFixed(1) + ' lb';
  }
  function fmtPace(kgPerWeek) {
    return units() === 'kg' ? kgPerWeek + ' kg/wk' : (Math.round(toLb(kgPerWeek) * 10) / 10) + ' lb/wk';
  }

  // ======================================================================
  // Trend maths
  // ======================================================================
  // Exponentially smoothed trend: each weigh-in moves the trend 10% of the way towards it.
  // After a gap of n days the step is 1-(0.9^n), so missed days don't make the trend lag.
  // Warm start: rather than hanging everything on the first weigh-in (a watery day would skew the first fortnight),
  // the trend starts at the average of your first 7 days, and the faster line starts with the direction those days show.
  // Until you have 7 days, it uses what's there, so the start settles during week one. After that the trend only looks back.
  function warmStart(ws) {
    var d0 = dn(ws[0].d), fit = function (days) {
      var pts = ws.filter(function (w) { return dn(w.d) - d0 <= days; }), n = pts.length, mx = 0, my = 0, sxx = 0, sxy = 0;
      pts.forEach(function (w) { mx += dn(w.d) - d0; my += w.kg; }); mx /= n; my /= n;
      pts.forEach(function (w) { var x = dn(w.d) - d0 - mx; sxx += x * x; sxy += x * (w.kg - my); });
      return { mx: mx, my: my, sxx: sxx, slope: sxx > 0 ? sxy / sxx : 0 };
    };
    var lv = fit(6), dr = fit(13);
    // Direction from the first fortnight, shrunk towards "steady" when there's little to go on,
    // so a noisy first week can't fake a trend (the factor is about 0.3 after one week, 0.8 after two).
    var b = dr.slope * dr.sxx / (dr.sxx + 56);
    b = Math.max(-0.15, Math.min(0.15, b)); // and never more than about 1 kg a week either way
    return { t: lv.my, L: lv.my - b * lv.mx, b: b };
  }
  function series() {
    var ws = S.weights.slice().sort(function (a, b) { return a.d < b.d ? -1 : 1; });
    var out = [], t = null, prev = null, L = null, b = 0;
    var ws0 = ws.length ? warmStart(ws) : null;
    ws.forEach(function (w) {
      var d = dn(w.d);
      if (t == null) { t = ws0.t; L = ws0.L; b = ws0.b; }
      else {
        var gap = Math.max(1, d - prev), a = 1 - Math.pow(1 - ALPHA, gap);
        t += a * (w.kg - t);
        // Faster-reacting (lag-corrected) trend: also tracks direction (b = kg per day),
        // so it expects the change instead of trailing behind it.
        var Lp = L + b * gap, Ln = Lp + a * (w.kg - Lp);
        b += BETA * ((Ln - L) / gap - b);
        L = Ln;
      }
      prev = d;
      out.push({ d: w.d, n: d, kg: w.kg, t: t, f: L });
    });
    return out;
  }
  // Where your target line starts: your trend on the day you set your goal (or your first weigh-in). Every view uses the same one.
  function paceAnchor(m) {
    var p = S.profile, x = m.first;
    if (p.since) { var d = dn(p.since); if (d > x && d <= m.today) x = d; }
    var t = trendAt(m.sr, x); if (t == null) t = m.sr[0].t;
    return { n: x, t: t, d: isoOf(x) };
  }
  function paceAt(m, A, n) { var p = S.profile, dir = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0; return A.t + dir * p.pace / 7 * (n - A.n); }
  function trendAt(sr, day) { var v = null; for (var i = 0; i < sr.length && sr[i].n <= day; i++) v = sr[i].t; return v; }
  // Pace for forecasts: a Theil–Sen line through the last 28 days of weigh-ins. Its slope is the middle of the slopes
  // between every pair of weigh-ins, so one odd day can't tilt it; its level is where that line says you are today,
  // with no lag (the smoothed trend trails a steady change by about 9 days). It also gives a likely range for the
  // slope (Sen's method at 90%, which in testing on realistic, imperfect weigh-ins catches the true date about 80% of the time).
  function robustFit(today) {
    var ws = S.weights.map(function (w) { return { n: dn(w.d), kg: w.kg }; }).filter(function (w) { return w.n > today - 28 && w.n <= today; }).sort(function (a, b) { return a.n - b.n; });
    var n = ws.length; if (n < 8 || ws[n - 1].n - ws[0].n < 10) return null;
    var sl = [];
    for (var i = 0; i < n; i++) for (var j = i + 1; j < n; j++) if (ws[j].n !== ws[i].n) sl.push((ws[j].kg - ws[i].kg) / (ws[j].n - ws[i].n));
    sl.sort(function (a, b) { return a - b; });
    var med = function (a) { var k = a.length >> 1; return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; };
    var slope = med(sl), level = med(ws.map(function (w) { return w.kg - slope * (w.n - today); }));
    var N = sl.length, C = 1.645 * Math.sqrt(n * (n - 1) * (2 * n + 5) / 18);
    var lo = sl[Math.max(0, Math.floor((N - C) / 2))], hi = sl[Math.min(N - 1, Math.ceil((N + C) / 2))];
    return { slope: slope, level: level, lo: lo, hi: hi, n: n };
  }
  // When you'd reach a goal: the middle estimate, and the likely earliest and latest (null when the slow end never gets there)
  function goalETA(m, goal) {
    if (goal == null || m.ratePerDay == null) return null;
    var base = m.level != null ? m.level : m.now, dist = goal - base;
    if (dist * m.ratePerDay <= 0 || Math.abs(m.ratePerDay) < 1e-6) return null;
    var mid = dist / m.ratePerDay, cand = [];
    if (m.rateLo != null) [m.rateLo, m.rateHi].forEach(function (rr) { if (dist * rr > 0) cand.push(dist / rr); });
    var early = cand.length ? Math.min.apply(null, cand.concat(mid)) : null, late = cand.length === 2 ? Math.max.apply(null, cand) : null;
    return { mid: mid, early: early, late: late };
  }
  function fmtRange(d1, d2) { // "10–27 Feb", "28 Feb – 13 Mar", or "10 Feb or later"
    var a = new Date(isoOf(d1) + 'T12:00:00Z');
    if (d2 == null) return a.getUTCDate() + ' ' + MONTHS[a.getUTCMonth()] + ' or later';
    var b = new Date(isoOf(d2) + 'T12:00:00Z');
    if (a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()) return a.getUTCDate() + '–' + b.getUTCDate() + ' ' + MONTHS[b.getUTCMonth()];
    return a.getUTCDate() + ' ' + MONTHS[a.getUTCMonth()] + ' – ' + b.getUTCDate() + ' ' + MONTHS[b.getUTCMonth()];
  }
  function model() {
    var sr = series(); if (!sr.length) return null;
    var today = dn(todayISO()), first = sr[0].n, last = sr[sr.length - 1];
    var now = last.t;
    var wkAgo = trendAt(sr, today - 7);
    var weekChange = wkAgo != null && today - first >= 7 ? now - wkAgo : null;
    // Calorie estimate: needs two weeks of data; skips the first week (early water loss).
    var kcal = null, ratePerDay = null, level = null, rateLo = null, rateHi = null;
    var fit = today - first >= 14 ? robustFit(today) : null;
    if (fit) { ratePerDay = fit.slope; level = fit.level; rateLo = fit.lo; rateHi = fit.hi; kcal = Math.round(-ratePerDay * KCAL_PER_KG / 50) * 50; }
    else if (weekChange != null) ratePerDay = weekChange / 7; // the first fortnight: a rough pace, no forecast range
    return { sr: sr, today: today, first: first, now: now, weekChange: weekChange, kcal: kcal, ratePerDay: ratePerDay, level: level, rateLo: rateLo, rateHi: rateHi, todayEntry: sr.filter(function (x) { return x.n === today; })[0] };
  }

  // ======================================================================
  // UI helpers
  // ======================================================================
  // The Terrapin mark: circles and straight lines only, on a 1-unit grid (origin at the shell's centre).
  // Shell R 13 · waves r 12 rise and r 4 fall every 12 · neck 1:2 · throat 45° · chin r 4 · corner r ½ · eye r ¾. Eye is a hole (evenodd).
  // Sized by height; the width follows the drawing's proportions.
  var T_VB = [-13.05, -13.1, 29.15, 12.15], T_AR = T_VB[2] / T_VB[3];
  var T_D = 'M-12.961 -1A13 13 0 0 1 10.177 -8.089L15.276 -10.638A0.5 0.5 0 0 1 16 -10.191L16 -7.657A4 4 0 0 1 14.828 -4.828L11 -1A4 4 0 0 1 7.093 -4.14A12 12 0 0 1 -1 -1A4 4 0 0 1 -4.907 -4.14A12 12 0 0 1 -12.961 -1ZM14.75 -7.5A0.75 0.75 0 1 0 13.25 -7.5A0.75 0.75 0 1 0 14.75 -7.5Z';
  function turtle(h) {
    var w = (h * T_AR).toFixed(1);
    return '<svg class="turtle" width="' + w + '" height="' + h + '" viewBox="' + T_VB.join(' ') + '" aria-hidden="true"><path d="' + T_D + '" fill="currentColor" fill-rule="evenodd"/></svg>';
  }
  // Header lockup: the mark is optically matched to the capital P (6% taller than cap height, waterline on the baseline)
  function lockup() { return '<span class="mark">' + turtle(17) + '</span>Terrapin'; } // mark height = 22px × Hubot cap height (0.729) × 1.06
  var I = {
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/></svg>',
    share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4"/><path d="M6 11H5.5A1.5 1.5 0 0 0 4 12.5v6A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-6a1.5 1.5 0 0 0-1.5-1.5H18"/></svg>',
    fwd: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    medal: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="14" r="6"/><path d="M8.5 3h7l-2 5.5h-3z"/><path d="M12 11.5l.9 1.8 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z"/></svg>',
    barbell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12h19"/><rect x="5" y="6.5" width="3" height="11" rx="1"/><rect x="16" y="6.5" width="3" height="11" rx="1"/><path d="M3 9.5v5M21 9.5v5"/></svg>',
    stack: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="15.5" width="16" height="4" rx="2"/><rect x="6" y="10.5" width="12" height="4" rx="2"/><rect x="8" y="5.5" width="8" height="4" rx="2"/></svg>',
    trophy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>',
    scale: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M8.5 8.5a5 5 0 0 1 7 0"/><path d="M12 9.5l1.2-1.6"/></svg>',
    dumbbell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.6" r="0.6"/></svg>'
  };
  // Weight input in the person's units (two boxes for stones & pounds)
  // The unit suffix in a weight box. With opts.pick it becomes a pill over a native picker,
  // so tapping "kg ⌄" opens the phone's own list of kg / st & lb / lb.
  var UNIT_OPTS = [['kg', 'kg'], ['st', 'st & lb'], ['lb', 'lb']];
  function unitTag(text, u, pick) {
    if (!pick) return '<span class="u">' + text + '</span>';
    var name = u === 'kg' ? 'kilograms' : u === 'lb' ? 'pounds' : 'stones and pounds';
    return '<label class="u upick"><span>' + text + '</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>' +
      '<select data-change="unitPick" data-scope="' + pick + '" aria-label="Units: ' + name + '. Change units">' +
      UNIT_OPTS.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === u ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
  }
  function wInput(id, kg, opts) {
    opts = opts || {};
    var u = opts.units || units(), cls = 'wbox' + (opts.size ? ' ' + opts.size : '') + (opts.pick ? ' haspick' : ''), strong = opts.strong ? ' strong' : '';
    var ph = opts.placeholder;
    if (u === 'st') {
      var p = kg != null ? stParts(kg) : null, pp = ph != null ? stParts(ph) : null;
      return '<div class="wrow">' +
        '<div class="' + cls + ' pair"><input id="' + id + '-st" class="' + strong + '" type="number" inputmode="numeric" step="1" aria-label="Stones" value="' + (p ? p.st : '') + '" placeholder="' + (pp ? pp.st : '') + '"><span class="u">st</span></div>' +
        '<div class="' + cls + ' pair"><input id="' + id + '-lb" class="' + strong + '" type="number" inputmode="decimal" step="0.1" aria-label="Pounds" value="' + (p ? p.lb : '') + '" placeholder="' + (pp ? pp.lb : '') + '">' + unitTag('lb', u, opts.pick) + '</div></div>';
    }
    var v = kg != null ? (u === 'lb' ? toLb(kg).toFixed(1) : kg.toFixed(1)) : '';
    var pv = ph != null ? (u === 'lb' ? toLb(ph).toFixed(1) : ph.toFixed(1)) : '0.0';
    return '<div class="' + cls + '"><input id="' + id + '" class="' + strong + '" type="number" inputmode="decimal" step="0.1" aria-label="' + (opts.label || 'Weight') + ' in ' + (u === 'lb' ? 'pounds' : 'kilograms') + '" value="' + v + '" placeholder="' + pv + '">' + unitTag(u, u, opts.pick) + '</div>';
  }
  function readW(id, u) {
    u = u || units();
    if (u === 'st') {
      var a = document.getElementById(id + '-st'), b = document.getElementById(id + '-lb');
      if (!a) return null;
      var st = num(a.value), lb = num(b.value);
      if (st == null && lb == null) return null;
      return ((st || 0) * 14 + (lb || 0)) * LB;
    }
    var el = document.getElementById(id); if (!el) return null;
    var v = num(el.value); if (v == null) return null;
    return u === 'lb' ? v * LB : v;
  }
  function seg(act, opts, cur, big) {
    return '<div class="seg' + (big ? ' big' : '') + '" role="group">' + opts.map(function (o) {
      return '<button type="button" data-act="' + act + '" data-v="' + o[0] + '" aria-pressed="' + (String(cur) === String(o[0])) + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  // A simple bottom sheet: an explanation ("Got it"), or a question with opts.ok / opts.onOk and a Cancel
  function sheet(title, html, opts) {
    var back = document.createElement('div'); back.className = 'sheet-back';
    var btns = opts && opts.list ? '<button type="button" class="btn secondary" data-close>' + esc(opts.closeLabel || 'Cancel') + '</button>' : opts ? '<div class="sheet-btns"><button type="button" class="btn' + (opts.danger ? ' btn-danger' : '') + '" data-ok>' + esc(opts.ok) + '</button>' + (opts.alt ? '<button type="button" class="btn secondary' + (opts.altPlain ? '' : ' danger') + '" data-alt>' + esc(opts.alt) + '</button>' : '') + '<button type="button" class="btn secondary" data-close>' + esc(opts.cancel || 'Cancel') + '</button></div>'
      : '<button type="button" class="btn secondary" data-close>Got it</button>';
    back.innerHTML = '<div class="sheet' + (opts ? ' ask' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' + (opts && opts.head ? opts.head : '<h2 class="sheet-title">' + esc(title) + '</h2>') + '<div class="sheet-body">' + html + '</div>' + btns + '</div>';
    function close() { back.classList.add('out'); setTimeout(function () { back.remove(); }, 200); }
    back.addEventListener('click', function (e) {
      var pk = e.target.closest('[data-pick]');
      if (e.target === back || e.target.hasAttribute('data-close')) close();
      else if (e.target.hasAttribute('data-ok')) { if (opts.check && !opts.check(back)) return; close(); opts.onOk(back); } // check: stay open when something's missing
      else if (e.target.hasAttribute('data-alt')) { close(); opts.onAlt(); }
      else if (pk && opts && opts.onPick) { close(); opts.onPick(pk.getAttribute('data-pick')); }
    });
    tidyText(back); document.body.appendChild(back); requestAnimationFrame(function () { back.classList.add('in'); });
    (back.querySelector('.pickrow.on') || back.querySelector(opts && !opts.list ? '[data-ok]' : '[data-close]')).focus({ preventScroll: true }); // open at the top, not scrolled to the button
    back.querySelector('.sheet').scrollTop = 0;
  }
  var toastT;
  function toastUndo(m, undo) { // a toast you can take back for a few seconds
    var t = document.getElementById('toast'); t.innerHTML = '<span>' + esc(m) + '</span><button type="button" class="toast-undo">Undo</button>'; t.className = 'toast has-act'; t.hidden = false;
    t.querySelector('.toast-undo').onclick = function () { clearTimeout(toastT); t.hidden = true; undo(); };
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 5000);
  }
  function toast(m, kind) { var t = document.getElementById('toast'); t.textContent = m; t.className = 'toast' + (kind ? ' ' + kind : ''); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 2400); }
  function validKg(kg) { return kg != null && kg >= 25 && kg <= 320; }
  function upsert(iso, kg) {
    kg = Math.round(kg * 100) / 100;
    var e = S.weights.filter(function (w) { return w.d === iso; })[0];
    if (e) e.kg = kg; else S.weights.push({ d: iso, kg: kg });
  }

  // ======================================================================
  // Screens
  // ======================================================================
  var app = document.getElementById('app');
  var screen = 'home', promptMode = 'daily', form = null;

  // ---------------- Setup ----------------
  function setupForm() { return { name: '', units: 'kg', kg: null, goal: 'lose', target: null, pace: 0.5, gym: false }; }
  // Maintaining: an optional weight to stay around, give or take a tolerance (the band on your chart)
  function maintainFields(id, pick, target, tol, tolAct, withSave) {
    var input = wInput(id, target, { units: form ? form.units : undefined, size: 'small', label: 'Weight to stay around', pick: pick });
    var h = '<div class="field"><label class="lbl" for="' + id + '">Weight to stay around <span class="opt">(optional)</span></label>' +
      (withSave ? '<div class="wrow"><div class="grow">' + input + '</div><button type="button" class="btn small" data-act="saveGoal">Save</button></div>' : input) + '</div>';
    h += '<div class="field"><span class="lbl">Give or take</span>' + seg(tolAct, [['0.5', tolTxt(0.5)], ['1', tolTxt(1)], ['2', tolTxt(2)]], String(tol), true) + '</div>';
    return h;
  }

  // ---------------------------------------------------------------------------------------------
  // Safe restores (2.46). Every restore or import first keeps a copy of how things were, so it can be
  // undone for a week. Restoring onto a phone that already has data merges, and keeps this phone's
  // version wherever the two disagree.
  // ---------------------------------------------------------------------------------------------
  var UNDO_KEY = KEY + '.undo';
  function snapshot(label) { try { localStorage.setItem(UNDO_KEY, JSON.stringify({ at: new Date().toISOString(), label: label, data: S })); } catch (e) {} }
  var WIPE_LABEL = 'deleting everything';
  function undoInfo() { try { var u = JSON.parse(localStorage.getItem(UNDO_KEY) || 'null'); return u && Date.now() - new Date(u.at) < 7 * 864e5 ? u : null; } catch (e) { return null; } }
  function backupLabel(fname, s) {
    var m = /(\d{4}-\d{2}-\d{2})/.exec(fname || ''); if (m) return fmtShort(m[1]) + ' backup';
    var last = (s.weights || []).reduce(function (a, w) { return w.d > a ? w.d : a; }, ''); return last ? 'backup from ' + fmtShort(last) : 'this backup';
  }
  function restorePlan(s) { // what restoring this backup onto this phone would do
    var have = {}; S.weights.forEach(function (w) { have[w.d] = w; });
    var wAdd = [], wDiff = 0; (s.weights || []).forEach(function (w) { var h = have[w.d]; if (!h) wAdd.push(w); else if (Math.abs(h.kg - w.kg) > 0.05) wDiff++; });
    var gi = s.training && (s.training.workouts || []).length ? planImport(s.training) : null;
    var names = allPlans().map(function (p) { return p.name.toLowerCase(); });
    var plans = s.training ? [s.training.plan].concat(s.training.shelf || []).filter(function (p) { return p && Array.isArray(p.workouts) && !(p.id && planById(p.id)) && names.indexOf(String(p.name || '').toLowerCase()) < 0; }) : [];
    var mine = {}; myUnits().forEach(function (u) { mine[u.id] = 1; });
    var units = (s.myUnits || []).filter(function (u) { return u && u.id && !mine[u.id]; });
    var nS = gi ? gi.add.length + gi.upgrade.length : 0;
    return { wAdd: wAdd, wDiff: wDiff, gi: gi, plans: plans, units: units, nS: nS, any: wAdd.length || nS || plans.length || units.length };
  }
  function listAnd(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  // A full backup you've just imported is itself a backup: what's in it is already safe
  function fileBackup(s, file) {
    var at = s.savedAt, m = /(\d{4}-\d{2}-\d{2})/.exec(file && file.name || '');
    if (!at && file && file.lastModified) at = new Date(file.lastModified).toISOString();
    if (!at && m) at = m[1] + 'T12:00:00.000Z';
    return at ? { at: at, ws: s.training && s.training.workouts ? s.training.workouts.length : 0, wi: (s.weights || []).length } : null;
  }
  function markImported(rec, addedS, addedW) { // after a merge: the newer of the two backups counts
    if (!rec) return;
    if (!S.backup || rec.at > S.backup.at) S.backup = rec;
    else { S.backup.ws += addedS || 0; S.backup.wi += addedW || 0; }
  }
  function restoreSheet(s, fname, rec) {
    var lab = backupLabel(fname, s), R = restorePlan(s), parts = [];
    if (R.nS) parts.push(plural(R.nS, 'session')); if (R.wAdd.length) parts.push(plural(R.wAdd.length, 'weigh-in')); if (R.plans.length) parts.push(plural(R.plans.length, 'plan')); if (R.units.length) parts.push(plural(R.units.length, 'custom unit'));
    var h = '<span class="chip">' + esc(fname || 'backup') + '</span>' +
      (R.any ? '<p class="rs-lead">Adds <b>' + listAnd(parts) + '</b>.</p>' : '<p class="rs-lead">Nothing new: everything in this backup is already here.</p>') +
      (R.wDiff ? '<p class="rs-line">' + plural(R.wDiff, 'day has', 'days have') + ' a different weigh-in on this phone. <b>Keeping this phone’s.</b></p>' : '') +
      '<p class="rs-line">Nothing on this phone is removed, and your settings stay as they are.</p>' +
      (R.any ? '<p class="hint rs-undo">You can undo this from Settings for a week.</p>' : '');
    var apply = function () {
      snapshot(lab);
      R.wAdd.forEach(function (w) { S.weights.push({ d: w.d, kg: w.kg }); }); S.weights.sort(function (a, b) { return a.d < b.d ? -1 : 1; });
      if (R.gi) applyImport(R.gi);
      if (R.plans.length) { var T = training(); R.plans.forEach(function (p) { var c = JSON.parse(JSON.stringify(p)); if (!T.plan) T.plan = c; else T.shelf.push(c); }); planIds(T); }
      R.units.forEach(function (u) { myUnits().push(u); });
      markImported(rec, R.nS, R.wAdd.length);
      save(); gymOpen = null; go(chooseScreen()); toast('Restored · ' + (parts.length ? listAnd(parts) : 'nothing new') + ' added', 'ok');
    };
    var replace = function () { // the rare case: make this phone match an old backup exactly
      sheet('Replace everything?', '<p class="rs-line">This phone will match the ' + esc(lab) + ' exactly. Anything logged since that backup is removed.</p><p class="hint rs-undo">You can undo this from Settings for a week.</p>',
        { ok: 'Replace everything', onOk: function () { snapshot(lab + ', replaced'); localStorage.setItem(KEY, JSON.stringify(s)); S = load(); if (rec) { S.backup = rec; save(); } form = null; gymOpen = null; applyTheme(); go(chooseScreen()); toast('Replaced with the ' + lab, 'ok'); } });
    };
    if (R.any) sheet('Restore from ' + lab, h + '<button type="button" class="linkbtn rs-rep" data-pick="replace">Replace everything instead</button>', { ok: 'Restore', onOk: apply, onPick: replace });
    else sheet('Restore from ' + lab, h + '<button type="button" class="linkbtn rs-rep" data-pick="replace">Replace everything instead</button>', { list: true, closeLabel: 'Close', onPick: replace });
  }
  // Ask the browser not to clear Terrapin's storage when space runs low (where it supports that)
  function askPersist() {
    if (S.ui.persistAsked || !navigator.storage || !navigator.storage.persist || !(S.weights.length || hasWorkouts())) return;
    S.ui.persistAsked = 1; save();
    navigator.storage.persist().then(function (ok) { S.ui.persisted = !!ok; save(); }).catch(function () {});
  }
  // iPhone: a Safari tab and the Home Screen app keep separate data, so steer people to the Home Screen early
  var IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function standalone() { return navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches); }
  function a2hsBanner() {
    if (!IOS || standalone() || (S.ui.a2hsHide && S.ui.a2hsHide > todayISO())) return '';
    var has = S.weights.length || hasWorkouts();
    return '<section class="a2hs"><div class="a2-t"><b>Add Terrapin to your Home Screen</b><span>' + (has ? 'Data in a Safari tab stays in Safari, so back up first, then restore it in the Home Screen app.' : 'It opens full screen, works offline and keeps your data safer.') + '</span></div>' +
      '<div class="a2-btns">' + (has ? '<button type="button" class="tintbtn" data-act="backupAll">Back up</button>' : '') + '<button type="button" class="linkbtn" data-act="a2hsHow">How?</button><button type="button" class="linkbtn soft" data-act="a2hsHide">Not now</button></div></section>';
  }
  function viewSetup() {
    var f = form;
    var h = (undoInfo() && undoInfo().label === WIPE_LABEL ? '<div class="wipe-back"><span><b>Deleted everything by mistake?</b><span class="hint">You can put it back until ' + fmtShort(isoOf(dn(undoInfo().at.slice(0, 10)) + 7)) + '.</span></span><button type="button" class="tintbtn" data-act="undoRestore">Put it back</button></div>' : '') + '<div class="intro">' + turtle(18) +
      '<h1 class="h-head">Let’s get you set up</h1>' +
      '<p class="hint lead">Takes 20 seconds. Everything stays on this phone.</p></div>';
    h += '<div class="form">';
    h += '<div class="field"><label class="lbl" for="nm">Your first name <span class="opt">(optional)</span></label><input id="nm" class="text" type="text" autocomplete="given-name" maxlength="30" value="' + esc(f.name) + '"></div>';
    h += '<div class="field"><label class="lbl" for="' + (f.units === 'st' ? 'cw-st' : 'cw') + '">Weight today</label>' + wInput('cw', f.kg, { units: f.units, strong: true, label: 'Weight today', pick: 'setup' }) + '</div>';
    h += '<div class="field"><span class="lbl">I want to</span>' + seg('setGoal', [['lose', 'Lose'], ['maintain', 'Maintain'], ['gain', 'Gain'], ['track', 'Track']], f.goal, true) + '</div>';
    if (f.goal === 'maintain') h += maintainFields('gw', 'setup', f.target, f.tol || 1, 'setTol');
    else if (f.goal === 'track') h += '<p class="hint">Just your trend and weigh-ins: no targets, no pace colours.</p>';
    else {
      h += '<div class="field"><label class="lbl" for="gw">Goal weight <span class="opt">(optional)</span></label>' + wInput('gw', f.target, { units: f.units, size: 'small', label: 'Goal weight', pick: 'setup' }) + '</div>';
      paceCtx['su-pace'] = { goal: f.goal, pace: f.pace, kg: f.kg, target: f.target, u: f.units };
      h += '<div class="field"><span class="lbl">Pace</span>' + paceControl('su-pace', paceCtx['su-pace']) + '</div>';
    }
    // The gym part is optional, and off unless asked for
    h += '<button type="button" class="optin" data-act="setGym" role="checkbox" aria-checked="' + (f.gym ? 'true' : 'false') + '"><span class="box" aria-hidden="true">' + (f.gym ? I.check : '') + '</span>' +
      '<span class="optin-text"><span class="optin-title">Include Gym Tracker</span><span class="hint">Log your workouts alongside your weight. Can be changed in settings at any time.</span></span></button>';
    h += '</div><div class="spacer"></div><div class="actions"><button type="button" class="btn" data-act="start">Start</button>' +
      '<p class="hint center">Already use Terrapin? <label class="restore">Restore a backup<input type="file" accept="application/json,.json" data-change="import" class="hidden"></label></p>' +
      (IOS && standalone() ? '<p class="hint center a2-note">Used Terrapin in Safari before? Your data’s still there. Open it in Safari, back it up, then restore it here.</p>' : '') + '</div>';
    return h;
  }
  // ---------------- Pace slider ----------------
  // Limits and recommended zones (kg per week). Zones scale with the person's weight.
  function paceLimits(goal) { return goal === 'gain' ? { min: 0.1, max: 0.5 } : { min: 0.1, max: 1.0 }; }
  function paceZone(goal, kg) {
    if (!kg) return null;
    var z = goal === 'gain' ? [kg * 0.002, kg * 0.004] : [kg * 0.005, kg * 0.01], L = paceLimits(goal);
    return [Math.max(L.min, Math.round(z[0] * 20) / 20), Math.min(L.max, Math.round(z[1] * 20) / 20)];
  }
  function clampPace(goal, v) { var L = paceLimits(goal); return Math.min(L.max, Math.max(L.min, Math.round(v * 20) / 20)); }
  function fmtDate(iso) { // adds the year when it isn't this year
    var y = iso.slice(0, 4);
    return fmtDay(iso) + (y !== todayISO().slice(0, 4) ? ' ' + y : '');
  }
  // ctx: { goal, pace, kg (current weight), target, u (units) }
  function paceReadout(ctx) {
    var u = ctx.u, v = ctx.pace;
    var amount = u === 'kg' ? v.toFixed(2).replace(/0$/, '') + ' kg' : (Math.round(toLb(v) * 10) / 10) + ' lb';
    var kcal = Math.round(v * KCAL_PER_KG / 7 / 50) * 50;
    var bits = ['≈ ' + kcal.toLocaleString('en-GB') + ' kcal a day ' + (ctx.goal === 'gain' ? 'above' : 'below') + ' maintenance'];
    if (ctx.kg && ctx.target != null && (ctx.target - ctx.kg) * (ctx.goal === 'gain' ? 1 : -1) > 0) {
      var days = Math.abs(ctx.target - ctx.kg) / (v / 7);
      bits.push('goal ' + (days > 3650 ? 'a long way off' : '≈ ' + fmtDate(isoOf(dn(todayISO()) + Math.ceil(days)))));
    }
    return '<div class="pace-big num">' + amount + ' <span>a week</span></div><div class="pace-sub">' + bits.join(' · ') + '</div>';
  }
  // Shown under the slider, so it never pushes the slider around while you drag it
  function paceNote(ctx) {
    var z = paceZone(ctx.goal, ctx.kg);
    return z && ctx.pace > z[1] + 1e-9 ? 'Faster than usually recommended' : '';
  }
  function paceControl(id, ctx) {
    var L = paceLimits(ctx.goal), z = paceZone(ctx.goal, ctx.kg), span = L.max - L.min;
    function pos(v) { return 'calc(14px + (100% - 28px) * ' + ((v - L.min) / span).toFixed(4) + ')'; }
    var lab = function (v) { return ctx.u === 'kg' ? v + ' kg' : (Math.round(toLb(v) * 10) / 10) + ' lb'; };
    var h = '<div class="pace" id="' + id + '-wrap"><div class="pace-read" id="' + id + '-read" aria-live="polite">' + paceReadout(ctx) + '</div>';
    h += '<div class="slider"><div class="base"></div>';
    if (z) h += '<div class="zone" style="left:' + pos(z[0]) + ';width:calc((100% - 28px) * ' + ((z[1] - z[0]) / span).toFixed(4) + ')"></div>';
    h += '<input id="' + id + '" type="range" min="' + L.min + '" max="' + L.max + '" step="0.05" value="' + clampPace(ctx.goal, ctx.pace) + '" data-pace="' + id + '" aria-label="Pace per week"></div>';
    h += '<div class="slider-labels"><span>' + lab(L.min) + '</span>' +
      (z ? '<span class="zl" style="left:' + pos((z[0] + z[1]) / 2) + '">Recommended</span>' : '') +
      '<span>' + lab(L.max) + '</span></div>';
    if (!z) h += '<p class="hint">Enter your weight to see the recommended range.</p>';
    else h += '<p class="pace-note" id="' + id + '-note" aria-live="polite">' + paceNote(ctx) + '</p>';
    return h + '</div>';
  }
  var paceCtx = {}; // the context each slider was drawn with, for live updates while dragging

  function captureSetup() {
    if (!form) return;
    var n = document.getElementById('nm'); if (n) form.name = n.value.trim();
    var k = readW('cw', form.units); if (k != null) form.kg = k;
    if (document.getElementById(form.units === 'st' ? 'gw-st' : 'gw')) form.target = readW('gw', form.units);
    var ps = document.getElementById('su-pace'); if (ps) form.pace = +ps.value;
  }

  // ---------------- Daily prompt ----------------
  function viewPrompt() {
    var m = model(), name = S.profile && S.profile.name;
    var edit = promptMode === 'edit', existing = m && m.todayEntry ? m.todayEntry.kg : null;
    var last = m ? m.sr[m.sr.length - 1].kg : null;
    var h = '<div class="prompt"><div class="prompt-q">' + turtle(26) +
      '<h1>' + (name ? 'Hi ' + esc(name) + ',' : 'Hi there,') + '<br><span>what’s your weight today?</span></h1>' +
      '<p class="foot tip-l only-land">Tip: weigh yourself first thing in the morning, after the loo and before breakfast.</p></div>';
    h += '<div class="prompt-a">' + wInput('tw', edit ? existing : null, { size: 'huge', strong: true, placeholder: last, label: 'Today’s weight' }) +
      '<button type="button" class="btn" data-act="saveToday">Save</button>' +
      (edit ? '<button type="button" class="textbtn" data-act="cancelPrompt">Cancel</button>' : '<button type="button" class="textbtn" data-act="skip">I haven’t weighed yet</button>') + '</div></div>';
    h += '<p class="foot center only-port">Tip: weigh yourself first thing in the morning, after the loo and before breakfast.</p>';
    return h;
  }

  // ---------------- Home ----------------
  // Portrait: one column. Landscape (WIDE): Today and Your trend side by side, a full-width
  // chart card about one screen tall, then the two insight tiles side by side.
  var WIDE = window.matchMedia ? window.matchMedia('(orientation: landscape) and (min-width: 640px)') : { matches: false };
  // The app icon (same size as the settings button) and the wordmark; today's date lives in the Today row
  // With the Gym Tracker on, a second button beside settings switches between Weight and Gym: it shows where it takes you
  function homeHeader() {
    var sw = '';
    if (S.gym) sw = S.ui.section === 'gym' ? '<button type="button" class="iconbtn" data-act="section" data-v="weight" aria-label="Weight">' + I.scale + '</button>'
      : '<button type="button" class="iconbtn" data-act="section" data-v="gym" aria-label="Gym">' + I.dumbbell + '</button>';
    return '<header class="head"><h1 class="brand appmark"><span class="appicon lvicon" aria-hidden="true"></span>Terrapin' + (IS_BETA ? '<span class="betatag">Beta ' + VERSION + '</span>' : '') + '</h1>' +
      '<div class="head-btns">' + sw + '<button type="button" class="iconbtn" data-act="settings" aria-label="Settings">' + I.gear + '</button></div></header>' + a2hsBanner();
  }
  function viewHome() {
    var m = model(), p = S.profile;
    var h = homeHeader();

    var bn = m ? bounce(m) : null;
    var said = m ? turtleSays(m) : null;
    // Today: a slim row, then the chart is the main show
    var dl = fmtDay(todayISO(), true);
    if (m && m.todayEntry) h += '<div class="today-block"><div class="today"><span class="tick">' + I.check + '</span><span class="t two"><span class="eyebrow">Today</span><span>' + dl + ' <b class="num">' + fmtW(m.todayEntry.kg) + '</b></span></span><button type="button" class="linkbtn" data-act="editToday">Edit</button></div><p class="today-sub">' + todayLine(m, bn) + '</p></div>';
    else h += '<div class="today"><span class="ring" aria-hidden="true"></span><span class="t two"><span class="eyebrow">Today</span><span class="soft">' + dl + '</span></span><button type="button" class="tintbtn" data-act="editToday">Add weight</button></div>';

    h += backupNudge();
    if (!m) return h + '<section class="card"><p class="empty">Add your first weigh-in to start your trend.</p></section>';

    h += heroChart(m, p);

    // Below the chart: your trend and the turtle's line, then eating and goal
    var wc = m.weekChange, flat = wc != null && Math.abs(wc) < 0.05;
    var change = wc == null ? 'Weekly change appears after 7 days' : flat ? 'Steady this week' : (wc < 0 ? '↓ ' : '↑ ') + fmtDelta(wc) + ' this week';
    var paired = !!said;
    var trendCard = '<section class="card hero' + (paired ? ' half' : '') + '"><div class="hero-label lrow-i">Your trend<button type="button" class="infobtn" data-act="info" aria-label="What is the trend?">' + I.info + '</button></div><div class="hero-num num' + (units() === 'st' ? ' st' : '') + '">' + bigW(m.now) + '</div>' +
      '<div class="hero-change' + (wc == null || (flat && p.goal !== 'maintain') ? ' flat' : ' ' + paceStatus(wc, m, p)) + '">' + change + '</div>' +
      (m.kcal != null ? '<div class="hero-pace">4-week pace <b class="num ' + paceStatus(m.ratePerDay * 7, m, p) + '">' + (m.ratePerDay > 0 ? '+' : m.ratePerDay < 0 ? '−' : '') + (units() === 'kg' ? Math.abs(m.ratePerDay * 7).toFixed(2) + ' kg' : Math.round(toLb(Math.abs(m.ratePerDay * 7)) * 10) / 10 + ' lb') + ' a week</b></div>' : '') +
      (S.fast && m.sr.length >= 2 ? '<div class="hero-fast"><i></i>' + (paired ? 'Faster' : 'Faster trend') + ' <b class="num">' + fmtW(m.sr[m.sr.length - 1].f) + '</b></div>' : '') + '</section>';
    h += '<div class="below">';
    h += paired ? '<div class="pair">' + trendCard + '<section class="card say-card"><p class="say-text">' + esc(said) + '</p></section></div>' : trendCard;
    h += '<div class="grid2">';
    if (m.kcal == null) h += '<div class="tile"><span class="k">You’re eating</span><span class="v long">Estimate appears after 2 weeks</span><span class="s">of weigh-ins</span></div>';
    else {
      var vsPace = paceGap(m, p);
      h += '<div class="tile"><span class="k">You’re eating</span>' + (Math.abs(m.kcal) < 50 ? '<span class="v num">≈ maintenance</span><span class="s">about what you burn</span>'
        : '<span class="v num' + (kcalRange(m.ratePerDay * 7).length > 9 ? ' long' : ' nowrap') + '">≈ ' + kcalRange(m.ratePerDay * 7) + '</span><span class="s">kcal a day ' + (m.kcal > 0 ? 'below' : 'above') + ' maintenance</span>') +
        (vsPace ? '<span class="s2">' + vsPace + '</span>' : '') + '</div>';
    }
    h += goalTile(m, p);
    return h + '</div></div>';
  }
  // How today's weigh-in compares with the trend and the usual bounce (used under Today in both layouts)
  function todayLine(m, bn) {
    var diff = m.todayEntry.kg - m.now;
    if (Math.abs(diff) < 0.05) return 'Right on your trend.';
    var line = fmtDelta(diff) + (diff > 0 ? ' above' : ' below') + ' your trend.';
    if (bn != null) line += Math.abs(diff) <= bn ? ' Within your usual bounce.' : ' More than your usual bounce (±\u00a0' + fmtDelta(bn).replace(' ', '\u00a0') + '), so most likely water.';
    return line;
  }
  var TABS = [['trend', 'Trend'], ['weekly', 'Weekly'], ['patterns', 'Patterns']];
  // The chart leads the page. ‹ › step through Trend, Weekly and Patterns; the dots show where you are.
  // (No swipe: on Trend, dragging across the chart reads off values, and a swipe would fight it.)
  function tabIndex() { var t = S.ui.tab || 'trend'; for (var i = 0; i < TABS.length; i++) if (TABS[i][0] === t) return i; return 0; }
  function chevBtn(d) {
    var to = TABS[(tabIndex() + d + TABS.length) % TABS.length][1];
    return '<button type="button" class="chev" data-act="chev" data-d="' + d + '" aria-label="' + (d < 0 ? 'Previous' : 'Next') + ' chart: ' + to + '">' + (d < 0 ? I.back : I.fwd) + '</button>';
  }
  function heroChart(m, p) {
    if (m.sr.length < 2) return '<section class="card"><p class="empty">Your chart appears after a couple of weigh-ins.</p></section>';
    var tab = S.ui.tab || 'trend', i = tabIndex();
    var h = '<section class="hc" aria-label="Chart"><div class="hc-nav">' + chevBtn(-1) +
      '<div class="hc-title"><h2 class="t-title" aria-live="polite">' + TABS[i][1] + '</h2><span class="dots" aria-hidden="true">' +
      TABS.map(function (t, k) { return '<i' + (k === i ? ' class="on"' : '') + '></i>'; }).join('') + '</span></div>' + chevBtn(1) + '</div>';
    if (tab === 'trend') h += '<div id="readout" class="readout' + (S.fast ? ' two' : '') + '">' + readoutIdle() + '</div>';
    else h += '<div class="chart-note" id="chart-note"></div>';
    h += '<div id="chartbox" class="chartbox' + (tab === 'trend' ? ' bleed' : '') + '"></div>';
    h += '<div class="hc-foot"><div class="legend" id="chart-legend">' + legendFor(tab, m, p) + '</div>';
    var hasGoal = (p.goal === 'gain' || p.goal === 'lose') && p.target != null;
    if (tab !== 'patterns') h += '<div class="hc-range">' + seg('range', [['2w', '2W'], ['1m', '1M'], ['3m', '3M'], ['all', hasGoal && tab === 'trend' ? 'Journey' : 'All']], S.ui.range) + '</div>';
    h += '</div>';
    if (tab === 'patterns') h += '<p class="foot">Average gap between each weigh-in and the days around it, by day of the week, over the last 8 weeks.</p>';
    return h + '</section>';
  }
  function legendFor(tab, m, p) {
    if (tab === 'weekly') {
      var w = weeklyBand(m, p);
      if (!w.band) return '<span><i style="height:8px;border-radius:2px;background:var(--data)"></i>Weekly trend change</span>';
      return '<span><i style="height:8px;border-radius:2px;background:var(--data)"></i>Weekly trend change</span>' +
        '<span><i style="border-top:2px dashed var(--goal)"></i>' + (p.goal === 'maintain' ? 'Steady' : 'Target ' + fmtPace(p.pace).replace('/wk', '')) + '</span>' +
        '<span><i style="height:8px;background:var(--band)"></i>' + (p.goal === 'maintain' ? 'Within ± ' + fmtDelta(w.band[1]) : 'Recommended ' + bandTxt(w)) + '</span>' +
        (weeklyData(m).some(function (x) { return paceStatus(x.v, m, p) === 'fast'; }) ? '<span><i style="height:8px;border-radius:2px;background:var(--fast)"></i>' + (p.goal === 'maintain' ? 'Drifting' : 'Faster than range') + '</span>' : '');
    }
    if (tab === 'patterns') return '<span><i style="height:8px;border-radius:2px;background:var(--data)"></i>Heavier than usual</span><span><i style="height:8px;border-radius:2px;background:var(--daily)"></i>Lighter than usual</span>';
    // The goal, today's value and the forecast date are labelled on the chart itself; the key covers only what isn't.
    var mm = model(), cone = mm && mm.rateLo != null;
    return '<span><b class="dot"></b>Weigh-ins</span><span><i style="height:3px;border-radius:2px;background:var(--data)"></i>Trend</span>' + (S.fast ? '<span><i style="height:2px;border-radius:2px;background:var(--fast)"></i>Faster</span>' : '') +
      (cone ? '<span><i style="height:10px;border-radius:2px;background:var(--data);opacity:.25"></i>Forecast</span>' : '') +
      (p.goal === 'track' ? '' : mBand(p) ? '<span><i style="height:8px;border-radius:2px;background:var(--band)"></i>Your range</span>'
        : '<span><i style="border-top:2px dashed var(--goal)"></i>' + (p.goal === 'maintain' ? 'Steady' : 'Target') + '</span>');
  }
  // Draw the chart to fit its box: a fixed shape in portrait, the box's real size in landscape
  function drawChart() {
    var box = document.getElementById('chartbox'), m = model();
    if (!box || !m) return;
    var tab = S.ui.tab || 'trend', note = document.getElementById('chart-note');
    // Trend runs edge to edge with its numbers inside on the right; Weekly and Patterns sit in the page margins
    EDGE = tab === 'trend';
    var W = Math.round(box.clientWidth) || 358, H = EDGE ? Math.round(Math.min(320, Math.max(240, W * 0.72))) : Math.round(Math.min(280, Math.max(200, W * 0.62)));
    if (WIDE.matches && box.clientHeight > 0) H = Math.max(160, Math.round(box.clientHeight));
    if (tab === 'weekly') { var w = weeklyHTML(m, S.profile, W, H); box.innerHTML = w.svg; if (note) note.innerHTML = w.note; }
    else if (tab === 'patterns') { var pt = patternsHTML(m, W, H); box.innerHTML = pt.svg; if (note) note.innerHTML = pt.note; }
    else { box.innerHTML = chartHTML(m, W, H); bindChart(); }
    // the trend draws itself in when the screen opens or the range changes; tab switches cross-fade
    if (chartAnim === 'draw' && !reduceMotion) box.querySelectorAll('.draw').forEach(function (pth) {
      var L = pth.getTotalLength(); pth.style.strokeDasharray = L; pth.style.strokeDashoffset = L;
      pth.getBoundingClientRect(); pth.style.transition = 'stroke-dashoffset 700ms cubic-bezier(.3,.7,.2,1)'; pth.style.strokeDashoffset = 0;
      setTimeout(function () { pth.style.strokeDasharray = ''; pth.style.transition = ''; }, 760);
    });
    if (chartAnim && !reduceMotion) { box.classList.remove('fadein'); box.getBoundingClientRect(); box.classList.add('fadein'); }
    chartAnim = null;
  }
  var EDGE = false; // set while drawing the edge-to-edge Trend chart
  var chartAnim = 'draw', reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var redrawT;
  function redrawSoon() { if (screen !== 'home') return; clearTimeout(redrawT); redrawT = setTimeout(drawChart, 120); }
  window.addEventListener('resize', redrawSoon);
  if (WIDE.addEventListener) WIDE.addEventListener('change', redrawSoon); else if (WIDE.addListener) WIDE.addListener(redrawSoon);

  // ---- Weekly tab: how much the trend moved in each calendar week (Mon–Sun) ----
  function dispDelta(kg) { return units() === 'kg' ? kg : toLb(kg); }
  function fmtSigned(v, dp) { return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(dp); }
  // Maintaining can have a weight to stay around, give or take a tolerance: that's the band on the chart
  function mBand(p) { return p.goal === 'maintain' && p.target != null ? [p.target - (p.tol || 1), p.target + (p.tol || 1)] : null; }
  function tolTxt(kg) { return units() === 'kg' ? '± ' + kg + ' kg' : '± ' + Math.round(toLb(kg)) + ' lb'; }
  function weeklyBand(m, p) {
    var dir = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0;
    if (p.goal === 'track') return { dir: 0, target: null, band: null }; // just tracking: no plan to measure against
    if (!dir) return { dir: 0, target: 0, band: [-0.1, 0.1] };
    var z = paceZone(p.goal, m.now) || [p.pace, p.pace];
    return { dir: dir, target: dir * p.pace, band: dir > 0 ? [z[0], z[1]] : [-z[1], -z[0]], zone: z };
  }
  // How a week's change sits against your plan: 'in' (inside your recommended range), 'fast' (faster than it), 'slow' (slower, or the other way).
  // Colour follows this, never the direction of the weight itself: 'in' is teal, 'fast' amber, 'slow' stays neutral.
  function paceStatus(v, m, p) {
    if (v == null) return '';
    var b = weeklyBand(m, p);
    if (!b.band) return '';
    if (!b.dir) return Math.abs(v) <= 0.1 ? 'in' : 'fast';
    var x = v * b.dir;
    return x > b.zone[1] + 0.005 ? 'fast' : x >= b.zone[0] - 0.005 ? 'in' : 'slow';
  }
  function bandTxt(w) {
    var z = w.zone, f = function (v) { return units() === 'kg' ? String(v) : String(Math.round(toLb(v) * 10) / 10); };
    return f(z[0]) + '–' + f(z[1]);
  }
  function weeklyData(m) {
    var dow = (new Date(m.today * 864e5).getUTCDay() + 6) % 7; // 0 = Monday
    var thisMon = m.today - dow, firstMon = m.first - ((new Date(m.first * 864e5).getUTCDay() + 6) % 7);
    var want = { '2w': 3, '1m': 5, '3m': 13, 'all': 520 }[S.ui.range] || 5;
    var n = Math.min(want, Math.floor((thisMon - firstMon) / 7) + 1), out = [];
    for (var k = n - 1; k >= 0; k--) {
      var mon = thisMon - 7 * k, end = Math.min(mon + 6, m.today);
      var t0 = trendAt(m.sr, mon - 1); if (t0 == null) t0 = m.sr[0].t;
      var t1 = trendAt(m.sr, end); if (t1 == null) continue;
      out.push({ mon: mon, v: t1 - t0, current: k === 0 });
    }
    return out;
  }
  function weeklyHTML(m, p, W, H) {
    var wk = weeklyData(m), b = weeklyBand(m, p);
    var PL = 40, PR = 8, PT = 20, PB = 24;
    var vals = b.band ? [0, dispDelta(b.band[0]), dispDelta(b.band[1]), dispDelta(b.target)] : [0];
    wk.forEach(function (x) { vals.push(dispDelta(x.v)); });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), padv = (hi - lo) * 0.12 || 0.1;
    lo -= padv; hi += padv;
    var step = niceStep(hi - lo, 5); lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    function Y(v) { return PT + (hi - v) / (hi - lo) * (H - PT - PB); }
    var dp = units() === 'kg' ? 2 : 1, sdp = step < 0.1 ? 2 : step < 1 ? 1 : 0;
    var s = '<svg class="chart" style="font-size:' + chartFS(W) + 'px" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="How much your trend moved each week, against your recommended range">';
    if (b.band) s += '<rect x="' + PL + '" y="' + Y(dispDelta(b.band[1])).toFixed(1) + '" width="' + (W - PL - PR) + '" height="' + Math.max(1, Y(dispDelta(b.band[0])) - Y(dispDelta(b.band[1]))).toFixed(1) + '" fill="var(--band)"/>';
    for (var y = lo; y <= hi + 1e-9; y += step) {
      var yy = Math.abs(y) < 1e-9 ? 0 : y;
      s += '<path d="M' + PL + ' ' + Y(yy).toFixed(1) + 'H' + (W - PR) + '" stroke="' + (yy === 0 ? 'var(--border)' : 'var(--line)') + '" stroke-width="1"/>';
      s += '<text x="0" y="' + (Y(yy) + 3.5).toFixed(1) + '">' + fmtSigned(yy, sdp) + '</text>';
    }
    if (b.target != null) s += '<path d="M' + PL + ' ' + Y(dispDelta(b.target)).toFixed(1) + 'H' + (W - PR) + '" stroke="var(--goal)" stroke-width="1.5" stroke-dasharray="4 4"/>';
    var bw = (W - PL - PR) / Math.max(wk.length, 1), showVals = bw >= 34, every = Math.max(1, Math.ceil(44 / bw));
    wk.forEach(function (x, i) {
      var v = dispDelta(x.v), bx = PL + i * bw + bw * 0.2, w = Math.max(2, bw * 0.6), y0 = Y(Math.max(v, 0)), hh = Math.max(1, Math.abs(Y(v) - Y(0)));
      s += '<rect x="' + bx.toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hh.toFixed(1) + '" rx="' + Math.min(5, w / 3).toFixed(1) + '" fill="' + (paceStatus(x.v, m, p) === 'fast' ? 'var(--fast)' : 'var(--data)') + '" fill-opacity="' + (x.current ? 0.55 : 1) + '"/>';
      if (showVals) s += '<text x="' + (bx + w / 2).toFixed(1) + '" y="' + (v >= 0 ? Y(v) - 5 : Y(v) + 16).toFixed(1) + '" text-anchor="middle" style="font-weight:600;fill:var(--text)">' + fmtSigned(v, dp) + '</text>';
      if ((wk.length - 1 - i) % every === 0) s += '<text x="' + (bx + w / 2).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle">' + (x.current ? 'This wk' : fmtDay(isoOf(x.mon))) + '</text>';
    });
    s += '</svg>';
    // The note: this week so far, against the range
    var cur = wk[wk.length - 1], note = '';
    if (cur) {
      var soFar = new Date(m.today * 864e5).getUTCDay() === 0 ? 'this week' : 'so far this week';
      var amt = units() === 'kg' ? Math.abs(cur.v).toFixed(2) + ' kg' : fmtDelta(cur.v);
      var verb = Math.abs(cur.v) < 0.005 ? 'Your trend hasn’t moved ' + soFar : 'Your trend ' + (cur.v > 0 ? 'gained ' : 'lost ') + amt + ' ' + soFar;
      var where;
      if (!b.band) where = '';
      else if (!b.dir) where = Math.abs(cur.v) <= 0.1 ? 'holding steady' : 'drifting ' + (cur.v > 0 ? 'up' : 'down');
      else { var x = cur.v * b.dir; where = x > b.zone[1] + 0.005 ? 'faster than your recommended range' : x < -0.02 ? 'the opposite way to your goal' : x < b.zone[0] - 0.005 ? 'slower than your recommended range' : 'inside your recommended range'; }
      note = verb + (where ? ' · ' + where : '');
    }
    return { svg: s, note: note };
  }

  // ---- Patterns tab: which days of the week you tend to weigh more or less ----
  function patternsData(m) {
    var r = m.sr.filter(function (x) { return x.n > m.today - 56; }), by = [[], [], [], [], [], [], []];
    r.forEach(function (x) {
      // the 7 days centred on this one: each day of the week counts once, so no day skews it
      var nb = m.sr.filter(function (y) { return Math.abs(y.n - x.n) <= 3; });
      if (nb.length < 4) return;
      var avg = nb.reduce(function (a, y) { return a + y.kg; }, 0) / nb.length;
      by[(new Date(x.n * 864e5).getUTCDay() + 6) % 7].push(x.kg - avg);
    });
    var total = 0, days = by.map(function (g, i) { total += g.length; return { i: i, n: g.length, v: g.length >= 2 ? g.reduce(function (a, b) { return a + b; }, 0) / g.length : null }; });
    var filled = days.filter(function (d) { return d.v != null; });
    return total >= 14 && filled.length >= 5 ? days : null;
  }
  var DAYNAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  function patternsHTML(m, W, H) {
    var d = patternsData(m);
    if (!d) return { svg: '<p class="empty">Patterns appear after about 3 weeks of regular weigh-ins.</p>', note: '' };
    var PL = 40, PR = 8, PT = 18, PB = 24, vals = [0];
    d.forEach(function (x) { if (x.v != null) vals.push(dispDelta(x.v)); });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), padv = Math.max((hi - lo) * 0.12, units() === 'kg' ? 0.05 : 0.1);
    lo -= padv; hi += padv;
    var step = niceStep(hi - lo, 5); lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    function Y(v) { return PT + (hi - v) / (hi - lo) * (H - PT - PB); }
    var sdp = step < 0.1 ? 2 : step < 1 ? 1 : 0, dp = units() === 'kg' ? 2 : 1;
    var s = '<svg class="chart" style="font-size:' + chartFS(W) + 'px" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Average gap between your weigh-in and the days around it, by day of the week">';
    for (var y = lo; y <= hi + 1e-9; y += step) {
      var yy = Math.abs(y) < 1e-9 ? 0 : y;
      s += '<path d="M' + PL + ' ' + Y(yy).toFixed(1) + 'H' + (W - PR) + '" stroke="' + (yy === 0 ? 'var(--border)' : 'var(--line)') + '" stroke-width="1"/>';
      s += '<text x="0" y="' + (Y(yy) + 3.5).toFixed(1) + '">' + fmtSigned(yy, sdp) + '</text>';
    }
    var bw = (W - PL - PR) / 7;
    d.forEach(function (x, i) {
      var bx = PL + i * bw + bw * 0.22, w = bw * 0.56, cx = bx + w / 2;
      s += '<text x="' + cx.toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle">' + DAYS[(i + 1) % 7] + '</text>';
      if (x.v == null) return;
      var v = dispDelta(x.v), y0 = Y(Math.max(v, 0)), hh = Math.max(1, Math.abs(Y(v) - Y(0)));
      s += '<rect x="' + bx.toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hh.toFixed(1) + '" rx="4" fill="' + (v >= 0 ? 'var(--accent)' : 'var(--daily)') + '"/>';
      if (w >= 30) s += '<text x="' + cx.toFixed(1) + '" y="' + (v >= 0 ? Y(v) - 5 : Y(v) + 16).toFixed(1) + '" text-anchor="middle" style="font-weight:600;fill:var(--text)">' + fmtSigned(v, dp) + '</text>';
    });
    s += '</svg>';
    var have = d.filter(function (x) { return x.v != null; });
    var top = have.reduce(function (a, b) { return b.v > a.v ? b : a; }), low = have.reduce(function (a, b) { return b.v < a.v ? b : a; });
    var note;
    if (top.v - low.v < 0.2) note = 'No strong weekly pattern. Your days are all within ' + fmtDelta(top.v - low.v) + ' of each other.';
    else {
      var u = units() === 'kg' ? ' kg' : ' lb';
      note = 'You’re usually heaviest on ' + DAYNAMES[top.i] + 's (' + fmtSigned(dispDelta(top.v), dp) + u + ') and lightest on ' + DAYNAMES[low.i] + 's (' + fmtSigned(dispDelta(low.v), dp) + u + ').';
      note += (top.i === 0 || top.i === 1 || top.i === 6) ? ' That’s normal weekend water and salt.' : ' Differences like this are mostly water.';
    }
    return { svg: s, note: note };
  }
  // ======================================================================
  // The turtle's one line: picks the situation, then the line for the chosen tone.
  // It comments on the trend and reassures about single days. Never about the person.
  // ======================================================================
  var LINES = {
    first:   ['Getting to know your trend. Give it a week to settle.', 'Welcome aboard! Your trend takes about a week to find its feet.', 'Early days. Even turtles need a minute to get going.'],
    skipped: ['No weigh-in today, and that’s fine. One day doesn’t change the trend.', 'Day off from the scales? No problem, the trend’s still here.', 'Skipping today? I’ll pretend I didn’t notice.'],
    back:    ['Welcome back. Your trend has caught up with the break.', 'Good to see you again! Your trend’s all caught up.', 'Oh, hello stranger. I kept your trend warm.'],
    reached: ['You’ve reached your goal. Choose what’s next in settings whenever you’re ready.', 'Goal reached! That took patience. Set a new one whenever you like.', 'Goal reached. The tortoise beats the hare again.'],
    jumpUp:  ['Up {d} since your last weigh-in. That’s mostly water, food and salt. The trend barely moved.', 'A {d} jump today? Totally normal. The trend’s taking it in its stride.', 'Up {d} overnight? Unless you swallowed a bowling ball, that’s water.'],
    jumpDown:['Down {d} since your last weigh-in. Nice, but it’s mostly water. The trend is the one to trust.', 'Down {d} today! Enjoy it, but the trend tells the real story.', 'Down {d} overnight. Lovely, but let’s not get carried away.'],
    near:    ['Less than {r} to go. Nearly there.', 'So close! Less than {r} to go.', 'Under {r} to go. I can almost see the finish line from here, and I’m very short.'],
    halfway: ['You’re past halfway to your goal.', 'Halfway there! Look how far you’ve come.', 'Halfway. Turtles always get there in the end.'],
    still:   ['Your trend barely moved this week.', 'Barely a ripple this week.', 'Your trend sat as still as a turtle on a rock this week.'],
    moved:   ['Your trend moved {dir} {d} this week.', 'Your trend went {dir} {d} this week. Logged!', '{d} {dir} this week. Logged, no opinions.'],
    steady:  ['Holding steady. That’s exactly the plan.', 'Rock steady this week. Nicely done.', 'Steady as a turtle on a sunny rock.'],
    drift:   ['Your trend drifted {dir} {d} this week. Worth keeping an eye on.', 'A little drift {dir} this week. Easy to nudge back.', 'Bit of a drift {dir} this week. Nothing a turtle can’t handle.'],
    wrongWay:['Your trend moved {dir} {d} this week. One week is just one week.', 'A small step back this week. It happens to everyone, and next week is a new one.', 'Wrong way this week? Turtles reverse sometimes too. Then they carry on.'],
    flat:    ['A flat week. Plateaus are normal, and they rarely last.', 'A quiet week. Plateaus come and go, so keep going.', 'Flat week. Even turtles stop for a snack.'],
    fastLose:['A bit quicker than your chosen pace. A gentler pace is easier to keep up.', 'Ahead of schedule! There’s no need to rush, though.', 'Easy there, hare. This is a turtle app.'],
    fastGain:['Gaining a bit faster than planned. A slower pace keeps more of it lean.', 'Ahead of schedule! A slower pace keeps gains leaner, though.', 'Easy there, hare. This is a turtle app.'],
    slower:  ['Moving the right way, a little slower than planned. Still progress.', 'Heading the right way! Slow progress is still progress.', 'Slower than planned, but you’re a turtle. It’s on brand.'],
    onPace:  ['Right on pace. Slow and steady.', 'Right on track this week. Lovely stuff.', 'Bang on pace. The hare is getting nervous.']
  };
  // ======================================================================
  // Fun comparisons: "you've lost the equivalent of 333 teabags".
  // Weights in grams, kept to well-known values. Comparisons use the trend, rounded down,
  // only in the direction the person wants, and never compare their whole body to anything.
  // ======================================================================
  function I_(id, cat, g, one, many, quip, extra) { var o = { id: id, cat: cat, g: g, one: one, many: many, quip: quip }; if (extra) for (var k in extra) o[k] = extra[k]; return o; }
  var F = { food: true }, DEC = { food: true, months: [11] }, OCT = { food: true, months: [9] }, DRINK = { drink: true };
  var ITEMS = [
    // Very British
    I_('teabag', 'british', 3, 'a teabag', 'teabags', 'Put the kettle on.'),
    I_('pound', 'british', 8.75, 'a pound coin', 'pound coins', 'Shame it doesn’t pay out.'),
    I_('penny', 'british', 3.56, 'a penny', 'pennies', 'Every penny counts.'),
    I_('jaffa', 'british', 12.2, 'a Jaffa Cake', 'Jaffa Cakes', 'Cake or biscuit, it still counts.', F),
    I_('digestive', 'british', 15, 'a digestive', 'digestive biscuits', 'Undunked.', F),
    I_('sprout', 'british', 15, 'a Brussels sprout', 'Brussels sprouts', 'Nobody will miss them.', F),
    I_('beans', 'british', 470, 'a tin of baked beans', 'tins of baked beans', 'Tin and all.', F),
    I_('milk', 'british', 590, 'a pint of milk', 'pints of milk', 'Semi-skimmed, naturally.', F),
    I_('sugar', 'british', 1000, 'a bag of sugar', 'bags of sugar', 'Sweet.', F),
    I_('flour', 'british', 1500, 'a bag of flour', 'bags of flour', 'Bake Off approved.', F),
    I_('brick', 'british', 3000, 'a house brick', 'house bricks', 'Solid work.'),
    I_('turkey', 'british', 5000, 'a Christmas turkey', 'Christmas turkeys', 'Gobble gobble.', DEC),
    // Sweets & snacks
    I_('freddo', 'snack', 18, 'a Freddo', 'Freddos', 'Ribbit.', F),
    I_('kitkat', 'snack', 41.5, 'a four-finger KitKat', 'four-finger KitKats', 'Have a break.', F),
    I_('mars', 'snack', 51, 'a Mars bar', 'Mars bars', 'Out of this world.', F),
    I_('bigmac', 'snack', 220, 'a Big Mac', 'Big Macs', 'Hold the pickles.', F),
    I_('toblerone', 'snack', 360, 'a big Toblerone', 'big Toblerones', 'Mind the gaps.', F),
    I_('coke', 'snack', 355, 'a can of Coke', 'cans of Coke', 'Fizzy.', F),
    I_('egg', 'snack', 58, 'an egg', 'eggs', 'Eggs-cellent.', F),
    I_('banana', 'snack', 120, 'a banana', 'bananas', 'Very a-peeling.', F),
    I_('pineapple', 'snack', 1500, 'a pineapple', 'pineapples', 'Fine-apple.', F),
    I_('watermelon', 'snack', 3000, 'a small watermelon', 'small watermelons', 'One in a melon.', F),
    I_('pumpkin', 'snack', 5000, 'a Halloween pumpkin', 'Halloween pumpkins', 'Spooky.', OCT),
    I_('parmesan', 'snack', 38000, 'a whole wheel of Parmesan', 'wheels of Parmesan', 'Grate work.', F),
    I_('water', 'snack', 1000, 'a litre of water', 'litres of water', 'Stay hydrated.'),
    // Sport
    I_('golf', 'sport', 46, 'a golf ball', 'golf balls', 'Fore!'),
    I_('dart', 'sport', 22, 'a dart', 'darts', 'One hundred and eighty!'),
    I_('tennis', 'sport', 58, 'a tennis ball', 'tennis balls', 'Wimbledon would be proud.'),
    I_('cricket', 'sport', 160, 'a cricket ball', 'cricket balls', 'Howzat!'),
    I_('volleyball', 'sport', 270, 'a volleyball', 'volleyballs', 'Wilson would be proud.'),
    I_('football', 'sport', 430, 'a football', 'footballs', 'Back of the net.'),
    I_('pin', 'sport', 1600, 'a bowling pin', 'bowling pins', 'Strike!'),
    I_('shotput', 'sport', 7260, 'an Olympic shot put', 'Olympic shot puts', 'Heavy stuff.'),
    I_('kettlebell', 'sport', 16000, 'a 16 kg kettlebell', '16 kg kettlebells', 'Gym-bro approved.'),
    I_('barbell', 'sport', 20000, 'an Olympic barbell', 'Olympic barbells', 'Rack it.'),
    // Trophies & treasure
    I_('medal', 'trophy', 530, 'an Olympic gold medal', 'Olympic gold medals', 'Top of the podium.'),
    I_('isc', 'trophy', 1060, 'the Imperial State Crown', 'Imperial State Crowns', 'Fit for a king.'),
    I_('stedward', 'trophy', 2230, 'St Edward’s Crown', 'St Edward’s Crowns', 'Coronation-worthy.'),
    I_('oscar', 'trophy', 3860, 'an Oscar statuette', 'Oscar statuettes', 'Prepare your speech.'),
    I_('worldcup', 'trophy', 6175, 'the FIFA World Cup trophy', 'FIFA World Cup trophies', 'Lift it above your head.'),
    I_('facup', 'trophy', 6300, 'the FA Cup', 'FA Cups', 'Magic of the cup.'),
    I_('goldbar', 'trophy', 12400, 'a bank-vault gold bar', 'bank-vault gold bars', 'Pure gold.'),
    I_('stanley', 'trophy', 15500, 'the Stanley Cup', 'Stanley Cups', 'Heavier than it looks.'),
    // Animals
    I_('owl', 'animal', 350, 'a barn owl', 'barn owls', 'Twit-twoo.'),
    I_('squirrel', 'animal', 500, 'a grey squirrel', 'grey squirrels', 'Nuts.'),
    I_('hedgehog', 'animal', 1000, 'a hedgehog', 'hedgehogs', 'Spiky.'),
    I_('guineapig', 'animal', 1000, 'a guinea pig', 'guinea pigs', 'Squeak.'),
    I_('chihuahua', 'animal', 2000, 'a chihuahua', 'chihuahuas', 'Tiny but mighty.'),
    I_('rabbit', 'animal', 2000, 'a pet rabbit', 'pet rabbits', 'Hop to it.'),
    I_('chicken', 'animal', 2500, 'a chicken', 'chickens', 'Cluck.'),
    I_('cat', 'animal', 4000, 'a house cat', 'house cats', 'Purr-fect.'),
    I_('pug', 'animal', 7000, 'a pug', 'pugs', 'Snort.'),
    I_('swan', 'animal', 11000, 'a swan', 'swans', 'Graceful.'),
    I_('corgi', 'animal', 12000, 'a corgi', 'corgis', 'Royally good.'),
    I_('penguin', 'animal', 13000, 'a king penguin', 'king penguins', 'Very dapper.'),
    I_('labrador', 'animal', 30000, 'a Labrador', 'Labradors', 'Good boy.'),
    // Toys, tech & everyday
    I_('lego', 'tech', 2.32, 'a Lego brick', 'Lego bricks', 'Mind your feet.'),
    I_('paperclip', 'tech', 1, 'a paperclip', 'paperclips', 'Very organised.'),
    I_('a4', 'tech', 5, 'a sheet of A4', 'sheets of A4', 'Very office.'),
    I_('rubik', 'tech', 100, 'a Rubik’s Cube', 'Rubik’s Cubes', 'Solved.'),
    I_('vinyl', 'tech', 180, 'a vinyl LP', 'vinyl LPs', 'Spin it.'),
    I_('phone', 'tech', 200, 'a smartphone', 'smartphones', 'No signal required.'),
    I_('switch', 'tech', 400, 'a Nintendo Switch', 'Nintendo Switches', 'Game on.'),
    I_('macbook', 'tech', 1240, 'a MacBook Air', 'MacBook Airs', 'Light work.'),
    I_('ream', 'tech', 2500, 'a ream of A4 paper', 'reams of A4 paper', 'Printer not included.'),
    I_('ps5', 'tech', 4500, 'an original PS5', 'original PS5s', 'Player one ready.'),
    I_('tyre', 'tech', 10000, 'a car tyre', 'car tyres', 'Tyre-lessly done.'),
    I_('microwave', 'tech', 12000, 'a microwave', 'microwaves', 'Ping!'),
    I_('suitcase', 'tech', 23000, 'a suitcase at the airline limit', 'suitcases at the airline limit', 'No excess baggage.'),
    I_('cement', 'tech', 25000, 'a bag of cement', 'bags of cement', 'Rock solid.'),
    // Drinks (off by default)
    I_('pint', 'drink', 570, 'a pint of beer', 'pints of beer', 'Last orders.', DRINK),
    I_('vodka', 'drink', 1200, 'a 70 cl bottle of vodka', '70 cl bottles of vodka', 'Neat.', DRINK),
    I_('wine', 'drink', 1250, 'a bottle of wine', 'bottles of wine', 'Cheers.', DRINK)
  ];
  // Pro boxing divisions: upper limit in kg
  var DIVISIONS = [['minimumweight', 47.6], ['light flyweight', 49.0], ['flyweight', 50.8], ['bantamweight', 53.5], ['super bantamweight', 55.3],
    ['featherweight', 57.2], ['super featherweight', 59.0], ['lightweight', 61.2], ['super lightweight', 63.5], ['welterweight', 66.7],
    ['super welterweight', 69.9], ['middleweight', 72.6], ['super middleweight', 76.2], ['light heavyweight', 79.4], ['cruiserweight', 90.7], ['heavyweight', 1e9]];
  function division(kg) { for (var i = 0; i < DIVISIONS.length; i++) if (kg <= DIVISIONS[i][1]) return i; return DIVISIONS.length - 1; }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15); return Math.abs(n); }
  function itemAllowed(it) {
    if (it.drink && !S.drinkFun) return false;
    if (it.food && S.foodFun === false) return false;
    if (it.months && it.months.indexOf(new Date().getMonth()) < 0) return false;
    return true;
  }
  // Pick an item whose count is a nice whole number for this many kg
  function pickItem(kg, seed, excludeId) {
    var c = ITEMS.filter(function (it) {
      if (!itemAllowed(it) || it.id === excludeId) return false;
      var x = kg * 1000 / it.g, n = Math.floor(x);
      if (n < 10 && x - n > 0.3) return false; // small counts must be close: no "a rabbit" for 1.8 rabbits
      return it.g < 1000 ? n >= 2 && n <= 999 : n >= 1 && n <= 30;
    });
    if (!c.length) return null;
    var it = c[hash(seed) % c.length];
    return { it: it, n: Math.floor(kg * 1000 / it.g) };
  }
  function phrase(p) {
    if (p.it.id === 'pound') return '£' + p.n.toLocaleString('en-GB') + ' in pound coins';
    return p.n === 1 ? p.it.one : p.n.toLocaleString('en-GB') + ' ' + p.it.many;
  }
  var STEP = 0.5; // a new comparison every 0.5 kg of progress
  // Progress in the wanted direction since the first weigh-in, and the day it last reached a new high
  function progress(m) {
    var p = S.profile, dir = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0;
    if (!dir || m.sr.length < 2) return null;
    var start = m.sr[0].t, best = 0, bestDay = null, bestLevel = 0;
    m.sr.forEach(function (x) {
      var ch = (x.t - start) * dir, lv = Math.floor(ch / STEP + 1e-9);
      if (lv > bestLevel) { bestLevel = lv; bestDay = x.n; }
      if (ch > best) best = ch;
    });
    var now = (m.now - start) * dir;
    return { dir: dir, now: now, level: bestLevel, day: bestDay, since: m.sr[0].d, start: start };
  }
  function comparisonFor(m, pr) { // the comparison for the latest milestone
    if (!pr || pr.level < 1 || pr.now < STEP) return null;
    var prev = pickItem(Math.max(STEP, (pr.level - 1) * STEP), pr.level - 1 + m.first);
    return pickItem(pr.now, pr.level + m.first, prev && prev.it.id);
  }
  function funLine(m, toneIdx) {
    var pr = progress(m); if (!pr) return null;
    var verb = pr.dir < 0 ? 'lost' : 'gained', since = fmtDay(pr.since);
    // Boxing division milestone (gaining: any tone; losing: Cheeky only)
    var sr = m.sr, recent = sr.filter(function (x) { return x.n >= m.today - 2; });
    if (recent.length && sr.length > recent.length) {
      var before = division(sr[sr.length - recent.length - 1].t), nowDiv = division(m.now);
      var moved = (nowDiv - before) * pr.dir > 0;
      if (moved && (pr.dir > 0 || toneIdx === 2)) {
        var name = DIVISIONS[nowDiv][0], nb = DIVISIONS[nowDiv + pr.dir], away = null;
        if (pr.dir > 0 && nb) away = fmtDelta(DIVISIONS[nowDiv][1] - m.now + 0.05);
        if (pr.dir < 0) return 'You’ve just moved down to ' + name + '. Float like a butterfly.';
        return [
          'If you were a pro boxer, you’d have just moved up to ' + name + '.' + (away ? ' ' + cap(nb[0]) + ' is ' + away + ' away.' : ''),
          'You’ve just moved up to ' + name + '! (Boxing-wise, at least.)',
          'Welcome to ' + name + '.' + (away ? ' ' + cap(nb[0]) + ' is ' + away + ' away.' : ' The big leagues.')
        ][toneIdx];
      }
    }
    // Object milestone: shown for two days after the trend reaches a new 0.5 kg step
    if (pr.day != null && m.today - pr.day <= 2) {
      var p = comparisonFor(m, pr); if (!p) return null;
      var ph = phrase(p);
      return [
        'Since ' + since + ' you’ve ' + verb + ' the equivalent of ' + ph + '.',
        'You’ve ' + verb + ' the equivalent of ' + ph + ' since ' + since + '! ' + p.it.quip,
        'That’s ' + ph + ' ' + verb + ' since ' + since + '. ' + p.it.quip
      ][toneIdx];
    }
    return null;
  }
  // Looking ahead: "At this pace you'll have gained another hedgehog by Christmas"
  function aheadLine(m, toneIdx) {
    var pr = progress(m); if (!pr || m.ratePerDay == null || m.ratePerDay * pr.dir <= 0) return null;
    var y = new Date().getFullYear(), xmas = Math.round(Date.UTC(y, 11, 25) / 864e5), days, when;
    if (xmas - m.today >= 7 && xmas - m.today <= 60) { days = xmas - m.today; when = 'by Christmas'; }
    else { days = 28; when = 'in four weeks'; }
    var p = pickItem(Math.abs(m.ratePerDay) * days, m.today, null); if (!p) return null;
    var verb = pr.dir < 0 ? 'lost' : 'gained';
    return ['At this pace you’ll have ' + verb + ' another ' + phrase(p) + ' ' + when + '.',
      'At this pace you’ll have ' + verb + ' another ' + phrase(p) + ' ' + when + '!',
      'At this pace, another ' + phrase(p) + ' ' + when + '. ' + p.it.quip][toneIdx];
  }
  // For the share image: the latest milestone comparison, however long ago
  function shareComparison(m) {
    var pr = progress(m), p = comparisonFor(m, pr); if (!p) return null;
    var who = S.profile.name ? S.profile.name + ' has' : 'I’ve';
    return who + ' ' + (pr.dir < 0 ? 'lost' : 'gained') + ' ' + phrase(p) + ' since ' + fmtDay(pr.since);
  }

  var TONES = { calm: 0, cheerful: 1, cheeky: 2 };
  function turtleSays(m) {
    var tone = S.tone || 'calm'; if (tone === 'off' || !m) return null;
    var p = S.profile, dir = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0;
    var sr = m.sr, today = m.today, wc = m.weekChange, key = null, vars = {};
    var te = m.todayEntry, prev = null;
    for (var i = sr.length - 1; i >= 0; i--) { if (sr[i].n < today) { prev = sr[i]; break; } }
    var hasGoal = dir && p.target != null, remaining = hasGoal ? (p.target - m.now) * dir : null;
    if (today - m.first < 7 || wc == null) key = 'first';
    else if (!te) key = 'skipped';
    else if (hasGoal && remaining <= 0) key = 'reached';
    else if (prev && today - prev.n >= 4) key = 'back';
    else if (prev && today - prev.n <= 3 && Math.abs(te.kg - prev.kg) >= Math.max(0.6, bounce(m) || 0)) {
      key = te.kg > prev.kg ? 'jumpUp' : 'jumpDown'; vars.d = fmtDelta(te.kg - prev.kg);
    }
    else if (hasGoal && remaining < 1) { key = 'near'; vars.r = units() === 'kg' ? '1 kg' : '2 lb'; }
    else if (hasGoal && sr.length && Math.abs(p.target - paceAnchor(m).t) > 1) {
      var done = (m.now - paceAnchor(m).t) / (p.target - paceAnchor(m).t);
      if (done >= 0.5 && done < 0.6) key = 'halfway';
    }
    var ti = TONES[tone] != null ? TONES[tone] : 0;
    if (!key || key === 'near' || key === 'halfway') { var fun = funLine(m, ti); if (fun) return fun; }
    if (!key) {
      if (p.goal === 'track') { if (Math.abs(wc) < 0.1) key = 'still'; else { key = 'moved'; vars.dir = wc > 0 ? 'up' : 'down'; vars.d = fmtDelta(wc); } } // tracking: describe, never judge
      else if (!dir) {
        var bd = mBand(p), inBand = bd ? m.now >= bd[0] && m.now <= bd[1] : Math.abs(wc) < 0.15; // with a range set, "steady" means inside it
        if (inBand) key = 'steady'; else { key = 'drift'; vars.dir = wc > 0 ? 'up' : 'down'; vars.d = fmtDelta(wc); }
      }
      else if (wc * dir < -0.05) { key = 'wrongWay'; vars.dir = wc > 0 ? 'up' : 'down'; vars.d = fmtDelta(wc); }
      else if (Math.abs(wc) < 0.05) key = 'flat';
      else if (Math.abs(wc) > p.pace * 1.4) key = dir < 0 ? 'fastLose' : 'fastGain';
      else if (Math.abs(wc) < p.pace * 0.6) key = 'slower';
      else key = 'onPace';
    }
    if ((key === 'onPace' || key === 'slower') && today % 2 === 1) { var ah = aheadLine(m, ti); if (ah) return ah; }
    return LINES[key][ti].replace(/\{(\w+)\}/g, function (_, k) { return vars[k] || ''; });
  }

  // How far today's eating is from what the chosen pace needs (≈1,100 kcal a day per kg a week)
  function paceGap(m, p) {
    var dir = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0;
    if (!dir || m.kcal == null) return '';
    var rate = m.ratePerDay * 7, gap = (rate - dir * p.pace) * dir; // kg a week over (+) or under (−) your pace, as on “Is it working?”
    var paceTxt = fmtPace(p.pace).replace('/wk', ' a week');
    var st = paceStatus(rate, m, p), dot = '<i class="sd ' + st + '" aria-hidden="true"></i>'; // judged against the same recommended range as the weekly chart
    if (Math.abs(gap) * KCAL_RANGE[1] / 7 < 50) return dot + 'Right on your ' + paceTxt + ' pace';
    return dot + '≈ ' + kcalRange(gap) + ' kcal a day ' + ((gap > 0) === (dir > 0) ? 'more' : 'less') + ' than your ' + paceTxt + ' pace needs';
  }
  function goalTile(m, p) {
    var dir = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0;
    var bd = mBand(p);
    if (bd) { // maintaining with a range: where you are against it
      var off = m.now > bd[1] ? m.now - bd[1] : m.now < bd[0] ? m.now - bd[0] : 0, st = off ? 'fast' : 'in';
      return '<div class="tile"><span class="k">Your range</span><span class="v num">' + (off ? fmtDelta(off) + (off > 0 ? ' above' : ' below') : 'Inside') + '</span>' +
        '<span class="s"><i class="sd ' + st + '" aria-hidden="true"></i>' + fmtW(p.target).replace('.0 ', ' ').replace(/\.0$/, '') + ' ' + tolTxt(p.tol || 1) + '</span></div>';
    }
    if (!dir) {
      var t28 = trendAt(m.sr, m.today - 28);
      return '<div class="tile"><span class="k">4-week change</span><span class="v num">' + (t28 == null ? '–' : (Math.abs(m.now - t28) < 0.05 ? '' : m.now - t28 > 0 ? '+' : '−') + fmtDelta(m.now - t28)) + '</span><span class="s">' + (t28 == null ? 'after 4 weeks' : 'keeping steady') + '</span></div>';
    }
    if (p.target == null) {
      var r = m.ratePerDay != null ? m.ratePerDay * 7 : null;
      // no goal weight: a small sense of distance instead ("+1 kg by ≈ 4 Jan at this pace")
      var step1 = units() === 'kg' ? 1 : 2 / 2.20462, by = r != null && r * dir > 0.02 ? '≈ ' + fmtDate(isoOf(m.today + Math.ceil(step1 / Math.abs(r / 7)))) : null;
      var byTxt = by ? '<span class="s2 quiet">' + (dir > 0 ? '+' : '−') + (units() === 'kg' ? '1 kg' : '2 lb') + ' by ' + by + ' at this pace</span>' : '';
      return '<div class="tile"><span class="k">Current pace</span><span class="v num">' + (r == null ? '–' : (r >= 0 ? '+' : '−') + fmtDelta(r) + '/wk') + '</span><span class="s">target ' + fmtPace(p.pace) + '</span>' + byTxt + '</div>';
    }
    var label = 'Goal ' + fmtW(p.target).replace('.0 ', ' ').replace(/\.0$/, '');
    var remaining = p.target - m.now;
    if (remaining * dir <= 0) return '<div class="tile"><span class="k">' + label + '</span><span class="v">Reached</span><span class="s">set a new goal in settings</span></div>';
    var rate = m.ratePerDay, days, how, second = '';
    var targetDays = Math.abs(remaining) / (p.pace / 7);
    var eta = goalETA(m, p.target);
    if (rate != null && rate * dir > 0.02 / 7 && eta) {
      days = eta.mid; how = 'if you keep going like this';
      if (eta.early != null && eta.mid <= 3650) how = 'likely ' + fmtRange(m.today + Math.round(eta.early), eta.late != null && eta.late <= 3650 ? m.today + Math.round(eta.late) : null);
      if (targetDays <= 3650) second = '≈ ' + fmtDate(isoOf(m.today + Math.ceil(targetDays))) + ' at your target pace';
    } else { days = targetDays; how = 'at your target pace'; }
    var iso = isoOf(m.today + Math.ceil(days)), when = days > 3650 ? 'A long way off' : '≈ ' + fmtDate(iso);
    if (days > 365 && days <= 3650) how = 'over a year away ' + how;
    var A = paceAnchor(m), pct = Math.abs(p.target - A.t) > 0.05 ? Math.max(0, Math.min(1, (m.now - A.t) / (p.target - A.t))) : 0, gap = (m.now - paceAt(m, A, m.today)) * dir;
    var stand = Math.abs(gap) < 0.1 ? 'On your target line' : fmtDelta(Math.abs(gap)) + (gap > 0 ? ' ahead of' : ' behind') + ' your target line';
    var pst = rate != null && m.kcal != null ? paceStatus(rate * 7, m, p) : '', verb = dir > 0 ? 'gaining' : 'losing';
    if (pst === 'fast' || pst === 'slow') stand = '<i class="sd ' + pst + '" aria-hidden="true"></i>' + (Math.abs(gap) < 0.1 ? 'On your target line today, but ' : stand + ', ') + verb + (pst === 'fast' ? ' faster than planned' : ' more slowly than planned');
    return '<div class="tile"><span class="k">' + label + '</span><span class="v num' + (when.length > 9 ? ' long' : '') + '">' + when + '</span><span class="s">' + how + '</span>' +
      '<span class="gprog" role="img" aria-label="' + Math.round(pct * 100) + '% of the way"><i style="width:' + (pct * 100).toFixed(1) + '%"></i></span>' +
      '<span class="s2"><b class="num">' + Math.round(pct * 100) + '%</b> of the way since ' + fmtShort(A.d).replace(' ', '&nbsp;') + '</span><span class="s2 quiet">' + stand + '</span></div>';
  }

  // ---------------- Chart ----------------
  function dispNum(kg) { return units() === 'kg' ? kg : toLb(kg); }
  function axisLabel(v) {
    if (units() === 'st') { var st = Math.floor(v / 14), lb = Math.round(v - st * 14); if (lb === 14) { st++; lb = 0; } return st + 'st ' + lb; }
    return String(Math.round(v * 10) / 10);
  }
  function niceStep(range, target) {
    var steps = units() === 'st' ? [0.5, 1, 2, 7, 14, 28, 56] : [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50];
    for (var i = 0; i < steps.length; i++) if (range / steps[i] <= target) return steps[i];
    return 100;
  }
  // Calendar gridlines: Mondays for short views, 1st of the month (or quarter) for longer ones
  function xTicks(xMin, xMax, rk) {
    var out = [], d;
    function dow(n) { return new Date(n * 864e5).getUTCDay(); }
    // Chosen by how many days are on screen, not the range's name: up to about 7 weeks, Mondays ("16 Nov"); longer, months
    if (xMax - xMin <= 50) {
      for (d = xMin; d <= xMax; d++) if (dow(d) === 1) out.push({ n: d, label: fmtDay(isoOf(d)) });
      return out;
    }
    var quarters = xMax - xMin > 240, step = quarters ? 3 : 1, thisYear = new Date().getFullYear();
    var t0 = new Date(xMin * 864e5), y = t0.getUTCFullYear(), mo = t0.getUTCMonth() + 1;
    if (quarters) mo = Math.ceil(mo / 3) * 3;
    var first = true;
    for (var guard = 0; guard < 200; guard++) {
      if (mo > 11) { y += Math.floor(mo / 12); mo = mo % 12; }
      var n = Math.round(Date.UTC(y, mo, 1) / 864e5);
      if (n > xMax) break;
      // "Dec", with the full year only on January or when the first month shown isn't this year ("Dec 2025"), never "Dec 26"
      if (n >= xMin) { out.push({ n: n, label: MONTHS[mo] + (mo === 0 || (first && y !== thisYear) ? ' ' + y : '') }); first = false; }
      mo += step;
    }
    return out;
  }
  function chartData(m, rangeKey) {
    var span = { '2w': 14, '1m': 30, '3m': 91, 'all': 100000 }[rangeKey] || 30;
    var today = m.today, xMin = Math.max(m.first, today - span);
    if (today - xMin < 6) xMin = today - 6;
    var pts = m.sr.filter(function (x) { return x.n >= xMin; });
    // the last weigh-in before the window, so the lines run in from the left edge instead of starting part-way across
    var lead = null; if (pts.length && pts[0].n > xMin) m.sr.forEach(function (x) { if (x.n < xMin) lead = x; });
    var p = S.profile, dir = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0;
    var goal = dir && p.target != null ? p.target : null;
    var journey = rangeKey === 'all' && goal != null; // with a goal, "All" becomes Journey: your whole history plus the road to the goal
    // Forecast: carry the current trend forward for a quarter of the past shown, so Today always sits about 80% across
    // (2W → 4 days, 1M → 8, 3M → 23, All → a quarter of your history; new users get a short one).
    // If the goal falls inside that window, the forecast stops on it. On All, a goal further out is dated at the edge.
    var fc = null, rate = m.ratePerDay, eta = goalETA(m, goal);
    if (rate != null && pts.length >= 2) {
      var days = Math.max(2, Math.ceil((today - xMin) * 0.25)), reached = false, goalAt = null;
      // with a goal ahead, the dotted line runs from today's trend to where the forecast says you'll reach it
      var slopeDraw = eta ? (goal - m.now) / eta.mid : rate;
      if (eta) {
        if (eta.mid <= days || (journey && eta.mid <= 730)) { days = Math.max(1, Math.ceil(eta.mid)); reached = true; }
        else if (rangeKey === 'all' && eta.mid <= 365) goalAt = today + Math.ceil(eta.mid);
      }
      fc = { x0: today, y0: m.now, x1: today + days, y1: reached ? goal : m.now + slopeDraw * days, reached: reached, goalAt: goalAt };
      // The likely range as a cone: its edges are the fast and slow ends of the range, from today's trend, capped at the goal line
      if (m.rateLo != null) {
        var dirG = goal != null ? (goal > m.now ? 1 : -1) : 0, fast, slow;
        if (eta && eta.early != null) {
          fast = (goal - m.now) / eta.early;
          slow = eta.late != null ? (goal - m.now) / eta.late : (dirG > 0 ? Math.max(0, m.rateLo) : Math.min(0, m.rateHi));
        } else { fast = m.rateHi; slow = m.rateLo; }
        fc.cone = { s1: fast, s2: slow, x1: fc.x1 };
      }
    }
    var xMax = fc ? fc.x1 : today;
    var startT = trendAt(m.sr, xMin); if (startT == null) startT = m.sr[0].t;
    var A = dir ? paceAnchor(m) : null, paceStartX = Math.max(xMin, A ? A.n : m.first), paceEnd = null;
    if (journey && (goal - A.t) * dir > 0) { // the road runs on to where your target pace reaches the goal, if that's later
      paceEnd = A.n + Math.ceil((goal - A.t) * dir / (p.pace / 7));
      xMax = Math.min(Math.max(xMax, paceEnd), today + 730);
    }
    if (fc && fc.cone) fc.cone.x1 = journey ? xMax : fc.x1;
    var band = mBand(p), pe = paceEnd != null ? Math.min(paceEnd, xMax) : xMax;
    var pace = p.goal === 'track' || band ? [] : dir ? (pe > paceStartX ? [[paceStartX, paceAt(m, A, paceStartX)], [pe, paceAt(m, A, pe)]] : []) : [[paceStartX, startT], [pe, startT]];
    return { xMin: xMin, xMax: xMax, today: today, pts: pts, lead: lead, pace: pace, goal: goal, fc: fc, band: band, journey: journey, paceGap: A ? m.now - paceAt(m, A, today) : null, anchor: A };
  }
  var MEAS = null; // measures text the way the chart will draw it, so tags fit their words
  function textW(str, size, weight) { MEAS = MEAS || document.createElement('canvas').getContext('2d'); MEAS.font = weight + ' ' + size + "px 'Mona Sans', system-ui, sans-serif"; return MEAS.measureText(str).width; }
  var CH = null; // last drawn chart geometry, for touch-to-explore
  // Chart text is the 13px Small size. Portrait charts are drawn 350 wide and scaled to the card (~0.9×), so they use 14 to land at 13.
  function chartFS(W) { return W === 350 ? 14 : 13; }
  function chartHTML(m, W, H) {
    if (m.sr.length < 2) { CH = null; return '<p class="empty">Your chart appears after a couple of weigh-ins.</p>'; }
    W = W || 350; H = H || 196;
    var FS = chartFS(W), rk = S.ui.range, c = chartData(m, rk), PL = EDGE ? 0 : units() === 'st' ? 58 : 36, PR = EDGE ? (c.fc && !c.fc.reached ? 0 : 16) : 8, PT = 16, PB = 24, EM = 16; // EM: text keeps this far from the screen edge
    var ys = [];
    c.pts.forEach(function (x) { ys.push(dispNum(x.kg), dispNum(x.t)); if (S.fast) ys.push(dispNum(x.f)); });
    if (c.fc) ys.push(dispNum(c.fc.y1));
    if (c.fc && c.fc.cone) [c.fc.cone.s1, c.fc.cone.s2].forEach(function (sl) { var y = c.fc.y0 + sl * (c.fc.cone.x1 - c.fc.x0); if (c.goal != null) y = c.goal > c.fc.y0 ? Math.min(y, c.goal) : Math.max(y, c.goal); ys.push(dispNum(y)); });
    var dlo = Math.min.apply(null, ys), dhi = Math.max.apply(null, ys);
    // Only stretch the axis for the goal when it's close (or in "All"); otherwise point to it from the edge.
    var goalIn = false, goalEdge = null;
    if (c.goal != null) {
      var g = dispNum(c.goal), dist = g > dhi ? g - dhi : g < dlo ? dlo - g : 0;
      if ((c.fc && c.fc.reached) || rk === 'all' || dist <= Math.max((dhi - dlo) * 0.5, units() === 'kg' ? 0.5 : 1)) { goalIn = true; ys.push(g); }
      else goalEdge = g > dhi ? 'top' : 'bottom';
    }
    var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys), gstep = 0;
    if (EDGE) {
      // Tight fit: the chart is all data. No axis numbers, so no rounding to tidy values.
      // Maintaining: the flat "Steady" line is the reference, so keep it in view.
      // Gaining or losing: the target line never stretches the chart (it's clipped where it runs out).
      if (S.profile.goal === 'maintain') c.pace.forEach(function (q) { var v = dispNum(q[1]); lo = Math.min(lo, v); hi = Math.max(hi, v); });
      if (c.band) { var bh = dispNum(c.band[1]) - dispNum(c.band[0]); lo = Math.min(lo, dispNum(c.band[0]) - bh * 0.2); hi = Math.max(hi, dispNum(c.band[1]) + bh * 0.2); } // your range stays in view, edges and all
      // Never less than 1.5 kg (3.3 lb) tall, so an ordinary wobble never looks like a cliff.
      // Grow away from the goal, so no empty space opens up beyond it.
      var need = units() === 'kg' ? 1.5 : 3.3, more = need - (hi - lo);
      if (more > 0) {
        var gv = goalIn ? dispNum(c.goal) : null;
        if (gv != null && gv >= hi - 1e-9) lo -= more; else if (gv != null && gv <= lo + 1e-9) hi += more; else { lo -= more / 2; hi += more / 2; }
      }
      // Margins in pixels. When the goal is the edge of what's shown, the goal line IS the chart's edge (no margin):
      // the top when gaining, the floor when losing. Its label goes inside. Otherwise just room for the dots,
      // plus room at the top for "Today" when the line would run into it at the bottom.
      PT = 0;
      var gEdgeTop = goalIn && dispNum(c.goal) >= hi - 1e-9, gEdgeBot = goalIn && dispNum(c.goal) <= lo + 1e-9;
      var lo0 = lo, hi0 = hi;
      var fit = function (topPx, botPx) { var k = (hi0 - lo0) / (H - PB - topPx - botPx); hi = hi0 + topPx * k; lo = lo0 - botPx * k; };
      var dotRoom = c.fc && c.fc.reached ? 7 : 1; // the forecast's goal dot sits on the goal line: keep it whole
      var tagRoom = FS + 18; // a faraway goal's tag sits in its own strip, top (gaining) or bottom (losing)
      var botPx = gEdgeBot ? dotRoom - 1 : goalEdge === 'bottom' ? tagRoom : 12, topPx = gEdgeTop ? dotRoom : goalEdge === 'top' ? tagRoom : 12;
      fit(topPx, botPx);
      if (c.fc && !gEdgeTop && goalEdge !== 'top') { // would the data run into "Today" at the foot of its line? then make room for it at the top
        var txp = PL + (c.today - c.xMin) / (c.xMax - c.xMin) * (W - PL - PR);
        var Yp = function (v) { return (hi - v) / (hi - lo) * (H - PB); };
        var hit = c.pts.some(function (q) { var qx = PL + (q.n - c.xMin) / (c.xMax - c.xMin) * (W - PL - PR); if (qx < txp - FS * 3.2 || qx > txp) return false; return [q.kg, q.t, S.fast ? q.f : q.t].some(function (v) { return Yp(dispNum(v)) > H - PB - FS - 10; }); });
        if (hit || gEdgeBot) fit(FS + 14, botPx);
      }
    } else {
      // keep the pace line in view only where it doesn't flatten the data
      c.pace.forEach(function (q) { var v = dispNum(q[1]); if (v >= lo - (hi - lo) * 0.25 && v <= hi + (hi - lo) * 0.25) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
      if (rk === '2w') { var need2 = units() === 'kg' ? 2 : 4.4; if (hi - lo < need2) { var mid = (hi + lo) / 2; lo = mid - need2 / 2; hi = mid + need2 / 2; } }
      var padY = Math.max((hi - lo) * 0.1, units() === 'kg' ? 0.3 : 0.6);
      lo -= padY; hi += padY;
      var step = niceStep(hi - lo, 5); lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
      // keep the axis tight, but draw only about three gridlines
      gstep = step; while ((hi - lo) / gstep > 4.5) gstep *= 2;
    }
    function X(n) { return PL + (n - c.xMin) / (c.xMax - c.xMin) * (W - PL - PR); }
    function Y(v) { return PT + (hi - v) / (hi - lo) * (H - PT - PB); }
    // Labels: on the Trend chart each one is queued with a few candidate spots (best first) and placed at the end,
    // in the first spot that's clear of the lines, the dots and the labels already placed.
    var LQ = [], ACS = 'font-weight:600;fill:var(--accent);stroke:var(--surface);stroke-width:4px;stroke-linejoin:round;paint-order:stroke';
    function label(o) { if (EDGE) LQ.push(o); else { var k = o.c[0]; s += '<text' + (o.id ? ' id="' + o.id + '"' : '') + ' x="' + k[0].toFixed(1) + '" y="' + k[1].toFixed(1) + '"' + (k[2] === 'end' ? ' text-anchor="end"' : '') + ' style="' + o.st + '">' + o.t + '</text>'; } }
    var s = '<svg id="chart" class="chart" style="font-size:' + FS + 'px" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Chart of daily weigh-ins, your trend' + (c.goal != null ? ' and your goal' : '') + '. Your trend is ' + fmtW(m.now) + '. Touch and drag to read any day.">';
    s += '<defs><clipPath id="plot"><rect x="' + PL + '" y="0" width="' + (W - PL) + '" height="' + (H - PB + 2) + '"/></clipPath>' +
      '<linearGradient id="trendfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--data);stop-opacity:.22"/><stop offset="1" style="stop-color:var(--data);stop-opacity:0"/></linearGradient></defs>';
    if (c.band) { var bt = Y(dispNum(c.band[1])), bb = Y(dispNum(c.band[0])); s += '<rect x="' + PL + '" y="' + bt.toFixed(1) + '" width="' + (W - PL - PR) + '" height="' + Math.max(1, bb - bt).toFixed(1) + '" fill="var(--band)" fill-opacity="0.6"/>' +
      '<path d="M' + PL + ' ' + bt.toFixed(1) + 'H' + (W - PR) + 'M' + PL + ' ' + bb.toFixed(1) + 'H' + (W - PR) + '" stroke="var(--steady)" stroke-opacity="0.45" stroke-width="1"/>'; } // your range, when maintaining
    if (EDGE && !(goalIn && Math.abs(Y(dispNum(c.goal)) - (H - PB)) < 1)) s += '<path d="M0 ' + (H - PB) + 'H' + W + '" stroke="var(--line)" stroke-width="1"/>'; // a baseline under the dates (unless the goal is the floor)
    else for (var y = Math.ceil(lo / gstep - 1e-9) * gstep; y <= hi + 1e-9; y += gstep) {
      s += '<path d="M' + PL + ' ' + Y(y).toFixed(1) + 'H' + (W - PR) + '" stroke="var(--line)" stroke-width="1"/>';
      s += '<text x="0" y="' + (Y(y) + FS * 0.35).toFixed(1) + '">' + axisLabel(y) + '</text>';
    }
    var lastX = -1e9;
    xTicks(c.xMin, c.xMax, rk).forEach(function (tk) {
      var x = X(tk.n);
      var hw = tk.label.length * FS * 0.29, anchor = 'middle';
      if (EDGE) { if (x < EM || x > W - EM) return; if (x - hw < EM) anchor = 'start'; else if (x + hw > W - EM) anchor = 'end'; } // keep dates off the screen edge
      else if (x - hw < PL - 2) anchor = 'start'; else if (x + hw > W) anchor = 'end';
      var left = anchor === 'start' ? x : anchor === 'end' ? x - hw * 2 : x - hw;
      if (left < lastX + 8) return; // would collide with the previous label (lastX is its right edge)
      lastX = left + hw * 2;
      s += '<text x="' + x.toFixed(1) + '" y="' + (H - 4) + '" text-anchor="' + anchor + '">' + tk.label + '</text>';
    });
    if (rk === '2w') for (var dd = c.xMin; dd <= c.xMax; dd++) s += '<path d="M' + X(dd).toFixed(1) + ' ' + (H - PB) + 'v4" stroke="var(--border)" stroke-width="1"/>';
    if (c.fc) { // where real data ends and the forecast begins
      var tx = X(c.today), ty0 = PT, ty1 = H - PB;
      if (EDGE && goalIn && c.fc.goalAt) { // the goal's date sits at the right end of the goal line: stop the Today line short of it
        var gy2 = Math.min(Math.max(Y(dispNum(c.goal)), 0.75), H - PB - 0.75), dw = ('≈ ' + fmtDate(isoOf(c.fc.goalAt)) + ' →').length * FS * 0.56;
        if (tx > W - PR - EM - dw - 6) { if (gy2 < FS + 6) ty0 = gy2 + FS + 10; else ty1 = gy2 - FS - 10; }
      }
      if (goalIn) { var gyT = Y(dispNum(c.goal)); if (gyT < Y(dispNum(m.now))) ty0 = Math.max(ty0, gyT); else ty1 = Math.min(ty1, gyT); } // no further than the goal line
      s += '<path d="M' + tx.toFixed(1) + ' ' + ty0.toFixed(1) + 'V' + ty1.toFixed(1) + '" stroke="var(--border)" stroke-width="1.5"/>';
      // "Today" sits at the foot of the line, unless the data there would run into it (usually when losing)
      var hitsToday = EDGE && c.pts.some(function (q) { var qx = X(q.n); if (qx < tx - FS * 3.2 || qx > tx) return false; return [q.kg, q.t, S.fast ? q.f : q.t].some(function (v) { return Y(dispNum(v)) > H - PB - FS - 10; }); });
      if (EDGE && goalIn && !(c.fc && c.fc.reached)) { // or where it would overlap the goal's label
        var gly = Y(dispNum(c.goal)) - 5, glw = ('Goal ' + fmtW(c.goal)).length * FS * 0.56;
        if (!EDGE && gly > H - PB - 5 - FS - 4 && W - PR - EM - glw < tx - 6) hitsToday = true;
        if (EDGE && Math.abs(Y(dispNum(c.goal)) - (H - PB)) < 1) hitsToday = true; // goal is the floor: its label sits along the bottom
      }
      var todayTop = goalEdge === 'bottom' || hitsToday;
      var goalAbove = goalIn && c.goal > m.now; // the line starts at the goal, so the label can't go above it
      if (goalAbove) todayTop = false;
      var tFoot = H - PB - 5, tTop = Math.max(ty0, PT) + FS + 2, tst = 'font-weight:600;fill:var(--muted);stroke:var(--surface);stroke-width:4px;stroke-linejoin:round;paint-order:stroke';
      var tc = [[tx - 6, tFoot, 'end'], [tx + 6, tFoot, 'start']], tct = [[tx - 6, tTop, 'end'], [tx + 6, tTop, 'start']];
      var tmid = [0.75, 0.5, 0.25].map(function (f) { return ty0 + FS + (ty1 - ty0 - FS) * f; }), tcm = [];
      tmid.forEach(function (y) { tcm.push([tx + 6, y, 'start'], [tx - 6, y, 'end']); }); // or part-way along its line
      label({ t: 'Today', st: tst, pri: 5, c: EDGE ? (todayTop ? tct.concat(tc) : tc.concat(tct)).concat(tcm) : [todayTop ? [tx + 4, PT + FS, 'start'] : [tx + 4, H - PB - 5, 'start']] });
    }
    var paceOff = null;
    if (c.pace.length && c.paceGap != null) { var py0 = Y(dispNum(c.pace[0][1])), py1 = Y(dispNum(c.pace[1][1])); if (py0 < 0 && py1 < 0) paceOff = 'top'; else if (py0 > H - PB && py1 > H - PB) paceOff = 'bottom'; }
    s += '<g clip-path="url(#plot)">';
    // goal line
    if (goalIn) {
      var gy = Math.min(Math.max(Y(dispNum(c.goal)), 0.75), H - PB - 0.75);
      s += '<path d="M' + PL + ' ' + gy.toFixed(1) + 'H' + (W - PR) + '" stroke="var(--data)" stroke-opacity="0.45" stroke-width="1.5"/>';
      var gl = c.fc && c.fc.reached; // forecast ends on the goal line: put the goal label on the left so they don't collide
      var gtxt = 'Goal ' + esc(fmtW(c.goal).replace('.0 ', ' ').replace(/\.0$/, ''));
      if (EDGE) {
        // label inside the chart: under the line when it's the top edge, above it otherwise.
        // Left end first (furthest from where you are now), right end if data sits under it there.
        var below = gy < FS + 6, ly0 = below ? gy + FS + 4 : gy - 5, glw2 = gtxt.length * FS * 0.56;
        var clear = function (x0) { return !c.pts.some(function (q) { var qx = X(q.n); if (qx < x0 - 6 || qx > x0 + glw2 + 6) return false; return [q.kg, q.t, S.fast ? q.f : q.t].some(function (v) { var qy = Y(dispNum(v)); return qy > ly0 - FS - 4 && qy < ly0 + 6; }); }); };
        var dated = c.fc && c.fc.goalAt, ly1 = below ? ly0 : gy + FS + 4, txg = c.fc ? X(c.today) : -1e9;
        // On All, when the goal is beyond the edge, its date sits at the right end of the goal line, pointing on
        if (dated) label({ t: '≈ ' + fmtDate(isoOf(c.fc.goalAt)) + ' →', st: ACS, pri: 2, c: [[W - PR - EM, ly0, 'end']] });
        // Left end first (furthest from where you are now), then the right end, then either side of Today, then the other side of the line
        var gc = [[PL + EM, ly0, 'start'], [W - PR - EM, ly0, 'end'], [txg + 8, ly0, 'start'], [txg - 8, ly0, 'end'], [(PL + W - PR) / 2, ly0, 'middle']];
        if (!below) gc = gc.concat(gc.map(function (k) { return [k[0], ly1, k[2]]; }));
        label({ t: gtxt, st: ACS, pri: 3, c: gc });
      } else s += '<text x="' + (gl ? PL + 4 : W - PR) + '" y="' + (gy - 5).toFixed(1) + '" text-anchor="' + (gl ? 'start' : 'end') + '" style="font-weight:600;fill:var(--accent)">' + gtxt + '</text>';
    }
    // pace line
    if (c.pace.length) s += '<path d="M' + X(c.pace[0][0]).toFixed(1) + ' ' + Y(dispNum(c.pace[0][1])).toFixed(1) + 'L' + X(c.pace[1][0]).toFixed(1) + ' ' + Y(dispNum(c.pace[1][1])).toFixed(1) + '" stroke="var(--goal)" stroke-width="1.5" stroke-dasharray="4 4" fill="none"/>';
    var LP = c.lead ? [c.lead].concat(c.pts) : c.pts; // lines (not dots) start from the weigh-in just off the left edge
    function path(key) { return LP.map(function (x, i) { return (i ? 'L' : 'M') + X(x.n).toFixed(1) + ' ' + Y(dispNum(x[key])).toFixed(1); }).join(''); }
    // a smooth curve through the points (Catmull-Rom as cubic Béziers)
    function smooth(key) {
      var P = LP.map(function (x) { return [X(x.n), Y(dispNum(x[key]))]; });
      if (P.length < 3) return path(key);
      var d = 'M' + P[0][0].toFixed(1) + ' ' + P[0][1].toFixed(1);
      for (var i = 0; i < P.length - 1; i++) {
        var p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
        d += 'C' + (p1[0] + (p2[0] - p0[0]) / 6).toFixed(1) + ' ' + (p1[1] + (p2[1] - p0[1]) / 6).toFixed(1) + ' ' + (p2[0] - (p3[0] - p1[0]) / 6).toFixed(1) + ' ' + (p2[1] - (p3[1] - p1[1]) / 6).toFixed(1) + ' ' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
      }
      return d;
    }
    // each weigh-in is its own reading: a dot, not a line joining days
    var dr = rk === '2w' ? 3 : rk === 'all' ? 1.8 : 2.4;
    c.pts.forEach(function (x) { s += '<circle cx="' + X(x.n).toFixed(1) + '" cy="' + Y(dispNum(x.kg)).toFixed(1) + '" r="' + dr + '" fill="var(--daily)"/>'; });
    var tp = smooth('t'), tf = LP[0], tl = c.pts[c.pts.length - 1];
    s += '<path class="trend-fill" d="' + tp + 'L' + X(tl.n).toFixed(1) + ' ' + (H - PB) + 'L' + X(tf.n).toFixed(1) + ' ' + (H - PB) + 'Z" fill="url(#trendfill)"/>';
    // forecast
    if (c.fc && c.fc.cone) { // the likely range, behind the best-estimate line
      var cpts = function (sl) {
        var cx1 = c.fc.cone.x1, yEnd = c.fc.y0 + sl * (cx1 - c.fc.x0);
        if (c.goal != null && sl !== 0 && (yEnd - c.goal) * (c.goal - c.fc.y0) > 0) { var xc = c.fc.x0 + (c.goal - c.fc.y0) / sl; return [[xc, c.goal], [cx1, c.goal]]; }
        return [[cx1, yEnd]];
      };
      var poly = [[c.fc.x0, c.fc.y0]].concat(cpts(c.fc.cone.s1), cpts(c.fc.cone.s2).reverse());
      s += '<path d="' + poly.map(function (q, i) { return (i ? 'L' : 'M') + X(q[0]).toFixed(1) + ' ' + Y(dispNum(q[1])).toFixed(1); }).join('') + 'Z" fill="var(--accent)" fill-opacity="0.14"/>';
    }
    if (c.fc) {
      var fx1 = X(c.fc.x1), fy1 = Y(dispNum(c.fc.y1));
      s += '<path d="M' + X(c.fc.x0).toFixed(1) + ' ' + Y(dispNum(c.fc.y0)).toFixed(1) + 'L' + fx1.toFixed(1) + ' ' + fy1.toFixed(1) + '" stroke="var(--data)" stroke-opacity="0.75" stroke-width="3" stroke-dasharray="0.5 6" stroke-linecap="round" fill="none"/>';
      if (c.fc.reached) {
        s += '<circle cx="' + fx1.toFixed(1) + '" cy="' + fy1.toFixed(1) + '" r="4.5" fill="var(--surface)" stroke="var(--data)" stroke-width="2"/>';
        var fyA = fy1 + (c.fc.y1 > m.now ? 18 : -10), fyB = fy1 + (c.fc.y1 > m.now ? -10 : 18);
        label({ t: '≈ ' + fmtDate(isoOf(c.fc.x1)), st: ACS, pri: 1, c: [[fx1 - 8, fyA, 'end'], [fx1 + 8, fyA, 'start'], [fx1 - 8, fyB, 'end'], [fx1 + 8, fyB, 'start']] });
      }
    }
    if (c.journey && EDGE && c.goal != null && Math.abs(c.goal - m.now) > 0.05) {
      var bx = X(c.today), ny = Y(dispNum(m.now)), gyB = Math.min(Math.max(Y(dispNum(c.goal)), 0.75), H - PB - 0.75), upB = gyB < ny, b1 = ny + (upB ? -12 : 12);
      if (Math.abs(gyB - b1) > FS + 12) {
        var gtx = fmtDelta(c.goal - m.now) + ' to go', gmY = (b1 + gyB) / 2 + FS * 0.35, gq = Math.abs(gyB - b1) / 4;
        s += '<path d="M' + bx.toFixed(1) + ' ' + b1.toFixed(1) + 'V' + gyB.toFixed(1) + '" stroke="var(--data)" stroke-opacity="0.6" stroke-width="2" fill="none"/>';
        s += '<path d="M' + (bx - 4).toFixed(1) + ' ' + b1.toFixed(1) + 'H' + (bx + 4).toFixed(1) + '" stroke="var(--data)" stroke-opacity="0.6" stroke-width="2" fill="none"/>';
        label({ t: gtx, st: ACS, pri: 4, c: [[bx - 10, gmY, 'end'], [bx + 10, gmY, 'start'], [bx - 10, gmY - gq, 'end'], [bx - 10, gmY + gq, 'end'], [bx + 10, gmY - gq, 'start'], [bx + 10, gmY + gq, 'start']] });
      }
    }
    if (S.fast) {
      var fl = c.pts[c.pts.length - 1];
      s += '<path class="draw" d="' + smooth('f') + '" stroke="var(--fast)" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round"/>';
      s += '<circle cx="' + X(fl.n).toFixed(1) + '" cy="' + Y(dispNum(fl.f)).toFixed(1) + '" r="3.5" fill="var(--fast)" stroke="var(--surface)" stroke-width="2"/>';
    }
    s += '<path class="draw" d="' + tp + '" stroke="var(--data)" stroke-width="3" fill="none" stroke-linejoin="round" stroke-linecap="round"/>';
    var lp = c.pts[c.pts.length - 1], lx = X(lp.n), ly = Y(dispNum(lp.t));
    s += '<circle class="glow" cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="11" fill="var(--data)" fill-opacity=".18"/>';
    s += '<circle cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="5" fill="var(--data)" stroke="var(--surface)" stroke-width="2.5"/>';
    s += '</g>';
    var eA = ly < PT + 18 ? ly + 22 : ly - 11, eB = ly < PT + 18 ? ly - 11 : ly + 22;
    label({ id: 'endlabel', t: fmtW(lp.t), st: ACS, pri: 0, c: [[lx - 9, eA, 'end'], [lx - 9, eB, 'end'], [lx + 9, eA, 'start'], [lx + 9, eB, 'start']] });
    if (EDGE) s += placeLabels();
    function placeLabels() {
      // What labels must stay off: the lines (sampled every few pixels), the dots, and each other
      var P = [], placed = [], out = '';
      function seg(x0, y0, x1, y1, wt) { var n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3)); for (var i = 0; i <= n; i++) P.push([x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, wt]); }
      function line(key, wt) { for (var i = 1; i < c.pts.length; i++) seg(X(c.pts[i - 1].n), Y(dispNum(c.pts[i - 1][key])), X(c.pts[i].n), Y(dispNum(c.pts[i][key])), wt); }
      line('t', 10); if (S.fast) line('f', 8);
      c.pts.forEach(function (q) { P.push([X(q.n), Y(dispNum(q.kg)), 3]); });
      if (c.pace.length) seg(X(c.pace[0][0]), Y(dispNum(c.pace[0][1])), X(c.pace[1][0]), Y(dispNum(c.pace[1][1])), 6);
      if (c.fc) { seg(X(c.fc.x0), Y(dispNum(c.fc.y0)), X(c.fc.x1), Y(dispNum(c.fc.y1)), 8); seg(tx, ty0, tx, ty1, 8); P.push([X(c.fc.x1), Y(dispNum(c.fc.y1)), 40]); }
      [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]].forEach(function (d) { P.push([lx + d[0], ly + d[1], 40]); }); // your trend's dot
      if (goalEdge) placed.push([PL + EM, goalEdge === 'top' ? 4 : H - PB - FS - 14, PL + EM + textW('Goal 00.0 kg · 0.0 kg to go ↑', FS, 600) + 20, goalEdge === 'top' ? FS + 14 : H - PB - 4]);
      if (paceOff) { var pw3 = textW('Target pace 0.0 kg above ↑', FS, 600) + 20; placed.push([W - PR - EM - pw3, paceOff === 'top' ? 4 : H - PB - FS - 14, W - PR - EM, paceOff === 'top' ? FS + 14 : H - PB - 4]); }
      var gyL = goalIn ? Math.min(Math.max(Y(dispNum(c.goal)), 0.75), H - PB - 0.75) : null;
      function cost(b) {
        var k = 0;
        if (b[0] < EM - 0.5 || b[2] > W - EM + 0.5 || b[1] < 0 || b[3] > H - PB + 2) k += 5000;
        placed.forEach(function (q) { if (b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) k += 2000; });
        if (gyL != null && b[1] < gyL - 1 && b[3] > gyL + 1) k += 300; // never straddle the goal line
        P.forEach(function (p) { if (p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3]) k += p[2]; });
        return k;
      }
      LQ.sort(function (a, b) { return a.pri - b.pri; }).forEach(function (o) {
        var w = textW(o.t.replace(/&amp;/g, '&'), FS, 600), best = null, bk = 1e12;
        o.c.forEach(function (k) {
          var l = k[2] === 'end' ? k[0] - w : k[2] === 'middle' ? k[0] - w / 2 : k[0], b = [l - 3, k[1] - FS * 0.78 - 2, l + w + 3, k[1] + FS * 0.22 + 2], ck = cost(b);
          if (ck < bk - 0.5) { bk = ck; best = [k, b]; }
        });
        placed.push(best[1]);
        var k = best[0];
        out += '<text' + (o.id ? ' id="' + o.id + '"' : '') + ' x="' + k[0].toFixed(1) + '" y="' + k[1].toFixed(1) + '"' + (k[2] !== 'start' ? ' text-anchor="' + k[2] + '"' : '') + ' style="' + o.st + '">' + o.t + '</text>';
      });
      return out;
    }
    if (paceOff) {
      // Your target line has left the view (you're well ahead or behind it): say where it is instead of stretching the chart
      var ptag = 'Target pace ' + fmtDelta(Math.abs(c.paceGap)) + (paceOff === 'top' ? ' above ↑' : ' below ↓');
      var tw3 = textW(ptag, FS, 600) + 20, th3 = FS + 10, tx3 = W - PR - EM - tw3, ty3 = paceOff === 'top' ? 4 : H - PB - th3 - 4;
      if (goalEdge === paceOff && EDGE) tx3 = Math.max(tx3, PL + EM + textW('Goal 00.0 kg · 0.0 kg to go ↑', FS, 600) + 28);
      s += '<rect x="' + tx3.toFixed(1) + '" y="' + ty3.toFixed(1) + '" width="' + tw3.toFixed(1) + '" height="' + th3 + '" rx="' + (th3 / 2) + '" fill="none" stroke="var(--goal)" stroke-width="1.5" stroke-dasharray="4 4"/>';
      s += '<text x="' + (tx3 + 10).toFixed(1) + '" y="' + (ty3 + th3 / 2 + FS * 0.35).toFixed(1) + '" style="font-weight:600;fill:var(--muted)">' + ptag + '</text>';
    }
    if (goalEdge) {
      // A faraway goal: a tag in the corner, clearly not a line on the chart ("Goal 80 kg · 2.7 kg to go ↑")
      var gtag = 'Goal ' + esc(fmtW(c.goal).replace('.0 ', ' ').replace(/\.0$/, '')) + ' · ' + fmtDelta(c.goal - m.now) + ' to go ' + (goalEdge === 'top' ? '↑' : '↓');
      var tw2 = textW(gtag.replace(/&amp;/g, '&'), FS, 600) + 20, th2 = FS + 10, tx2 = PL + EM, ty2 = goalEdge === 'top' ? 4 : H - PB - th2 - 4;
      if (!EDGE) { tx2 = W - PR - tw2; ty2 = goalEdge === 'top' ? 0 : H - PB - th2; }
      s += '<rect x="' + tx2.toFixed(1) + '" y="' + ty2.toFixed(1) + '" width="' + tw2.toFixed(1) + '" height="' + th2 + '" rx="' + (th2 / 2) + '" fill="var(--raised)"/>';
      s += '<text x="' + (tx2 + 10).toFixed(1) + '" y="' + (ty2 + th2 / 2 + FS * 0.35).toFixed(1) + '" style="font-weight:600;fill:var(--accent)">' + gtag + '</text>';
    }
    // touch-to-explore overlay
    s += '<g id="scrub" style="display:none;pointer-events:none"><path id="scrub-line" d="" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3"/>' +
      '<circle id="scrub-day" r="4" fill="var(--surface)" stroke="var(--muted)" stroke-width="2"/><circle id="scrub-fast" r="3.5" fill="var(--fast)" stroke="var(--surface)" stroke-width="2" style="display:' + (S.fast ? '' : 'none') + '"/><circle id="scrub-trend" r="5" fill="var(--data)" stroke="var(--surface)" stroke-width="2"/></g>';
    s += '<rect id="chart-hit" x="' + PL + '" y="0" width="' + (W - PL - PR) + '" height="' + (H - PB) + '" fill="transparent" style="touch-action:pan-y;cursor:crosshair"/>';
    s += '</svg>';
    CH = { W: W, H: H, PT: PT, PB: PB, X: X, Y: Y, pts: c.pts, fc: c.fc, goal: c.goal, today: c.today, xMax: c.xMax, inv: function (px) { return c.xMin + (px - PL) / (W - PL - PR) * (c.xMax - c.xMin); } };
    return s;
  }
  function readoutIdle() { return 'Touch and drag the chart to explore'; }
  var readoutT;
  function bindChart() {
    var svg = document.getElementById('chart'), hit = document.getElementById('chart-hit');
    if (!svg || !hit || !CH) return;
    var g = document.getElementById('scrub'), line = document.getElementById('scrub-line'), dd = document.getElementById('scrub-day'), dt = document.getElementById('scrub-trend');
    var ro = document.getElementById('readout'), end = document.getElementById('endlabel');
    function show(e) {
      var r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * CH.W;
      if (CH.fc && vx > CH.X(CH.today) + 4) { showFuture(vx); return; }
      var best = null, bd = 1e9;
      CH.pts.forEach(function (p) { var d = Math.abs(CH.X(p.n) - vx); if (d < bd) { bd = d; best = p; } });
      if (!best) return;
      var x = CH.X(best.n);
      line.setAttribute('d', 'M' + x.toFixed(1) + ' ' + CH.PT + 'V' + (CH.H - CH.PB));
      dd.setAttribute('cx', x); dd.setAttribute('cy', CH.Y(dispNum(best.kg)));
      dt.setAttribute('cx', x); dt.setAttribute('cy', CH.Y(dispNum(best.t)));
      var df = document.getElementById('scrub-fast'); if (df && S.fast) { df.setAttribute('cx', x); df.setAttribute('cy', CH.Y(dispNum(best.f))); }
      g.style.display = ''; if (end) end.style.display = 'none';
      clearTimeout(readoutT);
      ro.classList.add('on');
      ro.innerHTML = '<b>' + fmtDay(best.d, true) + '</b><span>Weighed <b class="num">' + fmtW(best.kg) + '</b></span><span>Trend <b class="num" style="color:var(--accent)">' + fmtW(best.t) + '</b></span>' + (S.fast ? '<span>Faster <b class="num" style="color:var(--fast)">' + fmtW(best.f) + '</b></span>' : '');
    }
    // Past Today, the readout follows the forecast: its best estimate and likely range for that day, stopping at the goal
    function showFuture(vx) {
      var f = CH.fc, n = Math.max(CH.today + 1, Math.min(Math.round(CH.inv(vx)), CH.xMax)), k = (f.y1 - f.y0) / Math.max(1, f.x1 - f.x0);
      var cap = function (y) { return CH.goal != null && (y - CH.goal) * (CH.goal - f.y0) > 0 ? CH.goal : y; };
      var est = cap(f.y0 + k * (n - f.x0)), x = CH.X(n);
      line.setAttribute('d', 'M' + x.toFixed(1) + ' ' + CH.PT + 'V' + (CH.H - CH.PB));
      dt.setAttribute('cx', x); dt.setAttribute('cy', CH.Y(dispNum(est))); dd.setAttribute('cx', -99);
      var df = document.getElementById('scrub-fast'); if (df) df.setAttribute('cx', -99);
      g.style.display = ''; if (end) end.style.display = 'none';
      clearTimeout(readoutT); ro.classList.add('on');
      var rng = '';
      if (f.cone) { var a = cap(f.y0 + f.cone.s1 * (n - f.x0)), b = cap(f.y0 + f.cone.s2 * (n - f.x0)), lo = Math.min(a, b), hi = Math.max(a, b); if (hi - lo >= 0.05) rng = '<span>likely <b class="num">' + fmtW(lo).replace(/ (kg|lb)$/, '') + '–' + fmtW(hi) + '</b></span>'; }
      ro.innerHTML = '<b>' + fmtDay(isoOf(n), true) + '</b><span>Forecast <b class="num" style="color:var(--accent)">' + fmtW(est) + '</b></span>' + rng;
    }
    function hide() {
      g.style.display = 'none'; if (end) end.style.display = '';
      readoutT = setTimeout(function () { ro.classList.remove('on'); ro.textContent = readoutIdle(); }, 1500);
    }
    hit.addEventListener('pointerdown', function (e) { show(e); });
    hit.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse' || e.buttons || e.pressure > 0) show(e); });
    hit.addEventListener('pointerup', hide);
    hit.addEventListener('pointercancel', hide);
    hit.addEventListener('pointerleave', hide);
  }
  // Typical day-to-day noise (75th percentile, last 60 days)
  function bounce(m) {
    var r = m.sr.filter(function (x) { return x.n > m.today - 60; });
    if (r.length < 10) return null;
    // Compare each weigh-in with the average of weigh-ins within 3 days either side, so a steady
    // gain or loss (which the trend lags behind) isn't mistaken for day-to-day noise.
    var g = r.map(function (x) {
      var nb = m.sr.filter(function (y) { return Math.abs(y.n - x.n) <= 3; });
      var avg = nb.reduce(function (a, y) { return a + y.kg; }, 0) / nb.length;
      return Math.abs(x.kg - avg);
    }).sort(function (a, b) { return a - b; });
    return Math.max(0.1, g[Math.floor(0.75 * (g.length - 1))]);
  }

  // ---------------- Settings ----------------
  function viewSettings() {
    var p = S.profile;
    var h = '<header class="head"><button type="button" class="iconbtn" data-act="home" aria-label="Back">' + I.back + '</button><h1 class="brand grow">Settings</h1></header>';
    h += '<section class="card"><h2 class="section-title">You</h2>' +
      '<div class="field"><label class="lbl" for="s-name">First name</label><input id="s-name" class="text" type="text" maxlength="30" value="' + esc(p.name) + '" data-change="name"></div>' +
      '<div class="field"><span class="lbl">Units</span>' + seg('units', [['kg', 'kg'], ['st', 'st &amp; lb'], ['lb', 'lb']], p.units, true) + '</div></section>';
    h += '<section class="card"><h2 class="section-title">Gym</h2><div class="group"><div class="lrow"><span class="lbl">Include Gym Tracker</span>' + seg('gym', [['0', 'Off'], ['1', 'On']], S.gym ? '1' : '0') + '</div>' +
      '<p class="hint">Adds a Gym button next to settings for logging workouts. Turning it off hides it but keeps anything you’ve logged.</p></div>' +
      (S.gym ? '<div class="group"><span class="lbl">Benchmarks for</span>' + seg('gymStd', [['m', 'Men’s'], ['f', 'Women’s']], stdOn() ? S.gymStd : null, true) +
        '<p class="hint">Beginner to Elite for squat, bench and deadlift, as multiples of your bodyweight. They’re common coaching rules of thumb, not a ranking against other lifters. Men’s and women’s benchmarks differ; DOTS uses this choice too.</p></div>' : '') +
      (S.gym ? levelPicker() : '') +
      (S.gym ? '<div class="group"><div class="lrow"><span class="lbl">Count bodyweight exercises</span>' + seg('gymBody', [['0', 'Off'], ['1', 'On']], S.gymBody ? '1' : '0') + '</div>' +
        '<p class="hint">Adds your bodyweight × reps for pull-ups and other bodyweight exercises to weight lifted and Total achievements, using your trend weight that day. Banded sets count as full bodyweight here: band help is only an estimate.</p></div>' : '') +
      (S.gym ? bandsGroup() : '') +
      (S.gym ? '<div class="group">' + gymFileBtn('Import workouts', 'btn secondary') + '<p class="hint">' + (hasWorkouts() ? S.training.workouts.length + ' workouts so far. ' : '') + 'Add sessions from Gym Log or a workout history file. Sessions you already have are skipped.</p></div>' : '') + '</section>';
    if (S.gym) h += unitsCard();
    h += '<section class="card"><h2 class="section-title">Goal</h2>' + seg('goal', [['lose', 'Lose'], ['maintain', 'Maintain'], ['gain', 'Gain'], ['track', 'Track']], p.goal, true);
    if (p.goal === 'maintain') h += maintainFields('s-goal', 'settings', p.target, p.tol || 1, 'tol', true);
    else if (p.goal === 'track') h += '<p class="hint">Just your trend and weigh-ins: no targets, no pace colours.</p>';
    else {
      h += '<div class="field"><span class="lbl">Goal weight <span class="opt">(optional)</span></span><div class="wrow"><div class="grow">' + wInput('s-goal', p.target, { size: 'small', pick: 'settings', label: 'Goal weight' }) + '</div><button type="button" class="btn small" data-act="saveGoal">Save</button></div></div>';
      var mNow = model();
      paceCtx['s-pace'] = { goal: p.goal, pace: p.pace, kg: mNow ? mNow.now : null, target: p.target, u: p.units };
      h += '<div class="field"><span class="lbl">Pace</span>' + paceControl('s-pace', paceCtx['s-pace']) + '</div>';
    }
    h += '</section>';
    h += '<section class="card"><h2 class="section-title">Turtle\u2019s personality</h2><div class="group">' + seg('tone', [['off', 'Off'], ['calm', 'Calm'], ['cheerful', 'Cheerful'], ['cheeky', 'Cheeky']], S.tone || 'calm', true) +
      '<p class="hint">One line about how your trend is going, under your trend number. Now and then it marks your progress with a fun comparison.</p></div>' +
      '<div class="group"><div class="lrow"><span class="lbl">Food comparisons</span>' + seg('foodFun', [['0', 'Off'], ['1', 'On']], S.foodFun === false ? '0' : '1') + '</div>' +
      '<div class="lrow"><span class="lbl">Drink comparisons</span>' + seg('drinkFun', [['0', 'Off'], ['1', 'On']], S.drinkFun ? '1' : '0') + '</div>' +
      '<p class="hint">Food: things like Jaffa Cakes and Toblerones. Drink: pints and bottles of wine, off unless you turn it on.</p></div></section>';
    h += '<section class="card"><h2 class="section-title">Appearance</h2>' + seg('theme', [['auto', 'Match phone'], ['dark', 'Dark'], ['light', 'Light']], S.theme, true) + '</section>';

    // weigh-ins
    var ws = S.weights.slice().sort(function (a, b) { return a.d < b.d ? 1 : -1; });
    h += '<section class="card"><h2 class="section-title">Weigh-ins</h2>' +
      '<div class="field"><span class="lbl">Add or change a past day</span><input id="s-date" class="date" type="date" max="' + todayISO() + '" value="' + todayISO() + '" aria-label="Date">' +
      '<div class="wrow"><div class="grow">' + wInput('s-past', null, { size: 'small', label: 'Weight', pick: 'settings' }) + '</div><button type="button" class="btn small" data-act="addPast">Add</button></div></div>';
    if (ws.length) {
      h += '<div class="list">' + ws.slice(0, S.ui.showAll ? ws.length : 14).map(function (w) {
        return '<div class="row"><span class="d">' + fmtDay(w.d, true) + '</span><span class="w num">' + fmtW(w.kg) + '</span><button type="button" class="iconbtn" data-act="delW" data-d="' + w.d + '" aria-label="Delete weigh-in on ' + fmtDay(w.d) + '">' + I.x + '</button></div>';
      }).join('') + '</div>';
      if (ws.length > 14 && !S.ui.showAll) h += '<button type="button" class="textbtn" data-act="showAll">Show all ' + ws.length + '</button>';
    }
    h += '</section>';

    if (IS_BETA) { var cp = localStorage.getItem(KEY + '.copied');
      h += '<section class="card betacard"><h2 class="section-title">Beta ' + VERSION + '</h2><p class="hint">This is the test copy. It uses its own copy of your data' + (cp ? ', taken ' + (cp.slice(0, 10) === todayISO() ? 'today' : fmtShort(cp.slice(0, 10))) + ' at ' + hm(cp) : '') + '. Nothing you do here changes the real Terrapin.</p>' +
        '<button type="button" class="btn secondary" data-act="betaRecopy">Copy my real data in again</button></section>'; }
    h += '<section class="card"><h2 class="section-title">Share &amp; back up</h2><div class="group"><div class="stack">' +
      '<button type="button" class="btn secondary" data-act="share">Share my chart as an image</button>' +
      '<button type="button" class="btn secondary" data-act="export">Back up everything</button>' +
      '<label class="btn secondary filebtn">Restore from a backup<input type="file" accept="application/json,.json" data-change="import" class="hidden"></label></div>' +
      '<p class="bk-when' + (backupState().due ? ' due' : '') + '">' + esc(lastBackupLine(backupState())) + '</p>' +
      (undoInfo() ? '<div class="undo-row"><span><b>' + (undoInfo().label === WIPE_LABEL ? 'Undo delete everything' : 'Undo last restore') + '</b><span class="hint">' + esc(undoInfo().label.charAt(0).toUpperCase() + undoInfo().label.slice(1)) + ', ' + (undoInfo().at.slice(0, 10) === todayISO() ? 'today' : fmtShort(undoInfo().at.slice(0, 10))) + ' at ' + hm(undoInfo().at) + '</span></span><button type="button" class="tintbtn" data-act="undoRestore">Undo</button></div>' : '') +
      (S.ui.persistAsked ? '<p class="hint st-line">' + (S.ui.persisted ? '✓ Storage protected: this browser won’t clear Terrapin to free up space.' : 'This browser may clear storage when space runs low, so keep backing up.') + '</p>' : '') +
      '<p class="hint">Your weigh-ins' + (hasWorkouts() ? ' and workouts' : '') + ' live only on this phone, in this browser. Back up now and then (to iCloud or Google Drive, say) so a new phone doesn’t mean starting again. Restoring takes full backups and single-session files.</p></div></section>';
    h += '<section class="card"><h2 class="section-title">Advanced</h2><div class="group">' +
      '<div class="lrow"><span class="lbl" id="fast-l">Faster-reacting trend line</span>' + seg('fast', [['0', 'Off'], ['1', 'On']], S.fast ? '1' : '0') + '</div>' +
      '<div class="explain"><p>Adds a second, orange line to your chart alongside your main purple trend.</p>' +
      '<p>Your main trend is a calm average of your recent weigh-ins. Because it\u2019s partly made of older days, it runs about a week behind while your weight is steadily going up or down. The faster line also keeps track of which way you\u2019re heading and how quickly, so it doesn\u2019t fall behind.</p>' +
      '<p class="pc"><b>Good</b></p><ul><li>Stays closer to your real weight while you\u2019re losing or gaining.</li><li>Shows a change of pace sooner. When the two lines start to split apart, your rate is changing.</li></ul>' +
      '<p class="pc"><b>Not so good</b></p><ul><li>Needs two to three weeks of weigh-ins to learn your direction.</li><li>Can overshoot when you level off, carrying on down (or up) for a week or two after you\u2019ve actually stopped.</li><li>Reacts a little more to unusual days.</li></ul>' +
      '<p>Your trend number, goal date, calorie estimate and the turtle\u2019s comments always use the main trend.</p></div></div></section>';
    h += '<div class="page-foot"><button type="button" class="textbtn danger" data-act="reset">Delete everything and start again</button>';
    h += '<p class="hint">Terrapin ' + VERSION + ' · No accounts, no tracking, nothing uploaded.</p></div>';
    return h;
  }

  // ======================================================================
  // Gym: workout history (import, merge, browse). Logging comes later.
  // S.training = { exercises: [{id, name, hold, perSide}], plan, workouts: [...] }
  //   hold: barbell (weight includes the bar) | pair (one dumbbell's weight, both hands) | single | body (+added / band)
  //   workout: { id, date, workout, n, label, source, entries: [{ ex, slot?, plan?, bar?, note?, nameAtTime?, sets: [{w, r, note?, at?, band?}] }], note?, start?, end?, partial?, importedAt }
  // ======================================================================
  function training() { if (!S.training) S.training = { exercises: [], plan: null, workouts: [] }; return S.training; }
  function hasWorkouts() { return !!(S.training && S.training.workouts.length); }
  function wKey(w) { return w.date + '|' + (w.label || w.id); }
  function exMap(T) { var m = {}; (T || training()).exercises.forEach(function (e) { m[e.id] = e; }); return m; }
  // Weight moved in a set. Bodyweight exercises count only when the setting is on and the day's bodyweight is known.
  function setKg(x, s, bw) {
    if (!x) return 0;
    if (x.hold === 'body') return S.gymBody && bw ? (bw + (s.w > 0 ? s.w : 0)) * s.r * (x.perSide ? 2 : 1) : 0;
    return s.w > 0 ? s.w * s.r * (x.hold === 'pair' ? 2 : 1) * (x.perSide ? 2 : 1) : 0;
  }
  function entryKg(e, EX, bw) { return e.sets.reduce(function (a, s) { return a + setKg(EX[e.ex], s, bw); }, 0); }
  function sessKg(w, EX) { var bw = bodyFor(w.date); return w.entries.reduce(function (a, e) { return a + entryKg(e, EX, bw); }, 0); }
  // Your bodyweight on a day: the trend (not that morning's reading), from a weigh-in within a week of it
  var bwMemo = { key: null, sr: [] };
  function bwSeries() {
    var key = S.weights.length + ':' + S.weights.reduce(function (a, w) { return a + w.kg; }, 0).toFixed(2);
    if (bwMemo.key !== key) bwMemo = { key: key, sr: S.weights.length ? series() : [] };
    return bwMemo.sr;
  }
  function bwOn(iso) {
    var sr = bwSeries(); if (!sr.length) return null;
    var day = dn(iso), prev = null, next = null;
    for (var i = 0; i < sr.length; i++) { if (sr[i].n <= day) prev = sr[i]; else { next = sr[i]; break; } }
    if (prev && day - prev.n <= 7) return prev.t;
    if (next && next.n - day <= 7) return next.t;
    return null;
  }
  function bodyFor(iso) { return S.gymBody ? bwOn(iso) : null; }
  // The big three, for bodyweight milestones and multiples (by exercise id; an exercise can also carry big: 'squat' etc.)
  var BIG = { squat: 'Squat', bench: 'Bench press', deadlift: 'Deadlift' };
  function bigOf(id, x) { return BIG[id] ? id : x && BIG[x.big] ? x.big : null; }
  var BW_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
  function bwStep(k) { return (+k.toFixed(2)) + '×'; } // 2.77: decimals, like the multiples they're compared with (1.13× · Novice at 1.25×)
  function bwTitle(k, big) { var n = BIG[big].toLowerCase(); return k === 1 ? 'Bodyweight ' + n : bwStep(k) + ' bodyweight ' + n; }
  function x2(v) { return (Math.round(v * 100) / 100).toFixed(2) + '×'; }
  function sessSets(w) { return w.entries.reduce(function (a, e) { return a + e.sets.length; }, 0); }
  function fmtT(kg) { return (kg / 1000).toFixed(1) + ' t'; }
  function fmtKgInt(kg) { return Math.round(kg).toLocaleString('en-GB') + ' kg'; }
  function numFmt(v) { return String(Math.round(v * 100) / 100); }
  function hm(iso) { var t = new Date(iso); return pad(t.getHours()) + ':' + pad(t.getMinutes()); }
  function wTitle(w) {
    if (!w.workout) return 'Free session';
    var p = (w.plan && S.training && [S.training.plan].concat(S.training.shelf || []).filter(function (q) { return q && q.id === w.plan; })[0]) || (S.training && S.training.plan), t = p && p.workouts.filter(function (x) { return x.id === w.workout; })[0];
    return t && t.title ? t.title : 'Session ' + (w.workout || '');
  }
  function fmtShort(iso) { var p = iso.split('-'); return +p[2] + ' ' + MONTHS[+p[1] - 1]; }

  // Gym Log (the stand-alone app) — its exercise ids and plan, so its backups can be read
  var GL_EX = {
    squat: ['Back squat', 'barbell'], incline: ['Incline dumbbell press', 'pair'], bor: ['Bent-over barbell row', 'barbell'],
    ohtri: ['Overhead triceps extension', 'single'], curl: ['Barbell curls', 'barbell'], bench: ['Barbell bench press', 'barbell'],
    csrow: ['Chest-to-bench row', 'pair'], rdl: ['Romanian deadlift', 'barbell'], lunge: ['Reverse lunges', 'pair', true],
    pullup: ['Pull-ups', 'body'], deadlift: ['Deadlift', 'barbell'], fly: ['Dumbbell flys', 'pair'], hip: ['Barbell hip thrusts', 'barbell']
  };
  var GL_PLAN = {
    A: ['Legs priority', [['squat', 4, 6, 10, 180, 5], ['incline', 3, 6, 10, 120, 2.5], ['bor', 3, 8, 12, 120, 2.5], ['ohtri', 3, 10, 15, 90, 2.5], ['curl', 3, 10, 15, 60, 2.5]]],
    B: ['Push priority', [['bench', 4, 6, 10, 180, 2.5], ['csrow', 3, 8, 12, 120, 2.5], ['rdl', 3, 6, 10, 150, 5], ['lunge', 4, 8, 12, 120, 2.5], ['curl', 3, 10, 15, 60, 2.5]]],
    C: ['Pull priority', [['pullup', 4, 1, 8, 120, 2.5], ['deadlift', 3, 5, 8, 180, 5], ['fly', 3, 10, 15, 120, 2.5], ['hip', 3, 8, 12, 120, 5], ['ohtri', 3, 10, 15, 90, 2.5]]]
  };
  function fromGymLog(g) {
    var exercises = Object.keys(GL_EX).map(function (id) { var x = GL_EX[id]; return { id: id, name: x[0], hold: x[1], perSide: !!x[2] }; });
    var plan = { name: 'A/B/C full body', rotation: g.next ? { next: g.next.l, n: g.next.n } : null, workouts: Object.keys(GL_PLAN).map(function (k) {
      return { id: k, name: 'Session ' + k, title: GL_PLAN[k][0], slots: GL_PLAN[k][1].map(function (r) { return { slot: k + '-' + r[0], ex: r[0], sets: r[1], lo: r[2], hi: r[3], rest: r[4], step: r[5], dropAsNeeded: true }; }) };
    }) };
    var by = {}, order = [];
    g.sets.slice().sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : (a.at || 0) - (b.at || 0) || a.id - b.id; }).forEach(function (x) {
      if (!GL_EX[x.ex] || !x.s) return;
      var k = x.d + '|' + x.s; if (!by[k]) { by[k] = { sets: [], partial: false }; order.push(k); }
      if (!x.at) by[k].partial = true; // top sets carried over from the Google Sheet, not whole sessions
      by[k].sets.push(x);
    });
    var bars = (g.settings && g.settings.bars) || {};
    var workouts = order.map(function (k) {
      var b = by[k], d = k.split('|')[0], lab = k.split('|')[1], ents = [], idx = {};
      b.sets.forEach(function (x) {
        if (!(x.ex in idx)) { idx[x.ex] = ents.length; ents.push({ ex: x.ex, sets: [] }); if (GL_EX[x.ex][1] === 'barbell' && bars[x.ex]) ents[ents.length - 1].bar = bars[x.ex]; }
        var s = { w: x.w, r: x.r }; if (x.at) s.at = new Date(x.at).toISOString(); if (x.band) s.band = x.band; if (x.t) s.note = 'Total reps across all sets';
        ents[idx[x.ex]].sets.push(s);
      });
      var w = { id: 'w-' + d + '-' + lab, date: d, workout: lab.charAt(0), n: +lab.slice(1) || null, label: lab, source: 'Gym Log', entries: ents };
      if (b.partial) w.partial = true;
      var m = g.meta && g.meta[d + '|' + lab]; if (m && m.start) { w.start = new Date(m.start).toISOString(); if (m.end) w.end = new Date(m.end).toISOString(); }
      ents.forEach(function (e) { if (GL_PLAN[w.workout] && GL_PLAN[w.workout][1].some(function (r) { return r[0] === e.ex; })) e.slot = w.workout + '-' + e.ex; });
      return w;
    });
    return { exercises: exercises, plan: plan, workouts: workouts };
  }
  // Read any file the Gym can import: a workout history file, a Gym Log backup, or a Terrapin backup
  function parseGymFile(o) {
    if (!o || typeof o !== 'object') return null;
    if (o.format === 'terrapin-gym' && Array.isArray(o.workouts)) return { exercises: o.exercises || [], plan: o.plan || null, workouts: o.workouts };
    if (o.training && Array.isArray(o.training.workouts)) return o.training;
    if (Array.isArray(o.sets) && o.sets.length && o.sets[0].ex && o.sets[0].d) return fromGymLog(o);
    return null;
  }
  function validWorkout(w) {
    return w && /^\d{4}-\d{2}-\d{2}$/.test(w.date) && Array.isArray(w.entries) && w.entries.every(function (e) {
      return e && e.ex && Array.isArray(e.sets) && e.sets.every(function (s) { return s && typeof s.w === 'number' && typeof s.r === 'number'; });
    });
  }
  // Work out what an import would add, without changing anything
  function planImport(inc) {
    var T = training(), have = {}, idMap = {}, newEx = [], EXH = exMap(T);
    T.workouts.forEach(function (w) { have[wKey(w)] = w; });
    (inc.exercises || []).forEach(function (e) {
      if (!e || !e.id || !e.name) return;
      var h = EXH[e.id];
      if (!h) { idMap[e.id] = e.id; newEx.push({ id: e.id, name: String(e.name), hold: e.hold || 'barbell', perSide: !!e.perSide }); return; }
      if (h.name.toLowerCase() === String(e.name).toLowerCase()) { idMap[e.id] = e.id; return; }
      var n = 2; while (EXH[e.id + '-' + n]) n++;            // same id, different exercise: give it its own
      idMap[e.id] = e.id + '-' + n; newEx.push({ id: idMap[e.id], name: String(e.name), hold: e.hold || 'barbell', perSide: !!e.perSide });
    });
    var add = [], upgrade = [], dup = 0, bad = 0;
    (inc.workouts || []).forEach(function (w) {
      if (!validWorkout(w)) { bad++; return; }
      var c = JSON.parse(JSON.stringify(w));
      c.entries.forEach(function (e) { if (idMap[e.ex]) e.ex = idMap[e.ex]; });
      if (c.entries.some(function (e) { return !EXH[e.ex] && !newEx.some(function (x) { return x.id === e.ex; }); })) { bad++; return; }
      var ex = have[wKey(c)];
      if (!ex) add.push(c);
      else if (ex.partial && !c.partial) upgrade.push(c);   // a full record replaces a top-sets-only one
      else dup++;
    });
    return { newEx: newEx, add: add, upgrade: upgrade, dup: dup, bad: bad, plan: !T.plan && inc.plan && Array.isArray(inc.plan.workouts) ? inc.plan : null, total: (inc.workouts || []).length };
  }
  function applyImport(pi) {
    var T = training(), now = todayISO();
    pi.newEx.forEach(function (e) { T.exercises.push(e); });
    if (pi.plan) { T.plan = pi.plan; planIds(T); }
    var up = {}; pi.upgrade.forEach(function (w) { up[wKey(w)] = w; });
    T.workouts = T.workouts.map(function (w) { var u = up[wKey(w)]; if (u) { u.importedAt = now; return u; } return w; });
    pi.add.forEach(function (w) { w.importedAt = now; T.workouts.push(w); });
    T.workouts.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start || '') < (b.start || '') ? -1 : 1; });
    T.started = true;
  }
  function importSheet(pi, fileName) {
    var EX = exMap(training()); pi.newEx.forEach(function (e) { EX[e.id] = e; });
    var ws = pi.add.concat(pi.upgrade), dates = ws.map(function (w) { return w.date; }).sort();
    var sets = ws.reduce(function (a, w) { return a + sessSets(w); }, 0), kg = ws.reduce(function (a, w) { return a + sessKg(w, EX); }, 0);
    var row = function (k, v) { return '<div><span>' + k + '</span><span>' + v + '</span></div>'; };
    var facts = (pi.add.length ? row('Sessions', pi.add.length + ' new') : '') +
      (pi.upgrade.length ? row('Filled in', pi.upgrade.length + (pi.upgrade.length === 1 ? ' best-sets-only session' : ' best-sets-only sessions')) : '') +
      row('Dates', fmtShort(dates[0]) + (dates.length > 1 && dates[dates.length - 1] !== dates[0] ? ' – ' + fmtShort(dates[dates.length - 1]) : '')) +
      row('Sets', sets + ' · ' + fmtT(kg) + ' lifted') +
      (pi.newEx.length ? row('New exercises', pi.newEx.length) : '');
    if (pi.plan) facts += row('Plan', pi.plan.workouts.map(function (x) { return x.id; }).join(', ').replace(/, ([^,]*)$/, ' and $1') + (pi.plan.rotation && pi.plan.rotation.next ? ' · ' + esc(pi.plan.rotation.next) + (pi.plan.rotation.n || '') + ' next' : ''));
    facts += row('Already in Terrapin', pi.dup ? pi.dup + (pi.dup === 1 ? ' session' : ' sessions') : 'None');
    if (pi.bad) facts += row('Couldn’t read', pi.bad + (pi.bad === 1 ? ' session' : ' sessions'));
    sheet('Import workouts?', '<span class="chip">' + esc(fileName) + '</span><div class="facts">' + facts + '</div>' +
      '<p class="sheet-note">Nothing you’ve logged is changed or removed. Sessions already here are skipped.</p>',
      { ok: 'Import ' + ws.length + (ws.length === 1 ? ' session' : ' sessions'), onOk: function () {
        snapshot('import of ' + fileName); applyImport(pi); save(); gymOpen = null; S.ui.section = 'gym'; go('home');
        toast('Imported ' + ws.length + (ws.length === 1 ? ' session' : ' sessions'), 'ok');
      } });
  }
  function readGymFile(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var inc = null; try { inc = parseGymFile(JSON.parse(fr.result)); } catch (e) {}
      if (!inc) { toast('That file doesn’t have any workouts in it', 'err'); return; }
      var pi = planImport(inc);
      if (!pi.add.length && !pi.upgrade.length) { toast(pi.dup ? 'Nothing new: all ' + pi.dup + ' sessions are already here' : 'Couldn’t read the workouts in that file', pi.dup ? '' : 'err'); return; }
      importSheet(pi, file.name);
    };
    fr.readAsText(file);
  }

  // Lifting milestones: [name, tier, tonnes, fiction?]. Rep = one rep, Set = one set, Session = one session, the rest = all time.
  // Sources for every weight are in the "Lifting milestones" sheet.
  // A clue for each milestone: what's next shows as a mystery with its clue, and its name stays a surprise until you reach it
  var MS_CLUES = {"OSIRIS-REx's whole Bennu sample": "a souvenir from space", "Captain America's shield": "part of a superhero’s kit", "Pikachu": "a pocket monster", "Mjölnir (Thor's hammer)": "a tool fit for a god", "A male Labrador": "a very good boy", "Gengar": "a ghostly pocket monster", "Charizard": "a pocket monster with wings", "A giant panda": "a bamboo fan", "Machamp": "a four-armed pocket monster", "A silverback gorilla": "a jungle heavyweight", "A male Bengal tiger": "a striped hunter", "Lapras": "a pocket monster you can ride", "All the Moon rock Apollo brought back": "a lunar haul", "The six Friends": "a famous sitcom cast", "Snorlax": "a very sleepy pocket monster", "A Steinway concert grand piano": "something from a concert hall", "The Hulk": "an angry superhero", "Biggest piece of the Chelyabinsk meteor": "it fell out of the sky", "A big male polar bear": "an Arctic giant", "Celesteela (heaviest Pokémon)": "the heaviest pocket monster", "A DeLorean": "a time machine", "A hippo (average male)": "a river heavyweight", "The Batmobile (Tumbler)": "a superhero’s ride", "Jaws": "a film monster from the deep", "Optimus Prime (2007 film)": "a robot in disguise", "An African elephant (bull)": "the biggest thing on land", "T. rex (Sue or Scotty)": "a famous fossil", "The Willamette meteorite": "a visitor from space", "Smaug (book-sized)": "a hoard-guarding beast", "The Titanic's main anchor": "part of a famous ship", "The Ahnighito meteorite": "a rock from space", "A humpback whale": "a singer of the sea", "The RX-78-2 Gundam (fully armed)": "a giant robot", "The Hoba meteorite (biggest ever found)": "the biggest rock from space", "Argentinosaurus (biggest dinosaur)": "a prehistoric giant", "Megalodon": "a prehistoric predator", "The Hogwarts Express (engine and tender)": "a train to somewhere magical", "A blue whale": "the biggest animal ever", "King Kong (Kong: Skull Island)": "a giant ape", "Concorde at take-off": "a supersonic plane", "Thunderbird 2": "a rescue craft", "The International Space Station": "something in orbit", "Evangelion Unit-01": "an anime giant", "Gipsy Danger (Pacific Rim)": "a monster-fighting robot", "A Saturn V, fully fuelled": "a Moon rocket", "Every Concorde ever built (20)": "a whole fleet", "Starship, fully fuelled": "a modern rocket", "Pando, the heaviest living thing": "something alive", "Every DeLorean ever made (~9,000)": "a whole production run", "Every Saturn V ever launched (13)": "a whole space programme", "A Typhoon-class submarine": "something under the sea", "The Titanic": "a famous ship", "Godzilla (2014)": "a monster from the sea", "A Nimitz-class supercarrier": "a floating airfield", "USS Enterprise (NCC-1701)": "a starship", "All the gold ever mined": "a treasure", "Every Space Shuttle launch (135)": "30 years of launches", "USS Enterprise-D": "a bigger starship", "The asteroid Bennu": "a whole rock in space", "The Death Star": "that’s no moon", "Lucario": "a pocket monster that reads auras", "Blastoise": "a pocket monster with water cannons", "Mewtwo": "a pocket monster made in a lab", "The smaller Dinnie Stone": "a famous Scottish lifting stone", "A top-division sumo wrestler": "a heavyweight from Japan", "A blue whale's heart": "the biggest heart on Earth", "The Apollo moon buggy": "a car that's been to the Moon", "Gyarados": "a sea serpent pocket monster", "Golem": "a living boulder", "Both Dinnie Stones": "a famous pair of Scottish stones", "Steelix": "a steel serpent", "Eddie Hall's 500 kg deadlift": "a British strongman's famous pull", "The deadlift world record": "the heaviest deadlift ever", "A classic Mini (1959)": "a small British icon", "A Formula 1 car (2026)": "something built for speed", "The Curiosity Mars rover": "a robot on another planet", "A big bull walrus": "an Arctic heavyweight with tusks", "A male white rhino": "a horned heavyweight", "A Spitfire Mk IX, ready to fly": "a wartime legend with wings", "A blue whale's tongue": "a very big mouthful", "A Routemaster bus": "something red from London", "The Hubble Space Telescope": "something that looks at the stars", "Big Ben (the Great Bell)": "something that chimes", "Velociraptor": "a feathered dinosaur", "A suit of D&D plate armour": "a knight's heaviest outfit", "R2-D2": "a plucky little droid", "Sonic the Hedgehog": "a speedy blue mascot", "Mario": "a famous plumber", "Data (Star Trek)": "an android officer", "Darth Vader (in his armour)": "a dark lord who breathes loudly", "Wario": "a greedy rival in yellow", "The most the Gravity Gun can lift": "the limit of a sci-fi gadget", "Big the Cat": "a big purple fisherman", "A Spartan in Mjolnir armour (Halo)": "a super-soldier in powered armour", "An owlbear (D&D)": "a feathered forest brute", "Grond, the battering ram (film prop)": "a siege engine from a fantasy film", "Jabba the Hutt": "a slug-like crime boss", "A Stegosaurus ('Sophie')": "a dinosaur with plates on its back", "A mimic (D&D)": "a treasure chest that bites", "A Warthog (Halo)": "a jeep from a sci-fi shooter", "E-123 Omega (Sonic)": "a robot built to destroy", "A gelatinous cube (D&D)": "a see-through dungeon blob", "Spinosaurus": "a sail-backed river hunter", "Bowser": "a king who keeps kidnapping a princess", "Triceratops": "a horned plant-eater", "A purple worm (D&D)": "a giant burrowing worm", "Brachiosaurus (the Berlin skeleton)": "a long-necked giant", "The oak above Bag End (film set)": "a tree over a famous round door", "The heaviest thing Half-Life 2's physics allows": "the limit of a game engine", "Patagotitan": "a long-necked record breaker", "A Scorpion tank (Halo)": "a tank with four tracks", "The Ares IV (Star Trek: Voyager)": "a crewed Mars ship", "The Tarrasque (D&D)": "the most feared monster in the game", "A Pelican dropship (Halo)": "a sci-fi dropship", "A Scarab (Halo 3)": "a giant walking war machine", "Smaug's hoard": "a dragon's pile of treasure", "USS Defiant": "a small, tough warship", "USS Voyager": "a starship lost far from home", "USS Enterprise-E": "the next big starship", "The UNSC Infinity (Halo)": "an enormous space carrier"};
  function msClue(m) { return MS_CLUES[m[0]] || 'something heavier'; }
  var MS_GOT = {}; // milestones unlocked so far (from the last stats pass), so nothing locked is ever named
  var MILESTONES = [
    ["OSIRIS-REx's whole Bennu sample", "Set", 0.0001216],
    ["Captain America's shield", "Rep", 0.0054, 1],
    ["Pikachu", "Rep", 0.006, 1],
    ["Velociraptor", "Rep", 0.015],
    ["Mjölnir (Thor's hammer)", "Rep", 0.0192, 1],
    ["A suit of D&D plate armour", "Rep", 0.0295, 1],
    ["R2-D2", "Rep", 0.032, 1],
    ["A male Labrador", "Rep", 0.033],
    ["Sonic the Hedgehog", "Rep", 0.035, 1],
    ["Gengar", "Rep", 0.0405, 1],
    ["Lucario", "Rep", 0.054, 1],
    ["Mario", "Rep", 0.07, 1],
    ["Blastoise", "Rep", 0.0855, 1],
    ["Charizard", "Rep", 0.0905, 1],
    ["A giant panda", "Rep", 0.1],
    ["Data (Star Trek)", "Rep", 0.1, 1],
    ["Darth Vader (in his armour)", "Rep", 0.12, 1],
    ["Mewtwo", "Rep", 0.122, 1],
    ["Machamp", "Rep", 0.13, 1],
    ["Wario", "Rep", 0.14, 1],
    ["The smaller Dinnie Stone", "Rep", 0.14447],
    ["A top-division sumo wrestler", "Rep", 0.16],
    ["A silverback gorilla", "Rep", 0.169],
    ["A blue whale's heart", "Rep", 0.18],
    ["A male Bengal tiger", "Rep", 0.19],
    ["The Apollo moon buggy", "Rep", 0.21],
    ["Lapras", "Rep", 0.22, 1],
    ["Gyarados", "Rep", 0.235, 1],
    ["The most the Gravity Gun can lift", "Rep", 0.25, 1],
    ["Big the Cat", "Rep", 0.28, 1],
    ["Golem", "Rep", 0.3, 1],
    ["Both Dinnie Stones", "Rep", 0.33249],
    ["All the Moon rock Apollo brought back", "Set", 0.382],
    ["The six Friends", "Set", 0.4],
    ["Steelix", "Rep", 0.4, 1],
    ["A Spartan in Mjolnir armour (Halo)", "Rep", 0.4536, 1],
    ["Snorlax", "Set", 0.46, 1],
    ["A Steinway concert grand piano", "Rep", 0.48],
    ["Eddie Hall's 500 kg deadlift", "Rep", 0.5],
    ["The deadlift world record", "Rep", 0.51],
    ["The Hulk", "Set", 0.522, 1],
    ["Biggest piece of the Chelyabinsk meteor", "Set", 0.54],
    ["A classic Mini (1959)", "Set", 0.585],
    ["An owlbear (D&D)", "Set", 0.68, 1],
    ["A Formula 1 car (2026)", "Set", 0.768],
    ["A big male polar bear", "Set", 0.8],
    ["The Curiosity Mars rover", "Set", 0.899],
    ["Celesteela (heaviest Pokémon)", "Set", 0.9999, 1],
    ["Grond, the battering ram (film prop)", "Set", 1.0],
    ["E-123 Omega (Sonic)", "Session", 1.230512, 1],
    ["A DeLorean", "Set", 1.233],
    ["Jabba the Hutt", "Set", 1.358, 1],
    ["A hippo (average male)", "Session", 1.546],
    ["A Stegosaurus ('Sophie')", "Set", 1.6],
    ["A big bull walrus", "Set", 1.7],
    ["A mimic (D&D)", "Set", 2.041, 1],
    ["A male white rhino", "Set", 2.3],
    ["The Batmobile (Tumbler)", "Session", 2.5, 1],
    ["A Warthog (Halo)", "Set", 3.0, 1],
    ["Jaws", "Session", 3.0, 1],
    ["A Spitfire Mk IX, ready to fly", "Set", 3.402],
    ["A blue whale's tongue", "Set", 4.0],
    ["Optimus Prime (2007 film)", "Session", 4.3, 1],
    ["An African elephant (bull)", "Session", 6.0],
    ["A gelatinous cube (D&D)", "Session", 6.804, 1],
    ["Spinosaurus", "Session", 7.4],
    ["A Routemaster bus", "Session", 7.47],
    ["T. rex (Sue or Scotty)", "Session", 8.5],
    ["Bowser", "Session", 10.0, 1],
    ["The Hubble Space Telescope", "Session", 11.11],
    ["Triceratops", "Session", 13.0],
    ["Big Ben (the Great Bell)", "Session", 13.7],
    ["The Willamette meteorite", "Session", 14.15],
    ["Smaug (book-sized)", "Session", 15, 1],
    ["The Titanic's main anchor", "Session", 15.5],
    ["A purple worm (D&D)", "Lifetime", 18.144, 1],
    ["Brachiosaurus (the Berlin skeleton)", "Lifetime", 23.0],
    ["The oak above Bag End (film set)", "Lifetime", 26.0],
    ["The Ahnighito meteorite", "Lifetime", 30.9],
    ["A humpback whale", "Lifetime", 36],
    ["The heaviest thing Half-Life 2's physics allows", "Lifetime", 50.0],
    ["Patagotitan", "Lifetime", 57.0],
    ["The RX-78-2 Gundam (fully armed)", "Lifetime", 60, 1],
    ["The Hoba meteorite (biggest ever found)", "Lifetime", 60],
    ["A Scorpion tank (Halo)", "Lifetime", 66.0, 1],
    ["Argentinosaurus (biggest dinosaur)", "Lifetime", 70],
    ["The Ares IV (Star Trek: Voyager)", "Lifetime", 92.0, 1],
    ["Megalodon", "Lifetime", 100],
    ["The Tarrasque (D&D)", "Lifetime", 117.93, 1],
    ["The Hogwarts Express (engine and tender)", "Lifetime", 123],
    ["A Pelican dropship (Halo)", "Lifetime", 138.0, 1],
    ["A blue whale", "Lifetime", 146],
    ["King Kong (Kong: Skull Island)", "Lifetime", 158, 1],
    ["Concorde at take-off", "Lifetime", 185],
    ["A Scarab (Halo 3)", "Lifetime", 191.3, 1],
    ["Thunderbird 2", "Lifetime", 406, 1],
    ["The International Space Station", "Lifetime", 420],
    ["Evangelion Unit-01", "Lifetime", 700, 1],
    ["Gipsy Danger (Pacific Rim)", "Lifetime", 1980, 1],
    ["A Saturn V, fully fuelled", "Lifetime", 2948],
    ["Smaug's hoard", "Lifetime", 3050.0, 1],
    ["Every Concorde ever built (20)", "Lifetime", 3700],
    ["Starship, fully fuelled", "Lifetime", 5000],
    ["Pando, the heaviest living thing", "Lifetime", 6000],
    ["Every DeLorean ever made (~9,000)", "Lifetime", 11100],
    ["Every Saturn V ever launched (13)", "Lifetime", 38300],
    ["A Typhoon-class submarine", "Lifetime", 48000],
    ["The Titanic", "Lifetime", 53150],
    ["Godzilla (2014)", "Lifer", 81650, 1],
    ["A Nimitz-class supercarrier", "Lifer", 102000],
    ["USS Enterprise (NCC-1701)", "Lifer", 190000, 1],
    ["All the gold ever mined", "Lifer", 224200],
    ["Every Space Shuttle launch (135)", "Lifer", 275500],
    ["USS Defiant", "Lifer", 355000.0, 1],
    ["USS Voyager", "Lifer", 700000.0, 1],
    ["USS Enterprise-E", "Impossible", 3205000.0, 1],
    ["USS Enterprise-D", "Impossible", 4500000, 1],
    ["The asteroid Bennu", "Impossible", 73290000],
    ["The UNSC Infinity (Halo)", "Impossible", 970000000.0, 1],
    ["The Death Star", "Impossible", 1080000000000000.0, 1]
  ];
  // Where each milestone weight comes from, and a group for the units picker
  var MS_INFO = {"OSIRIS-REx's whole Bennu sample": "NASA, measured", "Captain America's shield": "Official: Marvel.com, 12 lb", "Pikachu": "Official Pokédex", "Mjölnir (Thor's hammer)": "Official: 1991 Marvel trading card, 42.3 lb", "A male Labrador": "Breed standard: 65–80 lb (midpoint)", "Gengar": "Official Pokédex", "Charizard": "Official Pokédex", "A giant panda": "Adults average 100–115 kg", "Machamp": "Official Pokédex", "A silverback gorilla": "Average of 19 wild males", "A male Bengal tiger": "Average adult male", "Lapras": "Official Pokédex", "All the Moon rock Apollo brought back": "NASA, measured", "The six Friends": "Claude's estimate: 6 × ~65 kg", "Snorlax": "Official Pokédex", "A Steinway concert grand piano": "Steinway: Model D, 990 lb", "The Hulk": "Official: Marvel.com, 1,150 lb", "Biggest piece of the Chelyabinsk meteor": "Measured", "A big male polar bear": "Upper end of normal range", "Celesteela (heaviest Pokémon)": "Official Pokédex, Guinness-verified", "A DeLorean": "Manufacturer kerb weight", "A hippo (average male)": "Average adult male", "The Batmobile (Tumbler)": "Weight of the real film vehicle", "Jaws": "In-film line: Quint, ‘three tons of him’", "Optimus Prime (2007 film)": "Official tech-spec card", "An African elephant (bull)": "Average adult bull", "T. rex (Sue or Scotty)": "Scientific estimate", "The Willamette meteorite": "Measured", "Smaug (book-sized)": "Physicist's estimate; no canon weight exists", "The Titanic's main anchor": "Historical figure", "The Ahnighito meteorite": "Measured (34 short tons)", "A humpback whale": "NOAA: up to ~40 short tons", "The RX-78-2 Gundam (fully armed)": "Official spec: 43.4 t empty, 60 t full", "The Hoba meteorite (biggest ever found)": "Guinness, estimated", "Argentinosaurus (biggest dinosaur)": "Natural History Museum estimate", "Megalodon": "Scientific estimate, upper end", "The Hogwarts Express (engine and tender)": "Engine 76.2 t + tender ~46.7 t", "A blue whale": "NOAA: heaviest weighed", "King Kong (Kong: Skull Island)": "Official studio spec", "Concorde at take-off": "British Airways: max take-off weight", "Thunderbird 2": "Official tech manual, without its pod", "The International Space Station": "NASA figure", "Evangelion Unit-01": "Spec as listed by fan database", "Gipsy Danger (Pacific Rim)": "Official artbook", "A Saturn V, fully fuelled": "Historical figure", "Every Concorde ever built (20)": "20 × 185 t", "Starship, fully fuelled": "Guinness", "Pando, the heaviest living thing": "Guinness, estimated", "Every DeLorean ever made (~9,000)": "~9,000 × 1.233 t", "Every Saturn V ever launched (13)": "13 × 2,948 t", "A Typhoon-class submarine": "Submerged displacement", "The Titanic": "52,310 long tons displacement", "Godzilla (2014)": "Official: 90,000 short tons", "A Nimitz-class supercarrier": "Full-load displacement", "USS Enterprise (NCC-1701)": "Official: Star Fleet Technical Manual", "All the gold ever mined": "World Gold Council, end Q3 2026", "Every Space Shuttle launch (135)": "135 × 2,041 t", "USS Enterprise-D": "Official: TNG Technical Manual", "The asteroid Bennu": "Measured by OSIRIS-REx", "The Death Star": "One published estimate (steel only)", "Lucario": "Official Pokédex", "Blastoise": "Official Pokédex", "Mewtwo": "Official Pokédex", "The smaller Dinnie Stone": "Measured: 144.47 kg", "A top-division sumo wrestler": "Average makuuchi weight, about 160 kg", "A blue whale's heart": "Measured: Royal Ontario Museum specimen", "The Apollo moon buggy": "NASA: 210 kg without payload", "Gyarados": "Official Pokédex", "Golem": "Official Pokédex", "Both Dinnie Stones": "Measured: 188.02 + 144.47 kg", "Steelix": "Official Pokédex", "Eddie Hall's 500 kg deadlift": "World Deadlift Championships, 2016", "The deadlift world record": "Guinness: Hafþór Björnsson, Sept 2025", "A classic Mini (1959)": "Kerb weight, 1959", "A Formula 1 car (2026)": "FIA minimum, with driver, without fuel", "The Curiosity Mars rover": "NASA/JPL", "A big bull walrus": "Britannica: males reach about 1,700 kg", "A male white rhino": "San Diego Zoo: average adult male", "A Spitfire Mk IX, ready to fly": "Maximum take-off weight, 7,500 lb", "A blue whale's tongue": "Guinness: typically 4 t", "A Routemaster bus": "Kerb weight, 7.35 long tons", "The Hubble Space Telescope": "Mass in orbit (list of heaviest spacecraft)", "Big Ben (the Great Bell)": "UK Parliament: 13.7 tonnes", "Velociraptor": "Live Science: adults up to 15 kg", "A suit of D&D plate armour": "Player's Handbook: 65 lb", "R2-D2": "Fan database (SWAPI), from the old official Databank", "Sonic the Hedgehog": "Official Sega profile: 100 cm, 35 kg", "Mario": "1986 anime film pamphlet: 150 cm, 70 kg", "Data (Star Trek)": "On screen: TNG 'Inheritance'", "Darth Vader (in his armour)": "Canon: 120 kg in the armour", "Wario": "Wario World instruction booklet: 308 lb", "The most the Gravity Gun can lift": "Half-Life 2's settings: physcannon_maxmass 250", "Big the Cat": "Official Sega profile: 200 cm, 280 kg", "A Spartan in Mjolnir armour (Halo)": "Halo: The Fall of Reach: half a short ton", "An owlbear (D&D)": "D&D 3.5 SRD: up to 1,500 lb", "Grond, the battering ram (film prop)": "Weta Workshop sculptor: 'a good tonne'", "Jabba the Hutt": "DK: Star Wars: Absolutely Everything You Need to Know", "A Stegosaurus ('Sophie')": "Natural History Museum: about 1,600 kg", "A mimic (D&D)": "D&D 3.5 SRD: about 4,500 lb", "A Warthog (Halo)": "Halo Encyclopedia: 3 tonnes", "E-123 Omega (Sonic)": "Sega: 1,230.512 kg", "A gelatinous cube (D&D)": "D&D 3rd edition: 10 ft cube, about 15,000 lb", "Spinosaurus": "Natural History Museum: 7.4 tonnes", "Bowser": "1986 film soundtrack booklet: 10 tons", "Triceratops": "Natural History Museum: 13 tonnes", "A purple worm (D&D)": "D&D 3.5 SRD: about 40,000 lb", "Brachiosaurus (the Berlin skeleton)": "University of Manchester laser-scan estimate (2012)", "The oak above Bag End (film set)": "Hobbiton set: a 26-tonne oak, cut down and rebuilt on site", "The heaviest thing Half-Life 2's physics allows": "Valve: VPHYSICS_MAX_MASS, 50,000 kg", "Patagotitan": "Natural History Museum: 57 tonnes", "A Scorpion tank (Halo)": "Halo 3: '66 tons of … dee-vine intervention'", "The Ares IV (Star Trek: Voyager)": "On screen: VOY 'One Small Step'", "The Tarrasque (D&D)": "D&D 3.5 SRD: about 130 tons", "A Pelican dropship (Halo)": "Halo: Warfleet: 138 tonnes", "A Scarab (Halo 3)": "Halo Encyclopedia: 191.3 tonnes", "Smaug's hoard": "Physicist's estimate: 158 cubic metres of gold", "USS Defiant": "DS9 Technical Manual", "USS Voyager": "On screen: VOY 'Phage' (Neelix's estimate)", "USS Enterprise-E": "Published spec (Wikipedia infobox)", "The UNSC Infinity (Halo)": "Halopedia: 970 million tonnes"};
  var MS_CAT = {"Pikachu": "Pokémon", "Gengar": "Pokémon", "Lucario": "Pokémon", "Blastoise": "Pokémon", "Charizard": "Pokémon", "Mewtwo": "Pokémon", "Machamp": "Pokémon", "Lapras": "Pokémon", "Gyarados": "Pokémon", "Golem": "Pokémon", "Steelix": "Pokémon", "Snorlax": "Pokémon", "Celesteela (heaviest Pokémon)": "Pokémon", "A male Labrador": "Nature", "A giant panda": "Nature", "A silverback gorilla": "Nature", "A male Bengal tiger": "Nature", "A blue whale's heart": "Nature", "A big male polar bear": "Nature", "A big bull walrus": "Nature", "A hippo (average male)": "Nature", "A male white rhino": "Nature", "A blue whale's tongue": "Nature", "An African elephant (bull)": "Nature", "A humpback whale": "Nature", "A blue whale": "Nature", "Pando, the heaviest living thing": "Nature", "T. rex (Sue or Scotty)": "Prehistoric", "Argentinosaurus (biggest dinosaur)": "Prehistoric", "Megalodon": "Prehistoric", "Captain America's shield": "Film, TV & comics", "Mjölnir (Thor's hammer)": "Film, TV & comics", "The Hulk": "Film, TV & comics", "The Batmobile (Tumbler)": "Film, TV & comics", "Jaws": "Film, TV & comics", "Optimus Prime (2007 film)": "Film, TV & comics", "Smaug (book-sized)": "Fantasy", "The RX-78-2 Gundam (fully armed)": "Film, TV & comics", "The Hogwarts Express (engine and tender)": "Film, TV & comics", "King Kong (Kong: Skull Island)": "Film, TV & comics", "Thunderbird 2": "Film, TV & comics", "Evangelion Unit-01": "Film, TV & comics", "Gipsy Danger (Pacific Rim)": "Film, TV & comics", "Godzilla (2014)": "Film, TV & comics", "USS Enterprise (NCC-1701)": "Sci-fi", "USS Enterprise-D": "Sci-fi", "The Death Star": "Sci-fi", "The six Friends": "Film, TV & comics", "OSIRIS-REx's whole Bennu sample": "Space", "All the Moon rock Apollo brought back": "Space", "Biggest piece of the Chelyabinsk meteor": "Space", "The Apollo moon buggy": "Space", "The Curiosity Mars rover": "Space", "The Hubble Space Telescope": "Space", "The Willamette meteorite": "Space", "The Ahnighito meteorite": "Space", "The Hoba meteorite (biggest ever found)": "Space", "The International Space Station": "Space", "A Saturn V, fully fuelled": "Space", "Every Saturn V ever launched (13)": "Space", "Starship, fully fuelled": "Space", "Every Space Shuttle launch (135)": "Space", "The asteroid Bennu": "Space", "A DeLorean": "Machines", "Every DeLorean ever made (~9,000)": "Machines", "A classic Mini (1959)": "Machines", "A Formula 1 car (2026)": "Machines", "A Spitfire Mk IX, ready to fly": "Machines", "A Routemaster bus": "Machines", "Concorde at take-off": "Machines", "Every Concorde ever built (20)": "Machines", "A Typhoon-class submarine": "Machines", "The Titanic": "Machines", "The Titanic's main anchor": "Machines", "A Nimitz-class supercarrier": "Machines", "A top-division sumo wrestler": "Strength & things", "The smaller Dinnie Stone": "Strength & things", "Both Dinnie Stones": "Strength & things", "Eddie Hall's 500 kg deadlift": "Strength & things", "The deadlift world record": "Strength & things", "A Steinway concert grand piano": "Strength & things", "Big Ben (the Great Bell)": "Strength & things", "All the gold ever mined": "Strength & things", "Velociraptor": "Prehistoric", "A suit of D&D plate armour": "Fantasy", "R2-D2": "Sci-fi", "Sonic the Hedgehog": "Games", "Mario": "Games", "Data (Star Trek)": "Sci-fi", "Darth Vader (in his armour)": "Sci-fi", "Wario": "Games", "The most the Gravity Gun can lift": "Games", "Big the Cat": "Games", "A Spartan in Mjolnir armour (Halo)": "Games", "An owlbear (D&D)": "Fantasy", "Grond, the battering ram (film prop)": "Fantasy", "Jabba the Hutt": "Sci-fi", "A Stegosaurus ('Sophie')": "Prehistoric", "A mimic (D&D)": "Fantasy", "A Warthog (Halo)": "Games", "E-123 Omega (Sonic)": "Games", "A gelatinous cube (D&D)": "Fantasy", "Spinosaurus": "Prehistoric", "Bowser": "Games", "Triceratops": "Prehistoric", "A purple worm (D&D)": "Fantasy", "Brachiosaurus (the Berlin skeleton)": "Prehistoric", "The oak above Bag End (film set)": "Fantasy", "The heaviest thing Half-Life 2's physics allows": "Games", "Patagotitan": "Prehistoric", "A Scorpion tank (Halo)": "Games", "The Ares IV (Star Trek: Voyager)": "Sci-fi", "The Tarrasque (D&D)": "Fantasy", "A Pelican dropship (Halo)": "Games", "A Scarab (Halo 3)": "Games", "Smaug's hoard": "Fantasy", "USS Defiant": "Sci-fi", "USS Voyager": "Sci-fi", "USS Enterprise-E": "Sci-fi", "The UNSC Infinity (Halo)": "Games"};
  var MS_WHAT = {"OSIRIS-REx's whole Bennu sample": "Real: asteroid dust brought back by a NASA spacecraft", "Captain America's shield": "Marvel (comics and films): a superhero's shield", "Pikachu": "Pokémon (video games and cartoons): an electric mouse", "Velociraptor": "Real: a dinosaur", "Mjölnir (Thor's hammer)": "Marvel (comics and films): Thor's magic hammer", "A suit of D&D plate armour": "Dungeons & Dragons (tabletop role-playing game): heavy armour", "R2-D2": "Star Wars (films): a little robot droid", "A male Labrador": "Real: a dog breed", "Sonic the Hedgehog": "Sonic the Hedgehog (Sega video games): the hero", "Gengar": "Pokémon (video games and cartoons): a ghost", "Lucario": "Pokémon (video games and cartoons): a fighting jackal", "Mario": "Super Mario (Nintendo video games): the hero", "Blastoise": "Pokémon (video games and cartoons): a giant turtle with water cannons", "Charizard": "Pokémon (video games and cartoons): a fire-breathing dragon", "A giant panda": "Real: an animal", "Data (Star Trek)": "Star Trek: The Next Generation (TV): an android officer", "Darth Vader (in his armour)": "Star Wars (films): the villain", "Mewtwo": "Pokémon (video games and cartoons): a legendary made in a lab", "Machamp": "Pokémon (video games and cartoons): a four-armed wrestler", "Wario": "Super Mario (Nintendo video games): Mario's greedy rival", "The smaller Dinnie Stone": "Real: a Scottish lifting stone", "A top-division sumo wrestler": "Real: an athlete", "A silverback gorilla": "Real: an animal", "A blue whale's heart": "Real: an animal's heart", "A male Bengal tiger": "Real: an animal", "The Apollo moon buggy": "Real: a NASA vehicle", "Lapras": "Pokémon (video games and cartoons): a sea creature you can ride", "Gyarados": "Pokémon (video games and cartoons): a sea serpent", "The most the Gravity Gun can lift": "Half-Life 2 (PC video game): a sci-fi weapon", "Big the Cat": "Sonic the Hedgehog (Sega video games): a giant cat", "Golem": "Pokémon (video games and cartoons): a living boulder", "Both Dinnie Stones": "Real: a pair of Scottish lifting stones", "All the Moon rock Apollo brought back": "Real: Moon samples from NASA's Apollo missions", "The six Friends": "Real: the cast of the sitcom Friends", "Steelix": "Pokémon (video games and cartoons): a steel snake", "A Spartan in Mjolnir armour (Halo)": "Halo (Xbox video games): a super-soldier", "Snorlax": "Pokémon (video games and cartoons): a sleepy giant", "A Steinway concert grand piano": "Real: a concert piano", "Eddie Hall's 500 kg deadlift": "Real: a strongman record", "The deadlift world record": "Real: a powerlifting record", "The Hulk": "Marvel (comics and films): a superhero", "Biggest piece of the Chelyabinsk meteor": "Real: a meteorite", "A classic Mini (1959)": "Real: a car", "An owlbear (D&D)": "Dungeons & Dragons (tabletop role-playing game): a monster", "A Formula 1 car (2026)": "Real: a racing car", "A big male polar bear": "Real: an animal", "The Curiosity Mars rover": "Real: a NASA Mars rover", "Celesteela (heaviest Pokémon)": "Pokémon (video games and cartoons): an alien from space", "Grond, the battering ram (film prop)": "The Lord of the Rings (films): a real prop battering ram", "E-123 Omega (Sonic)": "Sonic the Hedgehog (Sega video games): a robot", "A DeLorean": "Real: a car (Back to the Future's time machine)", "Jabba the Hutt": "Star Wars (films): a crime boss", "A hippo (average male)": "Real: an animal", "A Stegosaurus ('Sophie')": "Real: a dinosaur", "A big bull walrus": "Real: an animal", "A mimic (D&D)": "Dungeons & Dragons (tabletop role-playing game): a monster", "A male white rhino": "Real: an animal", "The Batmobile (Tumbler)": "Batman (DC comics and films): Batman's car", "A Warthog (Halo)": "Halo (Xbox video games): an armed jeep", "Jaws": "Jaws (1975 film): a great white shark", "A Spitfire Mk IX, ready to fly": "Real: a Second World War fighter plane", "A blue whale's tongue": "Real: an animal's tongue", "Optimus Prime (2007 film)": "Transformers (films and toys): a robot hero", "An African elephant (bull)": "Real: an animal", "A gelatinous cube (D&D)": "Dungeons & Dragons (tabletop role-playing game): a monster", "Spinosaurus": "Real: a dinosaur", "A Routemaster bus": "Real: a London bus", "T. rex (Sue or Scotty)": "Real: a dinosaur", "Bowser": "Super Mario (Nintendo video games): the villain", "The Hubble Space Telescope": "Real: a space telescope", "Triceratops": "Real: a dinosaur", "Big Ben (the Great Bell)": "Real: a bell", "The Willamette meteorite": "Real: a meteorite", "Smaug (book-sized)": "The Hobbit (book and films): a dragon", "The Titanic's main anchor": "Real: a ship's anchor", "A purple worm (D&D)": "Dungeons & Dragons (tabletop role-playing game): a monster", "Brachiosaurus (the Berlin skeleton)": "Real: a dinosaur", "The oak above Bag End (film set)": "The Lord of the Rings (films): a real tree on the Hobbiton set", "The Ahnighito meteorite": "Real: a meteorite", "A humpback whale": "Real: an animal", "The heaviest thing Half-Life 2's physics allows": "Half-Life 2 (PC video game): a game-engine limit", "Patagotitan": "Real: a dinosaur", "The RX-78-2 Gundam (fully armed)": "Mobile Suit Gundam (Japanese anime): a giant robot", "The Hoba meteorite (biggest ever found)": "Real: a meteorite", "A Scorpion tank (Halo)": "Halo (Xbox video games): a tank", "Argentinosaurus (biggest dinosaur)": "Real: a dinosaur", "The Ares IV (Star Trek: Voyager)": "Star Trek: Voyager (TV): a spaceship", "Megalodon": "Real: a prehistoric shark", "The Tarrasque (D&D)": "Dungeons & Dragons (tabletop role-playing game): the most famous monster", "The Hogwarts Express (engine and tender)": "Real: the steam engine from the Harry Potter films", "A Pelican dropship (Halo)": "Halo (Xbox video games): a dropship", "A blue whale": "Real: an animal", "King Kong (Kong: Skull Island)": "King Kong (films): a giant ape", "Concorde at take-off": "Real: a supersonic airliner", "A Scarab (Halo 3)": "Halo (Xbox video games): a giant walking tank", "Thunderbird 2": "Thunderbirds (TV puppet series): a rescue aircraft", "The International Space Station": "Real: a space station", "Evangelion Unit-01": "Neon Genesis Evangelion (Japanese anime): a giant robot", "Gipsy Danger (Pacific Rim)": "Pacific Rim (film): a giant robot", "A Saturn V, fully fuelled": "Real: a Moon rocket", "Smaug's hoard": "The Hobbit (book and films): a dragon's treasure", "Every Concorde ever built (20)": "Real: a whole fleet of airliners", "Starship, fully fuelled": "Real: a SpaceX rocket", "Pando, the heaviest living thing": "Real: a forest that's one living thing", "Every DeLorean ever made (~9,000)": "Real: a whole car production run", "Every Saturn V ever launched (13)": "Real: a whole rocket programme", "A Typhoon-class submarine": "Real: a submarine", "The Titanic": "Real: a ship", "Godzilla (2014)": "Godzilla (films): a giant monster", "A Nimitz-class supercarrier": "Real: an aircraft carrier", "USS Enterprise (NCC-1701)": "Star Trek (TV and films): Kirk's starship", "All the gold ever mined": "Real: all the gold ever dug up", "Every Space Shuttle launch (135)": "Real: every Space Shuttle launch", "USS Defiant": "Star Trek: Deep Space Nine (TV): a warship", "USS Voyager": "Star Trek: Voyager (TV): a starship", "USS Enterprise-E": "Star Trek (films): Picard's second starship", "USS Enterprise-D": "Star Trek: The Next Generation (TV): Picard's starship", "The asteroid Bennu": "Real: an asteroid", "The UNSC Infinity (Halo)": "Halo (Xbox video games): a giant space carrier", "The Death Star": "Star Wars (films): a moon-sized space station"}; // what each one is, franchise first

  // 2.41: two kinds of milestone. Strength: the "Rep" objects (up to the deadlift world record), earned on each exercise
  // with one real rep. Volume: everything heavier, earned by your all-time total. The old set and session objects join the total.
  MILESTONES.forEach(function (m) { if (m[1] === 'Set' || m[1] === 'Session') m[1] = 'Lifetime'; });
  MILESTONES.sort(function (a, b) { return a[2] - b[2]; });
  var LIFT_MS = MILESTONES.filter(function (m) { return m[1] === 'Rep'; });
  var MS_TIERS = { Rep: ['Rep'], Set: [], Session: [], All: ['Lifetime', 'Lifer', 'Impossible'] };
  function msTierKey(t) { return t === 'Rep' || t === 'Set' || t === 'Session' ? t : 'All'; }
  // One rep's load: the bar with its plates, both dumbbells of a pair (per-side reps aren't doubled), never bodyweight
  function pairN(x) { return x && x.hold === 'pair' && x.lifts === 'both' ? 2 : 1; } // lifts: 'each' = each arm lifts its own; 'both' = legs or body lift both; unanswered counts one
  function wtTxt(x, w) { return x && x.hold === 'pair' ? (x.lifts === 'both' ? '2 × ' + numFmt(w) + ' kg' : numFmt(w) + ' kg each') : numFmt(w) + ' kg'; }
  function repKg(x, s) { return x && s.w > 0 && x.hold !== 'body' ? s.w * pairN(x) : 0; }
  function liftKg(x, s, bw) { // one real rep, for lift milestones
    if (!x || !(s.r > 0) || x.hold === 'body') return 0; // only weights you held: bodyweight moves count towards the total instead
    return s.w > 0 ? s.w * pairN(x) : 0;
  }
  // "You just squatted Charizard": a verb from the exercise's name where there's an obvious one
  function liftVerb(name) {
    var n = name.toLowerCase(), V = [[/deadlift/, 'deadlifted'], [/squat/, 'squatted'], [/\brows?\b/, 'rowed'], [/press/, 'pressed'], [/curl/, 'curled'], [/lunge/, 'lunged'], [/split squat/, 'split-squatted'], [/shrug/, 'shrugged'], [/carry/, 'carried']];
    for (var i = 0; i < V.length; i++) if (V[i][0].test(n)) return V[i][1];
    return '';
  }
  function kgTxt(kg) { return numFmt(Math.round(kg * 10) / 10) + ' kg'; }
  var EX_PROPER = /^(romanian|bulgarian|arnold|zercher|jefferson|pallof|copenhagen|nordic|turkish|russian|cossack|larsen|spoto|pendlay|kroc|hindu|smith|scott|swiss|svend|viking|anderson|hatfield|sots|meadows|kelso|yates|tate|jm|z|ez|trx|bosu)$/i;
  function exLow(name) { // "Romanian deadlift" stays, "Back Squat" → "back squat", "EZ-bar curl" stays
    return String(name).split(/(\s+|-)/).map(function (w) {
      if (!/[A-Za-z]/.test(w)) return w;
      if (w.length > 1 && w === w.toUpperCase()) return w; // RDL, EZ, DB
      if (EX_PROPER.test(w.replace(/[^A-Za-z]/g, ''))) return w.charAt(0).toUpperCase() + w.slice(1);
      return w.toLowerCase();
    }).join('');
  }
  function liftSay(exName, m, onEx) { var v = liftVerb(exName); return v ? v.charAt(0).toUpperCase() + v.slice(1) + ' ' + msName(m[0]) : 'Repped ' + msName(m[0]) + (onEx ? ' on ' + exLow(exName) : ''); }
  function liftLead(exName) { return 'You just ' + (liftVerb(exName) || 'repped'); }
  function repWt(x, s) { return wtTxt(x, s.w); }
  function e1(w, r) { return w > 0 && r > 0 && r <= 15 ? w * (1 + r / 30) : null; } // Epley; rougher above 12 reps, unusable above 15
  function f1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  function fmtMass(t) {
    if (t < 0.001) return Math.round(t * 1e6) + ' g';
    if (t < 1) return Math.round(t * 1000).toLocaleString('en-GB') + ' kg';
    if (t < 100) return f1(t) + ' t';
    var big = [[1e15, ' quadrillion'], [1e12, ' trillion'], [1e9, ' billion'], [1e6, ' million']];
    for (var i = 0; i < big.length; i++) if (t >= big[i][0]) return (Math.round(t / big[i][0] * 100) / 100) + big[i][1] + ' t';
    return Math.round(t).toLocaleString('en-GB') + ' t';
  }
  // Share images spell tonnes out: "58.8 tonnes", "1 tonne", "1.2 million tonnes"
  function spellTonnes(t) {
    return t.replace(/(\d[\d,.]*)((?: million| billion| trillion| quadrillion)?) t(?![\w’'])/g, function (m, n, big) { return n + big + (n === '1' && !big ? ' tonne' : ' tonnes'); });
  }
  function msName(n) { // "more than a humpback whale"
    return n.replace(/^(The|A|An|Every|All)\b/, function (m) { return m.toLowerCase(); }).replace(/^Biggest/, 'the biggest');
  }
  function repKey(id, s) { return id + '|' + (s.band || '') + '|' + (s.w || 0); }
  function repWhat(x, s) { return s.band ? s.band.toLowerCase() + ' band' + (s.w > 0 ? ' + ' + numFmt(s.w) + ' kg' : '') : s.w > 0 ? '+' + numFmt(s.w) + ' kg' : 'bodyweight'; }
  // Everything the Gym page shows, worked out from the history in one pass (oldest first)
  function gymStats() {
    var T = training(), EX = exMap(T), ws = T.workouts.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start || '') < (b.start || '') ? -1 : 1; });
    var st = { total: 0, bodies: 0, bestRep: null, bestSet: null, bestSess: null, unlock: {}, unlockBy: {}, lift: {}, bw: {}, bwMs: {}, lvl: {}, series: {}, bseries: {}, rec: {}, pr: {}, prCount: {}, weeks: {}, last: ws.length ? ws[ws.length - 1] : null, ws: ws, EX: EX };
    var run = {}, runB = st.repBest = {}; // runB: most reps by bodyweight exercise, band and added weight
    ws.forEach(function (w) {
      var kg = 0, prs = {}, bwW = bwOn(w.date), bwC = S.gymBody ? bwW : null, sessB = {};
      if (!w.partial && bwW) w.entries.forEach(function (e) { // 2.89: estimated strength on pull-ups and dips, band help taken off
        if (!fullBw(e.ex, EX[e.ex])) return; var bb = null;
        e.sets.forEach(function (q) { var v = q.r > 0 && q.r <= 15 ? effE1(q, bwW) : null; if (v != null && (!bb || v > bb.v)) bb = { v: v, s: q, eff: effKg(q, bwW) }; });
        if (bb) { var SB = st.bseries[e.ex] = st.bseries[e.ex] || [], pv = SB.length ? Math.max.apply(null, SB.map(function (q) { return q.v; })) : 0; SB.push({ d: w.date, v: bb.v, s: bb.s, eff: bb.eff, w: w, bw: bwW, pr: !SB.length || bb.v > pv + 1e-9 }); }
      });
      st.bw[w.id] = bwW;
      w.entries.forEach(function (e, ei) {
        var x = EX[e.ex]; if (!x) return;
        var big = bigOf(e.ex, x);
        var bestE = null, bestS = null, cur = run[e.ex] || 0; // a PR has to beat everything before it, including earlier sets today
        e.sets.forEach(function (s, si) {
          var k = setKg(x, s, bwC); kg += k;
          if (big && bwW && stdOn() && !w.partial) { // strength levels: e1RM against the table at your weight that day
            var ev = e1(s.w, s.r);
            if (ev) {
              var L = st.lvl[big] = st.lvl[big] || { first: null, best: null, unlock: {} }, th = stdAt(big, bwW), lv = levelOf(ev, th);
              if (!L.first || L.first.w === w) { if (!L.first || ev > L.first.e1) L.first = { e1: ev, bw: bwW, w: w, s: s }; }
              if (!L.best || ev > L.best.e1) L.best = { e1: ev, bw: bwW, w: w, s: s };
              for (var li = 0; li <= lv.i; li++) if (!L.unlock[li]) L.unlock[li] = { e1: ev, bw: bwW, w: w, s: s, kg: th[li] };
            }
          }
          if (k && (!st.bestSet || k > st.bestSet.kg)) st.bestSet = { kg: k, w: w, ex: e.ex, s: s };
          var rk = repKg(x, s); if (rk && (!st.bestRep || rk > st.bestRep.kg)) st.bestRep = { kg: rk, w: w, ex: e.ex, s: s };
          var lk = w.partial ? 0 : liftKg(x, s, bwW);
          if (lk) { // lift milestones: each exercise climbs its own ladder; the first to reach an object unlocks it
            var LS = st.lift[e.ex] = st.lift[e.ex] || { best: 0, bw: null, s: null, w: null, got: {} };
            if (lk > LS.best) { LS.best = lk; LS.s = s; LS.w = w; }
            for (var mi = 0; mi < LIFT_MS.length && LIFT_MS[mi][2] * 1000 <= lk + 1e-6; mi++) {
              var lm = LIFT_MS[mi][0]; if (LS.got[lm]) continue;
              LS.got[lm] = { w: w, s: s, kg: lk };
              if (!st.unlock[lm]) { st.unlock[lm] = w.date; st.unlockBy[lm] = { w: w, ex: e.ex, s: s, kg: lk }; }
            }
          }
          var v = x.hold === 'body' ? null : e1(s.w, s.r);
          if (v != null) {
            if (run[e.ex] && v > cur + 1e-9) prs[ei + '-' + si] = true;
            if (v > cur) cur = v;
            if (bestE == null || v > bestE) { bestE = v; bestS = s; }
          } else if (x.hold === 'body' && s.r > 0 && !w.partial) { // a rep PR: more reps than ever with the same band and added weight
            var bk = repKey(e.ex, s);
            if (runB[bk] != null && s.r > Math.max(runB[bk], sessB[bk] || 0)) prs[ei + '-' + si] = true;
            sessB[bk] = Math.max(sessB[bk] || 0, s.r);
          }
          // records: best e1RM; bodyweight by most reps; otherwise heaviest weight, then reps
          var r = st.rec[e.ex], cand = { v: v, s: s, w: w, bw: bwW };
          var better = !r ? true : v != null ? (r.v == null || v > r.v + 1e-9) : r.v != null ? false : x.hold === 'body' ? s.r > r.s.r : (s.w > r.s.w || (s.w === r.s.w && s.r > r.s.r));
          if (better) st.rec[e.ex] = cand;
        });
        if (bestE != null) {
          (st.series[e.ex] = st.series[e.ex] || []).push({ d: w.date, v: bestE, s: bestS, w: w, bw: bwW, pr: !run[e.ex] || bestE > run[e.ex] + 1e-9 });
          run[e.ex] = Math.max(run[e.ex] || 0, bestE);
        }
      });
      Object.keys(sessB).forEach(function (k) { runB[k] = Math.max(runB[k] || 0, sessB[k]); });
      st.pr[w.id] = prs; st.prCount[w.id] = Object.keys(prs).length;
      st.total += kg / 1000;
      var bwB = bwW || bwNow(); if (bwB) st.bodies += kg / bwB; // own bodies: each session against what you weighed that day
      if (!st.bestSess || kg > st.bestSess.kg) st.bestSess = { kg: kg, w: w };
      var n = dn(w.date), mon = n - ((new Date(n * 864e5).getUTCDay() + 6) % 7);
      var wk = st.weeks[mon] = st.weeks[mon] || { t: 0, n: 0 }; wk.t += kg / 1000; wk.n++;
      MILESTONES.forEach(function (m) { // the all-time total ones
        if (m[1] === 'Rep' || st.unlock[m[0]]) return;
        if (st.total >= m[2]) { st.unlock[m[0]] = w.date; st.unlockBy[m[0]] = { w: w }; }
      });
    });
    MS_GOT = st.unlock;
    return st;
  }
  function msTrack(tiers, v, gotOnly) {
    var ms = MILESTONES.filter(function (m) { return (!tiers || tiers.indexOf(m[1]) >= 0) && (!gotOnly || MS_GOT[m[0]]); }).slice().sort(function (a, b) { return a[2] - b[2]; });
    var passed = null, next = null;
    ms.forEach(function (m) { if (m[2] <= v) passed = m; else if (!next) next = m; });
    return { passed: passed, next: next };
  }
  function progressBar(v, from, to) {
    var pct = Math.max(2, Math.min(100, (v - from) / (to - from) * 100));
    return '<div class="pbar" role="img" aria-label="' + Math.round(pct) + '% of the way"><i style="width:' + pct.toFixed(1) + '%"></i></div>';
  }
  // ----- Units: count your all-time total in tonnes, kg, lb, stone, your own bodies, or anything you've unlocked -----
  var STD_UNITS = [['t', 'Tonnes', 'tonnes'], ['kg', 'Kilograms', 'kg'], ['lb', 'Pounds', 'lb'], ['st', 'Stone', 'stone'], ['body', 'Own bodies', 'of you']];
  var UNIT_CATS = ['Pokémon', 'Games', 'Sci-fi', 'Fantasy', 'Film, TV & comics', 'Nature', 'Prehistoric', 'Space', 'Machines', 'Strength & things'];
  var PLURAL = {"Jaws": "Jaws", "Pikachu": "Pikachu", "The six Friends": "sets of the six Friends", "Mjölnir (Thor's hammer)": "Mjölnirs", "A Routemaster bus": "Routemaster buses", "A hippo (average male)": "hippos", "A big bull walrus": "bull walruses", "A blue whale's heart": "blue whale hearts", "A blue whale's tongue": "blue whale tongues", "Captain America's shield": "Captain America shields", "A Saturn V, fully fuelled": "Saturn Vs", "Starship, fully fuelled": "Starships", "A Spitfire Mk IX, ready to fly": "Spitfires", "Big Ben (the Great Bell)": "Big Bens", "The smaller Dinnie Stone": "small Dinnie Stones", "Both Dinnie Stones": "pairs of Dinnie Stones", "Eddie Hall's 500 kg deadlift": "Eddie Hall deadlifts", "The deadlift world record": "deadlift world records", "Biggest piece of the Chelyabinsk meteor": "Chelyabinsk meteors", "Pando, the heaviest living thing": "Pandos", "A big male polar bear": "polar bears", "A male Bengal tiger": "Bengal tigers", "A male Labrador": "Labradors", "A silverback gorilla": "silverback gorillas", "An African elephant (bull)": "African elephants", "A Steinway concert grand piano": "Steinway grands", "A top-division sumo wrestler": "sumo wrestlers", "A Formula 1 car (2026)": "F1 cars", "A classic Mini (1959)": "classic Minis", "The RX-78-2 Gundam (fully armed)": "Gundams", "The Hogwarts Express (engine and tender)": "Hogwarts Expresses", "King Kong (Kong: Skull Island)": "King Kongs", "The Batmobile (Tumbler)": "Batmobiles", "Optimus Prime (2007 film)": "Optimus Primes", "Smaug (book-sized)": "Smaugs", "Godzilla (2014)": "Godzillas", "Gipsy Danger (Pacific Rim)": "Gipsy Dangers", "Concorde at take-off": "Concordes", "USS Enterprise (NCC-1701)": "Enterprises", "USS Enterprise-D": "Enterprise-Ds", "T. rex (Sue or Scotty)": "T. rexes", "Argentinosaurus (biggest dinosaur)": "Argentinosauruses", "The Hoba meteorite (biggest ever found)": "Hoba meteorites", "Celesteela (heaviest Pokémon)": "Celesteelas", "A suit of D&D plate armour": "suits of D&D plate armour", "R2-D2": "R2-D2s", "Sonic the Hedgehog": "Sonics", "Data (Star Trek)": "Datas", "Darth Vader (in his armour)": "Darth Vaders", "The most the Gravity Gun can lift": "Gravity Gun loads", "Big the Cat": "Big the Cats", "A Spartan in Mjolnir armour (Halo)": "Spartans", "Grond, the battering ram (film prop)": "Gronds", "E-123 Omega (Sonic)": "Omegas", "Jabba the Hutt": "Jabbas", "A Stegosaurus ('Sophie')": "Stegosauruses", "Spinosaurus": "Spinosauruses", "Triceratops": "Triceratops", "Brachiosaurus (the Berlin skeleton)": "Brachiosauruses", "The oak above Bag End (film set)": "Bag End oaks", "The heaviest thing Half-Life 2's physics allows": "Half-Life 2 physics limits", "A Scorpion tank (Halo)": "Scorpion tanks", "The Ares IV (Star Trek: Voyager)": "Ares IVs", "The Tarrasque (D&D)": "Tarrasques", "A Pelican dropship (Halo)": "Pelicans", "A Scarab (Halo 3)": "Scarabs", "Smaug's hoard": "Smaug's hoards", "USS Defiant": "Defiants", "USS Voyager": "Voyagers", "USS Enterprise-E": "Enterprise-Es", "The UNSC Infinity (Halo)": "Infinities", "Velociraptor": "Velociraptors", "Patagotitan": "Patagotitans" };
  function unitNoun(n, one) { // "Charizard", "humpback whales", "Titanics"
    if (!one && PLURAL[n]) return PLURAL[n];
    if (MS_CAT[n] === 'Pokémon') return n.replace(/ \([^)]*\)$/, ''); // Pokémon names don't take an s
    var t = n.replace(/ \([^)]*\)$/, '').replace(/,.*$/, '').replace(/^(A|An) /, '').replace(/^The (?=[A-Z])/, '').replace(/^The /, '');
    return one ? t : /(s|x|ch|sh)$/.test(t) ? t + 'es' : t + 's';
  }
  // Your own units (Settings → Your units): { id, name, plural, kg, note }
  function myUnits() { return S.myUnits || (S.myUnits = []); }
  function myUnit(u) { return typeof u === 'string' && u.indexOf('c:') === 0 ? myUnits().filter(function (q) { return 'c:' + q.id === u; })[0] || null : null; }
  function autoPlural(n) { return /(s|x|ch|sh)$/i.test(n) ? n + 'es' : /[^aeiou]y$/i.test(n) && !/^[A-Z]/.test(n) ? n.slice(0, -1) + 'ies' : n + 's'; } // names keep their y: Buffys
  function isGroup(n) { return /^(Every|All) /.test(n); } // "every Saturn V ever launched": counted as "× …"
  function unitOf(st) {
    var u = S.ui.allUnit || 't';
    if (STD_UNITS.some(function (x) { return x[0] === u; })) return u === 'body' && !st.bodies ? 't' : u;
    if (myUnit(u)) return u;
    return MS_GOT[u] ? u : 't'; // only things you've unlocked
  }
  function inUnit(t, u, st) { // tonnes → the chosen unit
    return u === 't' ? t : u === 'kg' ? t * 1000 : u === 'lb' ? t * 2204.62 : u === 'st' ? t * 157.473 : u === 'body' ? t * 1000 / (bwNow() || 80) : myUnit(u) ? t * 1000 / myUnit(u).kg : t / MILESTONES.filter(function (m) { return m[0] === u; })[0][2];
  }
  function unitNum(v) { // 1,026 · 76.4 · 2.34 · 14.7 million
    if (v >= 1e9) return (Math.round(v / 1e8) / 10) + ' billion';
    if (v >= 1e6) return (Math.round(v / 1e5) / 10) + ' million';
    return v >= 1000 ? Math.round(v).toLocaleString('en-GB') : v >= 100 ? String(Math.round(v)) : v >= 10 ? (Math.round(v * 10) / 10).toFixed(1) : v >= 0.995 ? (Math.round(v * 100) / 100).toFixed(2) : String(Number(v.toPrecision(2)));
  }
  function unitWord(v, u) { var c = myUnit(u); if (c) return unitNum(v) === '1.00' ? c.name : c.plural || autoPlural(c.name); var x = STD_UNITS.filter(function (q) { return q[0] === u; })[0]; return x ? x[2] : isGroup(u) ? '' : unitNoun(u, unitNum(v) === '1.00'); }
  function unitAmt(t, u, st, html) { // "62 Charizards", "× every Saturn V ever launched"
    var v = inUnit(t, u, st), n = unitNum(v), w = unitWord(v, u);
    if (u === 't') return fmtMass(t);
    if (isGroup(u)) return n + ' × ' + msName(u);
    return n + ' ' + w;
  }
  function unitLabel(u) { var c = myUnit(u); if (c) { var pl = c.plural || autoPlural(c.name); return pl.charAt(0).toUpperCase() + pl.slice(1); } var x = STD_UNITS.filter(function (q) { return q[0] === u; })[0]; return x ? x[1] : unitNoun(u, false).charAt(0).toUpperCase() + unitNoun(u, false).slice(1); }
  function unitMeta(st, u) { // the line under the number: what one of these is
    var me = bwNow();
    if (u === 't') return '1 tonne is 1,000 kg. Every set’s weight × reps, added up' + (st.ws.length ? ' since ' + fmtDay(st.ws[0].date) : '') + '.';
    if (u === 'kg') return 'Every set’s weight × reps, added up' + (st.ws.length ? ' since ' + fmtDay(st.ws[0].date) : '') + '.';
    if (u === 'lb') return '1 kg is 2.205 lb. Every set’s weight × reps, added up.';
    if (u === 'st') return '1 stone is 14 lb, or 6.35 kg. Every set’s weight × reps, added up.';
    var c = myUnit(u); if (c) return '<b>' + esc(c.name) + '</b> · <span class="num">' + esc(fmtUnitKg(c.kg)) + '</span> each · your own unit' + (c.note ? '<br>' + esc(c.note) : '');
    if (u === 'body') return 'Each session measured against what you weighed that day. One of you today: <b class="num">' + f1(me) + ' kg</b>.';
    var m = MILESTONES.filter(function (q) { return q[0] === u; })[0], by = st.unlockBy[u], d = st.unlock[u];
    var how = m[1] === 'Rep' ? (by && st.EX[by.ex] ? 'on ' + exLow(st.EX[by.ex].name) : 'in one rep') : 'with your all-time total';
    return (MS_WHAT[u] ? '<span class="what">' + esc(MS_WHAT[u]) + '</span><br>' : '') + '<b>' + esc(msShort(u, true)) + '</b> · <span class="num">' + fmtMass(m[2]) + '</span> each · ' + esc(MS_INFO[u] || '') + '<br>Unlocked ' + fmtDay(d) + ', ' + how + '.';
  }
  function unitsCard() {
    var L = myUnits();
    return '<section class="card" id="myunits"><h2 class="section-title">Your units</h2><p class="hint">Count your lifting in anything you like: your dog, your car, a bag of sugar. They show under Custom in the unit picker on Trophies.</p>' +
      (L.length ? '<div class="list">' + L.map(function (c) {
        return '<div class="row urow"><button type="button" class="ubtn" data-act="unitEdit" data-id="' + esc(c.id) + '"><span class="d"><b>' + esc(c.name) + '</b>' + (c.note ? '<span class="hint">' + esc(c.note) + '</span>' : '') + '</span><span class="w num">' + esc(fmtUnitKg(c.kg)) + '</span></button>' +
          '<button type="button" class="iconbtn" data-act="unitDel" data-id="' + esc(c.id) + '" aria-label="Delete ' + esc(c.name) + '">' + I.x + '</button></div>';
      }).join('') + '</div>' : '') +
      '<button type="button" class="btn secondary" data-act="unitAdd">Add a unit</button></section>';
  }
  function fmtUnitKg(kg) { // in your units where it reads well: 24 kg, 53 lb, 2.3 g, 1.3 t
    if (kg < 1) return numFmt(Math.round(kg * 1000 * 10) / 10) + ' g';
    if (kg >= 10000) return fmtMass(kg / 1000);
    if (kg >= 1000) return Math.round(kg).toLocaleString('en-GB') + ' kg';
    return units() === 'kg' ? numFmt(Math.round(kg * 10) / 10) + ' kg' : numFmt(Math.round(kg * 2.20462 * 10) / 10) + ' lb';
  }
  function unitSheet(c, fromPicker) { // add or change one of your units
    var wu = c ? (c.kg < 1 ? 'g' : c.kg >= 1000 ? 't' : units() === 'kg' ? 'kg' : 'lb') : units() === 'kg' ? 'kg' : 'lb';
    var wv = c ? (wu === 'g' ? c.kg * 1000 : wu === 't' ? c.kg / 1000 : wu === 'lb' ? c.kg * 2.20462 : c.kg) : '';
    var h = '<div class="field"><label class="lab" for="u-name">Name</label><input id="u-name" class="text" type="text" maxlength="40" placeholder="Buffy, my car, a Lego brick" value="' + esc(c ? c.name : '') + '"></div>' +
      '<div class="field"><span class="lab">Weighs</span><div class="wrow"><input id="u-kg" class="text num grow" type="number" inputmode="decimal" step="any" aria-label="Weight" value="' + (c ? numFmt(Math.round(wv * 1000) / 1000) : '') + '">' +
      '<div class="seg small" role="group" aria-label="Weight unit">' + ['g', 'kg', 'lb', 't'].map(function (k) { return '<button type="button" data-u="' + k + '" aria-pressed="' + (k === wu) + '">' + k + '</button>'; }).join('') + '</div></div></div>' +
      '<div class="field"><label class="lab" for="u-pl">Plural <span class="opt">(optional)</span></label><input id="u-pl" class="text" type="text" maxlength="44" placeholder="' + esc(c ? autoPlural(c.name) : 'We’ll add an s') + '" value="' + esc(c && c.plural ? c.plural : '') + '"></div>' +
      '<div class="field"><label class="lab" for="u-note">Note <span class="opt">(optional)</span></label><input id="u-note" class="text" type="text" maxlength="60" placeholder="Weighed on the bathroom scale" value="' + esc(c && c.note ? c.note : '') + '"></div>';
    var read = function (back) { var v = parseFloat(back.querySelector('#u-kg').value), uu = back.querySelector('.seg [aria-pressed=true]').dataset.u; return { name: back.querySelector('#u-name').value.trim(), kg: uu === 'g' ? v / 1000 : uu === 'lb' ? v / 2.20462 : uu === 't' ? v * 1000 : v }; };
    sheet(c ? 'Change ' + c.name : 'Make your own unit', h, { ok: c ? 'Save' : 'Add unit', check: function (back) {
      var r = read(back), ok = r.name && r.kg >= 0.001 && r.kg <= 1e12;
      if (!ok) { toast(!r.name ? 'Give it a name' : 'Give it a weight (at least 1 g)', 'err'); (back.querySelector(!r.name ? '#u-name' : '#u-kg')).focus(); }
      return ok;
    }, onOk: function (back) {
      var r = read(back), name = r.name, kg = r.kg;
      var o = c || { id: Date.now().toString(36) }; o.name = name; o.kg = kg; o.plural = back.querySelector('#u-pl').value.trim() || ''; o.note = back.querySelector('#u-note').value.trim() || '';
      if (!c) myUnits().push(o);
      if (fromPicker || !c) S.ui.allUnit = 'c:' + o.id; // a new unit goes straight onto Trophies
      save(); render(); toast(c ? 'Saved' : 'Added ' + name);
    } });
    var bk = document.querySelector('.sheet-back:last-child');
    if (bk) { bk.querySelectorAll('.seg [data-u]').forEach(function (b) { b.addEventListener('click', function () { bk.querySelectorAll('.seg [data-u]').forEach(function (q) { q.setAttribute('aria-pressed', String(q === b)); }); }); });
      var nm = bk.querySelector('#u-name'), pl = bk.querySelector('#u-pl'); nm.addEventListener('input', function () { pl.placeholder = nm.value.trim() ? autoPlural(nm.value.trim()) : 'We’ll add an s'; }); if (!c) nm.focus(); }
  }
  // ----- Share image for lifting: the total in your chosen unit, and how it built up -----
  function shareLift() {
    var ready = [ICON_IMG.decode ? ICON_IMG.decode().catch(function () {}) : null];
    if (document.fonts && document.fonts.load) ready.push(document.fonts.load("700 104px 'Hubot Sans'"), document.fonts.load("500 34px 'Mona Sans'"), document.fonts.load("600 30px 'Mona Sans'"));
    Promise.all(ready).then(go, go);
    function go() { shareBlob(liftCanvas(gymStats()), 'terrapin-lifting.png', 'My lifting'); }
  }
  function shareBlob(cv, name, title) {
    cv.toBlob(function (blob) {
      if (!blob) { toast('Couldn’t make the image', 'err'); return; }
      var file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file] }).catch(function () {});
      else { var url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 4000); }
    }, 'image/png');
  }
  function liftCanvas(st) {
    var cs = getComputedStyle(document.documentElement), v = function (n) { return cs.getPropertyValue(n).trim(); };
    var W = 1080, H = 1350, P = 90, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var x = cv.getContext('2d'), F = "'Mona Sans', system-ui, sans-serif", FD = "'Hubot Sans', 'Mona Sans', system-ui, sans-serif";
    x.fillStyle = v('--bg'); x.fillRect(0, 0, W, H); x.textBaseline = 'alphabetic'; x.lineJoin = 'round'; x.lineCap = 'round';
    var IS = 104, iy = 84;
    x.save(); roundRect(x, P, iy, IS, IS, IS * 0.2237); x.clip();
    if (ICON_IMG.complete && ICON_IMG.naturalWidth) x.drawImage(ICON_IMG, P, iy, IS, IS); else { x.fillStyle = '#6F4ECF'; x.fillRect(P, iy, IS, IS); }
    x.restore();
    var addr = window.__addr || (location.host + location.pathname).replace(/index\.html$/, '').replace(/\/$/, '');
    x.fillStyle = v('--text'); x.font = '700 54px ' + FD; x.fillText('Terrapin', P + IS + 28, iy + 50);
    x.fillStyle = v('--muted'); x.font = '500 28px ' + F; x.fillText(addr, P + IS + 28, iy + 92);
    var sc = scope(st), u = unitOf(st), who = S.profile.name ? S.profile.name + '’s' : 'My', EXm = exMap();
    var kgOf = function (w) { return w.entries.reduce(function (a, e) { if (sc.exf && e.ex !== sc.exf) return a; var xx = EXm[e.ex]; return xx ? a + e.sets.reduce(function (b, q) { return b + setKg(xx, q, bodyFor(w.date)); }, 0) : a; }, 0); };
    var ws = st.ws.filter(function (w) { return w.date >= sc.R[0] && w.date <= sc.R[1] && kgOf(w) > 0; }), first = ws.length ? ws[0].date : todayISO();
    var what = sc.exf ? exLow(sc.exName) : 'lifting', when = sc.win === 'all' ? fmtDay(first) + ' – ' + fmtDate(todayISO()) : sc.win === 'month' ? MONTHS_LONG[+sc.R[1].slice(5, 7) - 1] + ' ' + sc.R[1].slice(0, 4) + ' so far' : sc.win === 'year' ? sc.R[1].slice(0, 4) + ' so far' : sc.win === 'week' ? 'this week' : periodName(sc.win, sc.R);
    x.fillStyle = v('--muted'); x.font = '500 34px ' + F; linesDown(x, who + ' ' + what + ' · ' + when, P, 296, W - 2 * P, 42);
    // the number, in the chosen unit, as big as fits
    var tot = sc.total, val = u === 'body' ? sc.bodies : inUnit(tot, u, st), num = u === 't' ? f1(tot) : unitNum(val), word = u === 'body' ? 'of me' : isGroup(u) ? '× ' + msName(u) : unitWord(val, u);
    var sz = 230; x.font = '700 ' + sz + 'px ' + FD; while (x.measureText(num).width > W - 2 * P && sz > 120) { sz -= 6; x.font = '700 ' + sz + 'px ' + FD; }
    x.fillStyle = v('--text'); x.fillText(num, P - 6, 300 + sz * 0.95);
    var wy = 300 + sz * 0.95 + 120, wsz = 80; x.font = '700 ' + wsz + 'px ' + FD; while (x.measureText(word).width > W - 2 * P && wsz > 44) { wsz -= 4; x.font = '700 ' + wsz + 'px ' + FD; }
    x.fillStyle = v('--accent'); x.fillText(word, P, wy);
    // what one unit is
    var c = myUnit(u), m = MILESTONES.filter(function (q) { return q[0] === u; })[0], me = bwNow();
    var nS = ws.length + (ws.length === 1 ? ' session' : ' sessions'), that = 'That’s ' + fmtMass(tot) + ' lifted in ' + nS + '.';
    var say = c ? 'One ' + c.name + ' = ' + fmtUnitKg(c.kg) + '. ' + that
      : m ? (MS_WHAT[u] ? MS_WHAT[u] + '. ' : '') + 'One ' + unitNoun(u, true) + ' = ' + fmtMass(m[2]) + '. ' + that
      : u === 'body' ? 'Each session measured against my weight that day. ' + that
      : 'Every set’s weight × reps, added up over ' + nS + '.';
    if (sc.prev && sc.prev.total) { var pd = (tot * 1000 - sc.prev.total) / sc.prev.total * 100; say += ' ' + (pd >= 0 ? 'Up ' : 'Down ') + Math.abs(Math.round(pd)) + '% on ' + (sc.win === 'custom' ? 'the days before' : 'the same point last ' + sc.R[4]) + '.'; }
    say = spellTonnes(say);
    x.fillStyle = v('--soft') || v('--muted'); x.font = '500 34px ' + F; var sy = wy + 72; linesDown(x, say, P, sy, W - 2 * P, 46);
    // how it built up: running total by session, in the same unit
    var run = 0, runB = 0, pts = ws.map(function (w) { var k = kgOf(w) / 1000; run += k; var b = bwOn(w.date) || me; if (b) runB += k * 1000 / b; return { n: dn(w.date), v: u === 'body' ? runB : inUnit(run, u, st) }; });
    if (!pts.length) pts = [{ n: dn(todayISO()), v: 0 }];
    var x0 = sc.win === 'all' ? pts[0].n - 1 : dn(sc.R[0]) - 1, x1 = Math.min(dn(todayISO()), dn(sc.R[1])), chY = 800, chH = 360, PB = 56, CW = W - 2 * P, hi = Math.max(pts[pts.length - 1].v * 1.08, 1e-9);
    var X = function (n) { return P + (n - x0) / Math.max(1, x1 - x0) * CW; }, Y = function (q) { return chY + (1 - q / hi) * (chH - PB); };
    x.strokeStyle = v('--line'); x.lineWidth = 2; x.beginPath(); x.moveTo(P, chY + chH - PB); x.lineTo(P + CW, chY + chH - PB); x.stroke();
    x.fillStyle = v('--muted'); x.font = '500 30px ' + F; var lastR = -1e9;
    xTicks(x0, x1, 'all').forEach(function (tk) { var lx = X(tk.n), w = x.measureText(tk.label).width, l = Math.max(P, Math.min(P + CW - w, lx - w / 2)); if (l < lastR + 24) return; lastR = l + w; x.fillText(tk.label, l, chY + chH - 14); });
    var path = function () { x.beginPath(); x.moveTo(X(x0), Y(0)); pts.forEach(function (q, i) { x.lineTo(X(q.n), Y(i ? pts[i - 1].v : 0)); x.lineTo(X(q.n), Y(q.v)); }); x.lineTo(X(x1), Y(pts[pts.length - 1].v)); };
    var grad = x.createLinearGradient(0, chY, 0, chY + chH - PB); grad.addColorStop(0, v('--accent')); grad.addColorStop(1, v('--bg'));
    path(); x.lineTo(X(x1), Y(0)); x.closePath(); x.globalAlpha = 0.22; x.fillStyle = grad; x.fill(); x.globalAlpha = 1;
    path(); x.strokeStyle = v('--accent'); x.lineWidth = 7; x.stroke();
    x.fillStyle = v('--accent'); pts.forEach(function (q) { x.beginPath(); x.arc(X(q.n), Y(q.v), 7, 0, Math.PI * 2); x.fill(); });
    // footer: sessions · sets · heaviest rep
    var cols = [[String(sc.r.n), sc.r.n === 1 ? 'session' : 'sessions'], [sc.r.sets.toLocaleString('en-GB'), 'sets'], [sc.r.rep ? numFmt(sc.r.rep.v) + ' kg' : '–', 'heaviest rep']];
    var fy = 1276, cw = (W - 2 * P) / 3;
    cols.forEach(function (col, i) { var cx = P + i * cw; x.fillStyle = v('--text'); x.font = '700 56px ' + FD; x.fillText(col[0], cx, fy - 40); x.fillStyle = v('--muted'); x.font = '500 30px ' + F; x.fillText(col[1], cx, fy); });
    return cv;
  }
  if (/sharetest/.test(location.search)) window.__lift = function () { return liftCanvas(gymStats()).toDataURL('image/png'); };
  if (/sharetest/.test(location.search)) window.__fit = function (t, w, mode, font) { var x = document.createElement('canvas').getContext('2d'); x.font = font || "500 34px 'Mona Sans'"; return fitLines(x, t, w, mode).map(function (l) { return [l, Math.round(x.measureText(l).width)]; }); };
  function scopeTitle(sc) { return sc.whole ? 'Lifted, all time' : (sc.exf ? sc.exName : 'Everything') + ' · ' + sc.period; }
  function heroGym(st) {
    var sc = scope(st), u = unitOf(st), tot = sc.total, v = u === 'body' ? sc.bodies : inUnit(tot, u, st), lab = u === 'body' ? 'of you' : isGroup(u) ? '' : unitWord(v, u);
    var num = u === 't' ? f1(tot) : unitNum(v);
    var h = '<div class="ghero"><div class="ghero-top"><span class="eyebrow">' + esc(scopeTitle(sc)) + '</span><span class="ghero-acts"><button type="button" class="iconbtn" data-act="shareLift" aria-label="Share as an image">' + I.share + '</button><button type="button" class="pick small on" data-act="allUnit" aria-label="Unit: ' + esc(unitLabel(u)) + '. Change"><span>' + esc(unitLabel(u)) + '</span>' + I.down + '</button></span></div>' +
      '<span class="ghero-num num' + (num.length > 6 ? ' long' : '') + '">' + (isGroup(u) ? num + '<span class="u">×</span>' : num) + (lab ? '<span class="u">' + esc(lab) + '</span>' : '') + '</span>' +
      (isGroup(u) ? '<span class="ghero-grp">' + esc(msName(u)) + '</span>' : '');
    if (!sc.r.n) { var nx = nextSession(); return h + '<p class="ghero-say">Nothing logged ' + (sc.win === 'custom' ? 'in these dates' : sc.win === 'all' ? 'yet' : sc.period) + (sc.exf ? ' for ' + esc(exLow(sc.exName)) : '') + '.' + (nx && sc.win !== 'custom' ? ' Next up: session ' + esc(nx.label) + '.' : '') + '</p></div>'; }
    if (sc.prev) { // how this period compares with the same point in the last one
      var pt = sc.prev.total / 1000, d = tot - pt, pc = pt ? Math.round(d / pt * 100) : null;
      h += '<p class="ghero-cmp">' + (pt ? '<span class="' + (d >= 0 ? 'up' : 'down') + '">' + (d >= 0 ? '↑ ' : '↓ ') + Math.abs(pc) + '%</span> on ' + (sc.win === 'custom' ? 'the ' + (dn(sc.R[1]) - dn(sc.R[0]) + 1) + ' days before' : 'the same point last ' + sc.R[4]) + ' · <span class="num">' + fmtMass(pt) + '</span>' : 'Nothing logged in the same stretch last ' + (sc.win === 'custom' ? 'time' : sc.R[4]) + '.') + '</p>';
    }
    var std = ['t', 'kg', 'lb', 'st'].indexOf(u) >= 0;
    return h + '<p class="ghero-say">' + (sc.whole || !std ? unitMeta(st, u) : sc.r.n + (sc.r.n === 1 ? ' session' : ' sessions') + ' · ' + sc.r.sets + ' sets · ' + sc.r.reps.toLocaleString('en-GB') + ' reps' + (sc.exf ? ', ' + esc(exLow(sc.exName)) + ' only' : '') + '.') + '</p></div>';
  }
  function nextUpCard(st) { // the next all-time mystery, in the same unit as the card above
    var sc = scope(st); if (sc.win !== 'all') return ''; // milestones count all time, so a period has no next up
    if (sc.exf) {
      var ln = liftNext(st, sc.exf); if (!ln) return '';
      var kn = st.unlock[ln.m[0]];
      return '<section class="card nextup"><div class="mhead"><span class="eyebrow ic-eb">' + I.barbell + 'Next lift achievement · ' + esc(exLow(sc.exName)) + '</span><span class="hint num">at ' + fmtMass(ln.m[2]) + '</span></div>' +
        (kn ? '<p class="nu-name">' + esc(ln.m[0]) + '</p>' : '<p class="nu-name"><b class="mys">???</b> ' + esc(msClue(ln.m).charAt(0).toUpperCase() + msClue(ln.m).slice(1)) + '</p>') + '<p class="hint gapline">' + liftGap(st, sc.exf, ln.m[2] * 1000) + '</p>' + (kn ? '<p class="hint">Already unlocked on another lift.</p>' : '') + '</section>';
    }
    var total = sc.exf ? exLadder(st, sc.exf).best.All : st.total;
    var t = msTrack(MS_TIERS.All, total), p = t.passed, n = t.next, u = unitOf(st);
    if (!n) return '<section class="card nextup"><span class="eyebrow">Next up</span><p class="hint">You’ve lifted more than everything on the list.</p></section>';
    var from = 0, pc = Math.max(0, Math.min(1, total / n[2])), known = sc.exf && st.unlock[n[0]];
    var amt = function (x) { return u === 'body' ? unitNum(x * 1000 / (bwNow() || 80)) + ' of you' : unitAmt(x, u, st); };
    var go = n[2] - total, at = u === 'body' ? unitNum(sc.bodies + go * 1000 / (bwNow() || 80)) + ' of you' : amt(n[2]); // own bodies: what you've done so far, plus the rest at today's weight
    if (at.length > 14) at = at.replace(/^([\d.,]+( million| billion)?).*$/, '$1'); // long names: just the number on the right
    return '<section class="card nextup"><div class="mhead"><span class="eyebrow ic-eb">' + I.stack + 'Next total achievement</span><span class="hint num">' + Math.round(pc * 100) + '%</span></div>' +
      (known ? '<p class="nu-name">' + esc(n[0]) + '</p>' : '<p class="nu-name"><b class="mys">???</b> ' + esc(msClue(n).charAt(0).toUpperCase() + msClue(n).slice(1)) + '</p>') + progressBar(total, from, n[2]) +
      '<div class="pnext"><span><b class="num">' + esc(amt(go)) + ' to go</b></span><span class="num nw">at ' + esc(at) + '</span></div></section>';
  }
  function exOrder(st) { // plan exercises in plan order, then the rest by most recent
    var T = training(), seen = {}, out = [], pws = T.plan ? T.plan.workouts : [];
    var add = function (id) { if (id && !seen[id] && st.EX[id]) { seen[id] = 1; out.push(id); } };
    // each workout's main lift first (its first slot that has weights), then everything else in plan order
    pws.forEach(function (pw) { var sl = (pw.slots || []).filter(function (x) { return st.EX[x.ex] && st.EX[x.ex].hold !== 'body'; })[0]; if (sl) add(sl.ex); });
    pws.forEach(function (pw) { (pw.slots || []).forEach(function (sl) { add(sl.ex); }); });
    var rest = Object.keys(st.rec).filter(function (id) { return !seen[id]; }).sort(function (a, b) { return st.rec[a].w.date < st.rec[b].w.date ? 1 : -1; });
    return { plan: out.filter(function (id) { return st.rec[id]; }), rest: rest };
  }
  function strengthEx(st) {
    var ids = Object.keys(st.series); if (!ids.length) return null;
    if (S.ui.gymEx && st.series[S.ui.gymEx]) return S.ui.gymEx;
    var T = training(), main = (T.plan ? T.plan.workouts : []).map(function (pw) { var sl = (pw.slots || []).filter(function (x) { return st.series[x.ex]; })[0]; return sl && sl.ex; }).filter(Boolean);
    var top = function (id) { return Math.max.apply(null, st.series[id].map(function (q) { return q.v; })); };
    if (!main.length) return ids.reduce(function (a, id) { return top(id) > top(a) ? id : a; }, ids[0]); // no plan: your heaviest lift
    var o = main;
    var last = function (id) { return st.series[id][st.series[id].length - 1].d; };
    return o.reduce(function (a, id) { var la = st.series[a].length, li = st.series[id].length; return li > la || (li === la && last(id) > last(a)) ? id : a; }, o[0]);
  }
  // Strength-style charts can be scrubbed: each chart registers its points here while the page is built, and bindScrubs() wires them up after render
  var SC = {}, scN = 0;
  // For your size: strength scales with about the ⅔ power of body mass. P4P scales e1RM to an average-weight adult
  // (Health Survey for England 2021: men 85.1 kg, women 71.8 kg), using the men's/women's choice from Benchmarks or DOTS.
  var ADJ_EXP = 0.67, ADJ_REF = { m: 85, f: 72 };
  function adjRef() { return ADJ_REF[dotsSex() === 'f' ? 'f' : 'm']; }
  function adjAt(v, bw) { return bw ? v * Math.pow(adjRef() / bw, ADJ_EXP) : null; }
  function p4p(v, bw) { var a = adjAt(v, bw); return a == null ? null : Math.round(a * 10); } // pound-for-pound: e1RM scaled to an average-weight adult, × 10, no unit
  // 2.89: assistance bands. Help is a range (slight stretch to full stretch, from the maker's chart); its middle is our estimate.
  var BAND_PRESET = [{ n: 'Red', mm: 13, lo: 2, hi: 16, c: '#d8343a' }, { n: 'Black', mm: 22, lo: 4, hi: 23, c: '#2b2b30' }, { n: 'Purple', mm: 32, lo: 11, hi: 36, c: '#6d4ed6' }, { n: 'Green', mm: 44, lo: 23, hi: 54, c: '#2fa84f' }, { n: 'Blue', mm: 64, lo: 27, hi: 68, c: '#2563d9' }];
  var BAND_COLS = ['#d8343a', '#f07c1e', '#e8c31b', '#2fa84f', '#2563d9', '#6d4ed6', '#2b2b30', '#9aa0a6'];
  // 2.89, once: a pull-up or dip set whose note names a band ("Purple band") gets that band. Before 2.89 the band couldn't be changed mid-session.
  function migrateBandNotes() {
    if (S.migr289 || !S.training || !S.training.workouts) return; S.migr289 = true;
    var EX = exMap(), names = bandsAll().map(function (b) { return b.n; }), n = 0;
    S.training.workouts.forEach(function (w) { w.entries.forEach(function (e) { if (!fullBw(e.ex, EX[e.ex])) return; e.sets.forEach(function (q) {
      if (!q.note) return; var hit = {}; (q.note.match(/\b([a-z]+)\s+band\b/gi) || []).forEach(function (m) { var c = m.split(/\s+/)[0].toLowerCase(), b = names.filter(function (nm) { return nm.toLowerCase() === c; })[0]; if (b) hit[b] = 1; });
      var ks = Object.keys(hit); if (ks.length === 1 && q.band !== ks[0]) { q.band = ks[0]; n++; }
    }); }); });
    save(); return n;
  }
  function fullBw(id, x) { var t = id + ' ' + (x ? x.name : ''); return !!x && x.hold === 'body' && /pull.?ups?\b|chin.?ups?\b|\bdips?\b|muscle.?ups?\b/i.test(t) && !/bench/i.test(t); } // you lift all of your bodyweight: an estimated e1RM makes sense
  function bandsAll() { return (S.gymBands || BAND_PRESET).slice().sort(function (a, b) { return bandHelp(b) - bandHelp(a); }); }
  function bandHelp(b) { return b ? (b.lo + b.hi) / 2 : 0; }
  function bandOf(name) { if (!name) return null; var k = String(name).toLowerCase(); return bandsAll().filter(function (b) { return b.n.toLowerCase() === k; })[0] || null; }
  function lighterBand(b) { var L = bandsAll(), i = L.indexOf(b); return i >= 0 && i < L.length - 1 ? L[i + 1] : null; } // null: no band is next
  // Effective weight: your weight plus any added weight, minus the band's estimated help. null when a band isn't in your list.
  function effKg(s, bw) { if (!bw) return null; var b = s.band ? bandOf(s.band) : null; if (s.band && !b) return null; var k = bw + (s.w > 0 ? s.w : 0) - bandHelp(b); return k > 0 ? k : null; }
  function effE1(s, bw) { var k = effKg(s, bw); return k ? e1(k, s.r) : null; }
  function bandSw(b) { return '<span class="bsw" style="background:' + (b ? b.c : 'transparent') + '"' + (b ? '' : ' data-none') + '></span>'; }
  function bandName(n) { return n ? n.toLowerCase() + ' band' : 'no band'; }
  // 2.88: plan changes. Each entry keeps what it aimed for (e.rx: sets, rep range, rest, together); per-set ranges are e.reps (2.86+).
  // Sessions logged before 2.88 have no e.rx: only a switch to per-set ranges and a lasting change in the number of sets can be seen.
  function rxOf(sd) { var o = { n: sd.sets, lo: sd.lo, hi: sd.hi, rest: sd.rest || 90 }; if (sd.open) o.open = 1; if (sd.together) o.tog = 1; return o; }
  function rxDesc(e) { var rx = e.rx, per = perSet({ reps: e.reps }); return { n: rx ? rx.n : e.sets.length, known: !!rx, lo: rx ? rx.lo : null, hi: rx ? rx.hi : null, open: !!(rx && rx.open), rest: rx ? rx.rest : null, tog: !!(rx && rx.tog), per: per, reps: per ? e.reps : null }; }
  function styleName(reps) { var up = true, dn = true; for (var i = 1; i < reps.length; i++) { if (reps[i][0] < reps[i - 1][0] || reps[i][1] < reps[i - 1][1]) up = false; if (reps[i][0] > reps[i - 1][0] || reps[i][1] > reps[i - 1][1]) dn = false; } return up ? 'reverse pyramid' : dn ? 'pyramid' : 'per-set ranges'; }
  function rxText(d, style) { return d.per ? styleName(d.reps) : d.lo != null ? d.n + ' × ' + repsText(d) : d.n + (style ? ' straight sets' : d.n === 1 ? ' set' : ' sets'); }
  function planChanges(st, id) {
    st._chg = st._chg || {}; if (st._chg[id]) return st._chg[id];
    var by = {}, keys = [], out = [];
    st.ws.slice().sort(function (u, v) { return u.date < v.date ? -1 : u.date > v.date ? 1 : (u.start || '') < (v.start || '') ? -1 : 1; }).forEach(function (w) {
      if (w.partial) return;
      w.entries.forEach(function (e) { if (e.ex !== id || !e.sets.length) return; var k = e.slot || '-'; if (!by[k]) { by[k] = []; keys.push(k); } by[k].push({ w: w, d: rxDesc(e) }); });
    });
    keys.forEach(function (k) {
      var E = by[k];
      for (var i = 1; i < E.length; i++) {
        var a = E[i - 1].d, b = E[i].d, both = a.known && b.known, ch = [], ex = [], nx = E[i + 1], pv = E[i - 2];
        if (a.per !== b.per) ch.push('style'); else if (a.per && !sameReps(a.reps, b.reps)) ch.push('ranges');
        // without e.rx the logged count stands in for the plan: only a count that lasts (and wasn't a one-off before) counts as a change
        if (a.n !== b.n && (b.known || (nx && nx.d.n === b.n)) && (a.known || !pv || pv.d.n === a.n)) ch.push('sets');
        if (both && !a.per && !b.per && (a.lo !== b.lo || a.hi !== b.hi || a.open !== b.open)) ch.push('reps');
        if (both && a.rest !== b.rest) ex.push('rest ' + mmss(b.rest) + ' <span class="was">(was ' + mmss(a.rest) + ')</span>');
        if (both && a.tog !== b.tog && (a.per || b.per)) ex.push(b.tog ? 'all sets move up together' : 'each set moves up on its own');
        if (!ch.length && !ex.length) continue;
        var c0 = ch[0], st0 = c0 === 'style', now = ch.length ? rxText(b, st0) : '', was = ch.length ? rxText(a, st0) : '';
        out.push({ d: E[i].w.date, wid: E[i].w.id, wk: E[i].w.workout || '', slot: k,
          lab: c0 === 'style' ? (b.per ? (styleName(b.reps) === 'per-set ranges' ? 'Per-set reps' : 'Pyramid') : 'Straight sets') : c0 === 'ranges' ? 'New ranges' : c0 === 'sets' ? b.n + ' sets' : c0 === 'reps' ? repsText(b) + ' reps' : null,
          ro: ch.length ? '<b>Plan changed:</b> ' + now + ' <span class="was">· was ' + was + '</span>' : '',
          row: 'Plan changed: ' + [ch.length ? now + ' <span class="was">(was ' + was + ')</span>' : ''].concat(ex).filter(Boolean).join(' · ') });
      }
    });
    out.sort(function (u, v) { return u.d < v.d ? -1 : u.d > v.d ? 1 : 0; });
    return (st._chg[id] = out);
  }
  function scIdle() { return 'Touch and drag the chart to see each point'; }
  function strengthChart(pts, rel, bands, endLab, tip, alt, o) {
    o = o || {};
    var W = 326, H = 170, PL = o.left ? (o.leftW || 34) : 6, PR = 34, PT = 22, PB = 24, FS = 12, GX = o.left ? PL - 6 : 0, fmtV = o.ax || (rel ? function (v) { return numFmt(v) + '×'; } : numFmt);
    var x0 = dn(pts[0].d), x1 = dn(pts[pts.length - 1].d), single = x1 === x0;
    var vs = pts.map(function (p) { return p.v; }).concat(alt ? alt.map(function (q) { return q.v; }) : []).concat(o.extend || []).concat([].concat.apply([], (o.lines || []).map(function (L) { return L.map(function (q) { return q.v; }); }))), lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
    var span = Math.max(hi - lo, rel ? 0.1 : 4), step = (rel ? [0.05, 0.1, 0.25, 0.5, 1] : [1, 2, 2.5, 5, 10, 20, 25, 50, 100]).filter(function (s) { return span * 1.4 / s <= 4; })[0] || (rel ? 2 : 200);
    if (bands) { var nb = bands.filter(function (b) { return b[0] > hi; })[0]; if (nb) hi = Math.max(hi, nb[0] + span * 0.1); var pb = bands.filter(function (b) { return b[0] <= lo; }).pop(); if (pb) lo = Math.min(lo, pb[0] - span * 0.1); span = Math.max(hi - lo, 0.1); step = [0.05, 0.1, 0.25, 0.5, 1].filter(function (s) { return span * 1.2 / s <= 5; })[0] || 1; }
    lo = Math.floor((lo - span * 0.2) / step) * step; hi = Math.ceil((hi + span * 0.2) / step) * step; if (lo < 0 && !o.neg) lo = 0;
    var X = function (d) { return single ? (PL + W - PR) / 2 : PL + (dn(d) - x0) / (x1 - x0) * (W - PL - PR); };
    var Y = function (v) { return PT + (hi - v) / (hi - lo) * (H - PT - PB); };
    var s = '<svg class="gchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Estimated one-rep max over time, from ' + f1(pts[0].v) + ' to ' + f1(pts[pts.length - 1].v) + ' kg">';
    for (var v = lo; v <= hi + 1e-9; v += step) s += '<line x1="' + GX + '" x2="' + (W - PR + 6) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" class="grid"/><text x="' + W + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end" class="ax">' + fmtV(Math.round(v * 100) / 100) + '</text>' + (o.left ? '<text x="0" y="' + (Y(v) + 4).toFixed(1) + '" class="ax axl">' + o.left(v) + '</text>' : '');
    if (bands) {
      var edges = [[lo, 'Starting']].concat(bands.map(function (b) { return [b[0], b[1]]; })).concat([[Infinity, '']]);
      for (var bi = 0; bi < edges.length - 1; bi++) {
        var b0 = Math.max(lo, edges[bi][0]), b1 = Math.min(hi, edges[bi + 1][0]); if (b1 <= b0) continue;
        s += '<rect x="0" width="' + (W - PR + 6) + '" y="' + Y(b1).toFixed(1) + '" height="' + (Y(b0) - Y(b1)).toFixed(1) + '" class="band" style="opacity:' + (0.03 + bi * 0.05).toFixed(2) + '"/>' +
          '<text x="4" y="' + (Y(b1) + 13).toFixed(1) + '" class="ax bandlab">' + edges[bi][1] + '</text>';
        if (bi > 0) s += '<line x1="0" x2="' + (W - PR + 6) + '" y1="' + Y(b0).toFixed(1) + '" y2="' + Y(b0).toFixed(1) + '" class="bandline"/>';
      }
    }
    var chgs = (o.chg || []).filter(function (c) { return !single && dn(c.d) >= x0 && dn(c.d) <= x1; }), lastLab = -1e9;
    chgs.forEach(function (c) { var cx = X(c.d), end = cx > W - PR - 60; s += '<line x1="' + cx.toFixed(1) + '" x2="' + cx.toFixed(1) + '" y1="' + (PT - 10) + '" y2="' + (H - PB) + '" class="chgline"/>'; if (Math.abs(cx - lastLab) < 56) return; lastLab = cx; s += '<text x="' + (end ? cx - 5 : cx + 5).toFixed(1) + '" y="' + (H - PB - 6) + '"' + (end ? ' text-anchor="end"' : '') + ' class="ax chglab">' + esc(c.t) + '</text>'; });
    (o.marks || []).forEach(function (mk) { if (mk.v > lo && mk.v < hi) s += '<line x1="0" x2="' + (W - PR + 6) + '" y1="' + Y(mk.v).toFixed(1) + '" y2="' + Y(mk.v).toFixed(1) + '" class="mkline"/><text x="' + (o.left ? W - PR - 4 : 4) + '" y="' + (Y(mk.v) - 5).toFixed(1) + '"' + (o.left ? ' text-anchor="end"' : '') + ' class="ax mklab">' + mk.t + '</text>'; });
    if (o.zero && lo < 0 && hi > 0) s += '<line x1="' + GX + '" x2="' + (W - PR + 6) + '" y1="' + Y(0).toFixed(1) + '" y2="' + Y(0).toFixed(1) + '" class="zline"/><text x="' + (W - PR - 4) + '" y="' + (Y(0) + 15).toFixed(1) + '" text-anchor="end" class="ax">' + o.zero + '</text>';
    if (rel && !bands && lo < 1 && hi > 1) s += '<line x1="0" x2="' + (W - PR + 6) + '" y1="' + Y(1).toFixed(1) + '" y2="' + Y(1).toFixed(1) + '" class="bwline"/><text x="4" y="' + (Y(1) - 5).toFixed(1) + '" class="ax">Your bodyweight</text>';
    s += '<text x="' + X(pts[0].d).toFixed(1) + '" y="' + (H - 6) + '" class="ax"' + (single ? ' text-anchor="middle"' : '') + '>' + fmtShort(pts[0].d) + '</text>';
    if (!single) s += '<text x="' + X(pts[pts.length - 1].d).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="end" class="ax">' + fmtShort(pts[pts.length - 1].d) + '</text>';
    (o.lines || []).forEach(function (L, k) { if (L.length > 1) s += '<path d="' + L.map(function (p, i) { return (i ? 'L' : 'M') + X(p.d).toFixed(1) + ' ' + Y(p.v).toFixed(1); }).join('') + '" class="gline setl" style="opacity:' + Math.max(0.2, 0.55 - k * 0.12).toFixed(2) + '"/>'; L.forEach(function (p) { s += '<circle cx="' + X(p.d).toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="2.5" class="setdot" style="opacity:' + Math.max(0.25, 0.6 - k * 0.12).toFixed(2) + '"/>'; }); });
    if (alt && alt.length > 1) { var AL = alt[alt.length - 1]; s += '<path d="' + alt.map(function (p, i) { return (i ? 'L' : 'M') + X(p.d).toFixed(1) + ' ' + Y(p.v).toFixed(1); }).join('') + '" class="gline alt"/>'; }
    if (pts.length > 1) s += '<path d="' + pts.map(function (p, i) { return (i ? 'L' : 'M') + X(p.d).toFixed(1) + ' ' + Y(p.v).toFixed(1); }).join('') + '" class="gline"/>';
    pts.forEach(function (p) { s += '<circle cx="' + X(p.d).toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="' + (p.pr ? 5 : 4) + '" class="' + (p.pr ? 'dot pr' : 'dot') + (p.cls ? ' ' + p.cls : '') + '"/>'; });
    var L = pts[pts.length - 1], lx = X(L.d), anchor = single ? 'middle' : 'end';
    s += '<text x="' + (single ? lx : lx - 8).toFixed(1) + '" y="' + (Y(L.v) - 11).toFixed(1) + '" text-anchor="' + anchor + '" class="lab sc-end" style="font-size:' + (FS + 1) + 'px">' + (endLab ? endLab(L.v) : rel ? x2(L.v) : f1(L.v) + ' kg') + '</text>';
    // scrubbing: a guide line and a ring on the nearest point, with its details in the readout above the chart
    var id = 'sc' + (++scN);
    tip = tip || function (p) { return '<b>' + fmtDay(p.d, true) + (p.w && p.w.label ? ' · ' + esc(p.w.label) : '') + '</b><span>' + (rel ? '<b class="num">' + x2(p.v) + '</b> bodyweight' : 'e1RM <b class="num">' + f1(p.v) + ' kg</b>') + '</span>' + (p.s ? '<span class="num">' + numFmt(p.s.w) + ' kg × ' + p.s.r + '</span>' : ''); };
    SC[id] = { W: W, top: PT - 6, bot: H - PB, pts: pts.map(function (p) { return { x: X(p.d), y: Y(p.v), html: tip(p) }; }) };
    s += '<g class="sc-g" style="display:none;pointer-events:none"><path class="sc-line" d=""/><circle class="sc-dot" r="7"/></g>' +
      '<rect class="sc-hit" x="0" y="0" width="' + W + '" height="' + (H - PB + 6) + '" fill="transparent" style="touch-action:pan-y;cursor:crosshair"/>';
    return '<div class="readout sc-ro' + (chgs.length ? ' two' : '') + '" id="' + id + '-ro">' + scIdle() + '</div>' + s.replace('<svg class="gchart"', '<svg class="gchart" data-sc="' + id + '"') + '</svg>';
  }
  function bindScrubs() {
    document.querySelectorAll('svg[data-sc]').forEach(function (svg) {
      var C = SC[svg.getAttribute('data-sc')], hit = svg.querySelector('.sc-hit'); if (!C || !hit || hit.dataset.bound) return;
      hit.dataset.bound = '1';
      var g = svg.querySelector('.sc-g'), line = svg.querySelector('.sc-line'), dot = svg.querySelector('.sc-dot'), ends = svg.querySelectorAll('.sc-end'), ro = document.getElementById(svg.getAttribute('data-sc') + '-ro'), t;
      function show(e) {
        var r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * C.W, best = null, bd = 1e9;
        C.pts.forEach(function (p) { var d = Math.abs(p.x - vx); if (d < bd) { bd = d; best = p; } });
        if (!best) return;
        line.setAttribute('d', 'M' + best.x.toFixed(1) + ' ' + C.top + 'V' + C.bot); dot.setAttribute('cx', best.x); dot.setAttribute('cy', best.y);
        g.style.display = ''; ends.forEach(function (q) { q.style.display = 'none'; });
        clearTimeout(t); if (ro) { ro.classList.add('on'); ro.innerHTML = best.html; }
      }
      function hide() { g.style.display = 'none'; ends.forEach(function (q) { q.style.display = ''; }); t = setTimeout(function () { if (ro) { ro.classList.remove('on'); ro.textContent = scIdle(); } }, 1500); }
      hit.addEventListener('pointerdown', show);
      hit.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse' || e.buttons || e.pressure > 0) show(e); });
      hit.addEventListener('pointerup', hide); hit.addEventListener('pointercancel', hide); hit.addEventListener('pointerleave', hide);
    });
  }
  // Exercise chart pickers (items 8 and 13): which set, and which session when the exercise is in more than one. Remembered per exercise.
  function exView(id) { S.exView = S.exView || {}; var v = S.exView[id] || {}; return { set: v.set || 'best', sess: v.sess || 'all' }; }
  function exSessions(st, id) { var seen = {}; st.ws.forEach(function (w) { w.entries.forEach(function (e) { if (e.ex === id && e.slot && w.workout) seen[w.workout] = 1; }); }); return Object.keys(seen).sort(); }
  function exPoints(st, id, setSel, sessSel, sessions) {
    var ws = st.ws.slice().sort(function (u, v) { return u.date < v.date ? -1 : u.date > v.date ? 1 : 0; }), pts = [], lines = [], run = 0, maxN = 0;
    ws.forEach(function (w) {
      w.entries.forEach(function (e) {
        if (e.ex !== id) return; var sess = e.slot && w.workout ? w.workout : null;
        if (sessSel !== 'all' && sess !== sessSel) return;
        var sets = e.sets.map(function (s) { return { s: s, v: e1(s.w, s.r) }; }); maxN = Math.max(maxN, sets.length);
        var bw = bwOn(w.date), cls = sessSel === 'all' && sessions.length > 1 && sess ? 's' + sessions.indexOf(sess) : '';
        var mk = function (q) { return { d: w.date, v: q.v, s: q.s, w: w, bw: bw, sess: sess, cls: cls, pr: false }; };
        if (setSel === 'best') { var b = sets.filter(function (q) { return q.v != null; }).reduce(function (m, q) { return !m || q.v > m.v ? q : m; }, null); if (b) { var p = mk(b); p.pr = sessSel === 'all' && (!run || b.v > run + 1e-9); run = Math.max(run, b.v); pts.push(p); } }
        else if (setSel === 'all') { if (sets[0] && sets[0].v != null) pts.push(mk(sets[0])); sets.slice(1).forEach(function (q, k) { if (q.v == null) return; (lines[k] = lines[k] || []).push({ d: w.date, v: q.v, bw: bw, s: q.s }); }); }
        else { var q = sets[+setSel - 1]; if (q && q.v != null) pts.push(mk(q)); }
      });
    });
    return { pts: pts, lines: lines.filter(Boolean), maxN: maxN };
  }
  function exMaxSets(st, id) { var n = 0; st.ws.forEach(function (w) { w.entries.forEach(function (e) { if (e.ex === id) n = Math.max(n, e.sets.length); }); }); return n; }
  function exSetLabel(v) { return v === 'best' ? 'Best set' : v === 'all' ? 'All sets' : 'Set ' + v; }
  function bodyCard(st, id) {
    var pts = st.bseries[id], best = pts.reduce(function (a, p) { return p.v > a.v ? p : a; }), first = pts[0], ch = best.v - first.v, x = st.EX[id];
    var CHG = [], prevB; pts.forEach(function (p, i) { var bn = p.s.band || ''; if (i && bn !== prevB) CHG.push({ d: p.d, t: p.s.band ? p.s.band : 'No band' }); prevB = bn; });
    var setT = function (q) { return (q.band ? esc(q.band) + ' band' : q.w > 0 ? '+' + numFmt(q.w) + ' kg' : 'Bodyweight') + ' × ' + q.r; };
    return '<section class="card"><div class="mhead"><h2 class="section-title">Estimated strength</h2><span class="hint">' + plural(pts.length, 'session') + '</span></div>' +
      '<div class="gstat"><div class="gstat-line"><b class="num">≈' + f1(best.v) + '</b><span class="u">kg e1RM</span>' + (pts.length > 1 && ch > 0.05 ? '<span class="up num">↑ ' + f1(ch) + ' kg since ' + fmtShort(first.d) + '</span>' : '') + '</div>' +
      '<p class="hint">Best set ' + setT(best.s) + ' on ' + fmtDay(best.d, true) + (best.w.label ? ' (' + esc(best.w.label) + ')' : '') + ': about ' + f1(best.eff) + ' kg of you after the band’s help</p></div>' +
      strengthChart(pts, false, null, null, function (p) { return '<b>' + fmtDay(p.d, true) + (p.w && p.w.label ? ' · ' + esc(p.w.label) : '') + '</b><span>e1RM <b class="num">≈' + f1(p.v) + ' kg</b></span><span class="num">' + setT(p.s) + ' · ' + f1(p.bw) + ' kg you' + (p.s.band ? ' − ' + numFmt(Math.round(bandHelp(bandOf(p.s.band)))) + ' kg band' : '') + '</span>'; }, null, { chg: CHG }) +
      '<p class="hint gnote">Your trend weight that day, plus any added weight, minus the band’s estimated help (the middle of its range in Settings), as a one-rep max. Band help changes with how far it stretches, so treat this as a rough guide. Lines mark a change of band.</p></section>';
  }
  function strengthCard(st, fixed) {
    var id = fixed && st.series[fixed] ? fixed : fixed ? null : strengthEx(st); if (!id) return '';
    var x = st.EX[id], all = st.series[id], EV = exView(id), sessions = x.hold === 'body' ? [] : exSessions(st, id), multiS = sessions.length > 1, setSel = x.hold === 'body' ? 'best' : EV.set, sessSel = multiS && sessions.indexOf(EV.sess) >= 0 ? EV.sess : 'all', lines = [];
    if (x.hold !== 'body' && (setSel !== 'best' || multiS)) { var EP = exPoints(st, id, setSel, sessSel, sessions); all = EP.pts; lines = EP.lines; }
    var pick = x.hold === 'body' ? '' : '<div class="expick"><button type="button" class="pillsel" data-act="exSetPick" data-id="' + esc(id) + '">' + exSetLabel(setSel) + I.down + '</button>' + (multiS ? '<button type="button" class="pillsel" data-act="exSessPick" data-id="' + esc(id) + '">' + (sessSel === 'all' ? 'All sessions' : 'Session ' + esc(sessSel) + ' only') + I.down + '</button>' : '') + '</div>';
    var sessKey = multiS && sessSel === 'all' ? '<div class="legend sesskey">' + sessions.map(function (l, k) { return '<span><i class="k' + k + '"></i>Session ' + esc(l) + '</span>'; }).join('') + '</div>' : '';
    if (!all.length) return '<section class="card"><div class="mhead"><h2 class="section-title">' + (fixed ? 'Estimated max' : esc(x.name)) + '</h2></div>' + pick + '<p class="hint gnote">No ' + exSetLabel(setSel).toLowerCase() + ' to show' + (sessSel !== 'all' ? ' in Session ' + esc(sessSel) : '') + ' yet.</p></section>';
    var CH = planChanges(st, id).filter(function (c) { return c.lab && (sessSel === 'all' || c.wk === sessSel); }), CHG = CH.map(function (c) { return { d: c.d, t: (multiS && sessSel === 'all' && c.wk ? c.wk + ' · ' : '') + c.lab }; });
    var chgTip = function (d) { return CH.filter(function (c) { return c.d === d; }).map(function (c) { return '<span class="chgro">' + (multiS && sessSel === 'all' && c.wk ? 'Session ' + esc(c.wk) + ': ' : '') + c.ro + '</span>'; }).join(''); };
    var hasBw = all.filter(function (p) { return p.bw; }).length, canBw = x.hold === 'barbell' && hasBw, canSz = x.hold !== 'body' && hasBw >= 2;
    var bw = canBw && S.ui.strUnit === 'bw', sz = canSz && S.ui.strUnit === 'size';
    var pts = all;
    if (bw) { var run = 0; pts = all.filter(function (p) { return p.bw; }).map(function (p) { var v = p.v / p.bw, pr = v > run + 1e-9; if (pr) run = v; return { d: p.d, v: v, kg: p.v, s: p.s, w: p.w, bw: p.bw, pr: pr && setSel === 'best' && sessSel === 'all', cls: p.cls }; }); lines = lines.map(function (L) { return L.filter(function (q) { return q.bw; }).map(function (q) { return { d: q.d, v: q.v / q.bw }; }); }); }
    var best = pts.reduce(function (a, p) { return p.v > a.v ? p : a; }), first = pts[0], ch = best.v - first.v;
    var chip = function (v, lab, on) { return '<button type="button" class="' + (on ? 'on' : '') + '" aria-pressed="' + on + '" data-act="strUnit" data-v="' + v + '">' + lab + '</button>'; };
    var h = '<section class="card"><div class="mhead">' + (fixed ? '<h2 class="section-title">Estimated max</h2>' : '<button type="button" class="pick" data-act="pickEx" aria-label="Exercise: ' + esc(x.name) + '. Change"><span>' + esc(x.name) + '</span>' + I.down + '</button>') +
      (canBw || canSz ? '<div class="unitsw" role="group" aria-label="Show">' + chip('kg', 'kg', !bw && !sz) + (canBw ? chip('bw', '× body', bw) : '') + (canSz ? chip('size', 'P4P', sz) : '') + '</div>' : '<span class="hint">' + pts.length + (pts.length === 1 ? ' session' : ' sessions') + '</span>') + '</div>' + pick;
    var setsTip = function (d) { if (setSel !== 'all' || !lines.length) return ''; var parts = lines.map(function (L, k) { var q = L.filter(function (z) { return z.d === d; })[0]; return q ? 'Set ' + (k + 2) + ' ' + (bw ? x2(q.v) : sz ? pctTxt(q.v) : f1(q.v)) : null; }).filter(Boolean); return parts.length ? '<span class="num">' + parts.join(' · ') + '</span>' : ''; };
    if (setSel === 'all') all.forEach(function (p) { p.pr = false; });
    if (sz) {
      var bp = all.filter(function (p) { return p.bw; }), b0 = bp[0], a0 = adjAt(b0.v, b0.bw);
      var zp = bp.map(function (p) { var av = adjAt(p.v, p.bw); return { d: p.d, v: (av / a0 - 1) * 100, pl: (p.v / b0.v - 1) * 100, p4p: p4p(p.v, p.bw), kg: p.v, bw: p.bw, w: p.w, s: p.s, cls: p.cls }; });
      lines = lines.map(function (L) { return L.filter(function (q) { return q.bw; }).map(function (q) { return { d: q.d, v: (adjAt(q.v, q.bw) / a0 - 1) * 100 }; }); });
      var zl = zp[zp.length - 1];
      var base = a0 * 10; // P4P at your first session: the % axis and the P4P axis are the same line
      return h + '<div class="gstat"><div class="gpair"><div><b class="num">' + zl.p4p + '</b><span class="u">P4P</span></div><div><b class="num">' + pctTxt(zl.v) + '</b><span class="u">since ' + fmtShort(b0.d) + '</span></div></div>' +
        '<p class="hint">Plain <b class="num">' + pctTxt(zl.pl) + '</b> · your weight ' + f1(b0.bw) + ' → ' + f1(zl.bw) + ' kg</p></div>' +
        strengthChart(zp, false, null, function (v) { return pctTxt(v); }, function (p) { return '<b>' + fmtDay(p.d, true) + (p.w && p.w.label ? ' · ' + esc(p.w.label) : '') + '</b><span>P4P <b class="num">' + p.p4p + '</b> · ' + pctTxt(p.v) + '</span><span class="num">Plain ' + pctTxt(p.pl) + '</span>' + setsTip(p.d) + chgTip(p.d); },
          setSel === 'all' ? null : zp.map(function (p) { return { d: p.d, v: p.pl }; }), { lines: lines, ax: function (v) { return (v > 0 ? '+' : '') + numFmt(v) + '%'; }, neg: true, zero: 'Where you started', left: function (v) { return String(Math.round(base * (1 + v / 100))); }, chg: CHG }) +
        sessKey + '<div class="legend"><span><i class="a"></i>' + (setSel === 'all' ? 'Set 1' : 'P4P') + '</span>' + (setSel === 'all' ? '<span><i class="fnt"></i>Later sets</span>' : '<span><i class="dsh"></i>Plain</span>') + '<button type="button" class="linkbtn sizehow" data-act="sizeHow">How is this worked out?</button></div>' +
        '<p class="hint gnote">P4P on the left, change since your first session on the right: the same line in two units. While you gain weight, the solid line rises more slowly than the dashed one: that gap is size, not lost strength.</p></section>';
    }
    var big0 = bigOf(id, x), nowBw = bwNow(), stBands = bw && big0 && stdOn() && nowBw ? stdAt(big0, nowBw).map(function (t, k) { return [t / nowBw, LEVELS[k]]; }) : null;
    if (bw) h += '<div class="gstat"><div class="gstat-line"><b class="num">' + x2(best.v) + '</b><span class="u">bodyweight, e1RM</span>' + (pts.length > 1 && ch > 0.005 ? '<span class="up num">↑ ' + x2(ch) + ' since ' + fmtShort(first.d) + '</span>' : '') + '</div>' +
      '<p class="hint">' + f1(best.kg) + ' kg at a bodyweight of ' + f1(best.bw) + ' kg, ' + fmtDay(best.d, true) + (best.w.label ? ' (' + esc(best.w.label) + ')' : '') + '</p></div>' +
      strengthChart(pts, true, stBands, null, function (p) { return '<b>' + fmtDay(p.d, true) + (p.w && p.w.label ? ' · ' + esc(p.w.label) : '') + '</b><span><b class="num">' + x2(p.v) + '</b> bodyweight</span><span class="num">' + f1(p.kg) + ' kg at ' + f1(p.bw) + ' kg</span>' + chgTip(p.d); }, null, { chg: CHG }) + '<p class="hint gnote">Your e1RM divided by your trend weight on the day.' + (stBands ? ' Shaded bands are the coaching-benchmark levels, Beginner to Elite, as multiples of bodyweight. Rules of thumb, not a ranking against other lifters.' : ' While you’re gaining weight on purpose, this can stay flat even as the kilos go up.') + '</p></section>';
    else h += '<div class="gstat"><div class="gstat-line"><b class="num">' + f1(best.v) + '</b><span class="u">kg e1RM' + (x.hold === 'pair' ? ', each' : '') + '</span>' + (pts.length > 1 && ch > 0.05 ? '<span class="up num">↑ ' + f1(ch) + ' kg since ' + fmtShort(first.d) + '</span>' : '') + '</div>' +
      '<p class="hint">' + (setSel === 'best' ? 'Best set ' : 'Best of set ' + (setSel === 'all' ? '1' : setSel) + ': ') + numFmt(best.s.w) + ' kg × ' + best.s.r + ' on ' + fmtDay(best.d, true) + (best.w.label ? ' (' + esc(best.w.label) + ')' : '') + '</p>' +
      '</div>' +
      strengthChart(pts, false, null, null, function (p) { return '<b>' + fmtDay(p.d, true) + (p.w && p.w.label ? ' · ' + esc(p.w.label) : '') + '</b><span>e1RM <b class="num">' + f1(p.v) + ' kg' + (x.hold === 'pair' ? ' each' : '') + '</b></span>' + (p.s ? '<span class="num">' + numFmt(p.s.w) + ' kg × ' + p.s.r + '</span>' : '') + setsTip(p.d) + chgTip(p.d); }, null, { lines: lines, chg: CHG }) + sessKey + (setSel === 'all' ? '<div class="legend"><span><i class="a"></i>Set 1</span><span><i class="fnt"></i>Later sets</span></div>' : '') +
      '<p class="hint gnote">Estimated one-rep max: what ' + (setSel === 'best' ? 'your best set' : setSel === 'all' ? 'each set' : 'set ' + setSel) + ' says you could lift once.' + (setSel === 'best' && sessSel === 'all' ? ' Filled dots are personal records.' : '') + (sessSel !== 'all' ? ' Session ' + esc(sessSel) + ' only.' : '') + '</p></section>';
    return h;
  }
  // ----- Volume: tonnes lifted per session, week, cycle (one pass A→C), month or year -----
  var VOL_KINDS = [['cycle', 'Cycle'], ['week', 'Week'], ['session', 'Session'], ['month', 'Month'], ['year', 'Year']];
  function volKinds(st) { var ws = st.ws; return VOL_KINDS.filter(function (k) { return k[0] !== 'year' || (ws.length && dn(ws[ws.length - 1].date) - dn(ws[0].date) > 365); }); }
  function letterIx(l) { return l ? l.charCodeAt(0) : 0; }
  function volPeriods(st, kind) {
    var out = [], byKey = {}, today = dn(todayISO());
    var add = function (key, w) { var p = byKey[key]; if (!p) { p = byKey[key] = { key: key, ws: [], t: 0 }; out.push(p); } p.ws.push(w); p.t += sessKg(w, st.EX) / 1000; return p; };
    if (kind === 'cycle') {
      var cur = null, lastIx = 99;
      st.ws.forEach(function (w) {
        var ix = letterIx(w.workout);
        if (!cur || (w.workout && (w.plan !== cur.plan || ix <= lastIx))) { cur = add('c' + out.length, w); cur.plan = w.plan; } else { cur.ws.push(w); cur.t += sessKg(w, st.EX) / 1000; }
        if (w.workout) lastIx = ix;
      });
      out.forEach(function (p) {
        var ls = p.ws.filter(function (w) { return w.workout; }), f = ls[0] || p.ws[0], l = ls[ls.length - 1] || p.ws[p.ws.length - 1];
        p.label = (f.label || '•') + (l !== f ? '–' + (l.label || '') : '');
        var pl = S.training && S.training.plan && S.training.plan.id === p.plan ? S.training.plan.workouts.length : 0, seen = {}; ls.forEach(function (w) { seen[w.workout] = 1; });
        p.full = !pl || Object.keys(seen).length >= pl; p.ax = p.label;
      });
      var lp = out[out.length - 1]; if (lp && !lp.full) lp.cur = true;
    } else if (kind === 'session') {
      st.ws.forEach(function (w, i) { var p = add('s' + i, w); p.one = true; p.ax = w.label || fmtShort(w.date); p.label = (w.label ? w.label + ' · ' : '') + fmtShort(w.date); p.full = true; });
    } else if (kind === 'week') {
      st.ws.forEach(function (w) { var d = dn(w.date), mon = d - ((new Date(d * 864e5).getUTCDay() + 6) % 7); add(mon, w); });
      var mon0 = today - ((new Date(today * 864e5).getUTCDay() + 6) % 7), first = out.length ? out[0].key : mon0, filled = [];
      for (var k = first; k <= mon0; k += 7) filled.push(byKey[k] || { key: k, ws: [], t: 0 });
      out = filled; out.forEach(function (p) { var d = new Date(p.key * 864e5); p.ax = d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; p.label = 'Week of ' + p.ax; p.full = p.key !== mon0; p.cur = p.key === mon0; });
    } else {
      var len = kind === 'month' ? 7 : 4;
      st.ws.forEach(function (w) { add(w.date.slice(0, len), w); });
      var nowK = todayISO().slice(0, len);
      out.forEach(function (p) { p.ax = kind === 'month' ? MONTHS[+p.key.slice(5) - 1] : p.key; p.label = kind === 'month' ? MONTHS_LONG[+p.key.slice(5) - 1] + ' ' + p.key.slice(0, 4) : p.key; p.cur = p.key === nowK; p.full = !p.cur; });
    }
    return out;
  }
  function volBars(list, val, avg, selKey, act, cls, fmt) {
    fmt = fmt || f1; // tapping a bar selects it
    var W = 326, H = 196, PT = 24, PB = 44, n = list.length, slot = W / Math.max(n, 1), bw = Math.min(34, slot * 0.62);
    var mx = Math.max.apply(null, list.map(val).concat([avg || 0])) || 1, y0 = H - PB, sc = function (v) { return (H - PT - PB) * v / mx; };
    var s = '<svg class="gchart vchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Tonnes lifted per period">';
    if (avg) { var ya = y0 - sc(avg); s += '<line x1="0" x2="' + W + '" y1="' + ya.toFixed(1) + '" y2="' + ya.toFixed(1) + '" class="avg"/>'; }
    list.forEach(function (p, i) {
      var v = val(p), h = Math.max(v ? 3 : 0, sc(v)), x = i * slot + (slot - bw) / 2, y = y0 - h, cx = x + bw / 2, on = p.key === selKey;
      s += '<g class="vbar' + (on ? ' sel' : '') + '" data-act="' + act + '" data-v="' + esc(String(p.key)) + '"><rect x="' + (i * slot).toFixed(1) + '" y="0" width="' + slot.toFixed(1) + '" height="' + H + '" class="hit"/>';
      if (v) s += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="5" class="bar' + (p.cur ? ' now' : '') + (cls ? ' ' + cls(p) : '') + '"/>' + (n <= 9 || on ? '<text x="' + cx.toFixed(1) + '" y="' + (y - 7).toFixed(1) + '" text-anchor="middle" class="val">' + fmt(v) + '</text>' : '');
      else s += '<line x1="' + x.toFixed(1) + '" x2="' + (x + bw).toFixed(1) + '" y1="' + y0 + '" y2="' + y0 + '" class="grid"/>';
      s += '<text x="' + cx.toFixed(1) + '" y="' + (y0 + 17) + '" text-anchor="middle" class="ax' + (on ? ' on' : '') + '">' + esc(p.ax) + '</text>';
      if (p.ws && !p.one) s += '<text x="' + cx.toFixed(1) + '" y="' + (y0 + 33) + '" text-anchor="middle" class="ax sm">' + (p.cur ? 'so far' : p.part ? 'part' + (n <= 4 && p.ws.length ? ', ' + plural(p.ws.length, 'session') : '') : p.ws.length ? p.ws.length + (n <= 6 ? (p.ws.length === 1 ? ' session' : ' sessions') : '') : '') + '</text>';
      s += '</g>';
    });
    return s + '</svg>';
  }
  var VOL_SHOW = { cycle: 8, week: 10, session: 12, month: 12, year: 10 };
  function volCard(st) {
    if (!st.ws.length) return '';
    var kinds = volKinds(st), kind = kinds.some(function (k) { return k[0] === S.ui.volKind; }) ? S.ui.volKind : 'cycle', per = !!S.ui.volPer;
    var win = liftWin(), from = lwFrom(st, win), fromN = dn(from), all = volPeriods(st, kind), val = function (p) { return per ? (p.ws.length ? p.t / p.ws.length : 0) : p.t; };
    var inWin = all.filter(function (p) { return kind === 'week' ? p.key + 6 >= fromN : kind === 'month' ? p.key >= from.slice(0, 7) : kind === 'year' ? p.key >= from.slice(0, 4) : p.ws.some(function (w) { return w.date >= from; }); });
    if (win !== 'all') inWin = inWin.map(function (p) { // 2.78: a bar counts only the sessions inside the period, so the bars add up to the total above
      var kept = p.ws.filter(function (w) { return w.date >= from; }), cut = kept.length < p.ws.length || (kind === 'week' && p.key < fromN) || (kind === 'month' && p.key < from.slice(0, 7)) || (kind === 'year' && p.key < from.slice(0, 4));
      if (!cut) return p;
      var q = Object.assign({}, p, { ws: kept, t: kept.reduce(function (s, w) { return s + sessKg(w, st.EX) / 1000; }, 0), part: true });
      if (kind === 'cycle' && kept.length) { var f = kept[0], l = kept[kept.length - 1]; q.label = q.ax = (f.label || '•') + (l !== f ? '–' + (l.label || '') : ''); }
      return q;
    });
    var cap = win === 'all' ? 24 : 16, list = inWin.slice(-cap); if (!list.length) list = all.slice(-1);
    var winWs = st.ws.filter(function (w) { return w.date >= from; }), winT = winWs.reduce(function (s, w) { return s + sessKg(w, st.EX) / 1000; }, 0);
    var done = list.filter(function (p, i) { return p.full && p.ws.length && !p.cur && !p.part && !(p === all[0] && kind !== 'cycle' && kind !== 'session' && all.length > 2); }).slice(-6), avg = done.length > 1 ? done.reduce(function (s, p) { return s + val(p); }, 0) / done.length : 0;
    var last = list[list.length - 1], sel = list.filter(function (p) { return String(p.key) === String(S.ui.volSel); })[0] || last;
    var nm = { cycle: 'cycle', week: 'week', session: 'session', month: 'month', year: 'year' }[kind];
    var head = sel.part ? sel.label + ' · only the part in this period' : sel === last && last.cur ? 'This ' + nm + ' so far' : sel === last && kind === 'cycle' ? 'Last cycle' : sel.label;
    var h = '<section class="card vol"><div class="mhead"><h2 class="section-title">Volume</h2><span class="hint">tonnes lifted</span></div>' +
      '<p class="hint num vwin">' + lwName(win) + ': <b>' + f1(winT) + ' t</b> over ' + plural(winWs.length, 'session') + (inWin.length > list.length ? ' · latest ' + list.length + ' of ' + inWin.length + ' bars' : '') + '</p>' +
      '<div class="seg vseg" role="tablist">' + kinds.map(function (k) { return '<button type="button" aria-pressed="' + (k[0] === kind) + '" data-act="volKind" data-v="' + k[0] + '">' + k[1] + '</button>'; }).join('') + '</div>' +
      '<div class="vhead"><span class="hint">' + esc(head) + (kind === 'cycle' && sel === last && !sel.part ? ' · ' + esc(sel.label) : '') + '</span><b class="num">' + f1(val(sel)) + ' t' + (per ? '<span class="u"> a session</span>' : '') + '</b>' +
      (avg ? '<span class="hint num">Your average ' + f1(avg) + ' t' + (kind === 'session' ? '' : per ? ' a session' : ' a ' + nm) + (sel.full && sel.ws.length ? ' · <b class="' + (val(sel) >= avg ? 'up' : 'dn') + '">' + (val(sel) >= avg ? '+' : '−') + f1(Math.abs(val(sel) - avg)) + ' t</b>' : '') + '</span>' : '') + '</div>' +
      volBars(list, val, avg, sel.key, 'volSel') +
      (kind !== 'session' ? '<div class="vtog"><span class="hint">Show</span><div class="seg"><button type="button" aria-pressed="' + !per + '" data-act="volPer" data-v="0">Total</button><button type="button" aria-pressed="' + per + '" data-act="volPer" data-v="1">Per session</button></div></div>' : '');
    if (sel.ws.length) h += '<div class="vsess"><p class="lbl">' + esc(sel.label) + ' · ' + plural(sel.ws.length, 'session') + '</p>' + sel.ws.slice().reverse().map(function (w) {
      return '<button type="button" class="sess" data-act="openSess" data-id="' + esc(w.id) + '"><span class="badge">' + esc(w.label || w.workout || '•') + '</span><span class="mid"><b>' + fmtDay(w.date, true) + '</b><span>' + esc(wTitle(w)) + '</span></span><span class="num rt">' + f1(sessKg(w, st.EX) / 1000) + ' t' + I.fwd + '</span></button>';
    }).join('') + '</div>';
    if (kind === 'cycle') h += '<p class="hint gnote">A cycle is one pass through your plan, A to ' + esc((S.training && S.training.plan && S.training.plan.workouts.length ? S.training.plan.workouts[S.training.plan.workouts.length - 1].id : 'C')) + '. Gaps like holidays don’t split it. Bodyweight moves count no weight.</p>';
    return h + '</section>';
  }
  // One exercise: tonnes per session, coloured by which session it was in when it's in more than one
  function kgN(v) { return Math.round(v).toLocaleString('en-GB'); }
  function exVolCard(st, id) {
    var x = st.EX[id]; if (!x || x.hold === 'body' && !S.gymBody) return '';
    var rows = [];
    var vSess = exSessions(st, id).length > 1 ? exView(id).sess : 'all';
    st.ws.forEach(function (w) { var bw = bodyFor(w.date), t = 0, hit = false; w.entries.forEach(function (e) { if (e.ex === id && (vSess === 'all' || (e.slot && w.workout === vSess))) { hit = true; t += entryKg(e, st.EX, bw); } }); if (hit) rows.push({ key: w.id, w: w, t: t, ax: w.label || fmtShort(w.date), ws: null, letter: w.workout }); });
    if (rows.length < 2) return '';
    var list = rows.slice(-12), letters = {}; rows.forEach(function (r) { if (r.letter) letters[r.letter] = 1; }); var ls = Object.keys(letters).sort(), multi = ls.length > 1;
    var prev = rows.slice(-7, -1), avg = prev.reduce(function (s, r) { return s + r.t; }, 0) / Math.max(1, prev.length);
    var sel = list.filter(function (r) { return String(r.key) === String(S.ui.exVolSel); })[0] || list[list.length - 1];
    return '<section class="card vol"><div class="mhead"><h2 class="section-title">Volume</h2><span class="hint">kg per session</span></div>' +
      '<div class="vhead"><span class="hint">' + esc((sel.w.label ? sel.w.label + ' · ' : '') + fmtShort(sel.w.date)) + '</span><b class="num">' + kgN(sel.t) + ' kg</b><span class="hint num">Your average ' + kgN(avg) + ' kg' + (rows.length > 2 ? ' · <b class="' + (sel.t >= avg ? 'up' : 'dn') + '">' + (sel.t >= avg ? '+' : '−') + kgN(Math.abs(sel.t - avg)) + ' kg</b>' : '') + '</span></div>' +
      volBars(list, function (r) { return r.t; }, avg, sel.key, 'exVolSel', function (r) { return multi && r.letter && r.letter !== ls[0] ? 'alt' : ''; }, kgN) +
      (multi ? '<p class="hint vleg"><i class="sw"></i>Session ' + esc(ls[0]) + ' <i class="sw alt"></i>Session ' + esc(ls.slice(1).join(', ')) + '</p>' : '') + '</section>';
  }
  function volLine(st) {
    var all = volPeriods(st, 'cycle'), p = all[all.length - 1]; if (!p) return '';
    return '<button type="button" class="card volline" data-act="gymTab" data-v="lifts"><span class="ic">' + I.stack + '</span><span class="t"><b>' + (p.cur ? 'This cycle so far' : 'Last cycle') + ' · ' + f1(p.t) + ' t</b><span class="hint">' + esc(p.label) + ' · ' + plural(p.ws.length, 'session') + ' · see volume</span></span>' + I.fwd + '</button>';
  }
  function weekCard(st) {
    var ks = Object.keys(st.weeks).map(Number).sort(function (a, b) { return a - b; });
    var today = dn(todayISO()), thisMon = today - ((new Date(today * 864e5).getUTCDay() + 6) % 7);
    var last = Math.max(ks[ks.length - 1], thisMon), list = [];
    for (var k = last; k > last - 8 * 7 && k >= ks[0]; k -= 7) list.unshift(k);
    var W = 326, H = 172, PT = 22, PB = 40, n = list.length, slot = W / n, bw = Math.min(40, slot * 0.62);
    var mx = Math.max.apply(null, list.map(function (k) { return st.weeks[k] ? st.weeks[k].t : 0; })) || 1;
    var s = '<svg class="gchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Tonnes lifted each week">';
    list.forEach(function (k, i) {
      var wk = st.weeks[k] || { t: 0, n: 0 }, h = Math.max(wk.t ? 3 : 0, (H - PT - PB) * wk.t / mx), x = i * slot + (slot - bw) / 2, y = H - PB - h, cx = x + bw / 2;
      var d = new Date(k * 864e5);
      if (wk.t) s += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="6" class="' + (k === thisMon ? 'bar now' : 'bar') + '"/><text x="' + cx.toFixed(1) + '" y="' + (y - 8).toFixed(1) + '" text-anchor="middle" class="val">' + f1(wk.t) + '</text>';
      else s += '<line x1="' + x.toFixed(1) + '" x2="' + (x + bw).toFixed(1) + '" y1="' + (H - PB) + '" y2="' + (H - PB) + '" class="grid"/>';
      s += '<text x="' + cx.toFixed(1) + '" y="' + (H - PB + 18) + '" text-anchor="middle" class="ax">' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + '</text>';
      if (n <= 6 && wk.n) s += '<text x="' + cx.toFixed(1) + '" y="' + (H - PB + 34) + '" text-anchor="middle" class="ax sm">' + wk.n + (wk.n === 1 ? ' session' : ' sessions') + '</text>';
    });
    s += '</svg>';
    var tw = st.weeks[thisMon];
    return '<section class="card"><div class="mhead"><h2 class="section-title">Lifted each week</h2><span class="hint">tonnes</span></div>' + s +
      '<p class="hint gnote">This week so far: ' + (tw ? tw.n + (tw.n === 1 ? ' session' : ' sessions') + ', ' + f1(tw.t) + ' t' : 'nothing yet') + '.</p></section>';
  }
  function recCard(st) {
    var o = exOrder(st), ids = o.plan.length ? o.plan : o.rest.slice(0, 6), more = o.plan.length ? o.rest : o.rest.slice(6);
    var lastD = st.last && st.last.date;
    function row(id) {
      var r = st.rec[id], x = st.EX[id], val, sub;
      if (r.v != null) { val = f1(r.v) + (x.hold === 'pair' ? '<span class="each"> each</span>' : bigOf(id, x) && r.bw ? '<span class="each"> · ' + x2(r.v / r.bw) + '</span>' : ''); sub = numFmt(r.s.w) + ' kg × ' + r.s.r; }
      else if (x.hold === 'body') { val = r.s.r + ' reps'; sub = (r.s.w > 0 ? '+' + numFmt(r.s.w) + ' kg · ' : r.s.band ? esc(r.s.band) + ' band · ' : '') + 'best set'; }
      else { val = numFmt(r.s.w) + ' kg × ' + r.s.r; sub = 'best set'; }
      return '<div class="rec"><b>' + esc(x.name) + '</b><span class="r num">' + val + '</span><span class="hint num">' + sub + '</span><span class="hint num rd">' + fmtShort(r.w.date) + (r.w.date === lastD && st.ws.length > 1 && r.w.date !== st.ws[0].date ? '<span class="prtag">New</span>' : '') + '</span></div>';
    }
    var h = '<section class="card"><div class="mhead"><h2 class="section-title">Personal records</h2><span class="hint">e1RM, kg</span></div><div class="recs">' + ids.map(row).join('');
    if (more.length) h += S.ui.recAll ? more.map(row).join('') : '';
    h += '</div>';
    if (more.length) h += '<button type="button" class="linkbtn" data-act="recAll">' + (S.ui.recAll ? 'Show fewer' : 'Show ' + more.length + ' older ' + (more.length === 1 ? 'exercise' : 'exercises')) + '</button>';
    return h + '</section>';
  }
  // How a milestone was first reached: "16 Nov · B1 · Romanian deadlift 50 kg × 12"
  function whatLine(n) { return MS_WHAT[n] ? '<span class="what">' + esc(MS_WHAT[n]) + '</span>' : ''; } // franchise first: what this thing is
  function unlockLine(m, st) {
    var b = st.unlockBy[m[0]], d = fmtShort(st.unlock[m[0]]);
    if (!b || !b.w) return 'Unlocked ' + d;
    var lab = b.w.label ? esc(b.w.label) : '';
    if (m[1] === 'Rep' || m[1] === 'Set') {
      var x = st.EX[b.ex]; if (!x) return d + (lab ? ' · ' + lab : '');
      var wt = x.hold === 'body' ? kgTxt(b.kg) + ' with your bodyweight' : wtTxt(x, b.s.w);
      return d + (lab ? ' · ' + lab : '') + ' · ' + esc(x.name) + ' ' + wt + (m[1] === 'Set' ? ' × ' + b.s.r : '');
    }
    if (m[1] === 'Session') return d + ' · Session ' + lab + ' · ' + fmtMass(sessKg(b.w, st.EX) / 1000);
    return d + (lab ? ' · during ' + lab : '');
  }
  // One exercise on the shared ladders: its best in each list, and the session where it first passed each milestone
  function exLadder(st, ex) {
    var x = st.EX[ex], best = { Rep: 0, Set: 0, Session: 0, All: 0 }, passed = {}, first = null;
    if (!x) return null;
    st.ws.forEach(function (w) {
      if (w.partial) return;
      var es = w.entries.filter(function (e) { return e.ex === ex && e.sets.length; }); if (!es.length) return;
      if (!first) first = w;
      var bw = bodyFor(w.date), bwL = bwOn(w.date), r = 0, k = 0, t = 0;
      es.forEach(function (e) { e.sets.forEach(function (q) { var sk = setKg(x, q, bw); r = Math.max(r, liftKg(x, q, bwL) || 0); k = Math.max(k, sk); t += sk; }); });
      var now = { Rep: r / 1000, Set: k / 1000, Session: t / 1000, All: best.All + t / 1000 };
      Object.keys(now).forEach(function (key) {
        MILESTONES.forEach(function (m) { if (MS_TIERS[key].indexOf(m[1]) >= 0 && !passed[m[0]] && now[key] >= m[2] - 1e-9) passed[m[0]] = { w: w, v: now[key], key: key }; });
        best[key] = Math.max(best[key], now[key]);
      });
    });
    return { best: best, passed: passed, first: first };
  }
  // Milestones a lift passed in this session that you'd already unlocked with another lift (shown on the Done screen)
  function sessionNewOnLifts(w, st) {
    var out = [];
    w.entries.forEach(function (e) {
      var LS = st.lift[e.ex]; if (!LS || out.some(function (q) { return q.ex === e.ex; })) return;
      var items = LIFT_MS.filter(function (m) { var g = LS.got[m[0]], b = st.unlockBy[m[0]]; return g && g.w.id === w.id && b && b.w.id !== w.id; }).reverse();
      if (items.length) out.push({ ex: e.ex, g: LS.got[items[0][0]], items: items });
    });
    return out;
  }
  function sessionPassed(w, st, unl) {
    var out = [];
    w.entries.forEach(function (e) {
      var LS = st.lift[e.ex]; if (!LS || out.some(function (q) { return q.ex === e.ex; })) return;
      var top = null; LIFT_MS.forEach(function (m) { var g = LS.got[m[0]], b = st.unlockBy[m[0]]; if (g && g.w.id === w.id && b && b.w.id !== w.id) top = { ex: e.ex, m: m, key: 'Rep', g: g }; });
      if (top) out.push(top);
    });
    return out;
  }
  function sessionPassedOld(w, st, unl) {
    var out = [], seen = {}, newNames = {}; unl.forEach(function (u) { newNames[u.title] = 1; });
    w.entries.forEach(function (e) {
      if (seen[e.ex] || !st.EX[e.ex]) return; seen[e.ex] = 1;
      var L = exLadder(st, e.ex); if (!L || !L.first || L.first.id === w.id) return; // a first session passes everything at once
      var top = {};
      MILESTONES.forEach(function (m) { var p = L.passed[m[0]]; if (p && p.w.id === w.id && !newNames[m[0]] && st.unlock[m[0]]) top[p.key] = { m: m, p: p }; });
      ['Rep', 'Set', 'Session', 'All'].forEach(function (k) { if (top[k]) out.push({ ex: e.ex, m: top[k].m, key: k }); });
    });
    return out;
  }
  function exMilestones(st, exf, L, tab, ck, lk) {
    var x = st.EX[exf], n = exLow(x.name), val = L.best[tab];
    if (tab === 'Rep' && x.hold === 'body') return '<section class="card"><h2 class="section-title">Lifts · ' + esc(x.name) + '</h2><p class="hint">Lift achievements count weights you hold, so bodyweight moves don’t climb this ladder. ' + esc(x.name) + ' counts towards your Total' + (S.gymBody ? '.' : ' when “Count bodyweight exercises” is on in Settings.') + '</p></section>';
    ck = tab === 'Rep' ? I.barbell : I.stack;
    var T = { Rep: ['One rep', 'Each thing here unlocks for ' + n + ' with one real rep at its weight' + (x.hold === 'pair' ? (x.lifts === 'both' ? ', counting both dumbbells because your legs or body lift both' : ', counting one dumbbell because each arm lifts its own') : '') + '.'], Set: ['One set', 'Your biggest single set of ' + n + ' (weight × reps).'], Session: ['One session', 'The most you’ve lifted on ' + n + ' in one session.'], All: ['All time', 'Everything you’ve lifted on ' + n + '.'] }[tab];
    var ms = MILESTONES.filter(function (m) { return MS_TIERS[tab].indexOf(m[1]) >= 0; }), got = ms.filter(function (m) { return L.passed[m[0]]; }).length;
    var h = '<section class="card"><div class="mhead"><h2 class="section-title">' + T[0] + ' · ' + esc(x.name) + '</h2><span class="hint num">' + got + ' of ' + ms.length + '</span></div><p class="hint">' + T[1] + ' Yours: <span class="nw">' + fmtMass(val) + '.</span></p><div class="mlist">';
    var shown = 0, prev = null, done = [], nextH = '', moreH = '';
    ms.forEach(function (m) {
      var p = L.passed[m[0]];
      var tg = tab === 'Rep' ? 'button type="button" data-act="openAch" data-v="' + esc(m[0]) + '" data-ex="' + esc(exf) + '"' : 'div', te = tab === 'Rep' ? 'button' : 'div';
      if (p) { prev = m; done.push({ d: p.w.date, kg: m[2], h: '<' + tg + ' class="mrow' + (tab === 'Rep' ? ' tap' : '') + '"><span class="mtick">' + ck + '</span><span class="mtx"><b>' + esc(m[0]) + '</b>' + whatLine(m[0]) + '<span>' + fmtShort(p.w.date) + (p.w.label ? ' · ' + esc(p.w.label) : '') + '</span></span><span class="mw num">' + fmtMass(m[2]) + '</span>' + (tab === 'Rep' ? '<span class="rt">' + I.fwd + '</span>' : '') + '</' + te + '>' }); return; }
      if (shown++) return;
      var pc = Math.max(0, Math.min(1, val / m[2])), known = st.unlock[m[0]];
      nextH = '<' + tg + ' class="mrow off mystery' + (tab === 'Rep' ? ' tap' : '') + '"><span class="mtick">' + lk + '</span><span class="mtx"><b' + (known ? ' class="known"' : '') + '>' + (known ? esc(m[0]) : '???') + '</b>' + (known ? whatLine(m[0]) + '<span>Already unlocked with another lift</span>' : '<span>' + esc(msClue(m).charAt(0).toUpperCase() + msClue(m).slice(1)) + '</span>') +
        (tab === 'Rep' ? '<span>' + liftGap(st, exf, m[2] * 1000) + '</span>' : '<span class="mbar" role="img" aria-label="' + Math.round(pc * 100) + '% of the way"><i style="width:' + (pc * 100).toFixed(1) + '%"></i></span><span><b class="num">' + Math.round(pc * 100) + '%</b> · ' + fmtOf(val, m[2]) + ' · <span class="nw">' + fmtMass(m[2] - val) + ' to go</span></span>') + '</span><span class="mw num">' + fmtMass(m[2]) + '</span>' + (tab === 'Rep' ? '<span class="rt">' + I.fwd + '</span>' : '') + '</' + te + '>';
    });
    var left = ms.length - got - 1; if (left > 0) moreH = '<p class="hint mmore">…and ' + left + ' more after that, each heavier</p>';
    return h + msOrder(nextH, moreH, done) + '</div></section>';
  }
  function exPickBtn(st, exf) {
    return '<button type="button" class="pick small' + (exf ? ' on' : '') + '" data-act="bestEx" aria-label="Exercise: ' + (exf ? esc(st.EX[exf].name) : 'all exercises') + '. Change"><span>' + (exf ? esc(st.EX[exf].name) : 'All exercises') + '</span>' + I.down + '</button>';
  }

  // Lift milestones across all your exercises: each object with the lifts that have done it, then the next one
  function fmtOf(a, b) { var A = fmtMass(a), B = fmtMass(b); return (/ t$/.test(A) && / t$/.test(B) ? A.slice(0, -2) : A) + ' of ' + B; } // "58.8 of 60.0 t"
  function exStep(ex) { // the weight step your plans use for this exercise
    var st = 0; allPlans().forEach(function (p) { p.workouts.forEach(function (pw) { pw.slots.forEach(function (sl) { if (sl.ex === ex && sl.step > 0) st = st || sl.step; }); }); });
    return st;
  }
  function liftGap(st, ex, toKg) { // "Best 60 kg · 10 kg to go · 4 weight jumps"
    var LS = st.lift[ex], x = st.EX[ex], best = LS ? LS.best : 0, gap = Math.max(0, toKg - best), step = exStep(ex) * pairN(x), j = step ? Math.ceil(gap / step - 1e-9) : 0;
    return 'Best ' + kgTxt(best) + ' · <b class="num">' + kgTxt(gap) + ' to go</b>' + (j ? ' · ' + j + ' weight jump' + (j === 1 ? '' : 's') : '');
  }
  function liftNext(st, ex) {
    var LS = st.lift[ex]; if (!LS) return null;
    var m = LIFT_MS.filter(function (q) { return !LS.got[q[0]]; })[0]; if (!m) return null;
    var to = m[2] * 1000;
    return { ex: ex, m: m, left: (to - LS.best) / 1000, pc: Math.max(0, Math.min(1, LS.best / to)), best: LS.best };
  }
  // Achievement lists: the next locked one first, then everything unlocked, newest first (same day: heaviest first)
  function newestFirst(done) { return done.sort(function (x, y) { return x.d < y.d ? 1 : x.d > y.d ? -1 : y.kg - x.kg; }).map(function (r) { return r.h; }).join(''); }
  function msOrder(next, more, done) { return next + more + (done.length ? '<p class="lbl mnewest">Unlocked · newest first</p>' + newestFirst(done) : ''); }
  // First on / Latest on / Lifts so far, one per line: label quiet, exercise and count stand out
  function achLines(st, who, ms) {
    var line = function (k, id) { return '<span class="achl"><span class="ak">' + k + ':</span> <b>' + esc(st.EX[id].name.charAt(0).toUpperCase() + exLow(st.EX[id].name).slice(1)) + '</b> <span class="ad">(' + fmtShort(st.lift[id].got[ms].w.date) + ')</span></span>'; };
    return line('First on', who[0]) + (who.length > 1 ? line('Latest on', who[who.length - 1]) + '<span class="achl"><span class="ak">Lifts so far:</span> <b class="num">' + who.length + '</b></span>' : '');
  }
  function liftMilestones(st, ck, lk) {
    var exs = Object.keys(st.lift).filter(function (id) { return st.EX[id]; });
    var got = LIFT_MS.filter(function (m) { return st.unlock[m[0]]; });
    var h = '<section class="card"><div class="mhead"><h2 class="section-title">Lifts</h2><span class="hint num">' + got.length + ' of ' + LIFT_MS.length + '</span></div>' +
      '<p class="hint">One real rep at its weight unlocks it, on each exercise. <button type="button" class="linkbtn inline" data-act="liftHow">How these work</button></p><div class="mlist">';
    var done = [], nextH = '', moreH = '';
    got.forEach(function (m) {
      var who = exs.filter(function (id) { return st.lift[id].got[m[0]]; }).sort(function (a, b) { var A = st.lift[a].got[m[0]].w, B = st.lift[b].got[m[0]].w; return A.date < B.date ? -1 : A.date > B.date ? 1 : 0; });
      done.push({ d: st.unlock[m[0]], kg: m[2], h: '<button type="button" class="mrow tap" data-act="openAch" data-v="' + esc(m[0]) + '"><span class="mtick">' + I.barbell + '</span><span class="mtx"><b>' + esc(m[0]) + '</b>' + whatLine(m[0]) +
        achLines(st, who, m[0]) + '</span><span class="mw num">' + fmtMass(m[2]) + '</span><span class="chev">' + I.fwd + '</span></button>' });
    });
    // the next one nobody has lifted yet, with the lift closest to it
    var nx = LIFT_MS.filter(function (m) { return !st.unlock[m[0]]; })[0];
    if (nx) {
      var close = null; exs.forEach(function (id) { var LS = st.lift[id]; if (!close || LS.best > close.best) close = { id: id, best: LS.best }; });
      nextH = '<button type="button" class="mrow off mystery tap" data-act="openAch" data-v="' + esc(nx[0]) + '"><span class="mtick">' + lk + '</span><span class="mtx"><b>???</b><span>' + esc(msClue(nx).charAt(0).toUpperCase() + msClue(nx).slice(1)) + '</span>' +
        '<span>' + (close ? 'Closest: ' + esc(exLow(st.EX[close.id].name)) + ' · ' + liftGap(st, close.id, nx[2] * 1000) : 'Log a set to start') + '</span></span><span class="mw num">' + fmtMass(nx[2]) + '</span><span class="chev">' + I.fwd + '</span></button>';
      var left = LIFT_MS.length - got.length - 1; if (left > 0) moreH = '<p class="hint mmore">…and ' + left + ' more after that, each heavier</p>';
    }
    h += msOrder(nextH, moreH, done) + '</div></section>';
    // each exercise's own ladder, in brief
    var rows = exs.map(function (id) { return { id: id, n: Object.keys(st.lift[id].got).length, nx: liftNext(st, id), best: st.lift[id].best }; }).filter(function (r) { return r.n || r.nx; }).sort(function (a, b) { return b.best - a.best; });
    var more = S.ui.liftAll ? 0 : Math.max(0, rows.length - 6); if (more) rows = rows.slice(0, 6);
    if (rows.length) h += '<section class="card"><div class="mhead"><h2 class="section-title">By exercise</h2><span class="hint">heaviest rep</span></div><div class="lifted">' + rows.map(function (r) {
      var nm = r.nx && st.unlock[r.nx.m[0]] ? esc(r.nx.m[0]) : r.nx ? '???' : '';
      return '<button type="button" class="lrow2" data-act="bestExPick" data-v="' + esc(r.id) + '"><span class="ln"><b>' + esc(st.EX[r.id].name) + '</b><span class="hint">' + r.n + ' unlocked' + (r.nx ? ' · next ' + nm + ' at ' + fmtMass(r.nx.m[2]) : '') + '</span><span class="hint">' + (r.nx ? liftGap(st, r.id, r.nx.m[2] * 1000) : 'Best ' + kgTxt(r.best) + ' · everything unlocked') + '</span></span>' + I.fwd + '</button>';
    }).join('') + '</div>' + (more || S.ui.liftAll ? '<button type="button" class="linkbtn" data-act="liftAll">' + (more ? 'Show ' + more + ' more' : 'Show fewer') + '</button>' : '') + '<p class="hint">Tap an exercise to see its whole ladder.</p></section>';
    return h;
  }
  function achSummary(st) {
    var mc = msCounts(st), sc = scope(st), exf = sc.exf, x = exf && st.EX[exf], newest = function (L) { return L.reduce(function (b, q) { return !b || q.d > b.d || (q.d === b.d && q.kg > b.kg) ? q : b; }, null); };
    var inR = function (d) { return sc.win !== 'all' && d >= sc.R[0] && d <= sc.R[1]; }, fresh = 0;
    var row = function (tab, ic, name, count, last, next, bar) {
      return '<button type="button" class="ach-row" data-act="openMsTab" data-v="' + tab + '"><span class="ach-ic">' + ic + '</span><span class="ach-t"><span class="ach-top"><b>' + name + '</b><span class="hint num">' + count + '</span></span>' +
        (last ? '<span class="ach-l"><span class="k">Latest</span><span class="v">' + last + '</span></span>' : '') + (next ? (/^<note>/.test(next) ? '<span class="hint ach-note">' + next.slice(6) + '</span>' : '<span class="ach-l"><span class="k">Next</span><span class="v">' + next + '</span></span>') : '') + (bar != null ? '<span class="mbar"><i style="width:' + (bar * 100).toFixed(1) + '%"></i></span>' : '') + '</span>' + I.fwd + '</button>';
    };
    // Lifts: one real rep at the object's weight
    var lifts = MILESTONES.filter(function (m) { return m[1] === 'Rep'; }), lr;
    if (x && x.hold === 'body') lr = row('Rep', I.barbell, 'Lifts', '', '', '<note>Bodyweight moves don’t count here');
    else {
      var got = [];
      if (exf) { var G = (st.lift[exf] || { got: {} }).got; Object.keys(G).forEach(function (n) { got.push({ n: n, d: G[n].w.date, kg: G[n].kg, ex: exf }); }); }
      else Object.keys(st.unlockBy).forEach(function (n) { var u = st.unlockBy[n]; if (lifts.some(function (m) { return m[0] === n; })) got.push({ n: n, d: u.w.date, kg: u.kg, ex: u.ex }); });
      got.forEach(function (q) { if (inR(q.d)) fresh++; });
      var L = newest(got), nm = lifts.filter(function (m) { return !got.some(function (q) { return q.n === m[0]; }); })[0], close = null;
      if (nm) (exf ? [exf] : Object.keys(st.lift)).forEach(function (id) { var b = st.lift[id] && st.lift[id].best; if (b && (!close || b > st.lift[close].best)) close = id; });
      lr = row('Rep', I.barbell, 'Lifts', got.length + ' of ' + lifts.length,
        L ? '<b>' + esc(L.n) + '</b> · ' + (exf ? '' : esc(exLow(st.EX[L.ex].name)) + ' ') + numFmt(L.kg) + ' kg, ' + fmtShort(L.d) : '',
        nm ? '<b class="mys">???</b> at ' + fmtMass(nm[2]) + (close ? ' · <b class="num">' + kgTxt(Math.max(0, nm[2] * 1000 - st.lift[close].best)) + ' to go</b>' + (exf ? '' : ' on ' + esc(exLow(st.EX[close].name))) : '') : 'All unlocked');
    }
    // Total: everything lifted, added up
    var tots = MILESTONES.filter(function (m) { return MS_TIERS.All.indexOf(m[1]) >= 0; }), TL = exf ? exLadder(st, exf) : null, total = exf ? TL.best.All : st.total, tg = [];
    tots.forEach(function (m) { var d = exf ? TL.passed[m[0]] && TL.passed[m[0]].w.date : st.unlock[m[0]]; if (d) tg.push({ n: m[0], d: d, kg: m[2] }); });
    tg.forEach(function (q) { if (inR(q.d)) fresh++; });
    var T = newest(tg), tn = msTrack(MS_TIERS.All, total).next;
    var tr = row('All', I.stack, 'Total', tg.length + ' of ' + tots.length, T ? '<b>' + esc(T.n) + '</b> · ' + fmtMass(T.kg) + ', ' + fmtShort(T.d) : '',
      tn ? '<b class="mys">???</b> at ' + fmtMass(tn[2]) + ' · <b class="num">' + Math.floor(total / tn[2] * 100) + '%</b> · ' + fmtMass(tn[2] - total) + ' to go' : 'All unlocked', tn ? Math.max(0, Math.min(1, total / tn[2])) : null);
    // Benchmarks: coaching levels for the big three, when they're on
    var bf = exf && bigOf(exf, x), bigs = exf ? (bf ? [bf] : []) : mc.bigs, vr = '';
    if (mc.bigs.length) {
      if (!bigs.length) vr = row('Body', I.medal, 'Benchmarks', '', '', '<note>Only for squat, bench press and deadlift');
      else {
        var lg = [], of = 0, now = bwNow(), best = null;
        bigs.forEach(function (b) {
          if (!stdOn()) return; of += 5;
          var Lv = st.lvl[b]; if (!Lv) return;
          Object.keys(Lv.unlock).forEach(function (li) { lg.push({ d: Lv.unlock[li].w.date, kg: 10 + +li, t: LEVELS[li] + ' ' + BIG[b].toLowerCase() }); });
          if (Lv.best && now) { var th = stdAt(b, now), cur = levelOf(Lv.best.e1, th); if (cur.i < 4 && (!best || cur.frac > best.frac)) best = { frac: cur.frac, t: LEVELS[cur.i + 1] + ' ' + BIG[b].toLowerCase(), gap: th[cur.i + 1] - Lv.best.e1 }; }
        });
        lg.forEach(function (q) { if (inR(q.d)) fresh++; });
        var V = newest(lg);
        if (!stdOn()) vr = row('Body', I.medal, 'Benchmarks', '', '', '<note>Choose men’s or women’s on the Lifts tab'); else
        vr = row('Body', I.medal, 'Benchmarks', lg.length + ' of ' + of, V ? '<b>' + esc(V.t.charAt(0).toUpperCase() + V.t.slice(1)) + '</b>, ' + fmtShort(V.d) : '',
          best ? '<b>' + esc(best.t.charAt(0).toUpperCase() + best.t.slice(1)) + '</b> · <b class="num">' + kgTxt(Math.max(0, best.gap)) + (best.raw ? '' : ' e1RM') + ' to go</b>' : 'All unlocked');
      }
    }
    var h = '<section class="card achsum"><div class="mhead"><h2 class="section-title">Achievements</h2><span class="hint">' + (exf ? esc(sc.exName) + ' · ' : '') + 'all time</span></div>';
    if (sc.win !== 'all') h += '<p class="hint ach-new">' + (fresh ? '<b>' + fresh + ' new</b> ' : 'Nothing new ') + esc(periodName(sc.win, sc.R, true)) + '</p>';
    return h + lr + tr + vr + '</section>';
  }
  function viewMilestones(st, inline) {
    var ck = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>', lk = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/></svg>';
    var mc = msCounts(st);
    var exf = S.ui.bestEx && st.EX[S.ui.bestEx] ? S.ui.bestEx : null, L = exf ? exLadder(st, exf) : null, xn = exf ? st.EX[exf].name : '';
    var h = inline ? '<div class="gsec mshead"><span>Achievements</span><span class="hint">All time' + (exf ? ' · ' + esc(xn) : '') + '</span></div><p class="hint page-note">' + mc.ach + ' of ' + MILESTONES.length + ' achievements' + (mc.lv ? ' · ' + mc.lv + ' levels' : '') + (exf ? ' with all your lifts. Showing how far your ' + esc(xn.toLowerCase()) + ' has got on the same lists.' : '.') + '</p>' : '<header class="head"><button type="button" class="iconbtn" data-act="closeSess" aria-label="Back">' + I.back + '</button><div class="head-titles grow"><span class="eyebrow">' + mc.ach + ' of ' + MILESTONES.length + ' unlocked</span><h1 class="brand">Achievements</h1></div></header>' + (exf ? '<div class="scopebar active"><span class="fchip">' + exPickBtn(st, exf) + fx('clearEx', 'exercise filter') + '</span></div>' : '');
    var groups = [['One rep', 'Rep', st.bestRep ? st.bestRep.kg / 1000 : 0, 'The heaviest thing you’ve lifted once.'], ['One set', 'Set', st.bestSet ? st.bestSet.kg / 1000 : 0, 'The weight × reps of your biggest single set.'], ['One session', 'Session', st.bestSess ? st.bestSess.kg / 1000 : 0, 'Everything you lifted in your biggest session.'], ['All-time total', 'All', st.total, 'Everything you’ve ever lifted' + (st.ws[0] ? ', since ' + fmtShort(st.ws[0].date) : '') + '.']];
    var tabs = [['Rep', 'Lifts'], ['All', 'Total']];
    if (mc.bigs.length) tabs.push(['Body', 'Benchmarks']);
    var tab = S.ui.msTab && tabs.some(function (t) { return t[0] === S.ui.msTab; }) ? S.ui.msTab : 'Rep';
    h += '<div class="mtabs" role="tablist">' + tabs.map(function (t) { return '<button type="button" role="tab" aria-selected="' + (t[0] === tab) + '" class="' + (t[0] === tab ? 'on' : '') + '" data-act="msTab" data-v="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
    if (tab === 'Body') { var bf = exf && bigOf(exf, st.EX[exf]); return h + bodyMilestones(st, bf ? [bf] : mc.bigs); }
    if (exf) return h + exMilestones(st, exf, L, tab, ck, lk);
    if (tab === 'Rep') return h + liftMilestones(st, ck, lk);
    groups.filter(function (g) { return g[1] === tab; }).forEach(function (g) {
      var ms = MILESTONES.filter(function (m) { return MS_TIERS[g[1]].indexOf(m[1]) >= 0; }), got = ms.filter(function (m) { return st.unlock[m[0]]; }).length, locked = 0;
      h += '<section class="card"><div class="mhead"><h2 class="section-title">' + g[0] + '</h2><span class="hint num">' + got + ' of ' + ms.length + '</span></div><p class="hint">' + g[3] + ' Yours: <span class="nw">' + fmtMass(g[2]) + '.</span></p><div class="mlist">';
      var done = [], nextH = '', moreH = '';
      ms.forEach(function (m) {
        var u = st.unlock[m[0]]; if (!u && ++locked > 1) return;
        if (!u) { // progress from the last one you passed in this list to this one, like a bar between levels
          var pc = Math.max(0, Math.min(1, g[2] / m[2])); // from zero, so the percentage matches "X of Y"
          nextH = '<button type="button" class="mrow tap off mystery" data-act="openAch" data-v="' + esc(m[0]) + '"><span class="mtick">' + lk + '</span><span class="mtx"><b>???</b><span>' + esc(msClue(m).charAt(0).toUpperCase() + msClue(m).slice(1)) + '</span>' +
            '<span class="mbar" role="img" aria-label="' + Math.round(pc * 100) + '% of the way"><i style="width:' + (pc * 100).toFixed(1) + '%"></i></span>' +
            '<span><b class="num">' + Math.round(pc * 100) + '%</b> · ' + fmtOf(g[2], m[2]) + ' · <span class="nw">' + fmtMass(m[2] - g[2]) + ' to go</span>' + '</span></span><span class="mw num">' + fmtMass(m[2]) + '</span><span class="rt">' + I.fwd + '</span></button>'; return; }
        done.push({ d: u, kg: m[2], h: '<button type="button" class="mrow tap' + (u ? '' : ' off') + '" data-act="openAch" data-v="' + esc(m[0]) + '"><span class="mtick">' + (u ? I.stack : lk) + '</span><span class="mtx"><b>' + esc(m[0]) + '</b>' + whatLine(m[0]) + '<span>' + (u ? unlockLine(m, st) : fmtMass(m[2] - g[2]) + ' to go') + '</span></span><span class="mw num">' + fmtMass(m[2]) + '</span><span class="rt">' + I.fwd + '</span></button>' });
      });
      var left = ms.length - got - 1; if (left > 0) moreH = '<p class="hint mmore">…and ' + left + ' more after that, each heavier</p>';
      h += msOrder(nextH, moreH, done) + '</div></section>';
    });
    return h;
  }


  // ----- Strength levels: Terrapin's own coaching benchmarks, as multiples of bodyweight (e1RM ÷ trend weight).
  // Rounded from widely quoted rules of thumb (e.g. bench 1×, squat 1.5×, deadlift 2× as "intermediate" for men). Not percentiles from a dataset.
  var STD = {
    m: { squat: [0.75, 1.25, 1.5, 2, 2.5], bench: [0.5, 0.75, 1, 1.5, 2], deadlift: [1, 1.5, 2, 2.5, 3] },
    f: { squat: [0.5, 0.75, 1.25, 1.5, 2], bench: [0.25, 0.5, 0.75, 1, 1.25], deadlift: [0.75, 1, 1.5, 2, 2.5] }
  };
  var LEVELS = ['Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite'];
  var LEVEL_MEANS = [
    { mean: 'Usually reached in the first months of training', time: 'has trained for a few months' },
    { mean: 'Usually reached within a year or two of regular training', time: 'has trained regularly for a year or two' },
    { mean: 'Usually reached after a few years of consistent training', time: 'has trained consistently for a few years' },
    { mean: 'Usually takes five or more years of dedicated training', time: 'has trained with purpose for five years or more' },
    { mean: 'Competitive-level strength after years of specialised training', time: 'has specialised in strength for many years' }];
  function stdMult(big, k) { return STD[S.gymStd === 'f' ? 'f' : 'm'][big][k]; }
  function levelMean(i, big) { var m = i < 0 ? '' : LEVEL_MEANS[i].mean; return i < 0 ? 'Not at Beginner yet' : big ? bwStep(stdMult(big, i)) + ' bodyweight, ' + m.charAt(0).toLowerCase() + m.slice(1) : m; }
  function stdOn() { return S.gymStd === 'm' || S.gymStd === 'f'; }
  function stdAt(big, bw) { return STD[S.gymStd === 'f' ? 'f' : 'm'][big].map(function (m) { return m * bw; }); } // the five thresholds (kg, 1RM) at this bodyweight
  function levelOf(e1v, th) { // idx -1 = not at Beginner yet; frac = how far to the next level
    var i = -1; while (i < 4 && e1v >= th[i + 1] - 1e-9) i++;
    var lo = i < 0 ? 0 : th[i], hi = i < 4 ? th[i + 1] : th[4] * 1.2;
    return { i: i, frac: Math.max(0, Math.min(1, (e1v - lo) / (hi - lo))), next: i < 4 ? th[i + 1] : null };
  }
  function liftWho(b) { return { squat: 'squatter', bench: 'bencher', deadlift: 'deadlifter' }[b]; }
  function levelName(i) { return i < 0 ? 'Starting out' : LEVELS[i]; }
  // A set in your own rep range that would reach a target e1RM: the lightest 2.5 kg step at those reps
  function targetSet(target, reps) { var w = Math.ceil(target / (1 + reps / 30) / 2.5) * 2.5; return { w: w, r: reps }; }
  // 2.85: the next step from your best set: the same weight for a few more reps, and/or the same reps one weight up
  function nextSteps(target, best, reps) {
    var s = best && best.s, out = [];
    if (s && s.w > 0 && s.r >= 1 && s.r <= 12) {
      var rA = beatReps(target - 0.05, s.w); if (rA != null && rA > s.r && rA - s.r <= 3) out.push({ w: s.w, r: rA });
      var wB = Math.ceil(target / (1 + s.r / 30) / 2.5) * 2.5; if (e1(wB, s.r) < target - 1e-9) wB += 2.5;
      if (wB > s.w) out.push({ w: wB, r: s.r });
    }
    if (!out.length) out.push(targetSet(target, reps));
    return out;
  }
  function stepsText(arr, bold) { return arr.map(function (t) { var x = numFmt(t.w) + ' kg × ' + t.r; return bold ? '<b>' + x + '</b>' : x; }).join(' or '); }
  // ----- Your bests: when (week/month/year/all) × how big (rep, set, exercise, session, total) × which exercise -----
  function addDays(iso, n) { var d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n)); return d.toISOString().slice(0, 10); }
  function bestsRange(win) { // [from, to, same span last period (from, to), label]
    if (win === 'custom' && S.ui.scopeFrom && S.ui.scopeTo) { var f0 = S.ui.scopeFrom, t0 = S.ui.scopeTo, len = dn(t0) - dn(f0) + 1; return [f0, t0, addDays(f0, -len), addDays(f0, -1), 'period']; }
    var t = todayISO(), y = +t.slice(0, 4), m = +t.slice(5, 7), d = +t.slice(8, 10);
    if (win === 'week') { var dow = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7, mon = addDays(t, -dow); return [mon, t, addDays(mon, -7), addDays(t, -7), 'week']; }
    if (win === 'month') { var pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y, last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      return [t.slice(0, 8) + '01', t, py + '-' + pad(pm) + '-01', py + '-' + pad(pm) + '-' + pad(Math.min(d, last)), 'month']; }
    if (win === 'year') return [y + '-01-01', t, (y - 1) + '-01-01', (y - 1) + t.slice(4), 'year'];
    return ['0000-00-00', '9999-12-31', null, null, ''];
  }
  function lensOf(st, from, to, exf) {
    var r = { rep: null, set: null, ex: null, sess: null, total: 0, n: 0, sets: 0, reps: 0, prs: 0 }, EX = st.EX;
    st.ws.forEach(function (w) {
      if (w.date < from || w.date > to) return;
      var sk = 0, any = false, prs = st.pr[w.id] || {};
      w.entries.forEach(function (e, ei) {
        if (exf && e.ex !== exf) return; var x = EX[e.ex]; if (!x) return; var ek = 0;
        e.sets.forEach(function (s, si) {
          var k = setKg(x, s, bodyFor(w.date)), rk = repKg(x, s); ek += k; r.sets++; r.reps += s.r; any = true; if (prs[ei + '-' + si]) r.prs++;
          if (rk && (!r.rep || rk > r.rep.v)) r.rep = { v: rk, w: w, e: e, s: s };
          if (k && (!r.set || k > r.set.v)) r.set = { v: k, w: w, e: e, s: s };
        });
        if (ek && (!r.ex || ek > r.ex.v)) r.ex = { v: ek, w: w, e: e };
        sk += ek;
      });
      if (any) { r.n++; r.total += sk; if (sk && (!r.sess || sk > r.sess.v)) r.sess = { v: sk, w: w }; }
    });
    return r;
  }
  var STAIR_TICKS = [['Panda', 0.1], ['Polar bear', 0.8], ['Elephant', 6], ['Humpback', 36], ['Blue whale', 146], ['Space station', 420], ['Saturn V', 2948], ['Titanic', 53150]];
  function msShort(n, keepCase) { var t = n.replace(/ \([^)]*\)$/, ''); return keepCase ? t : msName(t); }
  function lensWhere(o, kind, st) {
    if (!o) return '';
    var x = o.e && st.EX[o.e.ex], when = (o.w.label ? o.w.label + ', ' : '') + fmtShort(o.w.date);
    if (kind === 'sess') return 'Session ' + when;
    if (kind === 'ex') return esc(x.name) + ' · ' + when;
    return esc(x.name) + ' <span class="nw">' + wtTxt(x, o.s.w) + (kind === 'set' ? ' × ' + o.s.r : '') + '</span> · ' + when;
  }
  function liftReps(id) { // top of the rep range for this lift in your plan, for turning a target into a set
    var p = S.training && S.training.plan, r = null;
    if (p) p.workouts.forEach(function (pw) { (pw.slots || []).forEach(function (sl) { if (sl.ex === id && r == null) r = sl.hi; }); });
    return Math.min(12, r || 8);
  }
  function bigId(st, big) { var id = null; Object.keys(st.EX).forEach(function (k) { if (!id && bigOf(k, st.EX[k]) === big) id = k; }); return id; }
  function levelTrack(cur, was) {
    var pos = function (lv) { return ((lv.i + 1 + lv.frac) / 6 * 100).toFixed(1) + '%'; };
    var h = '<div class="track6" aria-hidden="true">';
    for (var k = 0; k < 6; k++) { var seg = k - 1; h += seg < cur.i ? '<i class="f"></i>' : seg === cur.i ? '<i class="p" style="--p:' + (cur.frac * 100).toFixed(0) + '%"></i>' : '<i></i>'; }
    if (was) h += '<span class="was" style="left:' + pos(was) + '"></span>';
    h += '<span class="me" style="left:' + pos(cur) + '"></span></div><div class="labels6" aria-hidden="true">' + ['Starting', 'Beginner', 'Novice', 'Inter.', 'Advanced', 'Elite'].map(function (l, k) { return '<span class="' + (k - 1 === cur.i ? 'on' : '') + '">' + l + '</span>'; }).join('') + '</div>';
    return h;
  }
  // The overall level: the average of where your lifts sit. Says "on average" and lists the mix when they differ.
  function levelHead(rows, overall, full) {
    var same = rows.every(function (r) { return r.cur.i === rows[0].cur.i; }), names = rows.map(function (r) { return BIG[r.b].toLowerCase(); });
    var sub = levelMean(overall) + '.' + '';
    if (!same) sub = rows.map(function (r) { return BIG[r.b] + ' <b>' + levelName(r.cur.i) + '</b>'; }).join(' · ') + '. ' + sub;
    if (rows.length > 1 && rows.length < 3) sub += ' Based on ' + names.join(' and ') + '.';
    return '<span class="eyebrow">Benchmarks</span><b>' + levelName(overall) + (same || rows.length < 2 ? '' : '<span class="onavg"> on average</span>') + '</b><span class="hint">' + sub + '</span>';
  }
  function levelCard(st, only) {
    if (!STD) return ''; // no standards to compare against for now
    if (S.gymStd == null) return '<section class="card"><h2 class="section-title">Benchmarks</h2><p class="hint">See your squat, bench and deadlift against common coaching benchmarks, from Beginner to Elite, as multiples of your bodyweight. Men’s and women’s benchmarks differ: which should Terrapin use?</p>' +
      '<div class="choice row2"><button type="button" class="btn secondary" data-act="gymStd" data-v="m">Men’s</button><button type="button" class="btn secondary" data-act="gymStd" data-v="f">Women’s</button></div></section>';
    if (!stdOn()) return '';
    var now = bwNow(), bigs = msCounts(st).bigs.filter(function (b) { return st.lvl[b] && st.lvl[b].best && (!only || b === only); });
    if (now == null || !bigs.length) return '';
    var rows = bigs.map(function (b) {
      var L = st.lvl[b], cur = levelOf(L.best.e1, stdAt(b, now)), was = L.first ? levelOf(L.first.e1, stdAt(b, L.first.bw)) : null;
      return { b: b, L: L, cur: cur, was: was };
    });
    var avg = rows.reduce(function (a, r) { return a + r.cur.i + r.cur.frac; }, 0) / rows.length, overall = Math.floor(avg + 1e-9);
    var h = '<section class="card lvl"><div class="lvhead"><span class="lvbadge">' + I.medal + '</span><span class="t">' + (only ? '<span class="eyebrow">Benchmark</span><b>' + levelName(overall) + '</b><span class="hint">' + (only ? levelMean(overall, only) : levelMean(overall)) + '.</span>' : levelHead(rows, overall, true)) + '</span></div>';
    rows.forEach(function (r) {
      var id = bigId(st, r.b), reps = liftReps(id), nxt = r.cur.next, tgt = nxt ? nextSteps(nxt, r.L.best, reps) : null;
      h += '<div class="lift"><div class="top"><b>' + BIG[r.b] + '</b><span><em>' + levelName(r.cur.i) + '</em> · e1RM ' + f1(r.L.best.e1) + ' kg</span></div>' + levelTrack(r.cur, r.was) +
        '<p class="go">' + (r.cur.i >= 0 ? '<b>' + LEVELS[r.cur.i] + ':</b> ' + levelMean(r.cur.i, r.b).toLowerCase() + '.' : 'Beginner starts at ' + f1(nxt) + ' kg e1RM.') +
        (tgt ? '<br>' + Math.min(99, Math.round(r.cur.frac * 100)) + '% of the way to ' + LEVELS[r.cur.i + 1] + ' (' + bwStep(stdMult(r.b, r.cur.i + 1)) + ' bodyweight) · ' + stepsText(tgt, true) + ' gets you there' : '') + '</p></div>';
    });
    return h + '<div class="legend"><span><i class="a"></i>Now</span><span><i class="b"></i>Your first session</span></div>' +
      '<p class="hint gnote">Your e1RM against common coaching benchmarks, as multiples of your trend weight (' + f1(now) + ' kg). They’re Terrapin’s rounded rules of thumb, not a ranking against other lifters.</p></section>';
  }
  // ----- Scope: one exercise and one period for the whole Trophies tab (hero, next up, bests; milestones take the exercise only) -----
  function scopeWin() { var w = S.ui.bestWin; return w === 'custom' ? (S.ui.scopeFrom && S.ui.scopeTo ? w : 'all') : ['week', 'month', 'year', 'all'].indexOf(w) >= 0 ? w : 'all'; }
  function periodName(win, R, short) { // "this month", "1–15 Nov"
    if (win === 'week') return 'this week'; if (win === 'month') return short ? 'this month' : MONTHS_LONG[+R[1].slice(5, 7) - 1] + ' so far'; if (win === 'year') return short ? 'this year' : R[1].slice(0, 4) + ' so far';
    if (win === 'custom') return R[0].slice(5, 7) === R[1].slice(5, 7) ? +R[0].slice(8) + '–' + fmtShort(R[1]) : fmtShort(R[0]) + ' – ' + fmtShort(R[1]);
    return 'all time';
  }
  function scope(st) {
    var win = scopeWin(), exf = S.ui.bestEx && st.EX[S.ui.bestEx] ? S.ui.bestEx : null, R = bestsRange(win);
    var r = lensOf(st, R[0], R[1], exf), prev = R[2] ? lensOf(st, R[2], R[3], exf) : null, bodies = 0;
    st.ws.forEach(function (w) { if (w.date < R[0] || w.date > R[1]) return; var b = bwOn(w.date) || bwNow(); if (!b) return;
      w.entries.forEach(function (e) { if (exf && e.ex !== exf) return; var x = st.EX[e.ex]; if (!x) return; e.sets.forEach(function (q) { bodies += setKg(x, q, bodyFor(w.date)) / b; }); }); });
    return { win: win, exf: exf, R: R, r: r, prev: prev, total: r.total / 1000, bodies: win === 'all' && !exf ? st.bodies : bodies, whole: win === 'all' && !exf, exName: exf ? st.EX[exf].name : '', period: periodName(win, R) };
  }
  function filtersOn() { return !!(S.ui.bestEx || (S.ui.bestWin && S.ui.bestWin !== 'all')); }
  function fx(act, what) { return '<button type="button" class="fx" data-act="' + act + '" aria-label="Clear ' + what + '">' + I.x + '</button>'; }
  function scopeBar(st) {
    var sc = scope(st), on = sc.exf || sc.win !== 'all';
    return '<div class="scopebar' + (on ? ' active' : '') + '">' + (sc.exf ? '<span class="fchip">' : '') + '<button type="button" class="pick small' + (sc.exf ? ' on' : '') + '" data-act="bestEx" aria-label="Exercise: ' + esc(sc.exf ? sc.exName : 'all exercises') + '. Change"><span>' + esc(sc.exf ? sc.exName : 'All exercises') + '</span>' + I.down + '</button>' + (sc.exf ? fx('clearEx', 'exercise filter') + '</span>' : '') +
      (sc.win !== 'all' ? '<span class="fchip">' : '') + '<button type="button" class="pick small' + (sc.win !== 'all' ? ' on' : '') + '" data-act="scopeWin" aria-label="Period: ' + esc(sc.period) + '. Change"><span>' + esc(sc.win === 'all' ? 'All time' : sc.period.charAt(0).toUpperCase() + sc.period.slice(1)) + '</span>' + I.down + '</button>' + (sc.win !== 'all' ? fx('clearWin', 'period') + '</span>' : '') + '</div>';
  }
  var SHOW_TOTAL_ROW = false; // the hero above already shows the total and how it compares
  function bestsCard(st) {
    var win = scopeWin();
    var exf = S.ui.bestEx && st.EX[S.ui.bestEx] ? S.ui.bestEx : null, R = bestsRange(win);
    var r = lensOf(st, R[0], R[1], exf), A = win === 'all' ? r : lensOf(st, '0000-00-00', '9999-12-31', exf);
    var span = win === 'week' ? fmtDay(R[0], true).replace(/ \d+ \w+$/, '') + ' ' + fmtShort(R[0]) + ' – ' + fmtShort(R[1]) : win === 'month' ? MONTHS_LONG[+R[1].slice(5, 7) - 1] + ' so far' : win === 'year' ? R[1].slice(0, 4) + ' so far' : win === 'custom' ? periodName(win, R) : (st.ws.length ? 'since ' + fmtShort(st.ws[0].date) : '');
    var h = '<section class="card bests"><div class="mhead"><h2 class="section-title">Your bests</h2><span class="hint">' + span + '</span></div>' +
      '';
    if (!r.n) return h + '<p class="hint">Nothing logged ' + (win === 'all' ? 'yet' : win === 'custom' ? 'in these dates' : 'this ' + R[4] + ' yet') + (exf ? ' for ' + esc(st.EX[exf].name) : '') + '.</p>' + msLink(st) + '</section>';
    var all = win === 'all', rows = [], add = function (label, v, a, where) { // a: your best ever, for a period
      var ever = !all && a && v >= a - 1e-9; rows.push({ label: label, v: v, ref: all ? null : a, refLabel: 'Best ever ' + fmtMass(a / 1000), badge: ever ? '★ Best ever' : '', where: where, go: go }); }, go;
    var tagP = all ? '' : ' · ' + periodName(win, R, true); // the tag on the session page says which best it was
    var link = function (o, kind, label) { // 2.76: each best opens its session, with the record marked
      if (!o || !o.w || !o.w.id) return null;
      var ei = o.e ? o.w.entries.indexOf(o.e) : -1, si = o.s && o.e ? o.e.sets.indexOf(o.s) : -1;
      return { id: o.w.id, kind: kind, ei: ei, si: si, tag: label + tagP };
    };
    if (r.rep) { go = link(r.rep, 'rep', 'Heaviest rep'); add('Heaviest rep', r.rep.v, A.rep && A.rep.v, lensWhere(r.rep, 'rep', st)); }
    if (r.set) { go = link(r.set, 'set', 'Biggest set'); add('Biggest set', r.set.v, A.set && A.set.v, lensWhere(r.set, 'set', st)); }
    if (r.ex) { go = link(r.ex, 'ex', exf ? 'Most in one session' : 'Biggest exercise'); add(exf ? 'Most in one session' : 'Biggest exercise', r.ex.v, A.ex && A.ex.v, lensWhere(r.ex, 'ex', st)); }
    if (r.sess && !exf) { go = link(r.sess, 'sess', 'Biggest session'); add('Biggest session', r.sess.v, A.sess && A.sess.v, lensWhere(r.sess, 'sess', st)); }
    go = null;
    var p = R[2] ? lensOf(st, R[2], R[3], exf) : null, sameLbl = win === 'custom' ? 'The days before' : 'Same point last ' + R[4];
    if (r.total && SHOW_TOTAL_ROW) {
      if (all || !p || !p.total) rows.push({ label: all ? 'All time' : 'Total', v: r.total, ref: null, where: plural(r.n, 'session') + ' · ' + r.sets + ' sets' + (p && !p.total ? ' · nothing in the ' + (win === 'custom' ? 'days before' : 'same stretch last ' + R[4]) : '') });
      else { var dl = r.total - p.total, pc = Math.round(Math.abs(dl) / p.total * 100);
        rows.push({ label: 'Total', v: r.total, ref: p.total, refLabel: sameLbl + ' ' + fmtMass(p.total / 1000), badge: dl > 0 ? '↑ ' + pc + '% on ' + (win === 'custom' ? 'the days before' : 'last ' + R[4]) : '', was: sameLbl.toLowerCase() + ' ' + fmtMass(p.total / 1000), where: plural(r.n, 'session') + ' · ' + r.sets + ' sets' }); }
    }
    h += '<div class="recs">' + recsHTML(rows) + '</div>' + (all ? '' : '<p class="hint gnote">The line marks your best ever.</p>');
    h += '<div class="counts"><div><span>Sessions</span><b class="num">' + r.n + '</b></div><div><span>Sets</span><b class="num">' + r.sets + '</b></div><div><span>Reps</span><b class="num">' + r.reps.toLocaleString('en-GB') + '</b></div><div><span>PRs</span><b class="num">' + r.prs + '</b></div></div>';
    return h + msLink(st) + '</section>';
  }
  function msLink(st) { if (S.ui.gymTab === 'trophies') return ''; var mc = msCounts(st); return '<button type="button" class="msbtn" data-act="openMs"><span>Achievements</span><span class="hint num">' + mc.ach + ' of ' + MILESTONES.length + ' unlocked</span>' + I.fwd + '</button>'; }
  function msCounts(st) {
    var bigs = Object.keys(BIG).filter(function (b) { return Object.keys(st.EX).some(function (id) { return bigOf(id, st.EX[id]) === b; }); });
    var got = Object.keys(st.unlock).length, ach = got;
    bigs.forEach(function (b) { if (stdOn() && st.lvl[b]) got += Object.keys(st.lvl[b].unlock).length; });
    return { got: got, ach: ach, lv: got - ach, total: MILESTONES.length + bigs.length * (stdOn() ? 5 : 0), bigs: bigs };
  }
  function levelMilestones(st, bigs, now) {
    var ck = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>', lk = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/></svg>';
    var h = '<h2 class="gsec">Benchmarks</h2><p class="hint page-note">Your e1RM against common coaching benchmarks, as multiples of your bodyweight. Rules of thumb, not a ranking against other lifters.</p>';
    bigs.forEach(function (b) {
      var L = st.lvl[b] || { unlock: {}, best: null }, th = stdAt(b, now), got = Object.keys(L.unlock).length, cur = L.best ? levelOf(L.best.e1, th) : { i: -1, frac: 0 }, reps = liftReps(bigId(st, b));
      h += '<section class="card"><div class="mhead"><h2 class="section-title">' + BIG[b] + '</h2><span class="hint num">' + got + ' of 5</span></div>';
      var ms = [0, 1, 2, 3, 4].map(function (k) { return stdMult(b, k); }), top = ms[4] * 1.1, pos = function (v) { return Math.min(100, v / top * 100); };
      if (L.best) { var r = L.best.e1 / now; h += '<div class="liftbar"><p class="hint">Best ' + BIG[b].toLowerCase() + ' e1RM: <b class="num">' + f1(L.best.e1) + ' kg</b> = <b class="num">' + x2(r) + '</b> your bodyweight (' + f1(now) + ' kg today)</p>' +
        '<div class="track" aria-hidden="true"><i style="width:' + pos(r).toFixed(1) + '%"></i>' + ms.map(function (v) { return '<s style="left:' + pos(v).toFixed(1) + '%"></s>'; }).join('') + '</div>' +
        '<div class="marks" aria-hidden="true">' + ms.map(function (v) { return '<span style="left:' + pos(v).toFixed(1) + '%">' + bwStep(v) + '</span>'; }).join('') + '</div></div>'; }
      else h += '<p class="hint">No ' + BIG[b].toLowerCase() + ' with a weigh-in nearby yet.</p>';
      h += '<div class="mlist">';
      LEVELS.forEach(function (name, k) {
        var u = L.unlock[k], isNext = !u && k === cur.i + 1, line;
        if (u) line = levelMean(k, b) + '<br>' + fmtShort(u.w.date) + (u.w.label ? ' · ' + esc(u.w.label) : '') + ' · ' + numFmt(u.s.w) + ' kg × ' + u.s.r + ' (e1RM ' + f1(u.e1) + ')';
        else if (isNext && L.best) { var tg = nextSteps(th[k], L.best, reps); line = levelMean(k, b) + '<br><b>' + f1(th[k] - L.best.e1) + ' kg e1RM to go</b> · ' + stepsText(tg) + ' would do it'; }
        else line = levelMean(k, b) + '.';
        h += '<div class="mrow' + (u ? '' : ' off') + (isNext ? ' nextup2' : '') + '"><span class="mtick">' + (u ? ck : lk) + '</span><span class="mtx"><b>' + name + '</b><span>' + line + '</span></span><span class="mw num">' + Math.round(u ? u.kg : th[k]) + ' kg</span></div>';
      });
      h += '</div></section>';
    });
    return h;
  }
  function bwNow() { var sr = bwSeries(); return sr.length ? sr[sr.length - 1].t : null; }
  function bodyMilestones(st, bigs) {
    var now = bwNow();
    if (!stdOn()) return '<h2 class="gsec">Benchmarks</h2><section class="card"><p class="hint">Choose men’s or women’s benchmarks (on the Lifts tab, or in Settings under Gym) to see Beginner to Elite for your squat, bench press and deadlift.</p></section>';
    if (now == null) return '<h2 class="gsec">Benchmarks</h2><section class="card"><p class="hint">Weigh in on the Weight page to see these: they’re multiples of your bodyweight.</p></section>';
    return levelMilestones(st, bigs, now);
  }

  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // A single session's own staircase, against all your sessions
  function recsHTML(rows) {
    return rows.map(function (o) {
      var v = o.v, ref = o.ref, top = Math.max(v, ref || 0) || 1, past = ref && v > ref + 1e-9, body;
      if (!ref) body = '<span class="rtop"><span class="k">' + o.label + '</span><b class="num rv">' + fmtMass(v / 1000) + '</b></span><span class="hint">' + o.where + '</span>';
      else body = '<span class="rtop"><span class="k">' + o.label + '</span>' + (o.badge ? '<span class="newbest">' + o.badge + '</span>' : '<span class="hint">' + o.refLabel + '</span>') + '</span>' +
        '<span class="rbar' + (o.badge ? ' best' : '') + '"><i style="width:' + (v / top * 100).toFixed(1) + '%"><b class="num">' + fmtMass(v / 1000) + '</b></i><s style="left:' + (ref / top * 100).toFixed(1) + '%" aria-hidden="true"></s></span>' +
        '<span class="hint">' + o.where + (o.badge && o.was ? ' · ' + o.was : '') + '</span>';
      if (!o.go) return '<div class="rrow">' + body + '</div>';
      var g = o.go; // 2.76: a best opens the session it happened in
      return '<button type="button" class="rrow rlink" data-act="openBest" data-id="' + esc(g.id) + '" data-k="' + g.kind + '" data-ei="' + g.ei + '" data-si="' + g.si + '" data-tag="' + esc(g.tag) + '"><span class="rcol">' + body + '</span>' + I.fwd + '</button>';
    }).join('');
  }
  function sessRecords(w, st) {
    var EX = st.EX, idx = st.ws.indexOf(w), before = idx > 0 ? st.ws.slice(0, idx) : [];
    var r = lensOf({ ws: [w], pr: st.pr, EX: EX }, '0000-00-00', '9999-12-31', null); if (!r.total) return '';
    var P = before.length ? lensOf({ ws: before, pr: st.pr, EX: EX }, '0000-00-00', '9999-12-31', null) : null;
    var rows = [], add = function (label, v, pb, where) { var best = pb && v > pb + 1e-9; rows.push({ label: label, v: v, ref: pb || null, refLabel: pb ? 'Best ' + fmtMass(pb / 1000) : '', badge: best ? '★ New best' : '', was: pb ? 'was ' + fmtMass(pb / 1000) : '', where: where }); };
    if (r.rep) add('Heaviest rep', r.rep.v, P && P.rep && P.rep.v, esc(EX[r.rep.e.ex].name) + ' ' + wtTxt(EX[r.rep.e.ex], r.rep.s.w));
    if (r.set) add('Biggest set', r.set.v, P && P.set && P.set.v, esc(EX[r.set.e.ex].name) + ' ' + numFmt(r.set.s.w) + ' kg × ' + r.set.s.r);
    if (r.ex) add('Biggest exercise', r.ex.v, P && P.ex && P.ex.v, esc(EX[r.ex.e.ex].name) + ', ' + plural(r.ex.e.sets.length, 'set'));
    add('Whole session', r.total, P && P.sess && P.sess.v, plural(r.sets, 'set'));
    return '<section class="card recs"><div class="mhead"><h2 class="section-title">Records</h2><span class="hint">' + (P ? 'against your best before this' : 'your first session') + '</span></div>' + recsHTML(rows) +
      (P ? '<p class="hint gnote">The line marks your best before this session.</p>' : '') + '</section>';
  }
  // ----- What a session unlocked: one card, on the done screen and on the session's page -----
  function achCard(w, st, link) {
    var got = sessionUnlocks(w, st), pas = sessionNewOnLifts(w, st); if (!got.length && !pas.length) return '';
    var row = function (ic, soft, title, sub, name, exId) {
      var inner = '<span class="ic' + (soft ? ' soft' : '') + '">' + I[ic] + '</span><span class="t"><b>' + esc(title) + '</b><span>' + sub + '</span></span>';
      return link && name ? '<button type="button" class="arow" data-act="openAch" data-v="' + esc(name) + '"' + (exId ? ' data-ex="' + esc(exId) + '"' : '') + '>' + inner + '<span class="rt">' + I.fwd + '</span></button>' : '<div class="arow">' + inner + '</div>';
    };
    var h = '<section class="card"><div class="mhead"><h2 class="section-title">Achievements</h2><span class="hint">' + (w.date === todayISO() ? 'today' : 'this session') + '</span></div><div class="unl alist">';
    got.forEach(function (u) { h += row(u.ic, false, u.title, esc(u.line), u.tag ? u.unit : null, u.exId); });
    if (pas.length) h += '<p class="lbl asub">New on these lifts</p>' + pas.map(function (q) { // one row per lift, every object as a chip, heaviest first
      var x = st.EX[q.ex], show = 5, chip = function (m, k) { var n = esc(msShort(m[0], true)); return link ? '<button type="button" class="chip' + (k >= show ? ' more' : '') + '" data-act="openAch" data-v="' + esc(m[0]) + '" data-ex="' + esc(q.ex) + '">' + n + '<i class="cv" aria-hidden="true">›</i></button>' : '<span class="chip' + (k >= show ? ' more' : '') + '">' + n + '</span>'; };
      return '<div class="arow lrow3"><span class="ic soft">' + I.barbell + '</span><span class="t"><b>' + esc(x.name) + '</b><span>' + esc(repWt(x, q.g.s)) + ' · already earned on other lifts</span>' +
        '<span class="chips">' + q.items.map(chip).join('') + (q.items.length > show ? '<button type="button" class="chip morebtn" data-act="chipsMore">+' + (q.items.length - show) + ' more</button>' : '') + '</span></span></div>';
    }).join('');
    return h + '</div></section>';
  }
  // ----- An achievement's own page, like a session's: back, title, two tiles, then the sessions that did it -----
  function viewAch(name, st) {
    var m = MILESTONES.filter(function (q) { return q[0] === name; })[0]; if (!m) { gymOpen = null; return ''; }
    var lift = m[1] === 'Rep', known = st.unlock[m[0]], b = st.unlockBy[m[0]];
    var h = '<header class="head"><button type="button" class="iconbtn" data-act="closeSess" aria-label="Back">' + I.back + '</button>' +
      '<div class="head-titles grow"><span class="eyebrow">' + (known ? (lift ? 'Lift' : 'Total') + ' achievement' : 'Locked ' + (lift ? 'lift' : 'total') + ' achievement') + ' · ' + (lift ? kgTxt(m[2] * 1000) : fmtMass(m[2])) + '</span><h1 class="brand">' + (known ? esc(m[0]) : '???') + '</h1><span class="hint ach-what">' + esc(known ? (MS_WHAT[m[0]] || '') : msClue(m).charAt(0).toUpperCase() + msClue(m).slice(1)) + '</span></div></header>';
    var tile = function (k, v, sub) { return '<div class="tile"><span class="k">' + k + '</span><span class="v num">' + v + '</span><span class="s">' + sub + '</span></div>'; };
    var sessRow = function (w, title, tag, sub) { return '<button type="button" class="sess" data-act="openSess" data-id="' + esc(w.id) + '"><span class="badge">' + esc(w.label || w.workout || '•') + '</span><span class="mid"><b>' + esc(title) + (tag ? '<span class="prtag">' + tag + '</span>' : '') + '</b><span>' + sub + '</span></span><span class="rt num">' + I.fwd + '</span></button>'; };
    var ids = Object.keys(st.lift).filter(function (id) { return st.EX[id]; });
    if (lift && known) {
      var did = ids.filter(function (id) { return st.lift[id].got[m[0]]; }).map(function (id) { return { id: id, g: st.lift[id].got[m[0]] }; });
      did.sort(function (a, c) { return st.ws.indexOf(c.g.w) - st.ws.indexOf(a.g.w); }); // newest first, like History
      h += '<div class="grid2">' + tile('Weight', kgTxt(m[2] * 1000), 'in one rep') + tile('Lifted on', plural(did.length, 'exercise'), 'first ' + fmtShort(b.w.date)) + '</div>';
      h += '<section class="card"><div class="mhead"><h2 class="section-title">Lifts that did it</h2><span class="hint">newest first</span></div>' +
        did.map(function (d) { return sessRow(d.g.w, st.EX[d.id].name, d.g.w === b.w && d.id === b.ex ? 'First' : '', fmtDay(d.g.w.date, true) + ' · ' + esc(repWt(st.EX[d.id], d.g.s))); }).join('') + '</section>';
    } else if (lift) {
      var close = ids.filter(function (id) { return st.lift[id].best > 0; }).sort(function (a, c) { return st.lift[c].best - st.lift[a].best; }).slice(0, 3);
      h += '<div class="grid2">' + tile('Weight', kgTxt(m[2] * 1000), 'in one rep') + tile('Lifted on', 'Nothing yet', 'one rep of any lift unlocks it') + '</div>';
      if (close.length) h += '<section class="card"><div class="mhead"><h2 class="section-title">Closest lifts</h2></div>' + close.map(function (id) {
        return '<button type="button" class="sess wrap" data-act="openEx" data-id="' + esc(id) + '"><span class="badge">' + I.barbell + '</span><span class="mid"><b>' + esc(st.EX[id].name) + '</b><span>' + liftGap(st, id, m[2] * 1000).replace(/<\/?b[^>]*>/g, '') + '</span></span><span class="rt">' + I.fwd + '</span></button>';
      }).join('') + '</section>';
    } else if (known) {
      var tot = 0, then = 0; st.ws.forEach(function (w) { tot += sessKg(w, st.EX) / 1000; if (w === b.w) then = tot; });
      h += '<div class="grid2">' + tile('Weight', fmtMass(m[2]), 'all-time total') + tile('Your total', fmtMass(st.total), fmtMass(then) + ' when you passed it') + '</div>';
      h += '<section class="card"><div class="mhead"><h2 class="section-title">The session that did it</h2></div>' + sessRow(b.w, fmtDay(b.w.date, true), '', esc(wTitle(b.w)) + ' · took you to ' + fmtMass(then)) + '</section>';
    } else {
      var pc = Math.max(0, Math.min(1, st.total / m[2]));
      h += '<div class="grid2">' + tile('Weight', fmtMass(m[2]), 'all-time total') + tile('Your total', fmtMass(st.total), fmtMass(m[2] - st.total) + ' to go') + '</div>' +
        '<section class="card"><div class="mhead"><h2 class="section-title">Progress</h2><span class="hint num">' + Math.round(pc * 100) + '%</span></div>' + progressBar(pc, 0, 1) + '<p class="hint">' + fmtOf(st.total, m[2]) + ' · ' + fmtMass(m[2] - st.total) + ' to go</p></section>';
    }
    return h;
  }
  // ----- Gym screens -----
  var gymOpen = null, gymStack = []; // what's open on the Gym page, and the way back (exercise → session → back to the exercise)
  function gymPush(open) { gymStack.push({ open: gymOpen, y: window.scrollY, from: open }); gymOpen = open; render(); window.scrollTo(0, 0); }
  function gymFileBtn(label, cls) { return '<label class="' + cls + ' filebtn">' + label + '<input type="file" accept="application/json,.json" data-change="gymImport" class="hidden"></label>'; }
  function viewGym() {
    var T = S.training;
    if (T && T.active) return viewLive(T.active);
    if (T && T.justDone) { var jd = T.workouts.filter(function (x) { return x.id === T.justDone; })[0]; if (jd) return viewDone(jd, gymStats()); T.justDone = null; }
    if (gymOpen === 'milestones' && T && T.workouts.length) return viewMilestones(gymStats());
    if (gymOpen === 'dots' && T && T.workouts.length) return viewDots(gymStats());
    if (gymOpen === 'p4p' && T && T.workouts.length) return viewP4p(gymStats());
    if (gymOpen && gymOpen.indexOf('ach:') === 0 && T) return viewAch(gymOpen.slice(4), gymStats());
    if (gymOpen && T && gymOpen.indexOf('ex:') !== 0) { var w = T.workouts.filter(function (x) { return x.id === gymOpen; })[0]; if (w) return viewSession(w, gymStats()); gymOpen = null; }
    if (!T || (!T.started && !T.workouts.length)) {
      return homeHeader() + '<section class="soon"><span class="soon-icon">' + I.dumbbell + '</span><h2 class="t-title">Your gym log</h2>' +
        '<p class="hint lead">Bring in the workouts you’ve already done, or start from today. You can import more later in Settings.</p>' +
        '<div class="choice">' + gymFileBtn('Import workouts', 'btn') + '<button type="button" class="btn secondary" data-act="gymFresh">Start fresh</button></div>' +
        '<p class="hint">Works with Terrapin backups, Gym Log backups and workout history files.</p></section>';
    }
    exMatchRun(T);
    var EX = exMap(T), ws = T.workouts.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.start || '') < (b.start || '') ? 1 : -1; });
    if (!ws.length) {
      // nothing logged yet: straight to making a plan or an empty session (the tabs fill in after your first session)
      return homeHeader() + (T.plan ? planLine() + startCard() : noPlanCard()) +
        '<p class="hint page-note center">Done workouts elsewhere? ' + gymFileBtn('Import them', 'linkbtn inline') + '</p>';
    }
    var st = gymStats();
    if (gymOpen && gymOpen.indexOf('ex:') === 0 && st.EX[gymOpen.slice(3)]) return viewExercise(gymOpen.slice(3), st, ws);
    var tab = ['train', 'lifts', 'trophies', 'history'].indexOf(S.ui.gymTab) >= 0 ? S.ui.gymTab : 'train';
    var h = homeHeader() + gymTabs(tab);
    if (tab === 'train') return h + (training().plan ? planLine() + startCard() : noPlanCard()) + (S.gymStd == null ? levelCard(st) : '') + lastSessCard(st, ws) + volLine(st) + teaserLine(st); // the one-off men's / women's question shows here until answered
    if (tab === 'lifts') return h + workingCard(st, ws) + liftWinBar(st) + p4pCard(st) + levelMini(st) + volCard(st) + musCard(st) + liftsList(st, ws); // 2.79: Big three folded into Benchmarks
    if (tab === 'trophies') return h + scopeBar(st) + heroGym(st) + bestsCard(st) + achSummary(st);
    return h + historyList(st, ws, EX);
  }
  // The next milestone in a list and how far you are from the last one you passed (for the mystery bars)
  function msNext(st, key, val) {
    var ms = MILESTONES.filter(function (m) { return MS_TIERS[key].indexOf(m[1]) >= 0; }).sort(function (a, b) { return a[2] - b[2]; });
    var m = ms.filter(function (q) { return !st.unlock[q[0]]; })[0]; if (!m) return null;
    return { m: m, left: m[2] - val, pc: Math.max(0, Math.min(1, val / m[2])) };
  }
  function teaserLine(st) {
    var vals = { Rep: st.bestRep ? st.bestRep.kg / 1000 : 0, Set: st.bestSet ? st.bestSet.kg / 1000 : 0, Session: st.bestSess ? st.bestSess.kg / 1000 : 0, All: st.total };
    // the nearest finish line: on any exercise's lift ladder, or your all-time total
    var best = msNext(st, 'All', st.total), name = 'your all-time total', have = best ? fmtOf(st.total, best.m[2]) : '';
    Object.keys(st.lift).forEach(function (id) { var n = liftNext(st, id), x = st.EX[id]; if (n && x && (!best || n.pc > best.pc)) { best = n; name = exLow(x.name); n.lift = id; } }); // pc: how much of its weight you've reached, so 60 of 70 kg beats 3 of 5 t
    if (!best) return '';
    var known = st.unlock[best.m[0]];
    return '<button type="button" class="card teaser" data-act="gymTab" data-v="trophies"><span class="tz-top"><span class="eyebrow ic-eb">' + (best.lift ? I.barbell : I.stack) + 'Closest achievement · ' + esc(name) + '</span>' + I.fwd + '</span>' +
      '<span class="tz-name">' + (known ? esc(best.m[0]) : '<b class="mys">???</b> ' + esc(msClue(best.m))) + '</span>' + (best.lift ? '' : '<span class="mbar"><i style="width:' + (best.pc * 100).toFixed(1) + '%"></i></span>') +
      '<span class="hint">' + (best.lift ? liftGap(st, best.lift, best.m[2] * 1000) : '<b class="num">' + Math.round(best.pc * 100) + '%</b> · ' + have + ' · ' + fmtMass(best.left) + ' to go') + '</span></button>';
  }
  function lastSessCard(st, ws) {
    var w = ws[0]; if (!w) return '';
    var n = st.prCount[w.id] || 0;
    return '<section class="card"><div class="mhead"><h2 class="section-title">Last session</h2><button type="button" class="linkbtn" data-act="previewSess" data-id="' + esc(w.id) + '">Copy as text</button></div>' +
      '<button type="button" class="sess" data-act="openSess" data-id="' + esc(w.id) + '"><span class="badge">' + esc(w.label || w.workout || '•') + '</span><span class="mid"><b>' + fmtDay(w.date, true) + (n ? '<span class="prtag">' + n + ' PR' + (n > 1 ? 's' : '') + '</span>' : '') + '</b><span>' + esc(wTitle(w)) + ' · ' + sessSets(w) + ' sets</span></span><span class="rt num">' + fmtT(sessKg(w, exMap())) + I.fwd + '</span></button></section>';
  }
  // what you did on an exercise in one session, short: "80 kg × 8, 8, 8" or "Green band × 13, 8, 6, 5"
  function setsBrief(x, e) {
    var ss = e.sets, sameW = ss.every(function (q) { return q.w === ss[0].w && (q.band || '') === (ss[0].band || ''); });
    if (sameW) return (x.hold === 'body' ? (ss[0].w > 0 ? '+' + numFmt(ss[0].w) + ' kg' : ss[0].band ? esc(ss[0].band) + ' band' : 'Bodyweight') : numFmt(ss[0].w) + ' kg') + ' × ' + ss.map(function (q) { return q.r; }).join(', ');
    return ss.map(function (q) { return setText(x, q); }).join(', ');
  }
  function sparkline(pts) {
    if (!pts || pts.length < 2) return '<svg class="spark" viewBox="0 0 64 26" aria-hidden="true"></svg>';
    var vs = pts.map(function (p) { return p.v; }), lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs), r = hi - lo || 1;
    var d = vs.map(function (v, i) { return (i ? 'L' : 'M') + (2 + i / (vs.length - 1) * 60).toFixed(1) + ' ' + (23 - (v - lo) / r * 20).toFixed(1); }).join('');
    var lx = 62, ly = 23 - (vs[vs.length - 1] - lo) / r * 20;
    return '<svg class="spark" viewBox="0 0 64 26" aria-hidden="true"><path d="' + d + '"/><circle cx="' + lx + '" cy="' + ly.toFixed(1) + '" r="2.5"/></svg>';
  }
  // Strength levels at a glance; the full ladder for each lift is on its own page
  // ----- Estimated DOTS: one strength-for-your-size score for the big three -----
  // DOTS (Tim Konertz, 2019) = total × 500 / poly(bodyweight). Coefficients as used by OpenPowerlifting; bodyweight clamped first.
  var DOTS_C = { m: [-0.0000010930, 0.0007391293, -0.1918759221, 24.0900756, -307.75076, 40, 210], f: [-0.0000010706, 0.0005158568, -0.1126655495, 13.6175032, -57.96288, 40, 150] };
  var DOTS_REPS = 10;
  function dotsSex() { return S.gymStd === 'm' || S.gymStd === 'f' ? S.gymStd : S.dotsSex === 'm' || S.dotsSex === 'f' ? S.dotsSex : null; }
  function dotsOf(total, bw, sex) { var c = DOTS_C[sex], b = Math.min(c[6], Math.max(c[5], bw)); return total * 500 / (c[0] * Math.pow(b, 4) + c[1] * Math.pow(b, 3) + c[2] * b * b + c[3] * b + c[4]); }
  function dotsTotalFor(dots, bw, sex) { return dots / dotsOf(1, bw, sex); }
  function dotsBigs(st) { var out = {}; Object.keys(st.EX).forEach(function (id) { var b = bigOf(id, st.EX[id]); if (b && !out[b]) out[b] = id; }); return out; }
  // The same windows as the P4P total (Session, Cycle, 4 weeks, All time); a point at every session. Best e1RM per lift in the window,
  // sets over 10 reps counted as 10, scored at that session's trend weight.
  // ----- 2.78: one period for the Lifts tab (Is it working? sits above it and always looks at 4 weeks) -----
  var LW = [['session', 'Last session'], ['cycle', 'Last cycle'], ['w4', 'Last 4 weeks'], ['w12', 'Last 3 months'], ['all', 'All time']];
  function liftWin() { return LW.some(function (k) { return k[0] === S.liftWin; }) ? S.liftWin : 'w4'; }
  function lwName(win) { return LW.filter(function (k) { return k[0] === win; })[0][1]; }
  function lwDone(st) { return st.ws.filter(function (w) { return !w.partial; }); }
  function lwFrom(st, win) { // first day in the period
    win = win || liftWin(); var t = todayISO();
    if (win === 'all') return '0000-00-00';
    if (win === 'w4') return addDays(t, -27);
    if (win === 'w12') return addDays(t, -83);
    var ws = lwDone(st), w = ws[Math.max(0, ws.length - (win === 'session' ? 1 : planN()))];
    return w ? w.date : t;
  }
  function lwSpan(st, win) {
    var ws = lwDone(st), from = lwFrom(st, win), last = ws[ws.length - 1];
    if (!last) return '';
    if (win === 'session') return esc(last.label || '') + (last.label ? ' · ' : '') + fmtShort(last.date);
    if (win === 'cycle') { var n = Math.min(planN(), ws.length), f = ws[ws.length - n]; return esc(f.label && last.label ? f.label + '–' + last.label : n + ' sessions') + ' · from ' + fmtShort(f.date); }
    if (win === 'all') return 'since ' + fmtShort(ws[0].date);
    return fmtShort(from) + ' – today';
  }
  function lwChg(win) { return { session: 'vs the session before', cycle: 'this cycle', w4: 'in 4 weeks', w12: 'in 3 months', all: 'since you started' }[win]; }
  function liftWinBar(st) {
    var win = liftWin(), on = win !== 'w4', nm = lwName(win);
    return '<div class="scopebar active lwbar">' + (on ? '<span class="fchip">' : '') + '<button type="button" class="pick small' + (on ? ' on' : '') + '" data-act="liftWinPick" aria-label="Period: ' + nm + '. Change"><span>' + nm + '</span>' + I.down + '</button>' + (on ? fx('liftWinReset', 'period') + '</span>' : '') +
      '<span class="hint num lwsub">' + lwSpan(st, win) + '</span></div>';
  }
  function bigBestIn(st, b, from) { // best e1RM for a big lift inside the period
    if (from <= '0000-00-00') return st.lvl[b] && st.lvl[b].best || null;
    var best = null;
    st.ws.forEach(function (w) { if (w.partial || w.date < from) return; w.entries.forEach(function (e) { if (bigOf(e.ex, st.EX[e.ex]) !== b) return; e.sets.forEach(function (s) { var ev = e1(s.w, s.r); if (ev && (!best || ev > best.e1)) best = { e1: ev, w: w, s: s }; }); }); });
    return best;
  }
  function recIn(st, from) { // records as in gymStats, but only from sets inside the period
    if (from <= '0000-00-00') return st.rec;
    var out = {};
    st.ws.forEach(function (w) { if (w.date < from) return; w.entries.forEach(function (e) { var x = st.EX[e.ex]; if (!x) return; e.sets.forEach(function (s) {
      var v = x.hold === 'body' ? null : e1(s.w, s.r), r = out[e.ex];
      var better = !r ? true : v != null ? (r.v == null || v > r.v + 1e-9) : r.v != null ? false : x.hold === 'body' ? s.r > r.s.r : (s.w > r.s.w || (s.w === r.s.w && s.r > r.s.r));
      if (better) out[e.ex] = { v: v, s: s, w: w };
    }); }); });
    return out;
  }
  function winTest(win, ws, k, N) {
    var w = ws[k], n = dn(w.date);
    if (win === 'session') return function (q) { return q.w === w; };
    if (win === 'cycle') { var set = new Set(ws.slice(Math.max(0, k - N + 1), k + 1)); return function (q) { return set.has(q.w); }; }
    if (win === 'w4') return function (q) { return q.n <= n && q.n > n - 28; };
    if (win === 'w12') return function (q) { return q.n <= n && q.n > n - 84; };
    return function (q) { return q.n <= n; };
  }
  function dotsWin() { return liftWin(); } // 2.78: the Lifts period
  function dotsSeries(st, win) {
    win = win || dotsWin();
    var sex = dotsSex(), bigs = dotsBigs(st), keys = ['squat', 'bench', 'deadlift']; if (!sex || keys.some(function (k) { return !bigs[k]; })) return { pts: [], bigs: bigs };
    var sets = [];
    st.ws.forEach(function (w) { if (w.partial) return; w.entries.forEach(function (e) { var b = bigOf(e.ex, st.EX[e.ex]); if (!b || bigs[b] !== e.ex) return; e.sets.forEach(function (s) { var v = s.w > 0 && e1(s.w, s.r) ? e1(s.w, Math.min(s.r, DOTS_REPS)) : null; if (v) sets.push({ n: dn(w.date), d: w.date, big: b, e: v, capped: s.r > DOTS_REPS, w: w, s: s }); }); }); });
    var ws = st.ws.filter(function (w) { return !w.partial; }).slice().sort(function (u, v) { return u.date < v.date ? -1 : u.date > v.date ? 1 : 0; }), N = planN();
    var first = sets.reduce(function (m, q) { return !m || q.d < m ? q.d : m; }, null);
    var pts = ws.filter(function (w) { return first && w.date >= first; }).map(function (w) {
      var test = winTest(win, ws, ws.indexOf(w), N), parts = {}, miss = [];
      keys.forEach(function (k) { var best = sets.filter(function (q) { return q.big === k && test(q); }).reduce(function (m, q) { return !m || q.e > m.e ? q : m; }, null); if (best) parts[k] = best; else miss.push(k); });
      var bw = bwOn(w.date), tot = miss.length ? null : parts.squat.e + parts.bench.e + parts.deadlift.e;
      return { d: w.date, w: w, parts: parts, miss: miss, bw: bw, tot: tot, v: tot != null && bw ? dotsOf(tot, bw, sex) : null };
    });
    var from = lwFrom(st, win); pts = pts.filter(function (p) { return p.d >= from; }); // the chart shows the period; each point still takes the best set from the same length of time before it
    return { pts: pts, bigs: bigs, win: win, N: N };
  }
  function chgTxt(c, base, unit, since, dp) { var r = dp ? c : Math.round(c); if (Math.abs(r) < (dp ? 0.05 : 1)) return ''; return '<span class="num ' + (c > 0 ? 'up' : 'dn') + '">' + (c > 0 ? '↑ ' : '↓ ') + (dp ? f1(Math.abs(c)) : thou(Math.abs(c))) + (unit || '') + (base ? ' (' + pctTxt(c / base * 100) + ')' : '') + ' since ' + fmtShort(since) + '</span>'; }
  // The big-three total as a bodyweight multiple, against the Benchmarks multiples added up (men's: 2.25, 3.5, 4.5, 6, 7.5)
  function totLevel(tot, bw) {
    if (!stdOn() || !bw) return null;
    var m = [0, 1, 2, 3, 4].map(function (k) { return stdMult('squat', k) + stdMult('bench', k) + stdMult('deadlift', k); }), r = tot / bw, i = -1;
    m.forEach(function (v, k) { if (r >= v - 1e-9) i = k; });
    return { r: r, i: i, next: i < 4 ? { name: LEVELS[i + 1], mult: m[i + 1], kg: m[i + 1] * bw - tot } : null };
  }
  // 2.87: level colours. The whole app takes the colour of your bodyweight-total level (gym on); gym off = Starting
  var LVK = ['start', 'blue', 'purple', 'green', 'red', 'silver'], LVNAME = ['Starting', 'Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite'], LVCOL = ['no colour', 'blue', 'purple', 'jungle green', 'blood orange', 'silver'];
  function lastBest(st, b) { // best set of the most recent session with this lift
    for (var i = st.ws.length - 1; i >= 0; i--) { var w = st.ws[i], best = null; if (w.partial) continue;
      w.entries.forEach(function (e) { if (bigOf(e.ex, st.EX[e.ex]) !== b) return; e.sets.forEach(function (s) { var v = e1(s.w, s.r); if (v && (!best || v > best.e1)) best = { e1: v, w: s.w, r: s.r, date: w.date }; }); });
      if (best) return best; }
    return null;
  }
  var lvMemo = { key: null, v: null };
  function lvNow() { // cached: only recalculated when workouts, weigh-ins, the benchmark set or the day change
    var ws = S.training && S.training.workouts || [], lw = ws[ws.length - 1];
    var key = [S.gym ? 1 : 0, S.gymStd, ws.length, lw ? lw.id + lw.date + (lw.end || '') : '', S.weights.length, S.weights.reduce(function (x, w) { return x + w.kg; }, 0).toFixed(2), todayISO()].join('|');
    if (lvMemo.key !== key) lvMemo = { key: key, v: lvCalc() };
    return lvMemo.v;
  }
  function lvCalc() { // current level 0–5: each lift's best e1RM in the last 8 weeks (else its last session), against today's trend weight
    if (!S.gym || !hasWorkouts() || !stdOn()) return { i: 0 };
    var now = bwNow(); if (now == null) return { i: 0 };
    var st = gymStats(), from = addDays(todayISO(), -56), tot = 0, parts = {}, ok = true;
    ['squat', 'bench', 'deadlift'].forEach(function (b) { var best = bigBestIn(st, b, from) || lastBest(st, b); if (!best) { ok = false; return; } parts[b] = best.e1; tot += best.e1; });
    if (!ok) return { i: 0 };
    var L = totLevel(tot, now), M = [0, 1, 2, 3, 4].map(function (k) { return stdMult('squat', k) + stdMult('bench', k) + stdMult('deadlift', k); });
    return { i: L.i + 1, x: tot / now, th: L.i >= 0 ? M[L.i] : null, next: L.next, parts: parts };
  }
  var lvHold = null, lvCur = { i: 0 };
  function applyLevel() {
    lvCur = lvNow(); var cur = lvCur.i;
    if (S.ui.lvPick != null && S.ui.lvPick > cur) { S.ui.lvPick = null; save(); } // dropped below a picked colour: back to automatic
    if (S.gym) {
      var was = S.ui.lvAnn == null ? 0 : S.ui.lvAnn;
      if (cur > was && lvHold == null) { // level up: announce in the new colour, then sweep the app into it
        lvHold = S.ui.lvPick != null ? S.ui.lvPick : was;
        pop('lv', 'New level · Terrapin is now ' + LVCOL[cur], LVNAME[cur], x2(lvCur.th) + ' bodyweight total · you’re at ' + x2(lvCur.x), { level: LVK[cur], long: true, done: function () { lvHold = null; applyLevelAttr(); } });
      }
      if (cur !== was) { S.ui.lvAnn = cur; save(); }
    }
    applyLevelAttr();
  }
  function applyLevelAttr() {
    var cur = lvCur.i, idx = lvHold != null ? lvHold : S.ui.lvPick != null ? S.ui.lvPick : cur;
    document.documentElement.setAttribute('data-level', LVK[S.gym ? idx : 0]);
  }
  function bandsGroup() {
    var L = bandsAll(), raw = S.gymBands || BAND_PRESET;
    return '<div class="group"><span class="lbl">Assistance bands</span><div class="blist">' + L.map(function (b) { return '<button type="button" class="brow" data-act="bandEdit" data-v="' + raw.indexOf(b) + '">' + bandSw(b) + '<span class="n">' + esc(b.n) + (b.mm ? ' <small class="num">' + b.mm + ' mm</small>' : '') + '</span><span class="num h">' + numFmt(b.lo) + '–' + numFmt(b.hi) + ' kg help</span></button>'; }).join('') + '</div>' +
      '<div class="blinks"><button type="button" class="linkbtn" data-act="bandEdit">' + I.plus + 'Add a band</button>' + (S.gymBands ? '<button type="button" class="linkbtn" data-act="bandReset">Reset to Jordan bands</button>' : '') + '</div>' +
      '<p class="hint">Help is from slight stretch to full stretch, from the maker’s chart. Terrapin uses the middle as its estimate, to put your bands in order, suggest the next lighter one and chart pull-ups and dips. Preset: Jordan Power Bands.</p></div>';
  }
  function bandSheet(i) {
    var raw = (S.gymBands || BAND_PRESET).map(function (b) { return Object.assign({}, b); }), b = i == null ? { n: '', lo: '', hi: '', c: BAND_COLS[0] } : raw[i];
    var cols = BAND_COLS.map(function (c) { return '<button type="button" class="bcol" data-col="' + c + '" aria-pressed="' + (c === b.c) + '" style="background:' + c + '" aria-label="Colour"></button>'; }).join('');
    var html = '<div class="field"><label class="lab" for="b-n">Name</label><input id="b-n" class="text" type="text" maxlength="20" value="' + esc(b.n) + '" placeholder="e.g. Purple"></div>' +
      '<div class="field"><span class="lab">Help, kg</span><div class="bhelp"><input id="b-lo" class="text num" inputmode="decimal" value="' + (b.lo === '' ? '' : numFmt(b.lo)) + '" aria-label="Least help"><span>to</span><input id="b-hi" class="text num" inputmode="decimal" value="' + (b.hi === '' ? '' : numFmt(b.hi)) + '" aria-label="Most help"></div><p class="hint">From the maker’s chart: slight stretch to full stretch.</p></div>' +
      '<div class="field"><span class="lab">Colour</span><div class="bcols">' + cols + '</div></div>';
    sheet(i == null ? 'Add a band' : 'Edit band', html, { ok: 'Save', alt: i == null ? null : 'Delete band', onAlt: function () { raw.splice(i, 1); S.gymBands = raw; save(); render(); },
      check: function (bk) { var n = bk.querySelector('#b-n').value.trim(), lo = +bk.querySelector('#b-lo').value, hi = +bk.querySelector('#b-hi').value; if (!n || !(lo >= 0) || !(hi > 0) || hi < lo) { toast('Add a name and the help range', 'err'); return false; } return true; },
      onOk: function (bk) { var nb = { n: bk.querySelector('#b-n').value.trim(), lo: +bk.querySelector('#b-lo').value, hi: +bk.querySelector('#b-hi').value, c: (bk.querySelector('.bcol[aria-pressed="true"]') || {}).dataset ? bk.querySelector('.bcol[aria-pressed="true"]').dataset.col : b.c }; if (b.mm) nb.mm = b.mm; if (i == null) raw.push(nb); else raw[i] = nb; S.gymBands = raw; save(); render(); } });
    var sh = document.querySelector('.sheet-back:last-of-type'); if (sh) sh.addEventListener('click', function (e) { var c = e.target.closest('.bcol'); if (!c) return; sh.querySelectorAll('.bcol').forEach(function (z) { z.setAttribute('aria-pressed', String(z === c)); }); });
  }
  function levelPicker() {
    var cur = lvCur.i, pick = S.ui.lvPick, auto = pick == null;
    var sw = LVK.map(function (k, i) {
      var on = auto ? i === cur : pick === i, lock = i > cur; // the colour in use is always marked
      return '<button type="button" class="lvpick' + (on ? ' on' : '') + (lock ? ' lock' : '') + '" data-act="lvPick" data-v="' + i + '"' + (lock ? ' disabled' : '') + ' aria-pressed="' + on + '"><span class="lvsw" data-level="' + k + '"></span><span class="n">' + LVNAME[i] + '</span></button>';
    }).join('');
    return '<div class="group"><div class="lrow"><span class="lbl">Colour</span>' + seg('lvAuto', [['1', 'My level'], ['0', 'Choose']], auto ? '1' : '0') + '</div>' +
      '<div class="lvgrid">' + sw + '</div>' +
      '<p class="hint">' + (cur ? 'You’re ' + LVNAME[cur] + ' (' + x2(lvCur.x) + ' bodyweight total), so Terrapin is ' + LVCOL[cur] + '. ' : 'Log a squat, bench and deadlift to earn your first colour. ') +
      'Colours follow your bodyweight total over the last 8 weeks; you can choose any level you currently hold.</p></div>';
  }
  function totLine(tot, bw) {
    var L = totLevel(tot, bw), x = '<b class="bwx">' + x2(tot / bw) + '</b> bodyweight total';
    if (!L) return x;
    return x + (L.i >= 0 ? ' · <b class="bwx">' + LEVELS[L.i] + '</b>' : '') + (L.next ? ' · ' + L.next.name + ' at ' + numFmt(L.next.mult) + '×, <b class="num">' + Math.ceil(L.next.kg) + ' kg</b> to go' : '');
  }
  // DOTS markers: informal round numbers where published guides most often put their bands (see the DOTS page for how they were chosen)
  var DOTS_MARKS = { m: [200, 300, 400, 450, 500], f: [125, 225, 325, 375, 425] }, DOTS_MARK_NAMES = ['Past the beginner stage', 'Serious lifter', 'National level', 'Elite', 'World class'];
  function dotsMark(v, bw, tot, sex) {
    var M = DOTS_MARKS[sex === 'f' ? 'f' : 'm'], i = -1; M.forEach(function (x, k) { if (v >= x) i = k; });
    var nx = i < M.length - 1 ? { v: M[i + 1], name: DOTS_MARK_NAMES[i + 1], kg: dotsTotalFor(M[i + 1], bw, sex) - tot } : null;
    return { i: i, M: M, cur: i >= 0 ? { v: M[i], name: DOTS_MARK_NAMES[i] } : null, next: nx };
  }
  function markLine(p, sex) {
    var k = dotsMark(p.v, p.bw, p.tot, sex);
    return (k.cur ? 'Past <b class="num">' + k.cur.v + '</b> · ' + k.cur.name.toLowerCase() + (k.next ? '. ' : '') : '') + (k.next ? 'Next: <b class="num">' + k.next.v + '</b> · ' + k.next.name.toLowerCase() + ', about <b class="num">' + Math.ceil(k.next.kg) + ' kg</b> on your total' : '');
  }
  function dotsSum(p) { return 'Squat ' + numFmt(Math.round(p.parts.squat.e)) + ' + bench ' + numFmt(Math.round(p.parts.bench.e)) + ' + deadlift ' + numFmt(Math.round(p.parts.deadlift.e)) + ' = ' + numFmt(Math.round(p.tot)) + ' kg at ' + f1(p.bw) + ' kg'; }
  function dotsCard(st) {
    var bigs = dotsBigs(st); if (!bigs.squat && !bigs.bench && !bigs.deadlift) return '';
    var h = '<section class="card dotscard"><div class="mhead"><h2 class="section-title">Big three</h2><span class="hint">estimated DOTS' + '</span></div>';
    if (!dotsSex()) return h + '<p class="hint">DOTS scores your squat, bench and deadlift total for your bodyweight, so you can see strength for your size in one number. Men’s and women’s formulas differ: which should Terrapin use?</p><div class="choice row2"><button type="button" class="btn secondary" data-act="dotsSex" data-v="m">Men’s</button><button type="button" class="btn secondary" data-act="dotsSex" data-v="f">Women’s</button></div></section>';
    var miss = ['squat', 'bench', 'deadlift'].filter(function (k) { return !bigs[k]; });
    if (miss.length) return h + '<p class="hint">Needs all three lifts. No ' + listAnd(miss.map(function (k) { return BIG[k].toLowerCase(); })) + ' in your log yet.</p></section>';
    var D = dotsSeries(st), pts = D.pts.filter(function (p) { return p.v != null; }), last = D.pts[D.pts.length - 1];
    if (!last) return '';
    if (last.v == null && !pts.length) return h + '<button type="button" class="dotsbody" data-act="openDots"><span class="dl"><span class="hint">' + (last.miss.length ? 'No ' + listAnd(last.miss.map(function (k) { return BIG[k].toLowerCase(); })) + ' in ' + p4pWinTxt(D.win, D.N).replace('to that day', 'to your latest session').replace('up to that day', 'so far').replace('that session', 'your latest session') + '. Pick a longer period above.' : 'Needs a weigh-in around your latest session.') + '</span></span>' + I.fwd + '</button></section>';
    var lv = pts[pts.length - 1], first = pts[0];
    h += '<button type="button" class="dotsbody" data-act="openDots"><span class="dl"><span class="dbig"><b class="num">≈' + Math.round(lv.v) + '</b><span class="u">DOTS</span>' + (pts.length > 1 ? chgTxt(lv.v - first.v, first.v, '', first.d) : '') + '</span>' +
      '<span class="hint num">' + markLine(lv, dotsSex()) + '</span><span class="hint num">' + dotsSum(lv) + '</span><span class="hint num">' + totLine(lv.tot, lv.bw) + '</span>' + (last.v == null ? '<span class="hint">No newer score: no ' + listAnd(last.miss.map(function (k) { return BIG[k].toLowerCase(); })) + ' in the window since ' + fmtShort(lv.d) + '.</span>' : '') + '</span>' + sparkline(pts.slice(-12)) + I.fwd + '</button>';
    return h + '</section>';
  }
  function viewDots(st) {
    var D = dotsSeries(st), sex = dotsSex(), pts = D.pts.filter(function (p) { return p.v != null; }), kg = S.ui.dotsUnit === 'kg';
    var h = '<header class="head"><button type="button" class="iconbtn" data-act="closeSess" aria-label="Back">' + I.back + '</button><div class="head-titles grow"><span class="eyebrow">Big three</span><h1 class="title">Estimated DOTS</h1></div></header>';
    var winChips = ''; h += liftWinBar(st);
    if (!pts.length) return h + '<section class="card">' + winChips + '<p class="hint gnote">No point yet where squat, bench and deadlift all have a set in ' + p4pWinTxt(D.win, D.N) + '. ' + (D.win === 'session' ? 'Session only works if you do all three on the same day; try Last cycle.' : 'Try a longer period.') + '</p></section>';
    var run = 0, cp = pts.map(function (p) { var v = kg ? p.tot : p.v, pr = v > run + 1e-9; if (pr) run = v; return { d: p.d, v: kg ? v : (v / pts[0].v - 1) * 100, pr: pr, src: p }; });
    var last = pts[pts.length - 1], first = pts[0];
    h += '<section class="card"><div class="mhead"><h2 class="section-title">' + (kg ? 'Big-three total' : 'Strength for your size') + '</h2><div class="unitsw" role="group" aria-label="Show"><button type="button" class="' + (kg ? '' : 'on') + '" aria-pressed="' + !kg + '" data-act="dotsUnit" data-v="dots">DOTS</button><button type="button" class="' + (kg ? 'on' : '') + '" aria-pressed="' + kg + '" data-act="dotsUnit" data-v="kg">Total kg</button></div></div>' + winChips +
      '<div class="gstat">' + (!kg && pts.length > 1 ? '<div class="gpair"><div><b class="num">≈' + Math.round(last.v) + '</b><span class="u">DOTS</span></div><div><b class="num">' + pctTxt((last.v / first.v - 1) * 100) + '</b><span class="u">since ' + fmtShort(first.d) + '</span></div></div>' +
        '<p class="hint num">' + (Math.abs(last.v - first.v) >= 0.5 ? (last.v > first.v ? '↑ ' : '↓ ') + Math.round(Math.abs(last.v - first.v)) + ' points since ' + fmtShort(first.d) : 'No change since ' + fmtShort(first.d)) + '</p>' :
        '<div class="gstat-line"><b class="num">' + (kg ? numFmt(Math.round(last.tot)) : '≈' + Math.round(last.v)) + '</b><span class="u">' + (kg ? 'kg, e1RM total' : 'estimated DOTS') + '</span>' +
      (pts.length > 1 ? (kg ? chgTxt(last.tot - first.tot, first.tot, ' kg', first.d) : chgTxt(last.v - first.v, first.v, '', first.d)) : '') + '</div>') +
      (kg ? '' : '<p class="hint num">' + markLine(last, sex) + '.</p>') + '<p class="hint">' + dotsSum(last) + ', ' + fmtDay(last.d, true) + '.</p><p class="hint">Best set of each lift from ' + p4pWinTxt(D.win, D.N) + '.</p></div>' + strengthChart(cp, false, null, kg ? function (v) { return numFmt(Math.round(v)) + ' kg'; } : function (v) { return pctTxt(v); }, function (p) { var q = p.src; return '<b>' + fmtDay(q.d, true) + '</b>' + (kg ? '<span>Total <b class="num">' + numFmt(Math.round(q.tot)) + ' kg</b></span><span class="num">≈' + Math.round(q.v) + ' DOTS</span>' : '<span><b class="num">≈' + Math.round(q.v) + '</b> DOTS · ' + pctTxt((q.v / first.v - 1) * 100) + '</span><span class="num">' + numFmt(Math.round(q.tot)) + ' kg at ' + f1(q.bw) + ' kg</span>') + (q === first || !kg ? '' : '<span class="num">' + pctTxt((q.tot / first.tot - 1) * 100) + ' since ' + fmtShort(first.d) + '</span>'); }, null, kg ? {} : (function () { var k = dotsMark(last.v, last.bw, last.tot, sex), P = function (v) { return (v / first.v - 1) * 100; }; return { marks: k.M.map(function (v) { return { v: P(v), t: String(v) }; }), extend: k.next ? [P(k.next.v)] : [], ax: function (v) { return (v > 0 ? '+' : '') + numFmt(v) + '%'; }, neg: true, zero: 'Where you started', left: function (v) { return String(Math.round(first.v * (1 + v / 100))); } }; })()) +
      '<p class="hint gnote">' + (kg ? 'Your best e1RMs added together. Your weight isn’t taken into account here; switch to DOTS to see strength for your size.' : 'DOTS on the left, change since ' + fmtShort(first.d) + ' on the right: the same line in two units. Each point uses your best e1RM for each lift from ' + p4pWinTxt(D.win, D.N) + ', scored against your trend weight. While you gain weight, DOTS rises more slowly than your total: that gap is size, not lost strength.') + '</p></section>';
    // what it's made of, today
    h += '<section class="card"><h2 class="section-title">Your latest score is made of</h2><div class="dparts">' + ['squat', 'bench', 'deadlift'].map(function (k) {
      var q = last.parts[k], x = st.EX[D.bigs[k]];
      return '<button type="button" class="sess" data-act="openEx" data-id="' + esc(D.bigs[k]) + '"><span class="mid"><b>' + esc(x.name) + '</b><span>' + numFmt(q.s.w) + ' kg × ' + q.s.r + ', ' + fmtShort(q.d) + (q.w.label ? ' · ' + esc(q.w.label) : '') + (q.capped ? ' · counted as ' + DOTS_REPS : '') + '</span></span><span class="num rt">' + numFmt(Math.round(q.e)) + ' kg' + I.fwd + '</span></button>';
    }).join('') + '<div class="sess dtotal"><span class="mid"><b>Total at ' + f1(last.bw) + ' kg trend weight</b></span><span class="num rt">' + numFmt(Math.round(last.tot)) + ' kg</span></div></div>';
    var goal = S.profile && S.profile.target;
    if (goal && Math.abs(goal - last.bw) >= 0.5) h += '<p class="hint">At your goal weight of ' + numFmt(goal) + ' kg, the same score needs a ' + numFmt(Math.round(dotsTotalFor(last.v, goal, sex))) + ' kg total.</p>';
    h += '</section>';
    var MK = dotsMark(last.v, last.bw, last.tot, sex);
    var ck = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>', lk = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/></svg>';
    h += '<section class="card"><h2 class="section-title">DOTS markers</h2><p class="hint">Informal round numbers, not official ranks.</p><div class="mlist">' + MK.M.map(function (v, k) {
      var hit = pts.filter(function (p) { return p.v != null && p.v >= v; })[0], on = !!hit, nx = !on && MK.next && MK.next.v === v;
      return '<div class="mrow' + (on ? '' : ' off') + (nx ? ' nextup2' : '') + '"><span class="mtick">' + (on ? ck : lk) + '</span><span class="mtx"><b>' + DOTS_MARK_NAMES[k] + '</b><span>' + (on ? 'First on ' + fmtShort(hit.d) : nx ? '<b>about ' + Math.ceil(MK.next.kg) + ' kg</b> more on your total at today’s weight' : 'About ' + numFmt(Math.round(dotsTotalFor(v, last.bw, sex))) + ' kg total at your weight') + '</span></span><span class="mw num">' + v + '</span></div>';
    }).join('') + '</div><p class="hint gnote"><b>How these were chosen.</b> There are no official DOTS bands. We compared twelve published DOTS guides and took, for each step, the value they most often agree on: around 200 to leave the beginner stage, 300 for a serious lifter, 400 for national level, 450 for elite and 500 for world class (where the median and the most common value differed, we rounded to the most common round number). Only two guides give women’s figures, about 50 and about 100 points lower; we used the average, 75 lower (125, 225, 325, 375, 425), so treat those as rougher still.</p>' +
      '<p class="hint gnote">The bands are somewhat arbitrary and the guides disagree by up to 100 points. DOTS is calibrated to competitive lifters, so these sit higher than Terrapin’s Benchmarks: don’t expect the two to use the same words at the same time. Yours is estimated from training sets, not tested maxes.</p></section>';
    h += '<section class="card"><h2 class="section-title">How is this worked out?</h2>' +
      '<p class="hint">DOTS is the score powerlifting federations use to compare lifters of different bodyweights. It divides your squat + bench + deadlift total by a curve fitted to how strength grows with size, so a heavier lifter needs a bigger total for the same score.</p>' +
      '<p class="hint">Terrapin’s version is an <b>estimate</b>. Competitions use real one-rep maxes; this uses your best e1RM for each lift in the window you choose (Session, Cycle, 4 weeks or All time). Sets over ' + DOTS_REPS + ' reps count as if you’d stopped at ' + DOTS_REPS + ', because estimates from high-rep sets run high. Your weight is your smoothed trend, not the day’s weigh-in.</p>' +
      '<p class="hint">If a lift has no set in the window, there’s no score for that point rather than an out-of-date one. Uses the ' + (sex === 'f' ? 'women’s' : 'men’s') + ' formula.</p></section>';
    return h;
  }
  // ----- The typical lift over a time span ("Is it working?"). The lifts are fixed at the start (every lift done at least twice in
  // the span); each starts at 0% and moves when you repeat it, against its first time in the span. The line is the middle lift
  // at each session, so its last point is the headline.
  function med(a) { if (!a.length) return null; a = a.slice().sort(function (u, v) { return u - v; }); var k = a.length >> 1; return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; }
  function sizeLine(st, from) {
    var today = dn(todayISO()), inWin = function (q) { var n = dn(q.d); return n > from && n <= today && !q.w.partial; };
    var lifts = Object.keys(st.series).map(function (id) {
      var x = st.EX[id]; if (!x || x.hold === 'body') return null;
      var pts = st.series[id].filter(inWin); if (pts.length < 2 || pts[0].d === pts[pts.length - 1].d) return null;
      var a0 = pts[0], z = pts[pts.length - 1], b0 = a0.bw || bwOn(a0.d), b1 = z.bw || bwOn(z.d);
      return { id: id, x: x, pts: pts, a0: a0, z: z, b0: b0, p: z.v / a0.v - 1, a: b0 && b1 ? z.v / a0.v * Math.pow(b0 / b1, ADJ_EXP) - 1 : null };
    }).filter(Boolean);
    var ws = st.ws.filter(function (w) { var n = dn(w.date); return !w.partial && n > from && n <= today; }).slice().sort(function (u, v) { return u.date < v.date ? -1 : u.date > v.date ? 1 : 0; });
    var cur = {}; lifts.forEach(function (l) { cur[l.id] = { p: 0, a: 0 }; });
    var pts = ws.map(function (w) {
      lifts.forEach(function (l) { l.pts.forEach(function (q) { if (q.w !== w) return; var bw = q.bw || bwOn(q.d); cur[l.id].p = q.v / l.a0.v - 1; cur[l.id].a = l.b0 && bw ? q.v / l.a0.v * Math.pow(l.b0 / bw, ADJ_EXP) - 1 : cur[l.id].p; }); });
      return { d: w.date, w: w, p: med(lifts.map(function (l) { return cur[l.id].p; })) * 100, v: med(lifts.map(function (l) { return cur[l.id].a; })) * 100, bw: bwOn(w.date) };
    });
    lifts.sort(function (u, v) { return (v.a == null ? v.p : v.a) - (u.a == null ? u.p : u.a); });
    return { pts: lifts.length ? pts : [], lifts: lifts };
  }
  function pctTxt(v) { var r = Math.round(v); return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r) + '%'; }
  // ----- P4P total: your best P4P for each chosen exercise in a window, added up. Sets of up to 10 reps first, as DOTS. -----
  var P4P_WINS = [['session', 'Session'], ['cycle', 'Cycle'], ['w4', '4 weeks'], ['w12', '3 months'], ['all', 'All time']], P4P_REPS = 10;
  function thou(v) { return Math.round(v).toLocaleString('en-GB'); }
  function planN() { var T = training(); return T.plan && T.plan.workouts && T.plan.workouts.length || 3; }
  function p4pData(st) { // every usable set of every exercise, as P4P at that day's trend weight
    var out = {};
    st.ws.forEach(function (w) { if (w.partial) return; var bw = bwOn(w.date); if (!bw) return; w.entries.forEach(function (e) { var x = st.EX[e.ex]; if (!x || x.hold === 'body') return; e.sets.forEach(function (s) { var v = e1(s.w, Math.min(s.r, P4P_REPS)); if (v && e1(s.w, s.r)) (out[e.ex] = out[e.ex] || []).push({ n: dn(w.date), d: w.date, w: w, s: s, e: v, p: p4p(v, bw), bw: bw, capped: s.r > P4P_REPS }); }); }); });
    return out;
  }
  function p4pPlanIds(st, data) {
    var T = training(), ids = [], seen = {};
    (T.plan ? T.plan.workouts : []).forEach(function (pw) { (pw.slots || []).forEach(function (sl) { if (!seen[sl.ex] && data[sl.ex]) { seen[sl.ex] = 1; ids.push(sl.ex); } }); });
    return ids.length ? ids : Object.keys(data);
  }
  function p4pIds(st, data) { var sel = Array.isArray(S.p4pSel) ? S.p4pSel.filter(function (id) { return data[id]; }) : null; return sel && sel.length ? sel : p4pPlanIds(st, data); }
  function p4pWin() { return liftWin(); } // 2.78: the Lifts period
  function p4pSeries(st, win) {
    var data = p4pData(st), ids = p4pIds(st, data), N = planN();
    var ws = st.ws.filter(function (w) { return !w.partial && bwOn(w.date); }).slice().sort(function (u, v) { return u.date < v.date ? -1 : u.date > v.date ? 1 : 0; });
    var pts = ws.map(function (w, k) {
      var n = dn(w.date), inWin = win === 'session' ? function (q) { return q.w === w; } : win === 'cycle' ? (function () { var set = new Set(ws.slice(Math.max(0, k - N + 1), k + 1)); return function (q) { return set.has(q.w); }; })() : win === 'w4' || win === 'w12' ? function (q) { return q.n <= n && q.n > n - (win === 'w12' ? 84 : 28); } : function (q) { return q.n <= n; };
      var parts = {}, miss = [];
      ids.forEach(function (id) { var pool = (data[id] || []).filter(inWin); var b = pool.reduce(function (m, q) { return !m || q.p > m.p ? q : m; }, null); if (b) parts[id] = b; else miss.push(id); });
      var tot = miss.length ? null : ids.reduce(function (s, id) { return s + parts[id].p; }, 0);
      return { d: w.date, w: w, parts: parts, miss: miss, v: tot };
    }).filter(function (p) { return p.d >= lwFrom(st, win); });
    return { pts: pts, ids: ids, plan: !(Array.isArray(S.p4pSel) && S.p4pSel.length), N: N };
  }
  function p4pWinTxt(win, N) { return { session: 'that session', cycle: 'your last pass through the plan (' + N + ' sessions)', w4: 'the 4 weeks to that day', w12: 'the 3 months to that day', all: 'everything up to that day' }[win]; }
  function p4pCard(st) {
    var D = p4pSeries(st, p4pWin()), ok = D.pts.filter(function (p) { return p.v != null; }); if (!D.ids.length) return '';
    var h = '<section class="card dotscard p4pcard"><div class="mhead"><h2 class="section-title">P4P total</h2><span class="hint">' + D.ids.length + (D.ids.length === 1 ? ' exercise' : ' exercises') + '</span></div>';
    if (!ok.length) return h + '<button type="button" class="dotsbody" data-act="openP4p"><span class="dl"><span class="hint">Not every exercise has a set in ' + (p4pWin() === 'session' ? 'this session' : 'this period') + '. Pick a longer period above, or tap to choose fewer exercises.</span></span>' + I.fwd + '</button></section>';
    var last = ok[ok.length - 1], first = ok[0], ch = last.v - first.v;
    return h + '<button type="button" class="dotsbody" data-act="openP4p"><span class="dl"><span class="dbig"><b class="num">' + thou(last.v) + '</b><span class="u">P4P</span>' + (ok.length > 1 ? chgTxt(ch, first.v, '', first.d) : '') + '</span>' +
      '<span class="hint">' + (D.plan ? 'Your plan’s exercises' : 'Your chosen exercises') + ', best set of each, scored for your size' + '</span>' + '</span>' + sparkline(ok.slice(-12)) + I.fwd + '</button></section>';
  }
  var P4P_SH = [1, .78, .6, .46, .36, .28, .22, .17];
  function viewP4p(st) {
    var win = p4pWin(), D = p4pSeries(st, win), ok = D.pts.filter(function (p) { return p.v != null; }), lastAny = D.pts[D.pts.length - 1];
    var h = '<header class="head"><button type="button" class="iconbtn" data-act="closeSess" aria-label="Back">' + I.back + '</button><div class="head-titles grow"><span class="eyebrow">Pound-for-pound</span><h1 class="title">P4P total</h1></div></header>';
    h += liftWinBar(st) + '<section class="card"><div class="mhead"><button type="button" class="pick" data-act="p4pPick" aria-label="Exercises: ' + D.ids.length + '. Change"><span>' + (D.plan ? 'Your plan' : 'Your choice') + ' · ' + (D.ids.length === 1 ? esc(st.EX[D.ids[0]].name) : D.ids.length + ' exercises') + '</span>' + I.down + '</button></div>' +
      '';
    if (!ok.length) return h + '<p class="hint gnote">No point yet where every chosen exercise has a set in ' + p4pWinTxt(win, D.N) + '. ' + (win === 'session' ? 'Session only works for exercises you do on the same day; try Last cycle.' : 'Try a longer period, or fewer exercises.') + '</p></section>';
    var last = ok[ok.length - 1], first = ok[0], ch = last.v - first.v, stale = lastAny.v == null;
    h += '<div class="gstat">' + (ok.length > 1 ? '<div class="gpair"><div><b class="num">' + thou(last.v) + '</b><span class="u">P4P</span></div><div><b class="num">' + pctTxt(ch / first.v * 100) + '</b><span class="u">since ' + fmtShort(first.d) + '</span></div></div>' +
      '<p class="hint num">' + (Math.abs(ch) >= 1 ? (ch > 0 ? '↑ ' : '↓ ') + thou(Math.abs(ch)) + ' points since ' + fmtShort(first.d) : 'No change since ' + fmtShort(first.d)) + '</p>' : '<div class="gstat-line"><b class="num">' + thou(last.v) + '</b><span class="u">P4P total</span></div>') +
      '<p class="hint">Best set ' + (D.ids.length > 1 ? 'of each exercise ' : '') + 'from ' + p4pWinTxt(win, D.N) + ', ' + fmtDay(last.d, true) + '.' + (stale ? ' Since then: no ' + listAnd(lastAny.miss.map(function (id) { return esc(st.EX[id].name); })) + ' in the window, so no newer total.' : '') + '</p></div>';
    if (ok.length > 1) h += strengthChart(ok.map(function (p) { return { d: p.d, v: (p.v / first.v - 1) * 100, src: p }; }), false, null, function (v) { return pctTxt(v); }, function (p) { var q = p.src; return '<b>' + fmtDay(q.d, true) + (q.w.label ? ' · ' + esc(q.w.label) : '') + '</b><span>P4P <b class="num">' + thou(q.v) + '</b> · ' + pctTxt((q.v / first.v - 1) * 100) + '</span>'; }, null,
      { ax: function (v) { return (v > 0 ? '+' : '') + numFmt(v) + '%'; }, neg: true, zero: 'Where you started', left: function (v) { return thou(first.v * (1 + v / 100)); }, leftW: 44 }) +
      '<p class="hint gnote">P4P total on the left, change since ' + fmtShort(first.d) + ' on the right: the same line in two units.</p>';
    h += '<p class="hint gnote">Only your best set counts: more sets or sessions never add to it. Sets over ' + P4P_REPS + ' reps count as if you’d stopped at ' + P4P_REPS + ', because estimates from high-rep sets run high.</p></section>';
    // what it's made of
    var rows = D.ids.map(function (id) { return { id: id, q: last.parts[id] }; }).sort(function (u, v) { return v.q.p - u.q.p; });
    if (rows.length > 1) {
    h += '<section class="card"><h2 class="section-title">What it’s made of</h2><div class="p4pbar" aria-hidden="true">' + rows.map(function (r, i) { return '<i style="width:' + (r.q.p / last.v * 100).toFixed(2) + '%;opacity:' + P4P_SH[Math.min(i, P4P_SH.length - 1)] + '"></i>'; }).join('') + '</div>';
    var top2 = rows.slice(0, 2), share2 = (top2[0].q.p + (top2[1] ? top2[1].q.p : 0)) / last.v;
    h += '<p class="hint">' + listAnd(top2.map(function (r) { return esc(st.EX[r.id].name); })) + ' make' + (top2.length === 1 ? 's' : '') + ' up ' + Math.round(share2 * 100) + '% of your total: heavier lifts count for more in a total.</p><div class="dparts">' + rows.map(function (r, i) {
      return '<button type="button" class="sess" data-act="openEx" data-id="' + esc(r.id) + '"><span class="sw" style="opacity:' + P4P_SH[Math.min(i, P4P_SH.length - 1)] + '"></span><span class="mid"><b>' + esc(st.EX[r.id].name) + '</b><span>' + numFmt(r.q.s.w) + ' kg × ' + r.q.s.r + ', ' + fmtShort(r.q.d) + (r.q.w.label ? ' · ' + esc(r.q.w.label) : '') + (r.q.capped ? ' · counted as ' + P4P_REPS : '') + '</span></span><span class="num rt">' + thou(r.q.p) + ' <span class="hint">' + Math.round(r.q.p / last.v * 100) + '%</span>' + I.fwd + '</span></button>';
    }).join('') + '<div class="sess dtotal"><span class="mid"><b>Total</b></span><span class="num rt">' + thou(last.v) + '</span></div></div></section>';
    }
    h += '<section class="card"><h2 class="section-title">How is this worked out?</h2>' +
      '<p class="hint">Each exercise’s <b>P4P</b> is its best estimated one-rep max in the window, scaled to an average-weight ' + (dotsSex() === 'f' ? 'woman (' + ADJ_REF.f : 'man (' + ADJ_REF.m) + ' kg) using your trend weight that day, × 10. The total adds them up.</p>' +
      '<p class="hint"><b>Comparing with a friend</b> is fair when you both pick the same exercises, the same window and do them the same way, and you’re the same sex. Totals of different exercise lists can’t be compared.</p>' +
      '<p class="hint">If an exercise has no set in the window, there’s no total for that point rather than a misleadingly low one. Scores for one exercise are on its page, under “For your size”.</p></section>';
    return h;
  }
  function levelMini(st) {
    if (!stdOn()) return levelCard(st); // still asks men's or women's
    var now = bwNow(); if (now == null) return '';
    var bigs = msCounts(st).bigs.filter(function (b) { return st.lvl[b] && st.lvl[b].best; }); if (!bigs.length) return '';
    var from = lwFrom(st), all = bigs.map(function (b) { var best = bigBestIn(st, b, from); return { b: b, best: best, cur: best ? levelOf(best.e1, stdAt(b, now)) : null }; });
    return bmCard(st, all, now); // 2.79: led by the bodyweight total, the three lifts as its parts, DOTS in its own panel
  }
  // 2.79: Benchmarks led by the bodyweight total, the three lifts shown as its parts, DOTS in its own panel
  // 2.80: where Benchmarks started in this period: each big lift's best e1RM as of the first session in it (same look-back as
  // the P4P and DOTS charts' first point), and your weight that day. Last session: the session before.
  function bmBase(st) {
    var win = liftWin(), ws = lwDone(st), from = lwFrom(st, win), k = -1, i;
    if (win === 'session') k = ws.length - 2;
    else { for (i = 0; i < ws.length; i++) if (ws[i].date >= from) { k = i; break; } if (k === ws.length - 1) k = -1; } // one session in the period: nothing to compare yet
    if (k < 0 || !ws[k]) return null;
    var at = function (j) { var test = winTest(win, ws, j, planN()), best = {};
      ws.forEach(function (w) { if (!test({ w: w, n: dn(w.date) })) return; w.entries.forEach(function (e) { var b = bigOf(e.ex, st.EX[e.ex]); if (!b) return; e.sets.forEach(function (s) { var ev = e1(s.w, s.r); if (ev && (!best[b] || ev > best[b])) best[b] = ev; }); }); });
      return best; };
    var best = at(k);
    if (win !== 'session') for (i = k; i < ws.length - 1; i++) { var b2 = at(i); if (b2.squat && b2.bench && b2.deadlift) { k = i; best = b2; break; } } // start where all three have a set, like the DOTS chart's first point
    var bw = bwOn(ws[k].date);
    return bw ? { w: ws[k], bw: bw, best: best, txt: win === 'session' ? 'vs ' + (ws[k].label ? esc(ws[k].label) : 'the session before') : 'since ' + fmtShort(ws[k].date) } : null;
  }
  function bmChg(dx, big) { // a change in the multiple, two decimals
    var r = Math.round(dx * 100) / 100; if (Math.abs(r) < 0.01) return big ? '<span class="num flat">No change</span>' : '';
    return '<span class="num ' + (r > 0 ? 'up' : 'dn') + '">' + (r > 0 ? '↑ ' : '↓ ') + Math.abs(r).toFixed(2) + '×</span>';
  }
  function bmCard(st, all, now) {
    var B = bmBase(st);
    var M = [0, 1, 2, 3, 4].map(function (k) { return stdMult('squat', k) + stdMult('bench', k) + stdMult('deadlift', k); });
    var have = all.filter(function (r) { return r.cur; }), full = have.length === all.length && all.length === 3, per = liftWin() === 'all' ? 'ever' : 'in this period';
    var part = function (r) {
      if (!r.cur) return '<button type="button" class="bmpart off" data-act="openEx" data-id="' + esc(bigId(st, r.b)) + '"><span class="n">' + BIG[r.b] + '</span><b class="num v">–</b>' + I.fwd + '<span class="hint sub">Not in this period</span></button>';
      var nx = r.cur.i < 4 ? LEVELS[r.cur.i + 1] : null;
      var dc = B && B.best[r.b] ? bmChg(r.best.e1 / now - B.best[r.b] / B.bw) : '';
      return '<button type="button" class="bmpart" data-act="openEx" data-id="' + esc(bigId(st, r.b)) + '"><span class="n">' + BIG[r.b] + '</span><b class="num bwx v">' + x2(r.best.e1 / now) + '</b>' + I.fwd + (dc ? '<span class="dc">' + dc + '</span>' : '') + '<span class="hint sub">' + levelName(r.cur.i) + (nx ? ' · ' + nx + ' at ' + bwStep(stdMult(r.b, r.cur.i + 1)) : '') + '</span></button>';
    };
    var h = '<section class="card lvmini bm"><div class="mhead"><h2 class="section-title">Benchmarks</h2><span class="hint">best ' + per + '</span></div>';
    if (full) {
      var tot = all.reduce(function (s, r) { return s + r.best.e1; }, 0), x = tot / now, L = totLevel(tot, now);
      var frac = L.i < 0 ? x / M[0] : L.i < 4 ? (x - M[L.i]) / (M[L.i + 1] - M[L.i]) : 1;
      h += '<div class="bmtot"><span class="lvbadge">' + I.medal + '</span><span class="t"><span class="bmx"><b class="num">' + x2(x) + '</b><span class="u">bodyweight total</span></span><span class="bmlv">' + (L.i >= 0 ? LEVELS[L.i] : 'Not yet ' + LEVELS[0]) + '</span></span></div>' +
        '<div class="bmbar"><span class="mbar"><i style="width:' + (Math.max(0, Math.min(1, frac)) * 100).toFixed(1) + '%"></i></span><span class="hint num">' + (L.next ? L.next.name + ' at ' + numFmt(L.next.mult) + '× · <b class="num">' + Math.ceil(L.next.kg) + ' kg</b> to go on your total' : 'The top level') + '</span></div>';
      if (B && B.best.squat && B.best.bench && B.best.deadlift) { // 2.80: the change over the period, for your size and in kg
        var bt = B.best.squat + B.best.bench + B.best.deadlift, dkg = Math.round(tot - bt);
        h = h.replace('</span></span></div><div class="bmbar">', '</span><span class="bmchg">' + bmChg(x - bt / B.bw, true) + ' <span class="hint">' + B.txt + '</span>' + (dkg ? ' <span class="hint">·</span> <b class="num ' + (dkg > 0 ? 'up' : 'dn') + '">' + (dkg > 0 ? '+' : '−') + Math.abs(dkg) + ' kg</b> <span class="hint">on your total</span>' : '') + '</span></span></div><div class="bmbar">');
      }
    } else {
      h += '<div class="bmtot"><span class="lvbadge">' + I.medal + '</span><span class="t"><span class="bmlv">' + (have.length ? 'No total ' + per : 'Nothing ' + per) + '</span><span class="hint">' + (have.length ? 'Your total needs a squat, bench press and deadlift ' + per + '.' : 'No squat, bench press or deadlift ' + per + '.') + '</span></span></div>';
    }
    h += '<div class="bmparts"><span class="eyebrow">' + (full ? 'Made up of' : 'Your lifts') + '</span>' + all.map(part).join('') + '</div>';
    h += dotsPanel(st);
    h += '<p class="hint gnote">Your best e1RM ' + per + ' against today’s weight (' + f1(now) + ' kg). Levels you’ve reached stay on Trophies.</p>';
    return h + '</section>';
  }
  function dotsPanel(st) {
    var sex = dotsSex(), bigs = dotsBigs(st); if (!sex || !bigs.squat || !bigs.bench || !bigs.deadlift) return '';
    var D = dotsSeries(st), pts = D.pts.filter(function (q) { return q.v != null; }), lv = pts[pts.length - 1];
    if (!lv) return '';
    var k = dotsMark(lv.v, lv.bw, lv.tot, sex), first = pts[0];
    return '<button type="button" class="subcard dotsp" data-act="openDots"><span class="sc-l"><span class="sc-h"><span class="eyebrow">DOTS</span><span class="hint">how competition lifters compare</span></span>' +
      '<span class="sc-v"><b class="num">≈' + Math.round(lv.v) + '</b>' + (pts.length > 1 ? '<span class="num ' + (lv.v >= first.v ? 'up' : 'down') + '">' + (lv.v >= first.v ? '↑ ' : '↓ ') + Math.abs(Math.round(lv.v - first.v)) + '</span>' : '') + '</span>' +
      '<span class="hint num">' + (k.next ? 'Next marker <b class="num">' + k.next.v + '</b> (' + k.next.name.toLowerCase() + '), about <b class="num">' + Math.ceil(k.next.kg) + ' kg</b> more on your total' : k.cur ? k.cur.name : '') + '</span>' +
      '<span class="hint num">Your ' + numFmt(Math.round(lv.tot)) + ' kg total at ' + f1(lv.bw) + ' kg, scored by the powerlifting formula.</span></span>' + I.fwd + '</button>';
  }
  // ----- Is it working? Weight trend and strength over the last 4 weeks, read together -----
  var IW_DAYS = 28;
  function iwData(st, ws) {
    var today = dn(todayISO()), from = today - IW_DAYS, p = S.profile || {}, goal = p.goal || 'track';
    var o = { from: from, today: today, goal: goal, pace: p.pace };
    // weight: the same 4-week pace the weight screen shows (a line through your weigh-ins that one odd day can't tilt)
    var m = S.weights.length ? model() : null, inW = S.weights.filter(function (w) { var n = dn(w.d); return n > from && n <= today; }).map(function (w) { return dn(w.d); }).sort(function (x, y) { return x - y; });
    o.wDays = inW.length ? today - inW[0] : 0; o.wN = inW.length;
    o.wReady = !!(m && m.kcal != null && o.wDays >= 21 && inW.length >= 8);
    if (o.wReady) {
      o.rate = m.ratePerDay * 7;
      o.wPts = m.sr.filter(function (x) { return x.n > from; }).map(function (x) { return { v: x.t }; });
      var dir = goal === 'lose' ? -1 : goal === 'gain' ? 1 : 0, x = o.rate * (dir || 1), FLAT = 0.07;
      if (goal === 'maintain') o.W = Math.abs(o.rate) <= 0.1 ? 'on' : 'away';
      else if (goal === 'track') o.W = Math.abs(o.rate) < FLAT ? 'flat' : o.rate > 0 ? 'up' : 'down';
      else o.W = Math.abs(o.rate) < FLAT ? 'flat' : x < 0 ? 'away' : paceStatus(o.rate, m, p) === 'fast' ? 'fast' : 'on';
    }
    // strength: each exercise you've done at least twice in the window, latest e1RM against the first
    var sess = ws.filter(function (w) { var n = dn(w.date); return n > from && n <= today && !w.partial; });
    o.sN = sess.length;
    var lifts = [];
    Object.keys(st.series).forEach(function (id) {
      var x = st.EX[id]; if (!x || x.hold === 'body') return;
      var pts = st.series[id].filter(function (q) { var n = dn(q.d); return n > from && n <= today && !q.w.partial; });
      if (pts.length < 2 || pts[0].d === pts[pts.length - 1].d) return;
      var a0 = pts[0], z = pts[pts.length - 1], ch = (z.v - a0.v) / a0.v;
      lifts.push({ id: id, x: x, a: a0, z: z, ch: ch, n: pts.length, k: ch > 0.01 ? 'up' : ch < -0.01 ? 'down' : 'flat' });
    });
    lifts.sort(function (u, v) { return v.ch - u.ch; });
    o.lifts = lifts;
    o.sReady = sess.length >= 6 && lifts.length >= 3;
    if (lifts.length) {
      var cs = lifts.map(function (l) { return l.ch; }).sort(function (u, v) { return u - v; }), k = cs.length >> 1;
      o.typ = cs.length % 2 ? cs[k] : (cs[k - 1] + cs[k]) / 2;
      o.up = lifts.filter(function (l) { return l.k === 'up'; }).length; o.down = lifts.filter(function (l) { return l.k === 'down'; }).length;
      var ca = lifts.map(function (l) { var b0 = l.a.bw || bwOn(l.a.d), b1 = l.z.bw || bwOn(l.z.d); return b0 && b1 ? (1 + l.ch) * Math.pow(b0 / b1, ADJ_EXP) - 1 : null; }).filter(function (v) { return v != null; }).sort(function (u, v) { return u - v; });
      if (ca.length === lifts.length) { var k2 = ca.length >> 1; o.typAdj = ca.length % 2 ? ca[k2] : (ca[k2 - 1] + ca[k2]) / 2; }
      o.S = o.typ >= 0.01 && o.up > o.down ? 'up' : o.typ <= -0.01 && o.down > o.up ? 'down' : 'flat';
      // the sparkline: the same line as All your lifts over these 4 weeks (the middle lift at each session; its last point is the headline)
      o.sPts = sizeLine(st, from).pts.map(function (q) { return { v: q.p / 100 }; });
    }
    o.ready = o.sReady && (o.wReady || !S.weights.length);
    if (o.ready) o.v = iwVerdict(goal, o.wReady ? o.W : null, o.S);
    return o;
  }
  // [tone, verdict, one line]. Tones: good, warn, neutral
  function iwVerdict(goal, W, Sx) {
    var T = {
      gain: {
        'on up': ['good', 'On track', 'Gaining slowly and getting stronger. This is what building muscle looks like.'],
        'on flat': ['warn', 'Gaining, but your lifts have stalled', 'Your weight is going up at your pace; your strength isn’t keeping up yet.'],
        'on down': ['warn', 'Gaining, but getting weaker', 'Your weight is going up while your lifts drop. Worth checking sleep and recovery.'],
        'fast up': ['warn', 'Gaining faster than planned', 'You’re getting stronger, but gaining quicker than your pace. A slower pace keeps more of it lean.'],
        'fast flat': ['warn', 'Gaining faster than you’re getting stronger', 'Likely more fat than you want. A slower pace keeps more of it lean.'],
        'fast down': ['warn', 'Gaining faster than you’re getting stronger', 'Likely more fat than you want, and your lifts are dropping.'],
        'flat up': ['neutral', 'Getting stronger without gaining', 'Good, but slow for building. Your weight has held still for 4 weeks.'],
        'flat flat': ['neutral', 'Stalled', 'Weight and lifts both flat. Worth checking sleep, food or how you’re progressing.'],
        'flat down': ['warn', 'Losing strength', 'Your lifts are dropping while your weight holds still.'],
        'away up': ['neutral', 'Stronger, but losing weight', 'The lifts are going well, but a gain goal needs your weight going up.'],
        'away flat': ['warn', 'Losing weight while aiming to gain', 'And your lifts are flat. Probably not eating enough to build.'],
        'away down': ['warn', 'Losing weight and strength', 'Probably not eating enough to build.']
      },
      lose: {
        'on up': ['good', 'On track', 'Losing at your pace and getting stronger.'],
        'on flat': ['good', 'On track', 'Losing at your pace and keeping your strength. That’s the aim.'],
        'on down': ['warn', 'Losing, but strength is slipping', 'You’re on pace, but your lifts are dropping. A slower pace can help keep them.'],
        'fast up': ['warn', 'Losing faster than planned', 'Your lifts are holding up for now. A gentler pace is easier to keep up.'],
        'fast flat': ['warn', 'Losing faster than planned', 'Your lifts are holding up for now. A gentler pace is easier to keep up.'],
        'fast down': ['warn', 'Losing too fast: strength is slipping', 'A gentler pace can help you keep your strength.'],
        'flat up': ['neutral', 'Getting stronger, weight steady', 'Good for strength, but slow for your weight goal.'],
        'flat flat': ['neutral', 'Stalled', 'Weight and lifts both flat. Worth checking food, sleep or how you’re progressing.'],
        'flat down': ['warn', 'Losing strength', 'Your lifts are dropping while your weight holds still.'],
        'away up': ['warn', 'Gaining while aiming to lose', 'Your lifts are going up, though.'],
        'away flat': ['warn', 'Gaining while aiming to lose', 'And your lifts are flat.'],
        'away down': ['warn', 'Gaining weight and losing strength', 'Worth checking food, sleep and recovery.']
      },
      maintain: {
        'on up': ['good', 'On track', 'Weight steady and getting stronger.'],
        'on flat': ['good', 'Holding steady', 'Weight and lifts both steady.'],
        'on down': ['warn', 'Steady weight, but strength slipping', 'Your lifts are dropping.'],
        'away up': ['neutral', 'Stronger, but drifting', 'Your lifts are going up, but your weight is moving away from steady.'],
        'away flat': ['warn', 'Drifting', 'Your weight is moving away from steady.'],
        'away down': ['warn', 'Drifting and losing strength', 'Worth checking food, sleep and recovery.']
      }
    };
    if (!W || goal === 'track' || !T[goal]) return Sx === 'up' ? ['good', 'Getting stronger', 'Most of your lifts are going up.'] : Sx === 'down' ? ['warn', 'Losing strength', 'Most of your lifts are dropping.'] : ['neutral', 'Lifts holding steady', 'Your lifts have stayed about the same.'];
    return T[goal][W + ' ' + Sx];
  }
  function iwRate(r) { var u = units(), v = u === 'kg' ? r : toLb(r); return (Math.abs(v) < 0.005 ? '' : v > 0 ? '+' : '−') + Math.abs(v).toFixed(2) + ' ' + u + ' a week'; }
  function iwPct(c) { var v = Math.round(c * 100); return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%'; }
  function iwSpark(pts, zero, minR) { // minR: the least change the line's height stands for, so a flat few weeks looks flat
    if (!pts || pts.length < 2) return '';
    var vs = pts.map(function (p) { return p.v; }), lo = Math.min.apply(null, vs.concat(zero ? [0] : [])), hi = Math.max.apply(null, vs.concat(zero ? [0] : [])), r = hi - lo;
    if (r < minR) { lo -= (minR - r) / 2; r = minR; }
    var X = function (i) { return (2 + i / (vs.length - 1) * 76).toFixed(1); }, Y = function (v) { return (25 - (v - lo) / r * 22).toFixed(1); };
    var d = vs.map(function (v, i) { return (i ? 'L' : 'M') + X(i) + ' ' + Y(v); }).join('');
    return '<svg class="spark iw-sp" viewBox="0 0 80 28" aria-hidden="true">' + (zero ? '<line x1="2" x2="78" y1="' + Y(0) + '" y2="' + Y(0) + '"/>' : '') + '<path d="' + d + '"/><circle cx="78" cy="' + Y(vs[vs.length - 1]) + '" r="2.5"/></svg>';
  }
  // ----- Pace gauge: where your weight trend sits against your range, at a glance (a bullet chart) -----
  function paceGauge(o) {
    var p = S.profile || {}, m = model(); if (!m || !o.wReady) return '';
    var b = weeklyBand(m, p); if (!b.band) return '';
    var dir = b.dir, kgNow = m.level != null ? m.level : m.now, pct = S.paceUnit === 'pct', u = units() === 'kg' ? 'kg' : 'lb';
    var today = dn(todayISO()), fit = robustFit(today), prev = robustFit(today - 7);
    var rate = o.rate, X = function (v) { return dir ? v * dir : v; }; // goal direction: "faster" is always to the right
    var band = dir ? b.zone.slice() : [-0.1, 0.1], aim = dir ? p.pace : 0, x = X(rate), bw = band[1] - band[0];
    var half = Math.max(2 * bw, Math.abs(aim - band[0]) + bw, 0.2), lo = aim - half, hi = aim + half;
    var st = paceStatus(rate, m, p), col = st === 'in' ? 'var(--steady)' : st === 'fast' ? 'var(--fast)' : 'var(--muted)';
    var showU = function (v, sign) { return show(v, sign) + (pct ? '' : ' ' + u); };
    var show = function (v, sign) { var n = pct ? v / kgNow * 100 : u === 'kg' ? v : toLb(v), s = pct ? (Math.abs(n) < 0.995 ? n.toFixed(2).replace(/0$/, '') : n.toFixed(1)) : Math.abs(n) < 10 ? n.toFixed(2) : n.toFixed(1); s = s.replace('-', '−'); return (sign && n > 0.004 ? '+' : '') + s + (pct ? '%' : ''); };
    var real = function (q) { return dir ? q * dir : q; }; // back from plot space to the real (signed) change
    var W = 326, H = 74, L = 14, Rr = 14, TY = 36, sx = function (v) { return L + (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) * (W - L - Rr); };
    var s = '<svg class="pg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Your pace ' + show(rate, true) + ' a week against a range of ' + show(real(band[0])) + ' to ' + show(real(band[1])) + '">';
    s += '<rect x="' + L + '" y="' + (TY - 3) + '" width="' + (W - L - Rr) + '" height="6" rx="3" class="pg-base"/>';
    s += '<rect x="' + sx(band[0]).toFixed(1) + '" y="' + (TY - 9) + '" width="' + (sx(band[1]) - sx(band[0])).toFixed(1) + '" height="18" rx="5" class="pg-band"/>';
    if (lo < 0 && hi > 0 && Math.abs(aim) > 1e-9) s += '<line x1="' + sx(0).toFixed(1) + '" x2="' + sx(0).toFixed(1) + '" y1="' + (TY - 7) + '" y2="' + (TY + 7) + '" class="pg-zero"/>' + (sx(0) > 64 && Math.abs(sx(0) - sx(band[0])) > 34 ? '<text x="' + sx(0).toFixed(1) + '" y="' + (TY + 24) + '" text-anchor="middle" class="pg-ax">0</text>' : '');
    s += '<line x1="' + sx(aim).toFixed(1) + '" x2="' + sx(aim).toFixed(1) + '" y1="' + (TY - 12) + '" y2="' + (TY + 12) + '" class="pg-aim"/>';
    s += '<text x="' + sx(band[0]).toFixed(1) + '" y="' + (TY + 24) + '" text-anchor="middle" class="pg-ax">' + show(real(band[0])) + '</text><text x="' + sx(band[1]).toFixed(1) + '" y="' + (TY + 24) + '" text-anchor="middle" class="pg-ax">' + show(real(band[1])) + '</text>';
    s += '<text x="0" y="' + (TY + 24) + '" class="pg-ax pg-end">' + (dir ? 'slower' : 'losing') + '</text><text x="' + W + '" y="' + (TY + 24) + '" text-anchor="end" class="pg-ax pg-end">' + (dir ? 'faster' : 'gaining') + '</text>';
    if (fit) { var a0 = sx(Math.min(X(fit.lo * 7), X(fit.hi * 7))), a1 = sx(Math.max(X(fit.lo * 7), X(fit.hi * 7))); s += '<line x1="' + a0.toFixed(1) + '" x2="' + a1.toFixed(1) + '" y1="' + TY + '" y2="' + TY + '" class="pg-wh" style="stroke:' + col + '"/><line x1="' + a0.toFixed(1) + '" x2="' + a0.toFixed(1) + '" y1="' + (TY - 5) + '" y2="' + (TY + 5) + '" class="pg-wh" style="stroke:' + col + '"/><line x1="' + a1.toFixed(1) + '" x2="' + a1.toFixed(1) + '" y1="' + (TY - 5) + '" y2="' + (TY + 5) + '" class="pg-wh" style="stroke:' + col + '"/>'; }
    var dx = sx(x), off = x > hi || x < lo;
    if (prev) {
      var gx = sx(X(prev.slope * 7));
      if (Math.abs(gx - dx) > 3) { s += '<circle cx="' + gx.toFixed(1) + '" cy="' + TY + '" r="5" class="pg-ghost"/>'; if (Math.abs(gx - dx) > 18) { var dd = dx > gx ? -1 : 1, ex = dx + dd * 11; s += '<line x1="' + (gx - dd * 7).toFixed(1) + '" x2="' + ex.toFixed(1) + '" y1="' + TY + '" y2="' + TY + '" class="pg-arr"/><path d="M' + (ex + dd * 4).toFixed(1) + ' ' + (TY - 4) + 'L' + ex.toFixed(1) + ' ' + TY + 'L' + (ex + dd * 4).toFixed(1) + ' ' + (TY + 4) + '" class="pg-arr"/>'; } }
    }
    s += off ? '<path d="M' + (dx + (x > hi ? -6 : 6)).toFixed(1) + ' ' + (TY - 8) + 'L' + (dx + (x > hi ? 4 : -4)).toFixed(1) + ' ' + TY + 'L' + (dx + (x > hi ? -6 : 6)).toFixed(1) + ' ' + (TY + 8) + 'Z" style="fill:' + col + '"/>' : '<circle cx="' + dx.toFixed(1) + '" cy="' + TY + '" r="7" class="pg-dot" style="fill:' + col + '"/>';
    var lx = Math.min(W - 24, Math.max(24, dx));
    s += '<text x="' + lx.toFixed(1) + '" y="' + (TY - 16) + '" text-anchor="middle" class="pg-val" style="fill:' + col + '">' + show(rate, true) + '</text></svg>';
    // words: the gap, a month of it, and roughly what it means in food
    var tag = !dir ? (st === 'in' ? 'Steady' : 'Drifting ' + (rate > 0 ? 'up' : 'down')) : st === 'in' ? 'In your range' : st === 'fast' ? 'Too fast' : x < 0 ? 'The wrong way' : 'Slower than planned';
    var gap = x - aim, gkg = Math.abs(gap), month = gkg * 30.4 / 7, mTxt = u === 'kg' ? f1(month) + ' kg' : f1(toLb(month)) + ' lb';
    var kc = function () { var r = KCAL_RANGE.map(function (k) { return Math.round(gkg * k / 7 / 10) * 10; }); return r[0] === r[1] ? String(r[0]) : r[0] + '–' + r[1]; };
    var more = dir > 0 ? gap < 0 : gap > 0; // eating more would move you towards your aim
    var line;
    if (!dir) line = showU(Math.abs(rate)) + ' a week ' + (rate > 0 ? 'up' : 'down') + ', about ' + mTxt + ' a month' + (S.paceKcal !== false && st !== 'in' ? '. Roughly ' + kc() + ' kcal a day ' + (rate > 0 ? 'less' : 'more') + ' would hold you steady.' : '.');
    else if (st === 'in') line = 'Within your range, ' + showU(gkg) + ' a week ' + (gap >= 0 ? 'faster' : 'slower') + ' than your aim.';
    else line = showU(gkg) + ' a week ' + (gap > 0 ? 'over' : 'under') + ' your aim, about ' + mTxt + ' a month ' + (gap > 0 ? 'more' : 'less') + ' than planned' + (S.paceKcal !== false ? '. Roughly ' + kc() + ' kcal a day ' + (more ? 'more' : 'less') + ' would bring it back.' : '.');
    return '<div class="pgw"><div class="pg-head"><span><b class="iw-tag ' + (st === 'in' ? 'in' : st === 'fast' ? 'fast' : '') + '">' + tag + '</b><span class="hint"> · ' + (dir ? 'aim ' + (dir > 0 ? '+' : '−') + showU(aim) + ' a week' : 'aim: steady') + '</span></span>' +
      '<span class="unitsw" role="group" aria-label="Pace in"><button type="button" class="' + (pct ? '' : 'on') + '" aria-pressed="' + !pct + '" data-act="paceUnit" data-v="kg">' + u + '</button><button type="button" class="' + (pct ? 'on' : '') + '" aria-pressed="' + pct + '" data-act="paceUnit" data-v="pct">%</button></span></div>' +
      s + '<p class="pg-gap">' + line + '</p><div class="pg-key"><span><i class="k-dot" style="background:' + col + '"></i>Now</span>' + (prev ? '<span><i class="k-ghost"></i>A week ago</span>' : '') + (fit ? '<span><i class="k-wh" style="border-color:' + col + '"></i>Likely range</span>' : '') + '<span><i class="k-band"></i>Your range</span><button type="button" class="linkbtn pg-how" data-act="paceHow">How is this worked out?</button></div></div>';
  }
  function paceHow() {
    var p = S.profile || {}, m = model(), kg = m ? (m.level != null ? m.level : m.now) : null, z = kg ? paceZone(p.goal, kg) : null;
    var h = '<p><b>Your pace</b> is the 4-week trend line through your weigh-ins, the same one the weight screen uses. One odd day can’t tilt it.</p>' +
      '<p><b>The whisker</b> shows how sure that is: your real pace is very likely inside it. It narrows as you log more days.</p>' +
      '<p><b>The faint dot</b> is the same measure a week ago, so you can see which way you’re heading.</p>' +
      '<p><b>Your range</b> is ' + (p.goal === 'maintain' ? 'within 0.1 kg a week either way.' : (p.goal === 'gain' ? '0.2–0.4%' : '0.5–1%') + ' of your bodyweight a week, the range usually recommended for ' + (p.goal === 'gain' ? 'gaining mostly muscle' : 'losing mostly fat') + (z ? ': ' + z[0] + '–' + z[1] + ' kg at your weight' : '') + '. The tick is your own aim.') + ' Switch to % to see it as share of your bodyweight.</p>' +
      '<p><b>The calories</b> are rough. A kilo of weight change holds about 5,000 kcal when some of it is muscle, water and glycogen, and up to 7,700 kcal when it’s mostly fat, so the range covers both.</p>';
    sheet('How your pace is worked out', h, { ok: S.paceKcal === false ? 'Show the calorie estimate' : 'Hide the calorie estimate', altPlain: true, cancel: 'Done', onOk: function () { S.paceKcal = S.paceKcal === false; save(); render(); } });
  }
  function workingCard(st, ws) {
    var o = iwData(st, ws), p = S.profile || {};
    var h = '<section class="card iw"><div class="mhead"><h2 class="section-title">Is it working?</h2><span class="hint">Last 4 weeks</span></div>';
    if (!o.ready) {
      var needW = S.weights.length && !o.wReady, needS = !o.sReady;
      var days = Math.max(needW ? 21 - o.wDays : 0, needS ? Math.ceil((6 - o.sN) / 3 * 7) : 0, 1);
      h += '<div class="iw-v"><b>Not enough to go on yet</b><p class="hint">Check back in about ' + (days <= 9 ? 'a week' : Math.round(days / 7) + ' weeks') + '. It needs 3 weeks of weigh-ins and 6 sessions to tell a real change from a good or bad day.</p></div>';
      h += '<div class="iw-need"><span>Weigh-ins</span><span class="mbar"><i style="width:' + Math.min(100, o.wDays / 21 * 100).toFixed(1) + '%"></i></span><span class="hint num">' + (o.wReady ? 'Ready' : Math.min(o.wDays, 21) + ' of 21 days') + '</span>' +
        '<span>Sessions</span><span class="mbar"><i style="width:' + Math.min(100, o.sN / 6 * 100).toFixed(1) + '%"></i></span><span class="hint num">' + (o.sReady ? 'Ready' : Math.min(o.sN, 6) + ' of 6') + '</span></div>';
      return h + '</section>';
    }
    var v = o.v;
    h += '<div class="iw-v ' + v[0] + '"><b><i class="sd ' + (v[0] === 'good' ? 'in' : v[0] === 'warn' ? 'fast' : '') + '" aria-hidden="true"></i>' + v[1] + '</b><p>' + v[2] + '</p></div>';
    if (o.wReady) {
      var paceLine = o.goal === 'gain' || o.goal === 'lose' ? 'aim ' + (o.goal === 'gain' ? '+' : '−') + fmtPace(p.pace).replace('/wk', '') + ' a week' : o.goal === 'maintain' ? 'aiming to stay steady' : 'just tracking';
      var gauge = paceGauge(o), gOpen = !!S.ui.iwGauge; // 2.79: the gauge is one tap away; its calorie line stays
      var gapLine = (gauge.match(/<p class="pg-gap">[\s\S]*?<\/p>/) || [''])[0];
      if (!gOpen) gauge = '';
      var wTag = { on: o.goal === 'maintain' ? 'steady' : 'on pace', fast: 'too fast', flat: 'flat', away: o.goal === 'maintain' ? 'drifting' : 'the wrong way', up: 'rising', down: 'falling' }[o.W];
      h += '<button type="button" class="iw-row" data-act="section" data-v="weight"><span class="iw-l"><span class="hint">Weight trend</span><b class="num">' + iwRate(o.rate) + '</b>' + (gauge ? '' : '<span class="hint"><span class="iw-tag ' + (o.W === 'on' ? 'in' : o.W === 'fast' || o.W === 'away' ? 'fast' : '') + '">' + wTag.charAt(0).toUpperCase() + wTag.slice(1) + '</span> · ' + paceLine + '</span>') + '</span>' + iwSpark(o.wPts, false, 1.5) + I.fwd + '</button>';
      h += gauge;
    }
    var fl = o.lifts.length - o.up - o.down, lab = o.lifts.length + ' lifts: ' + [[o.up, 'rising'], [fl, 'flat'], [o.down, 'falling']].filter(function (q) { return q[0]; }).map(function (q) { return q[0] + ' ' + q[1]; }).join(', ');
    if (o.up === o.lifts.length || fl === o.lifts.length) lab = 'All ' + o.lifts.length + ' lifts ' + (o.up ? 'rising' : 'flat');
    if (o.wReady && !S.ui.iwGauge && typeof gapLine === 'string' && gapLine) h += gapLine.replace('class="pg-gap"', 'class="pg-gap iw-gap"');
    h += '<button type="button" class="iw-row" data-act="iwLifts"><span class="iw-l"><span class="hint">Strength</span><b class="num">Typical lift ' + iwPct(o.typ) + '</b>' + (o.typAdj != null && Math.abs(o.typAdj - o.typ) >= 0.002 ? '<span class="hint">For your size <b class="num">' + iwPct(o.typAdj) + '</b></span>' : '') + '<span class="hint">' + lab + '</span></span>' + iwSpark(o.sPts, true, 0.12) + I.fwd + '</button>';
    if (o.wReady && paceGaugeOK(o)) h += '<button type="button" class="linkbtn iw-more" data-act="iwGauge" aria-expanded="' + !!S.ui.iwGauge + '">' + (S.ui.iwGauge ? 'Hide pace gauge' : 'Show pace gauge') + '</button>';
    return h + '</section>';
  }
  function paceGaugeOK(o) { var m = model(); return !!(m && o.wReady && weeklyBand(m, S.profile || {}).band); }
  // Each exercise's change over the last 4 weeks: latest e1RM against the first (the same as "Is it working?")
  function liftChanges(st, win) {
    win = win || liftWin(); var from = lwFrom(st, win), out = {};
    Object.keys(st.series).forEach(function (id) {
      var x = st.EX[id]; if (!x || x.hold === 'body') return;
      var done = st.series[id].filter(function (q) { return !q.w.partial; }), pts;
      if (win === 'session') { var z0 = done[done.length - 1]; pts = z0 && z0.d >= from && done.length > 1 ? [done[done.length - 2], z0] : []; } // the last session against the one before
      else pts = done.filter(function (q) { return q.d >= from; });
      if (pts.length < 2 || pts[0].d === pts[pts.length - 1].d) return;
      var a0 = pts[0], z = pts[pts.length - 1], ch = (z.v - a0.v) / a0.v;
      out[id] = { a: a0, z: z, ch: ch, k: ch > 0.01 ? 'up' : ch < -0.01 ? 'down' : 'flat' };
    });
    return out;
  }
  function liftsList(st, ws) {
    var T = training(), pws = T.plan ? T.plan.workouts : [], seen = {}, h = '', now = bwNow(), CH = liftChanges(st), byCh = S.ui.liftSort === 'change';
    var win = liftWin(), from = lwFrom(st, win), RW = recIn(st, from), wTxt = lwChg(win), pn = win === 'all' ? 'ever' : 'in the period';
    function row(id) {
      var x = st.EX[id], r = RW[id]; if (!x || !st.rec[id]) return '';
      seen[id] = 1;
      var last = null; for (var i = 0; i < ws.length && !last; i++) last = ws[i].entries.filter(function (e) { return e.ex === id && e.sets.length; })[0] && { w: ws[i], e: ws[i].entries.filter(function (e) { return e.ex === id && e.sets.length; })[0] };
      if (!r) return '<button type="button" class="liftrow off" data-act="openEx" data-id="' + esc(id) + '"><span class="lr-l"><b>' + esc(x.name) + '</b><span class="hint">Not in this period</span>' + (last ? '<span class="hint num">Last: ' + setsBrief(x, last.e) + ' · ' + esc(last.w.label || '') + (last.w.label ? ', ' : '') + fmtShort(last.w.date) + '</span>' : '') + '</span><span class="lr-r">' + I.fwd + '</span></button>';
      var b = bigOf(id, x), bbest = b && stdOn() && now ? bigBestIn(st, b, from) : null, lv = bbest ? levelOf(bbest.e1, stdAt(b, now)) : null, c = CH[id];
      var top = r.v != null ? '<b class="num">' + f1(r.v) + '</b> kg' + (x.hold === 'pair' ? ' each' : '') : x.hold === 'body' ? '<b class="num">' + r.s.r + '</b> reps' : '<b class="num">' + numFmt(r.s.w) + ' kg × ' + r.s.r + '</b>';
      var chg = c ? '<span class="lr-ch num ' + c.k + '">' + (c.k === 'up' ? '↑ ' : c.k === 'down' ? '↓ ' : '') + f1(Math.abs(c.z.v - c.a.v)) + ' kg (' + iwPct(c.ch) + ') <span class="hint">' + wTxt + '</span></span>' : '';
      return '<button type="button" class="liftrow" data-act="openEx" data-id="' + esc(id) + '"><span class="lr-l"><b>' + esc(x.name) + '</b><span class="lr-best">' + top + (r.v != null ? ' <span class="hint">e1RM</span>' : ' <span class="hint">best set</span>') + (lv ? '<span class="lvchip">' + levelName(lv.i) + '</span>' : '') + '</span>' + chg +
        (last ? '<span class="hint num">Last: ' + setsBrief(x, last.e) + ' · ' + esc(last.w.label || fmtShort(last.w.date)) + '</span>' : '') + '</span>' +
        '<span class="lr-r">' + sparkline((st.series[id] || []).filter(function (q) { return q.d >= from; })) + I.fwd + '</span></button>';
    }
    var chips = '<div class="gsec mshead" id="liftlist"><span>Your exercises</span></div><div class="unitsw liftsort" role="group" aria-label="Sort">' + [['session', 'By session'], ['change', 'By change']].map(function (k) { var on = (k[0] === 'change') === byCh; return '<button type="button" class="' + (on ? 'on' : '') + '" aria-pressed="' + on + '" data-act="liftSort" data-v="' + k[0] + '">' + k[1] + '</button>'; }).join('') + '</div>' +
      '<p class="hint page-note">' + (win === 'session' ? 'Change is your last session against the one before' : 'Change is your latest e1RM against your first in the period') + '; the big number is your best ' + pn + '.</p>';
    if (byCh) {
      var ids = Object.keys(CH).filter(function (id) { return st.rec[id]; }).sort(function (u, v) { return CH[v].ch - CH[u].ch; });
      h += '<section class="card lifts"><div class="mhead"><h2 class="section-title">Biggest change first</h2><span class="hint">' + lwName(win).toLowerCase() + '</span></div>' + ids.map(row).join('') + '</section>';
      var planIds = []; pws.forEach(function (pw) { (pw.slots || []).forEach(function (sl) { if (!seen[sl.ex] && planIds.indexOf(sl.ex) < 0 && st.rec[sl.ex]) planIds.push(sl.ex); }); });
      if (planIds.length) h += '<section class="card lifts"><div class="mhead"><h2 class="section-title">No change to show</h2><span class="hint">bodyweight, or done once or not at all</span></div>' + planIds.map(row).join('') + '</section>';
      return chips + h;
    }
    pws.forEach(function (pw) {
      var rows = (pw.slots || []).map(function (sl) { return seen[sl.ex] ? '' : row(sl.ex); }).join('');
      if (rows) h += '<section class="card lifts"><div class="mhead"><h2 class="section-title">Session ' + esc(pw.id) + (pw.title ? ' · ' + esc(pw.title) : '') + '</h2></div>' + rows + '</section>';
    });
    var oth = Object.keys(st.rec).filter(function (id) { return !seen[id]; });
    if (oth.length) h += '<section class="card lifts"><div class="mhead"><h2 class="section-title">Other exercises</h2><span class="hint">' + oth.length + ' not in your plan</span></div>' + (S.ui.recAll ? oth.map(row).join('') : '') +
      '<button type="button" class="linkbtn" data-act="recAll">' + (S.ui.recAll ? 'Hide them' : 'Show them') + '</button></section>';
    return chips + h;
  }
  function viewExercise(id, st, ws) {
    var x = st.EX[id], b = bigOf(id, x), pws = training().plan ? training().plan.workouts : [];
    var inS = pws.filter(function (pw) { return (pw.slots || []).some(function (sl) { return sl.ex === id; }); }).map(function (pw) { return pw.id; });
    var h = '<header class="head"><button type="button" class="iconbtn" data-act="closeSess" aria-label="Back">' + I.back + '</button><div class="head-titles grow"><span class="eyebrow">' + (inS.length ? 'In session' + (inS.length > 1 ? 's ' : ' ') + inS.join(' and ') : 'Exercise') + '</span><h1 class="brand">' + esc(x.name) + '</h1></div></header>';
    if (st.series[id]) h += strengthCard(st, id);
    else if (st.bseries[id] && st.bseries[id].length) h += bodyCard(st, id);
    else if (st.rec[id]) { var r = st.rec[id]; h += '<section class="card"><div class="gstat"><div class="gstat-line"><b class="num">' + r.s.r + '</b><span class="u">reps, best set</span></div><p class="hint">' + setText(x, r.s) + ' on ' + fmtDay(r.w.date, true) + (r.w.label ? ' (' + esc(r.w.label) + ')' : '') + '</p></div></section>'; }
    h += exVolCard(st, id);
    if (b && stdOn()) h += levelCard(st, b);
    var rows = '', PC = planChanges(st, id);
    ws.forEach(function (w) {
      w.entries.forEach(function (e, ei) {
        if (e.ex !== id || !e.sets.length) return;
        var prs = st.pr[w.id] || {}, n = e.sets.filter(function (q, i) { return prs[ei + '-' + i]; }).length;
        rows += '<button type="button" class="sess" data-act="openSess" data-id="' + esc(w.id) + '"><span class="badge">' + esc(w.label || w.workout || '•') + '</span><span class="mid"><b>' + fmtDay(w.date, true) + (n ? '<span class="prtag">PR</span>' : '') + '</b><span class="num">' + setsBrief(x, e) + '</span>' + PC.filter(function (c) { return c.wid === w.id && c.slot === (e.slot || '-'); }).map(function (c) { return '<span class="chgrow">' + c.row + '</span>'; }).join('') + '</span><span class="rt">' + I.fwd + '</span></button>';
      });
    });
    h += '<h2 class="gsec">Every session <span class="hint">newest first</span></h2><section class="card">' + rows + '</section>';
    return h;
  }
  function gymTabs(tab) {
    return '<nav class="gtabs" role="tablist" aria-label="Gym">' + [['train', 'Train'], ['lifts', 'Lifts'], ['trophies', 'Trophies'], ['history', 'History']].map(function (t) {
      return '<button type="button" role="tab" aria-selected="' + (t[0] === tab) + '" class="' + (t[0] === tab ? 'on' : '') + '" data-act="gymTab" data-v="' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '</nav>';
  }
  function historyList(st, ws, EX) {
    var pws = training().plan ? training().plan.workouts : [], f = S.ui.histF && pws.some(function (x) { return x.id === S.ui.histF; }) ? S.ui.histF : 'all';
    var shown = f === 'all' ? ws : ws.filter(function (w) { return w.workout === f; });
    var h = '<div class="hchips" role="group" aria-label="Show sessions">' + [['all', 'All']].concat(pws.map(function (x) { return [x.id, x.id + ' · ' + (x.title || '')]; })).map(function (c) {
      return '<button type="button" class="' + (c[0] === f ? 'on' : '') + '" aria-pressed="' + (c[0] === f) + '" data-act="histF" data-v="' + esc(c[0]) + '">' + esc(c[1]) + '</button>'; }).join('') + '</div>';
    h += '<p class="hint page-note">' + shown.length + (shown.length === 1 ? ' session' : ' sessions') + (shown.length ? ' since ' + fmtShort(shown[shown.length - 1].date) : '') + '</p>';
    ws = shown;
    var by = {}, months = [];
    ws.forEach(function (w) { var m = w.date.slice(0, 7); if (!by[m]) { by[m] = []; months.push(m); } by[m].push(w); });
    var MONTHS_L = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    months.forEach(function (m) {
      var list = by[m], yr = m.slice(0, 4) !== todayISO().slice(0, 4) ? ' ' + m.slice(0, 4) : '';
      h += '<section class="card"><div class="mhead"><h2 class="section-title">' + MONTHS_L[+m.slice(5) - 1] + yr + '</h2><span class="hint">' + list.length + (list.length === 1 ? ' session' : ' sessions') + ' · ' + fmtT(list.reduce(function (a, w) { return a + sessKg(w, EX); }, 0)) + '</span></div><div class="sess-list">';
      list.forEach(function (w) {
        h += '<button type="button" class="sess" data-act="openSess" data-id="' + esc(w.id) + '"><span class="badge">' + esc(w.label || w.workout || '•') + '</span>' +
          '<span class="mid"><b>' + fmtDay(w.date, true) + (st.prCount[w.id] ? '<span class="prtag">' + st.prCount[w.id] + ' PR' + (st.prCount[w.id] > 1 ? 's' : '') + '</span>' : '') + '</b><span>' + esc(wTitle(w)) + ' · ' + (w.partial ? 'best sets only' : sessSets(w) + ' sets') + '</span></span>' +
          '<span class="rt num">' + fmtT(sessKg(w, EX)) + I.fwd + '</span></button>';
      });
      h += '</div></section>';
    });
    return h;
  }
  function sessionText(w, st) {
    var EX = exMap(), L = [], prs = (st && st.pr[w.id]) || {}, nPr = Object.keys(prs).length, pw = planW(w.workout);
    var p = w.date.split('-'), dd = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    var mins = w.start && w.end ? Math.round((new Date(w.end) - new Date(w.start)) / 60000) : null;
    L.push('Terrapin · ' + (w.label || w.workout || 'Session') + (wTitle(w) ? ' · ' + wTitle(w) : ''));
    L.push(DAYS[dd.getUTCDay()] + ' ' + dd.getUTCDate() + ' ' + MONTHS[dd.getUTCMonth()] + ' ' + dd.getUTCFullYear() + (w.start && w.end && !w.partial ? ' · ' + hm(w.start) + '–' + hm(w.end) + ' (' + mins + ' min)' : ''));
    var bw = bwOn(w.date); if (bw) L.push('Bodyweight ' + f1(bw) + ' kg (trend)');
    L.push(sessSets(w) + ' sets · ' + fmtKgInt(sessKg(w, EX)) + ' lifted' + (nPr ? ' · ' + nPr + (nPr === 1 ? ' PR' : ' PRs') : ''));
    var lastAt = '', rests = [];
    w.entries.forEach(function (e) { e.sets.forEach(function (s) { if ((s.at || '') > lastAt) lastAt = s.at; }); });
    w.entries.forEach(function (e) { e.sets.forEach(function (s) { if (s.rest != null && s.at !== lastAt) rests.push(s.rest); }); });
    if (rests.length) L.push('Avg rest ' + mmss(Math.round(rests.reduce(function (a, b) { return a + b; }, 0) / rests.length)));
    var pair = w.entries.some(function (e) { return EX[e.ex] && EX[e.ex].hold === 'pair'; }), bar = w.entries.some(function (e) { return EX[e.ex] && EX[e.ex].hold === 'barbell'; });
    L.push('Weights in kg.' + (pair ? ' Dumbbells: per dumbbell.' : '')); if (bar) L.push('Barbell weights include the bar.');
    if (w.partial) L.push('Only the best sets were recorded for this session.');
    // last time: the latest earlier session with this exercise, the same session letter first
    var before = training().workouts.filter(function (x) { return x.id !== w.id && !x.partial && (x.date < w.date || (x.date === w.date && (x.start || '') < (w.start || ''))); })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.start || '') < (b.start || '') ? 1 : -1; });
    function lastFor(ex) {
      var any = null;
      for (var i = 0; i < before.length; i++) { var e = before[i].entries.filter(function (q) { return q.ex === ex && q.sets.length; })[0]; if (!e) continue; if (before[i].workout === w.workout) return { w: before[i], e: e }; if (!any) any = { w: before[i], e: e }; }
      return any;
    }
    w.entries.forEach(function (e, ei) {
      var x = EX[e.ex] || { name: e.ex, hold: 'barbell' }, body = x.hold === 'body', sl = pw && pw.slots.filter(function (q) { return q.slot === e.slot; })[0];
      var bands = body ? e.sets.map(function (q) { return q.band || ''; }) : [], oneBand = bands.length && bands.every(function (b) { return b === bands[0]; }) ? bands[0] : null;
      var head = x.name.toUpperCase() + (sl ? ' · plan ' + sl.sets + ' × ' + sl.lo + (sl.hi !== sl.lo ? '–' + sl.hi : '') : e.plan ? ' · ' + e.plan : '') + (oneBand ? ' · ' + oneBand.toLowerCase() + ' band' : '') + (x.perSide ? ' · reps per side' : '');
      L.push(''); L.push(head);
      var st1 = function (q, withBand) {
        if (body) return (q.w > 0 ? '+' + numFmt(q.w) + ' kg × ' + q.r : q.r + ' reps') + (withBand && q.band ? ' (' + q.band.toLowerCase() + ' band)' : '');
        return numFmt(q.w) + ' × ' + q.r;
      };
      e.sets.forEach(function (q, i) {
        var pr = prs[ei + '-' + i], v = !body ? e1(q.w, q.r) : null;
        L.push((i + 1) + '. ' + st1(q, !oneBand) + (q.note ? ' — ' + q.note : '') + (pr ? ' · PR' + (v ? ' (e1RM ' + f1(v) + ')' : '') : ''));
      });
      var lt = lastFor(e.ex);
      if (lt) L.push('Last time (' + (lt.w.label || fmtShort(lt.w.date)) + '): ' + lt.e.sets.map(function (q) { return body ? (q.w > 0 ? '+' + numFmt(q.w) + ' × ' + q.r : String(q.r)) : numFmt(q.w) + ' × ' + q.r; }).join(', '));
    });
    var un = st ? sessionUnlocks(w, st) : [];
    if (un.length) { L.push(''); L.push('Unlocked: ' + un.map(function (u) { return u.title; }).join(', ')); }
    if (w.note) { L.push(''); L.push('Note: ' + w.note); }
    return L.join('\n');
  }
  function copyText(t) {
    var done = function () { toast('Copied · ' + t.length.toLocaleString('en-GB') + ' characters', 'ok'); };
    var old = function () { var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} ta.remove(); if (ok) done(); else toast('Couldn’t copy. Try Preview and select the text', 'err'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, old); else old();
  }
  function shareText(t) { if (navigator.share) navigator.share({ text: t }).catch(function () {}); else copyText(t); }
  function sessForText(id) {
    var w = training().workouts.filter(function (x) { return x.id === id; })[0]; if (!w) return null;
    var ta = document.querySelector('[data-change="sessNote"]'); // a note still being typed on the Done screen
    if (ta && ta.dataset.id === id) { if (ta.value.trim()) w.note = ta.value.trim(); else delete w.note; save(); }
    return sessionText(w, gymStats());
  }
  function shareRow(w) {
    return '<div class="sharerow"><button type="button" class="btn secondary" data-act="copySess" data-id="' + esc(w.id) + '">' + I.copy + 'Copy as text</button>' +
      (navigator.share ? '<button type="button" class="btn secondary" data-act="shareSess" data-id="' + esc(w.id) + '">' + I.share + 'Share…</button>' : '') + '</div>' +
      '<button type="button" class="linkbtn center" data-act="previewSess" data-id="' + esc(w.id) + '">Preview the text</button>';
  }
  var sessHL = null; // 2.76: { id, kind, ei, si, tag }: the best that opened this session, marked on its page
  function hlOn(w) { return sessHL && sessHL.id === w.id ? sessHL : null; }
  function viewSession(w, st) {
    var HL = hlOn(w), EX = exMap(), kg = sessKg(w, EX), prs = (st && st.pr[w.id]) || {}, nPr = Object.keys(prs).length;
    var h = '<header class="head"><button type="button" class="iconbtn" data-act="closeSess" aria-label="Back">' + I.back + '</button>' +
      '<div class="head-titles grow"><span class="eyebrow">' + fmtDay(w.date, true) + ' · ' + esc(wTitle(w)) + '</span><h1 class="brand">Session ' + esc(w.label || w.workout || '') + '</h1></div>' +
      '<button type="button" class="iconbtn" data-act="previewSess" data-id="' + esc(w.id) + '" aria-label="Copy or share as text">' + I.copy + '</button></header>';
    var mins = w.start && w.end ? Math.round((new Date(w.end) - new Date(w.start)) / 60000) : null;
    var biggest = st && st.bestSess && st.bestSess.w === w && st.ws.length > 1;
    if (HL && HL.kind === 'sess') h += '<p class="besthl"><span class="besttag">★ ' + esc(HL.tag) + '</span></p>';
    h += '<div class="grid2"><div class="tile' + (HL && HL.kind === 'sess' ? ' hl' : '') + '"><span class="k">Lifted</span><span class="v num">' + fmtKgInt(kg) + '</span><span class="s">' + (biggest ? 'your biggest session' : sessSets(w) + ' sets') + (mins != null ? ' · ' + mins + ' min' : '') + '</span></div>' +
      '<div class="tile"><span class="k">Records</span><span class="v num">' + (nPr ? nPr + (nPr === 1 ? ' PR' : ' PRs') : 'None') + '</span><span class="s">' + (nPr ? 'beat your previous best' : 'no new bests this time') + '</span></div></div>';
    if (w.partial) h += '<p class="snote">Only your best sets were recorded for this session.</p>';
    if (w.note) h += '<p class="snote">' + esc(w.note) + '</p>';
    if (st && !w.partial) h += achCard(w, st, true) + sessRecords(w, st);
    var prev = w.start || null, timed = false, prevSet = null;
    // Sets logged live carry the real rest (stored on the set before it) and how long the set took
    var live = w.entries.some(function (e) { return e.sets.some(function (s) { return s.rest != null || s.setTime != null; }); });
    w.entries.forEach(function (e, ei) {
      var x = EX[e.ex] || { name: e.ex, hold: 'barbell' }, t = entryKg(e, EX, bodyFor(w.date));
      var how = [];
      if (e.nameAtTime && e.nameAtTime !== x.name) how.push('Logged as “' + esc(e.nameAtTime) + '”');
      if (x.hold === 'pair') how.push('Weight per dumbbell'); else if (x.hold === 'barbell' && e.bar) how.push('Includes ' + numFmt(e.bar) + ' kg bar');
      if (x.perSide) how.push('reps per side');
      var hlEx = HL && HL.ei === ei && HL.kind !== 'sess';
      h += '<section class="card ex-card' + (hlEx ? ' hlex' : '') + (hlEx && HL.kind === 'ex' ? ' hlall' : '') + '">' + (hlEx && HL.kind === 'ex' ? '<span class="besttag">★ ' + esc(HL.tag) + '</span>' : '') + '<div class="exhead"><div class="exh"><h2 class="ex-name">' + (EX[e.ex] ? '<button type="button" class="exlink" data-act="openEx" data-id="' + esc(e.ex) + '">' + esc(x.name) + '</button>' : esc(x.name)) + '</h2>' + (t ? '<span class="hint num">' + fmtKgInt(t) + '</span>' : '') + '</div>' +
        (e.plan ? '<p class="hint">' + esc(e.plan) + '</p>' : '') + (how.length ? '<p class="hint">' + how.join(' · ').replace(/^r/, 'R') + '</p>' : '') + '</div><div class="sets">';
      e.sets.forEach(function (s, i) {
        var wt = x.hold === 'body' ? (s.w > 0 ? '+' + numFmt(s.w) + ' kg' : s.band ? esc(s.band) + ' band' : 'Bodyweight') : numFmt(s.w) + ' kg';
        if (x.hold === 'body' && s.w > 0 && s.band) wt += ' · ' + esc(s.band) + ' band';
        var v = x.hold === 'body' ? null : e1(s.w, s.r), tm = '';
        if (s.at) {
          timed = true; tm = hm(s.at);
          if (live) {
            if (prevSet && prevSet.rest != null) tm += ' · rest ' + mmss(prevSet.rest) + (prevSet.restSkipped ? ' (cut short)' : '');
            if (s.setTime != null) tm += ' · set ' + mmss(s.setTime);
          } else if (prev) { var g = Math.round((new Date(s.at) - new Date(prev)) / 1000); if (g >= 0 && g < 3600) tm += ' · +' + Math.floor(g / 60) + ':' + pad(g % 60); }
          prev = s.at;
        }
        prevSet = s;
        var hlS = hlEx && HL.kind !== 'ex' && HL.si === i; // a whole exercise is marked by its card, not every set
        h += '<div class="set' + (hlS ? ' hl' : '') + '"><span class="n num">' + (i + 1) + '</span><span class="wr num">' + wt + ' × ' + s.r + (prs[ei + '-' + i] ? '<span class="prtag">PR</span>' : '') + (hlS && HL.kind !== 'ex' ? '<span class="besttag sm">★ ' + esc(HL.tag) + '</span>' : '') + '</span><span class="tm num">' + (v != null ? 'e1RM ' + f1(v) : '') + '</span>' +
          (s.note ? '<span class="note">' + esc(s.note) + '</span>' : '') + (tm ? '<span class="note when num">' + tm + '</span>' : '') + '</div>';
      });
      h += '</div>' + (e.note ? '<p class="enote">' + esc(e.note) + '</p>' : '') + '</section>';
    });
    var foot = [];
    if (w.source === 'notes') foot.push('From your notes' + (w.importedAt ? ', imported ' + fmtShort(w.importedAt) : '') + '.');
    else if (w.source && w.source !== 'Terrapin') foot.push('From ' + esc(w.source) + (w.importedAt ? ', imported ' + fmtShort(w.importedAt) : '') + '.');
    if (timed && live) foot.push('Logged live (' + hm(w.start || w.entries[0].sets[0].at) + '–' + hm(w.end || prev) + '). Times are when each set was logged. Rest is your rest timer, marked if you cut it short. Set runs from the timer ending to logging the set, so it includes getting set up.');
    else if (timed) foot.push('Times are when each set was logged (' + hm(w.start || w.entries[0].sets[0].at) + '–' + hm(w.end || prev) + '). The gap since the one before includes doing the set, not just resting.');
    foot.push('e1RM is your estimated one-rep max, worked out from sets of 15 reps or fewer.');
    h += '<p class="hint page-note">' + foot.join(' ') + '</p>';
    return h;
  }

  // ======================================================================
  // Gym: live logging. The session in progress lives in S.training.active and is saved
  // after every change, so closing the app (or the phone locking) never loses it.
  // Timers are worked out from timestamps, so they stay right while the screen is off.
  // ======================================================================
  var tickTimer = null, wakeLock = null, popQ = [], popBusy = false;
  function planW(letter) { var p = S.training && S.training.plan; return p ? p.workouts.filter(function (x) { return x.id === letter; })[0] : null; }
  function nextSession() {
    var T = training(), p = T.plan; if (!p || !p.workouts.length) return null;
    var ids = p.workouts.map(function (x) { return x.id; }), ws = T.workouts.filter(function (w) { return w.plan === p.id; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start || '') < (b.start || '') ? -1 : 1; });
    var last = ws.length ? ws[ws.length - 1].workout : null, i = ids.indexOf(last);
    return sessionLabel(ids[i < 0 ? 0 : (i + 1) % ids.length]);
  }
  function sessionLabel(letter) {
    var pid = training().plan && training().plan.id, n = 0; training().workouts.forEach(function (w) { if (w.workout === letter && w.plan === pid && w.n > n) n = w.n; });
    return { letter: letter, n: n + 1, label: letter + (n + 1) };
  }
  // The last time this slot was done (same workout), else this exercise anywhere
  function lastTime(letter, ex, beforeId, slot) {
    var ws = training().workouts.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.start || '') < (b.start || '') ? 1 : -1; });
    var any = null;
    for (var i = 0; i < ws.length; i++) {
      var w = ws[i]; if (w.partial || w.id === beforeId) continue;
      var es = w.entries.filter(function (x) { return x.ex === ex && x.sets.length; }), e = es[0]; if (!e) continue;
      if (slot) { var m = es.filter(function (x) { return x.slot === slot; })[0]; if (m) return { w: w, e: m, same: true }; }
      else if (w.workout === letter) return { w: w, e: e, same: true };
      if (!any) any = { w: w, e: e, same: false };
    }
    return any;
  }
  function slotStep(sl, x) { return sl && sl.step ? sl.step : (x && x.hold === 'barbell' ? 2.5 : 2.5); }
  // Was this set marked to move up? Sets logged before 2.75 have no flag: the old rule (top of the range) stands in.
  function wantsUp(s, sl, x) { if (!s || x.hold === 'body') return false; if (s.up != null) return !!s.up; return s.r >= (sl ? sl.hi : 12); }
  // A set's starting point: the same set last time, a step heavier if it was marked to move up, aiming for one more rep
  function suggestSet(sl, x, l, i) {
    if (!l) return null;
    var lo = sl ? sl.lo : 8, hi = sl ? sl.hi : 12, nth = 'set ' + (i + 1);
    if (x.hold === 'body') {
      var rg = setRange(sl, i), lb = bandOf(l.band);
      if (lb && l.r >= rg.hi) { var nb = lighterBand(lb); return { w: l.w, r: rg.lo, band: nb ? nb.n : null, up: false, why: '<b>' + l.r + ' reps</b> with the ' + bandName(lb.n) + ' on ' + nth + ' last time, the top of ' + rg.lo + '–' + rg.hi + '. Try the <b>' + bandName(nb && nb.n) + '</b>' + (nb ? ' (about ' + numFmt(Math.round(bandHelp(lb) - bandHelp(nb))) + ' kg less help)' : '') + '. Expect fewer reps: that’s still progress.' }; }
      return { w: l.w, r: l.r + 1, band: l.band, up: false, why: '<b>' + l.r + ' reps</b> on ' + nth + (l.band ? ' with the ' + bandName(l.band) : '') + ' last time, so aim for <b>' + (l.r + 1) + '</b>.' };
    }
    if (wantsUp(l, sl, x)) {
      var nw = Math.round((l.w + slotStep(sl, x)) * 100) / 100, est = e1(l.w, l.r), rr = est ? (beatReps(est, nw) || hi) : lo, beat = Math.max(lo, Math.min(hi, rr));
      return { w: nw, r: beat, up: true, why: (l.up ? 'You marked ' + nth + ' to <b>move up</b>' : 'You hit <b>' + l.r + ' reps</b> on ' + nth + ', the top of ' + lo + '–' + hi) + ' last time, so try <b>' + numFmt(nw) + ' kg</b>. <b>' + beat + ' reps</b> beats last time.' };
    }
    var r = Math.min(hi, l.r + 1);
    return { w: l.w, r: r, up: false, why: 'Same as ' + nth + ' last time (' + numFmt(l.w) + ' kg × ' + l.r + '). Aim for <b>' + r + ' reps</b>.' };
  }
  function suggestFirst(sl, x, lt) { return lt ? suggestSet(sl, x, lt.e.sets[0], 0) : null; }
  function draftFor(a, ei) {
    var en = a.entries[ei], x = exMap()[en.ex], sl = en.slotDef, i = en.sets.length, lt = en.lt, lts = lt ? lt.e.sets : [], hi = sl ? sl.hi : 12, d;
    var l0 = lts[i];
    if (l0) d = { w: l0.w, r: l0.r, band: l0.band }; // 2.83: start at last time, always (even with new rep ranges); the purple card says what to change
    else if (i === 0) d = { w: x.hold === 'body' ? 0 : (sl && sl.start) || 0, r: setRange(sl, 0).lo };
    else { var prev = en.sets[i - 1]; d = { w: prev.w, r: prev.r, band: prev.band }; }
    var ud = upDefault(en, x, i, d.r); d.up = ud.up; d.upWhy = ud.why; d.upSet = false; // "move up next time": on by itself at the top of the range, until you change it
    return d;
  }
  // Live e1RM while you enter a set: against the same set last time, and what beats it at this weight
  // 2.83: the fewest reps at weight w whose e1RM beats target by the same margin the live line calls "beats" (over 0.05 kg).
  // Counting up avoids the rounding slip where 30 × (50.67 / 40 − 1) came out as 7.999… and said 8 reps beat 40 × 8.
  function beatReps(target, w) { if (!(w > 0) || target == null) return null; for (var r = 1; r <= 15; r++) { var v = e1(w, r); if (v != null && v - target > 0.05) return r; } return null; }
  function liveLine(a, ei, d) { // 2.83: one line, coloured like the Today cell
    var en = a.entries[ei], x = exMap()[en.ex], i = en.sets.length, l = en.lt ? en.lt.e.sets[i] : null, nth = 'set ' + (i + 1) + ' last time';
    if (!l) return '';
    var v = setVs(x, d, l);
    if (x.hold === 'body' && ((d.band || '') !== (l.band || '') || (+d.w || 0) !== (l.w || 0))) { var bwn = bwNow(), ea = effE1({ w: +d.w, r: +d.r, band: d.band }, bwn), eb = effE1(l, bwn); if (ea != null && eb != null) { var dq = '≈' + f1(Math.abs(ea - eb)) + ' kg'; return v === 'up' ? '<span class="up">Beats ' + nth + ' by ' + dq + ', band help taken off</span>' : v === 'dn' ? '<span class="dn">' + dq + ' short of ' + nth + ', band help taken off</span>' : '<span class="lv">About level with ' + nth + '</span>'; } }
    if (x.hold === 'body') { var dr = Math.abs(+d.r - l.r); return v === 'up' ? '<span class="up">Beats ' + nth + ' by ' + plural(dr, 'rep') + '</span>' : v === 'dn' ? '<span class="dn">' + plural(dr, 'rep') + ' short of ' + nth + '</span>' : '<span class="lv">Level with ' + nth + '</span>'; }
    var e = e1(+d.w, +d.r), el = e1(l.w, l.r);
    if (e == null) return +d.r > 15 ? 'No e1RM above 15 reps' : '';
    var dk = f1(Math.abs(e - el)) + ' kg';
    return v === 'up' ? '<span class="up">Beats ' + nth + ' by ' + dk + '</span>' : v === 'dn' ? '<span class="dn">' + dk + ' short of ' + nth + '</span>' : '<span class="lv">Level with ' + nth + '</span>';
  }
  function setControls(a, ei, d, compact) {
    var en = a.entries[ei], x = exMap()[en.ex], sd = en.slotDef || { lo: 8, hi: 12 }, step = slotStep(sd, x);
    return '<div class="inputs' + (compact ? ' compact' : '') + '"><label class="stepper"><span class="lab">' + (x.hold === 'body' ? 'Added weight' : 'Weight') + ', kg</span><span class="box"><button type="button" data-act="bump" data-k="w" data-v="-' + step + '" aria-label="Less weight">−</button>' +
      '<input class="val num" inputmode="decimal" data-draft="w" value="' + numFmt(d.w || 0) + '" aria-label="Weight in kg"><button type="button" data-act="bump" data-k="w" data-v="' + step + '" aria-label="More weight">+</button></span></label>' +
      '<label class="stepper"><span class="lab">Reps' + (x.perSide ? ' each side' : '') + ' · aim ' + repsText(setSd(sd, en.sets.length)) + '</span><span class="box"><button type="button" data-act="bump" data-k="r" data-v="-1" aria-label="Fewer reps">−</button><input class="val num" inputmode="numeric" data-draft="r" value="' + (d.r || 0) + '" aria-label="Reps"><button type="button" data-act="bump" data-k="r" data-v="1" aria-label="More reps">+</button></span></label></div>' +
      (x.hold === 'body' && (fullBw(en.ex, x) || d.band || (en.lt && en.lt.e.sets.some(function (q) { return q.band; }))) ? bandChips(en, d) : '') + // bands where they help: pull-ups, dips, or wherever you've used one
      '<p class="livee1" data-live>' + liveLine(a, ei, d) + '</p>' +
      (x.hold === 'body' ? '' : '<button type="button" class="upt' + (d.up ? ' on' : '') + '" role="switch" aria-checked="' + !!d.up + '" data-act="toggleUp"><span class="sw" aria-hidden="true"></span><span>↑ Move up next time</span><span class="hint">' + (d.upSet ? 'your choice' : d.up ? d.upWhy || 'top of the range' : '') + '</span></button>');
  }
  function bandChips(en, d) {
    var L = bandsAll(), cur = d.band ? (bandOf(d.band) || { n: d.band }) : null, l = en.lt ? en.lt.e.sets[en.sets.length] : null;
    var chip = function (b) { var on = b ? !!cur && cur.n === b.n : !cur; return '<button type="button" class="bchip" data-act="pickBand" data-v="' + (b ? esc(b.n) : '') + '" aria-pressed="' + on + '">' + bandSw(b) + '<span>' + (b ? esc(b.n) : 'No band') + '<small class="num">' + (b ? '≈' + numFmt(Math.round(bandHelp(b))) + ' kg' : 'no help') + '</small></span></button>'; };
    var lastTxt = l ? ((l.band || '') === (d.band || '') ? 'Same as this set last time' : 'Last time: ' + bandName(l.band)) : '';
    return '<div class="bandrow"><div class="bhead"><span class="lab">Band</span><span class="hint">More help → less</span></div><div class="bchips">' + L.map(chip).join('') + chip(null) + '</div>' + (lastTxt ? '<p class="hint bnote">' + lastTxt + '</p>' : '') + '</div>';
  }
  function startSession(letter) {
    var T = training(), pw = planW(letter), L = sessionLabel(letter), now = Date.now();
    var a = { id: 'w-' + todayISO() + '-' + L.label + '-' + now.toString(36), date: todayISO(), plan: T.plan && T.plan.id, workout: letter, n: L.n, label: L.label, start: new Date(now).toISOString(), cur: 0, rest: null, go: null, entries: [] };
    (pw ? pw.slots : []).forEach(function (sl) {
      var lt = lastTime(letter, sl.ex, null, sl.slot);
      a.entries.push({ ex: sl.ex, slot: sl.slot, slotDef: { sets: sl.sets, lo: sl.lo, hi: sl.hi, open: sl.open, rest: sl.rest, step: sl.step, start: sl.start, reps: sl.reps, together: sl.together }, lt: lt ? { wid: lt.w.id, label: lt.w.label, same: lt.same, e: { reps: lt.e.reps, sets: lt.e.sets.map(function (s) { return { w: s.w, r: s.r, band: s.band, up: s.up }; }) }, bar: lt.e.bar } : null, sets: [] });
    });
    a.draft = draftFor(a, 0);
    T.active = a; T.justDone = null; save(); keepAwake(true); render(); window.scrollTo(0, 0);
  }
  function restLeft(a, now) { return a.rest ? a.rest.end - now : 0; }
  // The rest timer reached zero (seen now, or while the phone was locked): "go" was at its end
  function settleRest(a, now, skipped) {
    var r = a.rest; if (!r) return false;
    var goAt = skipped ? now : r.end, en = a.entries[r.ei], s = en && en.sets[r.si];
    if (s) { s.rest = Math.round((goAt - r.start) / 1000); if (skipped) s.restSkipped = true; }
    a.go = goAt; a.rest = null; return true;
  }
  function tick() {
    var T = S.training, a = T && T.active; if (!a) { stopTick(); return; }
    var now = Date.now();
    if (a.rest && restLeft(a, now) <= 0) {
      settleRest(a, now, false); save();
      var here = screen === 'home' && S.ui.section === 'gym', quiet = allPlannedDone(a);
      if (here) render();
      if (quiet) return; // nothing planned next, so no need to call you back
      if (here && document.visibilityState === 'visible') flash(); else a.flashOnReturn = true;
      return;
    }
    var c = document.querySelector('[data-clock]'); if (c) c.textContent = clockFmt(now - new Date(a.start));
    if (a.rest) {
      var left = restLeft(a, now), t = document.querySelector('[data-left]'); if (t) t.textContent = mmss(Math.ceil(left / 1000));
      var ring = document.querySelector('[data-ring]'); if (ring) { var C = +ring.getAttribute('data-c'); ring.style.strokeDashoffset = (C * (1 - left / (a.rest.end - a.rest.start))).toFixed(1); }
    } else if (a.go) {
      var o = document.querySelector('[data-over]'); if (o) o.textContent = mmss(Math.floor((now - a.go) / 1000));
    }
  }
  function startTick() { if (!tickTimer) tickTimer = setInterval(tick, 250); }
  function stopTick() { if (tickTimer) { clearInterval(tickTimer); tickTimer = null; } }
  function mmss(s) { s = Math.max(0, s); return Math.floor(s / 60) + ':' + pad(s % 60); }
  function clockFmt(ms) { var s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600); return h ? h + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60) : mmss(s); }
  function keepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; l.addEventListener('release', function () { wakeLock = null; }); }).catch(function () {});
      if (!on && wakeLock) { wakeLock.release(); wakeLock = null; }
    } catch (e) {}
  }
  // A quiet flash instead of a sound: three slow pulses (well under the 3-per-second safety limit)
  function flash() {
    var f = document.createElement('div'); f.className = 'flash'; f.setAttribute('aria-hidden', 'true');
    document.body.appendChild(f); setTimeout(function () { f.remove(); }, 2700);
    var live = document.getElementById('live-status'); if (live) live.textContent = 'Rest over';
  }
  function pop(kind, kick, title, sub, opt) { // queued: records first, then levels, then milestones
    var pri = { pr: 0, lv: 1, ms: 2 }; popQ.push([kind, kick, title, sub, opt]);
    popQ.sort(function (x, y) { return pri[x[0]] - pri[y[0]]; });
    if (!popBusy) setTimeout(nextPop, 0);
  }
  function nextPop() {
    var p = popQ.shift(); if (!p) { popBusy = false; return; } popBusy = true;
    var d = document.createElement('div'), o = p[4] || {}; d.className = 'pop ' + p[0] + (o.level ? ' lvup' : ''); d.setAttribute('role', 'status'); if (o.level) d.setAttribute('data-level', o.level);
    d.innerHTML = '<span class="ic">' + (p[0] === 'pr' ? 'PR' : p[0] === 'lv' ? I.medal : I.trophy) + '</span><span class="tx"><span>' + esc(p[1]) + '</span><b>' + esc(p[2]) + '</b><em>' + esc(p[3]) + '</em></span>';
    document.body.appendChild(d); requestAnimationFrame(function () { d.classList.add('in'); });
    var done = function () { if (!d.parentNode) return; d.classList.remove('in'); if (o.done) o.done(); setTimeout(function () { d.remove(); nextPop(); }, 250); };
    d.addEventListener('click', done); setTimeout(done, o.long ? 6500 : popQ.length ? 2800 : 4200); // shorter when more are waiting
  }
  function asWorkout(a, endMs) { // the session in progress, as a finished workout
    var w = { id: a.id, date: a.date, plan: a.plan || undefined, workout: a.workout, n: a.n, label: a.label, source: 'Terrapin', start: a.start, end: new Date(endMs || Date.now()).toISOString(), entries: [] };
    a.entries.forEach(function (en) { if (!en.sets.length) return; var e = { ex: en.ex, slot: en.slot, sets: en.sets.map(function (s) { var o = { w: s.w, r: s.r, at: s.at }; ['band', 'note', 'rest', 'restSkipped', 'setTime', 'up'].forEach(function (k) { if (s[k] != null && s[k] !== '') o[k] = s[k]; }); return o; }) }; if (perSet(en.slotDef)) e.reps = en.slotDef.reps; if (en.slotDef) e.rx = rxOf(en.slotDef); if (en.lt && en.lt.bar) e.bar = en.lt.bar; if (!en.slot && en.slotDef) e.def = en.slotDef; if (en.swapped) e.swapped = en.swapped; w.entries.push(e); });
    if (a.note) w.note = a.note;
    return w;
  }
  // Stats with the session in progress included (for PRs and milestones as you go)
  function statsWith(a) {
    var T = training(), keep = T.workouts, w = asWorkout(a);
    T.workouts = w.entries.length ? keep.concat([w]) : keep;
    try { return gymStats(); } finally { T.workouts = keep; }
  }
  // After weight or reps change: refresh the live e1RM line, and the move-up switch unless you've set it yourself
  function draftChanged(a) {
    var d = a.draft, en = a.entries[a.cur], x = exMap()[en.ex], sd = en.slotDef || { hi: 12 };
    if (!d.upSet && x.hold !== 'body') { var ud = upDefault(en, x, en.sets.length, d.r); d.up = ud.up; d.upWhy = ud.why; }
    var L = document.querySelector('[data-live]'); if (L) L.innerHTML = liveLine(a, a.cur, d);
    var C = document.querySelector('[data-livecell]'); if (C) { var lc = en.lt ? en.lt.e.sets[en.sets.length] : null; C.innerHTML = setCell(x, d); C.className = C.className.replace(/\b(up|dn|lv)\b/g, '').replace(/\s+/g, ' ').trim() + ' ' + (setVs(x, d, lc) || 'lv'); }
    var U = document.querySelector('[data-act=toggleUp]'); if (U) { U.classList.toggle('on', !!d.up); U.setAttribute('aria-checked', !!d.up); var hh = U.querySelector('.hint'); if (hh) hh.textContent = d.upSet ? 'your choice' : d.up ? d.upWhy || 'top of the range' : ''; }
  }
  function logSet() {
    var a = training().active, en = a.entries[a.cur], x = exMap()[en.ex], d = a.draft || draftFor(a, a.cur), now = Date.now();
    var w = +d.w, r = Math.round(+d.r); if (!(r > 0) || !(w >= 0) || isNaN(w)) { toast('Enter the weight and reps first', 'err'); return; }
    var before = statsWith(a);
    if (a.rest) { settleRest(a, now, true); a.go = null; } // logged during rest: we can't know when the set began
    var s = { w: w, r: r, at: new Date(now).toISOString() };
    if (x.hold !== 'body') s.up = !!d.up;
    if (d.band) s.band = d.band; if (d.note && d.note.trim()) s.note = d.note.trim();
    if (a.go && now - a.go < 15 * 60000) s.setTime = Math.round((now - a.go) / 1000);
    en.sets.push(s); a.go = null;
    var sdM = en.slotDef, mM = mainSet(sdM); if (sdM && sdM.together && mM === en.sets.length - 1 && x.hold !== 'body') en.sets.forEach(function (q) { q.up = s.up; }); // 2.86
    var after = statsWith(a), si = en.sets.length - 1;
    // PR?
    var v = x.hold === 'body' ? null : e1(w, r), wid = a.id, ei = a.entries.indexOf(en);
    var wIdx = 0; asWorkout(a).entries.forEach(function (e, k) { if (e.ex === en.ex && e.slot === en.slot) wIdx = k; });
    var isPr = after.pr[wid] && after.pr[wid][wIdx + '-' + si];
    if (isPr && v == null) pop('pr', 'New personal record', x.name + ' · ' + r + ' reps', 'Most reps ever with ' + repWhat(x, en.sets[si]) + ', up from ' + before.repBest[repKey(en.ex, en.sets[si])] + '.');
    else if (isPr) { var prevBest = 0; (before.series[en.ex] || []).forEach(function (p) { if (p.v > prevBest) prevBest = p.v; }); var bwT = x.hold === 'barbell' ? bwOn(todayISO()) : null; pop('pr', 'New personal record', x.name + ' ' + numFmt(w) + ' kg × ' + r, 'e1RM ' + f1(v) + ' kg' + (bwT ? ' · ' + x2(v / bwT) + ' bodyweight' : ', up from ' + f1(prevBest))); }
    // Rest, then on to the next set (or the next exercise)
    var sd = en.slotDef, planned = sd ? sd.sets : 3;
    a.rest = { start: now, end: now + ((sd && sd.rest) || 90) * 1000, ei: ei, si: si };
    if (en.sets.length >= planned && a.cur < a.entries.length - 1) { var nx2 = nextUnfinished(a, a.cur); if (nx2 != null) a.cur = nx2; }
    a.draft = draftFor(a, a.cur); a.noteOpen = false;
    save(); render(); window.scrollTo(0, 0);
  }
  function nextUnfinished(a, from) {
    for (var k = 1; k <= a.entries.length; k++) { var i = (from + k) % a.entries.length, e = a.entries[i]; if (e.sets.length < ((e.slotDef && e.slotDef.sets) || 3)) return i; }
    return null;
  }
  function finishSession() {
    var T = training(), a = T.active; if (!a) return;
    if (a.rest) settleRest(a, Date.now(), true);
    var w = asWorkout(a, a.entries.reduce(function (m, en) { var s = en.sets[en.sets.length - 1]; return s && Date.parse(s.at) > m ? Date.parse(s.at) : m; }, Date.parse(a.start)));
    T.active = null; keepAwake(false); stopTick();
    if (!w.entries.length) { save(); render(); toast('Nothing logged, so nothing saved'); return; }
    T.workouts.push(w); T.justDone = w.id;
    T.reveal = sessionUnlocks(w, gymStats()).length ? { wid: w.id, i: 0 } : null;
    save(); render(); window.scrollTo(0, 0);
  }
  // Everything a session unlocked first: milestones, bodyweight steps, then strength levels
  function sessionUnlocks(w, st) {
    var out = [], mine = function (o) { return o && o.w && o.w.id === w.id; };
    MILESTONES.forEach(function (m) {
      var b = st.unlockBy[m[0]]; if (st.unlock[m[0]] !== w.date || !mine(b)) return;
      var bx = m[1] === 'Rep' && b.ex && st.EX[b.ex], first = st.ws[0], tier = 'Total';
      if (bx) { var nl = LIFT_MS[LIFT_MS.indexOf(m) + 1];
        out.push({ ic: 'barbell', tag: 'Lift', unit: m[0], what: MS_WHAT[m[0]] || '', kick: 'Achievement unlocked · ' + bx.name, lead: liftLead(bx.name), title: m[0], facts: [[msShort(m[0], true), kgTxt(m[2] * 1000)], ['Your rep', repWt(bx, b.s)]], sub: '', next: nl ? 'Next on ' + exLow(bx.name) + ': ' + msClue(nl) + ', at ' + fmtMass(nl[2]) + '.' : '', nt: nl && nl[0], line: 'Lift · ' + liftSay(bx.name, m, true) + ' · ' + repWt(bx, b.s), ex: bx.name, exId: b.ex });
        return; }
      var nx = msTrack(MS_TIERS[msTierKey(m[1])], m[2] + 1e-9).next;
      out.push({ ic: 'stack', tag: 'Total', unit: m[0], what: MS_WHAT[m[0]] || '', kick: 'Achievement unlocked · Total lifted', ex: 'Total lifted' + (first ? ' since ' + fmtShort(first.date) : ''), lead: 'You’ve now lifted more than', title: m[0], facts: [[msShort(m[0], true), fmtMass(m[2])], ['Your total', fmtMass(st.total)]], sub: '', next: nx ? 'Next: ' + msClue(nx) + ', at ' + fmtMass(nx[2]) + '.' : '', nt: nx && nx[0], line: 'Total · ' + fmtMass(m[2]) + (first ? ' lifted since ' + fmtShort(first.date) : '') });
    });
    Object.keys(st.lvl).forEach(function (b) {
      var A = st.lvl[b].unlock;
      [0, 1, 2, 3, 4].forEach(function (k) { if (!mine(A[k])) return;
        out.push({ ic: 'medal', kick: 'Level up · ' + BIG[b].toLowerCase(), title: LEVELS[k] + ' ' + liftWho(b), sub: levelMean(k, b) + '. e1RM ' + f1(A[k].e1) + ' kg at ' + f1(A[k].bw) + ' kg.', next: k < 4 ? 'Next: ' + LEVELS[k + 1] + ', ' + Math.round(stdAt(b, A[k].bw)[k + 1]) + ' kg.' : '', nt: k < 4 && LEVELS[k + 1] + ' ' + liftWho(b), line: 'Level up · ' + levelMean(k).toLowerCase() });
      });
    });
    var got = {}; out.forEach(function (u) { got[u.title] = 1; });
    out.forEach(function (u) { if (u.nt && got[u.nt]) u.next = ''; }); // don't point to the next one when this session got that too
    return out;
  }
  // An achievement's card, opened from any list after the session: the same card as the end-of-session pop-up, told in the past
  var achView = null; // { name, ex } while a card is open
  function pairNote(x) { return x && x.hold === 'pair' ? (x.lifts === 'both' ? 'Both dumbbells count: your legs lift both' : 'One dumbbell counts: each arm lifts its own') : ''; }
  function achCardData(name, exId, st) {
    var m = MILESTONES.filter(function (q) { return q[0] === name; })[0]; if (!m || !st.unlock[name]) return null;
    var first = st.ws[0], who = (S.profile && S.profile.name) || 'You';
    if (m[1] === 'Rep') {
      var g = exId && st.lift[exId] && st.lift[exId].got[name], b = st.unlockBy[name], ex = g ? exId : b.ex, w = g ? g.w : b.w, s = g ? g.s : b.s, bx = st.EX[ex];
      var did = Object.keys(st.lift).filter(function (id) { return st.lift[id].got[name]; }).length, verb = liftVerb(bx.name) || 'repped';
      return { name: name, ic: 'barbell', tag: 'Lift', unit: name, what: MS_WHAT[name] || '', ex: bx.name, exId: ex, title: name,
        lead: 'You ' + verb, shareLead: who + ' ' + verb, when: fmtDay(w.date, true) + (w.label ? ' · ' + w.label : ''),
        facts: [[msShort(name, true), kgTxt(m[2] * 1000)], ['Your rep', repWt(bx, s)]], shareFacts: [[msShort(name, true), kgTxt(m[2] * 1000)], [who === 'You' ? 'Your rep' : who + '’s rep', repWt(bx, s)]],
        note: pairNote(bx), more: did > 1 ? 'See all ' + did + ' lifts that did it' : 'See the lift that did it' };
    }
    var b2 = st.unlockBy[name], tot = 0, then = 0; st.ws.forEach(function (w) { tot += sessKg(w, st.EX) / 1000; if (w === b2.w) then = tot; });
    return { name: name, ic: 'stack', tag: 'Total', unit: name, what: MS_WHAT[name] || '', ex: 'Total lifted' + (first ? ' since ' + fmtShort(first.date) : ''), title: name,
      lead: 'You lifted more than', shareLead: who + ' lifted more than', when: 'Passed ' + fmtDay(b2.w.date, true) + (b2.w.label ? ' · ' + b2.w.label : ''),
      facts: [[msShort(name, true), fmtMass(m[2])], ['Your total then', fmtMass(then)]], shareFacts: [[msShort(name, true), fmtMass(m[2])], [who === 'You' ? 'Your total' : who + '’s total', fmtMass(then)]],
      more: 'See the session that did it' };
  }
  function shareBtn(name, exId) { return '<button type="button" class="x sh" data-act="shareAch" data-v="' + esc(name) + '"' + (exId ? ' data-ex="' + esc(exId) + '"' : '') + ' aria-label="Share as an image">' + I.share + '</button>'; }
  function achOverlay(st) {
    var u = achView && achCardData(achView.name, achView.ex, st); if (!u) { achView = null; return ''; }
    var un = isGroup(u.unit) ? msName(u.unit) : unitNoun(u.unit);
    return '<div class="reveal one" data-act="achClose" role="dialog" aria-modal="true" aria-label="' + esc(u.tag) + ' achievement"><div class="rc ach" data-act="noop">' + shareBtn(u.name, u.exId) + '<button type="button" class="x" data-act="achClose" aria-label="Close">✕</button>' +
      '<div class="badgei t-' + u.tag.toLowerCase() + '">' + I[u.ic] + '<b>' + esc(u.tag) + '</b></div><span class="ex">' + esc(u.ex) + '</span>' +
      '<h2>' + esc(u.lead) + (/ /.test(u.title) ? ' ' : ' ') + '<em>' + esc(msName(u.title)) + '</em></h2>' + (u.what ? '<p class="what">' + esc(u.what) + '</p>' : '') +
      '<div class="facts">' + u.facts.map(function (f) { return '<span><i>' + esc(f[0]) + '</i><b class="num">' + esc(f[1]) + '</b></span>'; }).join('') + '</div>' +
      (u.note ? '<p class="pnote">' + esc(u.note) + '</p>' : '') + '<p class="when">' + esc(u.when) + '</p>' +
      (S.ui.allUnit === u.unit ? '<p class="ulink">✓ Trophies counts in ' + esc(un) + '</p>' : '<button type="button" class="ulink" data-act="useUnit" data-v="' + esc(u.unit) + '">Count in ' + esc(un) + ' ›</button>') +
      '<button type="button" class="ulink more" data-act="achMore" data-v="' + esc(u.name) + '">' + esc(u.more) + ' ›</button></div>' +
      '<button type="button" class="btn" data-act="achClose">Done</button></div>';
  }
  // The shared image: the card drawn afresh at 4:5 in the app's own colours (light or dark, as set), your name in place of "you"
  function achCanvas(u) {
    var W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var c = cv.getContext('2d'), css = getComputedStyle(document.documentElement), v = function (k, d) { return (css.getPropertyValue(k) || '').trim() || d; };
    var BG = v('--bg', '#121214'), SURF = v('--surface', '#1c1c20'), RAISED = v('--raised', '#26262b'), LINE = v('--line', '#2e2e34'), TEXT = v('--text', '#f2f1f5'), SOFT = v('--soft', '#b9b7c2'), MUTED = v('--muted', '#8d8a97'), ACC = v('--accent', '#b7a6ff');
    var rr = function (x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
    var X = 64, Y = 64, CW = W - 128, CH = H - 128 - 84, TINT = v('--tint', RAISED), TINTX = v('--tint-text', TEXT), lift = u.tag === 'Lift';
    var frame = function () { c.fillStyle = BG; c.fillRect(0, 0, W, H); rr(X, Y, CW, CH, 56); c.fillStyle = SURF; c.fill(); c.lineWidth = 2; c.strokeStyle = LINE; c.stroke(); };
    var body = function (y) {
    c.textAlign = 'center'; c.textBaseline = 'alphabetic'; var cx = W / 2;
    // badge: tinted for Lift, plain for Total, as in the app
    rr(cx - 120, y, 240, 240, 64); c.fillStyle = lift ? TINT : RAISED; c.fill();
    if (u._icon) c.drawImage(u._icon, cx - 60, y + 40, 120, 120);
    c.fillStyle = lift ? TINTX : TEXT; c.font = "700 38px 'Mona Sans'"; if ('letterSpacing' in c) c.letterSpacing = '4px'; c.fillText(u.tag.toUpperCase(), cx, y + 206); if ('letterSpacing' in c) c.letterSpacing = '0px';
    y += 240 + 74; c.fillStyle = SOFT; c.font = "600 34px 'Mona Sans'"; c.fillText(u.ex, cx, y);
    // headline: lead in text colour, the name in the accent, lines balanced so the name never sits alone
    var words = [], lead = u.shareLead.split(' '), nm = msName(u.title).split(' ');
    lead.forEach(function (t) { words.push({ t: t, a: 0 }); });
    if (nm.length === 1) words[words.length - 1] = { t: words[words.length - 1].t + ' ', a: 0, glue: nm[0] }; else nm.forEach(function (t) { words.push({ t: t, a: 1 }); });
    var size = 84, maxW = CW - 120, lines;
    var lay = function (wd) { var L = [[]], cur = 0; c.font = "700 " + size + "px 'Hubot Sans'"; words.forEach(function (w) { var txt = w.t + (w.glue || ''), ww = c.measureText(txt + ' ').width; if (cur + ww > wd + c.measureText(' ').width && L[L.length - 1].length) { L.push([]); cur = 0; } L[L.length - 1].push(w); cur += ww; }); return L; };
    for (;;) { lines = lay(maxW); if (lines.length <= 4 || size <= 56) break; size -= 6; }
    var n0 = lines.length, lo = maxW * 0.5, hi = maxW; while (hi - lo > 4) { var mid = (lo + hi) / 2; if (lay(mid).length > n0) lo = mid; else hi = mid; } lines = lay(hi);
    var lh = size * 1.08; y += 56 + size * 0.9;
    lines.forEach(function (L) {
      var segs = []; L.forEach(function (w, i) { var sp = i < L.length - 1 ? ' ' : ''; segs.push({ t: w.t, col: w.a ? ACC : TEXT }); if (w.glue) segs.push({ t: w.glue, col: ACC }); if (sp) segs.push({ t: ' ', col: TEXT }); });
      c.font = "700 " + size + "px 'Hubot Sans'"; var tw = segs.reduce(function (s, g) { return s + c.measureText(g.t).width; }, 0), x0 = cx - tw / 2;
      c.textAlign = 'left'; segs.forEach(function (g) { c.fillStyle = g.col; c.fillText(g.t, x0, y); x0 += c.measureText(g.t).width; }); c.textAlign = 'center'; y += lh;
    });
    y += -lh + 84;
    if (u.what) { c.fillStyle = SOFT; c.font = "500 32px 'Mona Sans'"; var ww = u.what.split(' '), ln = '', out = []; ww.forEach(function (t) { var tt = ln ? ln + ' ' + t : t; if (c.measureText(tt).width > maxW && ln) { out.push(ln); ln = t; } else ln = tt; }); out.push(ln); out.forEach(function (l) { c.fillText(l, cx, y); y += 42; }); }
    // two tiles
    y += 26; var tw2 = (CW - 120 - 24) / 2;
    u.shareFacts.forEach(function (f, i) {
      var tx = X + 60 + i * (tw2 + 24); rr(tx, y, tw2, 176, 32); c.fillStyle = RAISED; c.fill();
      c.fillStyle = SOFT; c.font = "500 32px 'Mona Sans'"; var lab = f[0]; while (c.measureText(lab).width > tw2 - 48 && lab.length > 4) lab = lab.slice(0, -2); if (lab !== f[0]) lab = lab.replace(/\s*\S?$/, '') + '…';
      c.fillText(lab, tx + tw2 / 2, y + 62); c.fillStyle = TEXT; c.font = "700 60px 'Hubot Sans'"; c.fillText(f[1], tx + tw2 / 2, y + 136);
    });
    y += 176 + 70; c.fillStyle = MUTED; c.font = "500 32px 'Mona Sans'"; if (u.note) { c.fillText(u.note, cx, y); y += 46; } c.fillText(u.when, cx, y);
    return y;
    };
    // lay it out once to measure, then draw it centred in the card
    var top0 = Y + 96, avail = CH - 96 * 2; frame(); var hgt = body(top0) - top0, s = Math.min(1, avail / hgt), off = (avail - hgt * s) / 2;
    frame(); c.save(); c.translate(W / 2, top0 + off); c.scale(s, s); c.translate(-W / 2, -top0); body(top0); c.restore(); var cx = W / 2; // a long headline shrinks the whole card's content to fit, centred
    // signature under the card
    var fy = H - 64 - 26; if (ICON_IMG.complete && ICON_IMG.naturalWidth) { c.save(); rr(cx - 118, fy - 34, 48, 48, 12); c.clip(); c.drawImage(ICON_IMG, cx - 118, fy - 34, 48, 48); c.restore(); }
    c.textAlign = 'left'; c.fillStyle = SOFT; c.font = "700 34px 'Hubot Sans'"; c.fillText('Terrapin', cx - 56, fy + 2);
    return cv;
  }
  function iconImage(svg, col) {
    return new Promise(function (ok) {
      var img = new Image(), s = svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" fill="none" stroke="' + col + '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ');
      img.onload = function () { ok(img); }; img.onerror = function () { ok(null); }; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
    });
  }
  function achImage(name, exId) { // a promise of the canvas, fonts and icon loaded first
    var u = achCardData(name, exId, gymStats()); if (!u) return Promise.resolve(null);
    var cs0 = getComputedStyle(document.documentElement), col = ((u.tag === 'Lift' ? cs0.getPropertyValue('--tint-text') : '') || cs0.getPropertyValue('--text') || '#fff').trim();
    var ready = [iconImage(I[u.ic], col).then(function (im) { u._icon = im; }), ICON_IMG.decode ? ICON_IMG.decode().catch(function () {}) : null];
    if (document.fonts && document.fonts.load) ready.push(document.fonts.load("700 84px 'Hubot Sans'"), document.fonts.load("500 32px 'Mona Sans'"), document.fonts.load("600 34px 'Mona Sans'"), document.fonts.load("700 38px 'Mona Sans'"));
    return Promise.all(ready).then(function () { return achCanvas(u); }, function () { return achCanvas(u); });
  }
  window.__achImage = function (name, exId) { return achImage(name, exId).then(function (cv) { return cv && cv.toDataURL('image/png'); }); }; // used by the tests
  function revealCard(list, i) {
    var u = list[i];
    if (u.tag) { // achievements: LIFT or TOTAL inside the icon; "You just squatted Blastoise", balanced so the name never sits alone
      var un = u.unit && (isGroup(u.unit) ? msName(u.unit) : unitNoun(u.unit));
      return '<div class="reveal" data-act="revealNext" role="dialog" aria-modal="true" aria-label="Achievement unlocked"><div class="rc ach">' + shareBtn(u.unit, u.exId) + '<button type="button" class="x" data-act="revealClose" aria-label="Close">✕</button>' +
        '<div class="badgei t-' + u.tag.toLowerCase() + '">' + I[u.ic] + '<b>' + esc(u.tag) + '</b></div><span class="ex">' + esc(u.ex || '') + '</span>' +
        '<h2>' + esc(u.lead) + (/ /.test(u.title) ? ' ' : '\u00a0') + '<em>' + esc(msName(u.title)) + '</em></h2>' + (u.what ? '<p class="what">' + esc(u.what) + '</p>' : '') +
        '<div class="facts">' + u.facts.map(function (f) { return '<span><i>' + esc(f[0]) + '</i><b class="num">' + esc(f[1]) + '</b></span>'; }).join('') + '</div>' +
        (u.unit ? (S.ui.allUnit === u.unit ? '<p class="ulink">✓ Trophies counts in ' + esc(un) + '</p>' : '<button type="button" class="ulink" data-act="useUnit" data-v="' + esc(u.unit) + '">New unit unlocked: count in ' + esc(un) + ' ›</button>') : '') + '</div>' +
        (list.length > 1 ? '<div class="dots">' + list.map(function (_, k) { return '<i' + (k === i ? ' class="on"' : '') + '></i>'; }).join('') + '</div>' : '') +
        '<button type="button" class="btn" data-act="revealNext">' + (i < list.length - 1 ? 'Next' : 'See your session') + '</button>' +
        (list.length > 1 ? '<span class="hint">' + (i + 1) + ' of ' + list.length + ' · tap anywhere for the next</span>' : '') + '</div>';
    }
    return '<div class="reveal" data-act="revealNext" role="dialog" aria-modal="true" aria-label="Unlocked this session"><div class="rc"><button type="button" class="x" data-act="revealClose" aria-label="Close">✕</button>' +
      '<div class="big' + (u.tag ? ' t-' + u.tag.toLowerCase() : '') + '">' + I[u.ic] + '</div>' + (u.tag ? '<span class="k">' + esc(u.kick.split(' · ')[0]) + '</span><span class="kx"><b class="tagp">' + esc(u.tag) + '</b>' + esc(u.kick.split(' · ').slice(1).join(' · ')) + '</span>' : '<span class="k">' + esc(u.kick) + '</span>') + (u.lead ? '<p class="lead">' + esc(u.lead) + '</p>' : '') + '<h2>' + esc(u.title) + '</h2>' + (u.what ? '<p class="what">' + esc(u.what) + '</p>' : '') +
      (u.facts ? '<div class="facts">' + u.facts.map(function (f) { return '<span><i>' + esc(f[0]) + '</i><b class="num">' + esc(f[1]) + '</b></span>'; }).join('') + '</div>' : '') + (u.sub ? '<p>' + esc(u.sub) + '</p>' : '') + (u.next ? '<p class="hint">' + esc(u.next) + '</p>' : '') + (u.unit ? '<div class="newunit"><span class="k">New unit unlocked</span><span>Count your lifting in ' + esc(isGroup(u.unit) ? msName(u.unit) : unitNoun(u.unit)) + '. So far you’ve lifted <b class="num">' + esc(unitAmt(gymStats().total, u.unit)) + '</b>.</span>' + (S.ui.allUnit === u.unit ? '<span class="used">✓ Trophies now counts in these</span>' : '<button type="button" class="linkbtn" data-act="useUnit" data-v="' + esc(u.unit) + '">Count in these on Trophies</button>') + '</div>' : '') + '</div>' +
      (list.length > 1 ? '<div class="dots">' + list.map(function (_, k) { return '<i' + (k === i ? ' class="on"' : '') + '></i>'; }).join('') + '</div>' : '') +
      '<button type="button" class="btn" data-act="revealNext">' + (i < list.length - 1 ? 'Next' : 'See your session') + '</button>' +
      (list.length > 1 ? '<span class="hint">' + (i + 1) + ' of ' + list.length + ' · tap anywhere for the next</span>' : '') + '</div>';
  }
  function allPlannedDone(a) { return !a.addExtra && plannedLeft(a) === 0; }
  function plannedLeft(a) { return a.entries.reduce(function (n, e) { return n + Math.max(0, ((e.slotDef && e.slotDef.sets) || 0) - e.sets.length); }, 0); }

  // ----- live screens -----
  function startCard() {
    var nx = nextSession(); if (!nx) return '';
    var pw = planW(nx.letter), EX = exMap();
    var rows = pw.slots.map(function (sl) {
      var x = EX[sl.ex]; if (!x) return '';
      var lt = lastTime(nx.letter, sl.ex, null, sl.slot), sg = lt && suggestFirst(sl, x, lt);
      var wt = x.hold === 'body' ? (sg && sg.band ? esc(sg.band) + ' band' : 'bodyweight') : sg ? (sg.up ? 'try ' : '') + numFmt(sg.w) + ' kg' : '';
      return '<div><span>' + esc(x.name) + '</span><span class="num">' + setsReps(sl) + (wt ? ' · ' + wt : '') + '</span></div>';
    }).join('');
    return '<section class="card startc"><div class="startc-top"><span class="badge">' + esc(nx.label) + '</span><div class="startc-tt"><span class="hint">Next in your rotation</span><h2 class="ex-name">Session ' + esc(nx.label) + ' · ' + esc(pw.title || '') + '</h2></div></div>' +
      '<div class="exlist">' + rows + '</div><button type="button" class="btn" data-act="startSess" data-v="' + esc(nx.letter) + '">Start ' + esc(nx.label) + '</button>' +
      '<div class="startc-alt"><button type="button" class="linkbtn" data-act="pickSess">Do a different session</button><button type="button" class="linkbtn" data-act="startFree">Start an empty session</button></div></section>';
  }
  function liveHead(a) {
    return '<header class="lhead"><div class="grow"><span class="eyebrow">' + (a.workout ? 'Session ' + esc(a.label) + ' · ' + esc(wTitle(a)) : 'Free session') + '</span><span class="clock num" data-clock>' + clockFmt(Date.now() - new Date(a.start)) + '</span></div>' +
      '<button type="button" class="finbtn" data-act="finishSess">Finish</button></header>';
  }
  function stepsBar(a) {
    var tot = 0, done = 0; a.entries.forEach(function (e) { var p = (e.slotDef && e.slotDef.sets) || 3; tot += p; done += Math.min(p, e.sets.length); });
    var x = a.entries[a.cur] && exMap()[a.entries[a.cur].ex];
    return '<button type="button" class="sessline" data-act="sessOverview" aria-label="Exercise ' + (a.cur + 1) + ' of ' + a.entries.length + ', ' + done + ' of ' + tot + ' planned sets. All exercises"><span class="sl-t"><b>Exercise ' + (a.cur + 1) + ' of ' + a.entries.length + '</b><span class="hint num"> · ' + done + ' of ' + tot + ' sets</span></span><span class="sl-all">All exercises' + I.down + '</span></button>' +
      '<div class="sessbar" aria-hidden="true">' + a.entries.map(function (e, i) {
        var p = (e.slotDef && e.slotDef.sets) || 3, n = Math.min(p, e.sets.length);
        return '<span class="sb-seg' + (i === a.cur ? ' cur' : '') + (n >= p ? ' full' : '') + '" style="flex-grow:' + p + '"><i style="width:' + (n / p * 100).toFixed(1) + '%"></i></span>';
      }).join('') + '</div>';
  }

  function viewLive(a) {
    if (a.rest && restLeft(a, Date.now()) <= 0) settleRest(a, Date.now(), false);
    var h = liveHead(a) + stepsBar(a) + '<p id="live-status" class="sr-only" aria-live="polite"></p>';
    if (a.rest) {
      var r = a.rest, left = restLeft(a, Date.now()), C = 2 * Math.PI * 100, en = a.entries[r.ei], s = en.sets[r.si], nxEn = a.entries[a.cur], dft = a.draft || {};
      var nxP = (nxEn.slotDef && nxEn.slotDef.sets) || 3, nxX = exMap()[nxEn.ex];
      var quiet = allPlannedDone(a), k = nxEn.sets.length;
      h += '<section class="card rest' + (quiet ? ' met' : '') + '"><span class="hint">Rest</span><div class="rring"><svg viewBox="0 0 220 220" aria-hidden="true"><circle cx="110" cy="110" r="100" class="track"/><circle cx="110" cy="110" r="100" class="prog" data-ring data-c="' + C.toFixed(1) + '" stroke-dasharray="' + C.toFixed(1) + '" style="stroke-dashoffset:' + (C * (1 - left / (r.end - r.start))).toFixed(1) + '"/></svg>' +
        '<div class="in"><span class="t num" data-left>' + mmss(Math.ceil(left / 1000)) + '</span><span class="hint num">of ' + mmss(Math.round((r.end - r.start) / 1000)) + '</span></div></div>' +
        '<div class="justdid"><span>' + esc(exMap()[en.ex].name.split(' ').slice(-1)[0]) + ' set ' + (r.si + 1) + ' · <b class="num">' + setText(exMap()[en.ex], s) + '</b></span>' + (s.setTime != null ? '<span>Set time <b class="num">' + mmss(s.setTime) + '</b></span>' : '') + '</div>';
      if (quiet) {
        var tot = a.entries.reduce(function (m, e) { return m + e.sets.length; }, 0);
        h += '<div class="alldone"><b>✓ Every planned set done</b><span class="hint">' + tot + ' sets · ' + Math.round((Date.now() - new Date(a.start)) / 60000) + ' min. The timer keeps going in case you want one more.</span></div>' +
          '<button type="button" class="btn" data-act="finishSess" data-v="now">Finish session</button><button type="button" class="btn secondary" data-act="extraSet">Add another set</button></section>';
        return h;
      }
      h += '<div class="rbtns"><button type="button" data-act="restAdj" data-v="-30">−30s</button><button type="button" data-act="restAdj" data-v="30">+30s</button><button type="button" class="sk" data-act="restSkip">Skip rest</button></div>' +
        '<div class="nextup"><div class="nh"><span class="hint">Up next' + (nxEn !== en ? ' · new exercise' : '') + '</span><span class="hint num">' + (k < nxP ? 'set ' + (k + 1) + ' of ' + nxP : 'extra set ' + (k + 1) + ' · ' + nxP + ' planned') + '</span></div><b>' + esc(nxX.name) + '</b>';
      h += '<p class="hint">' + (perSet(nxEn.slotDef) ? setsReps(nxEn.slotDef) : nxP + ' × ' + repsText(nxEn.slotDef || { lo: 8, hi: 12 })) + '</p>';
      if (nxEn.lt) { var sg = suggestFor(nxEn, nxX, k); if (sg) h += '<p class="sugg"><span aria-hidden="true">' + (sg.up ? '↑' : '→') + '</span><span>' + sg.why + '</span></p>'; }
      h += cmpTable(a, a.cur, 'rest') + '<p class="hint setup">Set up your next set while you rest:</p>' + setControls(a, a.cur, a.draft || draftFor(a, a.cur), true) + '</div></section>' +
        '<p class="hint page-note">The screen flashes when your rest is over. The timer keeps counting if you lock your phone or switch apps.</p>';
      return h;
    }
    if (!a.entries.length) return h + '<section class="card freestart"><h2 class="section-title">Free session</h2><p class="hint">Add exercises as you go. Sets count towards each exercise’s records; at the end you can keep the session in a plan.</p><button type="button" class="btn" data-act="liveAdd">' + I.plus + 'Add an exercise</button></section>';
    return h + exerciseCard(a);
  }
  function setText(x, s) { return x.hold === 'body' ? (s.w > 0 ? '+' + numFmt(s.w) + ' kg' : s.band ? esc(s.band) + ' band' : 'Bodyweight') + ' × ' + s.r : numFmt(s.w) + ' kg × ' + s.r; }
  function setVs(x, s, l) { // 'up' | 'dn' | 'lv' | '' (nothing to compare with)
    if (!l || !s) return '';
    if (x.hold === 'body') {
      if ((s.band || '') !== (l.band || '') || (+s.w || 0) !== (l.w || 0)) { var bw = bwNow(), a1 = effE1({ w: +s.w, r: +s.r, band: s.band }, bw), b1 = effE1(l, bw); if (a1 != null && b1 != null) return a1 > b1 + 0.05 ? 'up' : a1 < b1 - 0.05 ? 'dn' : 'lv'; }
      return +s.r > l.r ? 'up' : +s.r < l.r ? 'dn' : 'lv';
    }
    var es = e1(+s.w, +s.r), el = e1(l.w, l.r); if (es == null || el == null) return +s.w > l.w || (+s.w === l.w && +s.r > l.r) ? 'up' : +s.w === l.w && +s.r === l.r ? 'lv' : 'dn';
    return es - el > 0.05 ? 'up' : el - es > 0.05 ? 'dn' : 'lv';
  }
  function setCell(x, s) { var e = x.hold === 'body' ? null : e1(+s.w, +s.r); return '<span class="sx">' + setText(x, { w: +s.w, r: +s.r, band: s.band }) + '</span>' + (e ? '<small class="e1">e1RM ' + f1(e) + '</small>' : ''); }
  function cmpTable(a, ei, mode) {
    var en = a.entries[ei], x = exMap()[en.ex], sd = en.slotDef || { sets: 3 }, n = en.sets.length, planned = sd.sets, lt = en.lt, lts = lt ? lt.e.sets : [];
    var adding = n < planned || a.addExtra || mode === 'rest', d = a.draft || draftFor(a, ei);
    var rows = Math.max(planned, n + (adding ? 1 : 0), lts.length);
    var h = '<div class="cmp" role="table"><span class="h" role="columnheader">Set</span><span class="h" role="columnheader">' + (lt ? 'Last time (' + (lt.same ? esc(lt.label) : 'in ' + esc(lt.label)) + ')' : 'Last time') + '</span><span class="h" role="columnheader">Today' + (perSet(sd) ? '' : ' · ' + repsText(sd)) + '</span>';
    for (var i = 0; i < rows; i++) {
      var l = lts[i], t = en.sets[i], cls = '', tx = '–', nx = '';
      if (t) { tx = setCell(x, t); cls = 'td ' + (setVs(x, t, l) || 'lv'); }
      else if (i === n && adding) { nx = ' nxrow'; tx = setCell(x, d); cls = 'td live ' + (setVs(x, d, l) || 'lv'); } // 2.83: mirrors the boxes as you change them
      h += '<span class="n num' + nx + (perSet(sd) ? ' hasrg' : '') + '">' + (i + 1) + (perSet(sd) && i < sd.reps.length ? '<small class="rg">' + rangeTxt(sd.reps[i]) + '</small>' : '') + '</span><span class="lt num' + nx + '">' + (l ? setText(x, l) + (x.hold !== 'body' && e1(l.w, l.r) ? '<small class="e1">e1RM ' + f1(e1(l.w, l.r)) + (l.up ? ' <b class="upmark" title="Marked to move up">↑</b>' : '') + '</small>' : '') : '–') + '</span>' +
        (t ? '<button type="button" class="' + cls + ' num" data-act="editSet" data-ei="' + ei + '" data-i="' + i + '" aria-label="Set ' + (i + 1) + ': ' + setText(x, t) + '. Edit">' + tx + (t.note ? ' <span class="hint">✎</span>' : '') + '</button>' : '<span class="' + (cls || 'td muted') + nx + ' num"' + (cls.indexOf('live') >= 0 ? ' data-livecell' : '') + '>' + tx + '</span>');
    }
    return h + '</div>';
  }
  function exerciseCard(a) {
    var en = a.entries[a.cur], x = exMap()[en.ex], sd = en.slotDef || { sets: 3, lo: 8, hi: 12, rest: 90 }, n = en.sets.length, planned = sd.sets, done = n >= planned, d = a.draft || draftFor(a, a.cur);
    var lt = en.lt;
    var h = '<section class="card exnow' + (done ? ' met' : '') + '"><div class="mhead"><span class="hint">' + mmss(sd.rest || 90) + ' rest between sets</span><span class="hint num">' + (done ? '✓ ' : '') + n + ' of ' + planned + ' sets</span></div>' +
      '<h2 class="ex-title">' + esc(x.name) + '</h2><p class="hint">' + setsReps(sd) + (en.swapped ? ' · instead of ' + esc((exMap()[en.swapped] || {}).name || '') : '') + (x.hold === 'pair' ? ' · weight per dumbbell' : '') + (x.perSide ? ' · reps per side' : '') + (en.lt && en.lt.bar ? ' · includes ' + numFmt(en.lt.bar) + ' kg bar' : '') + '</p>';
    if (a.go && !a.rest && n < planned + 2) h += '<p class="restover num">Rest over · <span data-over>' + mmss(Math.floor((Date.now() - a.go) / 1000)) + '</span> ago</p>';
    if (lt && !done) { var sg = suggestFor(en, x, n); if (sg) h += '<p class="sugg"><span aria-hidden="true">' + (sg.up ? '↑' : '→') + '</span><span>' + sg.why + '</span></p>'; }
    var bg = bigOf(en.ex, x), bwT = bg && stdOn() ? bwOn(todayISO()) : null;
    if (n === 0 && bwT) {
      var stL = statsWith(a).lvl[bg];
      if (stL && stL.best) { var lvN = levelOf(stL.best.e1, stdAt(bg, bwT)); if (lvN.next) { var tg = nextSteps(lvN.next, stL.best, Math.min(12, sd.hi || 8)), nm = LEVELS[lvN.i + 1];
        h += '<p class="sugg alt"><span aria-hidden="true">★</span><span>' + stepsText(tg, true) + ' would make you ' + (/^[AEI]/.test(nm) ? 'an ' : 'a ') + nm + ' ' + liftWho(bg) + ': ' + levelMean(lvN.i + 1, bg).toLowerCase() + '. You’re ' + Math.min(99, Math.round(lvN.frac * 100)) + '% of the way there.</span></p>'; } }
    }
    if (done && a.addExtra) h += '<span class="xtra">Extra set · ' + planned + ' ' + (planned === 1 ? 'was' : 'were') + ' planned</span>';
    h += cmpTable(a, a.cur, 'card');
    if (done && !a.addExtra) {
      var nx = nextUnfinished(a, a.cur);
      h += '<p class="metline">All ' + planned + ' planned sets done.</p>' + (nx != null ? '<button type="button" class="btn" data-act="gotoEx" data-i="' + nx + '">Next: ' + esc(exMap()[a.entries[nx].ex].name) + '</button>' : '<button type="button" class="btn" data-act="finishSess" data-v="now">Finish session</button>') +
        '<button type="button" class="btn secondary" data-act="extraSet">Add another set</button></section>';
      return h;
    }
    h += setControls(a, a.cur, d, false);
    h += a.noteOpen ? '<textarea class="setnote" data-draft="note" rows="2" placeholder="How did that set feel?">' + esc(d.note || '') + '</textarea>' : '<button type="button" class="notein" data-act="noteOpen">+ Add a note</button>';
    h += '<button type="button" class="btn logbtn" data-act="logSet">Log ' + (n >= planned ? 'extra ' : '') + 'set ' + (n + 1) + '</button>' +
      '<div class="exalt">' + (n === 0 ? '<button type="button" class="linkbtn" data-act="liveSwap">Swap exercise</button>' : '') + '<button type="button" class="linkbtn" data-act="liveAdd">' + I.plus + 'Add an exercise</button></div></section>';
    return h;
  }

  // ---------------------------------------------------------------------------------------------
  // Backups. S.backup = { at, ws, wi }: when the last full backup was saved, and how many workouts
  // and weigh-ins it held, so we can say what isn't saved anywhere else yet.
  // ---------------------------------------------------------------------------------------------
  function backupState() {
    var b = S.backup, nw = hasWorkouts() ? training().workouts.length : 0, nwi = S.weights.length;
    if (!b) return { never: true, sess: nw, wi: nwi, due: nw + nwi > 0 };
    var days = dn(todayISO()) - dn(b.at.slice(0, 10)), sess = Math.max(0, nw - b.ws), wi = Math.max(0, nwi - b.wi);
    return { at: b.at, days: days, sess: sess, wi: wi, due: (days >= 14 || sess >= 5) && sess + wi > 0 };
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function agoWords(d) { return d < 14 ? plural(d, 'day') : d < 60 ? plural(Math.round(d / 7), 'week') : plural(Math.round(d / 30.4), 'month'); }
  function lastBackupLine(b) {
    if (b.never) return 'No backup yet';
    var when = b.days === 0 ? 'today at ' + hm(b.at) : b.days === 1 ? 'yesterday' : fmtDay(b.at.slice(0, 10));
    var since = b.sess ? plural(b.sess, 'session') + ' ago' : b.wi ? plural(b.wi, 'weigh-in') + ' ago' : 'nothing new since';
    return 'Last backup ' + when + ' · ' + since;
  }
  function unsavedLine(b) {
    var parts = []; if (b.sess) parts.push(plural(b.sess, 'session')); if (b.wi) parts.push(plural(b.wi, 'weigh-in'));
    return parts.join(' and ') + (b.sess + b.wi === 1 ? ' isn’t' : ' aren’t') + ' saved anywhere else yet.';
  }
  // Save a file: the share sheet where the phone offers it (Save to Files, iCloud Drive, Google Drive, AirDrop),
  // otherwise an ordinary download. done() runs only once the file has really gone somewhere.
  function saveFile(name, text, done) {
    var blob = new Blob([text], { type: 'application/json' }), file = null;
    try { file = new File([blob], name, { type: 'application/json' }); } catch (e) {}
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).then(function () { if (done) done(); }).catch(function () {});
      return;
    }
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    if (done) done();
  }
  function backupAll(after) {
    var nw = hasWorkouts() ? training().workouts.length : 0, nwi = S.weights.length;
    var at = new Date().toISOString(), out = JSON.parse(JSON.stringify(S)); out.savedAt = at; delete out.backup;
    saveFile('terrapin-backup-' + todayISO() + '.json', JSON.stringify(out, null, 2), function () {
      S.backup = { at: at, ws: nw, wi: nwi }; save(); if (after) after(); render(); if (!after) toast('Backed up', 'ok');
    });
  }
  // One session on its own, in the workout-import format: it merges in and skips duplicates
  function sessionFile(w) {
    var EX = exMap(), used = {};
    w.entries.forEach(function (e) { used[e.ex] = EX[e.ex]; });
    return JSON.stringify({ format: 'terrapin-gym', v: 1, exercises: Object.keys(used).map(function (k) { return used[k]; }).filter(Boolean), workouts: [w] }, null, 2);
  }
  function backupCard(w) {
    var b = backupState();
    if (S.ui.bkJust === w.id && S.backup) return '<section class="card bk ok"><span class="bk-ic">' + I.check + '</span><span class="t"><b>Backed up at ' + hm(S.backup.at) + '</b><span>Everything, including ' + esc(w.label) + '.</span></span></section>';
    var title = 'Back up your training', body = 'Your workouts are saved on this phone only. Keep a copy somewhere safe, like iCloud Drive or Google Drive.';
    if (b.due && !b.never) {
      title = b.days >= 14 ? 'It’s been ' + agoWords(b.days) + ' since your last backup' : plural(b.sess, 'session') + ' since your last backup';
      body = unsavedLine(b);
    } else if (b.never && b.sess > 1) body = 'Your ' + plural(b.sess, 'workout') + (b.wi ? ' and ' + plural(b.wi, 'weigh-in') : '') + ' are saved on this phone only. Keep a copy somewhere safe, like iCloud Drive or Google Drive.';
    return '<section class="card bk' + (b.due ? ' due' : '') + '"><h2 class="section-title">' + esc(title) + '</h2><p class="bk-body">' + esc(body) + '</p>' +
      '<p class="bk-when">' + esc(lastBackupLine(b)) + '</p>' +
      '<div class="bk-btns"><button type="button" class="tintbtn" data-act="backupAll" data-id="' + esc(w.id) + '">Back up everything</button>' +
      '<button type="button" class="textbtn" data-act="backupSess" data-id="' + esc(w.id) + '">Just this session</button></div></section>';
  }
  function backupNudge() {
    if (IOS && !standalone() && !(S.ui.a2hsHide && S.ui.a2hsHide > todayISO())) return ''; // the Home Screen banner has its own Back up
    var b = backupState(); if (!b.due || (b.never && b.wi + b.sess < 5)) return '';
    return '<div class="bk-nudge"><span class="t">' + (b.never ? 'No backup yet. ' : 'Last backup ' + agoWords(b.days) + ' ago. ') + '<span class="soft">' + esc(unsavedLine(b)) + '</span></span><button type="button" class="tintbtn" data-act="backupAll">Back up</button></div>';
  }

  // ---------------------------------------------------------------------------------------------
  // Plans. T.plan is the active plan; T.shelf holds the others. Every plan, session slot and logged
  // session carries a permanent id: a slot (one exercise in one session of one plan) is what "last
  // time" and "to beat" follow, and what lets charts split curls in A from curls in C later on.
  // A slot copied from another plan keeps a link back to it (from).
  // ---------------------------------------------------------------------------------------------
  function newId(pre) { return pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function planIds(T) { // returns true when it had to add anything, so the caller can save
    var ch = false; if (!T.shelf) { T.shelf = []; ch = true; }
    [T.plan].concat(T.shelf).forEach(function (p) {
      if (!p) return;
      if (!p.id) { ch = true; p.id = newId('p-'); if (p === T.plan) T.workouts.forEach(function (w) { if (!w.plan && w.workout && p.workouts.some(function (x) { return x.id === w.workout; })) w.plan = p.id; }); }
      p.workouts.forEach(function (pw) { (pw.slots || []).forEach(function (sl) { if (!sl.slot) { sl.slot = newId('s-'); ch = true; } }); });
    });
    return ch;
  }
  function allPlans() { var T = training(); planIds(T); return (T.plan ? [T.plan] : []).concat(T.shelf); }
  function planById(id) { return allPlans().filter(function (p) { return p.id === id; })[0] || null; }
  function planWorkouts(pid) { return training().workouts.filter(function (w) { return w.plan === pid; }); }
  function repsText(sl) { return sl.open ? sl.lo + '+' : sl.lo + (sl.hi !== sl.lo ? '–' + sl.hi : ''); }
  // 2.86: each set can have its own rep range (slot.reps = [[lo, hi], …]); "together" moves every set up when the main set tops out
  function perSet(sd) { return !!(sd && sd.reps && sd.reps.length > 1 && sd.reps.some(function (q) { return q[0] !== sd.reps[0][0] || q[1] !== sd.reps[0][1]; })); }
  function setRange(sd, i) { if (perSet(sd)) { var q = sd.reps[Math.min(i, sd.reps.length - 1)]; return { lo: q[0], hi: q[1] }; } return { lo: sd ? sd.lo : 8, hi: sd ? sd.hi : 12 }; }
  function setSd(sd, i) { if (!perSet(sd)) return sd; var r = setRange(sd, i), o = {}; for (var k in sd) o[k] = sd[k]; o.lo = r.lo; o.hi = r.hi; o.open = false; return o; }
  function mainSet(sd) { if (!perSet(sd)) return -1; var m = 0; sd.reps.forEach(function (q, i) { var b = sd.reps[m]; if (q[1] < b[1] || (q[1] === b[1] && q[0] < b[0])) m = i; }); return m; }
  function rangeTxt(q) { return q[0] + (q[1] !== q[0] ? '–' + q[1] : ''); }
  function setsReps(sl) { return perSet(sl) ? sl.sets + ' sets · ' + sl.reps.map(rangeTxt).join(' / ') : String(sl.sets) + ' × ' + repsText(sl); }
  function sameReps(a1, b1) { return !!(a1 && b1) && a1.length === b1.length && a1.every(function (q, i) { return q[0] === b1[i][0] && q[1] === b1[i][1]; }); }
  // New ranges since last time: last time's sets were done to a different plan, so weights come from e1RM instead
  function layoutChanged(en) {
    var sd = en.slotDef; if (!perSet(sd) || !en.lt) return false;
    if (en.lt.e.reps) return !sameReps(en.lt.e.reps, sd.reps);
    // logged before 2.86: last time's sets still count only if each one fits its new range (one rep short allowed: a hard day)
    return en.lt.e.sets.some(function (s, i) { var rg = setRange(sd, i); return s.r < rg.lo - 1 || s.r > rg.hi; });
  }
  // Weight for set i from e1RM: the main set aims mid-range; later sets aim for the top with a rep more in reserve per set away (tiredness)
  function e1Plan(en, x, i) {
    var sd = en.slotDef, m = mainSet(sd), rg = setRange(sd, i), step = slotStep(sd, x), mt = en.sets[m], E = null, src = 'today';
    if (mt && i !== m) E = e1(mt.w, mt.r);
    if (E == null) { src = 'last'; (en.lt ? en.lt.e.sets : []).forEach(function (s) { var v = e1(s.w, s.r); if (v != null && (E == null || v > E)) E = v; }); }
    if (E == null) return null;
    var k = Math.abs(i - m), reps = i === m ? Math.round((rg.lo + rg.hi) / 2) : rg.hi + k, raw = E / (1 + reps / 30);
    var w = i === m ? Math.round(raw / step) * step : Math.floor(raw / step + 1e-9) * step;
    return { w: Math.round(w * 100) / 100, r: i === m ? reps : rg.hi, E: E, src: src, mt: mt, rg: rg, main: i === m };
  }
  function suggestFor(en, x, i) { // the purple card for set i
    var sd = en.slotDef, lt = en.lt; if (!lt) return null;
    if (x.hold !== 'body' && layoutChanged(en)) {
      var q = e1Plan(en, x, i); if (!q) return null;
      var rr = q.rg.lo + '–' + q.rg.hi;
      return { w: q.w, up: false, why: q.src === 'today' ? 'New rep ranges. From today’s set ' + (mainSet(sd) + 1) + ' (' + numFmt(q.mt.w) + ' kg × ' + q.mt.r + ', e1RM ' + f1(q.E) + '), <b>' + numFmt(q.w) + ' kg</b> should give <b>' + rr + ' reps</b> with a rep or two to spare.' :
        'New rep ranges. From your best set last time (e1RM ' + f1(q.E) + '), <b>' + numFmt(q.w) + ' kg</b> should give <b>' + rr + ' reps</b>.' };
    }
    var l = lt.e.sets[i], m = mainSet(sd);
    // bad-day guard: the main set fell short of last time today, so the later sets hold at last time instead of moving up
    var mT = m >= 0 && i !== m ? en.sets[m] : null, mL = m >= 0 ? lt.e.sets[m] : null, eT = mT ? e1(mT.w, mT.r) : null, eL = mL ? e1(mL.w, mL.r) : null;
    if (l && x.hold !== 'body' && eT != null && eL != null && eT < eL - 0.05) {
      var rgB = setRange(sd, i), rB = Math.min(rgB.hi, l.r);
      return { w: l.w, r: rB, up: false, why: 'Set ' + (m + 1) + ' was down on last time today (e1RM ' + f1(eT) + ' vs ' + f1(eL) + '), so stay at <b>' + numFmt(l.w) + ' kg</b> and match last time: <b>' + rB + ' reps</b>.' };
    }
    if (l && sd.together && m >= 0 && i !== m && x.hold !== 'body') { // together: this set follows the main set
      var lm = lt.e.sets[m], up = !!(lm && (lm.up != null ? lm.up : lm.r >= setRange(sd, m).hi)), rg = setRange(sd, i);
      if (up) { var nw = Math.round((l.w + slotStep(sd, x)) * 100) / 100, est = e1(l.w, l.r), rr = est ? (beatReps(est, nw) || rg.hi) : rg.lo, beat = Math.max(rg.lo, Math.min(rg.hi, rr));
        return { w: nw, r: beat, up: true, why: 'Set ' + (m + 1) + ' ' + (lm.up ? 'was marked to move up' : 'hit the top of ' + rangeTxt(sd.reps[m])) + ' last time, so every set moves up: try <b>' + numFmt(nw) + ' kg</b>. <b>' + beat + ' reps</b> beats set ' + (i + 1) + ' last time.' }; }
      l = { w: l.w, r: l.r, band: l.band, up: false };
    }
    return suggestSet(setSd(sd, i), x, l, i);
  }
  function upDefault(en, x, i, r) { // "move up next time", before you touch the switch
    var sd = en.slotDef; if (x.hold === 'body') return { up: false, why: '' };
    var m = mainSet(sd);
    if (sd && sd.together && m >= 0 && i !== m) { var mt = en.sets[m]; return { up: !!(mt && mt.up), why: mt && mt.up ? 'with set ' + (m + 1) : '' }; }
    var hi = setRange(sd, i).hi; return { up: +r >= hi, why: +r >= hi ? (sd && sd.together && m >= 0 ? 'all sets' : 'top of the range') : '' };
  }
  function nextLetter(p) { var used = p.workouts.map(function (x) { return x.id; }); for (var i = 0; i < 26; i++) { var L = String.fromCharCode(65 + i); if (used.indexOf(L) < 0) return L; } return 'Z' + used.length; }
  // ----- 2.81: the exercise library (exercises.js): suggestions as you type a name, and what picking one fills in -----
  function EXLIB() { return window.TERRAPIN_EXLIB || []; }
  var EXABBR = { db: 'dumbbell', dbs: 'dumbbell', bb: 'barbell', kb: 'kettlebell', ohp: 'overhead press', rdl: 'romanian deadlift', rdls: 'romanian deadlift', sldl: 'stiff leg deadlift', bss: 'bulgarian split squat', ext: 'extension', tri: 'triceps', tris: 'triceps', tricep: 'triceps', bi: 'biceps', bis: 'biceps', bicep: 'biceps', pushup: 'push up', pushups: 'push up', pullup: 'pull up', pullups: 'pull up', chinup: 'chin up', chinups: 'chin up', pressup: 'press up', pressups: 'press up', ups: 'up', flies: 'fly', flyes: 'fly', flye: 'fly' };
  function exNorm(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map(function (t) {
      t = EXABBR[t] || t; if (t.indexOf(' ') < 0 && t.length > 3 && /s$/.test(t) && !/ss$/.test(t) && t !== 'triceps' && t !== 'biceps') t = t.slice(0, -1); return t;
    }).join(' ');
  }
  function lev(a, b) { // edit distance, with a swap of two letters counting as one typo
    var d = [], i, j; for (i = 0; i <= a.length; i++) { d[i] = [i]; } for (j = 0; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  }
  function exScore(q, name) { // 0 = no match; every word typed has to match a word of the name (start of it, inside it, or one typo off)
    var n = exNorm(name); exScore.fz = false; if (!q) return 0; if (n === q) return 100; if (n.indexOf(q) === 0) return 90 - n.length / 100;
    if (n.replace(/ /g, '').indexOf(q.replace(/ /g, '')) === 0) return 80; // typed without spaces: "benchpress"
    var nt = n.split(' '), s = 0, fz = false;
    var ok = q.split(' ').every(function (t) { var b = 0; nt.forEach(function (u) { var v = u.indexOf(t) === 0 ? 10 : t.length >= 5 && u.indexOf(t) > 0 ? 6 : t.length >= 5 && Math.min(lev(t, u), lev(t, u.slice(0, t.length))) <= 1 ? 5 : 0; if (v > b) b = v; }); if (b && b < 10) fz = true; s += b; return b > 0; });
    exScore.fz = ok && fz;
    return ok ? 40 + s - nt.length * 0.5 : 0;
  }
  function exSuggest(raw) {
    var q = exNorm(raw); if (q.length < 2) return [];
    var out = [], mineN = {};
    training().exercises.forEach(function (x) { var s = exScore(q, x.name), fz = exScore.fz, via = null; var L = exLibFor(x.name); if (!s && L) (L.a || []).concat([L.n]).forEach(function (al) { var s2 = exScore(q, al) - 2; if (s2 > s) { s = s2; via = al; fz = exScore.fz; } }); if (s) { out.push({ mine: x, s: s + 5, via: via, fz: fz }); mineN[exNorm(x.name)] = 1; if (L) mineN[L.id] = 1; } });
    EXLIB().forEach(function (e) { if (mineN[e.id] || mineN[exNorm(e.n)]) return; var best = exScore(q, e.n), fz = exScore.fz, via = null; (e.a || []).forEach(function (al) { var s = exScore(q, al) - 2; if (s > best + 0.01) { best = s; via = al; fz = exScore.fz; } }); if (best) out.push({ lib: e, s: best + (e.p && best < 80 ? 3 : 0), via: via, fz: fz }); });
    if (out.some(function (o) { return !o.fz; })) out = out.filter(function (o) { return !o.fz; }); // typo matches only when nothing matches properly
    out.sort(function (u, v) { return v.s - u.s; });
    return out.slice(0, 5);
  }
  function exLibFor(name) { // the library entry with this name or another name for it; word order doesn't matter ("upright barbell row")
    var q = exNorm(name), r = null, srt = function (s) { return s.split(' ').sort().join(' '); }; if (!q) return null; var qs = srt(q);
    EXLIB().forEach(function (e) { if (!r && (exNorm(e.n) === q || (e.a || []).some(function (al) { return exNorm(al) === q; }))) r = e; });
    if (!r) EXLIB().forEach(function (e) { if (!r && [e.n].concat(e.a || []).some(function (al) { return srt(exNorm(al)) === qs; })) r = e; });
    return r;
  }
  function libMus(e) { var o = {}; if (!e) return o; (e.h || []).forEach(function (k) { o[k] = 0.5; }); e.m.forEach(function (k) { o[k] = 1; }); return o; }
  function musNames() { var N = {}; (window.TERRAPIN_MUSCLES || []).forEach(function (k) { N[k[0]] = k[1]; }); return N; }
  function musShort(mm) { var N = musNames(), ks = Object.keys(mm || {}); var s = ks.filter(function (k) { return mm[k] === 1; }).map(function (k) { return N[k].toLowerCase(); }).concat(ks.filter(function (k) { return mm[k] === 0.5; }).map(function (k) { return '½ ' + N[k].toLowerCase(); })).join(', '); return s.charAt(0).toUpperCase() + s.slice(1); }
  var EXKIND = { barbell: 'Barbell', ezbar: 'EZ bar', trapbar: 'Trap bar', smith: 'Smith machine', landmine: 'Landmine', dumbbells: 'Dumbbells', dumbbell: 'One dumbbell', kettlebell: 'Kettlebell', kettlebells: 'Kettlebells', cable: 'Cable', machine: 'Machine', bodyweight: 'Bodyweight', band: 'Band', plate: 'Plate', sled: 'Sled' };
  // 2.82: give your exercises their muscles from the library when the name matches; names and history are untouched
  function exMatchRun(T) {
    var got = [];
    (T.exercises || []).forEach(function (x) { if (x.muscles || x.musTried) return; var L = exLibFor(x.name); x.musTried = 1; if (!L) return; x.muscles = libMus(L); x.lib = L.id; x.musAuto = 1; got.push(x.id); });
    if (got.length) { S.ui.matched = (S.ui.matched || []).concat(got); S.ui.matchSeen = false; save(); }
  }
  function musChips(mm) { return '<div class="muschips" data-mus>' + (window.TERRAPIN_MUSCLES || []).map(function (k) { var v = (mm || {})[k[0]]; return '<button type="button" class="mus" data-m="' + k[0] + '" data-v="' + (v === 1 ? '1' : v === 0.5 ? 'h' : '0') + '">' + k[1] + '</button>'; }).join('') + '</div>'; }
  function musRead(bk) { var mus = {}; bk.querySelectorAll('[data-mus] .mus').forEach(function (b) { if (b.dataset.v === '1') mus[b.dataset.m] = 1; else if (b.dataset.v === 'h') mus[b.dataset.m] = 0.5; }); return mus; }
  function musWire(bk, after) { bk.querySelectorAll('[data-mus] .mus').forEach(function (b) { b.addEventListener('click', function () { b.dataset.v = { '0': '1', '1': 'h', 'h': '0' }[b.dataset.v] || '1'; if (after) after(); }); }); }
  function exMusSheet(id) { // change one exercise's muscles, from Lifts
    var x = exMap()[id]; if (!x) return; var L = exLibFor(x.name);
    sheet(x.name, '<p class="hint">' + (x.musAuto && L ? 'Filled in from Terrapin’s exercise list' + (L.n.toLowerCase() !== x.name.toLowerCase() ? ' (as ' + esc(L.n) + ')' : '') + '. ' : '') + 'Tap a muscle to switch between main, helps (counts as half a set) and not used. Applies to every session you’ve done it in.</p>' + musChips(x.muscles),
      { ok: 'Save', onOk: function (bk) { x.muscles = musRead(bk); x.musAuto = 0; save(); render(); toast('Muscles saved for ' + exLow(x.name), 'ok'); } });
    var bk = document.querySelector('.sheet-back:last-child'); if (bk) musWire(bk);
  }
  // ----- 2.82: hard sets per muscle. Every logged set counts as hard until effort is logged; main muscles 1, helpers ½ -----
  var MUS_UP = ['chest', 'back', 'fdelt', 'sdelt', 'rdelt', 'biceps', 'triceps'], MUS_LO = ['quads', 'hams', 'glutes', 'calves', 'abs'];
  function musCount(st) {
    var win = liftWin(), from = lwFrom(st, win), ws = st.ws.filter(function (w) { return w.date >= from; }), tot = {}, by = {}, unc = 0, uncEx = {};
    ws.forEach(function (w) { w.entries.forEach(function (e) { var x = st.EX[e.ex], n = e.sets.length; if (!n) return; var mm = x && x.muscles; if (!mm || !Object.keys(mm).length) { unc += n; uncEx[e.ex] = 1; return; }
      Object.keys(mm).forEach(function (k) { tot[k] = (tot[k] || 0) + n * mm[k]; by[k] = by[k] || {}; by[k][e.ex] = (by[k][e.ex] || 0) + n * mm[k]; }); }); });
    var weeks = null, span = '';
    if (win === 'w4') weeks = 4; else if (win === 'w12') weeks = 12;
    else if (ws.length && win !== 'session') { var d0 = dn(ws[0].date), d1 = dn(todayISO()); if (win === 'cycle') d1 = dn(ws[ws.length - 1].date); weeks = Math.max(1, (d1 - d0 + 1) / 7); span = win === 'cycle' ? ' (' + (d1 - d0 + 1) + ' days)' : ''; }
    return { ws: ws, tot: tot, by: by, unc: unc, uncEx: Object.keys(uncEx), weeks: weeks, span: span, win: win };
  }
  function musCard(st) {
    if (!window.TERRAPIN_MUSCLES) return '';
    var C = musCount(st), N = musNames(); if (!C.ws.length) return '';
    var per = function (k) { var v = C.tot[k] || 0; return C.weeks ? v / C.weeks : v; };
    var all = MUS_UP.concat(MUS_LO), top = Math.max(25, Math.max.apply(null, all.map(per)) * 1.08), band = !!C.weeks;
    var fmt = function (v) { return v === 0 ? '0' : v < 10 ? (Math.round(v * 2) / 2).toString() : Math.round(v).toString(); };
    var row = function (k) {
      var v = per(k), cls = !band ? '' : v < 10 ? ' lo' : v > 20 ? ' hi' : ' ok';
      return '<button type="button" class="musrow' + cls + '" data-act="musOpen" data-m="' + k + '"><span class="n">' + N[k] + '</span><span class="mtrack">' + (band ? '<s style="left:' + (10 / top * 100).toFixed(1) + '%;width:' + (10 / top * 100).toFixed(1) + '%"></s>' : '') + '<i style="width:' + Math.min(100, v / top * 100).toFixed(1) + '%"></i></span><b class="num">' + fmt(v) + '</b></button>';
    };
    var hint = C.win === 'session' ? 'in ' + esc((C.ws[C.ws.length - 1] || {}).label || 'your last session') : 'a week · ' + lwName(C.win).toLowerCase() + C.span;
    var h = '<section class="card musv"><div class="mhead"><h2 class="section-title">Sets per muscle</h2><span class="hint">' + hint + '</span></div>';
    if (S.ui.matched && S.ui.matched.length && !S.ui.matchSeen) h += '<div class="musmatch"><button type="button" class="mm-t" data-act="musMatch"><b>' + plural(S.ui.matched.length, 'exercise') + ' matched to Terrapin’s list</b><span class="hint">Their muscles are filled in, so this card can count them. Check them</span>' + I.fwd + '</button>' + fx('musMatchDone', 'this note') + '</div>';
    h += '<div class="musrows"><span class="eyebrow musg">Upper body</span>' + MUS_UP.map(row).join('') + '</div><div class="musrows"><span class="eyebrow musg">Lower body and core</span>' + MUS_LO.map(row).join('') + '</div>';
    if (band) {
      var lo = all.filter(function (k) { return per(k) < 10; }).map(function (k) { return N[k].toLowerCase(); }), hi = all.filter(function (k) { return per(k) > 20; }).map(function (k) { return N[k].toLowerCase(); });
      if (lo.length || hi.length) h += '<p class="hint num musum">' + (lo.length ? '<b>Under 10:</b> ' + lo.join(', ') + '. ' : '') + (hi.length ? '<b>Over 20:</b> ' + hi.join(', ') + '.' : '') + '</p>';
    }
    if (C.unc) h += '<button type="button" class="linkbtn musunc" data-act="musUnc">' + plural(C.unc, 'set') + ' not counted: ' + C.uncEx.length + ' exercise' + (C.uncEx.length === 1 ? ' has' : 's have') + ' no muscles yet</button>';
    h += '<p class="hint gnote">' + (band ? 'Shaded: 10–20 hard sets a week, a common range for building muscle. ' : '') + 'Main muscles count each set, helpers half. Every logged set counts as hard for now; warm-ups and effort come later. Tap a muscle to see which exercises it comes from.</p>';
    return h + '</section>';
  }
  function exByName(name) { var n = name.trim().toLowerCase(); return training().exercises.filter(function (e) { return e.name.toLowerCase() === n; })[0] || null; }
  function exFor(name, hold, perSide, lifts) { // find the exercise by name, or add it to your library
    var x = exByName(name), T = training();
    if (!x) { var base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ex', id = base, k = 2; while (exMap()[id]) id = base + '-' + k++; x = { id: id, name: name.trim(), hold: hold, perSide: perSide }; T.exercises.push(x); }
    else { x.hold = hold; x.perSide = perSide; }
    if (hold === 'pair' && lifts) x.lifts = lifts; else if (hold !== 'pair') delete x.lifts;
    return x;
  }
  function useCount(pid) { var ws = planWorkouts(pid); if (!ws.length) return 'Not used yet'; var last = ws.reduce(function (a, w) { return w.date > a ? w.date : a; }, ''); return 'Used ' + plural(ws.length, 'time') + ', last on ' + fmtShort(last); }

  function planLine() {
    var p = training().plan;
    return '<button type="button" class="planline" data-act="plans"><span class="hint">Plan</span><b>' + esc(p ? p.name : 'No plan yet') + '</b><span class="go">' + (p ? 'Change' : 'Make one') + I.fwd + '</span></button>';
  }
  function noPlanCard() {
    return '<section class="card startc"><h2 class="section-title">No plan yet</h2><p class="hint">A plan is the sessions you rotate through, like A, B and C, each with its exercises, sets and reps. Terrapin then suggests your weights and shows what to beat.</p>' +
      '<button type="button" class="btn" data-act="planNew">Make a plan</button><button type="button" class="linkbtn center" data-act="startFree">Start an empty session</button></section>';
  }
  function viewPlans() {
    var T = training(), ps = allPlans();
    var h = '<header class="head"><button type="button" class="iconbtn" data-act="home" aria-label="Back">' + I.back + '</button><h1 class="brand grow">Plans</h1></header>';
    h += '<p class="hint page-note">The Train tab follows your active plan. Switching plans keeps all your history and records.</p>';
    ps.forEach(function (p) {
      var on = p === T.plan, nEx = p.workouts.reduce(function (n, pw) { return n + pw.slots.length; }, 0);
      h += '<section class="card plancard' + (on ? ' on' : '') + '"><div class="pc-top"><div class="grow"><h2 class="section-title">' + esc(p.name) + '</h2><span class="hint">' + plural(p.workouts.length, 'session') + ' · ' + plural(nEx, 'exercise') + '<br>' + esc(useCount(p.id)) + '</span></div>' + (on ? '<span class="pill">Active</span>' : '') + '</div>' +
        '<div class="pc-sess">' + p.workouts.map(function (pw) { return '<span><b>' + esc(pw.id) + '</b> ' + esc(pw.title || pw.slots.map(function (sl) { var x = exMap()[sl.ex]; return x ? x.name : sl.ex; }).slice(0, 2).join(', ')) + '</span>'; }).join('') + '</div>' +
        '<div class="pc-btns"><button type="button" class="btn secondary" data-act="planEdit" data-id="' + esc(p.id) + '">Edit</button>' + (on ? '' : '<button type="button" class="tintbtn" data-act="planUse" data-id="' + esc(p.id) + '">Use this plan</button>') + '</div></section>';
    });
    h += '<button type="button" class="btn secondary addbtn" data-act="planNew">' + I.plus + 'New plan</button>';
    return h;
  }
  function viewPlanEdit() {
    var T = training(), p = planById(S.ui.planEd); if (!p) { screen = 'plans'; return viewPlans(); }
    var on = p === T.plan, EX = exMap();
    var h = '<header class="head"><button type="button" class="iconbtn" data-act="plans" aria-label="Back to plans">' + I.back + '</button><h1 class="brand grow">Edit plan</h1></header>';
    h += '<section class="card"><div class="field"><label class="lbl" for="pl-name">Name</label><input id="pl-name" class="text" type="text" maxlength="40" value="' + esc(p.name) + '" data-change="planName"></div>' +
      (on ? '<p class="hint">This is your active plan. Changes apply from your next session; sessions you’ve logged stay as they were.</p>' : '<button type="button" class="tintbtn wide" data-act="planUse" data-id="' + esc(p.id) + '">Use this plan</button>') + '</section>';
    p.workouts.forEach(function (pw, i) {
      h += '<section class="card sesscard"><div class="sc-top"><span class="badge">' + esc(pw.id) + '</span><input class="text sc-title" type="text" maxlength="40" placeholder="Session ' + esc(pw.id) + '" value="' + esc(pw.title || '') + '" data-change="planSessTitle" data-i="' + i + '" aria-label="Session ' + esc(pw.id) + ' title"></div>';
      h += '<div class="exrows">' + pw.slots.map(function (sl, k) {
        var x = EX[sl.ex] || { name: sl.ex };
        return '<div class="exrow"><button type="button" class="er-main" data-act="planEx" data-i="' + i + '" data-k="' + k + '"><span class="er-n">' + esc(x.name) + '</span><span class="hint num">' + setsReps(sl) + (x.perSide ? ' per side' : '') + ' · ' + mmss(sl.rest || 90) + ' rest' + (sl.start && !lastTime(pw.id, sl.ex, null, sl.slot) ? ' · from ' + numFmt(sl.start) + ' kg' : '') + '</span></button>' +
          '<span class="er-mv"><button type="button" class="mv" data-act="planExMove" data-i="' + i + '" data-k="' + k + '" data-v="-1" aria-label="Move up"' + (k === 0 ? ' disabled' : '') + '>' + I.up + '</button><button type="button" class="mv" data-act="planExMove" data-i="' + i + '" data-k="' + k + '" data-v="1" aria-label="Move down"' + (k === pw.slots.length - 1 ? ' disabled' : '') + '>' + I.down + '</button></span></div>';
      }).join('') + '</div>';
      if (!pw.slots.length) h += '<p class="hint">No exercises yet.</p>';
      h += '<button type="button" class="linkbtn addex" data-act="planExAdd" data-i="' + i + '">' + I.plus + 'Add exercise</button>' +
        '<div class="sc-foot"><button type="button" class="textbtn" data-act="planSessDup" data-i="' + i + '">Duplicate session</button><button type="button" class="textbtn danger" data-act="planSessDel" data-i="' + i + '">Delete session</button></div></section>';
    });
    h += '<button type="button" class="btn secondary addbtn" data-act="planSessAdd">' + I.plus + 'Add session ' + esc(nextLetter(p)) + '</button>';
    h += '<p class="hint page-note">The rotation goes in letter order and carries on from your last session. Session numbers (A1, A2…) count per plan.</p>';
    if (!on) h += '<button type="button" class="textbtn danger center" data-act="planDel">Delete this plan</button>';
    return h;
  }
  // The exercise sheet: for a plan (with starting weight, step and drop sets) or the session in progress
  function slotSheet(opts) { // opts: { sl, title, ok, live, onSave(fields), onRemove }
    var sl = opts.sl || {}, x = sl.ex ? exMap()[sl.ex] : null, hold = x ? (x.hold === 'body' || x.hold === 'pair' ? x.hold : 'one') : 'pair', ps = x ? !!x.perSide : false, rest = sl.rest || 90;
    var segH = function (name, opts2, cur) { return '<div class="seg big" role="group" data-f="' + name + '">' + opts2.map(function (o) { return '<button type="button" data-v="' + o[0] + '" aria-pressed="' + (String(o[0]) === String(cur)) + '">' + o[1] + '</button>'; }).join('') + '</div>'; };
    var L0 = x ? exLibFor(x.name) : null, mus0 = x && x.muscles ? x.muscles : libMus(L0);
    var h = '<div class="field"><label class="lbl" for="x-name">Exercise</label><input id="x-name" class="text" type="text" maxlength="50" autocomplete="off" placeholder="Start typing, e.g. RDL or incline press" value="' + esc(x ? x.name : '') + '" aria-autocomplete="list" aria-controls="x-sug">' +
      '<div class="exsug" id="x-sug" role="listbox" data-sug hidden></div><p class="hint libhint" data-libhint' + (x && !x.muscles && L0 ? '' : ' hidden') + '>' + (x && !x.muscles && L0 ? 'Muscles suggested from Terrapin’s exercise list. Change them if they’re wrong for you.' : '') + '</p></div>' +
      '<div class="field"><span class="lbl">How it’s held</span>' + segH('hold', [['one', 'One weight'], ['pair', 'A pair'], ['body', 'Your body']], hold) + '<p class="hint" data-holdhint></p></div>' +
      '<div class="field lifts" data-liftsf' + (hold === 'pair' ? '' : ' hidden') + '><span class="lbl">What lifts the weight?</span><div class="lchoice" data-f="lifts" role="group">' +
        [['each', 'Each arm lifts its own', 'Presses, curls, flys, rows, shrugs'], ['both', 'Legs or whole body lift both', 'Lunges, split squats, RDLs, carries']].map(function (o) { return '<button type="button" data-v="' + o[0] + '" aria-pressed="' + (x && x.lifts === o[0]) + '"><b>' + o[1] + '</b><span>' + o[2] + '</span></button>'; }).join('') +
      '</div><p class="hint" data-liftshint></p></div>' +
      '<div class="lrow"><span class="lbl">Reps per side</span>' + segH('ps', [['0', 'No'], ['1', 'Yes']], ps ? '1' : '0') + '</div>' +
      '<p class="hint xhint">Yes if you count each side separately, like lunges, 10 per leg. Curling both arms together is No.</p>' +
      '<div class="field"><span class="lbl">Muscles worked</span><div class="muschips" data-mus>' + (window.TERRAPIN_MUSCLES || []).map(function (k) { var v = mus0[k[0]]; return '<button type="button" class="mus" data-m="' + k[0] + '" data-v="' + (v === 1 ? '1' : v === 0.5 ? 'h' : '0') + '">' + k[1] + '</button>'; }).join('') + '</div>' +
      '<p class="hint xhint" data-mushint></p></div>' +
      '<div class="xgrid"><div class="field"><label class="lbl" for="x-sets">Sets</label><div class="stepper"><div class="box"><button type="button" data-st="-1" aria-label="One fewer set">−</button><input id="x-sets" class="val num" type="number" inputmode="numeric" min="1" max="10" value="' + (sl.sets || 3) + '"><button type="button" data-st="1" aria-label="One more set">+</button></div></div></div>' +
      '<div class="field" data-repsf><span class="lbl">Reps</span><div class="reps"><input id="x-lo" class="text num" type="number" inputmode="numeric" min="1" max="100" aria-label="Reps from" value="' + (sl.lo || 8) + '"><span>to</span><input id="x-hi" class="text num" type="number" inputmode="numeric" min="1" max="100" aria-label="Reps to" placeholder="+" value="' + (sl.open ? '' : sl.hi || 12) + '"></div></div></div>' +
      '<p class="hint xhint" data-repshint>Same number twice for exact reps. Leave the second box empty for as many as you can (8+).</p>' +
      (opts.live ? '' : '<div class="lrow"><span class="lbl">Different reps for each set</span>' + segH('per', [['0', 'No'], ['1', 'Yes']], perSet(sl) ? '1' : '0') + '</div>' +
        '<div class="perbox" data-perbox' + (perSet(sl) ? '' : ' hidden') + '><div data-perrows></div>' +
        '<div class="perfill"><button type="button" class="chip" data-fill="step">Step by 2 reps</button><button type="button" class="chip" data-fill="same">Same for every set</button></div>' +
        '<p class="hint xhint">Type set 1, then “Step by 2 reps” fills in the rest: 4–6, 6–8, 8–10…</p>' +
        '<div class="lrow"><span class="lbl">Move all sets up together</span>' + segH('tog', [['0', 'No'], ['1', 'Yes']], sl.together ? '1' : '0') + '</div><p class="hint xhint" data-toghint></p></div>') +
      '<div class="field"><span class="lbl">Rest</span>' + segH('rest', [[60, '1:00'], [90, '1:30'], [120, '2:00'], [180, '3:00']], [60, 90, 120, 180].indexOf(rest) >= 0 ? rest : 90) + '</div>';
    if (!opts.live) h += '<div class="xgrid"><div class="field"><label class="lbl" for="x-start">Starting weight</label><div class="unitin"><input id="x-start" class="text num" type="number" inputmode="decimal" step="any" placeholder="–" value="' + (sl.start || '') + '"><span>kg</span></div></div>' +
      '<div class="field"><label class="lbl" for="x-step">Weight step</label><div class="unitin"><input id="x-step" class="text num" type="number" inputmode="decimal" step="any" value="' + (sl.step || 2.5) + '"><span>kg</span></div></div></div>' +
      '<p class="hint xhint">The starting weight is only used until you’ve logged this exercise. After that, Terrapin suggests the next weight, adding the step when you hit the top of your reps.</p>' +
      '<div class="lrow"><span class="lbl">Drop the weight on later sets</span>' + segH('drop', [['0', 'No'], ['1', 'Yes']], sl.dropAsNeeded ? '1' : '0') + '</div>';
    var read = function (bk) {
      var f = function (n) { var b = bk.querySelector('[data-f=' + n + '] [aria-pressed=true]'); return b ? b.dataset.v : null; }, num = function (id) { var e = bk.querySelector(id); return e && e.value !== '' ? parseFloat(e.value) : null; };
      var lo = num('#x-lo'), hi = num('#x-hi'), per = f('per') === '1', reps = null;
      if (per) { reps = []; bk.querySelectorAll('[data-perrows] .perrow').forEach(function (rw) { var a1 = parseInt(rw.querySelector('[data-plo]').value, 10), b1 = parseInt(rw.querySelector('[data-phi]').value, 10); if (!(b1 >= 1)) b1 = a1; reps.push([a1, Math.max(a1 || 0, b1 || 0)]); }); if (reps.every(function (q) { return q[0] >= 1; })) { lo = Math.min.apply(null, reps.map(function (q) { return q[0]; })); hi = Math.max.apply(null, reps.map(function (q) { return q[1]; })); } }
      var nm0 = bk.querySelector('#x-name').value.trim(), ex0 = exByName(nm0), h0 = f('hold'), Lr = exLibFor(nm0), mus = {};
      bk.querySelectorAll('[data-mus] .mus').forEach(function (b) { if (b.dataset.v === '1') mus[b.dataset.m] = 1; else if (b.dataset.v === 'h') mus[b.dataset.m] = 0.5; });
      return { lib: Lr ? Lr.id : null, big: Lr && Lr.big || null, muscles: mus, lifts: f('lifts'), name: nm0, hold: h0 === 'one' ? (ex0 && ex0.hold === 'single' ? 'single' : !ex0 && Lr && Lr.hold === 'single' ? 'single' : 'barbell') : h0, perSide: f('ps') === '1', sets: num('#x-sets'), lo: lo, hi: hi == null ? lo : Math.max(lo || 0, hi), open: hi == null, rest: +f('rest'), start: num('#x-start'), step: num('#x-step') || 2.5, drop: f('drop') === '1', per: per, reps: reps, together: per && f('tog') === '1' };
    };
    sheet(opts.title, h, { ok: opts.ok, alt: opts.onRemove ? 'Remove from session' : null, onAlt: opts.onRemove, check: function (bk) {
      var r = read(bk), bad = !r.name ? ['#x-name', 'Name the exercise'] : r.hold === 'pair' && !r.lifts ? ['.lchoice button', 'Choose what lifts the weight'] : !(r.sets >= 1 && r.sets <= 10) ? ['#x-sets', 'Sets: 1 to 10'] : r.per && !r.reps.every(function (q) { return q[0] >= 1 && q[0] <= 100; }) ? ['[data-plo]', 'Reps for every set: at least 1'] : !(r.lo >= 1 && r.lo <= 100) ? ['#x-lo', 'Reps: at least 1'] : null;
      if (bad) { toast(bad[1], 'err'); bk.querySelector(bad[0]).focus(); } return !bad;
    }, onOk: function (bk) { opts.onSave(read(bk)); } });
    var bk = document.querySelector('.sheet-back:last-child'); if (!bk) return;
    bk.querySelector('.sheet').classList.add('xsheet');
    var liftsHint = function () {
      var v = bk.querySelector('[data-f=hold] [aria-pressed=true]').dataset.v, f = bk.querySelector('[data-liftsf]'); f.hidden = v !== 'pair'; if (v !== 'pair') return;
      var p = bk.querySelector('[data-f=lifts] [aria-pressed=true]'), st0 = bk.querySelector('#x-start'), w = st0 && parseFloat(st0.value) > 0 ? parseFloat(st0.value) : 12.5;
      bk.querySelector('[data-liftshint]').textContent = p ? 'For achievements, ' + numFmt(w) + ' kg each counts as ' + numFmt(p.dataset.v === 'both' ? w * 2 : w) + ' kg. Volume always counts both.' : 'Decides how a pair counts towards lift achievements. Volume always counts both.';
    };
    var holdHint = function () { liftsHint(); var v = bk.querySelector('[data-f=hold] [aria-pressed=true]').dataset.v, e = exByName(bk.querySelector('#x-name').value); bk.querySelector('[data-holdhint]').textContent = (v === 'pair' ? 'Log the weight of one dumbbell. ' : v === 'body' ? 'Log any added or assisted weight. ' : '') + (e ? 'Applies to ' + e.name.toLowerCase() + ' everywhere you do it.' : ''); };
    bk.querySelectorAll('.lchoice button').forEach(function (b) { b.addEventListener('click', function () { b.parentNode.querySelectorAll('button').forEach(function (q) { q.setAttribute('aria-pressed', String(q === b)); }); liftsHint(); }); });
    var st1 = bk.querySelector('#x-start'); if (st1) st1.addEventListener('input', liftsHint);
    bk.querySelectorAll('.seg[data-f] button').forEach(function (b) { b.addEventListener('click', function () { b.parentNode.querySelectorAll('button').forEach(function (q) { q.setAttribute('aria-pressed', String(q === b)); }); holdHint(); }); });
    bk.querySelectorAll('[data-st]').forEach(function (b) { b.addEventListener('click', function () { var i = bk.querySelector('#x-sets'); i.value = Math.max(1, Math.min(10, (+i.value || 3) + +b.dataset.st)); perRows(); }); });
    // 2.86: a rep range for each set
    var perBox = bk.querySelector('[data-perbox]');
    function perVals() { var v = []; bk.querySelectorAll('[data-perrows] .perrow').forEach(function (rw) { v.push([rw.querySelector('[data-plo]').value, rw.querySelector('[data-phi]').value]); }); return v; }
    function perRows(fill) {
      if (!perBox) return; var n = Math.max(1, Math.min(10, +bk.querySelector('#x-sets').value || 3)), v = perVals(), lo0 = bk.querySelector('#x-lo').value || 8, hi0 = bk.querySelector('#x-hi').value || lo0;
      if (!v.length) v = sl.reps && sl.reps.length ? sl.reps.map(function (q) { return [q[0], q[1]]; }) : [];
      var a0 = parseInt((v[0] || [lo0])[0], 10) || 8, b0 = parseInt((v[0] || [lo0, hi0])[1], 10) || a0;
      var out = []; for (var i = 0; i < n; i++) {
        if (fill === 'step') out.push([a0 + 2 * i, b0 + 2 * i]); else if (fill === 'same') out.push([a0, b0]);
        else out.push(v[i] ? v[i] : v.length ? [(parseInt(v[v.length - 1][0], 10) || a0) + 2 * (i - v.length + 1), (parseInt(v[v.length - 1][1], 10) || b0) + 2 * (i - v.length + 1)] : [lo0, hi0]);
      }
      bk.querySelector('[data-perrows]').innerHTML = out.map(function (q, i) { return '<div class="field perrow"><span class="lbl">Set ' + (i + 1) + '</span><div class="reps"><input class="text num" type="number" inputmode="numeric" min="1" max="100" data-plo aria-label="Set ' + (i + 1) + ' reps from" value="' + q[0] + '"><span>to</span><input class="text num" type="number" inputmode="numeric" min="1" max="100" data-phi aria-label="Set ' + (i + 1) + ' reps to" value="' + q[1] + '"></div></div>'; }).join('');
      bk.querySelectorAll('[data-perrows] input').forEach(function (inp) { inp.addEventListener('input', togHint); });
      togHint();
    }
    function togHint() {
      var t = bk.querySelector('[data-toghint]'); if (!t) return;
      var v = perVals().map(function (q) { var a1 = parseInt(q[0], 10) || 0, b1 = parseInt(q[1], 10) || a1; return [a1, Math.max(a1, b1)]; }), tg = bk.querySelector('[data-f=tog] [aria-pressed=true]');
      var m = mainSet({ reps: v }); if (m < 0) { t.textContent = 'Every set has the same range, so each set moves up on its own.'; return; }
      t.textContent = tg && tg.dataset.v === '1' ? 'Set ' + (m + 1) + ' (' + rangeTxt(v[m]) + ', the fewest reps) is the main set. When it reaches ' + v[m][1] + ' reps, every set is marked to move up next time.' : 'Each set is marked to move up when it reaches the top of its own range.';
    }
    function perShow() {
      if (!perBox) return; var on = bk.querySelector('[data-f=per] [aria-pressed=true]').dataset.v === '1';
      perBox.hidden = !on; bk.querySelector('[data-repsf]').hidden = on; bk.querySelector('[data-repshint]').hidden = on;
      if (on && !bk.querySelector('[data-perrows] .perrow')) perRows(sl.reps ? null : 'step');
    }
    if (perBox) {
      bk.querySelectorAll('[data-f=per] button, [data-f=tog] button').forEach(function (b) { b.addEventListener('click', function () { setTimeout(function () { perShow(); togHint(); }, 0); }); });
      bk.querySelectorAll('[data-fill]').forEach(function (b) { b.addEventListener('click', function () { perRows(b.dataset.fill); }); });
      bk.querySelector('#x-sets').addEventListener('input', function () { perRows(); });
      if (perSet(sl)) perRows(); perShow();
    }
    var nm = bk.querySelector('#x-name');
    nm.addEventListener('input', function () { var e = exByName(nm.value); if (e) { [['hold', e.hold === 'body' || e.hold === 'pair' ? e.hold : 'one'], ['ps', e.perSide ? '1' : '0'], ['lifts', e.lifts || '']].forEach(function (q) { bk.querySelectorAll('[data-f=' + q[0] + '] button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === q[1])); }); }); } holdHint(); });
    // 2.81: suggestions from your exercises and the library; picking one fills in the form
    var sugBox = bk.querySelector('[data-sug]'), libHint = bk.querySelector('[data-libhint]'), sugs = [];
    var setSeg = function (fn, v) { bk.querySelectorAll('[data-f=' + fn + '] button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); }); };
    var musHint = function () {
      var N = musNames(), m = [], hh = []; bk.querySelectorAll('[data-mus] .mus').forEach(function (b) { if (b.dataset.v === '1') m.push(N[b.dataset.m].toLowerCase()); else if (b.dataset.v === 'h') hh.push(N[b.dataset.m].toLowerCase()); });
      bk.querySelector('[data-mushint]').innerHTML = (m.length || hh.length ? (m.length ? '<b>Main:</b> ' + m.join(', ') + '. ' : '') + (hh.length ? '<b>Helps (counts as half a set):</b> ' + hh.join(', ') + '. ' : '') : '') + 'Tap a muscle to switch between main, helps and not used.';
    };
    var setMus = function (mm) { bk.querySelectorAll('[data-mus] .mus').forEach(function (b) { var v = mm[b.dataset.m]; b.dataset.v = v === 1 ? '1' : v === 0.5 ? 'h' : '0'; }); musHint(); };
    var say = function (t) { libHint.textContent = t; libHint.hidden = !t; };
    var pick = function (o) {
      if (o.mine) {
        var xm = o.mine, Lm = exLibFor(xm.name); nm.value = xm.name;
        setSeg('hold', xm.hold === 'body' || xm.hold === 'pair' ? xm.hold : 'one'); setSeg('ps', xm.perSide ? '1' : '0'); setSeg('lifts', xm.lifts || '');
        setMus(xm.muscles || libMus(Lm)); say(xm.muscles ? '' : Lm ? 'Your exercise. Muscles suggested from Terrapin’s exercise list. Change them if they’re wrong for you.' : '');
      } else {
        var e = o.lib; nm.value = e.n;
        setSeg('hold', e.hold === 'body' || e.hold === 'pair' ? e.hold : 'one'); setSeg('ps', e.ps ? '1' : '0'); setSeg('lifts', e.lifts || ''); setMus(libMus(e));
        if (!x && e.reps) { var lo = bk.querySelector('#x-lo'), hi = bk.querySelector('#x-hi'); lo.value = e.reps[0]; hi.value = e.reps[1]; }
        var stp = bk.querySelector('#x-step'); if (stp && e.step) stp.value = e.step;
        say('Filled in from Terrapin’s exercise list: ' + EXKIND[e.k].toLowerCase() + ', ' + (e.ps ? 'reps per side, ' : '') + 'muscles' + (!x && e.reps ? ', a rep range' : '') + (e.step ? ' and weight step' : '') + '. Change anything that’s different for you.');
      }
      sugBox.hidden = true; holdHint();
    };
    var showSugs = function () {
      sugs = exSuggest(nm.value); var raw = nm.value.trim();
      if (!raw || (sugs.length && (sugs[0].mine ? sugs[0].mine.name : sugs[0].lib.n).toLowerCase() === raw.toLowerCase())) { sugBox.hidden = true; return; } // typed exactly: nothing to suggest
      sugBox.innerHTML = sugs.map(function (o, i) {
        if (o.mine) { var Lm = exLibFor(o.mine.name), mm = o.mine.muscles || libMus(Lm); return '<button type="button" class="sug" role="option" data-i="' + i + '"><b>' + esc(o.mine.name) + '</b><span class="hint">Your exercise' + (Object.keys(mm).length ? ' · ' + musShort(mm) : '') + (o.via ? ' · matches “' + esc(o.via) + '”' : '') + '</span></button>'; }
        var e = o.lib; return '<button type="button" class="sug" role="option" data-i="' + i + '"><b>' + esc(e.n) + '</b><span class="hint">' + EXKIND[e.k] + ' · ' + musShort(libMus(e)) + (o.via ? ' · matches “' + esc(o.via) + '”' : '') + '</span></button>';
      }).join('') + '<button type="button" class="sug own" data-i="own">' + (sugs.length ? 'None of these: use “' + esc(raw) + '” as your own' : 'Not in Terrapin’s list: use “' + esc(raw) + '” as your own exercise') + '</button>';
      sugBox.hidden = false;
      sugBox.querySelectorAll('.sug').forEach(function (b) { b.addEventListener('click', function () { if (b.dataset.i === 'own') { sugBox.hidden = true; say('Your own exercise. Set how it’s held and the muscles it works below.'); return; } pick(sugs[+b.dataset.i]); }); });
    };
    nm.addEventListener('input', function () { say(''); showSugs(); });
    bk.querySelectorAll('[data-mus] .mus').forEach(function (b) { b.addEventListener('click', function () { b.dataset.v = { '0': '1', '1': 'h', 'h': '0' }[b.dataset.v] || '1'; musHint(); }); });
    musHint();
    holdHint(); if (!x) nm.focus();
  }
  function slotFrom(r, old) { // a plan slot from the sheet's fields; the same exercise keeps its slot id, a different one starts fresh
    var x = exFor(r.name, r.hold, r.perSide, r.lifts), keep = old && old.ex === x.id;
    if (r.muscles && Object.keys(r.muscles).length) x.muscles = r.muscles; if (r.lib && !x.lib) x.lib = r.lib; if (r.big && !x.big && !bigOf(x.id, x)) x.big = r.big; // 2.81
    var sl = { slot: keep ? old.slot : newId('s-'), ex: x.id, sets: r.sets, lo: r.lo, hi: r.open ? r.lo : r.hi, rest: r.rest, step: r.step };
    if (r.per && r.reps && r.reps.length === r.sets) { sl.reps = r.reps; sl.lo = r.lo; sl.hi = r.hi; r.open = false; if (r.together) sl.together = true; } // 2.86
    if (r.open) sl.open = true; if (r.start) sl.start = r.start; if (r.drop) sl.dropAsNeeded = true; if (keep && old.from) sl.from = old.from;
    return sl;
  }
  function freeCard(w) { // a session logged without a plan: offer to keep it as a plan session
    if (w.workout || !w.entries.length) return '';
    return '<section class="card"><h2 class="section-title">Keep this as a plan session?</h2><p>Save ' + (w.entries.length === 1 ? 'this exercise' : 'these ' + w.entries.length + ' exercises') + ' as a session in a plan. Next time Terrapin can suggest your weights and show what to beat, starting from today.</p>' +
      '<button type="button" class="tintbtn wide" data-act="freeToPlan" data-id="' + esc(w.id) + '">Add to a plan</button></section>';
  }
  function viewDone(w, st) {
    var EX = exMap(), kg = sessKg(w, EX), prs = st.pr[w.id] || {}, nPr = Object.keys(prs).length;
    var prev = st.ws.filter(function (x) { return x.workout === w.workout && x.id !== w.id && !x.partial && x.date <= w.date; }).pop();
    var mins = Math.round((new Date(w.end) - new Date(w.start)) / 60000), rests = [];
    var lastAt = ''; w.entries.forEach(function (e) { e.sets.forEach(function (s) { if ((s.at || '') > lastAt) lastAt = s.at; }); });
    w.entries.forEach(function (e) { e.sets.forEach(function (s) { if (s.rest != null && s.at !== lastAt) rests.push(s.rest); }); }); // the rest after your final set isn't followed by one
    var planned = 0, pw = planW(w.workout); if (pw) pw.slots.forEach(function (sl) { planned += sl.sets; });
    var allDone = planned && sessSets(w) >= planned;
    var name = S.profile && S.profile.name ? ', ' + esc(S.profile.name) : '';
    var h = '<header class="head"><div class="head-titles grow"><span class="eyebrow">' + fmtDay(w.date, true) + ' · ' + esc(wTitle(w)) + '</span><h1 class="brand">' + (w.workout ? esc(w.label) : 'Session') + ' done</h1></div></header>' +
      '<div class="done-hero"><p class="big">Nice work' + name + '.</p><p class="hint">' + (allDone ? 'Every planned set done' : sessSets(w) + ' sets logged') + (nPr ? ', and ' + nPr + (nPr === 1 ? ' new record.' : ' new records.') : '.') + '</p></div>';
    h += '<div class="grid2"><div class="tile"><span class="k">Lifted</span><span class="v num">' + fmtKgInt(kg) + '</span><span class="s">' + (prev ? (kg >= sessKg(prev, EX) ? '↑ ' : '↓ ') + fmtKgInt(Math.abs(kg - sessKg(prev, EX))) + ' on ' + esc(prev.label) : sessSets(w) + ' sets') + '</span></div>' +
      '<div class="tile"><span class="k">Time</span><span class="v num">' + mins + ' min</span><span class="s">' + (rests.length ? 'average rest ' + mmss(Math.round(rests.reduce(function (a, b) { return a + b; }, 0) / rests.length)) : sessSets(w) + ' sets') + '</span></div></div>';
    if (nPr) {
      h += '<section class="card"><div class="mhead"><h2 class="section-title">Records</h2><span class="hint">' + nPr + (nPr === 1 ? ' PR' : ' PRs') + '</span></div><div class="recs">';
      var seen = {};
      Object.keys(prs).forEach(function (k) { var p = k.split('-'), e = w.entries[+p[0]], s = e.sets[+p[1]], x = EX[e.ex]; seen[e.ex] = { x: x, s: s, n: seen[e.ex] ? seen[e.ex].n + 1 : 1 }; });
      Object.keys(seen).forEach(function (id) { var o = seen[id], body = o.x.hold === 'body';
        h += '<div class="rec"><b>' + esc(o.x.name) + '</b><span class="r num">' + (body ? o.s.r : f1(e1(o.s.w, o.s.r))) + '</span><span class="hint num">' + (body ? setText(o.x, o.s) : numFmt(o.s.w) + ' kg × ' + o.s.r) + (o.n > 1 ? ' · beat it ' + o.n + ' times' : '') + '</span><span class="hint rd">' + (body ? 'reps, ' + esc(repWhat(o.x, o.s)) : 'e1RM, kg') + '</span></div>'; });
      h += '</div></section>';
    }
    var got = sessionUnlocks(w, st);
    h += achCard(w, st, false) + sessRecords(w, st);
    h += '<section class="card"><div class="mhead"><h2 class="section-title">How it felt</h2><span class="hint">optional</span></div><textarea class="setnote" data-change="sessNote" data-id="' + esc(w.id) + '" rows="3" placeholder="A note for the whole session">' + esc(w.note || '') + '</textarea></section>' +
      shareRow(w) + freeCard(w) + backupCard(w) + '<button type="button" class="btn" data-act="doneOk">Done</button>';
    var rv = training().reveal;
    if (rv && rv.wid === w.id && got[rv.i]) h += revealCard(got, rv.i);
    return h;
  }

  // ======================================================================
  // Render
  // ======================================================================
  // Typesetting: keep things that belong together on one line. A number stays with the word after it ("58.8 t", "12 sessions",
  // "8 Dec"), "×" stays with its numbers, "·" stays at the end of the line before, and "???" stays with its clue.
  // CSS text-wrap (balance / pretty) does the rest on screen; fitLines does the same job on the share images.
  var GLUE = [[/(^|[\s(])(a|an|the|of|to|in|on|at|by|with|for|from|my|your|and) (?=\S)/gi, '$1$2\u00a0'], [/(\d) (?=[A-Za-z%×À-ɏ])/g, '$1 '], [/ (×|·|=|–) /g, ' $1 '], [/× (?=\d)/g, '× '], [/\?\?\? /g, '??? '], [/(\d) (\d)/g, '$1 $2']];
  function glue(t) { GLUE.forEach(function (g) { t = t.replace(g[0], g[1]); }); return t; }
  function tidyText(root) {
    if (!root || !document.createTreeWalker) return;
    var tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n, out = [];
    while ((n = tw.nextNode())) if (/[\d?×·=–] |\b(a|an|the|of|to|in|on|at|by|with|for|from|my|your|and) /i.test(n.nodeValue) && !(n.parentNode && /^(SCRIPT|STYLE|TEXTAREA)$/.test(n.parentNode.nodeName))) out.push(n);
    out.forEach(function (t) { var g = glue(t.nodeValue); if (g !== t.nodeValue) t.nodeValue = g; });
    // names with a hyphen and a number or a capital ("RX-78-2", "Half-Life", "Enterprise-D") never break at the hyphen: an invisible word joiner after it
    tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    while ((n = tw.nextNode())) if (/[A-Za-z0-9]-[A-Za-z0-9]/.test(n.nodeValue) && n.parentNode && n.parentNode.nodeName !== 'TEXTAREA') {
      var v = n.nodeValue.replace(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+/g, function (q) { return /\d|-[A-Z]/.test(q) ? q.replace(/-/g, '-\u2060') : q; });
      if (v !== n.nodeValue) n.nodeValue = v;
    }
  }
  // Once: your dumbbell pairs from before this question existed. Until answered they count one dumbbell, which never overstates a lift
  var liftsAsked = false;
  function askLifts() {
    if (liftsAsked || document.querySelector('.sheet-back, .reveal')) return;
    var T = S.training; if (!T) return;
    var used = {}; T.workouts.forEach(function (w) { w.entries.forEach(function (e) { used[e.ex] = 1; }); });
    allPlans().forEach(function (p) { p.workouts.forEach(function (pw) { pw.slots.forEach(function (sl) { used[sl.ex] = 1; }); }); });
    var xs = T.exercises.filter(function (x) { return x.hold === 'pair' && !x.lifts && used[x.id]; }); if (!xs.length) return;
    liftsAsked = true;
    setTimeout(function () {
      var h = '<p>Lift achievements now count <b>one dumbbell</b> when each arm lifts its own, and <b>both</b> when your legs or body lift both. Volume always counts both.</p>' +
        '<div class="lifts-ask">' + xs.map(function (x) { return '<div class="la-row"><b>' + esc(x.name) + '</b><div class="seg" data-lx="' + esc(x.id) + '" role="group"><button type="button" data-v="each" aria-pressed="false">Each arm</button><button type="button" data-v="both" aria-pressed="false">Legs or body</button></div></div>'; }).join('') + '</div>' +
        '<p class="hint">Until you answer, these count one dumbbell. You can change any of them later in the exercise’s settings.</p>';
      sheet('How should your dumbbells count?', h, { ok: 'Save', cancel: 'Not now', check: function (bk) {
        var miss = [].slice.call(bk.querySelectorAll('[data-lx]')).filter(function (g) { return !g.querySelector('[aria-pressed=true]'); });
        if (miss.length) { toast(miss.length === 1 ? 'One still to answer' : miss.length + ' still to answer', 'err'); miss[0].querySelector('button').focus(); } return !miss.length;
      }, onOk: function (bk) {
        var M = exMap(); bk.querySelectorAll('[data-lx]').forEach(function (g) { var x = M[g.dataset.lx], b = g.querySelector('[aria-pressed=true]'); if (x && b) x.lifts = b.dataset.v; });
        save(); render(); toast('Saved. Lift achievements recounted.');
      } });
      var bk = document.querySelector('.sheet-back:last-child'); if (!bk) return;
      bk.querySelectorAll('[data-lx] button').forEach(function (b) { b.addEventListener('click', function () { b.parentNode.querySelectorAll('button').forEach(function (q) { q.setAttribute('aria-pressed', String(q === b)); }); }); });
    }, 350);
  }
  function render() {
    migrateBandNotes();
    applyLevel();
    if (screen === 'setup') app.innerHTML = viewSetup();
    else if (screen === 'prompt') app.innerHTML = viewPrompt();
    else if (screen === 'settings') app.innerHTML = viewSettings();
    else if (screen === 'plans') app.innerHTML = viewPlans();
    else if (screen === 'plan') app.innerHTML = viewPlanEdit();
    app.className = 'app ' + (screen === 'home' ? 'home' : screen === 'prompt' ? 'promptscr' : screen === 'setup' ? 'setupscr' : screen === 'plans' || screen === 'plan' ? 'settingsscr planscr' : 'settingsscr');
    var gymOn = screen === 'home' && S.gym && S.ui.section === 'gym';
    if (screen === 'home') { app.innerHTML = gymOn ? viewGym() + (achView && S.training ? achOverlay(gymStats()) : '') : viewHome(); if (!gymOn) drawChart(); }
    tidyText(app); bindScrubs();
    if (S.training && S.training.active) { startTick(); if (gymOn) keepAwake(true); } else stopTick();
    if (gymOn && !achView && !(S.training && S.training.active)) askLifts();
    if (screen === 'prompt') setTimeout(function () { var i = document.getElementById(units() === 'st' ? 'tw-st' : 'tw'); if (i) i.focus(); }, 60);
  }
  function go(s) { screen = s; render(); window.scrollTo(0, 0); }
  var LIGHTQ = window.matchMedia('(prefers-color-scheme: light)');
  if (LIGHTQ.addEventListener) LIGHTQ.addEventListener('change', function () { if (S.theme !== 'dark' && S.theme !== 'light') { applyTheme(); render(); } });
  function applyTheme() {
    var r = document.documentElement;
    r.setAttribute('data-theme', S.theme === 'dark' || S.theme === 'light' ? S.theme : (LIGHTQ.matches ? 'light' : 'dark'));
    var bg = getComputedStyle(r).getPropertyValue('--bg').trim();
    var m = document.querySelector('meta[name="theme-color"]'); if (m && bg) m.setAttribute('content', bg);
  }
  function chooseScreen() {
    if (!S.profile) { form = setupForm(); return 'setup'; }
    if (S.gym && S.training && S.training.active) { S.ui.section = 'gym'; return 'home'; } // a workout in progress comes first
    var m = model(), today = todayISO();
    if ((!m || !m.todayEntry) && S.skipped !== today) { promptMode = 'daily'; return 'prompt'; }
    return 'home';
  }

  // ======================================================================
  // Actions
  // ======================================================================
  var A = {
    setUnits: function (el) { captureSetup(); form.units = el.dataset.v; render(); },
    setGoal: function (el) { captureSetup(); form.goal = el.dataset.v; if (form.goal === 'lose' || form.goal === 'gain') form.pace = clampPace(form.goal, form.pace); render(); },
    setTol: function (el) { captureSetup(); form.tol = +el.dataset.v; render(); },
    setGym: function () { captureSetup(); form.gym = !form.gym; render(); var b = document.querySelector('.optin'); if (b) b.focus({ preventScroll: true }); },
    startSess: function (el) { startSession(el.dataset.v); },
    plans: function () { go('plans'); },
    betaRecopy: function () {
      sheet('Copy your real data in again?', '<p class="rs-line">Replaces everything in this beta with a fresh copy of your real Terrapin data. Your real data isn’t changed.</p>', { ok: 'Copy it in', onOk: function () {
        try { var live = localStorage.getItem(LIVE_KEY); if (!live) { toast('No real data found on this phone', 'err'); return; } localStorage.setItem(KEY, live); localStorage.setItem(KEY + '.copied', new Date().toISOString()); } catch (e) { toast('Couldn’t copy it', 'err'); return; }
        S = load(); form = null; gymOpen = null; applyTheme(); go(chooseScreen()); toast('Fresh copy of your real data', 'ok'); } });
    },
    undoRestore: function () {
      var u = undoInfo(); if (!u) return;
      var when = (u.at.slice(0, 10) === todayISO() ? 'today' : fmtShort(u.at.slice(0, 10))) + ' at ' + hm(u.at);
      var wiped = u.label === WIPE_LABEL;
      sheet(wiped ? 'Put your data back?' : 'Undo last restore?', '<p class="rs-line">Puts everything back as it was just before ' + (wiped ? 'you deleted it' : 'the ' + esc(u.label)) + ' (' + when + ').</p>' + (wiped && !S.profile ? '' : '<p class="rs-line">Anything you’ve logged since then is undone too. You can undo the undo straight after.</p>'),
        { ok: wiped ? 'Put it back' : 'Undo restore', onOk: function () { var back = u.data; snapshot('undo of the ' + u.label); localStorage.setItem(KEY, JSON.stringify(back)); S = load(); form = null; gymOpen = null; applyTheme(); go(chooseScreen()); toast('Put back as it was', 'ok'); } });
    },
    a2hsHow: function () {
      var has = S.weights.length || hasWorkouts();
      sheet('Add to your Home Screen', '<ol class="steps">' + (has ? '<li><b>Back up</b> first, with the button on the banner. Save the file to Files or iCloud Drive.</li>' : '') +
        '<li>Tap Safari’s <b>Share</b> button (the square with an arrow).</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open <b>Terrapin</b> from your Home Screen.</li>' +
        (has ? '<li>In setup, tap <b>Restore a backup</b> and pick the file you saved.</li>' : '') + '</ol><p class="hint">The Home Screen app keeps its own data, separate from Safari’s. iPhones can also clear a Safari tab’s data if you don’t open it for a week; the Home Screen app doesn’t have that problem.</p>', { list: true, closeLabel: 'Got it' });
    },
    a2hsHide: function () { var d = new Date(); d.setDate(d.getDate() + 7); S.ui.a2hsHide = d.toISOString().slice(0, 10); save(); render(); },

    liftHow: function () {
      sheet('How lift achievements work', '<div class="explain"><p>Each one unlocks with one real rep at its weight. Estimated maxes don’t count.</p><p>Every exercise climbs its own ladder, so the same thing can be earned again on each lift: squat Charizard, then deadlift it, then maybe one day bench it.</p><p>Only weights you hold count. A pair of dumbbells counts both, so 2 × 22.5 kg is 45 kg. Bodyweight moves count towards your Total instead, when “Count bodyweight exercises” is on in Settings.</p><p>“Weight jumps” is how many of your plan’s weight steps it would take to get there.</p></div>', { list: true });
    },
    liftWho: function (el) {
      var st = gymStats(), m = MILESTONES.filter(function (q) { return q[0] === el.dataset.v; })[0]; if (!m) return;
      var known = st.unlock[m[0]], to = m[2] * 1000, ids = Object.keys(st.lift).filter(function (id) { return st.EX[id]; });
      var did = ids.filter(function (id) { return st.lift[id].got[m[0]]; }).sort(function (a, b) { var A = st.lift[a].got[m[0]], B = st.lift[b].got[m[0]]; return A.w.date < B.w.date ? -1 : A.w.date > B.w.date ? 1 : (A.s.at || '') < (B.s.at || '') ? -1 : 1; });
      var head = '<div class="ad-head"><div class="badgei ' + (known ? 't-lift' : 't-locked') + '">' + (known ? I.barbell + '<b>Lift</b>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/></svg>') + '</div>' +
        '<h2>' + (known ? esc(m[0]) : '???') + '</h2><p class="what">' + esc(known ? (MS_WHAT[m[0]] || '') : msClue(m).charAt(0).toUpperCase() + msClue(m).slice(1)) + '</p></div>';
      var h;
      if (did.length) {
        h = '<div class="adfacts"><span><i>' + esc(known ? msShort(m[0], true) : 'Weight') + '</i><b class="num">' + kgTxt(to) + '</b></span><span><i>Lifted on</i><b class="num">' + plural(did.length, 'exercise') + '</b></span></div>' +
          '<div class="ad-list">' + did.map(function (id, k) {
            var g = st.lift[id].got[m[0]];
            return '<button type="button" class="mrow tap" data-pick="' + esc(id) + '"><span class="mtick">' + I.barbell + '</span><span class="mtx"><b>' + esc(st.EX[id].name) + (k === 0 ? '<i class="firsttag">First</i>' : '') + '</b><span>' + fmtShort(g.w.date) + (g.w.label ? ' · ' + esc(g.w.label) : '') + ' · ' + repWt(st.EX[id], g.s) + '</span></span><span class="chev">' + I.fwd + '</span></button>';
          }).join('') + '</div>';
      } else { // nobody has lifted it yet: just the closest lift
        var close = ids.filter(function (id) { return st.EX[id].hold !== 'body'; }).sort(function (a, b) { return st.lift[b].best - st.lift[a].best; })[0];
        h = '<div class="adfacts"><span><i>Weight</i><b class="num">' + kgTxt(to) + '</b></span><span><i>Lifted on</i><b class="num">Nothing yet</b></span></div>' +
          (close ? '<p class="ad-close">Closest: ' + esc(exLow(st.EX[close].name)) + '<br>' + liftGap(st, close, to) + '</p>' : '');
      }
      sheet(known ? m[0] : 'Locked achievement', h, { list: true, closeLabel: 'Close', head: head, onPick: function (id) { S.ui.bestEx = id; S.ui.msTab = 'Rep'; save(); render(); var t = document.querySelector('.mtabs'); if (t) t.scrollIntoView({ block: 'start' }); } });
    },
    liftAll: function () { S.ui.liftAll = !S.ui.liftAll; save(); render(); },
    clearEx: function () { S.ui.bestEx = null; save(); render(); },
    clearWin: function () { S.ui.bestWin = 'all'; save(); render(); },
    bestExPick: function (el) { S.ui.bestEx = el.dataset.v; S.ui.msTab = 'Rep'; save(); render(); var t = document.querySelector('.scopebar'); if (t) t.scrollIntoView({ block: 'start' }); },
    planEdit: function (el) { S.ui.planEd = el.dataset.id; go('plan'); },
    planNew: function () {
      var T = training(), p = { id: newId('p-'), name: 'My plan', workouts: [{ id: 'A', name: 'Session A', title: '', slots: [] }] };
      if (!T.plan) T.plan = p; else T.shelf.push(p);
      T.started = true; S.ui.planEd = p.id; save(); go('plan');
      setTimeout(function () { var i = document.getElementById('pl-name'); if (i) { i.focus(); i.select(); } }, 80);
    },
    planUse: function (el) {
      var T = training(), p = planById(el.dataset.id); if (!p || p === T.plan) return;
      T.shelf = T.shelf.filter(function (q) { return q !== p; }); if (T.plan) T.shelf.unshift(T.plan); T.plan = p;
      save(); go('plans'); toast('Now using ' + p.name, 'ok');
    },
    planDel: function () {
      var T = training(), p = planById(S.ui.planEd); if (!p || p === T.plan) return;
      sheet('Delete “' + p.name + '”?', '<p>Sessions you logged with it stay in your history.</p>', { ok: 'Delete plan', danger: true, onOk: function () { T.shelf = T.shelf.filter(function (q) { return q !== p; }); save(); go('plans'); toast('Deleted ' + p.name); } });
    },
    planSessAdd: function () { var p = planById(S.ui.planEd), L = nextLetter(p); p.workouts.push({ id: L, name: 'Session ' + L, title: '', slots: [] }); save(); render(); },
    planSessDup: function (el) {
      var p = planById(S.ui.planEd), pw = p.workouts[+el.dataset.i], L = nextLetter(p);
      p.workouts.splice(+el.dataset.i + 1, 0, { id: L, name: 'Session ' + L, title: pw.title ? pw.title + ' (copy)' : '', slots: pw.slots.map(function (sl) { var c = JSON.parse(JSON.stringify(sl)); c.slot = newId('s-'); c.from = sl.slot; return c; }) });
      p.workouts.sort(function (a, b) { return a.id < b.id ? -1 : 1; }); save(); render(); toast('Session ' + L + ' added');
    },
    planSessDel: function (el) {
      var p = planById(S.ui.planEd), pw = p.workouts[+el.dataset.i];
      var del = function () { p.workouts.splice(p.workouts.indexOf(pw), 1); save(); render(); };
      if (!pw.slots.length) { del(); return; }
      sheet('Delete Session ' + pw.id + '?', '<p>Its ' + plural(pw.slots.length, 'exercise') + ' go from this plan. Sessions you logged stay in your history.</p>', { ok: 'Delete Session ' + pw.id, danger: true, onOk: del });
    },
    planEx: function (el) {
      var p = planById(S.ui.planEd), pw = p.workouts[+el.dataset.i], k = +el.dataset.k, old = pw.slots[k];
      slotSheet({ sl: old, title: 'Session ' + pw.id + ': ' + ((exMap()[old.ex] || {}).name || 'exercise'), ok: 'Save', onSave: function (r) { pw.slots[k] = slotFrom(r, old); save(); render(); }, onRemove: function () { pw.slots.splice(k, 1); save(); render(); } });
    },
    planExAdd: function (el) {
      var p = planById(S.ui.planEd), pw = p.workouts[+el.dataset.i];
      slotSheet({ title: 'Add to Session ' + pw.id, ok: 'Add exercise', onSave: function (r) { pw.slots.push(slotFrom(r)); save(); render(); } });
    },
    planExMove: function (el) {
      var pw = planById(S.ui.planEd).workouts[+el.dataset.i], k = +el.dataset.k, j = k + +el.dataset.v; if (j < 0 || j >= pw.slots.length) return;
      var t = pw.slots[k]; pw.slots[k] = pw.slots[j]; pw.slots[j] = t; save(); render();
    },
    startFree: function () {
      var T = training(), now = Date.now();
      T.active = { id: 'w-' + todayISO() + '-free-' + now.toString(36), date: todayISO(), workout: null, n: 0, label: 'Free', start: new Date(now).toISOString(), cur: 0, rest: null, go: null, entries: [] };
      T.justDone = null; T.started = true; save(); keepAwake(true); render(); window.scrollTo(0, 0);
    },
    liveAdd: function () {
      var a = training().active; if (!a) return;
      slotSheet({ live: true, title: 'Add an exercise', ok: 'Add', onSave: function (r) {
        var x = exFor(r.name, r.hold, r.perSide, r.lifts), lt = lastTime(null, x.id);
        a.entries.splice(a.entries.length ? a.cur + 1 : 0, 0, { ex: x.id, slot: null, slotDef: { sets: r.sets, lo: r.lo, hi: r.open ? r.lo : r.hi, open: r.open, rest: r.rest, step: 2.5 }, lt: lt ? { wid: lt.w.id, label: lt.w.label, same: false, e: { sets: lt.e.sets.map(function (s) { return { w: s.w, r: s.r, band: s.band, up: s.up }; }) } } : null, sets: [] });
        a.cur = a.entries.length === 1 ? 0 : a.cur + 1; a.addExtra = false; a.draft = draftFor(a, a.cur); save(); render();
      } });
    },
    liveSwap: function () {
      var a = training().active, en = a && a.entries[a.cur]; if (!en || en.sets.length) return;
      var x0 = exMap()[en.ex];
      slotSheet({ live: true, sl: { sets: en.slotDef.sets, lo: en.slotDef.lo, hi: en.slotDef.hi, open: en.slotDef.open, rest: en.slotDef.rest }, title: 'Swap ' + x0.name + ' for…', ok: 'Swap', onSave: function (r) {
        var x = exFor(r.name, r.hold, r.perSide, r.lifts), lt = lastTime(null, x.id);
        if (x.id === en.ex) return;
        a.entries[a.cur] = { ex: x.id, slot: null, swapped: en.swapped || en.ex, slotDef: { sets: r.sets, lo: r.lo, hi: r.open ? r.lo : r.hi, open: r.open, rest: r.rest, step: 2.5 }, lt: lt ? { wid: lt.w.id, label: lt.w.label, same: false, e: { sets: lt.e.sets.map(function (s) { return { w: s.w, r: s.r, band: s.band, up: s.up }; }) } } : null, sets: [] };
        a.draft = draftFor(a, a.cur); save(); render(); toast('Swapped for ' + x.name + ' today only');
      } });
    },
    freeToPlan: function (el) {
      var T = training(), w = T.workouts.filter(function (q) { return q.id === el.dataset.id; })[0]; if (!w) return;
      var ps = allPlans();
      sheet('Add to which plan?', '<div class="picklist">' + ps.map(function (p) { return '<button type="button" class="pickrow" data-pick="' + esc(p.id) + '"><span>' + esc(p.name) + '</span><span class="hint">as Session ' + esc(nextLetter(p)) + '</span></button>'; }).join('') +
        '<button type="button" class="pickrow" data-pick="new"><span>A new plan</span><span class="hint">as Session A</span></button></div>', { list: true, onPick: function (id) {
        var p = id === 'new' ? null : planById(id);
        if (!p) { p = { id: newId('p-'), name: 'My plan', workouts: [] }; if (!T.plan) T.plan = p; else T.shelf.push(p); }
        var L = nextLetter(p), pw = { id: L, name: 'Session ' + L, title: '', slots: [] };
        w.entries.forEach(function (e) { var d = e.def || {}, rs = e.sets.map(function (s) { return s.r; }), sl = { slot: newId('s-'), ex: e.ex, sets: d.sets || e.sets.length, lo: d.lo || Math.min.apply(null, rs), hi: d.hi || Math.max.apply(null, rs), rest: d.rest || 90, step: d.step || 2.5 }; if (d.open) sl.open = true; pw.slots.push(sl); e.slot = sl.slot; delete e.def; });
        p.workouts.push(pw); w.plan = p.id; w.workout = L; w.n = 1; w.label = L + '1';
        save(); S.ui.planEd = p.id; T.justDone = null; go('plan'); toast('Saved as Session ' + L + ' of ' + p.name, 'ok');
      } });
    },

    pickSess: function () {
      var p = training().plan; if (!p) return;
      sheet('Which session?', '<div class="picklist">' + p.workouts.map(function (pw) { var L = sessionLabel(pw.id); return '<button type="button" class="pickrow" data-pick="' + esc(pw.id) + '"><span>Session ' + esc(L.label) + ' · ' + esc(pw.title || '') + '</span><span class="hint">' + pw.slots.length + ' exercises</span></button>'; }).join('') + '</div>', { list: true, onPick: startSession });
    },
    finishSess: function (el) {
      var a = training().active; if (!a) return;
      if (el && el.dataset.v === 'now' && !plannedLeft(a)) { finishSession(); return; } // the big button once everything's done: no need to ask
      var left = plannedLeft(a), logged = a.entries.reduce(function (n, e) { return n + e.sets.length; }, 0);
      var drop = function () { training().active = null; keepAwake(false); stopTick(); save(); render(); window.scrollTo(0, 0); };
      var discard = function () { if (!logged) { drop(); return; } sheet('Delete ' + a.label + '?', '<p>The ' + plural(logged, 'set') + ' you’ve logged in it won’t be saved.</p>', { ok: 'Delete session', danger: true, onOk: drop }); };
      if (!logged) { sheet('Leave ' + a.label + '?', '<p>Nothing’s been logged yet, so nothing will be saved.</p>', { ok: 'Leave session', onOk: discard }); return; }
      sheet('Finish ' + a.label + '?', '<p>' + (left ? left + ' planned ' + (left === 1 ? 'set isn’t' : 'sets aren’t') + ' done. ' + (left === 1 ? 'It' : 'They') + ' won’t be logged.' : 'Every planned set is done.') + '</p>', { ok: 'Finish session', onOk: finishSession, alt: 'Delete session', onAlt: discard });
    },
    restAdj: function (el) { var a = training().active; if (!a || !a.rest) return; a.rest.end = Math.max(Date.now() + 1000, a.rest.end + (+el.dataset.v) * 1000); save(); tick(); },
    restSkip: function () { var a = training().active; if (!a || !a.rest) return; settleRest(a, Date.now(), true); save(); render(); window.scrollTo(0, 0); },
    sessOverview: function () {
      var a = training().active;
      sheet('This session', '<div class="picklist">' + a.entries.map(function (e, i) { var p = (e.slotDef && e.slotDef.sets) || 3, n = e.sets.length, x = exMap()[e.ex];
        return '<button type="button" class="pickrow ovrow' + (i === a.cur ? ' on' : '') + '" data-pick="' + i + '"><span class="ovn num">' + (n >= p ? '✓' : i + 1) + '</span><span class="grow">' + esc(x ? x.name : e.ex) + '<span class="hint"> · ' + (perSet(e.slotDef) ? setsReps(e.slotDef) : p + ' × ' + repsText(e.slotDef || { lo: 8, hi: 12 })) + '</span></span><span class="num hint">' + n + ' of ' + p + '</span></button>'; }).join('') + '</div>',
        { list: true, onPick: function (v) { a.cur = +v; a.addExtra = false; a.noteOpen = false; a.draft = draftFor(a, a.cur); save(); render(); window.scrollTo(0, 0); } });
    },
    gotoEx: function (el) { var a = training().active; a.cur = +el.dataset.i; a.addExtra = false; a.noteOpen = false; a.draft = draftFor(a, a.cur); save(); render(); window.scrollTo(0, 0); },
    extraSet: function () { var a = training().active; a.addExtra = true; a.draft = draftFor(a, a.cur); save(); render(); },
    noteOpen: function () { var a = training().active; a.noteOpen = true; render(); var t = document.querySelector('textarea[data-draft=note]'); if (t) t.focus(); },
    bump: function (el) {
      var a = training().active, d = a.draft = a.draft || {}, k = el.dataset.k, v = +el.dataset.v;
      d[k] = k === 'w' ? Math.max(0, Math.round(((+d.w || 0) + v) * 100) / 100) : Math.max(1, Math.round((+d.r || 0) + v));
      var i = document.querySelector('input[data-draft="' + k + '"]'); if (i) i.value = k === 'w' ? numFmt(d.w) : d.r; draftChanged(a); save();
    },
    toggleUp: function () { var a = training().active, d = a.draft = a.draft || draftFor(a, a.cur); d.up = !d.up; d.upSet = true; save(); var y = window.scrollY; render(); window.scrollTo(0, y); },
    logSet: function () { var a = training().active; a.addExtra = false; logSet(); },
    editSet: function (el) {
      var a = training().active, en = a.entries[a.cur], i = +el.dataset.i, st = en.sets[i], x = exMap()[en.ex];
      sheet('Set ' + (i + 1), '<div class="inputs"><label class="field"><span class="lab">' + (x.hold === 'body' ? 'Added weight' : 'Weight') + ', kg</span><input id="es-w" class="input num" inputmode="decimal" value="' + numFmt(st.w) + '"></label><label class="field"><span class="lab">Reps</span><input id="es-r" class="input num" inputmode="numeric" value="' + st.r + '"></label></div>' +
        (x.hold === 'body' ? '' : '<label class="chkrow"><input type="checkbox" id="es-up"' + (wantsUp(st, en.slotDef, x) ? ' checked' : '') + '> ↑ Move up next time</label>') +
        '<textarea id="es-n" class="setnote" rows="2" placeholder="Note">' + esc(st.note || '') + '</textarea>',
        { ok: 'Save', onOk: function () {
          var w = parseFloat(document.getElementById('es-w').value.replace(',', '.')), r = parseInt(document.getElementById('es-r').value, 10), n = document.getElementById('es-n').value.trim();
          if (!(r > 0) || !(w >= 0)) { toast('That set needs a weight and reps', 'err'); return; }
          st.w = w; st.r = r; if (n) st.note = n; else delete st.note; var u = document.getElementById('es-up'); if (u) st.up = u.checked; save(); render();
        }, alt: 'Delete set', onAlt: function () { en.sets.splice(i, 1); if (a.rest && a.rest.ei === a.cur && a.rest.si >= i) a.rest = null; a.draft = draftFor(a, a.cur); save(); render(); } });
    },
    copySess: function (el) { var t = sessForText(el.dataset.id); if (t) copyText(t); },
    shareSess: function (el) { var t = sessForText(el.dataset.id); if (t) shareText(t); },
    previewSess: function (el) {
      var t = sessForText(el.dataset.id); if (!t) return;
      sheet('Session as text', '<pre class="ptext">' + esc(t) + '</pre><p class="hint">' + t.length.toLocaleString('en-GB') + ' characters. Plain text, so it pastes cleanly into Claude, Notes or WhatsApp.</p>',
        navigator.share ? { ok: 'Copy', onOk: function () { copyText(t); }, alt: 'Share…', altPlain: true, onAlt: function () { shareText(t); } } : { ok: 'Copy', onOk: function () { copyText(t); } });
    },
    doneOk: function () { S.ui.bkJust = null; training().justDone = null; training().reveal = null; save(); render(); window.scrollTo(0, 0); },
    revealNext: function () { var T = training(), rv = T.reveal; if (!rv) return; rv.i++; var w = T.workouts.filter(function (x) { return x.id === rv.wid; })[0]; if (!w || rv.i >= sessionUnlocks(w, gymStats()).length) T.reveal = null; save(); render(); },
    revealClose: function () { training().reveal = null; save(); render(); },
    bestWin: function (el) { S.ui.bestWin = el.dataset.v; save(); render(); var b = document.querySelector('[data-act=bestWin][data-v="' + el.dataset.v + '"]'); if (b) b.focus({ preventScroll: true }); },
    bestEx: function () {
      var st = gymStats(), o = exOrder(st), big = msCounts(st).bigs.map(function (b) { return bigId(st, b); }).filter(Boolean), ids = big.concat(o.plan.concat(o.rest).filter(function (id) { return big.indexOf(id) < 0; })), cur = S.ui.bestEx || '';
      sheet('Exercise', '<div class="picklist"><button type="button" class="pickrow' + (!cur ? ' on' : '') + '" data-pick=""><span>All exercises</span></button>' + ids.map(function (id) {
        return '<button type="button" class="pickrow' + (id === cur ? ' on' : '') + '" data-pick="' + esc(id) + '"><span>' + esc(st.EX[id].name) + '</span></button>';
      }).join('') + '</div>', { list: true, onPick: function (id) { var y = window.scrollY; S.ui.bestEx = id || null; save(); render(); window.scrollTo(0, y); } }); // one choice for both cards on Trophies
    },
    allUnit: function () {
      var st = gymStats(), cur = unitOf(st), row = function (id, name, right) { return '<button type="button" class="pickrow' + (id === cur ? ' on' : '') + '" data-pick="' + esc(id) + '"><span>' + esc(name) + '</span><span class="num pr-r">' + right + '</span></button>'; };
      var me = bwNow(), h = '<div class="picklist"><span class="pickhd">Standard</span>' + STD_UNITS.filter(function (x) { return x[0] !== 'body' || st.bodies; }).map(function (x) { return row(x[0], x[1], x[0] === 'body' ? f1(me) + ' kg today' : ''); }).join('');
      h += '<span class="pickhd">Custom</span>' + myUnits().map(function (c) { return row('c:' + c.id, c.name, fmtUnitKg(c.kg)); }).join('') +
        '<button type="button" class="pickrow add" data-pick="__new"><span>+ Make your own unit</span></button>';
      var got = MILESTONES.filter(function (m) { return st.unlock[m[0]]; }), left = MILESTONES.length - got.length;
      UNIT_CATS.forEach(function (c) {
        var ms = got.filter(function (m) { return MS_CAT[m[0]] === c; }); if (!ms.length) return;
        h += '<span class="pickhd">' + esc(c) + '</span>' + ms.map(function (m) { return row(m[0], msShort(m[0], true), fmtMass(m[2])); }).join('');
      });
      h += '<p class="hint pickfoot">' + left + ' more to unlock. Each one you pass becomes a unit.</p></div>';
      sheet('Count it in', h, { list: true, onPick: function (id) { if (id === '__new') { setTimeout(function () { unitSheet(null, true); }, 220); return; } var y = window.scrollY; S.ui.allUnit = id; save(); render(); window.scrollTo(0, y); } });
    },
    musOpen: function (el) {
      var st = gymStats(), C = musCount(st), k = el.dataset.m, N = musNames(), by = C.by[k] || {}, ids = Object.keys(by).sort(function (u, v) { return by[v] - by[u]; });
      var f = function (v) { v = C.weeks ? v / C.weeks : v; return v < 10 ? (Math.round(v * 2) / 2).toString() : Math.round(v).toString(); };
      var body = ids.length ? '<div class="picklist">' + ids.map(function (id) { var x = st.EX[id], m = x.muscles[k]; return '<button type="button" class="pickrow" data-pick="' + esc(id) + '"><span>' + esc(x.name) + '<span class="hint"> · ' + (m === 1 ? 'main' : 'helps, counts half') + '</span></span><span class="num pr-r">' + f(by[id]) + '</span></button>'; }).join('') + '</div>'
        : '<p class="hint">Nothing in this period works your ' + N[k].toLowerCase() + ' as a main or helping muscle.</p>';
      sheet(N[k] + ' · ' + f(C.tot[k] || 0) + (C.weeks ? ' sets a week' : ' sets'), body + '<p class="hint gnote">Tap an exercise to change which muscles it counts for.</p>', { list: true, closeLabel: 'Done', onPick: function (id) { exMusSheet(id); } });
    },
    musMatch: function () {
      var ex = exMap(), ids = (S.ui.matched || []).filter(function (id) { return ex[id]; });
      sheet('Matched to Terrapin’s list', '<p class="hint">Your names and history stay as they are. Each exercise now counts towards the muscles shown. Tap one to change them.</p><div class="picklist">' + ids.map(function (id) { var x = ex[id], L = exLibFor(x.name); return '<button type="button" class="pickrow mrow" data-pick="' + esc(id) + '"><span><b>' + esc(x.name) + '</b><span class="hint mm-m">' + musShort(x.muscles || {}) + (L && L.n.toLowerCase() !== x.name.toLowerCase() ? ' · as ' + esc(L.n) : '') + '</span></span></button>'; }).join('') + '</div>',
        { list: true, closeLabel: 'Looks right', onPick: function (id) { exMusSheet(id); } });
      var bk = document.querySelector('.sheet-back:last-child'), cl = bk && bk.querySelector('[data-close]'); if (cl) cl.addEventListener('click', function () { S.ui.matchSeen = true; save(); render(); });
    },
    musMatchDone: function () { S.ui.matchSeen = true; save(); render(); },
    musUnc: function () {
      var st = gymStats(), C = musCount(st);
      sheet('Not counted yet', '<p class="hint">These aren’t in Terrapin’s list, so their muscles are unknown. Tap one to set them.</p><div class="picklist">' + C.uncEx.map(function (id) { return '<button type="button" class="pickrow" data-pick="' + esc(id) + '"><span>' + esc(st.EX[id].name) + '</span></button>'; }).join('') + '</div>', { list: true, closeLabel: 'Done', onPick: function (id) { exMusSheet(id); } });
    },
    liftWinPick: function () {
      var st = gymStats(), cur = liftWin();
      sheet('Period', '<div class="picklist">' + LW.map(function (k) { return '<button type="button" class="pickrow' + (k[0] === cur ? ' on' : '') + '" data-pick="' + k[0] + '"><span>' + k[1] + '</span><span class="num pr-r">' + lwSpan(st, k[0]) + '</span></button>'; }).join('') + '</div>' +
        '<p class="hint gnote">Everything under the period bar uses it: volume, Big three, P4P total, Benchmarks and your exercises. Is it working? always looks at the last 4 weeks.</p>', { list: true, onPick: function (id) { var y = window.scrollY; S.liftWin = id; save(); render(); window.scrollTo(0, y); } });
    },
    liftWinReset: function () { var y = window.scrollY; S.liftWin = 'w4'; save(); render(); window.scrollTo(0, y); },
    scopeWin: function () {
      var cur = scopeWin(), t = todayISO(), row = function (id, name, sub) { return '<button type="button" class="pickrow' + (id === cur ? ' on' : '') + '" data-pick="' + id + '"><span>' + name + '</span><span class="num pr-r">' + sub + '</span></button>'; };
      var sp = function (w) { var r = bestsRange(w); return fmtShort(r[0]) + ' – ' + fmtShort(r[1]); };
      var f0 = S.ui.scopeFrom || addDays(t, -13), t0 = S.ui.scopeTo || t;
      sheet('Period', '<div class="picklist">' + row('week', 'This week', sp('week')) + row('month', 'This month', sp('month')) + row('year', 'This year', sp('year')) + row('all', 'All time', '') +
        '<span class="pickhd">Custom dates</span><div class="daterow"><label><span class="lbl">From</span><input id="sc-from" class="date" type="date" value="' + f0 + '" max="' + t + '"></label><label><span class="lbl">To</span><input id="sc-to" class="date" type="date" value="' + t0 + '" max="' + t + '"></label></div>' +
        '<button type="button" class="btn secondary" data-pick="custom">Show these dates</button></div>', { list: true, onPick: function (id) {
        var y = window.scrollY;
        if (id === 'custom') { var a = document.getElementById('sc-from').value, b = document.getElementById('sc-to').value; if (!a || !b) return; if (a > b) { var tmp = a; a = b; b = tmp; } S.ui.scopeFrom = a; S.ui.scopeTo = b; }
        S.ui.bestWin = id; save(); render(); window.scrollTo(0, y); } });
    },
    unitAdd: function () { unitSheet(null); },
    unitEdit: function (el) { unitSheet(myUnits().filter(function (q) { return q.id === el.dataset.id; })[0]); },
    unitDel: function (el) {
      var c = myUnits().filter(function (q) { return q.id === el.dataset.id; })[0]; if (!c) return;
      sheet('Delete ' + c.name + '?', '<p>It comes out of your units list. Nothing else changes.</p>', { ok: 'Delete', onOk: function () { S.myUnits = myUnits().filter(function (q) { return q !== c; }); if (S.ui.allUnit === 'c:' + c.id) S.ui.allUnit = 't'; save(); render(); toast('Deleted ' + c.name); } });
    },
    shareLift: function () { shareLift(); },
    useUnit: function (el) { S.ui.allUnit = el.dataset.v; save(); render(); },
    strUnit: function (el) { S.ui.strUnit = el.dataset.v; save(); render(); var b = document.querySelector('[data-act=strUnit][data-v="' + el.dataset.v + '"]'); if (b) b.focus({ preventScroll: true }); },
    gymStd: function (el) { S.gymStd = el.dataset.v; save(); render(); },
    gymBody: function (el) { S.gymBody = el.dataset.v === '1'; save(); render(); },
    msTab: function (el) { S.ui.msTab = el.dataset.v; save(); render(); var b = document.querySelector('[data-act=msTab][data-v="' + el.dataset.v + '"]'); if (b) b.focus({ preventScroll: true }); },
    openMs: function () { gymPush('milestones'); },
    sizeHow: function () {
      sheet('P4P and strength for your size', '<p><b>kg</b> is your estimated one-rep max: what your best set says you could lift once.</p>' +
        '<p><b>× body</b> (barbell lifts) divides it by your trend weight that day. Simple, but it flatters lighter lifters and slips as you gain.</p>' +
        '<p><b>P4P</b> view: your % change is how much stronger you’ve got since your first session for your size, with your weight change taken into account: your change × (starting weight ÷ current weight)<sup>0.67</sup>. Strength grows with roughly the two-thirds power of body mass, which is how sports scientists compare people of different sizes. While you gain weight, the solid line rises more slowly than the dashed one; the gap is size, not lost strength.</p>' +
        '<p><b>P4P</b> (pound-for-pound) is a score for comparing with someone else: roughly what an average-weight ' + (dotsSex() === 'f' ? 'woman (' + ADJ_REF.f : 'man (' + ADJ_REF.m) + ' kg) as strong as you would lift, × 10. A higher score means stronger for your size. Compare the same exercise, done the same way, with someone of the same sex, and treat a gap of 10–20 points as a draw. It isn’t a weight, and scores for different exercises can’t be compared.</p>');
    },
    openDots: function () { gymPush('dots'); },
    openP4p: function () { gymPush('p4p'); },
    p4pWin: function (el) { S.liftWin = el.dataset.v; save(); render(); var b = document.querySelector('[data-act=p4pWin][data-v="' + el.dataset.v + '"]'); if (b) b.focus({ preventScroll: true }); },
    p4pPick: function () {
      var st = gymStats(), data = p4pData(st), cur = p4pIds(st, data), planIds = p4pPlanIds(st, data), o = exOrder(st);
      var all = o.plan.concat(o.rest).filter(function (id) { return data[id]; }); Object.keys(data).forEach(function (id) { if (all.indexOf(id) < 0) all.push(id); });
      var big = ['squat', 'bench', 'deadlift'].map(function (k) { return dotsBigs(st)[k]; }).filter(function (id) { return id && data[id]; });
      var row = function (id) { var on = cur.indexOf(id) >= 0; return '<button type="button" class="pickrow p4pchk' + (on ? ' on' : '') + '" role="checkbox" aria-checked="' + on + '" data-id="' + esc(id) + '"><span class="box" aria-hidden="true">' + I.check + '</span><span class="grow">' + esc(st.EX[id].name) + '</span>' + (planIds.indexOf(id) >= 0 ? '<span class="pr-r">in your plan</span>' : '') + '</button>'; };
      sheet('Exercises in your total', '<div class="chips p4pq"><button type="button" class="p4pqb" data-q="plan">Your plan</button>' + (big.length === 3 ? '<button type="button" class="p4pqb" data-q="big">Big three</button>' : '') + '<button type="button" class="p4pqb" data-q="all">All</button><button type="button" class="p4pqb" data-q="none">Clear</button></div>' +
        '<div class="picklist">' + all.map(row).join('') + '</div><p class="hint p4pmin" hidden>Pick at least one.</p>', {
        ok: 'Done', check: function (bk) { var n = bk.querySelectorAll('.p4pchk.on').length; bk.querySelector('.p4pmin').hidden = n >= 1; return n >= 1; },
        onOk: function (bk) {
          var ids = [].map.call(bk.querySelectorAll('.p4pchk.on'), function (b) { return b.dataset.id; });
          var same = ids.length === planIds.length && ids.every(function (id) { return planIds.indexOf(id) >= 0; });
          S.p4pSel = same ? null : ids; save(); render();
        }
      });
      var bks = document.querySelectorAll('.sheet-back'), bk = bks[bks.length - 1];
      bk.addEventListener('click', function (e) {
        var c = e.target.closest('.p4pchk'), q = e.target.closest('[data-q]');
        var set = function (b, on) { b.classList.toggle('on', on); b.setAttribute('aria-checked', on); };
        if (c) set(c, !c.classList.contains('on'));
        if (q) { var w = q.dataset.q, pick = w === 'plan' ? planIds : w === 'big' ? big : w === 'all' ? all : []; bk.querySelectorAll('.p4pchk').forEach(function (b) { set(b, pick.indexOf(b.dataset.id) >= 0); }); }
      });
    },
    dotsUnit: function (el) { S.ui.dotsUnit = el.dataset.v; save(); render(); },
    dotsWin: function (el) { S.liftWin = el.dataset.v; save(); render(); var b = document.querySelector('[data-act=dotsWin][data-v="' + el.dataset.v + '"]'); if (b) b.focus({ preventScroll: true }); },
    dotsSex: function (el) { S.dotsSex = el.dataset.v; save(); render(); },
    volKind: function (el) { S.ui.volKind = el.dataset.v; S.ui.volSel = null; save(); render(); },
    volSel: function (el) { S.ui.volSel = el.dataset.v; save(); render(); },
    volPer: function (el) { S.ui.volPer = el.dataset.v === '1'; save(); render(); },
    exVolSel: function (el) { S.ui.exVolSel = el.dataset.v; save(); render(); },
    gymTab: function (el) { gymOpen = null; gymStack = []; S.ui.gymTab = el.dataset.v; save(); render(); window.scrollTo(0, 0); },
    histF: function (el) { S.ui.histF = el.dataset.v; save(); render(); },
    openEx: function (el) { gymPush('ex:' + el.dataset.id); },
    paceUnit: function (el) { S.paceUnit = el.dataset.v; save(); render(); },
    paceHow: function () { paceHow(); },
    iwOpen: function () { S.ui.iwOpen = !S.ui.iwOpen; save(); render(); },
    iwGauge: function () { var y = window.scrollY; S.ui.iwGauge = !S.ui.iwGauge; save(); render(); window.scrollTo(0, y); },
    iwLifts: function () { S.ui.liftSort = 'change'; save(); render(); var el = document.getElementById('liftlist'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
    liftSort: function (el) { S.ui.liftSort = el.dataset.v; save(); render(); var b = document.querySelector('[data-act=liftSort][data-v="' + el.dataset.v + '"]'); if (b) b.focus({ preventScroll: true }); },
    recAll: function () { S.ui.recAll = !S.ui.recAll; save(); render(); },
    exSetPick: function (el) {
      var id = el.dataset.id, st = gymStats(), n = exMaxSets(st, id), cur = exView(id).set, opts = ['best'].concat(Array.apply(null, { length: n }).map(function (_, k) { return String(k + 1); })).concat(['all']);
      sheet('Which set', '<div class="picklist">' + opts.map(function (v) { return '<button type="button" class="pickrow' + (v === cur ? ' on' : '') + '" data-pick="' + v + '"><span>' + exSetLabel(v) + '</span><span class="hint">' + (v === 'best' ? 'your best set each session' : v === 'all' ? 'every set as its own line' : '') + '</span></button>'; }).join('') + '</div>',
        { list: true, onPick: function (v) { S.exView = S.exView || {}; var o = S.exView[id] = S.exView[id] || {}; o.set = v; save(); render(); var b = document.querySelector('[data-act=exSetPick]'); if (b) b.focus({ preventScroll: true }); } });
    },
    exSessPick: function (el) {
      var id = el.dataset.id, st = gymStats(), ss = exSessions(st, id), cur = exView(id).sess;
      sheet('Which session', '<div class="picklist">' + ['all'].concat(ss).map(function (v) { return '<button type="button" class="pickrow' + (v === cur ? ' on' : '') + '" data-pick="' + esc(v) + '"><span>' + (v === 'all' ? 'All sessions' : 'Session ' + esc(v) + ' only') + '</span></button>'; }).join('') + '</div>',
        { list: true, onPick: function (v) { S.exView = S.exView || {}; var o = S.exView[id] = S.exView[id] || {}; o.sess = v; save(); render(); var b = document.querySelector('[data-act=exSessPick]'); if (b) b.focus({ preventScroll: true }); } });
    },
    pickEx: function () {
      var st = gymStats(), o = exOrder(st), cur = strengthEx(st);
      var ids = o.plan.concat(o.rest).filter(function (id) { return st.series[id]; });
      sheet('Exercise', '<div class="picklist">' + ids.map(function (id) {
        var p = st.series[id], best = p.reduce(function (a, q) { return q.v > a.v ? q : a; });
        return '<button type="button" class="pickrow' + (id === cur ? ' on' : '') + '" data-pick="' + esc(id) + '"><span>' + esc(st.EX[id].name) + '</span><span class="hint num">' + f1(best.v) + ' kg</span></button>';
      }).join('') + '</div>', { list: true, onPick: function (id) { S.ui.gymEx = id; save(); render(); var b = document.querySelector('[data-act=pickEx]'); if (b) b.focus({ preventScroll: true }); } });
    },
    gymFresh: function () { training().started = true; save(); render(); },
    openSess: function (el) { sessHL = null; gymPush(el.dataset.id); },
    openBest: function (el) {
      var d = el.dataset; sessHL = { id: d.id, kind: d.k, ei: +d.ei, si: +d.si, tag: d.tag };
      gymPush(d.id);
      var t = document.querySelector('.ex-card.hlex .set.hl') || document.querySelector('.ex-card.hlex');
      if (t) { var y = t.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.3; window.scrollTo(0, Math.max(0, y)); }
    },
    chipsMore: function (el) { var c = el.closest('.chips'); if (c) c.classList.add('open'); el.remove(); },
    openMsTab: function (el) { S.ui.msTab = el.dataset.v; save(); gymPush('milestones'); },
    openAch: function (el) { var n = el.dataset.v; if (gymStats().unlock[n]) { achView = { name: n, ex: el.dataset.ex || null }; render(); } else gymPush('ach:' + n); },
    achClose: function () { achView = null; render(); },
    achMore: function (el) { achView = null; gymPush('ach:' + el.dataset.v); },
    noop: function () {},
    shareAch: function (el) {
      achImage(el.dataset.v, el.dataset.ex).then(function (cv) {
        if (!cv) return;
        cv.toBlob(function (blob) {
          if (!blob) { toast('Couldn’t make the image', 'err'); return; }
          var file = new File([blob], 'terrapin-' + el.dataset.v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.png', { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file] }).catch(function () {});
          else { var url = URL.createObjectURL(blob), x = document.createElement('a'); x.href = url; x.download = file.name; document.body.appendChild(x); x.click(); x.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 4000); }
        }, 'image/png');
      });
    },
    closeSess: function () { sessHL = null; var id = gymOpen, back = gymStack.pop() || { open: null, y: 0 }; gymOpen = back.open; render(); window.scrollTo(0, back.y); var b = document.querySelector(id && id.indexOf('ex:') === 0 ? '[data-act=openEx][data-id="' + id.slice(3) + '"]' : id && id.indexOf('ach:') === 0 ? '[data-act=openAch][data-v="' + id.slice(4).replace(/"/g, '\\"') + '"]' : '[data-act=openSess][data-id="' + id + '"]'); if (b) b.focus({ preventScroll: true }); },
    section: function (el) { gymOpen = null; gymStack = []; S.ui.section = el.dataset.v; save(); render(); window.scrollTo(0, 0); var b = document.querySelector('.head-btns [data-act=section]'); if (b) b.focus({ preventScroll: true }); },
    pickBand: function (el) { var a = training().active; if (!a) return; a.draft = a.draft || draftFor(a, a.cur); a.draft.band = el.dataset.v || null; render(); },
    bandEdit: function (el) { bandSheet(el.dataset.v == null ? null : +el.dataset.v); },
    bandReset: function () { S.gymBands = null; save(); render(); toast('Bands reset to Jordan Power Bands'); },
    lvPick: function (el) { S.ui.lvPick = +el.dataset.v; save(); render(); },
    lvAuto: function (el) { S.ui.lvPick = el.dataset.v === '1' ? null : lvCur.i; save(); render(); },
    gym: function (el) { S.gym = el.dataset.v === '1'; if (!S.gym) S.ui.section = 'weight'; save(); render(); },
    tol: function (el) { S.profile.tol = +el.dataset.v; save(); render(); },
    start: function () {
      captureSetup();
      if (!validKg(form.kg)) { toast('Enter your weight today', 'err'); return; }
      if (form.target != null && !validKg(form.target)) { toast('That goal weight doesn’t look right', 'err'); return; }
      S.profile = { name: form.name, units: form.units, goal: form.goal, target: form.goal === 'track' ? null : form.target, pace: form.pace, tol: form.tol || 1, since: todayISO() };
      S.gym = !!form.gym; S.ui.section = 'weight';
      upsert(todayISO(), form.kg); form = null; save(); go('home');
    },
    saveToday: function () {
      var kg = readW('tw');
      if (!validKg(kg)) { toast('Enter your weight', 'err'); return; }
      upsert(todayISO(), kg); save(); go('home');
    },
    skip: function () { S.skipped = todayISO(); save(); go('home'); },
    cancelPrompt: function () { go('home'); },
    editToday: function () { promptMode = 'edit'; go('prompt'); },
    settings: function () { go('settings'); },
    home: function () { go('home'); },
    range: function (el) { S.ui.range = el.dataset.v; save(); chartAnim = 'draw'; render(); },
    tab: function (el) { S.ui.tab = el.dataset.v; save(); chartAnim = 'fade'; render(); },
    chev: function (el) { var i = (tabIndex() + (+el.dataset.d) + TABS.length) % TABS.length; S.ui.tab = TABS[i][0]; save(); chartAnim = 'fade'; render(); var b = document.querySelector('.chev[data-d="' + el.dataset.d + '"]'); if (b) b.focus({ preventScroll: true }); },
    info: function () { sheet('What’s your trend?', '<p>Your estimated true weight: a smoothed average of your weigh-ins that gives recent days more say.</p><p>Daily weight bounces around with water, salt and food, so a single day tells you little. The trend moves slowly and shows where you’re really heading.</p>'); },
    units: function (el) { S.profile.units = el.dataset.v; save(); render(); },
    goal: function (el) {
      var was = S.profile.goal; S.profile.goal = el.dataset.v; if (was !== el.dataset.v) S.profile.since = todayISO();
      if (was !== el.dataset.v) S.profile.target = null; // a goal weight means something different in each mode, so switching clears it
      if (el.dataset.v === 'lose' || el.dataset.v === 'gain') S.profile.pace = clampPace(el.dataset.v, S.profile.pace);
      save(); render();
    },
    saveGoal: function () {
      var kg = readW('s-goal');
      if (kg != null && !validKg(kg)) { toast('That goal weight doesn’t look right', 'err'); return; }
      if (kg !== S.profile.target) S.profile.since = todayISO(); S.profile.target = kg; save(); render();
      toast(S.profile.goal === 'maintain' ? (kg == null ? 'Range cleared' : 'Range saved') : (kg == null ? 'Goal weight cleared' : 'Goal saved'), 'ok');
    },
    foodFun: function (el) { S.foodFun = el.dataset.v === '1'; save(); render(); },
    drinkFun: function (el) { S.drinkFun = el.dataset.v === '1'; save(); render(); },
    fast: function (el) { S.fast = el.dataset.v === '1'; save(); render(); },
    tone: function (el) { S.tone = el.dataset.v; save(); render(); },
    theme: function (el) { S.theme = el.dataset.v; save(); applyTheme(); render(); },
    addPast: function () {
      var d = document.getElementById('s-date').value, kg = readW('s-past');
      if (!d || d > todayISO()) { toast('Pick a date', 'err'); return; }
      if (!validKg(kg)) { toast('Enter a weight', 'err'); return; }
      upsert(d, kg); save(); render(); toast('Saved ' + fmtW(kg) + ' for ' + fmtDay(d), 'ok');
    },
    delW: function (el) {
      var gone = S.weights.filter(function (w) { return w.d === el.dataset.d; })[0]; if (!gone) return;
      S.weights = S.weights.filter(function (w) { return w !== gone; }); save(); render();
      toastUndo('Deleted ' + fmtW(gone.kg) + ' · ' + fmtShort(gone.d), function () { if (!S.weights.some(function (w) { return w.d === gone.d; })) { S.weights.push(gone); S.weights.sort(function (x, y) { return x.d < y.d ? -1 : 1; }); save(); render(); } });
    },
    showAll: function () { S.ui.showAll = true; render(); },
    export: function () { backupAll(); },
    backupAll: function (el) { var id = el && el.dataset.id; backupAll(id ? function () { S.ui.bkJust = id; } : null); },
    backupSess: function (el) {
      var w = training().workouts.filter(function (x) { return x.id === el.dataset.id; })[0]; if (!w) return;
      saveFile('terrapin-session-' + w.date + '-' + String(w.label).replace(/[^\w-]+/g, '') + '.json', sessionFile(w), function () { toast('Session saved', 'ok'); });
    },
    share: function () { shareImage(); },
    reset: function () {
      var b = backupState(), safe = !b.never && !b.sess && !b.wi, n = [];
      if (S.weights.length) n.push(plural(S.weights.length, 'weigh-in')); if (hasWorkouts()) n.push(plural(training().workouts.length, 'workout'));
      var wipe = function () { snapshot(WIPE_LABEL); try { localStorage.removeItem(KEY); } catch (e) {} S = defaults(); form = null; gymOpen = null; applyTheme(); go(chooseScreen()); toast('Everything deleted'); };
      sheet('Delete everything?', '<p class="rs-line">This removes everything from this phone: ' + listAnd(n.concat(['your plans', 'your settings'])) + '.</p>' +
        '<p class="rs-line">' + (safe ? 'Your last backup has all of it (' + esc(lastBackupLine(b).replace(/^Last backup /, '').split(' · ')[0]) + ').' : b.never ? '<b>You haven’t backed up yet.</b>' : '<b>' + esc(unsavedLine(b)) + '</b>') + '</p>' +
        '<p class="hint rs-undo">You can put it all back from the start screen for a week.</p>',
        safe ? { ok: 'Delete everything', danger: true, onOk: wipe } : { ok: 'Back up first', onOk: function () { backupAll(function () { setTimeout(A.reset, 300); }); }, alt: 'Delete everything', onAlt: wipe });
    }
  };
  app.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var fn = A[el.dataset.act]; if (fn) { e.preventDefault(); fn(el); }
  });
  app.addEventListener('input', function (e) {
    var el = e.target;
    if (el.dataset && el.dataset.draft && S.training && S.training.active) {
      var a = S.training.active, d = a.draft = a.draft || {}, k = el.dataset.draft;
      d[k] = k === 'note' ? el.value : (parseFloat(String(el.value).replace(',', '.')) || 0); if (k !== 'note') draftChanged(a); save(); return;
    }
    // Setup: typing your weight or goal updates the pace readout and recommended zone
    if (screen === 'setup' && /^(cw|gw)(-st|-lb)?$/.test(el.id || '') && paceCtx['su-pace'] && document.getElementById('su-pace-wrap')) {
      var c0 = paceCtx['su-pace']; c0.kg = readW('cw', form.units); c0.target = readW('gw', form.units);
      var ps = document.getElementById('su-pace'); if (ps) c0.pace = +ps.value;
      document.getElementById('su-pace-wrap').outerHTML = paceControl('su-pace', c0);
      return;
    }
    var id = el.dataset && el.dataset.pace; if (!id || !paceCtx[id]) return;
    var ctx = paceCtx[id]; ctx.pace = +el.value;
    if (id === 'su-pace') { ctx.kg = readW('cw', form.units) || ctx.kg; ctx.target = readW('gw', form.units); form.pace = ctx.pace; }
    else { if (S.profile.pace !== ctx.pace) S.profile.since = todayISO(); S.profile.pace = ctx.pace; save(); }
    var r = document.getElementById(id + '-read'); if (r) r.innerHTML = paceReadout(ctx);
    var nt = document.getElementById(id + '-note'); if (nt) nt.textContent = paceNote(ctx);
  });
  app.addEventListener('change', function (e) {
    var el = e.target, k = el.dataset.change; if (!k) return;
    if (k === 'name') { S.profile.name = el.value.trim().slice(0, 30); save(); toast('Saved', 'ok'); }
    else if (k === 'planName') { var pl = planById(S.ui.planEd); if (pl) { pl.name = el.value.trim().slice(0, 40) || 'My plan'; save(); } }
    else if (k === 'planSessTitle') { var pl2 = planById(S.ui.planEd), pw = pl2 && pl2.workouts[+el.dataset.i]; if (pw) { pw.title = el.value.trim().slice(0, 40); save(); } }
    else if (k === 'unitPick') {
      // switching units keeps what you've typed: it's read in the old units, stored in kg, and redrawn in the new ones
      if (el.dataset.scope === 'setup') { captureSetup(); form.units = el.value; }
      else { S.profile.units = el.value; save(); }
      render();
    }
    else if (k === 'sessNote') { var sw = training().workouts.filter(function (x) { return x.id === el.dataset.id; })[0]; if (sw) { if (el.value.trim()) sw.note = el.value.trim(); else delete sw.note; save(); } }
    else if (k === 'gymImport' && el.files[0]) { readGymFile(el.files[0]); el.value = ''; }
    else if (k === 'import' && el.files[0]) {
      var fname = el.files[0].name, ffile = el.files[0], fr = new FileReader();
      fr.onload = function () {
        try {
          var s = JSON.parse(fr.result);
          if (s && !(Array.isArray(s.weights) && s.profile) && parseGymFile(s)) { var gi = planImport(parseGymFile(s)); if (!gi.add.length && !gi.upgrade.length) toast(gi.dup ? 'Nothing new: that session is already here' : 'Couldn’t read the workouts in that file', gi.dup ? '' : 'err'); else importSheet(gi, fname); return; }
          if (!s || !Array.isArray(s.weights) || !s.profile) throw new Error('bad');
          if (S.profile && (S.weights.length || hasWorkouts())) { restoreSheet(s, fname, fileBackup(s, ffile)); return; } // this phone has data: merge, show what first
          if (S.profile) snapshot(backupLabel(fname, s));
          localStorage.setItem(KEY, JSON.stringify(s)); S = load(); form = null;
          var rec0 = fileBackup(s, ffile); if (rec0) { S.backup = rec0; save(); }
          gymOpen = null; applyTheme(); go(chooseScreen()); toast('Backup restored', 'ok');
        } catch (err) { toast('That file isn’t a Terrapin backup', 'err'); }
      };
      fr.readAsText(el.files[0]);
    }
  });
  app.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var id = e.target.id || '';
    if (screen === 'prompt' && id.indexOf('tw') === 0) { e.preventDefault(); A.saveToday(); }
  });

  // ======================================================================
  // Share image (drawn on a canvas, shared via the phone's share sheet)
  // ======================================================================
  function shareImage() {
    var m = model(); if (!m || m.sr.length < 2) { toast('Add a few weigh-ins first'); return; }
    // make sure both fonts are ready before drawing them onto the canvas
    var ready = [ICON_IMG.decode ? ICON_IMG.decode().catch(function () {}) : null];
    if (document.fonts && document.fonts.load) ready.push(document.fonts.load("700 104px 'Hubot Sans'"), document.fonts.load("500 34px 'Mona Sans'"), document.fonts.load("600 30px 'Mona Sans'"), document.fonts.load("700 30px 'Mona Sans'"));
    Promise.all(ready).then(function () { drawShare(m); }, function () { drawShare(m); });
  }
  // The share image is read by people who don't know the app, so it carries its own context:
  // whose trend and over what dates, the change as the headline, and a chart with its start, today, dates and goal labelled.
  function drawShare(m) {
    var cv = shareCanvasD(m);
    cv.toBlob(function (blob) {
      if (!blob) { toast('Couldn’t make the image', 'err'); return; }
      var file = new File([blob], 'terrapin-trend.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file] }).catch(function () {});
      } else {
        var url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      }
    }, 'image/png');
  }
  // The app icon, loaded once so the share image can use it as its logo
  var ICON_IMG = new Image(); ICON_IMG.src = 'icon-512.png';
  // The share image: icon, wordmark and address; three stats (what's happened, where you are, when you'll get there);
  // and a chart that always shows the goal, with the road ahead at your target pace and your current pace
  function shareCanvasD(m, col3pick) {
    var cs = getComputedStyle(document.documentElement);
    function v(n) { return cs.getPropertyValue(n).trim(); }
    var W = 1080, H = 1350, P = 90, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var x = cv.getContext('2d'), F = "'Mona Sans', system-ui, sans-serif", FD = "'Hubot Sans', 'Mona Sans', system-ui, sans-serif";
    x.fillStyle = v('--bg'); x.fillRect(0, 0, W, H); x.textBaseline = 'alphabetic'; x.lineJoin = 'round'; x.lineCap = 'round';
    // ---- header: the app icon, the wordmark, and where to find it ----
    var IS = 104, iy = 84;
    x.save(); roundRect(x, P, iy, IS, IS, IS * 0.2237); x.clip();
    if (ICON_IMG.complete && ICON_IMG.naturalWidth) x.drawImage(ICON_IMG, P, iy, IS, IS); else { x.fillStyle = '#6F4ECF'; x.fillRect(P, iy, IS, IS); }
    x.restore();
    var addr = window.__addr || (location.host + location.pathname).replace(/index\.html$/, '').replace(/\/$/, '');
    x.fillStyle = v('--text'); x.font = '700 54px ' + FD; x.fillText('Terrapin', P + IS + 28, iy + 50);
    x.fillStyle = v('--muted'); x.font = '500 28px ' + F; x.fillText(addr, P + IS + 28, iy + 92);

    // ---- the story: the whole journey so far (up to six months) ----
    var p = S.profile, dir = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0, sr = m.sr;
    var x0 = Math.max(m.first, m.today - 182), pts = sr.filter(function (q) { return q.n >= x0; });
    var start = pts[0], now = m.now, ch = now - start.t, days = m.today - start.n, weeks = Math.max(1, Math.round(days / 7));
    var who = p.name ? p.name + '’s' : 'My', goal = dir && p.target != null ? p.target : null, band = mBand(p);
    var plain = function (kg) { return fmtW(kg).replace('.0 ', ' ').replace(/\.0$/, ''); };
    x.fillStyle = v('--muted'); x.font = '500 34px ' + F; x.fillText(who + ' weight trend · ' + fmtDay(start.d) + ' – ' + fmtDate(todayISO()), P, 296);

    // ---- three stats: what's happened, where you are, when you'll get there ----
    var sign = Math.abs(ch) < 0.05 ? '' : ch > 0 ? '+' : '−';
    var cols = [[sign + fmtDelta(ch).replace(/ (kg|lb)$/, ''), (units() === 'kg' ? 'kg' : 'lb') + ' in ' + (days < 14 ? days + ' days' : weeks + ' weeks')]];
    var r = m.ratePerDay, weighIns = pts.length;
    if (goal != null) {
      var done = Math.max(0, Math.min(1, (now - start.t) / (goal - start.t)));
      cols.push([Math.round(done * 100) + '%', 'towards ' + plain(goal) + ' goal']);
    } else if (band) {
      var off = now > band[1] ? now - band[1] : now < band[0] ? now - band[0] : 0;
      cols.push([off ? fmtDelta(off).replace(/ (kg|lb)$/, '') : 'Inside', off ? (units() === 'kg' ? 'kg ' : 'lb ') + (off > 0 ? 'above' : 'below') + ' range' : 'your ' + plain(p.target) + ' ' + tolTxt(p.tol || 1) + ' range']);
    } else cols.push([r == null ? '–' : (r >= 0 ? '+' : '−') + fmtDelta(r * 7).replace(/ (kg|lb)$/, ''), (units() === 'kg' ? 'kg' : 'lb') + ' a week, lately']);
    var c3 = col3pick || 'date';
    var eta = m.today - m.first >= 14 ? goalETA(m, goal) : null;
    if (c3 === 'date' && goal != null && eta && eta.mid <= 730) {
      var gd = isoOf(m.today + Math.ceil(eta.mid)), dd = new Date(gd + 'T12:00:00Z');
      cols.push([dd.getUTCDate() + ' ' + MONTHS[dd.getUTCMonth()], 'estimated goal date' + (eta.mid > 300 ? ' (' + dd.getUTCFullYear() + ')' : '') +
        (eta.early != null ? ', likely ' + fmtRange(m.today + Math.round(eta.early), eta.late != null && eta.late <= 730 ? m.today + Math.round(eta.late) : null) : '')]);
    } else if (c3 === 'date' && goal != null && dir && m.today - m.first < 14 && (goal - start.t) * dir > 0) { // early days: when the target pace gets you there
      var pd = new Date(isoOf(start.n + Math.ceil((goal - start.t) * dir / (p.pace / 7))) + 'T12:00:00Z');
      cols.push([pd.getUTCDate() + ' ' + MONTHS[pd.getUTCMonth()], 'goal date at your target pace']);
    } else if (c3 === 'pace' || (goal != null && c3 === 'date')) cols.push([r == null ? '–' : (r >= 0 ? '+' : '−') + fmtDelta(r * 7).replace(/ (kg|lb)$/, ''), (units() === 'kg' ? 'kg' : 'lb') + ' a week, lately']);
    else cols.push([String(weighIns), 'weigh-ins logged']);
    if (goal == null && !band && c3 === 'date') cols[2] = [String(weighIns), 'weigh-ins logged'];
    // Columns sized to their content, so all three values can share the largest size that fits (104px when there's room)
    var sy = 440, size = 104, GAP = 72, avail = W - 2 * P - GAP * 2, minCol = 210, widths;
    function fitWidths(sz) { x.font = '700 ' + sz + 'px ' + FD; return cols.map(function (c) { return Math.max(minCol, x.measureText(c[0]).width + 8); }); }
    widths = fitWidths(size);
    while (widths.reduce(function (a, b) { return a + b; }, 0) > avail && size > 56) { size -= 2; widths = fitWidths(size); }
    var spare = (avail - widths.reduce(function (a, b) { return a + b; }, 0)) / 3; widths = widths.map(function (w) { return w + spare; });
    var cxs = [P, P + widths[0] + GAP, P + widths[0] + widths[1] + GAP * 2];
    cols.forEach(function (c, i) {
      var cx = cxs[i], maxw = widths[i];
      x.font = '700 ' + size + 'px ' + FD;
      x.fillStyle = v('--text'); x.fillText(c[0], cx - (i ? 0 : 4), sy);
      x.fillStyle = v('--muted'); x.font = '500 30px ' + F; linesDown(x, c[1], cx, sy + 50, maxw, 38, 'balance');
      if (i) { x.strokeStyle = v('--line'); x.lineWidth = 2; x.beginPath(); x.moveTo(cx - GAP / 2, sy - 90); x.lineTo(cx - GAP / 2, sy + 80); x.stroke(); }
    });

    // ---- the chart: always shows the goal (and your range), plus the target pace ----
    var CX = P, CW = W - 2 * P, chY = 600, chH = 500, FS = 30, PB = 56, ys = [];
    pts.forEach(function (q) { ys.push(dispNum(q.kg), dispNum(q.t)); });
    var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
    if (goal != null) { lo = Math.min(lo, dispNum(goal)); hi = Math.max(hi, dispNum(goal)); }
    if (band) { lo = Math.min(lo, dispNum(band[0])); hi = Math.max(hi, dispNum(band[1])); }
    // The road ahead: with a goal, the chart runs on to where it's reached, at your target pace (dashed) and at your current pace (dotted),
    // so its proportions show whether this is the start of a long journey or the last stretch of one.
    var xEnd = m.today, paceEnd = null, fcEnd = null;
    var PA = dir ? paceAnchor(m) : null; // the same target line as the app's chart
    if (goal != null && dir && (goal - PA.t) * dir > 0) paceEnd = PA.n + Math.ceil((goal - PA.t) * dir / (p.pace / 7));
    var settled = m.today - m.first >= 14; // a first-fortnight pace is mostly noise, so no forecast until then
    var etaS = settled ? goalETA(m, goal) : null;
    if (goal != null && etaS) fcEnd = m.today + Math.ceil(etaS.mid);
    // the target pace sets how far the road ahead runs; a slower forecast just runs off the edge
    if (goal != null) xEnd = Math.min(Math.max(m.today, paceEnd != null ? paceEnd : (fcEnd || m.today)), m.today + 730);
    var pace = null;
    if (dir) { var pe = paceEnd != null ? Math.min(paceEnd, xEnd) : xEnd, ps = Math.max(start.n, PA.n); pace = [[ps, paceAt(m, PA, ps)], [pe, paceAt(m, PA, pe)]]; } // where the target pace takes you
    else if (p.goal === 'maintain' && !band) pace = [[start.n, start.t], [m.today, start.t]];
    var fcSlope = fcEnd != null ? (goal - now) / (fcEnd - m.today) : 0; // from today's trend to the forecast arrival
    var fcLine = fcEnd != null ? [[m.today, now], [Math.min(fcEnd, xEnd), now + fcSlope * (Math.min(fcEnd, xEnd) - m.today)]] : null;
    var need = units() === 'kg' ? 1.5 : 3.3; if (hi - lo < need) { var mid = (hi + lo) / 2; lo = mid - need / 2; hi = mid + need / 2; }
    var gTop = goal != null && dispNum(goal) >= hi - 1e-9, gBot = goal != null && dispNum(goal) <= lo + 1e-9;
    var top = gTop ? FS + 22 : FS + 30, bot = gBot ? FS + 22 : 24, inner = chH - PB - top - bot, kk = (hi - lo) / inner; hi += top * kk; lo -= bot * kk;
    function X(n) { return CX + (n - x0) / Math.max(1, xEnd - x0) * CW; }
    function Y(val) { return chY + (hi - val) / (hi - lo) * (chH - PB); }
    if (band) { x.fillStyle = v('--band'); x.globalAlpha = 0.6; x.fillRect(CX, Y(dispNum(band[1])), CW, Y(dispNum(band[0])) - Y(dispNum(band[1]))); x.globalAlpha = 1; }
    x.strokeStyle = v('--line'); x.lineWidth = 2; x.beginPath(); x.moveTo(CX, chY + chH - PB); x.lineTo(CX + CW, chY + chH - PB); x.stroke();
    x.fillStyle = v('--muted'); x.font = '500 ' + FS + 'px ' + F; var lastR = -1e9;
    xTicks(x0, xEnd, 'all').forEach(function (tk) {
      var lx = X(tk.n), w = x.measureText(tk.label).width, l = Math.max(CX, Math.min(CX + CW - w, lx - w / 2));
      if (l < lastR + 24) return; lastR = l + w; x.fillText(tk.label, l, chY + chH - 14);
    });
    if (xEnd > m.today) { // where the past ends and the road ahead begins
      var tdx = X(m.today), tyA = chY, tyB = chY + chH - PB;
      if (goal != null) { var gyS = Y(dispNum(goal)); if (gyS < Y(dispNum(now))) tyA = gyS; else tyB = gyS; } // no further than the goal line
      x.strokeStyle = v('--border'); x.lineWidth = 2; x.beginPath(); x.moveTo(tdx, tyA); x.lineTo(tdx, tyB); x.stroke();
      // "Today" sits on the road-ahead side, where there's room: at the foot when gaining, at the top when losing
      x.fillStyle = v('--muted'); x.font = '600 ' + FS + 'px ' + F; x.fillText('Today', tdx + 10, dir < 0 ? chY + FS + 4 : chY + chH - PB - 12);
    }
    if (goal != null) { // the goal line, labelled inside at the left
      var gy = Y(dispNum(goal)); x.strokeStyle = v('--accent'); x.globalAlpha = 0.7; x.lineWidth = 3; x.setLineDash([14, 10]);
      x.beginPath(); x.moveTo(CX, gy); x.lineTo(CX + CW, gy); x.stroke(); x.setLineDash([]); x.globalAlpha = 1;
      x.fillStyle = v('--accent'); x.font = '600 ' + FS + 'px ' + F; x.fillText('Goal ' + plain(goal), CX, gTop || gy < chY + 80 ? gy + FS + 12 : gy - 14);
    }
    if (pace) { x.strokeStyle = v('--goal'); x.lineWidth = 3; x.setLineDash([10, 10]); x.beginPath(); x.moveTo(X(pace[0][0]), Y(dispNum(pace[0][1]))); x.lineTo(X(pace[1][0]), Y(dispNum(pace[1][1]))); x.stroke(); x.setLineDash([]); }
    var grad = x.createLinearGradient(0, chY, 0, chY + chH - PB); grad.addColorStop(0, v('--accent')); grad.addColorStop(1, v('--bg'));
    x.globalAlpha = 0.16; x.fillStyle = grad; x.beginPath(); pts.forEach(function (q, i) { i ? x.lineTo(X(q.n), Y(dispNum(q.t))) : x.moveTo(X(q.n), Y(dispNum(q.t))); });
    x.lineTo(X(pts[pts.length - 1].n), chY + chH - PB); x.lineTo(X(pts[0].n), chY + chH - PB); x.closePath(); x.fill(); x.globalAlpha = 1;
    x.fillStyle = v('--daily'); pts.forEach(function (q) { x.beginPath(); x.arc(X(q.n), Y(dispNum(q.kg)), 6.5, 0, Math.PI * 2); x.fill(); });
    x.strokeStyle = v('--accent'); x.lineWidth = 8; x.beginPath(); pts.forEach(function (q, i) { i ? x.lineTo(X(q.n), Y(dispNum(q.t))) : x.moveTo(X(q.n), Y(dispNum(q.t))); }); x.stroke();
    if (fcLine && etaS && etaS.early != null) { // the likely range as a soft cone, capped at the goal line
      var sFast = (goal - now) / etaS.early, sSlow = etaS.late != null ? (goal - now) / etaS.late : 0;
      var cp = function (sl) { if (sl !== 0) { var xc = m.today + (goal - now) / sl; if (xc < xEnd) return [[xc, goal], [xEnd, goal]]; } return [[xEnd, now + sl * (xEnd - m.today)]]; };
      var poly = [[m.today, now]].concat(cp(sFast), cp(sSlow).reverse());
      x.fillStyle = v('--accent'); x.globalAlpha = 0.16; x.beginPath(); poly.forEach(function (q, i) { i ? x.lineTo(X(q[0]), Y(dispNum(q[1]))) : x.moveTo(X(q[0]), Y(dispNum(q[1]))); }); x.closePath(); x.fill(); x.globalAlpha = 1;
    }
    if (fcLine) { // your current pace, carried on to the goal
      x.strokeStyle = v('--accent'); x.lineWidth = 5; x.setLineDash([2, 12]); x.beginPath(); x.moveTo(X(fcLine[0][0]), Y(dispNum(fcLine[0][1]))); x.lineTo(X(fcLine[1][0]), Y(dispNum(fcLine[1][1]))); x.stroke(); x.setLineDash([]);
      if (fcEnd <= xEnd) {
        var ax = X(fcEnd), ay = Y(dispNum(goal)); x.fillStyle = v('--bg'); x.beginPath(); x.arc(ax, ay, 13, 0, Math.PI * 2); x.fill(); x.fillStyle = v('--accent'); x.beginPath(); x.arc(ax, ay, 9, 0, Math.PI * 2); x.fill();
        var ad = new Date(isoOf(fcEnd) + 'T12:00:00Z'), atxt = '≈ ' + ad.getUTCDate() + ' ' + MONTHS[ad.getUTCMonth()];
        x.font = '600 ' + FS + 'px ' + F; x.fillStyle = v('--accent'); x.strokeStyle = v('--bg'); x.lineWidth = 10; var aw = x.measureText(atxt).width, alx = Math.min(ax - aw / 2, CX + CW - aw), aly = ay + (dir > 0 ? FS + 24 : -22);
        x.strokeText(atxt, alx, aly); x.fillText(atxt, alx, aly);
      }
    }
    var sx = X(start.n), syy = Y(dispNum(start.t)), ex = X(pts[pts.length - 1].n), ey = Y(dispNum(now));
    [[sx, syy], [ex, ey]].forEach(function (d, i) { x.fillStyle = v('--bg'); x.beginPath(); x.arc(d[0], d[1], 15, 0, Math.PI * 2); x.fill(); x.fillStyle = v('--accent'); x.beginPath(); x.arc(d[0], d[1], i ? 12 : 9, 0, Math.PI * 2); x.fill(); });
    if (goal != null && (goal - now) * dir > 0) { // the gap to the goal, measured: a fine bracket from today up (or down) to the goal line
      var gy2 = Y(dispNum(goal)), bx = xEnd > m.today ? ex + 22 : CX + CW - 2, y1 = ey + (gy2 < ey ? -22 : 22), y2 = gy2 + (gy2 < ey ? 8 : -8);
      x.strokeStyle = v('--accent'); x.globalAlpha = 0.5; x.lineWidth = 2.5; x.beginPath(); x.moveTo(bx, y1); x.lineTo(bx, y2); x.moveTo(bx - 10, y2); x.lineTo(bx + 0, y2); x.moveTo(bx - 10, y1); x.lineTo(bx, y1); x.stroke(); x.globalAlpha = 1;
      if (Math.abs(y2 - y1) > 90) { x.fillStyle = v('--accent'); x.font = '600 ' + FS + 'px ' + F; x.textAlign = 'right'; var tg = fmtDelta(goal - now) + ' to go', tgw = x.measureText(tg).width, tgx = bx - 20, tgy = (y1 + y2) / 2 + FS * 0.35;
        if (tgx - tgw < CX + 220) { x.textAlign = 'left'; tgx = bx + 20; } // no room on the left (a journey just begun): label on the right
        x.strokeStyle = v('--bg'); x.lineWidth = 10; x.strokeText(tg, tgx, tgy); x.fillText(tg, tgx, tgy); x.textAlign = 'left'; }
    }
    x.font = '700 ' + FS + 'px ' + F; x.fillStyle = v('--text'); x.strokeStyle = v('--bg'); x.lineWidth = 10;
    var halo = function (t, a, b) { x.strokeText(t, a, b); x.fillText(t, a, b); }, up = ch >= 0;
    if (ex - sx >= 220) { // room for both: start below (or above) its dot, today the other way
      halo(fmtW(start.t), sx, syy + (up ? FS + 26 : -24));
      x.textAlign = 'right'; halo(fmtW(now), ex, ey + (up ? -26 : FS + 26)); x.textAlign = 'left';
    } else halo(fmtW(now), ex + 22, ey + (up ? FS + 30 : -22)); // a journey just begun: only today, out on the road-ahead side
    // ---- key: everything on the chart, named ----
    var ky = chY + chH + 54, kx = P; x.font = '500 28px ' + F;
    var key = function (draw, txt) { draw(kx); x.fillStyle = v('--muted'); x.fillText(txt, kx + 46, ky); kx += 46 + x.measureText(txt).width + 34; };
    key(function (k) { x.fillStyle = v('--daily'); x.beginPath(); x.arc(k + 14, ky - 9, 7, 0, Math.PI * 2); x.fill(); }, 'Weigh-ins');
    key(function (k) { x.strokeStyle = v('--accent'); x.lineWidth = 6; x.beginPath(); x.moveTo(k, ky - 9); x.lineTo(k + 34, ky - 9); x.stroke(); }, 'Trend');
    if (pace) key(function (k) { x.strokeStyle = v('--goal'); x.lineWidth = 3; x.setLineDash([8, 7]); x.beginPath(); x.moveTo(k, ky - 9); x.lineTo(k + 34, ky - 9); x.stroke(); x.setLineDash([]); }, dir ? 'Target pace' : 'Steady');
    if (fcLine) key(function (k) { x.fillStyle = v('--accent'); x.globalAlpha = 0.16; x.fillRect(k, ky - 22, 34, 26); x.globalAlpha = 1; x.strokeStyle = v('--accent'); x.lineWidth = 5; x.setLineDash([2, 10]); x.beginPath(); x.moveTo(k + 2, ky - 9); x.lineTo(k + 34, ky - 9); x.stroke(); x.setLineDash([]); }, 'Forecast');
    if (goal != null) key(function (k) { x.strokeStyle = v('--accent'); x.globalAlpha = 0.7; x.lineWidth = 3; x.setLineDash([8, 7]); x.beginPath(); x.moveTo(k, ky - 9); x.lineTo(k + 34, ky - 9); x.stroke(); x.setLineDash([]); x.globalAlpha = 1; }, 'Goal');
    if (band) key(function (k) { x.fillStyle = v('--band'); x.fillRect(k, ky - 20, 34, 22); }, 'Range');
    var sc = shareComparison(m);
    if (sc) { x.fillStyle = v('--text'); x.font = '600 36px ' + F; wrapText(x, sc + '.', P, H - 86, W - 2 * P, 44); }
    return cv;
  }
  if (/sharetest/.test(location.search)) window.__share = function (style, c3) { return shareCanvasD(model(), c3).toDataURL('image/png'); }; // for checking the image in tests only
  // Line breaking for the share images, like a small version of TeX's: the fewest lines the text needs, then of all the ways to
  // break into that many, the one that scores best. Lines should be even (balance) or full with a decent last line (pretty);
  // never split a number from its word or a "·", "×", "=" from its neighbours; avoid ending a line on a little word;
  // prefer breaking after a full stop, comma or "·"; and never leave one word on its own at the end.
  var SMALL = /^(a|an|the|of|in|on|to|at|by|for|and|or|with|my|your|is|=|·|×|–)$/i;
  function fitLines(x, text, maxW, mode) {
    var w = text.split(' ').filter(Boolean), N = w.length; if (N < 2) return [text];
    var noBreak = function (i) { // no break between word i and i+1
      return /^[−+]?[\d.,]+%?$/.test(w[i]) && /^[A-Za-z%×À-ɏ]/.test(w[i + 1]) || /^(×|·|=|–)$/.test(w[i + 1]) || /^(×|=)$/.test(w[i]) || w[i] === '???';
    };
    var wid = {}, W = function (a, b) { var k = a + ',' + b; return k in wid ? wid[k] : (wid[k] = x.measureText(w.slice(a, b).join(' ')).width); };
    var lineCost = function (a, b, last, n) {
      var lw = W(a, b); if (lw > maxW && b - a > 1) return Infinity;
      var slack = (maxW - lw) / maxW, c = 0;
      if (last) {
        if (b - a === 1) c += 50; // one word on its own
        if (lw < maxW * 0.33) c += 8 * (0.33 - lw / maxW) * 10;
        if (mode === 'balance') c += slack * slack * 10;
      } else {
        c += slack * slack * 10;
        if (SMALL.test(w[b - 1])) c += 3;
        if (/[.!?]$/.test(w[b - 1])) c -= mode === 'balance' ? 1 : 3; else if (/[,;:]$/.test(w[b - 1]) || w[b - 1] === '·') c -= mode === 'balance' ? 0.5 : 1; // end of a sentence is the best place to break
        if (noBreak(b - 1)) c += 25; // glue is a strong preference: only broken when nothing else fits
      }
      return c;
    };
    var bestFor = function (n) { // the best way to set all N words in n lines
      var D = [], P = []; for (var k = 0; k <= n; k++) { D.push(new Array(N + 1).fill(Infinity)); P.push(new Array(N + 1).fill(-1)); } D[0][0] = 0;
      for (k = 1; k <= n; k++) for (var b = 1; b <= N; b++) for (var a = k - 1; a < b; a++) {
        if (D[k - 1][a] === Infinity) continue; var c = D[k - 1][a] + lineCost(a, b, k === n && b === N, n);
        if (c < D[k][b]) { D[k][b] = c; P[k][b] = a; }
      }
      if (D[n][N] === Infinity) return null;
      var lines = [], e = N; for (k = n; k > 0; k--) { var st = P[k][e]; lines.unshift(w.slice(st, e).join(' ')); e = st; }
      return { lines: lines, cost: D[n][N] };
    };
    if (W(0, N) <= maxW) return [text];
    var n = 1, lw = 0; w.forEach(function (_, i) { var ww = W(i, i + 1), sp = lw ? x.measureText(' ').width : 0; if (lw && lw + sp + ww > maxW) { n++; lw = ww; } else lw += sp + ww; }); // greedy count
    for (var k = n; k <= N; k++) { var r = bestFor(k); if (r) return r.lines; } // glued words can need an extra line or two
    var out = [], cur = ''; w.forEach(function (q) { var t = cur ? cur + ' ' + q : q; if (cur && x.measureText(t).width > maxW) { out.push(cur); cur = q; } else cur = t; }); // too narrow for the rules: plain wrapping
    return out.concat(cur ? [cur] : []);
  }
  function linesDown(x, text, X0, Y0, maxW, lh, mode) { // wraps downwards from the first baseline
    fitLines(x, text, maxW, mode || 'pretty').forEach(function (l, i) { x.fillText(l, X0, Y0 + i * lh); });
  }
  function wrapText(x, text, X0, Y0, maxW, lh) { // up to two lines, ending on Y0
    var lines = fitLines(x, text, maxW, 'pretty').slice(0, 2);
    lines.forEach(function (l, i) { x.fillText(l, X0, Y0 + i * lh - (lines.length > 1 ? lh : 0)); });
  }
  function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }

  // ======================================================================
  // Boot
  // ======================================================================
  applyTheme();
  if (window.matchMedia) { var mq = window.matchMedia('(prefers-color-scheme: light)'); if (mq.addEventListener) mq.addEventListener('change', applyTheme); }
  go(chooseScreen());
  // A new day while the app is left open: show the prompt when it comes back into view
  var lastDay = todayISO();
  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    if (document.visibilityState !== 'visible') return;
    if (hiddenAt && Date.now() - hiddenAt > 30 * 60e3 && filtersOn()) { S.ui.bestEx = null; S.ui.bestWin = 'all'; save(); if (screen === 'home') render(); } // back after a while counts as a new visit
    var act = S.training && S.training.active;
    if (act) { keepAwake(true); tick(); if (act.flashOnReturn && screen === 'home' && S.ui.section === 'gym') { act.flashOnReturn = false; save(); flash(); } return; }
    if (todayISO() !== lastDay) { lastDay = todayISO(); if (screen !== 'setup' && screen !== 'settings') go(chooseScreen()); }
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
})();
