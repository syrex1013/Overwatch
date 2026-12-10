import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import type { GlobeCandidate } from './types';
import { drag, flyTo, step, type ViewState } from './controller';
import { greatCircle, latLonToVector, markerSize, ringAngle } from './math';
import { atmosphereFrag, atmosphereVert, earthFrag, earthVert } from './shaders';

const CYAN = '#22d3ee';
const AMBER = '#f59e0b';
const confColor = { high: CYAN, medium: '#67e8f9', low: AMBER } as const;

function Controls({ view, onView }: { view: ViewState; onView: (lat: number, lon: number, dist: number) => void }) {
  const { gl, camera } = useThree();
  const acc = useRef(0);
  useEffect(() => {
    const el = gl.domElement;
    let last = { x: 0, y: 0, t: 0 };
    let pid = -1;
    const down = (e: PointerEvent) => {
      pid = e.pointerId;
      el.setPointerCapture(pid);
      view.dragging = true;
      view.moved = false;
      view.fly = null;
      view.auto = false;
      view.vLat = view.vLon = 0;
      last = { x: e.clientX, y: e.clientY, t: performance.now() };
    };
    const move = (e: PointerEvent) => {
      if (!view.dragging || e.pointerId !== pid) return;
      const now = performance.now();
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      if (Math.abs(dx) + Math.abs(dy) > 0) {
        if (Math.hypot(dx, dy) > 1) view.moved = true;
        drag(view, dx, dy, Math.max(0.008, (now - last.t) / 1000));
      }
      last = { x: e.clientX, y: e.clientY, t: now };
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      view.dragging = false;
      if (performance.now() - last.t > 80) view.vLat = view.vLon = 0;
      try { el.releasePointerCapture(pid); } catch { /* released */ }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      view.fly = null;
      view.auto = false;
      view.dist = Math.min(4.2, Math.max(1.35, view.dist * Math.exp(e.deltaY * 0.001)));
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
    };
  }, [gl, view]);

  useFrame((_, dt) => {
    step(view, Math.min(dt, 0.1));
    latLonToVector(view.lat, view.lon, view.dist, camera.position);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    acc.current += dt;
    if (acc.current > 0.1) {
      acc.current = 0;
      onView(view.lat, view.lon, view.dist);
    }
  });
  return null;
}

function Earth() {
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  const matRef = useRef<THREE.ShaderMaterial>(null);
  useEffect(() => {
    let alive = true;
    new THREE.TextureLoader().load('/earth.jpg', (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.needsUpdate = true;
      if (alive) setTex(t);
    }, undefined, () => { /* fall back to flat colour */ });
    return () => { alive = false; };
  }, []);
  const uniforms = useMemo(() => ({ uMap: { value: null as THREE.Texture | null }, uHasMap: { value: 0 } }), []);
  useEffect(() => {
    uniforms.uMap.value = tex;
    uniforms.uHasMap.value = tex ? 1 : 0;
    if (matRef.current) {
      matRef.current.uniforms.uMap.value = tex;
      matRef.current.uniforms.uHasMap.value = tex ? 1 : 0;
      matRef.current.needsUpdate = true;
    }
  }, [tex, uniforms]);
  return (
    <mesh rotation={[0, -Math.PI / 2, 0]}>
      <sphereGeometry args={[1, 96, 64]} />
      <shaderMaterial ref={matRef} key={tex ? 'mapped' : 'base'} vertexShader={earthVert} fragmentShader={earthFrag} uniforms={uniforms} />
    </mesh>
  );
}

function Atmosphere() {
  const u = useMemo(() => ({ uColor: { value: new THREE.Color(CYAN) }, uPower: { value: 3.2 }, uIntensity: { value: 1.1 } }), []);
  return (
    <mesh scale={1.14}>
      <sphereGeometry args={[1, 64, 48]} />
      <shaderMaterial vertexShader={atmosphereVert} fragmentShader={atmosphereFrag} uniforms={u}
        transparent side={THREE.BackSide} blending={THREE.AdditiveBlending} depthWrite={false} />
    </mesh>
  );
}

function Graticule() {
  const geo = useMemo(() => {
    const pts: number[] = [];
    const add = (a: THREE.Vector3, b: THREE.Vector3) => pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    for (let lat = -60; lat <= 60; lat += 30) {
      for (let lon = -180; lon < 180; lon += 5) add(latLonToVector(lat, lon, 1.002), latLonToVector(lat, lon + 5, 1.002));
    }
    for (let lon = -180; lon < 180; lon += 30) {
      for (let lat = -85; lat < 85; lat += 5) add(latLonToVector(lat, lon, 1.002), latLonToVector(lat + 5, lon, 1.002));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, []);
  return (
    <lineSegments geometry={geo}>
      <lineBasicMaterial color={CYAN} transparent opacity={0.12} depthWrite={false} />
    </lineSegments>
  );
}

function Stars() {
  const geo = useMemo(() => {
    const n = 1400;
    const p = new Float32Array(n * 3);
    let seed = 42;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1;
      const t = rnd() * Math.PI * 2;
      const r = 40 + rnd() * 20;
      const s = Math.sqrt(1 - u * u);
      p.set([r * s * Math.cos(t), r * u, r * s * Math.sin(t)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    return g;
  }, []);
  return (
    <points geometry={geo}>
      <pointsMaterial color="#9fb7c4" size={0.18} sizeAttenuation transparent opacity={0.7} depthWrite={false} />
    </points>
  );
}

function Marker({ c, index, selected, view, onSelect, onHover }: {
  c: GlobeCandidate; index: number; selected: boolean; view: ViewState;
  onSelect: (i: number) => void; onHover: (i: number | null) => void;
}) {
  const color = confColor[c.confidence] ?? CYAN;
  const pos = useMemo(() => latLonToVector(c.latitude, c.longitude, 1.004), [c.latitude, c.longitude]);
  const quat = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), pos.clone().normalize()), [pos]);
  const size = markerSize(c.confidence) * (selected ? 1.4 : 1);
  const ring = useRef<THREE.Mesh>(null);
  const pulse = useRef<THREE.Mesh>(null);
  const angle = ringAngle(c.radius);
  useFrame(({ clock }) => {
    const t = (clock.elapsedTime * 0.7 + index * 0.3) % 1;
    if (pulse.current) {
      pulse.current.scale.setScalar(1 + t * 3.2);
      (pulse.current.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.55;
    }
    if (ring.current) (ring.current.material as THREE.MeshBasicMaterial).opacity = selected ? 0.9 : 0.45;
  });
  return (
    <group position={pos} quaternion={quat}>
      <mesh
        onClick={(e) => { e.stopPropagation(); if (!view.moved) onSelect(index); }}
        onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'pointer'; onHover(index); }}
        onPointerOut={() => { document.body.style.cursor = ''; onHover(null); }}
      >
        <circleGeometry args={[Math.max(size * 2.2, 0.04), 24]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <mesh>
        <sphereGeometry args={[size, 20, 14]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <mesh ref={pulse}>
        <ringGeometry args={[size * 1.1, size * 1.5, 40]} />
        <meshBasicMaterial color={color} transparent depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={ring}>
        <ringGeometry args={[Math.sin(angle) * 0.98, Math.sin(angle), 64]} />
        <meshBasicMaterial color={color} transparent opacity={0.45} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh>
        <circleGeometry args={[Math.sin(angle), 64]} />
        <meshBasicMaterial color={color} transparent opacity={selected ? 0.14 : 0.06} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

function Arcs({ candidates }: { candidates: GlobeCandidate[] }) {
  const arcs = useMemo(() => {
    if (candidates.length < 2) return [];
    const a = { lat: candidates[0].latitude, lon: candidates[0].longitude };
    return candidates.slice(1).map((c) => greatCircle(a, { lat: c.latitude, lon: c.longitude }));
  }, [candidates]);
  return (
    <>
      {arcs.map((pts, i) => (
        <Line key={i} points={pts} color={AMBER} lineWidth={1.2} transparent opacity={0.7} dashed dashSize={0.03} gapSize={0.02} />
      ))}
    </>
  );
}

export interface SceneProps {
  candidates: GlobeCandidate[];
  selectedIndex: number;
  onSelect: (i: number) => void;
  view: ViewState;
  onView: (lat: number, lon: number, dist: number) => void;
  onHover: (i: number | null, x: number, y: number) => void;
}

export function GlobeCanvas({ candidates, selectedIndex, onSelect, view, onView, onHover }: SceneProps) {
  const pointer = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const prev = candidates[selectedIndex];
    if (prev) flyTo(view, prev.latitude, prev.longitude, prev.radius && prev.radius > 100000 ? 3.2 : 2.95);
  }, [selectedIndex, candidates, view]);
  return (
    <Canvas
      camera={{ fov: 40, near: 0.05, far: 200, position: [0, 0, 3] }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      onPointerMove={(e) => { pointer.current = { x: e.clientX, y: e.clientY }; }}
      style={{ touchAction: 'none', cursor: 'grab' }}
    >
      <Controls view={view} onView={onView} />
      <Stars />
      <Earth />
      <Graticule />
      <Atmosphere />
      <Arcs candidates={candidates} />
      {candidates.map((c, i) => Number.isFinite(c.latitude) && Number.isFinite(c.longitude) ? (
        <Marker key={`${i}-${c.latitude}-${c.longitude}`} c={c} index={i} selected={i === selectedIndex} view={view}
          onSelect={onSelect} onHover={(h) => onHover(h, pointer.current.x, pointer.current.y)} />
      ) : null)}
    </Canvas>
  );
}
