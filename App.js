import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StatusBar, AppState, ActivityIndicator, Alert, PermissionsAndroid, Platform } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import AnalyzeScreen from './src/ui/AnalyzeScreen';
import LibraryScreen from './src/ui/LibraryScreen';
import MixScreen from './src/ui/MixScreen';
import ProjectDrawer from './src/ui/ProjectDrawer';
import { loadLibrary } from './src/native/library';
import { measureMissing } from './src/native/earsNative';
import { stopPreview } from './src/native/preview';
import { exists } from './src/native/fs';
import {
  loadIndex, createProject, setCurrent, renameProject, deleteProject, touchProject,
  loadProject, saveProject, isDefaultName,
} from './src/native/projects';
import { C } from './src/ui/theme';

const TABS = [
  { key: 'analyze', label: 'वीडियो' },
  { key: 'library', label: 'लाइब्रेरी' },
  { key: 'mix', label: 'मिक्स' },
];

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
  const [idx, setIdx] = useState(null);          // {currentId, projects:[...]}
  const [cur, setCur] = useState(null);          // {id, project}
  const [library, setLibrary] = useState([]);
  const [drawer, setDrawer] = useState(false);
  const curRef = useRef(null);
  const idxRef = useRef(null);
  const dirty = useRef(false);
  curRef.current = cur;
  idxRef.current = idx;

  const openProject = useCallback(async (id) => {
    const p = await loadProject(id);
    p.videoMissing = !!(p.videoUri && !(await exists(p.videoUri)));
    dirty.current = false;
    setCur({ id, project: p });
  }, []);

  // पहली बार: आख़िरी खुला प्रोजेक्ट वापस आता है
  useEffect(() => {
    (async () => {
      try {
        const i = await loadIndex();
        setIdx(i);
        await openProject(i.currentId);
      } catch (e) { Alert.alert('प्रोजेक्ट नहीं खुले', e.message || String(e)); }
      try { setLibrary(await loadLibrary()); } catch (e) { /* ignore */ }
    })();
  }, [openProject]);

  // नई आवाज़ें आते ही पीछे-पीछे नापी जाती हैं (कब शुरू, सबसे तेज़ पल, चमक)
  useEffect(() => {
    if (!library.some((i) => !i.ears)) return;
    measureMissing(library).then(async (did) => { if (did) { try { setLibrary(await loadLibrary()); } catch (e) { /* ignore */ } } }).catch(() => {});
  }, [library]);

  const flush = useCallback(async () => {
    const c = curRef.current;
    if (!c || !dirty.current) return;
    dirty.current = false;
    try {
      await saveProject(c.id, c.project);
      if (idxRef.current) setIdx(await touchProject(idxRef.current, c.id));
    } catch (e) { dirty.current = true; }
  }, []);

  // हर बदलाव आधे सेकंड बाद अपने आप सेव; ऐप पीछे जाते ही तुरंत सेव
  const setProject = useCallback((fn) => {
    dirty.current = true;
    setCur((c) => (c ? Object.assign({}, c, { project: typeof fn === 'function' ? fn(c.project) : fn }) : c));
  }, []);
  useEffect(() => {
    if (!cur || !dirty.current) return undefined;
    const t = setTimeout(flush, 500);
    return () => clearTimeout(t);
  }, [cur, flush]);
  // Android 13+: पृष्ठभूमि के काम का नोटिफ़िकेशन दिखाने की अनुमति (न दें तब भी काम चलता है, बस नोटिफ़िकेशन नहीं दिखता)
  useEffect(() => {
    if (Platform.OS !== 'android' || Platform.Version < 33) return;
    PermissionsAndroid.check('android.permission.POST_NOTIFICATIONS')
      .then((ok) => (ok ? null : PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS')))
      .catch(() => {});
  }, []);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s !== 'active') flush(); });
    return () => sub.remove();
  }, [flush]);

  async function switchTo(id) {
    if (cur && id === cur.id) return;
    await flush();
    stopPreview();
    const next = await setCurrent(idx, id);
    setIdx(next);
    await openProject(id);
  }
  async function newProject() {
    await flush();
    stopPreview();
    const next = await createProject(idx);
    setIdx(next);
    await openProject(next.currentId);
    setTab('analyze');
  }
  async function rename(id, name) { setIdx(await renameProject(idx, id, name)); }
  async function remove(id) {
    const wasCurrent = cur && cur.id === id;
    if (wasCurrent) { dirty.current = false; stopPreview(); }
    const next = await deleteProject(idx, id);
    setIdx(next);
    if (wasCurrent) await openProject(next.currentId);
  }
  // वीडियो चुनने पर, अगर नाम अभी "प्रोजेक्ट 1" जैसा है तो वीडियो के नाम पर रख दो
  const onNameHint = useCallback(async (name) => {
    const i = idxRef.current, c = curRef.current;
    if (!i || !c) return;
    const pr = i.projects.find((p) => p.id === c.id);
    if (pr && isDefaultName(pr.name)) {
      const nm = String(name || '').replace(/\.[A-Za-z0-9]{2,4}$/, '').trim();
      if (nm) setIdx(await renameProject(i, c.id, nm));
    }
  }, []);

  const curName = idx && cur ? ((idx.projects.find((p) => p.id === cur.id) || {}).name || 'प्रोजेक्ट') : '';
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 6 }}>
        <TouchableOpacity onPress={() => setDrawer(true)} style={{ width: 48, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.text, fontSize: 26 }}>☰</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setDrawer(true)} style={{ flex: 1, alignItems: 'center' }}>
          <Text style={{ color: C.text, fontSize: 17, fontWeight: '800' }} numberOfLines={1}>{curName || 'Syncora'}</Text>
          <Text style={{ color: C.sub, fontSize: 11 }}>Syncora</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={newProject} disabled={!idx} style={{ width: 48, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.accent, fontSize: 30, fontWeight: '300' }}>＋</Text>
        </TouchableOpacity>
      </View>

      <View style={{ flex: 1 }}>
        {cur ? (
          <View key={cur.id} style={{ flex: 1 }}>
            <Pane active={tab === 'analyze'}>
              <AnalyzeScreen project={cur.project} setProject={setProject} library={library} projectId={cur.id} onNameHint={onNameHint} />
            </Pane>
            <Pane active={tab === 'library'}>
              <LibraryScreen library={library} setLibrary={setLibrary} />
            </Pane>
            <Pane active={tab === 'mix'}>
              <MixScreen project={cur.project} setProject={setProject} projectId={cur.id} library={library} setLibrary={setLibrary} active={tab === 'mix'} />
            </Pane>
          </View>
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={C.accent} />
            <Text style={{ color: C.sub, marginTop: 8 }}>प्रोजेक्ट खोल रहा हूँ…</Text>
          </View>
        )}
      </View>

      {/* नीचे का हिस्सा फ़ोन के नेविगेशन बटनों से ऊपर रखने के लिए insets.bottom जोड़ा है */}
      <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: C.border, backgroundColor: C.card, paddingBottom: insets.bottom }}>
        {TABS.map((t) => (
          <TouchableOpacity key={t.key} onPress={() => { stopPreview(); setTab(t.key); }} style={{ flex: 1, alignItems: 'center', paddingVertical: 14 }}>
            <Text style={{ color: tab === t.key ? C.accent : C.sub, fontWeight: '700' }}>{t.label}</Text>
            <View style={{ height: 3, width: 24, marginTop: 4, borderRadius: 2, backgroundColor: tab === t.key ? C.accent : 'transparent' }} />
          </TouchableOpacity>
        ))}
      </View>

      <ProjectDrawer
        visible={drawer} onClose={() => setDrawer(false)}
        projects={idx ? idx.projects : []} currentId={cur ? cur.id : null}
        onOpen={switchTo} onNew={newProject} onRename={rename} onDelete={remove}
      />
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
