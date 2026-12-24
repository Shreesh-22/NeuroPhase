/**
 * Generates validation/results.json and the network export used by validation/crosscheck.py.
 * Run: node scripts/validate.ts   (Node 22.18+ runs TypeScript directly)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { computeMetrics, intervals } from '../src/engine/metrics.ts';
import { buildNetwork } from '../src/engine/network.ts';
import { DEFAULT_WEIGHTS, optimize, TARGETS } from '../src/engine/optimize.ts';
import { DEFAULTS, type Params } from '../src/engine/params.ts';
import { PRESETS } from '../src/engine/presets.ts';
import { propagationAssay } from '../src/engine/propagation.ts';
import { classify } from '../src/engine/regimes.ts';
import { simulate } from '../src/engine/simulate.ts';

const run = (p: Params) => { const r = simulate(p); return computeMetrics(p, r.spikeT, r.spikeI); };
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
const sd = (x: number[]) => { const m = mean(x); return Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1)); };
const stat = (x: number[]) => ({ mean: mean(x), sd: sd(x) });
const free: Params = { ...DEFAULTS, JE: 0, JI: 0, b: 0, sigma: 0, N: 100 };

// 1. Deterministic f-I curve against the closed form.
const fI = [205, 210, 220, 240, 270, 300].map((Iext) => {
  const p = { ...free, Iext, duration: 5300 };
  const r = simulate(p);
  const drive = Iext * p.Rm * 1e-3;
  const T = p.tref + p.tauM * Math.log((drive + p.Vrest - p.Vreset) / (drive + p.Vrest - p.Vth));
  return { Iext, simulated: 1000 / mean(intervals(r.spikeT, r.spikeI, p.N, p.transient).isi), exact: 1000 / T };
});

// 2. Noise-driven single neurons against the Siegert first-passage formula, at three time steps.
function erfcx(x: number): number { // exp(x^2) erfc(x), Chebyshev fit (Numerical Recipes erfccheb form), |rel err| < 1.2e-7
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const y = t * Math.exp(-1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? y : 2 * Math.exp(x * x) - y;
}
function siegert(p: Params): number {
  const mu = p.Vrest + p.Iext * p.Rm * 1e-3, s = p.sigma * Math.SQRT2;
  const a = (p.Vreset - mu) / s, b = (p.Vth - mu) / s, n = 4000, h = (b - a) / n;
  let sum = 0; // Simpson; integrand exp(u^2)(1 + erf u) = erfcx(-u)
  for (let k = 0; k <= n; k++) sum += (k === 0 || k === n ? 1 : k % 2 ? 4 : 2) * erfcx(-(a + k * h));
  return 1000 / (p.tref + p.tauM * Math.sqrt(Math.PI) * (sum * h) / 3);
}
const noisy = [100, 140, 180, 220].map((Iext) => {
  const p = { ...free, N: 1000, Iext, sigma: 4, duration: 5300 };
  return { Iext, theory: siegert(p), simulated: [0.4, 0.1, 0.025].map((dt) => ({ dt, rate: run({ ...p, dt }).rate })) };
});

// 3. Network statistics against the time step.
const steps = ['balanced', 'hyperexcitable'].map((id) => ({
  id,
  rows: [0.4, 0.2, 0.1, 0.05, 0.025].map((dt) => {
    const ms = [1, 2, 3, 4, 5, 6].map((seed) => run({ ...PRESETS.find((q) => q.id === id)!.params, seed, dt }));
    return { dt, rate: stat(ms.map((m) => m.rate)), synchrony: stat(ms.map((m) => m.synchrony!)) };
  }),
}));

// 4. Presets over 20 seeds, plus the propagation test over 5 networks.
const presets = PRESETS.map((q) => {
  const ms = Array.from({ length: 20 }, (_, k) => run({ ...q.params, seed: k + 1 }));
  const labels: Record<string, number> = {};
  for (const m of ms) labels[classify(m)] = (labels[classify(m)] ?? 0) + 1;
  const as = [1, 2, 3, 4, 5].map((seed) => propagationAssay({ ...q.params, seed }));
  return {
    id: q.id, name: q.name, labels,
    rate: stat(ms.map((m) => m.rate)), synchrony: stat(ms.map((m) => m.synchrony!)), cv: stat(ms.map((m) => m.cv!)),
    burst: stat(ms.map((m) => m.burst)), active: stat(ms.map((m) => m.active)), lobes: stat(ms.map((m) => m.lobes!)),
    near: stat(as.map((a) => a.near)), far: stat(as.map((a) => a.far)),
  };
});

// 5. Adaptation is what creates the bursting regime: same settings without it.
const plain = { ...PRESETS[1].params, b: 0 };
const noAdaptation = { ...stat([1, 2, 3, 4, 5].map((seed) => run({ ...plain, seed }).rate)), synchrony: mean([1, 2, 3, 4, 5].map((seed) => run({ ...plain, seed }).synchrony!)) };

// 6. Optimizer against random search on an equal budget; each result re-tested on five unseen seeds.
const evaluate = async (b: Params[]) => b.map(run);
const search = [];
for (const method of ['de', 'random'] as const) {
  const finals: number[] = [];
  let held = 0;
  const curves: number[][] = [];
  for (let s = 1; s <= 8; s++) {
    const curve: number[] = [];
    const r = await optimize({ start: PRESETS[1].params, target: TARGETS.asynchronous, weights: DEFAULT_WEIGHTS, population: 10, generations: 8, trainSeeds: [7, 8, 9], searchSeed: s, method }, evaluate, (_, b) => { curve.push(b.loss.total); });
    finals.push(r.best.loss.total);
    curves.push(curve);
    held += [101, 102, 103, 104, 105].filter((seed) => classify(run({ ...r.best.params, seed })) === 'asynchronous').length;
  }
  search.push({ method, final: stat(finals), finals, curves, heldOut: held, heldOutOf: 40 });
}

mkdirSync('validation', { recursive: true });
writeFileSync('validation/results.json', JSON.stringify({ fI, noisy, steps, presets, noAdaptation, search }, null, 1));

// Export for the independent NumPy simulator: noise-free, so spikes should match one by one.
const p: Params = { ...DEFAULTS, sigma: 0, Iext: 215, duration: 1000 };
const net = buildNetwork(p);
const V0 = Float64Array.from({ length: p.N }, (_, i) => p.Vreset + ((i * 0.6180339887498949) % 1) * (p.Vth - p.Vreset));
const r = simulate(p, { network: net, V0 });
writeFileSync('validation/export.json', JSON.stringify({
  params: p, NE: net.NE, ptr: [...net.ptr], post: [...net.post], delay: [...net.delay], V0: [...V0], spikeT: [...r.spikeT], spikeI: [...r.spikeI],
}));
console.log(JSON.stringify({ fI, noisy, steps, presets, noAdaptation, search: search.map(({ curves, ...s }) => s) }, (_, v) => (typeof v === 'number' ? +v.toPrecision(4) : v)));
