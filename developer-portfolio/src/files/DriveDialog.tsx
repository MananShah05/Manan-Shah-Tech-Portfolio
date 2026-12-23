import { useEffect, useState } from "react";
import { Dialog } from "./Dialog";
import {
  CODE_SECONDS, FileShareError, isNote, NOTE_LIMIT, readNote,
  retrievalCode, retrieveFile, type FileEntry,
} from "./fileShareClient";
import type { FileShareTheme } from "./theme";
import { fieldLabel, primaryButton, primaryStyle, secondaryButton, textInput } from "./ui";

export type DriveAction =
  | { type: "note" }
  | { type: "retrieve" }
  | { type: "code"; entry: FileEntry }
  | { type: "read"; entry: FileEntry };

interface Props {
  action: DriveAction;
  theme: FileShareTheme;
  onClose: () => void;
  onSave: (files: File[]) => boolean;
  onDownload: (entry: FileEntry) => void;
}

export function DriveDialog({action, theme, onClose, onSave, onDownload}: Props) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [found, setFound] = useState<FileEntry | null>(action.type === "read" ? action.entry : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    let active = true;
    const second = Math.floor(Date.now() / 1000);
    const timer = action.type === "code" ? window.setTimeout(() => setExpired(true),
      (second + CODE_SECONDS) * 1000 - Date.now()) : undefined;
    const task = action.type === "code" ? retrievalCode(action.entry, second)
      : found && isNote(found) ? readNote(found) : null;
    if (task) {
      setBusy(true);
      task.then(value => {
        if (active) setText(value);
      }).catch(() => {
        if (active) setError("Could not load this file. Refresh and try again.");
      }).finally(() => { if (active) setBusy(false); });
    }
    return () => { active = false; window.clearTimeout(timer); };
  }, [action, found]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setError("");
    } catch { setError("Select the text and copy it manually."); }
  };
  const title = {note: "Save text", read: "Private text", code: "Private code", retrieve: "Retrieve a file"}[action.type];
  const primary = {className: primaryButton(theme), style: primaryStyle(theme)};
  const copyButton = <button type="button" {...primary} disabled={!text} onClick={copy}>
    {copied ? "Copied" : action.type === "code" ? "Copy code" : "Copy text"}
  </button>;

  return <Dialog title={title} theme={theme} onClose={onClose}>
    <div className="space-y-4 text-sm">
      {action.type === "note" && (
        <form className="space-y-4" onSubmit={event => {
          event.preventDefault();
          const base = name.trim().replace(/\.txt$/i, "") || "Note-" + Date.now();
          const file = new File([text], base + ".txt", {type: "text/plain"});
          if (file.size > NOTE_LIMIT) return setError("Keep notes under 256 KB.");
          if (onSave([file])) onClose();
          else setError("Could not queue this note. Check available space and try again.");
        }}>
          <label className={fieldLabel(theme)}>File name (optional)
            <input className={textInput(theme)} value={name} maxLength={120} placeholder="My note"
              onChange={event => setName(event.target.value)} />
          </label>
          <textarea aria-label="Note text" data-autofocus="" className={textInput(theme) + " min-h-36 py-3"}
            placeholder="Type or paste text here" value={text} onChange={event => setText(event.target.value)} />
          <button type="submit" {...primary} disabled={!text.trim()}>Save as .txt</button>
        </form>
      )}
      {action.type === "code" && (expired ? <p>Code expired. Reopen this dialog to get another.</p> : <>
        <p className="break-all">{action.entry.name}</p>
        <p>Sign in on your other device and choose Enter code within 10 minutes.</p>
        <p className="font-mono text-2xl tracking-widest select-all" aria-label="Private code">{text}</p>
        {copyButton}
      </>)}
      {action.type === "retrieve" && !found && (
        <form className="space-y-4" onSubmit={async event => {
          event.preventDefault();
          setBusy(true);
          setError("");
          try { setFound(await retrieveFile(code)); }
          catch (err) { setError(err instanceof FileShareError ? err.message : "Could not find this file."); }
          finally { setBusy(false); }
        }}>
          <label className={fieldLabel(theme)}>Private code
            <input data-autofocus="" className={textInput(theme) + " uppercase font-mono"} value={code}
              autoComplete="off" maxLength={16} placeholder="9 characters" onChange={event => setCode(event.target.value)} />
          </label>
          <button type="submit" {...primary} disabled={busy || !code.trim()}>Find file</button>
        </form>
      )}
      {found && <>
        <p className="break-all">{found.name}</p>
        {isNote(found) && <textarea aria-label="Saved text" className={textInput(theme) + " min-h-36 py-3"} readOnly value={text} />}
        <div className="flex flex-wrap gap-2">
          {isNote(found) && copyButton}
          <button type="button" className={secondaryButton(theme)} onClick={() => { onDownload(found); onClose(); }}>Download</button>
        </div>
      </>}
      {busy && <p role="status">Loading…</p>}
      {error && <p role="alert" style={{color:theme.danger}}>{error}</p>}
    </div>
  </Dialog>;
}
