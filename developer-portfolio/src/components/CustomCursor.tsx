import { useEffect, useRef } from "react";
import { useIsMobile } from "../hooks/useIsMobile";
import { usePerformance } from "../contexts/PerformanceContext";

export default function CustomCursor() {
  const isMobile = useIsMobile();
  const { reducedEffects } = usePerformance();
  const enabled = !isMobile && !reducedEffects;
  const dotRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const pos = useRef({ x: 0, y: 0 });
  const target = useRef({ x: 0, y: 0 });
  const vel = useRef({ x: 0, y: 0 });
  const isHovering = useRef(false);
  const isClicked = useRef(false);

  // index.css hides the native cursor (body { cursor: none }); bring it back
  // whenever the custom cursor isn't rendered (touch, low-power, reduced motion).
  useEffect(() => {
    document.documentElement.classList.toggle("native-cursor", !enabled);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    let raf = 0;
    let running = false;

    const render = () => {
      const ease = 0.16;

      vel.current.x = target.current.x - pos.current.x;
      vel.current.y = target.current.y - pos.current.y;

      pos.current.x += vel.current.x * ease;
      pos.current.y += vel.current.y * ease;

      const stretch = Math.min(
        Math.sqrt(vel.current.x ** 2 + vel.current.y ** 2) * 0.025,
        0.4
      );
      const angle = Math.atan2(vel.current.y, vel.current.x) * (180 / Math.PI);

      if (dotRef.current) {
        let dotScale = 1;
        if (isClicked.current) {
          dotScale = 1.4;
        } else if (isHovering.current) {
          dotScale = 0.4;
        }
        dotRef.current.style.transform = `translate(${target.current.x - 4}px, ${target.current.y - 4}px) scale(${dotScale})`;
      }

      if (ringRef.current) {
        let ringScale = 1 + stretch * 0.25;
        if (isClicked.current) {
          ringScale = 0.7;
        } else if (isHovering.current) {
          ringScale = 1.8;
        }
        ringRef.current.style.transform = `translate(${pos.current.x - 18}px, ${pos.current.y - 18}px) rotate(${angle}deg) scale(${ringScale})`;
        ringRef.current.style.backgroundColor = isHovering.current ? "rgba(255, 255, 255, 0.15)" : "transparent";
      }
    };

    // The loop only runs while the ring is still catching up with the pointer.
    // Once it has settled it stops, and any pointer activity wakes it again —
    // identical motion, but no 60 fps work while the mouse is idle.
    const animate = () => {
      render();
      if (Math.abs(vel.current.x) < 0.1 && Math.abs(vel.current.y) < 0.1) {
        running = false;
        return;
      }
      raf = requestAnimationFrame(animate);
    };

    const wake = () => {
      if (running) return;
      running = true;
      raf = requestAnimationFrame(animate);
    };

    const onMove = (e: MouseEvent) => {
      target.current = { x: e.clientX, y: e.clientY };
      wake();
    };

    const onOver = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (
        t.tagName === "A" ||
        t.tagName === "BUTTON" ||
        t.closest("a") ||
        t.closest("button") ||
        t.classList.contains("cursor-pointer")
      ) {
        isHovering.current = true;
        wake();
      }
    };

    const onOut = () => {
      isHovering.current = false;
      wake();
    };

    const onMouseDown = () => {
      isClicked.current = true;
      wake();
    };

    const onMouseUp = () => {
      isClicked.current = false;
      wake();
    };

    window.addEventListener("mousemove", onMove);
    document.addEventListener("mouseover", onOver);
    document.addEventListener("mouseout", onOut);
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    wake();

    return () => {
      cancelAnimationFrame(raf);
      running = false;
      window.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("mouseout", onOut);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [enabled]);

  if (!enabled) {
    return null;
  }

  return (
    <>
      <div
        ref={dotRef}
        className="fixed top-0 left-0 w-2 h-2 rounded-full pointer-events-none z-[9999] bg-white mix-blend-difference"
        style={{
          willChange: "transform",
        }}
      />
      <div
        ref={ringRef}
        className="fixed top-0 left-0 w-9 h-9 rounded-full pointer-events-none z-[9998] border border-white mix-blend-difference transition-colors duration-300"
        style={{
          willChange: "transform",
        }}
      />
    </>
  );
}
