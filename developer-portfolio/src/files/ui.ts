import type { FileShareTheme } from "./theme";

/** Shared class recipes for the file tab (colours come from the lens tokens). */

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

/** Buttons never wrap or let their icon get squeezed inside tight flex rows. */
const noSqueeze = "whitespace-nowrap shrink-0 [&>svg]:shrink-0";

export const primaryButton = (t: FileShareTheme) =>
  `inline-flex items-center justify-center gap-2 h-11 px-5 ${noSqueeze} ${t.control} ${t.buttonText} cursor-pointer transition-[filter,transform,opacity] duration-200 hover:brightness-110 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100 ${focusRing}`;

/** Inline style for primary buttons (accent fill + contrast-safe label). */
export const primaryStyle = (t: FileShareTheme) => ({
  backgroundColor: "var(--accent)",
  color: t.onAccent,
});

export const secondaryButton = (t: FileShareTheme) =>
  `inline-flex items-center justify-center gap-2 h-11 px-4 ${noSqueeze} ${t.control} ${t.border} border-(--glass-border) bg-(--glass-bg) text-(--fg) ${t.buttonText} cursor-pointer transition-colors duration-200 hover:border-(--accent) disabled:opacity-60 disabled:cursor-not-allowed ${focusRing}`;

export const iconButton = (t: FileShareTheme) =>
  `inline-flex items-center justify-center h-10 w-10 ${noSqueeze} ${t.control} text-(--fg-muted) cursor-pointer transition-colors duration-200 hover:text-(--fg) hover:bg-(--fg)/5 disabled:opacity-40 disabled:cursor-not-allowed ${focusRing}`;

const fieldBase = (t: FileShareTheme) =>
  `h-11 ${t.control} ${t.border} border-(--glass-border) bg-(--fg)/3 text-(--fg) text-sm font-medium outline-none transition-[border-color,box-shadow] duration-200 focus:border-(--accent) focus:shadow-[0_0_0_3px_var(--accent-glow)]`;

export const textInput = (t: FileShareTheme) =>
  `w-full px-4 ${fieldBase(t)} placeholder:text-(--fg-subtle)`;

export const selectInput = (t: FileShareTheme) => `pl-4 pr-3 ${fieldBase(t)} cursor-pointer`;

export const fieldLabel = (t: FileShareTheme) => `block mb-2 ${t.label} text-(--fg-subtle)`;

export const panel = (t: FileShareTheme) =>
  `${t.radius} ${t.border} border-(--glass-border) bg-(--glass-bg)`;
