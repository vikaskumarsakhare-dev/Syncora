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

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})();
