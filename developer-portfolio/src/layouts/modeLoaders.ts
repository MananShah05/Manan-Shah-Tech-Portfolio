import type { ComponentType } from "react";
import type { PortfolioMode } from "../hooks/usePortfolioMode";

type LayoutModule = { default: ComponentType };

/**
 * Each lens is its own chunk, so visitors only download and parse the lens
 * they're looking at (the creative lens alone pulls in R3F, drei,
 * postprocessing and Lottie).
 */
export const modeLoaders: Record<PortfolioMode, () => Promise<LayoutModule>> = {
  swe: () => import("./SweLayout"),
  quant: () => import("../components/quant/QuantLayout"),
  creative: () => import("./CreativeLayout"),
};

const pending = new Map<PortfolioMode, Promise<LayoutModule>>();

/**
 * Starts loading a lens chunk ahead of time (idempotent). Resolves when the
 * chunk is ready; never rejects, so callers can simply await it.
 */
export function prefetchMode(mode: PortfolioMode): Promise<unknown> {
  let promise = pending.get(mode);
  if (!promise) {
    promise = modeLoaders[mode]();
    pending.set(mode, promise);
    // Allow a retry later if the network hiccuped.
    promise.catch(() => pending.delete(mode));
  }
  return promise.catch(() => undefined);
}
