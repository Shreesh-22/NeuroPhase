import { describe, expect, it } from 'vitest';
import { binCounts, computeMetrics, findBursts, intervals, lobeCoupling, meanPairwiseCorrelation } from '../src/engine/metrics';
import { buildNetwork, type Network } from '../src/engine/network';
import { changePenalty, objective, optimize, rateError, synchronyError, TARGETS, type Target } from '../src/engine/optimize';
import { DEFAULTS, sanitize, validate, type Params } from '../src/engine/params';
import { PRESETS } from '../src/engine/presets';
import { classify } from '../src/engine/regimes';
import { Rng, STREAM } from '../src/engine/rng';
import { simulate } from '../src/engine/simulate';
import { summarizeCell } from '../src/engine/sweep';
import { histogram, linear, ticks } from '../src/engine/chart-math';

const quiet: Params = { ...DEFAULTS, sigma: 0, Iext: 0, b: 0, JE: 0, JI: 0, N: 100, duration: 800 };

/** Two neurons, one synapse 0 -> 1 with a 2 ms delay. Neuron 0 is excitatory when NE = 1. */
const pair = (NE: number): Network => ({
  N: 2, NE, pos: new Float32Array(6), ptr: Int32Array.from([0, 1, 1]), post: Int32Array.from([1]),
  delay: Float32Array.from([2]), removed: 0, crossing: 0,
});
const V0 = (a: number, b: number) => Float64Array.from([a, b]);

describe('membrane', () => {
  it('decays to rest exactly as exp(-t / tau_m) without input', () => {
    const r = simulate({ ...quiet, N: 2 }, { network: pair(1), V0: V0(-55, -90), sampleEvery: 1 });
    for (let k = 0; k <= 100; k++) {
      expect(r.V[2 * k]).toBeCloseTo(-70 + 15 * Math.exp(-k / 20), 4);
      expect(r.V[2 * k + 1]).toBeCloseTo(-70 - 20 * Math.exp(-k / 20), 4);
    }
    expect(r.spikeT.length).toBe(0);
  });

  it('stays silent just below rheobase and fires just above it', () => {
    expect(simulate({ ...quiet, Iext: 199 }).spikeT.length).toBe(0);
    expect(simulate({ ...quiet, Iext: 201 }).spikeT.length).toBeGreaterThan(0);
  });

  it('resets on a spike, holds for the refractory period, then recovers', () => {
    const r = simulate({ ...quiet, N: 2, Iext: 400, tref: 3 }, { network: pair(1), V0: V0(-51, -70), sampleEvery: 0.1 });
    const k = Math.round(r.spikeT[r.spikeI.indexOf(0)] / 0.1);
    for (let q = k; q <= k + 30; q++) expect(r.V[2 * q]).toBe(DEFAULTS.Vreset);
    expect(r.V[2 * (k + 31)]).toBeGreaterThan(DEFAULTS.Vreset);
  });

  it('never fires twice within the refractory period, even under extreme drive', () => {
    const p = { ...quiet, Iext: 300, Vth: -58, tref: 5, sigma: 8 };
    const r = simulate(p);
    expect(Math.min(...intervals(r.spikeT, r.spikeI, p.N, 0).isi)).toBeGreaterThan(5);
  });

  it('matches the analytic f-I curve within one time step per interval', () => {
    for (const Iext of [220, 260, 300]) {
      const p = { ...quiet, Iext, duration: 2000 };
      const r = simulate(p);
      const isi = intervals(r.spikeT, r.spikeI, p.N, 300).isi;
      const drive = Iext * p.Rm * 1e-3;
      const exact = p.tref + p.tauM * Math.log((drive + p.Vrest - p.Vreset) / (drive + p.Vrest - p.Vth));
      for (const d of isi) { expect(d).toBeGreaterThan(exact - 0.01); expect(d).toBeLessThan(exact + p.dt + 0.01); }
    }
  });
});

describe('synapses', () => {
  const p: Params = { ...quiet, N: 2, JE: 50, JI: 50 };
  const run = (NE: number) => simulate(p, { network: pair(NE), V0: V0(-49, -70), sampleEvery: 0.1 });

  it('an excitatory spike raises the target after the delay, with the analytic time course', () => {
    const r = run(1);
    expect(r.spikeT[0]).toBeCloseTo(0.1, 5);
    const at = (t: number) => r.V[2 * Math.round(t / 0.1) + 1];
    expect(at(2.1)).toBe(-70); // spike at 0.1 + 2 ms delay: current starts here
    for (const u of [1, 5, 9.2, 20, 40]) {
      const psp = 5 * (5 / 15) * (Math.exp(-u / 20) - Math.exp(-u / 5));
      expect(at(2.1 + u)).toBeCloseTo(-70 + psp, 4);
    }
  });

  it('an inhibitory spike lowers the target', () => {
    const r = run(0);
    const v = Array.from({ length: r.samples }, (_, k) => r.V[2 * k + 1]);
    expect(Math.min(...v)).toBeLessThan(-70.3);
    expect(Math.max(...v)).toBeLessThanOrEqual(-70);
  });
});

describe('network', () => {
  it('gives every neuron the documented in-degree, no self-connections, no duplicates', () => {
    const net = buildNetwork(DEFAULTS);
    const e = new Array(300).fill(0), i = new Array(300).fill(0);
    const seen = new Set<number>();
    for (let s = 0; s < 300; s++) for (let q = net.ptr[s]; q < net.ptr[s + 1]; q++) {
      const t = net.post[q];
      expect(t).not.toBe(s);
      seen.add(s * 300 + t);
      (s < net.NE ? e : i)[t]++;
    }
    expect(seen.size).toBe(net.post.length);
    expect(new Set(e)).toEqual(new Set([24]));
    expect(new Set(i)).toEqual(new Set([6]));
  });

  it('delays average to the requested value', () => {
    const d = buildNetwork({ ...DEFAULTS, delay: 4 }).delay;
    expect(d.reduce((a, b) => a + b, 0) / d.length).toBeCloseTo(4, 3);
  });

  it('a full cut removes exactly the cross-lobe synapses and leaves the others alone', () => {
    const a = buildNetwork(DEFAULTS), b = buildNetwork({ ...DEFAULTS, cut: 1 });
    expect(b.removed).toBe(a.crossing);
    expect(b.post.length).toBe(a.post.length - a.crossing);
    for (let s = 0; s < 300; s++) for (let q = b.ptr[s]; q < b.ptr[s + 1]; q++) expect((b.post[q] ^ s) & 1).toBe(0);
  });
});

describe('reproducibility and numerics', () => {
  it('identical seeds and parameters give identical spikes and voltages', () => {
    const a = simulate(DEFAULTS, { sampleEvery: 1 }), b = simulate({ ...DEFAULTS }, { sampleEvery: 1 });
    expect(a.spikeT).toEqual(b.spikeT);
    expect(a.spikeI).toEqual(b.spikeI);
    expect(a.V).toEqual(b.V);
    expect(simulate({ ...DEFAULTS, seed: 8 }).spikeT).not.toEqual(a.spikeT);
  });

  it('subthreshold voltage does not depend on the time step', () => {
    const v = [0.5, 0.1, 0.05].map((dt) => {
      const r = simulate({ ...quiet, N: 2, Iext: 150, dt }, { network: pair(1), V0: V0(-70, -60), sampleEvery: 5 });
      return r.V;
    });
    for (let k = 0; k < v[0].length; k++) { expect(v[1][k]).toBeCloseTo(v[0][k], 4); expect(v[2][k]).toBeCloseTo(v[0][k], 4); }
  });

  it('halving the time step changes the mean rate of the balanced network by under 10%', () => {
    const mean = (dt: number) => [1, 2, 3].reduce((s, seed) => {
      const p = { ...DEFAULTS, seed, dt };
      const r = simulate(p);
      return s + computeMetrics(p, r.spikeT, r.spikeI).rate / 3;
    }, 0);
    expect(Math.abs(mean(0.05) / mean(0.1) - 1)).toBeLessThan(0.1);
  }, 30000);

  it('generator is uniform and normal to sampling accuracy', () => {
    const r = new Rng(3, STREAM.noise);
    let u = 0, m = 0, v = 0;
    const n = 200000;
    for (let k = 0; k < n; k++) { u += r.uniform(); const x = r.normal(); m += x; v += x * x; }
    expect(u / n).toBeCloseTo(0.5, 2);
    expect(m / n).toBeCloseTo(0, 1);
    expect(v / n).toBeCloseTo(1, 1);
  });
});

describe('metrics', () => {
  it('firing rate is spikes / (neurons x seconds) and ignores the transient', () => {
    const p = { ...DEFAULTS, N: 100, transient: 300, duration: 2300 };
    const t = [100, 299, 300, 500, 900, 1500], i = [0, 1, 0, 1, 90, 2];
    const m = computeMetrics(p, t, i);
    expect(m.rate).toBeCloseTo(4 / (100 * 2), 12);
    expect(m.rateE).toBeCloseTo(3 / (80 * 2), 12);
    expect(m.rateI).toBeCloseTo(1 / (20 * 2), 12);
    expect(m.active).toBeCloseTo(0.04, 12);
  });

  it('synchrony equals the brute-force average over pairs', () => {
    const p = { ...DEFAULTS, N: 100, duration: 1300, JI: 60 };
    const r = simulate(p);
    const T = 200;
    const x = Array.from({ length: 100 }, () => new Array(T).fill(0));
    for (let s = 0; s < r.spikeT.length; s++) { const b = Math.floor((r.spikeT[s] - 300) / 5 + 1e-6); if (b >= 0 && b < T) x[r.spikeI[s]][b]++; }
    const live = x.filter((row) => row.some((v) => v !== row[0]));
    const corr = (a: number[], b: number[]) => {
      const ma = a.reduce((s, v) => s + v, 0) / T, mb = b.reduce((s, v) => s + v, 0) / T;
      let ab = 0, aa = 0, bb = 0;
      for (let k = 0; k < T; k++) { ab += (a[k] - ma) * (b[k] - mb); aa += (a[k] - ma) ** 2; bb += (b[k] - mb) ** 2; }
      return ab / Math.sqrt(aa * bb);
    };
    let sum = 0, n = 0;
    for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++) { sum += corr(live[a], live[b]); n++; }
    const got = meanPairwiseCorrelation(r.spikeT, r.spikeI, 100, 300, 1300);
    expect(got.n).toBe(live.length);
    expect(got.r!).toBeCloseTo(sum / n, 9);
  });

  it('synchrony is 1 for identical trains, and undefined for silence', () => {
    const t: number[] = [], i: number[] = [];
    for (const at of [10, 60, 130]) for (let k = 0; k < 5; k++) { t.push(at); i.push(k); }
    expect(meanPairwiseCorrelation(t, i, 8, 0, 200)).toEqual({ r: expect.closeTo(1, 9), n: 5 });
    expect(meanPairwiseCorrelation([], [], 8, 0, 200).r).toBeNull();
    expect(lobeCoupling([], [], 0, 200)).toBeNull();
  });

  it('interval variation is 0 for a clock and undefined below three intervals', () => {
    expect(intervals([0, 10, 20, 30], [0, 0, 0, 0], 1, 0)).toEqual({ isi: [10, 10, 10], cv: 0 });
    expect(intervals([0, 10, 20], [0, 0, 0], 1, 0).cv).toBeNull();
  });

  it('counts separate bursts, merges one-bin gaps, and ignores sustained firing', () => {
    const volley = (at: number) => Array.from({ length: 5 }, () => at);
    const at = [22, 27, 37, 82].flatMap(volley); // 20-30, gap, 35-40 merge; 80-85 separate
    const idx = at.map((_, k) => k % 5);
    expect(findBursts(at, idx, 10, 0, 100)).toEqual([{ start: 20, end: 40 }, { start: 80, end: 85 }]);
    const always = Array.from({ length: 20 }, (_, b) => b * 5 + 1).flatMap(volley);
    expect(findBursts(always, always.map((_, k) => k % 5), 10, 0, 100)).toEqual([]);
  });
});

describe('regimes and presets', () => {
  it('applies the classification rules in the documented order', () => {
    expect(classify({ rate: 2.9, synchrony: 0.9 })).toBe('suppressed');
    expect(classify({ rate: 90, synchrony: 0.5 })).toBe('synchronized');
    expect(classify({ rate: 90, synchrony: 0 })).toBe('high');
    expect(classify({ rate: 10, synchrony: 0.19 })).toBe('asynchronous');
    expect(classify({ rate: 0, synchrony: null })).toBe('suppressed');
  });

  it('each preset lands in its intended regime on several seeds', () => {
    const want = { balanced: 'asynchronous', hyperexcitable: 'synchronized', suppressed: 'suppressed', disconnected: 'asynchronous' } as const;
    for (const q of PRESETS) for (const seed of [7, 11, 12]) {
      const p = { ...q.params, seed };
      const r = simulate(p);
      expect(classify(computeMetrics(p, r.spikeT, r.spikeI)), `${q.id} seed ${seed}`).toBe(want[q.id as keyof typeof want]);
    }
  }, 60000);

  it('sweep cells report the majority regime and seed agreement', () => {
    const m = (rate: number, synchrony: number) => ({ ...computeMetrics(DEFAULTS, [], []), rate, synchrony });
    const c = summarizeCell(DEFAULTS, 0, 0, [m(1, 0), m(10, 0), m(12, 0)]);
    expect(c.regime).toBe('asynchronous');
    expect(c.agreement).toBeCloseTo(2 / 3);
    expect(c.mean.rate).toBeCloseTo(23 / 3);
  });
});

describe('optimizer', () => {
  const t: Target = { rate: [4, 8], synchrony: [0, 0.1] };
  it('computes each term of the objective', () => {
    expect(rateError(5, t.rate)).toBe(0);
    expect(rateError(80, t.rate)).toBeCloseTo(1);
    expect(rateError(0.4, t.rate)).toBeCloseTo(1);
    expect(rateError(8 * Math.sqrt(10), t.rate)).toBeCloseTo(0.5);
    expect(rateError(0, t.rate)).toBe(1);
    expect(synchronyError(0.35, t.synchrony)).toBeCloseTo(0.5);
    expect(synchronyError(null, t.synchrony)).toBe(1);
    const start = { ...DEFAULTS, JE: 0, JI: 0, Iext: 0 };
    expect(changePenalty({ ...start, JE: 70, JI: 100, Iext: 0 }, start)).toBeCloseTo((0.5 + 0.25) / 3);
    const l = objective({ ...start, JE: 70, JI: 100 }, start, [{ rate: 80, synchrony: 0.35 }, { rate: 5, synchrony: 0 }], t, { rate: 2, synchrony: 1, change: 0.4 });
    expect(l.total).toBeCloseTo(2 * 0.5 + 0.25 + 0.4 * 0.25);
  });

  const fake = async (ps: Params[]) => ps.map((p) => ({ ...computeMetrics(DEFAULTS, [], []), rate: 0.1 + p.JE, synchrony: p.JI / 400 }));
  const base = { start: { ...DEFAULTS, JE: 120, JI: 380 }, target: TARGETS.asynchronous, weights: { rate: 1, synchrony: 1, change: 0.1 }, population: 10, generations: 25, trainSeeds: [1, 2], searchSeed: 5 };

  it('finds the target on a known landscape, monotonically, inside the bounds, reproducibly', async () => {
    const best: number[] = [];
    const a = await optimize(base, fake, (_, b) => { best.push(b.loss.total); });
    for (let k = 1; k < best.length; k++) expect(best[k]).toBeLessThanOrEqual(best[k - 1]);
    expect(a.best.loss.rate).toBe(0);
    expect(a.best.loss.synchrony).toBe(0);
    for (const c of a.evaluated) { expect(c.params.JE).toBeGreaterThanOrEqual(0); expect(c.params.JE).toBeLessThanOrEqual(140); expect(c.params.JI).toBeLessThanOrEqual(400); }
    expect((await optimize(base, fake)).best.params).toEqual(a.best.params);
  });

  it('stops when asked', async () => {
    const r = await optimize(base, fake, (c) => c[0].generation < 2);
    expect(r.stopped).toBe('cancelled');
    expect(r.evaluated.length).toBe(30);
  });
});

describe('inputs and charts', () => {
  it('rejects invalid configurations and repairs imported ones', () => {
    expect(validate(DEFAULTS)).toEqual([]);
    expect(validate({ ...DEFAULTS, JE: NaN }).length).toBe(1);
    expect(validate({ ...DEFAULTS, dt: 5 }).length).toBe(1);
    expect(validate({ ...DEFAULTS, Vth: -58, Vreset: -57 }).length).toBeGreaterThan(0);
    const s = sanitize({ JE: 9999, seed: 3.6, dt: -1, JI: 'x' as unknown as number });
    expect(validate(s)).toEqual([]);
    expect(s).toMatchObject({ JE: 140, seed: 4, dt: 0.05, JI: DEFAULTS.JI });
  });

  it('scales map data to pixels and back; bins account for every value', () => {
    const y = linear([0, 50], [200, 10]);
    expect(y(0)).toBe(200); expect(y(50)).toBe(10); expect(y(25)).toBe(105);
    expect(y.invert(y(13.7))).toBeCloseTo(13.7);
    expect(ticks(0, 100, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(ticks(-70, -50, 4)).toEqual([-70, -65, -60, -55, -50]);
    const h = histogram([0, 5, 9.99, 10, 99, 100, 250], 100, 10);
    expect(h.counts.reduce((a, b) => a + b, 0) + h.over).toBe(7);
    expect(h.counts[0]).toBe(3); expect(h.counts[1]).toBe(1); expect(h.over).toBe(2);
    const c = binCounts([300, 304.9, 305, 1299.9, 1300], [0, 0, 0, 0, 0], 300, 1300, 5);
    expect([c.length, c[0], c[1], c[199]]).toEqual([200, 2, 1, 1]);
  });

  it('the population-rate chart integrates back to the mean firing rate', () => {
    const r = simulate(DEFAULTS);
    const c = binCounts(r.spikeT, r.spikeI, 300, 2300, 5);
    const hz = Array.from(c, (n) => n / (300 * 0.005));
    expect(hz.reduce((a, b) => a + b, 0) / hz.length).toBeCloseTo(computeMetrics(DEFAULTS, r.spikeT, r.spikeI).rate, 6);
  });
});
