# Syncora

वीडियो को नापो, AI से साउंड डिज़ाइन करवाओ, और फ़ोन पर ही mix पाओ।

## यह कैसे चलता है

1. **वीडियो चुनो** और बताओ कि वह किस तरह की है (मनोरंजन / एक्सप्लेनर / सिनेमैटिक / मिनिमल)।
2. ऐप वीडियो को **नापता** है: दृश्य कहाँ बदलते हैं, चित्र कितना हिलता है, कहाँ चुप्पी है।
3. ऐप फ्रेमों के **चित्र (contact sheet)** और एक **पूरा संदेश** (नियम + format + रिपोर्ट) बनाता है।
4. आप चित्र और संदेश किसी भी AI (जैसे Claude) को देते हो। वह cue sheet लौटाता है।
5. Cue sheet ऐप में चिपकाओ। जो आवाज़ें लाइब्रेरी में नहीं हैं, उनके लिए ऐप फ़ाइल जोड़ने या Openverse में खोजने का बटन दिखाता है।
6. **मिक्स बनाओ** दबाओ। आवाज़ आने पर music अपने आप धीमा होता है, और final MP4 बनती है। वीडियो दोबारा encode नहीं होती।

## क्या जाँचा गया है और क्या नहीं

**असली ffmpeg पर जाँचा गया** (`node tests/run.js`, 18 जाँचें):

- cue sheet पढ़ना: समय के रूप, markdown table, गलत पंक्तियों की सूचना, `NEED:`, एक से ज़्यादा विकल्पों का घूमना
- नकली वीडियो पर कट की पहचान (दो कट सही समय पर), चुप्पी की पहचान
- mix: ऊपर से आवाज़ आने पर music लगभग **15 dB** घटता है, SFX सही समय पर आता है, fade-out, speed, बिना-ऑडियो वीडियो, loudness normalisation, वीडियो copy रहती है
- Openverse के जवाब को पढ़ना (नकली जवाब से)

**जाँचा नहीं गया** (मेरे पास फ़ोन और नेटवर्क नहीं था):

- पूरा Android ऐप चलाकर: screens, file picker, गैलरी में सेव, वीडियो preview, चित्र बनाना (view-shot)। इनकी syntax जाँची है, चलाया नहीं।
- FFmpeg का React Native package (नीचे चरण 3)।
- Openverse की असली खोज और डाउनलोड, और आवाज़ सुनाना।
- GitHub Actions से APK बनना।
- "गति" के लेबल (static/slow/medium/fast) नकली वीडियो पर ही देखे हैं। असली वीडियो में सीमाएँ बदलनी पड़ सकती हैं (`motionLabel`, `src/core/analysis.js`)।

पहली बार चलाने पर छोटी गड़बड़ियाँ निकल सकती हैं। जो error दिखे वह भेज दीजिए।

## शुरू करने के कदम

```bash
# 1. नया Expo प्रोजेक्ट (SDK 54 या नया)
npx create-expo-app@latest syncora --template blank
cd syncora

# 2. इस zip की सारी फ़ाइलें प्रोजेक्ट में डाल दो (App.js, app.json आदि बदल जाएँगे)।
#    अगर template ने App.tsx या app/ फ़ोल्डर बनाया है तो उसे हटा दो।
#    package.json में "main": "index.js" होना चाहिए।

# 3. निर्भरताएँ
bash scripts/install-deps.sh
```

### चरण 3: FFmpeg package (सबसे जोखिम वाला हिस्सा)

मूल `ffmpeg-kit-react-native` 2025 में बंद हो गया। उसका लेखक अब **FFmpegKitNext** चला रहा है, पर वह खुद लिखता है कि उसका कोई npm package नहीं है और उसे अपने कंप्यूटर पर बनाना पड़ता है। इसलिए `install-deps.sh` एक community fork `@nikhil-cephei/ffmpeg-kit-react-native` लगाता है, जिसका API वही है। मैंने इसे चलाकर नहीं देखा।

अगर यह न लगे या crash करे, तो दूसरा fork चुनो और बदलाव **सिर्फ़ `src/native/ffmpeg.js` की पहली import पंक्ति** में करना है। इसके अलावा `src/native/fs.js` में Expo की file API (SDK 54+ के लिए `expo-file-system/legacy`) है; पुराना SDK हो तो वहाँ की import बदलो।

### फ़ोन पर चलाना

Expo Go में **नहीं** चलेगा (FFmpeg का native code चाहिए):

```bash
npx expo prebuild --platform android
npx expo run:android      # फ़ोन USB से जुड़ा हो, USB debugging चालू
```

या GitHub पर push करो और **Actions → "Syncora APK बनाओ" → Run workflow** चलाओ। बनी APK उसी run के Artifacts में मिलेगी।

## Cue sheet का format

AI इसी format में लिखता है (संदेश में निर्देश पहले से हैं):

```
start | end | type | file | volume | fade | speed | offset | from
0 | end | music | calm_piano.mp3 | -22 | 2/3
0 | end | ambience | wind_soft.wav | -28 | 3/3
12.4 | | sfx | whoosh_01.wav;whoosh_02.wav | -10 | | | -4f
NEED: सूना गाँव, दूर कुत्ते की आवाज़ | search: dusk, village, quiet
# UNCERTAIN scene 7: ट्रेन रुकी है या चल रही है, पता नहीं
```

- समय: `12.5`, `0:12`, `1:02:03`, `end`। `type`: music, sfx, ambience।
- `volume` dB में (डिफ़ॉल्ट: संगीत -18, SFX -8, वातावरण -24)। `fade` = "अंदर/बाहर" सेकंड।
- `speed` 0.25 से 4 (pitch वही रहती है)। `offset`: `-4f` (फ्रेम) या `+60ms`।
- `from` (आख़िरी कॉलम): फ़ाइल में कहाँ से शुरू करना है (सेकंड)। न दें तो ऐप फ़ाइल की शुरुआत की चुप्पी खुद काट देता है। छोटी संगीत/वातावरण फ़ाइल (लगभग 60 सेकंड तक) ज़रूरत पर अपने आप दोहराई जाती है।
- `a.wav;b.wav` देने पर ऐप बारी-बारी से चुनता है, ताकि एक ही आवाज़ लगातार न दोहराई जाए।
- `#` से शुरू पंक्ति टिप्पणी है। `NEED:` वह आवाज़ है जो लाइब्रेरी में नहीं है।
- "फ़ोन के स्पीकर के लिए मिक्स" चालू हो तो फ़ाइल के **नाम** से अंदाज़ा लगाकर bass वाली आवाज़ें (नाम में boom, hit, whoosh आदि) 3 dB तेज़ और click/typing जैसी 2 dB धीमी होती हैं।

## Licence की सावधानी

- Openverse की हर फ़ाइल का licence अलग है। "सिर्फ़ व्यावसायिक OK" चालू रखें। CC BY में बनाने वाले को credit देना होता है; लाइब्रेरी में "credits कॉपी करो" बटन है।
- YouTube से आवाज़ें न उठाएँ। जो फ़ाइलें खुद जोड़ें, उनके अधिकार जाँच लें।
- AI music मॉडल (ACE-Step, Stable Audio 3) के licence अलग-अलग हैं, उपयोग से पहले पढ़ें।

## अभी नहीं है

- ऐप के अंदर आवाज़ से text (on-device Whisper): अभी transcript आप चिपकाते हो।
- ऐप के अंदर AI से नया music बनाना: भारी है, कंप्यूटर या server पर होगा।
- Music के stems, और आवाज़ की चोटियों से SFX अपने आप खिसकाना (अभी `offset` AI देता है)।
- Claude को चित्र सीधे भेजना: अभी चित्र गैलरी में सेव होते हैं, वहाँ से अपलोड करने होते हैं।
- AI API से पूरा अपने आप (paid)।

## परीक्षण (कंप्यूटर पर, node और ffmpeg चाहिए)

```bash
node tests/run.js
```

## Logo

`assets/logo.svg`: तरंग की पाँच पट्टियाँ और दो तीर (sync)। `icon.png`, `adaptive-icon.png`, `splash.png` इसी से बने हैं।


## Update 5
- नापने वाला (ears): हर आवाज़ की शुरुआत, सबसे तेज़ पल, चमक नापी जाती है और AI की रिपोर्ट में जाती है।
- cue में 10वाँ कॉलम `anchor` (peak): आवाज़ का सबसे तेज़ पल तस्वीर के पल पर बैठता है।
- cue सूची में ◀ ▶ और ▶ देखो; मिलान की जाँच के चित्र (3 फ्रेम + तरंग) AI के लिए।
- विश्लेषण में हर 2 सेकंड पर तस्वीर का विकल्प।
- रेंडर: 720p / 1080p / 4K, 24 / 30 fps, MP4। सीधा सेव/शेयर वैसा ही है।

## Update 6 (आवाज़ें बनाने वाला इंजन)
- `SYNTH:<kind> …` : whoosh, impact, riser, click, pop, thud, wind, waves, rain, kick, snare, hat, clap, bell, sparkle, rumble, drone, heartbeat. इंटरनेट नहीं चाहिए।
- `SCORE <name> | bpm= | chords= | inst= | pattern= | len= | melody= | drums=` : chords से संगीत बनता है।
- बनी आवाज़ें .wav में फ़ोल्डर में सेव होती हैं और बाकी आवाज़ों की तरह नपती हैं।
