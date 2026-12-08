'use strict';
/**
 * "Ears": measures a sound file with ffmpeg and turns it into numbers (and a short sentence) the AI can use.
 * It cannot tell what a sound IS or whether it sounds good; it measures when the sound starts, where its loudest
 * moment is, how long it lasts, how loud and how bright (bass / mid / treble) it is.
 */

function escFile(p) {
  return String(p).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/** RMS level every 10 ms (8 kHz mono). Output goes to a text file. */
function buildEarsArgs(input, outFile) {
  const f = 'aresample=8000,asetnsamples=n=80:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=' + escFile(outFile);
  return ['-hide_banner', '-y', '-i', input, '-vn', '-ac', '1', '-af', f, '-f', 'null', '-'];
}

/** Spectral centroid (brightness in Hz) in 1024-sample windows. */
function buildCentroidArgs(input, outFile) {
  const f = 'aresample=16000,aspectralstats=win_size=1024:measure=centroid,ametadata=print:key=lavfi.aspectralstats.1.centroid:file=' + escFile(outFile);
  return ['-hide_banner', '-y', '-i', input, '-vn', '-ac', '1', '-af', f, '-f', 'null', '-'];
}

const r2 = (x) => Math.round(x * 100) / 100;

function parseCentroid(text) {
  if (!text) return null;
  let sum = 0, n = 0;
  String(text).split(/\r?\n/).forEach((ln) => {
    const m = ln.match(/centroid=([\d.]+)/);
    if (m) { const v = parseFloat(m[1]); if (v > 50) { sum += v; n++; } }
  });
  return n ? Math.round(sum / n) : null;
}

/** @returns {{duration,lead,audibleEnd,peak,peakAfterLead,peakDb,avgDb,centroid}|null} times in seconds */
function parseEars(text, centroidText) {
  const w = [];
  let t = null;
  String(text || '').split(/\r?\n/).forEach((ln) => {
    const m = ln.match(/pts_time:([\d.]+)/);
    if (m) { t = parseFloat(m[1]); return; }
    const k = ln.match(/RMS_level=(-?[\d.]+|-?inf|nan)/i);
    if (k && t !== null) {
      let v = /inf|nan/i.test(k[1]) ? -120 : parseFloat(k[1]);
      if (!isFinite(v) || v < -120) v = -120;
      w.push({ t, db: v });
      t = null;
    }
  });
  if (!w.length) return null;
  // 3-window (30 ms) power average so a single odd sample does not decide the peak
  const pw = (db) => Math.pow(10, db / 10);
  const sm = w.map((x, i) => {
    const a = w[Math.max(0, i - 1)], c = w[Math.min(w.length - 1, i + 1)];
    return 10 * Math.log10((pw(a.db) + pw(x.db) + pw(c.db)) / 3 + 1e-12);
  });
  let pi = 0;
  sm.forEach((v, i) => { if (v > sm[pi]) pi = i; });
  const peakDb = sm[pi];
  if (peakDb < -70) return { duration: r2(w[w.length - 1].t + 0.01), silent: true };
  const thr = Math.max(peakDb - 40, -65);
  let first = -1, last = -1;
  sm.forEach((v, i) => { if (v >= thr) { if (first < 0) first = i; last = i; } });
  const lead = w[first].t;
  const audibleEnd = w[last].t + 0.01;
  let ps = 0, pn = 0;
  for (let i = first; i <= last; i++) { ps += pw(w[i].db); pn++; }
  const peak = w[pi].t + 0.005;
  return {
    duration: r2(w[w.length - 1].t + 0.01),
    lead: r2(lead), audibleEnd: r2(audibleEnd),
    peak: r2(peak), peakAfterLead: r2(Math.max(0, peak - lead)),
    peakDb: Math.round(peakDb), avgDb: Math.round(10 * Math.log10(ps / pn + 1e-12)),
    centroid: parseCentroid(centroidText),
  };
}

function brightness(hz) {
  if (hz == null) return '';
  if (hz < 600) return 'bass-heavy';
  if (hz < 2000) return 'mid';
  if (hz < 4500) return 'bright';
  return 'very bright/hissy';
}

/** One short line for the AI, e.g. "1.4s long, starts at 0.12s, loudest 0.45s after start (hit), avg -22 dB, mid" */
function describeEars(e, type) {
  if (!e) return '';
  if (e.failed) return '';
  if (e.silent) return 'silent file';
  const len = r2(e.audibleEnd - e.lead);
  const parts = [r2(e.duration) + 's long'];
  if (e.lead >= 0.05) parts.push('starts at ' + e.lead + 's');
  if (type === 'sfx' || len < 8) {
    const shape = len > 0 && e.peakAfterLead < len * 0.25 ? 'hit' : (e.peakAfterLead > len * 0.6 ? 'swell' : 'mid-peak');
    parts.push('loudest ' + e.peakAfterLead + 's after start (' + shape + ')');
  }
  parts.push('avg ' + e.avgDb + ' dB');
  const b = brightness(e.centroid);
  if (b) parts.push(b);
  return parts.join(', ');
}

module.exports = { buildEarsArgs, buildCentroidArgs, parseEars, parseCentroid, describeEars, brightness, escFile };
