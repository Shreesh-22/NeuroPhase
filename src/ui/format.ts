import type { Metrics } from '../engine/metrics';
import { BOUNDS, type Params } from '../engine/params';
import type { Regime } from '../engine/regimes';

export const REGIME_COLOR: Record<Regime, string> = { suppressed: '#3f66d0', asynchronous: '#0fa3a3', synchronized: '#b8327e', high: '#d9552f' };
export const REGIME_LETTER: Record<Regime, string> = { suppressed: 'Su', asynchronous: 'As', synchronized: 'Sy', high: 'Hi' };
export const E_COLOR = '#0fa3c0';
export const I_COLOR = '#c97f0a';

export const num = (v: number | null | undefined, digits = 2) => (v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : (Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toFixed(digits));

export interface MetricRow { key: keyof Metrics; name: string; unit: string; digits: number; scale?: number; help: string }
export const METRICS: MetricRow[] = [
  { key: 'rate', name: 'Mean firing rate', unit: 'Hz', digits: 1, help: 'Spikes divided by (neurons x recorded seconds). Silent neurons count as zero.' },
  { key: 'rateE', name: 'Excitatory rate', unit: 'Hz', digits: 1, help: 'The same, over excitatory neurons only.' },
  { key: 'rateI', name: 'Inhibitory rate', unit: 'Hz', digits: 1, help: 'The same, over inhibitory neurons only.' },
  { key: 'synchrony', name: 'Synchrony', unit: '', digits: 3, help: 'Average correlation between the spike counts of every pair of neurons, in 5 ms bins. 0 is independent, 1 is identical. Silent neurons are left out.' },
  { key: 'burst', name: 'Burst frequency', unit: '/s', digits: 1, help: 'Events per second in which at least 15% of neurons fire within 5 ms.' },
  { key: 'active', name: 'Active neurons', unit: '%', digits: 0, scale: 100, help: 'Neurons with at least one recorded spike.' },
  { key: 'cv', name: 'Interval variation', unit: '', digits: 2, help: 'Standard deviation of a neuron\u2019s interspike intervals divided by their mean, averaged over neurons with at least 3 intervals. 0 is clockwork, 1 is random, above 1 is bursty.' },
  { key: 'lobes', name: 'Lobe coupling', unit: '', digits: 2, help: 'Correlation between the total firing of the two lobes, in 5 ms bins.' },
];
export function metricText(m: Metrics, r: MetricRow) {
  const v = m[r.key];
  return v === null ? 'n/a' : num(v * (r.scale ?? 1), r.digits);
}

/** Parameters that differ between two configurations, ready to print. */
export function differences(a: Params, b: Params): { label: string; unit: string; a: string; b: string; delta: number }[] {
  return BOUNDS.filter((d) => Math.abs(a[d.key] - b[d.key]) > 1e-9).map((d) => {
    const k = d.unit === '%' ? 100 : 1;
    const digits = d.step * k < 1 ? (d.step * k < 0.1 ? 2 : 1) : 0;
    return { label: d.label, unit: d.unit, a: (a[d.key] * k).toFixed(digits), b: (b[d.key] * k).toFixed(digits), delta: (b[d.key] - a[d.key]) * k };
  });
}

/** Inside a sandboxed frame browsers block downloads, so only copying is offered there. */
export const canDownload = (() => { try { return window.self === window.top; } catch { return false; } })();
export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
