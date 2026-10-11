import { useSyncExternalStore } from "react";

/**
 * Tiny hash route for the private file-sharing tab: `/#/files`.
 * A hash (not a path) so it works on any static host without rewrite rules,
 * and so the portfolio's in-page anchors (#about, #projects…) keep working.
 */
export const FILES_HASH = "#/files";

export function isFilesRoute(): boolean {
  if (typeof window === "undefined") return false;
  const { hash } = window.location;
  return hash === FILES_HASH || hash.startsWith(`${FILES_HASH}/`);
}

const listeners = new Set<() => void>();
let wasFiles = isFilesRoute();
/** Opened from inside the portfolio (so "back" can simply pop history). */
let enteredFromPortfolio = false;
/** Portfolio scroll position to restore after leaving the tab. */
let portfolioScrollY = 0;

function handleLocationChange() {
  const nowFiles = isFilesRoute();
  if (nowFiles && !wasFiles) {
    // The browser finds no element for "#/files", so the page hasn't scrolled yet.
    portfolioScrollY = window.scrollY;
    enteredFromPortfolio = true;
  }
  wasFiles = nowFiles;
  listeners.forEach((listener) => listener());
}

if (typeof window !== "undefined") {
  window.addEventListener("hashchange", handleLocationChange);
  window.addEventListener("popstate", handleLocationChange);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while the file-sharing tab is open. */
export function useFilesRoute(): boolean {
  return useSyncExternalStore(subscribe, isFilesRoute, () => false);
}

/** Leave the file tab and return to the portfolio. */
export function leaveFiles(): void {
  if (!isFilesRoute()) return;
  if (enteredFromPortfolio && window.history.length > 1) {
    window.history.back();
    return;
  }
  // Landed directly on /#/files: swap the URL for the plain portfolio one.
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  handleLocationChange();
}

/** Scroll position the portfolio had when the tab was opened (0 if opened directly). */
export function takePortfolioScroll(): number {
  const y = portfolioScrollY;
  portfolioScrollY = 0;
  return y;
}
