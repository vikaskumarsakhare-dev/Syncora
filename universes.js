'use strict';
/** The four sound "universes" (themes). Pick one per video so the sounds feel like one world. */
const UNIVERSES = {
  entertainment: {
    label: 'Entertainment',
    hi: 'मनोरंजन: चैलेंज, रिएक्शन, गेमिंग',
    density: 'high',
    music: 'upbeat, energetic, playful',
    sfx: 'cartoon pops, meme sounds, loud transitions, hits',
    rule: 'Loud, fun and frequent effects are fine. Still keep voice clear.',
  },
  explainer: {
    label: 'Explainer',
    hi: 'एक्सप्लेनर: शिक्षा, विज्ञान, जानकारी',
    density: 'medium',
    music: 'light, neutral, unobtrusive background',
    sfx: 'typewriter, tactile clicks, transition whooshes, text pops',
    rule: 'Effects support text and graphics. No funny "ding" or cartoon sounds in serious topics.',
  },
  cinematic: {
    label: 'Cinematic',
    hi: 'सिनेमैटिक: कहानी, डॉक्यूमेंट्री, शॉर्ट फ़िल्म, ट्रैवल',
    density: 'medium-detailed',
    music: 'emotional, atmospheric, builds and releases tension; allow silence before big moments',
    sfx: 'ambience, foley, risers, deep whooshes, impacts, subtle creative sounds',
    rule: 'Layered and detailed but the viewer should not notice the sound design. Fewer music changes, more ambience.',
  },
  minimal: {
    label: 'Minimal',
    hi: 'मिनिमल: रिव्यू, लाइफ़स्टाइल, ट्यूटोरियल',
    density: 'very low',
    music: 'soft, simple, low in the mix',
    sfx: 'soft whooshes, text pops, keyboard sounds only',
    rule: 'Very few effects, but each one should feel premium and well chosen. No heavy bass hits.',
  },
};

module.exports = { UNIVERSES };
