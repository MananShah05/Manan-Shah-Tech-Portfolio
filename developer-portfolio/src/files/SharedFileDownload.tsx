import { useState } from "react";
import { ArrowLeft, Check, Download, ExternalLink, FileQuestion, Loader2 } from "lucide-react";
import { iconFor, typeLabel, extensionOf } from "./format";
import { triggerFileDownload } from "./fileShareClient";
import { useFileShareTheme } from "./theme";
import { leaveFiles } from "@/lib/filesRoute";
import { primaryButton, primaryStyle, panel } from "./ui";

interface SharedFileDownloadProps {
  fileName: string;
  downloadUrl: string;
  onGoToFiles?: () => void;
}

export function SharedFileDownload({ fileName, downloadUrl, onGoToFiles }: SharedFileDownloadProps) {
  const theme = useFileShareTheme();
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const Icon = iconFor(fileName, "");
  const ext = extensionOf(fileName).toUpperCase();
  const type = typeLabel(fileName, "");

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    setError(null);
    try {
      await triggerFileDownload(downloadUrl, fileName);
      setDownloaded(true);
      window.setTimeout(() => setDownloaded(false), 4000);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(
        err instanceof Error && err.message.includes("400")
          ? "This link has expired. Please ask the sender to generate a new share link."
          : "Download failed. Check your connection or request a new link."
      );
    } finally {
      setDownloading(false);
    }
  };


  return (
    <section className="relative w-full max-w-xl mx-auto px-4 py-16 sm:py-24">
      <div
        className={`relative ${panel(theme)} p-6 sm:p-8 backdrop-blur-xl transition-colors text-center flex flex-col items-center`}
      >
        {/* File Icon Badge */}
        <div
          className={`w-20 h-20 mb-6 rounded-2xl flex items-center justify-center ${theme.control} shadow-lg`}
          style={{
            backgroundColor: "var(--accent-glow)",
            color: "var(--accent)",
            borderColor: "var(--glass-border)",
          }}
        >
          {Icon ? <Icon size={38} /> : <FileQuestion size={38} />}
        </div>

        {/* File Name */}
        <h1 className="text-xl sm:text-2xl font-bold text-(--fg) break-all max-w-full px-2" title={fileName}>
          {fileName}
        </h1>

        {/* Type Badge */}
        <div className="flex items-center gap-2 mt-2 mb-6">
          <span
            className="px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider"
            style={{
              backgroundColor: "var(--accent-glow)",
              color: "var(--accent)",
              border: "1px solid var(--accent)",
            }}
          >
            {ext || type}
          </span>
          <span className="text-xs text-(--fg-subtle)">Shared via Portfolio</span>
        </div>

        {/* Download Action */}
        <div className="w-full space-y-3">
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className={`${primaryButton(theme)} w-full justify-center h-12 text-base font-semibold shadow-md`}
            style={primaryStyle(theme)}
          >
            {downloading ? (
              <>
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                Downloading file…
              </>
            ) : downloaded ? (
              <>
                <Check size={18} aria-hidden="true" />
                Download started
              </>
            ) : (
              <>
                <Download size={18} aria-hidden="true" />
                Download {ext ? `.${ext}` : "File"}
              </>
            )}
          </button>

          {/* Direct fallback link */}
          {!downloadUrl.startsWith("{") && <div className="pt-2">
            <a
              href={downloadUrl}
              download={fileName}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-(--fg-subtle) hover:text-(--accent) transition-colors inline-flex items-center gap-1.5"
            >
              Direct link (fallback)
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>}
        </div>

        {/* Error message */}
        {error && (
          <div
            role="alert"
            className="mt-5 p-3 rounded-lg text-xs font-medium w-full text-left"
            style={{
              backgroundColor: "rgba(239, 68, 68, 0.1)",
              color: theme.danger,
              border: `1px solid ${theme.danger}`,
            }}
          >
            {error}
          </div>
        )}

        {/* Back navigation */}
        <div className="mt-8 pt-6 border-t border-(--glass-border) w-full flex items-center justify-between text-xs text-(--fg-subtle)">
          <button
            type="button"
            onClick={leaveFiles}
            className="hover:text-(--fg) transition-colors inline-flex items-center gap-1.5"
          >
            <ArrowLeft size={13} aria-hidden="true" />
            Explore Portfolio
          </button>

          {onGoToFiles && (
            <button
              type="button"
              onClick={onGoToFiles}
              className="hover:text-(--fg) transition-colors"
            >
              Open File Manager
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
