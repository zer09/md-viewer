import { useEffect, useState } from "react";
import type { FileEntry } from "../shared";

export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error || `Request failed with status ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export function useDirectory(rootId: string, directoryPath: string, includeHidden: boolean) {
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ root: rootId, path: directoryPath });
    if (includeHidden) params.set("hidden", "true");
    setLoading(true);
    setError("");
    fetchJson<FileEntry[]>(`/api/files?${params}`, controller.signal)
      .then((files) => {
        if (!controller.signal.aborted) setEntries(files);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load directory");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [rootId, directoryPath, includeHidden]);

  return { entries, loading, error };
}
