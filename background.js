// पृष्ठभूमि में काम चलता रहे: जब तक कोई भारी काम (मिक्स, रेंडर, विश्लेषण) चल रहा है, Android की "foreground service"
// चालू रहती है (नोटिफ़िकेशन दिखता है), ताकि आप दूसरे ऐप में जाएँ तब भी ऐप को बंद न किया जाए।
// अगर यह लाइब्रेरी इस build में न जुड़ सकी, तो build अपने आप backgroundStub.js को इसकी जगह रख देता है (ऐप फिर भी चलता है)।
import BackgroundService from 'react-native-background-actions';

export const available = true;

const OPTIONS = {
  taskName: 'Syncora',
  taskTitle: 'Syncora काम कर रहा है',
  taskDesc: 'वीडियो/आवाज़ पर काम चल रहा है',
  taskIcon: { name: 'ic_launcher', type: 'mipmap' },
  color: '#35e0c0',
  parameters: {},
};

let depth = 0;
let running = false;
let release = null;
let stopTimer = null;
let lastUpdate = 0;

async function ensureStarted(title) {
  if (running) return;
  running = true;
  try {
    await BackgroundService.start(async () => { await new Promise((res) => { release = res; }); }, Object.assign({}, OPTIONS, { taskDesc: title || OPTIONS.taskDesc }));
  } catch (e) {
    running = false; // सेवा शुरू नहीं हो सकी, तब भी काम सामान्य तरह चलेगा
  }
}

/** काम शुरू होने पर बुलाइए */
export async function begin(title) {
  depth += 1;
  if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
  await ensureStarted(title);
}

/** काम ख़त्म होने पर बुलाइए। छोटे-छोटे काम बीच में रुकें तो सेवा बार-बार बंद/चालू नहीं होती (4 सेकंड रुककर बंद होती है) */
export function end() {
  depth = Math.max(0, depth - 1);
  if (depth > 0 || stopTimer) return;
  stopTimer = setTimeout(async () => {
    stopTimer = null;
    if (depth > 0 || !running) return;
    running = false;
    try { if (release) release(); release = null; await BackgroundService.stop(); } catch (e) { /* ignore */ }
  }, 4000);
}

/** कई चरणों वाला काम: शुरू से अंत तक सेवा चालू रखता है */
export async function keepAlive(title, fn) {
  await begin(title);
  try { return await fn(); } finally { end(); }
}

/** नोटिफ़िकेशन में प्रतिशत (हर डेढ़ सेकंड में एक बार) */
export function progress(fraction, title) {
  if (!running) return;
  const now = Date.now();
  if (now - lastUpdate < 1500) return;
  lastUpdate = now;
  const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  BackgroundService.updateNotification({ taskDesc: (title || 'काम चल रहा है') + ' · ' + pct + '%', progressBar: { max: 100, value: pct, indeterminate: false } }).catch(() => {});
}
