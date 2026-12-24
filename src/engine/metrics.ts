import type { Params } from './params.ts';

/** Width of the spike-count bins used for synchrony and bursts, ms. */
export const BIN = 5;
/** A network burst: at least this fraction of neurons fire within one bin. */
export const BURST_FRACTION = 0.15;

export interface Metrics {
  /** Hz, all neurons */ rate: number;
  /** Hz */ rateE: number;
  /** Hz */ rateI: number;
  /** mean pairwise correlation of binned counts; null when undefined */ synchrony: number | null;
  /** mean coefficient of variation of interspike intervals; null when undefined */ cv: number | null;
  /** bursts per second */ burst: number;
  /** fraction of neurons with at least one recorded spike */ active: number;
  /** correlation between the binned firing of the two lobes; null when undefined */ lobes: number | null;
  /** recorded spikes */ spikes: number;
  /** neurons entering the synchrony average */ syncN: number;
}

/** Spike counts per bin in [from, to), one entry per bin. */
export function binCounts(t: ArrayLike<number>, idx: ArrayLike<number>, from: number, to: number, bin: number, lo = 0, hi = Infinity): Float64Array {
  const out = new Float64Array(Math.floor((to - from) / bin + 1e-6));
  for (let s = 0; s < t.length; s++) {
    if (idx[s] < lo || idx[s] >= hi) continue;
    const b = Math.floor((t[s] - from) / bin + 1e-6);
    if (b >= 0 && b < out.length) out[b]++;
  }
  return out;
}

/**
 * Mean Pearson correlation over all pairs of neurons with non-constant binned counts.
 * With z-scored counts z_i, sum over pairs = (Var_t(sum_i z_i) * T - n T) / 2T, which
 * avoids forming the n x n matrix. Silent neurons have no variance and are left out.
 */
export function meanPairwiseCorrelation(t: ArrayLike<number>, idx: ArrayLike<number>, N: number, from: number, to: number, bin = BIN): { r: number | null; n: number } {
  const T = Math.floor((to - from) / bin + 1e-6);
  const x = new Float64Array(N * T);
  for (let s = 0; s < t.length; s++) {
    const b = Math.floor((t[s] - from) / bin + 1e-6);
    if (b >= 0 && b < T) x[idx[s] * T + b]++;
  }
  const sum = new Float64Array(T);
  let n = 0;
  for (let i = 0; i < N; i++) {
    let m = 0;
    let q = 0;
    for (let b = 0; b < T; b++) { const v = x[i * T + b]; m += v; q += v * v; }
    m /= T;
    const sd = Math.sqrt(q / T - m * m);
    if (!(sd > 1e-9)) continue;
    n++;
    for (let b = 0; b < T; b++) sum[b] += (x[i * T + b] - m) / sd;
  }
  if (n < 2) return { r: null, n };
  let v = 0;
  for (let b = 0; b < T; b++) v += sum[b] * sum[b];
  return { r: (v / T - n) / (n * (n - 1)), n };
}

/** All interspike intervals (ms) between spikes at or after `from`, and mean CV over neurons with >= 3 intervals. */
export function intervals(t: ArrayLike<number>, idx: ArrayLike<number>, N: number, from: number): { isi: number[]; cv: number | null } {
  const last = new Float64Array(N).fill(-1);
  const c = new Float64Array(N), s1 = new Float64Array(N), s2 = new Float64Array(N);
  const isi: number[] = [];
  for (let s = 0; s < t.length; s++) {
    if (t[s] < from) continue;
    const i = idx[s];
    if (last[i] >= 0) {
      const d = t[s] - last[i];
      isi.push(d);
      c[i]++; s1[i] += d; s2[i] += d * d;
    }
    last[i] = t[s];
  }
  let sum = 0, n = 0;
  for (let i = 0; i < N; i++) {
    if (c[i] < 3) continue;
    const m = s1[i] / c[i];
    sum += Math.sqrt(Math.max(0, s2[i] / c[i] - m * m)) / m;
    n++;
  }
  return { isi, cv: n ? sum / n : null };
}

/**
 * Network bursts: runs of consecutive bins in which spikes / N >= BURST_FRACTION,
 * where runs separated by a single quieter bin are merged. Only runs that both start
 * and end inside the window count, so sustained firing is not a burst.
 */
export function findBursts(t: ArrayLike<number>, idx: ArrayLike<number>, N: number, from: number, to: number): { start: number; end: number }[] {
  const c = binCounts(t, idx, from, to, BIN);
  const on: boolean[] = Array.from(c, (v) => v / N >= BURST_FRACTION);
  for (let b = 1; b < on.length - 1; b++) if (!on[b] && on[b - 1] && c[b + 1] / N >= BURST_FRACTION) on[b] = true;
  const out: { start: number; end: number }[] = [];
  let a = -1;
  for (let b = 0; b < on.length; b++) {
    if (on[b] && a < 0) a = b;
    if (!on[b] && a >= 0) {
      if (a > 0) out.push({ start: from + a * BIN, end: from + b * BIN });
      a = -1;
    }
  }
  return out;
}

/** Pearson correlation between the binned spike counts of the left (even) and right (odd) lobe. */
export function lobeCoupling(t: ArrayLike<number>, idx: ArrayLike<number>, from: number, to: number): number | null {
  const T = Math.floor((to - from) / BIN + 1e-6);
  const a = new Float64Array(T), c = new Float64Array(T);
  for (let s = 0; s < t.length; s++) {
    const b = Math.floor((t[s] - from) / BIN + 1e-6);
    if (b >= 0 && b < T) (idx[s] % 2 ? c : a)[b]++;
  }
  let ma = 0, mc = 0;
  for (let b = 0; b < T; b++) { ma += a[b] / T; mc += c[b] / T; }
  let ac = 0, aa = 0, cc = 0;
  for (let b = 0; b < T; b++) { ac += (a[b] - ma) * (c[b] - mc); aa += (a[b] - ma) ** 2; cc += (c[b] - mc) ** 2; }
  return aa > 0 && cc > 0 ? ac / Math.sqrt(aa * cc) : null;
}

export function computeMetrics(p: Params, t: ArrayLike<number>, idx: ArrayLike<number>): Metrics {
  const { N, transient: from, duration: to } = p;
  const NE = Math.round(N * p.fracE);
  const sec = (to - from) / 1000;
  let e = 0, i = 0, active = 0;
  const seen = new Uint8Array(N);
  for (let s = 0; s < t.length; s++) {
    if (t[s] < from) continue;
    if (idx[s] < NE) e++; else i++;
    if (!seen[idx[s]]) { seen[idx[s]] = 1; active++; }
  }
  const sync = meanPairwiseCorrelation(t, idx, N, from, to);
  return {
    rate: (e + i) / (N * sec), rateE: e / (NE * sec), rateI: i / ((N - NE) * sec),
    synchrony: sync.r, syncN: sync.n, cv: intervals(t, idx, N, from).cv,
    burst: findBursts(t, idx, N, from, to).length / sec, active: active / N,
    lobes: lobeCoupling(t, idx, from, to), spikes: e + i,
  };
}
