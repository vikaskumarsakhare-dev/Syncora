'use strict';
const { buildReport, coverage } = require('./analysis');
const { UNIVERSES } = require('./universes');

/** Builds the report text from what the app has stored for the current project. */
function reportFromProject(p, library) {
  const an = p.analysis;
  const scenes = an.scenes.map((s) => Object.assign({}, s, { audioCoverage: coverage(an.activeSegs, s.start, s.end) }));
  return buildReport({
    fileName: p.fileName,
    duration: p.info.duration,
    width: p.info.width, height: p.info.height, fps: p.info.fps,
    hasAudio: p.info.hasAudio,
    universeLabel: (UNIVERSES[p.universe] || UNIVERSES.cinematic).label,
    cuts: an.cuts, moments: an.moments || [], scenes, silences: an.silences,
    sheets: p.sheetTimes || [],
    transcript: p.transcript || '',
    notes: p.notes || {},
    library,
  });
}

module.exports = { reportFromProject };
