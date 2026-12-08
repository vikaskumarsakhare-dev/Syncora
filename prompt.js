'use strict';
const { UNIVERSES } = require('./universes');

/**
 * The instruction block the creator pastes into any AI (together with the report and contact sheet images).
 * Written in English so every AI follows the strict cue sheet format; descriptions may be in any language.
 */
function buildAiPrompt(universeKey, themeNote) {
  const u = UNIVERSES[universeKey] || UNIVERSES.cinematic;
  return [
    'You are my sound designer. Below is a report about my video (and contact sheet images with time labels).',
    'You cannot hear anything, so decide from the pictures, motion numbers, silent gaps and transcript. If a scene is unclear, say so.',
    '',
    'UNIVERSE: ' + u.label + ' (' + u.rule + ')',
    '- Music mood: ' + u.music,
    '- Typical effects: ' + u.sfx,
    '- Effect density: ' + u.density,
    themeNote ? '- Extra theme from the creator: ' + themeNote : '',
    '',
    'RULES',
    '1. The voice always comes first. The app ducks music automatically when the original audio is active, so set music around -18 to -24 dB, sfx -6 to -14 dB, ambience -24 to -30 dB.',
    '2. Change music only when the mood changes, not on every sentence. Fade in 1-2s, fade out 2-4s. Silence before a big reveal is allowed (leave a gap).',
    '3. Scenes with no speech ("audio activity" low) can have stronger music or ambience. Decide mood from the pictures and motion.',
    '4. Do not put an effect on every cut. Use whooshes for fast transitions, impacts for key moments, ambience under long scenes.',
    '5. Keep one theme. The same event must always get the same family of sounds (for example text in = one sound, text out = another).',
    '6. Never repeat the exact same file back to back. Give alternatives separated by ; (example: click_01.wav;click_02.wav;click_03.wav).',
    '7. Many people watch on phone speakers: prefer mid/high sounds; if you use bass hits keep them clear and slightly louder.',
    '8. If an effect would clash with a voice peak, shift it with the offset column (example -4f or +60ms). Start whooshes slightly before the visual (offset -4f).',
    '9. Use ONLY files from the SOUND LIBRARY list below, with the exact file name. If a needed sound is not there, write a NEED line instead.',
    '10. Pay attention to WHEN things become visible. Frames are labelled; the sound should start when the object appears or acts, not before. If you are unsure of the exact moment, say so in a # comment.',
    '11. When you write a NEED line, add search words that describe the FEEL (not only the object), for example: NEED: soft clicking for text outro | search: fishing reel, ratchet, soothing',
    '',
    'OUTPUT FORMAT (nothing else except a few short notes after the code block)',
    'One cue per line, columns separated by |, inside a single code block:',
    'start | end | type | file | volume | fade | speed | offset | from | anchor',
    '- start/end: seconds (12.5) or m:ss (1:05). end may be "end". For a single short sfx you may leave end empty.',
    '- type: music, sfx or ambience',
    '- file: library file name, or alternatives separated by ;',
    '- volume: dB, for example -20 (optional)',
    '- fade: in/out seconds, for example 1.5/3 (optional)',
    '- speed: 1.0 normal, 1.8 faster (optional; pitch is preserved)',
    '- offset: -4f or +60ms (optional)',
    '- from: seconds into the sound file to start from (optional; leave empty unless you know the good part. The app already removes silence at the start of each file and repeats short music/ambience files)',
    '- anchor: peak or onset (optional, default onset). Use peak for hits/impacts/thuds: the app then puts the LOUDEST moment of the file exactly on the start time (it knows where each file peaks; see the SOUND LIBRARY notes). Use onset (leave empty) for everything else.',
    'Lines starting with # are comments (use them for UNCERTAIN scenes). Example:',
    '```',
    '0 | 25 | music | calm_piano.mp3 | -22 | 2/3',
    '0 | end | ambience | wind_soft.wav | -28 | 3/3',
    '12.4 | | sfx | whoosh_01.wav;whoosh_02.wav | -10 | | | -4f',
    'NEED: empty village at dusk, distant dog | search: dusk, village, quiet, crickets',
    '# UNCERTAIN scene 7: cannot tell whether the train is moving or stopped',
    '```',
  ].filter((x) => x !== '').join('\n');
}

function buildFullMessage(universeKey, themeNote, reportText) {
  return buildAiPrompt(universeKey, themeNote) + '\n\n===== REPORT =====\n' + reportText +
    '\n\n(Attach the contact sheet images together with this message.)';
}

module.exports = { buildAiPrompt, buildFullMessage };
