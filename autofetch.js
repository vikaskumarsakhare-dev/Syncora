'use strict';
/**
 * Automatic sound finding on Openverse. The app cannot hear, so it ranks results from their title, tags,
 * category and length only. The person can listen afterwards and ask for the next candidate.
 */
const { searchAudio } = require('./openverse');

const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'for', 'with', 'in', 'on', 'to', 'mp3', 'wav', 'ogg', 'm4a', 'flac', 'sound', 'sfx', 'file']);

function words(text) {
  return String(text || '').toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !STOP.has(w));
}

/** job: {name, type, spanSec?, search?: string[], description?} */
function buildQueries(job) {
  const out = [];
  const add = (q) => { q = String(q || '').trim(); if (q && !out.includes(q)) out.push(q); };
  if (job.search && job.search.length) {
    const sw = job.search.map((x) => String(x).trim()).filter(Boolean);
    add(sw.join(' '));
    add(sw.slice(0, 2).join(' '));
  } else {
    const w = words(job.name);
    add(w.join(' '));
    add(w.slice(0, 2).join(' '));
  }
  return out.slice(0, 2);
}

function queryWords(job) {
  const base = job.search && job.search.length ? job.search.join(' ') : job.name;
  return words(base);
}

const BAD_CATEGORY = /(pronunciation|audiobook|podcast|news|spoken)/i;

function score(r, job, qw) {
  let sc = 0;
  const hay = (r.title + ' ' + (r.tags || []).join(' ')).toLowerCase();
  for (const w of qw) if (hay.includes(w)) sc += 2;
  const cat = String(r.category || '');
  if (BAD_CATEGORY.test(cat)) sc -= 10;
  if (job.type === 'music' && /music/i.test(cat)) sc += 3;
  if (job.type !== 'music' && /sound_effect/i.test(cat)) sc += 3;
  const d = r.durationSec;
  if (d != null) {
    if (job.type === 'sfx') { sc += d <= 20 ? 2 : d <= 60 ? 0 : -3; }
    else {
      const need = job.spanSec || 30;
      if (d >= Math.min(need, 90)) sc += 2; else if (d >= 20) sc += 1; else sc -= 1;
      if (d > 360) sc -= 4;
    }
  }
  if (/^(mp3|ogg|wav|flac|m4a)$/i.test(r.filetype || '')) sc += 1;
  return sc;
}

function rank(results, job) {
  const qw = queryWords(job);
  const seen = new Set();
  return results
    .filter((r) => { if (seen.has(r.url)) return false; seen.add(r.url); return true; })
    .map((r) => ({ r, sc: score(r, job, qw) }))
    .filter((x) => x.sc > -5)
    .sort((a, b) => b.sc - a.sc)
    .map((x) => x.r);
}

/** Returns ranked candidates (best first), up to 5. */
async function findCandidates(job, opts) {
  const o = opts || {};
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const category = job.type === 'music' ? 'music' : 'sound_effect';
  const all = [];
  let requests = 0;
  for (const q of buildQueries(job)) {
    for (const cat of [category, undefined]) {
      if (requests >= 3) break;
      if (requests > 0) await sleep(o.delayMs == null ? 400 : o.delayMs);
      requests++;
      const res = await searchAudio(q, { fetchImpl: o.fetchImpl, category: cat, pageSize: 15 });
      all.push(...res);
      if (rank(all, job).length >= 3) return rank(all, job).slice(0, 5);
    }
  }
  return rank(all, job).slice(0, 5);
}

module.exports = { findCandidates, buildQueries, rank, score, words };
