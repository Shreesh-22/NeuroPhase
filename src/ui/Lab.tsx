import { useEffect, useRef, useState } from 'react';
import { BOUNDS, sanitize, type Bound, type Params } from '../engine/params';
import { PRESETS } from '../engine/presets';
import { classify, REGIMES } from '../engine/regimes';
import type { Metrics } from '../engine/metrics';
import { IntervalHistogram, Recorder } from './charts';
import { canDownload, download, METRICS, metricText, num, REGIME_COLOR } from './format';
import { NetworkView } from './Network';
import type { NetworkScene } from './scene';
import { labClock, useStore } from './store';
import { Transport } from './Transport';

const GROUPS: [string, (keyof Params)[]][] = [
  ['Synapses', ['JE', 'JI', 'density', 'delay', 'cut']],
  ['Drive', ['Iext', 'sigma']],
  ['Neurons', ['N', 'Vth', 'tref', 'b']],
  ['Run', ['seed', 'duration', 'dt']],
];

function Control({ d }: { d: Bound }) {
  const v = useStore((s) => s.params[d.key]);
  const setParam = useStore((s) => s.setParam);
  const k = d.unit === '%' ? 100 : 1;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = +(v * k).toFixed(3);
  const commit = () => {
    if (draft === null) return;
    const n = parseFloat(draft) / k;
    if (Number.isFinite(n)) {
      const c = Math.min(d.max, Math.max(d.min, n));
      setParam(d.key, d.key === 'seed' || d.key === 'N' ? Math.round(c) : c);
    }
    setDraft(null);
  };
  return (
    <div className="control">
      <label htmlFor={`p-${d.key}`} title={d.help}>{d.label}<button type="button" className="help" aria-label={`${d.label}: ${d.help}`} data-tip={d.help}>?</button></label>
      <span className="value"><input id={`p-${d.key}`} inputMode="decimal" value={draft ?? shown} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />{d.unit && <i>{d.unit}</i>}</span>
      {d.key !== 'seed'
        ? <input type="range" aria-label={`${d.label} slider`} min={d.min} max={d.max} step={d.step} value={v} onChange={(e) => setParam(d.key, +e.target.value)} />
        : <button type="button" className="quiet" onClick={() => setParam('seed', 1 + Math.floor(Math.random() * 99999))}>New random seed</button>}
    </div>
  );
}

export function Readout({ m }: { m: Metrics }) {
  const r = classify(m);
  return (
    <>
      <div className="regime" style={{ borderColor: REGIME_COLOR[r] }}><b>{REGIMES[r].name}</b><span>{REGIMES[r].what}</span></div>
      <table className="readout"><tbody>
        {METRICS.map((q) => <tr key={q.key}><th scope="row" title={q.help}>{q.name}</th><td>{metricText(m, q)}</td><td>{q.unit}</td></tr>)}
      </tbody></table>
    </>
  );
}

function Files() {
  const { params, save, saved, load, remove } = useStore();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const text = () => JSON.stringify({ app: 'NeuroPhase', version: 1, params }, null, 2);
  const read = async (f?: File) => {
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const src = d.params ?? d;
      if (typeof src !== 'object' || src === null || !('JE' in src)) throw new Error();
      load(sanitize(src)); setNote(`Loaded ${f.name}. Values outside the allowed range were moved to the nearest limit.`);
    } catch { setNote(`${f.name} is not a NeuroPhase configuration.`); }
  };
  return (
    <section>
      <h2>Saved experiments</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); save(name.trim() || `Experiment ${saved.length + 1}`); setName(''); setNote('Saved in this browser.'); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={`Experiment ${saved.length + 1}`} aria-label="Experiment name" maxLength={40} />
        <button>Save</button>
      </form>
      {saved.length > 0 && <ul className="saved">{saved.map((s) => <li key={s.id}><button className="link" onClick={() => load(s.params)}>{s.name}</button><button className="quiet" aria-label={`Delete ${s.name}`} onClick={() => remove(s.id)}>Delete</button></li>)}</ul>}
      <div className="row">
        <button className="quiet" onClick={async () => { try { await navigator.clipboard.writeText(text()); setNote('Settings copied as JSON.'); } catch { setNote('The browser blocked copying.'); } }}>Copy settings</button>
        {canDownload && <button className="quiet" onClick={() => download('neurophase-experiment.json', text())}>Download</button>}
        <button className="quiet" onClick={() => file.current!.click()}>Open file</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <p className="note" role="status">{note}</p>
    </section>
  );
}

function Inspector() {
  const run = useStore((s) => s.run)!;
  const neuron = useStore((s) => s.neuron);
  const pick = useStore((s) => s.pick);
  const { net, params: p } = run;
  let inE = 0, inI = 0;
  for (let a = 0; a < net.N; a++) for (let s = net.ptr[a]; s < net.ptr[a + 1]; s++) if (net.post[s] === neuron) { if (a < net.NE) inE++; else inI++; }
  let spikes = 0;
  for (let s = 0; s < run.spikeT.length; s++) if (run.spikeI[s] === neuron && run.spikeT[s] >= p.transient) spikes++;
  return (
    <section>
      <h2>Selected neuron</h2>
      <div className="row">
        <button className="quiet" onClick={() => pick((neuron + net.N - 1) % net.N)} aria-label="Previous neuron">Prev</button>
        <input type="number" min={0} max={net.N - 1} value={neuron} aria-label="Neuron number" onChange={(e) => pick(Math.max(0, Math.min(net.N - 1, Math.round(+e.target.value) || 0)))} />
        <button className="quiet" onClick={() => pick((neuron + 1) % net.N)} aria-label="Next neuron">Next</button>
      </div>
      <table className="readout"><tbody>
        <tr><th scope="row">Type</th><td colSpan={2}>{neuron < net.NE ? 'Excitatory' : 'Inhibitory'}, {neuron % 2 ? 'right' : 'left'} lobe</td></tr>
        <tr><th scope="row">Firing rate</th><td>{num(spikes / ((p.duration - p.transient) / 1000), 1)}</td><td>Hz</td></tr>
        <tr><th scope="row">Inputs</th><td colSpan={2}>{inE} excitatory, {inI} inhibitory</td></tr>
        <tr><th scope="row">Outputs</th><td colSpan={2}>{net.ptr[neuron + 1] - net.ptr[neuron]}</td></tr>
      </tbody></table>
    </section>
  );
}

export function Lab() {
  const { run, busy, error, params, presetId, load, neuron, picked, pick } = useStore();
  const scene = useRef<NetworkScene | null>(null);
  const [links, setLinks] = useState(0);
  useEffect(() => { if (scene.current) setLinks(scene.current.shownLinks); }, [run]);
  useEffect(() => {
    labClock.play();
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,select,button,textarea')) return;
      if (e.key === ' ') { e.preventDefault(); labClock.toggle(); }
      if (e.key === 'ArrowRight') { labClock.pause(); labClock.seek(labClock.time + 1); }
      if (e.key === 'ArrowLeft') { labClock.pause(); labClock.seek(labClock.time - 1); }
    };
    addEventListener('keydown', key);
    return () => { labClock.pause(); removeEventListener('keydown', key); };
  }, []);
  const preset = PRESETS.find((q) => q.id === presetId);
  return (
    <main className="lab">
      <aside className="rail left" aria-label="Experiment settings">
        <section>
          <h2>Scenario</h2>
          <div className="presets">{PRESETS.map((q) => <button key={q.id} aria-pressed={q.id === presetId} onClick={() => load(q.params, q.id)}>{q.name}</button>)}</div>
          {preset ? <p className="about"><b>{preset.change}.</b> {preset.about}</p> : <p className="about"><b>Custom settings.</b> Choose a scenario to go back to a calibrated starting point.</p>}
        </section>
        {GROUPS.map(([name, keys]) => <section key={name}><h2>{name}</h2>{keys.map((k) => <Control key={k} d={BOUNDS.find((b) => b.key === k)!} />)}</section>)}
        <section><button onClick={() => load(PRESETS[0].params, 'balanced')}>Restore defaults</button></section>
        <Files />
      </aside>
      <div className="stage">
        <div className="viewport">
          <NetworkView run={run} clock={labClock} neuron={picked ? neuron : -1} onPick={pick} sceneRef={(s) => { scene.current = s; }} />
          <div className="key">
            <span><i style={{ background: '#22d3ee' }} />Excitatory</span><span><i style={{ background: '#f59e0b' }} />Inhibitory</span><span><i style={{ background: '#a78bfa' }} />Selected</span>
          </div>
          <button className="view-reset quiet" onClick={() => scene.current?.resetView()}>Reset view</button>
          {run && <p className="caption">{run.params.N} neurons, {run.net.post.length.toLocaleString()} synapses{links < run.net.post.length ? ` (${links.toLocaleString()} drawn)` : ''}. Neurons brighten when they spike; pulses take each synapse&rsquo;s real delay.</p>}
          {(busy || error) && <p className={error ? 'flag bad' : 'flag'} role="alert">{error ?? 'Simulating'}</p>}
        </div>
        <Transport clock={labClock} onReset={() => scene.current?.resetView()} />
        {run ? <Recorder run={run} clock={labClock} neuron={Math.min(neuron, run.params.N - 1)} onPick={pick} /> : <div className="recorder" />}
      </div>
      <aside className="rail right" aria-label="Measurements">
        {run && <>
          <section><h2>Measured activity</h2><Readout m={run.metrics} /><p className="note">From {params.transient} ms to {run.params.duration} ms. The grey band is the settling period, which is not measured. Pink bands are network bursts.</p></section>
          <section><h2>Interspike intervals</h2><IntervalHistogram isi={run.isi} /></section>
          <Inspector />
        </>}
      </aside>
    </main>
  );
}
