'use strict';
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
