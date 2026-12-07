'use strict';
/** Openverse audio search (anonymous API, rate limited). Docs: https://api.openverse.org/ */
const BASE = 'https://api.openverse.org/v1/audio/';

function mapItem(r) {
  return {
    id: r.id,
    title: r.title || 'untitled',
    creator: r.creator || '',
    url: r.url,
    license: r.license ? String(r.license).toUpperCase() + (r.license_version ? ' ' + r.license_version : '') : '',
    licenseUrl: r.license_url || '',
    durationSec: typeof r.duration === 'number' ? r.duration / 1000 : null,
    filetype: r.filetype || '',
    landingUrl: r.foreign_landing_url || '',
    attribution: r.attribution || '',
    category: r.category || '',
    tags: Array.isArray(r.tags) ? r.tags.map((t) => (t && t.name) || '').filter(Boolean) : [],
  };
}

async function searchAudio(query, opts) {
  const o = opts || {};
  const f = o.fetchImpl || fetch;
  const p = new URLSearchParams({ q: query, page_size: String(o.pageSize || 15) });
  if (o.commercialOnly !== false) p.set('license_type', 'commercial');
  if (o.category) p.set('category', o.category);
  const res = await f(BASE + '?' + p.toString());
  if (!res.ok) {
    if (res.status === 429) throw new Error('Openverse ने अभी बहुत अनुरोध देखे, थोड़ी देर बाद फिर कोशिश करें');
    throw new Error('Openverse से जवाब नहीं मिला (' + res.status + ')');
  }
  const j = await res.json();
  return (j.results || []).map(mapItem).filter((x) => x.url);
}

/** Text for the credits of files that need attribution (CC BY, BY-SA ...). CC0 / public domain need none. */
function creditsText(items) {
  const lines = [];
  for (const it of items) {
    if (!it.license || /^(CC0|PDM)/i.test(it.license)) continue;
    lines.push('"' + it.name + '" by ' + (it.creator || 'unknown') + ' (' + it.license + ')' + (it.landingUrl ? ' ' + it.landingUrl : ''));
  }
  return lines.join('\n');
}

module.exports = { searchAudio, mapItem, creditsText };
