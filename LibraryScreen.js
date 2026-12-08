import React, { useState } from 'react';
import { View, Text, ScrollView, Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Card, H, Sub, Btn, C } from './theme';
import { pickAndAdd } from '../native/pickers';
import FolderCard from './FolderCard';
import { playPreview, stopPreview } from '../native/preview';
import { setType, removeFromLibrary } from '../native/library';
import { creditsText } from '../core/openverse';
import { describeEars } from '../core/ears';

const NEXT = { music: 'sfx', sfx: 'ambience', ambience: 'music' };
const LABEL = { music: 'संगीत', sfx: 'SFX', ambience: 'वातावरण' };

export default function LibraryScreen({ library, setLibrary }) {
  const [playing, setPlaying] = useState('');
  function togglePlay(it) {
    if (playing === it.id) { stopPreview(); setPlaying(''); return; }
    const ok = playPreview(it.uri, () => setPlaying(''));
    setPlaying(ok ? it.id : '');
    if (!ok) Alert.alert('सुनाई नहीं जा सकी', 'यह फ़ाइल चल नहीं पाई।');
  }
  async function add() {
    try {
      const items = await pickAndAdd({ multiple: true });
      if (items) setLibrary(items);
    } catch (e) { Alert.alert('फ़ाइल नहीं जुड़ी', e.message || String(e)); }
  }
  async function cycle(it) { setLibrary(await setType(it.id, NEXT[it.type] || 'sfx')); }
  function del(it) {
    Alert.alert('हटाएँ?', it.name, [
      { text: 'नहीं' },
      { text: 'हटाओ', style: 'destructive', onPress: async () => setLibrary(await removeFromLibrary(it.id)) },
    ]);
  }
  async function credits() {
    const text = creditsText(library);
    if (!text) { Alert.alert('credit की ज़रूरत नहीं', 'लाइब्रेरी में ऐसी कोई आवाज़ नहीं जिसमें credit देना ज़रूरी हो।'); return; }
    await Clipboard.setStringAsync(text);
    Alert.alert('कॉपी हो गया', 'इसे अपनी वीडियो के description में डालें।');
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 60 }}>
      <FolderCard library={library} setLibrary={setLibrary} />
      <Card>
        <H>आपकी आवाज़ों की लाइब्रेरी</H>
        <Sub>
          ये फ़ाइलें आपके फ़ोन में ही रहती हैं। AI को सिर्फ़ फ़ाइलों के नाम जाते हैं। नाम साफ़ रखें, जैसे sad_piano_slow.mp3 या whoosh_fast.wav, ताकि AI अंदाज़ा लगा सके।
        </Sub>
        <Btn label="फ़ाइलें जोड़ें" onPress={add} />
        <Btn kind="ghost" label="credits कॉपी करो" onPress={credits} />
      </Card>
      {library.length === 0 ? <Sub>अभी लाइब्रेरी खाली है।</Sub> : null}
      {library.map((it) => (
        <Card key={it.id}>
          <Text style={{ color: C.text, fontWeight: '600' }}>{it.name}</Text>
          <Sub>
            {LABEL[it.type] || it.type}{it.license ? ' · ' + it.license : ''}{it.source === 'openverse' ? ' · Openverse' : ''}{it.creator ? ' · ' + it.creator : ''}
          </Sub>
          {it.ears && !it.ears.failed ? <Sub>नाप: {describeEars(it.ears, it.type)}</Sub> : <Sub>{it.ears ? 'नापा नहीं जा सका' : 'नाप रहा हूँ…'}</Sub>}
          <View style={{ flexDirection: 'row', marginTop: 6 }}>
            <Btn small label={playing === it.id ? '⏹' : '▶ सुनो'} onPress={() => togglePlay(it)} />
            <View style={{ width: 8 }} />
            <Btn small kind="ghost" label={'प्रकार बदलो (' + (LABEL[it.type] || it.type) + ')'} onPress={() => cycle(it)} />
            <View style={{ width: 8 }} />
            <Btn small kind="danger" label="हटाओ" onPress={() => del(it)} />
          </View>
        </Card>
      ))}
    </ScrollView>
  );
}
