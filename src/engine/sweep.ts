import type { Metrics } from './metrics.ts';
import type { Params } from './params.ts';
import { classify, type Regime } from './regimes.ts';

export interface SweepSpec { base: Params; je: [number, number]; ji: [number, number]; n: number; seeds: number }
export interface Cell { row: number; col: number; params: Params; metrics: Metrics[]; mean: { rate: number; synchrony: number | null; cv: number | null }; regime: Regime; /** share of seeds giving the shown regime */ agreement: number }

export function axisValues([lo, hi]: [number, number], n: number): number[] {
  return Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));
}

export function cellParams(s: SweepSpec, row: number, col: number): Params {
  return { ...s.base, JE: axisValues(s.je, s.n)[col], JI: axisValues(s.ji, s.n)[row] };
}

const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** Combines the runs of one cell: average metrics, most common regime (first seed breaks ties). */
export function summarizeCell(params: Params, row: number, col: number, metrics: Metrics[]): Cell {
  const labels = metrics.map(classify);
  let regime = labels[0];
  let top = 0;
  for (const l of labels) {
    const c = labels.filter((x) => x === l).length;
    if (c > top) { top = c; regime = l; }
  }
  return {
    row, col, params, metrics, regime, agreement: top / labels.length,
    mean: { rate: avg(metrics.map((m) => m.rate))!, synchrony: avg(metrics.map((m) => m.synchrony)), cv: avg(metrics.map((m) => m.cv)) },
  };
}
