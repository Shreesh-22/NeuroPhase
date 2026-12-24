import { useEffect } from 'react';
import { Compare } from './Compare';
import { Lab } from './Lab';
import { Method } from './Method';
import { Optimizer } from './Optimizer';
import { Phase } from './Phase';
import { useStore, type View } from './store';

const NAV: [View, string][] = [
  ['lab', 'Neural Lab'], ['phase', 'Phase Explorer'], ['optimizer', 'Optimizer'],
  ['compare', 'Experiment Comparison'], ['method', 'Scientific Methodology'],
];

export function App() {
  const view = useStore((s) => s.view);
  const go = useStore((s) => s.go);
  const sweep = useStore((s) => s.sweep);
  const opt = useStore((s) => s.opt);
  useEffect(() => {
    void useStore.getState().simulate();
    const f = () => { const v = location.hash.slice(1) as View; if (NAV.some(([k]) => k === v)) go(v); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, [go]);
  const work = sweep?.running ? `Mapping: ${sweep.cells.filter(Boolean).length} of ${sweep.cells.length}`
    : opt && opt.state !== 'done' ? `Optimizing: ${opt.evaluated.length} tried` : '';
  return (
    <div className="app">
      <header className="top">
        <strong className="brand"><svg viewBox="0 0 32 20" aria-hidden="true"><path d="M7 9C11 1 21 1 25 9" /><circle cx="7" cy="12" r="5" /><circle cx="25" cy="12" r="5" /></svg>NeuroPhase</strong>
        <nav aria-label="Main">
          {NAV.map(([k, name]) => <button key={k} aria-current={view === k ? 'page' : undefined} onClick={() => go(k)}>{name}</button>)}
        </nav>
        <span className="work" role="status">{work}</span>
      </header>
      {view === 'lab' && <Lab />}
      {view === 'phase' && <Phase />}
      {view === 'optimizer' && <Optimizer />}
      {view === 'compare' && <Compare />}
      {view === 'method' && <Method />}
    </div>
  );
}
