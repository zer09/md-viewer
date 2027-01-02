import assert from "node:assert/strict";
import { once } from "node:events";
import path from "node:path";
import { test } from "node:test";
import type { FileEntry, RootInfo } from "./shared";

test("The viewer starts at home but can browse above it without allowing path traversal", async (t) => {
  // Use a known home folder and a free port in this test process.
  process.env.HOME = path.resolve("src");
  process.env.MD_VIEWER_PORT = "0";
  delete process.env.MD_VIEWER_ROOTS;
  const { server } = await import("./server");
  t.after(() => { server.close(); });
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  assert.equal(address.address, "127.0.0.1");
  const api = `http://${address.address}:${address.port}/api`;
  const roots = await (await fetch(`${api}/roots`)).json() as RootInfo[];
  assert.deepEqual(roots.map((root) => root.path), ["/"]);

  const files = (root: string, folder: string) => fetch(`${api}/files?${new URLSearchParams({ root, path: folder })}`);
  const base = roots[0].id;
  const project = path.relative("/", process.cwd());
  assert.equal(roots[0].initialPath, `${project}/src`);
  const selected = `${base}/${roots[0].initialPath}`;
  assert.equal((await files(`${base}/${project}`, "")).status, 200);
  const entries = await (await files(selected, "")).json() as FileEntry[];
  assert.ok(entries.some((entry) => entry.path === "server.ts"));
  assert.equal((await files(base, process.cwd())).status, 400);
  assert.equal((await files(base, `../${project}`)).status, 403);
  assert.equal((await files(selected, "..")).status, 403);
  assert.equal((await files(`${selected}/..`, "")).status, 400);
});
