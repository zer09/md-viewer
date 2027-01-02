export interface RootInfo {
  id: string;
  label: string;
  path: string;
  initialPath?: string;
}

export interface FileEntry {
  name: string;
  path: string;
  type: "directory" | "file";
}

export type ChangeStatus = "M" | "A" | "D" | "R" | "?" | "U";
export type DiffScope = "staged" | "unstaged";

export interface DirtyFile {
  path: string;
  status: ChangeStatus;
  staged?: ChangeStatus;
  unstaged?: ChangeStatus;
  previousPath?: string;
}

export type DirtyResult = { files: DirtyFile[] } | { unavailable: string };

export interface DocumentSection {
  id: string;
  depth: number;
  title: string;
  html: string;
  children: DocumentSection[];
}

export interface MarkdownDocument {
  view: "preview";
  rootId: string;
  path: string;
  filename: string;
  title: string;
  size: number;
  modifiedAt: string;
  preambleHtml: string;
  sections: DocumentSection[];
}

export type SourceToken = string | [text: string, className: string];

export interface CodeLine {
  oldNumber?: number;
  number?: number;
  tokens: SourceToken[];
}

export type CodeDocument =
  | { view: "source"; lines: CodeLine[] }
  | {
      view: "diff";
      scope?: DiffScope;
      lines: CodeLine[];
      added: number;
      removed: number;
      newFile: boolean;
      deleted?: boolean;
      workingTreeMissing?: boolean;
      previousPath?: string;
    }
  | { view: "diff"; unavailable: string };

export type DocumentView = MarkdownDocument["view"] | CodeDocument["view"];
