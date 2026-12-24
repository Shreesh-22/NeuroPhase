import { useEffect, useMemo, useRef, useState } from 'react';
import { objective, TARGETS } from '../engine/optimize';
import { ASSAY, type AssayResult } from '../engine/propagation';
import { classify, REGIMES } from '../engine/regimes';
import type { Run } from '../engine/worker';
import { Plot, Recorder } from './charts';
import { Clock } from './clock';
import { differences, METRICS, metricText, num, REGIME_COLOR } from './format';
import { NetworkView } from './Network';
import { runPropagation, runSimulation } from './pool';
import type { NetworkScene } from './scene';
import { DEFAULT_WEIGHTS, options, resolve, useStore } from './store';
import { Transport } from './Transport';

const clock = new Clock();

export function Compare() {
  const s = useStore();
  const { compare: ids, setCompare, opt } = s;
  const [runs, setRuns] = useState<[Run | null, Run | null]>([null, null]);
  const [assay, setAssay] = useState<[AssayResult, AssayResult] | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const scenes = useRef<(NetworkScene | null)[]>([null, null]);
  const list = options(s);
  const valid = ids.map((id) => (list.some((o) => o.id === id) ? id : 'balanced')) as [string, string];
  const [pa, pb] = valid.map((id) => resolve(id, s));
  const ka = JSON.stringify(pa), kb = JSON.stringify(pb);
  const name = (k: 0 | 1) => list.find((o) => o.id === valid[k])!.name;

  useEffect(() => {
    let live = true;
    setAssay(null); setError('');
    void Promise.all([runSimulation(JSON.parse(ka)), runSimulation(JSON.parse(kb))]).then((r) => {
      if (!live) return;
      clock.setEnd(Math.min(r[0].params.duration, r[1].params.duration));
      setRuns(r);
    }).catch((e: Error) => live && setError(e.message));
    return () => { live = false; };
  }, [ka, kb]);
  useEffect(() => { clock.play(); return () => clock.pause(); }, []);
  // Turning one network turns the other.
  useEffect(() => {
    let mirroring = false;
    const link = (a: number, b: number) => () => { const p = scenes.current[a], q = scenes.current[b]; if (mirroring || !p || !q) return; mirroring = true; q.follow(p); q.controls.update(); mirroring = false; };
    const f = link(0, 1), g = link(1, 0);
    const t = setTimeout(() => { scenes.current[0]?.controls.addEventListener('change', f); scenes.current[1]?.controls.addEventListener('change', g); }, 0);
    return () => clearTimeout(t);
  }, []);

  const [a, b] = runs;
  const diff = useMemo(() => differences(JSON.parse(ka), JSON.parse(kb)), [ka, kb]);
  const goal = opt?.config ?? { target: TARGETS.asynchronous, weights: DEFAULT_WEIGHTS, regime: 'asynchronous' as const };
  const loss = a && b ? [objective(a.params, a.params, [a.metrics], goal.target, goal.weights), objective(b.params, a.params, [b.metrics], goal.target, goal.weights)] : null;
  const rateMax = useMemo(() => {
    if (!a || !b) return undefined;
    const top = (r: Run) => { const c = new Float64Array(Math.ceil(r.params.duration / 5)), d = c.slice(); for (let i = 0; i < r.spikeT.length; i++) (r.spikeI[i] < r.net.NE ? c : d)[Math.min(c.length - 1, Math.floor(r.spikeT[i] / 5 + 1e-6))]++; let m = 0; for (let k = 0; k < c.length; k++) m = Math.max(m, c[k] / (r.net.NE * 0.005), d[k] / ((r.params.N - r.net.NE) * 0.005)); return m; };
    return Math.max(10, top(a), top(b));
  }, [a, b]);
  const pairs: [string, string, string][] = [['Balanced and disconnected', 'balanced', 'disconnected'], ['Balanced and hyperexcitable', 'balanced', 'hyperexcitable'], ...(opt?.state === 'done' ? [['Optimizer: before and after', 'opt:start', 'opt:best'] as [string, string, string]] : [])];
  const test = async () => {
    setTesting(true); setError('');
    try { setAssay(await Promise.all([runPropagation(JSON.parse(ka)), runPropagation(JSON.parse(kb))])); } catch (e) { setError((e as Error).message); }
    setTesting(false);
  };
  const line = (r: AssayResult, k: 'nearT' | 'farT') => r[k].map((v, i): [number, number] => [(i + 0.5) * ASSAY.bin, v]);
  const top = assay ? Math.max(0.01, ...assay.flatMap((r) => [...r.nearT, ...r.farT])) : 1, low = assay ? Math.min(0, ...assay.flatMap((r) => [...r.nearT, ...r.farT])) : 0;

  return (
    <main className="page wide">
      <div className="intro"><h1>Compare two experiments</h1>
        <div className="bar"><div className="seg" role="group" aria-label="Ready-made pairs">{pairs.map(([label, x, y]) => <button key={label} aria-pressed={valid[0] === x && valid[1] === y} onClick={() => setCompare(x, y)}>{label}</button>)}</div>{!opt && <button className="link" onClick={() => s.go('optimizer')}>Run the optimizer to compare disrupted with optimized</button>}</div></div>
      {error && <p className="note bad" role="alert">The comparison stopped: {error}</p>}
      <div className="sides">
        {([0, 1] as const).map((k) => {
          const r = runs[k];
          return (
            <section key={k} className="side" aria-label={k ? 'Second experiment' : 'First experiment'}>
              <div className="row head"><select aria-label={k ? 'Second experiment' : 'First experiment'} value={valid[k]} onChange={(e) => setCompare(k ? valid[0] : e.target.value, k ? e.target.value : valid[1])}>{list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
                {r && <span className="tag"><i className="dot" style={{ background: REGIME_COLOR[classify(r.metrics)] }} />{REGIMES[classify(r.metrics)].name}</span>}</div>
              <div className="viewport small"><NetworkView run={r} clock={clock} sceneRef={(q) => { scenes.current[k] = q; }} /></div>
              <div className="mini">{r && <Recorder run={r} clock={clock} lanes={['raster', 'rate']} rateMax={rateMax} />}</div>
            </section>
          );
        })}
      </div>
      <Transport clock={clock} />
      {a && b && loss && <div className="pair spaced">
        <div className="scroll"><h2>Measured results</h2><table className="data">
          <thead><tr><th scope="col">Quantity</th><th scope="col">{name(0)}</th><th scope="col">{name(1)}</th><th scope="col">Difference</th><th scope="col">Relative</th></tr></thead>
          <tbody>{METRICS.map((m) => {
            const u = a.metrics[m.key], v = b.metrics[m.key], k = m.scale ?? 1;
            const d = u === null || v === null ? null : (v - u) * k;
            const rel = d === null || !m.unit || m.unit === '%' || Math.abs(u!) < 1e-9 ? null : (100 * (v! - u!)) / u!;
            return <tr key={m.key}><th scope="row" title={m.help}>{m.name}{m.unit && `, ${m.unit}`}</th><td>{metricText(a.metrics, m)}</td><td>{metricText(b.metrics, m)}</td><td>{d === null ? 'n/a' : `${d > 0 ? '+' : ''}${num(d, m.digits)}`}</td><td>{rel === null ? '' : `${rel > 0 ? '+' : ''}${num(rel, 0)}%`}</td></tr>;
          })}
          <tr className="on"><th scope="row">Optimization loss</th><td>{num(loss[0].total, 3)}</td><td>{num(loss[1].total, 3)}</td><td>{loss[1].total > loss[0].total ? '+' : ''}{num(loss[1].total - loss[0].total, 3)}</td><td /></tr></tbody>
        </table><p className="note">Computed from the two recordings above. Relative change is shown only for quantities with a unit. Loss is scored against the {REGIMES[goal.regime].name.toLowerCase()} target ({goal.target.rate.join(' to ')} Hz), with change measured from the first experiment and one seed, so it can differ from the optimizer&rsquo;s three-seed score.</p></div>
        <div>
          <h2>What was changed</h2>
          {diff.length ? <table className="data"><thead><tr><th scope="col">Parameter</th><th scope="col">{name(0)}</th><th scope="col">{name(1)}</th></tr></thead><tbody>{diff.map((d) => <tr key={d.label}><th scope="row">{d.label}{d.unit && `, ${d.unit}`}</th><td>{d.a}</td><td>{d.b}</td></tr>)}</tbody></table> : <p className="note">The two experiments use identical settings.</p>}
          <h2>Propagation test</h2>
          <p className="note">A {ASSAY.width} ms pulse drives {Math.round(ASSAY.fraction * 50)}% of the network at the far end of the left lobe. Each of {ASSAY.trials} trials runs twice with identical noise, with and without the pulse, so the difference is what the pulse caused.</p>
          <div className="row"><button className="primary" onClick={() => void test()} disabled={testing}>{testing ? 'Testing' : assay ? 'Test again' : 'Run propagation test'}</button></div>
          {assay && <>
            <div className="pair tight">{assay.map((r, k) => <div key={k}><h3>{name(k as 0 | 1)}</h3><Plot height={190} xLabel="Time after pulse, ms" yLabel="Extra spikes per neuron" xDomain={[0, ASSAY.window]} yDomain={[low, top]} series={[{ name: 'Pulsed lobe', color: '#3f86f0', points: line(r, 'nearT') }, { name: 'Opposite lobe', color: '#e0559a', points: line(r, 'farT') }]} /></div>)}</div>
            <table className="data"><thead><tr><th scope="col">Extra spikes per neuron in {ASSAY.window} ms</th><th scope="col">{name(0)}</th><th scope="col">{name(1)}</th></tr></thead><tbody>
              <tr><th scope="row">Pulsed lobe</th>{assay.map((r, k) => <td key={k}>{num(r.near, 3)} &plusmn; {num(r.nearSE, 3)}</td>)}</tr>
              <tr><th scope="row">Opposite lobe</th>{assay.map((r, k) => <td key={k}>{num(r.far, 3)} &plusmn; {num(r.farSE, 3)}</td>)}</tr></tbody></table>
            <p className="note">Mean &plusmn; standard error over trials. Directly pulsed neurons are excluded.</p>
          </>}
        </div>
      </div>}
    </main>
  );
}
