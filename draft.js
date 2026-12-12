'use strict';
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
