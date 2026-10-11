import { usePortfolioMode, type PortfolioMode } from "@/hooks/usePortfolioMode";
import { useTheme } from "@/contexts/ThemeContext";

/**
 * Per-lens styling for the file tab, so it reads as part of whichever lens
 * the visitor is in. Colours always come from the lens's CSS tokens.
 */
export interface FileShareTheme {
  mode: PortfolioMode;
  isDark: boolean;
  /** Headings (serif for SWE/quant, display caps for creative). */
  heading: string;
  /** Mono micro-labels. */
  label: string;
  /** Body font override (creative uses Inter). */
  body: string;
  /** Panels and cards. */
  radius: string;
  /** Inputs and buttons. */
  control: string;
  /** Border weight (creative uses heavy 2px rules). */
  border: string;
  /** Button label styling. */
  buttonText: string;
  /** Text colour on the accent fill (chosen for AA contrast in every lens/theme). */
  onAccent: string;
  /** Destructive actions and error text. */
  danger: string;
}

const danger = (dark: boolean) => (dark ? "#fb7185" : "#be123c");

export function useFileShareTheme(): FileShareTheme {
  const { mode, quantTheme } = usePortfolioMode();
  const { isDark } = useTheme();

  if (mode === "creative") {
    return {
      mode,
      isDark,
      heading: "font-display font-bold uppercase tracking-tighter",
      label: "font-mono text-[10px] uppercase tracking-widest",
      body: "font-body",
      radius: "rounded-none",
      control: "rounded-none",
      border: "border-2",
      buttonText: "text-xs font-bold uppercase tracking-tighter",
      onAccent: "var(--color-accent-ink)",
      danger: danger(isDark),
    };
  }

  if (mode === "quant") {
    const dark = quantTheme === "dark";
    return {
      mode,
      isDark: dark,
      heading: "font-serif tracking-tight",
      label: "font-mono text-[10px] uppercase tracking-[0.3em]",
      body: "",
      radius: "rounded-2xl",
      control: "rounded-xl",
      border: "border",
      buttonText: "text-sm font-semibold",
      onAccent: "#0b0a08",
      danger: danger(dark),
    };
  }

  return {
    mode: "swe",
    isDark,
    heading: "font-serif",
    label: "font-mono text-[11px] uppercase tracking-wider",
    body: "",
    radius: "rounded-2xl",
    control: "rounded-xl",
    border: "border",
    buttonText: "text-sm font-semibold",
    onAccent: "var(--bg)",
    danger: danger(isDark),
  };
}
