import { usePerformance } from "../contexts/PerformanceContext";

// RULE 2: Performance gates (non-negotiable)
// GPU tier 0-1 (mobile/low) -> static fallback, tier 2+ -> R3F canvas.
// Detection runs once per page in PerformanceProvider (src/lib/gpu.ts);
// this hook just reads the shared result.
export function useGPUTier(): "high" | "low" | "unknown" {
  const { gpuTier } = usePerformance();
  return gpuTier === "pending" ? "unknown" : gpuTier;
}
