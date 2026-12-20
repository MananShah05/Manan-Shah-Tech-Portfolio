import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { ThemeProvider } from "./contexts/ThemeContext";
import { usePerformance } from "./contexts/PerformanceContext";
import CinematicOpener from "./components/CinematicOpener";
import { usePhoneLayout } from "./hooks/usePhoneLayout";
import CustomCursor from "./components/CustomCursor";
import ScrollProgress from "./components/ScrollProgress";
import AmbientBackground from "./components/AmbientBackground";

// Portfolio Merge & Cinematic Transition Imports
import { PortfolioProvider, usePortfolioMode, MODE_ORDER } from "./hooks/usePortfolioMode";
import { PortfolioShell } from "./components/PortfolioShell";
import { ModeTransition } from "./components/ModeTransition";
import { ModeGateway } from "./components/ModeGateway";
import { PersistentModeSwitcher } from "./components/PersistentModeSwitcher";
import ModeGuidance from "./components/ModeGuidance";
import { modeLoaders, prefetchMode } from "./layouts/modeLoaders";
import { isFilesRoute, takePortfolioScroll, useFilesRoute } from "./lib/filesRoute";

// Each lens is its own chunk (see layouts/modeLoaders.ts).
const SweLayout = lazy(modeLoaders.swe);
const QuantLayout = lazy(modeLoaders.quant);
const CreativeLayout = lazy(modeLoaders.creative);
// Private file-sharing tab (/#/files): only downloaded when opened.
const FileShareApp = lazy(() => import("./files/FileShareApp"));

/** Delay before idle-prefetching the other lenses on capable devices. */
const PREFETCH_OTHER_LENSES_MS = 4000;

function AppContent() {
  const { mode, hasEntered } = usePortfolioMode();
  const { lowPower } = usePerformance();
  const phone = usePhoneLayout();
  const filesOpen = useFilesRoute();
  // A direct visit to /#/files goes straight to the tool, without the intro.
  const [showOpener, setShowOpener] = useState(() => !phone && !isFilesRoute());

  // Coming back from the file tab: return to where the visitor was.
  const filesWasOpen = useRef(filesOpen);
  useEffect(() => {
    if (filesWasOpen.current && !filesOpen) {
      const y = takePortfolioScroll();
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
    filesWasOpen.current = filesOpen;
  }, [filesOpen]);

  // Load the lens the visitor will most likely see while the opener plays.
  useEffect(() => {
    if (!filesOpen && (!phone || hasEntered)) void prefetchMode(mode);
  }, [mode, filesOpen, phone, hasEntered]);

  // Capable devices fetch the other lenses once idle so switching stays
  // instant. Low-power devices skip this to save memory and data; a switch
  // there loads the lens behind the transition cover instead.
  useEffect(() => {
    if (phone || showOpener || !hasEntered || lowPower || filesOpen) return;
    let idleId: number | undefined;
    const prefetchAll = () => MODE_ORDER.forEach((m) => void prefetchMode(m));
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(prefetchAll, { timeout: 5000 });
      } else {
        prefetchAll();
      }
    }, PREFETCH_OTHER_LENSES_MS);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
    };
  }, [showOpener, hasEntered, lowPower, filesOpen, phone]);

  return (
    <div
      className="relative min-h-screen selection:bg-(--selection-bg)"
      style={{
        backgroundColor: "var(--bg)",
        color: "var(--fg)",
      }}
    >
      {showOpener && !filesOpen && <CinematicOpener onComplete={() => setShowOpener(false)} />}
      <CustomCursor />
      <AmbientBackground />
      {!filesOpen && (!phone || hasEntered) && <ScrollProgress />}

      {/* Clean mode-switch dip overlay */}
      <ModeTransition />

      {filesOpen ? (
        <Suspense fallback={<div className="min-h-screen" aria-busy="true" />}>
          <FileShareApp />
        </Suspense>
      ) : (
        <>
          {!showOpener && !hasEntered && <ModeGateway />}

          {!showOpener && hasEntered && (
            <>
              <PortfolioShell
                swePortfolio={<SweLayout />}
                quantPortfolio={<QuantLayout />}
                creativePortfolio={<CreativeLayout />}
              />
              <PersistentModeSwitcher />
              <ModeGuidance />
            </>
          )}
        </>
      )}
    </div>
  );
}

export default function App() {
  return (
    <PortfolioProvider>
      <ThemeProvider>
        <AppContent />
      </ThemeProvider>
    </PortfolioProvider>
  );
}
