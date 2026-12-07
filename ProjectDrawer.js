import React, { useState } from 'react';
import { View, Text, TextInput, ScrollView, Modal, TouchableOpacity, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Btn, C } from './theme';

function when(t) {
  const d = new Date(t);
  const p = (x) => String(x).padStart(2, '0');
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** बाईं तरफ़ से खुलने वाली प्रोजेक्ट सूची: खोलो, नाम बदलो, हटाओ, नया */
export default function ProjectDrawer({ visible, onClose, projects, currentId, onOpen, onNew, onRename, onDelete }) {
  const insets = useSafeAreaInsets();
  const [renId, setRenId] = useState(null);
  const [renText, setRenText] = useState('');

  function confirmDelete(p) {
    Alert.alert('प्रोजेक्ट हटाएँ?', '"' + p.name + '" और उसकी वीडियो की कॉपी, चित्र व मिक्स भी हट जाएँगे।', [
      { text: 'नहीं' },
      { text: 'हटाओ', style: 'destructive', onPress: () => onDelete(p.id) },
    ]);
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.55)' }}>
        <View style={{ width: '82%', backgroundColor: C.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8, borderRightWidth: 1, borderColor: C.border }}>
          <Text style={{ color: C.text, fontSize: 20, fontWeight: '800', paddingHorizontal: 16, paddingBottom: 8 }}>प्रोजेक्ट</Text>
          <View style={{ paddingHorizontal: 12 }}>
            <Btn label="＋ नया प्रोजेक्ट" onPress={() => { onNew(); onClose(); }} />
          </View>
          <ScrollView contentContainerStyle={{ padding: 12 }}>
            {projects.map((p) => (
              <View key={p.id} style={{
                borderWidth: 1, borderColor: p.id === currentId ? C.accent : C.border, borderRadius: 12,
                backgroundColor: C.card, padding: 12, marginBottom: 10,
              }}>
                {renId === p.id ? (
                  <View>
                    <TextInput
                      value={renText} onChangeText={setRenText} autoFocus
                      style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 8, padding: 8 }}
                    />
                    <View style={{ flexDirection: 'row' }}>
                      <Btn small label="सेव" onPress={() => { onRename(p.id, renText); setRenId(null); }} />
                      <View style={{ width: 8 }} />
                      <Btn small kind="ghost" label="रद्द" onPress={() => setRenId(null)} />
                    </View>
                  </View>
                ) : (
                  <View>
                    <TouchableOpacity onPress={() => { onOpen(p.id); onClose(); }}>
                      <Text style={{ color: C.text, fontWeight: '700', fontSize: 16 }} numberOfLines={2}>{p.name}{p.id === currentId ? '  ✓' : ''}</Text>
                      <Text style={{ color: C.sub, fontSize: 12, marginTop: 2 }}>बदला: {when(p.updatedAt)}</Text>
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', marginTop: 6 }}>
                      <Btn small kind="ghost" label="नाम बदलो" onPress={() => { setRenId(p.id); setRenText(p.name); }} />
                      <View style={{ width: 8 }} />
                      <Btn small kind="danger" label="हटाओ" onPress={() => confirmDelete(p)} />
                    </View>
                  </View>
                )}
              </View>
            ))}
          </ScrollView>
        </View>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
      </View>
    </Modal>
  );
}
