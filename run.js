'use strict';
/**
 * Run with:  node tests/run.js
 * Needs ffmpeg + ffprobe on the computer. Tests the pure logic (cue sheet, mix command, analysis)
 * against real ffmpeg. It does NOT test the phone screens.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const assert = require('assert');

const { parseCueSheet, resolveCues, parseTime } = require('../src/core/cues');
const { buildMixArgs } = require('../src/core/mixer');
const A = require('../src/core/analysis');
const { buildFullMessage } = require('../src/core/prompt');
const { mapItem, creditsText, searchAudio } = require('../src/core/openverse');
const AF = require('../src/core/autofetch');
const EARS = require('../src/core/ears');
const REND = require('../src/core/render');
const SYNC = require('../src/core/sync');
const SYN = require('../src/core/synth');
const { shiftCueLine } = require('../src/core/cues');

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'syncora-'));
const P = (f) => path.join(tmp, f);
function ff(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'info'].concat(args), { encoding: 'utf8', maxBuffer: 1 << 26 });
  return { code: r.status, log: (r.stderr || '') + (r.stdout || '') };
}
function probe(file, entries) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', entries, '-of', 'default=nw=1', file], { encoding: 'utf8' });
  return r.stdout;
}
const STEEP = { low: 'lowpass=f=200,lowpass=f=200,lowpass=f=200', mid: 'highpass=f=600,highpass=f=600,lowpass=f=1200,lowpass=f=1200', high: 'highpass=f=1500,highpass=f=1500,highpass=f=1500' };
function bandMean(file, from, len, band) {
  const r = ff(['-ss', String(from), '-t', String(len), '-i', file, '-vn', '-af',
    STEEP[band] + ',volumedetect', '-f', 'null', '-']);
  const m = r.log.match(/mean_volume:\s*(-?[\d.]+|-inf)/);
  return m ? (m[1] === '-inf' ? -120 : parseFloat(m[1])) : NaN;
}

(async () => {
  console.log('cue sheet');
  await test('parses all columns, times and defaults', () => {
    const r = parseCueSheet([
      'start | end | type | file | volume | fade | speed | offset',
      '---|---|---|---|---|---|---|---',
      '0 | 25 | music | calm.mp3 | -22 | 2/3',
      '0:12.4 | | sfx | whoosh_1.wav;whoosh_2.wav | -10 | | 1.8x | -4f',
      '1:05 | end | ambience | wind.wav',
      'NEED: empty village | search: dusk, village, quiet',
      '# UNCERTAIN scene 7',
    ].join('\n'));
    assert.deepStrictEqual(r.errors, []);
    assert.strictEqual(r.cues.length, 3);
    assert.strictEqual(r.cues[0].fadeIn, 2); assert.strictEqual(r.cues[0].fadeOut, 3);
    assert.strictEqual(r.cues[1].start, 12.4); assert.strictEqual(r.cues[1].end, null);
    assert.deepStrictEqual(r.cues[1].files, ['whoosh_1.wav', 'whoosh_2.wav']);
    assert.strictEqual(r.cues[1].speed, 1.8);
    assert.ok(Math.abs(r.cues[1].offsetSec + 4 / 30) < 1e-9);
    assert.strictEqual(r.cues[2].start, 65); assert.strictEqual(r.cues[2].end, 'END');
    assert.strictEqual(r.cues[2].volumeDb, -24);
    assert.strictEqual(r.needs.length, 1); assert.deepStrictEqual(r.needs[0].search, ['dusk', 'village', 'quiet']);
    assert.strictEqual(r.notes.length, 1);
  });
  await test('accepts markdown table rows and code fences', () => {
    const r = parseCueSheet('```\n| 0 | 10 | BGM | a.mp3 | -20dB | 1/1 |\n```');
    assert.deepStrictEqual(r.errors, []); assert.strictEqual(r.cues[0].type, 'music'); assert.strictEqual(r.cues[0].volumeDb, -20);
  });
  await test('reports clear errors with line numbers', () => {
    const r = parseCueSheet('abc | 5 | sfx | a.wav\n5 | 3 | sfx | a.wav\n1 | 2 | laser | a.wav\n1 | 2 | sfx\n1 | 2 | sfx | a.wav | loud');
    assert.strictEqual(r.errors.length, 5); assert.deepStrictEqual(r.errors.map((e) => e.line), [1, 2, 3, 4, 5]);
  });
  await test('resolveCues rotates alternatives and lists missing files', () => {
    const lib = [{ name: 'click_01.wav', path: '/l/click_01.wav' }, { name: 'click_02.wav', path: '/l/click_02.wav' }];
    const r = parseCueSheet('1 | | sfx | click_01.wav;click_02.wav\n2 | | sfx | click_01.wav;click_02.wav\n3 | | sfx | click_01.wav;click_02.wav\n4 | | sfx | boom.wav');
    const x = resolveCues(r.cues, { duration: 10, library: lib });
    assert.deepStrictEqual(x.resolved.map((c) => c.fileName), ['click_01.wav', 'click_02.wav', 'click_01.wav']);
    assert.strictEqual(x.missing.length, 1); assert.strictEqual(x.missing[0].name, 'boom.wav');
  });
  await test('file names match without extension / case', () => {
    const lib = [{ name: 'Whoosh_Fast.WAV', path: '/l/w.wav' }];
    const x = resolveCues(parseCueSheet('1 | | sfx | whoosh_fast').cues, { duration: 10, library: lib });
    assert.strictEqual(x.resolved.length, 1);
  });
  await test('parseTime', () => {
    assert.strictEqual(parseTime('1:02:03'), 3723); assert.strictEqual(parseTime('0:12'), 12);
    assert.strictEqual(parseTime('12s'), 12); assert.strictEqual(parseTime('xx'), null);
  });

  console.log('analysis (real ffmpeg)');
  const vid = P('test_video.mp4');
  await test('create synthetic test video (static / moving / static, voice 0-3s and 9-12s)', () => {
    const r = ff(['-y',
      '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:d=6:r=30',
      '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=6:r=30',
      '-f', 'lavfi', '-i', 'color=c=red:s=640x360:d=6:r=30',
      '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*440*t)*(between(t\\,0\\,3)+between(t\\,9\\,12)):s=44100:d=18',
      '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0[v]', '-map', '[v]', '-map', '3:a',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', vid]);
    assert.strictEqual(r.code, 0, r.log.slice(-400));
  });
  await test('scene scan finds the 2 cuts and motion labels differ', () => {
    const scoreFile = P('scores.txt');
    const r = ff(A.buildSceneScanArgs(vid, scoreFile));
    assert.strictEqual(r.code, 0, r.log.slice(-400));
    const scores = A.parseSceneScores(fs.readFileSync(scoreFile, 'utf8'));
    assert.ok(scores.length > 60, 'scores: ' + scores.length);
    const cuts = A.detectCuts(scores);
    assert.strictEqual(cuts.length, 2, 'cuts: ' + JSON.stringify(cuts));
    assert.ok(Math.abs(cuts[0] - 6) < 0.5 && Math.abs(cuts[1] - 12) < 0.5);
    const scenes = A.buildScenes(cuts, 18, scores);
    assert.strictEqual(scenes[0].motionLabel, 'static');
    assert.notStrictEqual(scenes[1].motionLabel, 'static');
    assert.strictEqual(scenes[2].motionLabel, 'static');
    console.log('       motion values:', scenes.map((s) => s.motion.toFixed(4)).join(' '), scenes.map((s) => s.motionLabel).join('/'));
  });
  await test('silence detection: sound at 0-3 and 9-12, silent 3-9 and 12-18', () => {
    const r = ff(A.buildSilenceArgs(vid));
    const sil = A.parseSilence(r.log, 18);
    assert.strictEqual(sil.length, 2, JSON.stringify(sil));
    assert.ok(Math.abs(sil[0].start - 3) < 0.3 && Math.abs(sil[0].end - 9) < 0.3, JSON.stringify(sil));
    const act = A.activeSegments(sil, 18);
    assert.ok(A.coverage(act, 0, 6) > 0.4 && A.coverage(act, 0, 6) < 0.6);
  });
  await test('frame picking stays under the cap and is sorted', () => {
    const cuts = Array.from({ length: 40 }, (_, i) => 5 + i * 7);
    const t = A.pickFrameTimes(300, cuts, { maxFrames: 100 });
    assert.ok(t.length <= 100 && t.length >= 40, 'count ' + t.length);
    assert.deepStrictEqual(t, t.slice().sort((a, b) => a - b));
  });
  await test('report + AI message contain the key sections', () => {
    const rep = A.buildReport({ fileName: 'v.mp4', duration: 18, width: 640, height: 360, fps: 30, hasAudio: true, universeLabel: 'Cinematic',
      cuts: [6, 12], scenes: [{ index: 1, start: 0, end: 6, motion: 0, motionLabel: 'static', audioCoverage: 0.5 }], silences: [{ start: 3, end: 9 }],
      sheets: [[0.3, 4.3]], transcript: 'नमस्ते', notes: { 1: 'train stopped' }, library: [{ name: 'a.wav', type: 'sfx' }] });
    ['SCENES', 'SILENT GAPS', 'CONTACT SHEET', 'TRANSCRIPT', 'SOUND LIBRARY', 'creator note: train stopped'].forEach((k) => assert.ok(rep.includes(k), k));
    const msg = buildFullMessage('cinematic', 'paper cut', rep);
    assert.ok(msg.includes('OUTPUT FORMAT') && msg.includes('===== REPORT =====') && msg.includes('paper cut'));
  });

  console.log('mixing (real ffmpeg)');
  const music = P('music.wav'), sfx = P('beep.wav'), vid2 = P('voice_video.mp4');
  await test('create assets: 20s video with voice at 2-6s and 10-14s, 8s music, short beep', () => {
    let r = ff(['-y', '-f', 'lavfi', '-i', 'sine=f=110:d=8', music]); assert.strictEqual(r.code, 0);
    r = ff(['-y', '-f', 'lavfi', '-i', 'sine=f=2000:d=0.4', sfx]); assert.strictEqual(r.code, 0);
    r = ff(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=20:r=30',
      '-f', 'lavfi', '-i', 'aevalsrc=0.35*sin(2*PI*880*t)*(between(t\\,2\\,6)+between(t\\,10\\,14)):s=44100:d=20',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', vid2]);
    assert.strictEqual(r.code, 0, r.log.slice(-300));
  });
  const lib = [{ name: 'music.wav', path: music }, { name: 'beep.wav', path: sfx }];
  const sheet = '0 | end | music | music.wav | -6 | 0\n15 | | sfx | beep.wav | -6 | 0\n';
  const parsed = parseCueSheet(sheet);
  const res = resolveCues(parsed.cues, { duration: 20, library: lib });

  await test('mix keeps duration, copies video, and ducks music under the voice', () => {
    const out = P('mixed_nonorm.mp4');
    const { args } = buildMixArgs({ input: vid2, output: out, duration: 20, hasAudio: true, cues: res.resolved, normalize: false });
    const r = ff(args);
    assert.strictEqual(r.code, 0, r.log.slice(-600));
    const dur = parseFloat(probe(out, 'format=duration').split('=')[1]);
    assert.ok(Math.abs(dur - 20) < 0.3, 'duration ' + dur);
    assert.ok(/codec_name=h264/.test(probe(out, 'stream=codec_name')));
    const quiet = bandMean(out, 7, 2, 'low');    // no voice here -> full music
    const ducked = bandMean(out, 3, 2, 'low');   // voice talking -> music pushed down
    console.log('       music level without voice ' + quiet + ' dB, under voice ' + ducked + ' dB, drop ' + (quiet - ducked).toFixed(1) + ' dB');
    assert.ok(quiet - ducked > 8, 'ducking too small');
    const voice = bandMean(out, 3, 2, 'mid');
    assert.ok(voice > -30, 'voice missing ' + voice);
    const beep = bandMean(out, 15.05, 0.3, 'high'), noBeep = bandMean(out, 17, 2, 'high');
    assert.ok(beep > noBeep + 25, 'sfx beep=' + beep + ' none=' + noBeep);
  });
  await test('full pipeline with loudness normalisation also works', () => {
    const out = P('mixed_norm.mp4');
    const { args } = buildMixArgs({ input: vid2, output: out, duration: 20, hasAudio: true, cues: res.resolved, phoneMode: true });
    const r = ff(args);
    assert.strictEqual(r.code, 0, r.log.slice(-600));
    const dur = parseFloat(probe(out, 'format=duration').split('=')[1]);
    assert.ok(Math.abs(dur - 20) < 0.3);
  });
  await test('video without own audio, speed change and offset work', () => {
    const silentVid = P('silent_video.mp4');
    let r = ff(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=10:r=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silentVid]);
    assert.strictEqual(r.code, 0);
    const p2 = parseCueSheet('0 | 10 | music | music.wav | -12 | 1/2\n4 | 6 | sfx | beep.wav | -6 | 0 | 1.8 | 100ms\n');
    const rs = resolveCues(p2.cues, { duration: 10, library: lib });
    const out = P('mixed_silent.mp4');
    const { args } = buildMixArgs({ input: silentVid, output: out, duration: 10, hasAudio: false, cues: rs.resolved });
    r = ff(args);
    assert.strictEqual(r.code, 0, r.log.slice(-600));
    assert.ok(/codec_name=aac/.test(probe(out, 'stream=codec_name')));
    // music fades out in the last 2 seconds
    const early = bandMean(out, 1.5, 1, 'low'), late = bandMean(out, 9.5, 0.5, 'low');
    assert.ok(early - late > 3, 'fade-out missing: ' + early + ' vs ' + late);
  });
  await test('mix without cues is refused with a clear message', () => {
    assert.throws(() => buildMixArgs({ input: 'a', output: 'b', duration: 5, hasAudio: true, cues: [] }), /cue/);
  });

  console.log('smart mixing: silence trim, from, loop');
  const SR = 44100;
  let SILENT_TONE = P('silent_tone.wav'), SHORT = P('short_tone.wav'), VID = P('smart_vid.mp4');
  await test('create assets: 3s silence + 1s tone file, 2s tone file, 12s video without audio', () => {
    assert.strictEqual(ff(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-f', 'lavfi', '-i', 'sine=f=1000:d=1:r=44100', '-filter_complex', '[0:a]atrim=0:3[s];[s][1:a]concat=n=2:v=0:a=1[o]', '-map', '[o]', SILENT_TONE]).code, 0);
    assert.strictEqual(ff(['-f', 'lavfi', '-i', 'sine=f=800:d=2:r=44100', SHORT]).code, 0);
    assert.strictEqual(ff(['-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=12', '-pix_fmt', 'yuv420p', VID]).code, 0);
  });
  function mixOne(cue, extra) {
    const out = P('smart_' + Math.random().toString(36).slice(2) + '.mp4');
    const { args } = buildMixArgs(Object.assign({ input: VID, output: out, duration: 12, hasAudio: false, cues: [cue], normalize: false }, extra || {}));
    const r = ff(args);
    assert.strictEqual(r.code, 0, r.log.slice(-600));
    return out;
  }
  const base = { type: 'sfx', start: 2, end: null, fadeIn: 0, fadeOut: 0, volumeDb: 0, speed: 1, from: 0, fileName: 'x', filePath: SILENT_TONE };
  await test('leading silence of the file is removed: tone is heard right at the cue time', () => {
    const out = mixOne(base);
    const at = bandMean(out, 2.05, 0.8, 'mid') ;
    assert.ok(at > -35, 'tone should be at 2.0-3.0s, got ' + at);
    const late = bandMean(out, 5.2, 0.6, 'mid');
    assert.ok(late < -60, 'nothing should be heard at 5.2s, got ' + late);
  });
  await test('without trimming the 3 s silence is kept (proves the trim does the work)', () => {
    const out = mixOne(base, { trimSilence: false });
    const early = bandMean(out, 2.05, 0.8, 'mid');
    assert.ok(early < -60, 'silence expected at 2.05s, got ' + early);
    const late = bandMean(out, 5.2, 0.6, 'mid');
    assert.ok(late > -35, 'tone expected at 5s, got ' + late);
  });
  await test('"from" column starts the file at the given second', () => {
    const out = mixOne(Object.assign({}, base, { from: 3.0 }), { trimSilence: false });
    assert.ok(bandMean(out, 2.05, 0.8, 'mid') > -35);
  });
  await test('short ambience is repeated to fill a long span (2 s file over 8 s)', () => {
    const out = mixOne({ type: 'ambience', start: 1, end: 9, fadeIn: 0, fadeOut: 0, volumeDb: 0, speed: 1, from: 0, fileName: 'a', filePath: SHORT });
    assert.ok(bandMean(out, 7.0, 1.0, 'mid') > -35, 'loop should still play at 7-8s');
    assert.ok(bandMean(out, 10.0, 1.0, 'mid') < -60, 'and stop at the end');
    assert.ok(Math.abs(parseFloat(probe(out, 'format=duration').split('=')[1]) - 12) < 0.3);
  });
  await test('cue sheet "from" column parses and reaches the resolved cue', () => {
    const r = parseCueSheet('2 | 6 | sfx | a.wav | -8 | | | | 1.5');
    assert.deepStrictEqual(r.errors, []);
    assert.strictEqual(r.cues[0].from, 1.5);
    const res = resolveCues(r.cues, { duration: 20, library: [{ name: 'a.wav', path: '/x/a.wav' }] });
    assert.strictEqual(res.resolved[0].from, 1.5);
    const fres = resolveCues(parseCueSheet('1 | 3 | sfx | a.wav').cues, { duration: 20, library: [{ name: 'a.wav', uri: 'content://x/a', path: null }] });
    assert.strictEqual(fres.resolved[0].filePath, null); assert.strictEqual(fres.resolved[0].uri, 'content://x/a');
    assert.throws(() => buildMixArgs({ input: 'a', output: 'b', duration: 5, hasAudio: false, cues: fres.resolved }), /रास्ता/);
    const miss = resolveCues(parseCueSheet('4 | 14 | music | no.mp3').cues, { duration: 20, library: [] });
    assert.strictEqual(miss.missing[0].spanSec, 10);
  });

  console.log('ears: measuring sounds');
  const BURST = P('burst.wav'), SWELL = P('swell.wav');
  function measure(file) {
    const a = P('e_' + Math.random().toString(36).slice(2) + '.txt'), b = P('c_' + Math.random().toString(36).slice(2) + '.txt');
    assert.strictEqual(ff(EARS.buildEarsArgs(file, a)).code, 0);
    ff(EARS.buildCentroidArgs(file, b));
    return EARS.parseEars(fs.readFileSync(a, 'utf8'), fs.existsSync(b) ? fs.readFileSync(b, 'utf8') : '');
  }
  await test('ears: silence + 1 s tone + silence -> start 0.5 s, ends 1.5 s, brightness near 800 Hz', () => {
    assert.strictEqual(ff(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-f', 'lavfi', '-i', 'sine=f=800:d=1:r=44100', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-filter_complex', '[0:a]atrim=0:0.5[a];[2:a]atrim=0:0.5[c];[a][1:a][c]concat=n=3:v=0:a=1[o]', '-map', '[o]', BURST]).code, 0);
    const e = measure(BURST);
    assert.ok(Math.abs(e.duration - 2.0) < 0.06, 'duration ' + e.duration);
    assert.ok(Math.abs(e.lead - 0.5) < 0.05, 'lead ' + e.lead);
    assert.ok(Math.abs(e.audibleEnd - 1.5) < 0.06, 'end ' + e.audibleEnd);
    assert.ok(e.centroid && e.centroid > 600 && e.centroid < 1100, 'centroid ' + e.centroid);
    assert.ok(/starts at 0\.[45]\d?s/.test(EARS.describeEars(e, 'sfx')), EARS.describeEars(e, 'sfx'));
  });
  await test('ears: a sound that swells to a late peak is measured as a swell with the peak late', () => {
    assert.strictEqual(ff(['-f', 'lavfi', '-i', 'sine=f=500:d=2:r=44100', '-af', 'afade=t=in:st=0:d=1.8,afade=t=out:st=1.9:d=0.1', SWELL]).code, 0);
    const e = measure(SWELL);
    assert.ok(e.peakAfterLead > 1.2 && e.peakAfterLead < 2.0, 'peak ' + e.peakAfterLead);
    assert.ok(EARS.describeEars(e, 'sfx').includes('swell'));
  });
  await test('library report lines carry the ears note', () => {
    const r = A.buildReport({ fileName: 'v.mp4', duration: 10, cuts: [], scenes: [], silences: [], hasAudio: false, notes: {}, transcript: '',
      library: [{ name: 'boom.wav', type: 'sfx', ears: { duration: 2, lead: 0.1, audibleEnd: 1.5, peak: 0.3, peakAfterLead: 0.2, peakDb: -3, avgDb: -20, centroid: 300 } }] });
    assert.ok(r.includes('boom.wav [sfx] 2s long') && r.includes('bass-heavy'), r);
  });

  console.log('peak anchor and cue nudging');
  await test('anchor=peak moves the start earlier by the time from the sound start to its loudest moment', () => {
    const ears = { duration: 2, lead: 0.5, audibleEnd: 1.5, peak: 1.2, peakAfterLead: 0.7, peakDb: -3, avgDb: -20, centroid: 800 };
    const lib = [{ name: 'hit.wav', path: '/x/hit.wav', ears }];
    const r = resolveCues(parseCueSheet('5 | | sfx | hit.wav | -8 | | | | | peak\n5 | | sfx | hit.wav').cues, { duration: 20, library: lib });
    assert.ok(Math.abs(r.resolved[0].start - 4.3) < 1e-9, 'start ' + r.resolved[0].start);
    assert.strictEqual(r.resolved[1].start, 5);
    const early = resolveCues(parseCueSheet('0.3 | | sfx | hit.wav | | | | | | peak').cues, { duration: 20, library: lib });
    assert.strictEqual(early.resolved[0].start, 0);
    assert.ok(Math.abs(early.resolved[0].from - (0.5 + 0.7 - 0.3)) < 1e-9, 'from ' + early.resolved[0].from);
    const noears = resolveCues(parseCueSheet('5 | | sfx | hit.wav | | | | | | peak').cues, { duration: 20, library: [{ name: 'hit.wav', path: '/x' }] });
    assert.strictEqual(noears.resolved[0].start, 5); assert.ok(noears.warnings.length === 1);
    assert.ok(parseCueSheet('1 | | sfx | a.wav | | | | | | middle').errors.length === 1);
  });
  await test('anchor=peak really lands the loudest moment on the cue time (real audio)', () => {
    // sound: 0.5 s silence, then a tone that swells for 1 s (peak ~1.5 s into the file)
    const f = P('anch.wav');
    assert.strictEqual(ff(['-f', 'lavfi', '-i', 'sine=f=900:d=1.0:r=44100', '-af', 'afade=t=in:st=0:d=0.95,afade=t=out:st=0.97:d=0.03,adelay=500:all=1,apad=pad_dur=0.3', f]).code, 0);
    const e = measure(f);
    const lib = [{ name: 'anch.wav', path: f, ears: e }];
    const res = resolveCues(parseCueSheet('6 | | sfx | anch.wav | 0 | | | | | peak').cues, { duration: 12, library: lib });
    const out = mixOneCues(res.resolved);
    // the swell peak should be heard right before 6.0 s: loud at 5.85-6.0, quieter at 5.0-5.2
    const atPeak = bandMean(out, 5.85, 0.15, 'mid'), early = bandMean(out, 5.0, 0.2, 'mid');
    assert.ok(atPeak > early + 6, 'peak ' + atPeak + ' early ' + early);
  });
  function mixOneCues(cues) {
    const out = P('m_' + Math.random().toString(36).slice(2) + '.mp4');
    const { args } = buildMixArgs({ input: VID, output: out, duration: 12, hasAudio: false, cues, normalize: false });
    const r = ff(args); assert.strictEqual(r.code, 0, r.log.slice(-500));
    return out;
  }
  await test('shiftCueLine moves start and end, keeps other columns, ignores bad lines', () => {
    const t = '# note\n0 | 25 | music | a.mp3 | -22 | 2/3\n12.4 | | sfx | w.wav | -10\n| 5 | 9 | sfx | x.wav |\n7 | end | ambience | w.wav';
    let r = shiftCueLine(t, 2, 0.1);
    assert.ok(r.split('\n')[1].startsWith('0.1 | 25.1 |') && r.split('\n')[1].endsWith('| music | a.mp3 | -22 | 2/3'), r);
    r = shiftCueLine(t, 3, -0.5); assert.ok(r.split('\n')[2].startsWith('11.9 |'), r);
    r = shiftCueLine(t, 4, 1); assert.ok(r.split('\n')[3].startsWith('| 6 | 10 |'), r);
    r = shiftCueLine(t, 5, 2); assert.ok(r.split('\n')[4].startsWith('9 | end |'), r);
    assert.strictEqual(shiftCueLine(t, 1, 1), t);
    assert.strictEqual(shiftCueLine(t, 2, -100).split('\n')[1].startsWith('0 |'), true);
  });

  console.log('render: size and frame rate');
  await test('target sizes: landscape 720/1080/4K, portrait uses the short side, always even', () => {
    assert.deepStrictEqual(REND.targetSize(1280, 720, 1080), { w: 1920, h: 1080 });
    assert.deepStrictEqual(REND.targetSize(1280, 720, 2160), { w: 3840, h: 2160 });
    assert.deepStrictEqual(REND.targetSize(720, 1280, 1080), { w: 1080, h: 1920 });
    assert.deepStrictEqual(REND.targetSize(1000, 562, 720), { w: 1282, h: 720 });
  });
  const RV = P('rend_src.mp4');
  await test('render 720p/1080p/4K at 24 and 30 fps gives the right size, fps, MP4 and keeps the audio', () => {
    assert.strictEqual(ff(['-f', 'lavfi', '-i', 'testsrc=s=320x180:r=25:d=2', '-f', 'lavfi', '-i', 'sine=f=440:d=2', '-c:v', 'mpeg4', '-c:a', 'aac', '-pix_fmt', 'yuv420p', RV]).code, 0);
    for (const [short, fps, w, h] of [[720, 24, 1280, 720], [1080, 30, 1920, 1080], [2160, 30, 3840, 2160]]) {
      const out = P('r_' + short + '_' + fps + '.mp4');
      const { args } = REND.buildRenderArgs({ input: RV, output: out, srcW: 320, srcH: 180, srcFps: 25, short, fps, encoder: 'mpeg4', hasAudio: true });
      const r = ff(args); assert.strictEqual(r.code, 0, r.log.slice(-400));
      const v = probe(out, 'stream=codec_type,width,height,r_frame_rate');
      assert.ok(v.includes('width=' + w) && v.includes('height=' + h), v);
      assert.ok(v.includes('r_frame_rate=' + fps + '/1'), v);
      assert.ok(v.includes('codec_type=audio'), 'audio kept');
    }
    const { args } = REND.buildRenderArgs({ input: 'a', output: 'b', srcW: 320, srcH: 180, srcFps: 25, short: 1080, fps: null, encoder: 'h264_mediacodec' });
    assert.ok(args.join(' ').includes('h264_mediacodec') && !args.join(' ').includes('fps='));
  });

  console.log('sync check pack');
  await test('sync rows, frame times, wave picture and message', () => {
    const text = '0 | end | music | m.mp3\n8.5 | | sfx | a.wav | -8\n25 | | sfx | e.wav | -12 | | | | | peak\n40 | end | ambience | w.wav';
    const parsed = parseCueSheet(text);
    const rows = SYNC.pickSyncRows(parsed.cues, text.split('\n'), 60, 40);
    assert.deepStrictEqual(rows.map((r) => r.line), [2, 3, 4]);
    assert.deepStrictEqual(SYNC.frameTimes(0.4, 60), [0.1, 0.4, 1.4]);
    assert.deepStrictEqual(SYNC.frameTimes(59.9, 60), [58.9, 59.8, 59.8]);
    const png = P('wave.png');
    const r = ff(['-f', 'lavfi', '-i', 'sine=f=500:d=6'].concat([P('w6.wav')]));
    assert.strictEqual(r.code, 0);
    const w = ff(SYNC.buildWavePicArgs(P('w6.wav'), 3, png, 960, 110));
    assert.strictEqual(w.code, 0, w.log.slice(-300));
    assert.ok(probe(png, 'stream=width,height').includes('width=960'));
    const msg = SYNC.buildSyncMessage(rows, 'v.mp4');
    assert.ok(msg.includes('#2 | 0:25') && msg.includes('anchor'));
  });

  console.log('automatic Openverse finder (mocked network)');
  function fakeSearch(rows) {
    const calls = [];
    const f = async (url) => { calls.push(url); return { ok: true, status: 200, json: async () => ({ results: rows }) }; };
    f.calls = calls; return f;
  }
  await test('ranks by title/tags, category and length; skips speech categories', async () => {
    const rows = [
      { id: '1', title: 'Audiobook chapter', url: 'https://x/1.mp3', category: 'audiobook', duration: 600000, filetype: 'mp3' },
      { id: '2', title: 'Distant elephant trumpet', url: 'https://x/2.mp3', category: 'sound_effect', duration: 4000, filetype: 'mp3', tags: [{ name: 'elephant' }] },
      { id: '3', title: 'Wind', url: 'https://x/3.mp3', category: 'sound_effect', duration: 5000, filetype: 'mp3' },
      { id: '4', title: 'Elephant', url: 'https://x/4.mp3', category: 'sound_effect', duration: 200000, filetype: 'mp3' },
    ];
    const f = fakeSearch(rows);
    const c = await AF.findCandidates({ name: 'elephant_trumpet_01.wav', type: 'sfx' }, { fetchImpl: f, delayMs: 0 });
    assert.strictEqual(c[0].url, 'https://x/2.mp3');
    assert.ok(!c.some((x) => x.url === 'https://x/1.mp3'));
    assert.ok(f.calls.length <= 3);
    assert.ok(f.calls[0].includes('license_type=commercial') && f.calls[0].includes('category=sound_effect'));
  });
  await test('NEED search words are used as the query; music prefers long music tracks', async () => {
    const rows = [
      { id: '1', title: 'Short sting', url: 'https://x/1.mp3', category: 'music', duration: 8000, filetype: 'mp3' },
      { id: '2', title: 'Calm veena flute atmosphere', url: 'https://x/2.mp3', category: 'music', duration: 120000, filetype: 'mp3' },
      { id: '3', title: 'Ambient pad', url: 'https://x/3.mp3', category: 'music', duration: 90000, filetype: 'mp3' },
    ];
    const f = fakeSearch(rows);
    const c = await AF.findCandidates({ name: 'harbor_theme.mp3', type: 'music', spanSec: 58, search: ['ancient india', 'veena', 'flute'] }, { fetchImpl: f, delayMs: 0 });
    assert.strictEqual(c[0].url, 'https://x/2.mp3');
    assert.ok(decodeURIComponent(f.calls[0].replace(/\+/g, ' ')).includes('ancient india veena flute'));
  });
  await test('empty results give an empty list, rate-limit error is passed on', async () => {
    const c = await AF.findCandidates({ name: 'nothing_here.wav', type: 'sfx' }, { fetchImpl: fakeSearch([]), delayMs: 0 });
    assert.deepStrictEqual(c, []);
    let msg = '';
    try { await AF.findCandidates({ name: 'elephant.wav', type: 'sfx' }, { fetchImpl: async () => ({ ok: false, status: 429 }), delayMs: 0 }); } catch (e) { msg = e.message; }
    assert.ok(msg.includes('Openverse'));
  });

  console.log('openverse (mocked network)');
  await test('maps results and skips items without a url', async () => {
    const fake = async () => ({ ok: true, status: 200, json: async () => ({ results: [
      { id: '1', title: 'Whoosh', creator: 'A', url: 'https://x/a.mp3', license: 'by', license_version: '4.0', duration: 2500, foreign_landing_url: 'https://l/1' },
      { id: '2', title: 'NoUrl', url: null },
      { id: '3', title: 'Zero', url: 'https://x/z.mp3', license: 'cc0', license_version: '1.0' }] }) });
    const r = await searchAudio('whoosh', { fetchImpl: fake });
    assert.strictEqual(r.length, 2); assert.strictEqual(r[0].license, 'BY 4.0'); assert.strictEqual(r[0].durationSec, 2.5);
    const credits = creditsText([{ name: 'a.mp3', creator: 'A', license: 'BY 4.0', landingUrl: 'https://l/1' }, { name: 'z.mp3', license: 'CC0 1.0' }]);
    assert.ok(credits.includes('a.mp3') && !credits.includes('z.mp3'));
  });
  await test('rate limit message is readable', async () => {
    let msg = '';
    try { await searchAudio('x', { fetchImpl: async () => ({ ok: false, status: 429 }) }); } catch (e) { msg = e.message; }
    assert.ok(msg.includes('Openverse'));
  });


  console.log('synth (sounds made inside the app)');
  await test('every sound kind renders finite samples with a sane peak', async () => {
    for (const k of SYN.KINDS) {
      const r = SYN.makeSfx(k, {});
      let m = 0;
      for (const v of r.samples) { assert.ok(isFinite(v), k); m = Math.max(m, Math.abs(v)); }
      assert.ok(m > 0.5 && m <= 1, k + ' peak ' + m);
    }
  });
  await test('same text gives the same sound; unknown kind is a readable error', async () => {
    const a = SYN.makeSfx('whoosh', { dur: 1 }), b = SYN.makeSfx('whoosh', { dur: 1 });
    assert.ok(a.samples.every((v, i) => v === b.samples[i]));
    assert.throws(() => SYN.makeSfx('dragon', {}), /dragon/);
  });
  await test('SYNTH token becomes a file name and back', async () => {
    const t = SYN.parseSynthToken('SYNTH:whoosh dur=1.2 bright=0.7');
    assert.deepStrictEqual(t, { kind: 'whoosh', params: { dur: 1.2, bright: 0.7 } });
    const name = SYN.synthFileName(t.kind, t.params);
    assert.strictEqual(name, 'synth_whoosh_bright0.7_dur1.2.wav');
    assert.ok(SYN.isSynthName(name) && !SYN.isSynthName('rain.wav'));
    assert.deepStrictEqual(SYN.parseSynthName(name), t);
  });
  await test('cue sheet: SYNTH file column and SCORE lines are parsed; missing names are the generated file names', async () => {
    const txt = ['SCORE calm_piano | bpm=70 | chords=Am F C G | inst=piano | pattern=arp | len=20',
      '0 | end | music | calm_piano.wav | -20', '3.2 | | sfx | SYNTH:impact dur=2 power=0.9 | -6', '5 | | sfx | SYNTH:whoosh | -10'].join('\n');
    const r = parseCueSheet(txt);
    assert.strictEqual(r.errors.length, 0, JSON.stringify(r.errors));
    assert.strictEqual(r.scores.length, 1); assert.deepStrictEqual(r.scores[0].chords, ['Am', 'F', 'C', 'G']);
    assert.strictEqual(r.cues[1].files[0], 'synth_impact_dur2_power0.9.wav');
    const res = resolveCues(r.cues, { duration: 30, library: [] });
    assert.strictEqual(res.missing.length, 3);
    assert.ok(parseCueSheet('SCORE x | bpm=70').errors.length === 1);
  });
  await test('chords parse; bad chord is skipped; score has the asked length', async () => {
    assert.deepStrictEqual(SYN.parseChord('Am7').tones, [0, 3, 7, 10]);
    assert.strictEqual(SYN.parseChord('F#m').root, 6);
    assert.strictEqual(SYN.parseChord('Hx'), null);
    const m = SYN.renderScore({ bpm: 90, chords: ['C', 'G', 'Am', 'F'], inst: 'strings', pattern: 'pad', len: 12, drums: 'beat', melody: 1 });
    assert.strictEqual(m.samples.length, 12 * SYN.SR);
    assert.throws(() => SYN.renderScore({ chords: ['Zz'] }), /chords/);
  });
  await test('real ffmpeg: generated WAV is valid, and ears finds the hit at the start / swell in the middle', async () => {
    const wi = P('g_impact.wav'), ww = P('g_whoosh.wav'), wm = P('g_music.wav');
    fs.writeFileSync(wi, SYN.toWav(SYN.makeSfx('impact', {}).samples, SYN.SR));
    fs.writeFileSync(ww, SYN.toWav(SYN.makeSfx('whoosh', { dur: 2 }).samples, SYN.SR));
    fs.writeFileSync(wm, SYN.toWav(SYN.renderScore({ bpm: 80, chords: ['Am', 'F', 'C', 'G'], inst: 'piano', pattern: 'arp', len: 10 }).samples, SYN.SR));
    const meas = (f) => {
      const o1 = P('e1.txt'), o2 = P('e2.txt');
      spawnSync('ffmpeg', EARS.buildEarsArgs(f, o1), { encoding: 'utf8' });
      spawnSync('ffmpeg', EARS.buildCentroidArgs(f, o2), { encoding: 'utf8' });
      return EARS.parseEars(fs.readFileSync(o1, 'utf8'), fs.readFileSync(o2, 'utf8'));
    };
    const ei = meas(wi), ew = meas(ww), em = meas(wm);
    assert.ok(ei.peakAfterLead < 0.15, 'impact peak ' + ei.peakAfterLead);
    assert.ok(ew.peakAfterLead > 0.5 && ew.peakAfterLead < 1.6, 'whoosh peak ' + ew.peakAfterLead);
    assert.ok(Math.abs(em.duration - 10) < 0.1);
    const d = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wm], { encoding: 'utf8' }).stdout.trim();
    assert.ok(Math.abs(parseFloat(d) - 10) < 0.05);
  });
  await test('base64 matches Buffer', async () => {
    const b = Uint8Array.from([0, 1, 2, 250, 251, 252, 253, 7]);
    assert.strictEqual(SYN.toBase64(b), Buffer.from(b).toString('base64'));
  });
  await test('the AI instructions explain SYNTH and SCORE', async () => {
    const m = buildFullMessage('cinematic', '', 'REPORT');
    assert.ok(m.includes('SYNTH:') && m.includes('SCORE '));
  });

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})();
