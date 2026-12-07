import { createAudioPlayer } from 'expo-audio';

let current = null;

export function stopPreview() {
  try { if (current && current.remove) current.remove(); } catch (e) { /* ignore */ }
  current = null;
}

export function playPreview(url) {
  stopPreview();
  try {
    current = createAudioPlayer({ uri: url });
    current.play();
    return true;
  } catch (e) {
    return false;
  }
}
