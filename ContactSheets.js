import React, { useEffect, useRef } from 'react';
import { View, Image, Text } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { sheetLayout, chunk } from '../core/analysis';
import { formatTime } from '../core/cues';

/**
 * Draws the frames as contact sheets (grid pictures, every frame labelled with its time)
 * outside the visible screen, saves each sheet as a JPG and reports the file paths.
 */
export default function ContactSheets({ frames, onDone, onError }) {
  const layout = sheetLayout(frames[0].w, frames[0].h);
  const sheets = chunk(frames, layout.perSheet);
  const refs = useRef([]);
  const loaded = useRef(0);
  const started = useRef(false);

  async function capture() {
    if (started.current) return;
    started.current = true;
    try {
      await new Promise((r) => setTimeout(r, 400));
      const out = [];
      for (let i = 0; i < sheets.length; i++) {
        const uri = await captureRef(refs.current[i], { format: 'jpg', quality: 0.85, result: 'tmpfile' });
        out.push(uri);
      }
      onDone(out, sheets.map((sh) => sh.map((f) => f.t)));
    } catch (e) {
      onError(e);
    }
  }
  function oneLoaded() {
    loaded.current += 1;
    if (loaded.current >= frames.length) capture();
  }
  useEffect(() => {
    // safety: if some image never reports, capture anyway after 15 seconds
    const t = setTimeout(capture, 15000);
    return () => clearTimeout(t);
  }, []);

  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: -9000, top: 0 }}>
      {sheets.map((sh, si) => (
        <View
          key={si}
          collapsable={false}
          ref={(r) => { refs.current[si] = r; }}
          style={{ width: layout.cols * (layout.cellW + 2), backgroundColor: '#000', flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 }}
        >
          {sh.map((f, fi) => (
            <View key={fi} style={{ width: layout.cellW, height: layout.cellH, margin: 1 }}>
              <Image
                source={{ uri: f.uri }}
                style={{ width: layout.cellW, height: layout.cellH }}
                resizeMode="cover"
                onLoad={oneLoaded}
                onError={oneLoaded}
              />
              <View style={{ position: 'absolute', left: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.75)', paddingHorizontal: 6, paddingVertical: 2 }}>
                <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>{formatTime(f.t)}</Text>
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
