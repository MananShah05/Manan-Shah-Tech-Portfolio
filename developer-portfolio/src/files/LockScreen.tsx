import { useId, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, Loader2, Lock, LockOpen, TriangleAlert } from "lucide-react";
import { FileShareError, isFileShareConfigured, signIn } from "./fileShareClient";
import type { FileShareTheme } from "./theme";
import { cn } from "@/utils/cn";
import { fieldLabel, iconButton, panel, primaryButton, primaryStyle, textInput } from "./ui";

interface LockScreenProps {
  theme: FileShareTheme;
  /** Shown above the form, e.g. after an inactivity lock. */
  notice?: string;
  onUnlocked: (email: string) => void;
}

export function LockScreen({ theme, notice, onUnlocked }: LockScreenProps) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const passwordId = useId();
  const errorId = useId();
  const hintId = useId();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { email: unlockedEmail } = await signIn(password);
      setPassword("");
      onUnlocked(unlockedEmail);
    } catch (err) {
      setError(err instanceof FileShareError ? err.message : "Something went wrong. Try again.");
      setBusy(false);
      passwordRef.current?.focus();
      passwordRef.current?.select();
    }
  };

  return (
    <section className="w-full max-w-md mx-auto px-4 sm:px-6 py-12 sm:py-20" aria-labelledby="fs-lock-title">
      <div className={`${panel(theme)} p-6 sm:p-8 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.35)]`}>
        <div
          className={`w-12 h-12 ${theme.control} flex items-center justify-center mb-6`}
          style={{ backgroundColor: "var(--accent-glow)", color: "var(--accent)" }}
          aria-hidden="true"
        >
          <Lock size={22} />
        </div>

        <p className={`${theme.label} text-(--fg-subtle) mb-2`}>Private · Owner only</p>
        <h1 id="fs-lock-title" className={`${theme.heading} text-3xl sm:text-4xl leading-tight mb-3`}>
          File share
        </h1>
        <p className="text-sm text-(--fg-muted) leading-relaxed mb-6" id={hintId}>
          Enter the password to upload, download and share files between your devices.
        </p>

        {notice && (
          <p
            className={`mb-5 text-sm px-4 py-3 ${theme.control} ${theme.border} border-(--glass-border)`}
            style={{ color: "var(--fg-muted)" }}
          >
            {notice}
          </p>
        )}

        {!isFileShareConfigured ? (
          <div
            role="alert"
            className={`flex gap-3 text-sm px-4 py-3 ${theme.control} ${theme.border}`}
            style={{ borderColor: theme.danger, color: theme.danger }}
          >
            <TriangleAlert size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              File sharing isn't configured on this build. Add the Supabase environment variables
              and redeploy.
            </span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor={passwordId} className={fieldLabel(theme)}>
                Password
              </label>
              <div className="relative">
                <input
                  ref={passwordRef}
                  id={passwordId}
                  type={showPassword ? "text" : "password"}
                  name="password"
                  autoComplete="current-password"
                  required
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : hintId}
                  className={cn(textInput(theme), "pr-12")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className={`${iconButton(theme)} absolute right-0.5 top-1/2 -translate-y-1/2`}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            {error && (
              <p
                id={errorId}
                role="alert"
                className="flex items-start gap-2 text-sm font-medium"
                style={{ color: theme.danger }}
              >
                <TriangleAlert size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy || !password}
              className={`${primaryButton(theme)} w-full`}
              style={primaryStyle(theme)}
            >
              {busy ? (
                <>
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  Unlocking…
                </>
              ) : (
                <>
                  <LockOpen size={16} aria-hidden="true" />
                  Unlock
                </>
              )}
            </button>
          </form>
        )}

        <p className="mt-6 text-xs text-(--fg-subtle) leading-relaxed">
          Only the site owner can open this area. The session ends when you close this tab, lock
          it, or leave it idle for 30 minutes.
        </p>
      </div>
    </section>
  );
}
