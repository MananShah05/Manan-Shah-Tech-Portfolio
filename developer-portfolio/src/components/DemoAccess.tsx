import { useState } from "react";
import { ArrowUpRight, Copy } from "lucide-react";
import type { Project } from "../data/projects";

function Credential({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      setStatus("Select text to copy");
    }
    window.setTimeout(() => setStatus(""), 2500);
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-1">
      <div className="min-w-0">
        <span className="block text-xs opacity-70">{label}</span>
        <code className="select-all break-all text-xs">{value}</code>
      </div>
      <button type="button" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}
        className="flex items-center gap-1 rounded-md p-2 text-xs hover:bg-current/5">
        <Copy size={14} /> <span aria-live="polite">{status || "Copy"}</span>
      </button>
    </div>
  );
}

export default function DemoAccess({ demo }: Pick<Project, "demo">) {
  if (!demo) return null;
  return (
    <section className="space-y-2 rounded-xl border p-3.5 text-sm"
      style={{ borderColor: "var(--glass-border)", color: "var(--fg)" }}>
      <h4 className="font-mono text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--accent)" }}>
        {demo.preview ? "Interactive preview" : demo.email ? "Test login" : "Demo access"}
      </h4>
      <p className="text-xs leading-relaxed">{demo.note}</p>
      {demo.email && <Credential label="Email" value={demo.email} />}
      {demo.password && <Credential label="Password" value={demo.password} />}
      {demo.preview && (
        <a href={`/demos/${demo.preview}.html`} target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1 font-semibold underline underline-offset-4">
          Open sample workspace <ArrowUpRight size={14} />
        </a>
      )}
    </section>
  );
}
