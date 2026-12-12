// The ONLY file that talks to FFmpeg. FFmpegKit was retired in 2025, so the package name may need to change.
// This default is a maintained fork with the same API as ffmpeg-kit-react-native (not tested by the author).
// If you pick another fork, change just this import line:
import { FFmpegKit, FFprobeKit, ReturnCode } from '@nikhil-cephei/ffmpeg-kit-react-native';
import * as BG from './background';

/** Run ffmpeg with an argument array (no shell, so no quoting problems). */
export async function run(args, opts) {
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

export async function probe(path) {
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
