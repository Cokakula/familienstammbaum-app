/**
 * Familienstammbaum – Vermittlung für «Computer verbinden»
 *
 * Ein eigenes, kleines Skript (getrennt vom Stammbaum-Skript). Es reicht beim Verbinden
 * eines Computers nur verschlüsselte Nachrichten zwischen Handy und Computer weiter:
 *   - Handy und Computer verschlüsseln selbst (ECDH P-256 + AES-GCM); dieses Skript kennt keinen Schlüssel.
 *   - Nichts kommt in Drive oder in eine Tabelle: Die Nachrichten liegen höchstens 10 Minuten
 *     im Zwischenspeicher (CacheService) und verschwinden dann von selbst.
 *   - Das Skript kennt weder die Adresse deines Stammbaums noch Namen oder Inhalte.
 *
 * Einrichten: script.google.com → Neues Projekt «FS Vermittlung» → diesen Code einfügen →
 * Bereitstellen → Neue Bereitstellung → Web-App, Ausführen als «Ich», Zugriff «Jeder» → Bereitstellen.
 * Die Adresse (endet auf /exec) kommt einmal in die Webversion.
 */
const V_TTL = 600;            // Sekunden
const V_MAX = 4096;           // Zeichen pro Nachricht
const V_RATE = 900;           // Nachrichten pro Minute insgesamt
const V_KEY = /^[0-9a-f]{32}\.[a-d]$/;

function doGet() {
  return ContentService.createTextOutput('FS Vermittlung bereit');
}

function doPost(e) {
  let out;
  try {
    const q = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const a = Array.isArray(q.args) ? q.args : [];
    if (q.fn === 'pairPut') out = { ok: true, r: pairPut_(a[0], a[1]) };
    else if (q.fn === 'pairGet') out = { ok: true, r: pairGet_(a[0]) };
    else if (q.fn === 'pairPing') out = { ok: true, r: { v: 1 } };
    else throw new Error('Unbekannte Funktion.');
  } catch (err) {
    out = { ok: false, e: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* Erste Nachricht pro Feld gilt; eine zweite wird nicht übernommen */
function pairPut_(key, val) {
  key = String(key || ''); val = String(val == null ? '' : val);
  if (!V_KEY.test(key)) throw new Error('Ungültiger Schlüssel.');
  if (!val || val.length > V_MAX) throw new Error('Ungültige Nachricht.');
  const c = CacheService.getScriptCache();
  const min = 'r:' + Math.floor(Date.now() / 60000);
  const n = +(c.get(min) || 0);
  if (n >= V_RATE) throw new Error('Gerade zu viele Anfragen. Bitte gleich nochmals versuchen.');
  c.put(min, String(n + 1), 120);
  if (c.get('p:' + key) !== null) return { stored: false };
  c.put('p:' + key, val, V_TTL);
  return { stored: true };
}

function pairGet_(keys) {
  if (!Array.isArray(keys) || !keys.length || keys.length > 4) throw new Error('Ungültige Anfrage.');
  const c = CacheService.getScriptCache(), out = {};
  keys.forEach(function (k) {
    k = String(k || '');
    if (!V_KEY.test(k)) throw new Error('Ungültiger Schlüssel.');
    const v = c.get('p:' + k);
    if (v !== null) out[k] = v;
  });
  return out;
}
