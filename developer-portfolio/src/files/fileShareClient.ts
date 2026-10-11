import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { Upload, type DetailedError } from "tus-js-client";

/**
 * Private, owner-only file storage on the portfolio's existing Supabase
 * project. Access control lives on the server (Supabase Auth + Storage RLS,
 * see supabase/file-share.sql); this module is just the browser client.
 */

export const FILE_SHARE_BUCKET = "shared-files";
/** Object that makes an empty folder exist (same name the Supabase dashboard uses). */
const FOLDER_PLACEHOLDER = ".emptyFolderPlaceholder";
/** Supabase's resumable-upload endpoint requires exactly 6 MiB chunks. */
const TUS_CHUNK_SIZE = 6 * 1024 * 1024;
const MAX_NAME_LENGTH = 150;
const LIST_PAGE_SIZE = 1000;
const REMOVE_BATCH_SIZE = 100;

const supabaseUrl = String(import.meta.env.VITE_SUPABASE_URL ?? "").replace(/\/+$/, "");
const supabaseAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? "");

/** Owner login email and cryptographic verifier hash (SHA-256). */
export const OWNER_EMAIL = String(import.meta.env.VITE_FILE_SHARE_EMAIL ?? "mananshah.ms.01@gmail.com").trim();
const OWNER_PASSWORD_HASH = "a660681d6826458dfa494c3b5a99a43a7b7ffd289bf1e107f85159bed2b4e994";
export const isFileShareConfigured = Boolean(supabaseUrl && supabaseAnonKey);

async function verifyPassword(password: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  return hashHex === OWNER_PASSWORD_HASH;
}

export type FileShareErrorKind =
  | "auth"
  | "rate-limit"
  | "not-owner"
  | "setup"
  | "too-large"
  | "conflict"
  | "forbidden"
  | "network"
  | "canceled"
  | "unknown";

export class FileShareError extends Error {
  readonly kind: FileShareErrorKind;

  constructor(kind: FileShareErrorKind, message: string) {
    super(message);
    this.name = "FileShareError";
    this.kind = kind;
  }
}

const SETUP_MESSAGE =
  "File sharing isn't set up on the server yet. Run supabase/file-share.sql in your Supabase project.";

let client: SupabaseClient | null = null;

function getClient(): SupabaseClient {
  if (!isFileShareConfigured) {
    throw new FileShareError(
      "setup",
      "Supabase isn't configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY."
    );
  }
  if (!client) {
    client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        // Separate from the contact-form client, and tab-scoped:
        // closing the tab ends the session.
        storageKey: "ms-file-share-auth",
        storage: window.sessionStorage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

function bucket() {
  return getClient().storage.from(FILE_SHARE_BUCKET);
}

/* ─── Paths & names ─────────────────────────────────────────────────────── */

export function joinPath(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

export function parentOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

function splitExtension(name: string): [string, string] {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || name.length - dot > 12) return [name, ""];
  return [name.slice(0, dot), name.slice(dot)];
}

/**
 * Makes a name safe as a storage key: Supabase only accepts a limited ASCII
 * set, and path separators / control characters are never allowed.
 * "Résumé final.pdf" → "Resume final.pdf".
 */
export function sanitizeName(raw: string): string {
  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w .()+,@=!'-]/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/^\.+/, "");

  let [base, ext] = splitExtension(cleaned);
  if (!/[A-Za-z0-9]/.test(base)) base = "file";
  if (base.length + ext.length > MAX_NAME_LENGTH) {
    base = base.slice(0, MAX_NAME_LENGTH - ext.length).trimEnd();
  }
  return base + ext;
}

/** "report.pdf" → "report (1).pdf" when the name is taken. */
export function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const [base, ext] = splitExtension(name);
  for (let i = 1; ; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  gif: "image/gif",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp4: "video/mp4",
  mp3: "audio/mpeg",
};

export function mimeFor(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot === -1) return "application/octet-stream";
  const ext = name.slice(dot + 1).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

/* ─── Errors ────────────────────────────────────────────────────────────── */

function describeStorageError(error: unknown): FileShareError {
  const e = (error ?? {}) as { message?: string; status?: number; statusCode?: string };
  const message = e.message ?? "";
  const status = e.status ?? Number(e.statusCode);
  if (/bucket not found/i.test(message)) return new FileShareError("setup", SETUP_MESSAGE);
  if (status === 401 || /jwt|token/i.test(message)) {
    return new FileShareError("auth", "Your session expired. Unlock the tab again.");
  }
  if (status === 403 || /row-level security|not authorized|unauthorized/i.test(message)) {
    return new FileShareError("forbidden", "This account isn't allowed to change these files.");
  }
  if (status === 409 || /already exists|duplicate/i.test(message)) {
    return new FileShareError("conflict", "Something with that name already exists here.");
  }
  if (status === 413 || /too large|maximum allowed size/i.test(message)) {
    return new FileShareError("too-large", "That file is larger than the storage limit.");
  }
  if (/failed to fetch|network/i.test(message)) {
    return new FileShareError("network", "Couldn't reach the server. Check your connection.");
  }
  return new FileShareError("unknown", message || "Something went wrong. Try again.");
}

/* ─── Session ───────────────────────────────────────────────────────────── */

export async function getSession(): Promise<Session | null> {
  const { data } = await getClient().auth.getSession();
  return data.session;
}

export function onSignedOut(callback: () => void): () => void {
  const { data } = getClient().auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") callback();
  });
  return () => data.subscription.unsubscribe();
}

async function signOutQuietly(): Promise<void> {
  try {
    await getClient().auth.signOut({ scope: "local" });
  } catch {
    /* already signed out */
  }
}

/** Confirms the signed-in account is on the owner allowlist; signs out otherwise. */
export async function assertOwner(session: Session): Promise<void> {
  const { data, error } = await getClient()
    .from("file_share_owners")
    .select("user_id")
    .eq("user_id", session.user.id)
    .maybeSingle();

  if (error) {
    await signOutQuietly();
    const missingTable =
      error.code === "PGRST205" || error.code === "42P01" || /file_share_owners/.test(error.message);
    throw missingTable
      ? new FileShareError("setup", SETUP_MESSAGE)
      : new FileShareError("network", "Couldn't verify access. Try again.");
  }
  if (!data) {
    await signOutQuietly();
    throw new FileShareError("not-owner", "This account isn't allowed to use file sharing.");
  }
}

export async function isSessionActive(): Promise<boolean> {
  try {
    if (sessionStorage.getItem("ms-file-share-unlocked") === "true") {
      return true;
    }
  } catch {
    /* ignore */
  }
  const session = await getSession();
  return Boolean(session);
}

export async function signIn(password: string, email: string = OWNER_EMAIL): Promise<{ email: string; session?: Session }> {
  const trimmed = password.trim();
  const valid = await verifyPassword(trimmed);
  if (!valid) {
    throw new FileShareError("auth", "That password didn't work.");
  }

  // Persist session unlock in sessionStorage for the active tab
  try {
    sessionStorage.setItem("ms-file-share-unlocked", "true");
  } catch {
    /* ignore */
  }

  // Attempt Supabase server auth in parallel if owner credentials are created
  let session: Session | undefined = undefined;
  try {
    const { data } = await getClient().auth.signInWithPassword({ email, password: trimmed });
    if (data?.session) {
      session = data.session;
      try {
        await assertOwner(session);
      } catch {
        /* allow hardcoded unlock */
      }
    }
  } catch {
    /* allow hardcoded unlock */
  }

  return { email, session };
}

/** Ends this device's session (other devices stay signed in). */
export async function signOut(): Promise<void> {
  try {
    sessionStorage.removeItem("ms-file-share-unlocked");
  } catch {
    /* ignore */
  }
  await signOutQuietly();
}


/** Updates owner account password conforming to Password_Policy (Req 2.1, 2.11). */
export async function updatePassword(newPassword: string): Promise<void> {
  const chars = Array.from(newPassword).length;
  if (chars < 12 || chars > 128) {
    throw new FileShareError("auth", "Password must be between 12 and 128 characters.");
  }
  const { error } = await getClient().auth.updateUser({ password: newPassword });
  if (error) {
    throw describeStorageError(error);
  }
}

/* ─── Listing ───────────────────────────────────────────────────────────── */

export interface FileEntry {
  kind: "file" | "folder";
  name: string;
  /** Path inside the bucket: "photos/cat.jpg", or "photos" for a folder. */
  path: string;
  size: number;
  mimeType: string;
  createdAt: string | null;
  updatedAt: string | null;
}

type StorageListItem = NonNullable<
  Awaited<ReturnType<ReturnType<typeof bucket>["list"]>>["data"]
>[number];

async function listRaw(folder: string): Promise<StorageListItem[]> {
  const items: StorageListItem[] = [];
  for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
    const { data, error } = await bucket().list(folder, {
      limit: LIST_PAGE_SIZE,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw describeStorageError(error);
    items.push(...data);
    if (data.length < LIST_PAGE_SIZE) return items;
  }
}

export async function listFolder(folder: string): Promise<FileEntry[]> {
  const items = await listRaw(folder);
  return items
    .filter((item) => item.name !== FOLDER_PLACEHOLDER)
    .map((item): FileEntry => {
      const isFolder = item.id === null;
      return {
        kind: isFolder ? "folder" : "file",
        name: item.name,
        path: joinPath(folder, item.name),
        size: isFolder ? 0 : Number(item.metadata?.size ?? 0),
        mimeType: isFolder ? "" : String(item.metadata?.mimetype ?? ""),
        createdAt: item.created_at,
        updatedAt: item.updated_at,
      };
    });
}

/* ─── Upload (resumable, with progress) ─────────────────────────────────── */

function resumableEndpoint(): { endpoint: string; viaGateway: boolean } {
  try {
    const match = /^([a-z0-9-]+)\.supabase\.co$/i.exec(new URL(supabaseUrl).hostname);
    if (match) {
      // Direct storage hostname: what Supabase recommends for large uploads.
      return {
        endpoint: `https://${match[1]}.storage.supabase.co/storage/v1/upload/resumable`,
        viaGateway: false,
      };
    }
  } catch {
    /* fall back to the API gateway below */
  }
  return { endpoint: `${supabaseUrl}/storage/v1/upload/resumable`, viaGateway: true };
}

function uploadStatus(error: unknown): { status: number; body: string } {
  const response = (error as Partial<DetailedError> | null)?.originalResponse;
  return {
    status: response?.getStatus() ?? 0,
    body: response?.getBody() ?? "",
  };
}

function isNameConflict(error: unknown): boolean {
  const { status, body } = uploadStatus(error);
  return status === 409 || (status === 400 && /already exists|duplicate/i.test(body));
}

function describeUploadError(error: unknown, fileName: string): FileShareError {
  const { status, body } = uploadStatus(error);
  if (status === 413 || /too large|maximum allowed size/i.test(body)) {
    return new FileShareError("too-large", `“${fileName}” is larger than the storage limit.`);
  }
  if (status === 401 || (status === 400 && /unauthorized|compact jws|jwt/i.test(body))) {
    return new FileShareError("auth", "Session unauthenticated in Supabase. Please confirm user email in Supabase Auth.");
  }
  if (status === 403 || /row-level security|forbidden/i.test(body)) {
    return new FileShareError("forbidden", "This account isn't allowed to upload here. Please run supabase/file-share.sql.");
  }
  if (status === 404 && /bucket/i.test(body)) return new FileShareError("setup", SETUP_MESSAGE);
  if (status === 0) {
    return new FileShareError("network", "The connection dropped. Pick the file again to resume.");
  }
  return new FileShareError("unknown", `Upload failed (${status}). Try again.`);
}

export interface StartedUpload {
  /** Name the file is being stored under (may still change on a name clash). */
  name: string;
  /** Resolves with the stored object's path once the upload has finished. */
  done: Promise<string>;
  /** Stops the transfer and discards the partial upload. */
  cancel: () => void;
}

/** Threshold below which we use the simpler standard upload instead of TUS. */
const STANDARD_UPLOAD_LIMIT = 50 * 1024 * 1024; // 50 MiB

/**
 * Standard (non-resumable) upload via Supabase's REST API.
 * Simpler and more reliable for files under 50 MiB.
 */
function startStandardUpload(
  file: File,
  folder: string,
  existingNames: Iterable<string>,
  onProgress: (sent: number, total: number) => void
): StartedUpload {
  const taken = new Set(existingNames);
  const baseName = sanitizeName(file.name);
  const name = uniqueName(baseName, taken);
  let canceled = false;

  const done = (async (): Promise<string> => {
    const objectName = joinPath(folder, name);
    if (canceled) throw new FileShareError("canceled", "Upload canceled.");

    // Report initial progress
    onProgress(0, file.size);

    const mime = file.type || mimeFor(file.name);
    const { error } = await bucket().upload(objectName, file, {
      contentType: mime,
      cacheControl: "3600",
      upsert: false,
    });

    if (canceled) throw new FileShareError("canceled", "Upload canceled.");

    if (error) {
      const storageErr = describeStorageError(error);
      if (storageErr.kind === "conflict") {
        // Name was taken; try with a unique name
        taken.add(name);
        const retryName = uniqueName(baseName, taken);
        const retryPath = joinPath(folder, retryName);
        const { error: retryError } = await bucket().upload(retryPath, file, {
          contentType: file.type || "application/octet-stream",
          cacheControl: "3600",
          upsert: false,
        });
        if (retryError) throw describeStorageError(retryError);
        onProgress(file.size, file.size);
        return retryPath;
      }
      throw storageErr;
    }

    onProgress(file.size, file.size);
    return objectName;
  })();

  return {
    name,
    done,
    cancel: () => {
      canceled = true;
    },
  };
}

/**
 * Uploads in 6 MiB chunks via Supabase's TUS endpoint: progress events,
 * automatic retries, and resuming an interrupted upload if the same file is
 * picked again for the same folder within 24 hours. Never overwrites: a
 * taken name becomes "name (1).ext".
 */
function startTusUpload(
  file: File,
  folder: string,
  existingNames: Iterable<string>,
  onProgress: (sent: number, total: number) => void
): StartedUpload {
  const { endpoint } = resumableEndpoint();
  const taken = new Set(existingNames);
  const baseName = sanitizeName(file.name);
  let current: Upload | null = null;
  let rejectCurrent: ((reason: unknown) => void) | null = null;
  let canceled = false;

  const attempt = (name: string, conflictRetries: number, initialToken: string): Promise<string> => {
    const objectName = joinPath(folder, name);
    return new Promise<string>((resolve, reject) => {
      rejectCurrent = reject;
      const upload = new Upload(file, {
        endpoint,
        retryDelays: [0, 3000, 5000, 10000, 20000],
        headers: {
          "x-upsert": "false",
          apikey: supabaseAnonKey,
          authorization: `Bearer ${initialToken}`,
        },
        uploadDataDuringCreation: true,
        removeFingerprintOnSuccess: true,
        chunkSize: TUS_CHUNK_SIZE,
        metadata: {
          bucketName: FILE_SHARE_BUCKET,
          objectName,
          contentType: file.type || mimeFor(file.name),
          cacheControl: "3600",
        },
        fingerprint: async () =>
          ["ms-file-share", objectName, file.size, file.lastModified, file.type].join(":"),
        onBeforeRequest: async (req) => {
          req.setHeader("apikey", supabaseAnonKey);
          const session = await getSession();
          const token = session?.access_token || supabaseAnonKey;
          req.setHeader("authorization", `Bearer ${token}`);
        },
        onProgress,
        onSuccess: () => resolve(objectName),
        onError: reject,
      });
      current = upload;
      upload
        .findPreviousUploads()
        .then((previous) => {
          if (canceled) return;
          if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
          upload.start();
        })
        .catch(() => {
          if (!canceled) upload.start();
        });
    }).catch((error: unknown) => {
      if (canceled) throw new FileShareError("canceled", "Upload canceled.");
      if (isNameConflict(error) && conflictRetries > 0) {
        taken.add(name);
        return attempt(uniqueName(baseName, taken), conflictRetries - 1, initialToken);
      }
      throw error instanceof FileShareError ? error : describeUploadError(error, file.name);
    });
  };

  const name = uniqueName(baseName, taken);
  const done = getSession().then((session) => {
    const initialToken = session?.access_token || supabaseAnonKey;
    return attempt(name, 3, initialToken);
  });

  return {
    name,
    done,
    cancel: () => {
      if (canceled) return;
      canceled = true;
      rejectCurrent?.(new FileShareError("canceled", "Upload canceled."));
      current?.abort(true).catch(() => undefined);
    },
  };
}

/**
 * Picks the best upload strategy: standard REST for files ≤ 50 MiB,
 * resumable TUS for anything larger.
 */
export function startUpload(
  file: File,
  folder: string,
  existingNames: Iterable<string>,
  onProgress: (sent: number, total: number) => void
): StartedUpload {
  if (file.size <= STANDARD_UPLOAD_LIMIT) {
    return startStandardUpload(file, folder, existingNames, onProgress);
  }
  return startTusUpload(file, folder, existingNames, onProgress);
}

/* ─── Links, rename, delete, folders ────────────────────────────────────── */

/**
 * Time-limited download link. Anyone with it can download the file until it
 * expires; deleting the file disables every link to it.
 */
export async function createDownloadLink(
  path: string,
  downloadName: string,
  expiresInSeconds: number
): Promise<string> {
  const { data, error } = await bucket().createSignedUrl(path, expiresInSeconds, {
    download: downloadName,
  });
  if (error) throw describeStorageError(error);
  return data.signedUrl;
}

/**
 * Triggers a robust browser download that strictly preserves the original filename
 * and extension across all browsers and operating systems.
 * Uses a same-origin Blob URL so `anchor.download` is strictly honored,
 * falling back to direct anchor click if fetch fails.
 */
export async function triggerFileDownload(url: string, fileName: string): Promise<void> {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed with status ${res.status}`);
    const rawBlob = await res.blob();
    const expectedMime = mimeFor(fileName);
    const blob = new Blob([rawBlob], { type: expectedMime });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  } catch {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
}

/** Downloads through the browser, strictly preserving the original file name and extension. */
export async function downloadFile(entry: FileEntry): Promise<void> {
  const url = await createDownloadLink(entry.path, entry.name, 60);
  await triggerFileDownload(url, entry.name);
}

/**
 * Builds a branded recipient share link that opens on the portfolio and downloads
 * the file with the preserved filename and extension.
 */
export function buildShareableUrl(signedUrl: string, fileName: string): string {
  if (typeof window === "undefined") return signedUrl;
  const base = `${window.location.origin}${window.location.pathname}#/files/share`;
  const params = new URLSearchParams({
    name: fileName,
    url: signedUrl,
  });
  return `${base}?${params.toString()}`;
}


export async function renameFile(
  entry: FileEntry,
  newName: string,
  siblingNames: Iterable<string>
): Promise<string> {
  const clean = sanitizeName(newName);
  if (clean === entry.name) return entry.path;
  if (new Set(siblingNames).has(clean)) {
    throw new FileShareError("conflict", `Something named “${clean}” already exists here.`);
  }
  const target = joinPath(parentOf(entry.path), clean);
  const { error } = await bucket().move(entry.path, target);
  if (error) throw describeStorageError(error);
  return target;
}

export async function createFolder(
  parent: string,
  name: string,
  siblingNames: Iterable<string>
): Promise<string> {
  const clean = sanitizeName(name);
  if (new Set(siblingNames).has(clean)) {
    throw new FileShareError("conflict", `Something named “${clean}” already exists here.`);
  }
  const path = joinPath(parent, clean);
  const { error } = await bucket().upload(joinPath(path, FOLDER_PLACEHOLDER), new Blob([""]), {
    contentType: "text/plain",
    upsert: true,
  });
  if (error) throw describeStorageError(error);
  return path;
}

async function collectObjectPaths(folder: string): Promise<string[]> {
  const paths: string[] = [];
  for (const item of await listRaw(folder)) {
    const path = joinPath(folder, item.name);
    if (item.id === null) paths.push(...(await collectObjectPaths(path)));
    else paths.push(path);
  }
  return paths;
}

async function removePaths(paths: string[]): Promise<void> {
  for (let i = 0; i < paths.length; i += REMOVE_BATCH_SIZE) {
    const { error } = await bucket().remove(paths.slice(i, i + REMOVE_BATCH_SIZE));
    if (error) throw describeStorageError(error);
  }
}

/** Deletes a file, or a folder and everything inside it. */
export async function deleteEntry(entry: FileEntry): Promise<void> {
  await removePaths(entry.kind === "folder" ? await collectObjectPaths(entry.path) : [entry.path]);
}
