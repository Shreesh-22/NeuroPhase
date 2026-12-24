import type { Params } from './params.ts';
import { Rng, STREAM } from './rng.ts';

/** A wired network. Synapses are stored by source neuron (CSR). */
export interface Network {
  N: number;
  NE: number;
  /** xyz triplets, arbitrary length units; two lobes centred at x = -1.15 and +1.15 */
  pos: Float32Array;
  /** synapses of neuron i are ptr[i] .. ptr[i+1]-1 */
  ptr: Int32Array;
  post: Int32Array;
  /** ms */
  delay: Float32Array;
  /** synapses removed by the cut */
  removed: number;
  /** synapses that crossed between lobes before the cut */
  crossing: number;
}

const LOBE = 1.15;
const LENGTH = 0.9;
const LONG_RANGE = 0.12;

/** Parameters that change the wiring; two runs with equal keys share a network. */
export function structureKey(p: Params): string {
  return [p.N, p.fracE, p.density, p.delay, p.cut, p.seed].join('|');
}

/**
 * Neurons sit in two ellipsoidal lobes. Each neuron receives a fixed number of
 * inputs, round(density*NE) excitatory and round(density*NI) inhibitory, drawn without
 * replacement with weight w(d) = 0.12 + 0.88 exp(-d / 0.9): mostly local,
 * some long-range. No self-connections. Delay grows with distance and averages p.delay.
 */
export function buildNetwork(p: Params): Network {
  const N = p.N;
  const NE = Math.round(N * p.fracE);
  const layout = new Rng(p.seed, STREAM.layout);
  const pos = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) {
    let x = 0, y = 0, z = 0;
    do {
      x = 2 * layout.uniform() - 1;
      y = 2 * layout.uniform() - 1;
      z = 2 * layout.uniform() - 1;
    } while (x * x + y * y + z * z > 1);
    const side = i % 2 === 0 ? -1 : 1;
    pos[3 * i] = side * LOBE + x * 0.95;
    pos[3 * i + 1] = y * 1.05;
    pos[3 * i + 2] = z * 1.45;
  }

  const wiring = new Rng(p.seed, STREAM.wiring);
  const lesion = new Rng(p.seed, STREAM.lesion);
  const kE = Math.min(Math.round(p.density * NE), NE - 1);
  const kI = Math.min(Math.round(p.density * (N - NE)), N - NE - 1);
  const src: number[] = [];
  const dst: number[] = [];
  const len: number[] = [];
  let sumLen = 0;
  let total = 0;
  let removed = 0;
  let crossing = 0;
  const pick = (j: number, from: number, to: number, k: number) => {
    // Efraimidis-Spirakis weighted sampling: keep the k smallest -ln(u)/w.
    const keys: [number, number, number][] = [];
    for (let i = from; i < to; i++) {
      const u = wiring.uniform();
      if (i === j) continue;
      const d = Math.hypot(pos[3 * i] - pos[3 * j], pos[3 * i + 1] - pos[3 * j + 1], pos[3 * i + 2] - pos[3 * j + 2]);
      keys.push([-Math.log(1 - u) / (LONG_RANGE + (1 - LONG_RANGE) * Math.exp(-d / LENGTH)), i, d]);
    }
    keys.sort((a, b) => a[0] - b[0]);
    for (let q = 0; q < k; q++) {
      const [, i, d] = keys[q];
      sumLen += d;
      total++;
      const u = lesion.uniform();
      if ((i ^ j) & 1) {
        crossing++;
        if (u < p.cut) { removed++; continue; }
      }
      src.push(i); dst.push(j); len.push(d);
    }
  };
  for (let j = 0; j < N; j++) {
    pick(j, 0, NE, kE);
    pick(j, NE, N, kI);
  }

  const ptr = new Int32Array(N + 1);
  for (const i of src) ptr[i + 1]++;
  for (let i = 0; i < N; i++) ptr[i + 1] += ptr[i];
  const fill = ptr.slice();
  const post = new Int32Array(src.length);
  const delay = new Float32Array(src.length);
  const mean = total ? sumLen / total : 1;
  for (let s = 0; s < src.length; s++) {
    const at = fill[src[s]]++;
    post[at] = dst[s];
    delay[at] = p.delay * (0.5 + (0.5 * len[s]) / mean);
  }
  return { N, NE, pos, ptr, post, delay, removed, crossing };
}
