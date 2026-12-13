import P5 from 'p5';
import { useEffect, useRef } from 'react';
import type { VisualProps } from './VoiceVisual';

export default function SceneSketch(props: VisualProps) {
  const mount = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  const sketch = useRef<P5 | null>(null);
  live.current = props;
  useEffect(() => {
    const instance = new P5(p => {
      p.setup = () => { p.createCanvas(112, 112); p.pixelDensity(1); p.noLoop(); };
      p.draw = () => {
        p.clear();
        p.noFill();
        p.stroke(live.current.processing ? '#829cff' : '#22d77d');
        for (let ring = 0; ring < 4; ring++) {
          p.strokeWeight(ring === 3 ? 2 : 1);
          p.circle(56, 56, 20 + ring * 12 + live.current.energy * 21);
        }
      };
    }, mount.current!);
    sketch.current = instance;
    return () => { sketch.current = null; instance.remove(); };
  }, []);
  useEffect(() => { void sketch.current?.redraw(); }, [props.energy, props.processing]);
  return <div ref={mount} className="vox-engine-canvas" />;
}
