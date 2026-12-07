// "ऑडियो फ़ोल्डर": फ़ोन का वह फ़ोल्डर जो आप एक बार चुनते हैं। ऐप उसमें आवाज़ें पढ़ता और नई आवाज़ें सेव करता है।
// Android का Storage Access Framework इस्तेमाल होता है (content:// पते), इसलिए मिक्स से पहले फ़ाइलें cache में कॉपी की जाती हैं।
import { docDir, cacheDir, ensureDir, readJson, writeJson, readBase64, writeBase64, copyAny, remove, toPath, SAF } from './fs';

const SETTINGS = docDir + 'syncora/settings.json';
const AUDIO = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|wma)$/i;
const MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/x-wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.opus': 'audio/ogg' };

export async function getFolderUri() {
  const s = await readJson(SETTINGS, {});
  return s.folderUri || null;
}
async function setFolderUri(uri) {
  await ensureDir(docDir + 'syncora/');
  const s = await readJson(SETTINGS, {});
  s.folderUri = uri;
  await writeJson(SETTINGS, s);
}

/** content://…/document/primary%3AMusic%2FSyncora%2Fwhoosh.wav -> whoosh.wav */
export function nameFromUri(uri) {
  let s = String(uri);
  try { s = decodeURIComponent(s); } catch (e) { /* keep */ }
  const last = s.split('?')[0].split('/').pop() || '';
  return last.includes(':') ? last.split(':').pop() : last;
}
export function folderLabel(uri) {
  if (!uri) return '';
  let s = String(uri);
  try { s = decodeURIComponent(s); } catch (e) { /* keep */ }
  const m = s.match(/tree\/(.+?)(\/document\/.*)?$/);
  return (m ? m[1] : s).replace(/^primary:/, 'आंतरिक संग्रह/');
}

/** Opens Android's folder picker. Returns the folder uri or null. */
export async function pickFolder() {
  const r = await SAF.requestDirectoryPermissionsAsync();
  if (!r.granted) return null;
  await setFolderUri(r.directoryUri);
  return r.directoryUri;
}

/** Audio files directly inside the folder: [{uri, name}] */
export async function scanFolder(dirUri) {
  const uris = await SAF.readDirectoryAsync(dirUri);
  return uris.map((u) => ({ uri: u, name: nameFromUri(u) })).filter((f) => AUDIO.test(f.name));
}

/** Copies a (cache) file into the folder. Returns the new file's uri. */
export async function saveToFolder(dirUri, name, srcUri) {
  const m = String(name).match(/\.[A-Za-z0-9]{2,4}$/);
  const ext = m ? m[0].toLowerCase() : '.mp3';
  const base = m ? String(name).slice(0, -m[0].length) : String(name);
  const uri = await SAF.createFileAsync(dirUri, base, MIME[ext] || 'audio/mpeg');
  await writeBase64(uri, await readBase64(srcUri));
  return uri;
}

export async function deleteUri(uri) {
  await remove(uri);
}

const STAGE = cacheDir + 'syncora_stage/';
export async function clearStage() { await remove(STAGE); }

/** Folder files can't be given to ffmpeg directly; copy to cache and return a plain path. */
export async function stageFile(uri, name) {
  await ensureDir(STAGE);
  const safe = String(name).replace(/[^A-Za-z0-9._-]+/g, '_') || 'sound.mp3';
  const dest = STAGE + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) + '_' + safe;
  await copyAny(uri, dest);
  return toPath(dest);
}
