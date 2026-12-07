// All file-system access lives here so it is easy to adapt when Expo changes its API.
// Uses the classic API. In Expo SDK 54+ it is imported from 'expo-file-system/legacy'.
// On SDK 53 or older change the import to: import * as FileSystem from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';

export const docDir = FileSystem.documentDirectory;
export const cacheDir = FileSystem.cacheDirectory;

/** file:///a/b%20c.mp4 -> /a/b c.mp4  (ffmpeg wants a plain path) */
export function toPath(uri) {
  const p = String(uri).replace(/^file:\/\//, '');
  try { return decodeURIComponent(p); } catch (e) { return p; }
}
export function toUri(path) {
  return /^file:\/\//.test(path) ? path : 'file://' + path;
}

export async function exists(uri) {
  const i = await FileSystem.getInfoAsync(uri);
  return i.exists;
}
export async function ensureDir(uri) {
  const i = await FileSystem.getInfoAsync(uri);
  if (!i.exists) await FileSystem.makeDirectoryAsync(uri, { intermediates: true });
}
export async function readText(uri) {
  return FileSystem.readAsStringAsync(uri);
}
export async function writeText(uri, text) {
  return FileSystem.writeAsStringAsync(uri, text);
}
export async function readJson(uri, fallback) {
  try {
    if (!(await exists(uri))) return fallback;
    return JSON.parse(await readText(uri));
  } catch (e) { return fallback; }
}
export async function writeJson(uri, obj) {
  return writeText(uri, JSON.stringify(obj));
}
export async function copy(from, to) {
  return FileSystem.copyAsync({ from, to });
}
export async function download(url, to) {
  const r = await FileSystem.downloadAsync(url, to);
  if (r.status && r.status >= 400) throw new Error('डाउनलोड नहीं हुआ (' + r.status + ')');
  return r.uri;
}
export async function remove(uri) {
  try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch (e) { /* ignore */ }
}

export async function readBase64(uri) {
  return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
}
export async function writeBase64(uri, b64) {
  return FileSystem.writeAsStringAsync(uri, b64, { encoding: FileSystem.EncodingType.Base64 });
}
export async function copyAny(from, to) {
  return FileSystem.copyAsync({ from, to });
}
export const SAF = FileSystem.StorageAccessFramework;
