import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Copy,
  Download,
  Folder,
  FolderPlus,
  KeyRound,
  Link2,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Upload,
  WifiOff,
  X,
} from "lucide-react";
import {
  FileShareError,
  buildShareableUrl,
  createDownloadLink,
  createFolder,
  deleteEntry,
  downloadFile,
  listFolder,
  driveUsage,
  DRIVE_LIMIT,
  finishReplacement,
  renameFile,
  startUpload,
  updatePassword,
  type FileEntry,
  type StartedUpload,
} from "./fileShareClient";
import { Dialog } from "./Dialog";
import {
  formatBytes,
  formatDate,
  iconFor,
  typeLabel,
  validateUploadFile,
} from "./format";
import type { FileShareTheme } from "./theme";
import { cn } from "@/utils/cn";
import {
  fieldLabel,
  iconButton,
  panel,
  primaryButton,
  primaryStyle,
  secondaryButton,
  selectInput,
  textInput,
} from "./ui";

/** Two at a time keeps phones and slow links responsive. */
const MAX_PARALLEL_UPLOADS = 2;
/** Rows rendered per page (Req 8.2 specifies <= 50 records per page). */
const PAGE_SIZE = 50;
const PROGRESS_FLUSH_MS = 200;

type SortKey = "newest" | "name" | "size";

interface UploadItem {
  original?: FileEntry;
  id: number;
  file: File;
  folder: string;
  sent: number;
  status: "queued" | "uploading" | "done" | "error" | "canceled";
  message?: string;
}

type DialogState =
  | { type: "share"; entry: FileEntry }
  | { type: "rename"; entry: FileEntry }
  | { type: "delete"; entry: FileEntry }
  | { type: "folder" }
  | { type: "password" }
  | null;


interface FileManagerProps {
  theme: FileShareTheme;
  /** True while uploads are queued or running (the app won't idle-lock then). */
  onBusyChange: (busy: boolean) => void;
  /** The server rejected the session; return to the lock screen. */
  onSessionLost: (message: string) => void;
}

const errorMessage = (err: unknown, fallback: string) =>
  err instanceof FileShareError ? err.message : fallback;

let uploadIds = 0;

export function FileManager({ theme, onBusyChange, onSessionLost }: FileManagerProps) {
  const [folder, setFolder] = useState("");
  const [used, setUsed] = useState<number | null>(null);
  const usageRequest = useRef(0);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("newest");
  const [page, setPage] = useState(1);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [dragActive, setDragActive] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [downloads, setDownloads] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [uploadValidationError, setUploadValidationError] = useState<string | null>(null);
  const [showPrivacyNotice, setShowPrivacyNotice] = useState(() => {
    try {
      return localStorage.getItem("ms-file-share-privacy-seen") !== "true";
    } catch {
      return false;
    }
  });

  const folderRef = useRef(folder);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const refreshTimer = useRef<number | undefined>(undefined);
  const handles = useRef(new Map<number, StartedUpload>());
  const started = useRef(new Set<number>());
  const reserved = useRef(new Map<string, Set<string>>());
  const progress = useRef(new Map<number, number>());
  const progressTimer = useRef<number | undefined>(undefined);
  // Latest callbacks without re-running effects when the parent re-renders.
  const onSessionLostRef = useRef(onSessionLost);
  onSessionLostRef.current = onSessionLost;
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;

  const announce = useCallback((message: string) => setAnnouncement(message), []);

  /* ─── Listing ─────────────────────────────────────────────────────────── */

  const refresh = useCallback(async (target: string = folderRef.current) => {
    setLoading(true);
    const request = ++usageRequest.current;
    void driveUsage().catch(() => null).then(bytes => {
      if (request === usageRequest.current) setUsed(bytes);
    });
    try {
      const list = await listFolder(target);
      if (folderRef.current !== target) return;
      setEntries(list);
      setLoadError(null);
    } catch (err) {
      if (folderRef.current !== target) return;
      if (err instanceof FileShareError && err.kind === "auth") {
        onSessionLostRef.current(err.message);
        return;
      }
      setLoadError(errorMessage(err, "Couldn't load your files. Try again."));
    } finally {
      if (folderRef.current === target) setLoading(false);
    }
  }, []);

  useEffect(() => {
    folderRef.current = folder;
    setEntries([]);
    setQuery("");
    setPage(1);
    void refresh(folder);
  }, [folder, refresh]);

  useEffect(() => {
    setPage(1);
  }, [query, sort]);

  const scheduleRefresh = useCallback(() => {
    window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => void refresh(), 400);
  }, [refresh]);

  useEffect(
    () => () => {
      window.clearTimeout(refreshTimer.current);
      window.clearTimeout(progressTimer.current);
    },
    []
  );

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  /* ─── Uploads ─────────────────────────────────────────────────────────── */

  const patchUpload = useCallback((id: number, patch: Partial<UploadItem>) => {
    setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  }, []);

  const dropUpload = useCallback((id: number) => {
    setUploads((list) => list.filter((u) => u.id !== id));
  }, []);

  // Progress events fire many times a second; batch them into one render.
  const reportProgress = useCallback((id: number, sent: number) => {
    progress.current.set(id, sent);
    if (progressTimer.current !== undefined) return;
    progressTimer.current = window.setTimeout(() => {
      progressTimer.current = undefined;
      const snapshot = new Map(progress.current);
      progress.current.clear();
      setUploads((list) =>
        list.map((u) => (snapshot.has(u.id) ? { ...u, sent: snapshot.get(u.id) ?? u.sent } : u))
      );
    }, PROGRESS_FLUSH_MS);
  }, []);

  const beginUpload = useCallback(
    (item: UploadItem) => {
      started.current.add(item.id);
      patchUpload(item.id, { status: "uploading" });

      const folderReserved = reserved.current.get(item.folder) ?? new Set<string>();
      reserved.current.set(item.folder, folderReserved);
      const known =
        item.folder === folderRef.current ? entriesRef.current.map((e) => e.name) : [];
      const handle = startUpload(item.file, item.folder, [...known, ...folderReserved, ...(item.original ? [item.original.name] : [])], (sent) =>
        reportProgress(item.id, sent)
      );
      folderReserved.add(handle.name);
      handles.current.set(item.id, handle);

      const completion = item.original ? finishReplacement(item.original, handle.done) : handle.done;
      completion
        .then(() => {
          patchUpload(item.id, { status: "done", sent: item.file.size });
          announce(`Uploaded ${handle.name}.`);
          if (item.folder === folderRef.current) scheduleRefresh();
          window.setTimeout(() => dropUpload(item.id), 4000);
        })
        .catch((err: unknown) => {
          if (err instanceof FileShareError && err.kind === "canceled") {
            patchUpload(item.id, { status: "canceled" });
            window.setTimeout(() => dropUpload(item.id), 1500);
            return;
          }
          scheduleRefresh();
          const message = errorMessage(err, "Upload failed. Try again.");
          patchUpload(item.id, { status: "error", message });
          announce(`Couldn't upload ${item.file.name}. ${message}`);
          if (err instanceof FileShareError && err.kind === "auth") onSessionLostRef.current(message);
        })
        .finally(() => {
          handles.current.delete(item.id);
          folderReserved.delete(handle.name);
        });
    },
    [announce, dropUpload, patchUpload, reportProgress, scheduleRefresh]
  );

  // Start queued uploads as slots free up.
  useEffect(() => {
    const running = uploads.filter((u) => u.status === "uploading").length;
    const waiting = uploads.filter((u) => u.status === "queued" && !started.current.has(u.id));
    waiting.slice(0, Math.max(0, MAX_PARALLEL_UPLOADS - running)).forEach(beginUpload);
  }, [uploads, beginUpload]);

  const busy = downloads > 0 || uploads.some((u) => u.status === "queued" || u.status === "uploading");

  useEffect(() => {
    onBusyChangeRef.current(busy);
    if (!busy) return;
    // Warn before closing the tab mid-upload.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [busy]);

  const enqueue = useCallback(
    (files: File[], original?: FileEntry) => {
      if (files.length === 0) return;
      const target = folderRef.current;
      const accepted: File[] = [];
      const rejectedErrors: string[] = [];
      for (const file of files) {
        const check = validateUploadFile(file);
        if (!check.valid) {
          rejectedErrors.push(check.error);
        } else {
          accepted.push(file);
        }
      }

      if (rejectedErrors.length > 0) {
        setUploadValidationError(rejectedErrors.join(" "));
        announce(rejectedErrors[0]);
      } else {
        setUploadValidationError(null);
      }

      if (accepted.length === 0) return;

      const pending = uploads.reduce((sum, item) =>
        sum + (item.status === "queued" || item.status === "uploading" ? item.file.size + 1 : 0), 0);
      const required = accepted.reduce((sum, file) => sum + file.size + 1, pending);
      if (used === null || used + required > DRIVE_LIMIT) {
        const message = used === null ? "Storage usage unavailable. Please refresh and try again."
          : "Insufficient space. Replacing a file requires room for both copies during upload.";
        setUploadValidationError(message);
        announce(message);
        return;
      }
      if (original && !window.confirm(`Replace ${original.name} with ${accepted[0].name}? The new file gets a unique name. The original will be deleted after upload.`)) return;
      setUploads((list) => [
        ...list,
        ...accepted.map((file) => ({
          id: ++uploadIds,
          file,
          original,
          folder: target,
          sent: 0,
          status: "queued" as const,
        })),
      ]);
      announce(`${accepted.length === 1 ? accepted[0].name : `${accepted.length} files`} added to uploads.`);
    },
    [announce, uploads, used]
  );


  const cancelUpload = (id: number) => {
    const handle = handles.current.get(id);
    if (handle) handle.cancel();
    else dropUpload(id);
  };

  const onPickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    enqueue(Array.from(event.target.files ?? []));
    event.target.value = ""; // allow picking the same file again
  };

  /* ─── Drag & drop ─────────────────────────────────────────────────────── */

  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes("Files");

  const onDragEnter = (event: DragEvent) => {
    if (!hasFiles(event) || !online) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragActive(true);
  };

  const onDragOver = (event: DragEvent) => {
    if (!hasFiles(event) || !online) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  };

  const onDrop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    if (!online) return;

    const files: File[] = [];
    let skippedFolders = 0;
    const items = Array.from(event.dataTransfer.items ?? []);
    if (items.length && typeof items[0].webkitGetAsEntry === "function") {
      for (const item of items) {
        if (item.kind !== "file") continue;
        if (item.webkitGetAsEntry()?.isDirectory) {
          skippedFolders += 1;
          continue;
        }
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    } else {
      files.push(...Array.from(event.dataTransfer.files));
    }
    enqueue(files);
    if (skippedFolders) {
      announce("Folders can't be dropped. Open or create the folder here, then drop its files.");
    }
  };

  /* ─── Derived view ────────────────────────────────────────────────────── */

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries.slice();
    const byName = (a: FileEntry, b: FileEntry) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    const time = (e: FileEntry) => Date.parse(e.createdAt ?? "") || 0;
    return list.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      if (a.kind === "folder" || sort === "name") return byName(a, b);
      if (sort === "size") return b.size - a.size || byName(a, b);
      return time(b) - time(a) || byName(a, b);
    });
  }, [entries, query, sort]);

  const fileCount = entries.filter((e) => e.kind === "file").length;
  const folderCount = entries.length - fileCount;
  const totalSize = entries.reduce((sum, e) => sum + e.size, 0);
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const pagedEntries = visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const segments = folder ? folder.split("/") : [];
  const siblingNames = useMemo(() => entries.map((e) => e.name), [entries]);

  const openFolder = useCallback((path: string) => setFolder(path), []);
  const openDialog = useCallback((next: DialogState) => setDialog(next), []);
  const closeDialog = useCallback(() => setDialog(null), []);

  const handleDownload = useCallback(
    async (entry: FileEntry) => {
      try {
        setDownloads(count => count + 1);
        announce(`Downloading ${entry.name}…`);
        await downloadFile(entry);
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          setUploadValidationError(errorMessage(err, `Couldn't download ${entry.name}.`));
        }
      } finally {
        setDownloads(count => count - 1);
      }
    },
    [announce]
  );

  /* ─── Render ──────────────────────────────────────────────────────────── */

  return (
    <section
      className="relative w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-12"
      aria-labelledby="fs-manager-title"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {/* Title + breadcrumb */}
      <div className="mb-6">
        <p className={`${theme.label} text-(--fg-subtle) mb-2`}>Private file share</p>
        <h1 id="fs-manager-title" className={`${theme.heading} text-3xl sm:text-4xl leading-tight`}>
          Your files
        </h1>
        <nav aria-label="Folder path" className="mt-3">
          <ol className="flex flex-wrap items-center gap-1 text-sm">
            <li>
              <button
                type="button"
                onClick={() => setFolder("")}
                aria-current={folder === "" ? "page" : undefined}
                className={`px-2 py-1 -ml-2 ${theme.control} cursor-pointer transition-colors hover:bg-(--fg)/5 ${folder === "" ? "text-(--fg) font-semibold" : "text-(--fg-muted)"}`}
              >
                All files
              </button>
            </li>
            {segments.map((segment, i) => {
              const path = segments.slice(0, i + 1).join("/");
              const current = path === folder;
              return (
                <li key={path} className="flex items-center gap-1 min-w-0">
                  <ChevronRight size={14} className="text-(--fg-subtle) shrink-0" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => setFolder(path)}
                    aria-current={current ? "page" : undefined}
                    className={`px-2 py-1 ${theme.control} cursor-pointer truncate max-w-[12rem] transition-colors hover:bg-(--fg)/5 ${current ? "text-(--fg) font-semibold" : "text-(--fg-muted)"}`}
                  >
                    {segment}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>

      {/* Privacy & Retention Notice (Req 10.1) */}
      {showPrivacyNotice && (
        <div
          role="region"
          aria-label="Storage and privacy policy"
          className={`mb-5 p-4 ${theme.control} ${theme.border} border-(--glass-border) bg-(--fg)/[0.02] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs leading-relaxed`}
        >
          <div className="flex items-start gap-2.5 flex-1 text-(--fg-muted)">
            <ShieldCheck size={18} className="shrink-0 mt-0.5" style={{ color: "var(--accent)" }} aria-hidden="true" />
            <div>
              <strong className="text-(--fg) block mb-0.5">Privacy & Storage Policy</strong>
              Only the owner can manage files. Anyone with a share link can download the file until the link expires. Large files use multiple storage objects and count toward your Supabase storage allowance.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowPrivacyNotice(false);
              try {
                localStorage.setItem("ms-file-share-privacy-seen", "true");
              } catch {
                /* ignore */
              }
            }}
            className={`${secondaryButton(theme)} shrink-0 text-xs py-1.5 px-3`}
          >
            Got it
          </button>
        </div>
      )}

      {downloads > 0 && (
        <p role="status" className="mb-4 text-sm">Downloading… Keep this tab open until the transfer finishes.</p>
      )}
      {uploadValidationError && (
        <div
          role="alert"
          className={`mb-5 flex items-start justify-between gap-3 px-4 py-3 text-sm ${theme.control} ${theme.border}`}
          style={{ borderColor: theme.danger, color: theme.danger }}
        >
          <div className="flex items-start gap-2.5">
            <TriangleAlert size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{uploadValidationError}</span>
          </div>
          <button
            type="button"
            onClick={() => setUploadValidationError(null)}
            aria-label="Dismiss error"
            className="shrink-0 cursor-pointer text-(--fg-muted) hover:text-(--fg)"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {!online && (
        <div
          role="alert"
          className={`mb-5 flex items-center gap-3 px-4 py-3 text-sm ${theme.control} ${theme.border}`}
          style={{ borderColor: theme.danger, color: theme.danger }}
        >
          <WifiOff size={18} className="shrink-0" aria-hidden="true" />
          You're offline. Reconnect to continue. Retry any failed uploads.
        </div>
      )}

      {/* Toolbar: search + sort, then actions (two rows on phones) */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-(--fg-subtle) pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="fs-search" className="sr-only">
              Search this folder
            </label>
            <input
              id="fs-search"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search this folder"
              className={cn(textInput(theme), "pl-10")}
            />
          </div>
          <label htmlFor="fs-sort" className="sr-only">
            Sort files
          </label>
          <select
            id="fs-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className={`${selectInput(theme)} w-28 shrink-0 sm:w-32`}
          >
            <option value="newest">Newest</option>
            <option value="name">Name</option>
            <option value="size">Size</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            aria-label="Refresh"
            title="Refresh"
            className={cn(iconButton(theme), "h-11 w-11")}
          >
            <RefreshCw size={17} className={loading ? "animate-spin" : undefined} />
          </button>
          <button
            type="button"
            onClick={() => openDialog({ type: "password" })}
            aria-label="Change password"
            title="Change password"
            className={cn(iconButton(theme), "h-11 w-11")}
          >
            <KeyRound size={17} />
          </button>
          <button
            type="button"
            onClick={() => openDialog({ type: "folder" })}
            className={secondaryButton(theme)}
          >
            <FolderPlus size={17} aria-hidden="true" />
            <span className="hidden md:inline">New folder</span>
            <span className="sr-only md:hidden">New folder</span>
          </button>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={!online}
            className={cn(primaryButton(theme), "flex-1 shrink sm:flex-none")}
            style={primaryStyle(theme)}
          >
            <Upload size={17} aria-hidden="true" />
            Upload
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            onChange={onPickFiles}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
          />
        </div>
      </div>

      {/* Drop zone (also a keyboard-reachable picker) */}
      <div
        className={`mb-6 flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-3 px-4 py-5 text-center text-sm ${theme.control} border-2 border-dashed transition-colors duration-200`}
        style={{
          borderColor: dragActive ? "var(--accent)" : "var(--glass-border)",
          backgroundColor: dragActive ? "var(--accent-glow)" : "transparent",
          color: "var(--fg-muted)",
        }}
      >
        <CloudUpload size={20} aria-hidden="true" style={{ color: "var(--accent)" }} />
        <span>
          {dragActive ? "Drop to upload here" : "Drag files here, or"}{" "}
          {!dragActive && (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={!online}
              className="font-semibold underline underline-offset-4 cursor-pointer disabled:opacity-50"
              style={{ color: "var(--accent)" }}
            >
              choose files
            </button>
          )}
        </span>
      </div>

      {/* Upload queue */}
      {uploads.length > 0 && (
        <ul className={`${panel(theme)} mb-6 divide-y divide-(--glass-border) overflow-hidden`} aria-label="Uploads">
          {uploads.map((u) => (
            <UploadRow key={u.id} item={u} theme={theme} onCancel={cancelUpload} onDismiss={dropUpload} />
          ))}
        </ul>
      )}

      {/* File list */}
      <div className={`${panel(theme)} overflow-hidden`}>
        {loadError ? (
          <div role="alert" className="flex flex-col items-center gap-4 px-6 py-12 text-center">
            <TriangleAlert size={24} style={{ color: theme.danger }} aria-hidden="true" />
            <p className="text-sm text-(--fg-muted) max-w-sm">{loadError}</p>
            <button type="button" onClick={() => void refresh()} className={secondaryButton(theme)}>
              <RefreshCw size={16} aria-hidden="true" />
              Try again
            </button>
          </div>
        ) : loading && entries.length === 0 ? (
          <div className="flex items-center justify-center gap-3 px-6 py-16 text-sm text-(--fg-muted)">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            Loading files…
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
            <Folder size={28} className="text-(--fg-subtle)" aria-hidden="true" />
            <p className="text-sm text-(--fg-muted)">
              {query ? `Nothing here matches “${query}”.` : "This folder is empty. Upload or drop files to get started."}
            </p>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-(--glass-border)" aria-label="Files and folders">
              {pagedEntries.map((entry) => (
                <FileRow
                  key={entry.path}
                  entry={entry}
                  theme={theme}
                  onOpenFolder={openFolder}
                  onReplace={enqueue}
                  onDownload={handleDownload}
                  onDialog={openDialog}
                />
              ))}
            </ul>
            {visible.length > PAGE_SIZE && (
              <div className="flex items-center justify-between p-4 border-t border-(--glass-border) text-sm">
                <span className="text-xs text-(--fg-muted)">
                  Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, visible.length)} of {visible.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1}
                    aria-label="Previous page"
                    className={cn(secondaryButton(theme), "h-9 px-2.5 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed")}
                  >
                    <ChevronLeft size={16} aria-hidden="true" />
                    <span className="hidden sm:inline">Prev</span>
                  </button>
                  <span className="text-xs font-medium px-2 text-(--fg)">
                    {page} / {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page >= totalPages}
                    aria-label="Next page"
                    className={cn(secondaryButton(theme), "h-9 px-2.5 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed")}
                  >
                    <span className="hidden sm:inline">Next</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Current folder summary */}
      <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-(--fg-subtle)">
        <p className={theme.label}>
          {folderCount > 0 && `${folderCount} folder${folderCount === 1 ? "" : "s"} · `}
          {fileCount} file{fileCount === 1 ? "" : "s"}
        </p>
        <p className="font-mono">
          {formatBytes(totalSize)} in this folder · {used === null ? "Checking space…" : formatBytes(Math.max(0, DRIVE_LIMIT - used)) + " free of 1 GB"}
        </p>
      </div>

      {dialog?.type === "share" && (
        <ShareDialog entry={dialog.entry} theme={theme} onClose={closeDialog} announce={announce} />
      )}
      {dialog?.type === "rename" && (
        <NameDialog
          theme={theme}
          title={`Rename “${dialog.entry.name}”`}
          initial={dialog.entry.name}
          confirmLabel="Rename"
          onClose={closeDialog}
          onSubmit={async (name) => {
            await renameFile(dialog.entry, name, siblingNames.filter((n) => n !== dialog.entry.name));
            announce(`Renamed to ${name}.`);
            void refresh();
          }}
        />
      )}
      {dialog?.type === "folder" && (
        <NameDialog
          theme={theme}
          title="New folder"
          initial=""
          confirmLabel="Create folder"
          onClose={closeDialog}
          onSubmit={async (name) => {
            const path = await createFolder(folder, name, siblingNames);
            announce(`Created folder ${name}.`);
            setFolder(path);
          }}
        />
      )}
      {dialog?.type === "delete" && (
        <DeleteDialog
          entry={dialog.entry}
          theme={theme}
          onClose={closeDialog}
          onDeleted={() => {
            announce(`Deleted ${dialog.entry.name}.`);
            void refresh();
          }}
        />
      )}
      {dialog?.type === "password" && (
        <ChangePasswordDialog
          theme={theme}
          onClose={closeDialog}
          announce={announce}
        />
      )}
    </section>
  );
}

/* ─── Rows ──────────────────────────────────────────────────────────────── */

interface FileRowProps {
  entry: FileEntry;
  theme: FileShareTheme;
  onOpenFolder: (path: string) => void;
  onReplace: (files: File[], entry: FileEntry) => void;
  onDownload: (entry: FileEntry) => void;
  onDialog: (dialog: DialogState) => void;
}

const FileRow = memo(function FileRow({ entry, theme, onOpenFolder, onDownload, onDialog, onReplace }: FileRowProps) {
  const replacement = useRef<HTMLInputElement>(null);
  const isFolder = entry.kind === "folder";
  const Icon = isFolder ? Folder : iconFor(entry.name, entry.mimeType);

  return (
    <li className="flex items-center gap-3 px-3 sm:px-4 py-3">
      <span
        className={`w-10 h-10 shrink-0 ${theme.control} flex items-center justify-center`}
        style={{ backgroundColor: "var(--accent-glow)", color: "var(--accent)" }}
        aria-hidden="true"
      >
        <Icon size={18} />
      </span>

      <div className="min-w-0 flex-1">
        {isFolder ? (
          <button
            type="button"
            onClick={() => onOpenFolder(entry.path)}
            className="block max-w-full truncate text-left text-sm font-semibold text-(--fg) cursor-pointer hover:underline underline-offset-4"
          >
            {entry.name}
          </button>
        ) : (
          <p className="truncate text-sm font-semibold text-(--fg)" title={entry.name}>
            {entry.name}
          </p>
        )}
        <p className="truncate text-xs text-(--fg-subtle) mt-0.5">
          {isFolder
            ? "Folder"
            : `${typeLabel(entry.name, entry.mimeType)} · ${formatBytes(entry.size)} · ${formatDate(entry.createdAt)}`}
        </p>
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        {isFolder ? (
          <button
            type="button"
            onClick={() => onOpenFolder(entry.path)}
            aria-label={`Open ${entry.name}`}
            title="Open"
            className={iconButton(theme)}
          >
            <ChevronRight size={17} />
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onDownload(entry)}
              aria-label={`Download ${entry.name}`}
              title="Download"
              className={iconButton(theme)}
            >
              <Download size={17} />
            </button>
            <input hidden type="file" ref={replacement} onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onReplace([file], entry);
            }} />
            <button type="button" title="Replace file" aria-label={`Replace ${entry.name}`}
              className={iconButton(theme)} onClick={() => replacement.current?.click()}>
              <RefreshCw size={16} />
            </button>
            <button
              type="button"
              onClick={() => onDialog({ type: "share", entry })}
              aria-label={`Share ${entry.name}`}
              title="Share link"
              className={iconButton(theme)}
            >
              <Link2 size={17} />
            </button>
            <button
              type="button"
              onClick={() => onDialog({ type: "rename", entry })}
              aria-label={`Rename ${entry.name}`}
              title="Rename"
              className={cn(iconButton(theme), "hidden sm:inline-flex")}
            >
              <Pencil size={16} />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => onDialog({ type: "delete", entry })}
          aria-label={`Delete ${entry.name}`}
          title="Delete"
          className={iconButton(theme)}
        >
          <Trash2 size={16} />
        </button>
      </div>
    </li>
  );
});

interface UploadRowProps {
  item: UploadItem;
  theme: FileShareTheme;
  onCancel: (id: number) => void;
  onDismiss: (id: number) => void;
}

function UploadRow({ item, theme, onCancel, onDismiss }: UploadRowProps) {
  const total = item.file.size || 1;
  const percent = item.status === "done" ? 100 : Math.min(100, Math.floor((item.sent / total) * 100));
  const statusText =
    item.status === "queued"
      ? "Waiting…"
      : item.status === "uploading"
        ? `${percent}% · ${formatBytes(item.sent)} of ${formatBytes(item.file.size)}`
        : item.status === "done"
          ? `Uploaded · ${formatBytes(item.file.size)}`
          : item.status === "canceled"
            ? "Canceled"
            : item.message ?? "Upload failed";
  const active = item.status === "queued" || item.status === "uploading";

  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="shrink-0" aria-hidden="true" style={{ color: item.status === "error" ? theme.danger : "var(--accent)" }}>
          {item.status === "done" ? (
            <Check size={17} />
          ) : item.status === "error" ? (
            <TriangleAlert size={17} />
          ) : (
            <Loader2 size={17} className={active ? "animate-spin" : undefined} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-(--fg)" title={item.file.name}>
            {item.file.name}
          </p>
          <p
            className="truncate text-xs mt-0.5"
            style={{ color: item.status === "error" ? theme.danger : "var(--fg-subtle)" }}
          >
            {statusText}
          </p>
        </div>
        {active ? (
          <button
            type="button"
            onClick={() => onCancel(item.id)}
            aria-label={`Cancel upload of ${item.file.name}`}
            title="Cancel"
            className={iconButton(theme)}
          >
            <X size={17} />
          </button>
        ) : item.status === "error" ? (
          <button
            type="button"
            onClick={() => onDismiss(item.id)}
            aria-label={`Dismiss ${item.file.name}`}
            title="Dismiss"
            className={iconButton(theme)}
          >
            <X size={17} />
          </button>
        ) : null}
      </div>
      {active && (
        <div
          className={`mt-2 h-1.5 w-full overflow-hidden ${theme.mode === "creative" ? "" : "rounded-full"} bg-(--fg)/10`}
          role="progressbar"
          aria-label={`Uploading ${item.file.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div
            className="h-full transition-[width] duration-200 ease-out"
            style={{ width: `${percent}%`, backgroundColor: "var(--accent)" }}
          />
        </div>
      )}
    </li>
  );
}

/* ─── Dialogs ───────────────────────────────────────────────────────────── */

const EXPIRY_OPTIONS = [
  { label: "1 hour", seconds: 60 * 60 },
  { label: "1 day", seconds: 24 * 60 * 60 },
  { label: "7 days", seconds: 7 * 24 * 60 * 60 },
  { label: "30 days", seconds: 30 * 24 * 60 * 60 },
];

interface ShareDialogProps {
  entry: FileEntry;
  theme: FileShareTheme;
  onClose: () => void;
  announce: (message: string) => void;
}

function ShareDialog({ entry, theme, onClose, announce }: ShareDialogProps) {
  const [seconds, setSeconds] = useState(EXPIRY_OPTIONS[2].seconds);
  const [link, setLink] = useState<{ shareUrl: string; directUrl: string; expiresAt: number } | null>(null);
  const [showDirect, setShowDirect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const canNativeShare = typeof navigator.share === "function";

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const directUrl = await createDownloadLink(entry.path, entry.name, seconds);
      const shareUrl = buildShareableUrl(directUrl, entry.name);
      setLink({ shareUrl, directUrl, expiresAt: Date.now() + seconds * 1000 });
      announce("Share link created.");
      requestAnimationFrame(() => linkRef.current?.select());
    } catch (err) {
      setError(errorMessage(err, "Couldn't create the link. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const activeUrl = link ? (showDirect ? link.directUrl : link.shareUrl) : "";

  const copy = async () => {
    if (!activeUrl) return;
    try {
      await navigator.clipboard.writeText(activeUrl);
    } catch {
      // Older browsers / insecure contexts.
      linkRef.current?.select();
      document.execCommand("copy");
    }
    setCopied(true);
    announce("Link copied.");
    window.setTimeout(() => setCopied(false), 2000);
  };

  const share = async () => {
    if (!activeUrl) return;
    try {
      await navigator.share({ title: entry.name, url: activeUrl });
    } catch {
      /* share sheet dismissed */
    }
  };

  return (
    <Dialog
      title={`Share “${entry.name}”`}
      description="Anyone with the link can download this file until it expires. Deleting the file turns every link off."
      onClose={onClose}
      theme={theme}
    >
      <fieldset className="mb-5">
        <legend className={fieldLabel(theme)}>Link expires after</legend>
        <div className="grid grid-cols-2 gap-2">
          {EXPIRY_OPTIONS.map((option) => {
            const selected = option.seconds === seconds;
            return (
              <label
                key={option.seconds}
                className={`flex items-center justify-center h-11 px-3 ${theme.control} ${theme.border} text-sm font-medium cursor-pointer transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-(--accent)`}
                style={{
                  borderColor: selected ? "var(--accent)" : "var(--glass-border)",
                  backgroundColor: selected ? "var(--accent-glow)" : "transparent",
                  color: selected ? "var(--fg)" : "var(--fg-muted)",
                }}
              >
                <input
                  type="radio"
                  name="fs-expiry"
                  value={option.seconds}
                  checked={selected}
                  onChange={() => {
                    setSeconds(option.seconds);
                    setLink(null);
                  }}
                  className="sr-only"
                  data-autofocus={selected ? "" : undefined}
                />
                {option.label}
              </label>
            );
          })}
        </div>
      </fieldset>

      {link ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label htmlFor="fs-share-link" className={fieldLabel(theme)}>
              {showDirect ? "Direct storage link" : "Recipient link (Recommended)"}
            </label>
            <button
              type="button"
              hidden={link.directUrl.startsWith("{")}
              onClick={() => setShowDirect(!showDirect)}
              className="text-xs text-(--accent) hover:underline cursor-pointer"
            >
              {showDirect ? "Switch to recipient link" : "Switch to direct link"}
            </button>
          </div>
          <input
            id="fs-share-link"
            ref={linkRef}
            readOnly
            value={activeUrl}
            onFocus={(e) => e.currentTarget.select()}
            className={cn(textInput(theme), "font-mono text-xs")}
          />
          <p className="text-xs text-(--fg-subtle)">
            {showDirect
              ? "Direct raw file link from storage."
              : "Preserves original filename & file type across all browsers and devices."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={copy} className={`${primaryButton(theme)} flex-1`} style={primaryStyle(theme)}>
              {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              {copied ? "Copied" : "Copy link"}
            </button>
            {canNativeShare && (
              <button type="button" onClick={share} className={`${secondaryButton(theme)} flex-1`}>
                <Share2 size={16} aria-hidden="true" />
                Share…
              </button>
            )}
          </div>
          <p className="text-xs text-(--fg-subtle)">Expires {formatDate(link.expiresAt)}.</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={create}
          disabled={busy}
          className={`${primaryButton(theme)} w-full`}
          style={primaryStyle(theme)}
        >
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
          {busy ? "Creating link…" : "Create link"}
        </button>
      )}

      {error && (
        <p role="alert" className="mt-4 text-sm font-medium" style={{ color: theme.danger }}>
          {error}
        </p>
      )}
    </Dialog>
  );
}

interface NameDialogProps {
  theme: FileShareTheme;
  title: string;
  initial: string;
  confirmLabel: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<void>;
}

function NameDialog({ theme, title, initial, confirmLabel, onClose, onSubmit }: NameDialogProps) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Pre-select the name without its extension, like a file manager does.
  useEffect(() => {
    const input = inputRef.current;
    if (!input || !initial) return;
    const dot = initial.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const name = value.trim();
    if (!name) {
      setError("Enter a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(name);
      onClose();
    } catch (err) {
      setError(errorMessage(err, "That didn't work. Try again."));
      setBusy(false);
    }
  };

  return (
    <Dialog title={title} onClose={onClose} theme={theme}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="fs-name" className={fieldLabel(theme)}>
            Name
          </label>
          <input
            id="fs-name"
            ref={inputRef}
            data-autofocus=""
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={150}
            aria-invalid={error ? true : undefined}
            aria-describedby="fs-name-hint"
            className={textInput(theme)}
          />
          <p id="fs-name-hint" className="mt-2 text-xs text-(--fg-subtle)">
            Letters, numbers, spaces and . _ - ( ) are kept; other characters become _.
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium" style={{ color: theme.danger }}>
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={secondaryButton(theme)}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={primaryButton(theme)} style={primaryStyle(theme)}>
            {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            {confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

interface DeleteDialogProps {
  entry: FileEntry;
  theme: FileShareTheme;
  onClose: () => void;
  onDeleted: () => void;
}

function DeleteDialog({ entry, theme, onClose, onDeleted }: DeleteDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteEntry(entry);
      onDeleted();
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Couldn't delete it. Try again."));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={`Delete “${entry.name}”?`}
      description={
        entry.kind === "folder"
          ? "This deletes the folder and everything inside it, and turns off their share links. It can't be undone."
          : "This deletes the file and turns off its share links. It can't be undone."
      }
      onClose={onClose}
      theme={theme}
    >
      {error && (
        <p role="alert" className="mb-4 text-sm font-medium" style={{ color: theme.danger }}>
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} data-autofocus="" className={secondaryButton(theme)}>
          Cancel
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={busy}
          className={primaryButton(theme)}
          style={{ backgroundColor: theme.danger, color: theme.isDark ? "#0a0a0a" : "#ffffff" }}
        >
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />}
          Delete
        </button>
      </div>
    </Dialog>
  );
}

interface ChangePasswordDialogProps {
  theme: FileShareTheme;
  onClose: () => void;
  announce: (message: string) => void;
}

function ChangePasswordDialog({ theme, onClose, announce }: ChangePasswordDialogProps) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const chars = Array.from(password).length;
    if (chars < 12 || chars > 128) {
      setError("Password must be between 12 and 128 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updatePassword(password);
      announce("Password updated successfully.");
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Couldn't update password. Try again."));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Change Owner Password"
      description="Enter a new password between 12 and 128 characters to secure your account."
      onClose={onClose}
      theme={theme}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="fs-new-password" className={fieldLabel(theme)}>
            New password
          </label>
          <input
            id="fs-new-password"
            type="password"
            autoComplete="new-password"
            required
            data-autofocus=""
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={textInput(theme)}
          />
        </div>
        <div>
          <label htmlFor="fs-confirm-password" className={fieldLabel(theme)}>
            Confirm new password
          </label>
          <input
            id="fs-confirm-password"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={textInput(theme)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium" style={{ color: theme.danger }}>
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={secondaryButton(theme)}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !password || !confirm}
            className={primaryButton(theme)}
            style={primaryStyle(theme)}
          >
            {busy ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <KeyRound size={16} aria-hidden="true" />
            )}
            Update password
          </button>
        </div>
      </form>
    </Dialog>
  );
}

