import { useEffect, useRef, useState } from 'react';
import type { Run } from '../engine/worker';
import type { Clock } from './clock';
import { NetworkScene } from './scene';

/** React wrapper around the WebGL scene. */
export function NetworkView({ run, clock, neuron = -1, onPick, sceneRef }: { run: Run | null; clock: Clock; neuron?: number; onPick?: (i: number) => void; sceneRef?: (s: NetworkScene | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<NetworkScene | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // A fresh canvas per mount: a disposed WebGL context cannot be reused.
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', '3D network. Drag to orbit, scroll to zoom, right-drag to pan, click a neuron to inspect it.');
    host.current!.append(canvas);
    let s: NetworkScene;
    try { s = new NetworkScene(canvas); } catch { setFailed(true); canvas.remove(); return; }
    setScene(s);
    sceneRef?.(s);
    return () => { sceneRef?.(null); s.dispose(); canvas.remove(); setScene(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (scene && run) scene.setRun(run); }, [scene, run]);
  useEffect(() => { scene?.select(neuron); }, [scene, neuron, run]);
  useEffect(() => { if (scene) scene.onPick = onPick ?? null; }, [scene, onPick]);
  useEffect(() => { if (scene) return clock.subscribe(() => scene.setTime(clock.time)); }, [scene, clock]);
  return <div ref={host} className="net">{failed && <p className="empty">This browser could not start WebGL, so the 3D view is unavailable. The recordings and measurements below still work.</p>}</div>;
}
