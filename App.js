import React, { useEffect, useState } from 'react';
import { View, Text, Image, TouchableOpacity, StatusBar, Platform } from 'react-native';
import AnalyzeScreen from './src/ui/AnalyzeScreen';
import LibraryScreen from './src/ui/LibraryScreen';
import MixScreen from './src/ui/MixScreen';
import { loadLibrary } from './src/native/library';
import { C } from './src/ui/theme';

const TABS = [
  { key: 'analyze', label: 'वीडियो' },
  { key: 'library', label: 'लाइब्रेरी' },
  { key: 'mix', label: 'मिक्स' },
];

const EMPTY = {
  videoUri: null, videoPath: null, fileName: '', info: null, analysis: null,
  sheets: null, sheetTimes: null, universe: 'cinematic', themeNote: '', transcript: '', notes: {},
};

export default function App() {
  const [tab, setTab] = useState('analyze');
  const [project, setProject] = useState(EMPTY);
  const [library, setLibrary] = useState([]);

  useEffect(() => { loadLibrary().then(setLibrary).catch(() => {}); }, []);

  const top = Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 44;
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: top }}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10 }}>
        <Image source={require('./assets/icon.png')} style={{ width: 34, height: 34, borderRadius: 9 }} />
        <Text style={{ color: C.text, fontSize: 22, fontWeight: '800', marginLeft: 10, letterSpacing: 0.5 }}>Syncora</Text>
      </View>
      <View style={{ flex: 1 }}>
        {tab === 'analyze' ? <AnalyzeScreen project={project} setProject={setProject} library={library} /> : null}
        {tab === 'library' ? <LibraryScreen library={library} setLibrary={setLibrary} /> : null}
        {tab === 'mix' ? <MixScreen project={project} library={library} setLibrary={setLibrary} /> : null}
      </View>
      <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: C.border, backgroundColor: C.card }}>
        {TABS.map((t) => (
          <TouchableOpacity key={t.key} onPress={() => setTab(t.key)} style={{ flex: 1, alignItems: 'center', paddingVertical: 14 }}>
            <Text style={{ color: tab === t.key ? C.accent : C.sub, fontWeight: '700' }}>{t.label}</Text>
            <View style={{ height: 3, width: 24, marginTop: 4, borderRadius: 2, backgroundColor: tab === t.key ? C.accent : 'transparent' }} />
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}
