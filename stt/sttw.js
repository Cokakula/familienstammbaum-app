/* Spracherkennung im Gerät (Whisper base, transformers.js 3.8.1, ONNX Runtime Web). Lädt nur Dateien aus diesem Ordner. */
import { pipeline, env } from './transformers.min.js';
const here = new URL('./', import.meta.url).href;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = here + 'models/';
env.backends.onnx.wasm.wasmPaths = here;
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
/* Eigener Speicher: Dateien über 25 MB liegen in Teilen (GitHub nimmt im Browser nur Dateien bis 25 MB an).
 * Sie werden beim ersten Mal zusammengesetzt und dann ganz im Speicher «transformers-cache» abgelegt. */
const PARTS = { 'decoder_model_merged_quantized.onnx': 3 };
let curId = 0;
const store = () => caches.open('transformers-cache');
env.useBrowserCache = false;
env.useCustomCache = true;
env.customCache = {
  async match(key) {
    const k = typeof key === 'string' ? key : key.url;
    const c = await store();
    const hit = await c.match(k);
    if (hit) return hit;
    const name = k.split('?')[0].split('/').pop(), n = PARTS[name];
    if (!n) return undefined;
    const bufs = []; let total = 0;
    for (let i = 1; i <= n; i++) {
      const r = await fetch(k + '.part' + i);
      if (!r.ok) throw new Error('Teil ' + i + ' von ' + name + ' fehlt (' + r.status + ')');
      const b = new Uint8Array(await r.arrayBuffer()); bufs.push(b); total += b.length;
      self.postMessage({ t: 'prog', id: curId, file: name, loaded: i, total: n });
    }
    const all = new Uint8Array(total); let o = 0;
    for (const b of bufs) { all.set(b, o); o += b.length; }
    const resp = new Response(all, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(total) } });
    try { await c.put(k, resp.clone()); } catch (e) {}
    return resp;
  },
  async put(key, resp) { try { await (await store()).put(typeof key === 'string' ? key : key.url, resp); } catch (e) {} },
};
let asr = null;
async function load(id) {
  curId = id;
  if (!asr) asr = pipeline('automatic-speech-recognition', 'Xenova/whisper-base', {
    dtype: 'q8', device: 'wasm',
    progress_callback: p => { if (p && p.status === 'progress') self.postMessage({ t: 'prog', id, file: p.file, loaded: p.loaded, total: p.total }); },
  });
  try { return await asr; } catch (e) { asr = null; throw e; }
}
self.onmessage = async e => {
  const m = e.data || {};
  if (m.t !== 'run') return;
  try {
    const a = await load(m.id);
    self.postMessage({ t: 'busy', id: m.id });
    const r = await a(m.audio, { language: m.lang || undefined, task: 'transcribe', chunk_length_s: 30, stride_length_s: 5, return_timestamps: true, no_repeat_ngram_size: 3, repetition_penalty: 1.1 });
    self.postMessage({ t: 'done', id: m.id, text: String(r.text || ''), chunks: (r.chunks || []).map(c => [c.timestamp[0], c.timestamp[1], String(c.text || '')]) });
  } catch (err) { self.postMessage({ t: 'err', id: m.id, msg: String((err && err.message) || err) }); }
};
