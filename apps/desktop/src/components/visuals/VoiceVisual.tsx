import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { AudioLines } from 'lucide-react';
import { useReducedMotion } from 'motion/react';

export type VisualProps = { energy: number; active: boolean; processing: boolean };

const scenes = {
  fiber: lazy(() => import('./SceneFiber')),
  classic: lazy(() => import('../AcousticLedger3D')),
  shader: lazy(() => import('./SceneOgl')),
  bars: lazy(() => import('./ScenePixi')),
  rings: lazy(() => import('./SceneSketch')),
  orbit: lazy(() => import('./SceneBabylon')),
  spline: import.meta.env.VITE_VOX_SPLINE_SCENE ? lazy(() => import('./SceneSpline')) : null,
  rive: import.meta.env.VITE_VOX_RIVE_ARTBOARD ? lazy(() => import('./SceneRive')) : null,
};
type View = 'static' | keyof typeof scenes;

const choices: Array<[View, string]> = [
  ['fiber', '3D ledger'], ['shader', 'Signal glow'], ['bars', 'Level bars'],
  ['rings', 'Signal rings'], ['orbit', 'Orbit'], ['classic', 'Interactive ledger'], ['static', 'Static'],
];
if (scenes.spline) choices.push(['spline', 'Spline scene']);
if (scenes.rive) choices.push(['rive', 'Rive animation']);

class VisualBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

export function VoiceVisual(props: VisualProps) {
  const reduced = useReducedMotion();
  const [useDesktopScene, setUseDesktopScene] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 64rem) and (hover: hover) and (pointer: fine)');
    const update = () => setUseDesktopScene(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const [view, setView] = useState<View>(() => {
    try {
      const saved = localStorage.getItem('voxinvoice.voice.visual');
      return choices.find(([key]) => key === saved)?.[0] ?? 'fiber';
    } catch { return 'fiber'; }
  });
  if (!useDesktopScene) return null;
  const Scene = view === 'static' || reduced ? null : scenes[view];
  return <div className="w-32 shrink-0">
    <div className="vox-visual-tile" aria-hidden="true">
      <AudioLines className="vox-visual-fallback" />
      {Scene && <div className="vox-visual-layer"><VisualBoundary key={view}><Suspense fallback={null}><Scene {...props} /></Suspense></VisualBoundary></div>}
    </div>
    <select aria-label="Voice visualization" className="vox-visual-select" value={reduced ? 'static' : view} disabled={Boolean(reduced)}
      onChange={event => {
        const next = choices.find(([key]) => key === event.target.value)?.[0];
        if (!next) return;
        setView(next);
        try { localStorage.setItem('voxinvoice.voice.visual', next); } catch { /* preference is optional */ }
      }}>
      {choices.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  </div>;
}
