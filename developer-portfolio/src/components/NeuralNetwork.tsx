import { Suspense, lazy, useEffect, useRef } from "react";
import { useIsMobile } from "../hooks/useIsMobile";
import { useTheme } from "../contexts/ThemeContext";
import { usePerformance } from "../contexts/PerformanceContext";
import {
  CAMERA_FOV,
  CAMERA_Z,
  CONNECTION_DIST,
  POINT_OPACITY,
  POINT_SIZE,
  createNetworkParticles,
  networkColors,
  type NetworkParticle,
} from "./neuralNetworkConfig";

// three.js only loads when the animated version is actually shown.
const NeuralNetworkGL = lazy(() => import("./NeuralNetworkGL"));

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/**
 * Draws the same particle network once with the 2D canvas API: identical
 * layout and colours to the three.js scene, but no WebGL context and no
 * animation loop. Used on low-power / reduced-motion devices.
 */
function drawStaticNetwork(
  canvas: HTMLCanvasElement,
  particles: NetworkParticle[],
  isDark: boolean
) {
  const parent = canvas.parentElement;
  const ctx = canvas.getContext("2d");
  if (!parent || !ctx) return;

  const width = parent.clientWidth;
  const height = parent.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // Same perspective projection as THREE.PerspectiveCamera(60°, w/h) at z = 18.
  const focal = 1 / Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180);
  const aspect = width / height;
  const projected = particles.map((p) => {
    const depth = CAMERA_Z - p.z;
    return {
      x: ((p.x * focal) / (aspect * depth) + 1) * (width / 2),
      y: (1 - (p.y * focal) / depth) * (height / 2),
      size: (POINT_SIZE * height * 0.5) / depth,
    };
  });

  const colors = networkColors(isDark);

  ctx.strokeStyle = hex(colors.line);
  ctx.globalAlpha = colors.lineOpacity;
  ctx.lineWidth = 1 / dpr; // WebGL lines are one device pixel wide
  ctx.beginPath();
  for (let i = 0; i < particles.length; i++) {
    for (let j = i + 1; j < particles.length; j++) {
      const dx = particles[i].x - particles[j].x;
      const dy = particles[i].y - particles[j].y;
      const dz = particles[i].z - particles[j].z;
      if (Math.sqrt(dx * dx + dy * dy + dz * dz) < CONNECTION_DIST) {
        ctx.moveTo(projected[i].x, projected[i].y);
        ctx.lineTo(projected[j].x, projected[j].y);
      }
    }
  }
  ctx.stroke();

  ctx.fillStyle = hex(colors.point);
  ctx.globalAlpha = POINT_OPACITY;
  for (const p of projected) {
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
}

function StaticNeuralNetwork({ isDark }: { isDark: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const particles = createNetworkParticles();
    let frame = 0;
    const draw = () => drawStaticNetwork(canvas, particles, isDark);
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    draw();
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [isDark]);

  return (
    <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 1 }}>
      <canvas ref={canvasRef} className="block w-full h-full" aria-hidden="true" />
    </div>
  );
}

export default function NeuralNetwork() {
  const isMobile = useIsMobile();
  const { isDark } = useTheme();
  const { reducedEffects, gpuTier } = usePerformance();

  if (isMobile) {
    return null;
  }

  if (reducedEffects) {
    return <StaticNeuralNetwork isDark={isDark} />;
  }

  // Wait for the GPU probe so weak devices never start the WebGL loop.
  if (gpuTier === "pending") {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <NeuralNetworkGL isDark={isDark} />
    </Suspense>
  );
}
