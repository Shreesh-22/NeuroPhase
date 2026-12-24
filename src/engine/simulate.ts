import type { Params } from './params.ts';
import { buildNetwork, type Network } from './network.ts';
import { Rng, STREAM } from './rng.ts';

/** A brief extra current to neurons near the outer pole of the left lobe. */
export interface Pulse {
  /** ms */ at: number;
  /** ms */ width: number;
  /** pA */ amplitude: number;
  /** neurons driven */ targets: Int32Array;
}

export interface SimOptions {
  /** ms between stored membrane samples; 0 stores none */
  sampleEvery?: number;
  pulses?: Pulse[];
  /** starting potentials (mV); random between reset and threshold by default */
  V0?: Float64Array;
  network?: Network;
  /** use a different noise and starting state on the same wiring */
  noiseSeed?: number;
}

export interface SimResult {
  /** ms, ascending */ spikeT: Float32Array;
  spikeI: Int32Array;
  /** row-major samples x neurons, mV */ V: Float32Array;
  sampleEvery: number;
  samples: number;
}

/**
 * Propagator for one step of the membrane under an exponentially decaying current:
 * the exact response of tau_m dV/dt = -V + R I0 exp(-t/tau_s) after dt, per unit R I0.
 */
export function synapticPropagator(dt: number, tauM: number, tauS: number): number {
  if (Math.abs(tauM - tauS) < 1e-6) return (dt / tauM) * Math.exp(-dt / tauM);
  return (tauS / (tauM - tauS)) * (Math.exp(-dt / tauM) - Math.exp(-dt / tauS));
}

/**
 * Leaky integrate-and-fire network, tau_m dV/dt = -(V - Vrest) + Rm I_total.
 *
 * I_total = Iext + noise + I_E - I_I - w, where I_E and I_I decay with tauE and tauI and w is
 * an optional spike-triggered adaptation current (excitatory neurons; b = 0 removes it).
 *
 * Between spikes the equations are linear, so each step applies their exact solution
 * (exponential propagators) rather than an Euler estimate. Spikes and synaptic
 * arrivals are placed on the time grid. Within a step: membrane update, threshold
 * test, reset; then synaptic decay and delivery of spikes that arrive at the new time.
 */
export function simulate(p: Params, opt: SimOptions = {}): SimResult {
  const net = opt.network ?? buildNetwork(p);
  const { N, NE, ptr, post } = net;
  const { dt, Vrest, Vth, Vreset } = p;
  const R = p.Rm * 1e-3; // MOhm * pA = 1e-3 mV
  const steps = Math.round(p.duration / dt);
  const refSteps = Math.round(p.tref / dt);

  const decM = Math.exp(-dt / p.tauM);
  const decE = Math.exp(-dt / p.tauE);
  const decI = Math.exp(-dt / p.tauI);
  const propE = R * synapticPropagator(dt, p.tauM, p.tauE);
  const propI = R * synapticPropagator(dt, p.tauM, p.tauI);
  const decW = Math.exp(-dt / p.tauW);
  const propW = R * synapticPropagator(dt, p.tauM, p.tauW);
  const propX = R * (1 - decM);
  const noiseAmp = p.sigma * Math.sqrt(1 - decM * decM);
  const base = Vrest * (1 - decM) + p.Iext * propX;

  // Delays on the grid, never shorter than one step.
  const lag = new Int32Array(post.length);
  let maxLag = 1;
  for (let s = 0; s < lag.length; s++) {
    lag[s] = Math.max(1, Math.round(net.delay[s] / dt));
    if (lag[s] > maxLag) maxLag = lag[s];
  }
  const L = maxLag + 1;
  const ringE = new Float64Array(L * N);
  const ringI = new Float64Array(L * N);

  const V = new Float64Array(N);
  const Ie = new Float64Array(N);
  const Ii = new Float64Array(N);
  const W = new Float64Array(N);
  const ref = new Int32Array(N);
  const init = new Rng(opt.noiseSeed ?? p.seed, STREAM.initial);
  for (let i = 0; i < N; i++) {
    const u = init.uniform();
    V[i] = opt.V0 ? opt.V0[i] : Vreset + u * (Vth - Vreset);
  }
  const noise = new Rng(opt.noiseSeed ?? p.seed, STREAM.noise);
  const noisy = p.sigma > 0;

  const every = opt.sampleEvery ? Math.max(1, Math.round(opt.sampleEvery / dt)) : 0;
  const samples = every ? Math.floor(steps / every) + 1 : 0;
  const rec = new Float32Array(samples * N);
  if (every) rec.set(V, 0);

  let cap = 1 << 14;
  let tBuf = new Float32Array(cap);
  let iBuf = new Int32Array(cap);
  let n = 0;
  const extra = opt.pulses?.length ? new Float64Array(N) : null;

  for (let k = 1; k <= steps; k++) {
    const t = k * dt;
    if (extra) {
      extra.fill(0);
      for (const q of opt.pulses!) {
        if (t > q.at && t <= q.at + q.width) for (const i of q.targets) extra[i] += q.amplitude * propX;
      }
    }
    const slot = (k % L) * N;
    for (let i = 0; i < N; i++) {
      // Drawn for every neuron, refractory or not, so streams stay aligned across runs.
      let fired = false;
      const xi = noisy ? noise.normal() : 0;
      if (ref[i] > 0) {
        ref[i]--;
      } else {
        let v = V[i] * decM + base + Ie[i] * propE - Ii[i] * propI - W[i] * propW + noiseAmp * xi;
        if (extra) v += extra[i];
        if (v >= Vth) {
          v = Vreset;
          fired = true;
          ref[i] = refSteps;
          if (n === cap) {
            cap *= 2;
            const a = new Float32Array(cap); a.set(tBuf); tBuf = a;
            const b = new Int32Array(cap); b.set(iBuf); iBuf = b;
          }
          tBuf[n] = t;
          iBuf[n++] = i;
          const ring = i < NE ? ringE : ringI;
          const J = i < NE ? p.JE : p.JI;
          for (let s = ptr[i]; s < ptr[i + 1]; s++) ring[((k + lag[s]) % L) * N + post[s]] += J;
        }
        V[i] = v;
      }
      W[i] = W[i] * decW + (fired && i < NE ? p.b : 0);
      Ie[i] = Ie[i] * decE + ringE[slot + i];
      Ii[i] = Ii[i] * decI + ringI[slot + i];
      ringE[slot + i] = 0;
      ringI[slot + i] = 0;
    }
    if (every && k % every === 0) rec.set(V, (k / every) * N);
  }
  return { spikeT: tBuf.slice(0, n), spikeI: iBuf.slice(0, n), V: rec, sampleEvery: every * dt, samples };
}
