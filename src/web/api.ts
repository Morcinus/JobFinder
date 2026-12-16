import type { Dashboard } from "../shared/domain";

export async function api<T>(url: string, method = "GET", data?: unknown): Promise<T> {
  const file = data instanceof Blob ? data : undefined;
  const response = await fetch(`/api${url}`, {
    method,
    ...(method !== "GET" && {
      headers: { "Content-Type": file?.type ?? "application/json" },
      body: file ?? JSON.stringify(data ?? {}),
    }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? "JobFinder could not complete the request.");
  }
  return response.json() as Promise<T>;
}

export type Perform = (url: string, method: string, data?: unknown) => Promise<boolean>;
export type Refresh = (dashboard?: Dashboard) => void;
