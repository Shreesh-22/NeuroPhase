import { buildNetwork, type Network } from './network.ts';
import type { Params } from './params.ts';
import { simulate } from './simulate.ts';

export const ASSAY = { trials: 24, at: 300, end: 400, width: 5, amplitude: 1500, fraction: 0.25, window: 60, bin: 5 } as const;

export interface AssayResult {
  /** extra spikes per neuron within the window, lobe that received the pulse, pulsed neurons excluded */ near: number;
  /** the same for the opposite lobe */ far: number;
  /** standard errors over trials */ nearSE: number;
  farSE: number;
  /** extra spikes per neuron in each 5 ms bin after the pulse */ nearT: number[];
  farT: number[];
}

/** The excitatory neurons closest to the outer pole of the left lobe. */
export function pulseTargets(net: Network): Int32Array {
  const left: number[] = [];
  for (let i = 0; i < net.NE; i += 2) left.push(i);
  left.sort((a, b) => net.pos[3 * a] - net.pos[3 * b]);
  return Int32Array.from(left.slice(0, Math.round(net.N * 0.5 * ASSAY.fraction)));
}

/**
 * Propagation test. Each trial runs the same network twice with identical noise, once
 * with a brief pulse to one end of the left lobe and once without. The difference
 * in spike counts is the response the pulse caused.
 */
export function propagationAssay(p: Params): AssayResult {
  const q = { ...p, duration: ASSAY.end, transient: 0 };
  const net = buildNetwork(q);
  const targets = pulseTargets(net);
  const hit = new Uint8Array(net.N);
  for (const i of targets) hit[i] = 1;
  const bins = ASSAY.window / ASSAY.bin;
  const nearT = new Array<number>(bins).fill(0);
  const farT = new Array<number>(bins).fill(0);
  const nNear = Math.ceil(net.N / 2) - targets.length;
  const nFar = Math.floor(net.N / 2);
  const near: number[] = [];
  const far: number[] = [];
  for (let k = 0; k < ASSAY.trials; k++) {
    let a = 0, b = 0;
    for (const sign of [1, -1]) {
      const r = simulate(q, {
        network: net, noiseSeed: p.seed + 1000 * (k + 1),
        pulses: sign > 0 ? [{ at: ASSAY.at, width: ASSAY.width, amplitude: ASSAY.amplitude, targets }] : [],
      });
      for (let s = 0; s < r.spikeT.length; s++) {
        const u = r.spikeT[s] - ASSAY.at;
        const i = r.spikeI[s];
        if (u <= 0 || u >= ASSAY.window || hit[i]) continue;
        const w = Math.floor(u / ASSAY.bin);
        if (i % 2 === 0) { a += sign / nNear; nearT[w] += sign / nNear / ASSAY.trials; }
        else { b += sign / nFar; farT[w] += sign / nFar / ASSAY.trials; }
      }
    }
    near.push(a); far.push(b);
  }
  const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
  const se = (x: number[]) => { const m = mean(x); return Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1) / x.length); };
  return { near: mean(near), far: mean(far), nearSE: se(near), farSE: se(far), nearT, farT };
}
