/* HRV Drop Checker — 100% client-side. No file content ever leaves the browser. */
(function () {
  "use strict";

  // ---------- date helpers (dates are 'YYYY-MM-DD' strings, treated as calendar days) ----------
  function toUTC(d) { return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)); }
  function fromUTC(t) { return new Date(t).toISOString().slice(0, 10); }
  function addDays(d, n) { return fromUTC(toUTC(d) + n * 864e5); }
  function diffDays(a, b) { return Math.round((toUTC(a) - toUTC(b)) / 864e5); }
  var WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function weekday(d) { return new Date(toUTC(d)).getUTCDay(); }
  function nice(d) { return MON[+d.slice(5, 7) - 1] + " " + (+d.slice(8, 10)); }
  function niceY(d) { return nice(d) + ", " + d.slice(0, 4); }
  function parseDay(v) {
    if (v == null) return null;
    var s = String(v).trim();
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // US m/d/yyyy
    if (m) return m[3] + "-" + ("0" + m[1]).slice(-2) + "-" + ("0" + m[2]).slice(-2);
    return null;
  }
  function clockMinutes(v) { // minutes after 18:00 local clock, from an ISO-ish timestamp
    var m = String(v || "").match(/[T ](\d{2}):(\d{2})/);
    if (!m) return null;
    var mins = +m[1] * 60 + +m[2];
    return (mins - 18 * 60 + 1440) % 1440;
  }

  // ---------- stats ----------
  function median(a) { if (!a.length) return NaN; var s = a.slice().sort(function (x, y) { return x - y; }); var h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; }
  function mean(a) { var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return a.length ? t / a.length : NaN; }
  function sd(a) { if (a.length < 2) return NaN; var m = mean(a), t = 0; for (var i = 0; i < a.length; i++) t += (a[i] - m) * (a[i] - m); return Math.sqrt(t / (a.length - 1)); }
  function robustSd(a) { var m = median(a); var r = 1.4826 * median(a.map(function (x) { return Math.abs(x - m); })); return r > 0 ? r : sd(a); }
  function pct(x) { return (Math.exp(x) - 1) * 100; }
  function fmtPct(p, digits) { var r = Math.abs(p).toFixed(digits == null ? 0 : digits); return (p > 0.05 ? "+" : p < -0.05 ? "−" : "") + r + "%"; }
  function num(v, comma) {
    if (v == null || v === "") return NaN;
    if (typeof v === "number") return v;
    var s = String(v).trim(); if (comma) s = s.replace(",", ".");
    var n = parseFloat(s); return isFinite(n) ? n : NaN;
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // ---------- dataset ----------
  function emptyData() {
    return { nights: {}, load: {}, loadLabel: null, tags: {}, devices: [], formats: [], notes: [] };
  }
  function night(D, day) { return D.nights[day] || (D.nights[day] = {}); }
  function addTag(D, name, nightDay) {
    name = cleanTag(name); if (!name || !nightDay) return;
    (D.tags[name] || (D.tags[name] = {}))[nightDay] = 1;
  }
  function cleanTag(t) {
    if (t == null) return "";
    var s = String(t).trim().toLowerCase();
    if (!s || s === "null" || s === "undefined" || s === "custom" || s === "tag_generic_custom") return "";
    s = s.replace(/^tag_(generic|sleep|activity|food|health|lifestyle)_/, "").replace(/^tag_/, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
    if (s.length > 40) s = s.slice(0, 40);
    return s;
  }

  // ---------- CSV ----------
  function parseCSV(text) {
    text = text.replace(/^﻿/, "");
    var first = text.slice(0, text.indexOf("\n") > 0 ? text.indexOf("\n") : text.length);
    var cnt = { ",": first.split(",").length, ";": first.split(";").length, "\t": first.split("\t").length };
    var dl = cnt[";"] > cnt[","] && cnt[";"] >= cnt["\t"] ? ";" : cnt["\t"] > cnt[","] ? "\t" : ",";
    var rows = [], row = [], f = "", q = false, i = 0, c, n = text.length;
    for (; i < n; i++) {
      c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === dl) { row.push(f); f = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += c;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    if (!rows.length) return { rows: [], comma: false };
    var head = rows[0].map(normKey), out = [];
    for (var r = 1; r < rows.length; r++) {
      if (rows[r].length < 2) continue;
      var o = {}; for (var k = 0; k < head.length; k++) o[head[k]] = rows[r][k];
      out.push(o);
    }
    return { rows: out, comma: dl === ";" };
  }
  function normKey(k) { return String(k).toLowerCase().replace(/[^a-z0-9]/g, ""); }
  function normRow(o) { var r = {}; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) r[normKey(k)] = o[k]; return r; }
  function pick(row, keys) { for (var i = 0; i < keys.length; i++) if (row[keys[i]] != null && row[keys[i]] !== "") return row[keys[i]]; return null; }
  function has(row, keys) { for (var i = 0; i < keys.length; i++) if (keys[i] in row) return true; return false; }

  var K = {
    day: ["day", "summarydate", "date", "calendardate", "startday", "cycledate"],
    hrv: ["averagehrv", "hrv", "rmssd", "hrvaverage", "averagehrvms", "nightlyhrv", "heartratevariabilityms", "hrvms"],
    rhr: ["lowestheartrate", "hrlowest", "restingheartrate", "restingheartratebpm", "lowestrestingheartrate", "lowestrestingheartratebpm"],
    temp: ["temperaturedeviation", "temperaturedelta", "temperaturedeviationc", "skintempcelsius"],
    bed: ["bedtimestart", "sleeponset"],
    load: ["activecalories", "calactive", "activeenergyburned", "daystrain", "activityburn"],
    tagName: ["tagtypecode", "customname", "tags", "tag", "text", "questiontext"],
    tagDay: ["startday", "day", "date", "timestamp", "starttime"]
  };

  // Route any table (array of normalized rows) by the columns it has.
  function ingestTable(D, rows, comma, label) {
    if (!rows.length) return false;
    var r0 = rows[0], used = false;
    // WHOOP physiological_cycles.csv
    if ("heartratevariabilityms" in r0 && ("cyclestarttime" in r0 || "wakeonset" in r0)) {
      rows.forEach(function (r) {
        var d = parseDay(r.wakeonset) || (parseDay(r.cyclestarttime) && addDays(parseDay(r.cyclestarttime), 1)); if (!d) return;
        var h = num(r.heartratevariabilityms, comma); if (!(h > 0)) return;
        var n = night(D, d); n.hrv = h;
        var rhr = num(r.restingheartratebpm, comma); if (rhr > 0) n.rhr = rhr;
        var t = num(r.skintempcelsius, comma); if (isFinite(t)) n.skin = t;
        n.bed = clockMinutes(r.sleeponset);
        var s = num(r.daystrain, comma); if (s >= 0 && isFinite(s)) { D.load[d] = s; D.loadLabel = "day strain"; }
        if (r.cyclestarttime) (D._whoopCycle || (D._whoopCycle = {}))[String(r.cyclestarttime).trim()] = d;
      });
      fixWhoopTemp(D);
      D.formats.push(label + " (WHOOP cycles)"); return true;
    }
    // WHOOP journal_entries.csv
    if ("questiontext" in r0 && ("answeredyes" in r0)) {
      rows.forEach(function (r) {
        if (!/^(true|yes|1)$/i.test(String(r.answeredyes).trim())) return;
        var d = D._whoopCycle && D._whoopCycle[String(r.cyclestarttime).trim()];
        if (!d) { var c = parseDay(r.cyclestarttime); d = c && addDays(c, 1); }
        addTag(D, String(r.questiontext).replace(/^(did you|have you|were you)\s+/i, "").replace(/\?$/, ""), d);
      });
      D.formats.push(label + " (WHOOP journal)"); return true;
    }
    var dayKey = null;
    for (var i = 0; i < K.day.length; i++) if (K.day[i] in r0) { dayKey = K.day[i]; break; }
    // Oura v1 JSON uses summary_date = the evening the sleep started; shift to wake day.
    var v1 = "summarydate" in r0 && "rmssd" in r0;
    // HRV / sleep table
    if (has(r0, K.hrv) && dayKey) {
      var perDay = {};
      rows.forEach(function (r) {
        var d = parseDay(r[dayKey]); if (!d) return; if (v1) d = addDays(d, 1);
        var h = num(pick(r, K.hrv), comma); if (!(h > 0)) return;
        var type = String(r.type || "").toLowerCase();
        var dur = num(pick(r, ["totalsleepduration", "duration", "timeinbed"]), comma) || 0;
        var rank = (type === "long_sleep" || type === "longsleep" ? 1e9 : 0) + dur;
        var cur = perDay[d];
        if (cur && cur.rank > rank) return;
        perDay[d] = { rank: rank, r: r, h: h };
      });
      Object.keys(perDay).forEach(function (d) {
        var p = perDay[d], r = p.r, n = night(D, d); n.hrv = p.h;
        var rhr = num(pick(r, K.rhr), comma); if (rhr > 0) n.rhr = rhr;
        var t = num(pick(r, ["temperaturedelta", "temperaturedeviation", "temperaturedeviationc"]), comma); if (isFinite(t)) n.temp = t;
        var b = pick(r, K.bed); if (b) n.bed = clockMinutes(b);
        var rs = num(pick(r, ["readinessscore"]), comma); if (rs > 0) n.ready = rs;
        var l = num(pick(r, ["activityburn", "activecalories"]), comma); if (l >= 0 && isFinite(l)) { D.load[addDays(d, -1)] = l; D.loadLabel = D.loadLabel || "active calories"; }
      });
      if (Object.keys(perDay).length) { D.formats.push(label + (v1 ? " (Oura v1 sleep)" : " (sleep / HRV)")); used = true; }
    }
    // Readiness table (temperature, score)
    if (!used && dayKey && "score" in r0 && has(r0, ["temperaturedeviation", "temperaturetrenddeviation"])) {
      rows.forEach(function (r) {
        var d = parseDay(r[dayKey]); if (!d) return;
        var n = night(D, d); var t = num(r.temperaturedeviation, comma); if (isFinite(t)) n.temp = t;
        var s = num(r.score, comma); if (s > 0) n.ready = s;
      });
      D.formats.push(label + " (readiness)"); return true;
    }
    // Activity table
    if (!used && dayKey && has(r0, ["activecalories", "calactive", "highactivitytime", "steps"]) && !has(r0, K.hrv)) {
      var lk = "activecalories" in r0 ? "activecalories" : "calactive" in r0 ? "calactive" : "highactivitytime" in r0 ? "highactivitytime" : "steps";
      rows.forEach(function (r) {
        var d = parseDay(r[dayKey]); if (!d) return; if (v1 || "summarydate" === dayKey) { /* v1 activity summary_date is the same calendar day */ }
        var l = num(r[lk], comma); if (isFinite(l)) D.load[d] = l;
      });
      D.loadLabel = { activecalories: "active calories", calactive: "active calories", highactivitytime: "high-activity time", steps: "steps" }[lk];
      D.formats.push(label + " (activity)"); return true;
    }
    // Workout table (only used when no daily activity)
    if (!used && has(r0, ["activity"]) && has(r0, ["calories", "intensity"]) && (dayKey || "startdatetime" in r0)) {
      var wl = {};
      rows.forEach(function (r) { var d = parseDay(r[dayKey] || r.startdatetime); if (!d) return; var c = num(r.calories, comma); wl[d] = (wl[d] || 0) + (isFinite(c) ? c : 200); });
      D._workoutLoad = wl;
      D.formats.push(label + " (workouts)"); return true;
    }
    // Tag table
    if (!used && has(r0, K.tagName) && has(r0, K.tagDay) && !has(r0, K.hrv)) {
      var count = 0;
      rows.forEach(function (r) {
        var d = parseDay(pick(r, K.tagDay)); if (!d) return;
        var end = parseDay(r.endday) || d; var span = Math.min(Math.max(diffDays(end, d), 0), 14);
        var names = [];
        var code = r.tagtypecode, custom = r.customname;
        if (custom && String(custom).trim()) names.push(custom);
        else if (code) names.push(code);
        if (r.tags) {
          var t = r.tags; try { if (/^\s*\[/.test(t)) t = JSON.parse(t); } catch (e) { }
          if (Array.isArray(t)) names = names.concat(t); else names = names.concat(String(t).split(/[,|]/));
        }
        if (!names.length && r.tag) names.push(r.tag);
        if (!names.length && r.text) names.push(r.text);
        names.forEach(function (nm) { for (var k = 0; k <= span; k++) addTag(D, nm, addDays(d, k + 1)); count++; });
      });
      if (count) { D.formats.push(label + " (tags)"); return true; }
    }
    return used;
  }
  function fixWhoopTemp(D) { // WHOOP gives absolute skin temp; convert to deviation from 30-night median
    var ds = Object.keys(D.nights).filter(function (d) { return D.nights[d].skin != null; }).sort();
    ds.forEach(function (d, i) { var prev = ds.slice(Math.max(0, i - 30), i).map(function (x) { return D.nights[x].skin; }); if (prev.length >= 7) D.nights[d].temp = D.nights[d].skin - median(prev); });
  }

  function ingestJSON(D, obj, label) {
    var found = false;
    function walk(o, key, depth) {
      if (depth > 4 || o == null) return;
      if (Array.isArray(o)) {
        if (o.length && typeof o[0] === "object" && !Array.isArray(o[0])) {
          var rows = o.map(normRow);
          if (ingestTable(D, rows, false, label + (key ? " › " + key : ""))) found = true;
        }
        return;
      }
      if (typeof o === "object") for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) walk(o[k], k, depth + 1);
    }
    walk(obj, "", 0);
    return found;
  }

  // ---------- Apple Health export.xml (streamed) ----------
  async function ingestAppleStream(D, stream, label, onProgress) {
    var reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    var buf = "", seen = 0, hrvBy = {}, rhrBy = {}, wl = {}, dev = {};
    function attrs(line) { var o = {}, m, re = /(\w+)="([^"]*)"/g; while ((m = re.exec(line))) o[m[1]] = m[2]; return o; }
    function line(l) {
      var p = l.indexOf("<Record type=\"HKQuantityTypeIdentifier");
      if (p >= 0) {
        if (l.indexOf("HeartRateVariabilitySDNN\"", p) > 0) {
          var a = attrs(l), d = parseDay(a.startDate), v = +a.value; if (!d || !(v > 0)) return;
          var hr = +(a.startDate.slice(11, 13));
          var b = hrvBy[d] || (hrvBy[d] = { night: [], all: [] });
          (hr < 10 ? b.night : b.all).push(v);
          var hw = (a.device || "").match(/hardware:([^,>&]+)/), sw = (a.device || "").match(/software:([^,>&]+)/);
          var key = (a.sourceName || "") + "|" + (hw ? hw[1].trim() : "") + "|" + (sw ? sw[1].trim() : "");
          if (!dev[d]) dev[d] = {}; dev[d][key] = (dev[d][key] || 0) + 1;
        } else if (l.indexOf("RestingHeartRate\"", p) > 0) {
          var a2 = attrs(l), d2 = parseDay(a2.startDate), v2 = +a2.value; if (d2 && v2 > 0) rhrBy[d2] = v2;
        }
        return;
      }
      if (l.indexOf("<Workout ") >= 0) {
        var w = attrs(l), dw = parseDay(w.startDate), mins = +w.duration;
        if (w.durationUnit === "s") mins /= 60; if (w.durationUnit === "hr" || w.durationUnit === "h") mins *= 60;
        if (dw && mins > 0) wl[dw] = (wl[dw] || 0) + mins;
      }
    }
    for (;;) {
      var r = await reader.read(); if (r.done) break;
      buf += r.value; seen += r.value.length;
      var cut = buf.lastIndexOf("\n"); if (cut < 0) continue;
      var chunk = buf.slice(0, cut); buf = buf.slice(cut + 1);
      if (chunk.indexOf("HeartRateVariabilitySDNN") >= 0 || chunk.indexOf("RestingHeartRate") >= 0 || chunk.indexOf("<Workout ") >= 0) chunk.split("\n").forEach(line);
      if (onProgress) onProgress(seen);
    }
    if (buf) line(buf);
    var days = Object.keys(hrvBy);
    days.forEach(function (d) { var b = hrvBy[d]; var v = b.night.length ? mean(b.night) : mean(b.all); var n = night(D, d); n.hrv = v; n.sdnn = true; if (rhrBy[d]) n.rhr = rhrBy[d]; });
    if (Object.keys(wl).length) { D.load = wl; D.loadLabel = "workout minutes"; }
    // device / OS changes
    var prev = null;
    days.sort().forEach(function (d) {
      var keys = Object.keys(dev[d] || {}); if (!keys.length) return;
      var top = keys.sort(function (a, b) { return dev[d][b] - dev[d][a]; })[0].split("|");
      var cur = { hw: top[1], sw: top[2], src: top[0] };
      if (prev) {
        if (cur.hw && prev.hw && cur.hw !== prev.hw) D.devices.push({ day: d, label: "New watch (" + prev.hw + " → " + cur.hw + ")", kind: "device" });
        else if (cur.sw && prev.sw && cur.sw.split(".")[0] !== prev.sw.split(".")[0]) D.devices.push({ day: d, label: "watchOS " + prev.sw + " → " + cur.sw, kind: "software" });
      }
      prev = cur;
    });
    if (days.length) { D.formats.push(label + " (Apple Health, HRV = SDNN)"); D.notes.push("Apple Watch reports HRV as SDNN, which runs higher than Oura's RMSSD. Compare it only with itself."); }
    return days.length > 0;
  }

  // ---------- ZIP (no library: native DecompressionStream) ----------
  async function readZip(file) {
    var tailLen = Math.min(file.size, 65557);
    var tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
    var e = -1; for (var i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("This doesn't look like a valid .zip file.");
    var cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true);
    if (cdOff === 0xffffffff) throw new Error("This zip is too large (ZIP64). Unzip it and drop export.xml or the CSV files instead.");
    var cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer()), p = 0, out = [], dec = new TextDecoder();
    while (p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50) {
      var method = cd.getUint16(p + 10, true), csize = cd.getUint32(p + 20, true), nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true), lo = cd.getUint32(p + 42, true);
      var name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
      out.push({ name: name, method: method, csize: csize, lo: lo });
      p += 46 + nl + xl + cl;
    }
    return out;
  }
  async function zipEntryStream(file, en) {
    var lh = new DataView(await file.slice(en.lo, en.lo + 30).arrayBuffer());
    var start = en.lo + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    var s = file.slice(start, start + en.csize).stream();
    if (en.method === 0) return s;
    if (en.method === 8) return s.pipeThrough(new DecompressionStream("deflate-raw"));
    throw new Error("Unsupported zip compression in " + en.name);
  }
  function wanted(name) {
    var b = name.split("/").pop().toLowerCase();
    if (/__macosx|electrocardiograms|workout-routes/i.test(name) || b.charAt(0) === ".") return false;
    if (/heart_?rate\.(csv|json)$|^(heartrate|sleeptime|session|dailycardiovascularage|ringconfiguration)/.test(b)) return false; // big or irrelevant
    return /\.(csv|json)$/.test(b) || b === "export.xml";
  }

  async function ingestFile(D, file, onProgress) {
    var name = file.name || "file", low = name.toLowerCase();
    if (low.endsWith(".zip")) {
      var entries = (await readZip(file)).filter(function (en) { return wanted(en.name); });
      // ingest WHOOP cycles before journal, sleep before tags (order matters only for WHOOP)
      entries.sort(function (a, b) { return /journal/.test(a.name) - /journal/.test(b.name); });
      for (var i = 0; i < entries.length; i++) {
        var en = entries[i], st = await zipEntryStream(file, en), lbl = en.name.split("/").pop();
        if (/export\.xml$/i.test(en.name)) await ingestAppleStream(D, st, lbl, onProgress);
        else await ingestText(D, await new Response(st).text(), lbl);
      }
      return;
    }
    if (low.endsWith(".xml")) { await ingestAppleStream(D, file.stream(), name, onProgress); return; }
    await ingestText(D, await file.text(), name);
  }
  async function ingestText(D, text, label) {
    var t = text.replace(/^﻿/, "").trim();
    if (t.charAt(0) === "{" || t.charAt(0) === "[") { try { ingestJSON(D, JSON.parse(t), label); return; } catch (e) { /* fall through to CSV */ } }
    if (t.indexOf("<HealthData") >= 0 || t.indexOf("HKQuantityTypeIdentifier") >= 0) { await ingestAppleStream(D, new Blob([t]).stream(), label); return; }
    var p = parseCSV(t); ingestTable(D, p.rows, p.comma, label);
  }

  function finalize(D) {
    if (D._workoutLoad && !Object.keys(D.load).length) { D.load = D._workoutLoad; D.loadLabel = "workout calories"; }
    delete D._workoutLoad; delete D._whoopCycle;
    return D;
  }

  // ---------- synthetic sample ----------
  function sampleData() {
    var seed = 7; function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
    function gauss() { return Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd()); }
    var D = emptyData(), today = fromUTC(Date.now()), start = addDays(today, -150), base = Math.log(46);
    for (var i = 0; i <= 150; i++) {
      var day = addDays(start, i), ev = addDays(day, -1), wd = weekday(ev), x = base;
      if (i > 110) x += Math.log(0.82);                         // new ring 40 days ago: baseline -18%
      var alc = (wd === 5 || wd === 6) ? rnd() < 0.45 : rnd() < 0.06;
      if (i === 150) alc = true;
      var meal = rnd() < 0.15, coffee = rnd() < 0.35, train = rnd() < 0.4;
      var load = train ? 550 + rnd() * 450 : 150 + rnd() * 200;
      if (alc) x += Math.log(0.8); if (i === 150) x += Math.log(0.85); if (meal) x += Math.log(0.95); if (load > 850) x += Math.log(0.94);
      if (wd === 0) x += Math.log(0.96);
      x += gauss() * 0.09;
      var n = night(D, day); n.hrv = Math.round(Math.exp(x)); n.rhr = Math.round(54 - (x - base) * 18 + gauss()); n.temp = +(alc ? 0.25 + rnd() * 0.3 : gauss() * 0.15).toFixed(2);
      n.bed = 60 * 4.5 + Math.round(gauss() * 35) + (alc ? 60 : 0);
      D.load[ev] = Math.round(load);
      if (alc) addTag(D, "tag_generic_alcohol", day); if (meal) addTag(D, "tag_generic_late_meal", day); if (coffee) addTag(D, "tag_generic_caffeine", day);
      if (i % 37 === 3) addTag(D, "tag_generic_sauna", day);
    }
    D.loadLabel = "active calories"; D.formats.push("Synthetic sample (not a real person)");
    return D;
  }

  // ---------- analysis ----------
  function analyze(D, selDay) {
    var days = Object.keys(D.nights).filter(function (d) { return D.nights[d].hrv > 0; }).sort();
    if (days.length < 21) return { error: "Found " + days.length + " nights with HRV. The checker needs at least 21 nights (ideally 60+). Try a longer date range in your export." };
    if (!selDay || days.indexOf(selDay) < 0) selDay = days[days.length - 1];
    var ln = {}; days.forEach(function (d) { ln[d] = Math.log(D.nights[d].hrv); });
    // each night vs its own rolling baseline (median of the previous ≤14 nights within 21 days)
    var dev = {};
    days.forEach(function (d, i) {
      var prev = []; for (var j = i - 1; j >= 0 && prev.length < 14; j--) { if (diffDays(d, days[j]) > 21) break; prev.push(ln[days[j]]); }
      if (prev.length >= 7) dev[d] = ln[d] - median(prev);
    });
    function window(end, n, incl) { return days.filter(function (d) { var k = diffDays(end, d); return incl ? k >= 0 && k < n : k > 0 && k <= n; }); }
    var w60 = window(selDay, 60), w30 = window(selDay, 30);
    var devs60 = w60.filter(function (d) { return dev[d] != null; }).map(function (d) { return dev[d]; });
    var noise = Math.max(robustSd(devs60.length >= 14 ? devs60 : Object.keys(dev).map(function (d) { return dev[d]; })), 0.04);
    var lns60 = w60.map(function (d) { return ln[d]; });
    var base60 = Math.exp(median(lns60)), base30 = Math.exp(median(w30.map(function (d) { return ln[d]; })));
    var hrv = D.nights[selDay].hrv, selDev = dev[selDay] != null ? dev[selDay] : ln[selDay] - Math.log(base30);
    var z = selDev / noise;
    var hist = days.filter(function (d) { var k = diffDays(selDay, d); return k > 0 && k <= 120 && dev[d] != null; });
    var lowerOrEq = hist.filter(function (d) { return dev[d] <= selDev; }).length;
    var freq = hist.length ? lowerOrEq / hist.length : NaN;
    var last7 = window(selDay, 7, true), avg7 = Math.exp(mean(last7.map(function (d) { return ln[d]; })));
    var swc = 0.5 * sd(lns60), mu60 = mean(lns60);
    var range = [Math.exp(mu60 - swc), Math.exp(mu60 + swc)];
    var res = {
      days: days, sel: selDay, hrv: hrv, base30: base30, base60: base60, selPct: pct(selDev), z: z, noisePct: pct(noise) , freq: freq,
      avg7: avg7, range: range, n7: last7.length, dev: dev, ln: ln, sdnn: !!D.nights[selDay].sdnn, suspects: [], thin: [], notes: D.notes.slice()
    };
    res.level = z > -1 ? "noise" : z > -2 ? "dip" : "unusual";
    if (selDev > 0) res.level = "up";
    // corroboration: resting HR
    var rhrPrev = w30.map(function (d) { return D.nights[d].rhr; }).filter(function (x) { return x > 0; });
    if (D.nights[selDay].rhr > 0 && rhrPrev.length >= 10) res.rhrDelta = D.nights[selDay].rhr - median(rhrPrev);

    var S = res.suspects, T = res.thin;
    function effectOf(nightSet) {
      var on = [], off = [];
      days.forEach(function (d) { if (dev[d] == null || d === selDay) return; (nightSet[d] ? on : off).push(dev[d]); });
      if (!on.length || off.length < 5) return { n: on.length };
      var eff = median(on) - median(off), below = on.filter(function (x) { return x < median(off); }).length;
      return { n: on.length, eff: pct(eff), share: below / on.length };
    }
    function verdict(e) {
      if (e.n < 5) return "thin";
      var a = Math.abs(e.eff), cons = e.eff < 0 ? e.share : 1 - e.share;
      if (a >= 5 && cons >= 0.65 && e.n >= 8) return "clear";
      if (a >= 3 && cons >= 0.55) return "possible";
      return "none";
    }

    // 1) tags
    Object.keys(D.tags).forEach(function (name) {
      var set = D.tags[name], e = effectOf(set), onSel = !!set[selDay], v = verdict(e);
      var cyc = /period|menstru|cycle|pms|ovulat|luteal/.test(name);
      if (cyc) return; // handled separately
      var title = name.charAt(0).toUpperCase() + name.slice(1);
      if (v === "thin") { T.push({ title: title, n: e.n, onSel: onSel }); return; }
      var score = (e.eff < 0 ? -e.eff : e.eff * 0.3) * (v === "clear" ? 1.5 : v === "possible" ? 1 : 0.3) + (onSel && e.eff < 0 && v !== "none" ? 12 : 0);
      var text;
      if (v === "none") text = "Your HRV the night after looks about the same as usual (" + fmtPct(e.eff) + ").";
      else text = "The night after this tag, your HRV runs <b>" + fmtPct(e.eff) + "</b> vs your other nights. " + Math.round((e.eff < 0 ? e.share : 1 - e.share) * 100) + "% of those nights went that way.";
      if (onSel) text += e.eff < 0 && v !== "none" ? " <b>You tagged it before this night.</b>" : " You tagged it before this night.";
      S.push({ kind: "tag", title: title, verdict: v, eff: e.eff, n: e.n, text: text, score: score, onSel: onSel });
    });

    // 2) weekday pattern
    var byWd = [[], [], [], [], [], [], []];
    days.forEach(function (d) { if (dev[d] != null && d !== selDay) byWd[weekday(addDays(d, -1))].push(dev[d]); });
    var allDev = [].concat.apply([], byWd), mAll = median(allDev);
    var wdEff = byWd.map(function (a) { return a.length >= 4 ? pct(median(a) - mAll) : null; });
    var worst = -1; wdEff.forEach(function (v, i) { if (v != null && (worst < 0 || v < wdEff[worst])) worst = i; });
    if (worst >= 0) {
      var selWd = weekday(addDays(selDay, -1)), we = wdEff[worst], n = byWd[worst].length;
      var v = we <= -5 && n >= 6 ? "clear" : we <= -3 ? "possible" : "none";
      var t = v === "none" ? "No weekday stands out. Your nights look similar across the week." :
        "<b>" + WD[worst] + " nights</b> run " + fmtPct(we) + " vs your typical night (" + n + " " + WD[worst] + "s)." + (selWd === worst ? " <b>This drop was a " + WD[worst] + " night.</b>" : "") + " That usually points to a routine, such as weekend drinks, late dinners or a hard training day, not to the ring.";
      S.push({ kind: "weekday", title: "Weekday pattern", verdict: v, eff: we, n: n, text: t, score: v === "none" ? 0.5 : -we * (v === "clear" ? 1.3 : 0.8) + (selWd === worst ? 8 : 0), onSel: selWd === worst, wd: wdEff });
    }

    // 3) device / firmware / step change
    var step = changepoint(days, ln, selDay);
    var devHit = D.devices.filter(function (x) { var k = diffDays(selDay, x.day); return k >= 0 && k <= 120; });
    if (devHit.length) {
      devHit.forEach(function (x) {
        var before = days.filter(function (d) { var k = diffDays(x.day, d); return k > 0 && k <= 21; }), after = days.filter(function (d) { var k = diffDays(d, x.day); return k >= 0 && k < 21 && diffDays(selDay, d) >= 0; });
        var ch = before.length >= 5 && after.length >= 3 ? pct(median(after.map(function (d) { return ln[d]; })) - median(before.map(function (d) { return ln[d]; }))) : null;
        var big = ch != null && Math.abs(ch) >= 8;
        S.push({ kind: "device", title: x.kind === "device" ? "New device" : "Software update", verdict: big ? "clear" : ch == null ? "thin2" : "none", eff: ch, n: after.length,
          text: esc(x.label) + " on <b>" + niceY(x.day) + "</b>. " + (ch == null ? "Too few nights since then to judge." : "Your median HRV after vs the 3 weeks before: <b>" + fmtPct(ch) + "</b>." + (big ? " A jump this sharp on the switch date points to the sensor, not you. Give the new baseline 2–3 weeks." : " No real shift. The switch doesn't explain the drop.")),
          score: big ? Math.abs(ch) * 1.6 + 6 : 1 });
      });
    } else if (step) {
      var recent = diffDays(selDay, step.day) <= 60;
      S.push({ kind: "step", title: "Baseline step change", verdict: step.eff < 0 ? (recent ? "clear" : "possible") : "none", eff: step.eff, n: step.n,
        text: "On <b>" + niceY(step.day) + "</b> your HRV shifted " + fmtPct(step.eff) + " <b>overnight and stayed there</b>, more like a step than a slide. Habits usually move HRV gradually. A sudden step often lines up with a new ring or size, wearing it on another finger, or a firmware update. If nothing in your life changed that week, check the device first.",
        score: step.eff < 0 ? Math.abs(step.eff) * (recent ? 1.5 : 0.6) + (recent ? 5 : 0) : 1 });
    } else {
      S.push({ kind: "step", title: "Device or firmware switch", verdict: "none", n: days.length, text: "No sudden step in your baseline over the last few months. The drop doesn't look like a sensor change.", score: 0.4 });
    }

    // 4) training load
    var loadDays = Object.keys(D.load);
    if (loadDays.length >= 21) {
      var pairs = [];
      days.forEach(function (d) { var l = D.load[addDays(d, -1)]; if (l != null && dev[d] != null && d !== selDay) pairs.push([l, dev[d]]); });
      if (pairs.length >= 20) {
        var ls = pairs.map(function (p) { return p[0]; }).sort(function (a, b) { return a - b; });
        var q75 = ls[Math.floor(ls.length * 0.75)], q50 = ls[Math.floor(ls.length * 0.5)];
        var hi = pairs.filter(function (p) { return p[0] >= q75; }).map(function (p) { return p[1]; }), lo = pairs.filter(function (p) { return p[0] < q50; }).map(function (p) { return p[1]; });
        var eff = pct(median(hi) - median(lo));
        var prevL = D.load[addDays(selDay, -1)], selHi = prevL != null && prevL >= q75;
        var acute = mean(window(selDay, 7).map(function (d) { return D.load[addDays(d, 0)]; }).filter(function (x) { return x != null; }));
        var chronic = mean(loadDays.filter(function (d) { var k = diffDays(selDay, d); return k > 0 && k <= 28; }).map(function (d) { return D.load[d]; }));
        var ratio = acute / chronic;
        var v2 = eff <= -5 && hi.length >= 8 ? "clear" : eff <= -3 ? "possible" : "none";
        var t2 = "After your hardest quarter of days (by " + D.loadLabel + "), HRV runs <b>" + fmtPct(eff) + "</b> vs easy days (" + hi.length + " hard days).";
        if (selHi) t2 += " <b>The day before this night was one of your hardest.</b>";
        if (isFinite(ratio) && ratio >= 1.3) t2 += " Your last 7 days were <b>" + Math.round((ratio - 1) * 100) + "% above</b> your 4-week average load.";
        S.push({ kind: "load", title: "Training load", verdict: v2, eff: eff, n: hi.length, text: t2, score: (v2 === "none" ? 0.5 : -eff * (v2 === "clear" ? 1.3 : 0.8)) + (selHi && eff < -2 ? 8 : 0) + (ratio >= 1.3 ? 5 : 0), onSel: selHi });
      }
    }

    // 5) late bedtime
    var beds = days.filter(function (d) { return D.nights[d].bed != null && dev[d] != null; });
    if (beds.length >= 21) {
      var mb = median(beds.map(function (d) { return D.nights[d].bed; })), late = {};
      beds.forEach(function (d) { if (D.nights[d].bed >= mb + 60) late[d] = 1; });
      var e3 = effectOf(late), v3 = verdict(e3), selLate = D.nights[selDay].bed != null && D.nights[selDay].bed >= mb + 60;
      if (v3 === "thin") { if (e3.n > 0) T.push({ title: "Late bedtime (1h+ later than usual)", n: e3.n, onSel: selLate }); }
      else S.push({ kind: "bed", title: "Late bedtime", verdict: v3, eff: e3.eff, n: e3.n,
        text: "On nights you went to bed 1 h+ later than your usual (" + clock(mb) + "), HRV runs <b>" + fmtPct(e3.eff) + "</b>." + (selLate ? " <b>This night was one of them (" + clock(D.nights[selDay].bed) + ").</b>" : ""),
        score: (e3.eff < 0 ? -e3.eff : 0.3) * (v3 === "clear" ? 1.4 : v3 === "possible" ? 1 : 0.3) + (selLate && e3.eff < 0 && v3 !== "none" ? 8 : 0), onSel: selLate });
    }

    // 6) temperature
    var tSel = D.nights[selDay].temp;
    var temps = days.filter(function (d) { return D.nights[d].temp != null && dev[d] != null; });
    if (temps.length >= 21) {
      var warm = {}; temps.forEach(function (d) { if (D.nights[d].temp >= 0.4) warm[d] = 1; });
      var e4 = effectOf(warm), selWarm = tSel != null && tSel >= 0.4;
      if (e4.n >= 5 || selWarm) {
        S.push({ kind: "temp", title: "Body temperature up", verdict: e4.n >= 5 ? verdict(e4) : "possible", eff: e4.eff, n: e4.n,
          text: (e4.n >= 5 ? "On nights your temperature was +0.4 °C or more above normal, HRV runs <b>" + fmtPct(e4.eff) + "</b> (" + e4.n + " nights). " : "") +
            (selWarm ? "<b>This night your temperature was +" + tSel.toFixed(1) + " °C.</b> That often comes with getting sick, alcohol, a hot room or the pre-period phase. Worth watching for a day or two." : "This night your temperature was normal" + (tSel != null ? " (" + (tSel >= 0 ? "+" : "") + tSel.toFixed(1) + " °C)" : "") + "."),
          score: (selWarm ? 14 : 0) + (e4.eff < 0 ? -e4.eff : 0) * 0.8, onSel: selWarm });
      }
    }

    // 7) cycle
    var cycTags = Object.keys(D.tags).filter(function (n) { return /period|menstru|cycle|pms/.test(n); });
    if (cycTags.length) {
      var marks = {}; cycTags.forEach(function (n) { Object.keys(D.tags[n]).forEach(function (d) { marks[d] = 1; }); });
      var md = Object.keys(marks).sort(), starts = [];
      md.forEach(function (d, i) { if (i === 0 || diffDays(d, md[i - 1]) > 7) starts.push(d); });
      var pre = {}; starts.forEach(function (s) { for (var k = 1; k <= 5; k++) pre[addDays(s, -k)] = 1; });
      var e5 = effectOf(pre);
      var lens = starts.slice(1).map(function (s, i) { return diffDays(s, starts[i]); }).filter(function (x) { return x >= 20 && x <= 40; });
      var nextStart = starts.length && lens.length ? addDays(starts[starts.length - 1], Math.round(median(lens))) : null;
      var selPre = nextStart && diffDays(nextStart, selDay) >= 0 && diffDays(nextStart, selDay) <= 6;
      var txt = starts.length >= 3 && e5.n >= 5 ? "In the 5 nights before a period you logged, HRV runs <b>" + fmtPct(e5.eff) + "</b> vs other nights (" + starts.length + " cycles). " : "You logged " + starts.length + " period start" + (starts.length === 1 ? "" : "s") + ". With 3+ cycles the checker can show your own pre-period pattern. ";
      txt += "A dip in the days before a period is a common, normal pattern for many people, not a sign something is wrong.";
      if (selPre) txt += " <b>This night falls in the 6 days before your expected next period.</b>";
      S.push({ kind: "cycle", title: "Cycle phase", verdict: starts.length >= 3 && e5.n >= 5 ? verdict(e5) : "possible", eff: e5.eff, n: starts.length, text: txt, score: (selPre ? 12 : 2) + (e5.eff < 0 ? -e5.eff : 0), onSel: selPre });
    }

    S.sort(function (a, b) { return b.score - a.score; });
    res.step = step;
    return res;
  }
  function clock(m) { var t = (m + 18 * 60) % 1440, h = Math.floor(t / 60), mm = Math.round(t % 60); var ap = h >= 12 ? "pm" : "am"; var h12 = h % 12 || 12; return h12 + ":" + ("0" + mm).slice(-2) + " " + ap; }

  var STEP_T = 4.5; // tuned on synthetic data: ~5% false alarms, catches most 15%+ steps
  // Largest lasting step in the last ~150 nights: median of up to 60 nights before vs after (robust t), then checked to be a step, not a slide.
  function changepoint(days, ln, selDay) {
    var idx = days.filter(function (d) { return diffDays(selDay, d) >= 0 && diffDays(selDay, d) <= 150; });
    var best = null;
    for (var i = 14; i <= idx.length - 10; i++) {
      var a = idx.slice(Math.max(0, i - 60), i).map(function (d) { return ln[d]; }), b = idx.slice(i, i + 60).map(function (d) { return ln[d]; });
      // robust: medians + MAD-based spread, so a few boozy nights don't fake (or hide) a step
      var diff = median(b) - median(a), s = Math.sqrt((Math.pow(robustSd(a), 2) + Math.pow(robustSd(b), 2)) / 2) || 0.1;
      var t = diff / (1.253 * s * Math.sqrt(1 / a.length + 1 / b.length));
      if (!best || Math.abs(t) > Math.abs(best.t)) best = { t: t, day: idx[i], diff: diff, n: b.length };
    }
    if (!best || Math.abs(best.t) < STEP_T || Math.abs(pct(best.diff)) < 8) return null;
    // a step, not a slide: the first week after already sit at the new level
    var i0 = idx.indexOf(best.day), first = idx.slice(i0, i0 + 7).map(function (d) { return ln[d]; }), prev = idx.slice(Math.max(0, i0 - 21), i0).map(function (d) { return ln[d]; });
    if (Math.sign(median(first) - median(prev)) !== Math.sign(best.diff) || Math.abs(median(first) - median(prev)) < Math.abs(best.diff) * 0.4) return null;
    return { day: best.day, eff: pct(best.diff), n: best.n };
  }

  // ---------- chart ----------
  function chart(svg, res) {
    var W = (svg.clientWidth || 720) < 520 ? 400 : 720, H = 240, PL = 34, PR = 12, PT = 14, PB = 26;
    var ds = res.days.filter(function (d) { var k = diffDays(res.sel, d); return k >= 0 && k < 90; });
    var vals = ds.map(function (d) { return Math.exp(res.ln[d]); });
    var lo = Math.min.apply(null, vals.concat([res.range[0]])) * 0.92, hi = Math.max.apply(null, vals.concat([res.range[1]])) * 1.05;
    var x0 = toUTC(ds[0]), x1 = toUTC(res.sel), span = Math.max(x1 - x0, 1);
    function X(d) { return PL + (toUTC(d) - x0) / span * (W - PL - PR); }
    function Y(v) { return PT + (1 - (v - lo) / (hi - lo)) * (H - PT - PB); }
    var h = "";
    // gridlines
    var stepV = (hi - lo) > 60 ? 20 : (hi - lo) > 25 ? 10 : 5;
    for (var g = Math.ceil(lo / stepV) * stepV; g < hi; g += stepV) h += '<line x1="' + PL + '" x2="' + (W - PR) + '" y1="' + Y(g).toFixed(1) + '" y2="' + Y(g).toFixed(1) + '" class="grid"/><text x="' + (PL - 6) + '" y="' + (Y(g) + 3.5).toFixed(1) + '" class="ax" text-anchor="end">' + g + "</text>";
    h += '<rect x="' + PL + '" y="' + Y(res.range[1]).toFixed(1) + '" width="' + (W - PL - PR) + '" height="' + (Y(res.range[0]) - Y(res.range[1])).toFixed(1) + '" class="band"/>';
    if (res.step && diffDays(res.sel, res.step.day) < 90) { var sx = X(res.step.day).toFixed(1); h += '<line x1="' + sx + '" x2="' + sx + '" y1="' + PT + '" y2="' + (H - PB) + '" class="stepl"/><text x="' + (+sx + 4) + '" y="' + (PT + 10) + '" class="ax">step</text>'; }
    // nightly dots + 7-night avg line
    ds.forEach(function (d, i) { h += '<circle cx="' + X(d).toFixed(1) + '" cy="' + Y(vals[i]).toFixed(1) + '" r="2.3" class="dot"><title>' + nice(d) + ": " + Math.round(vals[i]) + " ms</title></circle>"; });
    var path = "";
    ds.forEach(function (d) { var w = res.days.filter(function (x) { var k = diffDays(d, x); return k >= 0 && k < 7; }); if (w.length < 4) return; var m = Math.exp(mean(w.map(function (x) { return res.ln[x]; }))); path += (path ? "L" : "M") + X(d).toFixed(1) + " " + Y(m).toFixed(1); });
    h += '<path d="' + path + '" class="avg"/>';
    var sxp = X(res.sel), syp = Y(res.hrv);
    h += '<circle cx="' + sxp.toFixed(1) + '" cy="' + syp.toFixed(1) + '" r="6" class="sel"/>';
    h += '<text x="' + PL + '" y="' + (H - 7) + '" class="ax">' + nice(ds[0]) + '</text><text x="' + (W - PR) + '" y="' + (H - 7) + '" class="ax" text-anchor="end">' + nice(res.sel) + "</text>";
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.innerHTML = h;
  }

  // ---------- render ----------
  var VERD = { clear: ["Likely", "v-clear"], possible: ["Possible", "v-poss"], none: ["Unlikely", "v-none"], thin2: ["Too early", "v-none"] };
  function render(D, selDay) {
    var res = analyze(D, selDay), out = document.getElementById("results");
    out.hidden = false;
    if (res.error) { out.innerHTML = '<div class="card warn" role="alert"><b>Not enough nights yet.</b><p>' + esc(res.error) + "</p>" + formatsHtml(D) + "</div>"; out.scrollIntoView({ behavior: "smooth" }); return; }
    var unit = res.sdnn ? "ms (SDNN)" : "ms";
    var head;
    if (res.level === "up") head = "No drop: this night was <em>" + fmtPct(res.selPct) + "</em> above your recent nights.";
    else if (res.level === "noise") head = "This dip is <em>normal noise</em> for you.";
    else if (res.level === "dip") head = "A <em>noticeable</em> dip, but not a rare one.";
    else head = "This drop is <em>unusual</em> for you.";
    var freqTxt = isFinite(res.freq) && res.level !== "up" ? "Nights this low or lower happen on about <b>" + Math.max(1, Math.round(res.freq * 30)) + " of every 30</b> of your nights." : "";
    var sel = res.days.slice(-45).reverse().map(function (d) { return '<option value="' + d + '"' + (d === res.sel ? " selected" : "") + ">" + nice(d) + " · " + Math.round(D.nights[d].hrv) + " ms</option>"; }).join("");
    var trend = res.avg7 < res.range[0] ? "<b>below</b> your normal range, so this is more than one bad night." : res.avg7 > res.range[1] ? "<b>above</b> your normal range." : "<b>inside</b> your normal range, so the bigger picture is steady.";
    var rhr = res.rhrDelta != null ? (res.rhrDelta >= 3 ? " Your resting heart rate was also <b>+" + Math.round(res.rhrDelta) + " bpm</b> above usual. When both move together it's usually your body, not a sensor glitch." : res.rhrDelta <= -1 && res.level !== "noise" && res.level !== "up" ? " Your resting heart rate was normal or lower, which makes a measurement quirk a bit more likely." : "") : "";
    var h = '<div class="card verdict lvl-' + res.level + '"><div class="vtop"><label class="pickn">Night <select id="nightSel" aria-label="Choose which night to check">' + sel + "</select></label></div>" +
      "<h2>" + head + "</h2>" +
      '<div class="stats"><div><span class="k">This night</span><span class="v">' + Math.round(res.hrv) + " <small>" + unit + "</small></span></div>" +
      '<div><span class="k">vs your usual</span><span class="v">' + fmtPct(res.selPct) + "</span></div>" +
      '<div><span class="k">30-day baseline</span><span class="v">' + Math.round(res.base30) + " <small>ms</small></span></div>" +
      '<div><span class="k">60-day baseline</span><span class="v">' + Math.round(res.base60) + " <small>ms</small></span></div></div>" +
      "<p>Your normal night-to-night swing is about <b>±" + Math.round(res.noisePct) + "%</b>. " + freqTxt + " Your 7-night average (" + Math.round(res.avg7) + " ms) is " + trend + rhr + "</p>" +
      '<figure class="chartbox"><svg id="hrvChart" role="img" aria-label="HRV over the last 90 nights with your normal range"></svg><figcaption><span class="lg dot"></span>nightly HRV <span class="lg line"></span>7-night average <span class="lg band"></span>your normal range (60 days)</figcaption></figure></div>';
    h += '<h2 class="sec">Likely suspects, ranked from your data</h2><p class="muted">Each night is compared with your own previous two weeks, never with other people. "Likely" means a consistent effect across 8+ nights. One night proves nothing.</p><ol class="suspects">';
    res.suspects.forEach(function (s) {
      var v = VERD[s.verdict] || VERD.none;
      h += '<li class="card sus ' + (s.verdict === "clear" ? "hot" : "") + '"><div class="shead"><span class="stitle">' + esc(s.title) + '</span><span class="badge ' + v[1] + '">' + v[0] + "</span></div><p>" + s.text + '</p><div class="n">' + (s.kind === "tag" ? "n = " + s.n + " tagged nights" : s.kind === "cycle" ? "" : s.n ? "n = " + s.n : "") + "</div></li>";
    });
    h += "</ol>";
    if (res.thin.length) {
      h += '<div class="card thin"><b>Not enough data yet</b> <span class="muted">(fewer than 5 tagged nights, so no verdict)</span><ul>' +
        res.thin.sort(function (a, b) { return b.n - a.n; }).map(function (t) { return "<li>" + esc(t.title) + ' <span class="muted">n = ' + t.n + (t.onSel ? ", tagged before this night" : "") + "</span></li>"; }).join("") + "</ul></div>";
    }
    if (!Object.keys(D.tags).length) h += '<div class="card thin"><b>No tags found.</b> Tags are where the "why" lives: alcohol, late meal, caffeine, sickness. Add the tags file from your export, or start tagging in the Oura app and check again in a few weeks.</div>';
    res.notes.forEach(function (n) { h += '<p class="muted small">' + esc(n) + "</p>"; });
    h += '<div class="card cta-card"><h2>Get this every morning, automatically.</h2><p>Corio connects to your Oura Ring, Apple Watch or WHOOP and tells you <b>why</b> your HRV moved, with the exact nights as proof. No exports, no spreadsheets.</p>' +
      '<a class="cta" id="ctaApp" href="' + APP + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.4 12.6c0-2.5 2-3.7 2.1-3.7-1.2-1.7-3-1.9-3.6-1.9-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.9-1.7 0-3.2 1-4.1 2.5-1.8 3.1-.5 7.6 1.3 10.1.9 1.2 1.9 2.6 3.2 2.5 1.3-.1 1.8-.8 3.3-.8s2 .8 3.3.8c1.4 0 2.3-1.2 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9 0 0-2.8-1.1-2.9-4.1zM14 5.5c.7-.8 1.1-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z"/></svg>Get Corio on the App Store</a>' +
      '<div class="sub">iPhone · 7 days of premium free, no card</div></div>';
    h += formatsHtml(D);
    out.innerHTML = h;
    chart(document.getElementById("hrvChart"), res);
    document.getElementById("nightSel").addEventListener("change", function (e) { render(D, e.target.value); });
    document.getElementById("ctaApp").addEventListener("click", function () { window.corioPing && window.corioPing("landing_click", { target: "appstore", from: "results" }); });
    if (!selDay) out.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function formatsHtml(D) {
    var n = Object.keys(D.nights).filter(function (d) { return D.nights[d].hrv > 0; }).sort();
    return '<details class="read"><summary>What the checker read</summary><ul>' + D.formats.map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("") +
      "<li>" + n.length + " nights with HRV" + (n.length ? " (" + niceY(n[0]) + " to " + niceY(n[n.length - 1]) + ")" : "") + ", " + Object.keys(D.tags).length + " different tags" + (D.loadLabel ? ", activity as " + D.loadLabel : "") + "</li></ul></details>";
  }

  var APP = "https://apps.apple.com/app/id6766167022?ct=hrv_checker";

  // ---------- wiring ----------
  var status = document.getElementById("status");
  function say(t, err) { status.textContent = t; status.className = "status" + (err ? " err" : ""); }
  async function handleFiles(files) {
    files = Array.prototype.slice.call(files || []); if (!files.length) return;
    if (typeof DecompressionStream === "undefined" && files.some(function (f) { return /\.zip$/i.test(f.name); })) { say("Your browser can't open .zip files. Unzip the export and drop the files inside.", true); return; }
    say("Reading " + files.length + " file" + (files.length > 1 ? "s" : "") + " in your browser…");
    var D = emptyData();
    try {
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        await ingestFile(D, f, function (bytes) { say("Reading " + f.name + " in your browser… " + Math.round(bytes / 1048576) + " MB"); });
      }
      finalize(D);
      var nn = Object.keys(D.nights).filter(function (d) { return D.nights[d].hrv > 0; }).length;
      if (!nn) { say("No HRV found in " + files.map(function (f) { return f.name; }).join(", ") + ". Use the sleep file from your export (it has an average HRV column), the whole .zip, or Apple Health's export.xml.", true); return; }
      say("Read " + nn + " nights. Nothing was uploaded.");
      window.corioPing && window.corioPing("landing_click", { action: "analyze", input: "file", nights_bucket: nn < 60 ? "<60" : nn < 180 ? "60-179" : "180+" });
      render(D);
    } catch (e) { say("Couldn't read that file: " + (e && e.message ? e.message : e), true); }
  }
  var drop = document.getElementById("drop"), input = document.getElementById("file");
  input.addEventListener("change", function () { handleFiles(input.files); input.value = ""; });
  ["dragenter", "dragover"].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add("over"); }); });
  ["dragleave", "drop"].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove("over"); }); });
  drop.addEventListener("drop", function (e) { handleFiles(e.dataTransfer.files); });
  document.getElementById("sample").addEventListener("click", function () {
    say("Showing synthetic sample data, not a real person.");
    window.corioPing && window.corioPing("landing_click", { action: "analyze", input: "sample" });
    render(sampleData());
  });

  // test hook
  window.__hrvChecker = { setStepT: function (t) { STEP_T = t; }, parseCSV: parseCSV, analyze: analyze, sampleData: sampleData, emptyData: emptyData, ingestText: ingestText, finalize: finalize };
})();
