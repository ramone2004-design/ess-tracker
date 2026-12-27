// Speicher auf dem Gerät (IndexedDB) und Sicherungsdatei.
const NAME = 'ess-tracker', VERSION = 1;
let db;
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const finished = t => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error); });

export async function open() {
  const r = indexedDB.open(NAME, VERSION);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('foods', { keyPath: 'id' });
    d.createObjectStore('entries', { keyPath: 'id' }).createIndex('day', 'day');
    d.createObjectStore('weights', { keyPath: 'day' });
    d.createObjectStore('kv');
  };
  db = await done(r);
  db.onversionchange = () => db.close();
  navigator.storage?.persist?.().catch(() => {});
}
const rd = s => db.transaction(s).objectStore(s);
async function write(s, fn) { const t = db.transaction(s, 'readwrite'), f = finished(t); fn(t.objectStore(s)); await f; }

export const all = s => done(rd(s).getAll());
export const put = (s, v) => write(s, o => o.put(v));
export const del = (s, k) => write(s, o => o.delete(k));
export const getKv = k => done(rd('kv').get(k));
export const setKv = (k, v) => write('kv', o => o.put(v, k));
export const entriesBetween = (a, b) => done(rd('entries').index('day').getAll(IDBKeyRange.bound(a, b)));
export const newId = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

export async function exportAll() {
  const [foods, entries, weights, goals] = await Promise.all([all('foods'), all('entries'), all('weights'), getKv('goals')]);
  return { app: 'ess-tracker', version: 1, saved: new Date().toISOString(), goals: goals ?? null, foods, entries, weights };
}
// Prüft eine Sicherung, bevor irgendetwas ersetzt wird. Gibt einen Fehlertext oder null zurück.
export function checkBackup(b) {
  if (!b || b.app !== 'ess-tracker' || ![b.foods, b.entries, b.weights].every(Array.isArray)) return 'Das ist keine Sicherung aus dieser App.';
  if (b.version > 1) return 'Die Sicherung stammt aus einer neueren Version der App.';
  const day = /^\d{4}-\d\d-\d\d$/, n = x => x && typeof x === 'object';
  if (!b.foods.every(f => n(f) && typeof f.id === 'string' && typeof f.name === 'string' && n(f.n))
    || !b.entries.every(e => n(e) && typeof e.id === 'string' && day.test(e.day) && typeof e.name === 'string' && Number.isFinite(e.amount) && n(e.n))
    || !b.weights.every(w => n(w) && day.test(w.day) && Number.isFinite(w.kg) && (w.kfa == null || Number.isFinite(w.kfa)))) return 'Die Sicherungsdatei ist beschädigt.';
  return null;
}
// Ersetzt alles in einem Schritt: klappt etwas nicht, bleibt der alte Stand vollständig erhalten.
export async function importAll(b) {
  const t = db.transaction(['foods', 'entries', 'weights', 'kv'], 'readwrite'), f = finished(t);
  for (const s of ['foods', 'entries', 'weights']) { const o = t.objectStore(s); o.clear(); for (const x of b[s]) o.put(x); }
  if (b.goals) t.objectStore('kv').put(b.goals, 'goals'); else t.objectStore('kv').delete('goals');
  await f;
}
export async function wipe() {
  const t = db.transaction(['foods', 'entries', 'weights', 'kv'], 'readwrite'), f = finished(t);
  for (const s of ['foods', 'entries', 'weights', 'kv']) t.objectStore(s).clear();
  await f;
}
