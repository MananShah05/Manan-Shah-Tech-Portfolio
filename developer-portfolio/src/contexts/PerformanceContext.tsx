import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePhoneLayout } from "../hooks/usePhoneLayout";
import { MotionConfig } from "framer-motion";
import {
  REDUCED_MOTION_QUERY,
  detectLowEndHardware,
  monitorFrameRate,
  readAutoLite,
  readPerfOverride,
  rememberAutoLite,
} from "@/lib/perf";
import { probeGPU, type GPUTier } from "@/lib/gpu";

interface PerformanceContextValue {
  /**
   * Weak device: few CPU threads / little RAM, a weak GPU, data-saver, a
   * sustained frame-rate drop, or `?perf=lite`. Drives the `html.perf-lite`
   * CSS (no live backdrop blurs).
   */
  lowPower: boolean;
  /**
   * `lowPower` OR the OS "reduce motion" setting. Continuous effects (WebGL
   * loops, particle fields, custom cursor, smooth scroll, transform
   * animations) switch to static presentations.
   */
  reducedEffects: boolean;
  /** GPU class from detect-gpu; "pending" until the probe settles. */
  gpuTier: GPUTier;
}

const PerformanceContext = createContext<PerformanceContextValue>({
  lowPower: false,
  reducedEffects: false,
  gpuTier: "unknown",
});

/** Stop waiting on the GPU probe (it fetches benchmark data) after this long. */
const GPU_PROBE_TIMEOUT_MS = 5000;
/** Let the first render/mount settle before judging the frame rate. */
const FPS_MONITOR_DELAY_MS = 3000;

function readReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.(REDUCED_MOTION_QUERY).matches === true;
}

export function PerformanceProvider({ children }: { children: ReactNode }) {
  const phone = usePhoneLayout();
  const [override] = useState(readPerfOverride);
  const [hardwareLow] = useState(detectLowEndHardware);
  const [reducedMotion, setReducedMotion] = useState(readReducedMotion);
  const [fpsLow, setFpsLow] = useState(readAutoLite);
  const [gpu, setGpu] = useState<{ tier: GPUTier; weak: boolean }>({
    tier: "pending",
    weak: false,
  });

  // The reduced-motion preference can change while the page is open.
  useEffect(() => {
    const mq = window.matchMedia?.(REDUCED_MOTION_QUERY);
    if (!mq?.addEventListener) return;
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // One shared GPU probe, with a timeout so a slow network can't hold effects back.
  useEffect(() => {
    if (phone && override !== "full") return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) setGpu((g) => (g.tier === "pending" ? { tier: "unknown", weak: false } : g));
    }, GPU_PROBE_TIMEOUT_MS);
    probeGPU().then((result) => {
      if (active) setGpu(result);
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [phone, override]);

  const lowPower =
    override === "lite" || (override !== "full" && (phone || hardwareLow || gpu.weak || fpsLow));
  const reducedEffects = lowPower || reducedMotion;

  // Safety net for devices the static hints miss: a sustained < 30 fps
  // switches to lite for the rest of the session.
  useEffect(() => {
    if (lowPower || override === "full") return;
    let stop: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      stop = monitorFrameRate(() => {
        rememberAutoLite();
        setFpsLow(true);
      });
    }, FPS_MONITOR_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      stop?.();
    };
  }, [lowPower, override]);

  // Before paint, so blurs never flash on for a frame on weak devices.
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("perf-lite", lowPower);
  }, [lowPower]);

  const value = useMemo(
    () => ({ lowPower, reducedEffects, gpuTier: gpu.tier }),
    [lowPower, reducedEffects, gpu.tier]
  );

  return (
    <PerformanceContext.Provider value={value}>
      {/* "always" makes every framer-motion transform/size animation (incl.
          infinite loops) resolve instantly; opacity/colour fades still run. */}
      <MotionConfig reducedMotion={reducedEffects ? "always" : "never"}>{children}</MotionConfig>
    </PerformanceContext.Provider>
  );
}

export function usePerformance(): PerformanceContextValue {
  return useContext(PerformanceContext);
}
