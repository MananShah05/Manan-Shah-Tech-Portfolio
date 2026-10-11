/**
 * Low-end device detection and animation-loop helpers.
 *
 * Plain browser utilities (no React) so they can run before the first render.
 * `PerformanceProvider` combines them into the app-wide `lowPower` /
 * `reducedEffects` flags.
 */

export type PerfOverride = "lite" | "full" | null;

const OVERRIDE_KEY = "perf-mode";
const AUTO_LITE_KEY = "perf-auto-lite";

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Manual override for testing or for a device the heuristics misjudge.
 * `?perf=lite` / `?perf=full` force a mode (remembered on this device),
 * `?perf=auto` clears the override and any automatic downgrade.
 */
export function readPerfOverride(): PerfOverride {
  try {
    const param = new URLSearchParams(window.location.search).get("perf");
    if (param === "lite" || param === "full") {
      localStorage.setItem(OVERRIDE_KEY, param);
      return param;
    }
    if (param === "auto") {
      localStorage.removeItem(OVERRIDE_KEY);
      sessionStorage.removeItem(AUTO_LITE_KEY);
      return null;
    }
    const stored = localStorage.getItem(OVERRIDE_KEY);
    return stored === "lite" || stored === "full" ? stored : null;
  } catch {
    return null;
  }
}

/** True when a sustained frame-rate drop already downgraded this session. */
export function readAutoLite(): boolean {
  try {
    return sessionStorage.getItem(AUTO_LITE_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberAutoLite(): void {
  try {
    sessionStorage.setItem(AUTO_LITE_KEY, "1");
  } catch {
    /* storage unavailable — the in-memory flag still applies */
  }
}

interface NavigatorHints extends Navigator {
  /** Chromium only: RAM in GiB, rounded down to a power of two and capped at 8. */
  deviceMemory?: number;
  connection?: { saveData?: boolean };
}

/**
 * Static hardware hints for a weak device: few CPU threads, little RAM, or the
 * browser's data-saver switch.
 *
 * WebKit clamps `hardwareConcurrency` (every iPhone reports 4), so the CPU hint
 * is ignored there and the GPU probe / frame-rate monitor decide instead.
 * Phones report 4 GiB for anything between 4 and 7 GiB, so only <= 2 GiB counts
 * as low memory on mobile.
 */
export function detectLowEndHardware(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as NavigatorHints;
  const ua = nav.userAgent || "";

  const isIOS =
    /iPad|iPhone|iPod/.test(ua) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid;
  const isWebKitSafari =
    isIOS || (/Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android/.test(ua));

  const cores = nav.hardwareConcurrency;
  const memory = nav.deviceMemory;

  const lowCpu = !isWebKitSafari && typeof cores === "number" && cores > 0 && cores <= 4;
  const lowMemory =
    typeof memory === "number" && memory > 0 && (memory <= 2 || (!isMobile && memory <= 4));
  const saveData = nav.connection?.saveData === true;

  return lowCpu || lowMemory || saveData;
}

/**
 * Drives `frame` with requestAnimationFrame only while `el` is on (or near)
 * the screen and the tab is visible, so offscreen canvases stop costing
 * CPU/GPU. Returns a cleanup function.
 */
export function runWhileVisible(
  el: Element,
  frame: FrameRequestCallback,
  rootMargin = "100px"
): () => void {
  let raf = 0;
  let running = false;
  let onScreen = typeof IntersectionObserver === "undefined";

  const loop: FrameRequestCallback = (time) => {
    raf = requestAnimationFrame(loop);
    frame(time);
  };

  const sync = () => {
    const shouldRun = onScreen && document.visibilityState !== "hidden";
    if (shouldRun && !running) {
      running = true;
      raf = requestAnimationFrame(loop);
    } else if (!shouldRun && running) {
      running = false;
      cancelAnimationFrame(raf);
    }
  };

  let observer: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(
      (entries) => {
        onScreen = entries[entries.length - 1]?.isIntersecting ?? false;
        sync();
      },
      { rootMargin }
    );
    observer.observe(el);
  }
  document.addEventListener("visibilitychange", sync);
  sync();

  return () => {
    observer?.disconnect();
    document.removeEventListener("visibilitychange", sync);
    running = false;
    cancelAnimationFrame(raf);
  };
}

/**
 * Calls `onSustainedLowFps` once when the frame rate stays below `minFps` for
 * `seconds` consecutive one-second windows while the tab is visible.
 * Returns a cleanup function.
 */
export function monitorFrameRate(
  onSustainedLowFps: () => void,
  { minFps = 30, seconds = 3 }: { minFps?: number; seconds?: number } = {}
): () => void {
  let raf = 0;
  let frames = 0;
  let windowStart = performance.now();
  let lowWindows = 0;
  let stopped = false;

  const reset = () => {
    frames = 0;
    lowWindows = 0;
    windowStart = performance.now();
  };

  const tick = (now: number) => {
    if (stopped) return;
    frames++;
    const elapsed = now - windowStart;
    if (elapsed >= 1000) {
      const fps = (frames * 1000) / elapsed;
      lowWindows = fps < minFps ? lowWindows + 1 : 0;
      frames = 0;
      windowStart = now;
      if (lowWindows >= seconds) {
        stopped = true;
        onSustainedLowFps();
        return;
      }
    }
    raf = requestAnimationFrame(tick);
  };

  // rAF pauses in background tabs; restart the measurement when we come back.
  const onVisibility = () => {
    if (document.visibilityState === "visible") reset();
  };
  document.addEventListener("visibilitychange", onVisibility);
  raf = requestAnimationFrame(tick);

  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

/** Frees a WebGL context right away instead of waiting for garbage collection. */
export function releaseWebGLContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined
): void {
  try {
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    /* context already lost */
  }
}
