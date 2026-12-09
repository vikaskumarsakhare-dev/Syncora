import { cacheDir, toPath, writeBase64, remove } from './fs';
import { addToLibrary, sanitizeName } from './library';
import { norm } from '../core/cues';
import * as SYN from '../core/synth';

const pause = () => new Promise((r) => setTimeout(r, 30));

/** इस नाम की आवाज़ ऐप खुद बना सकता है? SYNTH की या SCORE की। लौटाता है {kind:'synth'|'score', ...} या null */
export function generatorFor(name, scores) {
  const sy = SYN.parseSynthName(name);
  if (sy) return { kind: 'synth', synth: sy };
  const key = norm(name);
  const sc = (scores || []).find((s) => norm(s.name) === key);
  return sc ? { kind: 'score', score: sc } : null;
}

/** आवाज़ बनाकर लाइब्रेरी (आपके फ़ोल्डर) में .wav के रूप में सेव करो। नई लाइब्रेरी सूची लौटाता है (.added के साथ)। */
export async function generateToLibrary(name, type, gen) {
  await pause();
  let res, fname;
  if (gen.kind === 'synth') {
    res = SYN.makeSfx(gen.synth.kind, gen.synth.params, 4242);
    fname = SYN.synthFileName(gen.synth.kind, gen.synth.params);
  } else {
    res = SYN.renderScore(gen.score);
    fname = sanitizeName(gen.score.name) + '.wav';
  }
  const tmp = cacheDir + 'syncora_gen_' + Date.now() + '.wav';
  await writeBase64(tmp, SYN.toBase64(SYN.toWav(res.samples, res.sr)));
  try {
    return await addToLibrary({ uri: tmp, name: fname, type: type || (gen.kind === 'score' ? 'music' : (res.loopy ? 'ambience' : 'sfx')), source: 'synth' });
  } finally { await remove(tmp); }
}
