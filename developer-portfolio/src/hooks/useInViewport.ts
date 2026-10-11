import { useEffect, useState, type RefObject } from "react";

interface ViewportState {
  /** Element currently intersects the viewport (expanded by `rootMargin`). */
  inView: boolean;
  /** Latches true the first time the element comes near the viewport. */
  seen: boolean;
}

/**
 * Tracks whether an element is on (or near) the screen, so heavy canvases can
 * mount lazily and pause while scrolled away.
 */
export function useInViewport<T extends Element>(
  ref: RefObject<T | null>,
  rootMargin = "200px"
): ViewportState {
  const [state, setState] = useState<ViewportState>({ inView: false, seen: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setState({ inView: true, seen: true });
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries[entries.length - 1]?.isIntersecting ?? false;
        setState((prev) =>
          prev.inView === visible && (prev.seen || !visible)
            ? prev
            : { inView: visible, seen: prev.seen || visible }
        );
      },
      { rootMargin }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, rootMargin]);

  return state;
}
