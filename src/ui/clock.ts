/** Playback time. Kept outside React so 60 updates a second do not re-render the page. */
export class Clock {
  time = 0;
  end = 1;
  playing = false;
  /** simulated ms per real second */
  speed = 40;
  private listeners = new Set<() => void>();
  private last = 0;
  private frame = 0;

  subscribe = (f: () => void) => { this.listeners.add(f); f(); return () => { this.listeners.delete(f); }; };
  private emit() { for (const f of this.listeners) f(); }

  seek(t: number) { this.time = Math.max(0, Math.min(this.end, t)); this.emit(); }
  setEnd(end: number) { this.end = end; if (this.time > end) this.time = 0; this.emit(); }
  pause() { this.playing = false; cancelAnimationFrame(this.frame); this.emit(); }
  play() {
    if (this.playing) return;
    if (this.time >= this.end) this.time = 0;
    this.playing = true;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
    this.emit();
  }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  private tick = (now: number) => {
    if (!this.playing) return;
    this.time += (Math.min(100, now - this.last) / 1000) * this.speed;
    this.last = now;
    if (this.time >= this.end) this.time = 0; // loop
    this.emit();
    this.frame = requestAnimationFrame(this.tick);
  };
}
