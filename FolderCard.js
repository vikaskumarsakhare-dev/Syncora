import React, { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { Card, H, Sub, Btn, C } from './theme';
import { getFolderUri, pickFolder, folderLabel } from '../native/folder';
import { loadLibrary, getScanError } from '../native/library';

/** ऑडियो फ़ोल्डर चुनने का कार्ड (लाइब्रेरी और मिक्स दोनों में दिखता है) */
export default function FolderCard({ library, setLibrary }) {
  const [dir, setDir] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { getFolderUri().then(setDir).catch(() => {}); }, [library]);

  async function refresh() {
    setLibrary(await loadLibrary());
    setErr(getScanError());
  }
  async function choose() {
    try {
      const d = await pickFolder();
      if (d) { setDir(d); await refresh(); }
    } catch (e) { Alert.alert('फ़ोल्डर नहीं चुना जा सका', e.message || String(e)); }
  }
  const count = library.filter((i) => i.inFolder).length;
  return (
    <Card>
      <H>ऑडियो फ़ोल्डर</H>
      {dir ? (
        <Sub>
          {folderLabel(dir)}{'\n'}इसमें {count} आवाज़ें मिलीं। नई आवाज़ें (डाउनलोड या "फ़ाइल जोड़ो") भी इसी में सेव होंगी।
        </Sub>
      ) : (
        <Sub>
          अभी कोई फ़ोल्डर नहीं चुना। फ़ोन में एक फ़ोल्डर बनाइए (जैसे "Syncora Sounds"), उसे यहाँ चुनिए। ऐप वहीं आवाज़ें खोजेगा और वहीं सेव करेगा। Downloads का मुख्य फ़ोल्डर न चुनें, Android उसे रोकता है।
        </Sub>
      )}
      {err ? <Sub style={{ color: C.danger }}>{err}</Sub> : null}
      <Btn label={dir ? 'फ़ोल्डर बदलो' : 'ऑडियो फ़ोल्डर चुनो'} onPress={choose} />
      {dir ? <Btn kind="ghost" label="फ़ोल्डर दोबारा पढ़ो" onPress={refresh} /> : null}
    </Card>
  );
}
