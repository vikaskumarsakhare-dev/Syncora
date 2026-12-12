'use strict';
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
    let v = '[0:a]' + AFMT + ',volume=' + n(o.voiceDb || 0) + 'dB,apad=whole_dur=' + n(D) + ',atrim=0:' + n(D);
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
