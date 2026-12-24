import { computeMetrics, intervals, type Metrics } from './metrics';
import { buildNetwork, structureKey, type Network } from './network';
import type { Params } from './params';
import { propagationAssay } from './propagation';
import { simulate, type SimResult } from './simulate';

export type Task = { kind: 'run' | 'metrics' | 'propagation'; params: Params };

/** A complete recorded run, everything the views need. */
export interface Run extends SimResult { params: Params; net: Network; metrics: Metrics; isi: number[] }

const cache = new Map<string, Network>();
function network(p: Params): Network {
  const key = structureKey(p);
  let net = cache.get(key);
  if (!net) {
    net = buildNetwork(p);
    cache.set(key, net);
    if (cache.size > 6) cache.delete(cache.keys().next().value!);
  }
  return net;
}

function handle(task: Task): { value: unknown; transfer: Transferable[] } {
  const p = task.params;
  if (task.kind === 'propagation') return { value: propagationAssay(p), transfer: [] };
  const net = network(p);
  if (task.kind === 'metrics') {
    const r = simulate(p, { network: net });
    return { value: computeMetrics(p, r.spikeT, r.spikeI), transfer: [] };
  }
  const r = simulate(p, { network: net, sampleEvery: p.N * p.duration > 1.2e6 ? 1 : 0.5 });
  const run: Run = { ...r, params: p, net, metrics: computeMetrics(p, r.spikeT, r.spikeI), isi: intervals(r.spikeT, r.spikeI, p.N, p.transient).isi };
  return { value: run, transfer: [r.V.buffer, r.spikeT.buffer, r.spikeI.buffer] as ArrayBuffer[] };
}

self.onmessage = (e: MessageEvent<{ id: number; task: Task }>) => {
  const { id, task } = e.data;
  try {
    const { value, transfer } = handle(task);
    self.postMessage({ id, value }, { transfer });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
