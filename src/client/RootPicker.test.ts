import assert from "node:assert/strict";
import { test } from "node:test";
import { recentRoots } from "./RootPicker";

const roots = [
  { id: "root-0", label: "work", path: "/work" },
  { id: "root-1", label: "personal", path: "/personal" },
];

test("Switching back moves a project to the front and keeps same-named projects distinct", () => {
  const first = recentRoots(roots, null, "root-1/docs", "root-0/docs");
  const switched = recentRoots(roots, JSON.stringify(first), "root-0/docs", "root-1/docs");
  const reopened = recentRoots(roots, JSON.stringify(switched), "root-0/docs");
  assert.deepEqual(reopened.map((root) => root.path), ["/work/docs", "/personal/docs"]);
});

test("Only the ten most recent distinct roots survive a reload", () => {
  let saved = "[]";
  for (let index = 0; index < 12; index++) {
    saved = JSON.stringify(recentRoots(roots, saved, `root-0/project-${index}`));
  }
  const recent = recentRoots(roots, saved, "root-0/project-11");
  assert.deepEqual(recent.map((root) => root.label), Array.from({ length: 10 }, (_, index) => `project-${11 - index}`));
});

test("Invalid history and removed or reassigned configured roots do not replace the current folder", () => {
  const saved = JSON.stringify([null, { id: 42 }, { ...roots[0], path: "/other" }, roots[1]]);
  for (const history of ["{", "{}", saved]) {
    assert.deepEqual(recentRoots([roots[0]], history, "root-0/docs"), [
      { id: "root-0/docs", label: "docs", path: "/work/docs" },
    ]);
  }
});
