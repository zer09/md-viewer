import { useEffect, useRef, useState } from "react";
import type { RootInfo } from "../shared";
import { useDirectory } from "./api";

export function libraryRoot(roots: RootInfo[], id: string): RootInfo | undefined {
  const [baseId, ...parts] = id.split("/");
  const base = roots.find((root) => root.id === baseId);
  if (!base || !parts.length) return base;
  return { id, label: parts[parts.length - 1], path: `${base.path.replace(/\/$/, "")}/${parts.join("/")}` };
}

export function RootPicker({ roots, rootId, onChange }: {
  roots: RootInfo[];
  rootId: string;
  onChange: (root: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = libraryRoot(roots, rootId);
  return (
    <div className="root-picker">
      <span>Library root</span>
      <button type="button" className="root-trigger" title={current?.path} aria-haspopup="dialog"
        aria-label={`Change library root: ${current?.path ?? ""}`} disabled={!current} onClick={() => setOpen(true)}>
        <span dir="rtl"><bdi>{current?.path}</bdi></span><span aria-hidden="true">▾</span>
      </button>
      {open && <FolderDialog roots={roots} rootId={rootId} onChange={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
}

function FolderDialog({ roots, rootId, onChange, onClose }: {
  roots: RootInfo[];
  rootId: string;
  onChange: (root: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [folder, setFolder] = useState(rootId);
  const [hidden, setHidden] = useState(false);
  const { entries, loading, error } = useDirectory(folder, "", hidden);
  const directories = entries.filter((entry) => entry.type === "directory");
  const [baseId, ...parts] = folder.split("/");
  const base = roots.find((root) => root.id === baseId)!;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="folder-dialog" aria-labelledby="folder-title" onClose={onClose}>
      <h2 id="folder-title">Choose library root</h2>
      {roots.length > 1 && (
        <select aria-label="Configured root" value={baseId} onChange={(event) => setFolder(event.target.value)}>
          {roots.map((root) => <option value={root.id} key={root.id}>{root.path}</option>)}
        </select>
      )}
      <nav className="folder-path" aria-label="Folder path">
        <button type="button" onClick={() => setFolder(baseId)}>{base.path}</button>
        {parts.map((part, index) => (
          <span key={index}> / <button type="button" onClick={() => setFolder([baseId, ...parts.slice(0, index + 1)].join("/"))}>{part}</button></span>
        ))}
      </nav>
      <div className="folder-list" key={folder}>
        {parts.length > 0 && (
          <button type="button" className="tree-row" onClick={() => setFolder(folder.slice(0, folder.lastIndexOf("/")))}>↑ Parent folder</button>
        )}
        {loading && <div className="tree-status">Loading…</div>}
        {!loading && error && <div className="tree-status tree-error" role="alert">{error}</div>}
        {!loading && !error && directories.length === 0 && <div className="tree-status">No subfolders</div>}
        {!loading && !error && directories.map((entry) => (
          <button type="button" className="tree-row" key={entry.path} onClick={() => setFolder(`${folder}/${entry.name}`)}>
            <span aria-hidden="true">▸</span>{entry.name}
          </button>
        ))}
      </div>
      <footer>
        <label className="hidden-toggle"><input type="checkbox" checked={hidden} onChange={(event) => setHidden(event.target.checked)} />Hidden</label>
        <button type="button" className="text-button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="choose-folder" disabled={loading || !!error} onClick={() => {
          dialog.current?.close();
          if (folder !== rootId) onChange(folder);
        }}>Use this folder</button>
      </footer>
    </dialog>
  );
}
