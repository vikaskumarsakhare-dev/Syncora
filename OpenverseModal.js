import React, { useEffect, useState } from 'react';
import { Modal, View, Text, TextInput, ScrollView, ActivityIndicator } from 'react-native';
import { Btn, C, Sub } from './theme';
import { searchAudio } from '../core/openverse';
import { playPreview, stopPreview } from '../native/preview';

/** Search Openverse; the person listens and picks one. `onPick(item)` does the download. */
export default function OpenverseModal({ visible, onClose, initialQuery, requestedName, onPick }) {
  const [q, setQ] = useState(initialQuery || '');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState([]);
  const [err, setErr] = useState('');
  const [commercial, setCommercial] = useState(true);

  useEffect(() => { if (visible) { setQ(initialQuery || ''); setItems([]); setErr(''); } }, [visible, initialQuery]);
  useEffect(() => () => stopPreview(), []);

  async function go() {
    if (!q.trim()) return;
    setBusy(true); setErr(''); stopPreview();
    try { setItems(await searchAudio(q.trim(), { commercialOnly: commercial })); }
    catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  }
  function close() { stopPreview(); onClose(); }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: C.bg, padding: 16, paddingTop: 40 }}>
        <Text style={{ color: C.text, fontSize: 18, fontWeight: '700' }}>Openverse में खोजें</Text>
        {requestedName ? <Sub>चाहिए: {requestedName}</Sub> : null}
        <TextInput
          value={q} onChangeText={setQ} onSubmitEditing={go} placeholder="जैसे: whoosh, soft wind"
          placeholderTextColor={C.sub}
          style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, marginVertical: 8 }}
        />
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}><Btn label="खोजो" onPress={go} /></View>
          <View style={{ width: 8 }} />
          <View style={{ flex: 1 }}>
            <Btn kind="ghost" label={commercial ? 'सिर्फ़ व्यावसायिक OK' : 'सभी licence'} onPress={() => setCommercial(!commercial)} />
          </View>
        </View>
        {busy ? <ActivityIndicator color={C.accent} style={{ margin: 10 }} /> : null}
        {err ? <Text style={{ color: C.danger, marginVertical: 6 }}>{err}</Text> : null}
        <ScrollView style={{ flex: 1 }}>
          {items.map((it) => (
            <View key={it.id} style={{ borderBottomWidth: 1, borderColor: C.border, paddingVertical: 10 }}>
              <Text style={{ color: C.text, fontWeight: '600' }}>{it.title}</Text>
              <Sub>
                {it.license || 'licence ?'}{it.durationSec ? ' · ' + Math.round(it.durationSec) + ' सेकंड' : ''}{it.creator ? ' · ' + it.creator : ''}
              </Sub>
              <View style={{ flexDirection: 'row', marginTop: 4 }}>
                <Btn small kind="ghost" label="सुनो" onPress={() => { if (!playPreview(it.url)) setErr('यह आवाज़ यहाँ सुनाई नहीं जा सकी'); }} />
                <View style={{ width: 8 }} />
                <Btn small label="इस्तेमाल करो" onPress={() => { stopPreview(); onPick(it); }} />
              </View>
            </View>
          ))}
          {!busy && !items.length && !err ? <Sub style={{ marginTop: 12 }}>खोज के नतीजे यहाँ दिखेंगे। इस्तेमाल से पहले licence ज़रूर देखें; BY वाली आवाज़ों में बनाने वाले को credit देना पड़ता है।</Sub> : null}
        </ScrollView>
        <Btn kind="ghost" label="बंद करो" onPress={close} />
      </View>
    </Modal>
  );
}
