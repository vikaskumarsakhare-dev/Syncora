import React, { useState } from 'react';
import { View, Text, TextInput, ScrollView, ActivityIndicator, Alert, Switch } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Card, H, Sub, Btn, C } from './theme';
import { parseCueSheet, resolveCues, formatTime } from '../core/cues';
import { buildMixArgs } from '../core/mixer';
import { run } from '../native/ffmpeg';
import { cacheDir, toPath } from '../native/fs';
import { pickAndAdd, addFromOpenverse } from '../native/pickers';
import { removeFromLibrary, guessType } from '../native/library';
import { playPreview, stopPreview } from '../native/preview';
import { findCandidates } from '../core/autofetch';

function Preview({ uri }) {
  const player = useVideoPlayer(uri, (pl) => { pl.loop = false; });
  return <VideoView player={player} style={{ width: '100%', height: 240, backgroundColor: '#000' }} nativeControls allowsFullscreen />;
}

function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').trim().split(/\s+/).slice(0, 4).join('_') || 'sound';
}

export default function MixScreen({ project: p, library, setLibrary }) {
  const [text, setText] = useState('');
  const [check, setCheck] = useState(null);
  const [duck, setDuck] = useState(true);
  const [normalize, setNormalize] = useState(true);
  const [phone, setPhone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState('');
  const [out, setOut] = useState(null);
  const [trim, setTrim] = useState(true);
  const [autoBusy, setAutoBusy] = useState('');
  const [autoRes, setAutoRes] = useState([]);
  const [playing, setPlaying] = useState('');

  function verify(lib) {
    const parsed = parseCueSheet(text);
    const duration = p.info ? p.info.duration : 600;
    const r = resolveCues(parsed.cues, { duration, library: lib || library });
    const seen = new Set();
    const missing = r.missing.filter((m) => { const k = m.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    setCheck({ parsed, resolved: r.resolved, missing, warnings: r.warnings });
    setErr(''); setOut(null);
  }

  async function paste() {
    const t = await Clipboard.getStringAsync();
    if (t) setText(t);
  }

  async function addFor(name, type) {
    try {
      const items = await pickAndAdd({ requestedName: name, type });
      if (items) { setLibrary(items); verify(items); }
    } catch (e) { Alert.alert('फ़ाइल नहीं जुड़ी', e.message || String(e)); }
  }

  async function copyText(t) {
    await Clipboard.setStringAsync(t);
    Alert.alert('कॉपी हो गया', t);
  }
  const readable = (name) => String(name).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_-]+/g, ' ');

  async function autoAll() {
    if (!check) return;
    const jobs = [];
    check.missing.forEach((m) => jobs.push({ name: m.name, type: m.type, spanSec: m.spanSec, search: [] }));
    (check.parsed.needs || []).forEach((nd) => {
      const nm = slug(nd.description);
      const hint = (nd.search || []).join(' ') + ' ' + nd.description;
      const type = /music|संगीत|theme|piano|strings|flute|veena|score|bgm/i.test(hint) ? 'music' : guessType(nm + ' ' + hint);
      jobs.push({ name: nm, type, search: nd.search || [], description: nd.description, isNeed: true });
    });
    if (!jobs.length) return;
    const log = [];
    let items = library;
    setAutoRes([]);
    try {
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        setAutoBusy('खोज रहा हूँ ' + (i + 1) + '/' + jobs.length + ': ' + readable(job.name));
        try {
          const cands = await findCandidates(job);
          if (!cands.length) { log.push(Object.assign({}, job, { failed: 'कुछ नहीं मिला' })); continue; }
          setAutoBusy('डाउनलोड कर रहा हूँ ' + (i + 1) + '/' + jobs.length + ': ' + cands[0].title);
          items = await addFromOpenverse(cands[0], job.name, job.type);
          const added = items[items.length - 1];
          log.push(Object.assign({}, job, { cands, idx: 0, itemId: added.id, itemUri: added.uri, fileName: added.name }));
        } catch (e) {
          log.push(Object.assign({}, job, { failed: e.message || String(e) }));
          if (/बहुत अनुरोध/.test(e.message || '')) break;
        }
      }
    } finally {
      setLibrary(items);
      setAutoRes(log);
      setAutoBusy('');
      verify(items);
    }
  }

  async function nextCandidate(i) {
    const r = autoRes[i];
    if (!r || !r.cands || r.idx + 1 >= r.cands.length) return;
    try {
      stopPreview(); setPlaying('');
      setAutoBusy('दूसरी आवाज़ लगा रहा हूँ…');
      await removeFromLibrary(r.itemId);
      const c = r.cands[r.idx + 1];
      const items = await addFromOpenverse(c, r.name, r.type);
      const added = items[items.length - 1];
      const copy = autoRes.slice();
      copy[i] = Object.assign({}, r, { idx: r.idx + 1, itemId: added.id, itemUri: added.uri, fileName: added.name });
      setLibrary(items); setAutoRes(copy); verify(items);
    } catch (e) { Alert.alert('बदला नहीं जा सका', e.message || String(e)); }
    setAutoBusy('');
  }

  function togglePlay(r) {
    if (playing === r.itemId) { stopPreview(); setPlaying(''); return; }
    const ok = playPreview(r.itemUri);
    setPlaying(ok ? r.itemId : '');
    if (!ok) Alert.alert('सुनाई नहीं जा सकी', 'यह फ़ाइल चल नहीं पाई।');
  }

  async function mix() {
    if (!p.videoPath || !p.info) { Alert.alert('पहले वीडियो चुनें', 'पहले टैब में वीडियो चुनिए।'); return; }
    if (!check || !check.resolved.length) { Alert.alert('कोई cue तैयार नहीं', 'पहले "जाँचो" दबाइए और छूटी हुई आवाज़ें जोड़िए।'); return; }
    setBusy(true); setProgress(0); setErr(''); setOut(null);
    try {
      const outUri = cacheDir + 'syncora_mix_' + Date.now() + '.mp4';
      const { args } = buildMixArgs({
        input: p.videoPath, output: toPath(outUri), duration: p.info.duration, hasAudio: p.info.hasAudio,
        cues: check.resolved, duck, normalize, phoneMode: phone, trimSilence: trim,
      });
      const res = await run(args, { durationSec: p.info.duration, onProgress: setProgress });
      if (res.ok) setOut(outUri);
      else setErr('मिक्स नहीं हो सका। आख़िरी संदेश:\n' + res.logs.split('\n').slice(-6).join('\n'));
    } catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  }

  async function saveOut() {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { Alert.alert('अनुमति चाहिए', 'गैलरी में सेव करने के लिए अनुमति दीजिए।'); return; }
      await MediaLibrary.createAssetAsync(out);
      Alert.alert('सेव हो गई', 'वीडियो गैलरी में है।');
    } catch (e) { Alert.alert('सेव नहीं हुई', e.message || String(e)); }
  }
  async function shareOut() {
    try { await Sharing.shareAsync(out, { mimeType: 'video/mp4' }); } catch (e) { Alert.alert('शेयर नहीं हुई', e.message || String(e)); }
  }

  const needs = check ? check.parsed.needs : [];
  return (
    <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 60 }}>
      <Card>
        <H>1. AI का cue sheet</H>
        <Sub>AI ने जो सूची दी है (start | end | type | file …) उसे यहाँ चिपकाइए।</Sub>
        <TextInput
          value={text} onChangeText={setText} multiline autoCapitalize="none" autoCorrect={false}
          placeholder={'0 | end | music | calm_piano.mp3 | -22 | 2/3\n12.4 | | sfx | whoosh_01.wav | -10'}
          placeholderTextColor={C.sub}
          style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, marginTop: 8, minHeight: 140, textAlignVertical: 'top', fontFamily: 'monospace', fontSize: 12 }}
        />
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}><Btn kind="ghost" label="क्लिपबोर्ड से चिपकाओ" onPress={paste} /></View>
          <View style={{ width: 8 }} />
          <View style={{ flex: 1 }}><Btn label="जाँचो" onPress={() => verify()} disabled={!text.trim()} /></View>
        </View>
      </Card>

      {check ? (
        <Card>
          <H>जाँच का नतीजा</H>
          <Sub>{check.resolved.length} cue तैयार · {check.missing.length + needs.length} आवाज़ें चाहिए · {check.parsed.errors.length} ग़लतियाँ</Sub>
          {check.parsed.errors.map((e, i) => (
            <Text key={i} style={{ color: C.danger, fontSize: 12, marginTop: 4 }}>लाइन {e.line}: {e.message}</Text>
          ))}
          {check.warnings.map((w, i) => (<Text key={'w' + i} style={{ color: C.warn, fontSize: 12, marginTop: 4 }}>{w}</Text>))}
          {check.parsed.notes.length ? (
            <View style={{ marginTop: 8 }}>
              <Text style={{ color: C.warn, fontSize: 12, fontWeight: '700' }}>AI के नोट:</Text>
              {check.parsed.notes.map((n, i) => (<Text key={'n' + i} style={{ color: C.sub, fontSize: 12 }}>• {n}</Text>))}
            </View>
          ) : null}
        </Card>
      ) : null}

      {autoRes.length ? (
        <Card>
          <H>अपने आप जुड़ीं आवाज़ें</H>
          <Sub>▶ से सुनिए। ठीक न लगे तो "दूसरी लगाओ" दबाइए।</Sub>
          {autoRes.map((r, i) => (
            <View key={r.name + i} style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontWeight: '600' }}>{r.name}</Text>
              {r.failed ? (
                <Text style={{ color: C.warn, fontSize: 12 }}>नहीं मिली: {r.failed}</Text>
              ) : (
                <View>
                  <Sub>{r.cands[r.idx].title}{r.cands[r.idx].creator ? ' · ' + r.cands[r.idx].creator : ''}{r.cands[r.idx].license ? ' · ' + r.cands[r.idx].license : ''}{r.cands[r.idx].durationSec ? ' · ' + Math.round(r.cands[r.idx].durationSec) + ' सेकंड' : ''}</Sub>
                  <View style={{ flexDirection: 'row' }}>
                    <Btn small label={playing === r.itemId ? '⏹ रोको' : '▶ सुनो'} onPress={() => togglePlay(r)} />
                    <View style={{ width: 8 }} />
                    <Btn small kind="ghost" label={'दूसरी लगाओ (' + (r.cands.length - r.idx - 1) + ' बची)'} onPress={() => nextCandidate(i)} disabled={!!autoBusy || r.idx + 1 >= r.cands.length} />
                  </View>
                </View>
              )}
            </View>
          ))}
          {autoRes.some((r) => r.isNeed && !r.failed) ? <Sub style={{ marginTop: 10 }}>"NEED" वाली आवाज़ें लाइब्रेरी में आ गई हैं, पर उनके लिए cue अभी नहीं है। वीडियो टैब से रिपोर्ट दोबारा कॉपी करके AI से नई cue sheet माँगिए।</Sub> : null}
        </Card>
      ) : null}

      {check && (check.missing.length || needs.length) ? (
        <Card>
          <H>2. ये आवाज़ें चाहिए</H>
          <Sub>फ़ाइल जोड़ेंगे तो वह इसी नाम से सेव होगी, इसलिए cue sheet में कुछ बदलना नहीं पड़ेगा।</Sub>
          <Btn label="सब आवाज़ें अपने आप खोजो (Openverse)" onPress={autoAll} disabled={!!autoBusy} />
          {autoBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{autoBusy}</Text></View>) : null}
          <Sub>ऐप आवाज़ सुन नहीं सकता, नाम, टैग और लंबाई देखकर चुनता है। इसलिए लगने के बाद सुनकर जाँचिए।</Sub>
          {check.missing.map((m) => (
            <View key={m.name} style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontWeight: '600' }}>{m.name}</Text>
              <Sub>{m.type === 'music' ? 'संगीत' : m.type === 'ambience' ? 'वातावरण' : 'SFX'} · लाइन {m.line}</Sub>
              <View style={{ flexDirection: 'row' }}>
                <Btn small label="फ़ाइल जोड़ो" onPress={() => addFor(m.name, m.type)} />
                <View style={{ width: 8 }} />
                <Btn small kind="ghost" label="नाम कॉपी करो" onPress={() => copyText(readable(m.name))} />
              </View>
            </View>
          ))}
          {needs.map((n, i) => (
            <View key={'need' + i} style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontWeight: '600' }}>{n.description}</Text>
              <Sub>{n.search.length ? 'खोज के शब्द: ' + n.search.join(', ') : 'AI को यह आवाज़ लाइब्रेरी में नहीं मिली'}</Sub>
              <View style={{ flexDirection: 'row' }}>
                <Btn small label="फ़ाइल जोड़ो" onPress={() => addFor(slug(n.description))} />
                <View style={{ width: 8 }} />
                <Btn small kind="ghost" label="खोज शब्द कॉपी करो" onPress={() => copyText(n.search.length ? n.search.join(' ') : n.description)} />
              </View>
            </View>
          ))}
          {needs.length ? <Sub style={{ marginTop: 10 }}>इन "NEED" आवाज़ों के लिए AI ने अभी cue नहीं लिखी। इन्हें जोड़कर रिपोर्ट दोबारा कॉपी करें और AI से नई cue sheet माँगें।</Sub> : null}
        </Card>
      ) : null}

      <Card>
        <H>3. मिक्स</H>
        <Row label="आवाज़ आने पर संगीत अपने आप धीमा" value={duck} onChange={setDuck} />
        <Row label="कुल आवाज़ बराबर करो (-16 LUFS)" value={normalize} onChange={setNormalize} />
        <Row label="फ़ोन के स्पीकर के लिए मिक्स" value={phone} onChange={setPhone} />
        <Row label="फ़ाइल की शुरुआत की चुप्पी अपने आप काटो" value={trim} onChange={setTrim} />
        <Btn label="मिक्स बनाओ" onPress={mix} disabled={busy || !check || !check.resolved.length || !p.info} />
        {!p.info ? <Sub>पहले "वीडियो" टैब में वीडियो चुनिए।</Sub> : null}
        {busy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8 }}>बन रहा है… {Math.round(progress * 100)}%</Text></View>) : null}
        {err ? <Text style={{ color: C.danger, marginTop: 8, fontSize: 12 }}>{err}</Text> : null}
        <Sub style={{ marginTop: 6 }}>वीडियो दोबारा encode नहीं होती, सिर्फ़ आवाज़ बदलती है, इसलिए तस्वीर की क्वालिटी वही रहती है।</Sub>
      </Card>

      {out ? (
        <Card>
          <H>तैयार वीडियो</H>
          <Preview uri={out} />
          <Sub style={{ marginTop: 6 }}>पूरी सुनकर जाँचिए। कहीं आवाज़ ज़्यादा या कम लगे तो cue sheet की उस लाइन का volume बदलकर दोबारा मिक्स करें।</Sub>
          <Btn label="गैलरी में सेव करो" onPress={saveOut} />
          <Btn kind="ghost" label="शेयर करो" onPress={shareOut} />
        </Card>
      ) : null}
    </ScrollView>
  );
}

function Row({ label, value, onChange }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 }}>
      <Text style={{ color: C.text, flex: 1, paddingRight: 10 }}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.accent2 }} />
    </View>
  );
}
