import { Component, type ReactNode, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

export interface AcousticLedger3DProps {
  /** Live audio energy 0..1 (e.g. from microphone waveform). */
  energy?: number;
  /** Whether the microphone is actively recording. */
  active?: boolean;
  /** Whether AI/master-data interpretation is running. */
  processing?: boolean;
  /** Height/width class for the container. */
  className?: string;
  /** Optional accessible label. */
  label?: string;
}

class SceneErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

function StaticLedgerFallback({ label }: { label: string }) {
  return (
    <div
      role="img"
      aria-label={label}
      className="w-full h-full flex flex-col items-center justify-center rounded-xl bg-[#090F14] border border-white/10 text-center p-4"
    >
      <svg viewBox="0 0 80 80" className="w-12 h-12 text-[#01FF66]" fill="none" aria-hidden="true">
        <circle cx="40" cy="40" r="28" stroke="#eeeeee" strokeWidth="2" strokeDasharray="6 4" />
        <polygon points="40,16 60,28 60,52 40,64 20,52 20,28" stroke="currentColor" strokeWidth="2" />
        <circle cx="40" cy="40" r="6" fill="currentColor" />
      </svg>
      <span className="text-[11px] text-[#A5B0B9] mt-2">3D WebGL preview unavailable</span>
    </div>
  );
}

function AcousticLedgerCanvas({
  energy = 0,
  active = false,
  processing = false,
  className = '',
  label = 'Interactive 3D acoustic ledger visualization',
}: AcousticLedger3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglOk, setWebglOk] = useState(true);
  const [ready, setReady] = useState(false);

  // Live props kept in refs so the render loop reads latest values without recreating the scene
  const liveRef = useRef({ energy, active, processing });
  liveRef.current = { energy, active, processing };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const testCanvas = document.createElement('canvas');
    const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
    if (!gl) {
      setWebglOk(false);
      return;
    }

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglOk(false);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x000000, 0);

    const width = Math.max(container.clientWidth, 120);
    const height = Math.max(container.clientHeight, 120);
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'pan-y'; // Never hijack page vertical scroll
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
    camera.position.set(0, 0.15, 4.1);

    // Three-point architectural lighting (limited to 3 lights per performance budget)
    const ambient = new THREE.AmbientLight(0xf4f1ea, 0.7);
    const keyLight = new THREE.DirectionalLight(0xf4f1ea, 1.6);
    keyLight.position.set(3, 4, 4);
    const rimLight = new THREE.DirectionalLight(0x2d8c72, 1.2);
    rimLight.position.set(-3, -2, 2);
    scene.add(ambient, keyLight, rimLight);

    const root = new THREE.Group();
    scene.add(root);

    // 1. Inner Emerald Acoustic Core
    const coreGeo = new THREE.IcosahedronGeometry(0.72, 1);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x2d8c72,
      roughness: 0.32,
      metalness: 0.25,
      flatShading: true,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    root.add(coreMesh);

    // 2. Wireframe Acoustic Cage
    const cageGeo = new THREE.IcosahedronGeometry(0.92, 1);
    const cageMat = new THREE.MeshBasicMaterial({
      color: 0x4ecca3,
      wireframe: true,
      transparent: true,
      opacity: 0.35,
    });
    const cageMesh = new THREE.Mesh(cageGeo, cageMat);
    root.add(cageMesh);

    // 3. Outer Brass Ledger Ring
    const ringGeo = new THREE.TorusGeometry(1.28, 0.038, 16, 72);
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xc5a879,
      roughness: 0.28,
      metalness: 0.85,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = Math.PI * 0.32;
    root.add(ringMesh);

    // 4. Secondary Counter-Rotating Verification Ring
    const ring2Geo = new THREE.TorusGeometry(1.48, 0.018, 12, 72);
    const ring2Mat = new THREE.MeshStandardMaterial({
      color: 0x2d8c72,
      roughness: 0.4,
      metalness: 0.6,
    });
    const ring2Mesh = new THREE.Mesh(ring2Geo, ring2Mat);
    ring2Mesh.rotation.y = Math.PI * 0.25;
    ring2Mesh.rotation.x = -Math.PI * 0.22;
    root.add(ring2Mesh);

    // Pointer drag-to-orbit (no zoom capture)
    let isDragging = false;
    let prevX = 0;
    let prevY = 0;
    let targetRotX = 0.15;
    let targetRotY = 0;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      prevX = e.clientX;
      prevY = e.clientY;
      targetRotY += dx * 0.01;
      targetRotX = Math.max(-1.1, Math.min(1.1, targetRotX + dy * 0.01));
      if (prefersReducedMotion) {
        root.rotation.x = targetRotX;
        root.rotation.y = targetRotY;
        renderer.render(scene, camera);
      }
    };
    const onPointerUp = () => {
      isDragging = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglOk(false);
    };
    dom.addEventListener('webglcontextlost', onContextLost);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 120);
      const h = Math.max(container.clientHeight, 120);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (prefersReducedMotion) {
        renderer.render(scene, camera);
      }
    });
    resizeObserver.observe(container);

    // Render initial frame immediately
    root.rotation.x = targetRotX;
    renderer.render(scene, camera);
    setReady(true);

    let rafId = 0;
    let smoothedEnergy = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      if (prefersReducedMotion) return;
      rafId = requestAnimationFrame(animate);

      const dt = Math.min(clock.getDelta(), 0.05);
      const { energy: rawEnergy, active: isActive, processing: isProcessing } = liveRef.current;

      smoothedEnergy += (rawEnergy - smoothedEnergy) * 0.18;
      const speed = isProcessing ? 1.8 : isActive ? 1.1 + smoothedEnergy * 2.0 : 0.28;

      if (!isDragging) {
        targetRotY += dt * speed * 0.55;
      }

      root.rotation.y += (targetRotY - root.rotation.y) * 0.12;
      root.rotation.x += (targetRotX - root.rotation.x) * 0.12;

      const scale = 1 + (isActive ? smoothedEnergy * 0.24 : isProcessing ? 0.06 : 0);
      coreMesh.scale.setScalar(scale);
      cageMesh.scale.setScalar(1 + (isActive ? smoothedEnergy * 0.34 : 0));
      cageMesh.rotation.y -= dt * speed * 0.4;
      ringMesh.rotation.z += dt * speed * 0.35;
      ring2Mesh.rotation.z -= dt * speed * 0.25;

      // Subtle color shift when recording
      coreMat.emissive.setHex(isActive ? 0x1a6050 : isProcessing ? 0x4a3d24 : 0x000000);
      coreMat.emissiveIntensity = isActive ? 0.4 + smoothedEnergy * 0.6 : isProcessing ? 0.35 : 0;

      renderer.render(scene, camera);
    };

    if (!prefersReducedMotion) {
      rafId = requestAnimationFrame(animate);
    }

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('webglcontextlost', onContextLost);

      coreGeo.dispose();
      coreMat.dispose();
      cageGeo.dispose();
      cageMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      ring2Geo.dispose();
      ring2Mat.dispose();
      renderer.dispose();
      if (dom.parentElement === container) {
        container.removeChild(dom);
      }
    };
  }, []);

  if (!webglOk) {
    return <StaticLedgerFallback label={label} />;
  }

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={label}
      title="Drag to rotate 3D ledger emblem"
      className={`relative w-full h-full select-none cursor-grab active:cursor-grabbing ${className}`}
    >
      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-[#A5B0B9]">
          Loading 3D scene…
        </div>
      )}
    </div>
  );
}

export function AcousticLedger3D(props: AcousticLedger3DProps) {
  const label = props.label ?? 'Interactive 3D acoustic ledger visualization';
  return (
    <SceneErrorBoundary fallback={<StaticLedgerFallback label={label} />}>
      <AcousticLedgerCanvas {...props} />
    </SceneErrorBoundary>
  );
}

export default AcousticLedger3D;
