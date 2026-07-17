import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseMarkdown } from "./markdown";
import type { FileEntry, MarkdownDocument, RootInfo } from "./shared";

const MAX_MARKDOWN_BYTES = 5 * 1024 * 1024;
const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const SEARCH_RESULT_LIMIT = 100;
const SEARCH_DIRECTORY_LIMIT = 4_000;
const MARKDOWN_EXTENSION = /\.(?:md|markdown)$/i;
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
  const configured = process.env.MD_VIEWER_ROOTS?.split(",")
    .map((value) => value.trim())
    .filter(Boolean) ?? [os.homedir()];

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
        realPath,
      };
    }),
  );
}

function queryString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isInside(rootPath: string, targetPath: string): boolean {
  return targetPath === rootPath || targetPath.startsWith(`${rootPath}${path.sep}`);
}

function getRoot(roots: AllowedRoot[], id: string): AllowedRoot {
  const root = roots.find((candidate) => candidate.id === id);
  if (!root) throw new HttpError(400, "Unknown filesystem root");
  return root;
}

async function resolveSafePath(root: AllowedRoot, relativePath: string): Promise<string> {
  if (relativePath.includes("\0")) throw new HttpError(400, "Invalid path");

  const candidate = path.resolve(root.realPath, relativePath || ".");
  if (!isInside(root.realPath, candidate)) {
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
    if (entry.isFile() && MARKDOWN_EXTENSION.test(entry.name)) {
      visible.push({ name: entry.name, path: entryPath, type: "file" });
      continue;
    }
    if (entry.isSymbolicLink()) {
      try {
        const target = await resolveSafePath(root, entryPath);
        const targetStats = await fs.stat(target);
        if (targetStats.isDirectory()) {
          visible.push({ name: entry.name, path: entryPath, type: "directory" });
        } else if (targetStats.isFile() && MARKDOWN_EXTENSION.test(entry.name)) {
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
        MARKDOWN_EXTENSION.test(entry.name) &&
        relative.toLocaleLowerCase().includes(searchTerm)
      ) {
        results.push({ name: entry.name, path: relative, type: "file" });
        if (results.length >= SEARCH_RESULT_LIMIT) break;
      }
    }
  }

  return results;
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
  response.json(roots.map(({ id, label, path: rootPath }) => ({ id, label, path: rootPath })));
});

app.get("/api/files", async (request, response, next) => {
  try {
    const root = getRoot(roots, queryString(request.query.root));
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
    const root = getRoot(roots, queryString(request.query.root));
    const term = queryString(request.query.q).trim().toLocaleLowerCase();
    if (term.length < 2) return response.json([]);
    const results = await searchMarkdown(root, term, queryString(request.query.hidden) === "true");
    response.setHeader("Cache-Control", "no-store");
    response.json(results);
  } catch (error) {
    next(error);
  }
});

app.get("/api/document", async (request, response, next) => {
  try {
    const root = getRoot(roots, queryString(request.query.root));
    const relativePath = queryString(request.query.path);
    if (!MARKDOWN_EXTENSION.test(relativePath)) throw new HttpError(400, "Not a Markdown file");

    const filePath = await resolveSafePath(root, relativePath);
    const stats = await fs.stat(filePath);
    if (!stats.isFile()) throw new HttpError(400, "Path is not a file");
    if (stats.size > MAX_MARKDOWN_BYTES) throw new HttpError(413, "Markdown file exceeds the 5 MB limit");

    const markdown = await fs.readFile(filePath, "utf8");
    const parsed = await parseMarkdown(markdown, root.id, relativePath);
    const document: MarkdownDocument = {
      rootId: root.id,
      path: relativePath,
      filename: path.basename(relativePath),
      title: parsed.title,
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
      preambleHtml: parsed.preambleHtml,
      sections: parsed.sections,
    };

    response.setHeader("Cache-Control", "no-store");
    response.json(document);
  } catch (error) {
    next(error);
  }
});

app.get("/api/asset", async (request, response, next) => {
  try {
    const root = getRoot(roots, queryString(request.query.root));
    const relativePath = queryString(request.query.path);
    const mimeType = IMAGE_MIME_TYPES[path.extname(relativePath).toLocaleLowerCase()];
    if (!mimeType) throw new HttpError(400, "Only Markdown image assets can be served");

    const filePath = await resolveSafePath(root, relativePath);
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
app.listen(port, host, () => {
  console.log(`Markdown viewer ${production ? "running" : "API"} at http://${host}:${port}`);
  console.log(`Allowed roots: ${roots.map((root) => root.realPath).join(", ")}`);
});
