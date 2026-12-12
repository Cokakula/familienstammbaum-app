/* Spracherkennung im Gerät (Whisper base, transformers.js 3.8.1, ONNX Runtime Web). Lädt nur Dateien aus diesem Ordner. */
import { pipeline, env } from './transformers.min.js';
const here = new URL('./', import.meta.url).href;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = here + 'models/';
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = here;
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
let asr = null;
async function load(id) {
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
