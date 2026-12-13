import { Mesh, Program, Renderer, Triangle } from 'ogl';
import { useEffect, useRef } from 'react';
import type { VisualProps } from './VoiceVisual';

export default function SceneOgl({ energy, processing }: VisualProps) {
  const mount = useRef<HTMLDivElement>(null);
  const draw = useRef<(value: number, busy: boolean) => void>(() => {});
  useEffect(() => {
    const root = mount.current!;
    let renderer: Renderer;
    try { renderer = new Renderer({ alpha: true, dpr: 1 }); } catch { return; }
    const gl = renderer.gl;
    renderer.setSize(112, 112);
    const geometry = new Triangle(gl);
    const program = new Program(gl, {
      uniforms: { energy: { value: 0 }, busy: { value: 0 } },
      vertex: 'attribute vec2 position; attribute vec2 uv; varying vec2 vUV; void main(){ vUV=uv; gl_Position=vec4(position,0.0,1.0); }',
      fragment: 'precision mediump float; varying vec2 vUV; uniform float energy,busy; void main(){float r=length(vUV-.5);float line=1.0-smoothstep(.008,.025,abs(r-(.24+energy*.14)));vec3 color=mix(vec3(.18,.91,.49),vec3(.55,.65,1.),busy);gl_FragColor=vec4(color,line*.9+(1.-smoothstep(.02,.41,r))*.3);}',
      transparent: true,
    });
    const scene = new Mesh(gl, { geometry, program });
    root.appendChild(gl.canvas);
    draw.current = (value, working) => {
      program.uniforms.energy!.value = value;
      program.uniforms.busy!.value = Number(working);
      renderer.render({ scene });
    };
    return () => { draw.current = () => {}; geometry.remove(); program.remove(); gl.canvas.remove(); gl.getExtension('WEBGL_lose_context')?.loseContext(); };
  }, []);
  useEffect(() => draw.current(energy, processing), [energy, processing]);
  return <div ref={mount} className="vox-engine-canvas" />;
}
