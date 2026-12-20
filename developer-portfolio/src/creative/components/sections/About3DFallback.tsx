import { SceneFallback } from "../ui/SceneFallback";

/** Power-saving presentation of the About sculpt (no WebGL, no three.js). */
export function About3DStatic() {
  return (
    <div className="w-full aspect-square relative border border-border bg-surface p-4 flex flex-col justify-between overflow-hidden">
      <SceneFallback type="static" className="flex-1" />
      <div className="mt-4 text-center">
        <p className="font-mono text-[9px] text-ink-muted uppercase">
          Signature C4D Sculpt<span className="max-md:hidden"> // Power-Saving Mode</span>
        </p>
      </div>
    </div>
  );
}

/** Shown while the GPU probe runs or the 3D chunk is loading. */
export function About3DPlaceholder() {
  return (
    <div className="w-full aspect-square relative border border-border bg-surface p-4 flex flex-col overflow-hidden">
      <SceneFallback type="skeleton" className="flex-1" />
    </div>
  );
}
