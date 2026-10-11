import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import type { FileShareTheme } from "./theme";

interface DialogProps {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  theme: FileShareTheme;
  children: ReactNode;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog: focus moves in on open (to `[data-autofocus]` or the first
 * control), Tab stays inside, Escape or the backdrop closes it, and focus
 * returns to whatever opened it.
 */
export function Dialog({ title, description, onClose, theme, children }: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const focusables = () => Array.from(panel?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const initial = panel?.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0];
    initial?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[300] flex items-end sm:items-center justify-center p-0 sm:p-6"
      data-lenis-prevent="true"
    >
      <div
        className="absolute inset-0 bg-black/45"
        aria-hidden="true"
        onClick={() => onCloseRef.current()}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={`relative w-full sm:max-w-md max-h-[90vh] overflow-y-auto ${theme.radius} ${theme.border} border-(--glass-border) p-6 shadow-2xl`}
        style={{ backgroundColor: "var(--bg)", color: "var(--fg)" }}
      >
        <div className="flex items-start justify-between gap-4 mb-4">
          <h2 id={titleId} className={`${theme.heading} text-2xl leading-tight break-words min-w-0`}>
            {title}
          </h2>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            aria-label="Close"
            className={`shrink-0 h-10 w-10 -mr-2 -mt-1 inline-flex items-center justify-center ${theme.control} text-(--fg-muted) hover:text-(--fg) hover:bg-(--fg)/5 transition-colors cursor-pointer`}
          >
            <X size={18} />
          </button>
        </div>
        {description && (
          <div id={descriptionId} className="text-sm text-(--fg-muted) mb-5 leading-relaxed">
            {description}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
