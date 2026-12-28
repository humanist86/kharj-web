// Kaldi-style 80-dim log-mel fbank — adapted from Reza2kn/Shenava-Rizeh-Live (GPL-3.0-or-later)
// Exact port of tinyasr fbank.rs / kaldi-native-fbank defaults.
const LEN = 400, SHIFT = 160, NFFT = 512, BINS = 80;
const mel = f => 1127 * Math.log(1 + f / 700);
const WIN = new Float32Array(LEN);
for (let i = 0; i < LEN; i++) WIN[i] = Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * i / (LEN - 1)), 0.85);
const MELW = [];
{
  const lo = mel(20), hi = mel(7600), dl = (hi - lo) / (BINS + 1);
  for (let b = 0; b < BINS; b++) {
    const l = lo + b * dl, c = lo + (b + 1) * dl, r = lo + (b + 2) * dl, w = [];
    let k0 = -1;
    for (let k = 0; k < NFFT / 2; k++) {
      const m = mel(k * 16000 / NFFT);
      if (m > l && m < r) { if (k0 < 0) k0 = k; w.push(m <= c ? (m - l) / (c - l) : (r - m) / (r - c)); }
    }
    MELW.push([k0, Float32Array.from(w)]);
  }
}
const COS = new Float32Array(NFFT / 2), SIN = new Float32Array(NFFT / 2), REV = new Uint16Array(NFFT);
for (let i = 0; i < NFFT / 2; i++) { COS[i] = Math.cos(-2 * Math.PI * i / NFFT); SIN[i] = Math.sin(-2 * Math.PI * i / NFFT); }
for (let i = 0, bits = Math.log2(NFFT); i < NFFT; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); REV[i] = r; }
const re = new Float32Array(NFFT), im = new Float32Array(NFFT), frame = new Float32Array(LEN);
const EPS = 1.1920928955078125e-7;
function fft() {
  for (let i = 0; i < NFFT; i++) { const j = REV[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= NFFT; size <<= 1) {
    const half = size >> 1, step = NFFT / size;
    for (let s = 0; s < NFFT; s += size) for (let k = 0; k < half; k++) {
      const c = COS[k * step], sn = SIN[k * step], a = s + k, b = a + half;
      const tr = re[b] * c - im[b] * sn, ti = re[b] * sn + im[b] * c;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
}
export function frameAt(x, n, f, out, off = 0) {
  const start = f * SHIFT + SHIFT / 2 - LEN / 2;
  let mean = 0;
  for (let i = 0; i < LEN; i++) {
    let idx = start + i;
    for (let r = 0; r < 3; r++) { if (idx < 0) idx = -idx - 1; if (idx >= n) idx = 2 * n - 1 - idx; }
    frame[i] = x[idx]; mean += frame[i];
  }
  mean /= LEN;
  let prev = frame[0] - mean;
  for (let i = 0; i < LEN; i++) {
    const v = frame[i] - mean, pe = i === 0 ? v - 0.97 * v : v - 0.97 * prev;
    prev = v; re[i] = pe * WIN[i]; im[i] = 0;
  }
  re.fill(0, LEN); im.fill(0, LEN);
  fft();
  for (let b = 0; b < BINS; b++) {
    const [k0, w] = MELW[b]; let s = 0;
    for (let j = 0; j < w.length; j++) { const k = k0 + j; s += (re[k] * re[k] + im[k] * im[k]) * w[j]; }
    out[off + b] = Math.log(Math.max(s, EPS));
  }
  return out;
}
export const numFrames = n => Math.floor((n + SHIFT / 2) / SHIFT);
export const readyFrames = n => Math.max(0, Math.floor((n - (SHIFT / 2 + LEN / 2)) / SHIFT) + 1);
export function fbankAll(x, n = x.length) {
  const T = numFrames(n), out = new Float32Array(T * BINS);
  for (let f = 0; f < T; f++) frameAt(x, n, f, out, f * BINS);
  return out;
}
