import type { Metrics } from './metrics.ts';
import type { Params } from './params.ts';
import type { Regime } from './regimes.ts';
import { Rng, STREAM } from './rng.ts';

export interface Target { rate: [number, number]; synchrony: [number, number] }
export interface Weights { rate: number; synchrony: number; change: number }

/** Search space: the three parameters the optimizer may alter. */
export const SPACE: { key: 'JE' | 'JI' | 'Iext'; lo: number; hi: number }[] = [
  { key: 'JE', lo: 0, hi: 140 }, { key: 'JI', lo: 0, hi: 400 }, { key: 'Iext', lo: 0, hi: 300 },
];

export const TARGETS: Record<Regime, Target> = {
  asynchronous: { rate: [4, 7], synchrony: [-0.05, 0.05] },
  suppressed: { rate: [0.5, 2], synchrony: [-0.05, 0.05] },
  synchronized: { rate: [10, 40], synchrony: [0.4, 1] },
  high: { rate: [80, 160], synchrony: [-0.05, 0.1] },
};
export const DEFAULT_WEIGHTS: Weights = { rate: 1, synchrony: 1, change: 0.3 };

/** Distance below or above a range; 0 inside it. */
const outside = (x: number, [lo, hi]: [number, number]) => Math.max(0, lo - x, x - hi);

/** 0 inside the target range, then decades of distance from it, capped at 1. */
export function rateError(rate: number, range: [number, number]): number {
  if (outside(rate, range) === 0) return 0;
  if (rate <= 0) return 1;
  return Math.min(1, Math.abs(Math.log10(rate / (rate < range[0] ? range[0] : range[1]))));
}

/** 0 inside the target range, then distance / 0.5, capped at 1. Undefined synchrony scores 1. */
export function synchronyError(s: number | null, range: [number, number]): number {
  return s === null ? 1 : Math.min(1, outside(s, range) / 0.5);
}

/** Mean absolute change, each parameter scaled by the width of its search range. */
export function changePenalty(p: Params, start: Params): number {
  return SPACE.reduce((sum, d) => sum + Math.abs(p[d.key] - start[d.key]) / (d.hi - d.lo), 0) / SPACE.length;
}

export interface Loss { total: number; rate: number; synchrony: number; change: number }

/** Loss = w1 * rate error + w2 * synchrony error + w3 * parameter change. Errors are averaged over seeds. */
export function objective(p: Params, start: Params, ms: Pick<Metrics, 'rate' | 'synchrony'>[], t: Target, w: Weights): Loss {
  const rate = ms.reduce((s, m) => s + rateError(m.rate, t.rate), 0) / ms.length;
  const synchrony = ms.reduce((s, m) => s + synchronyError(m.synchrony, t.synchrony), 0) / ms.length;
  const change = changePenalty(p, start);
  return { total: w.rate * rate + w.synchrony * synchrony + w.change * change, rate, synchrony, change };
}

export interface Candidate { params: Params; metrics: Metrics[]; loss: Loss; generation: number }

export interface OptimizeOptions {
  start: Params; target: Target; weights: Weights; population: number; generations: number;
  trainSeeds: number[]; searchSeed: number;
  /** 'de' = differential evolution; 'random' = uniform sampling with the same budget, for comparison */
  method?: 'de' | 'random';
}

const F = 0.7;
const CR = 0.9;
export const TOLERANCE = 0.005;

/**
 * Differential evolution, DE/best/1/bin with reflected bounds. The start point
 * is always a member of the first generation, so the result is never worse than it.
 * Stops at the generation limit, or when all members score within TOLERANCE.
 */
export async function optimize(
  o: OptimizeOptions,
  evaluate: (batch: Params[]) => Promise<Metrics[]>,
  onGeneration?: (evaluated: Candidate[], best: Candidate) => boolean | void,
): Promise<{ best: Candidate; evaluated: Candidate[]; stopped: 'budget' | 'converged' | 'cancelled' }> {
  const rng = new Rng(o.searchSeed, STREAM.search);
  const all: Candidate[] = [];
  const score = async (vs: number[][], generation: number): Promise<Candidate[]> => {
    const ps = vs.map((v) => { const p = { ...o.start }; SPACE.forEach((d, i) => { p[d.key] = v[i]; }); return p; });
    const ms = await evaluate(ps.flatMap((p) => o.trainSeeds.map((seed) => ({ ...p, seed }))));
    const n = o.trainSeeds.length;
    const out = ps.map((params, i) => {
      const metrics = ms.slice(i * n, (i + 1) * n);
      return { params, metrics, loss: objective(params, o.start, metrics, o.target, o.weights), generation };
    });
    all.push(...out);
    return out;
  };
  const vec = (c: Candidate) => SPACE.map((d) => c.params[d.key]);
  const sample = () => SPACE.map((d) => d.lo + rng.uniform() * (d.hi - d.lo));
  const lowest = (cs: Candidate[]) => cs.reduce((a, b) => (b.loss.total < a.loss.total ? b : a));

  const first = [SPACE.map((d) => o.start[d.key])];
  while (first.length < o.population) first.push(sample());
  let pop = await score(first, 0);
  let best = lowest(pop);
  if (onGeneration?.(pop, best) === false) return { best, evaluated: all, stopped: 'cancelled' };

  for (let g = 1; g <= o.generations; g++) {
    const trials = pop.map((member, i) => {
      if (o.method === 'random') return sample();
      const pick = () => { let r; do r = Math.floor(rng.uniform() * pop.length); while (r === i); return r; };
      const a = pick();
      let b = pick();
      while (b === a) b = pick();
      const x = vec(member), xb = vec(best), xa = vec(pop[a]), xc = vec(pop[b]);
      const force = Math.floor(rng.uniform() * SPACE.length);
      return SPACE.map((d, j) => {
        if (rng.uniform() >= CR && j !== force) return x[j];
        let v = xb[j] + F * (xa[j] - xc[j]);
        if (v < d.lo) v = Math.min(d.hi, 2 * d.lo - v);
        if (v > d.hi) v = Math.max(d.lo, 2 * d.hi - v);
        return v;
      });
    });
    const scored = await score(trials, g);
    pop = pop.map((m, i) => (scored[i].loss.total <= m.loss.total ? scored[i] : m));
    best = lowest(pop);
    if (onGeneration?.(scored, best) === false) return { best, evaluated: all, stopped: 'cancelled' };
    const worst = Math.max(...pop.map((m) => m.loss.total));
    if (o.method !== 'random' && worst - best.loss.total < TOLERANCE) return { best, evaluated: all, stopped: 'converged' };
  }
  return { best, evaluated: all, stopped: 'budget' };
}
