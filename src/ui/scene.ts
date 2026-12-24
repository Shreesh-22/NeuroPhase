import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Network } from '../engine/network';
import type { Run } from '../engine/worker';

const CYAN = new THREE.Color('#22d3ee');
const AMBER = new THREE.Color('#f59e0b');
const PURPLE = new THREE.Color('#a78bfa');
const SEGMENTS = 6;
const MAX_LINKS = 9000;
const MAX_PULSES = 9000;
/** Keep the brighter of two overlapping marks. Unlike adding light, dense activity never washes out to white. */
const BRIGHTEST = { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true, depthTest: false, depthWrite: false } as const;
/** ms for a neuron's flash to fade to 1/e */
const GLOW = 6;

const pointVertex = /* glsl */ `
attribute vec3 tint; attribute float glow; attribute float level; attribute float mark;
uniform float scale; varying vec3 vTint; varying float vGlow; varying float vLevel; varying float vMark;
void main() {
  vTint = tint; vGlow = glow; vLevel = level; vMark = mark;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = scale * (0.30 + 0.22 * glow + 0.16 * mark) / -mv.z;
}`;
const pointFragment = /* glsl */ `
varying vec3 vTint; varying float vGlow; varying float vLevel; varying float vMark;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float r = length(q);
  if (r > 1.0) discard;
  float body = smoothstep(0.36, 0.28, r);
  float light = 0.55 + 0.45 * smoothstep(0.5, 0.0, length(q - vec2(-0.1, -0.12)));
  vec3 c = vTint * body * light * (0.13 + 0.24 * vLevel);
  c += (vTint * 0.75 + 0.2) * body * vGlow;
  c += vTint * vGlow * 0.1 * pow(1.0 - r, 2.2);
  c += vec3(0.655, 0.545, 0.98) * vMark * smoothstep(0.07, 0.03, abs(r - 0.6));
  gl_FragColor = vec4(c, body); // premultiplied: bodies hide what is behind them, halos add light
  #include <colorspace_fragment>
}`;

/** Draws a recorded run: neurons brighten when they spike and pulses travel each synapse for its own delay. */
export class NetworkScene {
  onPick: ((neuron: number) => void) | null = null;
  readonly controls: OrbitControls;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
  private points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private links: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> | null = null;
  private chosen: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> | null = null;
  private pulses: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private run: Run | null = null;
  private net: Network | null = null;
  private stride = 1;
  private maxDelay = 0;
  private time = 0;
  private neuron = -1;
  private observer: ResizeObserver;
  private queued = 0;
  private lookup = new Float32Array(0);
  private depth = new Float32Array(0);
  shownLinks = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor('#070d17');
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 16;
    this.controls.addEventListener('change', this.queue);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PULSES * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_PULSES * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.pulses = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, ...BRIGHTEST }));
    this.pulses.frustumCulled = false;
    this.scene.add(this.pulses);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement!);
    this.bindPicking();
    this.resetView();
    this.resize();
  }

  resetView() {
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(2.6, 2.4, 6.4);
    this.fit();
    this.controls.update();
    this.queue();
  }

  /** Moves the camera back on narrow canvases so both lobes stay in frame. */
  private fit() {
    const need = 6.0 * Math.max(1, 1.5 / this.camera.aspect);
    this.camera.position.setLength(need);
  }

  setRun(run: Run) {
    const rewire = this.net !== run.net;
    this.run = run;
    this.net = run.net;
    if (rewire) this.build(run.net);
    this.select(this.neuron);
    this.queue();
  }

  /** Point at fraction u along synapse from -> to. Shape is illustrative: links between lobes are bundled. */
  private curve(net: Network, from: number, to: number, u: number, out: Float32Array, at: number) {
    const p = net.pos;
    const a = 3 * from, b = 3 * to, cross = (from ^ to) & 1;
    const w0 = (1 - u) * (1 - u), w1 = 2 * u * (1 - u), w2 = u * u;
    for (let k = 0; k < 3; k++) {
      const mid = (p[a + k] + p[b + k]) / 2;
      const ctl = cross ? (k === 0 ? 0 : mid * 0.15) : mid + 0.12 * (p[a + ((k + 1) % 3)] - p[b + ((k + 1) % 3)]);
      out[at + k] = w0 * p[a + k] + w1 * ctl + w2 * p[b + k];
    }
  }

  private build(net: Network) {
    for (const o of [this.points, this.links]) if (o) { this.scene.remove(o); o.geometry.dispose(); o.material.dispose(); }
    const N = net.N;
    const tint = new Float32Array(3 * N);
    for (let i = 0; i < N; i++) (i < net.NE ? CYAN : AMBER).toArray(tint, 3 * i);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(net.pos.slice(), 3));
    g.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
    for (const name of ['glow', 'level', 'mark']) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(N), 1).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: pointVertex, fragmentShader: pointFragment, uniforms: { scale: { value: 400 } },
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      transparent: true, depthTest: false, depthWrite: false,
    }));
    g.setIndex(new THREE.BufferAttribute(Uint32Array.from({ length: N }, (_, k) => k), 1).setUsage(THREE.DynamicDrawUsage));
    this.points.renderOrder = 2;
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    this.lookup = new Float32Array(N);
    this.depth = new Float32Array(N);

    const S = net.post.length;
    this.stride = Math.max(1, Math.ceil(S / MAX_LINKS));
    this.shownLinks = Math.ceil(S / this.stride);
    this.maxDelay = net.delay.reduce((m, d) => Math.max(m, d), 0);
    const pos = new Float32Array(this.shownLinks * SEGMENTS * 6);
    const col = new Float32Array(pos.length);
    let at = 0;
    for (let i = 0; i < N; i++) for (let s = net.ptr[i]; s < net.ptr[i + 1]; s++) {
      if (s % this.stride) continue;
      for (let q = 0; q < SEGMENTS; q++) {
        this.curve(net, i, net.post[s], q / SEGMENTS, pos, at);
        this.curve(net, i, net.post[s], (q + 1) / SEGMENTS, pos, at + 3);
        const c = i < net.NE ? CYAN : AMBER;
        c.toArray(col, at); c.toArray(col, at + 3);
        at += 6;
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.links = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.032, depthWrite: false }));
    this.scene.add(this.links);
    this.resize();
  }

  /** Marks one neuron and draws its outgoing links in its own colour and incoming links in purple. */
  select(i: number) {
    this.neuron = i;
    if (this.chosen) { this.scene.remove(this.chosen); this.chosen.geometry.dispose(); this.chosen.material.dispose(); this.chosen = null; }
    const net = this.net;
    if (!net || !this.points || !this.links) return;
    const mark = this.points.geometry.getAttribute('mark') as THREE.BufferAttribute;
    (mark.array as Float32Array).fill(0);
    if (i >= 0 && i < net.N) {
      mark.setX(i, 1);
      const pos: number[] = [], col: number[] = [];
      const tmp = new Float32Array(3);
      const add = (a: number, b: number, c: THREE.Color) => {
        for (let q = 0; q < SEGMENTS * 2; q++) for (const u of [q, q + 1]) { this.curve(net, a, b, u / (SEGMENTS * 2), tmp, 0); pos.push(...tmp); col.push(c.r, c.g, c.b); }
      };
      for (let a = 0; a < net.N; a++) for (let s = net.ptr[a]; s < net.ptr[a + 1]; s++) {
        if (a === i) add(a, net.post[s], i < net.NE ? CYAN : AMBER);
        else if (net.post[s] === i) add(a, i, PURPLE);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      this.chosen = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.scene.add(this.chosen);
    }
    mark.needsUpdate = true;
    this.queue();
  }

  setTime(t: number) { this.time = t; this.queue(); }

  /** Index of the first spike after time t. */
  private after(t: number): number {
    const a = this.run!.spikeT;
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= t) lo = m + 1; else hi = m; }
    return lo;
  }

  private update() {
    const run = this.run, net = this.net;
    if (!run || !net || !this.points) return;
    const t = this.time, g = this.points.geometry;
    const glow = g.getAttribute('glow') as THREE.BufferAttribute;
    const level = g.getAttribute('level') as THREE.BufferAttribute;
    const last = this.lookup.fill(-1e9);
    const end = this.after(t);
    for (let s = this.after(t - 6 * GLOW); s < end; s++) last[run.spikeI[s]] = run.spikeT[s];
    const row = Math.min(run.samples - 1, Math.floor(t / run.sampleEvery)) * net.N;
    const { Vrest, Vth } = run.params;
    for (let i = 0; i < net.N; i++) {
      (glow.array as Float32Array)[i] = Math.exp((last[i] - t) / GLOW);
      (level.array as Float32Array)[i] = Math.max(0, Math.min(1, (run.V[row + i] - Vrest) / (Vth - Vrest)));
    }
    glow.needsUpdate = level.needsUpdate = true;

    const pg = this.pulses.geometry;
    const pos = pg.getAttribute('position') as THREE.BufferAttribute;
    const col = pg.getAttribute('color') as THREE.BufferAttribute;
    const P = pos.array as Float32Array, C = col.array as Float32Array;
    let n = 0;
    // Newest spikes first, so that if the buffer fills it is the oldest pulses that are left out.
    for (let s = end - 1; s >= 0 && n < MAX_PULSES; s--) {
      const age = t - run.spikeT[s];
      if (age > this.maxDelay) break;
      const i = run.spikeI[s];
      const c = i < net.NE ? CYAN : AMBER;
      for (let q = net.ptr[i]; q < net.ptr[i + 1] && n < MAX_PULSES; q++) {
        if (q % this.stride) continue;
        const u = age / net.delay[q];
        if (u > 1) continue;
        this.curve(net, i, net.post[q], Math.max(0, u - 0.22), P, 6 * n);
        this.curve(net, i, net.post[q], u, P, 6 * n + 3);
        C[6 * n] = c.r * 0.08; C[6 * n + 1] = c.g * 0.08; C[6 * n + 2] = c.b * 0.08;
        C[6 * n + 3] = c.r * 0.85; C[6 * n + 4] = c.g * 0.85; C[6 * n + 5] = c.b * 0.85;
        n++;
      }
    }
    pg.setDrawRange(0, 2 * n);
    if (n) { pos.clearUpdateRanges(); col.clearUpdateRanges(); pos.addUpdateRange(0, 6 * n); col.addUpdateRange(0, 6 * n); pos.needsUpdate = col.needsUpdate = true; }
  }

  /** Orders neurons back to front so nearer ones cover farther ones. */
  private sort() {
    if (!this.points || !this.net) return;
    const e = this.camera.matrixWorldInverse.elements, p = this.net.pos, z = this.depth;
    for (let i = 0; i < this.net.N; i++) z[i] = e[2] * p[3 * i] + e[6] * p[3 * i + 1] + e[10] * p[3 * i + 2];
    const index = this.points.geometry.index!;
    (index.array as Uint32Array).sort((a, b) => z[a] - z[b]);
    index.needsUpdate = true;
  }

  private queue = () => { if (!this.queued) this.queued = requestAnimationFrame(this.draw); };
  private draw = () => { this.queued = 0; this.update(); this.camera.updateMatrixWorld(); this.sort(); this.renderer.render(this.scene, this.camera); };

  private resize() {
    const box = this.canvas.parentElement!.getBoundingClientRect();
    const w = Math.max(1, Math.round(box.width)), h = Math.max(1, Math.round(box.height));
    const ratio = Math.min(2, devicePixelRatio);
    const was = this.camera.aspect;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (Math.abs(was - this.camera.aspect) > 0.01) this.fit();
    if (this.points) this.points.material.uniforms.scale.value = (h * ratio) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.queue();
  }

  private bindPicking() {
    let x = 0, y = 0;
    this.canvas.addEventListener('pointerdown', (e) => { x = e.clientX; y = e.clientY; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) > 5 || !this.net || !this.onPick) return;
      const box = this.canvas.getBoundingClientRect();
      const v = new THREE.Vector3();
      let best = -1, dist = 18;
      for (let i = 0; i < this.net.N; i++) {
        v.fromArray(this.net.pos, 3 * i).project(this.camera);
        const d = Math.hypot(((v.x + 1) / 2) * box.width - (e.clientX - box.left), ((1 - v.y) / 2) * box.height - (e.clientY - box.top)) + v.z * 4;
        if (v.z < 1 && d < dist) { dist = d; best = i; }
      }
      if (best >= 0) this.onPick(best);
    });
  }

  /** Copies the viewpoint of another scene, for side-by-side views. */
  follow(other: NetworkScene) {
    this.camera.position.copy(other.camera.position);
    this.controls.target.copy(other.controls.target);
    this.camera.lookAt(this.controls.target);
    this.queue();
  }

  dispose() {
    this.observer.disconnect();
    cancelAnimationFrame(this.queued);
    this.controls.dispose();
    this.scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); });
    this.renderer.dispose();
  }
}
