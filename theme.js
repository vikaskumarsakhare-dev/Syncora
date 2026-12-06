import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export const C = {
  bg: '#0B0E1A', card: '#151A2E', border: '#262D4A', text: '#EAF0FF', sub: '#9AA6C8',
  accent: '#35E0C2', accent2: '#7C5CFF', danger: '#FF6B7A', warn: '#FFC857', ok: '#5BE38A',
};

export function Card({ children, style }) {
  return <View style={[s.card, style]}>{children}</View>;
}
export function H({ children }) {
  return <Text style={s.h}>{children}</Text>;
}
export function Sub({ children, style }) {
  return <Text style={[s.sub, style]}>{children}</Text>;
}
export function Btn({ label, onPress, kind, disabled, small }) {
  const bg = kind === 'ghost' ? 'transparent' : kind === 'danger' ? C.danger : C.accent;
  const color = kind === 'ghost' ? C.accent : '#04201B';
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.8}
      style={[s.btn, small && s.btnSmall, { backgroundColor: bg, opacity: disabled ? 0.4 : 1 },
        kind === 'ghost' && { borderWidth: 1, borderColor: C.accent }]}
    >
      <Text style={[s.btnText, small && { fontSize: 13 }, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
}
export function Chip({ label, active, onPress }) {
  return (
    <TouchableOpacity onPress={onPress} style={[s.chip, active && { backgroundColor: C.accent2, borderColor: C.accent2 }]}>
      <Text style={{ color: active ? '#fff' : C.sub, fontSize: 13 }}>{label}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14, marginBottom: 12 },
  h: { color: C.text, fontSize: 17, fontWeight: '700', marginBottom: 6 },
  sub: { color: C.sub, fontSize: 13, lineHeight: 19 },
  btn: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center', marginVertical: 4 },
  btnSmall: { paddingVertical: 7, paddingHorizontal: 12 },
  btnText: { fontWeight: '700', fontSize: 15 },
  chip: { borderWidth: 1, borderColor: C.border, borderRadius: 20, paddingVertical: 6, paddingHorizontal: 12, marginRight: 8, marginBottom: 8 },
});
