// Syncora — पूरा ऐप एक ही फ़ाइल में। हर हिस्सा "═══ नाम ═══" वाली लाइन से शुरू होता है।
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StatusBar, AppState, ActivityIndicator, Alert, PermissionsAndroid, Platform, TextInput, ScrollView, StyleSheet, Image, Modal, KeyboardAvoidingView, Switch, Linking, BackHandler, Pressable, PanResponder } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import BackgroundService from 'react-native-background-actions';
import * as Clipboard from 'expo-clipboard';
import * as MediaLibrary from 'expo-media-library';
import { Ionicons } from '@expo/vector-icons';
import { captureRef } from 'react-native-view-shot';
import { FFmpegKit, FFprobeKit, ReturnCode } from '@nikhil-cephei/ffmpeg-kit-react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';

// ═══════════ background ═══════════
const __background = (() => {
// पृष्ठभूमि में काम चलता रहे: जब तक कोई भारी काम (मिक्स, रेंडर, विश्लेषण) चल रहा है, Android की "foreground service"
// चालू रहती है (नोटिफ़िकेशन दिखता है), ताकि आप दूसरे ऐप में जाएँ तब भी ऐप को बंद न किया जाए।
// अगर यह लाइब्रेरी इस build में न जुड़ सकी, तो build अपने आप backgroundStub.js को इसकी जगह रख देता है (ऐप फिर भी चलता है)।

const available = !(BackgroundService && BackgroundService.stub); // build न जुड़ सके तो stub लगता है

const OPTIONS = {
  taskName: 'Syncora',
  taskTitle: 'Syncora काम कर रहा है',
  taskDesc: 'वीडियो/आवाज़ पर काम चल रहा है',
  taskIcon: { name: 'ic_launcher', type: 'mipmap' },
  color: '#35e0c0',
  parameters: {},
};

let depth = 0;
let running = false;
let release = null;
let stopTimer = null;
let lastUpdate = 0;

async function ensureStarted(title) {
  if (running) return;
  running = true;
  try {
    await BackgroundService.start(async () => { await new Promise((res) => { release = res; }); }, Object.assign({}, OPTIONS, { taskDesc: title || OPTIONS.taskDesc }));
  } catch (e) {
    running = false; // सेवा शुरू नहीं हो सकी, तब भी काम सामान्य तरह चलेगा
  }
}

/** काम शुरू होने पर बुलाइए */
async function begin(title) {
  depth += 1;
  if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
  await ensureStarted(title);
}

/** काम ख़त्म होने पर बुलाइए। छोटे-छोटे काम बीच में रुकें तो सेवा बार-बार बंद/चालू नहीं होती (4 सेकंड रुककर बंद होती है) */
function end() {
  depth = Math.max(0, depth - 1);
  if (depth > 0 || stopTimer) return;
  stopTimer = setTimeout(async () => {
    stopTimer = null;
    if (depth > 0 || !running) return;
    running = false;
    try { if (release) release(); release = null; await BackgroundService.stop(); } catch (e) { /* ignore */ }
  }, 4000);
}

/** कई चरणों वाला काम: शुरू से अंत तक सेवा चालू रखता है */
async function keepAlive(title, fn) {
  await begin(title);
  try { return await fn(); } finally { end(); }
}

/** नोटिफ़िकेशन में प्रतिशत (हर डेढ़ सेकंड में एक बार) */
function progress(fraction, title) {
  if (!running) return;
  const now = Date.now();
  if (now - lastUpdate < 1500) return;
  lastUpdate = now;
  const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  BackgroundService.updateNotification({ taskDesc: (title || 'काम चल रहा है') + ' · ' + pct + '%', progressBar: { max: 100, value: pct, indeterminate: false } }).catch(() => {});
}
return { available, begin, end, keepAlive, progress };
})();

// ═══════════ theme ═══════════
const __theme = (() => {
const C = {
  bg: '#0B0E1A', card: '#151A2E', border: '#262D4A', text: '#EAF0FF', sub: '#9AA6C8',
  accent: '#35E0C2', accent2: '#7C5CFF', danger: '#FF6B7A', warn: '#FFC857', ok: '#5BE38A',
};

function Card({ children, style }) {
  return <View style={[s.card, style]}>{children}</View>;
}
function H({ children }) {
  return <Text style={s.h}>{children}</Text>;
}
function Sub({ children, style }) {
  return <Text style={[s.sub, style]}>{children}</Text>;
}
function Btn({ label, onPress, kind, disabled, small, icon }) {
  const bg = kind === 'ghost' ? 'transparent' : kind === 'danger' ? C.danger : C.accent;
  const color = kind === 'ghost' ? C.accent : '#04201B';
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.8}
      style={[s.btn, small && s.btnSmall, { backgroundColor: bg, opacity: disabled ? 0.4 : 1 },
        kind === 'ghost' && { borderWidth: 1, borderColor: C.accent }]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
        {icon ? <Ionicons name={icon} size={small ? 16 : 19} color={color} style={label ? { marginRight: 6 } : null} /> : null}
        {label ? <Text style={[s.btnText, small && { fontSize: 13 }, { color }]}>{label}</Text> : null}
      </View>
    </TouchableOpacity>
  );
}
function Chip({ label, active, onPress }) {
  return (
    <TouchableOpacity onPress={onPress} style={[s.chip, active && { backgroundColor: C.accent2, borderColor: C.accent2 }]}>
      <Text style={{ color: active ? '#fff' : C.sub, fontSize: 13 }}>{label}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14, marginBottom: 12 },
  h: { color: C.text, fontSize: 17, fontWeight: '700', marginBottom: 6 },
  sub: { color: C.sub, fontSize: 13, lineHeight: 19 },
  btn: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center', marginVertical: 4 },
  btnSmall: { paddingVertical: 7, paddingHorizontal: 12 },
  btnText: { fontWeight: '700', fontSize: 15 },
  chip: { borderWidth: 1, borderColor: C.border, borderRadius: 20, paddingVertical: 6, paddingHorizontal: 12, marginRight: 8, marginBottom: 8 },
});
return { C, Card, H, Sub, Btn, Chip };
})();

// ═══════════ synth ═══════════
const __synth = (() => {
const module = { exports: {} };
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
return module.exports;
})();

// ═══════════ cues ═══════════
const __cues = (() => {
const module = { exports: {} };
const SYNTH = __synth;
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

    const flags = String(p[11] || '').toLowerCase().split(/[\s,]+/);
    cues.push({ line: n, start, end, type, files, volumeDb, fadeIn: fade[0], fadeOut: fade[1], speed, offsetSec, from, anchor: anchor === 'peak' ? 'peak' : 'onset', fx, lock: flags.includes('lock'), mute: flags.includes('mute') });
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
    if (c.mute && !opts.includeMuted) continue;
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
      line: c.line, type: c.type, start, anchorTime: Math.max(0, c.start + c.offsetSec), end, filePath: chosen.path || null, uri: chosen.uri || null, fileName: chosen.name || chosenName,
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
return module.exports;
})();

// ═══════════ ears ═══════════
const __ears = (() => {
const module = { exports: {} };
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
  // "find": मज़बूत पल (सबसे तेज़ से 12 dB के अंदर के स्थानीय शिखर, कम से कम 0.4 s की दूरी पर)
  const cand = [];
  for (let i = Math.max(first, 1); i <= Math.min(last, sm.length - 2); i++) {
    if (sm[i] >= sm[i - 1] && sm[i] > sm[i + 1] && sm[i] >= peakDb - 12) cand.push(i);
  }
  cand.sort((a, b) => sm[b] - sm[a]);
  const keep = [];
  cand.forEach((i) => { if (keep.length < 4 && keep.every((j) => Math.abs(j - i) >= 40)) keep.push(i); });
  const moments = keep.sort((a, b) => a - b).map((i) => r2(w[i].t));
  return {
    moments,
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
  if (len >= 1 && e.moments && e.moments.length > 1) parts.push('strong moments at ' + e.moments.map((m) => r2(Math.max(0, m - e.lead)) + 's').join(', ') + ' after start (use "from" to start at one)');
  // किस काम के लिए ठीक है (AI के लिए सीधा सुझाव)
  let use = '';
  if (len >= 8) use = 'long bed: can be looped under a scene';
  else if (type === 'sfx' || len < 8) {
    const shape = len > 0 && e.peakAfterLead < len * 0.25 ? 'hit' : (e.peakAfterLead > len * 0.6 ? 'swell' : 'mid-peak');
    if (shape === 'hit') use = 'sharp hit: put the hit exactly on the visual moment (anchor=peak)';
    else if (shape === 'swell') use = 'builds up: its loudest point comes late, so let it END on the visual moment (anchor=peak)';
    else use = 'peaks in the middle: use anchor=peak to land the peak on the moment';
  }
  if (use) parts.push('-> ' + use);
  return parts.join(', ');
}

module.exports = { buildEarsArgs, buildCentroidArgs, parseEars, parseCentroid, describeEars, brightness, escFile };
return module.exports;
})();

// ═══════════ analysis ═══════════
const __analysis = (() => {
const module = { exports: {} };
/**
 * Video analysis helpers: cuts, motion, silence, frame picking, report text.
 * Everything here works on plain numbers/text, so it can be tested without a phone.
 * Motion labels are heuristics from frame-to-frame change, not real understanding of the scene.
 */
const { formatTime } = __cues;
const { describeEars } = __ears;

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
return module.exports;
})();

// ═══════════ ContactSheets ═══════════
const __ContactSheets = (() => {
const { sheetLayout, chunk } = __analysis;
const { formatTime } = __cues;

/**
 * Draws the frames as contact sheets (grid pictures, every frame labelled with its time)
 * outside the visible screen, saves each sheet as a JPG and reports the file paths.
 */
function ContactSheets({ frames, onDone, onError }) {
  const layout = sheetLayout(frames[0].w, frames[0].h);
  const sheets = chunk(frames, layout.perSheet);
  const refs = useRef([]);
  const loaded = useRef(0);
  const started = useRef(false);

  async function capture() {
    if (started.current) return;
    started.current = true;
    try {
      await new Promise((r) => setTimeout(r, 400));
      const out = [];
      for (let i = 0; i < sheets.length; i++) {
        const uri = await captureRef(refs.current[i], { format: 'jpg', quality: 0.85, result: 'tmpfile' });
        out.push(uri);
      }
      onDone(out, sheets.map((sh) => sh.map((f) => f.t)));
    } catch (e) {
      onError(e);
    }
  }
  function oneLoaded() {
    loaded.current += 1;
    if (loaded.current >= frames.length) capture();
  }
  useEffect(() => {
    // safety: if some image never reports, capture anyway after 15 seconds
    const t = setTimeout(capture, 15000);
    return () => clearTimeout(t);
  }, []);

  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: -9000, top: 0 }}>
      {sheets.map((sh, si) => (
        <View
          key={si}
          collapsable={false}
          ref={(r) => { refs.current[si] = r; }}
          style={{ width: layout.cols * (layout.cellW + 2), backgroundColor: '#000', flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 }}
        >
          {sh.map((f, fi) => (
            <View key={fi} style={{ width: layout.cellW, height: layout.cellH, margin: 1 }}>
              <Image
                source={{ uri: f.uri }}
                style={{ width: layout.cellW, height: layout.cellH }}
                resizeMode="cover"
                onLoad={oneLoaded}
                onError={oneLoaded}
              />
              <View style={{ position: 'absolute', left: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.75)', paddingHorizontal: 6, paddingVertical: 2 }}>
                <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>{formatTime(f.t)}</Text>
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
return { default: ContactSheets };
})();

// ═══════════ LongText ═══════════
const __LongText = (() => {
// लंबा टेक्स्ट (transcript, cue sheet): स्क्रीन पर छोटा बॉक्स; फुल स्क्रीन में पूरा दिखता है और वहीं बदल सकते हैं।

const { C } = __theme;

const hit = { top: 10, bottom: 10, left: 10, right: 10 };

function LongText({ title, value, onChange, placeholder, mono }) {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const text = String(value || '');
  const lines = text.trim() ? text.trim().split(/\r?\n/).length : 0;
  const font = mono ? { fontFamily: 'monospace', fontSize: 12 } : { fontSize: 14 };

  const show = () => { setDraft(text); setOpen(true); };
  const done = () => { if (draft !== text) onChange(draft); setOpen(false); };
  const paste = async () => { const t = await Clipboard.getStringAsync(); if (t) setDraft(draft.trim() ? draft.replace(/\s+$/, '') + '\n' + t : t); };
  const icon = (name, onPress, color) => (
    <TouchableOpacity onPress={onPress} hitSlop={hit} style={{ paddingHorizontal: 10 }}><Ionicons name={name} size={23} color={color || C.text} /></TouchableOpacity>
  );

  return (
    <View style={{ marginTop: 8 }}>
      <TouchableOpacity onPress={show} activeOpacity={0.8} style={{ borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10 }}>
        <Text numberOfLines={3} style={Object.assign({ color: text ? C.text : C.sub, height: 54, lineHeight: 18 }, font)}>{text || placeholder}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
          <Text style={{ color: C.sub, fontSize: 11 }}>{lines} lines</Text>
          <Ionicons name="expand" size={18} color={C.accent} />
        </View>
      </TouchableOpacity>
      <Modal visible={open} animationType="slide" onRequestClose={done}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, height: 52 }}>
            {icon('close', () => setOpen(false))}
            <Text style={{ color: C.text, fontSize: 16, fontWeight: '800', flex: 1 }} numberOfLines={1}>{title}</Text>
            {icon('clipboard', paste)}
            {icon('copy', () => Clipboard.setStringAsync(draft))}
            {icon('trash', () => setDraft(''))}
            {icon('checkmark', done, C.accent)}
          </View>
          <TextInput
            value={draft} onChangeText={setDraft} multiline autoCapitalize="none" autoCorrect={false} placeholder={placeholder} placeholderTextColor={C.sub}
            style={Object.assign({ flex: 1, color: C.text, padding: 12, textAlignVertical: 'top' }, font)}
          />
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
return { default: LongText };
})();

// ═══════════ ffmpeg ═══════════
const __ffmpeg = (() => {
// The ONLY file that talks to FFmpeg. FFmpegKit was retired in 2025, so the package name may need to change.
// This default is a maintained fork with the same API as ffmpeg-kit-react-native (not tested by the author).
// If you pick another fork, change just this import line:

const BG = __background;

/** Run ffmpeg with an argument array (no shell, so no quoting problems). */
async function run(args, opts) {
  const o = opts || {};
  await BG.begin(o.label || 'वीडियो/आवाज़ पर काम चल रहा है'); // पृष्ठभूमि में भी चलता रहे
  try { return await runInner(args, o); } finally { BG.end(); }
}

function runInner(args, o) {
  return new Promise((resolve) => {
    let keep = [];
    let tail = [];
    FFmpegKit.executeWithArgumentsAsync(
      args,
      async (session) => {
        const rc = await session.getReturnCode();
        resolve({ ok: ReturnCode.isSuccess(rc), logs: keep.concat(tail).join('\n') });
      },
      (log) => {
        const m = String(log.getMessage());
        m.split(/\r?\n/).forEach((line) => {
          if (!line) return;
          if (/silence_(start|end)/.test(line)) keep.push(line);
          else { tail.push(line); if (tail.length > 60) tail.shift(); }
        });
      },
      (stats) => {
        if (o.onProgress && o.durationSec) {
          const t = stats.getTime() / 1000;
          if (t >= 0) { o.onProgress(Math.min(1, t / o.durationSec)); BG.progress(Math.min(1, t / o.durationSec), o.label); }
        }
      }
    );
  });
}

function parseRate(r) {
  if (!r) return null;
  const [a, b] = String(r).split('/').map(Number);
  return b ? a / b : a;
}

async function probe(path) {
  const session = await FFprobeKit.getMediaInformation(path);
  const info = session.getMediaInformation();
  if (!info) throw new Error('यह वीडियो पढ़ी नहीं जा सकी');
  const duration = parseFloat(info.getDuration());
  const streams = info.getStreams() || [];
  const v = streams.find((s) => s.getType() === 'video');
  const a = streams.find((s) => s.getType() === 'audio');
  let width = v ? v.getWidth() : null;
  let height = v ? v.getHeight() : null;
  let fps = null;
  if (v) {
    fps = parseRate(v.getAverageFrameRate());
    // phone videos are often stored sideways with a rotation flag
    try {
      const props = v.getAllProperties ? v.getAllProperties() : {};
      const side = (props.side_data_list || []).find((x) => x.rotation !== undefined);
      const rot = Math.abs(Number((props.tags && props.tags.rotate) || (side && side.rotation) || 0)) % 180;
      if (rot === 90) { const t = width; width = height; height = t; }
    } catch (e) { /* ignore */ }
  }
  if (!(duration > 0)) throw new Error('वीडियो की लंबाई पता नहीं चली');
  return { duration, width, height, fps, hasAudio: !!a };
}
return { run, probe };
})();

// ═══════════ fs ═══════════
const __fs = (() => {
// All file-system access lives here so it is easy to adapt when Expo changes its API.
// Uses the classic API. In Expo SDK 54+ it is imported from 'expo-file-system/legacy'.
// On SDK 53 or older change the import to: import * as FileSystem from 'expo-file-system';

const docDir = FileSystem.documentDirectory;
const cacheDir = FileSystem.cacheDirectory;

/** file:///a/b%20c.mp4 -> /a/b c.mp4  (ffmpeg wants a plain path) */
function toPath(uri) {
  const p = String(uri).replace(/^file:\/\//, '');
  try { return decodeURIComponent(p); } catch (e) { return p; }
}
function toUri(path) {
  return /^file:\/\//.test(path) ? path : 'file://' + path;
}

async function exists(uri) {
  const i = await FileSystem.getInfoAsync(uri);
  return i.exists;
}
async function ensureDir(uri) {
  const i = await FileSystem.getInfoAsync(uri);
  if (!i.exists) await FileSystem.makeDirectoryAsync(uri, { intermediates: true });
}
async function readText(uri) {
  return FileSystem.readAsStringAsync(uri);
}
async function writeText(uri, text) {
  return FileSystem.writeAsStringAsync(uri, text);
}
async function readJson(uri, fallback) {
  try {
    if (!(await exists(uri))) return fallback;
    return JSON.parse(await readText(uri));
  } catch (e) { return fallback; }
}
async function writeJson(uri, obj) {
  return writeText(uri, JSON.stringify(obj));
}
async function copy(from, to) {
  return FileSystem.copyAsync({ from, to });
}
async function download(url, to) {
  const r = await FileSystem.downloadAsync(url, to);
  if (r.status && r.status >= 400) throw new Error('डाउनलोड नहीं हुआ (' + r.status + ')');
  return r.uri;
}
async function remove(uri) {
  try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch (e) { /* ignore */ }
}

async function readBase64(uri) {
  return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
}
async function writeBase64(uri, b64) {
  return FileSystem.writeAsStringAsync(uri, b64, { encoding: FileSystem.EncodingType.Base64 });
}
async function copyAny(from, to) {
  return FileSystem.copyAsync({ from, to });
}
const SAF = FileSystem.StorageAccessFramework;
return { docDir, cacheDir, toPath, toUri, exists, ensureDir, readText, writeText, readJson, writeJson, copy, download, remove, readBase64, writeBase64, copyAny, SAF };
})();

// ═══════════ folder ═══════════
const __folder = (() => {
// "ऑडियो फ़ोल्डर": फ़ोन का वह फ़ोल्डर जो आप एक बार चुनते हैं। ऐप उसमें आवाज़ें पढ़ता और नई आवाज़ें सेव करता है।
// Android का Storage Access Framework इस्तेमाल होता है (content:// पते), इसलिए मिक्स से पहले फ़ाइलें cache में कॉपी की जाती हैं।
const { docDir, cacheDir, ensureDir, readJson, writeJson, readBase64, writeBase64, copyAny, remove, toPath, SAF } = __fs;

const SETTINGS = docDir + 'syncora/settings.json';
const AUDIO = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|wma)$/i;
const MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/x-wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.opus': 'audio/ogg' };

async function getFolderUri() {
  const s = await readJson(SETTINGS, {});
  return s.folderUri || null;
}
async function setFolderUri(uri) {
  await ensureDir(docDir + 'syncora/');
  const s = await readJson(SETTINGS, {});
  s.folderUri = uri;
  await writeJson(SETTINGS, s);
}

/** content://…/document/primary%3AMusic%2FSyncora%2Fwhoosh.wav -> whoosh.wav */
function nameFromUri(uri) {
  let s = String(uri);
  try { s = decodeURIComponent(s); } catch (e) { /* keep */ }
  const last = s.split('?')[0].split('/').pop() || '';
  return last.includes(':') ? last.split(':').pop() : last;
}
function folderLabel(uri) {
  if (!uri) return '';
  let s = String(uri);
  try { s = decodeURIComponent(s); } catch (e) { /* keep */ }
  const m = s.match(/tree\/(.+?)(\/document\/.*)?$/);
  return (m ? m[1] : s).replace(/^primary:/, 'आंतरिक संग्रह/');
}

/** Opens Android's folder picker. Returns the folder uri or null. */
async function pickFolder() {
  const r = await SAF.requestDirectoryPermissionsAsync();
  if (!r.granted) return null;
  await setFolderUri(r.directoryUri);
  return r.directoryUri;
}

/** Audio files directly inside the folder: [{uri, name}] */
async function scanFolder(dirUri) {
  const uris = await SAF.readDirectoryAsync(dirUri);
  return uris.map((u) => ({ uri: u, name: nameFromUri(u) })).filter((f) => AUDIO.test(f.name));
}

/** Copies a (cache) file into the folder. Returns the new file's uri. */
async function saveToFolder(dirUri, name, srcUri) {
  const m = String(name).match(/\.[A-Za-z0-9]{2,4}$/);
  const ext = m ? m[0].toLowerCase() : '.mp3';
  const base = m ? String(name).slice(0, -m[0].length) : String(name);
  const uri = await SAF.createFileAsync(dirUri, base, MIME[ext] || 'audio/mpeg');
  await writeBase64(uri, await readBase64(srcUri));
  return uri;
}

async function deleteUri(uri) {
  await remove(uri);
}

const STAGE = cacheDir + 'syncora_stage/';
async function clearStage() { await remove(STAGE); }

/** Folder files can't be given to ffmpeg directly; copy to cache and return a plain path. */
async function stageFile(uri, name) {
  await ensureDir(STAGE);
  const safe = String(name).replace(/[^A-Za-z0-9._-]+/g, '_') || 'sound.mp3';
  const dest = STAGE + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) + '_' + safe;
  await copyAny(uri, dest);
  return toPath(dest);
}
return { getFolderUri, nameFromUri, folderLabel, pickFolder, scanFolder, saveToFolder, deleteUri, clearStage, stageFile };
})();

// ═══════════ library ═══════════
const __library = (() => {
const { docDir, cacheDir, ensureDir, readJson, writeJson, copy, download, remove, toPath, exists } = __fs;
const Folder = __folder;

const ROOT = docDir + 'syncora/';
const DIR = ROOT + 'library/';
const INDEX = ROOT + 'library.json';   // ऐप के अपने अंदर रखी (पुरानी) आवाज़ें
const META = ROOT + 'foldermeta.json'; // फ़ोल्डर की आवाज़ों की जानकारी (प्रकार, credit, licence)
const EARS = ROOT + 'earsmeta.json';   // नापी हुई जानकारी (कब शुरू, सबसे तेज़ पल, चमक), नाम से

let scanError = '';
function getScanError() { return scanError; }

function sanitizeName(name) {
  return String(name || 'sound').trim().replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^_+|_+$/g, '') || 'sound';
}
function extOf(name) {
  const m = String(name || '').match(/\.([A-Za-z0-9]{2,4})$/);
  return m ? '.' + m[1].toLowerCase() : '';
}
function guessType(name) {
  const n = String(name).toLowerCase();
  if (/(music|bgm|song|track|loop|piano|guitar|beat|score|theme)/.test(n)) return 'music';
  if (/(amb|wind|rain|forest|crowd|room|atmos|night|ocean|river|city)/.test(n)) return 'ambience';
  return 'sfx';
}

/**
 * पूरी सूची = चुने हुए फ़ोल्डर की आवाज़ें + ऐप के अंदर की (पुरानी) आवाज़ें।
 * हर बार फ़ोल्डर दोबारा पढ़ा जाता है, इसलिए बाहर से डाली फ़ाइलें भी दिखती हैं।
 */
async function loadLibrary() {
  await ensureDir(DIR);
  const priv = await readJson(INDEX, []);
  let folderItems = [];
  scanError = '';
  const dir = await Folder.getFolderUri();
  if (dir) {
    try {
      const files = await Folder.scanFolder(dir);
      const meta = await readJson(META, {});
      folderItems = files.map((f) => {
        const m = meta[f.name.toLowerCase()] || {};
        return {
          id: f.uri, name: f.name, uri: f.uri, path: null, inFolder: true,
          type: m.type || guessType(f.name), source: m.source || 'folder',
          creator: m.creator || '', license: m.license || '', landingUrl: m.landingUrl || '',
        };
      });
    } catch (e) {
      scanError = 'फ़ोल्डर पढ़ा नहीं जा सका। अनुमति ख़त्म हुई हो सकती है, फ़ोल्डर फिर से चुनिए।';
    }
  }
  const all = folderItems.concat(Array.isArray(priv) ? priv : []);
  const ears = await readJson(EARS, {});
  all.forEach((it) => { const e = ears[it.name.toLowerCase()]; if (e) it.ears = e; });
  return all;
}

/** नापी हुई जानकारी सेव करो (नाम से) */
async function saveEars(name, ears) {
  const all = await readJson(EARS, {});
  all[String(name).toLowerCase()] = ears;
  await ensureDir(ROOT);
  await writeJson(EARS, all);
}

async function dropEars(name) {
  const all = await readJson(EARS, {});
  if (all[String(name).toLowerCase()]) { delete all[String(name).toLowerCase()]; await writeJson(EARS, all); }
}
async function savePrivate(items) {
  await ensureDir(ROOT);
  await writeJson(INDEX, items.filter((i) => !i.inFolder));
}
async function setMeta(name, data) {
  const meta = await readJson(META, {});
  meta[String(name).toLowerCase()] = Object.assign(meta[String(name).toLowerCase()] || {}, data);
  await ensureDir(ROOT);
  await writeJson(META, meta);
}

function uniqueName(items, wanted) {
  const taken = new Set(items.map((i) => i.name.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  const ext = extOf(wanted), base = wanted.slice(0, wanted.length - ext.length);
  let k = 2;
  while (taken.has((base + '_' + k + ext).toLowerCase())) k++;
  return base + '_' + k + ext;
}

/**
 * आवाज़ जोड़ो। फ़ोल्डर चुना हो तो उसी में सेव होती है, वरना ऐप के अंदर।
 * लौटाई गई सूची की `.added` में नई जुड़ी आवाज़ है।
 * @param {object} o {uri | url, name, type?, source, creator?, license?, landingUrl?}
 */
async function addToLibrary(o) {
  await ensureDir(DIR);
  const current = await loadLibrary();
  const name = uniqueName(current, sanitizeName(o.name));
  const type = o.type || guessType(name);
  const dir = await Folder.getFolderUri();

  if (dir) {
    let src = o.uri, tmp = null;
    if (o.url) {
      tmp = cacheDir + 'syncora_dl_' + Date.now() + (extOf(name) || '.mp3');
      await download(o.url, tmp);
      src = tmp;
    }
    let uri;
    try { uri = await Folder.saveToFolder(dir, name, src); } finally { if (tmp) await remove(tmp); }
    forgetStaged(uri);
    const actual = Folder.nameFromUri(uri) || name;
    await dropEars(actual);
    await setMeta(actual, { type, source: o.source || 'user', creator: o.creator || '', license: o.license || '', landingUrl: o.landingUrl || '' });
    const all = await loadLibrary();
    all.added = all.find((i) => i.id === uri) || all.find((i) => i.name.toLowerCase() === actual.toLowerCase()) || null;
    return all;
  }

  await dropEars(name);
  const dest = DIR + name;
  if (o.url) await download(o.url, dest); else await copy(o.uri, dest);
  const item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name, path: toPath(dest), uri: dest, type,
    source: o.source || 'user',
    creator: o.creator || '', license: o.license || '', landingUrl: o.landingUrl || '',
    addedAt: Date.now(),
  };
  const priv = (await readJson(INDEX, [])).concat([item]);
  await savePrivate(priv);
  const all = await loadLibrary();
  all.added = item;
  return all;
}

async function setType(id, type) {
  const items = await loadLibrary();
  const it = items.find((x) => x.id === id);
  if (it && it.inFolder) await setMeta(it.name, { type });
  else if (it) { it.type = type; await savePrivate(items); }
  return loadLibrary();
}

async function removeFromLibrary(id) {
  const items = await loadLibrary();
  const it = items.find((x) => x.id === id);
  if (it) {
    forgetStaged(it.uri);
    if (it.inFolder) await Folder.deleteUri(it.uri);
    else { await remove(it.uri); await savePrivate(items.filter((x) => x.id !== id)); }
  }
  return loadLibrary();
}

/** मिक्स से पहले: फ़ोल्डर वाली फ़ाइलों की कॉपी cache में बनाकर ffmpeg को सीधा रास्ता देना। */
// पुरानी staged कॉपी ऐप खुलने पर एक बार साफ़ होती है; काम के बीच में नहीं (वरना साथ चल रहा दूसरा काम टूट जाता था)
const staged = {};
let stageReady = null;
function initStage() { if (!stageReady) stageReady = Folder.clearStage(); return stageReady; }
function forgetStaged(uri) { delete staged[uri]; }
async function stageCues(cues) {
  await initStage();
  const out = [];
  for (const c of cues) {
    if (c.filePath) { out.push(c); continue; }
    if (!staged[c.uri] || !(await exists('file://' + staged[c.uri]))) staged[c.uri] = await Folder.stageFile(c.uri, c.fileName);
    out.push(Object.assign({}, c, { filePath: staged[c.uri] }));
  }
  return out;
}
return { getScanError, sanitizeName, extOf, guessType, loadLibrary, saveEars, addToLibrary, setType, removeFromLibrary, initStage, stageCues };
})();

// ═══════════ projects ═══════════
const __projects = (() => {
// प्रोजेक्ट का इतिहास: हर प्रोजेक्ट अपने फ़ोल्डर में सेव होता है (वीडियो की कॉपी, चित्र, विश्लेषण, cue sheet, मिक्स की हुई वीडियो)।
// ऐप बंद हो या दूसरे ऐप में जाओ, लौटने पर वहीं से चालू होता है।
const { docDir, ensureDir, readJson, writeJson, remove, copyAny } = __fs;

const ROOT = docDir + 'syncora/projects/';
const INDEX = ROOT + 'index.json';

const DEFAULT_MIX = {
  text: '', checked: false, duck: true, normalize: true, phone: false, trim: true,
  outUri: null, showMixed: true, autoRes: [],
  rSize: '1080', rFps: 30, renderUri: null, renderLabel: '', syncSheets: null, nudge: 0.25, level: true, reportText: '', reportFlags: 0, reportRows: null, prevFlags: null, flagHistory: [], lufs: -16, loud: null,
  voiceDb: 0, voiceMute: false, denoise: false, voiceEnv: null, xSize: 'orig', xFps: null,
};
const EMPTY_PROJECT = {
  videoUri: null, videoPath: null, fileName: '', info: null, analysis: null,
  sheets: null, sheetTimes: null, universe: 'cinematic', themeNote: '', transcript: '', notes: {},
  videoMissing: false, mix: DEFAULT_MIX,
};

const isDefaultName = (n) => /^(Project|प्रोजेक्ट) \d+$/.test(String(n || ''));
function projectDir(id) { return ROOT + id + '/'; }
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

async function saveIndex(idx) {
  await ensureDir(ROOT);
  await writeJson(INDEX, idx);
  return idx;
}

async function createProject(idx, name) {
  const id = newId();
  const now = Date.now();
  const n = name || 'Project ' + (idx.projects.length + 1);
  await ensureDir(projectDir(id));
  return saveIndex({ currentId: id, projects: [{ id, name: n, createdAt: now, updatedAt: now }].concat(idx.projects) });
}

async function loadIndex() {
  await ensureDir(ROOT);
  const s = await readJson(INDEX, null);
  if (s && Array.isArray(s.projects) && s.projects.length) {
    if (!s.projects.find((p) => p.id === s.currentId)) s.currentId = s.projects[0].id;
    return s;
  }
  return createProject({ projects: [], currentId: null });
}

async function setCurrent(idx, id) { return saveIndex(Object.assign({}, idx, { currentId: id })); }

async function renameProject(idx, id, name) {
  const nm = String(name || '').trim();
  if (!nm) return idx;
  return saveIndex(Object.assign({}, idx, { projects: idx.projects.map((p) => (p.id === id ? Object.assign({}, p, { name: nm }) : p)) }));
}

async function touchProject(idx, id) {
  return saveIndex(Object.assign({}, idx, { projects: idx.projects.map((p) => (p.id === id ? Object.assign({}, p, { updatedAt: Date.now() }) : p)) }));
}

async function deleteProject(idx, id) {
  await remove(projectDir(id));
  const projects = idx.projects.filter((p) => p.id !== id);
  if (!projects.length) return createProject({ projects: [], currentId: null });
  return saveIndex({ currentId: idx.currentId === id ? projects[0].id : idx.currentId, projects });
}

async function loadProject(id) {
  const saved = await readJson(projectDir(id) + 'project.json', {});
  return Object.assign({}, EMPTY_PROJECT, saved, { mix: Object.assign({}, DEFAULT_MIX, saved.mix || {}) });
}

async function saveProject(id, project) {
  await ensureDir(projectDir(id));
  await writeJson(projectDir(id) + 'project.json', project);
}

/** फ़ाइल को प्रोजेक्ट के अपने फ़ोल्डर में रखता है (cache में नहीं, क्योंकि Android cache मिटा देता है)। */
async function copyIntoProject(id, fromUri, fileName) {
  await ensureDir(projectDir(id));
  const dest = projectDir(id) + fileName;
  await remove(dest);
  await copyAny(fromUri, dest);
  return dest;
}
return { DEFAULT_MIX, EMPTY_PROJECT, isDefaultName, projectDir, createProject, loadIndex, setCurrent, renameProject, touchProject, deleteProject, loadProject, saveProject, copyIntoProject };
})();

// ═══════════ media ═══════════
const __media = (() => {
const { run } = __ffmpeg;
const { cacheDir, toPath, readText, remove } = __fs;
const { buildSceneScanArgs, buildSilenceArgs, parseSceneScores, detectCuts, buildScenes, parseSilence, activeSegments, pickFrameTimes, detectMoments } = __analysis;

/** Measures cuts, motion and silent gaps with ffmpeg. All numbers; no AI. */
async function analyzeVideo(videoPath, info, onStep, opts) {
  const say = onStep || (() => {});
  const scoreUri = cacheDir + 'syncora_scores.txt';
  const scorePath = toPath(scoreUri);

  say('दृश्य और गति नाप रहा हूँ…');
  const r1 = await run(buildSceneScanArgs(videoPath, scorePath), {
    durationSec: info.duration,
    onProgress: (p) => say('दृश्य और गति नाप रहा हूँ… ' + Math.round(p * 100) + '%'),
  });
  if (!r1.ok) throw new Error('दृश्य विश्लेषण नहीं हो सका');
  let scores = [];
  try { scores = parseSceneScores(await readText(scoreUri)); } finally { await remove(scoreUri); }

  const cuts = detectCuts(scores);
  const scenes = buildScenes(cuts, info.duration, scores);

  let silences = [], activeSegs = [{ start: 0, end: info.duration }];
  if (info.hasAudio) {
    say('चुप्पी और आवाज़ के हिस्से खोज रहा हूँ…');
    const r2 = await run(buildSilenceArgs(videoPath));
    if (r2.ok) {
      silences = parseSilence(r2.logs, info.duration);
      activeSegs = activeSegments(silences, info.duration);
    }
  }
  const frameTimes = pickFrameTimes(info.duration, cuts, { maxFrames: (opts && opts.maxFrames) || 100, every: (opts && opts.every) || 4 });
  const moments = detectMoments(scores, cuts);
  return { cuts, moments, scenes, silences, activeSegs, frameTimes, scoreCount: scores.length };
}

/** One small picture per timestamp (native thumbnail extractor, no ffmpeg needed). */
async function extractFrames(videoUri, times, onProgress) {
  const frames = [];
  for (let i = 0; i < times.length; i++) {
    try {
      const r = await VideoThumbnails.getThumbnailAsync(videoUri, { time: Math.round(times[i] * 1000), quality: 0.5 });
      frames.push({ t: times[i], uri: r.uri, w: r.width, h: r.height });
    } catch (e) { /* a frame near the very end can fail; skip it */ }
    if (onProgress) onProgress(i + 1, times.length);
  }
  return frames;
}
return { analyzeVideo, extractFrames };
})();

// ═══════════ universes ═══════════
const __universes = (() => {
const module = { exports: {} };
/** The four sound "universes" (themes). Pick one per video so the sounds feel like one world. */
const UNIVERSES = {
  entertainment: {
    label: 'Entertainment',
    hi: 'मनोरंजन: चैलेंज, रिएक्शन, गेमिंग',
    density: 'high',
    music: 'upbeat, energetic, playful',
    sfx: 'cartoon pops, meme sounds, loud transitions, hits',
    rule: 'Loud, fun and frequent effects are fine. Still keep voice clear.',
  },
  explainer: {
    label: 'Explainer',
    hi: 'एक्सप्लेनर: शिक्षा, विज्ञान, जानकारी',
    density: 'medium',
    music: 'light, neutral, unobtrusive background',
    sfx: 'typewriter, tactile clicks, transition whooshes, text pops',
    rule: 'Effects support text and graphics. No funny "ding" or cartoon sounds in serious topics.',
  },
  cinematic: {
    label: 'Cinematic',
    hi: 'सिनेमैटिक: कहानी, डॉक्यूमेंट्री, शॉर्ट फ़िल्म, ट्रैवल',
    density: 'medium-detailed',
    music: 'emotional, atmospheric, builds and releases tension; allow silence before big moments',
    sfx: 'ambience, foley, risers, deep whooshes, impacts, subtle creative sounds',
    rule: 'Layered and detailed but the viewer should not notice the sound design. Fewer music changes, more ambience.',
  },
  minimal: {
    label: 'Minimal',
    hi: 'मिनिमल: रिव्यू, लाइफ़स्टाइल, ट्यूटोरियल',
    density: 'very low',
    music: 'soft, simple, low in the mix',
    sfx: 'soft whooshes, text pops, keyboard sounds only',
    rule: 'Very few effects, but each one should feel premium and well chosen. No heavy bass hits.',
  },
};

module.exports = { UNIVERSES };
return module.exports;
})();

// ═══════════ prompt ═══════════
const __prompt = (() => {
const module = { exports: {} };
const { KIND_DOC } = __synth;
const KIND_LINES = Object.keys(KIND_DOC).map((k) => k + ' = ' + KIND_DOC[k] + ';').join(' ');
const { UNIVERSES } = __universes;

/**
 * The instruction block the creator pastes into any AI (together with the report and contact sheet images).
 * Written in English so every AI follows the strict cue sheet format; descriptions may be in any language.
 */
function buildAiPrompt(universeKey, themeNote) {
  const u = UNIVERSES[universeKey] || UNIVERSES.cinematic;
  return [
    'You are my sound designer. Below is a report about my video (and contact sheet images with time labels).',
    'You cannot hear anything, so decide from the pictures, motion numbers, silent gaps and transcript. If a scene is unclear, say so.',
    '',
    'UNIVERSE: ' + u.label + ' (' + u.rule + ')',
    '- Music mood: ' + u.music,
    '- Typical effects: ' + u.sfx,
    '- Effect density: ' + u.density,
    themeNote ? '- Extra theme from the creator: ' + themeNote : '',
    '',
    'RULES',
    '1. The voice always comes first. The app ducks music automatically when the original audio is active, so set music around -18 to -24 dB, sfx -6 to -14 dB, ambience -24 to -30 dB.',
    '2. Change music only when the mood changes, not on every sentence. Fade in 1-2s, fade out 2-4s. Silence before a big reveal is allowed (leave a gap).',
    '3. Scenes with no speech ("audio activity" low) can have stronger music or ambience. Decide mood from the pictures and motion.',
    '4. Do not put an effect on every cut. Use whooshes for fast transitions, impacts for key moments, ambience under long scenes.',
    '5. Keep one theme. The same event must always get the same family of sounds (for example text in = one sound, text out = another).',
    '6. Never repeat the exact same file back to back. Give alternatives separated by ; (example: click_01.wav;click_02.wav;click_03.wav).',
    '7. Many people watch on phone speakers: prefer mid/high sounds; if you use bass hits keep them clear and slightly louder.',
    '8. If an effect would clash with a voice peak, shift it with the offset column (example -4f or +60ms). Start whooshes slightly before the visual (offset -4f).',
    '9. Prefer files from the SOUND LIBRARY list below, with the exact file name. If a needed sound is not there, you may MAKE it inside the app (rule 12) or write a NEED line.',
    '10. Pay attention to WHEN things become visible. Frames are labelled; the sound should start when the object appears or acts, not before. If you are unsure of the exact moment, say so in a # comment.',
    '12. THE APP CAN MAKE SOUNDS ITSELF (no internet). Use this when the library has no good match. In the file column write SYNTH:<kind> with optional numbers, e.g. SYNTH:whoosh dur=0.8 bright=0.7 | SYNTH:explosion dur=4 power=1 | SYNTH:footsteps dur=6 pace=1.6 rough=0.8 | SYNTH:murmur dur=20 voices=8. Add seed=N to get a different variation of the same kind. Same text = same sound, so reuse it. Kinds and their numbers: ' + KIND_LINES + ' These are synthesized, simple sounds: good for whooshes, hits, blasts, risers, wind, waves, rain, fire, footsteps, crowd murmur, drums, bells, horns and plucked notes; they are NOT real recordings of animals or real speech, and a real library file is better when one exists and fits.',
    '13. MUSIC can also be made inside the app from a SCORE line (put these lines in the same code block, before the cues): SCORE <name> | bpm=72 | chords=Am F C G | inst=piano | pattern=arp | len=40 | melody=1 | drums=soft. inst: pad, strings, piano, pluck, bell, flute, organ, harp. pattern: pad, arp, pulse, broken, waltz (waltz with beats=3). build=1 makes it rise slowly and brings drums in only in the second half. drums: none, soft, beat. bass=0 removes the bass. chords are played one bar each, repeating. Then use <name>.wav as the file of a music cue. Choose chords, tempo and instrument to fit the mood (slow minor for sad, bright major for happy). It is simple generated music, not a recording.',
    '14. EDIT SOUNDS like a professional with the optional last column fx (space separated, all optional): lowcut=Hz (remove rumble, 80-400), highcut=Hz (soften harshness, 3000-9000), bass=dB / treble=dB (-12..12), reverb=0-1 (put a dry sound into the room), echo=0-1, distance=0-1 (far away: duller, quieter, more reverb), pitch=semitones (-12..12, keeps length), pan=-1..1 (left..right), comp (even out loud/quiet parts), reverse (reversed sound, good for swells before a hit). Example: 12.4 | | sfx | whoosh_01.wav | -10 | | | -4f | | | lowcut=200 reverb=0.2.',
    '15. The app matches the loudness of every file automatically (gain staging), so the volume column means the real level you want relative to other cues. Use it for balance, not for fixing a bad file.',
    '16. HOW TO READ THE SOUND LIBRARY: every file line carries measurements made by the app (it cannot hear, these numbers are its ears): length, where the sound really starts, where its loudest point is after the start, average level, bass/mid/bright, "strong moments" and a "-> use" hint. Trust these numbers over the file name for TIMING and LEVEL; the name is the only evidence of WHAT the sound is, so if the name and the measurements disagree (a "short click" that is 8 s long) do not use it.',
    '17. HOW TO PLACE A SOUND like a professional: (a) a HIT lands exactly on the visual moment: give that moment as start and write anchor=peak; (b) a SWELL/RISER should END on the moment: anchor=peak again, so the app starts it early enough; (c) footsteps, clicks and other repeated sounds need one cue per visible step/click, on the exact picture moments (use the frame labels, the CUT TIMES and the MOTION PEAKS in the report as exact seconds); (d) ambience starts 1-2 s before its scene and fades out over 2-3 s after it; (e) never place two hits closer than 0.3 s; (f) leave silence before a big reveal; (g) a sound should never start before the thing that makes it is visible, but it may start up to about 40 ms before it (offset -1f).',
    '18. QUALITY BAR: this video goes to a very large audience. Fewer, better placed sounds beat many sounds. If you are not sure about a moment, leave it silent and say so in a # comment instead of guessing. Never let any effect or music hide the voice. Prefer real library files; use SYNTH only where it gives a clean result (blasts, whooshes, wind, drums, bells). Every cue must be justified by something you can see in the pictures or read in the numbers.',
    '19. When you write a NEED line, add search words that describe the FEEL (not only the object), for example: NEED: soft clicking for text outro | search: fishing reel, ratchet, soothing',
    '20. File names and search words MUST be in plain English (for example elephant_trumpet_distant.wav, not a Hindi name): the sound libraries are searched in English. Keep the search words short, most important word first.',
    '',
    'OUTPUT FORMAT (nothing else except a few short notes after the code block)',
    'One cue per line, columns separated by |, inside a single code block:',
    'start | end | type | file | volume | fade | speed | offset | from | anchor | fx',
    '- start/end: seconds (12.5) or m:ss (1:05). end may be "end". For a single short sfx you may leave end empty.',
    '- type: music, sfx or ambience',
    '- file: library file name, SYNTH:<kind> …, or alternatives separated by ;',
    '- volume: dB, for example -20 (optional)',
    '- fade: in/out seconds, for example 1.5/3 (optional)',
    '- speed: 1.0 normal, 1.8 faster (optional; pitch is preserved)',
    '- offset: -4f or +60ms (optional)',
    '- from: seconds into the sound file to start from (optional; leave empty unless you know the good part. The app already removes silence at the start of each file and repeats short music/ambience files)',
    '- anchor: peak or onset (optional, default onset). Use peak for hits/impacts/thuds: the app then puts the LOUDEST moment of the file exactly on the start time (it knows where each file peaks; see the SOUND LIBRARY notes). Use onset (leave empty) for everything else.',
    'Lines starting with # are comments (use them for UNCERTAIN scenes). Example:',
    '```',
    '0 | 25 | music | calm_piano.mp3 | -22 | 2/3',
    '0 | end | ambience | wind_soft.wav | -28 | 3/3',
    '12.4 | | sfx | whoosh_01.wav;whoosh_02.wav | -10 | | | -4f',
    'NEED: empty village at dusk, distant dog | search: dusk, village, quiet, crickets',
    '# UNCERTAIN scene 7: cannot tell whether the train is moving or stopped',
    '```',
  ].filter((x) => x !== '').join('\n');
}

function buildFullMessage(universeKey, themeNote, reportText) {
  return buildAiPrompt(universeKey, themeNote) + '\n\n===== REPORT =====\n' + reportText +
    '\n\n(Attach the contact sheet images together with this message.)';
}

module.exports = { buildAiPrompt, buildFullMessage };
return module.exports;
})();

// ═══════════ project ═══════════
const __project = (() => {
const module = { exports: {} };
const { buildReport, coverage } = __analysis;
const { UNIVERSES } = __universes;

/** Builds the report text from what the app has stored for the current project. */
function reportFromProject(p, library) {
  const an = p.analysis;
  const scenes = an.scenes.map((s) => Object.assign({}, s, { audioCoverage: coverage(an.activeSegs, s.start, s.end) }));
  return buildReport({
    fileName: p.fileName,
    duration: p.info.duration,
    width: p.info.width, height: p.info.height, fps: p.info.fps,
    hasAudio: p.info.hasAudio,
    universeLabel: (UNIVERSES[p.universe] || UNIVERSES.cinematic).label,
    cuts: an.cuts, moments: an.moments || [], scenes, silences: an.silences,
    sheets: p.sheetTimes || [],
    transcript: p.transcript || '',
    notes: p.notes || {},
    library,
  });
}

module.exports = { reportFromProject };
return module.exports;
})();

// ═══════════ transcribe ═══════════
const __transcribe = (() => {
const module = { exports: {} };
/** वीडियो की बोली को टेक्स्ट में बदलने का शुद्ध हिस्सा (Groq की Whisper API के लिए)। */
const URL_ = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MODEL = 'whisper-large-v3';
const MAX_BYTES = 25 * 1024 * 1024;

/** सिर्फ़ आवाज़, छोटी फ़ाइल (16 kHz mono), ताकि जल्दी अपलोड हो */
function buildSpeechArgs(input, output) {
  return ['-y', '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '48k', output];
}
const stamp = (s) => {
  const t = Math.max(0, Math.round(s));
  const p = (x) => String(x).padStart(2, '0');
  return p(Math.floor(t / 3600)) + ':' + p(Math.floor((t % 3600) / 60)) + ':' + p(t % 60);
};
function formatTranscript(json) {
  const segs = (json && json.segments) || [];
  const lines = segs.filter((s) => String(s.text || '').trim() && !(s.no_speech_prob > 0.8))
    .map((s) => '[' + stamp(s.start) + ' - ' + stamp(s.end) + '] ' + String(s.text).trim());
  if (lines.length) return lines.join('\n');
  return segs.length ? '' : String((json && json.text) || '').trim();
}
function errorMessage(status, body) {
  if (status === 401) return 'Groq key ग़लत है। दोबारा डालिए।';
  if (status === 429) return 'Groq की मुफ़्त सीमा अभी पूरी हो गई है, थोड़ी देर बाद कोशिश करें।';
  if (status === 413) return 'आवाज़ की फ़ाइल बहुत बड़ी है (25 MB से ज़्यादा)।';
  return 'transcript नहीं बना (' + status + ') ' + String(body || '').slice(0, 200);
}

module.exports = { URL: URL_, MODEL, MAX_BYTES, buildSpeechArgs, formatTranscript, errorMessage };
return module.exports;
})();

// ═══════════ transcribeNative ═══════════
const __transcribeNative = (() => {
// वीडियो की आवाज़ निकालकर Groq (Whisper) को भेजता है और समय के साथ टेक्स्ट लौटाता है।

const { run } = __ffmpeg;
const { cacheDir, toPath, remove } = __fs;
const TR = __transcribe;

async function transcribeVideo(videoPath, key, language, onStep) {
  const say = onStep || (() => {});
  const out = cacheDir + 'syncora_speech.m4a';
  try {
    say('वीडियो से आवाज़ निकाल रहा हूँ…');
    const r = await run(TR.buildSpeechArgs(videoPath, toPath(out)));
    if (!r.ok) throw new Error('वीडियो से आवाज़ नहीं निकल सकी');
    const info = await FileSystem.getInfoAsync(out);
    if (info.size > TR.MAX_BYTES) throw new Error(TR.errorMessage(413));
    say('आवाज़ को टेक्स्ट में बदल रहा हूँ…');
    const parameters = { model: TR.MODEL, response_format: 'verbose_json', temperature: '0' };
    if (language && language !== 'auto') parameters.language = language;
    const res = await FileSystem.uploadAsync(TR.URL, out, {
      httpMethod: 'POST', uploadType: FileSystem.FileSystemUploadType.MULTIPART, fieldName: 'file', mimeType: 'audio/mp4',
      parameters, headers: { Authorization: 'Bearer ' + key },
    });
    if (res.status !== 200) throw new Error(TR.errorMessage(res.status, res.body));
    return TR.formatTranscript(JSON.parse(res.body));
  } finally { await remove(out); }
}
return { transcribeVideo };
})();

// ═══════════ openverse ═══════════
const __openverse = (() => {
const module = { exports: {} };
/** Openverse audio search (anonymous API, rate limited). Docs: https://api.openverse.org/ */
const BASE = 'https://api.openverse.org/v1/audio/';

function mapItem(r) {
  return {
    id: r.id,
    title: r.title || 'untitled',
    creator: r.creator || '',
    url: r.url,
    license: r.license ? String(r.license).toUpperCase() + (r.license_version ? ' ' + r.license_version : '') : '',
    licenseUrl: r.license_url || '',
    durationSec: typeof r.duration === 'number' ? r.duration / 1000 : null,
    filetype: r.filetype || '',
    landingUrl: r.foreign_landing_url || '',
    attribution: r.attribution || '',
    category: r.category || '',
    tags: Array.isArray(r.tags) ? r.tags.map((t) => (t && t.name) || '').filter(Boolean) : [],
  };
}

async function searchAudio(query, opts) {
  const o = opts || {};
  const f = o.fetchImpl || fetch;
  const p = new URLSearchParams({ q: query, page_size: String(o.pageSize || 15) });
  // सिर्फ़ CC0, Public Domain और CC BY (ShareAlike / NoDerivs / NonCommercial नहीं)
  if (o.commercialOnly !== false) p.set('license', 'cc0,pdm,by');
  if (o.category) p.set('category', o.category);
  const res = await f(BASE + '?' + p.toString(), o.token ? { headers: { Authorization: 'Bearer ' + o.token } } : undefined);
  if (!res.ok) {
    if (res.status === 429) throw new Error('Openverse ने अभी बहुत अनुरोध देखे, थोड़ी देर बाद फिर कोशिश करें');
    throw new Error('Openverse से जवाब नहीं मिला (' + res.status + ')');
  }
  const j = await res.json();
  return (j.results || []).map(mapItem).filter((x) => x.url);
}

/** Text for the credits of files that need attribution (CC BY, BY-SA ...). CC0 / public domain need none. */
function creditsText(items) {
  const lines = [];
  for (const it of items) {
    if (!it.license || /^(CC0|PDM|Public domain)/i.test(it.license)) continue;
    lines.push('"' + it.name + '" by ' + (it.creator || 'unknown') + ' (' + it.license + ')' + (it.landingUrl ? ' ' + it.landingUrl : ''));
  }
  return lines.join('\n');
}

module.exports = { searchAudio, mapItem, creditsText };
return module.exports;
})();

// ═══════════ sources ═══════════
const __sources = (() => {
const module = { exports: {} };
/**
 * आवाज़ खोजने के स्रोत: Openverse, Wikimedia Commons (बिना key), Freesound (आपकी अपनी API key से)।
 * सिर्फ़ वे आवाज़ें रखी जाती हैं जिन्हें कमाई वाले वीडियो में बदलकर इस्तेमाल किया जा सकता है: CC0, Public Domain, CC BY।
 */
const { searchAudio } = __openverse;

const HINDI = {
  'हवा': 'wind', 'आंधी': 'storm wind', 'बारिश': 'rain', 'बिजली': 'thunder', 'गरज': 'thunder', 'पानी': 'water', 'लहर': 'wave', 'समुद्र': 'ocean', 'नदी': 'river', 'झरना': 'waterfall',
  'आग': 'fire', 'धमाका': 'explosion', 'विस्फोट': 'explosion', 'टक्कर': 'impact', 'दरवाज़ा': 'door', 'दरवाजा': 'door', 'खुलना': 'open', 'बंद': 'close', 'घंटी': 'bell', 'शंख': 'conch',
  'ढोल': 'drum', 'बांसुरी': 'flute', 'वीणा': 'veena', 'सितार': 'sitar', 'तबला': 'tabla', 'पियानो': 'piano', 'संगीत': 'music', 'हाथी': 'elephant', 'शेर': 'lion', 'बाघ': 'tiger',
  'घोड़ा': 'horse', 'कुत्ता': 'dog', 'बिल्ली': 'cat', 'गाय': 'cow', 'पक्षी': 'bird', 'चिड़िया': 'bird', 'साँप': 'snake', 'सांप': 'snake', 'कीड़े': 'insects', 'झींगुर': 'crickets',
  'जंगल': 'forest', 'गाँव': 'village', 'गांव': 'village', 'शहर': 'city', 'भीड़': 'crowd', 'बाज़ार': 'market', 'बाजार': 'market', 'रात': 'night', 'सुबह': 'morning', 'गुफ़ा': 'cave', 'गुफा': 'cave',
  'कदम': 'footsteps', 'चलना': 'footsteps', 'दौड़': 'running', 'हँसी': 'laugh', 'रोना': 'crying', 'तलवार': 'sword', 'तीर': 'arrow', 'ट्रेन': 'train', 'गाड़ी': 'car', 'घड़ी': 'clock',
  'डरावना': 'scary', 'उदास': 'sad', 'खुश': 'happy', 'रहस्य': 'mystery', 'जादू': 'magic',
};

/** हिंदी शब्दों को अंग्रेज़ी खोज शब्दों में बदलो (जो न पहचानें वे वैसे ही रहते हैं) */
function toEnglish(text) {
  return String(text || '').split(/[\s_\-]+/).map((w) => HINDI[w.replace(/\.[a-z0-9]{2,4}$/i, '')] || w).join(' ').trim();
}

/** licence का टेक्स्ट या URL -> {code, ok, label} */
function classifyLicense(s) {
  const t = String(s || '').toLowerCase().replace(/_/g, '-');
  let code = '?';
  if (/noncommercial|non-commercial|[\/ -]nc([\/ -]|$)/.test(t)) code = 'NC';
  else if (/noderiv|[\/ -]nd([\/ -]|$)/.test(t)) code = 'ND';
  else if (/share ?-?alike|[\/ -]sa([\/ -]|$)/.test(t)) code = 'BY-SA';
  else if (/cc0|publicdomain\/zero|creative commons 0/.test(t)) code = 'CC0';
  else if (/public ?domain|^pdm|publicdomain\/mark/.test(t)) code = 'PDM';
  else if (/^cc[- ]by([- ][\d.]+)?$|licenses\/by\/|^attribution$|^by([- ][\d.]+)?$/.test(t)) code = 'BY';
  const ok = code === 'CC0' || code === 'PDM' || code === 'BY';
  const ver = (t.match(/(\d\.\d)/) || [])[1];
  return { code, ok, label: code === 'BY' ? 'CC BY' + (ver ? ' ' + ver : '') : code === 'CC0' ? 'CC0' : code === 'PDM' ? 'Public domain' : code };
}
const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const EXT = /\.(mp3|ogg|oga|wav|flac|m4a|opus)$/i;

async function getJson(url, o, headers, name) {
  const f = o.fetchImpl || fetch;
  const res = await f(url, headers ? { headers } : undefined);
  if (!res.ok) {
    if (res.status === 429) throw new Error(name + ' ने अभी बहुत अनुरोध देखे (सीमा पूरी), बाद में कोशिश करें');
    if (res.status === 401 || res.status === 403) throw new Error(name + ': key ग़लत है या अनुमति नहीं (' + res.status + ')');
    throw new Error(name + ' से जवाब नहीं मिला (' + res.status + ')');
  }
  return res.json();
}

async function searchOpenverse(q, o) {
  const items = await searchAudio(q, { fetchImpl: o.fetchImpl, pageSize: o.pageSize || 15, token: o.openverseToken });
  return items.map((x) => Object.assign({}, x, { source: 'openverse' }));
}

async function searchWikimedia(q, o) {
  const p = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrsearch: 'filetype:audio ' + q, gsrnamespace: '6', gsrlimit: String(o.pageSize || 15),
    prop: 'imageinfo', iiprop: 'url|size|extmetadata',
  });
  const j = await getJson('https://commons.wikimedia.org/w/api.php?' + p.toString(), o, { 'Api-User-Agent': 'Syncora/0.2 (sound design app)' }, 'Wikimedia');
  const pages = j.query && j.query.pages ? Object.values(j.query.pages) : [];
  return pages.sort((a, b) => (a.index || 0) - (b.index || 0)).map((pg) => {
    const ii = (pg.imageinfo || [])[0] || {};
    const meta = ii.extmetadata || {};
    const url = String(ii.url || '').split('?')[0];
    const ext = (url.match(EXT) || [])[1];
    return {
      id: 'wm' + pg.pageid, source: 'wikimedia', title: String(pg.title || '').replace(/^File:/, '').replace(EXT, ''), url: ext ? ii.url : '', filetype: ext ? ext.toLowerCase() : '',
      creator: stripHtml(meta.Artist && meta.Artist.value).slice(0, 80), license: stripHtml(meta.LicenseShortName && meta.LicenseShortName.value),
      durationSec: typeof ii.duration === 'number' ? ii.duration : null, landingUrl: ii.descriptionurl || '', tags: [], category: '',
    };
  }).filter((x) => x.url);
}

async function searchFreesound(q, o) {
  if (!o.freesoundKey) return [];
  const p = new URLSearchParams({
    query: q, filter: 'license:("Creative Commons 0" OR "Attribution")', fields: 'id,name,username,license,duration,previews,url,tags', page_size: String(o.pageSize || 15),
  });
  const j = await getJson('https://freesound.org/apiv2/search/?' + p.toString(), o, { Authorization: 'Token ' + o.freesoundKey }, 'Freesound');
  return (j.results || []).map((r) => ({
    id: 'fs' + r.id, source: 'freesound', title: String(r.name || '').replace(EXT, ''), url: (r.previews && r.previews['preview-hq-mp3']) || '', filetype: 'mp3',
    creator: r.username || '', license: classifyLicense(r.license).label, durationSec: typeof r.duration === 'number' ? r.duration : null,
    landingUrl: r.url || '', tags: r.tags || [], category: '',
  })).filter((x) => x.url);
}

const SOURCES = { wikimedia: searchWikimedia, openverse: searchOpenverse, freesound: searchFreesound };

/** सब स्रोतों में एक साथ खोजो। एक स्रोत फ़ेल हो तो बाकी चलते रहते हैं। */
async function searchAll(query, opts) {
  const o = opts || {};
  const q = toEnglish(query);
  const names = (o.sources || Object.keys(SOURCES)).filter((n) => n !== 'freesound' || o.freesoundKey);
  const lists = [], errors = [];
  await Promise.all(names.map(async (n, i) => {
    try { lists[i] = await SOURCES[n](q, o); }
    catch (e) { lists[i] = []; errors.push({ source: n, message: e.message || String(e) }); }
  }));
  const results = [], seen = new Set();
  for (let k = 0; lists.some((l) => k < l.length); k++) {
    lists.forEach((l) => {
      const x = l[k];
      if (x && !seen.has(x.url) && classifyLicense(x.license).ok) { seen.add(x.url); results.push(x); }
    });
  }
  return { results, errors, query: q };
}

/** Openverse की अपनी (वैकल्पिक) client id/secret से token */
async function openverseToken(id, secret, fetchImpl) {
  if (!id || !secret) return null;
  const f = fetchImpl || fetch;
  const res = await f('https://api.openverse.org/v1/auth_tokens/token/', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials&client_id=' + encodeURIComponent(id) + '&client_secret=' + encodeURIComponent(secret),
  });
  if (!res.ok) return null;
  return (await res.json()).access_token || null;
}

module.exports = { toEnglish, classifyLicense, searchAll, searchOpenverse, searchWikimedia, searchFreesound, openverseToken };
return module.exports;
})();

// ═══════════ settings ═══════════
const __settings = (() => {
// ऐप की सेटिंग (API keys वगैरह) फ़ोन में ही रहती हैं।
const { docDir, ensureDir, readJson, writeJson } = __fs;
const { openverseToken } = __sources;

const FILE = docDir + 'syncora/settings.json';
async function getSettings() { return readJson(FILE, {}); }
async function saveSettings(patch) {
  await ensureDir(docDir + 'syncora/');
  const next = Object.assign(await readJson(FILE, {}), patch);
  await writeJson(FILE, next);
  return next;
}
/** खोज के लिए ज़रूरी keys (जो डाली गई हों) */
async function searchOptions() {
  const s = await getSettings();
  let token = null;
  try { token = await openverseToken(s.openverseId, s.openverseSecret); } catch (e) { /* बिना token के खोज होगी */ }
  return { freesoundKey: s.freesoundKey || '', openverseToken: token };
}
return { getSettings, saveSettings, searchOptions };
})();

// ═══════════ AnalyzeScreen ═══════════
const __AnalyzeScreen = (() => {
const BG = __background;

const { Card, H, Sub, Btn, Chip, C } = __theme;
const ContactSheets = __ContactSheets.default;
const LongText = __LongText.default;
const { probe } = __ffmpeg;
const { toPath, remove } = __fs;
const { extOf } = __library;
const { copyIntoProject, DEFAULT_MIX } = __projects;
const { analyzeVideo, extractFrames } = __media;
const { sheetLayout } = __analysis;
const { formatTime } = __cues;
const { UNIVERSES } = __universes;
const { buildFullMessage } = __prompt;
const { reportFromProject } = __project;
const { transcribeVideo } = __transcribeNative;
const { getSettings, saveSettings } = __settings;

function AnalyzeScreen({ project: p, setProject, library, projectId, onNameHint }) {
  const [busy, setBusy] = useState('');
  const [sheetFrames, setSheetFrames] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [dense, setDense] = useState(true); // हर 2 सेकंड पर तस्वीर (आवाज़-तस्वीर मिलान बेहतर)
  const patch = (x) => setProject((old) => Object.assign({}, old, x));
  const [groqKey, setGroqKey] = useState('');
  const [keyOpen, setKeyOpen] = useState(false);
  const [lang, setLang] = useState('hi');
  const [tBusy, setTBusy] = useState('');
  useEffect(() => { getSettings().then((s) => setGroqKey(s.groqKey || '')).catch(() => {}); }, []);

  async function makeTranscript() {
    if (!groqKey) { setKeyOpen(true); Alert.alert('API key needed', 'console.groq.com पर मुफ़्त खाता बनाकर API key बनाइए और यहाँ डालिए।'); return; }
    if (!p.info || !p.info.hasAudio || p.videoMissing) { Alert.alert('Choose a video with audio'); return; }
    const run = async () => {
      try {
        await saveSettings({ groqKey });
        const text = await BG.keepAlive('transcript बन रहा है', () => transcribeVideo(p.videoPath, groqKey, lang, setTBusy));
        if (!text) Alert.alert('No speech found');
        else patch({ transcript: text });
      } catch (e) { Alert.alert('Transcript failed', e.message || String(e)); }
      setTBusy('');
    };
    if (p.transcript.trim()) Alert.alert('Replace transcript?', '', [{ text: 'No' }, { text: 'Yes', onPress: run }]);
    else run();
  }

  // फ़ाइल से चुनना
  async function pickVideo() {
    try {
      // copyToCacheDirectory: false, क्योंकि cache को Android कभी भी मिटा देता है
      const res = await DocumentPicker.getDocumentAsync({ type: 'video/*', copyToCacheDirectory: false });
      if (res.canceled || !res.assets || !res.assets.length) return;
      await useVideo(res.assets[0].uri, res.assets[0].name);
    } catch (e) {
      setBusy('');
      Alert.alert('Could not open video', e.message || String(e));
    }
  }
  // गैलरी से चुनना
  async function pickFromGallery() {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsEditing: false, quality: 1 });
      if (res.canceled || !res.assets || !res.assets.length) return;
      const a = res.assets[0];
      await useVideo(a.uri, a.fileName || ('gallery_video' + (extOf(a.uri) || '.mp4')));
    } catch (e) {
      setBusy('');
      Alert.alert('Gallery import failed', e.message || String(e));
    }
  }
  function useVideo(...a) { return BG.keepAlive('वीडियो रखी जा रही है', () => useVideoImpl(...a)); }
  async function useVideoImpl(uri, name) {
    try {
      setBusy('वीडियो प्रोजेक्ट में रख रहा हूँ… (बड़ी हो तो कुछ देर लगेगी)');
      const dest = await copyIntoProject(projectId, uri, 'video' + (extOf(name) || '.mp4'));
      if (p.videoUri && p.videoUri !== dest) await remove(p.videoUri);
      setBusy('वीडियो पढ़ रहा हूँ…');
      const path = toPath(dest);
      const info = await probe(path);
      if (p.mix && p.mix.outUri) await remove(p.mix.outUri);
      if (p.mix && p.mix.renderUri) await remove(p.mix.renderUri);
      setProject((old) => Object.assign({}, old, {
        videoUri: dest, videoPath: path, fileName: name, info, analysis: null, sheets: null, sheetTimes: null, notes: {},
        videoMissing: false, mix: Object.assign({}, DEFAULT_MIX, old.mix || {}, { outUri: null, voiceEnv: null, autoRes: [], renderUri: null, renderLabel: '', syncSheets: null, reportText: '', reportFlags: 0, reportRows: null, prevFlags: null }),
      }));
      if (onNameHint) onNameHint(name);
    } catch (e) {
      Alert.alert('Could not open video', e.message || String(e));
    }
    setBusy('');
  }

  function analyze(...a) { return BG.keepAlive('वीडियो का विश्लेषण हो रहा है', () => analyzeImpl(...a)); }
  async function analyzeImpl() {
    try {
      const an = await analyzeVideo(p.videoPath, p.info, setBusy, dense ? { every: 2, maxFrames: 160 } : { every: 4, maxFrames: 100 });
      setBusy('तस्वीरें निकाल रहा हूँ…');
      const frames = await extractFrames(p.videoUri, an.frameTimes, (i, n) => setBusy('तस्वीरें निकाल रहा हूँ… ' + i + '/' + n));
      if (!frames.length) throw new Error('कोई फ्रेम नहीं निकला');
      patch({ analysis: an, sheets: null, sheetTimes: null });
      setBusy('चित्र (contact sheet) बना रहा हूँ…');
      setSheetFrames(frames);
    } catch (e) {
      setBusy('');
      Alert.alert('Analysis failed', e.message || String(e));
    }
  }

  async function sheetsDone(uris, times) {
    try {
      // चित्र भी प्रोजेक्ट में रखो (cache मिट सकता है)
      const saved = [];
      for (let i = 0; i < uris.length; i++) saved.push(await copyIntoProject(projectId, uris[i], 'sheet_' + (i + 1) + '.jpg'));
      patch({ sheets: saved, sheetTimes: times });
    } catch (e) {
      patch({ sheets: uris, sheetTimes: times });
    }
    setSheetFrames(null);
    setBusy('');
  }
  function sheetsFailed(e) {
    setSheetFrames(null);
    setBusy('');
    Alert.alert('Could not make images', (e && e.message) || String(e));
  }

  async function copyMessage() {
    const report = reportFromProject(p, library);
    await Clipboard.setStringAsync(buildFullMessage(p.universe, p.themeNote, report));
    Alert.alert('Copied', 'अब इसे अपने AI में चिपकाइए और साथ में सेव किए हुए चित्र जोड़िए।');
  }

  async function saveSheets() {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { Alert.alert('Permission needed', 'चित्र गैलरी में सेव करने के लिए अनुमति दीजिए।'); return; }
      for (const uri of p.sheets) await MediaLibrary.createAssetAsync(uri);
      Alert.alert('Saved', p.sheets.length + ' चित्र गैलरी में हैं। Sheet 1 पहले सेव हुई है, इसी क्रम में AI को दें।');
    } catch (e) {
      Alert.alert('Save failed', e.message || String(e));
    }
  }

  const an = p.analysis;
  const scenesShown = an ? (showAll ? an.scenes : an.scenes.slice(0, 2)) : [];

  return (
    <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 60 }}>
      <Card>
        <H>1. Video</H>
        <Btn icon="images" label={p.fileName ? 'Change (Gallery)' : 'Gallery'} onPress={pickFromGallery} disabled={!!busy} />
        <Btn kind="ghost" icon="folder-open" label={p.fileName ? 'Change (Files)' : 'Files'} onPress={pickVideo} disabled={!!busy} />
        {p.videoMissing ? <Text style={{ color: C.danger, marginTop: 6 }}>इस प्रोजेक्ट की वीडियो फ़ाइल नहीं मिली। दोबारा चुनिए।</Text> : null}
        {p.info ? (
          <Sub>
            {p.fileName}{'\n'}{formatTime(p.info.duration)} · {p.info.width}×{p.info.height} · {p.info.hasAudio ? 'Audio ✓' : 'No audio'}
          </Sub>
        ) : null}
      </Card>

      <Card>
        <H>2. Video type</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {Object.keys(UNIVERSES).map((k) => (
            <Chip key={k} label={UNIVERSES[k].label} active={p.universe === k} onPress={() => patch({ universe: k })} />
          ))}
        </View>
        <Sub>{UNIVERSES[p.universe].hi}</Sub>
        <TextInput
          value={p.themeNote} onChangeText={(t) => patch({ themeNote: t })}
          placeholder="अपनी थीम (वैकल्पिक), जैसे: पेपर-कट, प्राकृतिक आवाज़ें"
          placeholderTextColor={C.sub}
          style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, marginTop: 8 }}
        />
      </Card>

      <Card>
        <H>3. Transcript</H>
        <Sub>"Auto Transcript" दबाने पर वीडियो की आवाज़ Groq (Whisper) को भेजी जाती है और समय के साथ टेक्स्ट आता है। इसके लिए इंटरनेट और आपकी Groq key चाहिए। लिखा हुआ आप सुधार भी सकते हैं।</Sub>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
          {[['hi', 'Hindi'], ['en', 'English'], ['auto', 'Auto']].map(([k, lab]) => (<Chip key={k} label={lab} active={lang === k} onPress={() => setLang(k)} />))}
          <Chip label={groqKey ? 'Change key' : 'Add key'} active={keyOpen} onPress={() => setKeyOpen(!keyOpen)} />
        </View>
        {keyOpen ? (
          <TextInput value={groqKey} onChangeText={(t) => setGroqKey(t.trim())} onEndEditing={() => saveSettings({ groqKey })} secureTextEntry autoCapitalize="none" autoCorrect={false}
            placeholder="Groq API key (gsk_…)" placeholderTextColor={C.sub} style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10 }} />
        ) : null}
        <Btn icon="mic" label="Auto Transcript" onPress={makeTranscript} disabled={!p.info || !!tBusy || !!busy} />
        {tBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center' }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{tBusy}</Text></View>) : null}
        <LongText title="Transcript" value={p.transcript} onChange={(t) => patch({ transcript: t })} placeholder="[00:00:05] यह गाँव कभी हरा-भरा था…" />
      </Card>

      <Card>
        <H>4. Analyze</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          <Chip label="Every 2s (best)" active={dense} onPress={() => setDense(true)} />
          <Chip label="Every 4s" active={!dense} onPress={() => setDense(false)} />
        </View>
        <Sub>जितनी ज़्यादा तस्वीरें, AI को उतना सही पता चलता है कि कौन सी चीज़ कब दिखी। 2 सेकंड पर चित्र ज़्यादा बनेंगे और समय थोड़ा ज़्यादा लगेगा।</Sub>
        <Btn icon="analytics" label="Analyze" onPress={analyze} disabled={!p.info || !!busy} />
        {busy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{busy}</Text></View>) : null}
      </Card>

      {an ? (
        <Card>
          <H>Result</H>
          <Sub>
            {an.scenes.length} scenes · {an.cuts.length} cuts · {an.silences.length} silences{p.sheets ? ' · ' + p.sheets.length + ' images' : ''}
            {'\n'}गति के लेबल अंदाज़े हैं (तस्वीर कितनी बदली), असली समझ नहीं। जहाँ AI को ग़लती लगे वहाँ नीचे एक पंक्ति का नोट लिखिए।
          </Sub>
          {scenesShown.map((s) => (
            <View key={s.index} style={{ marginTop: 8 }}>
              <Text style={{ color: C.text, fontSize: 13 }}>
                #{s.index} · {formatTime(s.start)}–{formatTime(s.end)} · motion: {s.motionLabel}
              </Text>
              <TextInput
                value={(p.notes && p.notes[s.index]) || ''}
                onChangeText={(t) => patch({ notes: Object.assign({}, p.notes, { [s.index]: t }) })}
                placeholder="नोट, जैसे: ट्रेन रुकी है" placeholderTextColor={C.sub}
                style={{ color: C.text, borderBottomWidth: 1, borderColor: C.border, paddingVertical: 4 }}
              />
            </View>
          ))}
          {an.scenes.length > 2 ? <Btn small kind="ghost" icon={showAll ? 'chevron-up' : 'chevron-down'} label={showAll ? 'Less' : 'All ' + an.scenes.length + ' scenes'} onPress={() => setShowAll(!showAll)} /> : null}
        </Card>
      ) : null}

      {an && p.sheets ? (
        <Card>
          <H>Send to AI</H>
          <Sub>पहले चित्र गैलरी में सेव करें, फिर संदेश कॉपी करें। AI में पहले चित्र जोड़िए, फिर संदेश चिपकाइए।</Sub>
          <Btn icon="download" label="Save images" onPress={saveSheets} />
          {p.sheets.map((u, i) => (<Btn key={u} kind="ghost" small icon="share-social" label={'Image ' + (i + 1)} onPress={() => Sharing.shareAsync(u, { mimeType: 'image/jpeg' }).catch((e) => Alert.alert('Share failed', e.message || String(e)))} />))}
          <Btn icon="copy" label="Copy report" onPress={copyMessage} />
          <Sub>लाइब्रेरी की फ़ाइलों के नाम भी रिपोर्ट में जाते हैं। लाइब्रेरी बदलें तो संदेश दोबारा कॉपी करें।</Sub>
        </Card>
      ) : null}

      {sheetFrames ? <ContactSheets frames={sheetFrames} onDone={sheetsDone} onError={sheetsFailed} /> : null}
    </ScrollView>
  );
}
return { default: AnalyzeScreen };
})();

// ═══════════ pickers ═══════════
const __pickers = (() => {
const { addToLibrary, extOf, guessType, sanitizeName } = __library;

function stripExt(n) {
  return String(n).replace(/\.[A-Za-z0-9]{2,4}$/, '');
}

/**
 * Let the person choose audio file(s) from the phone and put them in the Syncora library.
 * If `requestedName` is given (the name the cue sheet asked for), the file is stored under that name,
 * so the cue sheet finds it without any editing.
 */
async function pickAndAdd(opts) {
  const o = opts || {};
  const res = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true, multiple: !!o.multiple });
  if (res.canceled || !res.assets || !res.assets.length) return null;
  let items = null;
  for (const a of res.assets) {
    const ext = extOf(a.name) || '.mp3';
    const name = o.requestedName ? stripExt(o.requestedName) + ext : a.name;
    items = await addToLibrary({ uri: a.uri, name, type: o.type || guessType(name), source: 'user' });
  }
  return items;
}

async function addFromOpenverse(item, requestedName, type) {
  const ext = item.filetype ? '.' + String(item.filetype).toLowerCase() : (extOf(item.url) || '.mp3');
  const name = (requestedName ? stripExt(requestedName) : sanitizeName(item.title)) + ext;
  return addToLibrary({
    url: item.url, name, type: type || guessType(name), source: item.source || 'openverse',
    creator: item.creator, license: item.license, landingUrl: item.landingUrl,
  });
}
return { pickAndAdd, addFromOpenverse };
})();

// ═══════════ FolderCard ═══════════
const __FolderCard = (() => {
const { Card, H, Sub, Btn, C } = __theme;
const { getFolderUri, pickFolder, folderLabel } = __folder;
const { loadLibrary, getScanError } = __library;

/** ऑडियो फ़ोल्डर चुनने का कार्ड (लाइब्रेरी और मिक्स दोनों में दिखता है) */
function FolderCard({ library, setLibrary }) {
  const [dir, setDir] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { getFolderUri().then(setDir).catch(() => {}); }, [library]);

  async function refresh() {
    setLibrary(await loadLibrary());
    setErr(getScanError());
  }
  async function choose() {
    try {
      const d = await pickFolder();
      if (d) { setDir(d); await refresh(); }
    } catch (e) { Alert.alert('Folder not selected', e.message || String(e)); }
  }
  const count = library.filter((i) => i.inFolder).length;
  return (
    <Card>
      <H>Audio Folder</H>
      {dir ? (
        <Sub>
          {folderLabel(dir)}{'\n'}इसमें {count} आवाज़ें मिलीं। नई आवाज़ें (डाउनलोड या "Add file") भी इसी में सेव होंगी।
        </Sub>
      ) : (
        <Sub>
          अभी कोई फ़ोल्डर नहीं चुना। फ़ोन में एक फ़ोल्डर बनाइए (जैसे "Syncora Sounds"), उसे यहाँ चुनिए। ऐप वहीं आवाज़ें खोजेगा और वहीं सेव करेगा। Downloads का मुख्य फ़ोल्डर न चुनें, Android उसे रोकता है।
        </Sub>
      )}
      {err ? <Sub style={{ color: C.danger }}>{err}</Sub> : null}
      <Btn icon="folder-open" label={dir ? 'Change folder' : 'Choose folder'} onPress={choose} />
      {dir ? <Btn kind="ghost" icon="refresh" label="Rescan" onPress={refresh} /> : null}
    </Card>
  );
}
return { default: FolderCard };
})();

// ═══════════ preview ═══════════
const __preview = (() => {
let current = null;   // { player, sub, onEnd }

/** आवाज़ रोको। जिसने चलाई थी उसे onEnd से बताया जाता है ताकि उसका बटन फिर "▶ सुनो" हो जाए। */
function stopPreview() {
  const c = current;
  current = null;
  if (!c) return;
  try { if (c.sub && c.sub.remove) c.sub.remove(); } catch (e) { /* ignore */ }
  try { if (c.player.pause) c.player.pause(); } catch (e) { /* ignore */ }
  try { if (c.player.remove) c.player.remove(); } catch (e) { /* ignore */ }
  try { if (c.onEnd) c.onEnd(); } catch (e) { /* ignore */ }
}

/** onEnd: आवाज़ ख़त्म होने पर, या रोके जाने पर बुलाया जाता है। */
function playPreview(uri, onEnd) {
  stopPreview();
  try {
    const player = createAudioPlayer({ uri });
    const entry = { player, sub: null, onEnd };
    current = entry;
    if (player.addListener) {
      entry.sub = player.addListener('playbackStatusUpdate', (st) => {
        if (st && st.didJustFinish && current === entry) stopPreview();
      });
    }
    player.play();
    return true;
  } catch (e) {
    current = null;
    return false;
  }
}
return { stopPreview, playPreview };
})();

// ═══════════ LibraryScreen ═══════════
const __LibraryScreen = (() => {
const { Card, H, Sub, Btn, C } = __theme;
const { pickAndAdd } = __pickers;
const FolderCard = __FolderCard.default;
const { playPreview, stopPreview } = __preview;
const { setType, removeFromLibrary } = __library;
const { creditsText } = __openverse;
const { describeEars } = __ears;

const NEXT = { music: 'sfx', sfx: 'ambience', ambience: 'music' };
const LABEL = { music: 'Music', sfx: 'SFX', ambience: 'Ambience' };

function LibraryScreen({ library, setLibrary }) {
  const [playing, setPlaying] = useState('');
  function togglePlay(it) {
    if (playing === it.id) { stopPreview(); setPlaying(''); return; }
    const ok = playPreview(it.uri, () => setPlaying(''));
    setPlaying(ok ? it.id : '');
    if (!ok) Alert.alert('Cannot play', 'यह फ़ाइल चल नहीं पाई।');
  }
  async function add() {
    try {
      const items = await pickAndAdd({ multiple: true });
      if (items) setLibrary(items);
    } catch (e) { Alert.alert('File not added', e.message || String(e)); }
  }
  async function cycle(it) { setLibrary(await setType(it.id, NEXT[it.type] || 'sfx')); }
  function del(it) {
    Alert.alert('Delete?', it.name, [
      { text: 'No' },
      { text: 'Delete', style: 'destructive', onPress: async () => setLibrary(await removeFromLibrary(it.id)) },
    ]);
  }
  async function credits() {
    const text = creditsText(library);
    if (!text) { Alert.alert('No credit needed', 'लाइब्रेरी में ऐसी कोई आवाज़ नहीं जिसमें credit देना ज़रूरी हो।'); return; }
    await Clipboard.setStringAsync(text);
    Alert.alert('Copied', 'इसे अपनी वीडियो के description में डालें।');
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 60 }}>
      <FolderCard library={library} setLibrary={setLibrary} />
      <Card>
        <H>Sound Library</H>
        <Sub>
          ये फ़ाइलें आपके फ़ोन में ही रहती हैं। AI को सिर्फ़ फ़ाइलों के नाम जाते हैं। नाम साफ़ रखें, जैसे sad_piano_slow.mp3 या whoosh_fast.wav, ताकि AI अंदाज़ा लगा सके।
        </Sub>
        <Btn icon="add" label="Add files" onPress={add} />
        <Btn kind="ghost" icon="copy" label="Credits" onPress={credits} />
      </Card>
      {library.length === 0 ? <Sub>अभी लाइब्रेरी खाली है।</Sub> : null}
      {library.map((it) => (
        <Card key={it.id}>
          <Text style={{ color: C.text, fontWeight: '600' }}>{it.name}</Text>
          <Sub>
            {LABEL[it.type] || it.type}{it.license ? ' · ' + it.license : ''}{it.source === 'openverse' ? ' · Openverse' : ''}{it.creator ? ' · ' + it.creator : ''}
          </Sub>
          {it.ears && !it.ears.failed ? <Sub>{describeEars(it.ears, it.type)}</Sub> : <Sub>{it.ears ? 'Not measured' : 'Measuring…'}</Sub>}
          <View style={{ flexDirection: 'row', marginTop: 6 }}>
            <Btn small icon={playing === it.id ? 'stop' : 'play'} onPress={() => togglePlay(it)} />
            <View style={{ width: 8 }} />
            <Btn small kind="ghost" icon="swap-horizontal" label={LABEL[it.type] || it.type} onPress={() => cycle(it)} />
            <View style={{ width: 8 }} />
            <Btn small kind="danger" icon="trash" onPress={() => del(it)} />
          </View>
        </Card>
      ))}
    </ScrollView>
  );
}
return { default: LibraryScreen };
})();

// ═══════════ render ═══════════
const __render = (() => {
const module = { exports: {} };
/**
 * Final render: re-encodes the picture to a chosen size and frame rate (MP4, AAC audio copied).
 * Phones usually have a hardware H.264 encoder (h264_mediacodec); "mpeg4" is the always-present software fallback.
 */

const SIZES = [
  { key: '720', short: 720, label: '720p' },
  { key: '1080', short: 1080, label: '1080p' },
  { key: '2160', short: 2160, label: '4K' },
];
const ENCODERS = ['h264_mediacodec', 'mpeg4'];

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** "720p" means the short side is 720 (so a portrait video becomes 720 wide). */
function targetSize(srcW, srcH, short) {
  if (srcH > srcW) return { w: short, h: even((short * srcH) / srcW) };
  return { w: even((short * srcW) / srcH), h: short };
}

function bitrateFor(w, h, fps) {
  return Math.round(w * h * (fps || 30) * 0.1);
}

/**
 * @param {object} o {input, output, srcW, srcH, srcFps, short, fps (24|30|null=keep), encoder, hasAudio}
 */
function buildRenderArgs(o) {
  const t = targetSize(o.srcW, o.srcH, o.short);
  const fps = o.fps || o.srcFps || 30;
  const vf = ['scale=' + t.w + ':' + t.h + ':flags=lanczos'];
  if (o.fps && (!o.srcFps || Math.abs(o.fps - o.srcFps) > 0.01)) vf.push('fps=' + o.fps);
  vf.push('format=yuv420p');
  const br = bitrateFor(t.w, t.h, fps);
  let codec;
  if (o.encoder === 'h264_mediacodec') codec = ['-c:v', 'h264_mediacodec', '-b:v', String(br)];
  else if (o.encoder === 'libx264') codec = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'];
  else codec = ['-c:v', 'mpeg4', '-b:v', String(br), '-q:v', '3'];
  const args = ['-y', '-i', o.input, '-map', '0:v:0'];
  if (o.hasAudio !== false) args.push('-map', '0:a:0?');
  args.push('-vf', vf.join(','));
  args.push.apply(args, codec);
  if (o.hasAudio !== false) args.push('-c:a', 'copy');
  args.push('-movflags', '+faststart', o.output);
  return { args, width: t.w, height: t.h, fps, bitrate: br };
}

module.exports = { SIZES, ENCODERS, targetSize, bitrateFor, buildRenderArgs };
return module.exports;
})();

// ═══════════ sync ═══════════
const __sync = (() => {
const module = { exports: {} };
/**
 * Sync check pack: for every sound-effect cue, three video frames (1 s before, at, 1 s after the cue time) and the
 * waveform of the effects around it, so the AI can see whether the loud moment of the sound meets the picture.
 */
const { formatTime, formatTimeP } = __cues;

const WIN_BEFORE = 1.5, WIN_AFTER = 1.5;

/** Which cues are worth checking: all sfx, plus music/ambience starts after 0. Max `max`, sorted by time. */
function pickSyncRows(cues, rawLines, duration, max) {
  const rows = [];
  cues.forEach((c) => {
    // anchor=peak में फ़ाइल पहले शुरू होती है, पर तस्वीर उस पल की चाहिए जहाँ धमाका सुनाई देना है
    const at = c.anchorTime != null ? c.anchorTime : c.start;
    if (c.type !== 'sfx' && !(at > 0.5)) return;
    const t = Math.min(duration - 0.1, Math.max(0, at));
    rows.push({ line: c.line, t, t0: Math.max(0, t - WIN_BEFORE), type: c.type, file: c.fileName || (c.files && c.files[0]) || '', raw: rawLines[c.line - 1] || '' });
  });
  rows.sort((a, b) => a.t - b.t);
  return rows.slice(0, max || 40).map((r, i) => Object.assign({ n: i + 1 }, r));
}

function frameTimes(t, duration) {
  return [t - 1, t, t + 1].map((x) => Math.round(Math.min(duration - 0.2, Math.max(0.1, x)) * 10) / 10);
}

/** Waveform picture of an audio window: [t - 1.5, t + 1.5]. */
function buildWavePicArgs(input, t, outPng, width, height) {
  const t0 = Math.max(0, t - WIN_BEFORE);
  const f = 'aformat=channel_layouts=mono,apad=whole_dur=' + (WIN_BEFORE + WIN_AFTER) + ',showwavespic=s=' + (width || 960) + 'x' + (height || 110) + ':scale=cbrt:colors=0x35e0c0';
  return ['-y', '-ss', String(Math.round(t0 * 100) / 100), '-t', String(WIN_BEFORE + WIN_AFTER), '-i', input, '-vn',
    '-filter_complex', '[0:a]' + f + '[v]', '-map', '[v]', '-frames:v', '1', outPng];
}

function buildSyncMessage(rows, fileName) {
  const L = [];
  L.push('You are my sound designer, doing a SYNC CHECK of the sound effects you placed for the video "' + fileName + '".');
  L.push('You cannot hear, but you can see. The attached pictures show, for each numbered cue:');
  L.push('- three video frames: 1 second BEFORE the cue time, AT the cue time, and 1 second AFTER (each labelled with its time);');
  L.push('- under them, the waveform of the SOUND EFFECTS ONLY for the 3 seconds around the cue; the red vertical line is the cue time (the moment the picture should match).');
  L.push('For every cue decide: does the loud part of the sound start when the thing it belongs to appears or acts?');
  L.push('- Sound before the picture: the sound is too EARLY. Move the cue later (or ask for it later).');
  L.push('- Sound after the picture: too LATE. Move it earlier.');
  L.push('- If the object appears between two frames, choose the time using the labelled times (say the time you believe, e.g. 0:27.5).');
  L.push('Reply with ONLY the corrected cue lines, in a single code block, in the same format as before (start | end | type | file | volume | fade | speed | offset | from | anchor | fx),');
  L.push('keeping every other column unchanged. Skip cues that are already right. Add a one-line note for each change after the code block.');
  L.push('Use anchor = peak for hits/impacts whose loudest moment must land exactly on the visual moment; otherwise leave anchor empty.');
  L.push('');
  L.push('CUES (number | time | current line):');
  rows.forEach((r) => L.push('#' + r.n + ' | ' + formatTimeP(r.t) + ' | ' + r.raw.trim()));
  L.push('');
  L.push('(Attach the sync check pictures together with this message, in order.)');
  return L.join('\n');
}

/**
 * सुझाव: हर SFX cue को पास के (±tol सेकंड) कट या हलचल के पल पर खिसकाओ।
 * @param {Array} cues parseCueSheet().cues  @param {number[]} points वीडियो के पल (कट + हलचल)
 * @returns {{line:number, file:string, from:number, to:number, delta:number}[]}
 */
function snapProposals(cues, points, tol) {
  const T = tol || 0.4, out = [];
  if (!points || !points.length) return out;
  cues.forEach((c) => {
    if (c.type !== 'sfx' || !(c.start >= 0)) return;
    let best = null;
    points.forEach((pt) => { const d = pt - c.start; if (Math.abs(d) <= T && (best === null || Math.abs(d) < Math.abs(best))) best = d; });
    if (best !== null && Math.abs(best) >= 0.05) out.push({ line: c.line, file: c.files[0], from: c.start, to: Math.round((c.start + best) * 100) / 100, delta: Math.round(best * 100) / 100 });
  });
  return out;
}

module.exports = { snapProposals, pickSyncRows, frameTimes, buildWavePicArgs, buildSyncMessage, WIN_BEFORE, WIN_AFTER };
return module.exports;
})();

// ═══════════ SyncSheets ═══════════
const __SyncSheets = (() => {
const { formatTimeP } = __cues;

const ROWS_PER_SHEET = 4;
const CELL_H = 200;

/**
 * Sync-check pictures: for every row, 3 video frames (before / at / after) with the sound-effect waveform
 * below them and a red line at the cue time. Drawn off-screen and saved as JPG sheets.
 * rows: [{n, t, file, frames:[{t,uri,w,h}], wave: uri}]
 */
function SyncSheets({ rows, waveW, onDone, onError }) {
  const sheets = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_SHEET) sheets.push(rows.slice(i, i + ROWS_PER_SHEET));
  const f0 = rows[0].frames[0];
  const cellW = Math.round(CELL_H * (f0.w / f0.h));
  const total = cellW * 3 + 8;
  const refs = useRef([]);
  const loaded = useRef(0);
  const started = useRef(false);
  const need = rows.reduce((a, r) => a + 3 + (r.wave ? 1 : 0), 0);

  async function capture() {
    if (started.current) return;
    started.current = true;
    try {
      await new Promise((r) => setTimeout(r, 400));
      const out = [];
      for (let i = 0; i < sheets.length; i++) out.push(await captureRef(refs.current[i], { format: 'jpg', quality: 0.85, result: 'tmpfile' }));
      onDone(out);
    } catch (e) { onError(e); }
  }
  function one() { loaded.current += 1; if (loaded.current >= need) capture(); }
  useEffect(() => { const t = setTimeout(capture, 20000); return () => clearTimeout(t); }, []);

  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: -9000, top: 0 }}>
      {sheets.map((sh, si) => (
        <View key={si} collapsable={false} ref={(r) => { refs.current[si] = r; }} style={{ width: total, backgroundColor: '#000', marginBottom: 10 }}>
          {sh.map((r) => (
            <View key={r.n} style={{ marginBottom: 10 }}>
              <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700', paddingHorizontal: 4 }}>#{r.n} · cue {formatTimeP(r.t)} · {r.file}</Text>
              <View style={{ flexDirection: 'row' }}>
                {r.frames.map((f, i) => (
                  <View key={i} style={{ width: cellW, height: CELL_H, marginRight: i < 2 ? 4 : 0 }}>
                    <Image source={{ uri: f.uri }} style={{ width: cellW, height: CELL_H }} resizeMode="cover" onLoad={one} onError={one} />
                    <View style={{ position: 'absolute', left: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.75)', paddingHorizontal: 5 }}>
                      <Text style={{ color: i === 1 ? '#ff6b6b' : '#fff', fontSize: 14, fontWeight: '700' }}>{formatTimeP(f.t)}</Text>
                    </View>
                  </View>
                ))}
              </View>
              <View style={{ width: total, height: 80, backgroundColor: '#0b1220', marginTop: 4 }}>
                {r.wave ? <Image source={{ uri: r.wave }} style={{ width: total, height: 80 }} resizeMode="stretch" onLoad={one} onError={one} /> : null}
                <View style={{ position: 'absolute', left: Math.round(((r.t - r.t0) / 3) * total) - 1, top: 0, width: 2, height: 80, backgroundColor: '#ff3b3b' }} />
                <Text style={{ position: 'absolute', left: 4, top: 2, color: '#7aa', fontSize: 11 }}>{formatTimeP(r.t0)}</Text>
                <Text style={{ position: 'absolute', right: 4, top: 2, color: '#7aa', fontSize: 11 }}>{formatTimeP(r.t0 + 3)}</Text>
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
return { default: SyncSheets };
})();

// ═══════════ mixer ═══════════
const __mixer = (() => {
const module = { exports: {} };
/**
 * Builds the ffmpeg command that lays music / sfx / ambience on a video.
 *
 * - Voice (original audio) is kept and always wins: music is ducked with a sidechain compressor.
 * - Every cue stream is padded to the full video length so `amix` gives a constant 1/N scale,
 *   which is then undone with `volume=N` (works on ffmpeg 4.x - 7.x, no `normalize` option needed).
 * - The video stream is copied, not re-encoded.
 */

const AFMT = 'aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo';
const n = (x) => String(Math.round(x * 1000) / 1000);

function atempoChain(speed) {
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s *= 2; }
  if (Math.abs(s - 1) > 1e-6) out.push('atempo=' + n(s));
  return out;
}

const BASSY = /(bass|boom|sub|impact|hit|drop|thud|rumble|riser|swell|whoosh|swoosh)/i;
const CLICKY = /(click|tick|type|keyboard|key|shutter|pop|tap|ding)/i;

/** Phone speakers lose bass: lift bassy sounds a little, tone down very high/clicky ones. */
function phoneAdjustDb(cue) {
  if (cue.type === 'music') return 0;
  const name = cue.fileName || cue.filePath || '';
  if (BASSY.test(name)) return 3;
  if (CLICKY.test(name)) return -2;
  return 0;
}

// शुरुआत की चुप्पी काटना (-50 dB से नीचे का हिस्सा), ताकि आवाज़ ठीक समय पर सुनाई दे
const TRIM_SILENCE = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.02:detection=peak';
// छोटी फ़ाइल को दोहराना (लगभग 60 सेकंड तक की फ़ाइल पूरी दोहराई जाती है); चुप्पी कटने के बाद दोहराते हैं
const LOOP = 'aloop=loop=-1:size=2646000';

/** Tone / space / pitch effects for one cue (all plain ffmpeg filters, nothing special needed). */
function fxFilters(c, forTail) {
  const f = c.fx || {};
  const out = [];
  if (f.pitch) {
    const r = Math.pow(2, f.pitch / 12);
    out.push('asetrate=' + Math.round(44100 * r), 'aresample=44100', ...atempoChain(1 / r));
  }
  let low = f.lowcut, high = f.highcut, rev = f.reverb || 0, vol = 0;
  if (f.distance > 0) { // दूर की आवाज़: ऊँचे सुर घटते हैं, ज़ोर घटता है, गूँज बढ़ती है
    high = Math.min(high || 16000, 12000 - 9000 * f.distance);
    vol = -12 * f.distance;
    rev = Math.max(rev, 0.15 + 0.35 * f.distance);
  }
  if (low) out.push('highpass=f=' + n(low));
  if (high) out.push('lowpass=f=' + n(high));
  if (f.bass) out.push('bass=g=' + n(f.bass) + ':f=110');
  if (f.treble) out.push('treble=g=' + n(f.treble) + ':f=4500');
  if (f.comp) out.push('acompressor=threshold=0.1:ratio=4:attack=5:release=80:makeup=2');
  if (rev > 0 || f.echo > 0) {
    if (forTail) out.push('apad=pad_dur=1.5');
    if (rev > 0) out.push('aecho=0.8:0.88:40|70|110:' + n(0.5 * rev) + '|' + n(0.35 * rev) + '|' + n(0.25 * rev));
    if (f.echo > 0) out.push('aecho=0.8:0.8:320:' + n(0.6 * f.echo));
  }
  if (f.pan) {
    const a = f.pan > 0 ? 1 - f.pan : 1, b = f.pan < 0 ? 1 + f.pan : 1;
    out.push('pan=stereo|c0=' + n(a) + '*c0|c1=' + n(b) + '*c1');
  }
  return { filters: out, volDb: vol };
}

function cueFilter(c, idx, D, phoneMode, trimSilence) {
  const p = [AFMT];
  if (c.from > 0) p.push('atrim=start=' + n(c.from), 'asetpts=PTS-STARTPTS');
  else if (trimSilence) p.push(TRIM_SILENCE);
  if (c.type !== 'sfx') p.push(LOOP);
  p.push(...atempoChain(c.speed || 1));
  const hasLen = c.type !== 'sfx' || c.end != null;
  const L = hasLen ? Math.max(0.05, Math.min(c.end == null ? D : c.end, D) - c.start) : null;
  if (L != null) p.push('atrim=0:' + n(L), 'asetpts=PTS-STARTPTS');
  if (c.fx && c.fx.reverse) p.push('areverse');
  const fxr = fxFilters(c, L == null);
  p.push(...fxr.filters);
  if (c.fadeIn > 0) p.push('afade=t=in:st=0:d=' + n(L != null ? Math.min(c.fadeIn, L) : c.fadeIn));
  if (c.fadeOut > 0 && L != null) {
    const d = Math.min(c.fadeOut, L);
    p.push('afade=t=out:st=' + n(L - d) + ':d=' + n(d));
  }
  const db = c.volumeDb + (c.gainDb || 0) + fxr.volDb + (phoneMode ? phoneAdjustDb(c) : 0);
  p.push('volume=' + n(db) + 'dB');
  const ms = Math.round(c.start * 1000);
  if (ms > 0) p.push('adelay=' + ms + '|' + ms);
  p.push('apad=whole_dur=' + n(D), 'atrim=0:' + n(D));
  return '[' + idx + ':a]' + p.join(',') + '[c' + idx + ']';
}

function sumBus(labels, out) {
  if (labels.length === 1) return '[' + labels[0] + ']anull[' + out + ']';
  return labels.map((l) => '[' + l + ']').join('') + 'amix=inputs=' + labels.length +
    ':duration=longest:dropout_transition=0,volume=' + labels.length + '[' + out + ']';
}

/**
 * @param {object} o
 * @param {string} o.input      video path
 * @param {string} o.output     output mp4 path
 * @param {number} o.duration   video length in seconds
 * @param {boolean} o.hasAudio  video has its own (voice) audio
 * @param {Array}  o.cues       from resolveCues().resolved
 */
function buildMixArgs(o) {
  const D = o.duration;
  const duck = o.duck !== false, normalize = o.normalize !== false, phoneMode = !!o.phoneMode;
  const trimSilence = o.trimSilence !== false;
  const cues = o.cues || [];
  if (!cues.length) throw new Error('मिक्स करने के लिए कोई cue नहीं है');
  if (!(D > 0)) throw new Error('वीडियो की लंबाई पता नहीं');

  const args = ['-y', '-i', o.input];
  const filters = [];
  const musicL = [], otherL = [];
  cues.forEach((c, i) => {
    const idx = i + 1;
    if (!c.filePath) throw new Error('फ़ाइल का रास्ता नहीं मिला: ' + (c.fileName || ''));
    args.push('-i', c.filePath);
    filters.push(cueFilter(c, idx, D, phoneMode, trimSilence));
    (c.type === 'music' ? musicL : otherL).push('c' + idx);
  });

  const final = [];
  const useDuck = duck && o.hasAudio && musicL.length > 0;
  if (o.hasAudio) {
    let v = '[0:a]' + AFMT + (o.denoise ? ',afftdn=nr=12:nf=-30' : '') + ',volume=' + n(o.voiceDb || 0) + 'dB,apad=whole_dur=' + n(D) + ',atrim=0:' + n(D);
    v += useDuck ? ',asplit=2[v][sc]' : '[v]';
    filters.push(v);
    final.push('v');
  }
  if (musicL.length) {
    filters.push(sumBus(musicL, 'mus'));
    if (useDuck) {
      const th = o.duckThreshold || 0.03, ratio = o.duckRatio || 8;
      filters.push('[mus][sc]sidechaincompress=threshold=' + n(th) + ':ratio=' + n(ratio) +
        ':attack=' + (o.duckAttackMs || 25) + ':release=' + (o.duckReleaseMs || 600) + ':makeup=1[musd]');
      final.push('musd');
    } else final.push('mus');
  }
  if (otherL.length) { filters.push(sumBus(otherL, 'oth')); final.push('oth'); }

  let tail = final.length === 1 ? '[' + final[0] + ']anull'
    : final.map((l) => '[' + l + ']').join('') + 'amix=inputs=' + final.length + ':duration=longest:dropout_transition=0,volume=' + final.length;
  tail += ',alimiter=limit=0.9:level=0';
  if (normalize) tail += ',loudnorm=I=' + (isFinite(o.lufs) ? Math.max(-30, Math.min(-8, o.lufs)) : -16) + ':TP=-1.5:LRA=11';
  tail += ',aresample=48000[aout]';
  filters.push(tail);

  const graph = filters.join(';');
  if (o.audioOnly) {
    // सिर्फ़ आवाज़ (sync-check की तरंग बनाने के लिए), वीडियो नहीं
    args.push('-filter_complex', graph, '-map', '[aout]', '-c:a', 'pcm_s16le', '-ar', '16000', '-t', n(D), o.output);
    return { args, graph };
  }
  args.push('-filter_complex', graph, '-map', '0:v:0', '-map', '[aout]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-t', n(D), '-movflags', '+faststart', o.output);
  return { args, graph };
}

module.exports = { buildMixArgs, phoneAdjustDb, atempoChain };
return module.exports;
})();

// ═══════════ report ═══════════
const __report = (() => {
const module = { exports: {} };
/**
 * Level report ("ears for the whole mix"): measures the voice, the music bus and the sfx/ambience bus every 100 ms
 * and turns it into a text the AI can read: a timeline plus, for every cue, how loud it really is, how loud the
 * voice is at that moment, and flags (too quiet, covers the voice, music too loud under speech ...).
 */
const { formatTime } = __cues;
const { escFile } = __ears;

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
return module.exports;
})();

// ═══════════ reportNative ═══════════
const __reportNative = (() => {
const { run } = __ffmpeg;
const { cacheDir, toPath, readText, remove } = __fs;
const { stageCues } = __library;
const { buildMixArgs } = __mixer;
const { buildLevelArgs, parseEnvelope, buildReport } = __report;

async function envelopeOf(path) {
  const f = cacheDir + 'syncora_lv_' + Date.now() + '.txt';
  try {
    const r = await run(buildLevelArgs(path, toPath(f)));
    if (!r.ok) return null;
    return parseEnvelope(await readText(f));
  } catch (e) { return null; } finally { await remove(f); }
}

async function busEnvelope(p, cues, opts) {
  if (!cues.length) return null;
  const wav = cacheDir + 'syncora_bus_' + Date.now() + '.wav';
  try {
    const staged = await stageCues(cues);
    const { args } = buildMixArgs({
      input: p.videoPath, output: toPath(wav), duration: p.info.duration, hasAudio: false,
      duck: false, normalize: false, trimSilence: opts.trim, phoneMode: false, cues: staged, audioOnly: true,
    });
    const r = await run(args, { durationSec: p.info.duration });
    return r.ok ? await envelopeOf(toPath(wav)) : null;
  } finally { await remove(wav); }
}

/** पूरी रिपोर्ट: बोली, संगीत और SFX+वातावरण को अलग-अलग नापकर हर cue की जाँच। */
async function makeLevelReport(p, resolved, opts, say) {
  const D = p.info.duration;
  say('बोली नाप रहा हूँ…');
  const voice = p.info.hasAudio ? await envelopeOf(p.videoPath) : null;
  say('संगीत नाप रहा हूँ…');
  const music = await busEnvelope(p, resolved.filter((c) => c.type === 'music'), opts);
  say('SFX और वातावरण नाप रहा हूँ…');
  const fx = await busEnvelope(p, resolved.filter((c) => c.type !== 'music'), opts);
  const cues = resolved.map((c) => {
    const e = c.ears;
    return Object.assign({}, c, { audibleLen: e && e.audibleEnd != null ? Math.max(0.3, e.audibleEnd - (e.lead || 0)) : undefined });
  });
  return buildReport({ duration: D, voice, music, fx, cues, fileName: p.fileName || 'video' });
}
return { makeLevelReport };
})();

// ═══════════ draft ═══════════
const __draft = (() => {
const module = { exports: {} };
/**
 * First draft cue sheet WITHOUT the AI: a music bed, a whoosh on every real cut, small hits on the strongest
 * motion peaks and (for cinematic) a wind bed. It is only a starting point; the AI or the creator refines it.
 */
const MOODS = {
  entertainment: { bpm: 112, chords: 'C G Am F', inst: 'pluck', pattern: 'arp', drums: 'beat', wind: false },
  explainer: { bpm: 96, chords: 'C Am F G', inst: 'piano', pattern: 'broken', drums: 'none', wind: false },
  cinematic: { bpm: 68, chords: 'Am F C G', inst: 'strings', pattern: 'pad', drums: 'none', wind: true },
  minimal: { bpm: 84, chords: 'Cmaj7 Am7 Fmaj7 G', inst: 'harp', pattern: 'broken', drums: 'none', wind: false },
};
const r1 = (x) => Math.round(x * 10) / 10;

function draftCueSheet(o) {
  const D = Math.max(5, Math.round(o.duration));
  const mood = MOODS[o.universe] || MOODS.cinematic;
  const L = [];
  L.push('# मसौदा: ऐप ने बिना AI के बनाया। आगे AI से या हाथ से सुधारें।');
  L.push('SCORE bed | bpm=' + mood.bpm + ' | chords=' + mood.chords + ' | inst=' + mood.inst + ' | pattern=' + mood.pattern +
    ' | len=' + Math.min(D + 2, 240) + ' | drums=' + mood.drums + ' | melody=0 | build=' + (mood.drums === 'none' ? 0 : 1));
  L.push('0 | end | music | bed.wav | -24 | 2/3');
  if (mood.wind) L.push('0 | end | ambience | SYNTH:wind dur=' + Math.min(D, 60) + ' gust=0.4 | -32 | 3/3');
  let last = -9, n = 0;
  (o.cuts || []).forEach((c) => {
    if (n >= 14 || c < 1 || c - last < 1.5) return;
    L.push(r1(c) + ' | | sfx | SYNTH:whoosh dur=0.7 bright=0.6 | -14 | | | | | peak');
    last = c; n++;
  });
  const strong = (o.moments || []).slice().sort((a, b) => b.strength - a.strength).slice(0, 6).sort((a, b) => a.t - b.t);
  let lastHit = -9;
  strong.forEach((m) => {
    if (m.t - lastHit < 1.2 || (o.cuts || []).some((c) => Math.abs(c - m.t) < 0.5)) return;
    L.push(r1(m.t) + ' | | sfx | SYNTH:thud | -16 | | | | | peak');
    lastHit = m.t;
  });
  return L.join('\n');
}
module.exports = { draftCueSheet, MOODS };
return module.exports;
})();

// ═══════════ loudness ═══════════
const __loudness = (() => {
const module = { exports: {} };
/** Whole-mix loudness (LUFS) like YouTube measures it. */
function buildLoudnessArgs(input) {
  return ['-hide_banner', '-nostats', '-i', input, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'];
}
/** @returns {{lufs:number, lra:number, peak:number}|null} from the "Summary:" block of ffmpeg's ebur128 log */
function parseLoudness(log) {
  const t = String(log || '');
  const i = t.lastIndexOf('Summary:');
  const s = i >= 0 ? t.slice(i) : t;
  const num = (re) => { const m = s.match(re); return m ? parseFloat(m[1]) : null; };
  const lufs = num(/I:\s*(-?[\d.]+)\s*LUFS/), lra = num(/LRA:\s*(-?[\d.]+)\s*LU/), peak = num(/Peak:\s*(-?[\d.]+)\s*dBFS/);
  if (lufs === null) return null;
  return { lufs, lra: lra === null ? 0 : lra, peak: peak === null ? 0 : peak };
}
/** plain-words verdict in Hindi for the creator */
function verdictHi(m, target) {
  const T = isFinite(target) ? target : -14;
  const out = [];
  const d = m.lufs - T;
  if (Math.abs(d) <= 1.5) out.push('आवाज़ का स्तर ठीक है (' + m.lufs + ' LUFS, लक्ष्य ' + T + ')');
  else if (d > 0) out.push('मिक्स ज़रूरत से ' + Math.round(d * 10) / 10 + ' LUFS तेज़ है (' + m.lufs + ')');
  else out.push('मिक्स ' + Math.round(-d * 10) / 10 + ' LUFS धीमा है (' + m.lufs + ')');
  if (m.peak > -1) out.push('peak ' + m.peak + ' dB पर है: कटकटाहट (clipping) का ख़तरा');
  if (m.lra > 12) out.push('ऊँच-नीच (LRA ' + m.lra + ') काफ़ी ज़्यादा है, शांत और तेज़ हिस्से बहुत अलग हैं');
  return out;
}
module.exports = { buildLoudnessArgs, parseLoudness, verdictHi };
return module.exports;
})();

// ═══════════ autofetch ═══════════
const __autofetch = (() => {
const module = { exports: {} };
/**
 * Automatic sound finding on Openverse. The app cannot hear, so it ranks results from their title, tags,
 * category and length only. The person can listen afterwards and ask for the next candidate.
 */
const { searchAll, toEnglish } = __sources;

const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'for', 'with', 'in', 'on', 'to', 'mp3', 'wav', 'ogg', 'm4a', 'flac', 'sound', 'sfx', 'file']);

function words(text) {
  return toEnglish(text).toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !STOP.has(w));
}

/** job: {name, type, spanSec?, search?: string[], description?} -> पहले पूरे शब्द, फिर कम होते शब्द */
function buildQueries(job) {
  const out = [];
  const add = (q) => { q = String(q || '').trim(); if (q && !out.includes(q)) out.push(q); };
  const base = job.search && job.search.length ? words(job.search.join(' ')) : words(job.name);
  add(base.join(' '));
  add(base.slice(0, 2).join(' '));
  add(base[0]);
  return out;
}

function queryWords(job) {
  const base = job.search && job.search.length ? job.search.join(' ') : job.name;
  return words(base);
}

const BAD_CATEGORY = /(pronunciation|audiobook|podcast|news|spoken)/i;

function score(r, job, qw) {
  let sc = 0;
  const hay = (r.title + ' ' + (r.tags || []).join(' ')).toLowerCase();
  for (const w of qw) if (hay.includes(w)) sc += 2;
  const cat = String(r.category || '');
  if (BAD_CATEGORY.test(cat)) sc -= 10;
  if (job.type === 'music' && /music/i.test(cat)) sc += 3;
  if (job.type !== 'music' && /sound_effect/i.test(cat)) sc += 3;
  const d = r.durationSec;
  if (d != null) {
    if (job.type === 'sfx') { sc += d <= 20 ? 2 : d <= 60 ? 0 : -3; }
    else {
      const need = job.spanSec || 30;
      if (d >= Math.min(need, 90)) sc += 2; else if (d >= 20) sc += 1; else sc -= 1;
      if (d > 360) sc -= 4;
    }
  }
  if (/^(mp3|ogg|wav|flac|m4a)$/i.test(r.filetype || '')) sc += 1;
  return sc;
}

function rank(results, job) {
  const qw = queryWords(job);
  const seen = new Set();
  return results
    .filter((r) => { if (seen.has(r.url)) return false; seen.add(r.url); return true; })
    .map((r) => ({ r, sc: score(r, job, qw) }))
    .filter((x) => x.sc > -5)
    .sort((a, b) => b.sc - a.sc)
    .map((x) => x.r);
}

/** Returns ranked candidates (best first), up to 5. opts: {fetchImpl, freesoundKey, openverseToken, sources, delayMs} */
async function findCandidates(job, opts) {
  const o = opts || {};
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const all = [];
  let failed = null, n = 0;
  for (const q of buildQueries(job)) {
    if (n++ > 0) await sleep(o.delayMs == null ? 400 : o.delayMs);
    const res = await searchAll(q, o);
    all.push(...res.results);
    if (res.errors.length) failed = res.errors[0];
    if (rank(all, job).length >= 3) break;
  }
  if (!all.length && failed) throw new Error(failed.message);
  return rank(all, job).slice(0, 5);
}

module.exports = { findCandidates, buildQueries, rank, score, words };
return module.exports;
})();

// ═══════════ synthNative ═══════════
const __synthNative = (() => {
const { cacheDir, toPath, writeBase64, remove } = __fs;
const { addToLibrary, sanitizeName } = __library;
const { norm } = __cues;
const SYN = __synth;

const pause = () => new Promise((r) => setTimeout(r, 30));

/** इस नाम की आवाज़ ऐप खुद बना सकता है? SYNTH की या SCORE की। लौटाता है {kind:'synth'|'score', ...} या null */
function generatorFor(name, scores) {
  const sy = SYN.parseSynthName(name);
  if (sy) return { kind: 'synth', synth: sy };
  const key = norm(name);
  const sc = (scores || []).find((s) => norm(s.name) === key);
  return sc ? { kind: 'score', score: sc } : null;
}

/** आवाज़ बनाकर लाइब्रेरी (आपके फ़ोल्डर) में .wav के रूप में सेव करो। नई लाइब्रेरी सूची लौटाता है (.added के साथ)। */
async function generateToLibrary(name, type, gen) {
  await pause();
  let res, fname;
  if (gen.kind === 'synth') {
    res = SYN.makeSfx(gen.synth.kind, gen.synth.params, 4242);
    fname = SYN.synthFileName(gen.synth.kind, gen.synth.params);
  } else {
    res = SYN.renderScore(gen.score);
    fname = sanitizeName(gen.score.name) + '.wav';
  }
  const tmp = cacheDir + 'syncora_gen_' + Date.now() + '.wav';
  await writeBase64(tmp, SYN.toBase64(SYN.toWav(res.samples, res.sr)));
  try {
    return await addToLibrary({ uri: tmp, name: fname, type: type || (gen.kind === 'score' ? 'music' : (res.loopy ? 'ambience' : 'sfx')), source: 'synth' });
  } finally { await remove(tmp); }
}
return { generatorFor, generateToLibrary };
})();

// ═══════════ MixScreen ═══════════
const __MixScreen = (() => {
const { Card, H, Sub, Btn, Chip, C } = __theme;
const FolderCard = __FolderCard.default;
const { parseCueSheet, resolveCues, shiftCueLine, formatTime, formatTimeP, toggleFxToken, getCueFx, parseFx, bumpCueVolume, bumpCueFade, bumpFx, removeCueLine, appendCueLine, setCueSeed } = __cues;
const { SIZES, ENCODERS, buildRenderArgs, targetSize } = __render;
const { pickSyncRows, frameTimes, buildWavePicArgs, buildSyncMessage, snapProposals } = __sync;
const SyncSheets = __SyncSheets.default;
const LongText = __LongText.default;
const { extractFrames } = __media;
const { makeLevelReport } = __reportNative;
const { buildReportMessage } = __report;
const { draftCueSheet } = __draft;
const { buildLoudnessArgs, parseLoudness, verdictHi } = __loudness;
const { buildMixArgs } = __mixer;
const { findCandidates } = __autofetch;
const { searchOptions } = __settings;
const { run } = __ffmpeg;
const BG = __background;
const { toPath, remove, cacheDir } = __fs;
const { DEFAULT_MIX, projectDir, copyIntoProject } = __projects;
const { pickAndAdd, addFromOpenverse } = __pickers;
const { loadLibrary, removeFromLibrary, guessType, stageCues } = __library;
const { playPreview, stopPreview } = __preview;
const { generatorFor, generateToLibrary } = __synthNative;

function Player({ uri, active, seek }) {
  const player = useVideoPlayer(uri, (pl) => { pl.loop = false; });
  // "▶ देखो" दबाने पर वीडियो उसी समय से चलने लगे
  useEffect(() => {
    if (!seek || !seek.n) return;
    try { player.currentTime = seek.t; player.play(); } catch (e) { /* ignore */ }
  }, [seek && seek.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // दूसरे टैब पर जाते ही वीडियो रुक जाए
  useEffect(() => { if (!active) { try { player.pause(); } catch (e) { /* ignore */ } } }, [active, player]);
  return <VideoView player={player} style={{ width: '100%', height: 230, backgroundColor: '#000' }} nativeControls allowsFullscreen surfaceType="textureView" />;
}

function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').trim().split(/\s+/).slice(0, 4).join('_') || 'sound';
}
const readable = (name) => String(name).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_-]+/g, ' ');
const TYPE_HI = { music: 'Music', ambience: 'Ambience', sfx: 'SFX' };
const FX_CHIPS = [['Far', 'distance=0.6'], ['Reverb', 'reverb=0.4'], ['Bass', 'bass=6'], ['Thin', 'lowcut=300'], ['Soft', 'highcut=5000'], ['Bright', 'treble=5'], ['Reverse', 'reverse'], ['Compress', 'comp'], ['Left', 'pan=-0.7'], ['Right', 'pan=0.7'], ['Low', 'pitch=-3'], ['High', 'pitch=3']];

function computeCheck(text, p, lib, levelMatch) {
  const parsed = parseCueSheet(text);
  const duration = p.info ? p.info.duration : 600;
  const r = resolveCues(parsed.cues, { duration, library: lib, levelMatch: !!levelMatch });
  const seen = new Set();
  const missing = r.missing.filter((m) => { const k = m.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  const seenF = new Set();
  const found = r.resolved.filter((c) => { const k = c.fileName.toLowerCase(); if (seenF.has(k)) return false; seenF.add(k); return true; });
  return { parsed, resolved: r.resolved, missing, found, warnings: r.warnings };
}

function MixScreen({ project: p, setProject, projectId, library, setLibrary, active }) {
  // cue sheet, स्विच, मिक्स की हुई वीडियो और अपने आप जुड़ी आवाज़ें प्रोजेक्ट में सेव रहती हैं
  const M = Object.assign({}, DEFAULT_MIX, p.mix || {});
  const setM = (patch) => setProject((old) => Object.assign({}, old, { mix: Object.assign({}, DEFAULT_MIX, old.mix || {}, patch) }));
  const text = M.text, duck = M.duck, normalize = M.normalize, phone = M.phone, trim = M.trim;
  const out = M.outUri, showMixed = M.showMixed, autoRes = M.autoRes || [];
  const setDuck = (v) => setM({ duck: v });
  const setNormalize = (v) => setM({ normalize: v });
  const setPhone = (v) => setM({ phone: v });
  const setTrim = (v) => setM({ trim: v });
  const setShowMixed = (v) => setM({ showMixed: v });
  const setAutoRes = (v) => setM({ autoRes: v });
  const markChecked = () => setM({ checked: true });
  const check = useMemo(
    () => (M.checked && M.text.trim() ? computeCheck(M.text, p, library, M.level !== false) : null),
    [M.checked, M.text, library, p.info, M.level], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState('');
  const [autoBusy, setAutoBusy] = useState('');
  const [working, setWorking] = useState('');
  const [playing, setPlaying] = useState('');
  const [seek, setSeek] = useState(null);
  const [fxOpen, setFxOpen] = useState(0);
  const [showList, setShowList] = useState(false);
  const [timing, setTiming] = useState(false);
  const scrollRef = useRef(null);
  const [syncBusy, setSyncBusy] = useState('');
  const [syncRows, setSyncRows] = useState(null);
  const [rBusy, setRBusy] = useState(false);
  const [rProg, setRProg] = useState(0);
  const [rErr, setRErr] = useState('');

  // "जाँचो": पहले फ़ोल्डर दोबारा पढ़ता है, फिर मिलान करता है
  async function recheck() {
    try {
      setLibrary(await loadLibrary());
      setErr('');
      markChecked();
    } catch (e) { Alert.alert('Check failed', e.message || String(e)); }
  }

  async function paste() {
    const t = await Clipboard.getStringAsync();
    if (t) setM({ text: t, checked: false });
  }

  async function addFor(name, type) {
    try {
      const items = await pickAndAdd({ requestedName: name, type });
      if (items) { setLibrary(items); markChecked(); }
    } catch (e) { Alert.alert('File not added', e.message || String(e)); }
  }

  async function copyText(t) {
    await Clipboard.setStringAsync(t);
    Alert.alert('Copied', t);
  }

  // ऐप खुद बना सकता है: SYNTH:… वाली आवाज़ें और SCORE वाला संगीत (बिना इंटरनेट)
  function generable(chk) {
    return chk.missing.map((m) => ({ m, gen: generatorFor(m.name, chk.parsed.scores) })).filter((x) => x.gen);
  }
  async function generateAll(startItems) {
    let items = startItems;
    const chk = computeCheck(text, p, items);
    const list = generable(chk);
    const done = {};
    for (let i = 0; i < list.length; i++) {
      const { m, gen } = list[i];
      if (done[m.name.toLowerCase()]) continue;
      done[m.name.toLowerCase()] = 1;
      setWorking(m.name);
      setAutoBusy('बना रहा हूँ ' + (i + 1) + '/' + list.length + ': ' + readable(m.name));
      try { items = await generateToLibrary(m.name, m.type, gen); setLibrary(items); }
      catch (e) { Alert.alert('Failed: ' + readable(m.name), e.message || String(e)); }
    }
    setWorking(''); setAutoBusy('');
    return items;
  }
  function makeGenerated(...a) { return BG.keepAlive('आवाज़ें बन रही हैं', () => makeGeneratedImpl(...a)); }
  async function makeGeneratedImpl() {
    stopPreview();
    try {
      let items = await loadLibrary();
      items = await generateAll(items);
      setLibrary(items);
      markChecked();
    } catch (e) { setWorking(''); setAutoBusy(''); Alert.alert('Failed', e.message || String(e)); }
  }

  // हर आवाज़ मिलते ही सूची में ✓ लग जाता है; पूरे इंतज़ार की ज़रूरत नहीं
  function autoAll(...a) { return BG.keepAlive('आवाज़ें खोज रहा हूँ', () => autoAllImpl(...a)); }
  async function autoAllImpl() {
    if (!text.trim()) return;
    stopPreview();
    setAutoRes([]);
    let items;
    try { items = await loadLibrary(); setLibrary(items); } catch (e) { items = library; }
    try { items = await generateAll(items); } catch (e) { /* आगे Openverse से कोशिश होगी */ }
    const first = computeCheck(text, p, items);
    const jobs = [];
    first.missing.forEach((m) => jobs.push({ name: m.name, type: m.type, spanSec: m.spanSec, search: [] }));
    (first.parsed.needs || []).forEach((nd) => {
      const nm = slug(nd.description);
      const hint = (nd.search || []).join(' ') + ' ' + nd.description;
      const type = /music|संगीत|theme|piano|strings|flute|veena|score|bgm/i.test(hint) ? 'music' : guessType(nm + ' ' + hint);
      jobs.push({ name: nm, type, search: nd.search || [], description: nd.description, isNeed: true });
    });
    if (!jobs.length) { setAutoBusy(''); return; }
    const log = [];
    const searchOpts = await searchOptions();
    try {
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        setWorking(job.name);
        setAutoBusy('खोज रहा हूँ ' + (i + 1) + '/' + jobs.length + ': ' + readable(job.name));
        try {
          const cands = await findCandidates(job, searchOpts);
          if (!cands.length) { log.push(Object.assign({}, job, { failed: 'कुछ नहीं मिला' })); setAutoRes(log.slice()); continue; }
          setAutoBusy('डाउनलोड कर रहा हूँ ' + (i + 1) + '/' + jobs.length + ': ' + cands[0].title);
          items = await addFromOpenverse(cands[0], job.name, job.type);
          const added = items.added;
          log.push(Object.assign({}, job, { cands, idx: 0, itemId: added ? added.id : null, itemUri: added ? added.uri : null, fileName: added ? added.name : job.name }));
          setLibrary(items);
          setAutoRes(log.slice());
        } catch (e) {
          log.push(Object.assign({}, job, { failed: e.message || String(e) }));
          setAutoRes(log.slice());
          if (/बहुत अनुरोध/.test(e.message || '')) break;
        }
      }
    } finally {
      setWorking('');
      setAutoBusy('');
    }
  }

  async function nextCandidate(i) {
    const r = autoRes[i];
    if (!r || !r.cands || r.idx + 1 >= r.cands.length || !r.itemId) return;
    try {
      stopPreview();
      setAutoBusy('दूसरी आवाज़ लगा रहा हूँ…');
      await removeFromLibrary(r.itemId);
      const c = r.cands[r.idx + 1];
      const items = await addFromOpenverse(c, r.name, r.type);
      const added = items.added;
      const copy = autoRes.slice();
      copy[i] = Object.assign({}, r, { idx: r.idx + 1, itemId: added ? added.id : null, itemUri: added ? added.uri : null, fileName: added ? added.name : r.name });
      setLibrary(items); setAutoRes(copy);
    } catch (e) { Alert.alert('Could not change', e.message || String(e)); }
    setAutoBusy('');
  }

  function togglePlay(r) {
    if (playing === r.itemId) { stopPreview(); return; }
    const ok = playPreview(r.itemUri, () => setPlaying(''));
    setPlaying(ok ? r.itemId : '');
    if (!ok) Alert.alert('Cannot play', 'यह फ़ाइल चल नहीं पाई।');
  }

  function mix(...a) { return BG.keepAlive('मिक्स बन रहा है', () => mixImpl(...a)); }
  async function mixImpl() {
    if (!p.videoPath || !p.info || p.videoMissing) { Alert.alert('Choose a video first', 'Video टैब में वीडियो चुनिए।'); return; }
    if (!check || !check.resolved.length) { Alert.alert('No sound ready', 'कम से कम एक आवाज़ मिलनी चाहिए। "Check" दबाइए और आवाज़ें जोड़िए।'); return; }
    stopPreview();
    setBusy(true); setProgress(0); setErr('');
    try {
      const outUri = projectDir(projectId) + 'mix_' + Date.now() + '.mp4';
      const cues = await stageCues(check.resolved); // सिर्फ़ मिली हुई आवाज़ें; जो नहीं मिलीं वे छूट जाती हैं
      const { args } = buildMixArgs({
        input: p.videoPath, output: toPath(outUri), duration: p.info.duration, hasAudio: p.info.hasAudio,
        cues, duck, normalize, phoneMode: phone, trimSilence: trim, lufs: M.lufs || -16,
      });
      const res = await run(args, { durationSec: p.info.duration, onProgress: setProgress, label: 'मिक्स बन रहा है' });
      if (res.ok) {
        if (M.outUri && M.outUri !== outUri) await remove(M.outUri);
        if (M.renderUri) await remove(M.renderUri); // पुराना रेंडर नई मिक्स से मेल नहीं खाता
        setM({ outUri, showMixed: true, renderUri: null, renderLabel: '', loud: null });
      }
      else setErr('मिक्स नहीं हो सका। आख़िरी संदेश:\n' + res.logs.split('\n').slice(-6).join('\n'));
    } catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  }

  async function saveFile(uri) {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { Alert.alert('Permission needed', 'गैलरी में सेव करने के लिए अनुमति दीजिए।'); return; }
      await MediaLibrary.createAssetAsync(uri);
      Alert.alert('Saved', 'वीडियो गैलरी में है।');
    } catch (e) { Alert.alert('Save failed', e.message || String(e)); }
  }
  async function shareFile(uri) {
    try { await Sharing.shareAsync(uri, { mimeType: 'video/mp4' }); } catch (e) { Alert.alert('Share failed', e.message || String(e)); }
  }
  const saveOut = () => saveFile(out);
  const shareOut = () => shareFile(out);

  function toggleFx(line, token) { setM({ text: toggleFxToken(M.text, line, token), syncSheets: null }); }
  // हलचल/कट के पल पर cue खिसकाने के सुझाव
  const snapPoints = p.analysis ? (p.analysis.cuts || []).concat((p.analysis.moments || []).map((m) => m.t)) : [];
  const snaps = check ? snapProposals(check.parsed.cues, snapPoints, 0.4) : [];
  function applySnaps() {
    let t = M.text;
    snaps.forEach((x) => { t = shiftCueLine(t, x.line, x.delta); });
    setM({ text: t, syncSheets: null });
  }

  // ---- cue संपादन: ज़ोर, fade, fx की मात्रा, दूसरा रूप, हटाना, जोड़ना ----
  const [addOpen, setAddOpen] = useState(false);
  const [addTime, setAddTime] = useState('');
  const [addFilter, setAddFilter] = useState('');
  const edit = (fn) => setM({ text: fn(M.text), syncSheets: null });
  function removeCue(line) {
    Alert.alert('Delete this cue?', 'लाइन ' + line + ' cue sheet से हट जाएगी।', [
      { text: 'No', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { setFxOpen(0); edit((t) => removeCueLine(t, line)); } },
    ]);
  }
  function addCueFrom(item) {
    const t = parseFloat(String(addTime).replace(',', '.'));
    if (!isFinite(t) || t < 0) { Alert.alert('Time needed', 'पहले समय सेकंड में लिखिए, जैसे 12.4'); return; }
    const type = item.type || 'sfx';
    const line = Math.round(t * 10) / 10 + ' | ' + (type === 'sfx' ? '' : 'end') + ' | ' + type + ' | ' + item.name;
    setM({ text: appendCueLine(M.text, line), checked: true, syncSheets: null });
    setAddOpen(false);
  }
  function draftFirst() {
    if (!p.analysis || !p.info) return;
    const make = () => setM({ text: draftCueSheet({ duration: p.info.duration, universe: p.universe, cuts: p.analysis.cuts || [], moments: p.analysis.moments || [] }), checked: false, syncSheets: null });
    if (M.text.trim()) Alert.alert('Replace cue sheet?', 'मसौदा आपकी लिखी हुई cue sheet की जगह ले लेगा।', [{ text: 'No', style: 'cancel' }, { text: 'Yes', onPress: make }]);
    else make();
  }

  // ---- पूरी मिक्स की आवाज़ का स्तर (LUFS) ----
  const [loudBusy, setLoudBusy] = useState(false);
  async function measureLoud() {
    if (!out) return;
    setLoudBusy(true);
    try {
      const r = await run(buildLoudnessArgs(toPath(out)));
      const m = parseLoudness(r.logs);
      if (!m) throw new Error('स्तर नहीं पढ़ा जा सका');
      setM({ loud: m });
    } catch (e) { Alert.alert('Loudness failed', e.message || String(e)); }
    setLoudBusy(false);
  }
  async function shareImage(u) {
    try { await Sharing.shareAsync(u, { mimeType: 'image/jpeg' }); } catch (e) { Alert.alert('Share failed', e.message || String(e)); }
  }

  // ---- cue का समय थोड़ा आगे/पीछे करना ----
  const step = M.nudge || 0.25;
  function nudge(line, dir) {
    setM({ text: shiftCueLine(M.text, line, dir * step), syncSheets: null });
  }
  function watch(t) {
    setSeek({ t: Math.max(0, t - 1), n: Date.now() });
    if (scrollRef.current) scrollRef.current.scrollTo({ y: 0, animated: true });
  }

  // ---- sync-check चित्र: हर आवाज़ के लिए 3 फ्रेम + तरंग ----
  function makeSync(...a) { return BG.keepAlive('जाँच के चित्र बन रहे हैं', () => makeSyncImpl(...a)); }
  async function makeSyncImpl() {
    if (!check || !p.info || p.videoMissing) return;
    const sfx = check.resolved.filter((c) => c.type === 'sfx');
    if (!sfx.length) { Alert.alert('No SFX', 'जाँचने के लिए कम से कम एक SFX cue चाहिए।'); return; }
    stopPreview();
    const wav = cacheDir + 'syncora_sfxonly.wav';
    try {
      setSyncBusy('SFX की तरंग बना रहा हूँ…');
      const cues = await stageCues(sfx);
      const { args } = buildMixArgs({
        input: p.videoPath, output: toPath(wav), duration: p.info.duration, hasAudio: false,
        duck: false, normalize: false, trimSilence: trim, cues, audioOnly: true,
      });
      const r = await run(args, { durationSec: p.info.duration });
      if (!r.ok) throw new Error('तरंग नहीं बन सकी: ' + r.logs.split('\n').slice(-3).join(' '));
      const stamp = Date.now().toString(36);
      const picks = pickSyncRows(sfx, M.text.split(/\r?\n/), p.info.duration, 36);
      const rows = [];
      for (let i = 0; i < picks.length; i++) {
        const pk = picks[i];
        setSyncBusy('चित्र बना रहा हूँ ' + (i + 1) + '/' + picks.length + '…');
        const frames = await extractFrames(p.videoUri, frameTimes(pk.t, p.info.duration));
        if (frames.length < 3) continue;
        const png = cacheDir + 'syncora_w' + stamp + '_' + pk.n + '.png'; // हर बार नया नाम, ताकि पुरानी तस्वीर cache से न आए
        const rw = await run(buildWavePicArgs(toPath(wav), pk.t, toPath(png), 960, 80));
        rows.push(Object.assign({}, pk, { frames, wave: rw.ok ? png : null }));
      }
      if (!rows.length) throw new Error('कोई चित्र नहीं बन सका');
      setSyncBusy('चित्र जोड़ रहा हूँ…');
      setSyncRows(rows);
    } catch (e) {
      setSyncBusy('');
      Alert.alert('Sync images failed', e.message || String(e));
    }
    await remove(wav);
  }
  async function syncDone(uris) {
    const rows = syncRows || [];
    try {
      const saved = [];
      for (let i = 0; i < uris.length; i++) saved.push(await copyIntoProject(projectId, uris[i], 'sync_' + (i + 1) + '.jpg'));
      setM({ syncSheets: saved, syncMsg: buildSyncMessage(rows, p.fileName || 'video') });
    } catch (e) { Alert.alert('Save failed', e.message || String(e)); }
    for (const r of rows) if (r.wave) await remove(r.wave);
    setSyncRows(null); setSyncBusy('');
  }
  function syncFailed(e) {
    setSyncRows(null); setSyncBusy('');
    Alert.alert('Could not make images', (e && e.message) || String(e));
  }
  async function saveSync() {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { Alert.alert('Permission needed', 'चित्र गैलरी में सेव करने के लिए अनुमति दीजिए।'); return; }
      for (const u of M.syncSheets) await MediaLibrary.createAssetAsync(u);
      Alert.alert('Saved', M.syncSheets.length + ' चित्र गैलरी में हैं। इसी क्रम में AI को दीजिए।');
    } catch (e) { Alert.alert('Save failed', e.message || String(e)); }
  }
  async function copySyncMsg() {
    await Clipboard.setStringAsync(M.syncMsg || '');
    Alert.alert('Copied', 'AI में पहले चित्र जोड़िए, फिर यह संदेश चिपकाइए। जवाब में जो सुधरी लाइनें आएँ उन्हें ऊपर cue sheet में बदल दीजिए।');
  }

  // ---- आवाज़ की रिपोर्ट (AI के लिए): बोली/संगीत/SFX का ज़ोर और हर cue की जाँच ----
  const [repBusy, setRepBusy] = useState('');
  function makeReport(...a) { return BG.keepAlive('आवाज़ की रिपोर्ट बन रही है', () => makeReportImpl(...a)); }
  async function makeReportImpl() {
    if (!check || !check.resolved.length || !p.info || p.videoMissing) return;
    stopPreview();
    try {
      setRepBusy('शुरू कर रहा हूँ…');
      const rep = await makeLevelReport(p, check.resolved, { trim }, setRepBusy);
      setM({ prevFlags: M.reportText ? M.reportFlags : null, reportText: rep.text, reportFlags: rep.flags, reportRows: rep.rows, flagHistory: (M.flagHistory || []).concat([rep.flags]).slice(-8) });
    } catch (e) { Alert.alert('Report failed', e.message || String(e)); }
    setRepBusy('');
  }
  async function copyReport() {
    await Clipboard.setStringAsync(buildReportMessage(M.reportText, p.fileName || 'video'));
    Alert.alert('Copied', 'इसे AI में चिपकाइए। जवाब में जो सुधरी लाइनें आएँ उन्हें ऊपर cue sheet में बदल दीजिए।');
  }

  // ---- रेंडर: चुने हुए साइज़ और fps में MP4 ----
  const rSize = M.rSize || '1080';
  const rFps = M.rFps === undefined ? 30 : M.rFps;
  const sizeInfo = SIZES.find((k) => k.key === rSize) || SIZES[1];
  const target = p.info && p.info.width ? targetSize(p.info.width, p.info.height, sizeInfo.short) : null;
  const upscale = !!(p.info && p.info.width && Math.min(p.info.width, p.info.height) < sizeInfo.short - 2);
  function render(...a) { return BG.keepAlive('रेंडर हो रहा है', () => renderImpl(...a)); }
  async function renderImpl() {
    if (!out || !p.info) return;
    stopPreview();
    setRBusy(true); setRProg(0); setRErr('');
    const dest = projectDir(projectId) + 'render_' + sizeInfo.label + '_' + (rFps || 'orig') + '.mp4';
    let ok = false, used = '', last = '', res = null;
    try {
      for (const enc of ENCODERS) {
        await remove(dest);
        res = buildRenderArgs({
          input: toPath(out), output: toPath(dest), srcW: p.info.width, srcH: p.info.height, srcFps: p.info.fps,
          short: sizeInfo.short, fps: rFps || null, encoder: enc, hasAudio: p.info.hasAudio,
        });
        const r = await run(res.args, { durationSec: p.info.duration, onProgress: setRProg, label: 'रेंडर हो रहा है' });
        if (r.ok) { ok = true; used = enc; break; }
        last = r.logs.split('\n').slice(-5).join('\n');
        setRProg(0);
      }
      if (ok) {
        if (M.renderUri && M.renderUri !== dest) await remove(M.renderUri);
        setM({ renderUri: dest, renderLabel: sizeInfo.label + ' · ' + res.width + '×' + res.height + ' · ' + Math.round(res.fps * 100) / 100 + ' fps · ' + (used === 'h264_mediacodec' ? 'H.264' : 'MPEG-4') });
      } else setRErr('रेंडर नहीं हो सका। आख़िरी संदेश:\n' + last);
    } catch (e) { setRErr(e.message || String(e)); }
    setRBusy(false);
  }

  const needs = check ? check.parsed.needs : [];
  const total = check ? check.resolved.length + check.missing.length : 0;
  const shownUri = out && showMixed ? out : p.videoUri;
  return (
    <ScrollView ref={scrollRef} contentContainerStyle={{ padding: 14, paddingBottom: 60 }}>
      <Card>
        <H>Video</H>
        {shownUri ? (
          <View>
            <Player key={shownUri} uri={shownUri} active={!!active} seek={seek} />
            {out ? (
              <View style={{ flexDirection: 'row', marginTop: 8 }}>
                <Chip label="Mixed" active={showMixed} onPress={() => setShowMixed(true)} />
                <Chip label="Original" active={!showMixed} onPress={() => setShowMixed(false)} />
              </View>
            ) : <Sub style={{ marginTop: 6 }}>अभी मूल वीडियो है। मिक्स बनने पर यहीं मिक्स की हुई वीडियो चलेगी। फुल स्क्रीन के लिए प्लेयर का बटन दबाइए।</Sub>}
          </View>
        ) : <Sub>पहले "Video" टैब में वीडियो चुनिए।</Sub>}
      </Card>

      <Card>
        <H>1. Cue Sheet</H>
        <Sub>AI ने जो सूची दी है (start | end | type | file …) उसे यहाँ चिपकाइए।</Sub>
        <LongText mono title="Cue Sheet" value={text} onChange={(t) => setM({ text: t, checked: false })} placeholder={'0 | end | music | calm_piano.mp3 | -22 | 2/3\n12.4 | | sfx | whoosh_01.wav | -10'} />
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}><Btn kind="ghost" icon="clipboard" label="Paste" onPress={paste} /></View>
          <View style={{ width: 8 }} />
          <View style={{ flex: 1 }}><Btn icon="checkmark-done" label="Check" onPress={recheck} disabled={!text.trim()} /></View>
        </View>
        {p.analysis ? <Btn kind="ghost" icon="sparkles" label="Auto draft" onPress={draftFirst} /> : null}
        {p.analysis ? <Sub>मसौदे में संगीत, हर कट पर whoosh और सबसे तेज़ हलचल पर हल्की थाप आती है। यह सिर्फ़ शुरुआत है, AI से बेहतर बनवाइए।</Sub> : null}
      </Card>

      <FolderCard library={library} setLibrary={setLibrary} />

      {check ? (
        <Card>
          <H>Check Result</H>
          <Sub>{check.found.length ? '✓ ' + check.found.length : '0'} found · {check.missing.length + needs.length} missing · {check.parsed.errors.length} errors</Sub>
          {(showList ? check.found : check.found.slice(0, 3)).map((c) => (
            <Text key={c.fileName} style={{ color: C.ok, fontSize: 13, marginTop: 4 }}>✓ {c.fileName} <Text style={{ color: C.sub }}>· {TYPE_HI[c.type]}</Text></Text>
          ))}
          {check.found.length > 3 ? <Btn small kind="ghost" icon={showList ? 'chevron-up' : 'chevron-down'} label={showList ? 'Less' : 'All ' + check.found.length} onPress={() => setShowList(!showList)} /> : null}
          {check.parsed.errors.map((e, i) => (
            <Text key={i} style={{ color: C.danger, fontSize: 12, marginTop: 4 }}>लाइन {e.line}: {e.message}</Text>
          ))}
          {check.warnings.map((w, i) => (<Text key={'w' + i} style={{ color: C.warn, fontSize: 12, marginTop: 4 }}>{w}</Text>))}
          {check.parsed.notes.length ? (
            <View style={{ marginTop: 8 }}>
              <Text style={{ color: C.warn, fontSize: 12, fontWeight: '700' }}>AI notes:</Text>
              {check.parsed.notes.map((n, i) => (<Text key={'n' + i} style={{ color: C.sub, fontSize: 12 }}>• {n}</Text>))}
            </View>
          ) : null}
        </Card>
      ) : null}

      {check && check.parsed.cues.length ? (
        <Card>
          <H>Cue Timing</H>
          <Btn small kind="ghost" icon={timing ? 'chevron-up' : 'chevron-down'} label={timing ? 'Hide' : 'Show ' + check.parsed.cues.length + ' cues'} onPress={() => setTiming(!timing)} />
          <Sub>◀ ▶ से उस आवाज़ का समय आगे-पीछे कीजिए, ▶ View से वीडियो उस पल से (1 सेकंड पहले से) चलेगी। बदलाव के बाद नया मिक्स बनाइए।</Sub>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
            {[0.1, 0.25, 0.5, 1].map((v) => (<Chip key={v} label={v + 's'} active={step === v} onPress={() => setM({ nudge: v })} />))}
          </View>
          {check.parsed.cues.slice(0, timing ? 80 : 0).map((c) => (
            <View key={c.line} style={{ marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontSize: 13 }} numberOfLines={1}>{formatTimeP(c.start)} · {TYPE_HI[c.type] || c.type} · {c.files[0]}</Text>
              {getCueFx(M.text, c.line) ? <Text style={{ color: C.accent, fontSize: 12 }}>fx: {getCueFx(M.text, c.line)}</Text> : null}
              <View style={{ flexDirection: 'row' }}>
                <Btn small kind="ghost" icon="chevron-back" onPress={() => nudge(c.line, -1)} />
                <View style={{ width: 6 }} />
                <Btn small kind="ghost" icon="chevron-forward" onPress={() => nudge(c.line, 1)} />
                <View style={{ width: 6 }} />
                <Btn small icon="play" label="View" onPress={() => watch(c.start)} disabled={!shownUri} />
                <View style={{ width: 6 }} />
                <Btn small kind="ghost" icon={fxOpen === c.line ? 'chevron-up' : 'options'} label="Edit" onPress={() => setFxOpen(fxOpen === c.line ? 0 : c.line)} />
              </View>
              {fxOpen === c.line ? (
                <View style={{ marginTop: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
                    <Text style={{ color: C.sub, fontSize: 12, marginRight: 6 }}>Volume {Math.round(c.volumeDb * 10) / 10} dB</Text>
                    <Btn small kind="ghost" label="−1" onPress={() => edit((t) => bumpCueVolume(t, c.line, -1))} />
                    <View style={{ width: 6 }} />
                    <Btn small kind="ghost" label="+1" onPress={() => edit((t) => bumpCueVolume(t, c.line, 1))} />
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
                    <Text style={{ color: C.sub, fontSize: 12, marginRight: 6 }}>Fade in {c.fadeIn} s</Text>
                    <Btn small kind="ghost" label="−" onPress={() => edit((t) => bumpCueFade(t, c.line, 0, -0.5))} />
                    <View style={{ width: 4 }} />
                    <Btn small kind="ghost" label="+" onPress={() => edit((t) => bumpCueFade(t, c.line, 0, 0.5))} />
                    <Text style={{ color: C.sub, fontSize: 12, marginHorizontal: 6 }}>Out {c.fadeOut} s</Text>
                    <Btn small kind="ghost" label="−" onPress={() => edit((t) => bumpCueFade(t, c.line, 1, -0.5))} />
                    <View style={{ width: 4 }} />
                    <Btn small kind="ghost" label="+" onPress={() => edit((t) => bumpCueFade(t, c.line, 1, 0.5))} />
                  </View>
                  {Object.keys(parseFx(getCueFx(M.text, c.line))).filter((k) => typeof parseFx(getCueFx(M.text, c.line))[k] === 'number').map((k) => (
                    <View key={k} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                      <Text style={{ color: C.accent, fontSize: 12, marginRight: 6 }}>{k} {parseFx(getCueFx(M.text, c.line))[k]}</Text>
                      <Btn small kind="ghost" label="−" onPress={() => edit((t) => bumpFx(t, c.line, k, -1))} />
                      <View style={{ width: 4 }} />
                      <Btn small kind="ghost" label="+" onPress={() => edit((t) => bumpFx(t, c.line, k, 1))} />
                    </View>
                  ))}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
                    {FX_CHIPS.map(([lab, tok]) => (<Chip key={tok} label={lab} active={getCueFx(M.text, c.line).split(/\s+/).includes(tok)} onPress={() => toggleFx(c.line, tok)} />))}
                  </View>
                  <View style={{ flexDirection: 'row', marginTop: 6 }}>
                    {/^synth_/i.test(c.files[0]) ? (<View style={{ marginRight: 6 }}><Btn small kind="ghost" icon="shuffle" label="Variant" onPress={() => edit((t) => setCueSeed(t, c.line, 1 + Math.floor(Math.random() * 999)))} /></View>) : null}
                    <Btn small kind="ghost" icon="trash" label="Delete" onPress={() => removeCue(c.line)} />
                  </View>
                </View>
              ) : null}
            </View>
          ))}
          <View style={{ marginTop: 10 }}>
            <Btn kind="ghost" icon={addOpen ? 'close' : 'add'} label={addOpen ? 'Close' : 'Add from Library'} onPress={() => setAddOpen(!addOpen)} />
            {addOpen ? (
              <View>
                <TextInput value={addTime} onChangeText={setAddTime} keyboardType="decimal-pad" placeholder="समय सेकंड में, जैसे 12.4" placeholderTextColor={C.sub}
                  style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 8, marginTop: 6 }} />
                <TextInput value={addFilter} onChangeText={setAddFilter} autoCapitalize="none" placeholder="नाम से छाँटो" placeholderTextColor={C.sub}
                  style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 8, marginTop: 6 }} />
                {library.filter((it) => it.name.toLowerCase().includes(addFilter.trim().toLowerCase())).slice(0, 12).map((it) => (
                  <View key={it.name} style={{ marginTop: 4 }}><Btn small kind="ghost" label={it.name + ' [' + (TYPE_HI[it.type] || it.type) + ']'} onPress={() => addCueFrom(it)} /></View>
                ))}
              </View>
            ) : null}
          </View>
        </Card>
      ) : null}

      {check && check.resolved.length ? (
        <Card>
          <H>Improve Loop</H>
          <Sub>हर चक्र: रिपोर्ट बनाओ, AI को दो, उसकी सुधरी लाइनें ऊपर बदलो, फिर नई रिपोर्ट। चेतावनियाँ 0 हों तो रुक जाइए।</Sub>
          <Text style={{ color: C.text, marginTop: 6 }}>{M.reportText ? '✓' : '○'} 1. Report{M.reportText ? ' (' + M.reportFlags + ' warnings)' : ''}</Text>
          <Text style={{ color: C.text, marginTop: 2 }}>{M.reportText && M.reportFlags ? '○' : M.reportText ? '✓' : '○'} 2. {M.reportFlags ? 'रिपोर्ट AI को दो और सुधरी लाइनें लाओ' : 'कोई सुधार बाकी नहीं'}</Text>
          <Text style={{ color: C.text, marginTop: 2 }}>○ 3. सुधरी लाइनें ऊपर cue sheet में चिपकाओ, फिर "Rebuild report"</Text>
          {(M.flagHistory || []).length > 1 ? <Text style={{ color: C.sub, marginTop: 6, fontSize: 12 }}>चेतावनियाँ चक्र दर चक्र: {(M.flagHistory || []).join(' → ')}</Text> : null}
          <Btn icon={M.reportFlags ? 'copy' : 'document-text'} label={!M.reportText ? 'Make report' : M.reportFlags ? 'Copy report' : 'Check again'} onPress={!M.reportText || !M.reportFlags ? makeReport : copyReport} disabled={!!repBusy || !p.info} />
        </Card>
      ) : null}

      {check && check.resolved.length ? (
        <Card>
          <H>Level Report</H>
          <Sub>बोली, संगीत और SFX का ज़ोर हर 0.1 सेकंड पर नापकर हर cue की जाँच होती है: बहुत धीमी, बोली को दबाती, संगीत बोली के नीचे ज़्यादा तेज़ आदि। इसे AI को देकर सुधरी लाइनें माँगिए।</Sub>
          <Btn icon="document-text" label={M.reportText ? 'Rebuild report' : 'Make report'} onPress={makeReport} disabled={!!repBusy || !p.info} />
          {repBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{repBusy}</Text></View>) : null}
          {M.reportText ? (
            <View>
              <Text style={{ color: M.reportFlags ? C.warn : C.ok, marginTop: 6, fontWeight: '600' }}>{M.reportFlags ? M.reportFlags + ' warnings' : 'No warnings'}{M.prevFlags != null ? ' (before: ' + M.prevFlags + ')' : ''}</Text>
              {(M.reportRows || []).filter((r) => r.flags.length).slice(0, 12).map((r) => (
                <Text key={r.line} style={{ color: C.sub, fontSize: 12, marginTop: 3 }}>लाइन {r.line} ({formatTime(r.start)}): {r.flags.join('; ')}</Text>
              ))}
              <Btn icon="copy" label="Copy report" onPress={copyReport} />
              <Sub>रिपोर्ट आपके मौजूदा cue और volume के हिसाब से बनी है। cue बदलें तो दोबारा बनाइए।</Sub>
            </View>
          ) : null}
        </Card>
      ) : null}

      {check && check.parsed.cues.some((c) => c.type === 'sfx') ? (
        <Card>
          <H>Snap to Motion</H>
          {!p.analysis || !(p.analysis.moments && p.analysis.moments.length || (p.analysis.cuts || []).length) ? (
            <Sub>इसके लिए वीडियो टैब में "Analyze" (नया) चलाना होगा, ताकि कट और हलचल के सटीक पल मिलें।</Sub>
          ) : snaps.length ? (
            <View>
              <Sub>ये SFX किसी कट या हलचल के पल से 0.4 सेकंड के अंदर हैं। उन्हें ठीक उसी पल पर ले जाने का सुझाव:</Sub>
              {snaps.slice(0, 30).map((x) => (<Text key={x.line} style={{ color: C.text, fontSize: 12, marginTop: 3 }}>लाइन {x.line} · {x.file}: {formatTimeP(x.from)} → {formatTimeP(x.to)} ({x.delta > 0 ? '+' : ''}{x.delta} s)</Text>))}
              <Btn icon="magnet" label={'Snap all ' + snaps.length} onPress={applySnaps} />
            </View>
          ) : <Sub>कोई SFX किसी कट/हलचल के पल से 0.05 सेकंड से ज़्यादा दूर नहीं मिला (या आसपास कोई पल नहीं है)।</Sub>}
        </Card>
      ) : null}

      {check && check.resolved.some((c) => c.type === 'sfx') ? (
        <Card>
          <H>Sync Check</H>
          <Sub>हर SFX के लिए 3 फ्रेम (1 सेकंड पहले, उसी पल, 1 सेकंड बाद) और आवाज़ की तरंग (लाल रेखा = cue का समय) बनते हैं। AI इन्हें देखकर बताएगा कि कौन सी आवाज़ जल्दी या देर से है और सुधरी लाइनें देगा।</Sub>
          <Btn icon="images" label={M.syncSheets ? 'Rebuild images' : 'Make sync images'} onPress={makeSync} disabled={!!syncBusy || !p.info} />
          {syncBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{syncBusy}</Text></View>) : null}
          {M.syncSheets && M.syncSheets.length ? (
            <View>
              <Sub>{M.syncSheets.length} चित्र तैयार। पहले चित्र गैलरी में सेव करें, फिर संदेश कॉपी करें।</Sub>
              <Btn icon="download" label="Save images" onPress={saveSync} />
              {M.syncSheets.map((u, i) => (<Btn key={u} kind="ghost" small icon="share-social" label={'Image ' + (i + 1)} onPress={() => shareImage(u)} />))}
              <Btn icon="copy" label="Copy message" onPress={copySyncMsg} />
            </View>
          ) : null}
        </Card>
      ) : null}

      {autoRes.length ? (
        <Card>
          <H>Auto-added</H>
          <Sub>▶ से सुनिए, ⏹ से रोकिए। ठीक न लगे तो "Next" दबाइए।</Sub>
          {autoRes.map((r, i) => (
            <View key={r.name + i} style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: r.failed ? C.warn : C.ok, fontWeight: '600' }}>{r.failed ? '✗ ' : '✓ '}{r.name}</Text>
              {r.failed ? (
                <Text style={{ color: C.warn, fontSize: 12 }}>Not found: {r.failed}</Text>
              ) : (
                <View>
                  <Sub>{r.cands[r.idx].title}{r.cands[r.idx].creator ? ' · ' + r.cands[r.idx].creator : ''}{r.cands[r.idx].license ? ' · ' + r.cands[r.idx].license : ''}{r.cands[r.idx].durationSec ? ' · ' + Math.round(r.cands[r.idx].durationSec) + ' s' : ''}</Sub>
                  <View style={{ flexDirection: 'row' }}>
                    <Btn small icon={playing === r.itemId ? 'stop' : 'play'} onPress={() => togglePlay(r)} disabled={!r.itemUri} />
                    <View style={{ width: 8 }} />
                    <Btn small kind="ghost" icon="play-skip-forward" label={'Next (' + (r.cands.length - r.idx - 1) + ')'} onPress={() => nextCandidate(i)} disabled={!!autoBusy || r.idx + 1 >= r.cands.length} />
                  </View>
                </View>
              )}
            </View>
          ))}
          {autoRes.some((r) => r.isNeed && !r.failed) ? <Sub style={{ marginTop: 10 }}>"NEED" वाली आवाज़ें फ़ोल्डर में आ गई हैं, पर उनके लिए cue अभी नहीं है। वीडियो टैब से रिपोर्ट दोबारा कॉपी करके AI से नई cue sheet माँगिए।</Sub> : null}
        </Card>
      ) : null}

      {check && generable(check).length ? (
        <Card>
          <H>Built-in Sounds</H>
          <Sub>{generable(check).length} आवाज़ें SYNTH/SCORE से बन सकती हैं (whoosh, impact, हवा, लहरें, संगीत आदि)। इंटरनेट नहीं चाहिए। बनकर आपके फ़ोल्डर में .wav के रूप में सेव होंगी।</Sub>
          <Btn icon="construct" label="Generate" onPress={makeGenerated} disabled={!!autoBusy} />
          {autoBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{autoBusy}</Text></View>) : null}
        </Card>
      ) : null}

      {check && (check.missing.length || needs.length) ? (
        <Card>
          <H>2. Missing Sounds</H>
          <Sub>पहले आपके फ़ोल्डर में खोजा गया है। फ़ाइल जोड़ेंगे तो वह इसी नाम से फ़ोल्डर में सेव होगी, इसलिए cue sheet में कुछ बदलना नहीं पड़ेगा।</Sub>
          <Btn icon="cloud-download" label="Auto find" onPress={autoAll} disabled={!!autoBusy} />
          {autoBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{autoBusy}</Text></View>) : null}
          <Sub>ऐप आवाज़ सुन नहीं सकता, नाम, टैग और लंबाई देखकर चुनता है। इसलिए लगने के बाद सुनकर जाँचिए।</Sub>
          {check.missing.map((m) => (
            <View key={m.name} style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontWeight: '600' }}>{working === m.name ? '⏳ ' : '✗ '}{m.name}</Text>
              <Sub>{TYPE_HI[m.type] || m.type} · line {m.line}{working === m.name ? ' · searching…' : ''}</Sub>
              <View style={{ flexDirection: 'row' }}>
                <Btn small icon="add" label="File" onPress={() => addFor(m.name, m.type)} />
                <View style={{ width: 8 }} />
                <Btn small kind="ghost" icon="copy" label="Name" onPress={() => copyText(readable(m.name))} />
              </View>
            </View>
          ))}
          {needs.map((n, i) => (
            <View key={'need' + i} style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontWeight: '600' }}>{n.description}</Text>
              <Sub>{n.search.length ? 'खोज के शब्द: ' + n.search.join(', ') : 'AI को यह आवाज़ लाइब्रेरी में नहीं मिली'}</Sub>
              <View style={{ flexDirection: 'row' }}>
                <Btn small icon="add" label="File" onPress={() => addFor(slug(n.description))} />
                <View style={{ width: 8 }} />
                <Btn small kind="ghost" icon="copy" label="Keywords" onPress={() => copyText(n.search.length ? n.search.join(' ') : n.description)} />
              </View>
            </View>
          ))}
          {needs.length ? <Sub style={{ marginTop: 10 }}>इन "NEED" आवाज़ों के लिए AI ने अभी cue नहीं लिखी। इन्हें जोड़कर रिपोर्ट दोबारा कॉपी करें और AI से नई cue sheet माँगें।</Sub> : null}
        </Card>
      ) : null}

      <Card>
        <H>3. Mix</H>
        <Row label="Ducking" value={duck} onChange={setDuck} />
        <Row label={'Loudness (' + (M.lufs || -16) + ' LUFS)'} value={normalize} onChange={setNormalize} />
        <Row label="Phone speaker mix" value={phone} onChange={setPhone} />
        <Row label="Trim silence" value={trim} onChange={setTrim} />
        <Row label="Gain staging" value={M.level !== false} onChange={(v) => setM({ level: v })} />
        <Btn
          icon="film" label={check && check.resolved.length ? 'Mix (' + check.found.length + ')' : 'Mix'}
          onPress={mix} disabled={busy || !check || !check.resolved.length || !p.info}
        />
        {check && check.missing.length && check.resolved.length ? (
          <Sub style={{ color: C.warn }}>{check.missing.length} आवाज़ें अभी नहीं मिलीं। उनके बिना भी मिक्स बन सकता है, जो मिली हैं वे लगेंगी, बाकी की जगह खाली रहेगी। {total} में से {check.resolved.length} cue लगेंगे।</Sub>
        ) : null}
        {!p.info ? <Sub>पहले "Video" टैब में वीडियो चुनिए।</Sub> : null}
        {busy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8 }}>Mixing… {Math.round(progress * 100)}%</Text></View>) : null}
        {err ? <Text style={{ color: C.danger, marginTop: 8, fontSize: 12 }}>{err}</Text> : null}
        <Sub style={{ marginTop: 6 }}>वीडियो दोबारा encode नहीं होती, सिर्फ़ आवाज़ बदलती है, इसलिए तस्वीर की क्वालिटी वही रहती है।</Sub>
      </Card>

      {out ? (
        <Card>
          <H>Output</H>
          <Sub>ऊपर "Video" वाले कार्ड में चलाकर देखिए कि आवाज़ें सही लगी हैं या नहीं। कहीं आवाज़ ज़्यादा या कम लगे तो cue sheet की उस लाइन का volume बदलकर दोबारा मिक्स करें।</Sub>
          <Btn icon="download" label="Save" onPress={saveOut} />
          <Btn kind="ghost" icon="share-social" label="Share" onPress={shareOut} />
          <Text style={{ color: C.text, marginTop: 10, fontWeight: '600' }}>Target LUFS</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
            {[-14, -16, -18].map((v) => (<Chip key={v} label={String(v)} active={(M.lufs || -16) === v} onPress={() => setM({ lufs: v })} />))}
          </View>
          <Sub>लक्ष्य अगली मिक्स से लागू होगा ("Loudness" चालू हो तब)। YouTube लगभग -14 पर बराबर करता है, -16 थोड़ा सुरक्षित है।</Sub>
          <Btn kind="ghost" icon="pulse" label={loudBusy ? 'Measuring…' : 'Measure loudness'} onPress={measureLoud} disabled={loudBusy} />
          {M.loud ? (<View><Text style={{ color: C.text, marginTop: 6 }}>{M.loud.lufs} LUFS · peak {M.loud.peak} dB · range {M.loud.lra} LU</Text>
            {verdictHi(M.loud, M.lufs || -16).map((x, i) => (<Text key={i} style={{ color: C.sub, fontSize: 12, marginTop: 2 }}>• {x}</Text>))}</View>) : null}
        </Card>
      ) : null}

      {out ? (
        <Card>
          <H>Render</H>
          <Sub>सिर्फ़ मिक्स की हुई वीडियो सेव करनी हो तो ऊपर "Save" काफ़ी है, रेंडर ज़रूरी नहीं। रेंडर में तस्वीर नए साइज़ और fps में दोबारा बनती है, आवाज़ वही रहती है।</Sub>
          <Text style={{ color: C.text, marginTop: 6, fontWeight: '600' }}>Size</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
            {SIZES.map((k) => (<Chip key={k.key} label={k.label} active={rSize === k.key} onPress={() => setM({ rSize: k.key })} />))}
          </View>
          <Text style={{ color: C.text, fontWeight: '600' }}>fps</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
            <Chip label="24" active={rFps === 24} onPress={() => setM({ rFps: 24 })} />
            <Chip label="30" active={rFps === 30} onPress={() => setM({ rFps: 30 })} />
            <Chip label="Original" active={!rFps} onPress={() => setM({ rFps: 0 })} />
          </View>
          {target ? <Sub>Output: {target.w}×{target.h} · {rFps || (p.info.fps ? Math.round(p.info.fps) : 30)} fps · MP4{upscale ? '\nध्यान: आपकी वीडियो ' + p.info.width + '×' + p.info.height + ' की है। इसे बड़ा करने से फ़ाइल भारी होगी पर तस्वीर ज़्यादा साफ़ नहीं होगी।' : ''}{sizeInfo.key === '2160' ? '\n4K में समय और जगह ज़्यादा लगती है, कुछ फ़ोन में यह चल भी न पाए।' : ''}</Sub> : null}
          <Sub>{BG.available ? 'पृष्ठभूमि में काम: चालू। रेंडर/मिक्स के दौरान नोटिफ़िकेशन दिखेगा और आप दूसरे ऐप में जा सकते हैं।' : 'पृष्ठभूमि में काम: इस build में उपलब्ध नहीं। काम पूरा होने तक Syncora खुला रखिए।'}</Sub>
          {BG.available ? <Btn small kind="ghost" icon="battery-charging" label="Battery settings" onPress={() => Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => Linking.openSettings())} /> : null}
          <Btn icon="film" label={'Render (' + sizeInfo.label + (rFps ? ', ' + rFps + ' fps' : '') + ')'} onPress={render} disabled={rBusy || !p.info} />
          {rBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8 }}>Rendering… {Math.round(rProg * 100)}%</Text></View>) : null}
          {rErr ? <Text style={{ color: C.danger, marginTop: 8, fontSize: 12 }}>{rErr}</Text> : null}
          {M.renderUri ? (
            <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.ok, fontWeight: '600' }}>✓ Render ready: {M.renderLabel}</Text>
              <Btn icon="download" label="Save render" onPress={() => saveFile(M.renderUri)} />
              <Btn kind="ghost" icon="share-social" label="Share render" onPress={() => shareFile(M.renderUri)} />
            </View>
          ) : null}
        </Card>
      ) : null}

      {syncRows ? <SyncSheets rows={syncRows} onDone={syncDone} onError={syncFailed} /> : null}
    </ScrollView>
  );
}

function Row({ label, value, onChange }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 }}>
      <Text style={{ color: C.text, flex: 1, paddingRight: 10 }}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.accent2 }} />
    </View>
  );
}
return { default: MixScreen };
})();

// ═══════════ EditorWidgets ═══════════
const __EditorWidgets = (() => {
// एडिटर के छोटे हिस्से: स्लाइडर, आइकन-बटन, नीचे से खुलने वाली शीट।

const E = {
  bg: '#0E1014', card: '#1B1F27', line: '#2A303C', text: '#F2F4F8', sub: '#9BA3B4', teal: '#35E0C2', violet: '#7C5CFF', blue: '#2F7BFF',
  red: '#FF6B7A', warn: '#FFC857',
  music: '#6D4FE0', sfx: '#1E9E88', ambience: '#2D6CC0',
};
const TYPE_HI = { music: 'Music', sfx: 'SFX', ambience: 'Ambience' };
const TYPE_ICON = { music: 'musical-notes', sfx: 'flash', ambience: 'leaf' };

function Slider({ label, value, min, max, step, format, onDone }) {
  const [w, setW] = useState(1);
  const [live, setLive] = useState(null);
  const ref = useRef({});
  ref.current = Object.assign(ref.current, { w, value, min, max, step, onDone });
  const pan = useRef(null);
  if (!pan.current) {
    const at = (x0, dx) => {
      const r = ref.current;
      const raw = r.min + ((x0 + dx) / r.w) * (r.max - r.min);
      return Math.round(Math.max(r.min, Math.min(r.max, raw)) / r.step) * r.step;
    };
    pan.current = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => { ref.current.x0 = e.nativeEvent.locationX; setLive(at(ref.current.x0, 0)); },
      onPanResponderMove: (e, g) => setLive(at(ref.current.x0, g.dx)),
      onPanResponderRelease: (e, g) => { const v = at(ref.current.x0, g.dx); setLive(null); ref.current.onDone(Math.round(v * 100) / 100); },
      onPanResponderTerminate: () => setLive(null),
    });
  }
  const v = live == null ? value : live;
  const frac = Math.max(0, Math.min(1, (v - min) / (max - min)));
  return (
    <View style={{ marginVertical: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: E.sub, fontSize: 12 }}>{label}</Text>
        <Text style={{ color: E.text, fontSize: 12, fontWeight: '700' }}>{format ? format(v) : Math.round(v * 100) / 100}</Text>
      </View>
      <View {...pan.current.panHandlers} onLayout={(e) => setW(e.nativeEvent.layout.width || 1)} style={{ height: 34, justifyContent: 'center' }}>
        <View pointerEvents="none" style={{ height: 4, borderRadius: 2, backgroundColor: E.line }}>
          <View style={{ height: 4, borderRadius: 2, width: frac * 100 + '%', backgroundColor: E.teal }} />
        </View>
        <View pointerEvents="none" style={{ position: 'absolute', left: Math.max(0, frac * w - 9), width: 18, height: 18, borderRadius: 9, backgroundColor: E.text }} />
      </View>
    </View>
  );
}

function Tool({ icon, label, onPress, active, disabled, color }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} style={{ minWidth: 58, paddingHorizontal: 6, paddingVertical: 6, alignItems: 'center', opacity: disabled ? 0.35 : 1 }}>
      <Ionicons name={icon} size={22} color={color || (active ? E.teal : E.text)} />
      <Text style={{ color: color || (active ? E.teal : E.sub), fontSize: 11 }} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

function Pill({ label, active, onPress, disabled }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: active ? E.teal : E.line, backgroundColor: active ? '#143A35' : 'transparent', marginRight: 8, marginBottom: 6, opacity: disabled ? 0.4 : 1 }}>
      <Text style={{ color: active ? E.teal : E.text, fontSize: 12 }}>{label}</Text>
    </TouchableOpacity>
  );
}

function Primary({ label, onPress, disabled, ghost, icon }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} style={{ paddingVertical: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', marginTop: 8, backgroundColor: ghost ? 'transparent' : E.blue, borderWidth: ghost ? 1 : 0, borderColor: E.line, opacity: disabled ? 0.4 : 1 }}>
      {icon ? <Ionicons name={icon} size={18} color={E.text} style={{ marginRight: 8 }} /> : null}
      <Text style={{ color: E.text, fontWeight: '700' }}>{label}</Text>
    </TouchableOpacity>
  );
}

function Sheet({ visible, title, onClose, children, tall }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }} onPress={onClose} />
      <View style={{ backgroundColor: E.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: insets.bottom + 8, height: tall ? '85%' : undefined, maxHeight: '85%' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 }}>
          <Text style={{ color: E.text, fontSize: 16, fontWeight: '800', flex: 1 }}>{title}</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Ionicons name="close" size={22} color={E.sub} /></TouchableOpacity>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12 }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}
return { E, TYPE_HI, TYPE_ICON, Slider, Tool, Pill, Primary, Sheet };
})();

// ═══════════ timeline ═══════════
const __timeline = (() => {
const module = { exports: {} };
/**
 * टाइमलाइन का गणित (एडिटर के लिए)। cue sheet का टेक्स्ट ही असली डेटा है: हर क्लिप = एक लाइन।
 * इसलिए एडिटर, रिपोर्ट, sync-check और मिक्स सब एक ही चीज़ पढ़ते हैं।
 * कॉलम: start | end | type | file | volume | fade | speed | offset | from | anchor | fx | flags(lock,mute)
 */
const { parseCueSheet, resolveCues } = __cues;

const MIN_LEN = 0.1;
const r2 = (x) => String(Math.round(x * 100) / 100);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const COL = { start: 0, end: 1, type: 2, file: 3, volume: 4, fade: 5, speed: 6, offset: 7, from: 8, anchor: 9, fx: 10, flags: 11 };

function readLine(raw) {
  const lead = raw.match(/^\s*\|?\s*/)[0];
  const parts = raw.slice(lead.length).replace(/\|\s*$/, '').split('|').map((x) => x.trim());
  while (parts.length < 12) parts.push('');
  return parts;
}
function writeLine(parts) {
  const p = parts.slice(0, 12);
  while (p.length > 4 && !p[p.length - 1]) p.pop();
  return p.join(' | ');
}
function editLine(text, lineNo, patch) {
  const lines = String(text || '').split(/\r?\n/);
  const i = lineNo - 1;
  if (i < 0 || i >= lines.length) return text;
  const parts = readLine(lines[i]);
  Object.keys(patch).forEach((k) => { parts[COL[k]] = patch[k] == null ? '' : String(patch[k]); });
  lines[i] = writeLine(parts);
  return lines.join('\n');
}
function insertAfter(text, lineNo, line) {
  const lines = String(text || '').split(/\r?\n/);
  lines.splice(lineNo, 0, line);
  return lines.join('\n');
}
function removeClip(text, lineNo) {
  const lines = String(text || '').split(/\r?\n/);
  if (lineNo < 1 || lineNo > lines.length) return text;
  lines.splice(lineNo - 1, 1);
  return lines.join('\n');
}

/** आवाज़ फ़ाइल की अपनी सुनाई देने वाली लंबाई (speed 1 पर), पता न हो तो null */
function sourceSeconds(item, from, trimSilence) {
  const e = item && item.ears;
  if (!e || !(e.duration > 0)) return null;
  const skip = from > 0 ? from : (trimSilence ? e.lead || 0 : 0);
  return Math.max(MIN_LEN, e.duration - skip);
}

/** cue sheet -> टाइमलाइन की क्लिप्स */
function buildClips(text, library, duration, opts) {
  const o = opts || {};
  const trim = o.trimSilence !== false;
  const parsed = parseCueSheet(text);
  const res = resolveCues(parsed.cues, { duration, library, levelMatch: o.levelMatch !== false, trimSilence: trim, includeMuted: true });
  const byLine = {};
  res.resolved.forEach((c) => { byLine[c.line] = c; });
  const missing = new Set(res.missing.map((m) => m.line));
  const clips = [];
  parsed.cues.forEach((c) => {
    const rc = byLine[c.line];
    if (!rc && !missing.has(c.line)) return; // वीडियो से बाहर
    const item = rc ? (library || []).find((x) => x.name === rc.fileName) : null;
    const start = rc ? rc.start : Math.max(0, c.start + c.offsetSec);
    const from = rc ? rc.from : c.from;
    const src = sourceSeconds(item, from, trim);
    let end = c.end === 'END' ? duration : c.end;
    if (end == null) end = c.type === 'sfx' ? start + (src != null ? src / c.speed : 1.5) : duration;
    end = Math.min(duration, Math.max(end, start + MIN_LEN));
    clips.push({
      line: c.line, type: c.type, start, end, len: Math.max(MIN_LEN, end - start),
      name: rc ? rc.fileName : c.files[0], files: c.files, missing: !rc, uri: rc ? rc.uri || (rc.filePath ? 'file://' + rc.filePath : null) : null,
      endKind: c.end === 'END' ? 'end' : c.end == null ? 'open' : 'num',
      volumeDb: c.volumeDb, gainDb: rc ? rc.gainDb : 0, fadeIn: c.fadeIn, fadeOut: c.fadeOut, speed: c.speed, from, fx: c.fx,
      lock: !!c.lock, mute: !!c.mute, ears: item ? item.ears || null : null,
    });
  });
  return { clips, parsed, missing: res.missing, warnings: res.warnings };
}

/** हर प्रकार के अंदर, ऊपर-नीचे न टकराने वाली पंक्तियाँ (lanes) */
function layoutLanes(clips) {
  const out = { music: [], sfx: [], ambience: [] };
  clips.slice().sort((a, b) => a.start - b.start).forEach((c) => {
    const lanes = out[c.type];
    let lane = lanes.find((l) => l[l.length - 1].end <= c.start + 0.001);
    if (!lane) { lane = []; lanes.push(lane); }
    lane.push(c);
  });
  return out;
}

/** "a.wav;b.wav" जैसी लाइनों में चुनी हुई फ़ाइल पक्की करो, ताकि बदलाव करने पर बाकी क्लिप की आवाज़ न बदले */
function pinFiles(text, clips) {
  let t = text;
  clips.forEach((c) => { if (!c.missing && c.files.length > 1) t = editLine(t, c.line, { file: c.name }); });
  return t;
}
/** क्लिप का असली समय लाइन में लिखो (offset और anchor का असर शामिल) */
function bakeTiming(clip, start, end, from) {
  return {
    start: r2(start),
    end: end === 'end' ? 'end' : end == null ? '' : r2(end),
    offset: '', anchor: '', from: from > 0 ? r2(from) : '',
  };
}
const keepEnd = (clip, end) => (clip.endKind === 'end' ? 'end' : clip.endKind === 'open' ? null : end);

function moveClip(text, clip, newStart, duration) {
  if (clip.lock) return text;
  const start = clamp(newStart, 0, Math.max(0, duration - MIN_LEN));
  return editLine(text, clip.line, bakeTiming(clip, start, keepEnd(clip, Math.min(duration, start + clip.len)), clip.from));
}
/** फ़ाइल के अंदर यह क्लिप अभी कहाँ से बज रही है */
function effectiveFrom(clip, trimSilence) {
  if (clip.from > 0) return clip.from;
  return trimSilence === false ? 0 : (clip.ears && clip.ears.lead) || 0;
}
function trimStart(text, clip, newStart, opts) {
  if (clip.lock) return text;
  const o = opts || {};
  let start = clamp(newStart, 0, clip.end - MIN_LEN);
  const base = effectiveFrom(clip, o.trimSilence);
  // sfx को फ़ाइल की शुरुआत से पहले नहीं खींचा जा सकता; संगीत/माहौल दोहराते हैं
  if (clip.type === 'sfx') start = Math.max(start, clip.start - base / clip.speed);
  const from = Math.max(0, base + (start - clip.start) * clip.speed);
  return editLine(text, clip.line, bakeTiming(clip, start, clip.endKind === 'end' ? 'end' : clip.end, from));
}
function trimEnd(text, clip, newEnd, duration, opts) {
  if (clip.lock) return text;
  let end = clamp(newEnd, clip.start + MIN_LEN, duration);
  if (clip.type === 'sfx' && clip.ears && clip.ears.duration > 0) {
    const src = sourceSeconds({ ears: clip.ears }, clip.from, !opts || opts.trimSilence !== false);
    end = Math.min(end, clip.start + src / clip.speed);
  }
  return editLine(text, clip.line, bakeTiming(clip, clip.start, end, clip.from));
}
function splitClip(text, clip, at, opts) {
  if (clip.lock || at <= clip.start + MIN_LEN || at >= clip.end - MIN_LEN) return null;
  const o = opts || {};
  const from2 = effectiveFrom(clip, o.trimSilence) + (at - clip.start) * clip.speed;
  const raw = String(text).split(/\r?\n/)[clip.line - 1];
  const second = readLine(raw);
  Object.assign(second, { [COL.start]: r2(at), [COL.end]: clip.endKind === 'end' ? 'end' : r2(clip.end), [COL.offset]: '', [COL.anchor]: '', [COL.from]: r2(from2), [COL.fade]: '0/' + clip.fadeOut, [COL.file]: clip.missing ? second[COL.file] : clip.name });
  const first = Object.assign(bakeTiming(clip, clip.start, at, clip.from), { fade: clip.fadeIn + '/0' });
  return insertAfter(editLine(text, clip.line, first), clip.line, writeLine(second));
}
/** @returns {{text:string, line:number}} */
function duplicateClip(text, clip, duration) {
  let start = clip.end;
  if (start > duration - MIN_LEN) start = Math.max(0, duration - clip.len);
  const parts = readLine(String(text).split(/\r?\n/)[clip.line - 1]);
  const t = bakeTiming(clip, start, keepEnd(clip, Math.min(duration, start + clip.len)), clip.from);
  Object.keys(t).forEach((k) => { parts[COL[k]] = t[k]; });
  if (!clip.missing) parts[COL.file] = clip.name;
  parts[COL.flags] = '';
  return { text: insertAfter(text, clip.line, writeLine(parts)), line: clip.line + 1 };
}
const setVolume = (text, clip, db) => editLine(text, clip.line, { volume: r2(clamp(db, -60, 12)) });
const setFade = (text, clip, fin, fout) => editLine(text, clip.line, { fade: r2(clamp(fin, 0, 10)) + '/' + r2(clamp(fout, 0, 10)) });
function setSpeed(text, clip, speed, duration) {
  const s = clamp(speed, 0.25, 4);
  const patch = { speed: r2(s) };
  if (clip.type === 'sfx' && clip.endKind === 'num') patch.end = r2(Math.min(duration, clip.start + (clip.len * clip.speed) / s));
  return editLine(text, clip.line, patch);
}
function setFlag(text, clip, flag, on) {
  const cur = { lock: clip.lock, mute: clip.mute, [flag]: on };
  return editLine(text, clip.line, { flags: ['lock', 'mute'].filter((k) => cur[k]).join(',') });
}
const replaceFile = (text, clip, name) => editLine(text, clip.line, Object.assign(bakeTiming(clip, clip.start, keepEnd(clip, clip.end), 0), { file: name }));

/** नई क्लिप। @returns {{text:string, line:number}} */
function addClip(text, o) {
  const type = o.type || 'sfx';
  const start = clamp(o.start || 0, 0, Math.max(0, (o.duration || 600) - MIN_LEN));
  const end = type === 'sfx' ? '' : 'end';
  const line = [r2(start), end, type, o.name].join(' | ');
  const t = String(text || '').replace(/\s+$/, '');
  const next = t ? t + '\n' + line : line;
  return { text: next, line: next.split('\n').length };
}

/** सारी क्लिप के किनारे (snap और "अगला कट" के लिए) */
function edgesOf(clips, skipLine, extra) {
  const out = (extra || []).slice();
  clips.forEach((c) => { if (c.line !== skipLine) out.push(c.start, c.end); });
  return Array.from(new Set(out.map((x) => Math.round(x * 100) / 100))).sort((a, b) => a - b);
}
/** खींचते समय पास के किनारे से चिपकाओ। tol सेकंड में। नया dt लौटाता है */
function snapDelta(clip, mode, dt, points, tol) {
  const edges = mode === 'left' ? [clip.start] : mode === 'right' ? [clip.end] : [clip.start, clip.end];
  let best = null;
  edges.forEach((e) => points.forEach((p) => {
    const d = p - (e + dt);
    if (Math.abs(d) <= tol && (best == null || Math.abs(d) < Math.abs(best))) best = d;
  }));
  return best == null ? dt : Math.round((dt + best) * 1000) / 1000;
}
/** t के आगे (dir 1) या पीछे (dir -1) का अगला किनारा */
function nextPoint(points, t, dir) {
  const list = dir > 0 ? points.filter((p) => p > t + 0.05) : points.filter((p) => p < t - 0.05).reverse();
  return list.length ? list[0] : t;
}
/** Copy की हुई क्लिप (clip + उसकी लाइन) को at पर चिपकाओ */
function pasteClip(text, copied, at, duration) {
  const { clip, raw } = copied;
  const start = clamp(at, 0, Math.max(0, duration - MIN_LEN));
  const parts = readLine(raw);
  const t = bakeTiming(clip, start, keepEnd(clip, Math.min(duration, start + clip.len)), clip.from);
  Object.keys(t).forEach((k) => { parts[COL[k]] = t[k]; });
  if (!clip.missing) parts[COL.file] = clip.name;
  parts[COL.flags] = '';
  const base = String(text || '').replace(/\s+$/, '');
  const next = base ? base + '\n' + writeLine(parts) : writeLine(parts);
  return { text: next, line: next.split('\n').length };
}

// ---- undo / redo ----
const HISTORY_MAX = 60;
const emptyHistory = () => ({ past: [], future: [] });
function pushHistory(h, before) { return { past: h.past.concat([before]).slice(-HISTORY_MAX), future: [] }; }
function undo(h, current) {
  if (!h.past.length) return null;
  return { text: h.past[h.past.length - 1], history: { past: h.past.slice(0, -1), future: [current].concat(h.future) } };
}
function redo(h, current) {
  if (!h.future.length) return null;
  return { text: h.future[0], history: { past: h.past.concat([current]), future: h.future.slice(1) } };
}

module.exports = {
  MIN_LEN, buildClips, layoutLanes, pinFiles, editLine, removeClip, moveClip, trimStart, trimEnd, splitClip, duplicateClip,
  edgesOf, snapDelta, nextPoint, pasteClip, setVolume, setFade, setSpeed, setFlag, replaceFile, addClip, effectiveFrom, emptyHistory, pushHistory, undo, redo,
};
return module.exports;
})();

// ═══════════ Timeline ═══════════
const __Timeline = (() => {
// टाइमलाइन: बीच में टिकी हुई playhead, नीचे खिसकती पट्टियाँ (वीडियो, बोली, संगीत, SFX, माहौल)।
// चलते वक्त यह दोबारा render नहीं होती: clock से समय लेकर सिर्फ़ scroll खिसकती है।

const { E, TYPE_HI, TYPE_ICON } = __EditorWidgets;
const { snapDelta, edgesOf } = __timeline;

const GUTTER = 44, LANE = 34, VIDEO_H = 46, VOICE_H = 30, RULER = 18, HANDLE = 16;
const fmt = (s) => { const m = Math.floor(s / 60); return m + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
const gap = (t) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);

/** चुनी हुई क्लिप: बीच से खींचो = खिसकाओ, किनारों के हैंडल = trim */
function Selected({ clip, pps, top, duration, snapPoints, onDrag, onCommit }) {
  const [d, setD] = useState(null); // {mode, dt}
  const ref = useRef({});
  ref.current = { clip, pps, duration, onDrag, onCommit, snapPoints };
  const makers = useRef(null);
  if (!makers.current) {
    const snapped = (mode, dx) => {
      const r = ref.current;
      return snapDelta(r.clip, mode, dx / r.pps, r.snapPoints(), 8 / r.pps);
    };
    const make = (mode) => PanResponder.create({
      onStartShouldSetPanResponder: () => !ref.current.clip.lock,
      onMoveShouldSetPanResponder: () => !ref.current.clip.lock,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => { ref.current.onDrag(true); setD({ mode, dt: 0 }); },
      onPanResponderMove: (e, g) => setD({ mode, dt: snapped(mode, g.dx) }),
      onPanResponderRelease: (e, g) => {
        setD(null); ref.current.onDrag(false);
        if (Math.abs(g.dx) >= 3) ref.current.onCommit(mode, snapped(mode, g.dx));
      },
      onPanResponderTerminate: () => { setD(null); ref.current.onDrag(false); },
    });
    makers.current = { move: make('move'), left: make('left'), right: make('right') };
  }
  let start = clip.start, end = clip.end;
  if (d) {
    if (d.mode === 'move') { start = Math.max(0, Math.min(duration - 0.1, clip.start + d.dt)); end = start + clip.len; }
    else if (d.mode === 'left') start = Math.max(0, Math.min(clip.end - 0.1, clip.start + d.dt));
    else end = Math.max(clip.start + 0.1, Math.min(duration, clip.end + d.dt));
  }
  const left = start * pps, width = Math.max(6, (end - start) * pps);
  return (
    <View style={{ position: 'absolute', left, top, width: width + HANDLE * 2, height: LANE - 4, flexDirection: 'row', zIndex: 5 }}>
      <View {...makers.current.left.panHandlers} style={{ width: HANDLE, backgroundColor: '#FF4F9A', borderTopLeftRadius: 6, borderBottomLeftRadius: 6, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff' }}>‹</Text></View>
      <View {...makers.current.move.panHandlers} style={{ width, borderWidth: 2, borderColor: '#FF4F9A', backgroundColor: clip.missing ? '#5A2730' : E[clip.type], justifyContent: 'center', paddingHorizontal: 4, overflow: 'hidden' }}>
        <Text style={{ color: '#fff', fontSize: 11 }} numberOfLines={1}>{d ? start.toFixed(1) + ' – ' + end.toFixed(1) : (clip.lock ? '🔒 ' : '') + (clip.mute ? '🔇 ' : '') + clip.name}</Text>
      </View>
      <View {...makers.current.right.panHandlers} style={{ width: HANDLE, backgroundColor: '#FF4F9A', borderTopRightRadius: 6, borderBottomRightRadius: 6, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff' }}>›</Text></View>
    </View>
  );
}

function TimelineView({ clock, duration, pps, snap, lanes, clips, thumbs, voiceEnv, voiceMuted, selected, onSelect, onTouch, onDragStart, onScrub, onDragEnd, onZoom, onAdd, onCommit, onVoice }) {
  const [w, setW] = useState(300);
  const [dragging, setDragging] = useState(false);
  const [pinching, setPinching] = useState(false);
  const scroll = useRef(null);
  const user = useRef(false);
  const pinch = useRef(null);
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const half = (w - GUTTER) / 2;
  const total = duration * pps;

  const follow = () => { if (!user.current && scroll.current) scroll.current.scrollTo({ x: clock.t * ppsRef.current, animated: false }); };
  // वीडियो के साथ पट्टी खिसके (जब आप खुद नहीं खींच रहे)
  useEffect(() => clock.on((src) => {
    if (src === 'scroll') return;
    if (clock.playing || src === 'seek') user.current = false;
    follow();
  }), [clock]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(follow, [pps, w]); // eslint-disable-line react-hooks/exhaustive-deps

  const timeAt = (e) => Math.max(0, Math.min(duration, e.nativeEvent.contentOffset.x / ppsRef.current));
  const onScroll = (e) => { if (user.current) onScrub(timeAt(e)); };
  const endDrag = (e) => { if (!user.current) return; user.current = false; onDragEnd(timeAt(e)); };

  // दो उँगलियों से zoom
  const touchStart = (e) => {
    onTouch();
    const t = e.nativeEvent.touches;
    if (t && t.length === 2) { pinch.current = { d: gap(t) || 1, pps: ppsRef.current }; setPinching(true); }
  };
  const touchMove = (e) => {
    const t = e.nativeEvent.touches;
    if (pinch.current && t && t.length === 2) onZoom(pinch.current.pps * (gap(t) / pinch.current.d));
  };
  const touchEnd = (e) => { if (pinch.current && (e.nativeEvent.touches || []).length < 2) { pinch.current = null; setPinching(false); } };

  const rows = [];
  ['music', 'sfx', 'ambience'].forEach((type) => {
    const l = lanes[type];
    if (!l.length) rows.push({ type, clips: [], first: true });
    else l.forEach((c, i) => rows.push({ type, clips: c, first: i === 0 }));
  });
  const height = RULER + VIDEO_H + VOICE_H + rows.length * LANE + 8;

  const strip = useMemo(() => thumbs.map((f, i) => (<Image key={i} source={{ uri: f.uri }} style={{ width: total / thumbs.length, height: VIDEO_H - 4 }} resizeMode="cover" />)), [thumbs, total]);
  const ticks = useMemo(() => {
    const step = pps >= 80 ? 1 : pps >= 35 ? 2 : pps >= 15 ? 5 : 10;
    const out = [];
    for (let t = 0; t <= duration; t += step) out.push(<Text key={t} style={{ position: 'absolute', left: t * pps, top: 2, color: E.sub, fontSize: 9 }}>{fmt(t)}</Text>);
    return out;
  }, [pps, duration]);
  // बोली की तरंग: हर ~4 पिक्सल पर एक पट्टी
  const bars = useMemo(() => {
    const out = [];
    if (!voiceEnv || !voiceEnv.length) return out;
    const per = Math.max(1, Math.round(4 / (pps * 0.1)));
    for (let i = 0; i < voiceEnv.length; i += per) {
      let peak = -90;
      for (let k = i; k < Math.min(voiceEnv.length, i + per); k++) peak = Math.max(peak, voiceEnv[k]);
      out.push(<View key={i} style={{ position: 'absolute', left: i * 0.1 * pps, bottom: 2, width: Math.max(1, per * 0.1 * pps - 1), height: Math.max(1, ((peak + 55) / 55) * (VOICE_H - 8)), backgroundColor: '#5B8DEF' }} />);
    }
    return out;
  }, [voiceEnv, pps]);

  return (
    <View style={{ flex: 1 }} onLayout={(e) => setW(e.nativeEvent.layout.width)} onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onTouchCancel={touchEnd}>
      <ScrollView scrollEnabled={!dragging && !pinching} nestedScrollEnabled>
        <View style={{ flexDirection: 'row', height }}>
          <View style={{ width: GUTTER }}>
            <View style={{ height: RULER }} />
            <View style={{ height: VIDEO_H, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="videocam" size={17} color={E.sub} /></View>
            <TouchableOpacity onPress={onVoice} style={{ height: VOICE_H, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={voiceMuted ? 'mic-off' : 'mic'} size={17} color={voiceMuted ? E.red : E.sub} /></TouchableOpacity>
            {rows.map((r, i) => (
              <TouchableOpacity key={i} onPress={() => onAdd(r.type)} style={{ height: LANE, alignItems: 'center', justifyContent: 'center' }}>
                {r.first ? <Ionicons name={TYPE_ICON[r.type]} size={17} color={E.teal} /> : null}
              </TouchableOpacity>
            ))}
          </View>
          <ScrollView
            style={{ flex: 1 }} ref={scroll} horizontal scrollEnabled={!dragging && !pinching} showsHorizontalScrollIndicator={false} scrollEventThrottle={16} nestedScrollEnabled
            onContentSizeChange={follow}
            onScrollBeginDrag={() => { user.current = true; onDragStart(); }}
            onScroll={onScroll}
            onScrollEndDrag={(e) => { if (!e.nativeEvent.velocity || Math.abs(e.nativeEvent.velocity.x) < 0.05) endDrag(e); }}
            onMomentumScrollEnd={endDrag}
          >
            <View style={{ width: total + half * 2, height }}>
              {/* किनारों पर HANDLE जितनी जगह, वरना Android पर शुरुआत वाला हैंडल दबता नहीं */}
              <View style={{ position: 'absolute', left: half - HANDLE, top: 0, width: total + HANDLE * 2, height }}>
              <View style={{ position: 'absolute', left: HANDLE, top: 0, width: total, height }}>
                {ticks}
                <View style={{ position: 'absolute', top: RULER, left: 0, width: total, height: VIDEO_H - 4, flexDirection: 'row', overflow: 'hidden', borderRadius: 4, backgroundColor: E.card }}>{strip}</View>
                <View style={{ position: 'absolute', top: RULER + VIDEO_H, left: 0, width: total, height: VOICE_H - 4, backgroundColor: '#14171D', opacity: voiceMuted ? 0.35 : 1 }}>{bars}</View>
                {/* समय की पट्टी या वीडियो पट्टी पर tap = वहीं पहुँचो */}
                <TouchableOpacity activeOpacity={1} onPress={(e) => onDragEnd(Math.max(0, Math.min(duration, e.nativeEvent.locationX / pps)), true)} style={{ position: 'absolute', top: 0, left: 0, width: total, height: RULER + VIDEO_H - 4 }} />
                {rows.map((r, i) => {
                  const top = RULER + VIDEO_H + VOICE_H + i * LANE;
                  return (
                    <View key={i} style={{ position: 'absolute', top, left: 0, width: total, height: LANE - 4, backgroundColor: '#14171D', borderRadius: 4 }}>
                      {!r.clips.length ? (<TouchableOpacity onPress={() => onAdd(r.type)} style={{ flex: 1, justifyContent: 'center', paddingLeft: 6 }}><Text style={{ color: E.sub, fontSize: 11 }}>+ {TYPE_HI[r.type]}</Text></TouchableOpacity>) : null}
                      {r.clips.map((c) => (c.line === selected ? null : (
                        <TouchableOpacity key={c.line} onPress={() => onSelect(c.line)} style={{ position: 'absolute', left: c.start * pps, width: Math.max(6, c.len * pps - 1), height: LANE - 4, borderRadius: 4, justifyContent: 'center', paddingHorizontal: 4, overflow: 'hidden', backgroundColor: c.missing ? '#5A2730' : E[c.type], opacity: c.mute ? 0.4 : 1 }}>
                          <Text style={{ color: '#fff', fontSize: 11 }} numberOfLines={1}>{c.missing ? '⚠ ' : ''}{c.lock ? '🔒 ' : ''}{c.name}</Text>
                        </TouchableOpacity>
                      )))}
                    </View>
                  );
                })}
              </View>
                {rows.map((r, i) => r.clips.filter((c) => c.line === selected).map((c) => (
                  <Selected key={'s' + c.line} clip={c} pps={pps} duration={duration} top={RULER + VIDEO_H + VOICE_H + i * LANE} onDrag={setDragging}
                    snapPoints={() => (snap ? edgesOf(clips, c.line, [0, duration, clock.t]) : [])} onCommit={(mode, dt) => onCommit(c, mode, dt)} />
                )))}
              </View>
            </View>
          </ScrollView>
        </View>
      </ScrollView>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: GUTTER + half - 1, width: 2, backgroundColor: '#fff' }} />
    </View>
  );
}
const Memo = React.memo(TimelineView);
function Timeline(props) {
  return <Memo {...props} />;
}
return { default: Timeline };
})();

// ═══════════ LibrarySheet ═══════════
const __LibrarySheet = (() => {
// लाइब्रेरी शीट: (1) मेरी आवाज़ें — ऐप की बनाई और फ़ाइल से लाई हुई  (2) Cue से खोजें — इंटरनेट से, या AI की पूरी cue sheet।

const { Sheet, Pill, Primary, E, TYPE_HI } = __EditorWidgets;
const LongText = __LongText.default;
const FolderCard = __FolderCard.default;
const { playPreview, stopPreview } = __preview;
const { pickAndAdd, addFromOpenverse } = __pickers;
const { loadLibrary, removeFromLibrary, guessType } = __library;
const { generateToLibrary, generatorFor } = __synthNative;
const { getSettings, saveSettings, searchOptions } = __settings;
const { searchAll } = __sources;
const { findCandidates } = __autofetch;
const { parseCueSheet, resolveCues } = __cues;
const SYN = __synth;

const input = { color: E.text, borderWidth: 1, borderColor: E.line, borderRadius: 10, padding: 10, marginTop: 6 };
const SRC = { openverse: 'Openverse', wikimedia: 'Wikimedia', freesound: 'Freesound' };

/**
 * props: visible, type (जिस पट्टी में जोड़ना है), library, setLibrary, sheetText, duration,
 *        onUse(item, type), onSheet(text) (पूरी cue sheet लगाओ), onClose
 */
function LibrarySheet({ visible, type, replacing, library, setLibrary, sheetText, duration, onUse, onSheet, onClose }) {
  const [tab, setTab] = useState('mine');
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [notes, setNotes] = useState([]);
  const [busy, setBusy] = useState('');
  const [playing, setPlaying] = useState('');
  const [showGen, setShowGen] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [keys, setKeys] = useState({ freesoundKey: '', openverseId: '', openverseSecret: '' });

  useEffect(() => { getSettings().then((s) => setKeys({ freesoundKey: s.freesoundKey || '', openverseId: s.openverseId || '', openverseSecret: s.openverseSecret || '' })).catch(() => {}); }, []);
  useEffect(() => { if (!visible) stopPreview(); }, [visible]);

  function play(id, uri) {
    if (playing === id) { stopPreview(); return; }
    const ok = playPreview(uri, () => setPlaying(''));
    setPlaying(ok ? id : '');
    if (!ok) Alert.alert('Cannot play');
  }
  async function guard(label, fn) {
    setBusy(label);
    try { await fn(); } catch (e) { Alert.alert('Failed', e.message || String(e)); }
    setBusy('');
  }
  const fromFile = () => guard('फ़ाइल जोड़ रहा हूँ…', async () => { const items = await pickAndAdd({ type }); if (items) { setLibrary(items); if (items.added) onUse(items.added, type); } });
  const generate = (kind) => guard('आवाज़ बना रहा हूँ…', async () => {
    const name = SYN.synthFileName(kind, {});
    let item = (await loadLibrary()).find((i) => i.name === name);
    if (!item) { const items = await generateToLibrary(name, type, { kind: 'synth', synth: { kind, params: {} } }); setLibrary(items); item = items.added; }
    if (item) onUse(item, type);
  });
  function remove(item) {
    Alert.alert('Delete sound?', item.name + ' लाइब्रेरी से हट जाएगी।', [{ text: 'No' }, { text: 'Delete', style: 'destructive', onPress: () => guard('हटा रहा हूँ…', async () => setLibrary(await removeFromLibrary(item.id))) }]);
  }

  const search = () => guard('खोज रहा हूँ…', async () => {
    stopPreview();
    const r = await searchAll(query, await searchOptions());
    setResults(r.results);
    setNotes(['खोजा गया: "' + r.query + '"'].concat(r.errors.map((e) => e.message)));
  });
  const useResult = (item) => guard('डाउनलोड कर रहा हूँ…', async () => {
    const items = await addFromOpenverse(item, null, type);
    setLibrary(items);
    if (items.added) onUse(items.added, type);
  });

  // AI की पूरी cue sheet: लगाओ, ऐप वाली आवाज़ें बनाओ, बाकी इंटरनेट से लाओ
  const applySheet = (mode) => guard('cue sheet लगा रहा हूँ…', async () => {
    const clean = query.split(/\r?\n/).filter((l) => !l.trim().startsWith('```')).join('\n').trim();
    const text = mode === 'append' && sheetText.trim() ? sheetText.replace(/\s+$/, '') + '\n' + clean : clean;
    const parsed = parseCueSheet(text);
    if (!parsed.cues.length) throw new Error('कोई सही cue लाइन नहीं मिली' + (parsed.errors[0] ? ': ' + parsed.errors[0].message : ''));
    onSheet(text);
    let items = await loadLibrary();
    const problems = [];
    const missing = () => resolveCues(parsed.cues, { duration, library: items }).missing;
    const done = new Set();
    for (const m of missing()) {
      if (done.has(m.name)) continue;
      done.add(m.name);
      setBusy('आवाज़ ला रहा हूँ: ' + m.name);
      try {
        const gen = generatorFor(m.name, parsed.scores);
        if (gen) items = await generateToLibrary(m.name, m.type, gen);
        else {
          const found = await findCandidates({ name: m.name, type: m.type || guessType(m.name), spanSec: m.spanSec, search: [] }, await searchOptions());
          if (!found.length) { problems.push(m.name + ': कुछ नहीं मिला'); continue; }
          items = await addFromOpenverse(found[0], m.name, m.type);
        }
        setLibrary(items);
      } catch (e) { problems.push(m.name + ': ' + (e.message || e)); if (/बहुत अनुरोध/.test(e.message || '')) break; }
    }
    setNotes(problems.concat(parsed.errors.map((e) => 'लाइन ' + e.line + ': ' + e.message)));
    if (!problems.length && !parsed.errors.length) onClose();
    else Alert.alert('Added to timeline', 'कुछ आवाज़ें बाकी हैं (लाल क्लिप)। नीचे देखिए।');
  });

  const isSheet = query.includes('|');
  const list = library.filter((i) => i.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <Sheet visible={visible} tall title={(replacing ? 'Replace ' : 'Add ') + TYPE_HI[type]} onClose={onClose}>
      <View style={{ flexDirection: 'row' }}>
        <Pill label="My Sounds" active={tab === 'mine'} onPress={() => setTab('mine')} />
        <Pill label="Search / Cue" active={tab === 'cue'} onPress={() => setTab('cue')} />
      </View>
      {busy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 6 }}><ActivityIndicator color={E.teal} /><Text style={{ color: E.sub, marginLeft: 8, flex: 1 }}>{busy}</Text></View>) : null}

      {tab === 'mine' ? (
        <View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
            <Pill label="＋ File" onPress={fromFile} disabled={!!busy} />
            <Pill label="Generate" active={showGen} onPress={() => setShowGen(!showGen)} />
          </View>
          {showGen ? (<View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{SYN.KINDS.map((k) => (<Pill key={k} label={k} onPress={() => generate(k)} disabled={!!busy} />))}</View>) : null}
          <FolderCard library={library} setLibrary={setLibrary} />
          <TextInput value={filter} onChangeText={setFilter} placeholder="Filter" placeholderTextColor={E.sub} autoCapitalize="none" style={input} />
          {list.slice(0, 60).map((i) => (
            <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderColor: E.line }}>
              <TouchableOpacity onPress={() => play(i.id, i.uri)} style={{ width: 34 }}><Ionicons name={playing === i.id ? 'stop' : 'play'} size={20} color={E.teal} /></TouchableOpacity>
              <TouchableOpacity onLongPress={() => remove(i)} style={{ flex: 1 }}>
                <Text style={{ color: E.text, fontSize: 13 }} numberOfLines={1}>{i.name}</Text>
                <Text style={{ color: E.sub, fontSize: 11 }} numberOfLines={1}>{TYPE_HI[i.type] || i.type}{i.ears && i.ears.duration ? ' · ' + i.ears.duration + 's' : ''}{i.source === 'synth' ? ' · built-in' : ''}{i.license ? ' · ' + i.license : ''}</Text>
              </TouchableOpacity>
              <Pill label="Use" onPress={() => { stopPreview(); onUse(i, type); }} />
            </View>
          ))}
          {!list.length ? <Text style={{ color: E.sub, marginTop: 10 }}>अभी कोई आवाज़ नहीं। फ़ाइल जोड़िए, ऐप से बनाइए या "Search / Cue" में ढूँढिए।</Text> : <Text style={{ color: E.sub, fontSize: 11, marginTop: 8 }}>हटाने के लिए नाम को दबाकर रखिए।</Text>}
        </View>
      ) : (
        <View>
          <LongText title="Search / Cue Sheet" value={query} onChange={setQuery} placeholder={'खोज शब्द, जैसे: rain thunder\nया AI की पूरी cue sheet यहाँ चिपकाइए'} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
            <Pill label="Paste" onPress={async () => { const t = await Clipboard.getStringAsync(); if (t) setQuery(t); }} />
            <Pill label="Keys" active={showKeys} onPress={() => setShowKeys(!showKeys)} />
          </View>
          {showKeys ? (
            <View style={{ marginBottom: 8 }}>
              <Text style={{ color: E.sub, fontSize: 12 }}>सब वैकल्पिक हैं। Freesound की API बिना उनकी अनुमति के सिर्फ़ गैर-व्यावसायिक काम के लिए मुफ़्त है; कमाई वाले काम के लिए पहले उनसे पूछ लीजिए।</Text>
              {[['freesoundKey', 'Freesound API key'], ['openverseId', 'Openverse client id'], ['openverseSecret', 'Openverse client secret']].map(([k, lab]) => (
                <TextInput key={k} value={keys[k]} onChangeText={(t) => setKeys(Object.assign({}, keys, { [k]: t.trim() }))} placeholder={lab} placeholderTextColor={E.sub} autoCapitalize="none" secureTextEntry={k !== 'openverseId'} style={input} />
              ))}
              <Primary ghost label="Save keys" onPress={async () => { await saveSettings(keys); setShowKeys(false); }} />
            </View>
          ) : null}
          {isSheet ? (
            <View>
              <Primary label="Replace timeline" onPress={() => applySheet('replace')} disabled={!!busy} />
              <Primary ghost label="Append" onPress={() => applySheet('append')} disabled={!!busy} />
            </View>
          ) : <Primary icon="search" label="Search" onPress={search} disabled={!query.trim() || !!busy} />}
          {notes.map((n, i) => (<Text key={i} style={{ color: E.warn, fontSize: 12, marginTop: 4 }}>{n}</Text>))}
          {(isSheet ? [] : results || []).map((r) => (
            <View key={r.url} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderColor: E.line }}>
              <TouchableOpacity onPress={() => play(r.url, r.url)} style={{ width: 34 }}><Ionicons name={playing === r.url ? 'stop' : 'play'} size={20} color={E.teal} /></TouchableOpacity>
              <TouchableOpacity style={{ flex: 1 }} onPress={() => r.landingUrl && Linking.openURL(r.landingUrl)}>
                <Text style={{ color: E.text, fontSize: 13 }} numberOfLines={1}>{r.title}</Text>
                <Text style={{ color: E.sub, fontSize: 11 }} numberOfLines={1}>{SRC[r.source]} · {r.license}{r.durationSec ? ' · ' + Math.round(r.durationSec) + 's' : ''}{r.creator ? ' · ' + r.creator : ''}</Text>
              </TouchableOpacity>
              <Pill label="Use" onPress={() => useResult(r)} disabled={!!busy} />
            </View>
          ))}
          {results && !results.length && !isSheet ? <Text style={{ color: E.sub, marginTop: 10 }}>कुछ नहीं मिला। कम और अंग्रेज़ी शब्द आज़माइए।</Text> : null}
        </View>
      )}
    </Sheet>
  );
}
return { default: LibrarySheet };
})();

// ═══════════ previewMix ═══════════
const __previewMix = (() => {
// बिना मिक्स बनाए टाइमलाइन सुनना: हर क्लिप का छोटा player वीडियो के समय के साथ चलता है।
// Player रुकने पर हटाए नहीं जाते, ताकि दोबारा play तुरंत हो। fx और आख़िरी लेवलिंग सिर्फ़ एक्सपोर्ट में।

const { effectiveFrom } = __timeline;

const AHEAD = 2, BEHIND = 1, MAX_PLAYERS = 8;
const players = new Map(); // key -> {player, playing, rate}
let modeSet = false;

const keyOf = (c) => c.line + '|' + c.uri;
function halt(e) {
  if (!e.playing) return;
  e.playing = false;
  try { e.player.pause(); } catch (x) { /* ignore */ }
}
function drop(key) {
  const e = players.get(key);
  if (!e) return;
  players.delete(key);
  halt(e);
  try { e.player.remove(); } catch (x) { /* ignore */ }
}
function pauseAll() { players.forEach(halt); }
function stopAll() { Array.from(players.keys()).forEach(drop); }

function positionAt(c, t, trim) {
  const from = effectiveFrom(c, trim);
  let pos = from + (t - c.start) * c.speed;
  const d = c.ears && c.ears.duration;
  if (c.type !== 'sfx' && d > from + 0.1) pos = from + ((pos - from) % (d - from)); // संगीत/माहौल दोहराते हैं
  return Math.max(0, pos);
}
/** क्या t पर वीडियो में बोली चल रही है (voiceEnv हर 0.1s पर dB) */
function speaking(env, t) {
  if (!env || !env.length) return false;
  const i = Math.round(t * 10);
  for (let k = Math.max(0, i - 3); k <= Math.min(env.length - 1, i + 3); k++) if (env[k] > -35) return true;
  return false;
}
function volumeAt(c, t, ducked) {
  let v = Math.min(1, Math.pow(10, (c.volumeDb + (c.gainDb || 0)) / 20));
  if (c.fadeIn > 0) v *= Math.min(1, Math.max(0, (t - c.start) / c.fadeIn));
  if (c.fadeOut > 0) v *= Math.min(1, Math.max(0, (c.end - t) / c.fadeOut));
  if (ducked && c.type !== 'sfx') v *= 0.4;
  return Math.max(0, Math.min(1, v));
}

/** playhead के आसपास की आवाज़ें तैयार रखो, और playing हो तो साथ चलाओ। opts: {trim, rate, duck: voiceEnv|null} */
function syncPreview(clips, t, playing, opts) {
  const o = opts || {};
  const rate = o.rate || 1;
  if (!modeSet) { modeSet = true; setAudioModeAsync({ interruptionMode: 'mixWithOthers', playsInSilentMode: true }).catch(() => {}); }
  const near = clips.filter((c) => !c.missing && !c.mute && c.uri && t >= c.start - AHEAD && t < c.end + BEHIND).slice(0, MAX_PLAYERS);
  const keep = new Set(near.map(keyOf));
  Array.from(players.keys()).forEach((k) => { if (!keep.has(k)) drop(k); });
  const ducked = !!o.duck && speaking(o.duck, t);
  near.forEach((c) => {
    const k = keyOf(c);
    let e = players.get(k);
    try {
      if (!e) { e = { player: createAudioPlayer({ uri: c.uri }), playing: false, rate: 1 }; players.set(k, e); }
      if (!playing || t < c.start || t >= c.end) { halt(e); return; }
      const pos = positionAt(c, t, o.trim !== false);
      const speed = c.speed * rate;
      e.player.volume = volumeAt(c, t, ducked);
      if (e.rate !== speed && e.player.setPlaybackRate) { e.player.setPlaybackRate(speed); e.rate = speed; }
      if (!e.playing) {
        e.player.seekTo(pos);
        e.player.play(); e.playing = true;
      } else if (Math.abs((e.player.currentTime || 0) - pos) > 0.4 * Math.max(1, speed)) e.player.seekTo(pos);
    } catch (x) { drop(k); }
  });
}
return { pauseAll, stopAll, syncPreview };
})();

// ═══════════ exporter ═══════════
const __exporter = (() => {
// एक्सपोर्ट: टाइमलाइन की आवाज़ें वीडियो में मिलाओ, ज़रूरत हो तो साइज़/fps बदलो।
const { run } = __ffmpeg;
const { toPath, remove } = __fs;
const { stageCues } = __library;
const { projectDir } = __projects;
const { parseCueSheet, resolveCues } = __cues;
const { buildMixArgs } = __mixer;
const { SIZES, ENCODERS, buildRenderArgs } = __render;

const tail = (logs) => logs.split('\n').slice(-5).join('\n');

/**
 * @param {object} o {project, projectId, mix, library, size:'orig'|'720'|'1080'|'2160', fps:number|null, onStep, onProgress}
 * @returns {{mixUri, finalUri, skipped:number, used:string[]}}
 */
async function exportVideo(o) {
  const p = o.project, M = o.mix;
  const parsed = parseCueSheet(M.text);
  const res = resolveCues(parsed.cues, { duration: p.info.duration, library: o.library, levelMatch: M.level !== false, trimSilence: M.trim !== false });
  if (!res.resolved.length) throw new Error('टाइमलाइन पर कोई तैयार आवाज़ नहीं है');
  o.onStep('आवाज़ें मिला रहा हूँ…');
  const mixUri = projectDir(o.projectId) + 'mix_' + Date.now() + '.mp4';
  const cues = await stageCues(res.resolved);
  const { args } = buildMixArgs({
    input: p.videoPath, output: toPath(mixUri), duration: p.info.duration, hasAudio: p.info.hasAudio, cues,
    duck: M.duck, normalize: M.normalize, phoneMode: M.phone, trimSilence: M.trim, lufs: M.lufs || -16,
    voiceDb: M.voiceMute ? -91 : M.voiceDb || 0, denoise: !!M.denoise,
  });
  const r = await run(args, { durationSec: p.info.duration, onProgress: o.onProgress, label: 'वीडियो बन रही है' });
  if (!r.ok) throw new Error('मिक्स नहीं हो सका:\n' + tail(r.logs));

  let finalUri = mixUri;
  const size = SIZES.find((s) => s.key === o.size);
  if (size || o.fps) {
    o.onStep('साइज़ और fps बदल रहा हूँ…');
    const short = size ? size.short : Math.min(p.info.width, p.info.height);
    const dest = projectDir(o.projectId) + 'export_' + Date.now() + '.mp4';
    let ok = false, last = '';
    for (const enc of ENCODERS) {
      await remove(dest);
      const a = buildRenderArgs({ input: toPath(mixUri), output: toPath(dest), srcW: p.info.width, srcH: p.info.height, srcFps: p.info.fps, short, fps: o.fps, encoder: enc, hasAudio: p.info.hasAudio || cues.length > 0 });
      const rr = await run(a.args, { durationSec: p.info.duration, onProgress: o.onProgress, label: 'वीडियो बन रही है' });
      if (rr.ok) { ok = true; break; }
      last = tail(rr.logs);
    }
    if (!ok) throw new Error('साइज़ नहीं बदल सका:\n' + last);
    finalUri = dest;
  }
  return { mixUri, finalUri, skipped: res.missing.length, used: Array.from(new Set(res.resolved.map((c) => c.fileName))) };
}
return { exportVideo };
})();

// ═══════════ EditorScreen ═══════════
const __EditorScreen = (() => {
// मिक्स एडिटर: ऊपर वीडियो, नीचे टाइमलाइन, सबसे नीचे औज़ार। हर बदलाव cue sheet में लिखा जाता है।

const { E, Slider, Tool, Pill, Primary, Sheet, TYPE_HI } = __EditorWidgets;
const Timeline = __Timeline.default;
const LibrarySheet = __LibrarySheet.default;
const TL = __timeline;
const { getCueFx, toggleFxToken, parseFx, setCueFx } = __cues;
const { creditsText } = __openverse;
const { buildLevelArgs, parseEnvelope } = __report;
const { run } = __ffmpeg;
const { cacheDir, toPath, readText, remove } = __fs;
const { extractFrames } = __media;
const { pickAndAdd } = __pickers;
const { DEFAULT_MIX } = __projects;
const { syncPreview, pauseAll, stopAll } = __previewMix;
const { exportVideo } = __exporter;
const BG = __background;

const FX = [['Far', 'distance=0.6'], ['Reverb', 'reverb=0.4'], ['Echo', 'echo=0.4'], ['Bass', 'bass=6'], ['Thin', 'lowcut=300'], ['Soft', 'highcut=5000'], ['Bright', 'treble=5'], ['Reverse', 'reverse'], ['Compress', 'comp'], ['Left', 'pan=-0.7'], ['Right', 'pan=0.7'], ['Low', 'pitch=-3'], ['High', 'pitch=3']];

const RATES = [1, 0.5, 0.25, 1.5, 2];

/** playhead का समय React state में नहीं रहता, ताकि चलते वक्त पूरा एडिटर दोबारा render न हो */
function makeClock() {
  const subs = new Set();
  const clock = {
    t: 0, playing: false,
    on: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    emit: (src) => subs.forEach((fn) => fn(src)),
  };
  return clock;
}
function useClock(clock, pick) {
  const [v, setV] = useState(() => pick(clock));
  useEffect(() => clock.on(() => setV(pick(clock))), [clock]); // eslint-disable-line react-hooks/exhaustive-deps
  return v;
}
function TimeLabel({ clock, duration }) {
  const t = useClock(clock, (c) => c.t.toFixed(1));
  return <Text style={{ color: E.sub, fontSize: 12, flex: 1 }}>{t} / {duration.toFixed(1)}</Text>;
}
function PlayButton({ clock, onToggle }) {
  const playing = useClock(clock, (c) => c.playing);
  return (
    <Pressable onPressIn={onToggle} style={{ width: 54, height: 40, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={playing ? 'pause' : 'play'} size={28} color={E.text} />
    </Pressable>
  );
}

function Editor({ project: p, setProject, projectId, library, setLibrary, active, title, bottomInset, onBack, onTools }) {
  const M = Object.assign({}, DEFAULT_MIX, p.mix || {});
  const setM = (patch) => setProject((old) => Object.assign({}, old, { mix: Object.assign({}, DEFAULT_MIX, old.mix || {}, patch) }));
  const duration = p.info.duration;
  const trim = M.trim !== false;

  const clockRef = useRef(null);
  if (!clockRef.current) clockRef.current = makeClock();
  const clock = clockRef.current;
  const [rate, setRate] = useState(1);
  const [snap, setSnap] = useState(true);
  const [full, setFull] = useState(false);
  const [copied, setCopied] = useState(null);   // {clip, raw}
  const seeker = useRef({ last: 0, timer: null });
  const [pps, setPps] = useState(40);
  const [sel, setSel] = useState(0);
  const [panel, setPanel] = useState('');
  const [insert, setInsert] = useState(null);   // {type}
  const [lib, setLib] = useState(null);         // {type, replace:boolean}
  const [history, setHistory] = useState(TL.emptyHistory);
  const [thumbs, setThumbs] = useState([]);
  const [exp, setExp] = useState(null);         // {busy, progress, step, done, error}
  const before = useRef('');
  const textRef = useRef(M.text);
  textRef.current = M.text;

  const player = useVideoPlayer(p.videoUri, (pl) => { pl.loop = false; pl.audioMixingMode = 'mixWithOthers'; });
  const built = useMemo(() => TL.buildClips(M.text, library, duration, { trimSilence: trim, levelMatch: M.level !== false }), [M.text, library, duration, trim, M.level]);
  const clips = built.clips;
  const lanes = useMemo(() => TL.layoutLanes(clips), [clips]);
  const clip = clips.find((c) => c.line === sel) || null;
  const clipsRef = useRef(clips);
  clipsRef.current = clips;

  useEffect(() => {
    try { player.volume = M.voiceMute ? 0 : Math.min(1, Math.pow(10, (M.voiceDb || 0) / 20)); } catch (e) { /* ignore */ }
  }, [player, M.voiceDb, M.voiceMute]);

  // प्रीव्यू को क्या चाहिए, वह ref में, ताकि चलने वाला loop दोबारा न बने
  const liveRef = useRef({});
  liveRef.current = { trim, rate, duck: M.duck && !M.voiceMute ? M.voiceEnv : null };
  const preview = () => syncPreview(clipsRef.current, clock.t, clock.playing, liveRef.current);
  const scrubbing = (on) => { try { player.scrubbingModeOptions = { scrubbingModeEnabled: on }; } catch (e) { /* ignore */ } };

  function seekVideo(x) {
    const s = seeker.current;
    clearTimeout(s.timer);
    const go = () => { s.last = Date.now(); try { player.currentTime = x; } catch (e) { /* ignore */ } };
    if (Date.now() - s.last >= 60) go(); else s.timer = setTimeout(go, 60);
  }
  function pause() {
    if (!clock.playing) return;
    clock.playing = false; // सबसे पहले, ताकि loop तुरंत रुके
    try { player.pause(); const t = player.currentTime; if (t >= 0) clock.t = Math.min(duration, t); } catch (e) { /* ignore */ }
    pauseAll();
    clock.emit('pause');
  }
  function play() {
    try {
      scrubbing(false);
      clearTimeout(seeker.current.timer);
      if (clock.t >= duration - 0.15) clock.t = 0;
      if (Math.abs((player.currentTime || 0) - clock.t) > 0.05) player.currentTime = clock.t;
      player.playbackRate = liveRef.current.rate;
      player.play();
      clock.playing = true;
      preview();
      clock.emit('play');
    } catch (e) { Alert.alert('Playback failed', e.message || String(e)); }
  }
  const toggle = () => (clock.playing ? pause() : play());
  function seek(t) {
    pause();
    clock.t = Math.max(0, Math.min(duration, t));
    scrubbing(false);
    clearTimeout(seeker.current.timer);
    try { player.currentTime = clock.t; } catch (e) { /* ignore */ }
    clock.emit('seek');
    preview();
  }
  function cycleRate() {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    setRate(next);
    liveRef.current.rate = next;
    try { player.playbackRate = next; } catch (e) { /* ignore */ }
  }

  // चलते समय: हर frame पर playhead आगे, बीच-बीच में असली player से मिलान
  useEffect(() => {
    let frame = 0, base = 0, baseAt = 0, checked = 0, heard = 0, stalled = 0;
    const loop = () => {
      const now = Date.now();
      let t = base + ((now - baseAt) / 1000) * liveRef.current.rate;
      if (now - checked > 200) {
        checked = now;
        let real = t, on = true;
        try { real = player.currentTime || 0; on = player.playing; } catch (e) { /* ignore */ }
        if (on) stalled = 0; else if (!stalled) stalled = now;
        if (!on || Math.abs(real - t) > 0.15) t = real; else t += (real - t) * 0.2;
        base = t; baseAt = now;
      }
      clock.t = Math.max(0, Math.min(duration, t));
      if (clock.t >= duration - 0.05 || (stalled && now - stalled > 1500)) { pause(); return; }
      clock.emit('tick');
      if (now - heard > 80) { heard = now; preview(); }
      frame = requestAnimationFrame(loop);
    };
    const off = clock.on((src) => {
      if (src === 'play') { cancelAnimationFrame(frame); base = clock.t; baseAt = checked = Date.now(); stalled = 0; frame = requestAnimationFrame(loop); }
      else if (src === 'pause') cancelAnimationFrame(frame);
    });
    return () => { off(); cancelAnimationFrame(frame); clearTimeout(seeker.current.timer); stopAll(); };
  }, [clock, player, duration]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!active) { pause(); stopAll(); } }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => { if (st !== 'active') pause(); });
    return () => sub.remove();
  }, [player]); // eslint-disable-line react-hooks/exhaustive-deps
  // रुके हुए में भी आसपास की आवाज़ें पहले से तैयार रहें
  useEffect(() => { if (active && !clock.playing) preview(); }, [active, clips]); // eslint-disable-line react-hooks/exhaustive-deps

  // वीडियो की पट्टी की तस्वीरें और बोली की तरंग
  useEffect(() => {
    let alive = true;
    const n = Math.min(24, Math.max(4, Math.ceil(duration / 2)));
    extractFrames(p.videoUri, Array.from({ length: n }, (_, i) => ((i + 0.5) * duration) / n)).then((f) => { if (alive) setThumbs(f); }).catch(() => {});
    return () => { alive = false; };
  }, [p.videoUri, duration]);
  useEffect(() => {
    if (!active || M.voiceEnv || !p.info.hasAudio) return;
    const out = cacheDir + 'syncora_voice_' + projectId + '.txt';
    run(buildLevelArgs(p.videoPath, toPath(out))).then(async (r) => {
      if (r.ok) setM({ voiceEnv: parseEnvelope(await readText(out)).map((v) => Math.round(v)) });
      await remove(out);
    }).catch(() => {});
  }, [active, p.videoPath]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (full) setFull(false); else if (panel) setPanel(''); else if (sel) setSel(0); else onBack();
      return true;
    });
    return () => sub.remove();
  }, [active, full, panel, sel, onBack]);

  // हर संपादन यहीं से गुज़रता है, ताकि undo बन सके
  function change(fn) {
    const old = textRef.current;
    const next = fn(TL.pinFiles(old, clipsRef.current));
    if (next == null || next === old) return;
    textRef.current = next;
    setHistory((h) => TL.pushHistory(h, old));
    setM({ text: next, checked: true, syncSheets: null });
  }
  const onClip = (fn) => { if (!clip) return; change((t) => fn(t, clip)); };
  function step(fn) {
    const r = fn(history, textRef.current);
    if (!r) return;
    textRef.current = r.text;
    setHistory(r.history); setSel(0); setPanel('');
    setM({ text: r.text, syncSheets: null });
  }

  function commit(c, mode, dt) {
    change((t) => {
      if (mode === 'move') return TL.moveClip(t, c, c.start + dt, duration);
      if (mode === 'left') return TL.trimStart(t, c, c.start + dt, { trimSilence: trim });
      return TL.trimEnd(t, c, c.end + dt, duration, { trimSilence: trim });
    });
  }
  function placeSound(item, type) {
    const replacing = lib && lib.replace && clip;
    if (replacing) change((t) => TL.replaceFile(t, clip, item.name));
    else {
      let line = 0;
      change((t) => { const r = TL.addClip(t, { type: type || item.type || 'sfx', name: item.name, start: clock.t, duration }); line = r.line; return r.text; });
      setSel(line);
    }
    setLib(null); setPanel('');
  }
  async function addFromFile(type) {
    setInsert(null);
    try {
      const items = await pickAndAdd({ type });
      if (!items) return;
      setLibrary(items);
      if (items.added) placeSound(items.added, type);
    } catch (e) { Alert.alert('File not added', e.message || String(e)); }
  }

  function split() {
    pause();
    const time = clock.t;
    const c = clip || clips.find((x) => time > x.start + 0.1 && time < x.end - 0.1);
    if (!c) { Alert.alert('Split', 'playhead को किसी क्लिप के बीच में लाइए।'); return; }
    change((t) => {
      const cur = TL.buildClips(t, library, duration, { trimSilence: trim }).clips.find((x) => x.line === c.line);
      const r = cur && TL.splitClip(t, cur, time, { trimSilence: trim });
      if (!r) Alert.alert('Split', c.lock ? 'यह क्लिप lock है।' : 'playhead को चुनी हुई क्लिप के बीच में लाइए।');
      return r;
    });
  }
  const copy = () => { if (clip) setCopied({ clip, raw: textRef.current.split(/\r?\n/)[clip.line - 1] }); };
  function paste() {
    if (!copied) return;
    pause();
    let line = 0;
    change((t) => { const r = TL.pasteClip(t, copied, clock.t, duration); line = r.line; return r.text; });
    setSel(line);
  }
  function duplicate() {
    let line = 0;
    onClip((t, c) => { const r = TL.duplicateClip(t, c, duration); line = r.line; return r.text; });
    setSel(line);
  }
  const jump = (dir) => seek(TL.nextPoint(TL.edgesOf(clips, 0, [0, duration]), clock.t, dir));

  // टाइमलाइन के लिए हमेशा वही functions, ताकि वह बेवजह दोबारा render न हो
  const api = useRef({});
  api.current = {
    onSelect: (l) => { setSel(l); setPanel(''); },
    onTouch: pause,
    onDragStart: () => { pause(); scrubbing(true); },
    onScrub: (t) => { clock.t = t; clock.emit('scroll'); seekVideo(t); },
    onDragEnd: (t) => seek(t),
    onZoom: (v) => setPps(Math.max(10, Math.min(160, Math.round(v)))),
    onAdd: (type) => { pause(); setInsert({ type }); },
    onCommit: commit,
    onVoice: () => { setSel(0); open('voice'); },
  };
  const stable = useRef(null);
  if (!stable.current) stable.current = Object.fromEntries(Object.keys(api.current).map((k) => [k, (...a) => api.current[k](...a)]));

  const open = (name) => { before.current = textRef.current; setPanel(name); };
  function cancelPanel() { if (before.current !== textRef.current) change(() => before.current); setPanel(''); }

  async function doExport() {
    pause();
    stopAll();
    setExp({ busy: true, progress: 0, step: 'शुरू कर रहा हूँ…' });
    try {
      const r = await BG.keepAlive('वीडियो बन रही है', () => exportVideo({
        project: p, projectId, mix: Object.assign({}, M, { text: textRef.current }), library, size: M.xSize, fps: M.xFps,
        onStep: (s) => setExp((e) => Object.assign({}, e, { step: s, progress: 0 })),
        onProgress: (v) => setExp((e) => Object.assign({}, e, { progress: v })),
      }));
      if (M.outUri && M.outUri !== r.mixUri) await remove(M.outUri);
      if (M.renderUri && M.renderUri !== r.finalUri) await remove(M.renderUri);
      setM({ outUri: r.mixUri, showMixed: true, renderUri: r.finalUri !== r.mixUri ? r.finalUri : null, renderLabel: '', loud: null });
      const credits = creditsText(library.filter((i) => r.used.includes(i.name)));
      setExp({ done: r.finalUri, skipped: r.skipped, credits });
    } catch (e) { setExp({ error: e.message || String(e) }); }
  }
  async function save(uri) {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { Alert.alert('Permission needed', 'गैलरी में सेव करने के लिए अनुमति दीजिए।'); return; }
      await MediaLibrary.createAssetAsync(uri);
      Alert.alert('Saved', 'वीडियो गैलरी में है।');
    } catch (e) { Alert.alert('Save failed', e.message || String(e)); }
  }

  const fxText = clip ? getCueFx(M.text, clip.line) : '';
  const panelTitle = { volume: 'Volume', fade: 'Fade', trim: 'Trim', speed: 'Speed', fx: 'Effects', voice: 'Voice' }[panel];
  const missingCount = clips.filter((c) => c.missing).length;

  return (
    <View style={{ flex: 1, backgroundColor: E.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, height: 48 }}>
        <TouchableOpacity onPress={onBack} style={{ width: 40, alignItems: 'center' }}><Ionicons name="chevron-back" size={26} color={E.text} /></TouchableOpacity>
        <Text style={{ color: E.text, fontWeight: '700', flex: 1 }} numberOfLines={1}>{title}</Text>
        <TouchableOpacity onPress={onTools} style={{ paddingHorizontal: 12 }}><Ionicons name="ellipsis-horizontal" size={24} color={E.text} /></TouchableOpacity>
        <TouchableOpacity onPress={() => setExp({})} style={{ backgroundColor: E.blue, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 7 }}><Ionicons name="share-outline" size={20} color="#fff" /></TouchableOpacity>
      </View>

      <View style={{ flex: 1, minHeight: 150, backgroundColor: '#000' }}>
        <VideoView player={player} style={{ flex: 1 }} contentFit="contain" nativeControls={false} surfaceType="textureView" />
        {/* वीडियो के ऊपर पारदर्शी परत: दबाने पर चले/रुके */}
        <Pressable onPressIn={toggle} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, height: 32 }}>
        <TimeLabel clock={clock} duration={duration} />
        <TouchableOpacity onPress={cycleRate} style={{ paddingHorizontal: 10 }}><Text style={{ color: rate === 1 ? E.sub : E.teal, fontWeight: '800', fontSize: 13 }}>{rate}x</Text></TouchableOpacity>
        {[['magnet', () => setSnap(!snap), snap ? E.teal : E.sub], ['remove-circle-outline', () => stable.current.onZoom(pps / 1.5), E.text], ['add-circle-outline', () => stable.current.onZoom(pps * 1.5), E.text], [full ? 'contract' : 'expand', () => setFull(!full), E.text]].map(([icon, fn, color], i) => (
          <TouchableOpacity key={i} onPress={fn} style={{ paddingHorizontal: 9 }}><Ionicons name={icon} size={19} color={color} /></TouchableOpacity>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, height: 42, paddingBottom: full ? bottomInset : 0 }}>
        <TouchableOpacity onPress={() => step(TL.undo)} style={{ padding: 8, opacity: history.past.length ? 1 : 0.3 }}><Ionicons name="arrow-undo" size={21} color={E.text} /></TouchableOpacity>
        <TouchableOpacity onPress={() => jump(-1)} style={{ padding: 8 }}><Ionicons name="play-skip-back" size={20} color={E.text} /></TouchableOpacity>
        <TouchableOpacity onPress={() => seek(clock.t - 0.1)} style={{ padding: 8 }}><Ionicons name="play-back" size={19} color={E.text} /></TouchableOpacity>
        <PlayButton clock={clock} onToggle={toggle} />
        <TouchableOpacity onPress={() => seek(clock.t + 0.1)} style={{ padding: 8 }}><Ionicons name="play-forward" size={19} color={E.text} /></TouchableOpacity>
        <TouchableOpacity onPress={() => jump(1)} style={{ padding: 8 }}><Ionicons name="play-skip-forward" size={20} color={E.text} /></TouchableOpacity>
        <TouchableOpacity onPress={() => step(TL.redo)} style={{ padding: 8, opacity: history.future.length ? 1 : 0.3 }}><Ionicons name="arrow-redo" size={21} color={E.text} /></TouchableOpacity>
      </View>
      {full ? null : (<>
      {missingCount || built.parsed.errors.length ? (
        <TouchableOpacity onPress={onTools}><Text style={{ color: E.warn, fontSize: 11, textAlign: 'center' }}>{missingCount ? missingCount + ' आवाज़ें नहीं मिलीं (लाल) · ' : ''}{built.parsed.errors.length ? built.parsed.errors.length + ' लाइन में ग़लती · ' : ''}ठीक करने के लिए दबाइए</Text></TouchableOpacity>
      ) : null}

      <View style={{ height: 230 }}>
        <Timeline
          clock={clock} duration={duration} pps={pps} snap={snap} lanes={lanes} clips={clips} thumbs={thumbs} voiceEnv={M.voiceEnv} voiceMuted={M.voiceMute}
          selected={sel} {...stable.current}
        />
      </View>

      <View style={{ backgroundColor: E.card, paddingBottom: bottomInset }}>
        {panel ? (
          <View style={{ paddingHorizontal: 14, paddingTop: 8, maxHeight: 210 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <TouchableOpacity onPress={panel === 'voice' ? () => setPanel('') : cancelPanel} style={{ paddingRight: 12 }}><Ionicons name="close" size={24} color={E.text} /></TouchableOpacity>
              <Text style={{ color: E.text, fontWeight: '800', flex: 1, textAlign: 'center' }}>{panelTitle}</Text>
              <TouchableOpacity onPress={() => setPanel('')} style={{ paddingLeft: 12 }}><Ionicons name="checkmark" size={26} color={E.teal} /></TouchableOpacity>
            </View>
            <ScrollView>
              {panel === 'voice' ? (
                <View>
                  <Slider label="Voice volume (dB)" value={M.voiceDb || 0} min={-24} max={12} step={1} onDone={(v) => setM({ voiceDb: v })} />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                    <Pill label="Mute" active={M.voiceMute} onPress={() => setM({ voiceMute: !M.voiceMute })} />
                    <Pill label="Denoise" active={M.denoise} onPress={() => setM({ denoise: !M.denoise })} />
                  </View>
                </View>
              ) : null}
              {panel === 'volume' && clip ? (
                <View>
                  <Slider label="Volume (dB)" value={clip.volumeDb} min={-40} max={12} step={1} onDone={(v) => onClip((t, c) => TL.setVolume(t, c, v))} />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                    <Pill label={clip.mute ? 'Unmute' : 'Mute'} active={clip.mute} onPress={() => onClip((t, c) => TL.setFlag(t, c, 'mute', !c.mute))} />
                    <Pill label={'Apply to all ' + TYPE_HI[clip.type]} onPress={() => change((t) => clips.filter((c) => c.type === clip.type).reduce((acc, c) => TL.setVolume(acc, c, clip.volumeDb), t))} />
                  </View>
                </View>
              ) : null}
              {panel === 'fade' && clip ? (
                <View>
                  <Slider label="Fade in (s)" value={clip.fadeIn} min={0} max={5} step={0.1} onDone={(v) => onClip((t, c) => TL.setFade(t, c, v, c.fadeOut))} />
                  <Slider label="Fade out (s)" value={clip.fadeOut} min={0} max={5} step={0.1} onDone={(v) => onClip((t, c) => TL.setFade(t, c, c.fadeIn, v))} />
                </View>
              ) : null}
              {panel === 'speed' && clip ? (<Slider label="Speed" value={clip.speed} min={0.25} max={4} step={0.05} format={(v) => v.toFixed(2) + 'x'} onDone={(v) => onClip((t, c) => TL.setSpeed(t, c, v, duration))} />) : null}
              {panel === 'trim' && clip ? (
                <View>
                  <Text style={{ color: E.sub, fontSize: 12, marginVertical: 6 }}>{clip.start.toFixed(2)} s से {clip.end.toFixed(2)} s · किनारों के गुलाबी हैंडल भी खींच सकते हैं</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                    <Pill label="Start here" onPress={() => onClip((t, c) => TL.trimStart(t, c, clock.t, { trimSilence: trim }))} />
                    <Pill label="End here" onPress={() => onClip((t, c) => TL.trimEnd(t, c, clock.t, duration, { trimSilence: trim }))} />
                    <Pill label="Move here" onPress={() => onClip((t, c) => TL.moveClip(t, c, clock.t, duration))} />
                    <Pill label="◀ 0.1s" onPress={() => onClip((t, c) => TL.moveClip(t, c, c.start - 0.1, duration))} />
                    <Pill label="0.1s ▶" onPress={() => onClip((t, c) => TL.moveClip(t, c, c.start + 0.1, duration))} />
                  </View>
                </View>
              ) : null}
              {panel === 'fx' && clip ? (
                <View style={{ marginTop: 6 }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                    {FX.map(([lab, tok]) => (<Pill key={tok} label={lab} active={fxText.split(/\s+/).includes(tok)} onPress={() => onClip((t, c) => toggleFxToken(t, c.line, tok))} />))}
                    <Pill label="Clear" onPress={() => onClip((t, c) => setCueFx(t, c.line, ''))} />
                  </View>
                  <Text style={{ color: E.sub, fontSize: 11, marginBottom: 6 }}>Effects की आवाज़ एक्सपोर्ट के बाद सुनाई देगी।{parseFx(fxText).reverse ? ' (उलटी चालू है)' : ''}</Text>
                </View>
              ) : null}
            </ScrollView>
          </View>
        ) : clip ? (
          <View>
            <View style={{ flexDirection: 'row', alignSelf: 'center', backgroundColor: '#4B36B0', borderRadius: 14, marginTop: 6, paddingHorizontal: 4 }}>
              <Tool icon="swap-horizontal" label="Replace" disabled={clip.lock} onPress={() => setLib({ type: clip.type, replace: true })} />
              <Tool icon={clip.lock ? 'lock-closed' : 'lock-open'} label={clip.lock ? 'Unlock' : 'Lock'} onPress={() => onClip((t, c) => TL.setFlag(t, c, 'lock', !c.lock))} />
              <Tool icon="duplicate" label="Duplicate" onPress={duplicate} />
              <Tool icon="copy" label="Copy" onPress={copy} />
              {copied ? <Tool icon="clipboard" label="Paste" onPress={paste} /> : null}
              <Tool icon="trash" label="Delete" disabled={clip.lock} onPress={() => { onClip((t, c) => TL.removeClip(t, c.line)); setSel(0); }} />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Tool icon="checkmark" label="Done" onPress={() => setSel(0)} />
              <Tool icon="volume-high" label="Volume" onPress={() => open('volume')} />
              <Tool icon="trending-up" label="Fade" onPress={() => open('fade')} />
              <Tool icon="cut" label="Split" onPress={split} />
              <Tool icon="log-in" label="Start here" disabled={clip.lock} onPress={() => { pause(); onClip((t, c) => TL.trimStart(t, c, clock.t, { trimSilence: trim })); }} />
              <Tool icon="log-out" label="End here" disabled={clip.lock} onPress={() => { pause(); onClip((t, c) => TL.trimEnd(t, c, clock.t, duration, { trimSilence: trim })); }} />
              <Tool icon="resize" label="Trim" onPress={() => open('trim')} />
              <Tool icon="speedometer" label="Speed" onPress={() => open('speed')} />
              <Tool icon="color-wand" label="Effects" onPress={() => open('fx')} />
            </ScrollView>
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Tool icon="musical-notes" label="Music" onPress={() => setInsert({ type: 'music' })} />
            <Tool icon="flash" label="SFX" onPress={() => setInsert({ type: 'sfx' })} />
            <Tool icon="leaf" label="Ambience" onPress={() => setInsert({ type: 'ambience' })} />
            <Tool icon="cut" label="Split" onPress={split} />
            {copied ? <Tool icon="clipboard" label="Paste" onPress={paste} /> : null}
            <Tool icon="mic" label="Voice" onPress={() => open('voice')} />
            <Tool icon="sparkles" label="AI cue" onPress={() => setLib({ type: 'sfx' })} />
            <Tool icon="construct" label="Tools" onPress={onTools} />
          </ScrollView>
        )}
      </View>
      </>)}

      <Sheet visible={!!insert} title={insert ? 'Add ' + TYPE_HI[insert.type] : ''} onClose={() => setInsert(null)}>
        <Primary icon="folder-open" label="From file" onPress={() => addFromFile(insert.type)} />
        <Primary ghost icon="library" label="From library" onPress={() => { setLib({ type: insert.type }); setInsert(null); }} />
        <Text style={{ color: E.sub, fontSize: 12, marginTop: 8 }}>आवाज़ playhead वाली जगह ({clock.t.toFixed(1)} s) पर लगेगी।</Text>
      </Sheet>

      {lib ? (
        <LibrarySheet
          visible type={lib.type} replacing={lib.replace} library={library} setLibrary={setLibrary} sheetText={M.text} duration={duration}
          onUse={placeSound} onSheet={(text) => { change(() => text); setSel(0); }} onClose={() => setLib(null)}
        />
      ) : null}

      <Sheet visible={!!exp} title="Export" onClose={() => { if (!exp || !exp.busy) setExp(null); }}>
        {exp && exp.busy ? (
          <View style={{ alignItems: 'center', paddingVertical: 16 }}>
            <ActivityIndicator color={E.teal} />
            <Text style={{ color: E.text, marginTop: 10 }}>{exp.step} {exp.progress ? Math.round(exp.progress * 100) + '%' : ''}</Text>
          </View>
        ) : exp && exp.done ? (
          <View>
            <Text style={{ color: E.teal, fontWeight: '800' }}>Video ready</Text>
            {exp.skipped ? <Text style={{ color: E.warn, marginTop: 4 }}>{exp.skipped} आवाज़ें नहीं मिली थीं, वे इसमें नहीं हैं।</Text> : null}
            <Primary icon="download" label="Save" onPress={() => save(exp.done)} />
            <Primary ghost icon="share-social" label="Share" onPress={() => Sharing.shareAsync(exp.done, { mimeType: 'video/mp4' }).catch((e) => Alert.alert('Share failed', e.message))} />
            {exp.credits ? <Primary ghost icon="copy" label="Copy credits" onPress={() => Clipboard.setStringAsync(exp.credits)} /> : null}
          </View>
        ) : (
          <View>
            {exp && exp.error ? <Text style={{ color: E.red, marginBottom: 8 }}>{exp.error}</Text> : null}
            <Text style={{ color: E.sub, marginBottom: 6 }}>Size</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {[['orig', 'Original'], ['720', '720p'], ['1080', '1080p'], ['2160', '4K']].map(([k, lab]) => (<Pill key={k} label={lab} active={(M.xSize || 'orig') === k} onPress={() => setM({ xSize: k })} />))}
            </View>
            <Text style={{ color: E.sub, marginVertical: 6 }}>FPS</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {[[null, 'Original'], [24, '24'], [30, '30'], [60, '60']].map(([k, lab]) => (<Pill key={lab} label={lab} active={(M.xFps || null) === k} onPress={() => setM({ xFps: k })} />))}
            </View>
            <Text style={{ color: E.sub, marginVertical: 6 }}>Audio</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              <Pill label="Ducking" active={M.duck} onPress={() => setM({ duck: !M.duck })} />
              <Pill label={'Loudness (' + (M.lufs || -16) + ' LUFS)'} active={M.normalize} onPress={() => setM({ normalize: !M.normalize })} />
              <Pill label="Phone speaker" active={M.phone} onPress={() => setM({ phone: !M.phone })} />
            </View>
            <Primary icon="share-outline" label="Export video" onPress={doExport} />
          </View>
        )}
      </Sheet>
    </View>
  );
}

function EditorScreen(props) {
  const p = props.project;
  if (!p.videoUri || !p.info || p.videoMissing) {
    return (
      <View style={{ flex: 1, backgroundColor: E.bg, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text style={{ color: E.text, fontSize: 16, textAlign: 'center' }}>पहले "Video" टैब में वीडियो चुनिए।</Text>
        <View style={{ width: 200 }}><Primary icon="videocam" label="Choose video" onPress={props.onBack} /></View>
      </View>
    );
  }
  return <Editor key={p.videoUri + p.fileName} {...props} />;
}
return { default: EditorScreen };
})();

// ═══════════ ProjectDrawer ═══════════
const __ProjectDrawer = (() => {
const { Btn, C } = __theme;

function when(t) {
  const d = new Date(t);
  const p = (x) => String(x).padStart(2, '0');
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** बाईं तरफ़ से खुलने वाली प्रोजेक्ट सूची: खोलो, नाम बदलो, हटाओ, नया */
function ProjectDrawer({ visible, onClose, projects, currentId, onOpen, onNew, onRename, onDelete }) {
  const insets = useSafeAreaInsets();
  const [renId, setRenId] = useState(null);
  const [renText, setRenText] = useState('');

  function confirmDelete(p) {
    Alert.alert('Delete project?', '"' + p.name + '" और उसकी वीडियो की कॉपी, चित्र व मिक्स भी हट जाएँगे।', [
      { text: 'No' },
      { text: 'Delete', style: 'destructive', onPress: () => onDelete(p.id) },
    ]);
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.55)' }}>
        <View style={{ width: '82%', backgroundColor: C.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8, borderRightWidth: 1, borderColor: C.border }}>
          <Text style={{ color: C.text, fontSize: 20, fontWeight: '800', paddingHorizontal: 16, paddingBottom: 8 }}>Projects</Text>
          <View style={{ paddingHorizontal: 12 }}>
            <Btn icon="add" label="New Project" onPress={() => { onNew(); onClose(); }} />
          </View>
          <ScrollView contentContainerStyle={{ padding: 12 }}>
            {projects.map((p) => (
              <View key={p.id} style={{
                borderWidth: 1, borderColor: p.id === currentId ? C.accent : C.border, borderRadius: 12,
                backgroundColor: C.card, padding: 12, marginBottom: 10,
              }}>
                {renId === p.id ? (
                  <View>
                    <TextInput
                      value={renText} onChangeText={setRenText} autoFocus
                      style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 8, padding: 8 }}
                    />
                    <View style={{ flexDirection: 'row' }}>
                      <Btn small icon="checkmark" onPress={() => { onRename(p.id, renText); setRenId(null); }} />
                      <View style={{ width: 8 }} />
                      <Btn small kind="ghost" icon="close" onPress={() => setRenId(null)} />
                    </View>
                  </View>
                ) : (
                  <View>
                    <TouchableOpacity onPress={() => { onOpen(p.id); onClose(); }}>
                      <Text style={{ color: C.text, fontWeight: '700', fontSize: 16 }} numberOfLines={2}>{p.name}{p.id === currentId ? '  ✓' : ''}</Text>
                      <Text style={{ color: C.sub, fontSize: 12, marginTop: 2 }}>{when(p.updatedAt)}</Text>
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', marginTop: 6 }}>
                      <Btn small kind="ghost" icon="create" onPress={() => { setRenId(p.id); setRenText(p.name); }} />
                      <View style={{ width: 8 }} />
                      <Btn small kind="danger" icon="trash" onPress={() => confirmDelete(p)} />
                    </View>
                  </View>
                )}
              </View>
            ))}
          </ScrollView>
        </View>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
      </View>
    </Modal>
  );
}
return { default: ProjectDrawer };
})();

// ═══════════ projectStore ═══════════
const __projectStore = (() => {
const module = { exports: {} };
/**
 * हर प्रोजेक्ट का अपना "लिखने वाला": लंबा काम (विश्लेषण, मिक्स) चलते समय प्रोजेक्ट बदल दें,
 * तो नतीजा उसी प्रोजेक्ट में सेव होता है जिसमें काम शुरू हुआ था।
 */
function createWriters(env) {
  const chains = {}, deleted = new Set(), cache = {};
  function writer(id) {
    if (cache[id]) return cache[id];
    cache[id] = (fn) => {
      if (deleted.has(id)) return;
      if (env.currentId() === id) { env.applyCurrent(fn); return; }
      chains[id] = (chains[id] || Promise.resolve()).then(async () => {
        if (deleted.has(id)) return;
        const p = await env.load(id);
        const next = typeof fn === 'function' ? fn(p) : fn;
        if (!deleted.has(id)) await env.save(id, next);
      }).catch(() => {});
    };
    return cache[id];
  }
  return { writer, idle: (id) => chains[id] || Promise.resolve(), forget: (id) => { deleted.add(id); } };
}
module.exports = { createWriters };
return module.exports;
})();

// ═══════════ earsNative ═══════════
const __earsNative = (() => {
const { run } = __ffmpeg;
const { cacheDir, toPath, readText, remove } = __fs;
const Folder = __folder;
const { saveEars } = __library;
const { buildEarsArgs, buildCentroidArgs, parseEars } = __ears;

let busy = false;

/** एक आवाज़ को नापो। नतीजा {duration, lead, peak, …} या {failed:true}। */
async function measureItem(item) {
  let path = item.path || null, staged = null;
  const f1 = cacheDir + 'syncora_ears1.txt', f2 = cacheDir + 'syncora_ears2.txt';
  try {
    if (!path) { staged = await Folder.stageFile(item.uri, item.name); path = staged; }
    const r1 = await run(buildEarsArgs(path, toPath(f1)));
    if (!r1.ok) return { failed: true };
    let t1 = '', t2 = '';
    try { t1 = await readText(f1); } catch (e) { /* ignore */ }
    const r2 = await run(buildCentroidArgs(path, toPath(f2)));
    if (r2.ok) { try { t2 = await readText(f2); } catch (e) { /* ignore */ } }
    return parseEars(t1, t2) || { failed: true };
  } catch (e) {
    return { failed: true };
  } finally {
    await remove(f1); await remove(f2);
    if (staged) await remove('file://' + staged);
  }
}

/** जिन आवाज़ों की जानकारी नहीं है उन्हें पीछे-पीछे नापता है। सब नप जाएँ तो true लौटाता है। */
async function measureMissing(library, onOne) {
  if (busy) return false;
  busy = true;
  let did = false;
  try {
    for (const it of library) {
      if (it.ears) continue;
      const e = await measureItem(it);
      await saveEars(it.name, e);
      did = true;
      if (onOne) onOne(it, e);
    }
  } finally { busy = false; }
  return did;
}
return { measureItem, measureMissing };
})();

// ═══════════ App ═══════════
const AnalyzeScreen = __AnalyzeScreen.default;
const LibraryScreen = __LibraryScreen.default;
const MixScreen = __MixScreen.default;
const EditorScreen = __EditorScreen.default;
const ProjectDrawer = __ProjectDrawer.default;
const { loadLibrary, initStage } = __library;
const { createWriters } = __projectStore;
const { measureMissing } = __earsNative;
const { stopPreview } = __preview;
const { exists } = __fs;
const { loadIndex, createProject, setCurrent, renameProject, deleteProject, touchProject, loadProject, saveProject, isDefaultName } = __projects;
const { C } = __theme;

const TABS = [
  { key: 'analyze', label: 'Video', icon: 'videocam' },
  { key: 'library', label: 'Library', icon: 'library' },
  { key: 'mix', label: 'Mix', icon: 'film' },
  { key: 'tools', label: 'Tools', icon: 'construct' },
];

// All three screens stay alive, so switching tabs does not wipe what you typed or pasted.
// The hidden ones are only made invisible (not removed), so picture capture keeps working.
function Pane({ active, children }) {
  return (
    <View
      pointerEvents={active ? 'auto' : 'none'}
      style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: active ? 1 : 0, zIndex: active ? 1 : 0 }}
    >
      {children}
    </View>
  );
}

function Main() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState('analyze');
  const [idx, setIdx] = useState(null);          // {currentId, projects:[...]}
  const [cur, setCur] = useState(null);          // {id, project}
  const [library, setLibrary] = useState([]);
  const [drawer, setDrawer] = useState(false);
  const curRef = useRef(null);
  const idxRef = useRef(null);
  const dirty = useRef(false);
  curRef.current = cur;
  idxRef.current = idx;

  const writers = useRef(null);
  if (!writers.current) {
    writers.current = createWriters({
      currentId: () => (curRef.current ? curRef.current.id : null),
      applyCurrent: (fn) => {
        dirty.current = true;
        setCur((c) => (c ? Object.assign({}, c, { project: typeof fn === 'function' ? fn(c.project) : fn }) : c));
      },
      load: loadProject,
      save: saveProject,
    });
  }

  const openProject = useCallback(async (id) => {
    await writers.current.idle(id); // पीछे चल रहे काम का नतीजा पहले सेव हो जाए
    const p = await loadProject(id);
    if (dirty.current && curRef.current) await saveProject(curRef.current.id, curRef.current.project);
    p.videoMissing = !!(p.videoUri && !(await exists(p.videoUri)));
    dirty.current = false;
    curRef.current = { id, project: p };
    setCur({ id, project: p });
  }, []);

  // पहली बार: आख़िरी खुला प्रोजेक्ट वापस आता है
  useEffect(() => {
    initStage().catch(() => {});
    (async () => {
      try {
        const i = await loadIndex();
        setIdx(i);
        await openProject(i.currentId);
      } catch (e) { Alert.alert('Projects did not open', e.message || String(e)); }
      try { setLibrary(await loadLibrary()); } catch (e) { /* ignore */ }
    })();
  }, [openProject]);

  // नई आवाज़ें आते ही पीछे-पीछे नापी जाती हैं (कब शुरू, सबसे तेज़ पल, चमक)
  useEffect(() => {
    if (!library.some((i) => !i.ears)) return;
    measureMissing(library).then(async (did) => { if (did) { try { setLibrary(await loadLibrary()); } catch (e) { /* ignore */ } } }).catch(() => {});
  }, [library]);

  const flush = useCallback(async () => {
    const c = curRef.current;
    if (!c || !dirty.current) return;
    dirty.current = false;
    try {
      await saveProject(c.id, c.project);
      if (idxRef.current) setIdx(await touchProject(idxRef.current, c.id));
    } catch (e) { dirty.current = true; }
  }, []);

  // हर बदलाव आधे सेकंड बाद अपने आप सेव; ऐप पीछे जाते ही तुरंत सेव
  // setProject हमेशा उसी प्रोजेक्ट में लिखता है जिसके लिए स्क्रीन बनी थी
  const curId = cur ? cur.id : null;
  const setProject = useMemo(() => (curId ? writers.current.writer(curId) : () => {}), [curId]);
  useEffect(() => {
    if (!cur || !dirty.current) return undefined;
    const t = setTimeout(flush, 500);
    return () => clearTimeout(t);
  }, [cur, flush]);
  // Android 13+: पृष्ठभूमि के काम का नोटिफ़िकेशन दिखाने की अनुमति (न दें तब भी काम चलता है, बस नोटिफ़िकेशन नहीं दिखता)
  useEffect(() => {
    if (Platform.OS !== 'android' || Platform.Version < 33) return;
    PermissionsAndroid.check('android.permission.POST_NOTIFICATIONS')
      .then((ok) => (ok ? null : PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS')))
      .catch(() => {});
  }, []);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s !== 'active') flush(); });
    return () => sub.remove();
  }, [flush]);

  async function switchTo(id) {
    if (cur && id === cur.id) return;
    await flush();

    stopPreview();
    const next = await setCurrent(idx, id);
    setIdx(next);
    await openProject(id);
  }
  async function newProject() {
    await flush();
    stopPreview();
    const next = await createProject(idx);
    setIdx(next);
    await openProject(next.currentId);
    setTab('analyze');
  }
  async function rename(id, name) { setIdx(await renameProject(idx, id, name)); }
  async function remove(id) {
    const wasCurrent = cur && cur.id === id;
    if (wasCurrent) { dirty.current = false; stopPreview(); }
    writers.current.forget(id);
    const next = await deleteProject(idx, id);
    setIdx(next);
    if (wasCurrent) await openProject(next.currentId);
  }
  // वीडियो चुनने पर, अगर नाम अभी "प्रोजेक्ट 1" जैसा है तो वीडियो के नाम पर रख दो
  const onNameHint = useMemo(() => async (name) => {
    const i = idxRef.current;
    if (!i || !curId) return;
    const pr = i.projects.find((p) => p.id === curId);
    if (pr && isDefaultName(pr.name)) {
      const nm = String(name || '').replace(/\.[A-Za-z0-9]{2,4}$/, '').trim();
      if (nm) setIdx(await renameProject(i, curId, nm));
    }
  }, [curId]);

  const full = tab === 'mix';
  const curName = idx && cur ? ((idx.projects.find((p) => p.id === cur.id) || {}).name || 'Project') : '';
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
      <View style={{ display: full ? 'none' : 'flex', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 6 }}>
        <TouchableOpacity onPress={() => setDrawer(true)} style={{ width: 48, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="menu" size={26} color={C.text} />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setDrawer(true)} style={{ flex: 1, alignItems: 'center' }}>
          <Text style={{ color: C.text, fontSize: 17, fontWeight: '800' }} numberOfLines={1}>{curName || 'Syncora'}</Text>
          <Text style={{ color: C.sub, fontSize: 11 }}>Syncora</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={newProject} disabled={!idx} style={{ width: 48, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="add" size={30} color={C.accent} />
        </TouchableOpacity>
      </View>

      <View style={{ flex: 1 }}>
        {cur ? (
          <View key={cur.id} style={{ flex: 1 }}>
            <Pane active={tab === 'analyze'}>
              <AnalyzeScreen project={cur.project} setProject={setProject} library={library} projectId={cur.id} onNameHint={onNameHint} />
            </Pane>
            <Pane active={tab === 'library'}>
              <LibraryScreen library={library} setLibrary={setLibrary} />
            </Pane>
            <Pane active={tab === 'mix'}>
              <EditorScreen
                project={cur.project} setProject={setProject} projectId={cur.id} library={library} setLibrary={setLibrary} active={tab === 'mix'}
                title={curName} bottomInset={insets.bottom}
                onBack={() => { stopPreview(); setTab('analyze'); }} onTools={() => { stopPreview(); setTab('tools'); }}
              />
            </Pane>
            <Pane active={tab === 'tools'}>
              <MixScreen project={cur.project} setProject={setProject} projectId={cur.id} library={library} setLibrary={setLibrary} active={tab === 'tools'} />
            </Pane>
          </View>
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={C.accent} />
            <Text style={{ color: C.sub, marginTop: 8 }}>प्रोजेक्ट खोल रहा हूँ…</Text>
          </View>
        )}
      </View>

      {/* नीचे का हिस्सा फ़ोन के नेविगेशन बटनों से ऊपर रखने के लिए insets.bottom जोड़ा है */}
      <View style={{ display: full ? 'none' : 'flex', flexDirection: 'row', borderTopWidth: 1, borderColor: C.border, backgroundColor: C.card, paddingBottom: insets.bottom }}>
        {TABS.map((t) => (
          <TouchableOpacity key={t.key} onPress={() => { stopPreview(); setTab(t.key); }} style={{ flex: 1, alignItems: 'center', paddingVertical: 8 }}>
            <Ionicons name={t.icon} size={20} color={tab === t.key ? C.accent : C.sub} />
            <Text style={{ color: tab === t.key ? C.accent : C.sub, fontWeight: '700' }}>{t.label}</Text>
            <View style={{ height: 3, width: 24, marginTop: 4, borderRadius: 2, backgroundColor: tab === t.key ? C.accent : 'transparent' }} />
          </TouchableOpacity>
        ))}
      </View>

      <ProjectDrawer
        visible={drawer} onClose={() => setDrawer(false)}
        projects={idx ? idx.projects : []} currentId={cur ? cur.id : null}
        onOpen={switchTo} onNew={newProject} onRename={rename} onDelete={remove}
      />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}
