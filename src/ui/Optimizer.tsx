import { useMemo, useState } from 'react';
import { DEFAULT_WEIGHTS, objective, SPACE, TARGETS, type Candidate } from '../engine/optimize';
import type { Metrics } from '../engine/metrics';
import { classify, REGIMES, type Regime } from '../engine/regimes';
import { Plot, Recorder } from './charts';
import { Clock } from './clock';
import { METRICS, metricText, num, REGIME_COLOR } from './format';
import { options, useStore, type OptConfig } from './store';

const BUDGET = { quick: { population: 8, generations: 5 }, standard: { population: 10, generations: 8 }, thorough: { population: 14, generations: 15 } } as const;
const clocks = [new Clock(), new Clock()];

function lossColor(c: Candidate, worst: number) {
  const f = Math.min(1, c.loss.total / worst);
  const a = [196, 177, 255], b = [44, 60, 86];
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * Math.sqrt(f))).join(',')})`;
}

function average(ms: Metrics[]): Metrics {
  const out = { ...ms[0] };
  for (const { key } of METRICS) {
    const v = ms.map((m) => m[key]).filter((x): x is number => x !== null);
    (out as Record<string, number | null>)[key] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }
  return out;
}

export function Optimizer() {
  const s = useStore();
  const { opt, optError, startOpt, stopOpt } = s;
  const [cfg, setCfg] = useState<OptConfig>(() => opt?.config ?? { sourceId: 'hyperexcitable', regime: 'asynchronous', target: TARGETS.asynchronous, weights: { ...DEFAULT_WEIGHTS }, ...BUDGET.standard });
  const budget = (Object.keys(BUDGET) as (keyof typeof BUDGET)[]).find((k) => BUDGET[k].generations === cfg.generations) ?? 'standard';
  const working = !!opt && opt.state !== 'done';
  const bad = cfg.target.rate[0] >= cfg.target.rate[1] || cfg.target.synchrony[0] >= cfg.target.synchrony[1] || [...cfg.target.rate, ...cfg.target.synchrony, ...Object.values(cfg.weights)].some((v) => !Number.isFinite(v)) || cfg.target.rate[0] < 0 || Object.values(cfg.weights).some((v) => v < 0);
  const range = (k: 'rate' | 'synchrony', i: 0 | 1, label: string) => (
    <input type="number" step={k === 'rate' ? 0.5 : 0.05} aria-label={label} value={cfg.target[k][i]} onChange={(e) => { const r = [...cfg.target[k]] as [number, number]; r[i] = e.target.valueAsNumber; setCfg({ ...cfg, target: { ...cfg.target, [k]: r } }); }} />
  );

  const view = useMemo(() => {
    if (!opt) return null;
    const { start, before, best, evaluated, config } = opt;
    const worst = Math.max(...evaluated.map((c) => c.loss.total), 0.01);
    let low = Infinity;
    const line = evaluated.map((c, i): [number, number] => { low = Math.min(low, c.loss.total); return [i + 1, low]; });
    return { worst, line, l0: objective(start, start, before, config.target, config.weights), l1: best.loss, m0: average(before), m1: average(best.metrics) };
  }, [opt]);
  const inTarget = opt?.held.filter((h) => classify(h.after) === opt.config.regime).length ?? 0;

  return (
    <main className="page">
      <div className="intro"><h1>Find settings that restore a chosen regime</h1>
        <p>Differential evolution proposes synaptic strengths and stimulation, simulates each one, and keeps what lands closest to the target with the least change. These are changes to a mathematical model, not treatments.</p></div>
      <div className="opt">
        <section className="form">
          <label>Start from<select value={cfg.sourceId} disabled={working} onChange={(e) => setCfg({ ...cfg, sourceId: e.target.value })}>{options(s).filter((o) => !o.id.startsWith('opt:')).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <label>Target regime<select value={cfg.regime} disabled={working} onChange={(e) => { const r = e.target.value as Regime; setCfg({ ...cfg, regime: r, target: TARGETS[r] }); }}>{(Object.keys(REGIMES) as Regime[]).map((r) => <option key={r} value={r}>{REGIMES[r].name}</option>)}</select></label>
          <fieldset disabled={working}><legend>Target firing rate, Hz</legend>{range('rate', 0, 'Lowest target rate')} to {range('rate', 1, 'Highest target rate')}</fieldset>
          <fieldset disabled={working}><legend>Target synchrony</legend>{range('synchrony', 0, 'Lowest target synchrony')} to {range('synchrony', 1, 'Highest target synchrony')}</fieldset>
          <fieldset disabled={working}><legend>Weights</legend>
            {([['rate', 'Rate'], ['synchrony', 'Synchrony'], ['change', 'Change']] as const).map(([k, name]) => <label key={k} className="inline">{name}<input type="number" min={0} step={0.1} value={cfg.weights[k]} onChange={(e) => setCfg({ ...cfg, weights: { ...cfg.weights, [k]: e.target.valueAsNumber } })} /></label>)}
          </fieldset>
          <label>Search effort<select value={budget} disabled={working} onChange={(e) => setCfg({ ...cfg, ...BUDGET[e.target.value as keyof typeof BUDGET] })}>{(Object.keys(BUDGET) as (keyof typeof BUDGET)[]).map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}: up to {BUDGET[k].population * (BUDGET[k].generations + 1)} candidates</option>)}</select></label>
          {working ? <button onClick={stopOpt} disabled={opt?.state === 'checking'}>Stop search</button> : <button className="primary" disabled={bad} onClick={() => void startOpt(cfg)}>{opt ? 'Search again' : 'Start search'}</button>}
          {bad && <p className="note bad">Each range needs a lower value first, and weights cannot be negative.</p>}
          {optError && <p className="note bad" role="alert">The search stopped: {optError}</p>}
          <details><summary>How the score works</summary>
            <p className="formula">Loss = w<sub>1</sub>&middot;rate error + w<sub>2</sub>&middot;synchrony error + w<sub>3</sub>&middot;change</p>
            <p className="note">Rate error is 0 inside the target range and grows by 1 per factor of ten outside it, up to 1. Synchrony error is the distance from the range divided by 0.5, up to 1. Change is the average move of the three parameters, each relative to its search range ({SPACE.map((d) => `${{ JE: 'excitatory', JI: 'inhibitory', Iext: 'stimulation' }[d.key]} ${d.lo} to ${d.hi} pA`).join(', ')}). Every candidate is scored on three seeds, which vary wiring and noise together.</p>
          </details>
        </section>
        <section className="results">
          {!opt || !view ? <p className="empty">Choose a starting network and a target, then start the search. With the settings shown, it begins from synchronized bursts and looks for irregular firing.</p> : <>
            <p className="verdict" role="status">{opt.state === 'searching' ? `Searching: ${opt.evaluated.length} candidates tried, best loss ${num(opt.best.loss.total, 3)}.`
              : opt.state === 'checking' ? 'Checking the best candidate on five unseen seeds.'
              : opt.held.length ? `Loss fell from ${num(view.l0.total, 3)} to ${num(view.l1.total, 3)}. The new settings reached the ${REGIMES[opt.config.regime].name.toLowerCase()} regime on ${inTarget} of ${opt.held.length} unseen seeds.`
              : `Search stopped after ${opt.evaluated.length} candidates. No verification was run.`}</p>
            <div className="pair">
              <div><h2>Loss by candidate</h2>
                <Plot height={230} xLabel="Candidate" yLabel="Loss" xDomain={[1, Math.max(cfg.population * (cfg.generations + 1), opt.evaluated.length)]} yDomain={[0, view.worst]} series={[
                  { name: 'Candidates', color: '#7f93ad', kind: 'dots', points: opt.evaluated.map((c, i) => [i + 1, c.loss.total]), fill: opt.evaluated.map((c) => lossColor(c, view.worst)) },
                  { name: 'Best so far', color: '#c4b1ff', points: view.line },
                ]} describe={(q, i) => q.kind === 'dots' ? `Candidate ${i + 1}: loss ${num(q.points[i][1], 3)}, ${num(opt.evaluated[i].params.JE, 0)} / ${num(opt.evaluated[i].params.JI, 0)} / ${num(opt.evaluated[i].params.Iext, 0)} pA` : `Best after ${i + 1}: ${num(q.points[i][1], 3)}`} /></div>
              <div><h2>Where it searched</h2>
                <Plot height={230} xLabel="Excitatory strength, pA" yLabel="Inhibitory strength, pA" xDomain={[0, 140]} yDomain={[0, 400]} series={[
                  { name: 'Candidates, brighter is better', color: '#c4b1ff', kind: 'dots', points: opt.evaluated.map((c) => [c.params.JE, c.params.JI]), fill: opt.evaluated.map((c) => lossColor(c, view.worst)) },
                ]} describe={(_, i) => `Candidate ${i + 1}: loss ${num(opt.evaluated[i].loss.total, 3)}, ${num(opt.evaluated[i].metrics[0].rate, 1)} Hz`}>
                  {(x, y) => <g pointerEvents="none"><line x1={x(opt.start.JE)} y1={y(opt.start.JI)} x2={x(opt.best.params.JE)} y2={y(opt.best.params.JI)} stroke="#e6edf6" strokeDasharray="5 4" /><circle cx={x(opt.start.JE)} cy={y(opt.start.JI)} r={7} fill="none" stroke="#fff" strokeWidth={2.5} /><text x={x(opt.start.JE) + 11} y={y(opt.start.JI) + 4} style={{ fill: '#fff' }}>Start</text><circle cx={x(opt.best.params.JE)} cy={y(opt.best.params.JI)} r={7} fill="none" stroke="#c4b1ff" strokeWidth={2.5} /><text x={x(opt.best.params.JE) + 11} y={y(opt.best.params.JI) - 6} style={{ fill: '#fff' }}>Best</text></g>}
                </Plot></div>
            </div>
            <div className="pair">
              <div className="scroll"><h2>Before and after, mean of three training seeds</h2><table className="data">
                <thead><tr><th scope="col">Quantity</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
                <tbody>
                  {SPACE.map((d) => <tr key={d.key}><th scope="row">{{ JE: 'Excitatory strength', JI: 'Inhibitory strength', Iext: 'External stimulation' }[d.key]}, pA</th><td>{num(opt.start[d.key], 0)}</td><td>{num(opt.best.params[d.key], 0)}</td></tr>)}
                  {METRICS.filter((m) => !['rateE', 'rateI'].includes(m.key)).map((m) => <tr key={m.key}><th scope="row" title={m.help}>{m.name}{m.unit && `, ${m.unit}`}</th><td>{metricText(view.m0, m)}</td><td>{metricText(view.m1, m)}</td></tr>)}
                  <tr><th scope="row">Rate error</th><td>{num(view.l0.rate, 3)}</td><td>{num(view.l1.rate, 3)}</td></tr>
                  <tr><th scope="row">Synchrony error</th><td>{num(view.l0.synchrony, 3)}</td><td>{num(view.l1.synchrony, 3)}</td></tr>
                  <tr><th scope="row">Change</th><td>{num(view.l0.change, 3)}</td><td>{num(view.l1.change, 3)}</td></tr>
                  <tr className="on"><th scope="row">Loss</th><td>{num(view.l0.total, 3)}</td><td>{num(view.l1.total, 3)}</td></tr>
                </tbody></table></div>
              <div className="scroll"><h2>Seeds the search never saw</h2>{opt.held.length ? <table className="data">
                <thead><tr><th scope="col">Seed</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Regime after</th></tr></thead>
                <tbody>{opt.held.map((h) => { const r = classify(h.after); return <tr key={h.seed}><th scope="row">{h.seed}</th><td>{num(h.before.rate, 1)} Hz, {num(h.before.synchrony, 2)}</td><td>{num(h.after.rate, 1)} Hz, {num(h.after.synchrony, 2)}</td><td><i className="dot" style={{ background: REGIME_COLOR[r] }} />{REGIMES[r].name}</td></tr>; })}</tbody>
              </table> : <p className="empty">Runs once the search ends.</p>}
                <p className="note">Firing rate, then synchrony. {opt.stopped === 'converged' ? 'The search ended early because all candidates scored within 0.005 of each other.' : opt.stopped === 'budget' ? 'The search used its full budget.' : ''}</p>
                <div className="row"><button disabled={opt.state !== 'done'} onClick={() => { s.setCompare('opt:start', 'opt:best'); s.go('compare'); }}>Compare side by side</button><button disabled={opt.state !== 'done'} onClick={() => { s.load(opt.best.params); s.go('lab'); }}>Open in Neural Lab</button><button disabled={opt.state !== 'done'} onClick={() => s.go('phase')}>See on phase map</button></div>
              </div>
            </div>
            {opt.beforeRun && opt.afterRun && <div className="pair">
              <div><h2>Before</h2><div className="mini"><Recorder run={opt.beforeRun} clock={clocks[0]} lanes={['raster', 'rate']} /></div></div>
              <div><h2>After</h2><div className="mini"><Recorder run={opt.afterRun} clock={clocks[1]} lanes={['raster', 'rate']} /></div></div>
            </div>}
          </>}
        </section>
      </div>
    </main>
  );
}
