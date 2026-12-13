import { Application, Graphics } from 'pixi.js';
// Pixi's compatibility module replaces generated functions with eval-free implementations.
import 'pixi.js/unsafe-eval';
import { useEffect, useRef } from 'react';
import type { VisualProps } from './VoiceVisual';

export default function ScenePixi(props: VisualProps) {
  const mount = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  const redraw = useRef<() => void>(() => {});
  live.current = props;
  useEffect(() => {
    const root = mount.current!;
    const app = new Application();
    let closed = false;
    let started = false;
    void app.init({ width: 112, height: 112, backgroundAlpha: 0, autoStart: false, preference: 'canvas' }).then(() => {
      if (closed) { app.destroy(true, { children: true }); return; }
      started = true;
      root.appendChild(app.canvas);
      const bars = new Graphics();
      app.stage.addChild(bars);
      redraw.current = () => {
        bars.clear();
        for (let index = 0; index < 9; index++) {
          const height = 7 + (0.35 + live.current.energy) * (30 - Math.abs(4 - index) * 5);
          bars.roundRect(16 + index * 9, (112 - height) / 2, 5, height, 2).fill(live.current.processing ? 0x829cff : 0x22d77d);
        }
        app.render();
      };
      redraw.current();
    }).catch(error => { if (!closed) console.warn('Could not initialize the level-bar renderer.', error); });
    return () => { closed = true; redraw.current = () => {}; if (started) app.destroy(true, { children: true }); };
  }, []);
  useEffect(() => redraw.current(), [props.energy, props.processing]);
  return <div ref={mount} className="vox-engine-canvas" />;
}
