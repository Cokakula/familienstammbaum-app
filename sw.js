/* Familienstammbaum: Seite offline verfügbar machen. Google-Daten und Kartenbilder laufen nicht hierüber. */
const C = 'fs-bf7a2af6f428';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './favicon-32.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).catch(() => {})); self.skipWaiting(); });
/* Nur die eigenen alten Fassungen löschen; der Speicher der Spracherkennung (transformers-cache, ca. 100 MB) bleibt */
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('fs-') && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  /* Modelle der Spracherkennung speichert transformers.js selbst; nicht doppelt ablegen */
  if (/\/stt\/models\//.test(u.pathname)) return;
  /* Seite immer beim Server nachfragen (sonst zeigen Browser bis zu 10 Minuten die alte Version) */
  const req = e.request.mode === 'navigate' || /index\.html$|\/$/.test(u.pathname) ? fetch(u.href, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(e.request);
  e.respondWith(req.then(r => {
    if (r.ok && r.type === 'basic') { const cp = r.clone(); caches.open(C).then(c => c.put(e.request.mode === 'navigate' ? './index.html' : e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html'))));
});
/* Mitteilungen bei Neuem (Web Push): Der Inhalt kommt Ende-zu-Ende-verschlüsselt an, der Browser entschlüsselt ihn hier */
/* ---------- Gartenwetter: Regeln für gute und schlechte Tage ----------
 * Ohne Abhängigkeiten: läuft in der App und im Service Worker (Mitteilung prüft das Wetter beim Eintreffen).
 * Ein Tag: { d: 'JJJJ-MM-TT', tn, tx (°C), p (mm), pp (% Regenrisiko), w (km/h), c (Wettercode) }.
 * Die gleichen Grenzwerte stehen in der Android-App (Chores.kt).
 */
const WX_KINDS = [
  ['protect', /schütz|schutz|abdeck|vlies|einpack|einwinter|anhäufel|protect|cover|wrap|fleece|mbro|mbul/i],
  ['plant', /pflanzen\b|einpflanz|setzen|säen|aussaat|aussä|\bsow|planting|plant out|mbill|mbjell/i],
  ['water', /giess|gieß|wässer|water|ujit/i],
  ['feed', /düng|fertili|\bfeed|pleh/i],
  ['mow', /mähen|\bmäh|rasen|\bmow|lawn|kosit/i],
  ['cut', /schneid|schnitt|auslicht|kürz|stutz|zurück|entfern|\bform|prun|trim|\bcut|shkurt|krasit|pres/i],
];
function wxKind(text) { for (const [k, re] of WX_KINDS) if (re.test(text || '')) return k; return 'gen'; }
const WX_L = l => l === 'sq' ? 1 : l === 'en' ? 2 : 0;
const WX_DOW = [['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'], ['Di', 'Hë', 'Ma', 'Më', 'En', 'Pr', 'Sh'], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']];
function wxDow(iso, l) { const [y, m, d] = iso.split('-').map(Number); return WX_DOW[WX_L(l)][new Date(y, m - 1, d).getDay()]; }
const wxN = n => (n = Math.round(n)) < 0 ? '−' + -n : '' + n;
function wxDayLbl(iso, l) { return `${wxDow(iso, l)} ${+iso.slice(8, 10)}.${+iso.slice(5, 7)}.`; }
function wxIcon(c) {
  c = +c;
  if (c === 0) return '☀️'; if (c <= 2) return '🌤️'; if (c === 3) return '☁️'; if (c === 45 || c === 48) return '🌫️';
  if (c >= 51 && c <= 57) return '🌦️'; if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return '🌧️';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return '🌨️'; if (c >= 95) return '⛈️'; return '🌤️';
}
const WX_FROST_HARD = -5, WX_FROST_DAY = 1, WX_RAIN = 2, WX_RAIN_PP = 70, WX_HEAT = 30, WX_WET = 4, WX_SOON = 4;
/* Bewertung eines Tages für eine Art von Arbeit: { ok, r: Grund, v: Wert, at: Tag (bei Frost in Sicht) } */
function wxRate(days, i, kind) {
  const d = days[i]; if (!d) return { ok: true, r: 'none' };
  const rain = d.p >= WX_RAIN || (d.pp >= WX_RAIN_PP && d.p >= 0.5);
  const frostAhead = n => { for (let k = i; k < Math.min(days.length, i + n); k++) if (days[k].tn <= -2) return days[k]; return null; };
  if (kind === 'protect') { const f = frostAhead(WX_SOON); return f ? { ok: true, r: 'frostsoon', v: wxN(f.tn), at: f.d } : { ok: true, r: 'fine' }; }
  if (kind === 'water') { const n = days[i + 1]; const wet = d.p + (n ? n.p : 0); return wet >= WX_WET ? { ok: false, r: 'wet', v: Math.round(wet) } : d.tx >= WX_HEAT ? { ok: true, r: 'hot', v: Math.round(d.tx) } : { ok: true, r: 'fine' }; }
  if (kind === 'plant') {
    for (let k = i; k < Math.min(days.length, i + 3); k++) if (days[k].tn < 2) return { ok: false, r: 'frost', v: wxN(days[k].tn) };
    if (d.tx >= WX_HEAT) return { ok: false, r: 'heat', v: Math.round(d.tx) };
    if (d.p >= 10) return { ok: false, r: 'rain', v: Math.round(d.p) };
    return { ok: true, r: 'fine' };
  }
  if (kind === 'feed') {
    if (d.p >= 10) return { ok: false, r: 'rain', v: Math.round(d.p) };
    if (d.tx >= WX_HEAT) return { ok: false, r: 'heat', v: Math.round(d.tx) };
    if (d.tx <= 4) return { ok: false, r: 'cold', v: wxN(d.tx) };
    const n = days[i + 1]; if ((d.p >= 1 && d.p < 10) || (n && n.p >= 1 && n.p < 10)) return { ok: true, r: 'drizzle' };
    return { ok: true, r: 'fine' };
  }
  if (kind === 'mow') return d.p >= 1 || d.pp >= 60 ? { ok: false, r: 'rain', v: Math.round(d.p) } : { ok: true, r: 'fine' };
  if (kind === 'cut') {
    if (d.tx <= WX_FROST_DAY || d.tn <= WX_FROST_HARD) return { ok: false, r: 'frost', v: wxN(d.tn) };
    if (rain) return { ok: false, r: 'rain', v: Math.round(d.p) };
    if (d.tx >= WX_HEAT) return { ok: false, r: 'heat', v: Math.round(d.tx) };
    return { ok: true, r: 'fine' };
  }
  if (d.p >= 10) return { ok: false, r: 'rain', v: Math.round(d.p) };
  if (d.tx <= 0) return { ok: false, r: 'frost', v: wxN(d.tn) };
  return { ok: true, r: 'fine' };
}
/* Erster guter Tag ab Index i bis zum Datum «to» (Index oder -1) */
function wxBest(days, i, to, kind) { for (let k = Math.max(0, i); k < days.length && days[k].d <= to; k++) if (wxRate(days, k, kind).ok) return k; return -1; }
/* Was man nicht tun sollte: deutsch «besser nicht …», albanisch «shtyje …» (verschiebe …), englisch «better not …» */
const WX_ACT = { cut: ['besser nicht schneiden', 'shtyje krasitjen', 'better not prune'], plant: ['besser nicht pflanzen', 'shtyje mbjelljen', 'better not plant'], water: ['nicht giessen', 'pa ujitje', 'no watering'], feed: ['besser nicht düngen', 'shtyje plehërimin', 'better not feed'], mow: ['besser nicht mähen', 'shtyje kositjen', 'better not mow'], gen: ['keine Gartenarbeit', 'shtyje punën në kopsht', 'no garden work'], protect: ['schützen', 'mbroji', 'protect'] };
/* Kurzer Satz zum Wetter eines Tages, z. B. «Gutes Gartenwetter: trocken, 3–9 °C» oder «Regen (8 mm): besser nicht schneiden» */
function wxSay(days, i, kind, l) {
  const d = days[i]; if (!d) return '';
  const L = WX_L(l), rt = wxRate(days, i, kind), a = (WX_ACT[kind] || WX_ACT.gen)[L];
  const t = `${wxN(d.tn)}–${wxN(d.tx)} °C`;
  const dry = d.p < 0.5 ? ['trocken', 'thatë', 'dry'][L] : d.p < WX_RAIN ? ['kaum Regen', 'pak shi', 'little rain'][L] : ['nass', 'lagësht', 'wet'][L];
  switch (rt.r) {
    case 'frostsoon': { const td = rt.at === d.d, nx = days[i + 1] && rt.at === days[i + 1].d;
      const w = [td ? 'heute' : nx ? 'morgen' : 'am ' + wxDow(rt.at, l), td ? 'sot' : nx ? 'nesër' : 'të ' + wxDow(rt.at, l), td ? 'today' : nx ? 'tomorrow' : 'on ' + wxDow(rt.at, l)][L];
      return [`Frost angekündigt (${rt.v} °C ${w}): jetzt schützen`, `Paralajmërohet ngricë (${rt.v} °C ${w}): mbroji tani`, `Frost forecast (${rt.v} °C ${w}): protect now`][L]; }
    case 'wet': return [`Es regnet genug (${rt.v} mm): Giessen nicht nötig`, `Bie mjaft shi (${rt.v} mm): s'ka nevojë për ujitje`, `Enough rain (${rt.v} mm): no need to water`][L];
    case 'hot': return [`Heiss (${rt.v} °C): am Abend giessen`, `Nxehtë (${rt.v} °C): ujit në mbrëmje`, `Hot (${rt.v} °C): water in the evening`][L];
    case 'frost': return [`Frost (${rt.v} °C): ${a}`, `Ngricë (${rt.v} °C): ${a}`, `Frost (${rt.v} °C): ${a}`][L];
    case 'rain': return [`Regen (${rt.v} mm): ${a}`, `Shi (${rt.v} mm): ${a}`, `Rain (${rt.v} mm): ${a}`][L];
    case 'heat': return [`Hitze (${rt.v} °C): ${a}`, `Vapë (${rt.v} °C): ${a}`, `Heat (${rt.v} °C): ${a}`][L];
    case 'cold': return [`Zu kalt (${rt.v} °C): Dünger wirkt noch nicht`, `Shumë ftohtë (${rt.v} °C): plehu ende s'vepron`, `Too cold (${rt.v} °C): feed won't work yet`][L];
    case 'drizzle': return [`Gut zum Düngen: leichter Regen in Sicht, ${t}`, `Mirë për plehërim: shi i lehtë, ${t}`, `Good for feeding: light rain coming, ${t}`][L];
    default: return [`Gutes Gartenwetter: ${dry}, ${t}`, `Mot i mirë për kopsht: ${dry}, ${t}`, `Good garden weather: ${dry}, ${t}`][L];
  }
}
/* Für eine Mitteilung: Satz für heute und, falls schlecht, der nächste gute Tag */
function wxNote(days, iso, kinds, to, l) {
  const i = days.findIndex(d => d.d === iso); if (i < 0) return null;
  const L = WX_L(l), ks = [...new Set(kinds)].filter(k => k !== 'gen').concat(kinds.includes('gen') || !kinds.length ? ['gen'] : []);
  const k0 = ks.find(k => !wxRate(days, i, k).ok) || ks[0];
  const rt = wxRate(days, i, k0), d = days[i];
  let line = `${wxIcon(d.c)} ${wxSay(days, i, k0, l)}`;
  if (!rt.ok) { const b = wxBest(days, i + 1, to || '9999', k0); if (b > 0) line += [` · nächster guter Tag: ${wxDayLbl(days[b].d, l)}`, ` · dita e mirë e radhës: ${wxDayLbl(days[b].d, l)}`, ` · next good day: ${wxDayLbl(days[b].d, l)}`][L]; }
  return { ok: ks.every(k => wxRate(days, i, k).ok), line };
}
/* Antwort von Open-Meteo in Tage umwandeln */
function wxParse(j) {
  const t = j && j.daily; if (!t || !Array.isArray(t.time)) return [];
  return t.time.map((d, i) => ({ d, tn: +t.temperature_2m_min[i], tx: +t.temperature_2m_max[i], p: +(t.precipitation_sum[i] || 0), pp: +((t.precipitation_probability_max || [])[i] || 0), w: +((t.wind_speed_10m_max || [])[i] || 0), c: +((t.weather_code || [])[i] || 0) })).filter(x => isFinite(x.tn) && isFinite(x.tx));
}
const WX_API = 'https://api.open-meteo.com/v1/forecast';
function wxUrl(la, lo, n) { return `${WX_API}?latitude=${(+la).toFixed(2)}&longitude=${(+lo).toFixed(2)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max&timezone=auto&forecast_days=${n || 16}`; }

/* Gartenerinnerung: kurz vor dem Anzeigen das aktuelle Wetter holen (nur gerundete Koordinaten aus der verschlüsselten Mitteilung) */
function wxFresh(d) {
  const w = d && d.wx; if (!w || !isFinite(+w.la) || !isFinite(+w.lo)) return Promise.resolve();
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const tm = setTimeout(() => { if (ac) ac.abort(); }, 5000);
  return fetch(wxUrl(w.la, w.lo, 4), { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ac ? ac.signal : undefined }).then(r => r.ok ? r.json() : null).then(j => {
    const days = wxParse(j); if (!days.length) return;
    const n = new Date(), iso = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
    const note = wxNote(days, iso, w.k || [], w.to, d.l); if (!note) return;
    const lines = (d.lines || []).filter(l => l !== w.wl);
    d.lines = lines.concat([note.line]);
  }).catch(() => {}).then(() => clearTimeout(tm));
}
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = {}; }
  const tag = d.tag || 'fs-neu';
  e.waitUntil(wxFresh(d).then(() => (self.registration.getNotifications ? self.registration.getNotifications({ tag }) : Promise.resolve([])).catch(() => [])).then(list => {
    const prev = (list[0] && list[0].data && list[0].data.lines) || [];
    const lines = (d.lines || []).concat(prev.filter(l => !/^\+ \d+ /.test(l))).slice(0, 6);
    return self.registration.showNotification(d.t || 'Neu im Stammbaum', { body: lines.join('\n'), tag, renotify: true, icon: 'icon-192.png', badge: 'icon-192.png', timestamp: d.at || Date.now(), data: { u: d.u || './', lines } });
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const u = new URL((e.notification.data && e.notification.data.u) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) { if (c.url.startsWith(self.registration.scope) && 'focus' in c) { c.postMessage({ fsGo: u }); return c.focus(); } }
    return self.clients.openWindow ? self.clients.openWindow(u) : null;
  }));
});
