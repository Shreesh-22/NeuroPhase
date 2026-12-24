import { create } from 'zustand';
import type { Metrics } from '../engine/metrics';
import { DEFAULT_WEIGHTS, optimize, TARGETS, type Candidate, type Target, type Weights } from '../engine/optimize';
import { sanitize, validate, type Params } from '../engine/params';
import { PRESETS } from '../engine/presets';
import type { Regime } from '../engine/regimes';
import { cellParams, summarizeCell, type Cell, type SweepSpec } from '../engine/sweep';
import type { Run } from '../engine/worker';
import { Clock } from './clock';
import { Cancelled, runMetrics, runSimulation, type Ticket } from './pool';

export type View = 'lab' | 'phase' | 'optimizer' | 'compare' | 'method';
export interface Saved { id: string; name: string; params: Params }
export interface Held { seed: number; before: Metrics; after: Metrics }
export interface OptConfig { sourceId: string; regime: Regime; target: Target; weights: Weights; generations: number; population: number }
export interface OptResult { start: Params; before: Metrics[]; best: Candidate; evaluated: Candidate[]; history: number[]; state: 'searching' | 'checking' | 'done'; stopped?: string; held: Held[]; beforeRun?: Run; afterRun?: Run; config: OptConfig }

export const TRAIN_OFFSETS = [0, 1, 2];
export const HELD_OFFSETS = [101, 102, 103, 104, 105];

const KEY = 'neurophase.saved.v1';
function loadSaved(): Saved[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Saved[];
    return raw.filter((s) => s && typeof s.name === 'string').map((s) => ({ id: String(s.id), name: s.name, params: sanitize(s.params) }));
  } catch { return []; }
}
function storeSaved(s: Saved[]) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: keep for this visit only */ } }

export const labClock = new Clock();

interface State {
  view: View;
  params: Params;
  presetId: string | null;
  run: Run | null;
  busy: boolean;
  error: string | null;
  neuron: number;
  /** true once the user has chosen a neuron; its links are drawn only then */
  picked: boolean;
  saved: Saved[];
  sweep: { spec: SweepSpec; cells: (Cell | null)[]; running: boolean; ms: number | null } | null;
  cell: number | null;
  opt: OptResult | null;
  optError: string | null;
  compare: [string, string];
  go: (v: View) => void;
  setParam: (k: keyof Params, v: number) => void;
  load: (p: Params, presetId?: string | null) => void;
  simulate: () => Promise<void>;
  pick: (i: number) => void;
  save: (name: string, p?: Params) => string;
  remove: (id: string) => void;
  startSweep: (spec: SweepSpec) => Promise<void>;
  stopSweep: () => void;
  selectCell: (i: number | null) => void;
  startOpt: (c: OptConfig) => Promise<void>;
  stopOpt: () => void;
  setCompare: (a: string, b: string) => void;
}

let sweepTicket: Ticket | null = null;
let optTicket: Ticket | null = null;
let latest = 0;
let debounce = 0;

export const useStore = create<State>((set, get) => ({
  view: (['lab', 'phase', 'optimizer', 'compare', 'method'].find((v) => location.hash === `#${v}`) as View) ?? 'lab',
  params: { ...PRESETS[0].params },
  presetId: 'balanced',
  run: null, busy: false, error: null, neuron: 0, picked: false,
  saved: loadSaved(),
  sweep: null, cell: null, opt: null, optError: null,
  compare: ['balanced', 'disconnected'],

  go: (view) => { set({ view }); if (location.hash !== `#${view}`) location.hash = view; },
  setParam: (k, v) => {
    const params = { ...get().params, [k]: v };
    set({ params, presetId: null });
    clearTimeout(debounce);
    debounce = window.setTimeout(() => void get().simulate(), 220);
  },
  load: (p, presetId = null) => { clearTimeout(debounce); set({ params: { ...p }, presetId }); void get().simulate(); },
  simulate: async () => {
    const params = get().params;
    const problems = validate(params);
    if (problems.length) { set({ error: problems.join(' ') }); return; }
    const mine = ++latest;
    set({ busy: true, error: null });
    try {
      const run = await runSimulation(params);
      if (mine !== latest) return;
      labClock.setEnd(params.duration);
      set((s) => ({ run, busy: false, neuron: Math.min(s.neuron, params.N - 1) }));
    } catch (e) {
      if (mine === latest) set({ busy: false, error: `The simulation stopped: ${(e as Error).message}` });
    }
  },
  pick: (neuron) => set({ neuron, picked: true }),
  save: (name, p) => {
    const id = `s${Date.now().toString(36)}${Math.floor(performance.now()) % 997}`;
    const saved = [...get().saved, { id, name, params: { ...(p ?? get().params) } }];
    storeSaved(saved);
    set({ saved });
    return id;
  },
  remove: (id) => { const saved = get().saved.filter((s) => s.id !== id); storeSaved(saved); set({ saved }); },

  startSweep: async (spec) => {
    if (sweepTicket) sweepTicket.cancelled = true;
    const ticket: Ticket = (sweepTicket = { cancelled: false });
    const total = spec.n * spec.n;
    const cells: (Cell | null)[] = new Array(total).fill(null);
    const t0 = performance.now();
    set({ sweep: { spec, cells, running: true, ms: null }, cell: null });
    // Visit cells in a scattered order so the whole map takes shape early.
    const order = Array.from({ length: total }, (_, i) => i).sort((a, b) => ((a * 7919) % 1009) - ((b * 7919) % 1009));
    await Promise.all(order.map(async (i) => {
      const row = Math.floor(i / spec.n), col = i % spec.n;
      const p = cellParams(spec, row, col);
      try {
        const ms = await Promise.all(Array.from({ length: spec.seeds }, (_, k) => runMetrics({ ...p, seed: p.seed + k }, ticket)));
        if (ticket.cancelled) return;
        const now = get().sweep;
        if (!now) return;
        const next = now.cells.slice();
        next[i] = summarizeCell(p, row, col, ms);
        set({ sweep: { ...now, cells: next } });
      } catch (e) { if (!(e instanceof Cancelled)) throw e; }
    }));
    const now = get().sweep;
    if (sweepTicket === ticket && now) set({ sweep: { ...now, running: false, ms: performance.now() - t0 } });
  },
  stopSweep: () => { if (sweepTicket) sweepTicket.cancelled = true; const s = get().sweep; if (s) set({ sweep: { ...s, running: false } }); },
  selectCell: (cell) => set({ cell }),

  startOpt: async (config) => {
    if (optTicket) optTicket.cancelled = true;
    const ticket: Ticket = (optTicket = { cancelled: false });
    const start = resolve(config.sourceId, get());
    set({ optError: null, opt: null });
    const alive = () => optTicket === ticket;
    try {
      const evaluate = (ps: Params[]) => Promise.all(ps.map((p) => runMetrics(p, ticket)));
      const trainSeeds = TRAIN_OFFSETS.map((d) => start.seed + d);
      const before = await evaluate(trainSeeds.map((seed) => ({ ...start, seed })));
      const history: number[] = [];
      let evaluated: Candidate[] = [];
      const r = await optimize(
        { start, target: config.target, weights: config.weights, population: config.population, generations: config.generations, trainSeeds, searchSeed: start.seed },
        evaluate,
        (cs, best) => {
          if (!alive()) return false;
          evaluated = [...evaluated, ...cs];
          history.push(best.loss.total);
          set({ opt: { start, before, best, evaluated, history: [...history], state: 'searching', held: [], config } });
          return !ticket.cancelled;
        },
      );
      if (!alive()) return;
      const base: OptResult = { start, before, best: r.best, evaluated: r.evaluated, history, state: 'checking', stopped: r.stopped, held: [], config };
      set({ opt: base });
      // Verification: fresh runs, plus seeds the search never saw.
      const [beforeRun, afterRun, ...held] = await Promise.all([
        runSimulation(start), runSimulation({ ...r.best.params }),
        ...HELD_OFFSETS.map(async (d) => {
          const seed = start.seed + d;
          const [b, a] = await Promise.all([runMetrics({ ...start, seed }), runMetrics({ ...r.best.params, seed })]);
          return { seed, before: b, after: a };
        }),
      ] as const);
      if (alive()) set({ opt: { ...base, beforeRun, afterRun, held: held as Held[], state: 'done' } });
    } catch (e) {
      if (!alive()) return;
      if (e instanceof Cancelled) { const o = get().opt; if (o) set({ opt: { ...o, state: 'done', stopped: 'cancelled' } }); }
      else set({ optError: (e as Error).message });
    }
  },
  stopOpt: () => { if (optTicket) optTicket.cancelled = true; },
  setCompare: (a, b) => set({ compare: [a, b] }),
}));

/** Looks up a configuration by id: a preset, a saved experiment, the lab, or the optimizer's two ends. */
export function resolve(id: string, s: Pick<State, 'params' | 'saved' | 'opt'>): Params {
  if (id === 'lab') return s.params;
  if (id === 'opt:start' && s.opt) return s.opt.start;
  if (id === 'opt:best' && s.opt) return s.opt.best.params;
  return PRESETS.find((p) => p.id === id)?.params ?? s.saved.find((x) => x.id === id)?.params ?? PRESETS[0].params;
}

export function options(s: Pick<State, 'saved' | 'opt'>): { id: string; name: string }[] {
  return [
    ...PRESETS.map((p) => ({ id: p.id, name: p.name })),
    { id: 'lab', name: 'Current lab settings' },
    ...(s.opt ? [{ id: 'opt:start', name: 'Optimizer: before' }, { id: 'opt:best', name: 'Optimizer: after' }] : []),
    ...s.saved.map((x) => ({ id: x.id, name: x.name })),
  ];
}
export { DEFAULT_WEIGHTS, TARGETS };
