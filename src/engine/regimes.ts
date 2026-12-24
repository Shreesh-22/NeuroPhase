import type { Metrics } from './metrics.ts';

export type Regime = 'suppressed' | 'asynchronous' | 'synchronized' | 'high';

/** Classification thresholds. They describe this model only and have no clinical meaning. */
export const RULES = { suppressedBelow: 3, synchronyFrom: 0.2, highFrom: 60 } as const;

export const REGIMES: Record<Regime, { name: string; rule: string; what: string }> = {
  suppressed: { name: 'Suppressed', rule: 'Mean rate below 3 Hz', what: 'Most neurons stay below threshold most of the time.' },
  asynchronous: { name: 'Irregular, asynchronous', rule: 'Rate 3 to 60 Hz, synchrony below 0.2', what: 'Neurons fire at scattered, mostly independent times.' },
  synchronized: { name: 'Synchronized', rule: 'Rate at least 3 Hz, synchrony 0.2 or more', what: 'The population fires together in bursts.' },
  high: { name: 'High activity', rule: 'Rate 60 Hz or more, synchrony below 0.2', what: 'Neurons fire near-continuously, limited by the refractory period.' },
};

/** Rules are applied in order: suppressed, synchronized, high activity, asynchronous. */
export function classify(m: Pick<Metrics, 'rate' | 'synchrony'>): Regime {
  if (m.rate < RULES.suppressedBelow) return 'suppressed';
  if (m.synchrony !== null && m.synchrony >= RULES.synchronyFrom) return 'synchronized';
  if (m.rate >= RULES.highFrom) return 'high';
  return 'asynchronous';
}
