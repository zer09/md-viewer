# WSL Markdown Viewer

A local, read-only browser for Markdown files stored in WSL. It provides a lazy filesystem tree, filename search, sanitized Markdown rendering, collapsible heading sections, syntax highlighting, a table of contents, and light/dark themes.

## Run

```bash
bun install
bun run build
bun run start
```

Open [http://localhost:4173](http://localhost:4173) from Windows or WSL.

The production server binds only to `127.0.0.1`. The default allowed filesystem root is the current WSL user's home directory.

## Configuration

Use a comma-separated list to expose one or more directories:

```bash
MD_VIEWER_ROOTS="/home/gc/development,/mnt/c/Users/your-name/Documents" \
MD_VIEWER_PORT=4173 \
bun run start
```

Paths may also start with `~/`. Restart the service after changing configuration.

## Development

```bash
bun run dev
```

This starts the Vite frontend at `127.0.0.1:4173` and the API at `127.0.0.1:4174`.

Useful checks:

```bash
bun run typecheck
bun run build
```

## Safety model

- Read-only API: there are no write, rename, upload, or delete operations.
- Files must resolve inside a configured root.
- Symlinks that resolve outside a configured root are rejected.
- Only `.md` and `.markdown` documents are rendered.
- Only supported local image formats are served as assets.
- Markdown HTML is sanitized, and raw embedded scripts are not executed.
- Markdown files are limited to 5 MB; image assets are limited to 20 MB.

The service has no authentication because it is intended to remain bound to localhost. Do not change the bind address to `0.0.0.0` without adding authentication and reviewing the filesystem roots.
