'use strict';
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
