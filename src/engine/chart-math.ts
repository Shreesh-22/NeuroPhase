/** Pure data-to-pixel mapping used by every chart, kept separate so it can be tested. */
export interface Scale { (v: number): number; invert(px: number): number; domain: [number, number]; range: [number, number] }

export function linear(domain: [number, number], range: [number, number]): Scale {
  const span = domain[1] - domain[0] || 1;
  const k = (range[1] - range[0]) / span;
  const f = ((v: number) => range[0] + (v - domain[0]) * k) as Scale;
  f.invert = (px) => domain[0] + (px - range[0]) / k;
  f.domain = domain;
  f.range = range;
  return f;
}

/** Round tick values covering [lo, hi], about `count` of them. */
export function ticks(lo: number, hi: number, count = 5): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) out.push(+(k * step).toPrecision(12));
  return out;
}

/** Counts per bin over [0, max); values at or beyond max are returned separately, never dropped silently. */
export function histogram(values: ArrayLike<number>, max: number, bins: number): { counts: number[]; over: number } {
  const counts = new Array<number>(bins).fill(0);
  let over = 0;
  for (let i = 0; i < values.length; i++) {
    const b = Math.floor((values[i] / max) * bins);
    if (b < 0) continue;
    if (b >= bins) over++; else counts[b]++;
  }
  return { counts, over };
}
