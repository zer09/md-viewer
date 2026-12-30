import { useEffect, useRef, useState } from "react";
import type { RootInfo } from "../shared";
import { useDirectory } from "./api";

export function libraryRoot(roots: RootInfo[], id: string): RootInfo | undefined {
  const [baseId, ...parts] = id.split("/");
  const base = roots.find((root) => root.id === baseId);
  if (!base || !parts.length) return base;
  return { id, label: parts[parts.length - 1], path: `${base.path.replace(/\/$/, "")}/${parts.join("/")}` };
}

const recentRootsKey = "md-viewer-recent-roots";

export function recentRoots(roots: RootInfo[], saved: string | null, ...firstIds: string[]): RootInfo[] {
  const recent = new Map<string, RootInfo>();
  for (const id of firstIds) {
    const root = libraryRoot(roots, id);
    if (root && !recent.has(root.path)) recent.set(root.path, root);
  }

  let history: unknown;
  try {
    history = JSON.parse(saved ?? "[]");
  } catch {
    history = [];
  }
  if (Array.isArray(history)) {
    for (const entry of history) {
      if (typeof entry?.id !== "string" || recent.has(entry.path)) continue;
      const root = libraryRoot(roots, entry.id);
      // Configured root IDs are positional. A different folder can reuse an old ID.
      if (root && root.path === entry.path) recent.set(root.path, root);
    }
  }
  return [...recent.values()].slice(0, 10);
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
  const readRecent = (...ids: string[]) => {
    const saved = localStorage.getItem(recentRootsKey);
    // Keep the last choice from before the picker started tracking history.
    if (!saved) ids.push(localStorage.getItem("md-viewer-root") ?? "");
    return recentRoots(roots, saved, ...ids);
  };
  const [recent] = useState(() => readRecent(rootId));
  const [folder, setFolder] = useState(rootId);
  const [hidden, setHidden] = useState(false);
  const { entries, loading, error } = useDirectory(folder, "", hidden);
  const directories = entries.filter((entry) => entry.type === "directory");
  const [baseId, ...parts] = folder.split("/");
  const base = roots.find((root) => root.id === baseId)!;

  const chooseFolder = (id: string) => {
    dialog.current?.close();
    if (id === rootId) return;
    localStorage.setItem(recentRootsKey, JSON.stringify(readRecent(id, rootId)));
    onChange(id);
  };

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="folder-dialog" aria-labelledby="folder-title" onClose={onClose}>
      <h2 id="folder-title">Choose library root</h2>
      {recent.length > 1 && (
        <>
          <h3>Recent roots</h3>
          <div className="folder-list recent-roots">
            {recent.map((root) => {
              const current = root.id === rootId;
              return (
                <button type="button" key={root.id} className={`tree-row${current ? " selected" : ""}`}
                  title={root.path} aria-current={current} disabled={current} onClick={() => chooseFolder(root.id)}>
                  <strong>{root.label}</strong>
                  {current && <span>Current</span>}
                  <span dir="rtl"><bdi>{root.path}</bdi></span>
                </button>
              );
            })}
          </div>
          <h3>Browse folders</h3>
        </>
      )}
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
        <button type="button" className="choose-folder" disabled={loading || !!error} onClick={() => chooseFolder(folder)}>Use this folder</button>
      </footer>
    </dialog>
  );
}
