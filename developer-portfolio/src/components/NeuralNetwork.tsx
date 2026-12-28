import { runWhileVisible } from "../lib/perf";
import { useEffect, useRef } from "react";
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

const MOUSE_REPEL = 5;
const MOUSE_RADIUS = 6;

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

// Project the 3D network directly onto the canvas. Reuse the same screen
// coordinates and backing buffer across frames.
function createRenderer(canvas: HTMLCanvasElement, particles: NetworkParticle[], isDark: boolean) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const projected = particles.map(() => ({ x: 0, y: 0, size: 0 }));
  const focal = 1 / Math.tan(CAMERA_FOV * Math.PI / 360);
  const colors = networkColors(isDark);

  let width = 0, height = 0, dpr = 1;
  const resize = () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const draw = (time: number) => {
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const scale = height * 0.5 / (CAMERA_Z - p.z);
      projected[i].x = width / 2 + p.x * focal * scale;
      projected[i].y = height / 2 - p.y * focal * scale;
      projected[i].size = POINT_SIZE * scale;
    }
    ctx.strokeStyle = hex(colors.line);
    ctx.globalAlpha = colors.lineOpacity + Math.sin(time * 2) * (isDark ? 0.04 : 0.02);
    ctx.lineWidth = 1 / dpr; // WebGL lines are one device pixel wide
    ctx.beginPath();
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const dz = particles[i].z - particles[j].z;
        if (dx * dx + dy * dy + dz * dz < CONNECTION_DIST ** 2) {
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
  };
  return { draw, resize };
}

function NetworkCanvas({ isDark, animate }: { isDark: boolean; animate: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const particles = createNetworkParticles();
    const renderer = createRenderer(canvas, particles, isDark);
    if (!renderer) return;
    let time = 0;
    const resize = () => {
      renderer.resize();
      renderer.draw(time);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const mouse = { x: 0, y: 0 };
    const move = (e: MouseEvent) => {
      mouse.x = (e.offsetX / canvas.clientWidth - 0.5) * 28;
      mouse.y = -(e.offsetY / canvas.clientHeight - 0.5) * 20;
    };
    if (animate) canvas.addEventListener("mousemove", move);
    const stop = animate && runWhileVisible(canvas, () => {
      time += 0.003;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        // Gentle drift
        p.x += p.vx + Math.sin(time + i * 0.7) * 0.002;
        p.y += p.vy + Math.cos(time + i * 0.5) * 0.002;
        p.z += p.vz;

        // Return to base
        p.x += (p.baseX - p.x) * 0.002;
        p.y += (p.baseY - p.y) * 0.002;
        p.z += (p.baseZ - p.z) * 0.002;

        // Mouse repulsion
        const dx = p.x - mouse.x;
        const dy = p.y - mouse.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < MOUSE_RADIUS && dist > 0.1) {
          const force = (1 - dist / MOUSE_RADIUS) * MOUSE_REPEL * 0.015;
          p.x += (dx / dist) * force;
          p.y += (dy / dist) * force;
        }

        // Bounds
        if (Math.abs(p.x) > 15) p.vx *= -1;
        if (Math.abs(p.y) > 11) p.vy *= -1;
        if (Math.abs(p.z) > 6) p.vz *= -1;
      }
      renderer.draw(time);
    });
    return () => {
      if (stop) stop();
      observer.disconnect();
      canvas.removeEventListener("mousemove", move);
    };
  }, [isDark, animate]);

  return <div className="absolute inset-0" style={{ zIndex: 1, pointerEvents: animate ? "auto" : "none" }}>
    <canvas ref={canvasRef} className="block w-full h-full" aria-hidden="true" />
  </div>;
}

export default function NeuralNetwork() {
  const isMobile = useIsMobile();
  const { isDark } = useTheme();
  const { reducedEffects, gpuTier } = usePerformance();
  if (isMobile) return null;
  return <NetworkCanvas isDark={isDark} animate={!reducedEffects && gpuTier !== "pending"} />;
}
