import { run } from './ffmpeg';
import { cacheDir, toPath, readText, remove } from './fs';
import { stageCues } from './library';
import { buildMixArgs } from '../core/mixer';
import { buildLevelArgs, parseEnvelope, buildReport } from '../core/report';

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
export async function makeLevelReport(p, resolved, opts, say) {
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
