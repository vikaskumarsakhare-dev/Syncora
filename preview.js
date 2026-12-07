import { createAudioPlayer } from 'expo-audio';

let current = null;   // { player, sub, onEnd }

/** आवाज़ रोको। जिसने चलाई थी उसे onEnd से बताया जाता है ताकि उसका बटन फिर "▶ सुनो" हो जाए। */
export function stopPreview() {
  const c = current;
  current = null;
  if (!c) return;
  try { if (c.sub && c.sub.remove) c.sub.remove(); } catch (e) { /* ignore */ }
  try { if (c.player.pause) c.player.pause(); } catch (e) { /* ignore */ }
  try { if (c.player.remove) c.player.remove(); } catch (e) { /* ignore */ }
  try { if (c.onEnd) c.onEnd(); } catch (e) { /* ignore */ }
}

/** onEnd: आवाज़ ख़त्म होने पर, या रोके जाने पर बुलाया जाता है। */
export function playPreview(uri, onEnd) {
  stopPreview();
  try {
    const player = createAudioPlayer({ uri });
    const entry = { player, sub: null, onEnd };
    current = entry;
    if (player.addListener) {
      entry.sub = player.addListener('playbackStatusUpdate', (st) => {
        if (st && st.didJustFinish && current === entry) stopPreview();
      });
    }
    player.play();
    return true;
  } catch (e) {
    current = null;
    return false;
  }
}
