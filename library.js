import { docDir, cacheDir, ensureDir, readJson, writeJson, copy, download, remove, toPath } from './fs';
import * as Folder from './folder';

const ROOT = docDir + 'syncora/';
const DIR = ROOT + 'library/';
const INDEX = ROOT + 'library.json';   // ऐप के अपने अंदर रखी (पुरानी) आवाज़ें
const META = ROOT + 'foldermeta.json'; // फ़ोल्डर की आवाज़ों की जानकारी (प्रकार, credit, licence)
const EARS = ROOT + 'earsmeta.json';   // नापी हुई जानकारी (कब शुरू, सबसे तेज़ पल, चमक), नाम से

let scanError = '';
export function getScanError() { return scanError; }

export function sanitizeName(name) {
  return String(name || 'sound').trim().replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^_+|_+$/g, '') || 'sound';
}
export function extOf(name) {
  const m = String(name || '').match(/\.([A-Za-z0-9]{2,4})$/);
  return m ? '.' + m[1].toLowerCase() : '';
}
export function guessType(name) {
  const n = String(name).toLowerCase();
  if (/(music|bgm|song|track|loop|piano|guitar|beat|score|theme)/.test(n)) return 'music';
  if (/(amb|wind|rain|forest|crowd|room|atmos|night|ocean|river|city)/.test(n)) return 'ambience';
  return 'sfx';
}

/**
 * पूरी सूची = चुने हुए फ़ोल्डर की आवाज़ें + ऐप के अंदर की (पुरानी) आवाज़ें।
 * हर बार फ़ोल्डर दोबारा पढ़ा जाता है, इसलिए बाहर से डाली फ़ाइलें भी दिखती हैं।
 */
export async function loadLibrary() {
  await ensureDir(DIR);
  const priv = await readJson(INDEX, []);
  let folderItems = [];
  scanError = '';
  const dir = await Folder.getFolderUri();
  if (dir) {
    try {
      const files = await Folder.scanFolder(dir);
      const meta = await readJson(META, {});
      folderItems = files.map((f) => {
        const m = meta[f.name.toLowerCase()] || {};
        return {
          id: f.uri, name: f.name, uri: f.uri, path: null, inFolder: true,
          type: m.type || guessType(f.name), source: m.source || 'folder',
          creator: m.creator || '', license: m.license || '', landingUrl: m.landingUrl || '',
        };
      });
    } catch (e) {
      scanError = 'फ़ोल्डर पढ़ा नहीं जा सका। अनुमति ख़त्म हुई हो सकती है, फ़ोल्डर फिर से चुनिए।';
    }
  }
  const all = folderItems.concat(Array.isArray(priv) ? priv : []);
  const ears = await readJson(EARS, {});
  all.forEach((it) => { const e = ears[it.name.toLowerCase()]; if (e) it.ears = e; });
  return all;
}

/** नापी हुई जानकारी सेव करो (नाम से) */
export async function saveEars(name, ears) {
  const all = await readJson(EARS, {});
  all[String(name).toLowerCase()] = ears;
  await ensureDir(ROOT);
  await writeJson(EARS, all);
}

async function dropEars(name) {
  const all = await readJson(EARS, {});
  if (all[String(name).toLowerCase()]) { delete all[String(name).toLowerCase()]; await writeJson(EARS, all); }
}
async function savePrivate(items) {
  await ensureDir(ROOT);
  await writeJson(INDEX, items.filter((i) => !i.inFolder));
}
async function setMeta(name, data) {
  const meta = await readJson(META, {});
  meta[String(name).toLowerCase()] = Object.assign(meta[String(name).toLowerCase()] || {}, data);
  await ensureDir(ROOT);
  await writeJson(META, meta);
}

function uniqueName(items, wanted) {
  const taken = new Set(items.map((i) => i.name.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  const ext = extOf(wanted), base = wanted.slice(0, wanted.length - ext.length);
  let k = 2;
  while (taken.has((base + '_' + k + ext).toLowerCase())) k++;
  return base + '_' + k + ext;
}

/**
 * आवाज़ जोड़ो। फ़ोल्डर चुना हो तो उसी में सेव होती है, वरना ऐप के अंदर।
 * लौटाई गई सूची की `.added` में नई जुड़ी आवाज़ है।
 * @param {object} o {uri | url, name, type?, source, creator?, license?, landingUrl?}
 */
export async function addToLibrary(o) {
  await ensureDir(DIR);
  const current = await loadLibrary();
  const name = uniqueName(current, sanitizeName(o.name));
  const type = o.type || guessType(name);
  const dir = await Folder.getFolderUri();

  if (dir) {
    let src = o.uri, tmp = null;
    if (o.url) {
      tmp = cacheDir + 'syncora_dl_' + Date.now() + (extOf(name) || '.mp3');
      await download(o.url, tmp);
      src = tmp;
    }
    let uri;
    try { uri = await Folder.saveToFolder(dir, name, src); } finally { if (tmp) await remove(tmp); }
    const actual = Folder.nameFromUri(uri) || name;
    await dropEars(actual);
    await setMeta(actual, { type, source: o.source || 'user', creator: o.creator || '', license: o.license || '', landingUrl: o.landingUrl || '' });
    const all = await loadLibrary();
    all.added = all.find((i) => i.id === uri) || all.find((i) => i.name.toLowerCase() === actual.toLowerCase()) || null;
    return all;
  }

  await dropEars(name);
  const dest = DIR + name;
  if (o.url) await download(o.url, dest); else await copy(o.uri, dest);
  const item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name, path: toPath(dest), uri: dest, type,
    source: o.source || 'user',
    creator: o.creator || '', license: o.license || '', landingUrl: o.landingUrl || '',
    addedAt: Date.now(),
  };
  const priv = (await readJson(INDEX, [])).concat([item]);
  await savePrivate(priv);
  const all = await loadLibrary();
  all.added = item;
  return all;
}

export async function setType(id, type) {
  const items = await loadLibrary();
  const it = items.find((x) => x.id === id);
  if (it && it.inFolder) await setMeta(it.name, { type });
  else if (it) { it.type = type; await savePrivate(items); }
  return loadLibrary();
}

export async function removeFromLibrary(id) {
  const items = await loadLibrary();
  const it = items.find((x) => x.id === id);
  if (it) {
    if (it.inFolder) await Folder.deleteUri(it.uri);
    else { await remove(it.uri); await savePrivate(items.filter((x) => x.id !== id)); }
  }
  return loadLibrary();
}

/** मिक्स से पहले: फ़ोल्डर वाली फ़ाइलों की कॉपी cache में बनाकर ffmpeg को सीधा रास्ता देना। */
export async function stageCues(cues) {
  await Folder.clearStage();
  const done = {};
  const out = [];
  for (const c of cues) {
    if (c.filePath) { out.push(c); continue; }
    if (!done[c.uri]) done[c.uri] = await Folder.stageFile(c.uri, c.fileName);
    out.push(Object.assign({}, c, { filePath: done[c.uri] }));
  }
  return out;
}
