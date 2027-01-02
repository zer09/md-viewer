import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type SyntheticEvent } from "react";
import { fileType, matchesFilter, type FileFilter } from "../fileTypes";
import type { ChangeStatus, CodeDocument, DiffScope, DirtyResult, DocumentSection, DocumentView, FileEntry, MarkdownDocument, RootInfo } from "../shared";
import { fetchJson, useDirectory } from "./api";
import { CodeView } from "./CodeView";
import { libraryRoot, RootPicker } from "./RootPicker";

type Theme = "light" | "dark";
type SidebarTab = "library" | "outline";

interface RouteState {
  root: string;
  path: string;
  view?: DocumentView;
  scope?: DiffScope;
  split?: boolean;
}

interface FlatSection {
  section: DocumentSection;
  ancestors: string[];
}

function routeFromLocation(): RouteState {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");
  const scope = params.get("scope");
  return {
    root: params.get("root") || "",
    path: params.get("path") || "",
    view: view === "source" || view === "diff" ? view : undefined,
    scope: view === "diff" && (scope === "staged" || scope === "unstaged") ? scope : undefined,
    split: view === "diff" && params.get("layout") === "split",
  };
}

function routeUrl(route: RouteState): string {
  const params = new URLSearchParams();
  if (route.root) params.set("root", route.root);
  if (route.path) params.set("path", route.path);
  if (route.view && route.view !== "preview") params.set("view", route.view);
  if (route.view === "diff" && route.scope) params.set("scope", route.scope);
  if (route.view === "diff" && route.split) params.set("layout", "split");
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

function flattenSections(sections: DocumentSection[], ancestors: string[] = []): FlatSection[] {
  return sections.flatMap((section) => [
    { section, ancestors },
    ...flattenSections(section.children, [...ancestors, section.id]),
  ]);
}

function Icon({ children }: { children: ReactNode }) {
  return <span className="icon" aria-hidden="true">{children}</span>;
}

function FileIcon({ name }: { name: string }) {
  const type = fileType(name);
  if (!type) return null;
  return <span className={`file-icon file-${type.language}`} title={type.label} aria-hidden="true">{type.icon}</span>;
}

function DirectoryContents({
  rootId,
  directoryPath,
  selectedPath,
  includeHidden,
  filter,
  onSelect,
}: {
  rootId: string;
  directoryPath: string;
  selectedPath: string;
  includeHidden: boolean;
  filter: FileFilter;
  onSelect: (path: string) => void;
}) {
  const { entries, loading, error } = useDirectory(rootId, directoryPath, includeHidden);

  if (loading) return <div className="tree-status">Loading…</div>;
  if (error) return <div className="tree-status tree-error">{error}</div>;
  // Filter loaded files in place so switching file types keeps expanded folders open.
  const visible = filter === "all" ? entries : entries.filter((entry) => entry.type === "directory" || matchesFilter(entry.name, filter));
  if (visible.length === 0) return <div className="tree-status">No matching files</div>;

  return (
    <div className={directoryPath ? "tree-children" : "tree-root"}>
      {visible.map((entry) =>
        entry.type === "directory" ? (
          <DirectoryNode
            key={entry.path}
            entry={entry}
            rootId={rootId}
            selectedPath={selectedPath}
            includeHidden={includeHidden}
            filter={filter}
            onSelect={onSelect}
          />
        ) : (
          <a
            key={entry.path}
            href={routeUrl({ root: rootId, path: entry.path })}
            className={`tree-row file-row${selectedPath === entry.path ? " selected" : ""}`}
            title={entry.path}
            onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              onSelect(entry.path);
            }}
          >
            <FileIcon name={entry.name} />
            <span>{entry.name}</span>
          </a>
        ),
      )}
    </div>
  );
}

function DirectoryNode({
  entry,
  rootId,
  selectedPath,
  includeHidden,
  filter,
  onSelect,
}: {
  entry: FileEntry;
  rootId: string;
  selectedPath: string;
  includeHidden: boolean;
  filter: FileFilter;
  onSelect: (path: string) => void;
}) {
  const isSelectedAncestor = selectedPath.startsWith(`${entry.path}/`);
  const [open, setOpen] = useState(isSelectedAncestor);

  useEffect(() => {
    if (isSelectedAncestor) setOpen(true);
  }, [isSelectedAncestor]);

  return (
    <div className="tree-directory">
      <button
        type="button"
        className="tree-row directory-row"
        data-tree-path={entry.path}
        title={entry.path}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon>{open ? "▾" : "▸"}</Icon>
        <span>{entry.name}</span>
      </button>
      {open && (
        <DirectoryContents
          rootId={rootId}
          directoryPath={entry.path}
          selectedPath={selectedPath}
          includeHidden={includeHidden}
          filter={filter}
          onSelect={onSelect}
        />
      )}
    </div>
  );
}

const changeLabels = { M: "Modified", A: "Added", D: "Deleted", R: "Renamed", "?": "Untracked", U: "Unmerged" };

function Sidebar({
  roots,
  route,
  refresh,
  onRefresh,
  includeHidden,
  tocItems,
  documentTitle,
  activeTab,
  onHiddenChange,
  onRootChange,
  onSelect,
  onTabChange,
  onOpenTocItem,
}: {
  roots: RootInfo[];
  route: RouteState;
  refresh: number;
  onRefresh: () => void;
  includeHidden: boolean;
  tocItems: FlatSection[];
  documentTitle: string;
  activeTab: SidebarTab;
  onHiddenChange: (value: boolean) => void;
  onRootChange: (root: string) => void;
  onSelect: (path: string, view?: DocumentView, scope?: DiffScope) => void;
  onTabChange: (tab: SidebarTab) => void;
  onOpenTocItem: (item: FlatSection) => void;
}) {
  const [filter, setFilter] = useState<FileFilter | "dirty">(route.scope ? "dirty" : "all");
  const [changes, setChanges] = useState<DirtyResult | null>(null);
  const [groupChanges, setGroupChanges] = useState(!!route.scope);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FileEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");

  useEffect(() => {
    if (!route.root) return;
    const controller = new AbortController();
    setRefreshing(true);
    fetchJson<DirtyResult>(`/api/dirty?${new URLSearchParams({ root: route.root })}`, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setChanges(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setChanges({ unavailable: "Could not load Git changes." });
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [route.root, refresh]);

  useEffect(() => {
    // Dirty searches only the status list, never the rest of the filesystem.
    if (filter === "dirty" || query.trim().length < 2 || !route.root) {
      setResults([]);
      setSearching(false);
      setSearchError("");
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    setSearchError("");
    const timeout = window.setTimeout(() => {
      const params = new URLSearchParams({ root: route.root, q: query.trim(), filter });
      if (includeHidden) params.set("hidden", "true");
      fetchJson<FileEntry[]>(`/api/search?${params}`, controller.signal)
        .then(setResults)
        .catch((reason: unknown) => {
          if (!(reason instanceof DOMException && reason.name === "AbortError")) {
            setSearchError(reason instanceof Error ? reason.message : "Search failed");
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [query, route.root, includeHidden, filter]);

  const isSearch = query.trim().length >= 2;
  const unavailable = changes && "unavailable" in changes ? changes.unavailable : undefined;
  const dirtyFiles = useMemo(() => {
    if (!changes || !("files" in changes)) return [];
    if (includeHidden) return changes.files;
    return changes.files.filter((file) => !/(^|\/)\./.test(file.path));
  }, [changes, includeHidden]);
  const isDirty = filter === "dirty";
  let listingLabel = isSearch ? "Search results" : "Files";
  if (isDirty) listingLabel = "Git changes";

  function renderMatch(path: string, status?: ChangeStatus, scope?: DiffScope) {
    const name = path.split("/").pop()!;
    const view = status ? "diff" : undefined;
    const selected = route.path === path && (!status || route.scope === scope);
    return (
      <a
        key={path}
        href={routeUrl({ root: route.root, path, view, scope, split: route.split })}
        className={`search-result${selected ? " selected" : ""}`}
        aria-current={selected ? "page" : undefined}
        onClick={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onSelect(path, view, scope);
        }}
        title={status ? `${changeLabels[status]}: ${path}` : path}
      >
        {status && <span className="change-status" data-status={status} aria-label={changeLabels[status]}>{status}</span>}
        <FileIcon name={name} />
        <span><strong>{name}</strong><small>{path}</small></span>
      </a>
    );
  }

  function renderFiles() {
    if (!isDirty && !isSearch) {
      if (!route.root) return null;
      return (
        <DirectoryContents
          key={`${route.root}:${includeHidden}`}
          rootId={route.root}
          directoryPath=""
          selectedPath={route.path}
          includeHidden={includeHidden}
          filter={filter}
          onSelect={onSelect}
        />
      );
    }
    if (!isDirty) {
      if (searching) return <div className="tree-status">Searching…</div>;
      if (searchError) return <div className="tree-status tree-error">{searchError}</div>;
      if (!results.length) return <div className="tree-status">No matching files</div>;
      return results.map((entry) => renderMatch(entry.path));
    }

    if (unavailable) return <div className="tree-status tree-error">{unavailable}</div>;
    const searchTerm = query.trim().toLocaleLowerCase();
    const matches = dirtyFiles.filter((file) => file.path.toLocaleLowerCase().includes(searchTerm));
    if (!matches.length) {
      return <div className="tree-status">{searchTerm ? "No matching files" : "No changes in supported files"}</div>;
    }
    if (!groupChanges) return matches.map((file) => renderMatch(file.path, file.status));

    return (["staged", "unstaged"] as const).map((group) => {
      const files = matches.filter((file) => file[group]);
      return (
        <details className="change-group" key={group} open>
          <summary className="tree-row directory-row">
            <Icon>▸</Icon>
            {group === "staged" ? "Staged" : "Unstaged"}
            <span className="tab-count">{files.length}</span>
          </summary>
          {files.map((file) => renderMatch(file.path, file[group], group))}
          {!files.length && <div className="tree-status">{searchTerm ? "No matching files" : `No ${group} changes`}</div>}
        </details>
      );
    });
  }

  const outlineAvailable = tocItems.length > 0;

  return (
    <aside className="sidebar-panel">
      <div className="brand">
        <div className="brand-mark">M</div>
        <div>
          <strong>Markdown Library</strong>
          <span>Markdown and code in WSL</span>
        </div>
      </div>

      <div className="sidebar-tabs" role="tablist" aria-label="Sidebar view">
        <button
          type="button"
          id="library-tab"
          className={`sidebar-tab${activeTab === "library" ? " active" : ""}`}
          role="tab"
          aria-selected={activeTab === "library"}
          aria-controls="library-panel"
          onClick={() => onTabChange("library")}
        >
          Library
        </button>
        <button
          type="button"
          id="outline-tab"
          className={`sidebar-tab${activeTab === "outline" ? " active" : ""}`}
          role="tab"
          aria-selected={activeTab === "outline"}
          aria-controls="outline-panel"
          disabled={!outlineAvailable}
          onClick={() => onTabChange("outline")}
        >
          On this page
          {outlineAvailable && <span className="tab-count">{tocItems.length}</span>}
        </button>
      </div>

      <div
        id="library-panel"
        className="sidebar-tab-panel library-panel"
        role="tabpanel"
        aria-labelledby="library-tab"
        hidden={activeTab !== "library"}
      >
        <RootPicker roots={roots} rootId={route.root} onChange={onRootChange} />

        <div className="search-box">
          <Icon>⌕</Icon>
          <input
            id="file-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search files"
            aria-label="Search files"
          />
          {query && <button type="button" onClick={() => setQuery("")} aria-label="Clear search">×</button>}
        </div>

        <div className="file-filter" role="group" aria-label="File type">
          {(["all", "markdown", "code"] as const).map((value) => (
            <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {value.charAt(0).toUpperCase() + value.slice(1)}
            </button>
          ))}
          <button type="button" disabled={!changes || !!unavailable} title={unavailable ?? "Show changed files"}
            aria-pressed={isDirty} onClick={() => setFilter("dirty")}>
            Dirty {changes && "files" in changes && <span className="tab-count">{dirtyFiles.length}</span>}
          </button>
        </div>

        <div className="sidebar-label">
          <span>{listingLabel}</span>
          {(isDirty || (changes && "files" in changes)) && (
            <button type="button" className="refresh-changes" aria-label="Refresh Git changes" title="Refresh Git changes"
              disabled={refreshing} onClick={onRefresh}>↻</button>
          )}
          <label className="hidden-toggle" title="Include dotfiles and hidden directories">
            <input
              type="checkbox"
              checked={includeHidden}
              onChange={(event) => onHiddenChange(event.target.checked)}
            />
            Hidden
          </label>
        </div>

        {isDirty && !unavailable && (
          <div className="file-filter dirty-filter" role="group" aria-label="Git change grouping">
            <button type="button" aria-pressed={!groupChanges} onClick={() => setGroupChanges(false)}>All dirty</button>
            <button type="button" aria-pressed={groupChanges} onClick={() => setGroupChanges(true)}>Staged / Unstaged</button>
          </div>
        )}

        <nav className="file-tree" aria-label="Library files">{renderFiles()}</nav>
      </div>

      <div
        id="outline-panel"
        className="sidebar-tab-panel outline-panel"
        role="tabpanel"
        aria-labelledby="outline-tab"
        hidden={activeTab !== "outline"}
      >
        <TableOfContents items={tocItems} documentTitle={documentTitle} onOpen={onOpenTocItem} />
      </div>
    </aside>
  );
}

function SectionView({
  section,
  openIds,
  setSectionOpen,
}: {
  section: DocumentSection;
  openIds: Set<string>;
  setSectionOpen: (id: string, open: boolean) => void;
}) {
  const onToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    if (event.target === event.currentTarget) {
      setSectionOpen(section.id, event.currentTarget.open);
    }
  };

  return (
    <details className={`document-section depth-${section.depth}`} open={openIds.has(section.id)} onToggle={onToggle}>
      <summary id={section.id}>
        <span className="section-chevron" aria-hidden="true">›</span>
        <span className="section-title">{section.title}</span>
        <span className="section-anchor" aria-hidden="true">#</span>
      </summary>
      <div className="section-content">
        {section.html && <div className="markdown-body" dangerouslySetInnerHTML={{ __html: section.html }} />}
        {section.children.map((child) => (
          <SectionView
            key={child.id}
            section={child}
            openIds={openIds}
            setSectionOpen={setSectionOpen}
          />
        ))}
      </div>
    </details>
  );
}

function TableOfContents({
  items,
  documentTitle,
  onOpen,
}: {
  items: FlatSection[];
  documentTitle: string;
  onOpen: (item: FlatSection) => void;
}) {
  return (
    <div className="outline-content">
      <div className="outline-document">
        <span>Current document</span>
        <strong title={documentTitle}>{documentTitle}</strong>
      </div>
      <nav className="toc-panel" aria-label="Document outline">
        <div className="toc-items">
          {items.map((item) => (
            <a
              key={item.section.id}
              href={`#${item.section.id}`}
              className={`toc-depth-${item.section.depth}`}
              title={item.section.title}
              onClick={() => onOpen(item)}
            >
              {item.section.title}
            </a>
          ))}
        </div>
      </nav>
    </div>
  );
}

function Welcome() {
  return (
    <div className="welcome">
      <div className="welcome-symbol">M↓</div>
      <p className="eyebrow">LOCAL KNOWLEDGE, UNFOLDED</p>
      <h1>Markdown<br />and code.</h1>
      <p>Choose a file from the library to preview Markdown, read highlighted source, or compare changes with the latest Git commit.</p>
      <div className="welcome-hints">
        <span><kbd>/</kbd> Search files</span>
        <span><kbd>⌘</kbd><kbd>K</kbd> Focus search</span>
      </div>
    </div>
  );
}

export function App() {
  const [roots, setRoots] = useState<RootInfo[]>([]);
  const [route, setRoute] = useState<RouteState>(routeFromLocation);
  const isMarkdown = fileType(route.path)?.language === "markdown";
  const [refresh, setRefresh] = useState(0);
  const [content, setContent] = useState<MarkdownDocument | CodeDocument | null>(null);
  const view = route.view ?? (isMarkdown ? "preview" : "source");
  const views: DocumentView[] = isMarkdown ? ["preview", "source", "diff"] : ["source", "diff"];
  const workingTreeMissing = content?.view === "diff" && "workingTreeMissing" in content && content.workingTreeMissing;
  const markdownDocument = content?.view === "preview" ? content : null;
  const lastPreview = useRef("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [includeHidden, setIncludeHidden] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [peeking, setPeeking] = useState(false);
  const peekTimer = useRef<number | undefined>(undefined);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("library");
  const [copied, setCopied] = useState(false);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("md-viewer-theme");
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("md-viewer-theme", theme);
  }, [theme]);

  useEffect(() => {
    const filename = route.path.split("/").pop()?.replace(/\.(?:md|markdown)$/i, "") || "";
    const loadedTitle = markdownDocument?.path === route.path ? markdownDocument.title : "";
    const pageTitle = loadedTitle || filename;
    document.title = pageTitle ? `${pageTitle} · Markdown Library` : "Markdown Library";
  }, [markdownDocument, route.path]);

  useEffect(() => {
    fetchJson<RootInfo[]>("/api/roots")
      .then((availableRoots) => {
        setRoots(availableRoots);
        // An explicit link takes priority over the last folder chosen in this browser.
        const current = routeFromLocation();
        if (libraryRoot(availableRoots, current.root)) return;
        const saved = localStorage.getItem("md-viewer-root") || "";
        const first = availableRoots[0];
        const initialId = first.initialPath ? `${first.id}/${first.initialPath}` : first.id;
        const next = { root: libraryRoot(availableRoots, saved)?.id ?? initialId, path: "" };
        window.history.replaceState(null, "", routeUrl(next));
        setRoute(next);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not load roots"));
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(routeFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement | null;
      const isTyping = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if ((event.key === "/" && !isTyping) || ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === "k")) {
        event.preventDefault();
        setSidebarTab("library");
        setSidebarOpen(true);
        window.setTimeout(() => document.getElementById("file-search")?.focus(), 0);
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  useEffect(() => {
    if (!route.root || !route.path) {
      setContent(null);
      setLoading(false);
      setError("");
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({ root: route.root, path: route.path, view });
    if (view === "diff" && route.scope) params.set("scope", route.scope);
    setLoading(true);
    setError("");
    fetchJson<MarkdownDocument | CodeDocument>(`/api/document?${params}`, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setContent(result);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setContent(null);
          setError(reason instanceof Error ? reason.message : "Could not load document");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [route.root, route.path, route.scope, view, refresh]);

  const flatSections = useMemo(() => flattenSections(markdownDocument?.sections ?? []), [markdownDocument]);

  useEffect(() => {
    if (flatSections.length === 0 && sidebarTab === "outline") setSidebarTab("library");
  }, [flatSections, sidebarTab]);

  useEffect(() => {
    if (!content) return;
    if (content.view === "preview") {
      // Changing views should not reset the sections the reader collapsed.
      const key = `${content.rootId}:${content.path}`;
      if (lastPreview.current !== key) {
        lastPreview.current = key;
        setOpenIds(new Set(flatSections.map((item) => item.section.id)));
      }
      if (window.location.hash) {
        const timer = window.setTimeout(() => document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView(), 50);
        return () => window.clearTimeout(timer);
      }
    }
    document.querySelector(".reader-scroll")?.scrollTo(0, 0);
  }, [content, flatSections]);

  const navigate = (next: RouteState) => {
    window.history.pushState(null, "", routeUrl(next));
    setRoute(next);
  };

  const setSectionOpen = (id: string, open: boolean) => {
    setOpenIds((current) => {
      const next = new Set(current);
      if (open) next.add(id); else next.delete(id);
      return next;
    });
  };

  const openTocItem = (item: FlatSection) => {
    setOpenIds((current) => new Set([...current, ...item.ancestors, item.section.id]));
    if (window.innerWidth < 820) setSidebarOpen(false);
  };

  const activeRoot = libraryRoot(roots, route.root);
  const fullPath = activeRoot && route.path ? `${activeRoot.path.replace(/\/$/, "")}/${route.path}` : "";
  const pathParts = route.path.split("/").filter(Boolean);

  const copyPath = async () => {
    if (!fullPath) return;
    await navigator.clipboard.writeText(fullPath);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  useEffect(() => {
    if (sidebarOpen) setPeeking(false);
    return () => window.clearTimeout(peekTimer.current);
  }, [sidebarOpen]);

  const enterSidebar = (event: PointerEvent) => {
    if (sidebarOpen || peeking || event.pointerType !== "mouse") return;
    peekTimer.current = window.setTimeout(() => setPeeking(true), 200);
  };

  const leaveSidebar = (event: PointerEvent) => {
    window.clearTimeout(peekTimer.current);
    if (!peeking) return;
    // The menu button sits above the temporary panel so it can pin the sidebar.
    const next = event.relatedTarget;
    if (next instanceof Element && next.closest(".sidebar-wrap, .menu-button")) return;
    setPeeking(false);
  };

  const revealInTree = (directoryPath: string) => {
    setSidebarTab("library");
    setSidebarOpen(true);
    window.setTimeout(() => {
      const tree = document.querySelector<HTMLElement>(".file-tree");
      if (!tree) return;
      if (!directoryPath) {
        tree.scrollTo({ top: 0, left: 0, behavior: "smooth" });
        return;
      }
      const target = tree.querySelector<HTMLElement>(`[data-tree-path="${CSS.escape(directoryPath)}"]`);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    }, 0);
  };

  return (
    <div className={`app-shell${sidebarOpen ? "" : " sidebar-closed"}${peeking ? " sidebar-peek" : ""}`}>
      <div className="sidebar-wrap" onPointerEnter={enterSidebar} onPointerLeave={leaveSidebar}>
        <Sidebar
          key={route.root}
          roots={roots}
          route={route}
          refresh={refresh}
          onRefresh={() => setRefresh((value) => value + 1)}
          includeHidden={includeHidden}
          tocItems={flatSections}
          documentTitle={markdownDocument?.title ?? ""}
          activeTab={sidebarTab}
          onHiddenChange={setIncludeHidden}
          onRootChange={(root) => {
            localStorage.setItem("md-viewer-root", root);
            navigate({ root, path: "" });
          }}
          onSelect={(selectedPath, mode, scope) => {
            navigate({ root: route.root, path: selectedPath, view: mode, scope, split: mode === "diff" && route.split });
            if (window.innerWidth < 820) setSidebarOpen(false);
          }}
          onTabChange={setSidebarTab}
          onOpenTocItem={openTocItem}
        />
      </div>
      {sidebarOpen && <button type="button" className="mobile-scrim" aria-label="Close file browser" onClick={() => setSidebarOpen(false)} />}

      <main className="workspace">
        <header className="topbar">
          <button type="button" className="icon-button menu-button" onClick={() => setSidebarOpen((value) => !value)}
            onPointerLeave={leaveSidebar} aria-label="Toggle file browser" aria-expanded={sidebarOpen || peeking}
            title={peeking ? "Pin file browser" : "Toggle file browser"}>☰</button>
          <div className="breadcrumbs" title={fullPath}>
            {activeRoot && (
              <button type="button" className="breadcrumb-link root-crumb" onClick={() => revealInTree("")}>
                {activeRoot.label}
              </button>
            )}
            {pathParts.map((part, index) => {
              const current = index === pathParts.length - 1;
              const crumbPath = pathParts.slice(0, index + 1).join("/");
              return (
                <span key={`${part}-${index}`} className="breadcrumb-segment">
                  <i>/</i>
                  {current ? (
                    <a
                      className="breadcrumb-link current-crumb"
                      href={routeUrl(route)}
                      onClick={(event) => {
                        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        document.querySelector<HTMLElement>(".reader-scroll")?.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                    >
                      {part}
                    </a>
                  ) : (
                    <button type="button" className="breadcrumb-link" onClick={() => revealInTree(crumbPath)}>
                      {part}
                    </button>
                  )}
                </span>
              );
            })}
          </div>
          <div className="topbar-actions">
            {route.path && (
              <>
                {view === "preview" && markdownDocument && (
                  <>
                    <button type="button" className="text-button" onClick={() => setOpenIds(new Set(flatSections.map((item) => item.section.id)))}>Expand all</button>
                    <button type="button" className="text-button" onClick={() => setOpenIds(new Set())}>Collapse all</button>
                  </>
                )}
                <div className="view-switch" role="group" aria-label="Document view">
                  {views.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={view === mode}
                      disabled={workingTreeMissing && mode !== "diff"}
                      onClick={() => { if (mode !== view) navigate({ ...route, view: mode }); }}
                    >
                      {mode.charAt(0).toUpperCase() + mode.slice(1)}
                    </button>
                  ))}
                </div>
                <button type="button" className="icon-button copy-button" onClick={copyPath} title="Copy full path" aria-label="Copy full path">{copied ? "✓" : "⧉"}</button>
              </>
            )}
            <button type="button" className="icon-button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} title="Toggle theme" aria-label="Toggle theme">{theme === "dark" ? "☀" : "☾"}</button>
          </div>
        </header>

        <div className="reader-scroll">
          {loading ? (
            <div className="page-state"><div className="loader" /><span>{view === "diff" ? "Comparing changes…" : "Loading file…"}</span></div>
          ) : error ? (
            <div className="page-state error-state"><strong>Could not open this document</strong><span>{error}</span></div>
          ) : content && content.view !== "preview" ? (
            <CodeView
              content={content}
              filename={pathParts[pathParts.length - 1]}
              split={route.split === true}
              onSplitChange={(split) => navigate({ ...route, split })}
            />
          ) : markdownDocument ? (
            <div className="reader-layout">
              <article className="document">
                <header className="document-header">
                  <p className="eyebrow">MARKDOWN DOCUMENT</p>
                  <h1>{markdownDocument.title}</h1>
                  <div className="document-meta">
                    <span>{markdownDocument.filename}</span>
                    <span>{new Intl.NumberFormat().format(markdownDocument.size)} bytes</span>
                    <span>Updated {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(markdownDocument.modifiedAt))}</span>
                  </div>
                </header>
                {markdownDocument.preambleHtml && <div className="markdown-body preamble" dangerouslySetInnerHTML={{ __html: markdownDocument.preambleHtml }} />}
                <div className="sections">
                  {markdownDocument.sections.map((section) => (
                    <SectionView key={section.id} section={section} openIds={openIds} setSectionOpen={setSectionOpen} />
                  ))}
                </div>
                {markdownDocument.sections.length === 0 && !markdownDocument.preambleHtml && <div className="empty-document">This file is empty.</div>}
              </article>
            </div>
          ) : (
            <Welcome />
          )}
        </div>
      </main>
    </div>
  );
}
