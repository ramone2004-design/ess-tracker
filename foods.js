// Lebensmittel finden: BLS (lokal) und Open Food Facts (online).
import { parseNum, normCode } from './calc.js';

export const OFF_FIELDS = 'code,product_name,product_name_de,generic_name_de,brands,quantity,product_quantity,product_quantity_unit,serving_quantity,serving_quantity_unit,nutrition_data_per,nutriments';

// ---------- Suche in Listen ----------
export const fold = s => String(s).toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Alltagswort -> Wort im Bundeslebensmittelschlüssel
const SYN = {
  ei: 'huhnerei', eier: 'huhnerei', ruhrei: 'huhnerei ruhrei', eiweiss: 'eiklar', semmel: 'weizenbrotchen', brotchen: 'weizenbrotchen', nudeln: 'teigwaren', nudel: 'teigwaren',
  pasta: 'teigwaren', spaghetti: 'teigwaren', huhnchen: 'hahnchen', huhn: 'hahnchen', putenbrust: 'pute brust', hahnchenbrust: 'hahnchen brust',
  hack: 'hackfleisch', rinderhack: 'rind hackfleisch', rinderhackfleisch: 'rind hackfleisch', mohre: 'karotte', mohren: 'karotte', cola: 'colagetrank',
  lauch: 'porree', erdapfel: 'kartoffel', kartoffeln: 'kartoffel', bananen: 'banane', tomaten: 'tomate', karotten: 'karotte', mandeln: 'mandel',
  pommes: 'pommes frites', vollmilch: 'milch 3,5', kase: 'kase',
};
const words = s => fold(s).split(/[^a-z0-9,%]+/).filter(Boolean);

export function prepare(name) { return { f: fold(name), w: words(name), j: fold(name).replace(/[^a-z0-9]/g, '') }; }

function match(tokens, p) {
  let score = 0;
  for (const t of tokens) {
    const i = p.w.indexOf(t);
    if (p.w.length > 1 && p.w[0] + p.w[1] === t) score += 120;      // "haferflocken" = "Hafer Flocken"
    else if (i === 0) score += p.f[t.length] === '-' ? 50 : 100;   // "Hackfleisch-Sauce" ist kein Hackfleisch
    else if (i > 0) score += 60;
    else if (p.w[0]?.startsWith(t)) score += 55;
    else if (p.w.some(w => w.startsWith(t))) score += 35;
    else if (t.length > 2 && p.w.some(w => w.endsWith(t))) score += 30;
    else if (t.length > 2 && p.j.startsWith(t)) score += 50;
    else if (t.length > 2 && p.j.includes(t)) score += 12;
    else return 0;
  }
  return score / tokens.length;
}
// list: [{p: prepare(name), weight?, ...}] -> beste Treffer
export function search(list, query, max = 40) {
  const raw = words(query);
  if (!raw.length) return [];
  const syn = raw.flatMap(t => (SYN[t] ?? t).split(' '));
  const hits = [];
  for (const x of list) {
    const a = match(raw, x.p), b = syn.join() === raw.join() ? 0 : match(syn, x.p);
    const s = Math.max(a, b);
    if (s) hits.push([s + (x.weight ?? 0) - Math.min(25, x.p.f.length * .3), x]);
  }
  return hits.sort((a, b) => b[0] - a[0]).slice(0, max).map(h => h[1]);
}

// ---------- BLS ----------
export function fromBls([code, name, kcal, p, c, f, sugar, fiber, sat, salt]) {
  return { id: 'bls:' + code, src: 'bls', name, brand: '', code: null, unit: 'g', portion: null, pack: null,
    n: { kcal, p, c, f, sugar, fiber, sat, salt } };
}
// Grundzutaten vor fertigen Gerichten (Gruppen X und Y); roh und gekocht vor Exoten
export function blsIndex(rows) {
  return rows.map(r => ({ row: r, p: prepare(r[1]),
    weight: (/^[XY]/.test(r[0]) ? -12 : 0) + (/, (roh|gekocht)$| roh$/.test(r[1]) ? 6 : 0) - (/Pulver|Konserve|getrocknet|Trockenprodukt|tiefgefroren|Grieß|Mehl|Stärke/.test(r[1]) ? 10 : 0) }));
}

// ---------- Open Food Facts ----------
const pos = v => { const x = parseNum(v); return x != null && x >= 0 ? x : null; };
// Die Suche liefert Marken teils als Kürzel ("xx:gut-gunstig")
const nice = s => /[A-ZÄÖÜ ]/.test(s) ? s : s.replace(/-/g, ' ').replace(/(^| )\p{L}/gu, c => c.toUpperCase());
const brandOf = b => nice((Array.isArray(b) ? b : String(b ?? '').split(',')).map(s => s.replace(/^[a-z]{2}:/, '').trim()).filter(Boolean)[0] ?? '');

export function fromOff(p) {
  const m = p.nutriments ?? {}, g = k => pos(m[k + '_100g']);
  const cap = v => v != null && v <= 100.5 ? v : null;          // mehr als 100 g je 100 g ist ein Eingabefehler
  const kj = pos(m['energy-kj_100g']) ?? g('energy');
  let kcal = pos(m['energy-kcal_100g']) ?? (kj == null ? null : Math.round(kj / 4.184));
  if (kcal > 950) kcal = null;
  const isMl = /^(ml|cl|l)$/i.test(p.product_quantity_unit ?? '') || p.nutrition_data_per === '100ml' || /\d\s*(ml|cl|l)\b/i.test(p.quantity ?? '');
  const amt = v => { const x = pos(v); return x > 0 && x <= 5000 ? x : null; };
  return {
    id: 'off:' + (normCode(p.code) ?? p.code), src: 'off', code: normCode(p.code) ?? String(p.code),
    name: (p.product_name_de || p.product_name || p.generic_name_de || '').trim(), brand: brandOf(p.brands),
    unit: isMl ? 'ml' : 'g', portion: amt(p.serving_quantity), pack: amt(p.product_quantity),
    n: { kcal, p: cap(g('proteins')), c: cap(g('carbohydrates')), f: cap(g('fat')), sugar: cap(g('sugars')), fiber: cap(g('fiber')), sat: cap(g('saturated-fat')), salt: cap(g('salt')) },
  };
}

// Fehlerarten: 'offline' (kein Netz), 'busy' (Dienst antwortet nicht richtig)
export class LookupError extends Error { constructor(kind) { super(kind); this.kind = kind; } }
async function getJson(url, fetchFn, ms) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  let r;
  try {
    r = await fetchFn(url, { signal: ac.signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new LookupError('busy');
    return await r.json();
  } catch (e) {
    if (e instanceof LookupError) throw e;
    throw new LookupError(ac.signal.aborted || r ? 'busy' : 'offline');
  } finally { clearTimeout(t); }
}
export async function lookupBarcode(code, fetchFn = fetch) {
  const j = await getJson(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${OFF_FIELDS}`, fetchFn, 12000);
  return j?.product && j.status !== 0 ? fromOff({ ...j.product, code }) : null;
}
export async function searchOff(q, fetchFn = fetch) {
  // Sonderzeichen der Suchsprache entfernen, sonst lehnt der Dienst die Anfrage ab
  const clean = q.replace(/[^\p{L}\p{N}%,.\s]/gu, ' ').trim();
  if (!clean) return [];
  const j = await getJson(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(clean)}&langs=de&page_size=30&fields=${OFF_FIELDS}`, fetchFn, 12000);
  const seen = new Set();
  return (j?.hits ?? []).map(fromOff).filter(f => f.name && f.n.kcal != null && !seen.has(f.id) && seen.add(f.id));
}
