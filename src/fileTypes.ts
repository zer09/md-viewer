const fileTypes = [
  { language: "markdown", label: "Markdown", icon: "MD", extensions: ["md", "markdown"] },
  { language: "python", label: "Python", icon: "Py", extensions: ["py"] },
  { language: "typescript", label: "TypeScript", icon: "TS", extensions: ["ts", "tsx"] },
  { language: "javascript", label: "JavaScript", icon: "JS", extensions: ["js", "jsx", "mjs", "cjs"] },
  { language: "json", label: "JSON", icon: "{}", extensions: ["json"] },
  { language: "sql", label: "SQL", icon: "SQL", extensions: ["sql"] },
  { language: "rust", label: "Rust", icon: "RS", extensions: ["rs"] },
  { language: "go", label: "Go", icon: "Go", extensions: ["go"] },
  { language: "html", label: "HTML", icon: "<>", extensions: ["html", "htm"] },
  { language: "css", label: "CSS", icon: "#", extensions: ["css"] },
  { language: "scss", label: "SCSS", icon: "SC", extensions: ["scss"] },
  { language: "bash", label: "Shell", icon: "$_", extensions: ["sh", "bash", "zsh"] },
] as const;

type FileType = (typeof fileTypes)[number];
export type FileLanguage = FileType["language"];
export type FileFilter = "all" | "markdown" | "code";

const byExtension = new Map<string, FileType>();
for (const type of fileTypes) {
  for (const extension of type.extensions) byExtension.set(extension, type);
}

export function fileType(path: string): FileType | undefined {
  const extension = /\.([a-z]+)$/i.exec(path)?.[1];
  return extension ? byExtension.get(extension.toLowerCase()) : undefined;
}

export function matchesFilter(path: string, filter: FileFilter): boolean {
  const type = fileType(path);
  if (!type) return false;
  if (filter === "all") return true;
  return filter === "markdown" ? type.language === "markdown" : type.language !== "markdown";
}
