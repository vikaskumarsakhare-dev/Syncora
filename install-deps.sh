#!/usr/bin/env bash
# Expo आपके संस्करण के हिसाब से सही package-संस्करण खुद चुनता है।
set -e
npx expo install expo-document-picker expo-file-system expo-media-library expo-clipboard expo-sharing \
  expo-video expo-video-thumbnails expo-audio react-native-view-shot
# FFmpeg: मूल ffmpeg-kit बंद हो चुका है। यह एक community fork है (जाँचा नहीं गया); README का चरण 3 देखें।
npm install @nikhil-cephei/ffmpeg-kit-react-native
echo
echo "हो गया। अब: npx expo prebuild --platform android && npx expo run:android"
