import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { MAX_FILE_SIZE } from "./format";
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

export const OWNER_EMAIL = String(import.meta.env.VITE_FILE_SHARE_EMAIL ?? "mananshah.ms.01@gmail.com").trim();
export const isFileShareConfigured = Boolean(supabaseUrl && supabaseAnonKey);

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

/** The same owner check also guards every storage operation through RLS. */
export async function assertOwner(session: Session): Promise<void> {
  if (!session.user.id) throw new FileShareError("auth", "Sign in again.");
  const { data, error } = await getClient().rpc("is_file_share_owner");
  if (error) {
    await signOutQuietly();
    throw error.code === "PGRST202" || error.code === "42883"
      ? new FileShareError("setup", SETUP_MESSAGE)
      : new FileShareError("network", "Couldn't verify access. Try again.");
  }
  if (data !== true) {
    await signOutQuietly();
    throw new FileShareError("not-owner", "This account isn't allowed to use file sharing.");
  }
}

export async function signIn(password: string) {
  const { data, error } = await getClient().auth.signInWithPassword({ email: OWNER_EMAIL, password });
  if (error?.code === "email_provider_disabled") {
    throw new FileShareError("setup", "Enable the email provider in Supabase Auth for the owner account.");
  }
  if (error?.status === 429) throw new FileShareError("rate-limit", "Too many attempts. Wait before retrying.");
  if (error || !data.session) throw new FileShareError("auth", "Owner sign-in failed. Check your password and connection.");
  await assertOwner(data.session);
  return { email: data.session.user.email ?? OWNER_EMAIL };
}

export async function signOut(): Promise<void> {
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
  id: string | null;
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
    .filter((item) => item.name !== FOLDER_PLACEHOLDER && (folder || (item.name !== PART_ROOT && item.name !== RESERVATIONS)))
    .map((item): FileEntry => {
      const isFolder = item.id === null;
      const parts = isFolder ? null : parseMarker(item.name);
      return {
        id: item.id,
        kind: isFolder ? "folder" : "file",
        name: parts?.name ?? item.name,
        path: joinPath(folder, item.name),
        size: isFolder ? 0 : parts?.size ?? Number(item.metadata?.size ?? 0),
        mimeType: isFolder ? "" : parts ? mimeFor(parts.name) : String(item.metadata?.mimetype ?? ""),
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
const STANDARD_UPLOAD_LIMIT = TUS_CHUNK_SIZE;

/**
 * Standard (non-resumable) upload via Supabase's REST API.
 * Only used for files up to 6 MiB.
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
          ["ms-file-share", endpoint, objectName, file.size, file.lastModified, file.type].join(":"),
        onBeforeRequest: async (req) => {
          req.setHeader("apikey", supabaseAnonKey);
          const session = await getSession();
          if (!session) throw new FileShareError("auth", "Sign in again to upload.");
          const token = session.access_token;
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
    if (canceled) throw new FileShareError("canceled", "Upload canceled.");
    if (!session) throw new FileShareError("auth", "Sign in again to upload.");
    const initialToken = session.access_token;
    return attempt(name, folder.startsWith(PART_ROOT + "/") ? 0 : 3, initialToken);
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

// A visible marker is published only when every private part is stored.
// Stable part paths let a rename move just the marker.
const PART_ROOT = ".ms-parts";
const PART_BYTES = 7 * TUS_CHUNK_SIZE;
// Existing multipart objects created before the decimal cap remain readable.
const LEGACY_READ_LIMIT = 1024 ** 3;

function parseMarker(path: string) {
  const match = /^(.+)(\.ms-parts-(\d+)-([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}))$/.exec(path);
  if (!match) return null;
  const size = Number(match[3]);
  if (size <= PART_BYTES || size > LEGACY_READ_LIMIT) return null;
  const paths = Array.from({ length: Math.ceil(size / PART_BYTES) },
    (_, i) => `${PART_ROOT}/${match[4]}/${i}.part`);
  return { name: match[1], suffix: match[2], size, paths };
}

function startMultipart(file: File, folder: string, existing: Iterable<string>,
  progress: (sent: number, total: number) => void): StartedUpload {
  const name = uniqueName(sanitizeName(file.name), new Set(existing));
  const id = crypto.randomUUID();
  const marker = joinPath(folder, `${name}.ms-parts-${file.size}-${id}`);
  let current: StartedUpload | undefined;
  let canceled = false;
  const completed: string[] = [];
  const check = () => {
    if (canceled) throw new FileShareError("canceled", "Upload canceled.");
  };
  const done = (async () => {
    try {
      for (let offset = 0; offset < file.size; offset += PART_BYTES) {
        check();
        const part = new File([file.slice(offset, offset + PART_BYTES)], `${completed.length}.part`,
          { type: "application/octet-stream", lastModified: file.lastModified });
        current = startTusUpload(part, joinPath(PART_ROOT, id), [],
          sent => progress(offset + sent, file.size));
        completed.push(await current.done);
      }
      check();
      // The filename contains the manifest. No additional payload bytes are needed.
      const { error } = await bucket().upload(marker, new Blob([]), { contentType: "text/plain", upsert: false });
      if (error) throw describeStorageError(error);
      completed.push(marker);
      check();
      return marker;
    } catch (error) {
      await removePaths(completed).catch(() => undefined);
      if (error instanceof FileShareError && error.kind === "network") {
        throw new FileShareError("network", "Connection lost. Select the large file again to restart.");
      }
      throw error;
    }
  })();
  return { name, done, cancel() { canceled = true; current?.cancel(); } };
}

/**
 * Picks the best upload strategy: standard REST for files up to 6 MiB,
 * resumable TUS for anything larger.
 */
function startUpload(
  file: File,
  folder: string,
  existingNames: Iterable<string>,
  onProgress: (sent: number, total: number) => void
): StartedUpload {
  if (file.size > MAX_FILE_SIZE) {
    return { name: file.name, done: Promise.reject(new FileShareError("too-large", "Maximum file size is 1 GB.")), cancel() {} };
  }
  if (file.size > PART_BYTES) return startMultipart(file, folder, existingNames, onProgress);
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
  const parts = parseMarker(path);
  if (parts) {
    const { data, error } = await bucket().createSignedUrls(parts.paths, expiresInSeconds);
    if (error) throw describeStorageError(error);
    const urls = parts.paths.map(path => data.find(item => item.path === path)?.signedUrl);
    if (urls.some(url => !url)) throw new FileShareError("unknown", "Some file parts are unavailable.");
    return JSON.stringify({ size: parts.size, urls });
  }
  const { data, error } = await bucket().createSignedUrl(path, expiresInSeconds, {
    download: downloadName,
  });
  if (error) throw describeStorageError(error);
  return data.signedUrl;
}

function isStorageLink(value: string) {
  try {
    const url = new URL(value);
    return url.origin === new URL(supabaseUrl).origin &&
      url.pathname.startsWith(`/storage/v1/object/sign/${FILE_SHARE_BUCKET}/`) &&
      url.searchParams.has("token");
  } catch { return false; }
}

function readParts(value: string): { size: number; urls: string[] } | null {
  try {
    const { size, urls } = JSON.parse(value);
    if (!Number.isSafeInteger(size) || size <= PART_BYTES || size > LEGACY_READ_LIMIT ||
        !Array.isArray(urls) || urls.length !== Math.ceil(size / PART_BYTES) ||
        !urls.every(url => typeof url === "string" && isStorageLink(url))) return null;
    return { size, urls };
  } catch { return null; }
}

export function validDownload(value: string) {
  return isStorageLink(value) || !!readParts(value);
}

type Output = { write: (data: Blob) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> };
type SavePicker = (options: { suggestedName: string }) => Promise<{ createWritable: () => Promise<Output> }>;

export async function triggerFileDownload(value: string, fileName: string): Promise<void> {
  const parts = readParts(value);
  if (!parts && !isStorageLink(value)) throw new Error("Invalid file link.");
  const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  // Stream one part at a time to disk where available. Other browsers use blob-backed downloads.
  const output = parts && picker && navigator.userActivation?.isActive
    ? await (await picker.call(window, { suggestedName: fileName })).createWritable() : null;
  const blobs: Blob[] = [];
  try {
    let written = 0;
    for (const url of parts?.urls ?? [value]) {
      const response = await fetch(url, { credentials: "omit", redirect: "error" });
      if (!response.ok) throw new Error(`Download failed (${response.status})`);
      const blob = await response.blob();
      if (parts && blob.size !== Math.min(PART_BYTES, parts.size - written)) {
        throw new Error("Incomplete file part.");
      }
      if (output) await output.write(blob);
      else blobs.push(blob);
      written += blob.size;
    }
    if (output) return await output.close();
  } catch (error) {
    await output?.abort().catch(() => undefined);
    throw error;
  }
  const objectUrl = URL.createObjectURL(new Blob(blobs, { type: mimeFor(fileName) }));
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}

/** Downloads through the browser, strictly preserving the original file name and extension. */
export async function downloadFile(entry: FileEntry): Promise<void> {
  const url = await createDownloadLink(entry.path, entry.name, parseMarker(entry.path) ? 3600 : 60);
  await triggerFileDownload(url, entry.name);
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
  const target = joinPath(parentOf(entry.path), clean + (parseMarker(entry.path)?.suffix ?? ""));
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
  const paths = entry.kind === "folder" ? await collectObjectPaths(entry.path) : [entry.path];
  await removePaths(paths.flatMap(path => [...(parseMarker(path)?.paths ?? []), path]));
}

export const DRIVE_LIMIT = MAX_FILE_SIZE;
const RESERVATIONS = ".ms-reservations";

// Publish the requested byte count before checking capacity, so another
// signed-in device also sees uploads that have not finished yet.
export function startDriveUpload(file: File, folder: string, existing: string[],
  progress: (sent: number, total: number) => void): StartedUpload {
  const name = uniqueName(sanitizeName(file.name), new Set(existing));
  const cost = file.size;
  let transfer: StartedUpload | undefined;
  let canceled = false;
  const done = (async () => {
    if (cost > DRIVE_LIMIT) throw new FileShareError("too-large", "Maximum drive capacity is 1 GB.");
    const key = cost + "-" + crypto.randomUUID();
    const path = joinPath(RESERVATIONS, key);
    const { error } = await bucket().upload(path, new Blob([]), { upsert: false, contentType: "text/plain" });
    if (error) throw describeStorageError(error);
    try {
      const pending = await listRaw(RESERVATIONS);
      if (!pending.some(item => item.name === key)) {
        throw new FileShareError("network", "Could not verify available space. Try again.");
      }
      let reserved = 0;
      for (const item of pending) {
        const match = /^(\d+)-[a-f0-9-]{36}$/.exec(item.name);
        if (!match) continue;
        if (item.created_at && Date.parse(item.created_at) < Date.now() - 8 * 3600_000 && item.name !== key) {
          await removePaths([joinPath(RESERVATIONS, item.name)]).catch(() => undefined);
        } else reserved += Number(match[1]);
      }
      if (reserved + await driveUsage() > DRIVE_LIMIT) {
        throw new FileShareError("too-large", "Not enough space. Check uploads on your other devices.");
      }
      if (canceled) throw new FileShareError("canceled", "Upload canceled.");
      transfer = startUpload(file, folder, existing, progress);
      return await transfer.done;
    } finally {
      await removePaths([path]).catch(() => undefined);
    }
  })();
  return { name, done, cancel() { canceled = true; transfer?.cancel(); } };
}

export function possibleDuplicate(file: File, others: {name: string; size: number}[]) {
  const name = sanitizeName(file.name);
  return others.some(other => sanitizeName(other.name) === name && other.size === file.size);
}

export const NOTE_LIMIT = 256_000;

export function isNote(entry: FileEntry) {
  return entry.kind === "file" && /\.txt$/i.test(entry.name) && entry.size <= NOTE_LIMIT;
}

export async function readNote(entry: FileEntry) {
  if (!isNote(entry)) throw new FileShareError("too-large", "Choose a text file up to 256 KB.");
  const { data, error } = await bucket().download(entry.path);
  if (error) throw describeStorageError(error);
  return data.text();
}

// A locator, never a credential. Only the signed-in owner can list storage IDs.
// The first three digits identify the issue second within a 36^3 second cycle.
// Include the full timestamp in the fingerprint so codes don't repeat each cycle.
const CYCLE = 36 ** 3;
export const CODE_SECONDS = 600;

export async function retrievalCode(entry: FileEntry, second = Math.floor(Date.now() / 1000)) {
  if (!entry.id || entry.kind !== "file") throw new FileShareError("unknown", "Refresh the file list first.");
  const bytes = new TextEncoder().encode(entry.id + ":" + second);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const tag = new DataView(digest).getUint32(0) % (36 ** 6);
  return ((second % CYCLE).toString(36).padStart(3, "0") + tag.toString(36).padStart(6, "0")).toUpperCase();
}

export async function retrieveFile(input: string) {
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  const invalid = new FileShareError("unknown", "Code invalid or expired. Create a new code on your other device.");
  if (!/^[A-Z0-9]{9}$/.test(code)) throw invalid;
  const now = Math.floor(Date.now() / 1000);
  const issued = now - ((now - parseInt(code.slice(0, 3), 36)) % CYCLE);
  if (now - issued >= CODE_SECONDS) throw invalid;
  const session = await getSession();
  if (!session) throw new FileShareError("auth", "Sign in again.");
  await assertOwner(session);
  let match: FileEntry | undefined;
  const folders = [""];
  while (folders.length) {
    const entries = await listFolder(folders.pop()!);
    for (const entry of entries) {
      if (entry.kind === "folder") folders.push(entry.path);
      else if (await retrievalCode(entry, issued) === code) {
        if (match) throw invalid;
        match = entry;
      }
    }
  }
  if (!match || Date.now() >= (issued + CODE_SECONDS) * 1000) throw invalid;
  return match;
}

// Include hidden parts and incomplete transfers.
export async function driveUsage(): Promise<number> {
  const folders = [""];
  let bytes = 0;
  while (folders.length) {
    const folder = folders.pop()!;
    for (const item of await listRaw(folder)) {
      if (item.id === null) folders.push(joinPath(folder, item.name));
      else bytes += Number(item.metadata?.size ?? 0);
    }
  }
  return bytes;
}

// Use a fresh path so existing share links cannot expose the new version.
export async function finishReplacement(original: FileEntry, uploaded: Promise<string>) {
  const path = await uploaded;
  if (original.kind === "file" && path !== original.path) await deleteEntry(original);
}
