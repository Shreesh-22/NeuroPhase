import { useEffect, useMemo, useState } from 'react';
import { REGIMES, type Regime } from '../engine/regimes';
import { axisValues, type Cell, type SweepSpec } from '../engine/sweep';
import type { Run } from '../engine/worker';
import { Recorder, useSize } from './charts';
import { Clock } from './clock';
import { num, REGIME_COLOR, REGIME_LETTER } from './format';
import { runSimulation, workerCount } from './pool';
import { options, resolve, useStore } from './store';

type Layer = 'regime' | 'rate' | 'synchrony' | 'cv';
const LAYERS: [Layer, string][] = [['regime', 'Regime'], ['rate', 'Firing rate'], ['synchrony', 'Synchrony'], ['cv', 'Interval variation']];
const RANGE: Record<Exclude<Layer, 'regime'>, [number, number, string]> = { rate: [1, 300, 'Hz, log scale'], synchrony: [0, 1, ''], cv: [0, 4, ''] };

/** Single-hue ramp, dark to light. */
function ramp(f: number) {
  const a = [18, 32, 52], b = [38, 132, 160], c = [214, 245, 250];
  const t = Math.max(0, Math.min(1, f)) * 2;
  const mix = (p: number[], q: number[], u: number) => p.map((v, i) => Math.round(v + (q[i] - v) * u));
  return `rgb(${(t < 1 ? mix(a, b, t) : mix(b, c, t - 1)).join(',')})`;
}
function fraction(c: Cell, layer: Exclude<Layer, 'regime'>): number | null {
  const v = c.mean[layer];
  if (v === null) return null;
  const [lo, hi] = RANGE[layer];
  return layer === 'rate' ? Math.log(Math.max(v, lo) / lo) / Math.log(hi / lo) : (v - lo) / (hi - lo);
}

function Heatmap({ layer, path }: { layer: Layer; path: boolean }) {
  const { sweep, cell, selectCell, opt } = useStore();
  const [box, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (!sweep) return <div ref={box} />;
  const { spec, cells } = sweep;
  const n = spec.n, L = 58, B = 48, size = Math.max(0, Math.min(w - L - 8, 640)), s = size / n;
  const X = axisValues(spec.je, n), Y = axisValues(spec.ji, n);
  const cx = (col: number) => L + col * s, cy = (row: number) => (n - 1 - row) * s;
  const lx = (v: number) => L + s / 2 + ((v - spec.je[0]) / (spec.je[1] - spec.je[0])) * (size - s);
  const ly = (v: number) => size - s / 2 - ((v - spec.ji[0]) / (spec.ji[1] - spec.ji[0])) * (size - s);
  const edges: string[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const a = cells[r * n + c]; if (!a) continue;
    const right = c + 1 < n ? cells[r * n + c + 1] : null, up = r + 1 < n ? cells[(r + 1) * n + c] : null;
    if (right && right.regime !== a.regime) edges.push(`M${cx(c + 1)},${cy(r)}v${s}`);
    if (up && up.regime !== a.regime) edges.push(`M${cx(c)},${cy(r)}h${s}`);
  }
  const step = n > 12 ? 2 : 1;
  const h = hover !== null ? cells[hover] : null;
  const move = (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: n, ArrowDown: -n }[e.key];
    if (!d) return;
    e.preventDefault();
    const from = cell ?? 0, to = from + d;
    if (to < 0 || to >= n * n || (Math.abs(d) === 1 && Math.floor(to / n) !== Math.floor(from / n))) return;
    if (cells[to]) selectCell(to);
  };
  return (
    <div ref={box} className="heat">
      {size > 0 && <svg width={L + size + 8} height={size + B} role="application" aria-label="Phase diagram. Use the arrow keys to move between cells." tabIndex={0} onKeyDown={move} onPointerLeave={() => setHover(null)}>
        {cells.map((c, i) => {
          const row = Math.floor(i / n), col = i % n;
          const f = c && layer !== 'regime' ? fraction(c, layer) : null;
          const fill = !c ? '#101a2b' : layer === 'regime' ? REGIME_COLOR[c.regime] : f === null ? '#101a2b' : ramp(f);
          return (
            <g key={i} onPointerEnter={() => setHover(i)} onClick={() => c && selectCell(i)} style={{ cursor: c ? 'pointer' : 'default' }}>
              <rect x={cx(col) + 1} y={cy(row) + 1} width={Math.max(0, s - 2)} height={Math.max(0, s - 2)} rx={2} fill={fill} opacity={c && layer === 'regime' && c.agreement < 1 ? 0.55 : 1} />
              {c && s > 30 && <text x={cx(col) + s / 2} y={cy(row) + s / 2} textAnchor="middle" dominantBaseline="central" style={{ fill: f !== null && f > 0.62 ? '#0a111d' : '#fff', fontSize: 13 }}>{layer === 'regime' ? REGIME_LETTER[c.regime] : num(c.mean[layer], layer === 'rate' ? (c.mean.rate < 10 ? 1 : 0) : layer === 'cv' ? 1 : 2)}</text>}
            </g>
          );
        })}
        <path d={edges.join('')} stroke="#fff" strokeWidth={2.5} strokeLinecap="round" fill="none" pointerEvents="none" />
        {cell !== null && <rect x={cx(cell % n) - 1} y={cy(Math.floor(cell / n)) - 1} width={s + 2} height={s + 2} rx={3} fill="none" stroke="#c4b1ff" strokeWidth={4} pointerEvents="none" />}
        {path && opt && (() => {
          const a = opt.start, b = opt.best.params;
          return <g pointerEvents="none" stroke="#0a111d" strokeWidth={2}><line x1={lx(a.JE)} y1={ly(a.JI)} x2={lx(b.JE)} y2={ly(b.JI)} stroke="#fff" strokeWidth={2.5} strokeDasharray="6 5" /><circle cx={lx(a.JE)} cy={ly(a.JI)} r={8} fill="#fff" /><circle cx={lx(b.JE)} cy={ly(b.JI)} r={8} fill="#c4b1ff" /></g>;
        })()}
        {X.map((v, i) => i % step === 0 && <text key={`x${i}`} x={cx(i) + s / 2} y={size + 16} textAnchor="middle">{num(v, 0)}</text>)}
        {Y.map((v, i) => i % step === 0 && <text key={`y${i}`} x={L - 8} y={cy(i) + s / 2} textAnchor="end" dominantBaseline="central">{num(v, 0)}</text>)}
        <text x={L + size / 2} y={size + 38} textAnchor="middle" className="axis">Excitatory strength, pA</text>
        <text transform={`translate(13 ${size / 2}) rotate(-90)`} textAnchor="middle" className="axis">Inhibitory strength, pA</text>
      </svg>}
      {h && <div className="tip" style={{ left: Math.min(cx(h.col) + s + 8, w - 190), top: cy(h.row) }}>
        <b>{REGIMES[h.regime].name}</b><span>Excitatory {num(h.params.JE, 0)}, inhibitory {num(h.params.JI, 0)} pA</span><span>{num(h.mean.rate, 1)} Hz, synchrony {num(h.mean.synchrony, 2)}</span>
        {spec.seeds > 1 && <span>{Math.round(h.agreement * spec.seeds)} of {spec.seeds} seeds agree</span>}
      </div>}
    </div>
  );
}

/** Where the regime changes along the selected column and row. */
function transitions(cells: (Cell | null)[], n: number, sel: Cell): string[] {
  const out: string[] = [];
  const col = Array.from({ length: n }, (_, r) => cells[r * n + sel.col]), row = Array.from({ length: n }, (_, c) => cells[sel.row * n + c]);
  const scan = (line: (Cell | null)[], key: 'JE' | 'JI', word: string, fixed: string) => {
    for (let i = 1; i < n; i++) {
      const a = line[i - 1], b = line[i];
      if (a && b && a.regime !== b.regime) out.push(`${fixed}, ${REGIMES[a.regime].name.toLowerCase()} gives way to ${REGIMES[b.regime].name.toLowerCase()} as ${word} rises from ${num(a.params[key], 0)} to ${num(b.params[key], 0)} pA.`);
    }
  };
  scan(col, 'JI', 'inhibition', `At ${num(sel.params.JE, 0)} pA excitation`);
  scan(row, 'JE', 'excitation', `At ${num(sel.params.JI, 0)} pA inhibition`);
  return out;
}

const previewClock = new Clock();

export function Phase() {
  const s = useStore();
  const { sweep, cell, startSweep, stopSweep, selectCell, load, go, opt } = s;
  const [layer, setLayer] = useState<Layer>('regime');
  const [form, setForm] = useState({ base: 'balanced', n: 10, seeds: 1, je0: 0, je1: 126, ji0: 0, ji1: 270 });
  const [path, setPath] = useState(true);
  const [run, setRun] = useState<Run | null>(null);
  const [message, setMessage] = useState('');
  const sel = cell !== null ? sweep?.cells[cell] ?? null : null;

  const start = () => {
    const { je0, je1, ji0, ji1, n, seeds } = form;
    if (![je0, je1, ji0, ji1].every(Number.isFinite) || je0 < 0 || ji0 < 0 || je1 > 140 || ji1 > 400 || je1 <= je0 || ji1 <= ji0) { setMessage('Use ranges within 0 to 140 pA for excitation and 0 to 400 pA for inhibition, lower value first.'); return; }
    setMessage('');
    const spec: SweepSpec = { base: { ...resolve(form.base, useStore.getState()) }, je: [je0, je1], ji: [ji0, ji1], n, seeds };
    void startSweep(spec);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!useStore.getState().sweep) start(); }, []);
  useEffect(() => {
    setRun(null);
    if (!sel) return;
    let live = true;
    void runSimulation(sel.params).then((r) => { if (live) { previewClock.setEnd(r.params.duration); setRun(r); } });
    return () => { live = false; };
  }, [sel]);
  // Pick an informative cell once the first map finishes: the default network's nearest neighbour.
  useEffect(() => {
    if (!sweep || sweep.running || cell !== null) return;
    let best = -1, d = Infinity;
    sweep.cells.forEach((c, i) => { if (!c) return; const k = Math.hypot((c.params.JE - 90) / 140, (c.params.JI - 60) / 400); if (k < d) { d = k; best = i; } });
    if (best >= 0) selectCell(best);
  }, [sweep, cell, selectCell]);

  const done = sweep?.cells.filter(Boolean).length ?? 0;
  const counts = useMemo(() => { const c: Partial<Record<Regime, number>> = {}; sweep?.cells.forEach((q) => { if (q) c[q.regime] = (c[q.regime] ?? 0) + 1; }); return c; }, [sweep]);
  const near = sel && sweep ? ([['Selected', 0, 0], ['More inhibition', 1, 0], ['Less inhibition', -1, 0], ['More excitation', 0, 1], ['Less excitation', 0, -1]] as const)
    .map(([name, dr, dc]) => { const r = sel.row + dr, c = sel.col + dc; return { name, i: r * sweep.spec.n + c, c: r >= 0 && c >= 0 && r < sweep.spec.n && c < sweep.spec.n ? sweep.cells[r * sweep.spec.n + c] : null }; }).filter((q) => q.c) : [];
  const jumps = sel && sweep ? transitions(sweep.cells, sweep.spec.n, sel) : [];
  const num_ = (k: 'je0' | 'je1' | 'ji0' | 'ji1', label: string) => <input type="number" aria-label={label} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.valueAsNumber })} />;
  return (
    <main className="page">
      <div className="intro"><h1>Where does this network change state?</h1>
        <p>Each cell is a full simulation at one pair of synaptic strengths. White lines mark where the activity regime flips. The map describes this model only; it is not a map of brain states or disease.</p></div>
      <div className="phase">
        <section className="map">
          <div className="bar">
            <div className="seg" role="group" aria-label="Colour cells by">{LAYERS.map(([k, name]) => <button key={k} aria-pressed={layer === k} onClick={() => setLayer(k)}>{name}</button>)}</div>
          </div>
          <Heatmap layer={layer} path={path} />
          {layer === 'regime'
            ? <ul className="regimes">{(Object.keys(REGIMES) as Regime[]).map((r) => <li key={r}><i style={{ background: REGIME_COLOR[r] }}>{REGIME_LETTER[r]}</i><b>{REGIMES[r].name}</b><span>{REGIMES[r].rule}</span><em>{counts[r] ?? 0} cells</em></li>)}</ul>
            : <div className="rampkey"><span>{RANGE[layer][0]}</span><i style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map(ramp).join(',')})` }} /><span>{RANGE[layer][1]} {RANGE[layer][2]}</span></div>}
          {opt && <label className="check"><input type="checkbox" checked={path} onChange={(e) => setPath(e.target.checked)} />Show the optimizer&rsquo;s move, white to purple{Math.abs(opt.best.params.Iext - opt.start.Iext) > 1 ? ' (it also changed stimulation, which this map holds fixed)' : ''}</label>}
        </section>
        <section className="detail">
          <details className="setup">
            <summary>Map settings</summary>
            <div className="fields">
              <label>Network<select value={form.base} onChange={(e) => setForm({ ...form, base: e.target.value })}>{options(s).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
              <label>Grid<select value={form.n} onChange={(e) => setForm({ ...form, n: +e.target.value })}>{[6, 10, 14, 20].map((n) => <option key={n} value={n}>{n} by {n}</option>)}</select></label>
              <label>Seeds per cell<select value={form.seeds} onChange={(e) => setForm({ ...form, seeds: +e.target.value })}>{[1, 3, 5].map((n) => <option key={n}>{n}</option>)}</select></label>
              <fieldset><legend>Excitatory range, pA</legend>{num_('je0', 'Lowest excitatory strength')} to {num_('je1', 'Highest excitatory strength')}</fieldset>
              <fieldset><legend>Inhibitory range, pA</legend>{num_('ji0', 'Lowest inhibitory strength')} to {num_('ji1', 'Highest inhibitory strength')}</fieldset>
            </div>
            <p className="note">{form.n * form.n * form.seeds} simulations on {workerCount} worker{workerCount > 1 ? 's' : ''}. With several seeds, a cell shows the most common regime and fades where seeds disagree. Results are kept for this visit, so repeated cells are instant.</p>
          </details>
          <div className="row">
            {sweep?.running ? <button onClick={stopSweep}>Stop mapping</button> : <button className="primary" onClick={start}>Map this network</button>}
            <span className="note" role="status">{message || (sweep ? sweep.running ? `${done} of ${sweep.cells.length} cells` : done < sweep.cells.length ? `Stopped at ${done} of ${sweep.cells.length} cells` : `${done} cells in ${num((sweep.ms ?? 0) / 1000, 1)} s` : '')}</span>
          </div>
          {sel ? <>
            <div className="regime" style={{ borderColor: REGIME_COLOR[sel.regime] }}><b>{REGIMES[sel.regime].name}</b><span>Excitatory {num(sel.params.JE, 0)} pA, inhibitory {num(sel.params.JI, 0)} pA</span></div>
            <div className="mini">{run ? <Recorder run={run} clock={previewClock} lanes={['raster', 'rate']} /> : <p className="empty">Simulating this cell</p>}</div>
            <div className="scroll"><table className="data">
              <thead><tr><th scope="col">Neighbouring cells</th><th scope="col">Rate, Hz</th><th scope="col">Synchrony</th><th scope="col">Regime</th></tr></thead>
              <tbody>{near.map(({ name, c, i }) => <tr key={name} className={name === 'Selected' ? 'on' : ''}><th scope="row">{name === 'Selected' ? name : <button className="link" onClick={() => selectCell(i)}>{name}</button>}</th><td>{num(c!.mean.rate, 1)}</td><td>{num(c!.mean.synchrony, 2)}</td><td><i className="dot" style={{ background: REGIME_COLOR[c!.regime] }} />{REGIMES[c!.regime].name}</td></tr>)}</tbody>
            </table></div>
            <h2>Transitions through this cell</h2>
            {jumps.length ? <ul className="plain">{jumps.map((t) => <li key={t}>{t}</li>)}</ul> : <p className="note">The regime does not change along this row or column.</p>}
            <div className="row"><button onClick={() => { load(sel.params); go('lab'); }}>Open in Neural Lab</button><button onClick={() => { const a = s.save(`Map cell ${num(sel.params.JE, 0)} / ${num(sel.params.JI, 0)}`, sel.params); s.setCompare('balanced', a); go('compare'); }}>Compare with Balanced</button></div>
          </> : <p className="empty">Select a cell to see its spikes, its neighbours and the nearest transitions.</p>}
        </section>
      </div>
    </main>
  );
}
