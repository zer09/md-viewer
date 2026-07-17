export interface RootInfo {
  id: string;
  label: string;
  path: string;
}

export interface FileEntry {
  name: string;
  path: string;
  type: "directory" | "file";
}

export interface DocumentSection {
  id: string;
  depth: number;
  title: string;
  html: string;
  children: DocumentSection[];
}

export interface MarkdownDocument {
  rootId: string;
  path: string;
  filename: string;
  title: string;
  size: number;
  modifiedAt: string;
  preambleHtml: string;
  sections: DocumentSection[];
}
