import type { Metrics } from '../engine/metrics';
import type { Params } from '../engine/params';
import type { AssayResult } from '../engine/propagation';
import type { Run, Task } from '../engine/worker';

/** Shared by a batch of jobs; setting `cancelled` drops the ones not yet started. */
export interface Ticket { cancelled: boolean }
export class Cancelled extends Error {}

interface Job { id: number; task: Task; ticket?: Ticket; resolve: (v: never) => void; reject: (e: Error) => void }

const size = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
const idle: Worker[] = [];
const queue: Job[] = [];
const active = new Map<number, Job>();
let started = 0;
let nextId = 1;

function spawn(): Worker {
  const w = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<{ id: number; value?: never; error?: string }>) => {
    const job = active.get(e.data.id);
    active.delete(e.data.id);
    idle.push(w);
    if (job) {
      if (e.data.error) job.reject(new Error(e.data.error));
      else job.resolve(e.data.value as never);
    }
    pump();
  };
  return w;
}

function pump() {
  while (queue.length) {
    if (queue[0].ticket?.cancelled) { queue.shift()!.reject(new Cancelled()); continue; }
    const w = idle.pop() ?? (started < size ? (started++, spawn()) : null);
    if (!w) return;
    const job = queue.shift()!;
    active.set(job.id, job);
    w.postMessage({ id: job.id, task: job.task });
  }
}

function submit<T>(task: Task, ticket?: Ticket, first = false): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const job: Job = { id: nextId++, task, ticket, resolve: resolve as (v: never) => void, reject };
    if (first) queue.unshift(job); else queue.push(job);
    pump();
  });
}

export const runSimulation = (params: Params) => submit<Run>({ kind: 'run', params }, undefined, true);

const assays = new Map<string, AssayResult>();
export async function runPropagation(params: Params): Promise<AssayResult> {
  const key = JSON.stringify(params);
  const hit = assays.get(key);
  if (hit) return hit;
  const r = await submit<AssayResult>({ kind: 'propagation', params }, undefined, true);
  assays.set(key, r);
  return r;
}

/** Metrics of every configuration computed this session, so sweeps and searches never repeat a run. */
const memo = new Map<string, Metrics>();
export async function runMetrics(params: Params, ticket?: Ticket): Promise<Metrics> {
  const key = JSON.stringify(params);
  const hit = memo.get(key);
  if (hit) return hit;
  const m = await submit<Metrics>({ kind: 'metrics', params }, ticket);
  memo.set(key, m);
  return m;
}
export const workerCount = size;
