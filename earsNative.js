import { run } from './ffmpeg';
import { cacheDir, toPath, readText, remove } from './fs';
import * as Folder from './folder';
import { saveEars } from './library';
import { buildEarsArgs, buildCentroidArgs, parseEars } from '../core/ears';

let busy = false;

/** एक आवाज़ को नापो। नतीजा {duration, lead, peak, …} या {failed:true}। */
export async function measureItem(item) {
  let path = item.path || null, staged = null;
  const f1 = cacheDir + 'syncora_ears1.txt', f2 = cacheDir + 'syncora_ears2.txt';
  try {
    if (!path) { staged = await Folder.stageFile(item.uri, item.name); path = staged; }
    const r1 = await run(buildEarsArgs(path, toPath(f1)));
    if (!r1.ok) return { failed: true };
    let t1 = '', t2 = '';
    try { t1 = await readText(f1); } catch (e) { /* ignore */ }
    const r2 = await run(buildCentroidArgs(path, toPath(f2)));
    if (r2.ok) { try { t2 = await readText(f2); } catch (e) { /* ignore */ } }
    return parseEars(t1, t2) || { failed: true };
  } catch (e) {
    return { failed: true };
  } finally {
    await remove(f1); await remove(f2);
    if (staged) await remove('file://' + staged);
  }
}

/** जिन आवाज़ों की जानकारी नहीं है उन्हें पीछे-पीछे नापता है। सब नप जाएँ तो true लौटाता है। */
export async function measureMissing(library, onOne) {
  if (busy) return false;
  busy = true;
  let did = false;
  try {
    for (const it of library) {
      if (it.ears) continue;
      const e = await measureItem(it);
      await saveEars(it.name, e);
      did = true;
      if (onOne) onOne(it, e);
    }
  } finally { busy = false; }
  return did;
}
