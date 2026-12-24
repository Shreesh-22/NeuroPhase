import { useEffect, useRef, useState } from 'react';
import type { Clock } from './clock';

/** Play, pause, step and speed controls for one clock. */
export function Transport({ clock, onReset, children }: { clock: Clock; onReset?: () => void; children?: React.ReactNode }) {
  const [playing, setPlaying] = useState(clock.playing);
  const [speed, setSpeed] = useState(clock.speed);
  const label = useRef<HTMLSpanElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  useEffect(() => clock.subscribe(() => {
    setPlaying(clock.playing);
    if (label.current) label.current.textContent = `${clock.time.toFixed(1)} ms`;
    if (slider.current) { slider.current.max = String(clock.end); slider.current.value = String(clock.time); }
  }), [clock]);
  return (
    <div className="transport">
      <button className="primary" onClick={() => clock.toggle()}>{playing ? 'Pause' : 'Run'}</button>
      <button onClick={() => { clock.pause(); clock.seek(clock.time + 1); }} title="Step forward 1 ms">Step 1 ms</button>
      <button onClick={() => { clock.pause(); clock.seek(0); onReset?.(); }}>Reset</button>
      <input ref={slider} type="range" min={0} max={clock.end} step={0.1} defaultValue={0} aria-label="Playback position" onChange={(e) => clock.seek(+e.target.value)} />
      <span ref={label} className="time" />
      <label className="speed">Speed
        <select value={speed} onChange={(e) => { clock.speed = +e.target.value; setSpeed(clock.speed); }}>
          {[5, 10, 20, 40, 100, 250, 1000].map((s) => <option key={s} value={s}>{s === 1000 ? 'Real time' : `1/${1000 / s}`}</option>)}
        </select>
      </label>
      {children}
    </div>
  );
}
