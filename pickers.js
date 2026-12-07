import * as DocumentPicker from 'expo-document-picker';
import { addToLibrary, extOf, guessType, sanitizeName } from './library';

function stripExt(n) {
  return String(n).replace(/\.[A-Za-z0-9]{2,4}$/, '');
}

/**
 * Let the person choose audio file(s) from the phone and put them in the Syncora library.
 * If `requestedName` is given (the name the cue sheet asked for), the file is stored under that name,
 * so the cue sheet finds it without any editing.
 */
export async function pickAndAdd(opts) {
  const o = opts || {};
  const res = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true, multiple: !!o.multiple });
  if (res.canceled || !res.assets || !res.assets.length) return null;
  let items = null;
  for (const a of res.assets) {
    const ext = extOf(a.name) || '.mp3';
    const name = o.requestedName ? stripExt(o.requestedName) + ext : a.name;
    items = await addToLibrary({ uri: a.uri, name, type: o.type || guessType(name), source: 'user' });
  }
  return items;
}

export async function addFromOpenverse(item, requestedName, type) {
  const ext = item.filetype ? '.' + String(item.filetype).toLowerCase() : (extOf(item.url) || '.mp3');
  const name = (requestedName ? stripExt(requestedName) : sanitizeName(item.title)) + ext;
  return addToLibrary({
    url: item.url, name, type: type || guessType(name), source: 'openverse',
    creator: item.creator, license: item.license, landingUrl: item.landingUrl,
  });
}
