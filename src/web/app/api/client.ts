/**
 * Lightweight typed API client with JWT header injection, consistent error handling,
 * and AbortController support for cancellation on task switch or unmount.
 */

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem('roadmap_auth_token');
  } catch {
    return null;
  }
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  if (error instanceof Error && error.name === 'AbortError') return true;
  return false;
}

export interface ApiFetchOptions extends RequestInit {
  json?: unknown;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const { json, headers, ...rest } = options;
  const token = getAuthToken();

  const mergedHeaders: Record<string, string> = {
    ...(headers as Record<string, string> | undefined),
  };

  if (token && !mergedHeaders['Authorization']) {
    mergedHeaders['Authorization'] = `Bearer ${token}`;
  }

  let body = rest.body;
  if (json !== undefined) {
    mergedHeaders['Content-Type'] = mergedHeaders['Content-Type'] || 'application/json';
    body = JSON.stringify(json);
  }

  const res = await fetch(url, {
    ...rest,
    headers: mergedHeaders,
    body,
  });

  if (!res.ok) {
    const errPayload = await res.json().catch(() => ({} as { error?: string }));
    throw new Error(errPayload.error || `请求失败 (HTTP ${res.status})`);
  }

  return (await res.json()) as T;
}

export async function apiStream(
  url: string,
  payload: unknown,
  signal?: AbortSignal
): Promise<Response> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const errPayload = await res.json().catch(() => ({} as { error?: string }));
    throw new Error(errPayload.error || `请求失败 (HTTP ${res.status})`);
  }

  return res;
}
