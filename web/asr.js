// Shenava Rizeh v1.5 RNN-T full-context Persian engine — from Reza2kn/Shenava-Rizeh-Live (GPL-3.0-or-later)
import { normTokens } from './lm.js';

const D = 512, V = 2080;
// Persian output only: shared ids 0..31 + Persian block 1056..2079
export const ALLOWED = Int32Array.from([...Array(32).keys(), ...Array.from({ length: 1024 }, (_, i) => 1056 + i)]);
const LN10 = Math.LN10;

export class Engine {
  constructor(ort, sessions, pieces) {
    this.ort = ort;
    Object.assign(this, sessions); // offEnc, dec, joi
    this.pieces = pieces;
    this.wordStart = pieces.map(p => p.startsWith('▁'));
  }
  i64(arr, dims) { return new this.ort.Tensor('int64', BigInt64Array.from(arr, BigInt), dims); }
  f32(arr, dims) { return new this.ort.Tensor('float32', arr, dims); }
  async decode(ctxs) {
    const flat = [];
    for (const c of ctxs) flat.push(c[0], c[1]);
    const o = await this.dec.run({ y: this.i64(flat, [ctxs.length, 2]) });
    return o.decoder_out.data;
  }
  async join(enc, decOut, n) {
    const o = await this.joi.run({ encoder_out: this.f32(enc, [n, D]), decoder_out: this.f32(decOut, [n, D]) });
    return o.logit.data;
  }
  text(toks) {
    return toks.map(k => this.pieces[k]).join('').replace(/▁/g, ' ').replace(/\s+/g, ' ').trim();
  }
  async encodeFull(feats, T) {
    const o = await this.offEnc.run({ x: this.f32(feats, [1, T, 80]), x_lens: this.i64([T], [1]) });
    const n = Number(o.encoder_out_lens.data[0]);
    return { enc: o.encoder_out.data.subarray(0, n * D), n };
  }
  lmWord(lm, st, word, alpha, beta) {
    let s = 0;
    for (const w of normTokens(word)) {
      const [lp, nx] = lm.score(st, lm.id(w));
      s += alpha * lp * LN10 + beta;
      st = nx;
    }
    return [s, st];
  }
  async beam(enc, n, { beam = 4, lm = null, alpha = 0.15, beta = 1.0 } = {}) {
    const P = this.pieces, WS = this.wordStart, A = ALLOWED.length;
    let hyps = [{ toks: [], key: '', ctx: [0, 0], logp: 0, fz: 0, part: '', lms: lm ? lm.begin() : null, dout: null }];
    hyps[0].dout = await this.decode([hyps[0].ctx]);
    const lp = new Float32Array(A);
    for (let t = 0; t < n; t++) {
      const N = hyps.length, e = new Float32Array(N * D), d = new Float32Array(N * D);
      for (let i = 0; i < N; i++) {
        e.set(enc.subarray(t * D, (t + 1) * D), i * D);
        d.set(hyps[i].dout, i * D);
      }
      const lg = await this.join(e, d, N);
      const cands = [];
      for (let i = 0; i < N; i++) {
        const h = hyps[i], base = i * V;
        let mx = -Infinity;
        for (let j = 0; j < A; j++) { const v = lg[base + ALLOWED[j]]; lp[j] = v; if (v > mx) mx = v; }
        let se = 0;
        for (let j = 0; j < A; j++) se += Math.exp(lp[j] - mx);
        const lse = mx + Math.log(se);
        cands.push({ i, k: 0, logp: h.logp + lp[0] - lse, fz: h.fz });
        const top = [];
        for (let j = 1; j < A; j++) {
          const v = lp[j];
          if (top.length < beam) { top.push(j); top.sort((a, b) => lp[b] - lp[a]); }
          else if (v > lp[top[beam - 1]]) { top[beam - 1] = j; top.sort((a, b) => lp[b] - lp[a]); }
        }
        let wd = null;
        for (const j of top) {
          const k = ALLOWED[j]; let fz = h.fz;
          if (lm && WS[k] && h.part) { if (!wd) wd = this.lmWord(lm, h.lms, h.part, alpha, beta); fz += wd[0]; }
          cands.push({ i, k, logp: h.logp + lp[j] - lse, fz, wd: WS[k] && h.part ? wd : null });
        }
      }
      cands.sort((a, b) => (b.logp + b.fz) - (a.logp + a.fz));
      const next = new Map();
      for (const c of cands) {
        const h = hyps[c.i];
        const key = c.k ? h.key + ',' + c.k : h.key;
        const ex = next.get(key);
        if (ex) { const m = Math.max(ex.logp, c.logp); ex.logp = m + Math.log(Math.exp(ex.logp - m) + Math.exp(c.logp - m)); continue; }
        if (next.size >= beam) continue;
        if (!c.k) next.set(key, { ...h, logp: c.logp });
        else {
          const piece = P[c.k];
          const nh = {
            toks: [...h.toks, c.k], key, ctx: [h.ctx[1], c.k], logp: c.logp, fz: c.fz, dout: null,
            part: WS[c.k] ? piece.slice(1) : h.part + piece, lms: h.lms,
          };
          if (lm && WS[c.k] && h.part) nh.lms = c.wd ? c.wd[1] : this.lmWord(lm, h.lms, h.part, alpha, beta)[1];
          next.set(key, nh);
        }
      }
      hyps = [...next.values()];
      const need = hyps.filter(h => !h.dout);
      if (need.length) {
        const out = await this.decode(need.map(h => h.ctx));
        need.forEach((h, i) => { h.dout = out.slice(i * D, (i + 1) * D); });
      }
    }
    let best = null, bs = -Infinity;
    for (const h of hyps) {
      let s = h.logp + h.fz;
      if (lm) {
        let st = h.lms;
        if (h.part) { const w = this.lmWord(lm, st, h.part, alpha, beta); s += w[0]; st = w[1]; }
        s += alpha * lm.end(st) * LN10;
      }
      if (s > bs) { bs = s; best = h; }
    }
    return { toks: best.toks, text: this.text(best.toks) };
  }
}

export function parseTokens(txt) {
  const p = [];
  for (const line of txt.split('\n')) {
    if (!line) continue;
    const i = line.lastIndexOf(' ');
    p[+line.slice(i + 1)] = line.slice(0, i);
  }
  return p;
}
