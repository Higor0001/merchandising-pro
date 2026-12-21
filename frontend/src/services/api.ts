import {
  deleteOfflineQueueItem,
  enqueueOfflineItem,
  getApiCache,
  getOfflineQueueItems,
  setApiCache,
  updateOfflineQueueItem,
  type OfflineFormFile,
  type OfflineQueueItem,
} from './offlineDb';

export type { OfflineFormFile, OfflineQueueItem };

const PERMANENT_HTTP_ERRORS = new Set([400, 403, 404, 409, 422]);
const memoryApiCache = new Map<string, any>();
const inFlightGets = new Map<string, Promise<any>>();

const AUTH_TOKEN_KEY = 'merchpro_token';
const AUTH_USER_KEY = 'merchpro_user';
const AUTH_REMEMBER_KEY = 'merchpro_remember';

export function getStoredAuthToken(): string | null {
  return localStorage.getItem(AUTH_TOKEN_KEY) || sessionStorage.getItem(AUTH_TOKEN_KEY);
}

export function getStoredAuthUser<T = any>(): T | null {
  try {
    const raw =
      (localStorage.getItem(AUTH_TOKEN_KEY) ? localStorage.getItem(AUTH_USER_KEY) : null) ||
      (sessionStorage.getItem(AUTH_TOKEN_KEY) ? sessionStorage.getItem(AUTH_USER_KEY) : null);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function getStoredRememberMe(): boolean {
  if (localStorage.getItem(AUTH_TOKEN_KEY)) return true;
  if (sessionStorage.getItem(AUTH_TOKEN_KEY)) return false;
  return localStorage.getItem(AUTH_REMEMBER_KEY) !== '0';
}

export function saveStoredAuth(token: string, user: unknown, rememberMe: boolean): void {
  const target = rememberMe ? localStorage : sessionStorage;
  const other = rememberMe ? sessionStorage : localStorage;
  other.removeItem(AUTH_TOKEN_KEY);
  other.removeItem(AUTH_USER_KEY);
  target.setItem(AUTH_TOKEN_KEY, token);
  target.setItem(AUTH_USER_KEY, JSON.stringify(user));
  localStorage.setItem(AUTH_REMEMBER_KEY, rememberMe ? '1' : '0');
}

export function clearStoredAuth(): void {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_USER_KEY);
}

/**
 * Lê instantaneamente o último snapshot salvo (memória -> IndexedDB) para pintura imediata (Stale-While-Revalidate).
 */
export async function readCachedApi<T = any>(path: string): Promise<T | null> {
  const url = path.startsWith('/api') ? path : `/api${path}`;
  if (memoryApiCache.has(url)) {
    return memoryApiCache.get(url) as T;
  }
  const idbVal = await getApiCache<T>(url);
  if (idbVal !== null) {
    memoryApiCache.set(url, idbVal);
  }
  return idbVal;
}

export function clearMemoryApiCache(): void {
  memoryApiCache.clear();
}

export async function getOfflineQueueSummary(): Promise<{
  pending: number;
  failed: number;
  items: OfflineQueueItem[];
}> {
  const items = await getOfflineQueueItems();
  const pending = items.filter((i) => i.status === 'pending').length;
  const failed = items.filter((i) => i.status === 'failed_permanent').length;
  return { pending, failed, items };
}

export async function retryFailedOfflineItems(): Promise<void> {
  const items = await getOfflineQueueItems();
  for (const item of items) {
    if (item.status === 'failed_permanent') {
      await updateOfflineQueueItem({ ...item, status: 'pending', lastError: undefined });
    }
  }
}

export async function discardFailedOfflineItems(): Promise<void> {
  const items = await getOfflineQueueItems();
  for (const item of items) {
    if (item.status === 'failed_permanent') {
      await deleteOfflineQueueItem(item.id);
    }
  }
}

export async function syncOfflineQueue(): Promise<{
  synced: number;
  failed: number;
  permanentFailed: number;
}> {
  const queue = (await getOfflineQueueItems()).filter((i) => i.status === 'pending');
  if (queue.length === 0) {
    const all = await getOfflineQueueItems();
    return {
      synced: 0,
      failed: 0,
      permanentFailed: all.filter((i) => i.status === 'failed_permanent').length,
    };
  }

  const token = getStoredAuthToken();
  let synced = 0;
  let failed = 0;
  let permanentFailed = 0;

  for (const item of queue) {
    try {
      let fetchBody: BodyInit | null = item.body;
      const headers: Record<string, string> = {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };

      if (item.formFields || item.formFiles) {
        const fd = new FormData();
        for (const f of item.formFields || []) fd.append(f.key, f.value);
        for (const file of item.formFiles || []) {
          fd.append(file.field, file.blob, file.name);
        }
        fetchBody = fd;
      } else {
        headers['Content-Type'] = 'application/json';
      }

      const res = await fetch(item.url, {
        method: item.method,
        headers,
        body: fetchBody,
      });

      if (res.status === 401) {
        clearStoredAuth();
        window.dispatchEvent(new Event('auth-expired'));
        failed++;
        break;
      }

      if (res.ok) {
        await deleteOfflineQueueItem(item.id);
        synced++;
      } else if (PERMANENT_HTTP_ERRORS.has(res.status)) {
        const errData = await res.json().catch(() => ({}));
        await updateOfflineQueueItem({
          ...item,
          status: 'failed_permanent',
          attempts: (item.attempts || 0) + 1,
          lastError: errData.error || `Erro HTTP ${res.status}`,
        });
        permanentFailed++;
      } else {
        await updateOfflineQueueItem({
          ...item,
          attempts: (item.attempts || 0) + 1,
          lastError: `Erro temporário HTTP ${res.status}`,
        });
        failed++;
      }
    } catch {
      await updateOfflineQueueItem({
        ...item,
        attempts: (item.attempts || 0) + 1,
        lastError: 'Sem conexão ao sincronizar',
      });
      failed++;
      if (!navigator.onLine) break;
    }
  }

  window.dispatchEvent(new Event('offline-queue-changed'));
  return { synced, failed, permanentFailed };
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const url = path.startsWith('/api') ? path : `/api${path}`;
  const token = getStoredAuthToken();
  const isFormData = options.body instanceof FormData;
  const method = (options.method || 'GET').toUpperCase();

  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((options.headers as Record<string, string>) || {}),
  };

  const execRequest = async (): Promise<T> => {
    try {
      const fetchInit: RequestInit = { ...options, method, headers };
      if (!fetchInit.signal && method === 'GET' && typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal) {
        fetchInit.signal = AbortSignal.timeout(20000);
      }
      const res = await fetch(url, fetchInit);
      if (res.status === 401 && !url.endsWith('/auth/login')) {
        clearStoredAuth();
        memoryApiCache.clear();
        window.dispatchEvent(new Event('auth-expired'));
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Erro ${res.status}`);
      }
      if (method === 'GET') {
        memoryApiCache.set(url, data);
        void setApiCache(url, data);
      } else {
        memoryApiCache.clear();
      }
      return data as T;
    } catch (err: any) {
      // Offline fallback for GET via memória / IndexedDB
      if (method === 'GET') {
        if (memoryApiCache.has(url)) return memoryApiCache.get(url) as T;
        const cached = await getApiCache<T>(url);
        if (cached !== null) {
          memoryApiCache.set(url, cached);
          return cached;
        }
      }
      // Offline queue for JSON mutations & FormData (photos/evidences) stored as native Blobs in IndexedDB
      if (!navigator.onLine && method !== 'GET') {
        if (isFormData && options.body instanceof FormData) {
          const formFields: Array<{ key: string; value: string }> = [];
          const formFiles: OfflineFormFile[] = [];
          for (const [k, v] of options.body.entries()) {
            if (v instanceof File) {
              formFiles.push({
                field: k,
                name: v.name || 'photo.jpg',
                type: v.type || 'image/jpeg',
                blob: v,
              });
            } else {
              formFields.push({ key: k, value: String(v) });
            }
          }
          await enqueueOfflineItem({
            id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            url,
            method,
            body: null,
            formFields,
            formFiles,
            status: 'pending',
            attempts: 0,
            createdAt: new Date().toISOString(),
          });
        } else {
          await enqueueOfflineItem({
            id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            url,
            method,
            body: typeof options.body === 'string' ? options.body : null,
            status: 'pending',
            attempts: 0,
            createdAt: new Date().toISOString(),
          });
        }
        return { offlineQueued: true } as T;
      }
      throw err;
    }
  };

  // Deduplicação de GET simultâneos para o mesmo endpoint
  if (method === 'GET' && !options.signal) {
    const existing = inFlightGets.get(url);
    if (existing) return existing as Promise<T>;
    const promise = execRequest().finally(() => {
      inFlightGets.delete(url);
    });
    inFlightGets.set(url, promise);
    return promise;
  }

  return execRequest();
}
