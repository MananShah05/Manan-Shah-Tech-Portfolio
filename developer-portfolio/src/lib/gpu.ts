import { getGPUTier } from "detect-gpu";
import { releaseWebGLContext } from "./perf";

export type GPUTier = "pending" | "high" | "low" | "unknown";

export interface GPUProbe {
  /** Same mapping the 3D scenes have always used: detect-gpu tier 0–1 → "low". */
  tier: Exclude<GPUTier, "pending">;
  /**
   * True only when detect-gpu positively identified a weak, blocklisted, or
   * missing GPU. Its generic FALLBACK answer (unknown GPU / benchmark fetch
   * failed) doesn't count as weak.
   */
  weak: boolean;
}

let probe: Promise<GPUProbe> | null = null;

/**
 * Runs detect-gpu once per page load. It needs a WebGL context and benchmark
 * data from a CDN, so every caller shares the same result, and the probe
 * context is released as soon as it's done.
 */
export function probeGPU(): Promise<GPUProbe> {
  if (!probe) {
    probe = (async (): Promise<GPUProbe> => {
      let gl: WebGLRenderingContext | null = null;
      try {
        gl = document.createElement("canvas").getContext("webgl", {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
        });
        const result = await getGPUTier({
          ...(gl ? { glContext: gl } : {}),
          // Self-hosted copy of detect-gpu's benchmark data (public/detect-gpu-benchmarks,
          // copied from node_modules/detect-gpu/dist/benchmarks — refresh it when
          // upgrading detect-gpu). Avoids a third-party CDN request on every visit.
          benchmarksURL: `${import.meta.env.BASE_URL}detect-gpu-benchmarks`,
        });
        return {
          tier: result.tier >= 2 ? "high" : "low",
          weak: result.tier <= 1 && result.type !== "FALLBACK",
        };
      } catch (err) {
        console.warn("GPU detection failed, using fallback:", err);
        return { tier: "unknown", weak: false };
      } finally {
        releaseWebGLContext(gl);
      }
    })();
  }
  return probe;
}
