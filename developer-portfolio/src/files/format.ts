import {
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileMusic,
  FilePlay,
  FileSpreadsheet,
  FileText,
  type LucideIcon,
} from "lucide-react";

const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  const rounded = exponent === 0 || value >= 100 ? Math.round(value).toString() : value.toFixed(1);
  return `${rounded} ${UNITS[exponent]}`;
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function formatDate(value: string | number | Date | null): string {
  if (value === null) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Short type label for the file list, e.g. "PDF", "JPG". */
export function typeLabel(name: string, mimeType: string): string {
  const ext = extensionOf(name);
  if (ext && ext.length <= 5) return ext.toUpperCase();
  const subtype = mimeType.split("/")[1];
  return subtype ? subtype.toUpperCase().slice(0, 5) : "FILE";
}

export const ARCHIVE = new Set(["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz"]);
export const SHEET = new Set(["csv", "xls", "xlsx", "ods", "numbers"]);
export const CODE = new Set(["json", "js", "ts", "tsx", "jsx", "py", "html", "css", "xml", "yml", "yaml", "sql", "sh"]);
export const TEXT = new Set(["pdf", "txt", "md", "doc", "docx", "rtf", "odt", "pages", "ppt", "pptx", "key"]);

/** Permitted detected file types per Requirement 5.3 */
export const ALLOWED_FILE_EXTENSIONS = new Set([
  "pdf",
  "txt",
  "text",
  "md",
  "markdown",
  "csv",
  "json",
  "docx",
  "xlsx",
  "pptx",
  "jpeg",
  "jpg",
  "png",
  "gif",
  "webp",
  "mp3",
  "wav",
  "mp4",
  "webm",
  "mov",
  "zip",
]);

export const ALLOWED_TYPES_DISPLAY =
  "PDF, TXT, MD, CSV, JSON, DOCX, XLSX, PPTX, JPEG, PNG, GIF, WebP, MP3, WAV, MP4, WebM, MOV, ZIP";

export const MAX_FILE_SIZE = 250 * 1024 * 1024; // 250 MiB (Req 5.1)
export const STORAGE_QUOTA = 5 * 1024 * 1024 * 1024; // 5 GiB (Req 5.2)

export function validateUploadFile(
  file: File,
  currentUsedBytes: number
): { valid: true } | { valid: false; error: string } {
  const ext = extensionOf(file.name);
  if (!ALLOWED_FILE_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: `“${file.name}” is not an accepted file type. Allowed types: ${ALLOWED_TYPES_DISPLAY}.`,
    };
  }

  if (file.size > MAX_FILE_SIZE) {
    return {
      valid: false,
      error: `“${file.name}” (${formatBytes(file.size)}) exceeds the maximum allowed file size of ${formatBytes(MAX_FILE_SIZE)}.`,
    };
  }

  if (currentUsedBytes + file.size > STORAGE_QUOTA) {
    const available = Math.max(0, STORAGE_QUOTA - currentUsedBytes);
    return {
      valid: false,
      error: `Uploading “${file.name}” (${formatBytes(file.size)}) would exceed the 5 GB storage quota (${formatBytes(available)} available).`,
    };
  }

  return { valid: true };
}

/** Computes SHA-256 fingerprint for file integrity (Req 6.4, 7.3) */
export async function computeSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digestBuffer = await crypto.subtle.digest("SHA-256", buffer);
  const hashArray = Array.from(new Uint8Array(digestBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function iconFor(name: string, mimeType: string): LucideIcon {
  const ext = extensionOf(name);
  if (mimeType.startsWith("image/")) return FileImage;
  if (mimeType.startsWith("video/")) return FilePlay;
  if (mimeType.startsWith("audio/")) return FileMusic;
  if (ARCHIVE.has(ext)) return FileArchive;
  if (SHEET.has(ext)) return FileSpreadsheet;
  if (CODE.has(ext)) return FileCode;
  if (TEXT.has(ext) || mimeType.startsWith("text/")) return FileText;
  return File;
}

