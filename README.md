# WSL Markdown Viewer

A local, read-only browser for Markdown and source files stored in WSL. It provides a lazy filesystem tree, filename search, sanitized Markdown rendering, collapsible heading sections, syntax highlighting, a table of contents, and light/dark themes. You can also compare edits with the latest Git commit inline or side by side.

## Run

Use Node.js 22.12 or later and npm. Install dependencies and build the browser UI once:

```bash
npm ci
npm run build
```

Run `./mdviewer` to start the viewer in the background. Open [http://127.0.0.1:4173](http://127.0.0.1:4173) and use **Library root** to switch folders without restarting. Run `./mdviewer stop` to stop it. Set `MD_VIEWER_PORT` on both commands to use a different port.

The launcher needs a systemd user session, `curl`, and `jq`. For a foreground server without systemd, use `npm start` instead.

**Local access:** The viewer listens only on `127.0.0.1`, but it has no authentication. By default, other local processes can list directories and read supported files anywhere your account has access, including mounted drives.

## Choose a library root

Click **Library root**, browse to a folder, then select **Use this folder**. The file tree, search, documents, and images are scoped to that folder.

To switch back to a project, open **Library root** and click its name under **Recent roots**. The browser remembers up to 10 roots, most recent first. You can still browse with the folder path or **Parent folder**. Local links keep their own library root.

The viewer opens in your home directory unless you follow a link or the browser remembers a folder. Use **Parent folder** to move up to `/`. Choosing a folder scopes browsing and search, not access to the rest of the filesystem. To restrict the service itself, see [Configuration](#configuration).

## Supported files

The library shows **All** supported files by default. Select **Markdown** or **Code** to filter the file tree and filename search. The filter only changes what the sidebar shows.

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

Select a file under **Staged** to see what the next commit would include. Select it under **Unstaged** to see only edits made since staging. For example, if you stage a title change and then edit a paragraph, **Staged** shows the title change and **Unstaged** shows the paragraph change. **All dirty** shows both.

Search filters the change list without scanning the folder again. Use **Refresh Git changes** to reload the list and the open comparison after editing or staging files elsewhere. For an unresolved conflict, use **All dirty** because Git has no single staged version to compare.

## Document views

Markdown opens in Preview. Code opens in Source and has no Preview option. The URL keeps the selected view when you reload or share a local link.

- **Preview** renders Markdown. Returning to Preview keeps the sections you collapsed.
- **Source** shows the file as written, with line numbers and syntax highlighting based on its extension. Markdown code fences can specify their own language.
- **Diff** normally compares the latest Git commit (`HEAD`) with the file on disk. **Staged** compares `HEAD` with the staging area. **Unstaged** compares the staging area with the file on disk. All comparisons ignore differences between Windows and Unix line endings.

Diff opens in **Inline** by default, with removed and added lines in one column. Choose **Side-by-side** to see the two versions in labeled columns. Both layouts use stronger red and green backgrounds to highlight the words that changed. The URL keeps the comparison and layout.

Diff requires Git on the server. The working tree and Git metadata must be inside the selected library root. Before the first commit, comparisons against `HEAD` show files as additions. Preview and Source work without Git.

## Configuration

`mdviewer` takes no directory argument. Your home directory is the starting folder, not an access limit. To limit access to specific directories, start the server directly with a comma-separated list instead:

```bash
MD_VIEWER_ROOTS="~/development,/mnt/c/Users/your-name/Documents" \
MD_VIEWER_PORT=4173 npm start
```

The server reads these settings at startup. The background launcher does not pass `MD_VIEWER_ROOTS` to the server.

## Development

```bash
npm run dev
```

This starts the Vite frontend at `127.0.0.1:4173` and the API at `127.0.0.1:4174`.

Useful checks:

```bash
npm test
npm run typecheck
npm run build
```

## Design decisions

The server allows browsing from `/` but sends the home directory as a relative starting path. This keeps the initial tree focused on your files without limiting which projects you can open. The browser still sends paths relative to the selected folder. The server checks both the requested path and the symlink target against that folder.

Both launch methods use Node with `tsx` to run the TypeScript server directly. The same loader lets the Node test runner execute the React tests without a separate compilation step.

## Safety model

- The API provides no write, rename, upload, or delete operations.
- The server rejects absolute file paths, `..` segments and symlinks that escape the selected folder.
- Only `.md` and `.markdown` files can be previewed. The viewer displays supported code files, including HTML and scripts, as text without executing them.
- Only supported local image formats are served as assets.
- Markdown HTML is sanitized, and raw embedded scripts are not executed.
- Markdown and source files are limited to 5 MB; image assets are limited to 20 MB.

The service has no authentication because it is intended to remain bound to localhost. Do not change the bind address to `0.0.0.0` without adding authentication and reviewing the filesystem roots.
