import React, { useEffect, useState } from 'react';
import { View, Text, Image, TouchableOpacity, StatusBar } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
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

// All three screens stay alive, so switching tabs does not wipe what you typed or pasted.
// The hidden ones are only made invisible (not removed), so picture capture keeps working.
function Pane({ active, children }) {
  return (
    <View
      pointerEvents={active ? 'auto' : 'none'}
      style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: active ? 1 : 0, zIndex: active ? 1 : 0 }}
    >
      {children}
    </View>
  );
}

function Main() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState('analyze');
  const [project, setProject] = useState(EMPTY);
  const [library, setLibrary] = useState([]);

  useEffect(() => { loadLibrary().then(setLibrary).catch(() => {}); }, []);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10 }}>
        <Image source={require('./assets/icon.png')} style={{ width: 34, height: 34, borderRadius: 9 }} />
        <Text style={{ color: C.text, fontSize: 22, fontWeight: '800', marginLeft: 10, letterSpacing: 0.5 }}>Syncora</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Pane active={tab === 'analyze'}>
          <AnalyzeScreen project={project} setProject={setProject} library={library} />
        </Pane>
        <Pane active={tab === 'library'}>
          <LibraryScreen library={library} setLibrary={setLibrary} />
        </Pane>
        <Pane active={tab === 'mix'}>
          <MixScreen project={project} library={library} setLibrary={setLibrary} />
        </Pane>
      </View>
      {/* नीचे का हिस्सा फ़ोन के नेविगेशन बटनों से ऊपर रखने के लिए insets.bottom जोड़ा है */}
      <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: C.border, backgroundColor: C.card, paddingBottom: insets.bottom }}>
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

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}
