import React from "react";

/**
 * Wraps a whole R3F <Canvas>. If WebGL can't start (no GPU, context limit,
 * driver blocklist) the section shows its static fallback instead of the
 * error unmounting the entire app.
 */
export class SceneErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.warn("3D scene unavailable, showing static fallback:", error);
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}
