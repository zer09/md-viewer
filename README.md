# WSL Markdown Viewer

A local, read-only browser for Markdown and source files stored in WSL. It provides a lazy filesystem tree, filename search, sanitized Markdown rendering, collapsible heading sections, syntax highlighting, a table of contents, and light/dark themes. You can also compare edits with the latest Git commit inline or side by side.

## Run

```bash
bun install
bun run build
bun run start
```

Open [http://localhost:4173](http://localhost:4173) from Windows or WSL.

The production server binds only to `127.0.0.1`. The default allowed filesystem root is the current WSL user's home directory.

## Choose a library root

Click **Library root**, browse to a folder, then select **Use this folder**. The file tree, search, documents, and images are scoped to that folder.

To switch back to a project, open **Library root** and click its name under **Recent roots**. The browser remembers up to 10 roots, most recent first. You can still browse with the folder path or **Parent folder**. Local links keep their own library root.

The picker can only enter directories within a configured root. Choosing a folder does not remove access to the rest of the configured roots. To limit what the service can read, set `MD_VIEWER_ROOTS` and restart the server.

## Supported files

The library shows **All** supported files by default. Select **Markdown** or **Code** to filter the file tree and filename search. The filter only changes what the sidebar shows. Set `MD_VIEWER_ROOTS` to limit which directories the service can read.

| Language | Extensions |
| --- | --- |
| Markdown | `.md`, `.markdown` |
| Python | `.py` |
| TypeScript | `.ts`, `.tsx` |
| JavaScript | `.js`, `.jsx`, `.mjs`, `.cjs` |
| JSON | `.json` |
| SQL | `.sql` |
| Rust | `.rs` |
| Go | `.go` |
| HTML | `.html`, `.htm` |
| CSS and SCSS | `.css`, `.scss` |
| Shell scripts | `.sh`, `.bash`, `.zsh` |

## Review Git changes

Choose the top-level folder of a Git repository to enable **Dirty**. The viewer checks that folder only. It does not search for repositories inside it or inspect a parent repository. The working tree and Git metadata must be inside the selected folder. Dirty stays disabled if the repository requires external Git filters.

Dirty counts supported files with staged, unstaged, or untracked changes. Git excludes ignored untracked files. The **Hidden** checkbox also applies to the count and list. Status letters indicate modified (`M`), added (`A`), deleted (`D`), renamed (`R`), untracked (`?`), or unmerged (`U`) files.

**All dirty** lists each path once by default. Choose **Staged / Unstaged** to see two collapsible groups. A partially staged file appears in both groups with its status for each. Untracked files and unresolved conflicts appear under **Unstaged**.

Selecting a file in either group opens the full diff against the latest commit. Search filters the change list without scanning the folder again. Use **Refresh Git changes** beside the list heading to reload the list and the open file after editing in another application.

## Document views

Markdown opens in Preview. Code opens in Source and has no Preview option. The URL keeps the selected view when you reload or share a local link.

- **Preview** renders Markdown. Returning to Preview keeps the sections you collapsed.
- **Source** shows the file as written, with line numbers and syntax highlighting based on its extension. Markdown code fences can specify their own language.
- **Diff** compares the file on disk with the latest Git commit (`HEAD`). It includes staged and unstaged edits, shows new files as additions, and ignores differences between Windows and Unix line endings.

Diff opens in **Inline** by default, with removed and added lines in one column. Choose **Side-by-side** to see the commit on the left and the file on disk on the right. Both layouts use stronger red and green backgrounds to highlight the words that changed. The URL keeps the selected layout.

Diff requires Git on the server. The working tree and Git metadata must be inside the selected library root. Before the first commit in a selected repository, files appear as additions. Preview and Source work without Git.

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
bun test
bun run typecheck
bun run build
```

## Safety model

- Read-only API: there are no write, rename, upload, or delete operations.
- Files must resolve inside a configured root.
- Symlinks that resolve outside a configured root are rejected.
- Only `.md` and `.markdown` files can be previewed. The viewer displays supported code files, including HTML and scripts, as text without executing them.
- Only supported local image formats are served as assets.
- Markdown HTML is sanitized, and raw embedded scripts are not executed.
- Markdown and source files are limited to 5 MB; image assets are limited to 20 MB.

The service has no authentication because it is intended to remain bound to localhost. Do not change the bind address to `0.0.0.0` without adding authentication and reviewing the filesystem roots.
