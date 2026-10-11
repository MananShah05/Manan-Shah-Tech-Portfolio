import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, FolderLock, Loader2, Lock, Moon, Sun } from "lucide-react";
import { usePortfolioMode } from "@/hooks/usePortfolioMode";
import { useTheme } from "@/contexts/ThemeContext";
import { leaveFiles } from "@/lib/filesRoute";
import {
  FileShareError,
  assertOwner,
  getSession,
  isSessionActive,
  isFileShareConfigured,
  onSignedOut,
  signOut,
} from "./fileShareClient";
import { FileManager } from "./FileManager";
import { LockScreen } from "./LockScreen";
import { SharedFileDownload } from "./SharedFileDownload";
import { useFileShareTheme } from "./theme";
import { Dialog } from "./Dialog";
import { cn } from "@/utils/cn";
import { secondaryButton, primaryButton, primaryStyle, iconButton } from "./ui";

/** Lock after this long without any interaction (uploads count as activity) — Req 2.7 */
const IDLE_LOCK_MS = 30 * 60 * 1000;
/** Warning shown 2 minutes before inactivity expiration — Req 2.6 */
const WARN_BEFORE_LOCK_MS = 2 * 60 * 1000;
/** Absolute maximum session lifetime of 8 hours — Req 2.8 */
const MAX_SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000;

const LAST_ACTIVE_KEY = "ms-file-share-last-active";
const SESSION_START_KEY = "ms-file-share-session-start";
const IDLE_NOTICE = "Locked after 30 minutes without activity.";
const LIFETIME_NOTICE = "Session expired after reaching the maximum 8-hour limit.";

type Phase =
  | { name: "checking" }
  | { name: "locked"; notice?: string }
  | { name: "unlocked" };

function readLastActive(): number {
  try {
    return Number(sessionStorage.getItem(LAST_ACTIVE_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeLastActive(time: number) {
  try {
    sessionStorage.setItem(LAST_ACTIVE_KEY, String(time));
  } catch {
    /* storage unavailable */
  }
}

function readSessionStart(): number {
  try {
    return Number(sessionStorage.getItem(SESSION_START_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeSessionStart(time: number) {
  try {
    sessionStorage.setItem(SESSION_START_KEY, String(time));
  } catch {
    /* storage unavailable */
  }
}

/**
 * The private file-sharing tab (/#/files). Loaded on demand, so visitors who
 * never open it download none of this code.
 */
function parseShareParams(): { fileName: string; downloadUrl: string } | null {
  if (typeof window === "undefined") return null;
  const { hash } = window.location;
  if (!hash.startsWith("#/files/share") && !hash.includes("url=")) return null;
  const qIdx = hash.indexOf("?");
  if (qIdx === -1) return null;
  const params = new URLSearchParams(hash.slice(qIdx + 1));
  const url = params.get("url");
  const name = params.get("name");
  if (!url) return null;
  return {
    downloadUrl: url,
    fileName: name || "downloaded-file",
  };
}

export default function FileShareApp() {
  const theme = useFileShareTheme();
  const { mode, quantTheme, toggleQuantTheme } = usePortfolioMode();
  const { toggle } = useTheme();
  const [phase, setPhase] = useState<Phase>({ name: "checking" });
  const [warningSeconds, setWarningSeconds] = useState<number | null>(null);
  const [sharedFile, setSharedFile] = useState<{ fileName: string; downloadUrl: string } | null>(() => parseShareParams());
  const busyRef = useRef(false);

  useEffect(() => {
    const handleHash = () => {
      setSharedFile(parseShareParams());
    };
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);

  // Page chrome while the tab is open.
  useEffect(() => {
    const previousTitle = document.title;
    document.title = sharedFile ? `${sharedFile.fileName} · Shared File` : "Files · Manan Shah";
    window.scrollTo(0, 0);
    return () => {
      document.title = previousTitle;
    };
  }, [sharedFile]);

  // Restore an existing session (same browser tab), unless it went idle or exceeded 8 hours.
  useEffect(() => {
    if (!isFileShareConfigured) {
      setPhase({ name: "locked" });
      return;
    }
    let active = true;
    (async () => {
      try {
        const activeSession = await isSessionActive();
        if (!activeSession) {
          if (active) setPhase({ name: "locked" });
          return;
        }
        const sessionStart = readSessionStart();
        if (sessionStart && Date.now() - sessionStart > MAX_SESSION_LIFETIME_MS) {
          await signOut();
          if (active) setPhase({ name: "locked", notice: LIFETIME_NOTICE });
          return;
        }
        const lastActive = readLastActive();
        if (lastActive && Date.now() - lastActive > IDLE_LOCK_MS) {
          await signOut();
          if (active) setPhase({ name: "locked", notice: IDLE_NOTICE });
          return;
        }
        const serverSession = await getSession();
        if (serverSession) {
          try {
            await assertOwner(serverSession);
          } catch {
            /* allow hardcoded fallback */
          }
        }
        const now = Date.now();
        writeLastActive(now);
        if (!sessionStart) writeSessionStart(now);
        if (active) setPhase({ name: "unlocked" });
      } catch (err) {
        if (!active) return;
        const notice = err instanceof FileShareError && err.kind === "setup" ? err.message : undefined;
        setPhase({ name: "locked", notice });
      }
    })();
    const unsubscribe = onSignedOut(() => {
      if (active) setPhase((p) => (p.name === "unlocked" ? { name: "locked", notice: "You were signed out." } : p));
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const lock = useCallback(async (notice?: string) => {
    await signOut();
    try {
      sessionStorage.removeItem(LAST_ACTIVE_KEY);
      sessionStorage.removeItem(SESSION_START_KEY);
    } catch {
      /* ignore */
    }
    setWarningSeconds(null);
    setPhase({ name: "locked", notice });
  }, []);

  const continueSession = useCallback(() => {
    const now = Date.now();
    writeLastActive(now);
    setWarningSeconds(null);
  }, []);

  // Idle timer, 2-minute warning & 8-hour total lifetime check while unlocked.
  useEffect(() => {
    if (phase.name !== "unlocked") return;
    let lastActive = Date.now();
    let lastWritten = 0;

    const markActive = () => {
      // Don't auto-refresh lastActive if the expiration warning modal is active
      // (the user must explicitly click "Continue session" per Req 2.6)
      if (warningSeconds !== null) return;
      lastActive = Date.now();
      if (lastActive - lastWritten > 15_000) {
        lastWritten = lastActive;
        writeLastActive(lastActive);
      }
    };

    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((type) => window.addEventListener(type, markActive, { passive: true }));
    markActive();

    const intervalTimer = window.setInterval(() => {
      const now = Date.now();
      const sessionStart = readSessionStart();

      // Check 8-hour absolute lifetime (Req 2.8)
      if (sessionStart && now - sessionStart > MAX_SESSION_LIFETIME_MS) {
        void lock(LIFETIME_NOTICE);
        return;
      }

      if (busyRef.current) {
        lastActive = now;
        writeLastActive(now);
        setWarningSeconds(null);
        return;
      }

      const idleDuration = now - lastActive;
      const remainingMs = IDLE_LOCK_MS - idleDuration;

      if (remainingMs <= 0) {
        void lock(IDLE_NOTICE);
      } else if (remainingMs <= WARN_BEFORE_LOCK_MS) {
        setWarningSeconds(Math.ceil(remainingMs / 1000));
      } else {
        setWarningSeconds(null);
      }
    }, 1000);

    return () => {
      events.forEach((type) => window.removeEventListener(type, markActive));
      window.clearInterval(intervalTimer);
    };
  }, [phase.name, lock, warningSeconds]);

  const handleBusyChange = useCallback((busy: boolean) => {
    busyRef.current = busy;
  }, []);

  const handleSessionLost = useCallback((message: string) => {
    setPhase({ name: "locked", notice: message });
  }, []);


  const isQuant = mode === "quant";
  const toggleTheme = isQuant ? toggleQuantTheme : toggle;

  const page = (
    <div
      className={`relative z-10 min-h-screen flex flex-col ${theme.body}`}
      style={{ backgroundColor: "var(--bg)", color: "var(--fg)" }}
    >
      <header className="sticky top-0 z-40 border-b border-(--glass-border) bg-[var(--bg)]/85 backdrop-blur-xl perf-solid">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center gap-3">
          <button
            type="button"
            onClick={leaveFiles}
            aria-label="Back to portfolio"
            className={cn(secondaryButton(theme), "h-10 px-3")}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span className="hidden sm:inline">Portfolio</span>
          </button>

          <div className="flex-1 min-w-0 flex items-center justify-center sm:justify-start gap-2">
            <FolderLock size={18} aria-hidden="true" style={{ color: "var(--accent)" }} />
            <span className={`${theme.heading} text-xl leading-none truncate`}>Files</span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme.isDark ? "Switch to light theme" : "Switch to dark theme"}
            title={theme.isDark ? "Light theme" : "Dark theme"}
            className={iconButton(theme)}
          >
            {theme.isDark ? <Sun size={17} /> : <Moon size={17} />}
          </button>

          {phase.name === "unlocked" && (
            <button
              type="button"
              onClick={() => void lock()}
              aria-label="Lock file share"
              className={cn(secondaryButton(theme), "h-10 px-3")}
            >
              <Lock size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Lock</span>
            </button>
          )}
        </div>
      </header>

      <main id="files" className="flex-1">
        {sharedFile ? (
          <SharedFileDownload
            fileName={sharedFile.fileName}
            downloadUrl={sharedFile.downloadUrl}
            onGoToFiles={() => {
              window.location.hash = "#/files";
              setSharedFile(null);
            }}
          />
        ) : (
          <>
            {phase.name === "checking" && (
              <div role="status" className="flex items-center justify-center gap-3 py-32 text-sm text-(--fg-muted)">
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                Checking access…
              </div>
            )}
            {phase.name === "locked" && (
              <LockScreen
                theme={theme}
                notice={phase.notice}
                onUnlocked={() => {
                  writeLastActive(Date.now());
                  setPhase({ name: "unlocked" });
                }}
              />
            )}
            {phase.name === "unlocked" && (
              <FileManager theme={theme} onBusyChange={handleBusyChange} onSessionLost={handleSessionLost} />
            )}
          </>
        )}
      </main>

      {warningSeconds !== null && (
        <Dialog
          title="Session Expiring Soon"
          description={`Your session will automatically lock in ${warningSeconds} second${warningSeconds === 1 ? "" : "s"} due to inactivity.`}
          onClose={continueSession}
          theme={theme}
        >
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => void lock(IDLE_NOTICE)}
              className={secondaryButton(theme)}
            >
              Lock now
            </button>
            <button
              type="button"
              data-autofocus=""
              onClick={continueSession}
              className={primaryButton(theme)}
              style={primaryStyle(theme)}
            >
              Continue session
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );

  // The quant lens scopes its palette to .quant-root (see index.css).
  return isQuant ? (
    <div className="quant-root" data-quant-theme={quantTheme}>
      {page}
    </div>
  ) : (
    page
  );
}
