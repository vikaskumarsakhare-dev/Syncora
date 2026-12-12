import * as VideoThumbnails from 'expo-video-thumbnails';
import { run } from './ffmpeg';
import { cacheDir, toPath, readText, remove } from './fs';
import {
  buildSceneScanArgs, buildSilenceArgs, parseSceneScores, detectCuts, buildScenes,
  parseSilence, activeSegments, pickFrameTimes, detectMoments,
} from '../core/analysis';

/** Measures cuts, motion and silent gaps with ffmpeg. All numbers; no AI. */
export async function analyzeVideo(videoPath, info, onStep, opts) {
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
export async function extractFrames(videoUri, times, onProgress) {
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
