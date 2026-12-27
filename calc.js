// Reine Rechenlogik, ohne Browser und ohne Speicher (getestet in tests/).
export const KEYS = ['kcal', 'p', 'c', 'f', 'sugar', 'fiber', 'sat', 'salt'];
export const MEALS = [
  { id: 'f', name: 'Frühstück' }, { id: 'm', name: 'Mittag' },
  { id: 'a', name: 'Abend' }, { id: 's', name: 'Snacks' },
];

// ---------- Datum (immer lokal, nie UTC) ----------
const two = n => String(n).padStart(2, '0');
export const dayOf = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const toDate = day => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12); };
export const addDays = (day, n) => { const d = toDate(day); d.setDate(d.getDate() + n); return dayOf(d); };
export const lastDays = (end, n) => Array.from({ length: n }, (_, i) => addDays(end, i - n + 1));
export const mealNow = (h = new Date().getHours()) => h < 4 ? 's' : h < 11 ? 'f' : h < 15 ? 'm' : h < 17 ? 's' : h < 22 ? 'a' : 's';

// ---------- Zahlen ----------
// "1.234,5" "1,5" "1.5" -> Zahl; leer oder Unsinn -> null
export function parseNum(s) {
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  let t = String(s ?? '').trim().replace(/\s/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  return /^\d*\.?\d+$|^\d+\.$/.test(t) ? Number(t) : null;
}
export const fmt = (v, digits = 0) => v == null ? '–' : v.toLocaleString('de-DE', { maximumFractionDigits: digits });
export const fmtIn = v => v == null ? '' : String(Math.round(v * 100) / 100).replace('.', ',');

// ---------- Barcode ----------
export function checkDigitOk(code) {
  if (!/^(\d{8}|\d{13})$/.test(code)) return false;
  const d = [...code].map(Number), last = d.pop();
  const sum = d.reverse().reduce((s, x, i) => s + x * (i % 2 ? 1 : 3), 0);
  return (10 - sum % 10) % 10 === last;
}
// Ziffern -> EAN-8 oder EAN-13 (UPC-A mit 12 Stellen bekommt die führende Null); ungültig -> null
export function normCode(raw) {
  let c = String(raw ?? '').replace(/[\s-]/g, '');
  if (/^\d{12}$/.test(c)) c = '0' + c;
  return checkDigitOk(c) ? c : null;
}
// 13-stellig mit 2 am Anfang: vom Laden selbst vergeben (Wurst- und Käsetheke, Obst mit Waage)
export const isStoreCode = c => c.length === 13 && c[0] === '2';

// ---------- Nährwerte ----------
export function scale(n, amount) {
  const o = {};
  for (const k of KEYS) o[k] = n[k] == null ? null : n[k] * amount / 100;
  return o;
}
// Summe; missing zählt, bei wie vielen Teilen der Wert unbekannt war
export function sum(list) {
  const o = { missing: {} };
  for (const k of KEYS) { o[k] = 0; o.missing[k] = 0; }
  for (const n of list) for (const k of KEYS) n[k] == null ? o.missing[k]++ : o[k] += n[k];
  return o;
}
export const sumEntries = es => sum(es.map(e => scale(e.n, e.amount)));

// Gericht: Zutaten [{n, amount}] und Gesamtgewicht -> Werte je 100 g.
// Fehlt ein Wert bei einer Zutat, ist er auch beim Gericht unbekannt.
export function recipePer100(items, total) {
  const s = sum(items.map(i => scale(i.n, i.amount))), o = {};
  for (const k of KEYS) o[k] = s.missing[k] || !total ? null : s[k] * 100 / total;
  return o;
}

// Passt die Energie grob zu den Nährwerten? Findet Tippfehler und kJ/kcal-Verwechslungen.
export function kcalLooksOff(n) {
  if ([n.kcal, n.p, n.c, n.f].some(v => v == null)) return false;
  const est = n.p * 4 + n.c * 4 + n.f * 9 + (n.fiber ?? 0) * 2;
  return n.kcal > est * 2 + 40 && n.p + n.c + n.f > 5 || est > n.kcal * 1.6 + 40;
}

// Richtwert nach Mifflin-St Jeor
export function calcGoals({ sex, age, cm, kg, act, aim }) {
  const base = 10 * kg + 6.25 * cm - 5 * age + (sex === 'm' ? 5 : -161);
  const need = base * act;
  const kcal = Math.round(Math.max(base, need * ({ ab: .85, halt: 1, auf: 1.1 })[aim]) / 10) * 10;
  const p = Math.round(kg * 1.8 / 5) * 5, f = Math.round(kcal * .3 / 9 / 5) * 5;
  return { kcal, p, f, c: Math.max(0, Math.round((kcal - p * 4 - f * 9) / 4 / 5) * 5) };
}

// ---------- Wiegen: Einträge {day, kg, kfa?}, aufsteigend nach Tag ----------
// Fehlertext oder null
export function checkBody(kg, kfa) {
  if (!(kg >= 20 && kg <= 400)) return 'Trag dein Gewicht in Kilogramm ein, zum Beispiel 82,5.';
  if (kfa != null && !(kfa >= 2 && kfa <= 75)) return 'Trag den Körperfettanteil in Prozent ein, zum Beispiel 18,5.';
  return null;
}
export const bodyMass = w => w?.kfa == null ? null : { fat: w.kg * w.kfa / 100, lean: w.kg * (1 - w.kfa / 100) };
export const lastBefore = (ws, day, key = 'kg') => ws.findLast(w => w.day < day && w[key] != null) ?? null;
// Mittel der letzten 7 Tage und der 7 Tage davor
export function weekTrend(ws, day, key) {
  const mean = (a, b) => { const v = ws.filter(w => w.day >= a && w.day <= b && w[key] != null).map(w => w[key]); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  return { now: mean(addDays(day, -6), day), before: mean(addDays(day, -13), addDays(day, -7)) };
}
export function signed(v, digits = 1) {
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  return r === 0 ? '±0' : (r > 0 ? '+' : '−') + fmt(Math.abs(r), digits);
}
