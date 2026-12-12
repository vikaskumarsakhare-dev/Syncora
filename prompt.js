'use strict';
const { KIND_DOC } = require('./synth');
const KIND_LINES = Object.keys(KIND_DOC).map((k) => k + ' = ' + KIND_DOC[k] + ';').join(' ');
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
    '9. Prefer files from the SOUND LIBRARY list below, with the exact file name. If a needed sound is not there, you may MAKE it inside the app (rule 12) or write a NEED line.',
    '10. Pay attention to WHEN things become visible. Frames are labelled; the sound should start when the object appears or acts, not before. If you are unsure of the exact moment, say so in a # comment.',
    '12. THE APP CAN MAKE SOUNDS ITSELF (no internet). Use this when the library has no good match. In the file column write SYNTH:<kind> with optional numbers, e.g. SYNTH:whoosh dur=0.8 bright=0.7 | SYNTH:explosion dur=4 power=1 | SYNTH:footsteps dur=6 pace=1.6 rough=0.8 | SYNTH:murmur dur=20 voices=8. Add seed=N to get a different variation of the same kind. Same text = same sound, so reuse it. Kinds and their numbers: ' + KIND_LINES + ' These are synthesized, simple sounds: good for whooshes, hits, blasts, risers, wind, waves, rain, fire, footsteps, crowd murmur, drums, bells, horns and plucked notes; they are NOT real recordings of animals or real speech, and a real library file is better when one exists and fits.',
    '13. MUSIC can also be made inside the app from a SCORE line (put these lines in the same code block, before the cues): SCORE <name> | bpm=72 | chords=Am F C G | inst=piano | pattern=arp | len=40 | melody=1 | drums=soft. inst: pad, strings, piano, pluck, bell, flute, organ, harp. pattern: pad, arp, pulse, broken, waltz (waltz with beats=3). build=1 makes it rise slowly and brings drums in only in the second half. drums: none, soft, beat. bass=0 removes the bass. chords are played one bar each, repeating. Then use <name>.wav as the file of a music cue. Choose chords, tempo and instrument to fit the mood (slow minor for sad, bright major for happy). It is simple generated music, not a recording.',
    '14. EDIT SOUNDS like a professional with the optional last column fx (space separated, all optional): lowcut=Hz (remove rumble, 80-400), highcut=Hz (soften harshness, 3000-9000), bass=dB / treble=dB (-12..12), reverb=0-1 (put a dry sound into the room), echo=0-1, distance=0-1 (far away: duller, quieter, more reverb), pitch=semitones (-12..12, keeps length), pan=-1..1 (left..right), comp (even out loud/quiet parts), reverse (reversed sound, good for swells before a hit). Example: 12.4 | | sfx | whoosh_01.wav | -10 | | | -4f | | | lowcut=200 reverb=0.2.',
    '15. The app matches the loudness of every file automatically (gain staging), so the volume column means the real level you want relative to other cues. Use it for balance, not for fixing a bad file.',
    '16. HOW TO READ THE SOUND LIBRARY: every file line carries measurements made by the app (it cannot hear, these numbers are its ears): length, where the sound really starts, where its loudest point is after the start, average level, bass/mid/bright, "strong moments" and a "-> use" hint. Trust these numbers over the file name for TIMING and LEVEL; the name is the only evidence of WHAT the sound is, so if the name and the measurements disagree (a "short click" that is 8 s long) do not use it.',
    '17. HOW TO PLACE A SOUND like a professional: (a) a HIT lands exactly on the visual moment: give that moment as start and write anchor=peak; (b) a SWELL/RISER should END on the moment: anchor=peak again, so the app starts it early enough; (c) footsteps, clicks and other repeated sounds need one cue per visible step/click, on the exact picture moments (use the frame labels, the CUT TIMES and the MOTION PEAKS in the report as exact seconds); (d) ambience starts 1-2 s before its scene and fades out over 2-3 s after it; (e) never place two hits closer than 0.3 s; (f) leave silence before a big reveal; (g) a sound should never start before the thing that makes it is visible, but it may start up to about 40 ms before it (offset -1f).',
    '18. QUALITY BAR: this video goes to a very large audience. Fewer, better placed sounds beat many sounds. If you are not sure about a moment, leave it silent and say so in a # comment instead of guessing. Never let any effect or music hide the voice. Prefer real library files; use SYNTH only where it gives a clean result (blasts, whooshes, wind, drums, bells). Every cue must be justified by something you can see in the pictures or read in the numbers.',
    '19. When you write a NEED line, add search words that describe the FEEL (not only the object), for example: NEED: soft clicking for text outro | search: fishing reel, ratchet, soothing',
    '',
    'OUTPUT FORMAT (nothing else except a few short notes after the code block)',
    'One cue per line, columns separated by |, inside a single code block:',
    'start | end | type | file | volume | fade | speed | offset | from | anchor | fx',
    '- start/end: seconds (12.5) or m:ss (1:05). end may be "end". For a single short sfx you may leave end empty.',
    '- type: music, sfx or ambience',
    '- file: library file name, SYNTH:<kind> …, or alternatives separated by ;',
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
