// Single-worker offline Persian ASR using Shenava-Rizeh v1.5 (GPL-3.0-or-later, Reza2kn / dkaraush/tinyasr)
// Loads same-origin ./ort/ and ./models/ first (works in Iran without VPN), with CDN fallback.
import { Engine, parseTokens } from './asr.js';
import { NgramLM } from './lm.js';
import { fbankAll } from './fbank.js';

const CACHE_NAME = 'kharj-shenava-v1.5';
const CDN_ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.29.0/dist/';
const HF_MODEL = 'https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.5-sherpa-onnx/resolve/main/';
const HF_LM = 'https://huggingface.co/spaces/Reza2kn/Shenava-Rizeh-Live/resolve/main/shenava-web-3gram.bin';

const ASSET_MAP = {
  offline: { local: './models/encoder.int4.onnx', remote: HF_MODEL + 'encoder.int4.onnx', required: true },
  dec: { local: './models/decoder.onnx', remote: HF_MODEL + 'decoder.onnx', required: true },
  joi: { local: './models/joiner.onnx', remote: HF_MODEL + 'joiner.onnx', required: true },
  tokens: { local: './models/tokens.txt', remote: HF_MODEL + 'tokens.txt', required: true },
  lm: { local: './models/shenava-web-3gram.bin', remote: HF_LM, required: false },
};

let ort = null;
let eng = null;
let lm = null;
let backend = 'wasm';
const post = (m, t) => self.postMessage(m, t || []);

async function loadOrt() {
  if (ort) return ort;
  try {
    const localUrl = new URL('./ort/ort.webgpu.min.mjs', import.meta.url).href;
    const probe = await fetch(localUrl, { method: 'HEAD' });
    if (probe.ok) {
      ort = await import(localUrl);
      ort.env.wasm.wasmPaths = new URL('./ort/', import.meta.url).href;
      return ort;
    }
  } catch {
    // Fallback to jsDelivr CDN
  }
  ort = await import(CDN_ORT + 'ort.webgpu.min.mjs');
  ort.env.wasm.wasmPaths = CDN_ORT;
  return ort;
}

async function fetchWithProgress(key, url) {
  const r = await fetch(url, { mode: 'cors' });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  const total = Number(r.headers.get('content-length')) || 0;
  if (!r.body) {
    const buf = await r.arrayBuffer();
    post({ type: 'progress', key, loaded: buf.byteLength, total: buf.byteLength });
    return buf;
  }
  const reader = r.body.getReader();
  const parts = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    post({ type: 'progress', key, loaded, total });
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out.buffer;
}

async function fetchCached(key, { local, remote, required }) {
  const cacheKey = new URL(local, import.meta.url).href;
  let cache = null;
  try {
    cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(cacheKey);
    if (hit) {
      const buf = await hit.arrayBuffer();
      post({ type: 'progress', key, loaded: buf.byteLength || 1, total: buf.byteLength || 1 });
      return buf;
    }
  } catch {
    cache = null;
  }

  let buf = null;
  try {
    buf = await fetchWithProgress(key, cacheKey);
  } catch (localErr) {
    try {
      buf = await fetchWithProgress(key, remote);
    } catch (remoteErr) {
      if (required) throw new Error(`دانلود مدل ناموفق (${key}): ${remoteErr.message}`);
      post({ type: 'progress', key, loaded: 1, total: 1 });
      return null;
    }
  }

  try {
    if (cache && buf) {
      await cache.put(cacheKey, new Response(buf.slice(0), {
        headers: { 'content-type': 'application/octet-stream' },
      }));
    }
  } catch {
    // Ignore storage quota warnings
  }
  return buf;
}

async function createSession(buf, tryGpu) {
  const threads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) >> 1)) : 1;
  ort.env.wasm.numThreads = threads;
  const base = { graphOptimizationLevel: 'all' };
  if (tryGpu && 'gpu' in navigator) {
    try {
      const s = await ort.InferenceSession.create(buf, { ...base, executionProviders: ['webgpu'] });
      backend = 'webgpu';
      return s;
    } catch (e) {
      post({ type: 'log', msg: 'WebGPU fallback to WASM: ' + e.message });
    }
  }
  return ort.InferenceSession.create(buf, { ...base, executionProviders: ['wasm'] });
}

let chain = Promise.resolve();
self.onmessage = ({ data: m }) => {
  chain = chain.then(() => handle(m));
};

async function handle(m) {
  try {
    if (m.type === 'init') {
      await loadOrt();
      const entries = await Promise.all(
        Object.entries(ASSET_MAP).map(async ([k, spec]) => [k, await fetchCached(k, spec)])
      );
      const bufs = Object.fromEntries(entries);
      const pieces = parseTokens(new TextDecoder().decode(bufs.tokens));

      const sess = {
        offEnc: await createSession(bufs.offline, Boolean(m.gpu)),
        dec: await createSession(bufs.dec, false),
        joi: await createSession(bufs.joi, false),
      };

      // Transparent WebGPU -> WASM fallback if a kernel fails at runtime on iOS Safari
      let curEnc = sess.offEnc;
      let fellBack = false;
      sess.offEnc = {
        run: async (feeds) => {
          try {
            return await curEnc.run(feeds);
          } catch (e) {
            if (fellBack || backend !== 'webgpu') throw e;
            fellBack = true;
            post({ type: 'log', msg: 'Encoder runtime fallback to WASM: ' + e.message });
            curEnc = await ort.InferenceSession.create(bufs.offline, {
              graphOptimizationLevel: 'all',
              executionProviders: ['wasm'],
            });
            backend = 'wasm';
            return curEnc.run(feeds);
          }
        },
      };

      eng = new Engine(ort, sess, pieces);
      if (bufs.lm) {
        try { lm = new NgramLM(bufs.lm); } catch { lm = null; }
      }
      post({ type: 'ready', backend, hasLM: Boolean(lm) });
    } else if (m.type === 'transcribe') {
      if (!eng) throw new Error('موتور شنوا هنوز آماده نیست');
      const t0 = performance.now();
      const F = fbankAll(m.samples);
      const T = F.length / 80;
      if (T < 10) {
        post({ type: 'result', text: '', ms: 0 });
        return;
      }
      const { enc, n } = await eng.encodeFull(F, T);
      const res = await eng.beam(enc, n, {
        beam: 4,
        lm: lm || null,
        alpha: 0.15,
        beta: 1.0,
      });
      post({ type: 'result', text: res.text, ms: Math.round(performance.now() - t0) });
    }
  } catch (e) {
    post({ type: 'error', msg: String((e && e.message) || e) });
  }
}
