import React, { useState } from 'react';
import { View, Text, TextInput, ScrollView, ActivityIndicator, Alert } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import * as BG from '../native/background';
import * as Clipboard from 'expo-clipboard';
import * as MediaLibrary from 'expo-media-library';
import { Card, H, Sub, Btn, Chip, C } from './theme';
import ContactSheets from './ContactSheets';
import { probe } from '../native/ffmpeg';
import { toPath, remove } from '../native/fs';
import { extOf } from '../native/library';
import { copyIntoProject, DEFAULT_MIX } from '../native/projects';
import { analyzeVideo, extractFrames } from '../native/media';
import { sheetLayout } from '../core/analysis';
import { formatTime } from '../core/cues';
import { UNIVERSES } from '../core/universes';
import { buildFullMessage } from '../core/prompt';
import { reportFromProject } from '../core/project';

export default function AnalyzeScreen({ project: p, setProject, library, projectId, onNameHint }) {
  const [busy, setBusy] = useState('');
  const [sheetFrames, setSheetFrames] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [dense, setDense] = useState(true); // हर 2 सेकंड पर तस्वीर (आवाज़-तस्वीर मिलान बेहतर)
  const patch = (x) => setProject((old) => Object.assign({}, old, x));

  // फ़ाइल से चुनना
  async function pickVideo() {
    try {
      // copyToCacheDirectory: false, क्योंकि cache को Android कभी भी मिटा देता है
      const res = await DocumentPicker.getDocumentAsync({ type: 'video/*', copyToCacheDirectory: false });
      if (res.canceled || !res.assets || !res.assets.length) return;
      await useVideo(res.assets[0].uri, res.assets[0].name);
    } catch (e) {
      setBusy('');
      Alert.alert('वीडियो नहीं खुली', e.message || String(e));
    }
  }
  // गैलरी से चुनना
  async function pickFromGallery() {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsEditing: false, quality: 1 });
      if (res.canceled || !res.assets || !res.assets.length) return;
      const a = res.assets[0];
      await useVideo(a.uri, a.fileName || ('gallery_video' + (extOf(a.uri) || '.mp4')));
    } catch (e) {
      setBusy('');
      Alert.alert('गैलरी से वीडियो नहीं आई', e.message || String(e));
    }
  }
  function useVideo(...a) { return BG.keepAlive('वीडियो रखी जा रही है', () => useVideoImpl(...a)); }
  async function useVideoImpl(uri, name) {
    try {
      setBusy('वीडियो प्रोजेक्ट में रख रहा हूँ… (बड़ी हो तो कुछ देर लगेगी)');
      const dest = await copyIntoProject(projectId, uri, 'video' + (extOf(name) || '.mp4'));
      if (p.videoUri && p.videoUri !== dest) await remove(p.videoUri);
      setBusy('वीडियो पढ़ रहा हूँ…');
      const path = toPath(dest);
      const info = await probe(path);
      if (p.mix && p.mix.outUri) await remove(p.mix.outUri);
      if (p.mix && p.mix.renderUri) await remove(p.mix.renderUri);
      setProject((old) => Object.assign({}, old, {
        videoUri: dest, videoPath: path, fileName: name, info, analysis: null, sheets: null, sheetTimes: null, notes: {},
        videoMissing: false, mix: Object.assign({}, DEFAULT_MIX, old.mix || {}, { outUri: null, autoRes: [], renderUri: null, renderLabel: '', syncSheets: null, reportText: '', reportFlags: 0, reportRows: null, prevFlags: null }),
      }));
      if (onNameHint) onNameHint(name);
    } catch (e) {
      Alert.alert('वीडियो नहीं खुली', e.message || String(e));
    }
    setBusy('');
  }

  function analyze(...a) { return BG.keepAlive('वीडियो का विश्लेषण हो रहा है', () => analyzeImpl(...a)); }
  async function analyzeImpl() {
    try {
      const an = await analyzeVideo(p.videoPath, p.info, setBusy, dense ? { every: 2, maxFrames: 160 } : { every: 4, maxFrames: 100 });
      setBusy('तस्वीरें निकाल रहा हूँ…');
      const frames = await extractFrames(p.videoUri, an.frameTimes, (i, n) => setBusy('तस्वीरें निकाल रहा हूँ… ' + i + '/' + n));
      if (!frames.length) throw new Error('कोई फ्रेम नहीं निकला');
      patch({ analysis: an, sheets: null, sheetTimes: null });
      setBusy('चित्र (contact sheet) बना रहा हूँ…');
      setSheetFrames(frames);
    } catch (e) {
      setBusy('');
      Alert.alert('विश्लेषण नहीं हो सका', e.message || String(e));
    }
  }

  async function sheetsDone(uris, times) {
    try {
      // चित्र भी प्रोजेक्ट में रखो (cache मिट सकता है)
      const saved = [];
      for (let i = 0; i < uris.length; i++) saved.push(await copyIntoProject(projectId, uris[i], 'sheet_' + (i + 1) + '.jpg'));
      patch({ sheets: saved, sheetTimes: times });
    } catch (e) {
      patch({ sheets: uris, sheetTimes: times });
    }
    setSheetFrames(null);
    setBusy('');
  }
  function sheetsFailed(e) {
    setSheetFrames(null);
    setBusy('');
    Alert.alert('चित्र नहीं बन सके', (e && e.message) || String(e));
  }

  async function copyMessage() {
    const report = reportFromProject(p, library);
    await Clipboard.setStringAsync(buildFullMessage(p.universe, p.themeNote, report));
    Alert.alert('कॉपी हो गया', 'अब इसे अपने AI में चिपकाइए और साथ में सेव किए हुए चित्र जोड़िए।');
  }

  async function saveSheets() {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { Alert.alert('अनुमति चाहिए', 'चित्र गैलरी में सेव करने के लिए अनुमति दीजिए।'); return; }
      for (const uri of p.sheets) await MediaLibrary.createAssetAsync(uri);
      Alert.alert('सेव हो गए', p.sheets.length + ' चित्र गैलरी में हैं। Sheet 1 पहले सेव हुई है, इसी क्रम में AI को दें।');
    } catch (e) {
      Alert.alert('सेव नहीं हुए', e.message || String(e));
    }
  }

  const an = p.analysis;
  const scenesShown = an ? (showAll ? an.scenes : an.scenes.slice(0, 8)) : [];

  return (
    <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 60 }}>
      <Card>
        <H>1. वीडियो चुनें</H>
        <Btn label={p.fileName ? 'गैलरी से दूसरी वीडियो चुनें' : 'गैलरी से वीडियो चुनें'} onPress={pickFromGallery} disabled={!!busy} />
        <Btn kind="ghost" label={p.fileName ? 'फ़ाइल से दूसरी वीडियो चुनें' : 'फ़ाइल से वीडियो चुनें'} onPress={pickVideo} disabled={!!busy} />
        {p.videoMissing ? <Text style={{ color: C.danger, marginTop: 6 }}>इस प्रोजेक्ट की वीडियो फ़ाइल नहीं मिली। दोबारा चुनिए।</Text> : null}
        {p.info ? (
          <Sub>
            {p.fileName}{'\n'}लंबाई {formatTime(p.info.duration)} · {p.info.width}×{p.info.height} · {p.info.hasAudio ? 'आवाज़ है' : 'आवाज़ नहीं'}
          </Sub>
        ) : null}
      </Card>

      <Card>
        <H>2. वीडियो किस तरह की है?</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {Object.keys(UNIVERSES).map((k) => (
            <Chip key={k} label={UNIVERSES[k].label} active={p.universe === k} onPress={() => patch({ universe: k })} />
          ))}
        </View>
        <Sub>{UNIVERSES[p.universe].hi}</Sub>
        <TextInput
          value={p.themeNote} onChangeText={(t) => patch({ themeNote: t })}
          placeholder="अपनी थीम (वैकल्पिक), जैसे: पेपर-कट, प्राकृतिक आवाज़ें"
          placeholderTextColor={C.sub}
          style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, marginTop: 8 }}
        />
      </Card>

      <Card>
        <H>3. बोले हुए शब्द (transcript)</H>
        <Sub>यह ऐप अभी transcript अपने आप नहीं बनाता। किसी भी speech-to-text से बनाकर यहाँ चिपकाइए। समय के साथ हो तो बेहतर, पर ज़रूरी नहीं। बिना बोल की वीडियो में खाली छोड़ दें।</Sub>
        <TextInput
          value={p.transcript} onChangeText={(t) => patch({ transcript: t })} multiline
          placeholder="[00:00:05] यह गाँव कभी हरा-भरा था…" placeholderTextColor={C.sub}
          style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, marginTop: 8, minHeight: 90, textAlignVertical: 'top' }}
        />
      </Card>

      <Card>
        <H>4. विश्लेषण</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          <Chip label="हर 2 सेकंड पर तस्वीर (बेहतर मिलान)" active={dense} onPress={() => setDense(true)} />
          <Chip label="हर 4 सेकंड (कम चित्र)" active={!dense} onPress={() => setDense(false)} />
        </View>
        <Sub>जितनी ज़्यादा तस्वीरें, AI को उतना सही पता चलता है कि कौन सी चीज़ कब दिखी। 2 सेकंड पर चित्र ज़्यादा बनेंगे और समय थोड़ा ज़्यादा लगेगा।</Sub>
        <Btn label="विश्लेषण शुरू करो" onPress={analyze} disabled={!p.info || !!busy} />
        {busy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{busy}</Text></View>) : null}
      </Card>

      {an ? (
        <Card>
          <H>नतीजा</H>
          <Sub>
            {an.scenes.length} दृश्य · {an.cuts.length} कट · {an.silences.length} चुप्पी के हिस्से{p.sheets ? ' · ' + p.sheets.length + ' चित्र तैयार' : ''}
            {'\n'}गति के लेबल अंदाज़े हैं (तस्वीर कितनी बदली), असली समझ नहीं। जहाँ AI को ग़लती लगे वहाँ नीचे एक पंक्ति का नोट लिखिए।
          </Sub>
          {scenesShown.map((s) => (
            <View key={s.index} style={{ marginTop: 8 }}>
              <Text style={{ color: C.text, fontSize: 13 }}>
                #{s.index} · {formatTime(s.start)}–{formatTime(s.end)} · गति: {s.motionLabel}
              </Text>
              <TextInput
                value={(p.notes && p.notes[s.index]) || ''}
                onChangeText={(t) => patch({ notes: Object.assign({}, p.notes, { [s.index]: t }) })}
                placeholder="नोट, जैसे: ट्रेन रुकी है" placeholderTextColor={C.sub}
                style={{ color: C.text, borderBottomWidth: 1, borderColor: C.border, paddingVertical: 4 }}
              />
            </View>
          ))}
          {an.scenes.length > 8 ? <Btn small kind="ghost" label={showAll ? 'कम दिखाओ' : 'सभी ' + an.scenes.length + ' दृश्य दिखाओ'} onPress={() => setShowAll(!showAll)} /> : null}
        </Card>
      ) : null}

      {an && p.sheets ? (
        <Card>
          <H>AI को भेजें</H>
          <Sub>पहले चित्र गैलरी में सेव करें, फिर संदेश कॉपी करें। AI में पहले चित्र जोड़िए, फिर संदेश चिपकाइए।</Sub>
          <Btn label="चित्र गैलरी में सेव करो" onPress={saveSheets} />
          {p.sheets.map((u, i) => (<Btn key={u} kind="ghost" small label={'चित्र ' + (i + 1) + ' सीधे शेयर करो (AI ऐप में)'} onPress={() => Sharing.shareAsync(u, { mimeType: 'image/jpeg' }).catch((e) => Alert.alert('शेयर नहीं हुआ', e.message || String(e)))} />))}
          <Btn label="रिपोर्ट + निर्देश कॉपी करो" onPress={copyMessage} />
          <Sub>लाइब्रेरी की फ़ाइलों के नाम भी रिपोर्ट में जाते हैं। लाइब्रेरी बदलें तो संदेश दोबारा कॉपी करें।</Sub>
        </Card>
      ) : null}

      {sheetFrames ? <ContactSheets frames={sheetFrames} onDone={sheetsDone} onError={sheetsFailed} /> : null}
    </ScrollView>
  );
}
