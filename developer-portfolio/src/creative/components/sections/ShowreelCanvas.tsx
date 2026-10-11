"use client";

import React, { useRef, Suspense } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useInViewport } from "@/hooks/useInViewport";
import { SceneErrorBoundary } from "../ui/SceneErrorBoundary";

interface ShowreelCanvasProps {
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  dataArrayRef: React.MutableRefObject<Uint8Array<ArrayBuffer> | null>;
  isMuted: boolean;
}

/**
 * Audio-reactive crystal overlay for the showreel. Split out of
 * ShowreelSection so three.js / R3F only load when the overlay is shown.
 */
export function ShowreelCanvas({ analyserRef, dataArrayRef, isMuted }: ShowreelCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { inView } = useInViewport(containerRef, "100px");

  return (
    // R3F Canvas overlay (pointer-events-none so users can interact with UI elements underneath)
    // RULE 3: Framer Motion / UI overlays exist separately from the R3F Canvas
    <div ref={containerRef} className="absolute inset-0 z-10 pointer-events-none">
      <SceneErrorBoundary fallback={null}>
        {/* RULE 2: Performance gates - paused whenever the section is off screen */}
        <Canvas
          frameloop={inView ? "always" : "never"}
          camera={{ position: [0, 0, 8], fov: 50 }}
          gl={{ antialias: true, alpha: true }}
          className="w-full h-full bg-transparent"
        >
          <ambientLight intensity={0.5} />
          <pointLight position={[10, 10, 10]} intensity={1.5} color="#dfe104" />
          <Suspense fallback={null}>
            <FloatingObjects
              analyserRef={analyserRef}
              dataArrayRef={dataArrayRef}
              isMuted={isMuted}
            />
          </Suspense>
        </Canvas>
      </SceneErrorBoundary>
    </div>
  );
}

function FloatingObjects({ analyserRef, dataArrayRef, isMuted }: ShowreelCanvasProps) {
  const count = 15;
  const meshRefs = useRef<THREE.Mesh[]>([]);

  // Generate random data once for drift and rotation physics
  const items = React.useMemo(() => {
    return Array.from({ length: count }).map(() => ({
      position: [
        (Math.random() - 0.5) * 12, // x range
        (Math.random() - 0.5) * 6,  // y range
        (Math.random() - 0.5) * 4,  // z range
      ] as [number, number, number],
      speedY: (Math.random() - 0.5) * 0.15 + 0.05, // drifting speed
      rotSpeed: [
        Math.random() * 0.3,
        Math.random() * 0.3,
        Math.random() * 0.3,
      ] as [number, number, number],
      restScale: Math.random() * 0.6 + 0.3,
      freqIndex: Math.floor(Math.random() * 20), // Bind to a frequency bin
    }));
  }, []);

  // RULE 4: Scroll-driven and smooth spring physics interpolations
  useFrame((_, delta) => {
    const analyser = analyserRef.current;
    const dataArray = dataArrayRef.current;

    // Fetch frequency data if unmuted
    if (analyser && dataArray && !isMuted) {
      analyser.getByteFrequencyData(dataArray);
    }

    meshRefs.current.forEach((mesh, i) => {
      if (!mesh) return;
      const data = items[i];

      // Update floating positioning physics
      mesh.position.y += data.speedY * delta;
      // Wrap vertical position if drifting out of bounds
      if (mesh.position.y > 4) mesh.position.y = -4;
      if (mesh.position.y < -4) mesh.position.y = 4;

      // Rotate objects
      mesh.rotation.x += data.rotSpeed[0] * delta;
      mesh.rotation.y += data.rotSpeed[1] * delta;
      mesh.rotation.z += data.rotSpeed[2] * delta;

      // React to volume frequency index (if active)
      let reaction = 0;
      if (analyser && dataArray && !isMuted) {
        // Read specific frequency bin value (normalized 0-1)
        reaction = dataArray[data.freqIndex] / 255;
      }

      // Smoothly interpolate scale: target is restScale + reaction volume multiplier
      // Using lerp for smooth spring-like dampening (RULE 4)
      const targetScale = data.restScale + reaction * 1.8;
      const currentScale = mesh.scale.x;
      const nextScale = THREE.MathUtils.lerp(currentScale, targetScale, 0.1);

      mesh.scale.set(nextScale, nextScale, nextScale);
    });
  });

  return (
    <group>
      {items.map((item, i) => (
        <mesh
          key={i}
          ref={(el) => {
            if (el) meshRefs.current[i] = el;
          }}
          position={item.position}
        >
          {/* Drifting crystal meshes (Icosahedron) */}
          <icosahedronGeometry args={[0.8, 0]} />
          <meshPhysicalMaterial
            color="#dfe104"
            roughness={0.1}
            metalness={0.3}
            transmission={0.8}
            thickness={0.5}
            clearcoat={1.0}
            clearcoatRoughness={0.1}
          />
        </mesh>
      ))}
    </group>
  );
}
