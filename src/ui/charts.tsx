import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { histogram, linear, ticks } from '../engine/chart-math';
import { binCounts, findBursts } from '../engine/metrics';
import type { Run } from '../engine/worker';
import type { Clock } from './clock';
import { E_COLOR, I_COLOR, num } from './format';

const INK = '#e6edf6', MUTED = '#93a4ba', LINE = '#1f2c40';
const FONT = '12px "B612", sans-serif';

/** Tracks an element's size in CSS pixels. */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, set] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => set({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

type Lane = 'raster' | 'rate' | 'vm';
const GUTTER = 58, RIGHT = 12, FOOT = 22, RATE_BIN = 5, HEAD = 24;

/** Spike raster, population rate and one membrane potential on a single time axis with a moving playhead. */
export function Recorder({ run, clock, neuron = 0, lanes = ['raster', 'rate', 'vm'], rateMax, onPick }: { run: Run; clock: Clock; neuron?: number; lanes?: Lane[]; rateMax?: number; onPick?: (i: number) => void }) {
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const { params: p, net } = run;

  const data = useMemo(() => {
    const e = binCounts(run.spikeT, run.spikeI, 0, p.duration, RATE_BIN, 0, net.NE);
    const i = binCounts(run.spikeT, run.spikeI, 0, p.duration, RATE_BIN, net.NE, p.N);
    const hz = (c: Float64Array, n: number) => Float64Array.from(c, (v) => v / (n * RATE_BIN * 1e-3));
    // Raster rows: left lobe then right lobe, excitatory before inhibitory within each.
    const rows = Array.from({ length: p.N }, (_, k) => k).sort((a, b) => (a % 2) - (b % 2) || a - b);
    const rowOf = new Int32Array(p.N);
    rows.forEach((n, r) => { rowOf[n] = r; });
    return { e: hz(e, net.NE), i: hz(i, p.N - net.NE), rowOf, rows, bursts: findBursts(run.spikeT, run.spikeI, p.N, p.transient, p.duration) };
  }, [run, p, net]);

  const layout = useMemo(() => {
    const weight = { raster: 2.2, rate: 1, vm: 1 };
    const total = lanes.reduce((s, l) => s + weight[l], 0);
    const room = Math.max(0, h - FOOT - 6 - HEAD * (lanes.length - 1));
    let y = 6;
    return lanes.map((lane) => { const top = y; const height = (room * weight[lane]) / total; y += height + HEAD; return { lane, top, bottom: top + height }; });
  }, [h, lanes]);
  const x = useMemo(() => linear([0, p.duration], [GUTTER, Math.max(GUTTER + 1, w - RIGHT)]), [p.duration, w]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !w || !h) return;
    const dpr = Math.min(2, devicePixelRatio);
    c.width = w * dpr; c.height = h * dpr;
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    g.font = FONT;
    const last = layout[layout.length - 1];
    g.fillStyle = 'rgba(147,164,186,.10)';
    for (const l of layout) g.fillRect(x(0), l.top, x(p.transient) - x(0), l.bottom - l.top);
    g.fillStyle = 'rgba(184,50,126,.20)';
    for (const b of data.bursts) for (const l of layout) g.fillRect(x(b.start), l.top, Math.max(1, x(b.end) - x(b.start)), l.bottom - l.top);

    const yAxis = (top: number, bottom: number, dom: [number, number], n: number) => {
      const y = linear(dom, [bottom, top]);
      g.textAlign = 'right'; g.textBaseline = 'middle';
      for (const v of ticks(dom[0], dom[1], n)) {
        g.strokeStyle = LINE; g.beginPath(); g.moveTo(GUTTER, y(v)); g.lineTo(w - RIGHT, y(v)); g.stroke();
        g.fillStyle = MUTED; g.fillText(String(v), GUTTER - 6, y(v));
      }
      return y;
    };
    const path = (pts: Iterable<[number, number]>, color: string, width: number) => {
      g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.beginPath();
      let first = true;
      for (const [a, b] of pts) { if (first) g.moveTo(a, b); else g.lineTo(a, b); first = false; }
      g.stroke(); g.lineWidth = 1;
    };
    const title = (s: string, top: number) => {
      g.textAlign = 'left'; g.textBaseline = 'bottom';
      g.fillStyle = INK; g.fillText(s, GUTTER, top - 4);
    };

    for (const { lane, top, bottom } of layout) {
      if (lane === 'raster') {
        const y = linear([0, p.N], [top, bottom]);
        const tick = Math.max(1.2, Math.min(3, (bottom - top) / p.N));
        for (const exc of [true, false]) {
          g.fillStyle = exc ? '#22c3de' : '#f2a31b';
          for (let s = 0; s < run.spikeT.length; s++) if (run.spikeI[s] < net.NE === exc) g.fillRect(x(run.spikeT[s]) - 0.6, y(data.rowOf[run.spikeI[s]]), 1.3, tick);
        }
        const mid = y(Math.ceil(p.N / 2));
        g.strokeStyle = '#3b5270'; g.beginPath(); g.moveTo(GUTTER - 50, mid); g.lineTo(w - RIGHT, mid); g.stroke();
        g.fillStyle = MUTED; g.textAlign = 'right'; g.textBaseline = 'middle';
        for (const [name, at] of [['Left', (top + mid) / 2], ['Right', (mid + bottom) / 2]] as const) { g.fillText(name, GUTTER - 8, at - 7); g.fillText('lobe', GUTTER - 8, at + 7); }
        if (onPick) { g.strokeStyle = '#a78bfa'; const yy = y(data.rowOf[neuron] + 0.5); g.beginPath(); g.moveTo(GUTTER - 6, yy); g.lineTo(GUTTER, yy); g.lineWidth = 3; g.stroke(); g.lineWidth = 1; }
      } else if (lane === 'rate') {
        const max = rateMax ?? Math.max(10, ...data.e, ...data.i);
        const y = yAxis(top, bottom, [0, max], bottom - top > 70 ? 4 : 3);
        const line = (a: Float64Array) => Array.from(a, (v, k): [number, number] => [x((k + 0.5) * RATE_BIN), y(v)]);
        path(line(data.i), I_COLOR, 1.3);
        path(line(data.e), E_COLOR, 1.6);
        title('Population firing rate, Hz (5 ms bins)', top);
      } else {
        let lo = Math.min(p.Vrest, p.Vreset) - 2;
        for (let k = 0; k < run.samples; k++) lo = Math.min(lo, run.V[k * p.N + neuron]);
        lo = Math.floor(lo / 5) * 5;
        const y = yAxis(top, bottom, [lo, p.Vth + 4], bottom - top > 70 ? 4 : 3);
        g.strokeStyle = '#a78bfa'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(GUTTER, y(p.Vth)); g.lineTo(w - RIGHT, y(p.Vth)); g.stroke(); g.setLineDash([]);
        const pts: [number, number][] = [];
        for (let k = 0; k < run.samples; k++) pts.push([x(k * run.sampleEvery), Math.min(bottom, y(run.V[k * p.N + neuron]))]);
        path(pts, neuron < net.NE ? E_COLOR : I_COLOR, 1.3);
        g.fillStyle = INK;
        for (let s = 0; s < run.spikeT.length; s++) if (run.spikeI[s] === neuron) g.fillRect(x(run.spikeT[s]) - 0.75, top, 1.5, y(p.Vth) - top);
        title(`Neuron ${neuron} membrane potential, mV (white marks: spikes)`, top);
      }
    }
    g.fillStyle = MUTED; g.textAlign = 'center'; g.textBaseline = 'top';
    for (const v of ticks(0, p.duration, Math.max(3, Math.round(w / 110)))) g.fillText(v === 0 ? '0 ms' : String(v), Math.min(x(v), w - 18), last.bottom + 6);
  }, [run, w, h, neuron, data, layout, x, rateMax, onPick, p, net]);

  useEffect(() => clock.subscribe(() => { if (head.current) head.current.style.transform = `translateX(${x(clock.time)}px)`; }), [clock, x]);

  const at = (e: React.PointerEvent) => { const px = e.clientX - box.current!.getBoundingClientRect().left; return { x: px, t: Math.max(0, Math.min(p.duration - 0.01, x.invert(px))) }; };
  const bin = hover ? Math.min(data.e.length - 1, Math.floor(hover.t / RATE_BIN)) : 0;
  return (
    <div ref={box} className="recorder" role="img" aria-label={`Recording: ${run.metrics.spikes} spikes, mean rate ${num(run.metrics.rate, 1)} hertz`}
      onPointerMove={(e) => { const q = at(e); setHover(q); if (e.buttons & 1) clock.seek(q.t); }}
      onPointerLeave={() => setHover(null)}
      onPointerDown={(e) => {
        const q = at(e); clock.seek(q.t);
        const y = e.clientY - box.current!.getBoundingClientRect().top;
        const lane = layout.find((l) => l.lane === 'raster' && y >= l.top && y < l.bottom);
        if (lane && onPick) onPick(data.rows[Math.max(0, Math.min(p.N - 1, Math.floor(((y - lane.top) / (lane.bottom - lane.top)) * p.N)))]);
      }}>
      <canvas ref={canvas} style={{ width: w, height: h }} />
      <div ref={head} className="playhead" />
      {hover && (
        <div className="tip" style={{ left: Math.min(hover.x + 14, w - 170), top: 10 }}>
          <b>{num(hover.t, 0)} ms</b>{hover.t < p.transient && <span>Settling period, not measured</span>}
          <span><i style={{ background: E_COLOR }} />Excitatory {num(data.e[bin], 1)} Hz</span>
          <span><i style={{ background: I_COLOR }} />Inhibitory {num(data.i[bin], 1)} Hz</span>
          {lanes.includes('vm') && <span>Neuron {neuron}: {num(run.V[Math.min(run.samples - 1, Math.floor(hover.t / run.sampleEvery)) * p.N + neuron], 1)} mV</span>}
        </div>
      )}
    </div>
  );
}

export interface Series { name: string; color: string; points: [number, number][]; kind?: 'line' | 'dots' | 'bars'; dash?: boolean; fill?: string[] }
interface PlotProps { series: Series[]; xLabel: string; yLabel: string; height?: number; xDomain?: [number, number]; yDomain?: [number, number]; legend?: boolean; describe?: (s: Series, i: number) => string; onPoint?: (s: number, i: number) => void; children?: (x: (v: number) => number, y: (v: number) => number) => ReactNode }

/** Small SVG chart: lines, dots or bars on one pair of axes, with a nearest-point readout. */
export function Plot({ series, xLabel, yLabel, height = 200, xDomain, yDomain, legend = series.length > 1, describe, onPoint, children }: PlotProps) {
  const [box, { w }] = useSize<HTMLDivElement>();
  const [near, setNear] = useState<{ s: number; i: number } | null>(null);
  const all = series.flatMap((s) => s.points);
  const xs = all.map((q) => q[0]), ys = all.map((q) => q[1]);
  const xd = xDomain ?? [Math.min(...xs), Math.max(...xs)];
  const yd = yDomain ?? [Math.min(0, ...ys), Math.max(...ys) || 1];
  const x = linear(xd, [46, Math.max(47, w - 14)]);
  const y = linear(yd, [height - 38, 10]);
  const find = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let best: { s: number; i: number } | null = null, d = 40;
    series.forEach((s, si) => s.points.forEach((q, i) => { const k = Math.hypot(x(q[0]) - px, (y(q[1]) - py) * (s.kind === 'dots' ? 1 : 0.35)); if (k < d) { d = k; best = { s: si, i }; } }));
    setNear(best);
  }, [series, x, y]);
  const hit = near && series[near.s]?.points[near.i];
  return (
    <div ref={box} className="plot">
      {legend && <div className="legend">{series.filter((s) => s.name).map((s) => <span key={s.name}><i style={{ background: s.color, borderRadius: s.kind === 'dots' ? 9 : 1, height: s.kind === 'dots' ? 8 : 3 }} />{s.name}</span>)}</div>}
      {w > 0 && all.length > 0 && (
        <svg width={w} height={height} role="img" aria-label={`${yLabel} against ${xLabel}`} onPointerMove={find} onPointerLeave={() => setNear(null)} onClick={() => near && onPoint?.(near.s, near.i)}>
          {ticks(yd[0], yd[1], 4).map((v) => <g key={v}><line x1={46} x2={w - 14} y1={y(v)} y2={y(v)} stroke={LINE} /><text x={40} y={y(v)} textAnchor="end" dominantBaseline="middle">{v}</text></g>)}
          {ticks(xd[0], xd[1], Math.max(2, Math.floor(w / 90))).map((v) => <text key={v} x={x(v)} y={height - 22} textAnchor="middle">{v}</text>)}
          <text x={(46 + w - 14) / 2} y={height - 5} textAnchor="middle">{xLabel}</text>
          {series.map((s) => s.kind === 'bars'
            ? s.points.map(([a, b], i) => { const bw = s.points.length > 1 ? x(s.points[1][0]) - x(s.points[0][0]) : 10; return <rect key={i} x={x(a) - bw / 2 + 0.75} width={Math.max(1, bw - 1.5)} y={y(b)} height={Math.max(0, y(0) - y(b))} fill={s.color} />; })
            : s.kind === 'dots'
              ? s.points.map(([a, b], i) => <circle key={i} cx={x(a)} cy={y(b)} r={4} fill={s.fill?.[i] ?? s.color} stroke="#0a111d" />)
              : <path key={s.name} d={s.points.map(([a, b], i) => `${i ? 'L' : 'M'}${x(a)},${y(b)}`).join('')} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dash ? '5 4' : undefined} />)}
          {children?.(x, y)}
          {hit && <circle cx={x(hit[0])} cy={y(hit[1])} r={5.5} fill="none" stroke={INK} strokeWidth={1.5} />}
        </svg>
      )}
      <span className="ylabel">{yLabel}</span>
      {hit && near && <div className="tip" style={{ left: Math.max(0, Math.min(x(hit[0]) + 12, w - 190)), top: Math.max(0, y(hit[1]) - 10) }}>{describe ? describe(series[near.s], near.i) : <><b>{series[near.s].name}</b><span>{xLabel}: {num(hit[0], 1)}</span><span>{yLabel}: {num(hit[1], 3)}</span></>}</div>}
    </div>
  );
}

export function IntervalHistogram({ isi, height = 150 }: { isi: number[]; height?: number }) {
  const max = 400, bins = 40;
  const h = useMemo(() => histogram(isi, max, bins), [isi]);
  if (!isi.length) return <p className="note">No neuron fired twice, so there are no intervals to show.</p>;
  return (
    <>
      <Plot height={height} legend={false} xLabel="Interval, ms" yLabel="Intervals" xDomain={[0, max]} series={[{ name: 'Intervals', color: '#7f93ad', kind: 'bars', points: h.counts.map((c, i) => [((i + 0.5) * max) / bins, c]) }]}
        describe={(s, i) => `${i * 10} to ${(i + 1) * 10} ms: ${s.points[i][1]} intervals`} />
      {h.over > 0 && <p className="note">{h.over} longer than {max} ms ({num((100 * h.over) / isi.length, 1)}%) not shown.</p>}
    </>
  );
}
