import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import '@babylonjs/core/Shaders/default.vertex';
import '@babylonjs/core/Shaders/default.fragment';
import { useEffect, useRef } from 'react';
import type { VisualProps } from './VoiceVisual';

export default function SceneBabylon({ energy, processing }: VisualProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const draw = useRef<(value: number, busy: boolean) => void>(() => {});
  useEffect(() => {
    let engine: Engine;
    try { engine = new Engine(canvas.current!, false, { alpha: true, powerPreference: 'low-power' }); } catch { return; }
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0, 0, 0, 0);
    const camera = new FreeCamera('voice', new Vector3(0, 0, -4), scene);
    camera.setTarget(Vector3.Zero());
    const torus = CreateTorus('ledger', { diameter: 1.9, thickness: .13, tessellation: 32 }, scene);
    const material = new StandardMaterial('signal', scene);
    torus.material = material;
    draw.current = (value, busy) => {
      material.emissiveColor = Color3.FromHexString(busy ? '#829cff' : '#22d77d');
      torus.rotation.x = 1 + value * .65;
      torus.rotation.z = .35;
      scene.render();
    };
    return () => { draw.current = () => {}; scene.dispose(); engine.dispose(); };
  }, []);
  useEffect(() => draw.current(energy, processing), [energy, processing]);
  return <canvas ref={canvas} width={112} height={112} className="vox-engine-canvas" />;
}
