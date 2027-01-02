import express, { type NextFunction, type Request, type Response } from "express";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parseChanges } from "./changes";
import { fileType, matchesFilter, type FileFilter, type FileLanguage } from "./fileTypes";
import { parseMarkdown } from "./markdown";
import { diffDocument, sourceDocument } from "./source";
import type { CodeDocument, DiffScope, DirtyResult, FileEntry, MarkdownDocument, RootInfo } from "./shared";

const runFile = promisify(execFile);

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const SEARCH_RESULT_LIMIT = 100;
const SEARCH_DIRECTORY_LIMIT = 4_000;
const IMAGE_MIME_TYPES: Record<string, string> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

interface AllowedRoot extends RootInfo {
  realPath: string;
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function expandHome(value: string): string {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return value;
}

async function loadRoots(): Promise<AllowedRoot[]> {
  const setting = process.env.MD_VIEWER_ROOTS;
  const configured = setting?.split(",")
    .map((value) => value.trim())
    .filter(Boolean) ?? [path.sep];

  if (configured.length === 0) {
    throw new Error("MD_VIEWER_ROOTS does not contain a usable directory");
  }

  return Promise.all(
    configured.map(async (configuredPath, index) => {
      const absolutePath = path.resolve(expandHome(configuredPath));
      const realPath = await fs.realpath(absolutePath);
      const stats = await fs.stat(realPath);
      if (!stats.isDirectory()) throw new Error(`${absolutePath} is not a directory`);
      return {
        id: `root-${index}`,
        label: path.basename(realPath) || realPath,
        path: absolutePath,
        // Start in the user's home without making it the boundary for Parent folder.
        initialPath: setting === undefined ? path.relative(absolutePath, os.homedir()) : undefined,
        realPath,
      };
    }),
  );
}

function queryString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isInside(rootPath: string, targetPath: string): boolean {
  // Joining keeps the filesystem root as "/" instead of checking for a "//" prefix.
  return targetPath === rootPath || targetPath.startsWith(path.join(rootPath, path.sep));
}

async function getRoot(roots: AllowedRoot[], id: string): Promise<AllowedRoot> {
  // A scoped ID keeps file paths and Markdown links relative to the chosen folder.
  const [baseId, ...parts] = id.split("/");
  const root = roots.find((candidate) => candidate.id === baseId);
  if (!root) throw new HttpError(400, "Unknown filesystem root");
  if (!parts.length) return root;
  if (parts.some((part) => !part || part === "." || part === "..")) throw new HttpError(400, "Invalid library folder");

  const realPath = await resolveSafePath(root, parts.join("/"));
  if (!(await fs.stat(realPath)).isDirectory()) throw new HttpError(400, "Library root is not a directory");
  return { id, label: parts[parts.length - 1], path: path.join(root.path, ...parts), realPath };
}

async function resolveSafePath(root: AllowedRoot, relativePath: string): Promise<string> {
  if (path.isAbsolute(relativePath) || relativePath.includes("\0")) throw new HttpError(400, "Invalid path");

  // At /, resolve would silently turn ../folder into /folder.
  const candidate = path.resolve(root.realPath, relativePath || ".");
  if (relativePath.split(path.sep).includes("..") || !isInside(root.realPath, candidate)) {
    throw new HttpError(403, "Path is outside the configured root");
  }

  let realPath: string;
  try {
    realPath = await fs.realpath(candidate);
  } catch {
    throw new HttpError(404, "Path not found");
  }

  if (!isInside(root.realPath, realPath)) {
    throw new HttpError(403, "Symlink target is outside the configured root");
  }
  return realPath;
}

function apiPath(parent: string, name: string): string {
  return path.posix.join(parent.replaceAll("\\", "/"), name);
}

async function listDirectory(root: AllowedRoot, relativePath: string, includeHidden: boolean): Promise<FileEntry[]> {
  const directoryPath = await resolveSafePath(root, relativePath);
  const stats = await fs.stat(directoryPath);
  if (!stats.isDirectory()) throw new HttpError(400, "Path is not a directory");

  const entries = await fs.readdir(directoryPath, { withFileTypes: true });
  const visible: FileEntry[] = [];

  for (const entry of entries) {
    if (!includeHidden && entry.name.startsWith(".")) continue;
    const entryPath = apiPath(relativePath, entry.name);

    if (entry.isDirectory()) {
      visible.push({ name: entry.name, path: entryPath, type: "directory" });
      continue;
    }
    const type = fileType(entry.name);
    if (entry.isFile() && type) {
      visible.push({ name: entry.name, path: entryPath, type: "file" });
      continue;
    }
    if (entry.isSymbolicLink()) {
      try {
        const target = await resolveSafePath(root, entryPath);
        const targetStats = await fs.stat(target);
        if (targetStats.isDirectory()) {
          visible.push({ name: entry.name, path: entryPath, type: "directory" });
        } else if (targetStats.isFile() && type && type.language === fileType(target)?.language) {
          visible.push({ name: entry.name, path: entryPath, type: "file" });
        }
      } catch {
        // Unsafe or broken symlinks are intentionally invisible.
      }
    }
  }

  return visible.sort((left, right) => {
    if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" });
  });
}

async function searchMarkdown(
  root: AllowedRoot,
  searchTerm: string,
  includeHidden: boolean,
  filter: FileFilter,
): Promise<FileEntry[]> {
  const results: FileEntry[] = [];
  const queue: Array<{ absolute: string; relative: string }> = [{ absolute: root.realPath, relative: "" }];
  const ignoredDirectories = new Set([".git", ".cache", "node_modules"]);
  let visitedDirectories = 0;

  while (queue.length > 0 && results.length < SEARCH_RESULT_LIMIT) {
    if (visitedDirectories >= SEARCH_DIRECTORY_LIMIT) break;
    const current = queue.shift()!;
    visitedDirectories += 1;

    let entries;
    try {
      entries = await fs.readdir(current.absolute, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!includeHidden && entry.name.startsWith(".")) continue;
      const relative = apiPath(current.relative, entry.name);

      if (entry.isDirectory()) {
        if (!ignoredDirectories.has(entry.name)) {
          queue.push({ absolute: path.join(current.absolute, entry.name), relative });
        }
      } else if (
        entry.isFile() &&
        relative.toLocaleLowerCase().includes(searchTerm) &&
        matchesFilter(entry.name, filter)
      ) {
        results.push({ name: entry.name, path: relative, type: "file" });
        if (results.length >= SEARCH_RESULT_LIMIT) break;
      }
    }
  }

  return results;
}

async function openGit(root: AllowedRoot, cwd: string) {
  const git = async (...args: string[]) => {
    const result = await runFile("git", ["--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      env: {
        PATH: process.env.PATH,
        GIT_CEILING_DIRECTORIES: path.dirname(root.realPath),
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_REPLACE_OBJECTS: "1",
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: "",
      },
      timeout: 3000,
      maxBuffer: MAX_DOCUMENT_BYTES,
    });
    return result.stdout;
  };

  // A worktree's .git file can point to metadata outside the library.
  const paths = await git("rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--show-toplevel");
  const directories = paths.replace(/\n$/, "").split("\n");
  if (directories.length !== 3) throw new Error("Could not verify the Git repository location.");
  for (const directory of directories) {
    await resolveSafePath(root, path.relative(root.realPath, directory));
  }
  return { git, top: directories[2] };
}

type Git = (...args: string[]) => Promise<string>;

async function readChanges(git: Git, includeUntracked: boolean) {
  // Git status can run clean filters. Do not let a repository launch a program.
  const keys = await git("config", "--name-only", "--list", "-z");
  if (keys.split("\0").some((key) => /^filter\..*\.(clean|process)$/is.test(key))) {
    throw new HttpError(409, "Dirty is unavailable because this repository uses external Git filters.");
  }
  const untracked = includeUntracked ? "all" : "no";
  const output = await git("status", "--porcelain=v1", "-z", "--renames", "--ignore-submodules=all", `--untracked-files=${untracked}`);
  return parseChanges(output);
}

async function dirtyFiles(root: AllowedRoot): Promise<DirtyResult> {
  const unavailable = "Choose a Git repository root to use Dirty.";
  try {
    // Never search down from a parent folder or run status on a containing repository.
    await resolveSafePath(root, ".git");
    const { git, top } = await openGit(root, root.realPath);
    if (top !== root.realPath) return { unavailable };
    return { files: await readChanges(git, true) };
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return { unavailable };
    if (error instanceof HttpError && error.status === 409) return { unavailable: error.message };
    return { unavailable: "Could not read Git status for this library root." };
  }
}

async function readIndexFile(git: Git, name: string): Promise<string | null> {
  // Git can also list children of a directory. Only read the exact file's blob.
  const entries = await git("ls-files", "--stage", "-z", "--", name);
  const entry = entries.split("\0").find((record) => record.slice(record.indexOf("\t") + 1) === name);
  if (!entry) return null;
  const blob = /^100(?:644|755) ([a-f0-9]+) (\d)\t/.exec(entry);
  if (!blob) throw new HttpError(409, "This path is not a regular file in the staging area.");
  // A conflict has multiple versions instead of a single stage-zero file.
  if (blob[2] !== "0") throw new HttpError(409, "Unresolved conflict. Use All dirty to compare with HEAD.");
  if (Number(await git("cat-file", "-s", blob[1])) > MAX_DOCUMENT_BYTES) {
    throw new HttpError(409, "The staged file exceeds the 5 MB limit.");
  }
  return git("cat-file", "blob", blob[1]);
}

async function readHeadFile(git: Git, name: string, atRoot: boolean, deleted: boolean) {
  const lookup = (file: string) => git("ls-tree", "-lz", "--full-tree", "HEAD", "--", file);
  let entry = "";
  let previousPath: string | undefined;
  if (!deleted) {
    try {
      entry = await lookup(name);
    } catch (error) {
      // Before the first commit, every file in the selected repository is new.
      if (atRoot && !(await git("rev-parse", "--revs-only", "HEAD")).trim()) return { text: null, previousPath };
      throw error;
    }
  }
  if (!entry && atRoot) {
    // Git paths come from the repository, not a browser-supplied rename source.
    const change = (await readChanges(git, false)).find((file) => file.path === name);
    previousPath = change?.previousPath;
    if (previousPath) entry = await lookup(previousPath);
    else if (deleted && (change?.status === "D" || change?.status === "U")) entry = await lookup(name);
  }
  if (!entry) return { text: null, previousPath };
  const blob = /^100(?:644|755) blob ([a-f0-9]+) +(\d+)\t/.exec(entry);
  if (!blob) throw new HttpError(409, "This path was not a regular file in the latest commit.");
  if (Number(blob[2]) > MAX_DOCUMENT_BYTES) throw new HttpError(409, "The committed file exceeds the 5 MB limit.");
  return { text: await git("cat-file", "blob", blob[1]), previousPath };
}

async function readGitDiff(
  root: AllowedRoot, relativePath: string, filePath: string | null, language: FileLanguage, scope?: DiffScope,
): Promise<CodeDocument> {
  let before: string | null;
  let after = filePath && scope !== "staged" ? await fs.readFile(filePath, "utf8") : null;
  let previousPath: string | undefined;
  try {
    // Dirty groups belong to the selected repository, even if a file's directory was removed.
    const cwd = scope || !filePath ? root.realPath : await resolveSafePath(root, path.dirname(relativePath));
    const { git, top } = await openGit(root, cwd);
    const atRoot = top === root.realPath;
    if (scope && !atRoot) throw new HttpError(409, "Choose a Git repository root to compare staged or unstaged changes.");
    const name = path.relative(top, path.join(root.realPath, relativePath));
    if (scope === "unstaged") {
      before = await readIndexFile(git, name);
    } else {
      if (scope === "staged") after = await readIndexFile(git, name);
      const head = await readHeadFile(git, name, atRoot, after === null);
      before = head.text;
      previousPath = head.previousPath;
    }
    if (before === null && after === null) throw new HttpError(404, "Path not found");
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) return { view: "diff", unavailable: error.message };
    if (!filePath || (error instanceof HttpError && error.status === 404)) throw new HttpError(404, "Path not found");
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { view: "diff", unavailable: "Git is not installed or is not on the server's PATH." };
    }
    return { view: "diff", unavailable: "Diff needs a readable Git repository with a commit inside this library root." };
  }
  const diff = diffDocument(before, after ?? "", language);
  if (diff.view === "diff" && "lines" in diff) {
    if (scope) diff.scope = scope;
    if (after === null) diff.deleted = true;
    if (!filePath) diff.workingTreeMissing = true;
    if (previousPath) diff.previousPath = previousPath;
  }
  return diff;
}

const roots = await loadRoots();
const app = express();

app.disable("x-powered-by");
app.use((_request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  next();
});

app.get("/api/roots", (_request, response) => {
  response.json(roots.map(({ id, label, path: rootPath, initialPath }) => ({ id, label, path: rootPath, initialPath })));
});

app.get("/api/files", async (request, response, next) => {
  try {
    const root = await getRoot(roots, queryString(request.query.root));
    const entries = await listDirectory(
      root,
      queryString(request.query.path),
      queryString(request.query.hidden) === "true",
    );
    response.setHeader("Cache-Control", "no-store");
    response.json(entries);
  } catch (error) {
    next(error);
  }
});

app.get("/api/search", async (request, response, next) => {
  try {
    const root = await getRoot(roots, queryString(request.query.root));
    const term = queryString(request.query.q).trim().toLocaleLowerCase();
    if (term.length < 2) return response.json([]);
    const filter = queryString(request.query.filter) || "all";
    if (filter !== "all" && filter !== "markdown" && filter !== "code") throw new HttpError(400, "Unknown file filter");
    const results = await searchMarkdown(root, term, queryString(request.query.hidden) === "true", filter);
    response.setHeader("Cache-Control", "no-store");
    response.json(results);
  } catch (error) {
    next(error);
  }
});

app.get("/api/dirty", async (request, response, next) => {
  try {
    const root = await getRoot(roots, queryString(request.query.root));
    response.setHeader("Cache-Control", "no-store");
    response.json(await dirtyFiles(root));
  } catch (error) {
    next(error);
  }
});

app.get("/api/document", async (request, response, next) => {
  try {
    const root = await getRoot(roots, queryString(request.query.root));
    const relativePath = queryString(request.query.path);
    const type = fileType(relativePath);
    if (!type) throw new HttpError(400, "Unsupported file type");

    const view = queryString(request.query.view);
    const scope = view === "diff" ? request.query.scope : undefined;
    if (scope !== undefined && scope !== "staged" && scope !== "unstaged") throw new HttpError(400, "Unknown diff scope");
    response.setHeader("Cache-Control", "no-store");
    let filePath: string;
    try {
      filePath = await resolveSafePath(root, relativePath);
    } catch (error) {
      if (view === "diff" && error instanceof HttpError && error.status === 404) {
        return response.json(await readGitDiff(root, relativePath, null, type.language, scope));
      }
      throw error;
    }
    // A Markdown symlink must not turn a script into a previewable document.
    if (fileType(filePath)?.language !== type.language) throw new HttpError(400, "File type does not match the link");
    const stats = await fs.stat(filePath);
    if (!stats.isFile()) throw new HttpError(400, "Path is not a file");
    if (scope !== "staged" && stats.size > MAX_DOCUMENT_BYTES) throw new HttpError(413, "File exceeds the 5 MB limit");
    if (view === "diff") {
      const name = scope ? relativePath : path.relative(root.realPath, filePath);
      return response.json(await readGitDiff(root, name, filePath, type.language, scope));
    }

    const text = await fs.readFile(filePath, "utf8");
    if (view === "source" || type.language !== "markdown") return response.json(sourceDocument(text, type.language));

    const parsed = await parseMarkdown(text, root.id, relativePath);
    const document: MarkdownDocument = {
      view: "preview",
      rootId: root.id,
      path: relativePath,
      filename: path.basename(relativePath),
      title: parsed.title,
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
      preambleHtml: parsed.preambleHtml,
      sections: parsed.sections,
    };

    response.json(document);
  } catch (error) {
    next(error);
  }
});

app.get("/api/asset", async (request, response, next) => {
  try {
    const root = await getRoot(roots, queryString(request.query.root));
    const relativePath = queryString(request.query.path);
    const mimeType = IMAGE_MIME_TYPES[path.extname(relativePath).toLocaleLowerCase()];
    if (!mimeType) throw new HttpError(400, "Only Markdown image assets can be served");

    const filePath = await resolveSafePath(root, relativePath);
    if (IMAGE_MIME_TYPES[path.extname(filePath).toLowerCase()] !== mimeType) throw new HttpError(400, "Image type does not match the link");
    const stats = await fs.stat(filePath);
    if (!stats.isFile()) throw new HttpError(400, "Asset path is not a file");
    if (stats.size > MAX_ASSET_BYTES) throw new HttpError(413, "Image exceeds the 20 MB limit");

    response.setHeader("Content-Type", mimeType);
    response.setHeader("Content-Length", stats.size.toString());
    response.setHeader("Cache-Control", "private, max-age=60");
    response.setHeader("Content-Security-Policy", "sandbox");
    response.sendFile(filePath);
  } catch (error) {
    next(error);
  }
});

if (process.env.NODE_ENV === "production") {
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const distributionPath = path.resolve(moduleDirectory, "../dist");
  app.use(express.static(distributionPath));
  app.use((request, response, next) => {
    if (request.method !== "GET" || !request.accepts("html")) return next();
    response.sendFile(path.join(distributionPath, "index.html"));
  });
}

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  const status = error instanceof HttpError ? error.status : 500;
  const message = error instanceof Error ? error.message : "Unexpected server error";
  if (status === 500) console.error(error);
  response.status(status).json({ error: message });
});

const production = process.env.NODE_ENV === "production";
const port = Number(process.env.MD_VIEWER_PORT || (production ? 4173 : 4174));
const host = "127.0.0.1";
export const server = app.listen(port, host, () => {
  console.log(`Markdown viewer ${production ? "running" : "API"} at http://${host}:${port}`);
  console.log(`Allowed roots: ${roots.map((root) => root.realPath).join(", ")}`);
});
