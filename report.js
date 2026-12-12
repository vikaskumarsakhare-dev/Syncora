'use strict';
/**
 * Level report ("ears for the whole mix"): measures the voice, the music bus and the sfx/ambience bus every 100 ms
 * and turns it into a text the AI can read: a timeline plus, for every cue, how loud it really is, how loud the
 * voice is at that moment, and flags (too quiet, covers the voice, music too loud under speech ...).
 */
const { formatTime } = require('./cues');
const { escFile } = require('./ears');

const STEP = 0.1;
const SILENT = -90;

/** RMS level every 100 ms (8 kHz mono) into a text file. */
function buildLevelArgs(input, outFile) {
  const f = 'aresample=8000,asetnsamples=n=800:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=' + escFile(outFile);
  return ['-hide_banner', '-y', '-i', input, '-vn', '-ac', '1', '-af', f, '-f', 'null', '-'];
}

/** -> Float32Array-like array of dB values, index i = time i*0.1 s */
function parseEnvelope(text) {
  const arr = [];
  let t = null;
  String(text || '').split(/\r?\n/).forEach((ln) => {
    const m = ln.match(/pts_time:([\d.]+)/);
    if (m) { t = parseFloat(m[1]); return; }
    const k = ln.match(/RMS_level=(-?[\d.]+|-?inf|nan)/i);
    if (k && t !== null) {
      let v = /inf|nan/i.test(k[1]) ? SILENT : parseFloat(k[1]);
      if (!isFinite(v) || v < SILENT) v = SILENT;
      arr[Math.round(t / STEP)] = v;
      t = null;
    }
  });
  for (let i = 0; i < arr.length; i++) if (arr[i] === undefined) arr[i] = SILENT;
  return arr;
}

const db = (env, i) => (env && i >= 0 && i < env.length ? env[i] : SILENT);
function windowStats(env, t0, t1) {
  if (!env || !env.length) return null;
  const a = Math.max(0, Math.floor(t0 / STEP)), b = Math.min(env.length - 1, Math.max(a, Math.ceil(t1 / STEP) - 1));
  let peak = SILENT, sumPow = 0, n = 0, peakI = a;
  for (let i = a; i <= b; i++) {
    const v = env[i];
    if (v > peak) { peak = v; peakI = i; }
    sumPow += Math.pow(10, v / 10); n++;
  }
  return { peak, peakT: peakI * STEP, avg: n ? 10 * Math.log10(sumPow / n + 1e-12) : SILENT };
}
const r0 = (x) => (x <= SILENT + 1 ? '-inf' : String(Math.round(x)));

/** Voice summary: share of time speaking and typical speaking level. */
function voiceSummary(voice) {
  if (!voice || !voice.length) return null;
  const sorted = voice.slice().sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.9)] - 25; // "speaking" = within 25 dB of the loud end
  const thr = Math.max(-55, floor);
  let act = 0, pow = 0;
  voice.forEach((v) => { if (v > thr) { act++; pow += Math.pow(10, v / 10); } });
  return { threshold: thr, activeShare: act / voice.length, avgDb: act ? 10 * Math.log10(pow / act) : SILENT };
}

/**
 * @param {object} o {duration, voice, music, fx (env arrays or null), cues:[resolved], fileName}
 * @returns {{text:string, flags:number, rows:Array}}
 */
function buildReport(o) {
  const D = o.duration, vs = voiceSummary(o.voice);
  const thr = vs ? vs.threshold : -55;
  const L = [];
  let flags = 0;
  L.push('LEVEL REPORT for "' + (o.fileName || 'video') + '" (' + formatTime(D) + '). All levels are RMS dB over 100 ms windows (0 dB = digital full scale; closer to 0 = louder; -60 = nearly silent).');
  if (vs) L.push('VOICE (original audio): speaking ' + Math.round(vs.activeShare * 100) + '% of the time, typical speaking level ' + r0(vs.avgDb) + ' dB. Speech is counted where level is above ' + r0(thr) + ' dB.');
  else L.push('VOICE: the video has no original audio (or it could not be measured).');
  L.push('Healthy targets: music under speech about 12-18 dB below the voice; sfx peaks not above the voice peak unless it is a deliberate hit; no cue below -45 dB (inaudible) ; music alone about -22 to -16 dB.');
  L.push('');
  L.push('TIMELINE (every 2 s: voice | music | sfx+ambience, dB):');
  for (let t = 0; t < D; t += 2) {
    const v = windowStats(o.voice, t, t + 2), m = windowStats(o.music, t, t + 2), f = windowStats(o.fx, t, t + 2);
    L.push(formatTime(t) + ' | ' + (v ? r0(v.avg) : '-') + ' | ' + (m ? r0(m.avg) : '-') + ' | ' + (f ? r0(f.avg) : '-'));
  }
  L.push('');
  L.push('CUES (line | start | type | file | placed volume | measured in its own bus: avg / peak dB, peak at | voice avg dB there | flags):');
  const rows = [];
  (o.cues || []).forEach((c) => {
    const len = c.type === 'sfx' ? Math.max(0.6, Math.min(3, c.audibleLen || 1.5)) : Math.max(1, Math.min((c.end == null ? D : c.end) - c.start, D - c.start));
    const bus = c.type === 'music' ? o.music : o.fx;
    const w = windowStats(bus, c.start, c.start + len), vw = windowStats(o.voice, c.start, c.start + len);
    const flagsHere = [];
    if (w) {
      if (w.peak < -45) flagsHere.push('INAUDIBLE (almost silent: file empty, wrong, or volume far too low)');
      else if (w.peak < -32 && c.type === 'sfx') flagsHere.push('VERY QUIET');
      if (c.type === 'sfx' && w.peak > -8) flagsHere.push('VERY LOUD (check clipping/harshness)');
      const speaking = vw && vw.peak > thr;
      if (speaking && c.type === 'sfx' && w.peak > vw.peak - 6) flagsHere.push('COVERS THE VOICE (sfx peak ' + r0(w.peak) + ' vs voice ' + r0(vw.peak) + ')');
      if (speaking && c.type === 'music' && w.avg > vw.avg - 10) flagsHere.push('MUSIC TOO LOUD UNDER SPEECH (' + r0(w.avg) + ' vs voice ' + r0(vw.avg) + ')');
      if (speaking && c.type === 'ambience' && w.avg > vw.avg - 14) flagsHere.push('AMBIENCE TOO LOUD UNDER SPEECH');
      if (!speaking && c.type === 'music' && w.avg < -34) flagsHere.push('MUSIC VERY QUIET even with no speech');
    } else flagsHere.push('NOT MEASURED');
    flags += flagsHere.length;
    rows.push({ line: c.line, start: c.start, flags: flagsHere });
    L.push(c.line + ' | ' + formatTime(c.start) + ' | ' + c.type + ' | ' + c.fileName + ' | ' + (Math.round((c.volumeDb + (c.gainDb || 0)) * 10) / 10) + ' dB | ' +
      (w ? r0(w.avg) + ' / ' + r0(w.peak) + ', peak at ' + formatTime(w.peakT) : '-') + ' | ' + (vw ? r0(vw.avg) : '-') + ' | ' + (flagsHere.length ? flagsHere.join('; ') : 'ok'));
  });
  L.push('');
  L.push('FLAGS TOTAL: ' + flags);
  return { text: L.join('\n'), flags, rows };
}

function buildReportMessage(reportText, fileName) {
  return [
    'You are my sound designer. Below is a LEVEL REPORT measured from the mixed video "' + fileName + '". You cannot hear, so use these numbers like ears.',
    'Fix every flag: change the volume column (dB), the start/offset, add fade, or the fx column (lowcut=Hz highcut=Hz bass=dB treble=dB reverb=0-1 echo=0-1 pitch=semitones pan=-1..1 distance=0-1 comp reverse), or replace the sound.',
    'Rules: music 12-18 dB under the voice while speech is on; sfx must not bury the voice; keep the same theme; do not touch cues that are ok.',
    'Reply with ONLY the corrected cue lines (same format: start | end | type | file | volume | fade | speed | offset | from | anchor | fx) in one code block, then one short line per change saying why.',
    '',
    reportText,
  ].join('\n');
}

module.exports = { STEP, buildLevelArgs, parseEnvelope, windowStats, voiceSummary, buildReport, buildReportMessage };
