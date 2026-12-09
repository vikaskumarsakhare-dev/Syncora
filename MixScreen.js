import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, ScrollView, ActivityIndicator, Alert, Switch } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Card, H, Sub, Btn, Chip, C } from './theme';
import FolderCard from './FolderCard';
import { parseCueSheet, resolveCues, shiftCueLine, formatTime } from '../core/cues';
import { SIZES, ENCODERS, buildRenderArgs, targetSize } from '../core/render';
import { pickSyncRows, frameTimes, buildWavePicArgs, buildSyncMessage } from '../core/sync';
import SyncSheets from './SyncSheets';
import { extractFrames } from '../native/media';
import { buildMixArgs } from '../core/mixer';
import { findCandidates } from '../core/autofetch';
import { run } from '../native/ffmpeg';
import { toPath, remove, cacheDir } from '../native/fs';
import { DEFAULT_MIX, projectDir, copyIntoProject } from '../native/projects';
import { pickAndAdd, addFromOpenverse } from '../native/pickers';
import { loadLibrary, removeFromLibrary, guessType, stageCues } from '../native/library';
import { playPreview, stopPreview } from '../native/preview';
import { generatorFor, generateToLibrary } from '../native/synthNative';

function Player({ uri, active, seek }) {
  const player = useVideoPlayer(uri, (pl) => { pl.loop = false; });
  // "▶ देखो" दबाने पर वीडियो उसी समय से चलने लगे
  useEffect(() => {
    if (!seek || !seek.n) return;
    try { player.currentTime = seek.t; player.play(); } catch (e) { /* ignore */ }
  }, [seek && seek.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // दूसरे टैब पर जाते ही वीडियो रुक जाए
  useEffect(() => { if (!active) { try { player.pause(); } catch (e) { /* ignore */ } } }, [active, player]);
  return <VideoView player={player} style={{ width: '100%', height: 230, backgroundColor: '#000' }} nativeControls allowsFullscreen />;
}

function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').trim().split(/\s+/).slice(0, 4).join('_') || 'sound';
}
const readable = (name) => String(name).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_-]+/g, ' ');
const TYPE_HI = { music: 'संगीत', ambience: 'वातावरण', sfx: 'SFX' };

function computeCheck(text, p, lib) {
  const parsed = parseCueSheet(text);
  const duration = p.info ? p.info.duration : 600;
  const r = resolveCues(parsed.cues, { duration, library: lib });
  const seen = new Set();
  const missing = r.missing.filter((m) => { const k = m.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  const seenF = new Set();
  const found = r.resolved.filter((c) => { const k = c.fileName.toLowerCase(); if (seenF.has(k)) return false; seenF.add(k); return true; });
  return { parsed, resolved: r.resolved, missing, found, warnings: r.warnings };
}

export default function MixScreen({ project: p, setProject, projectId, library, setLibrary, active }) {
  // cue sheet, स्विच, मिक्स की हुई वीडियो और अपने आप जुड़ी आवाज़ें प्रोजेक्ट में सेव रहती हैं
  const M = Object.assign({}, DEFAULT_MIX, p.mix || {});
  const setM = (patch) => setProject((old) => Object.assign({}, old, { mix: Object.assign({}, DEFAULT_MIX, old.mix || {}, patch) }));
  const text = M.text, duck = M.duck, normalize = M.normalize, phone = M.phone, trim = M.trim;
  const out = M.outUri, showMixed = M.showMixed, autoRes = M.autoRes || [];
  const setDuck = (v) => setM({ duck: v });
  const setNormalize = (v) => setM({ normalize: v });
  const setPhone = (v) => setM({ phone: v });
  const setTrim = (v) => setM({ trim: v });
  const setShowMixed = (v) => setM({ showMixed: v });
  const setAutoRes = (v) => setM({ autoRes: v });
  const markChecked = () => setM({ checked: true });
  const check = useMemo(
    () => (M.checked && M.text.trim() ? computeCheck(M.text, p, library) : null),
    [M.checked, M.text, library, p.info], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState('');
  const [autoBusy, setAutoBusy] = useState('');
  const [working, setWorking] = useState('');
  const [playing, setPlaying] = useState('');
  const [seek, setSeek] = useState(null);
  const scrollRef = useRef(null);
  const [syncBusy, setSyncBusy] = useState('');
  const [syncRows, setSyncRows] = useState(null);
  const [rBusy, setRBusy] = useState(false);
  const [rProg, setRProg] = useState(0);
  const [rErr, setRErr] = useState('');

  // "जाँचो": पहले फ़ोल्डर दोबारा पढ़ता है, फिर मिलान करता है
  async function recheck() {
    try {
      setLibrary(await loadLibrary());
      setErr('');
      markChecked();
    } catch (e) { Alert.alert('जाँच नहीं हो सकी', e.message || String(e)); }
  }

  async function paste() {
    const t = await Clipboard.getStringAsync();
    if (t) setM({ text: t, checked: false });
  }

  async function addFor(name, type) {
    try {
      const items = await pickAndAdd({ requestedName: name, type });
      if (items) { setLibrary(items); markChecked(); }
    } catch (e) { Alert.alert('फ़ाइल नहीं जुड़ी', e.message || String(e)); }
  }

  async function copyText(t) {
    await Clipboard.setStringAsync(t);
    Alert.alert('कॉपी हो गया', t);
  }


  // ऐप खुद बना सकता है: SYNTH:… वाली आवाज़ें और SCORE वाला संगीत (बिना इंटरनेट)
  function generable(chk) {
    return chk.missing.map((m) => ({ m, gen: generatorFor(m.name, chk.parsed.scores) })).filter((x) => x.gen);
  }
  async function generateAll(startItems) {
    let items = startItems;
    const chk = computeCheck(text, p, items);
    const list = generable(chk);
    const done = {};
    for (let i = 0; i < list.length; i++) {
      const { m, gen } = list[i];
      if (done[m.name.toLowerCase()]) continue;
      done[m.name.toLowerCase()] = 1;
      setWorking(m.name);
      setAutoBusy('बना रहा हूँ ' + (i + 1) + '/' + list.length + ': ' + readable(m.name));
      try { items = await generateToLibrary(m.name, m.type, gen); setLibrary(items); }
      catch (e) { Alert.alert('बन नहीं सकी: ' + readable(m.name), e.message || String(e)); }
    }
    setWorking(''); setAutoBusy('');
    return items;
  }
  async function makeGenerated() {
    stopPreview();
    try {
      let items = await loadLibrary();
      items = await generateAll(items);
      setLibrary(items);
      markChecked();
    } catch (e) { setWorking(''); setAutoBusy(''); Alert.alert('नहीं बन सकीं', e.message || String(e)); }
  }

  // हर आवाज़ मिलते ही सूची में ✓ लग जाता है; पूरे इंतज़ार की ज़रूरत नहीं
  async function autoAll() {
    if (!text.trim()) return;
    stopPreview();
    setAutoRes([]);
    let items;
    try { items = await loadLibrary(); setLibrary(items); } catch (e) { items = library; }
    try { items = await generateAll(items); } catch (e) { /* आगे Openverse से कोशिश होगी */ }
    const first = computeCheck(text, p, items);
    const jobs = [];
    first.missing.forEach((m) => jobs.push({ name: m.name, type: m.type, spanSec: m.spanSec, search: [] }));
    (first.parsed.needs || []).forEach((nd) => {
      const nm = slug(nd.description);
      const hint = (nd.search || []).join(' ') + ' ' + nd.description;
      const type = /music|संगीत|theme|piano|strings|flute|veena|score|bgm/i.test(hint) ? 'music' : guessType(nm + ' ' + hint);
      jobs.push({ name: nm, type, search: nd.search || [], description: nd.description, isNeed: true });
    });
    if (!jobs.length) { setAutoBusy(''); return; }
    const log = [];
    try {
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        setWorking(job.name);
        setAutoBusy('खोज रहा हूँ ' + (i + 1) + '/' + jobs.length + ': ' + readable(job.name));
        try {
          const cands = await findCandidates(job);
          if (!cands.length) { log.push(Object.assign({}, job, { failed: 'कुछ नहीं मिला' })); setAutoRes(log.slice()); continue; }
          setAutoBusy('डाउनलोड कर रहा हूँ ' + (i + 1) + '/' + jobs.length + ': ' + cands[0].title);
          items = await addFromOpenverse(cands[0], job.name, job.type);
          const added = items.added;
          log.push(Object.assign({}, job, { cands, idx: 0, itemId: added ? added.id : null, itemUri: added ? added.uri : null, fileName: added ? added.name : job.name }));
          setLibrary(items);
          setAutoRes(log.slice());
        } catch (e) {
          log.push(Object.assign({}, job, { failed: e.message || String(e) }));
          setAutoRes(log.slice());
          if (/बहुत अनुरोध/.test(e.message || '')) break;
        }
      }
    } finally {
      setWorking('');
      setAutoBusy('');
    }
  }

  async function nextCandidate(i) {
    const r = autoRes[i];
    if (!r || !r.cands || r.idx + 1 >= r.cands.length || !r.itemId) return;
    try {
      stopPreview();
      setAutoBusy('दूसरी आवाज़ लगा रहा हूँ…');
      await removeFromLibrary(r.itemId);
      const c = r.cands[r.idx + 1];
      const items = await addFromOpenverse(c, r.name, r.type);
      const added = items.added;
      const copy = autoRes.slice();
      copy[i] = Object.assign({}, r, { idx: r.idx + 1, itemId: added ? added.id : null, itemUri: added ? added.uri : null, fileName: added ? added.name : r.name });
      setLibrary(items); setAutoRes(copy);
    } catch (e) { Alert.alert('बदला नहीं जा सका', e.message || String(e)); }
    setAutoBusy('');
  }

  function togglePlay(r) {
    if (playing === r.itemId) { stopPreview(); return; }
    const ok = playPreview(r.itemUri, () => setPlaying(''));
    setPlaying(ok ? r.itemId : '');
    if (!ok) Alert.alert('सुनाई नहीं जा सकी', 'यह फ़ाइल चल नहीं पाई।');
  }

  async function mix() {
    if (!p.videoPath || !p.info || p.videoMissing) { Alert.alert('पहले वीडियो चुनें', 'पहले टैब में वीडियो चुनिए।'); return; }
    if (!check || !check.resolved.length) { Alert.alert('कोई आवाज़ तैयार नहीं', 'कम से कम एक आवाज़ मिलनी चाहिए। "जाँचो" दबाइए और आवाज़ें जोड़िए।'); return; }
    stopPreview();
    setBusy(true); setProgress(0); setErr('');
    try {
      const outUri = projectDir(projectId) + 'mix_' + Date.now() + '.mp4';
      const cues = await stageCues(check.resolved); // सिर्फ़ मिली हुई आवाज़ें; जो नहीं मिलीं वे छूट जाती हैं
      const { args } = buildMixArgs({
        input: p.videoPath, output: toPath(outUri), duration: p.info.duration, hasAudio: p.info.hasAudio,
        cues, duck, normalize, phoneMode: phone, trimSilence: trim,
      });
      const res = await run(args, { durationSec: p.info.duration, onProgress: setProgress });
      if (res.ok) {
        if (M.outUri && M.outUri !== outUri) await remove(M.outUri);
        if (M.renderUri) await remove(M.renderUri); // पुराना रेंडर नई मिक्स से मेल नहीं खाता
        setM({ outUri, showMixed: true, renderUri: null, renderLabel: '' });
      }
      else setErr('मिक्स नहीं हो सका। आख़िरी संदेश:\n' + res.logs.split('\n').slice(-6).join('\n'));
    } catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  }

  async function saveFile(uri) {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { Alert.alert('अनुमति चाहिए', 'गैलरी में सेव करने के लिए अनुमति दीजिए।'); return; }
      await MediaLibrary.createAssetAsync(uri);
      Alert.alert('सेव हो गई', 'वीडियो गैलरी में है।');
    } catch (e) { Alert.alert('सेव नहीं हुई', e.message || String(e)); }
  }
  async function shareFile(uri) {
    try { await Sharing.shareAsync(uri, { mimeType: 'video/mp4' }); } catch (e) { Alert.alert('शेयर नहीं हुई', e.message || String(e)); }
  }
  const saveOut = () => saveFile(out);
  const shareOut = () => shareFile(out);


  // ---- cue का समय थोड़ा आगे/पीछे करना ----
  const step = M.nudge || 0.25;
  function nudge(line, dir) {
    setM({ text: shiftCueLine(M.text, line, dir * step), syncSheets: null });
  }
  function watch(t) {
    setSeek({ t: Math.max(0, t - 1), n: Date.now() });
    if (scrollRef.current) scrollRef.current.scrollTo({ y: 0, animated: true });
  }

  // ---- sync-check चित्र: हर आवाज़ के लिए 3 फ्रेम + तरंग ----
  async function makeSync() {
    if (!check || !p.info || p.videoMissing) return;
    const sfx = check.resolved.filter((c) => c.type === 'sfx');
    if (!sfx.length) { Alert.alert('कोई SFX नहीं', 'जाँचने के लिए कम से कम एक SFX cue चाहिए।'); return; }
    stopPreview();
    const wav = cacheDir + 'syncora_sfxonly.wav';
    try {
      setSyncBusy('SFX की तरंग बना रहा हूँ…');
      const cues = await stageCues(sfx);
      const { args } = buildMixArgs({
        input: p.videoPath, output: toPath(wav), duration: p.info.duration, hasAudio: false,
        duck: false, normalize: false, trimSilence: trim, cues, audioOnly: true,
      });
      const r = await run(args, { durationSec: p.info.duration });
      if (!r.ok) throw new Error('तरंग नहीं बन सकी: ' + r.logs.split('\n').slice(-3).join(' '));
      const picks = pickSyncRows(sfx, M.text.split(/\r?\n/), p.info.duration, 36);
      const rows = [];
      for (let i = 0; i < picks.length; i++) {
        const pk = picks[i];
        setSyncBusy('चित्र बना रहा हूँ ' + (i + 1) + '/' + picks.length + '…');
        const frames = await extractFrames(p.videoUri, frameTimes(pk.t, p.info.duration));
        if (frames.length < 3) continue;
        const png = cacheDir + 'syncora_w' + pk.n + '.png';
        const rw = await run(buildWavePicArgs(toPath(wav), pk.t, toPath(png), 960, 80));
        rows.push(Object.assign({}, pk, { frames, wave: rw.ok ? png : null }));
      }
      if (!rows.length) throw new Error('कोई चित्र नहीं बन सका');
      setSyncBusy('चित्र जोड़ रहा हूँ…');
      setSyncRows(rows);
    } catch (e) {
      setSyncBusy('');
      Alert.alert('जाँच के चित्र नहीं बने', e.message || String(e));
    }
    await remove(wav);
  }
  async function syncDone(uris) {
    const rows = syncRows || [];
    try {
      const saved = [];
      for (let i = 0; i < uris.length; i++) saved.push(await copyIntoProject(projectId, uris[i], 'sync_' + (i + 1) + '.jpg'));
      setM({ syncSheets: saved, syncMsg: buildSyncMessage(rows, p.fileName || 'video') });
    } catch (e) { Alert.alert('चित्र सेव नहीं हुए', e.message || String(e)); }
    for (const r of rows) if (r.wave) await remove(r.wave);
    setSyncRows(null); setSyncBusy('');
  }
  function syncFailed(e) {
    setSyncRows(null); setSyncBusy('');
    Alert.alert('चित्र नहीं बन सके', (e && e.message) || String(e));
  }
  async function saveSync() {
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { Alert.alert('अनुमति चाहिए', 'चित्र गैलरी में सेव करने के लिए अनुमति दीजिए।'); return; }
      for (const u of M.syncSheets) await MediaLibrary.createAssetAsync(u);
      Alert.alert('सेव हो गए', M.syncSheets.length + ' चित्र गैलरी में हैं। इसी क्रम में AI को दीजिए।');
    } catch (e) { Alert.alert('सेव नहीं हुए', e.message || String(e)); }
  }
  async function copySyncMsg() {
    await Clipboard.setStringAsync(M.syncMsg || '');
    Alert.alert('कॉपी हो गया', 'AI में पहले चित्र जोड़िए, फिर यह संदेश चिपकाइए। जवाब में जो सुधरी लाइनें आएँ उन्हें ऊपर cue sheet में बदल दीजिए।');
  }

  // ---- रेंडर: चुने हुए साइज़ और fps में MP4 ----
  const rSize = M.rSize || '1080';
  const rFps = M.rFps === undefined ? 30 : M.rFps;
  const sizeInfo = SIZES.find((k) => k.key === rSize) || SIZES[1];
  const target = p.info && p.info.width ? targetSize(p.info.width, p.info.height, sizeInfo.short) : null;
  const upscale = !!(p.info && p.info.width && Math.min(p.info.width, p.info.height) < sizeInfo.short - 2);
  async function render() {
    if (!out || !p.info) return;
    stopPreview();
    setRBusy(true); setRProg(0); setRErr('');
    const dest = projectDir(projectId) + 'render_' + sizeInfo.label + '_' + (rFps || 'orig') + '.mp4';
    let ok = false, used = '', last = '', res = null;
    try {
      for (const enc of ENCODERS) {
        await remove(dest);
        res = buildRenderArgs({
          input: toPath(out), output: toPath(dest), srcW: p.info.width, srcH: p.info.height, srcFps: p.info.fps,
          short: sizeInfo.short, fps: rFps || null, encoder: enc, hasAudio: p.info.hasAudio,
        });
        const r = await run(res.args, { durationSec: p.info.duration, onProgress: setRProg });
        if (r.ok) { ok = true; used = enc; break; }
        last = r.logs.split('\n').slice(-5).join('\n');
        setRProg(0);
      }
      if (ok) {
        if (M.renderUri && M.renderUri !== dest) await remove(M.renderUri);
        setM({ renderUri: dest, renderLabel: sizeInfo.label + ' · ' + res.width + '×' + res.height + ' · ' + Math.round(res.fps * 100) / 100 + ' fps · ' + (used === 'h264_mediacodec' ? 'H.264' : 'MPEG-4') });
      } else setRErr('रेंडर नहीं हो सका। आख़िरी संदेश:\n' + last);
    } catch (e) { setRErr(e.message || String(e)); }
    setRBusy(false);
  }

  const needs = check ? check.parsed.needs : [];
  const total = check ? check.resolved.length + check.missing.length : 0;
  const shownUri = out && showMixed ? out : p.videoUri;
  return (
    <ScrollView ref={scrollRef} contentContainerStyle={{ padding: 14, paddingBottom: 60 }}>
      <Card>
        <H>वीडियो</H>
        {shownUri ? (
          <View>
            <Player key={shownUri} uri={shownUri} active={!!active} seek={seek} />
            {out ? (
              <View style={{ flexDirection: 'row', marginTop: 8 }}>
                <Chip label="मिक्स की हुई" active={showMixed} onPress={() => setShowMixed(true)} />
                <Chip label="मूल वीडियो" active={!showMixed} onPress={() => setShowMixed(false)} />
              </View>
            ) : <Sub style={{ marginTop: 6 }}>अभी मूल वीडियो है। मिक्स बनने पर यहीं मिक्स की हुई वीडियो चलेगी। फुल स्क्रीन के लिए प्लेयर का बटन दबाइए।</Sub>}
          </View>
        ) : <Sub>पहले "वीडियो" टैब में वीडियो चुनिए।</Sub>}
      </Card>

      <Card>
        <H>1. AI का cue sheet</H>
        <Sub>AI ने जो सूची दी है (start | end | type | file …) उसे यहाँ चिपकाइए।</Sub>
        <TextInput
          value={text} onChangeText={(t) => setM({ text: t, checked: false })} multiline autoCapitalize="none" autoCorrect={false}
          placeholder={'0 | end | music | calm_piano.mp3 | -22 | 2/3\n12.4 | | sfx | whoosh_01.wav | -10'}
          placeholderTextColor={C.sub}
          style={{ color: C.text, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, marginTop: 8, minHeight: 140, textAlignVertical: 'top', fontFamily: 'monospace', fontSize: 12 }}
        />
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}><Btn kind="ghost" label="क्लिपबोर्ड से चिपकाओ" onPress={paste} /></View>
          <View style={{ width: 8 }} />
          <View style={{ flex: 1 }}><Btn label="जाँचो" onPress={recheck} disabled={!text.trim()} /></View>
        </View>
      </Card>

      <FolderCard library={library} setLibrary={setLibrary} />

      {check ? (
        <Card>
          <H>जाँच का नतीजा</H>
          <Sub>{check.found.length ? '✓ ' + check.found.length : '0'} आवाज़ें मिल गईं · {check.missing.length + needs.length} चाहिए · {check.parsed.errors.length} ग़लतियाँ</Sub>
          {check.found.map((c) => (
            <Text key={c.fileName} style={{ color: C.ok, fontSize: 13, marginTop: 4 }}>✓ {c.fileName} <Text style={{ color: C.sub }}>· {TYPE_HI[c.type]}</Text></Text>
          ))}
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

      {check && check.parsed.cues.length ? (
        <Card>
          <H>cue का समय ठीक करो</H>
          <Sub>◀ ▶ से उस आवाज़ का समय आगे-पीछे कीजिए, "▶ देखो" से वीडियो उस पल से (1 सेकंड पहले से) चलेगी। बदलाव के बाद नया मिक्स बनाइए।</Sub>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
            {[0.1, 0.25, 0.5, 1].map((v) => (<Chip key={v} label={'कदम ' + v + ' से'} active={step === v} onPress={() => setM({ nudge: v })} />))}
          </View>
          {check.parsed.cues.slice(0, 80).map((c) => (
            <View key={c.line} style={{ marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontSize: 13 }} numberOfLines={1}>{formatTime(c.start)} · {TYPE_HI[c.type] || c.type} · {c.files[0]}</Text>
              <View style={{ flexDirection: 'row' }}>
                <Btn small kind="ghost" label="◀" onPress={() => nudge(c.line, -1)} />
                <View style={{ width: 6 }} />
                <Btn small kind="ghost" label="▶" onPress={() => nudge(c.line, 1)} />
                <View style={{ width: 6 }} />
                <Btn small label="▶ देखो" onPress={() => watch(c.start)} disabled={!shownUri} />
              </View>
            </View>
          ))}
        </Card>
      ) : null}

      {check && check.resolved.some((c) => c.type === 'sfx') ? (
        <Card>
          <H>मिलान की जाँच (AI से)</H>
          <Sub>हर SFX के लिए 3 फ्रेम (1 सेकंड पहले, उसी पल, 1 सेकंड बाद) और आवाज़ की तरंग (लाल रेखा = cue का समय) बनते हैं। AI इन्हें देखकर बताएगा कि कौन सी आवाज़ जल्दी या देर से है और सुधरी लाइनें देगा।</Sub>
          <Btn label={M.syncSheets ? 'चित्र दोबारा बनाओ' : 'जाँच के चित्र बनाओ'} onPress={makeSync} disabled={!!syncBusy || !p.info} />
          {syncBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{syncBusy}</Text></View>) : null}
          {M.syncSheets && M.syncSheets.length ? (
            <View>
              <Sub>{M.syncSheets.length} चित्र तैयार। पहले चित्र गैलरी में सेव करें, फिर संदेश कॉपी करें।</Sub>
              <Btn label="चित्र गैलरी में सेव करो" onPress={saveSync} />
              <Btn label="जाँच का संदेश कॉपी करो" onPress={copySyncMsg} />
            </View>
          ) : null}
        </Card>
      ) : null}

      {autoRes.length ? (
        <Card>
          <H>अपने आप जुड़ीं आवाज़ें</H>
          <Sub>▶ से सुनिए, ⏹ से रोकिए। ठीक न लगे तो "दूसरी लगाओ" दबाइए।</Sub>
          {autoRes.map((r, i) => (
            <View key={r.name + i} style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: r.failed ? C.warn : C.ok, fontWeight: '600' }}>{r.failed ? '✗ ' : '✓ '}{r.name}</Text>
              {r.failed ? (
                <Text style={{ color: C.warn, fontSize: 12 }}>नहीं मिली: {r.failed}</Text>
              ) : (
                <View>
                  <Sub>{r.cands[r.idx].title}{r.cands[r.idx].creator ? ' · ' + r.cands[r.idx].creator : ''}{r.cands[r.idx].license ? ' · ' + r.cands[r.idx].license : ''}{r.cands[r.idx].durationSec ? ' · ' + Math.round(r.cands[r.idx].durationSec) + ' सेकंड' : ''}</Sub>
                  <View style={{ flexDirection: 'row' }}>
                    <Btn small label={playing === r.itemId ? '⏹ रोको' : '▶ सुनो'} onPress={() => togglePlay(r)} disabled={!r.itemUri} />
                    <View style={{ width: 8 }} />
                    <Btn small kind="ghost" label={'दूसरी लगाओ (' + (r.cands.length - r.idx - 1) + ' बची)'} onPress={() => nextCandidate(i)} disabled={!!autoBusy || r.idx + 1 >= r.cands.length} />
                  </View>
                </View>
              )}
            </View>
          ))}
          {autoRes.some((r) => r.isNeed && !r.failed) ? <Sub style={{ marginTop: 10 }}>"NEED" वाली आवाज़ें फ़ोल्डर में आ गई हैं, पर उनके लिए cue अभी नहीं है। वीडियो टैब से रिपोर्ट दोबारा कॉपी करके AI से नई cue sheet माँगिए।</Sub> : null}
        </Card>
      ) : null}

      {check && generable(check).length ? (
        <Card>
          <H>ऐप खुद बना सकता है</H>
          <Sub>{generable(check).length} आवाज़ें SYNTH/SCORE से बन सकती हैं (whoosh, impact, हवा, लहरें, संगीत आदि)। इंटरनेट नहीं चाहिए। बनकर आपके फ़ोल्डर में .wav के रूप में सेव होंगी।</Sub>
          <Btn label="ये आवाज़ें बनाओ" onPress={makeGenerated} disabled={!!autoBusy} />
          {autoBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{autoBusy}</Text></View>) : null}
        </Card>
      ) : null}

      {check && (check.missing.length || needs.length) ? (
        <Card>
          <H>2. ये आवाज़ें अभी नहीं मिलीं</H>
          <Sub>पहले आपके फ़ोल्डर में खोजा गया है। फ़ाइल जोड़ेंगे तो वह इसी नाम से फ़ोल्डर में सेव होगी, इसलिए cue sheet में कुछ बदलना नहीं पड़ेगा।</Sub>
          <Btn label="बची आवाज़ें अपने आप खोजो (Openverse)" onPress={autoAll} disabled={!!autoBusy} />
          {autoBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8, flex: 1 }}>{autoBusy}</Text></View>) : null}
          <Sub>ऐप आवाज़ सुन नहीं सकता, नाम, टैग और लंबाई देखकर चुनता है। इसलिए लगने के बाद सुनकर जाँचिए।</Sub>
          {check.missing.map((m) => (
            <View key={m.name} style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontWeight: '600' }}>{working === m.name ? '⏳ ' : '✗ '}{m.name}</Text>
              <Sub>{TYPE_HI[m.type] || m.type} · लाइन {m.line}{working === m.name ? ' · खोज रहा हूँ…' : ''}</Sub>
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
        <Btn
          label={check && check.resolved.length ? 'मिक्स बनाओ (' + check.found.length + ' आवाज़ों के साथ)' : 'मिक्स बनाओ'}
          onPress={mix} disabled={busy || !check || !check.resolved.length || !p.info}
        />
        {check && check.missing.length && check.resolved.length ? (
          <Sub style={{ color: C.warn }}>{check.missing.length} आवाज़ें अभी नहीं मिलीं। उनके बिना भी मिक्स बन सकता है, जो मिली हैं वे लगेंगी, बाकी की जगह खाली रहेगी। {total} में से {check.resolved.length} cue लगेंगे।</Sub>
        ) : null}
        {!p.info ? <Sub>पहले "वीडियो" टैब में वीडियो चुनिए।</Sub> : null}
        {busy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8 }}>बन रहा है… {Math.round(progress * 100)}%</Text></View>) : null}
        {err ? <Text style={{ color: C.danger, marginTop: 8, fontSize: 12 }}>{err}</Text> : null}
        <Sub style={{ marginTop: 6 }}>वीडियो दोबारा encode नहीं होती, सिर्फ़ आवाज़ बदलती है, इसलिए तस्वीर की क्वालिटी वही रहती है।</Sub>
      </Card>

      {out ? (
        <Card>
          <H>तैयार वीडियो</H>
          <Sub>ऊपर "वीडियो" वाले कार्ड में चलाकर देखिए कि आवाज़ें सही लगी हैं या नहीं। कहीं आवाज़ ज़्यादा या कम लगे तो cue sheet की उस लाइन का volume बदलकर दोबारा मिक्स करें।</Sub>
          <Btn label="गैलरी में सेव करो" onPress={saveOut} />
          <Btn kind="ghost" label="शेयर करो" onPress={shareOut} />
        </Card>
      ) : null}

      {out ? (
        <Card>
          <H>रेंडर (साइज़ और fps चुनकर MP4)</H>
          <Sub>सिर्फ़ मिक्स की हुई वीडियो सेव करनी हो तो ऊपर "गैलरी में सेव करो" काफ़ी है, रेंडर ज़रूरी नहीं। रेंडर में तस्वीर नए साइज़ और fps में दोबारा बनती है, आवाज़ वही रहती है।</Sub>
          <Text style={{ color: C.text, marginTop: 6, fontWeight: '600' }}>साइज़</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
            {SIZES.map((k) => (<Chip key={k.key} label={k.label} active={rSize === k.key} onPress={() => setM({ rSize: k.key })} />))}
          </View>
          <Text style={{ color: C.text, fontWeight: '600' }}>fps</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
            <Chip label="24" active={rFps === 24} onPress={() => setM({ rFps: 24 })} />
            <Chip label="30" active={rFps === 30} onPress={() => setM({ rFps: 30 })} />
            <Chip label="जैसी है वैसी" active={!rFps} onPress={() => setM({ rFps: 0 })} />
          </View>
          {target ? <Sub>नतीजा: {target.w}×{target.h} · {rFps || (p.info.fps ? Math.round(p.info.fps) : 30)} fps · MP4{upscale ? '\nध्यान: आपकी वीडियो ' + p.info.width + '×' + p.info.height + ' की है। इसे बड़ा करने से फ़ाइल भारी होगी पर तस्वीर ज़्यादा साफ़ नहीं होगी।' : ''}{sizeInfo.key === '2160' ? '\n4K में समय और जगह ज़्यादा लगती है, कुछ फ़ोन में यह चल भी न पाए।' : ''}</Sub> : null}
          <Btn label={'रेंडर करो (' + sizeInfo.label + (rFps ? ', ' + rFps + ' fps' : '') + ')'} onPress={render} disabled={rBusy || !p.info} />
          {rBusy ? (<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}><ActivityIndicator color={C.accent} /><Text style={{ color: C.sub, marginLeft: 8 }}>रेंडर हो रहा है… {Math.round(rProg * 100)}%</Text></View>) : null}
          {rErr ? <Text style={{ color: C.danger, marginTop: 8, fontSize: 12 }}>{rErr}</Text> : null}
          {M.renderUri ? (
            <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.ok, fontWeight: '600' }}>✓ रेंडर तैयार: {M.renderLabel}</Text>
              <Btn label="रेंडर की हुई वीडियो गैलरी में सेव करो" onPress={() => saveFile(M.renderUri)} />
              <Btn kind="ghost" label="रेंडर की हुई वीडियो शेयर करो" onPress={() => shareFile(M.renderUri)} />
            </View>
          ) : null}
        </Card>
      ) : null}

      {syncRows ? <SyncSheets rows={syncRows} onDone={syncDone} onError={syncFailed} /> : null}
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
