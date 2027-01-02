# WSL Markdown Viewer

Local, read-only web service for browsing Markdown and source files in WSL. Node.js 22.12 or later runs the TypeScript/Express backend with `tsx`. React and Vite provide the browser UI.

## Architecture

- `src/server.ts` — process entry point, allowed-root configuration, filesystem validation, search/list/document/asset APIs, and production static serving.
- `src/markdown.ts` — GFM parsing, local URL rewriting, heading-to-section hierarchy, syntax highlighting, sanitization, and HTML serialization.
- `src/shared.ts` — API response contracts shared by server and client.
- `src/client/App.tsx` — route state, lazy file tree, search, document loading, collapsible sections, TOC, theme persistence, and responsive shell.
- `src/client/styles.css` — all UI styling and the custom Catppuccin/Gruvbox dark and light palettes derived from the user's Neovim configuration.
- `vite.config.ts` — development frontend on `127.0.0.1:4173`, proxying `/api` to `127.0.0.1:4174`.

## Runtime Flow

1. The server allows browsing from `/` by default and sends the user's home directory as `initialPath` relative to `/`. The `mdviewer` launcher takes no directory argument. Direct npm starts can restrict access with `MD_VIEWER_ROOTS` at startup.
2. The client loads roots and lazily requests directory entries. Selecting a file updates `?root=<id>&path=<relative-path>` with browser history.
3. `/api/document` validates and reads the file, then `parseMarkdown` returns sanitized preamble HTML plus nested `DocumentSection` objects.
4. `SectionView` recursively renders sections as controlled `<details>` elements. TOC links open all required ancestors before navigating.
5. In production, Express serves the Vite `dist/` output from the same localhost port.

## Commands

```bash
npm ci               # install locked dependencies
npm run dev          # Vite :4173 + API :4174
npm test             # Node tests for TypeScript and React
npm run typecheck    # TypeScript validation
npm run build        # production frontend build
npm start            # foreground production service on :4173
./mdviewer           # start the background service
./mdviewer stop      # stop the background service
```

Configure roots and port for a foreground server with:

```bash
MD_VIEWER_ROOTS="/home/user,/mnt/c/path" MD_VIEWER_PORT=4173 npm start
```

## Intent Layer

**Before modifying code in a subdirectory, read its `AGENTS.md` first if one exists.** This root file currently governs the whole repository; measured source areas are below the child-node threshold, so there are no child Intent Layer nodes yet.

### Global Invariants

- Keep the service read-only. Do not add write, rename, upload, or delete filesystem operations without explicit product and security decisions.
- Keep the server bound to `127.0.0.1`. Binding externally requires authentication and a fresh review of exposed roots and endpoints.
- Every user-supplied filesystem path must resolve through `resolveSafePath` before access. Validate both lexical containment and the real path so `..` and escaping symlinks remain blocked.
- API paths are root-relative POSIX-style strings; native absolute paths stay server-side. Never accept an arbitrary absolute path from the client.
- Preserve file limits: Markdown documents are capped at 5 MB and image assets at 20 MB unless a deliberate resource-policy change is made.
- Rendered Markdown must remain sanitized. Do not enable raw HTML or broaden the rehype schema without checking script, URL, attribute, and SVG risks.
- Keep `DocumentSection`, `MarkdownDocument`, `FileEntry`, and `RootInfo` changes synchronized across `src/shared.ts`, server responses, and client consumers.
- Preserve same-origin development and production behavior: Vite proxies `/api` in development; Express serves both API and built frontend in production.

## Implementation Patterns

### Filesystem/API changes

- Look up roots with `getRoot`, normalize query values with `queryString`, and use `HttpError` for expected client errors.
- Resolve an existing path with `resolveSafePath` immediately before `stat`, `readFile`, or `sendFile`.
- Return root-relative paths created by `apiPath`; do not leak resolved paths in document or directory responses.
- Keep directory listing lazy. Recursive search is bounded by result and directory limits and intentionally skips `.git`, `.cache`, and `node_modules`.

### Markdown changes

- Parse through the shared Unified pipeline: `remark-parse` → GFM → rehype → highlight → sanitize → stringify.
- Rewrite relative image links to `/api/asset` and relative Markdown links to the viewer route before section rendering.
- Heading IDs come from `GithubSlugger`; the same IDs drive `<summary>` anchors, open-state keys, and TOC links.
- Heading depth defines nesting. Preserve the stack-based hierarchy when changing section behavior.

### Frontend changes

- URL query parameters are the durable document route; use `navigate`/history rather than hidden-only selection state.
- Abort superseded directory, search, and document requests in effects.
- `openIds` is the source of truth for controlled `<details>` elements. TOC navigation must open ancestor sections.
- Add theme colors as semantic CSS variables for both dark and light palettes. Avoid isolated hard-coded colors that bypass the Neovim-derived scheme.
- Keep the full-width desktop reader and responsive single-column behavior introduced in `reader-layout`.

## Anti-patterns

- Do not concatenate request paths directly onto an allowed root and read them without realpath validation.
- Do not send raw Markdown to `dangerouslySetInnerHTML`; only server-sanitized HTML belongs there.
- Do not expose arbitrary non-image files through the asset endpoint.
- Do not duplicate API interfaces separately in client and server files; use `src/shared.ts`.
- Do not introduce a second root context file (`CLAUDE.md`) alongside this one.

## Verification

For every code change, run:

```bash
npm test
npm run typecheck
npm run build
```

For filesystem, Markdown, layout, or interaction changes, also smoke-test the production service in a browser. Check traversal rejection, browser console errors, document rendering, collapse/expand behavior, and both color themes when relevant.
