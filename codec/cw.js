/* Familienstammbaum · Bild-Encoder im Hintergrund (Modul-Worker)
 * 327 jpegli (JPEG, überall lesbar) · 328 AVIF (libavif 1.4 / libaom 3.15, Tune IQ) mit Qualitätssuche nach SSIMULACRA 2
 * 335 «Hoch»: jpegli und AVIF bei gleicher Qualität, die kleinere Datei
 * Läuft nur im Gerät, vor dem Verschlüsseln. Keine Netzwerkzugriffe ausser dem Laden der eigenen .wasm-Dateien.
 */
import { init as avifEncInit, encode as avifEncode } from './avif/encode.js';
import { init as avifDecInit, decode as avifDecode } from './avif/decode.js';
import createJpegli from './jpegli/jpegli.js';

let jpegliP = null, ssimP = null, avifEP = null, avifDP = null;
const jpegli = () => (jpegliP ??= createJpegli().catch(e => { jpegliP = null; throw e; }));
const avifE = () => (avifEP ??= avifEncInit(new URL('./avif/encode.wasm', import.meta.url)).catch(e => { avifEP = null; throw e; }));
const avifD = () => (avifDP ??= avifDecInit(new URL('./avif/decode.wasm', import.meta.url)).catch(e => { avifDP = null; throw e; }));
function ssim() {
  return (ssimP ??= (async () => {
    const mod = await WebAssembly.compile(await (await fetch(new URL('./ssim2/ssimulacra2.wasm', import.meta.url))).arrayBuffer());
    const imp = {};
    for (const { module: ns, name } of WebAssembly.Module.imports(mod)) (imp[ns] ??= {})[name] = () => { throw new Error('ssimulacra2: ' + name); };
    const { exports: x } = await WebAssembly.instantiate(mod, imp);
    return (a, b, w, h) => {
      const n = a.length, pa = x.alloc(n), pb = x.alloc(n);
      try { const m = new Uint8Array(x.memory.buffer); m.set(a, pa); m.set(b, pb); return x.score(pa, pb, w, h); }
      finally { x.dealloc(pa, n); x.dealloc(pb, n); }
    };
  })().catch(e => { ssimP = null; throw e; }));
}
const rgb = rgba => { const n = rgba.length / 4, o = new Uint8Array(n * 3); for (let i = 0, j = 0; i < n; i++, j += 3) { o[j] = rgba[i * 4]; o[j + 1] = rgba[i * 4 + 1]; o[j + 2] = rgba[i * 4 + 2]; } return o; };
function crop(px, w, h, cw, ch) {
  const x0 = (w - cw) >> 1, y0 = (h - ch) >> 1, o = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) o.set(px.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + cw) * 4), y * cw * 4);
  return o;
}
async function jpegEncode(px, w, h, distance) {
  const m = await jpegli();
  const n = w * h * 4, p = m._malloc(n);
  if (!p) throw new Error('jpegli: kein Speicher');
  try {
    m.HEAPU8.set(px.subarray(0, n), p);
    const st = m._jpegli_wasm_encode(p, w, h, distance, 2 /* 4:2:0 */, 1, 1, 1);
    if (st !== 0) throw new Error('jpegli: Fehler ' + st);
    const op = m._jpegli_wasm_output_data(), ol = m._jpegli_wasm_output_size();
    if (!op || !ol) throw new Error('jpegli: leer');
    return m.HEAPU8.slice(op, op + ol);
  } finally { try { m._jpegli_wasm_release_output(); } catch (e) {} m._free(p); }
}
/* 328 · kleinste AVIF-Qualität, deren SSIMULACRA-2-Wert das Ziel erreicht (gesucht auf einem Ausschnitt von höchstens 768 Pixeln) */
async function avifSmart(px, w, h, target, opt = {}) {
  await avifE();
  const t0 = performance.now();
  if (opt.fixed) {
    const b = new Uint8Array(await avifEncode({ data: px, width: w, height: h }, { quality: opt.fixed, speed: 8 }));
    return { bytes: b, q: opt.fixed, ms: Math.round(performance.now() - t0) };
  }
  await avifD(); const score = await ssim();
  const C = 768, cw = Math.min(w, C), ch = Math.min(h, C);
  const cp = cw === w && ch === h ? px : crop(px, w, h, cw, ch), ref = rgb(cp);
  /* Secant-Suche: Startwert je nach Ziel, Steigung etwa 0,42 Punkte pro Qualitätsstufe, höchstens 3 Versuche */
  let q = target >= 85 ? 80 : 63, slow = false;
  const tries = [];
  for (let i = 0; i < 3; i++) {
    const ts = performance.now();
    const enc = await avifEncode({ data: cp, width: cw, height: ch }, { quality: q, speed: 8 });
    const dec = await avifDecode(enc);
    const s = score(ref, rgb(dec.data), cw, ch);
    tries.push([q, Math.round(s * 10) / 10]);
    if (performance.now() - ts > 2500) slow = true;
    if ((s >= target && s - target < 1.2) || slow) break;
    const nq = Math.max(25, Math.min(95, Math.round(q + (target + 0.4 - s) / 0.42)));
    if (tries.some(t => t[0] === nq)) break;
    q = nq;
  }
  const okq = tries.filter(t => t[1] >= target).map(t => t[0]);
  const qf = okq.length ? Math.min(...okq) : Math.min(95, Math.max(...tries.map(t => t[0])) + 3);
  const out = new Uint8Array(await avifEncode({ data: px, width: w, height: h }, { quality: qf, speed: 8 }));
  return { bytes: out, q: qf, tries, ms: Math.round(performance.now() - t0) };
}
/* 335 · «Hoch» (bis 4096 Pixel): jpegli und AVIF bei gleicher Qualität messen, die kleinere Datei behalten.
 * Beide suchen auf einem Ausschnitt die kleinste Datei, die SSIMULACRA 2 ≥ 85 erreicht (jpegli über den Abstand,
 * AVIF über die Qualitätsstufe). AVIF gewinnt nur, wenn es das Ziel sicher erreicht und mindestens 3 % kleiner ist. */
async function decJpeg(bytes) {
  const bm = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  const oc = new OffscreenCanvas(bm.width, bm.height), cx = oc.getContext('2d');
  cx.drawImage(bm, 0, 0); const d = cx.getImageData(0, 0, bm.width, bm.height).data;
  try { bm.close(); } catch (e) {}
  return d;
}
async function bestHi(px, w, h, opt = {}) {
  const t0 = performance.now(), target = opt.min || 85;
  let score, cp, cw, ch;
  try {
    if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') throw new Error('kein Decoder');
    await avifE(); await avifD(); score = await ssim();
    const C = 768; cw = Math.min(w, C); ch = Math.min(h, C);
    cp = cw === w && ch === h ? px : crop(px, w, h, cw, ch);
  } catch (e) { const J = await jpegEncode(px, w, h, 1.0); return { bytes: J, fmt: 'jpeg', ms: Math.round(performance.now() - t0), why: String(e && e.message || e) }; }
  /* jpegli: grösster Abstand (kleinste Datei), der das Ziel noch erreicht; etwa 9 Punkte pro Abstandseinheit */
  const ref = rgb(cp), jt = [];
  let d = 1.0;
  for (let i = 0; i < 3; i++) {
    const s = Math.round(score(ref, rgb(await decJpeg(await jpegEncode(cp, cw, ch, d))), cw, ch) * 10) / 10;
    jt.push([d, s]);
    if (s >= target && s - target < 1.2) break;
    const nd = Math.round(Math.min(3, Math.max(0.5, d + (s - target - 0.4) / 9)) * 100) / 100;
    if (jt.some(t => t[0] === nd)) break;
    d = nd;
  }
  const okd = jt.filter(t => t[1] >= target).map(t => t[0]);
  const dF = okd.length ? Math.max(...okd) : Math.min(1.0, ...jt.map(t => t[0]));
  const J = await jpegEncode(px, w, h, dF);
  const sJ = (jt.find(t => t[0] === dF) || [0, null])[1];
  const A = await avifSmart(px, w, h, target);
  const reached = (A.tries || []).some(t => t[0] === A.q && t[1] >= target);
  const ms = Math.round(performance.now() - t0);
  const info = { sJ, dist: dF, jtries: jt, atries: A.tries, target, reached, q: A.q, jl: J.length, al: A.bytes.length, ms };
  if (reached && A.bytes.length < J.length * 0.97) return Object.assign({ bytes: A.bytes, fmt: 'avif' }, info);
  return Object.assign({ bytes: J, fmt: 'jpeg' }, info);
}
self.onmessage = async e => {
  const { id, op } = e.data;
  try {
    let r;
    if (op === 'best') { const { px, w, h, distance, min } = e.data; r = await bestHi(new Uint8ClampedArray(px), w, h, { distance, min }); }
    else if (op === 'avif') { const { px, w, h, target, fixed } = e.data; r = await avifSmart(new Uint8ClampedArray(px), w, h, target, { fixed }); }
    else if (op === 'jpegli') { const { px, w, h, distance } = e.data; const t0 = performance.now(); r = { bytes: await jpegEncode(new Uint8ClampedArray(px), w, h, distance), ms: Math.round(performance.now() - t0) }; }
    else if (op === 'avifdec') { await avifD(); const d = await avifDecode(new Uint8Array(e.data.bytes)); r = { px: d.data.buffer, w: d.width, h: d.height }; self.postMessage({ id, ok: true, r }, [r.px]); return; }
    else if (op === 'score') { const s = await ssim(); r = { score: s(rgb(new Uint8ClampedArray(e.data.a)), rgb(new Uint8ClampedArray(e.data.b)), e.data.w, e.data.h) }; }
    else if (op === 'ping') r = { ok: true };
    else throw new Error('unbekannt: ' + op);
    if (r.bytes) { const b = r.bytes.buffer.byteLength === r.bytes.length ? r.bytes.buffer : r.bytes.slice().buffer; r.bytes = b; self.postMessage({ id, ok: true, r }, [b]); }
    else self.postMessage({ id, ok: true, r });
  } catch (err) { self.postMessage({ id, ok: false, err: String(err && err.message || err) }); }
};
