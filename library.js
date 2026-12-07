import { docDir, ensureDir, readJson, writeJson, copy, download, remove, toPath } from './fs';

const ROOT = docDir + 'syncora/';
const DIR = ROOT + 'library/';
const INDEX = ROOT + 'library.json';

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

export async function loadLibrary() {
  await ensureDir(DIR);
  const items = await readJson(INDEX, []);
  return Array.isArray(items) ? items : [];
}

async function save(items) {
  await ensureDir(ROOT);
  await writeJson(INDEX, items);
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
 * Add a sound to the library.
 * @param {object} o {uri | url, name, type?, source, creator?, license?, landingUrl?}
 */
export async function addToLibrary(o) {
  await ensureDir(DIR);
  const items = await loadLibrary();
  const name = uniqueName(items, sanitizeName(o.name));
  const dest = DIR + name;
  if (o.url) await download(o.url, dest);
  else await copy(o.uri, dest);
  const item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name, path: toPath(dest), uri: dest,
    type: o.type || guessType(name),
    source: o.source || 'user',
    creator: o.creator || '', license: o.license || '', landingUrl: o.landingUrl || '',
    addedAt: Date.now(),
  };
  items.push(item);
  await save(items);
  return items;
}

export async function setType(id, type) {
  const items = await loadLibrary();
  const it = items.find((x) => x.id === id);
  if (it) it.type = type;
  await save(items);
  return items;
}

export async function removeFromLibrary(id) {
  let items = await loadLibrary();
  const it = items.find((x) => x.id === id);
  if (it) await remove(it.uri);
  items = items.filter((x) => x.id !== id);
  await save(items);
  return items;
}
