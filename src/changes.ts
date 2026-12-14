import { fileType } from "./fileTypes";
import type { DirtyFile } from "./shared";

export function parseChanges(output: string): DirtyFile[] {
  // With -z, Git separates names with NULs and puts a rename's destination first.
  const records = output.split("\0");
  const files = new Map<string, DirtyFile>();
  for (let i = 0; i < records.length; i++) {
    const xy = records[i].slice(0, 2);
    const path = records[i].slice(3);
    const from = /[RC]/.test(xy) ? records[++i] : undefined;
    if (!fileType(path)) continue;

    let status: DirtyFile["status"] = "M";
    if (xy.includes("U") || xy === "AA" || xy === "DD") status = "U";
    else if (xy.includes("D")) status = "D";
    else if (xy.includes("R")) status = "R";
    else if (xy.includes("A") || xy.includes("C")) status = "A";
    // A staged deletion followed by an untracked replacement is one changed file.
    else if (xy === "??" && !files.has(path)) status = "?";

    const file: DirtyFile = { path, status };
    if (xy.includes("R") && from && fileType(from)) file.previousPath = from;
    files.set(path, file);
  }
  return [...files.values()];
}
