// Oberfläche. Alle Texte aus Datenbanken oder Eingaben laufen durch esc().
import * as C from './calc.js';
import * as F from './foods.js';
import * as DB from './store.js';
import { startCamera, readImage } from './scanner.js';

const VERSION = '1.1';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const { fmt, fmtIn, parseNum, MEALS } = C;
const MACROS = [['p', 'Eiweiß'], ['c', 'Kohlenhydrate'], ['f', 'Fett']];
const LABELS = { kcal: 'Energie (kcal)', f: 'Fett', sat: 'davon gesättigt', c: 'Kohlenhydrate', sugar: 'davon Zucker', fiber: 'Ballaststoffe', p: 'Eiweiß', salt: 'Salz' };
const ORDER = ['kcal', 'f', 'sat', 'c', 'sugar', 'fiber', 'p', 'salt'];
// Übliche Stückgewichte (Richtwerte) für Lebensmittel ohne Packungsangabe
const PIECES = [[/^Hühnerei (roh|gekocht)$/, 'Ei', 58], [/^Banane roh/, 'Banane', 120], [/^Apfel( geschält)?,? roh/, 'Apfel', 150], [/^Birne.* roh/, 'Birne', 150], [/^Orange.* roh/, 'Orange', 150],
  [/^Tomate roh/, 'Tomate', 80], [/^Karotte\/Möhre, roh/, 'Möhre', 80], [/^Kartoffel .*(roh|gekocht)$/, 'Kartoffel', 90], [/brötchen/i, 'Brötchen', 60], [/^[^,]*brot(?! )/i, 'Scheibe', 45],
  [/öl$/, 'Esslöffel', 10], [/^Butter (gesalzen|mild|Süß|Sauer)/i, 'für ein Brot', 10], [/^(Gouda|Edamer|Emmentaler|Tilsiter)/, 'Scheibe', 25]];

const S = { tab: 'heute', day: C.dayOf(), goals: null, foods: new Map(), bls: null, meal: C.mealNow(), pick: false, seg: 'zuletzt', range: 7, draft: null, weigh: false };
const shown = new Map();          // Treffer, die gerade irgendwo in einer Liste stehen
let cur = null, edit = null;      // cur: {food, entry} im Mengen-Fenster; edit: {food, msg, then} im Formular

// ---------- Hilfen ----------
const dayName = d => {
  const t = C.dayOf(), short = C.toDate(d).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
  return d === t ? 'Heute, ' + C.toDate(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' }) : d === C.addDays(t, -1) ? 'Gestern, ' + C.toDate(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' }) : short;
};
const mealName = id => MEALS.find(m => m.id === id).name;
let toastT;
function toast(msg, undo) {
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button>Rückgängig</button>' : ''}`;
  if (undo) t.querySelector('button').onclick = async () => { t.hidePopover?.(); await undo(); render(); };
  if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); }
  clearTimeout(toastT); toastT = setTimeout(() => t.hidePopover?.(), undo ? 7000 : 3500);
}
const show = id => { const d = $(id); if (!d.open) d.showModal(); d.scrollTop = 0; };
const hide = id => { const d = $(id); if (id === 'dScan') stopCam(); if (d.open) d.close(); };
function ask(title, text, yes, danger) {
  const d = $('dAsk');
  d.innerHTML = `<div class="stack"><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row"><button data-r="0">Abbrechen</button><button class="${danger ? 'red' : 'main'}" data-r="1" style="flex:1">${esc(yes)}</button></div></div>`;
  d.showModal();
  return new Promise(ok => {
    let r = false;
    d.onclick = e => { const b = e.target.closest('[data-r]'); if (b) { r = b.dataset.r === '1'; d.close(); } };
    d.onclose = () => { d.onclick = d.onclose = null; ok(r); };
  });
}
async function loadBls() {
  if (S.bls) return S.bls;
  const r = await fetch('bls.json');
  if (!r.ok) throw new Error('bls');
  return S.bls = F.blsIndex(await r.json());
}
const per = f => `${fmt(f.n.kcal)} kcal je 100 ${f.unit}`;
const lastAmount = f => f.last ?? f.portion ?? 100;

// ---------- Wiegen ----------
const weights = async () => (await DB.all('weights')).sort((a, b) => a.day < b.day ? -1 : 1);
const pct = v => fmt(v, 1) + ' %';
function weighBox(ws) {
  if (S.day > C.dayOf()) return '';
  const w = ws.find(x => x.day === S.day);
  if (w && S.weigh !== S.day) {
    const k = C.lastBefore(ws, S.day), f = C.lastBefore(ws, S.day, 'kfa'), since = p => p.day === C.addDays(S.day, -1) ? 'zum Vortag' : 'seit ' + shortDay(p.day);
    const parts = [k && `${C.signed(w.kg - k.kg)} kg ${since(k)}`, f && w.kfa != null && `${C.signed(w.kfa - f.kfa)} Prozentpunkte KFA${k && f.day === k.day ? '' : ' ' + since(f)}`].filter(Boolean);
    return `<div class="weigh"><div><b>${fmt(w.kg, 1)} kg${w.kfa != null ? ` · ${pct(w.kfa)} KFA` : ''}</b><small>${parts.join(', ') || 'Erste Messung'}</small></div><button data-act="weigh">Ändern</button></div>`;
  }
  const last = C.lastBefore(ws, S.day), lf = C.lastBefore(ws, S.day, 'kfa'), hint = [last && `${fmt(last.kg, 1)} kg`, lf && `${pct(lf.kfa)} KFA`].filter(Boolean).join(' · ');
  return `<form class="weigh" data-form="weigh"><label>Gewicht (kg)<input id="wk" inputmode="decimal" autocomplete="off" value="${fmtIn(w?.kg)}" placeholder="z. B. 82,5"></label><label>KFA (%)<input id="wf" inputmode="decimal" autocomplete="off" value="${fmtIn(w?.kfa)}" placeholder="freiwillig"></label><button class="main">Speichern</button>${hint ? `<small>Zuletzt: ${hint}</small>` : ''}${w ? '<button type="button" class="plain red" data-act="delweigh">Messung löschen</button>' : ''}<p id="wErr" class="warn" role="alert" hidden></p></form>`;
}
async function saveWeigh() {
  const day = S.day, err = (t, id) => { $('wErr').textContent = t; $('wErr').hidden = false; $(id).focus(); }, raw = $('wf').value.trim(), kg = parseNum($('wk').value), kfa = parseNum(raw);
  if (raw && kfa == null) return err('Trag den Körperfettanteil in Prozent ein, zum Beispiel 18,5.', 'wf');
  const bad = C.checkBody(kg, kfa); if (bad) return err(bad, C.checkBody(kg, null) ? 'wk' : 'wf');
  const old = (await weights()).find(w => w.day === day);
  await DB.put('weights', { day, kg, kfa }); S.weigh = false; await render(true);
  toast(kfa == null ? `${fmt(kg, 1)} kg gespeichert` : `${fmt(kg, 1)} kg und ${pct(kfa)} KFA gespeichert`, () => old ? DB.put('weights', old) : DB.del('weights', day));
}

// ---------- Heute ----------
// Bohrkern: jede Mahlzeit ist eine Schicht, unten das Frühstück. Volle Höhe = Tagesziel, ohne Ziel = alles Gegessene.
function core(by, total, goal) {
  const H = 196, max = Math.max(goal ?? 0, total) || 1, eaten = by.filter(m => m.s.kcal > 0);
  let sum = 0;
  const layers = eaten.map((m, i) => {
    const h = m.s.kcal / max * H; sum += m.s.kcal;
    const y = H - sum / max * H, a = Math.min(5, h / 2) * (i % 2 ? -1 : 1), top = y < 1 ? 'M0 -4H104' : `M0 ${y + a / 2}C22 ${y - a} 40 ${y - a} 58 ${y}S88 ${y + a} 104 ${y - a / 3}`;
    return `<path class="${m.id}" d="${top}V${H + 4}H0z"><title>${m.name}: ${fmt(m.s.kcal)} kcal</title></path>`;
  }).reverse().join('');
  const over = goal && total > goal ? `<line x1="0" x2="104" y1="${H - goal / max * H}" y2="${H - goal / max * H}"/>` : '';
  const label = (goal ? `${fmt(total)} von ${fmt(goal)} kcal` : `${fmt(total)} kcal`) + eaten.map(m => `, ${m.name} ${fmt(m.s.kcal)}`).join('');
  return `<svg class="core" viewBox="0 0 104 ${H}" role="img" aria-label="${label}"><g>${layers}</g>${over}</svg>`;
}
async function viewToday() {
  const es = (await DB.entriesBetween(S.day, S.day)).sort((a, b) => a.ts - b.ts), t = C.sumEntries(es), g = S.goals;
  const by = MEALS.map(m => ({ ...m, es: es.filter(e => e.meal === m.id) })).map(m => ({ ...m, s: C.sumEntries(m.es) }));
  const left = g ? Math.round(g.kcal) - Math.round(t.kcal) : 0;
  const ios = navigator.standalone === false, ws = await weights();
  return `
  <div class="day">
    <nav><button class="ar" data-act="day" data-n="-1" aria-label="Tag zurück">‹</button><button data-act="today"${S.day === C.dayOf() ? ' disabled style="opacity:1"' : ''}>${esc(dayName(S.day))}</button><button class="ar" data-act="day" data-n="1" aria-label="Tag vor">›</button></nav>
    <div class="top"><div>${g ? `<div class="num">${fmt(Math.abs(left))}</div><p>${left >= 0 ? 'kcal übrig' : 'kcal über dem Ziel'}</p><p class="of">${fmt(t.kcal)} von ${fmt(g.kcal)} kcal gegessen</p>`
      : `<div class="num">${fmt(t.kcal)}</div><p>kcal gegessen</p><button class="btnday" data-act="tab" data-v="mehr">Tagesziel festlegen</button>`}</div>${core(by, t.kcal, g?.kcal)}</div>
  </div>
  ${weighBox(ws)}
  <div class="macro">${MACROS.map(([k, name]) => `<div><b>${name}</b><u>${g?.[k] ? `<i style="width:${Math.min(100, t[k] / g[k] * 100)}%"></i>` : ''}</u><span>${t.missing[k] ? 'mind. ' : ''}${fmt(t[k])}${g?.[k] ? ' / ' + fmt(g[k]) : ''} g</span></div>`).join('')}</div>
  ${ios ? '<div class="pad" style="padding-bottom:0"><p class="note"><b>Zuerst auf den Startbildschirm legen:</b> in Safari auf Teilen tippen, dann „Zum Home-Bildschirm“. Trage erst dort ein, denn Safari und das Symbol speichern getrennt.</p></div>' : ''}
  ${by.map(m => `<section class="meal ${m.id}"><header><i aria-hidden="true"></i><h2>${m.name}</h2><span>${m.es.length ? fmt(m.s.kcal) + ' kcal' : ''}</span><button data-act="add" data-meal="${m.id}" aria-label="${m.name}: hinzufügen">+</button></header>
    <ul>${m.es.map(e => `<li><button class="it" data-act="entry" data-id="${esc(e.id)}"><span>${esc(e.name)}<small>${fmt(e.amount, 1)} ${esc(e.unit)}${e.brand ? ' · ' + esc(e.brand) : ''}</small></span><span>${fmt(e.n.kcal * e.amount / 100)}</span></button></li>`).join('')}</ul></section>`).join('')}`;
}

// ---------- Verlauf ----------
const niceMax = v => { const p = 10 ** Math.floor(Math.log10(v || 1)); return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(k => k * p).find(x => x >= v); };
const shortDay = d => C.toDate(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
const longDay = d => C.toDate(d).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
let charts = [];
async function viewHistory() {
  const end = C.dayOf(), days = C.lastDays(end, S.range), es = await DB.entriesBetween(days[0], end);
  const map = Map.groupBy ? Map.groupBy(es, e => e.day) : es.reduce((m, e) => m.set(e.day, [...(m.get(e.day) ?? []), e]), new Map());
  const rows = days.map(d => ({ d, s: map.has(d) ? C.sumEntries(map.get(d)) : null }));
  const full = rows.filter(r => r.s && r.d !== end), avg = k => full.length ? full.reduce((a, r) => a + r.s[k], 0) / full.length : null;
  const ws = await weights(), wIn = ws.filter(w => w.day >= days[0] && w.day <= end), wOf = d => wIn.find(w => w.day === d), hasF = wIn.some(w => w.kfa != null);
  const tk = C.weekTrend(ws, end, 'kg'), tf = C.weekTrend(ws, end, 'kfa'), mass = C.bodyMass(ws.findLast(w => w.kfa != null));
  const week = (t, u, d) => `${t.now == null ? '–' : fmt(t.now, 1) + ' ' + u}</b>${d}${t.now != null && t.before != null ? `<small>${C.signed(t.now - t.before)} zur Vorwoche</small>` : ''}`;
  const g = S.goals;
  charts = [
    { id: 'chK', kind: 'bar', days, unit: 'kcal', goal: g?.kcal, v: rows.map(r => r.s && r.s.kcal) },
    { id: 'chP', kind: 'bar', days, unit: 'g', goal: g?.p, v: rows.map(r => r.s && r.s.p) },
    { id: 'chW', kind: 'line', days, unit: 'kg', digits: 1, v: days.map(d => wOf(d)?.kg ?? null) },
    { id: 'chF', kind: 'line', days, unit: '%', digits: 1, v: days.map(d => wOf(d)?.kfa ?? null) },
  ];
  const chart = (id, title) => `<div class="chart" id="${id}"><h3>${title}</h3><p class="read mute"></p><svg role="img" aria-label="${title}, Werte stehen in der Tabelle darunter"></svg></div>`;
  return `<div class="pad"><h1>Verlauf</h1>
    <div class="chips" style="margin-top:14px" role="group" aria-label="Zeitraum">${[7, 30, 90].map(n => `<button data-act="range" data-n="${n}" aria-pressed="${S.range === n}">${n} Tage</button>`).join('')}</div>
    <div class="tiles"><div><b>${fmt(avg('kcal'))}</b>kcal am Tag</div><div><b>${avg('p') == null ? '–' : fmt(avg('p')) + ' g'}</b>Eiweiß am Tag</div><div><b>${full.length}</b>${full.length === 1 ? 'Tag' : 'Tage'} mit Einträgen</div></div>
    <small>Durchschnitt nur über Tage mit Einträgen, ohne heute.</small>
    ${es.length ? chart('chK', 'Kalorien') + chart('chP', 'Eiweiß') : '<p class="note" style="margin-top:18px">In diesem Zeitraum steht noch nichts. Sobald du etwas einträgst, siehst du hier deine Tage.</p>'}
    <section class="next"><h2>Gewicht und KFA</h2>
      ${ws.length ? `<div class="tiles two"><div><b>${week(tk, 'kg', 'Schnitt der letzten 7 Tage')}</div><div><b>${week(tf, '%', 'KFA im gleichen Schnitt')}</div></div>
      ${mass ? `<p style="margin-top:12px">Letzte Messung mit KFA: ${fmt(mass.fat, 1)} kg Fett, ${fmt(mass.lean, 1)} kg fettfreie Masse.</p>` : ''}
      ${wIn.length ? chart('chW', 'Gewicht in kg') : '<p class="note" style="margin-top:14px">In diesem Zeitraum hast du dich nicht gewogen.</p>'}${hasF ? chart('chF', 'Körperfettanteil in Prozent') : ''}`
      : '<p class="note" style="margin-top:12px">Trag morgens auf „Heute“ dein Gewicht ein, dann siehst du hier die Entwicklung.</p>'}</section>
    ${es.length || wIn.length ? `<details style="margin-top:18px"><summary>Als Tabelle</summary><table><thead><tr><th>Tag</th><th>kcal</th><th>Eiweiß</th><th>kg</th><th>KFA</th></tr></thead><tbody>
      ${rows.map((r, i) => r.s || wOf(r.d) ? `<tr><td>${shortDay(r.d)}</td><td>${r.s ? fmt(r.s.kcal) : '–'}</td><td>${r.s ? fmt(r.s.p) + ' g' : '–'}</td><td>${fmt(wOf(r.d)?.kg, 1)}</td><td>${wOf(r.d)?.kfa == null ? '–' : pct(wOf(r.d).kfa)}</td></tr>` : '').reverse().join('')}</tbody></table></details>` : ''}</div>`;
}
function drawChart(ch, sel) {
  const box = $(ch.id); if (!box) return;
  const svg = box.querySelector('svg'), W = svg.clientWidth, H = 190, L = 42, B = 22, T = 16, n = ch.days.length;
  if (!W) return;
  const known = ch.v.filter(v => v != null); if (!known.length) return;
  let lo = 0, hi = niceMax(Math.max(...known, ch.goal ?? 0));
  if (ch.kind === 'line') { lo = Math.max(0, Math.floor(Math.min(...known) - 1)); hi = Math.ceil(Math.max(...known) + 1); }
  const step = (W - L) / n, x = i => L + step * (i + .5), y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  if (sel == null) sel = ch.v.findLastIndex(v => v != null);
  const ticks = [lo, (lo + hi) / 2, hi], every = Math.ceil(n / 7);
  let o = ticks.map(v => `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v, 1)}</text>`).join('');
  o += ch.days.map((d, i) => (n - 1 - i) % every ? '' : `<text x="${x(i)}" y="${H - 4}" text-anchor="middle">${shortDay(d)}</text>`).join('');
  if (ch.kind === 'bar') {
    const w = Math.min(24, step - Math.min(2, step * .3)), r = Math.min(4, w / 2);
    o += ch.v.map((v, i) => { if (!v) return ''; const h = y(0) - y(v), q = Math.min(r, h), l = x(i) - w / 2; return `<path class="col${i === sel ? ' on' : ''}" d="M${l} ${y(0)}v${-(h - q)}q0 ${-q} ${q} ${-q}h${w - 2 * q}q${q} 0 ${q} ${q}v${h - q}z"/>`; }).join('');
    if (ch.goal) o += `<line x1="${L}" x2="${W}" y1="${y(ch.goal)}" y2="${y(ch.goal)}" stroke="var(--mute)" stroke-width="1.5" stroke-dasharray="6 4"/>`;
  } else {
    const pts = ch.v.map((v, i) => v == null ? null : [x(i), y(v), i]).filter(Boolean);
    o += `<polyline points="${pts.map(p => p[0] + ',' + p[1]).join(' ')}" fill="none" stroke="var(--bar)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` + pts.map(p => p[2] === sel || pts.length < 32 ? `<circle class="col${p[2] === sel ? ' on' : ''}" cx="${p[0]}" cy="${p[1]}" r="${p[2] === sel ? 5.5 : 4}" stroke="var(--bg)" stroke-width="2"/>` : '').join('');
  }
  o += ch.days.map((_, i) => `<rect class="hit" data-i="${i}" x="${x(i) - step / 2}" y="0" width="${step}" height="${H}"/>`).join('');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = o;
  box.querySelector('.read').textContent = `${longDay(ch.days[sel])}: ${ch.v[sel] == null ? 'kein Eintrag' : fmt(ch.v[sel], ch.digits ?? 0) + ' ' + ch.unit}${ch.goal ? ` (Ziel ${fmt(ch.goal)})` : ''}`;
  svg.onpointerover = svg.onclick = e => { const i = e.target.dataset?.i; if (i != null && +i !== sel) drawChart(ch, +i); };
}

// ---------- Mehr ----------
async function viewMore() {
  const g = S.goals ?? {}, last = await DB.getKv('backup');
  const own = [...S.foods.values()].filter(f => f.src === 'own' || f.src === 'recipe').length;
  const inp = (id, label, v, ph = '') => `<label>${label}<input id="${id}" inputmode="decimal" autocomplete="off" value="${fmtIn(v)}" placeholder="${ph}"></label>`;
  return `<div class="pad"><h1>Mehr</h1>
  <section><h2>Tagesziel</h2>
    <form data-form="goals" class="stack" style="margin-top:12px"><div class="g2">${inp('gk', 'Kalorien (kcal)', g.kcal)}${inp('gp', 'Eiweiß (g)', g.p, 'freiwillig')}${inp('gc', 'Kohlenhydrate (g)', g.c, 'freiwillig')}${inp('gf', 'Fett (g)', g.f, 'freiwillig')}</div>
      <button class="main">Ziel speichern</button></form>
    <details><summary>Richtwert ausrechnen</summary>
      <form data-form="calc" class="stack"><div class="g2">
        <label>Geschlecht<select id="cs"><option value="m">Mann</option><option value="w">Frau</option></select></label>${inp('ca', 'Alter')}${inp('ch', 'Größe (cm)')}${inp('cw', 'Gewicht (kg)')}
        <label style="grid-column:1/-1">Alltag und Sport<select id="cx"><option value="1.4">sitzend, wenig Sport</option><option value="1.6" selected>teils auf den Beinen, 2–3× Sport</option><option value="1.75">viel auf den Beinen, 3–5× Sport</option><option value="1.95">körperliche Arbeit und viel Sport</option></select></label>
        <label style="grid-column:1/-1">Vorhaben<select id="cz"><option value="halt">Gewicht halten</option><option value="ab">abnehmen</option><option value="auf">zunehmen</option></select></label></div>
        <button>Ausrechnen</button><small>Schätzung nach der Mifflin-St.-Jeor-Formel, für gesunde Erwachsene. Bei Krankheit oder in der Schwangerschaft bitte ärztlich klären.</small></form></details></section>
  <section><h2>Deine Lebensmittel</h2><p class="mute" style="margin:6px 0 12px">${own ? `${own} selbst angelegt` : 'Noch nichts selbst angelegt'}</p>
    <div class="row wrap"><button data-act="newfood">Lebensmittel anlegen</button><button data-act="newrecipe">Gericht anlegen</button></div></section>
  <section><h2>Sicherung</h2><p style="margin:6px 0 12px">Deine Daten liegen nur auf diesem Gerät. Speichere ab und zu eine Sicherung, zum Beispiel in deine Dateien oder Cloud. <span class="mute">Letzte Sicherung: ${last ? longDay(last) : 'noch keine'}.</span></p>
    <div class="row wrap"><button class="main" style="flex:none" data-act="export">Sicherung speichern</button><label class="btn">Sicherung laden<input type="file" id="import" accept=".json,application/json" hidden></label></div>
    <button class="plain red" data-act="wipe" style="margin-top:10px">Alle Daten löschen</button></section>
  <section><h2>Woher die Werte kommen</h2><p style="margin-top:6px">Markenprodukte: <a href="https://de.openfoodfacts.org" target="_blank" rel="noopener" style="color:inherit">Open Food Facts</a> (ODbL), von Freiwilligen eingetragen, deshalb im Zweifel mit der Packung vergleichen. Beim Suchen wird nur der Barcode oder das Suchwort dorthin geschickt.</p>
    <p style="margin-top:10px">Grundlebensmittel: Max Rubner-Institut (2025), <a href="https://blsdb.de" target="_blank" rel="noopener" style="color:inherit">Bundeslebensmittelschlüssel 4.0</a>, DOI 10.25826/Data20251217-134202-0, <a href="https://creativecommons.org/licenses/by/4.0/deed.de" target="_blank" rel="noopener" style="color:inherit">CC BY 4.0</a>, gekürzt und gerundet. Stückgewichte sind Richtwerte.</p>
    <p style="margin-top:10px"><a href="LIZENZEN.txt" target="_blank" style="color:inherit">Lizenzen</a> · Version ${VERSION}</p></section></div>`;
}

let gen = 0;
async function render(keep) {
  const my = ++gen, html = await ({ heute: viewToday, verlauf: viewHistory, mehr: viewMore })[S.tab]();
  if (my !== gen) return;
  $('view').innerHTML = html;
  if (!keep) { scrollTo(0, 0); document.querySelector('.core')?.classList.add('new'); }
  for (const b of document.querySelectorAll('#tabs [data-v]')) b.dataset.v === S.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  if (S.tab === 'verlauf') charts.forEach(c => drawChart(c));
}

// ---------- Hinzufügen ----------
function openAdd() {
  $('dAdd').innerHTML = `<header><h2>${S.pick ? 'Zutat suchen' : esc(mealName(S.meal))}</h2><button data-act="scan">Scannen</button><button data-act="close" class="x" aria-label="Schließen">×</button></header>
    <div class="pad stack"><form data-form="q"><input id="q" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" placeholder="Lebensmittel oder Marke" aria-label="Lebensmittel suchen"></form><div id="res" class="stack"></div></div>`;
  $('q').oninput = () => { S.online = null; results(); };
  show('dAdd'); results(); loadBls().then(results, () => {});
}
const item = f => {
  shown.set(f.id, f);
  return `<li><button class="it" data-act="food" data-id="${esc(f.id)}"><span>${esc(f.name || 'Ohne Namen')}<small>${f.brand ? esc(f.brand) + ' · ' : ''}${per(f)}</small></span></button>${f.used && !S.pick ? `<button class="quick" data-act="quick" data-id="${esc(f.id)}" aria-label="${esc(f.name)}: ${fmt(lastAmount(f), 1)} ${f.unit} sofort eintragen">+</button>` : ''}</li>`;
};
const list = fs => `<ul>${fs.map(item).join('')}</ul>`;
function results() {
  const box = $('res'); if (!box) return;
  const q = $('q').value.trim(), mine = [...S.foods.values()];
  if (!q) {
    const seg = { zuletzt: mine.filter(f => f.used).sort((a, b) => b.used - a.used).slice(0, 40), favoriten: mine.filter(f => f.fav).sort((a, b) => a.name.localeCompare(b.name, 'de')), meine: mine.filter(f => f.src === 'own' || f.src === 'recipe').sort((a, b) => a.name.localeCompare(b.name, 'de')) };
    const empty = { zuletzt: 'Was du einträgst, steht beim nächsten Mal hier. Suche oben oder scanne einen Barcode.', favoriten: 'Noch keine Favoriten. Öffne ein Lebensmittel und tippe auf „Als Favorit merken“.', meine: 'Hier stehen Lebensmittel und Gerichte, die du selbst anlegst.' };
    const l = seg[S.seg];
    box.innerHTML = `<div class="chips" role="group" aria-label="Liste">${[['zuletzt', 'Zuletzt'], ['favoriten', 'Favoriten'], ['meine', 'Meine']].map(([k, n]) => `<button data-act="seg" data-v="${k}" aria-pressed="${S.seg === k}">${n}</button>`).join('')}</div>
      ${l.length ? list(l) : `<p class="note">${empty[S.seg]}</p>`}
      ${S.seg === 'meine' ? '<div class="row wrap"><button data-act="newfood">Lebensmittel anlegen</button>' + (S.pick ? '' : '<button data-act="newrecipe">Gericht anlegen</button>') + '</div>' : ''}${l.some(f => f.used) && !S.pick ? '<small>Das Plus trägt sofort die letzte Menge ein.</small>' : ''}`;
    return;
  }
  const code = C.normCode(q);
  if (code) { box.innerHTML = `<button class="main" data-act="lookup" data-code="${code}">Barcode ${code} nachschlagen</button>`; return; }
  const own = F.search(mine.map(f => ({ food: f, p: F.prepare(f.name + ' ' + (f.brand ?? '')), weight: 20 })), q, 8).map(x => x.food);
  const ids = new Set(own.map(f => f.id)), base = S.bls ? F.search(S.bls, q, 25).map(x => F.fromBls(x.row)).filter(f => !ids.has(f.id)) : [];
  const on = S.online;
  const online = !on ? `<button data-act="online">Markenprodukte zu „${esc(q)}“ suchen</button>` : on.state === 'load' ? '<p role="status">Suche Markenprodukte …</p>'
    : on.state === 'ok' ? `<h3>Markenprodukte</h3>${on.list.length ? list(on.list.filter(f => !ids.has(f.id))) : '<p class="note">Keine Markenprodukte gefunden.</p>'}`
    : `<p class="note">${netMsg(on.state)}</p><button data-act="online">Nochmal versuchen</button>`;
  box.innerHTML = `${on ? online : ''}${own.length ? `<h3>Schon benutzt</h3>${list(own)}` : ''}${base.length ? `<h3>Grundlebensmittel</h3>${list(base)}` : S.bls && !own.length ? '<p class="note">Kein Grundlebensmittel mit diesem Namen.</p>' : ''}${on ? '' : online}<button class="plain" data-act="newfood">Selbst anlegen</button>`;
  if (!on && !own.length && !base.length) box.prepend(box.querySelector('[data-act=online]'));
}
const netMsg = k => k === 'offline' ? 'Keine Verbindung zum Internet. Grundlebensmittel und alles, was du schon benutzt hast, gehen auch so.' : 'Die Produktdatenbank antwortet gerade nicht. Versuch es in einer Minute noch einmal.';
async function online() {
  const q = $('q').value.trim(); if (!q || S.online?.state === 'load') return;
  const my = S.online = { state: 'load' }; results();
  try { my.list = await F.searchOff(q); my.state = 'ok'; } catch (e) { my.state = e.kind ?? 'busy'; }
  if (S.online === my) { results(); $('dAdd').scrollTop = 0; }
}

// ---------- Scannen ----------
let cam = null, camGen = 0;
const say = html => { $('scanMsg').innerHTML = html; };
async function openScan() {
  show('dScan'); $('codeIn').value = ''; $('torch').hidden = true; await runCamera();
}
async function runCamera() {
  stopCam(); const my = camGen; say('Kamera startet …');
  try {
    const c = await startCamera($('video'), code => { if (my === camGen) lookup(code); }, () => say('Der Scanner hat ein Problem. Tippe die Nummer unter dem Barcode ein.'));
    if (my !== camGen || !$('dScan').open) return c.stop();
    cam = c; $('torch').hidden = !c.torch; $('torch').textContent = 'Licht an'; say('Halte den Barcode in den Rahmen.');
    setTimeout(() => { if (my === camGen && cam) say('Noch nichts erkannt. Halte etwa 15 cm Abstand, bis das Bild scharf ist, und sorge für Licht.'); }, 7000);
  } catch (e) {
    if (my !== camGen) return;
    say(e.name === 'NotAllowedError' ? 'Die Kamera ist nicht erlaubt. Erlaube sie in den Einstellungen deines Browsers, wähle ein Foto oder tippe die Nummer ein.' : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'Hier ist keine Kamera verfügbar. Wähle ein Foto oder tippe die Nummer ein.' : 'Die Kamera lässt sich nicht starten. Wähle ein Foto oder tippe die Nummer ein.');
  }
}
function stopCam() { camGen++; cam?.stop(); cam = null; }
async function lookup(code) {
  stopCam(); const my = camGen, stale = () => my !== camGen || !$('dScan').open;
  const known = [...S.foods.values()].find(f => f.code === code);
  if (known) { hide('dScan'); return openFood(known); }
  show('dScan'); say(`Suche ${code} …`);
  let f;
  try { f = await F.lookupBarcode(code); } catch (e) {
    if (!stale()) say(`${netMsg(e.kind)}<br><button data-act="lookup" data-code="${code}">Nochmal versuchen</button> <button data-act="manual" data-code="${code}">Selbst eintragen</button>`);
    return;
  }
  if (stale()) return;
  hide('dScan');
  if (!f) return openEdit(blank(code), `Dieses Produkt kennt die Datenbank noch nicht.${C.isStoreCode(code) ? ' Der Barcode ist vom Laden selbst gedruckt, zum Beispiel an der Theke, und kann beim nächsten Einkauf anders sein.' : ''} Trag die Werte von der Packung ein, dann klappt der Barcode beim nächsten Mal.`);
  if (!f.name || f.n.kcal == null) return openEdit(f, 'In der Datenbank fehlen Angaben zu diesem Produkt. Ergänze sie bitte von der Packung.');
  openFood(f);
}
const blank = code => ({ id: code ? 'off:' + code : 'own:' + DB.newId(), src: 'own', code: code ?? null, name: '', brand: '', unit: 'g', portion: null, pack: null, n: Object.fromEntries(C.KEYS.map(k => [k, null])) });

// ---------- Menge ----------
function openFood(food, entry) {
  cur = { food, entry, meal: entry?.meal ?? S.meal };
  const f = food, u = f.unit, am = entry?.amount ?? lastAmount(f), chips = [];
  const add = (v, t) => { if (v > 0 && !chips.some(c => c[0] === v)) chips.push([v, t]); };
  if (f.portion) { add(f.portion, `1 Portion (${fmt(f.portion, 1)} ${u})`); add(f.portion * 2, '2 Portionen'); }
  const pc = f.src === 'bls' && PIECES.find(p => p[0].test(f.name));
  if (pc) { add(pc[2], `${pc[1]} (ca. ${pc[2]} g)`); add(pc[2] * 2, `2× (${pc[2] * 2} g)`); }
  if (f.pack && f.pack <= 1500) add(f.pack, `Packung (${fmt(f.pack)} ${u})`);
  add(100, `100 ${u}`);
  const stored = S.foods.get(f.id);
  $('dFood').innerHTML = `<form data-form="amount" class="stack"><div class="row" style="align-items:flex-start"><div style="flex:1"><h2 style="overflow-wrap:anywhere">${esc(f.name)}</h2>${f.brand ? `<p class="mute">${esc(f.brand)}</p>` : ''}</div><button type="button" data-act="close" class="x" aria-label="Schließen">×</button></div>
    ${food.src === 'off' && C.kcalLooksOff(food.n) ? '<p class="warn">Kalorien und Nährwerte passen hier nicht zusammen. Vergleiche sie mit der Packung.</p>' : ''}
    <label class="amount"><input id="amt" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${fmtIn(am)}" aria-label="Menge in ${u === 'ml' ? 'Milliliter' : 'Gramm'}"><span class="num">${u}</span></label>
    <div class="chips">${chips.map(([v, t]) => `<button type="button" data-act="chip" data-v="${v}">${esc(t)}</button>`).join('')}</div>
    <div class="live" id="live" aria-live="polite"></div>
    ${S.pick ? '' : `<div class="chips" role="group" aria-label="Mahlzeit">${MEALS.map(m => `<button type="button" data-act="meal" data-v="${m.id}" aria-pressed="${m.id === cur.meal}">${m.name}</button>`).join('')}</div>`}
    <p id="amtErr" class="warn" role="alert" hidden></p>
    <button class="main">${S.pick ? 'Als Zutat nehmen' : entry ? 'Änderung speichern' : S.day === C.dayOf() ? 'Eintragen' : `Eintragen für ${esc(dayName(S.day))}`}</button>
    <div class="row wrap" style="justify-content:space-between">${entry ? '<button type="button" class="red" data-act="delentry">Eintrag löschen</button>' : ''}<button type="button" data-act="fav" aria-pressed="${!!stored?.fav}">${stored?.fav ? 'Favorit entfernen' : 'Als Favorit merken'}</button></div>
    <details><summary>Alle Werte je 100 ${u}</summary><table><tbody>${ORDER.map(k => `<tr${/sat|sugar/.test(k) ? ' class="sub"' : ''}><td>${LABELS[k]}</td><td>${f.n[k] == null ? 'keine Angabe' : fmt(f.n[k], k === 'salt' ? 2 : 1) + (k === 'kcal' ? '' : ' g')}</td></tr>`).join('')}</tbody></table>
      <div class="row wrap" style="margin-top:12px"><button type="button" data-act="editfood">${f.src === 'recipe' ? 'Gericht ändern' : 'Werte ändern'}</button>${stored && (f.src === 'own' || f.src === 'recipe') ? '<button type="button" class="red" data-act="delfood">Aus „Meine“ löschen</button>' : ''}</div></details></form>`;
  $('amt').oninput = live; $('amt').onfocus = e => e.target.select();
  live(); show('dFood');
}
function live() {
  const a = parseNum($('amt').value), v = C.scale(cur.food.n, a ?? 0);
  $('live').innerHTML = [['kcal', 'kcal'], ['p', 'Eiweiß'], ['c', 'Kohlenh.'], ['f', 'Fett']].map(([k, n]) => `<div><b>${v[k] == null ? '–' : fmt(v[k], k === 'kcal' || v[k] >= 10 ? 0 : 1) + (k === 'kcal' ? '' : ' g')}</b>${n}</div>`).join('');
  for (const b of $('dFood').querySelectorAll('[data-act=chip]')) b.setAttribute('aria-pressed', String(+b.dataset.v === a));
}
async function remember(food, amount) {
  const old = S.foods.get(food.id) ?? {}, f = { ...old, ...food, fav: old.fav ?? food.fav ?? false, used: Date.now(), uses: (old.uses ?? 0) + 1, last: amount };
  await DB.put('foods', f); S.foods.set(f.id, f);
}
async function addEntry(food, amount, meal, day = S.day) {
  const e = { id: DB.newId(), day, meal, foodId: food.id, name: food.name, brand: food.brand ?? '', unit: food.unit, amount, n: food.n, ts: Date.now() };
  await DB.put('entries', e); await remember(food, amount);
  toast(`${food.name}: ${fmt(food.n.kcal * amount / 100)} kcal eingetragen`, () => DB.del('entries', e.id));
}
async function saveAmount() {
  const a = parseNum($('amt').value), err = $('amtErr');
  if (!(a > 0) || a > 10000) { err.textContent = a > 10000 ? 'Das ist mehr als 10 Kilo. Stimmt die Menge?' : 'Trag eine Menge ein, zum Beispiel 150.'; err.hidden = false; $('amt').focus(); return; }
  const { food, entry, meal } = cur;
  if (S.pick) { S.draft.items.push({ foodId: food.id, name: food.name, unit: food.unit, n: food.n, amount: a }); S.pick = false; hide('dFood'); hide('dAdd'); drawRecipe(); return; }
  if (entry) { await DB.put('entries', { ...entry, amount: a, meal, name: food.name, brand: food.brand ?? '', unit: food.unit, n: food.n }); toast('Änderung gespeichert'); }
  else await addEntry(food, a, meal);
  hide('dFood'); hide('dAdd'); if (S.tab !== 'heute') S.tab = 'heute'; render(true);
}

// ---------- Lebensmittel anlegen und ändern ----------
function openEdit(food, msg = '', then = openFood) {
  edit = { food, then, sure: false };
  const i = (id, label, v, extra = '') => `<label>${label}<input id="${id}" autocomplete="off" value="${esc(v)}" ${extra}></label>`, num = 'inputmode="decimal"';
  $('dEdit').innerHTML = `<header><h2>${food.name ? 'Werte ändern' : 'Lebensmittel anlegen'}</h2><button data-act="close" class="x" aria-label="Schließen">×</button></header>
  <form data-form="edit" class="pad stack">${msg ? `<p class="note">${esc(msg)}</p>` : ''}
    ${i('en', 'Name', food.name)}${i('eb', 'Marke (freiwillig)', food.brand)}
    <label>Angaben auf der Packung gelten für<select id="eu"><option value="g">100 g</option><option value="ml"${food.unit === 'ml' ? ' selected' : ''}>100 ml</option></select></label>
    <div class="g2">${ORDER.map(k => i('e_' + k, k === 'kcal' ? 'Energie in kcal' : LABELS[k] + ' (g)', fmtIn(food.n[k]), num)).join('')}</div>
    <div class="g2">${i('ep', 'Eine Portion (g/ml)', fmtIn(food.portion), num + ' placeholder="freiwillig"')}${i('ec', 'Barcode', food.code ?? '', 'inputmode="numeric" placeholder="freiwillig"')}</div>
    <p id="editErr" class="warn" role="alert" hidden></p><button class="main">Speichern</button></form>`;
  show('dEdit');
}
async function saveEdit() {
  const err = (t, id) => { $('editErr').textContent = t; $('editErr').hidden = false; $(id)?.focus(); };
  const name = $('en').value.trim(), n = {};
  if (!name) return err('Gib dem Lebensmittel einen Namen.', 'en');
  for (const k of C.KEYS) {
    const raw = $('e_' + k).value.trim(); n[k] = parseNum(raw);
    if (raw && n[k] == null) return err(`„${raw}“ ist keine Zahl.`, 'e_' + k);
    if (k !== 'kcal' && n[k] > 100) return err(`${LABELS[k]}: mehr als 100 g je 100 g geht nicht.`, 'e_' + k);
  }
  if (n.kcal == null) return err('Die Kalorien fehlen. Auf der Packung steht der Wert hinter „kcal“.', 'e_kcal');
  if (n.kcal > 950) return err('Mehr als 900 kcal je 100 g gibt es nicht. Hast du den kJ-Wert genommen? Nimm die kleinere Zahl hinter „kcal“.', 'e_kcal');
  const rawCode = $('ec').value.trim(), code = rawCode ? C.normCode(rawCode) : null;
  if (rawCode && !code) return err('Dieser Barcode hat einen Tippfehler. Prüfe die Nummer oder lass das Feld leer.', 'ec');
  if (code && [...S.foods.values()].some(f => f.code === code && f.id !== edit.food.id)) return err('Diesen Barcode hat schon ein anderes Lebensmittel.', 'ec');
  if (C.kcalLooksOff(n) && !edit.sure) { edit.sure = true; return err('Kalorien und Nährwerte passen nicht zusammen. Prüfe die Zahlen, oder tippe noch einmal auf Speichern, wenn sie stimmen.', 'e_kcal'); }
  const old = edit.food, por = parseNum($('ep').value);
  // Grundlebensmittel bleiben unverändert, die Änderung wird ein eigenes Lebensmittel
  const f = { ...old, id: old.src === 'bls' ? 'own:' + DB.newId() : old.id, src: 'own', name, brand: $('eb').value.trim(), unit: $('eu').value, code, portion: por > 0 ? por : null, n };
  await DB.put('foods', f); S.foods.set(f.id, f); hide('dEdit'); edit.then(f);
}

// ---------- Gericht ----------
function openRecipe(food, entry) {
  S.draft = food ? { id: food.id, name: food.name, items: food.items.map(i => ({ ...i })), total: food.total ?? null, portions: food.portions ?? null } : { id: 'own:' + DB.newId(), name: '', items: [], total: null, portions: null };
  S.draft.entry = entry; drawRecipe(); show('dRecipe');
}
const keepRecipe = () => { if ($('rn')) { S.draft.name = $('rn').value; S.draft.total = parseNum($('rt').value); S.draft.portions = parseNum($('rp').value); } };
function drawRecipe() {
  const d = S.draft, raw = d.items.reduce((s, i) => s + i.amount, 0);
  $('dRecipe').innerHTML = `<header><h2>Gericht</h2><button data-act="close" class="x" aria-label="Schließen">×</button></header><form data-form="recipe" class="pad stack">
    <label>Name<input id="rn" autocomplete="off" value="${esc(d.name)}" placeholder="z. B. Mein Shake"></label>
    <h3>Zutaten</h3><ul>${d.items.map((i, x) => `<li><span class="it" style="flex:1;padding:8px 0">${esc(i.name)}<small style="display:block">${fmt(i.amount, 1)} ${i.unit} · ${fmt(i.n.kcal * i.amount / 100)} kcal</small></span><button type="button" class="quick" data-act="delitem" data-i="${x}" aria-label="${esc(i.name)} entfernen">×</button></li>`).join('')}</ul>
    <button type="button" data-act="additem">Zutat hinzufügen</button>
    <div class="g2"><label>Gewicht fertig (g)<input id="rt" inputmode="decimal" autocomplete="off" value="${fmtIn(d.total)}" placeholder="${raw ? fmtIn(raw) : 'freiwillig'}"></label><label>Ergibt Portionen<input id="rp" inputmode="decimal" autocomplete="off" value="${fmtIn(d.portions)}" placeholder="freiwillig"></label></div>
    <small>Beim Kochen verdampft Wasser. Wenn du das fertige Gericht wiegst, stimmen die Werte je 100 g genauer.</small>
    <div class="live" id="rlive"></div><p id="recErr" class="warn" role="alert" hidden></p><button class="main">Gericht speichern</button></form>`;
  $('rt').oninput = $('rp').oninput = recLive; recLive();
}
function recLive() {
  const d = S.draft, t = parseNum($('rt').value) || d.items.reduce((s, i) => s + i.amount, 0), p = parseNum($('rp').value), n = C.recipePer100(d.items, t), k = p > 0 ? t / p : t, v = C.scale(n, k);
  $('rlive').innerHTML = d.items.length ? [['kcal', p > 0 ? 'kcal je Portion' : 'kcal gesamt'], ['p', 'Eiweiß'], ['c', 'Kohlenh.'], ['f', 'Fett']].map(([k, l]) => `<div><b>${fmt(v[k])}${k === 'kcal' || v[k] == null ? '' : ' g'}</b>${l}</div>`).join('') : '';
}
async function saveRecipe() {
  keepRecipe(); const d = S.draft, err = t => { $('recErr').textContent = t; $('recErr').hidden = false; };
  if (!d.name.trim()) return err('Gib dem Gericht einen Namen.');
  if (!d.items.length) return err('Füge mindestens eine Zutat hinzu.');
  const raw = d.items.reduce((s, i) => s + i.amount, 0), t = d.total > 0 ? d.total : raw, n = C.recipePer100(d.items, t);
  if (n.kcal > 950) return err('Das fertige Gewicht ist zu klein für diese Zutaten.');
  const f = { ...(S.foods.get(d.id) ?? {}), id: d.id, src: 'recipe', name: d.name.trim(), brand: '', code: null, unit: 'g', pack: null, portion: d.portions > 0 ? Math.round(t / d.portions) : Math.round(t), n, items: d.items, total: d.total > 0 ? d.total : null, portions: d.portions > 0 ? d.portions : null };
  delete f.last;
  await DB.put('foods', f); S.foods.set(f.id, f); S.draft = null; hide('dRecipe'); openFood(f, d.entry);
}

// ---------- Sicherung ----------
async function backup() {
  const file = new File([JSON.stringify(await DB.exportAll())], `Ess-Tracker ${C.dayOf()}.json`, { type: 'application/json' });
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; saveFile(file); } }
  else saveFile(file);
  await DB.setKv('backup', C.dayOf()); toast('Sicherung erstellt'); render(true);
}
function saveFile(file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
async function restore(file) {
  let b; try { b = JSON.parse(await file.text()); } catch { b = null; }
  const bad = DB.checkBackup(b); if (bad) return toast(bad);
  const n = (await DB.all('entries')).length;
  if (!await ask('Sicherung laden?', `Die Sicherung vom ${new Date(b.saved).toLocaleDateString('de-DE')} enthält ${b.entries.length} Einträge. Sie ersetzt alles, was jetzt in der App steht (${n} Einträge).`, 'Ersetzen')) return;
  await DB.importAll(b); await loadState(); toast('Sicherung geladen'); render();
}
async function loadState() { S.foods = new Map((await DB.all('foods')).map(f => [f.id, f])); S.goals = await DB.getKv('goals') ?? null; }

// ---------- Bedienung ----------
const byId = id => S.foods.get(id) ?? shown.get(id);
const ACT = {
  tab: b => { S.weigh = false; S.tab = b.dataset.v; if (S.tab === 'heute') S.day = C.dayOf(); return render(); },
  day: b => { S.weigh = false; S.day = C.addDays(S.day, +b.dataset.n); return render(true); },
  today: () => { S.weigh = false; S.day = C.dayOf(); return render(true); },
  add: b => { S.meal = b.dataset.meal; S.pick = false; openAdd(); },
  scan: b => { if (b.closest('#tabs')) { S.pick = false; S.meal = C.mealNow(); if (S.tab !== 'heute') S.day = C.dayOf(); } return openScan(); },
  weigh: async () => { S.weigh = S.day; await render(true); $('wk').select(); },
  delweigh: async () => { const old = (await weights()).find(w => w.day === S.day); await DB.del('weights', S.day); S.weigh = false; await render(true); toast('Messung gelöscht', () => DB.put('weights', old)); },
  close: b => b.closest('dialog').close(),
  seg: b => { S.seg = b.dataset.v; results(); },
  range: b => { S.range = +b.dataset.n; return render(true); },
  online, torch: async b => { const on = b.textContent === 'Licht an'; await cam?.torch?.(on); b.textContent = on ? 'Licht aus' : 'Licht an'; },
  lookup: b => lookup(b.dataset.code),
  manual: b => { hide('dScan'); openEdit(blank(b.dataset.code), 'Trag die Werte von der Packung ein.'); },
  food: b => openFood(byId(b.dataset.id)),
  quick: async b => { const f = byId(b.dataset.id); await addEntry(f, lastAmount(f), S.meal); hide('dAdd'); return render(true); },
  entry: async b => { const e = (await DB.entriesBetween(S.day, S.day)).find(x => x.id === b.dataset.id); if (!e) return; S.pick = false; openFood({ ...(S.foods.get(e.foodId) ?? { id: e.foodId, src: 'own', portion: null, pack: null, code: null }), name: e.name, brand: e.brand, unit: e.unit, n: e.n }, e); },
  chip: b => { $('amt').value = fmtIn(+b.dataset.v); live(); },
  meal: b => { cur.meal = b.dataset.v; for (const x of b.parentNode.children) x.setAttribute('aria-pressed', String(x === b)); },
  fav: async b => { const f = { ...cur.food, ...(S.foods.get(cur.food.id) ?? {}) }; f.fav = !f.fav; await DB.put('foods', f); S.foods.set(f.id, f); b.textContent = f.fav ? 'Favorit entfernen' : 'Als Favorit merken'; b.setAttribute('aria-pressed', String(f.fav)); if ($('dAdd').open) results(); },
  delentry: async () => { const e = cur.entry; await DB.del('entries', e.id); hide('dFood'); await render(true); toast(`${e.name} gelöscht`, () => DB.put('entries', e)); },
  editfood: () => { const { food, entry } = cur; hide('dFood'); if (food.src === 'recipe' && food.items) return openRecipe(S.foods.get(food.id) ?? food, entry); openEdit(food, food.src === 'bls' ? 'Das Original bleibt erhalten. Deine Änderung wird als eigenes Lebensmittel gespeichert.' : '', f => openFood(f, entry)); },
  delfood: async () => { const f = S.foods.get(cur.food.id); if (!await ask(`${f.name} löschen?`, 'Es verschwindet aus deinen Listen. Schon eingetragene Mahlzeiten bleiben unverändert.', 'Löschen', true)) return; await DB.del('foods', f.id); S.foods.delete(f.id); hide('dFood'); if ($('dAdd').open) results(); toast('Gelöscht'); return render(true); },
  newfood: () => { const f = blank(); const q = $('dAdd').open && $('q')?.value.trim(); openEdit(f); if (q) $('en').value = q; },
  newrecipe: () => openRecipe(),
  additem: () => { keepRecipe(); S.pick = true; openAdd(); },
  delitem: b => { keepRecipe(); S.draft.items.splice(+b.dataset.i, 1); drawRecipe(); },
  export: backup,
  wipe: async () => { if (await ask('Alle Daten löschen?', 'Einträge, eigene Lebensmittel, Gewicht und Ziel werden von diesem Gerät gelöscht. Das lässt sich nur mit einer Sicherung zurückholen.', 'Alles löschen', true)) { await DB.wipe(); await loadState(); toast('Alles gelöscht'); render(); } },
};
const FORM = {
  q: () => { $('q').blur(); const c = C.normCode($('q').value); return c ? lookup(c) : online(); },
  code: () => { const c = C.normCode($('codeIn').value); if (c) return lookup(c); say('Diese Nummer stimmt nicht. Ein Barcode hat 8 oder 13 Ziffern, prüfe sie bitte noch einmal.'); },
  amount: saveAmount, edit: saveEdit, recipe: saveRecipe,
  weigh: saveWeigh,
  goals: async () => { const g = { kcal: parseNum($('gk').value), p: parseNum($('gp').value), c: parseNum($('gc').value), f: parseNum($('gf').value) }; if (!(g.kcal >= 500 && g.kcal <= 10000)) return toast('Trag dein Kalorienziel ein, zum Beispiel 2300.'); await DB.setKv('goals', g); S.goals = g; toast('Ziel gespeichert'); S.tab = 'heute'; return render(); },
  calc: () => {
    const v = { sex: $('cs').value, age: parseNum($('ca').value), cm: parseNum($('ch').value), kg: parseNum($('cw').value), act: +$('cx').value, aim: $('cz').value };
    if (v.age < 18 && v.age != null) return toast('Der Rechner gilt nur für Erwachsene.');
    if (!(v.age <= 110 && v.age >= 18 && v.cm >= 120 && v.cm <= 230 && v.kg >= 30 && v.kg <= 300)) return toast('Fülle Alter, Größe in cm und Gewicht in kg aus.');
    const g = C.calcGoals(v); $('gk').value = g.kcal; $('gp').value = g.p; $('gc').value = g.c; $('gf').value = g.f; $('gk').scrollIntoView({ block: 'center' }); toast('Ausgerechnet. Mit „Ziel speichern“ übernehmen.');
  },
};
const guard = async (fn, ...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(e?.name === 'QuotaExceededError' ? 'Der Speicher auf dem Gerät ist voll. Es wurde nichts gespeichert.' : 'Das hat nicht geklappt. Versuch es noch einmal.'); } };
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && ACT[b.dataset.act]) guard(ACT[b.dataset.act], b); });
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target; if (f.dataset.busy) return;     // Doppeltippen trägt nichts zweimal ein
  f.dataset.busy = 1; guard(FORM[f.dataset.form]).finally(() => { delete f.dataset.busy; });
});
document.addEventListener('change', e => {
  const f = e.target.files?.[0]; if (!f) return;
  if (e.target.id === 'import') guard(restore, f);
  if (e.target.id === 'photo') guard(async () => { stopCam(); say('Foto wird gelesen …'); const c = await readImage(f).catch(() => null); if (c) return lookup(c); say('Auf dem Foto ist kein Barcode lesbar. Fotografiere ihn gerade und nah, oder tippe die Nummer ein.'); });
  e.target.value = '';
});
$('dScan').addEventListener('close', () => { if (!$('dScan').open) stopCam(); });
$('dAdd').addEventListener('close', () => { if (S.pick && S.draft) S.pick = false; });
let seen = C.dayOf();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (cam) { stopCam(); say('Kamera angehalten.'); S.camPause = true; } return; }
  if (S.camPause) { S.camPause = false; if ($('dScan').open) runCamera(); }
  const t = C.dayOf(); if (t !== seen) { if (S.day === seen) S.day = t; seen = t; if (!document.querySelector('dialog[open]')) render(true); }
});
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => S.tab === 'verlauf' && charts.forEach(c => drawChart(c)), 150); });

try { await DB.open(); await loadState(); await render(); } catch (e) {
  console.error(e);
  $('view').innerHTML = '<div class="pad stack"><h1>Speicher nicht verfügbar</h1><p>Die App kann auf diesem Gerät nichts speichern. Das passiert zum Beispiel im privaten Modus. Öffne sie in einem normalen Fenster.</p></div>';
}
if ('serviceWorker' in navigator) {
  // Neue Fassung geladen: gleich neu öffnen, aber nie mitten in einer Eingabe
  const had = navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !document.querySelector('dialog[open]') && ![...document.querySelectorAll('main input')].some(i => i.value !== i.defaultValue)) location.reload(); });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
