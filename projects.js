// प्रोजेक्ट का इतिहास: हर प्रोजेक्ट अपने फ़ोल्डर में सेव होता है (वीडियो की कॉपी, चित्र, विश्लेषण, cue sheet, मिक्स की हुई वीडियो)।
// ऐप बंद हो या दूसरे ऐप में जाओ, लौटने पर वहीं से चालू होता है।
import { docDir, ensureDir, readJson, writeJson, remove, copyAny } from './fs';

const ROOT = docDir + 'syncora/projects/';
const INDEX = ROOT + 'index.json';

export const DEFAULT_MIX = {
  text: '', checked: false, duck: true, normalize: true, phone: false, trim: true,
  outUri: null, showMixed: true, autoRes: [],
  rSize: '1080', rFps: 30, renderUri: null, renderLabel: '', syncSheets: null, nudge: 0.25, level: true, reportText: '', reportFlags: 0, reportRows: null, prevFlags: null, flagHistory: [], lufs: -16, loud: null,
};
export const EMPTY_PROJECT = {
  videoUri: null, videoPath: null, fileName: '', info: null, analysis: null,
  sheets: null, sheetTimes: null, universe: 'cinematic', themeNote: '', transcript: '', notes: {},
  videoMissing: false, mix: DEFAULT_MIX,
};

export const isDefaultName = (n) => /^प्रोजेक्ट \d+$/.test(String(n || ''));
export function projectDir(id) { return ROOT + id + '/'; }
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

async function saveIndex(idx) {
  await ensureDir(ROOT);
  await writeJson(INDEX, idx);
  return idx;
}

export async function createProject(idx, name) {
  const id = newId();
  const now = Date.now();
  const n = name || 'प्रोजेक्ट ' + (idx.projects.length + 1);
  await ensureDir(projectDir(id));
  return saveIndex({ currentId: id, projects: [{ id, name: n, createdAt: now, updatedAt: now }].concat(idx.projects) });
}

export async function loadIndex() {
  await ensureDir(ROOT);
  const s = await readJson(INDEX, null);
  if (s && Array.isArray(s.projects) && s.projects.length) {
    if (!s.projects.find((p) => p.id === s.currentId)) s.currentId = s.projects[0].id;
    return s;
  }
  return createProject({ projects: [], currentId: null });
}

export async function setCurrent(idx, id) { return saveIndex(Object.assign({}, idx, { currentId: id })); }

export async function renameProject(idx, id, name) {
  const nm = String(name || '').trim();
  if (!nm) return idx;
  return saveIndex(Object.assign({}, idx, { projects: idx.projects.map((p) => (p.id === id ? Object.assign({}, p, { name: nm }) : p)) }));
}

export async function touchProject(idx, id) {
  return saveIndex(Object.assign({}, idx, { projects: idx.projects.map((p) => (p.id === id ? Object.assign({}, p, { updatedAt: Date.now() }) : p)) }));
}

export async function deleteProject(idx, id) {
  await remove(projectDir(id));
  const projects = idx.projects.filter((p) => p.id !== id);
  if (!projects.length) return createProject({ projects: [], currentId: null });
  return saveIndex({ currentId: idx.currentId === id ? projects[0].id : idx.currentId, projects });
}

export async function loadProject(id) {
  const saved = await readJson(projectDir(id) + 'project.json', {});
  return Object.assign({}, EMPTY_PROJECT, saved, { mix: Object.assign({}, DEFAULT_MIX, saved.mix || {}) });
}

export async function saveProject(id, project) {
  await ensureDir(projectDir(id));
  await writeJson(projectDir(id) + 'project.json', project);
}

/** फ़ाइल को प्रोजेक्ट के अपने फ़ोल्डर में रखता है (cache में नहीं, क्योंकि Android cache मिटा देता है)। */
export async function copyIntoProject(id, fromUri, fileName) {
  await ensureDir(projectDir(id));
  const dest = projectDir(id) + fileName;
  await remove(dest);
  await copyAny(fromUri, dest);
  return dest;
}
