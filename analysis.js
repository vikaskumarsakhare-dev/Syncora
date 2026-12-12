'use strict';
/**
 * Video analysis helpers: cuts, motion, silence, frame picking, report text.
 * Everything here works on plain numbers/text, so it can be tested without a phone.
 * Motion labels are heuristics from frame-to-frame change, not real understanding of the scene.
 */
const { formatTime } = require('./cues');
const { describeEars } = require('./ears');

const SILENCE_DB = -35;
const SILENCE_MIN = 1.2;

function buildSceneScanArgs(input, scoreFile) {
  return ['-y', '-i', input, '-an', '-vf',
    'fps=5,scale=160:-1,select=gte(scene\\,0),metadata=print:key=lavfi.scene_score:file=' + scoreFile,
    '-f', 'null', '-'];
}

function buildSilenceArgs(input) {
  return ['-y', '-i', input, '-vn', '-af', 'silencedetect=noise=' + SILENCE_DB + 'dB:d=' + SILENCE_MIN, '-f', 'null', '-'];
}

function parseSceneScores(text) {
  const out = [];
  let t = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const a = line.match(/pts_time:([\d.]+)/);
    if (a) t = parseFloat(a[1]);
    const b = line.match(/lavfi\.scene_score=([\d.]+)/);
    if (b && t !== null) out.push({ t, score: parseFloat(b[1]) });
  }
  return out;
}

function detectCuts(scores, opts) {
  const thr = (opts && opts.threshold) || 0.3, minGap = (opts && opts.minGap) || 1.0;
  const cuts = [];
  let last = 0;
  for (const s of scores) {
    if (s.score >= thr && s.t - last >= minGap && s.t > 0.3) { cuts.push(s.t); last = s.t; }
  }
  return cuts;
}

/**
 * हलचल के पल: तस्वीर अचानक बदलने के शिखर (कट के पास वाले छोड़कर)। आवाज़ जोड़ने के लिए अच्छे सही-बैठने के बिंदु।
 * @returns {{t:number, strength:number}[]} समय के क्रम में, ज़्यादा से ज़्यादा `max`
 */
function detectMoments(scores, cuts, opts) {
  const max = (opts && opts.max) || 40, minGap = (opts && opts.minGap) || 0.6;
  if (!scores || scores.length < 3) return [];
  const vals = scores.map((x) => x.score).slice().sort((a, b) => a - b);
  const med = vals[Math.floor(vals.length / 2)] || 0;
  const thr = Math.max(0.012, med * 4);
  const cand = [];
  for (let i = 1; i < scores.length - 1; i++) {
    const v = scores[i].score;
    if (v >= thr && v >= scores[i - 1].score && v > scores[i + 1].score && !(cuts || []).some((c) => Math.abs(c - scores[i].t) < 0.5)) cand.push(scores[i]);
  }
  cand.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const c of cand) { if (keep.length < max && keep.every((k) => Math.abs(k.t - c.t) >= minGap)) keep.push(c); }
  return keep.sort((a, b) => a.t - b.t).map((c) => ({ t: Math.round(c.t * 100) / 100, strength: Math.round(c.score * 1000) / 1000 }));
}

function motionLabel(mean) {
  if (mean < 0.004) return 'static';
  if (mean < 0.03) return 'slow';
  if (mean < 0.10) return 'medium';
  return 'fast';
}

function buildScenes(cuts, duration, scores) {
  const bounds = [0].concat(cuts, [duration]);
  const scenes = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const start = bounds[i], end = bounds[i + 1];
    const inside = (scores || []).filter((s) => s.t > start + 0.3 && s.t < end);
    const mean = inside.length ? inside.reduce((a, b) => a + b.score, 0) / inside.length : 0;
    scenes.push({ index: i + 1, start, end, motion: mean, motionLabel: motionLabel(mean) });
  }
  return scenes;
}

function parseSilence(log, duration) {
  const sil = [];
  let open = null;
  for (const line of String(log || '').split(/\r?\n/)) {
    const s = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (s) open = Math.max(0, parseFloat(s[1]));
    const e = line.match(/silence_end:\s*(-?[\d.]+)/);
    if (e && open !== null) { sil.push({ start: open, end: parseFloat(e[1]) }); open = null; }
  }
  if (open !== null && duration) sil.push({ start: open, end: duration });
  return sil;
}

function activeSegments(silences, duration) {
  const act = [];
  let cur = 0;
  for (const s of silences.slice().sort((a, b) => a.start - b.start)) {
    if (s.start - cur > 0.3) act.push({ start: cur, end: s.start });
    cur = Math.max(cur, s.end);
  }
  if (duration - cur > 0.3) act.push({ start: cur, end: duration });
  return act;
}

function coverage(segs, start, end) {
  let sum = 0;
  for (const s of segs) sum += Math.max(0, Math.min(end, s.end) - Math.max(start, s.start));
  return end > start ? sum / (end - start) : 0;
}

/** Frames to extract: every N seconds plus one just after each cut, capped at maxFrames. */
function pickFrameTimes(duration, cuts, opts) {
  const maxFrames = (opts && opts.maxFrames) || 100;
  let every = (opts && opts.every) || 4;
  for (;;) {
    const set = [];
    for (let t = 0.3; t < duration - 0.2; t += every) set.push({ t, cut: false });
    for (const c of cuts) set.push({ t: Math.min(duration - 0.2, c + 0.4), cut: true });
    set.sort((a, b) => a.t - b.t);
    const out = [];
    for (const f of set) {
      const prev = out[out.length - 1];
      if (prev && f.t - prev.t < 1.5) { if (f.cut && !prev.cut) out[out.length - 1] = f; continue; }
      out.push(f);
    }
    if (out.length <= maxFrames || every > duration) return out.map((x) => Math.round(x.t * 10) / 10);
    every += 1;
  }
}

function sheetLayout(width, height) {
  const portrait = height > width;
  const cols = portrait ? 5 : 4, rows = portrait ? 4 : 5;
  const cellW = portrait ? 240 : 320;
  const cellH = Math.round(cellW * (height / width));
  return { cols, rows, perSheet: cols * rows, cellW, cellH };
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function buildReport(o) {
  const L = [];
  L.push('SYNCORA VIDEO REPORT');
  L.push('File: ' + o.fileName + ' | Duration: ' + formatTime(o.duration) + ' (' + Math.round(o.duration * 10) / 10 + 's)' +
    (o.width ? ' | ' + o.width + 'x' + o.height : '') + (o.fps ? ' | ' + Math.round(o.fps) + 'fps' : '') +
    ' | original audio: ' + (o.hasAudio ? 'yes' : 'no'));
  if (o.universeLabel) L.push('Content universe chosen by the creator: ' + o.universeLabel);
  L.push('Cuts detected: ' + o.cuts.length + ' (automatic, may miss dissolves)');
  if (o.cuts.length) L.push('Cut times (exact): ' + o.cuts.map((c) => (Math.round(c * 10) / 10) + 's').join(', '));
  if (o.moments && o.moments.length) L.push('MOTION PEAKS (moments where the picture suddenly moves/changes, good sync points for hits, whooshes and footsteps; exact seconds): ' + o.moments.map((m) => m.t + 's').join(', '));
  L.push('NOTE: "audio activity" = any sound louder than ' + SILENCE_DB + ' dB. It can be voice, music or noise; this report cannot tell them apart.');
  L.push('NOTE: "motion" is how much the picture changes between frames (static/slow/medium/fast). A moving camera also counts as motion.');
  L.push('');
  L.push('SCENES');
  for (const s of o.scenes) {
    let line = '#' + s.index + ' | ' + formatTime(s.start) + '-' + formatTime(s.end) + ' (' + Math.round((s.end - s.start) * 10) / 10 + 's)' +
      ' | motion: ' + s.motionLabel + ' (' + s.motion.toFixed(3) + ')';
    if (o.hasAudio) line += ' | audio activity: ' + Math.round((s.audioCoverage || 0) * 100) + '%';
    const note = o.notes && o.notes[s.index];
    if (note) line += ' | creator note: ' + note;
    L.push(line);
  }
  L.push('');
  if (o.hasAudio) {
    L.push('SILENT GAPS (>= ' + SILENCE_MIN + 's): ' + (o.silences.length
      ? o.silences.map((s) => formatTime(s.start) + '-' + formatTime(s.end)).join(', ') : 'none'));
    L.push('');
  }
  if (o.sheets && o.sheets.length) {
    L.push('CONTACT SHEET IMAGES (attached separately; each frame is labelled with its time, read left to right, top to bottom)');
    o.sheets.forEach((t, i) => L.push('Sheet ' + (i + 1) + ': ' + t.map(formatTime).join(' ')));
    L.push('');
  }
  L.push('TRANSCRIPT (pasted by the creator, may contain errors):');
  L.push(o.transcript && o.transcript.trim() ? o.transcript.trim() : '(none - judge from the pictures and the numbers above)');
  L.push('');
  L.push('SOUND LIBRARY (only these files can be used; use the exact file names):');
  if (o.library && o.library.length) o.library.forEach((it) => L.push('- ' + it.name + ' [' + (it.type || 'sfx') + ']' + (it.ears ? ' ' + describeEars(it.ears, it.type) : '') + (it.tags ? ' ' + it.tags : '')));
  else L.push('(empty - write NEED lines for everything)');
  return L.join('\n');
}

module.exports = {
  detectMoments, SILENCE_DB, SILENCE_MIN, buildSceneScanArgs, buildSilenceArgs, parseSceneScores, detectCuts, motionLabel,
  buildScenes, parseSilence, activeSegments, coverage, pickFrameTimes, sheetLayout, chunk, buildReport,
};
