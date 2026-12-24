import { useRef, type ReactNode } from 'react';
import { BOUNDS, DEFAULTS } from '../engine/params';
import { REGIMES, type Regime } from '../engine/regimes';
import { SPACE, TOLERANCE } from '../engine/optimize';
import { BIN, BURST_FRACTION } from '../engine/metrics';
import results from '../../validation/results.json';
import cross from '../../validation/crosscheck.json';
import { Plot } from './charts';
import { num, REGIME_COLOR } from './format';

/** MathML shorthand; the strings below are fixed, never user input. */
const i = (s: string) => `<mi>${s}</mi>`, o = (s: string) => `<mo stretchy="false">${s}</mo>`, n = (s: string | number) => `<mn>${s}</mn>`;
const sub = (a: string, b: string) => `<msub>${i(a)}<mtext>${b}</mtext></msub>`;
const frac = (a: string, b: string) => `<mfrac><mrow>${a}</mrow><mrow>${b}</mrow></mfrac>`;
const sup = (a: string, b: string) => `<msup><mrow>${a}</mrow><mrow>${b}</mrow></msup>`;
function Eq({ rows, label }: { rows: string[]; label: string }) {
  return <div className="eq" role="group" aria-label={label} dangerouslySetInnerHTML={{ __html: rows.map((r) => `<math>${r}</math>`).join('') }} />;
}
const tauM = sub('τ', 'm'), Vrest = sub('V', 'rest'), Rm = sub('R', 'm');

const pm = (s: { mean: number; sd: number }, d: number) => `${num(s.mean, d)} ± ${num(s.sd, d)}`;

const SECTIONS: [string, string][] = [['model', 'Model'], ['parameters', 'Parameters'], ['numerics', 'Numerical method'], ['metrics', 'Measurements'], ['regimes', 'Activity regimes'], ['optimizer', 'Optimizer'], ['validation', 'Validation'], ['findings', 'Findings'], ['limits', 'Limitations'], ['references', 'References']];

function Section({ id, children }: { id: string; children: ReactNode }) {
  return <section id={`m-${id}`}><h2>{SECTIONS.find(([k]) => k === id)![1]}</h2>{children}</section>;
}

const REFS: [string, string][] = [
  ['Brunel, N. (2000). Dynamics of sparsely connected networks of excitatory and inhibitory spiking neurons. Journal of Computational Neuroscience, 8(3), 183-208.', '10.1023/A:1008925309027'],
  ['Burkitt, A. N. (2006). A review of the integrate-and-fire neuron model: I. Homogeneous synaptic input. Biological Cybernetics, 95(1), 1-19.', '10.1007/s00422-006-0068-6'],
  ['Vogels, T. P., & Abbott, L. F. (2005). Signal propagation and logic gating in networks of integrate-and-fire neurons. Journal of Neuroscience, 25(46), 10786-10795.', '10.1523/JNEUROSCI.3508-05.2005'],
  ['van Vreeswijk, C., & Hansel, D. (2001). Patterns of synchrony in neural networks with spike adaptation. Neural Computation, 13(5), 959-992.', '10.1162/08997660151134280'],
  ['Rotter, S., & Diesmann, M. (1999). Exact digital simulation of time-invariant linear systems with applications to neuronal modeling. Biological Cybernetics, 81, 381-402.', '10.1007/s004220050570'],
  ['Storn, R., & Price, K. (1997). Differential evolution: a simple and efficient heuristic for global optimization over continuous spaces. Journal of Global Optimization, 11, 341-359.', '10.1023/A:1008202821328'],
];

export function Method() {
  const root = useRef<HTMLElement>(null);
  const bal = results.presets.find((p) => p.id === 'balanced')!, dis = results.presets.find((p) => p.id === 'disconnected')!, hyp = results.presets.find((p) => p.id === 'hyperexcitable')!;
  const de = results.search.find((s) => s.method === 'de')!, rnd = results.search.find((s) => s.method === 'random')!;
  const curve = (s: typeof de): [number, number][] => s.curves[0].map((_, g) => [(g + 1) * 10, s.curves.reduce((a, c) => a + (c[g] ?? c[c.length - 1]), 0) / s.curves.length]);
  const worstFI = Math.max(...results.fI.map((r) => Math.abs(r.simulated / r.exact - 1)));
  return (
    <main className="page" ref={root}>
      <div className="intro"><h1>How NeuroPhase works, and how far to trust it</h1>
        <p>An educational and exploratory research prototype. It is not a diagnostic system, a clinical digital twin or a validated treatment platform.</p></div>
      <div className="method">
        <nav aria-label="Sections">{SECTIONS.map(([id, name]) => <button key={id} onClick={() => root.current!.querySelector(`#m-${id}`)!.scrollIntoView({ block: 'start' })}>{name}</button>)}</nav>
        <article>
          <Section id="model">
            <p>Every neuron is a leaky integrate-and-fire unit: its membrane potential leaks toward rest, sums its input currents, and emits a spike on reaching threshold (Burkitt 2006).</p>
            <Eq label="Membrane equation" rows={[
              `${tauM}${frac(`${i('d')}${i('V')}`, `${i('d')}${i('t')}`)}${o('=')}${o('−')}${o('(')}${i('V')}${o('−')}${Vrest}${o(')')}${o('+')}${Rm}${sub('I', 'total')}`,
              `${sub('I', 'total')}${o('=')}${sub('I', 'ext')}${o('+')}${sub('I', 'noise')}${o('+')}${sub('I', 'E')}${o('−')}${sub('I', 'I')}${o('−')}${i('w')}`,
              `${i('V')}${o('≥')}${sub('V', 'th')}${o('⇒')}<mtext>spike,&#160;</mtext>${i('V')}${o('→')}${sub('V', 'reset')}<mtext>, held for&#160;</mtext>${sub('t', 'ref')}`,
            ]} />
            <p>Each arriving spike adds a jump, J<sub>E</sub> or J<sub>I</sub>, to the target&rsquo;s excitatory or inhibitory current, which then decays exponentially with time constant &tau;<sub>E</sub> or &tau;<sub>I</sub>. Noise is Gaussian white current, scaled so that a membrane without a threshold would fluctuate with standard deviation &sigma;.</p>
            <p><b>One addition to the plain model.</b> Excitatory neurons carry an adaptation current w that jumps by b after each of their own spikes and decays with &tau;<sub>w</sub>. This is a standard extension, and van Vreeswijk and Hansel (2001) showed that it produces synchronized bursts in integrate-and-fire networks. Set Spike adaptation to 0 to recover the plain model. In our hyperexcitable preset, doing so replaces bursting with sustained firing at {num(results.noAdaptation.mean, 0)} Hz.</p>
            <h3>Network</h3>
            <p>Neurons sit at random positions in two lobes. Each receives a fixed number of inputs, density times the size of each population, so 24 excitatory and 6 inhibitory by default. Nearby neurons are favoured: connection weight is 0.12 + 0.88 exp(&minus;d/0.9) in layout units. There are no self-connections. Delay is half fixed and half proportional to distance, and averages the chosen value. The two lobes are a device for testing disconnection, not anatomical hemispheres. The curved paths in the 3D view are illustrative; the timing of the pulses along them is the simulated delay.</p>
          </Section>

          <Section id="parameters">
            <p>Defaults are in ranges common in network modelling and were tuned to give the four regimes. They are not fitted to recordings.</p>
            <div className="scroll"><table className="data"><thead><tr><th scope="col">Parameter</th><th scope="col">Default</th><th scope="col">Allowed range</th><th scope="col">Unit</th></tr></thead><tbody>
              {BOUNDS.map((b) => { const k = b.unit === '%' ? 100 : 1; return <tr key={b.key}><th scope="row">{b.label}</th><td>{+(DEFAULTS[b.key] * k).toFixed(3)}</td><td>{b.min * k} to {b.max * k}</td><td>{b.unit || 'none'}</td></tr>; })}
              {([['Excitatory fraction', DEFAULTS.fracE * 100, '%'], ['Resting potential', DEFAULTS.Vrest, 'mV'], ['Reset potential', DEFAULTS.Vreset, 'mV'], ['Membrane time constant', DEFAULTS.tauM, 'ms'], ['Membrane resistance', DEFAULTS.Rm, 'MΩ'], ['Excitatory current decay', DEFAULTS.tauE, 'ms'], ['Inhibitory current decay', DEFAULTS.tauI, 'ms'], ['Adaptation decay', DEFAULTS.tauW, 'ms'], ['Settling period', DEFAULTS.transient, 'ms']] as const).map(([a, v, u]) => <tr key={a}><th scope="row">{a}</th><td>{v}</td><td>fixed in the interface</td><td>{u}</td></tr>)}
            </tbody></table></div>
          </Section>

          <Section id="numerics">
            <p>Between spikes the equations are linear, so each step applies their exact solution instead of an Euler estimate (Rotter and Diesmann 1999). For step h and a synaptic current I<sub>s</sub> with decay &tau;<sub>s</sub> (the adaptation current is handled the same way):</p>
            <Eq label="Update rule" rows={[
              `${i('V')}${o('(')}${i('t')}${o('+')}${i('h')}${o(')')}${o('=')}${Vrest}${o('+')}${o('(')}${i('V')}${o('−')}${Vrest}${o(')')}${sup(i('e'), `${o('−')}${i('h')}${o('/')}${tauM}`)}${o('+')}${Rm}${sub('I', 'ext')}${o('(')}${n(1)}${o('−')}${sup(i('e'), `${o('−')}${i('h')}${o('/')}${tauM}`)}${o(')')}${o('+')}${Rm}<munder>${o('∑')}${i('s')}</munder>${o('±')}${sub('I', 's')}${frac(sub('τ', 's'), `${tauM}${o('−')}${sub('τ', 's')}`)}${o('(')}${sup(i('e'), `${o('−')}${i('h')}${o('/')}${tauM}`)}${o('−')}${sup(i('e'), `${o('−')}${i('h')}${o('/')}${sub('τ', 's')}`)}${o(')')}${o('+')}${i('σ')}<msqrt>${n(1)}${o('−')}${sup(i('e'), `${o('−')}${n(2)}${i('h')}${o('/')}${tauM}`)}</msqrt>${i('ξ')}`,
            ]} />
            <p>Spikes, resets and arrivals are placed on the time grid. That is the only source of time-step error, and it matters most with noise: a membrane that crosses threshold and falls back within one step is missed, so rates are slightly low. The validation below measures this. Delays are rounded to the grid and are never shorter than one step.</p>
            <p>Random numbers come from a seeded xoshiro128** generator, with separate streams for layout, wiring, severed links, starting state and noise. The same seed and settings reproduce every spike in the same browser engine. Simulations run in Web Workers, away from the interface.</p>
          </Section>

          <Section id="metrics">
            <p>All measurements use spikes after the settling period. Let N be the number of neurons and T the recorded time in seconds.</p>
            <Eq label="Definitions of firing rate and synchrony" rows={[
              `<mtext>Mean firing rate</mtext>${o('=')}${frac('<mtext>total spikes</mtext>', `${i('N')}${o('×')}${i('T')}`)}`,
              `<mtext>Synchrony</mtext>${o('=')}${frac(n(2), `${i('n')}${o('(')}${i('n')}${o('−')}${n(1)}${o(')')}`)}<munder>${o('∑')}<mrow>${i('i')}${o('&lt;')}${i('j')}</mrow></munder><mtext>corr</mtext>${o('(')}<msub>${i('c')}${i('i')}</msub>${o(',')}<msub>${i('c')}${i('j')}</msub>${o(')')}`,
            ]} />
            <ul>
              <li><b>Synchrony.</b> c<sub>i</sub> is the spike count of neuron i in {BIN} ms bins, and n is the number of neurons whose counts vary. Silent neurons have no defined correlation and are left out. With fewer than two such neurons the value is shown as n/a.</li>
              <li><b>Firing rate.</b> Silent neurons count, as zero.</li>
              <li><b>Burst frequency.</b> A burst is a run of {BIN} ms bins in which at least {BURST_FRACTION * 100}% of neurons fire; runs one quiet bin apart are merged. Only runs that start and end inside the recording count, so continuous firing is not a burst.</li>
              <li><b>Active neurons.</b> The share with at least one recorded spike.</li>
              <li><b>Interval variation.</b> The coefficient of variation of interspike intervals, averaged over neurons with at least 3 intervals.</li>
              <li><b>Lobe coupling.</b> The correlation between the total {BIN} ms spike counts of the two lobes.</li>
              <li><b>Propagation.</b> A 5 ms, 1500 pA pulse drives the excitatory neurons nearest the outer end of the left lobe, 38 of them in a 300-neuron network. Paired runs with identical noise, with and without the pulse, give the extra spikes it caused over 60 ms.</li>
            </ul>
          </Section>

          <Section id="regimes">
            <p>Rules are applied in this order. The thresholds are descriptive choices for this model, and a cell close to one can change label with the seed.</p>
            <table className="data text"><thead><tr><th scope="col">Regime</th><th scope="col" style={{ textAlign: 'left' }}>Rule</th></tr></thead><tbody>
              {(['suppressed', 'synchronized', 'high', 'asynchronous'] as Regime[]).map((r) => <tr key={r}><th scope="row"><i className="dot" style={{ background: REGIME_COLOR[r] }} />{REGIMES[r].name}</th><td>{REGIMES[r].rule}</td></tr>)}
            </tbody></table>
            <p>Comparable regime maps for sparse excitatory-inhibitory networks go back to Brunel (2000). Our network is smaller, has spatial wiring and adaptation, and uses different definitions, so its boundaries should not be read against that paper&rsquo;s.</p>
          </Section>

          <Section id="optimizer">
            <Eq label="Objective function" rows={[`<mtext>Loss</mtext>${o('=')}<msub>${i('w')}${n(1)}</msub><mtext>&#160;rate error</mtext>${o('+')}<msub>${i('w')}${n(2)}</msub><mtext>&#160;synchrony error</mtext>${o('+')}<msub>${i('w')}${n(3)}</msub><mtext>&#160;change</mtext>`]} />
            <ul>
              <li><b>Rate error</b> is 0 inside the target range, otherwise |log<sub>10</sub>(rate / nearest limit)|, capped at 1.</li>
              <li><b>Synchrony error</b> is the distance outside the target range divided by 0.5, capped at 1. Undefined synchrony scores 1.</li>
              <li><b>Change</b> is the mean absolute move from the starting settings, each scaled by its search range.</li>
              <li><b>Search space:</b> {SPACE.map((d) => `${{ JE: 'excitatory strength', JI: 'inhibitory strength', Iext: 'external stimulation' }[d.key]} ${d.lo} to ${d.hi} pA`).join(', ')}.</li>
              <li><b>Algorithm:</b> differential evolution (Storn and Price 1997), variant best/1/bin with F = 0.7 and CR = 0.9. The starting settings are always in the first generation, so the best score can never get worse.</li>
              <li><b>Budget:</b> 90 candidates by default, each scored on three seeds. The search also stops when all members score within {TOLERANCE} of the best.</li>
              <li><b>Verification:</b> the chosen settings are run again on five seeds that were never used in the search. Seeds change wiring and noise, so this tests new networks.</li>
            </ul>
          </Section>

          <Section id="validation">
            <h3>Independent replication</h3>
            <p>A second simulator, written in Python with NumPy and sharing no code with the app, replayed a noise-free 300-neuron network. It produced {cross.spikes_numpy.toLocaleString()} spikes against the app&rsquo;s {cross.spikes_app.toLocaleString()}, with {cross.identical.toLocaleString()} identical in neuron and time step. It then built its own networks with its own random numbers:</p>
            <div className="scroll"><table className="data"><thead><tr><th scope="col">Preset, mean &plusmn; SD</th><th scope="col">Rate, app</th><th scope="col">Rate, NumPy</th><th scope="col">Synchrony, app</th><th scope="col">Synchrony, NumPy</th></tr></thead><tbody>
              {cross.presets.map((c) => { const a = results.presets.find((p) => p.id === c.id)!; return <tr key={c.id}><th scope="row">{a.name}</th><td>{pm(a.rate, 2)}</td><td>{pm({ mean: c.rate[0], sd: c.rate[1] }, 2)}</td><td>{pm(a.synchrony, 3)}</td><td>{pm({ mean: c.synchrony[0], sd: c.synchrony[1] }, 3)}</td></tr>; })}
            </tbody></table></div>
            <h3>Single neurons against theory</h3>
            <div className="pair">
              <div><p className="note">Constant current: firing rate against the closed-form solution. Largest error {num(worstFI * 100, 2)}%.</p>
                <Plot height={230} xLabel="Input current, pA" yLabel="Firing rate, Hz" series={[{ name: 'Exact', color: '#7f93ad', points: results.fI.map((r) => [r.Iext, r.exact]) }, { name: 'Simulated', color: '#22c3de', kind: 'dots', points: results.fI.map((r) => [r.Iext, r.simulated]) }]} /></div>
              <div><p className="note">Noisy current: rate against the Siegert first-passage formula, at three time steps.</p>
                <Plot height={230} xLabel="Mean input current, pA" yLabel="Firing rate, Hz" series={[{ name: 'Theory', color: '#7f93ad', points: results.noisy.map((r) => [r.Iext, r.theory]) }, ...results.noisy[0].simulated.map((s, k) => ({ name: `${s.dt} ms`, color: ['#d9552f', '#22c3de', '#c4b1ff'][k], kind: 'dots' as const, points: results.noisy.map((r): [number, number] => [r.Iext, r.simulated[k].rate]) }))]} /></div>
            </div>
            <p>With noise, coarse steps miss brief threshold crossings and read low. The gap roughly halves each time the step is quartered, as expected for an error that scales with the square root of the step. At the default 0.1 ms and 140 pA the simulated rate is {num(results.noisy[1].simulated[1].rate, 2)} Hz against {num(results.noisy[1].theory, 2)} Hz in theory.</p>
            <h3>Networks against the time step</h3>
            <div className="scroll"><table className="data"><thead><tr><th scope="col">Time step, ms (6 seeds)</th>{results.steps[0].rows.map((r) => <th key={r.dt} scope="col">{r.dt}</th>)}</tr></thead><tbody>
              {results.steps.flatMap((s) => [<tr key={s.id}><th scope="row">{s.id === 'balanced' ? 'Balanced' : 'Hyperexcitable'}, rate in Hz</th>{s.rows.map((r) => <td key={r.dt}>{pm(r.rate, 2)}</td>)}</tr>, <tr key={`${s.id}s`}><th scope="row">{s.id === 'balanced' ? 'Balanced' : 'Hyperexcitable'}, synchrony</th>{s.rows.map((r) => <td key={r.dt}>{pm(r.synchrony, 3)}</td>)}</tr>])}
            </tbody></table></div>
            <h3>Automated tests</h3>
            <p>The test suite covers decay to rest, threshold, reset, the refractory period, the sign and time course of both synapse types, delays, reproducibility, time-step consistency, firing-rate units, synchrony against a brute-force calculation, burst detection, the regime rules, every term of the optimizer&rsquo;s objective, and the mapping from data to chart pixels.</p>
          </Section>

          <Section id="findings">
            <h3>Presets over 20 seeds</h3>
            <div className="scroll"><table className="data"><thead><tr><th scope="col">Mean &plusmn; SD</th>{results.presets.map((p) => <th key={p.id} scope="col">{p.name}</th>)}</tr></thead><tbody>
              {([['Firing rate, Hz', 'rate', 2], ['Synchrony', 'synchrony', 3], ['Interval variation', 'cv', 2], ['Bursts, /s', 'burst', 2], ['Lobe coupling', 'lobes', 2], ['Extra spikes, pulsed lobe', 'near', 3], ['Extra spikes, opposite lobe', 'far', 3]] as const).map(([name, k, d]) => <tr key={k}><th scope="row">{name}</th>{results.presets.map((p) => <td key={p.id}>{pm(p[k], d)}</td>)}</tr>)}
              <tr><th scope="row">Seeds in the intended regime</th>{results.presets.map((p) => <td key={p.id}>{Math.max(...Object.values(p.labels as unknown as Record<string, number>))} of 20</td>)}</tr>
            </tbody></table></div>
            <p className="note">Propagation rows use 5 networks with 24 trials each.</p>
            <ul>
              <li><b>Firing rate alone hides disconnection.</b> Severing all links between the lobes changes the mean rate from {num(bal.rate.mean, 2)} to {num(dis.rate.mean, 2)} Hz, while lobe coupling falls from {num(bal.lobes.mean, 2)} to {num(dis.lobes.mean, 2)} and the opposite lobe&rsquo;s response to a pulse falls from {num(bal.far.mean, 3)} to {num(dis.far.mean, 3)} extra spikes per neuron.</li>
              <li><b>Cutting inhibition to a third creates bursts.</b> Synchrony rises from {num(bal.synchrony.mean, 3)} to {num(hyp.synchrony.mean, 3)} with no other change.</li>
              <li><b>The burst boundary is a slope, not a point.</b> On the phase map, stronger excitation needs stronger inhibition to stay irregular.</li>
            </ul>
            <h3>Does the optimizer earn its keep?</h3>
            <p>Eight searches from the hyperexcitable preset, against uniform random sampling with the same budget. Final loss was {pm(de.final, 3)} for differential evolution and {pm(rnd.final, 3)} for random search. On unseen seeds, {de.heldOut} of {de.heldOutOf} and {rnd.heldOut} of {rnd.heldOutOf} runs reached the irregular regime. Many settings satisfy the target, so random search also succeeds. Differential evolution averaged a lower loss, meaning a smaller change for the same result, but the spread overlaps and eight searches are too few to call the advantage reliable.</p>
            <Plot height={240} xLabel="Candidates evaluated" yLabel="Best loss, mean of 8 searches" xDomain={[10, 90]} yDomain={[0, Math.max(curve(rnd)[0][1], curve(de)[0][1]) * 1.1]} series={[{ name: 'Differential evolution', color: '#c4b1ff', points: curve(de) }, { name: 'Random search', color: '#d9552f', points: curve(rnd) }]} />
          </Section>

          <Section id="limits">
            <ul>
              <li>Point neurons with current-based synapses. There are no reversal potentials, so strong inhibition or adaptation can push the potential below what a real cell would reach.</li>
              <li>No dendrites, conductances, plasticity, neuromodulation, cell-type diversity or anatomy.</li>
              <li>A few hundred neurons. Results depend on population size, and raising it at fixed density strengthens total coupling.</li>
              <li>Two seconds of recording holds only a few bursts, so burst frequency is coarse: one more or fewer burst shifts it by 0.5 per second.</li>
              <li>Regime thresholds are chosen, not derived. The map is specific to these equations and settings.</li>
              <li>The optimizer finds one of many acceptable settings. Its result says nothing about how a biological network could or should be changed.</li>
              <li>The scenarios echo themes in neuroscience research. None is a validated model of a disease.</li>
            </ul>
            <h3>What further validation would need</h3>
            <ul>
              <li>Replication in an established simulator such as NEST or Brian 2.</li>
              <li>Conductance-based synapses, and larger networks with inputs per neuron held constant.</li>
              <li>Comparison of rates, interval variation and correlations with published recordings.</li>
            </ul>
          </Section>

          <Section id="references">
            <ol>{REFS.map(([t, d]) => <li key={d}>{t} <a href={`https://doi.org/${d}`} target="_blank" rel="noreferrer">doi:{d}</a></li>)}</ol>
            <h3>Software and credits</h3>
            <p>React, three.js, Zustand, Vite, Vitest and Playwright (MIT or Apache-2.0), and the B612 typeface, commissioned by Airbus for cockpit displays (SIL Open Font License). xoshiro128** is by David Blackman and Sebastiano Vigna. No external datasets are used: every number shown is computed by the model.</p>
            <p>NeuroPhase was built with substantial help from an AI assistant, Claude by Anthropic, for code, tests and text.</p>
          </Section>
        </article>
      </div>
    </main>
  );
}
