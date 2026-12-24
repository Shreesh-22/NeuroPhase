/** Every quantity the model needs, in the units shown. */
export interface Params {
  /** neurons */ N: number;
  /** fraction of neurons that are excitatory */ fracE: number;
  /** connection density: in-degree / population size */ density: number;
  /** pA, jump in excitatory synaptic current per spike */ JE: number;
  /** pA, jump in inhibitory synaptic current per spike (magnitude) */ JI: number;
  /** pA, constant external current to every neuron */ Iext: number;
  /** mV, SD of the noise-driven free membrane potential */ sigma: number;
  /** ms, mean synaptic transmission delay */ delay: number;
  /** mV */ Vrest: number;
  /** mV */ Vth: number;
  /** mV */ Vreset: number;
  /** ms */ tauM: number;
  /** MOhm */ Rm: number;
  /** ms */ tauE: number;
  /** ms */ tauI: number;
  /** ms */ tref: number;
  /** pA, jump in adaptation current per spike, excitatory neurons only; 0 = plain LIF */ b: number;
  /** ms, decay of the adaptation current */ tauW: number;
  /** fraction of synapses crossing between the two lobes that is removed */ cut: number;
  /** ms */ dt: number;
  /** ms, simulated time including the transient */ duration: number;
  /** ms, discarded before any metric is computed */ transient: number;
  /** integer */ seed: number;
}

export const DEFAULTS: Params = {
  N: 300, fracE: 0.8, density: 0.1, JE: 90, JI: 180, Iext: 140, sigma: 4, delay: 2,
  Vrest: -70, Vth: -50, Vreset: -60, tauM: 20, Rm: 100, tauE: 5, tauI: 10, tref: 3, b: 30, tauW: 150,
  cut: 0, dt: 0.1, duration: 2300, transient: 300, seed: 7,
};

export interface Bound {
  key: keyof Params; label: string; unit: string; min: number; max: number; step: number; help: string;
}

/** Allowed range of every adjustable parameter. validate() enforces these. */
export const BOUNDS: Bound[] = [
  { key: 'JE', label: 'Excitatory strength', unit: 'pA', min: 0, max: 140, step: 1, help: 'Jump in a target neuron\u2019s excitatory current when an excitatory neuron spikes. It then decays with a 5 ms time constant.' },
  { key: 'JI', label: 'Inhibitory strength', unit: 'pA', min: 0, max: 400, step: 5, help: 'Jump in a target neuron\u2019s inhibitory current when an inhibitory neuron spikes. It then decays with a 10 ms time constant.' },
  { key: 'Iext', label: 'External stimulation', unit: 'pA', min: 0, max: 300, step: 5, help: 'Constant current into every neuron. With the default threshold, 200 pA alone is just enough to make a neuron fire.' },
  { key: 'sigma', label: 'Input noise', unit: 'mV', min: 0, max: 8, step: 0.5, help: 'Random input, given as the standard deviation it causes in a membrane with no threshold.' },
  { key: 'density', label: 'Connection density', unit: '', min: 0.02, max: 0.3, step: 0.01, help: 'Share of the population that connects to each neuron. More inputs per neuron also means stronger total coupling.' },
  { key: 'N', label: 'Neurons', unit: '', min: 100, max: 1000, step: 50, help: 'Population size. At fixed density, a larger network gives every neuron more inputs, so its activity regime can change.' },
  { key: 'delay', label: 'Transmission delay', unit: 'ms', min: 0.5, max: 10, step: 0.5, help: 'Average time a spike takes to reach its target. Longer connections take longer.' },
  { key: 'cut', label: 'Severed cross-links', unit: '%', min: 0, max: 1, step: 0.05, help: 'Share of the connections between the two lobes that is removed.' },
  { key: 'Vth', label: 'Firing threshold', unit: 'mV', min: -58, max: -40, step: 0.5, help: 'Membrane potential at which a neuron spikes and resets.' },
  { key: 'tref', label: 'Refractory period', unit: 'ms', min: 0.5, max: 10, step: 0.5, help: 'Time after a spike during which a neuron stays at its reset potential and cannot fire.' },
  { key: 'b', label: 'Spike adaptation', unit: 'pA', min: 0, max: 80, step: 5, help: 'Self-braking current added after each excitatory spike. At 0 the model is a plain leaky integrate-and-fire network.' },
  { key: 'seed', label: 'Seed', unit: '', min: 1, max: 99999, step: 1, help: 'Fixes the wiring, starting state and noise. The same seed and settings always give the same spikes.' },
  { key: 'duration', label: 'Simulated time', unit: 'ms', min: 800, max: 5300, step: 500, help: 'Includes the first 300 ms, which is shown but left out of every measurement.' },
  { key: 'dt', label: 'Time step', unit: 'ms', min: 0.05, max: 0.5, step: 0.05, help: 'Integration step. Smaller is more accurate and slower.' },
];

const FIXED: [keyof Params, number, number][] = [
  ['fracE', 0.5, 0.95], ['Vrest', -80, -60], ['Vreset', -80, -58.5], ['tauM', 5, 50], ['Rm', 20, 400],
  ['tauE', 1, 30], ['tauI', 1, 50], ['tauW', 20, 1000], ['transient', 0, 2000],
];

/** Reasons a configuration cannot be run; empty when it is valid. */
export function validate(p: Params): string[] {
  const out: string[] = [];
  const check = (key: keyof Params, label: string, min: number, max: number) => {
    const v = p[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) out.push(`${label} is not a number.`);
    else if (v < min - 1e-9 || v > max + 1e-9) out.push(`${label} must be between ${min} and ${max}.`);
  };
  for (const b of BOUNDS) check(b.key, b.label, b.min, b.max);
  for (const [k, lo, hi] of FIXED) check(k, k, lo, hi);
  if (!Number.isInteger(p.N)) out.push('Neurons must be a whole number.');
  if (!Number.isInteger(p.seed)) out.push('Seed must be a whole number.');
  if (p.Vreset >= p.Vth) out.push('Firing threshold must be above the reset potential.');
  if (p.transient >= p.duration - 200) out.push('Simulated time must leave at least 200 ms after the transient.');
  return out;
}

/** Fills missing keys from the defaults and pulls every value into range. */
export function sanitize(input: Partial<Params>): Params {
  const p = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof Params)[]) {
    const v = input[k];
    if (typeof v === 'number' && Number.isFinite(v)) p[k] = v;
  }
  for (const b of BOUNDS) p[b.key] = Math.min(b.max, Math.max(b.min, p[b.key]));
  for (const [k, lo, hi] of FIXED) p[k] = Math.min(hi, Math.max(lo, p[k]));
  p.N = Math.round(p.N);
  p.seed = Math.round(p.seed);
  if (p.transient >= p.duration - 200) p.transient = DEFAULTS.transient;
  return p;
}
