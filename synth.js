'use strict';
/**
 * Sound maker (pure JavaScript, no files, no network): builds sound effects, ambience and simple music from
 * numbers, the way the Python "Earshot" toolkit does, so the app can create what the library does not have.
 *
 *  - makeSfx(kind, params)  -> {samples: Float32Array, sr}      (whoosh, impact, riser, click, wind, ...)
 *  - renderScore(score)      -> {samples, sr}                    (chords + pattern + instrument + optional drums)
 *  - synthFileName / parseSynthName: parameters live inside the file name ("synth_whoosh_dur1.2_bright0.7.wav"),
 *    so a cue can simply say  SYNTH:whoosh dur=1.2 bright=0.7  and the cue sheet never needs another format.
 *  - toWav(samples, sr) -> Uint8Array (16-bit mono WAV), toBase64(bytes)
 */

const SR = 32000;

function rng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const noiseSample = (r) => r() * 2 - 1;

/** State-variable filter. mode: 'lp' | 'bp' | 'hp'. fc may change every sample via fcAt(i). */
function svf(input, mode, fcAt, q) {
  const n = input.length, out = new Float32Array(n);
  let low = 0, band = 0;
  const damp = 1 / (q || 0.8);
  for (let i = 0; i < n; i++) {
    const fc = clamp(fcAt(i), 20, SR * 0.15);
    const f = 2 * Math.sin(Math.PI * fc / SR);
    low += f * band;
    const high = input[i] - low - damp * band;
    band += f * high;
    out[i] = mode === 'lp' ? low : mode === 'hp' ? high : band;
  }
  return out;
}
function fadeEdges(x, inSec, outSec) {
  const a = Math.min(x.length, Math.round(inSec * SR)), b = Math.min(x.length, Math.round(outSec * SR));
  for (let i = 0; i < a; i++) x[i] *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= i / b;
  return x;
}
function normalize(x, peak) {
  let m = 0;
  for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > m) m = v; }
  if (m > 1e-9) { const g = (peak || 0.9) / m; for (let i = 0; i < x.length; i++) x[i] *= g; }
  return x;
}
const buf = (sec) => new Float32Array(Math.max(1, Math.round(sec * SR)));
const noiseBuf = (sec, r) => { const b = buf(sec); for (let i = 0; i < b.length; i++) b[i] = noiseSample(r); return b; };
const mixInto = (dst, src, at, gain) => {
  const s0 = Math.round(at * SR);
  for (let i = 0; i < src.length; i++) { const j = s0 + i; if (j >= 0 && j < dst.length) dst[j] += src[i] * (gain == null ? 1 : gain); }
};

// ---------- sound effects ----------
const P = (p, k, d) => (p && p[k] !== undefined && !isNaN(p[k]) ? Number(p[k]) : d);

function whoosh(p, r) {
  const dur = clamp(P(p, 'dur', 1.2), 0.2, 6), bright = clamp(P(p, 'bright', 0.6), 0, 1);
  const up = P(p, 'dir', 1) >= 0;
  const n = noiseBuf(dur, r);
  const lo = 250, hi = 900 + bright * 5200;
  const out = svf(n, 'bp', (i) => { const t = i / n.length; const u = up ? t : 1 - t; return lo + (hi - lo) * u * u; }, 1.6);
  for (let i = 0; i < out.length; i++) { const t = i / out.length; out[i] *= Math.pow(Math.sin(Math.PI * Math.pow(t, up ? 0.8 : 1.25)), 1.6); }
  return fadeEdges(out, 0.01, 0.05);
}
function impact(p, r) {
  const dur = clamp(P(p, 'dur', 1.6), 0.3, 6), power = clamp(P(p, 'power', 0.8), 0.1, 1);
  const out = buf(dur);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    const f = 40 + 110 * Math.exp(-t * 18);
    ph += 2 * Math.PI * f / SR;
    out[i] = Math.sin(ph) * Math.exp(-t * (2.2 + (1 - power) * 3)) * 1.0;
  }
  const nz = svf(noiseBuf(dur, r), 'lp', (i) => 4000 * Math.exp(-i / SR * 14) + 200, 0.7);
  for (let i = 0; i < out.length; i++) out[i] += nz[i] * Math.exp(-i / SR * 9) * 0.9 * power;
  const rum = svf(noiseBuf(dur, r), 'lp', () => 90, 0.7);
  for (let i = 0; i < out.length; i++) out[i] += rum[i] * Math.exp(-i / SR * 2.5) * 0.7;
  return fadeEdges(out, 0.001, 0.08);
}
function riser(p, r) {
  const dur = clamp(P(p, 'dur', 4), 0.8, 20), bright = clamp(P(p, 'bright', 0.6), 0, 1);
  const n = noiseBuf(dur, r);
  const hi = 1500 + bright * 6000;
  const out = svf(n, 'bp', (i) => 200 + (hi - 200) * Math.pow(i / n.length, 2.2), 2.2);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    ph += 2 * Math.PI * (110 + 880 * t * t) / SR;
    out[i] = (out[i] * 1.2 + Math.sin(ph) * 0.35) * Math.pow(t, 1.8);
  }
  return fadeEdges(out, 0.02, 0.03);
}
function click(p, r) {
  const dur = 0.18, soft = clamp(P(p, 'soft', 0.5), 0, 1);
  const out = buf(dur);
  const hp = svf(noiseBuf(dur, r), 'hp', () => 2500, 0.8);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    ph += 2 * Math.PI * (1700 - soft * 900) / SR;
    out[i] = (hp[i] * Math.exp(-t * 380) * 0.9) + Math.sin(ph) * Math.exp(-t * 220) * 0.5;
  }
  return out;
}
function pop(p, r) {
  const dur = 0.25, out = buf(dur);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    ph += 2 * Math.PI * (170 + 520 * Math.exp(-t * 55)) / SR;
    out[i] = Math.sin(ph) * Math.exp(-t * 28);
  }
  return fadeEdges(out, 0.0005, 0.02);
}
function thud(p, r) {
  const dur = 0.5, out = buf(dur);
  const nz = svf(noiseBuf(dur, r), 'lp', () => 380, 0.8);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    ph += 2 * Math.PI * (60 + 40 * Math.exp(-t * 25)) / SR;
    out[i] = (Math.sin(ph) * 0.9 + nz[i] * 0.8) * Math.exp(-t * 16);
  }
  return fadeEdges(out, 0.001, 0.04);
}
function wind(p, r) {
  const dur = clamp(P(p, 'dur', 8), 1, 60), gust = clamp(P(p, 'gust', 0.5), 0, 1);
  const n = noiseBuf(dur, r);
  const ph1 = r() * 6.28, ph2 = r() * 6.28, rate = 0.12 + gust * 0.25;
  const out = svf(n, 'bp', (i) => { const t = i / SR; return 350 + 250 * Math.sin(2 * Math.PI * rate * t + ph1) + 120 * Math.sin(2 * Math.PI * rate * 2.7 * t + ph2); }, 0.9);
  for (let i = 0; i < out.length; i++) { const t = i / SR; out[i] *= 0.55 + 0.45 * Math.sin(2 * Math.PI * rate * 0.8 * t + ph2); }
  return fadeEdges(out, 0.4, 0.6);
}
function waves(p, r) {
  const dur = clamp(P(p, 'dur', 10), 2, 60), period = clamp(P(p, 'period', 7), 3, 14);
  const n = noiseBuf(dur, r);
  const lp = svf(n, 'lp', (i) => { const t = i / SR; const e = 0.5 + 0.5 * Math.sin(2 * Math.PI * t / period - 1.2); return 300 + 2300 * e * e; }, 0.7);
  for (let i = 0; i < lp.length; i++) { const t = i / SR; const e = 0.5 + 0.5 * Math.sin(2 * Math.PI * t / period - 1.2); lp[i] *= 0.15 + 0.85 * Math.pow(e, 1.5); }
  return fadeEdges(lp, 0.5, 0.8);
}
function rain(p, r) {
  const dur = clamp(P(p, 'dur', 10), 1, 60), heavy = clamp(P(p, 'heavy', 0.5), 0, 1);
  const base = svf(noiseBuf(dur, r), 'hp', () => 1800, 0.7);
  for (let i = 0; i < base.length; i++) base[i] *= 0.25 + heavy * 0.35;
  const drops = Math.round(dur * (40 + heavy * 160));
  for (let k = 0; k < drops; k++) {
    const at = r() * (dur - 0.05), f = 2500 + r() * 4000, a = 0.1 + r() * 0.3;
    for (let i = 0, m = Math.round(0.012 * SR); i < m; i++) {
      const j = Math.round(at * SR) + i;
      if (j < base.length) base[j] += Math.sin(2 * Math.PI * f * i / SR) * Math.exp(-i / SR * 380) * a;
    }
  }
  return fadeEdges(base, 0.4, 0.6);
}
function kick(p, r) {
  const dur = 0.45, out = buf(dur);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    ph += 2 * Math.PI * (48 + 140 * Math.exp(-t * 30)) / SR;
    out[i] = Math.sin(ph) * Math.exp(-t * 9);
  }
  return fadeEdges(out, 0.0008, 0.03);
}
function snare(p, r) {
  const dur = 0.35, out = buf(dur);
  const nz = svf(noiseBuf(dur, r), 'hp', () => 1500, 0.8);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    ph += 2 * Math.PI * (190 + 60 * Math.exp(-t * 30)) / SR;
    out[i] = nz[i] * Math.exp(-t * 18) * 0.9 + Math.sin(ph) * Math.exp(-t * 25) * 0.5;
  }
  return fadeEdges(out, 0.0005, 0.03);
}
function hat(p, r) {
  const dur = P(p, 'open', 0) > 0 ? 0.35 : 0.1, out = svf(noiseBuf(dur, r), 'hp', () => 4500, 0.8);
  const k = P(p, 'open', 0) > 0 ? 9 : 55;
  for (let i = 0; i < out.length; i++) out[i] *= Math.exp(-i / SR * k) * 0.7;
  return fadeEdges(out, 0.0005, 0.01);
}
function clap(p, r) {
  const dur = 0.35, out = buf(dur), nz = svf(noiseBuf(dur, r), 'bp', () => 1400, 1.2);
  for (let i = 0; i < out.length; i++) {
    const t = i / SR; const burst = (t < 0.012 ? 1 : 0) + (t > 0.015 && t < 0.027 ? 0.8 : 0) + (t > 0.03 ? Math.exp(-(t - 0.03) * 22) : 0);
    out[i] = nz[i] * burst;
  }
  return fadeEdges(out, 0.0005, 0.03);
}
function bell(p, r) {
  const dur = clamp(P(p, 'dur', 3), 0.5, 10), f0 = clamp(P(p, 'freq', 660), 120, 3000);
  const out = buf(dur), parts = [[1, 1, 1.0], [2.76, 0.6, 1.6], [5.4, 0.35, 2.4], [8.93, 0.2, 3.5]];
  for (const [m, a, dk] of parts) {
    for (let i = 0; i < out.length; i++) { const t = i / SR; out[i] += Math.sin(2 * Math.PI * f0 * m * t) * a * Math.exp(-t * (1.2 * dk)); }
  }
  return fadeEdges(out, 0.002, 0.2);
}
function sparkle(p, r) {
  const dur = clamp(P(p, 'dur', 2), 0.5, 10), out = buf(dur), n = Math.round(dur * 14);
  for (let k = 0; k < n; k++) {
    const at = r() * (dur - 0.3), f = 2200 + r() * 4200, a = 0.2 + r() * 0.6;
    for (let i = 0, m = Math.round(0.3 * SR); i < m; i++) { const j = Math.round(at * SR) + i; if (j < out.length) out[j] += Math.sin(2 * Math.PI * f * i / SR) * Math.exp(-i / SR * 14) * a; }
  }
  return fadeEdges(out, 0.003, 0.1);
}
function rumble(p, r) {
  const dur = clamp(P(p, 'dur', 6), 1, 40), out = svf(noiseBuf(dur, r), 'lp', () => 85, 0.8);
  for (let i = 0; i < out.length; i++) { const t = i / SR; out[i] = out[i] * 3 + Math.sin(2 * Math.PI * 38 * t) * 0.5; out[i] *= 0.7 + 0.3 * Math.sin(2 * Math.PI * 0.4 * t); }
  return fadeEdges(out, 0.5, 0.8);
}
function drone(p, r) {
  const dur = clamp(P(p, 'dur', 10), 2, 60), f0 = clamp(P(p, 'freq', 110), 40, 400), out = buf(dur);
  const det = [-0.007, 0, 0.006, 0.013];
  for (const d of det) {
    const ph0 = r() * 6.28;
    for (let i = 0; i < out.length; i++) { const t = i / SR; const f = f0 * (1 + d); out[i] += (Math.sin(2 * Math.PI * f * t + ph0) + 0.5 * Math.sin(2 * Math.PI * 2 * f * t) + 0.25 * Math.sin(2 * Math.PI * 3 * f * t)) * 0.25; }
  }
  for (let i = 0; i < out.length; i++) out[i] *= 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.15 * i / SR);
  return fadeEdges(out, 0.8, 1.0);
}
function heartbeat(p, r) {
  const dur = clamp(P(p, 'dur', 4), 1, 30), bpm = clamp(P(p, 'bpm', 64), 40, 140), out = buf(dur), gap = 60 / bpm;
  for (let t = 0; t < dur - 0.4; t += gap) {
    mixInto(out, thud(null, r), t, 0.9);
    mixInto(out, thud(null, r), t + 0.22, 0.6);
  }
  return fadeEdges(out, 0.01, 0.1);
}


// ---------- more sounds (harbour, ritual, nature, impacts) ----------
function creak(p, r) {
  const dur = clamp(P(p, 'dur', 1.4), 0.3, 6), out = buf(dur);
  let ph = 0, slip = 0;
  const f0 = 160 + r() * 120;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    slip = Math.max(0, slip - 1 / (SR * 0.012)); if (r() < 28 / SR) slip = 1;
    ph += 2 * Math.PI * (f0 + 90 * Math.sin(2 * Math.PI * 1.3 * t) + slip * 140) / SR;
    out[i] = (Math.sin(ph) + 0.6 * Math.sin(ph * 2.03) + 0.3 * Math.sin(ph * 3.1)) * (0.25 + 0.75 * slip) * Math.sin(Math.PI * i / out.length);
  }
  const f = svf(out, 'bp', () => 900, 1.1);
  return fadeEdges(f, 0.02, 0.1);
}
function scrape(p, r) {
  const dur = clamp(P(p, 'dur', 1.2), 0.2, 6), n = noiseBuf(dur, r);
  const o = svf(n, 'bp', (i) => 1200 + 900 * Math.sin(2 * Math.PI * 3 * i / SR), 1.4);
  for (let i = 0; i < o.length; i++) o[i] *= (0.5 + 0.5 * Math.sin(2 * Math.PI * 17 * i / SR + 1)) * Math.sin(Math.PI * i / o.length);
  return fadeEdges(o, 0.01, 0.06);
}
function splash(p, r) {
  const dur = clamp(P(p, 'dur', 1.6), 0.4, 6), out = svf(noiseBuf(dur, r), 'lp', (i) => 3500 * Math.exp(-i / SR * 5) + 500, 0.7);
  for (let i = 0; i < out.length; i++) out[i] *= Math.exp(-i / SR * 4) * (i < 400 ? i / 400 : 1);
  for (let k = 0; k < 14; k++) {
    const at = 0.05 + r() * (dur * 0.6), f = 500 + r() * 900;
    for (let i = 0, m = Math.round(0.12 * SR); i < m; i++) { const j = Math.round(at * SR) + i; if (j < out.length) out[j] += Math.sin(2 * Math.PI * (f + i * 0.35) * i / SR) * Math.exp(-i / SR * 40) * 0.25; }
  }
  return fadeEdges(out, 0.002, 0.1);
}
function glass(p, r) {
  const dur = clamp(P(p, 'dur', 1.6), 0.4, 5), f0 = clamp(P(p, 'freq', 2400), 800, 4500), out = buf(dur);
  [1, 1.51, 2.09, 2.7].forEach((m, k) => { for (let i = 0; i < out.length; i++) { const t = i / SR; out[i] += Math.sin(2 * Math.PI * f0 * m * t) * Math.exp(-t * (6 + k * 4)) * 0.5; } });
  const nz = svf(noiseBuf(dur, r), 'hp', () => 3500, 0.8);
  for (let i = 0; i < out.length; i++) out[i] += nz[i] * Math.exp(-i / SR * 60) * 0.5;
  return fadeEdges(out, 0.0005, 0.05);
}
function explosion(p, r) {
  const dur = clamp(P(p, 'dur', 3.5), 0.8, 10), power = clamp(P(p, 'power', 1), 0.2, 1), out = buf(dur);
  const nz = svf(noiseBuf(dur, r), 'lp', (i) => 4200 * Math.exp(-i / SR * 3.2) + 120, 0.6);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    ph += 2 * Math.PI * (32 + 90 * Math.exp(-t * 7)) / SR;
    const att = i < 60 ? i / 60 : 1;
    out[i] = (nz[i] * Math.exp(-t * 1.5) * 1.3 + Math.sin(ph) * Math.exp(-t * 1.9) * 1.1) * att * (0.5 + 0.5 * power);
  }
  const tail = svf(noiseBuf(dur, r), 'lp', () => 110, 0.7);
  for (let i = 0; i < out.length; i++) out[i] += tail[i] * 2.2 * Math.exp(-i / SR * 0.9) * (i / SR > 0.15 ? 1 : i / SR / 0.15) * power;
  return fadeEdges(out, 0.0005, 0.3);
}
function thunder(p, r) {
  const dur = clamp(P(p, 'dur', 6), 2, 14), out = buf(dur);
  const crack = svf(noiseBuf(dur, r), 'hp', () => 1200, 0.8), roll = svf(noiseBuf(dur, r), 'lp', (i) => 260 * Math.exp(-i / SR * 0.3) + 60, 0.7);
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    out[i] = crack[i] * Math.exp(-t * 20) * 0.9 + roll[i] * 2.4 * Math.exp(-t * 0.55) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.9 * t + 1));
  }
  return fadeEdges(out, 0.001, 0.5);
}
function laser(p, r) {
  const dur = clamp(P(p, 'dur', 0.5), 0.1, 2), out = buf(dur);
  let ph = 0;
  for (let i = 0; i < out.length; i++) { const t = i / out.length; ph += 2 * Math.PI * (2400 * Math.pow(1 - t, 2) + 180) / SR; out[i] = Math.sin(ph) * (1 - t); }
  return fadeEdges(out, 0.001, 0.02);
}
function coin(p, r) {
  const out = buf(0.8);
  [[1318, 0], [1760, 0.07]].forEach(([f, at]) => { for (let i = 0; i < out.length; i++) { const t = i / SR - at; if (t > 0) out[i] += Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 7) * 0.6; } });
  return fadeEdges(out, 0.001, 0.05);
}
function typing(p, r) {
  const dur = clamp(P(p, 'dur', 2), 0.5, 15), out = buf(dur);
  let t = 0.05;
  while (t < dur - 0.1) { mixInto(out, click({ soft: r() }, r), t, 0.4 + r() * 0.5); t += 0.07 + r() * 0.16; }
  return fadeEdges(out, 0.002, 0.05);
}
function camera(p, r) {
  const out = buf(0.4);
  mixInto(out, click({ soft: 0.2 }, r), 0.02, 1); mixInto(out, click({ soft: 0.6 }, r), 0.14, 0.8);
  return out;
}
function fire(p, r) {
  const dur = clamp(P(p, 'dur', 8), 1, 40), out = svf(noiseBuf(dur, r), 'lp', () => 700, 0.7);
  for (let i = 0; i < out.length; i++) out[i] *= 0.4 + 0.2 * Math.sin(2 * Math.PI * 0.7 * i / SR);
  const n = Math.round(dur * 30);
  for (let k = 0; k < n; k++) {
    const at = r() * (dur - 0.05), a = 0.2 + r() * 0.9;
    for (let i = 0, m = Math.round(0.01 * SR); i < m; i++) { const j = Math.round(at * SR) + i; if (j < out.length) out[j] += noiseSample(r) * Math.exp(-i / SR * 400) * a; }
  }
  return fadeEdges(out, 0.4, 0.6);
}
function bubble(p, r) {
  const dur = clamp(P(p, 'dur', 2), 0.3, 10), out = buf(dur), n = Math.round(dur * 5);
  for (let k = 0; k < n; k++) {
    const at = r() * (dur - 0.2), f = 300 + r() * 600, a = 0.3 + r() * 0.5;
    for (let i = 0, m = Math.round(0.12 * SR); i < m; i++) { const j = Math.round(at * SR) + i; const t = i / SR; if (j < out.length) out[j] += Math.sin(2 * Math.PI * (f + 1600 * t) * t) * Math.exp(-t * 28) * a; }
  }
  return fadeEdges(out, 0.003, 0.1);
}
/** भीड़ की गुनगुनाहट: कई "आवाज़ों" (बोली जैसे सुर वाला शोर, अक्षरों की लय में); असली बोली नहीं */
function murmur(p, r) {
  const dur = clamp(P(p, 'dur', 10), 2, 60), voices = clamp(Math.round(P(p, 'voices', 6)), 2, 14), out = buf(dur);
  for (let v = 0; v < voices; v++) {
    const f1 = 350 + r() * 450, f2 = 1100 + r() * 900, rate = 3 + r() * 3, ph = r() * 6.28, ph2 = r() * 6.28, slow = 0.15 + r() * 0.25;
    const n = noiseBuf(dur, r);
    const a = svf(n, 'bp', () => f1, 4), b = svf(n, 'bp', () => f2, 5);
    for (let i = 0; i < out.length; i++) {
      const t = i / SR;
      const syl = Math.max(0, Math.sin(2 * Math.PI * rate * t + ph)) * Math.max(0, 0.3 + Math.sin(2 * Math.PI * slow * t + ph2));
      out[i] += (a[i] + 0.6 * b[i]) * syl;
    }
  }
  return fadeEdges(out, 0.6, 0.8);
}
function footsteps(p, r) {
  const dur = clamp(P(p, 'dur', 5), 1, 30), pace = clamp(P(p, 'pace', 1.8), 0.6, 4), rough = clamp(P(p, 'rough', 0.7), 0, 1), out = buf(dur);
  let t = 0.1, k = 0;
  while (t < dur - 0.3) {
    const len = 0.22, st = buf(len);
    const nz = svf(noiseBuf(len, r), rough > 0.5 ? 'bp' : 'lp', () => (rough > 0.5 ? 1800 : 500), 0.9);
    for (let i = 0; i < st.length; i++) {
      const tt = i / SR;
      st[i] = nz[i] * Math.exp(-tt * (rough > 0.5 ? 22 : 30)) * (0.6 + 0.4 * rough) + Math.sin(2 * Math.PI * (70 + r() * 20) * tt) * Math.exp(-tt * 35) * (1 - rough * 0.6) * 0.8;
    }
    mixInto(out, st, t, (k % 2 ? 0.8 : 1) * (0.8 + r() * 0.25));
    t += (1 / pace) * (0.88 + r() * 0.24); k++;
  }
  return fadeEdges(out, 0.01, 0.1);
}
/** धीमा ढोल (dhol/tom जैसा): ऊँचाई freq, धड़कन bpm */
function drum(p, r) {
  const dur = clamp(P(p, 'dur', 6), 1, 30), bpm = clamp(P(p, 'bpm', 56), 30, 140), f0 = clamp(P(p, 'freq', 85), 50, 220), out = buf(dur), gap = 60 / bpm;
  let k = 0;
  for (let t = 0.05; t < dur - 0.4; t += gap, k++) {
    const hit = buf(0.7), nz = svf(noiseBuf(0.7, r), 'bp', () => 900, 1), accent = k % 4 === 0 ? 1 : (k % 2 === 0 ? 0.75 : 0.55);
    let ph = 0;
    for (let i = 0; i < hit.length; i++) { const tt = i / SR; ph += 2 * Math.PI * (f0 * 0.62 + f0 * 0.5 * Math.exp(-tt * 20)) / SR; hit[i] = Math.sin(ph) * Math.exp(-tt * 7) + nz[i] * Math.exp(-tt * 45) * 0.5 + Math.sin(2 * Math.PI * f0 * 2.2 * tt) * Math.exp(-tt * 14) * 0.25; }
    mixInto(out, hit, t, accent);
  }
  return fadeEdges(out, 0.003, 0.2);
}
/** शंख / सींग: धीमी शुरुआत वाला गहरा सुर */
function conch(p, r) {
  const dur = clamp(P(p, 'dur', 3), 1, 10), f0 = clamp(P(p, 'freq', 196), 90, 440), out = buf(dur);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR, x = t / dur;
    const env = Math.min(1, t / 0.35) * (x > 0.7 ? Math.max(0, 1 - (x - 0.7) / 0.3) : 1);
    ph += 2 * Math.PI * (f0 * (1 + 0.012 * Math.sin(2 * Math.PI * 5 * t) + 0.04 * Math.exp(-t * 6))) / SR;
    let v = 0; for (let h = 1; h <= 9; h++) v += Math.sin(ph * h) / (h * 0.8);
    out[i] = v * env;
  }
  const f = svf(out, 'lp', (i) => 900 + 1500 * Math.min(1, i / SR / 0.6), 0.9);
  const nz = svf(noiseBuf(dur, r), 'bp', () => 900, 1);
  for (let i = 0; i < f.length; i++) f[i] += nz[i] * 0.12 * (out[i] !== 0 ? 1 : 0);
  return fadeEdges(f, 0.02, 0.2);
}
/** तार का तोड़ा हुआ सुर (वीणा/सितार जैसा सादा अंदाज़) */
function pluck(p, r) {
  const dur = clamp(P(p, 'dur', 2.2), 0.4, 8), f0 = clamp(P(p, 'freq', 220), 60, 1200), N = Math.max(2, Math.round(SR / f0)), out = buf(dur);
  const line = new Float32Array(N);
  for (let i = 0; i < N; i++) line[i] = noiseSample(r);
  let idx = 0, prev = 0;
  for (let i = 0; i < out.length; i++) {
    const v = line[idx]; out[i] = v;
    line[idx] = 0.4985 * (v + prev) * 0.5 * 2; prev = v; idx = (idx + 1) % N;
  }
  for (let i = 0; i < out.length; i++) out[i] *= Math.exp(-i / SR * 0.5);
  return fadeEdges(out, 0.001, 0.1);
}
function flute(p, r) {
  const dur = clamp(P(p, 'dur', 2.5), 0.4, 10), f0 = clamp(P(p, 'freq', 523), 200, 1400), out = buf(dur);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR, env = Math.min(1, t / 0.12) * Math.max(0, Math.min(1, (dur - t) / 0.25));
    ph += 2 * Math.PI * f0 * (1 + 0.008 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, t / 0.4)) / SR;
    out[i] = (Math.sin(ph) + 0.15 * Math.sin(2 * ph) + 0.05 * Math.sin(3 * ph) + noiseSample(r) * 0.05) * env;
  }
  return out;
}

const SFX = {
  whoosh, swish: (p, r) => whoosh(Object.assign({ dur: 0.5 }, p), r), impact, boom: impact, riser, swell: riser,
  click, tick: (p, r) => click(Object.assign({ soft: 0.2 }, p), r), pop, thud, step: thud,
  wind, waves, rain, kick, snare, hat, clap, bell, sparkle, rumble, drone, heartbeat,
  creak, scrape, splash, glass, explosion, thunder, laser, coin, typing, camera, fire, bubble, murmur, footsteps,
  drum, conch, horn: conch, pluck, flute,
};
/** AI को दिखाने के लिए: हर आवाज़ क्या है, किसके लिए ठीक और कौन से अंक चलते हैं */
const KIND_DOC = {
  whoosh: 'fast pass-by / transition (dur, bright 0-1, dir=1 rising|-1 falling)', swish: 'short whoosh for small movements (dur, bright)',
  impact: 'deep hit/boom for a key moment (dur, power 0-1)', explosion: 'big blast with long rumble tail, e.g. meteor/bomb hit (dur, power 0-1)',
  thunder: 'crack + long rolling rumble (dur)', riser: 'tension build-up that peaks at its end (dur, bright)',
  click: 'soft UI/tap click (soft 0-1)', tick: 'sharper tick', pop: 'bubble pop / small soft hit', thud: 'dull knock or heavy footfall', step: 'same as thud',
  footsteps: 'walking steps in sequence (dur, pace steps/s, rough 0=hard floor..1=sand/gravel)', typing: 'keyboard typing (dur)', camera: 'camera shutter',
  wind: 'wind bed, loops well (dur, gust 0-1)', waves: 'sea waves bed (dur, period s)', rain: 'rain bed (dur, heavy 0-1)', fire: 'crackling fire bed (dur)',
  rumble: 'low rumble bed (dur)', drone: 'low tonal bed (dur, freq Hz)', murmur: 'distant crowd murmur, NOT real speech (dur, voices 2-14)',
  creak: 'wood/rope creak (dur)', scrape: 'dragging/scraping (dur)', splash: 'water splash (dur)', bubble: 'water bubbles (dur)', glass: 'glass ting/shatter-ish (freq, dur)',
  kick: 'drum kick', snare: 'drum snare', hat: 'hi-hat (open=1 for open)', clap: 'hand clap', drum: 'slow ritual/tom drum pattern (dur, bpm, freq Hz)',
  bell: 'bell/gong tone (freq Hz, dur)', conch: 'conch/horn blast (freq Hz, dur)', horn: 'same as conch', pluck: 'plucked string note like veena/sitar-ish (freq Hz, dur)',
  flute: 'breathy flute note (freq Hz, dur)', sparkle: 'magic glitter (dur)', coin: 'coin/reward ding', laser: 'sci-fi zap (dur)', heartbeat: 'heartbeat (dur, bpm)',
};
const KINDS = Object.keys(SFX);
const LOOPY = { wind: 1, waves: 1, rain: 1, rumble: 1, drone: 1, fire: 1, murmur: 1, bubble: 1 };

function makeSfx(kind, params, seed) {
  const k = String(kind || '').toLowerCase();
  if (!SFX[k]) throw new Error('यह आवाज़ बनाना नहीं आता: ' + kind + ' (आती हैं: ' + KINDS.join(', ') + ')');
  const r = rng(P(params, 'seed', seed != null ? seed : 12345));
  const x = normalize(SFX[k](params || {}, r), 0.9);
  return { samples: x, sr: SR, loopy: !!LOOPY[k] };
}

// ---------- file-name encoding ----------
const num = (v) => String(Math.round(v * 100) / 100);

/** "SYNTH:whoosh dur=1.2 bright=0.7" -> {kind, params} or null */
function parseSynthToken(tok) {
  const m = String(tok || '').trim().match(/^synth\s*[:：]\s*([a-z0-9]+)\s*(.*)$/i);
  if (!m) return null;
  const params = {};
  m[2].split(/[\s,]+/).filter(Boolean).forEach((kv) => {
    const q = kv.match(/^([a-z]+)\s*=\s*(-?[\d.]+|up|down)$/i);
    if (q) params[q[1].toLowerCase()] = q[2] === 'up' ? 1 : q[2] === 'down' ? -1 : parseFloat(q[2]);
  });
  return { kind: m[1].toLowerCase(), params };
}
function synthFileName(kind, params) {
  const keys = Object.keys(params || {}).sort();
  return 'synth_' + kind + keys.map((k) => '_' + k + num(params[k])).join('') + '.wav';
}
function isSynthName(name) { return /^synth_[a-z0-9]+(_[a-z]+-?[\d.]+)*\.(wav|mp3)$/i.test(String(name || '')); }
function parseSynthName(name) {
  if (!isSynthName(name)) return null;
  const parts = String(name).replace(/\.[a-z0-9]+$/i, '').split('_').slice(1);
  const kind = parts.shift().toLowerCase();
  const params = {};
  parts.forEach((x) => { const m = x.match(/^([a-z]+)(-?[\d.]+)$/i); if (m) params[m[1].toLowerCase()] = parseFloat(m[2]); });
  return { kind, params };
}
/** A cue's file column may hold a SYNTH token; turn it into the plain file name the library understands. */
function canonicalFileToken(tok) {
  const s = parseSynthToken(tok);
  return s ? synthFileName(s.kind, s.params) : tok;
}

// ---------- music ----------
const NOTE_BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const QUAL = {
  '': [0, 4, 7], maj: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
  dim: [0, 3, 6], aug: [0, 4, 8], sus4: [0, 5, 7], sus2: [0, 2, 7], add9: [0, 4, 7, 14], m9: [0, 3, 7, 10, 14], '6': [0, 4, 7, 9], m6: [0, 3, 7, 9],
};
/** "Am7" -> {root: 9, tones: [0,3,7,10]} (root as pitch class) */
function parseChord(sym) {
  const m = String(sym || '').trim().match(/^([A-Ga-g])([#b♯♭]?)([a-zA-Z0-9]*)(?:\/([A-Ga-g][#b]?))?$/);
  if (!m) return null;
  let root = NOTE_BASE[m[1].toUpperCase()];
  if (m[2] === '#' || m[2] === '♯') root += 1;
  if (m[2] === 'b' || m[2] === '♭') root -= 1;
  const q = m[3] === 'M7' ? 'maj7' : m[3];
  if (!(q in QUAL)) return null;
  return { root: ((root % 12) + 12) % 12, tones: QUAL[q].slice(), sym };
}
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

function noteInto(out, inst, hz, at, dur, vel, r) {
  const s0 = Math.round(at * SR), len = Math.round((dur + 0.7) * SR);
  const vib = inst === 'strings' || inst === 'flute';
  const harm = { pad: 6, strings: 8, piano: 9, bell: 0, flute: 3, pluck: 7, organ: 6, harp: 7 }[inst] || 6;
  const att = { pad: 0.35, strings: 0.45, piano: 0.004, flute: 0.08, pluck: 0.003, bell: 0.002, organ: 0.03, harp: 0.003 }[inst] || 0.1;
  const rel = { pad: 0.7, strings: 0.6, piano: 0.4, flute: 0.25, pluck: 0.2, bell: 0.3, organ: 0.25, harp: 0.5 }[inst] || 0.4;
  const decay = { piano: 1.6, pluck: 4.5, bell: 1.1, harp: 1.1 }[inst] || 0;
  const ph0 = r() * 6.28, vrate = 5 + r();
  for (let i = 0; i < len; i++) {
    const j = s0 + i;
    if (j >= out.length) break;
    const t = i / SR;
    let env = t < att ? t / att : 1;
    if (t > dur) env *= Math.max(0, 1 - (t - dur) / rel);
    if (decay) env *= Math.exp(-t * decay) * (t > dur ? 1 : 1);
    if (env <= 0) continue;
    let ph = 2 * Math.PI * hz * t + ph0;
    if (vib) ph += 0.012 * Math.sin(2 * Math.PI * vrate * t) * (hz / 220) * Math.min(1, t / 0.5) * 2 * Math.PI * 0.5;
    let v = 0;
    if (inst === 'bell') {
      v = Math.sin(ph) + 0.5 * Math.sin(ph * 2.76) * Math.exp(-t * 1.5) + 0.25 * Math.sin(ph * 5.4) * Math.exp(-t * 3);
    } else if (inst === 'flute') {
      v = Math.sin(ph) + 0.18 * Math.sin(ph * 2) + 0.06 * Math.sin(ph * 3) + (r() * 2 - 1) * 0.03;
    } else {
      for (let h = 1; h <= harm; h++) {
        const a = inst === 'piano' || inst === 'pluck' || inst === 'harp' ? Math.exp(-(h - 1) * 0.5) * Math.exp(-t * (h - 1) * 0.9) : 1 / h;
        v += Math.sin(ph * h) * a;
      }
    }
    out[j] += v * env * vel;
  }
}

/**
 * @param {object} sc {name,bpm,chords:[sym],inst,pattern,len,bass,melody,drums,seed,beats}
 * pattern: pad | arp | pulse | pluck ; inst: pad | strings | piano | pluck | bell | flute ; drums: none | soft | beat
 */
function renderScore(sc) {
  const bpm = clamp(Number(sc.bpm) || 80, 40, 200);
  const chords = (sc.chords || []).map(parseChord).filter(Boolean);
  if (!chords.length) throw new Error('chords समझ नहीं आए, जैसे: Am F C G');
  const beat = 60 / bpm, beatsPer = clamp(Number(sc.beats) || 4, 2, 8), bar = beat * beatsPer;
  const len = clamp(Number(sc.len) || Math.max(20, chords.length * bar * 2), 4, 240);
  const r = rng(Number(sc.seed) || 777);
  const inst = String(sc.inst || 'pad').toLowerCase();
  const pattern = String(sc.pattern || (inst === 'pad' || inst === 'strings' ? 'pad' : 'arp')).toLowerCase();
  const out = new Float32Array(Math.round((len + 1.2) * SR));
  const bars = Math.ceil(len / bar);
  let lastMel = 72;
  for (let b = 0; b < bars; b++) {
    const ch = chords[b % chords.length];
    const t0 = b * bar;
    const base = 48 + ch.root; // C3 region
    const tones = ch.tones.map((x) => base + x);
    const hi = tones.map((m) => m + 12);
    if (pattern === 'pad') {
      tones.concat([hi[0]]).forEach((m, k) => noteInto(out, inst, midiHz(m), t0, bar * 0.98, 0.16 - k * 0.012, r));
    } else if (pattern === 'pulse') {
      for (let k = 0; k < beatsPer; k++) tones.forEach((m) => noteInto(out, inst, midiHz(m + 12), t0 + k * beat, beat * 0.8, 0.1, r));
    } else if (pattern === 'broken') { // टूटे सुर: नीचे से ऊपर, हर beat पर एक
      for (let k = 0; k < beatsPer; k++) noteInto(out, inst, midiHz(hi[k % hi.length]), t0 + k * beat, beat * 1.4, 0.15, r);
    } else if (pattern === 'waltz') { // बास + दो हल्के chord
      noteInto(out, inst, midiHz(tones[0]), t0, beat * 0.9, 0.17, r);
      for (let k = 1; k < beatsPer; k++) tones.slice(1).forEach((m) => noteInto(out, inst, midiHz(m + 12), t0 + k * beat, beat * 0.7, 0.09, r));
    } else { // arp / pluck: 8th notes up and down
      const seq = hi.concat(hi.slice(1, -1).reverse());
      for (let k = 0; k < beatsPer * 2; k++) noteInto(out, inst, midiHz(seq[k % seq.length]), t0 + k * beat / 2, beat * 0.9, 0.14, r);
    }
    if (sc.bass !== 0 && sc.bass !== '0') {
      noteInto(out, 'pluck', midiHz(36 + ch.root), t0, beat * 1.8, 0.22, r);
      if (beatsPer >= 4) noteInto(out, 'pluck', midiHz(36 + ch.root + (ch.tones[2] === 7 ? 7 : 0)), t0 + beat * 2, beat * 1.5, 0.17, r);
    }
    if (Number(sc.melody) > 0) {
      const scale = ch.tones.concat(ch.tones.map((x) => x + 12)).map((x) => 60 + ch.root + x);
      let t = 0;
      while (t < beatsPer) {
        const dl = r() < 0.5 ? 1 : 2;
        if (r() < 0.78) {
          let best = scale[0];
          scale.forEach((m) => { if (Math.abs(m - lastMel) < Math.abs(best - lastMel) && (r() < 0.8 || m !== lastMel)) best = m; });
          lastMel = r() < 0.3 ? scale[Math.floor(r() * scale.length)] : best;
          noteInto(out, inst === 'pad' ? 'bell' : inst === 'strings' ? 'flute' : 'bell', midiHz(lastMel + 12), t0 + t * beat, dl * beat * 0.9, 0.11, r);
        }
        t += dl;
      }
    }
    const dr = String(sc.drums || 'none').toLowerCase();
    if (dr !== 'none' && !(Number(sc.build) > 0 && b < bars / 2)) { // build=1: ढोल बीच के बाद आता है
      const kk = kick(null, r), hh = hat(null, r), sn = snare(null, r);
      for (let k = 0; k < beatsPer; k++) {
        if (k % 2 === 0) mixInto(out, kk, t0 + k * beat, dr === 'beat' ? 0.7 : 0.35);
        if (dr === 'beat' && k % 2 === 1) mixInto(out, sn, t0 + k * beat, 0.4);
        mixInto(out, hh, t0 + k * beat + beat / 2, dr === 'beat' ? 0.3 : 0.14);
        if (dr === 'beat') mixInto(out, hh, t0 + k * beat, 0.18);
      }
    }
  }
  const x = out.subarray(0, Math.round(len * SR));
  const y = new Float32Array(x);
  // gentle soft-clip so stacked notes never harshly clip
  if (Number(sc.build) > 0) for (let i = 0; i < y.length; i++) y[i] *= 0.45 + 0.55 * (i / y.length); // धीरे-धीरे उठता हुआ
  for (let i = 0; i < y.length; i++) y[i] = Math.tanh(y[i] * 1.4);
  fadeEdges(y, 0.05, Math.min(1.5, len * 0.15));
  normalize(y, 0.85);
  return { samples: y, sr: SR };
}

/**
 * "SCORE calm_piano | bpm=72 | chords=Am F C G | inst=piano | pattern=arp | len=40 | drums=none"
 * @returns {{name:string, bpm, chords:string[], ...}|null}
 */
function parseScoreLine(rest) {
  const parts = String(rest).split('|').map((x) => x.trim());
  const name = parts.shift().replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_');
  if (!name) return null;
  const sc = { name };
  parts.forEach((kv) => {
    const m = kv.match(/^([a-z]+)\s*=\s*(.+)$/i);
    if (!m) return;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'chords') sc.chords = v.split(/[\s,>-]+/).filter(Boolean);
    else if (['bpm', 'len', 'seed', 'melody', 'bass', 'beats', 'build'].includes(k)) sc[k] = parseFloat(v);
    else sc[k] = v.toLowerCase();
  });
  return sc;
}

// ---------- WAV / base64 ----------
function toWav(samples, sr) {
  const n = samples.length, bytes = new Uint8Array(44 + n * 2), dv = new DataView(bytes.buffer);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.round(clamp(samples[i], -1, 1) * 32767), true);
  return bytes;
}
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function toBase64(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    parts.push(B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < bytes.length ? B64[c & 63] : '='));
  }
  return parts.join('');
}

module.exports = {
  SR, KINDS, KIND_DOC, makeSfx, renderScore, parseChord, parseScoreLine,
  parseSynthToken, synthFileName, isSynthName, parseSynthName, canonicalFileToken,
  toWav, toBase64,
};
