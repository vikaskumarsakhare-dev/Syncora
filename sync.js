'use strict';
/**
 * Sync check pack: for every sound-effect cue, three video frames (1 s before, at, 1 s after the cue time) and the
 * waveform of the effects around it, so the AI can see whether the loud moment of the sound meets the picture.
 */
const { formatTime, formatTimeP } = require('./cues');

const WIN_BEFORE = 1.5, WIN_AFTER = 1.5;

/** Which cues are worth checking: all sfx, plus music/ambience starts after 0. Max `max`, sorted by time. */
function pickSyncRows(cues, rawLines, duration, max) {
  const rows = [];
  cues.forEach((c) => {
    if (c.type !== 'sfx' && !(c.start > 0.5)) return;
    const t = Math.min(duration - 0.1, Math.max(0, c.start));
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
