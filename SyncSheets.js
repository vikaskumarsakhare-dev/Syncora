import React, { useEffect, useRef } from 'react';
import { View, Image, Text } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { formatTimeP } from '../core/cues';

const ROWS_PER_SHEET = 4;
const CELL_H = 200;

/**
 * Sync-check pictures: for every row, 3 video frames (before / at / after) with the sound-effect waveform
 * below them and a red line at the cue time. Drawn off-screen and saved as JPG sheets.
 * rows: [{n, t, file, frames:[{t,uri,w,h}], wave: uri}]
 */
export default function SyncSheets({ rows, waveW, onDone, onError }) {
  const sheets = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_SHEET) sheets.push(rows.slice(i, i + ROWS_PER_SHEET));
  const f0 = rows[0].frames[0];
  const cellW = Math.round(CELL_H * (f0.w / f0.h));
  const total = cellW * 3 + 8;
  const refs = useRef([]);
  const loaded = useRef(0);
  const started = useRef(false);
  const need = rows.reduce((a, r) => a + 3 + (r.wave ? 1 : 0), 0);

  async function capture() {
    if (started.current) return;
    started.current = true;
    try {
      await new Promise((r) => setTimeout(r, 400));
      const out = [];
      for (let i = 0; i < sheets.length; i++) out.push(await captureRef(refs.current[i], { format: 'jpg', quality: 0.85, result: 'tmpfile' }));
      onDone(out);
    } catch (e) { onError(e); }
  }
  function one() { loaded.current += 1; if (loaded.current >= need) capture(); }
  useEffect(() => { const t = setTimeout(capture, 20000); return () => clearTimeout(t); }, []);

  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: -9000, top: 0 }}>
      {sheets.map((sh, si) => (
        <View key={si} collapsable={false} ref={(r) => { refs.current[si] = r; }} style={{ width: total, backgroundColor: '#000', marginBottom: 10 }}>
          {sh.map((r) => (
            <View key={r.n} style={{ marginBottom: 10 }}>
              <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700', paddingHorizontal: 4 }}>#{r.n} · cue {formatTimeP(r.t)} · {r.file}</Text>
              <View style={{ flexDirection: 'row' }}>
                {r.frames.map((f, i) => (
                  <View key={i} style={{ width: cellW, height: CELL_H, marginRight: i < 2 ? 4 : 0 }}>
                    <Image source={{ uri: f.uri }} style={{ width: cellW, height: CELL_H }} resizeMode="cover" onLoad={one} onError={one} />
                    <View style={{ position: 'absolute', left: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.75)', paddingHorizontal: 5 }}>
                      <Text style={{ color: i === 1 ? '#ff6b6b' : '#fff', fontSize: 14, fontWeight: '700' }}>{formatTimeP(f.t)}</Text>
                    </View>
                  </View>
                ))}
              </View>
              <View style={{ width: total, height: 80, backgroundColor: '#0b1220', marginTop: 4 }}>
                {r.wave ? <Image source={{ uri: r.wave }} style={{ width: total, height: 80 }} resizeMode="stretch" onLoad={one} onError={one} /> : null}
                <View style={{ position: 'absolute', left: Math.round(((r.t - r.t0) / 3) * total) - 1, top: 0, width: 2, height: 80, backgroundColor: '#ff3b3b' }} />
                <Text style={{ position: 'absolute', left: 4, top: 2, color: '#7aa', fontSize: 11 }}>{formatTimeP(r.t0)}</Text>
                <Text style={{ position: 'absolute', right: 4, top: 2, color: '#7aa', fontSize: 11 }}>{formatTimeP(r.t0 + 3)}</Text>
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
