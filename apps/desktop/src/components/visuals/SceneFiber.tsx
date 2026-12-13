import { Canvas } from '@react-three/fiber';
import { getProject } from '@theatre/core';
import { useEffect, useState } from 'react';
import type { VisualProps } from './VoiceVisual';

const project = getProject('VOXINVOICE Voice', {
  state: { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: {} },
});
const pose = project.sheet('Indicator').object('Pose', { pitch: 0.35, yaw: 0.5 });
export default function SceneFiber({ energy, active, processing }: VisualProps) {
  const [rotation, setRotation] = useState(pose.value);
  useEffect(() => pose.onValuesChange(setRotation), []);
  return <Canvas frameloop="demand" dpr={[1, 1.25]} camera={{ position: [0, 0, 4.6], fov: 40 }}
    gl={{ powerPreference: 'low-power' }} fallback={<span>3D unavailable</span>}>
    <ambientLight intensity={1.5} /><directionalLight position={[3, 4, 5]} intensity={2} />
    <group rotation={[rotation.pitch, rotation.yaw + energy * 0.4, 0]} scale={1 + (active ? energy * .35 : 0)}>
      <mesh><icosahedronGeometry args={[.7, 1]} /><meshStandardMaterial color={processing ? '#829cff' : '#2ac580'} flatShading /></mesh>
      <mesh rotation={[.9, 0, .2]}><torusGeometry args={[1, .045, 12, 48]} /><meshBasicMaterial color="#a3f8af" /></mesh>
    </group>
  </Canvas>;
}
