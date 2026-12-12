'use strict';
const SYNTH = require('./synth');
/**
 * Syncora cue sheet: parsing and resolving.
 *
 * Line format (| separated, everything after "file" is optional):
 *   start | end | type | file | volume | fade | speed | offset | from | anchor
 *   12.5  | 20   | sfx  | whoosh_01.wav;whoosh_02.wav | -8 | 0 | 1.0 | -4f
 *   NEED: sound of wind in empty village | search: wind, desolate, dry
 */

const TYPE_ALIASES = {
  music: 'music', bgm: 'music', song: 'music', track: 'music',
  sfx: 'sfx', fx: 'sfx', effect: 'sfx', foley: 'sfx',
  ambience: 'ambience', ambient: 'ambience', amb: 'ambience', atmos: 'ambience',
};
const DEFAULT_DB = { music: -18, sfx: -8, ambience: -24 };
const DEFAULT_FADE = { music: [1.5, 2], sfx: [0, 0], ambience: [2, 2] };

/** "12.5", "0:12", "1:02:03", "12s", "end", "start" -> seconds | 'END' | null (invalid) */
function parseTime(s) {
  if (s == null) return null;
  let t = String(s).trim().toLowerCase();
  if (!t) return null;
  if (t === 'end' || t === 'eof') return 'END';
  if (t === 'start') return 0;
  t = t.replace(/s$/, '');
  if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t);
  const m = t.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return (m[1] ? parseInt(m[1], 10) * 3600 : 0) + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
  return null;
}

function formatTime(sec) {
  if (!isFinite(sec)) return '0:00';
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(r).padStart(2, '0');
}

/** समय एक दशमलव तक: 4.25 -> "0:04.3" (cue का छोटा बदलाव भी दिखे) */
function formatTimeP(sec) {
  if (!isFinite(sec)) return '0:00.0';
  const t = Math.max(0, Math.round(sec * 10) / 10);
  const m = Math.floor(t / 60), r = t - m * 60;
  return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1);
}

function parseVolumeDb(s, type) {
  const t = String(s == null ? '' : s).trim().toLowerCase();
  if (!t || t === '-') return DEFAULT_DB[type];
  const m = t.match(/^([+-]?\d+(?:\.\d+)?)\s*(db)?$/);
  if (!m) return NaN;
  const v = parseFloat(m[1]);
  let db;
  if (m[2] || v <= 0 || v > 1) db = v;               // dB
  else db = 20 * Math.log10(v);                       // 0 < v <= 1 -> linear gain
  return Math.max(-60, Math.min(12, db));
}

function parseFade(s, type) {
  const t = String(s == null ? '' : s).trim().toLowerCase();
  if (!t || t === '-') return DEFAULT_FADE[type].slice();
  if (t === 'none' || t === '0') return [0, 0];
  const cleaned = t.replace(/in|out|s/g, '').replace(/\s+/g, '');
  const parts = cleaned.split(/[\/,]/).filter(Boolean).map(Number);
  if (!parts.length || parts.some((x) => !isFinite(x) || x < 0)) return null;
  return parts.length === 1 ? [parts[0], parts[0]] : [parts[0], parts[1]];
}


const FX_KEYS = { lowcut: [20, 2000], highcut: [1000, 16000], bass: [-12, 12], treble: [-12, 12], reverb: [0, 1], echo: [0, 1], pitch: [-12, 12], pan: [-1, 1], distance: [0, 1] };
const FX_FLAGS = ['reverse', 'comp'];
/** "lowcut=200 reverb=0.3 pitch=-2 reverse" -> {lowcut:200, reverb:0.3, pitch:-2, reverse:true} or {error} */
function parseFx(text) {
  const out = {};
  const t = String(text == null ? '' : text).trim();
  if (!t || t === '-') return out;
  for (const tok of t.split(/[\s,;]+/).filter(Boolean)) {
    const low = tok.toLowerCase();
    if (FX_FLAGS.includes(low)) { out[low] = true; continue; }
    const m = low.match(/^([a-z]+)\s*=\s*(-?\d+(?:\.\d+)?)$/);
    if (!m || !FX_KEYS[m[1]]) return { error: 'fx "' + tok + '" समझ नहीं आया (चलते हैं: ' + Object.keys(FX_KEYS).join(', ') + ', ' + FX_FLAGS.join(', ') + ')' };
    const [lo, hi] = FX_KEYS[m[1]];
    out[m[1]] = Math.min(hi, Math.max(lo, parseFloat(m[2])));
  }
  return out;
}

const LEVEL_REF_DB = -14; // ears.peakDb (30 ms RMS का सबसे तेज़ हिस्सा) इस स्तर पर लाया जाता है

function parseSpeed(s) {
  const t = String(s == null ? '' : s).trim().toLowerCase();
  if (!t || t === '-') return 1;
  const m = t.match(/^(\d+(?:\.\d+)?)\s*(%|x)?$/);
  if (!m) return NaN;
  let v = parseFloat(m[1]);
  if (m[2] === '%') v /= 100;
  return v >= 0.25 && v <= 4 ? v : NaN;
}

/** "+40ms", "-2f", "40" (ms) -> seconds */
function parseOffset(s, fps) {
  const t = String(s == null ? '' : s).trim().toLowerCase();
  if (!t || t === '-') return 0;
  const m = t.match(/^([+-]?\d+(?:\.\d+)?)\s*(ms|f|s)?$/);
  if (!m) return NaN;
  const v = parseFloat(m[1]);
  if (m[2] === 'f') return v / fps;
  if (m[2] === 's') return v;
  return v / 1000;
}

function parseNeed(rest) {
  const parts = rest.split('|').map((x) => x.trim());
  const need = { description: parts[0], search: [], hint: '' };
  for (const p of parts.slice(1)) {
    const m = p.match(/^search\s*[:：]\s*(.+)$/i);
    if (m) need.search = m[1].split(/[,;]/).map((x) => x.trim()).filter(Boolean);
    else if (p) need.hint = need.hint ? need.hint + ' | ' + p : p;
  }
  return need;
}

function parseCueSheet(text, opts) {
  const fps = (opts && opts.fps) || 30;
  const cues = [], needs = [], errors = [], notes = [], scores = [];
  const lines = String(text || '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const n = i + 1;
    let line = raw.trim();
    if (!line || line.startsWith('```')) return;
    if (line.startsWith('#') || line.startsWith('//')) { notes.push(line.replace(/^(#|\/\/)\s*/, '')); return; }
    if (/^[-|:\s]+$/.test(line)) return; // markdown table separator
    const needMatch = line.match(/^[-*]?\s*need\s*[:：]\s*(.+)$/i);
    if (needMatch) { needs.push(Object.assign({ line: n }, parseNeed(needMatch[1]))); return; }

    const scoreMatch = line.match(/^[-*]?\s*score\s*[:：]?\s+(.+)$/i);
    if (scoreMatch) {
      const sc = SYNTH.parseScoreLine(scoreMatch[1]);
      if (!sc || !sc.chords || !sc.chords.length) errors.push({ line: n, message: 'SCORE में chords= चाहिए, जैसे: SCORE calm | bpm=72 | chords=Am F C G', text: raw });
      else scores.push(Object.assign({ line: n }, sc));
      return;
    }

    line = line.replace(/^\|/, '').replace(/\|$/, '');
    const p = line.split('|').map((x) => x.trim());
    if (/^start$/i.test(p[0]) && /^type$/i.test(p[2] || '')) return; // header row
    if (p.length < 4) { errors.push({ line: n, message: 'कम से कम 4 कॉलम चाहिए: start | end | type | file', text: raw }); return; }

    const start = parseTime(p[0]);
    if (start === null || start === 'END') { errors.push({ line: n, message: 'start समय समझ नहीं आया: "' + p[0] + '"', text: raw }); return; }
    let end = null;
    if (p[1] && p[1] !== '-') {
      end = parseTime(p[1]);
      if (end === null) { errors.push({ line: n, message: 'end समय समझ नहीं आया: "' + p[1] + '"', text: raw }); return; }
    }
    const type = TYPE_ALIASES[(p[2] || '').toLowerCase()];
    if (!type) { errors.push({ line: n, message: 'type music, sfx या ambience होना चाहिए: "' + p[2] + '"', text: raw }); return; }
    const files = (p[3] || '').split(/\s*;\s*|\s+or\s+/i).map((x) => SYNTH.canonicalFileToken(x.trim())).filter(Boolean);
    if (!files.length) { errors.push({ line: n, message: 'file का नाम खाली है', text: raw }); return; }
    const volumeDb = parseVolumeDb(p[4], type);
    if (!isFinite(volumeDb)) { errors.push({ line: n, message: 'volume समझ नहीं आया: "' + p[4] + '"', text: raw }); return; }
    const fade = parseFade(p[5], type);
    if (!fade) { errors.push({ line: n, message: 'fade समझ नहीं आया: "' + p[5] + '"', text: raw }); return; }
    const speed = parseSpeed(p[6]);
    if (!isFinite(speed)) { errors.push({ line: n, message: 'speed समझ नहीं आया (0.25 से 4 के बीच): "' + p[6] + '"', text: raw }); return; }
    const offsetSec = parseOffset(p[7], fps);
    if (!isFinite(offsetSec)) { errors.push({ line: n, message: 'offset समझ नहीं आया: "' + p[7] + '"', text: raw }); return; }
    let from = 0;
    if (/^(peak|onset)$/i.test(p[8] || '') && !p[9]) { p[9] = p[8]; p[8] = ''; } // AI ने anchor गलत कॉलम में लिखा हो तो भी ठीक
    if (p[8] && p[8] !== '-') {
      from = parseTime(p[8]);
      if (from === null || from === 'END') { errors.push({ line: n, message: 'from (फ़ाइल में कहाँ से शुरू) समझ नहीं आया: "' + p[8] + '"', text: raw }); return; }
    }
    const anchor = (p[9] || '').toLowerCase();
    if (anchor && anchor !== '-' && anchor !== 'peak' && anchor !== 'onset') { errors.push({ line: n, message: 'anchor "peak" या "onset" होना चाहिए: "' + p[9] + '"', text: raw }); return; }
    if (end !== null && end !== 'END' && end <= start) { errors.push({ line: n, message: 'end, start के बाद होना चाहिए', text: raw }); return; }
    const fx = parseFx(p[10]);
    if (fx.error) { errors.push({ line: n, message: fx.error, text: raw }); return; }

    cues.push({ line: n, start, end, type, files, volumeDb, fadeIn: fade[0], fadeOut: fade[1], speed, offsetSec, from, anchor: anchor === 'peak' ? 'peak' : 'onset', fx });
  });
  return { cues, needs, errors, notes, scores };
}

function norm(name) {
  return String(name || '').toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').replace(/[^a-z0-9ऀ-ॿ]+/g, '');
}

function findInLibrary(name, library) {
  const key = norm(name);
  if (!key) return null;
  const exact = library.filter((it) => norm(it.name) === key);
  if (exact.length) return exact[0];
  const part = library.filter((it) => norm(it.name).includes(key) || key.includes(norm(it.name)));
  return part.length === 1 ? part[0] : null;
}

/**
 * Turn parsed cues into mix-ready cues.
 * - Several alternative files ("a.wav;b.wav") are rotated so the same sound is not repeated back to back.
 * - Cues whose file is not in the library go to `missing`.
 */
function resolveCues(cues, opts) {
  const duration = opts.duration, library = opts.library || [];
  const resolved = [], missing = [], warnings = [];
  const trim = opts.trimSilence !== false;
  const rotation = {};
  for (const c of cues) {
    const key = c.files.join(';').toLowerCase();
    let chosen = null, chosenName = null;
    const startIdx = rotation[key] || 0;
    for (let k = 0; k < c.files.length; k++) {
      const name = c.files[(startIdx + k) % c.files.length];
      const item = findInLibrary(name, library);
      if (item) { chosen = item; chosenName = name; rotation[key] = (startIdx + k + 1) % c.files.length; break; }
    }
    if (!chosen) {
      const spanEnd = c.end === 'END' || c.end == null ? duration : c.end;
      missing.push({ line: c.line, name: c.files[0], alternatives: c.files, type: c.type, spanSec: c.type === 'sfx' ? null : Math.max(0, Math.min(spanEnd, duration) - c.start) });
      continue;
    }

    let start = Math.max(0, c.start + c.offsetSec);
    let end = c.end === 'END' ? duration : c.end;
    if (c.type !== 'sfx' && end == null) end = duration;
    if (end != null) end = Math.min(end, duration);
    if (start >= duration) { warnings.push('लाइन ' + c.line + ': start वीडियो की लंबाई से बाहर है, छोड़ दिया'); continue; }
    if (end != null && end <= start) { warnings.push('लाइन ' + c.line + ': अवधि शून्य हो गई, छोड़ दिया'); continue; }
    // gain staging: हर फ़ाइल का सबसे तेज़ हिस्सा एक जैसे स्तर पर लाओ, ताकि cue का volume सच में बराबरी से काम करे
    let gainDb = 0;
    if (opts.levelMatch && chosen.ears && !chosen.ears.failed && !chosen.ears.silent && isFinite(chosen.ears.peakDb)) {
      gainDb = Math.max(-24, Math.min(24, Math.round((LEVEL_REF_DB - chosen.ears.peakDb) * 10) / 10));
    }
    let from = c.from || 0;
    if (c.anchor === 'peak' && !(from > 0)) {
      const e = chosen.ears;
      if (!e || e.peak == null) {
        warnings.push('लाइन ' + c.line + ': "peak" के लिए यह आवाज़ अभी नापी नहीं गई, इसलिए शुरुआत पर लगाई (लाइब्रेरी में कुछ देर बाद फिर जाँचिए)');
      } else {
        const lead = trim ? e.lead || 0 : 0;
        const delta = Math.max(0, e.peak - lead);
        if (delta > 0) {
          if (start >= delta) start -= delta;
          else { from = lead + (delta - start); start = 0; }
        }
      }
    }
    resolved.push({
      line: c.line, type: c.type, start, end, filePath: chosen.path || null, uri: chosen.uri || null, fileName: chosen.name || chosenName,
      volumeDb: c.volumeDb, fadeIn: c.fadeIn, fadeOut: c.fadeOut, speed: c.speed, from, fx: c.fx || {}, gainDb, ears: chosen.ears || null,
    });
  }
  return { resolved, missing, warnings };
}

/**
 * Moves one cue line later/earlier by deltaSec (start, and end when it is a number). Returns the new text.
 * lineNo is the 1-based line number as given by parseCueSheet.
 */
function shiftCueLine(text, lineNo, deltaSec) {
  const lines = String(text || '').split(/\r?\n/);
  const i = lineNo - 1;
  if (i < 0 || i >= lines.length) return text;
  const raw = lines[i];
  const lead = raw.match(/^\s*\|?\s*/)[0];
  const parts = raw.slice(lead.length).split('|');
  if (parts.length < 4) return text;
  const st = parseTime(parts[0].trim());
  if (st === null || st === 'END') return text;
  const fmt = (v) => String(Math.round(Math.max(0, v) * 100) / 100);
  parts[0] = fmt(st + deltaSec) + ' ';
  const en = parts[1].trim() === '' ? null : parseTime(parts[1].trim());
  if (en !== null && en !== 'END') parts[1] = ' ' + fmt(en + deltaSec) + ' ';
  lines[i] = (lead || '') + parts.join('|');
  return lines.join('\n');
}


function splitCueLine(raw) {
  const lead = raw.match(/^\s*\|?\s*/)[0];
  let body = raw.slice(lead.length).replace(/\|\s*$/, '');
  return { lead, parts: body.split('|') };
}
/** fx कॉलम (11वाँ) का मौजूदा टेक्स्ट */
function getCueFx(text, lineNo) {
  const lines = String(text || '').split(/\r?\n/);
  const raw = lines[lineNo - 1];
  if (raw == null) return '';
  const { parts } = splitCueLine(raw);
  return (parts[10] || '').trim();
}
/** fx कॉलम का टेक्स्ट बदलो; ज़रूरत हो तो बीच के खाली कॉलम जोड़ देता है */
function setCueFx(text, lineNo, fxText) {
  const lines = String(text || '').split(/\r?\n/);
  const i = lineNo - 1;
  if (i < 0 || i >= lines.length) return text;
  const { lead, parts } = splitCueLine(lines[i]);
  if (parts.length < 4) return text;
  while (parts.length < 11) parts.push(' ');
  parts[10] = ' ' + String(fxText || '').trim() + ' ';
  lines[i] = (lead || '') + parts.join('|');
  return lines.join('\n');
}
/** "reverb=0.4" या "reverse" जैसा एक टुकड़ा चालू/बंद करो (उसी नाम का पुराना मान बदल जाता है) */
function toggleFxToken(text, lineNo, token) {
  const key = String(token).split('=')[0].toLowerCase();
  const cur = getCueFx(text, lineNo).split(/[\s,;]+/).filter(Boolean);
  const same = cur.find((x) => x.split('=')[0].toLowerCase() === key);
  let next;
  if (same && same.toLowerCase() === String(token).toLowerCase()) next = cur.filter((x) => x !== same);
  else next = cur.filter((x) => x.split('=')[0].toLowerCase() !== key).concat([token]);
  return setCueFx(text, lineNo, next.join(' '));
}

const FX_DEFAULT = { distance: 0.5, reverb: 0.3, echo: 0.3, bass: 4, treble: 4, lowcut: 150, highcut: 6000, pitch: 0, pan: 0 };
const FX_STEP = { distance: 0.1, reverb: 0.1, echo: 0.1, bass: 1, treble: 1, lowcut: 50, highcut: 500, pitch: 1, pan: 0.1 };
const r2c = (x) => Math.round(x * 100) / 100;

function editParts(text, lineNo, fn) {
  const lines = String(text || '').split(/\r?\n/);
  const i = lineNo - 1;
  if (i < 0 || i >= lines.length) return text;
  const { lead, parts } = splitCueLine(lines[i]);
  if (parts.length < 4) return text;
  while (parts.length < 11) parts.push(' ');
  fn(parts);
  lines[i] = (lead || '') + parts.join('|');
  return lines.join('\n');
}
/** cue का ज़ोर (dB) delta से बदलो */
function bumpCueVolume(text, lineNo, delta) {
  return editParts(text, lineNo, (parts) => {
    const type = parts[2].trim().toLowerCase();
    const cur = parseVolumeDb(parts[4], type);
    const base = isFinite(cur) ? cur : DEFAULT_DB[type] || -8;
    parts[4] = ' ' + Math.round(Math.max(-60, Math.min(12, base + delta)) * 10) / 10 + ' ';
  });
}
/** fade-in (which=0) या fade-out (which=1) सेकंड delta से बदलो */
function bumpCueFade(text, lineNo, which, delta) {
  return editParts(text, lineNo, (parts) => {
    const type = parts[2].trim().toLowerCase();
    const cur = parseFade(parts[5], type) || (DEFAULT_FADE[type] || [0, 0]).slice();
    cur[which] = Math.round(Math.max(0, Math.min(10, cur[which] + delta)) * 10) / 10;
    parts[5] = ' ' + cur[0] + '/' + cur[1] + ' ';
  });
}
/** fx के किसी अंक वाले असर को ± करो (नहीं था तो डिफ़ॉल्ट से शुरू) */
function bumpFx(text, lineNo, key, dir) {
  const fx = parseFx(getCueFx(text, lineNo));
  if (fx.error || !FX_KEYS[key]) return text;
  const [lo, hi] = FX_KEYS[key];
  const cur = fx[key] !== undefined ? fx[key] : FX_DEFAULT[key];
  const nv = r2c(Math.max(lo, Math.min(hi, cur + dir * FX_STEP[key])));
  return toggleFxToken(text, lineNo, key + '=' + nv) === text ? text : setCueFx(text, lineNo, Object.keys(Object.assign({}, fx, { [key]: nv })).map((k) => (fx[k] === true && k !== key ? k : k + '=' + (k === key ? nv : fx[k]))).join(' '));
}
/** cue की लाइन हटाओ */
function removeCueLine(text, lineNo) {
  const lines = String(text || '').split(/\r?\n/);
  if (lineNo < 1 || lineNo > lines.length) return text;
  lines.splice(lineNo - 1, 1);
  return lines.join('\n');
}
/** नई cue लाइन आख़िर में जोड़ो */
function appendCueLine(text, line) {
  const t = String(text || '').replace(/\s+$/, '');
  return (t ? t + '\n' : '') + line;
}
/** SYNTH वाली cue की आवाज़ का दूसरा रूप (seed बदलकर) */
function setCueSeed(text, lineNo, seed) {
  return editParts(text, lineNo, (parts) => {
    const toks = parts[3].split(/\s*;\s*/);
    const first = toks[0].trim();
    const sp = SYNTH.parseSynthToken(first) || SYNTH.parseSynthName(first.replace(/\s+/g, ''));
    if (!sp) return;
    const params = Object.assign({}, sp.params, { seed });
    toks[0] = 'SYNTH:' + sp.kind + Object.keys(params).sort().map((k) => ' ' + k + '=' + params[k]).join('');
    parts[3] = ' ' + toks.join('; ') + ' ';
  });
}

module.exports = {
  bumpCueVolume, bumpCueFade, bumpFx, removeCueLine, appendCueLine, setCueSeed, FX_KEYS,
  formatTimeP, getCueFx, setCueFx, toggleFxToken, parseFx, LEVEL_REF_DB, shiftCueLine, parseTime, formatTime, parseCueSheet, resolveCues, findInLibrary, norm, TYPE_ALIASES, DEFAULT_DB };
