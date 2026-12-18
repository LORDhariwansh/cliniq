/**
 * Browser IndexedDB persistence for CLINIQ Offline Mode (#27):
 * - Local encrypted/scoped read cache for patient directory, queue, schedules & templates
 * - Conflict-safe mutation outbox with idempotency keys & retry tracking
 */
import { OfflineOpType } from './phase7Helpers';

const DB_NAME = 'cliniq_offline_store_v1';
const DB_VERSION = 1;
const STORE_CACHE = 'cache';
const STORE_OUTBOX = 'outbox';

export interface OfflineCacheEntry<T = any> {
  key: string;
  data: T;
  updated_at: string;
}

export interface OfflineOutboxItem {
  id: string;
  op_type: OfflineOpType;
  label: string;
  payload: Record<string, any>;
  client_idempotency_key: string;
  client_base_updated_at: string;
  status: 'PENDING' | 'SYNCED' | 'DEDUPLICATED' | 'CONFLICT' | 'FAILED';
  retry_count: number;
  last_error?: string | null;
  conflict_reason?: string | null;
  conflict_server_record?: any;
  created_at: string;
  updated_at: string;
}

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && Boolean(window.indexedDB);
}

function emitOutboxChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cliniq:offline-outbox-updated'));
  }
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB is unavailable in this environment'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function writeOfflineCache(key: string, data: any): Promise<void> {
  if (!hasIndexedDb()) return;
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readwrite');
      tx.objectStore(STORE_CACHE).put({
        key,
        data,
        updated_at: new Date().toISOString(),
      } satisfies OfflineCacheEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal offline cache failure
  }
}

export async function readOfflineCache<T = any>(key: string): Promise<OfflineCacheEntry<T> | null> {
  if (!hasIndexedDb()) return null;
  try {
    const db = await openOfflineDb();
    const res = await new Promise<OfflineCacheEntry<T> | null>((resolve, reject) => {
      const tx = db.transaction(STORE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_CACHE).get(key);
      req.onsuccess = () => resolve((req.result as OfflineCacheEntry<T>) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export async function listOfflineOutbox(): Promise<OfflineOutboxItem[]> {
  if (!hasIndexedDb()) return [];
  try {
    const db = await openOfflineDb();
    const rows = await new Promise<OfflineOutboxItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => resolve((req.result as OfflineOutboxItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  } catch {
    return [];
  }
}

export async function enqueueOfflineOperation(input: {
  op_type: OfflineOpType;
  label: string;
  payload: Record<string, any>;
  client_idempotency_key: string;
  client_base_updated_at?: string;
}): Promise<OfflineOutboxItem> {
  const now = new Date().toISOString();
  const item: OfflineOutboxItem = {
    id: input.client_idempotency_key,
    op_type: input.op_type,
    label: input.label,
    payload: input.payload,
    client_idempotency_key: input.client_idempotency_key,
    client_base_updated_at: input.client_base_updated_at || now,
    status: 'PENDING',
    retry_count: 0,
    last_error: null,
    conflict_reason: null,
    conflict_server_record: null,
    created_at: now,
    updated_at: now,
  };

  if (hasIndexedDb()) {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }
  emitOutboxChanged();
  return item;
}

export async function updateOfflineOutboxItem(
  id: string,
  patch: Partial<OfflineOutboxItem>,
): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    const store = tx.objectStore(STORE_OUTBOX);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as OfflineOutboxItem | undefined;
      if (!existing) {
        resolve();
        return;
      }
      store.put({
        ...existing,
        ...patch,
        updated_at: new Date().toISOString(),
      });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  emitOutboxChanged();
}

export async function removeOfflineOutboxItem(id: string): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  emitOutboxChanged();
}

export async function flushOfflineOutbox(
  syncItemFn: (item: OfflineOutboxItem, forceOverwrite?: boolean) => Promise<{
    status: 'SYNCED' | 'DEDUPLICATED' | 'CONFLICT';
    reason?: string;
    server_record?: any;
  }>,
): Promise<{ synced: number; conflicts: number; failed: number }> {
  const items = await listOfflineOutbox();
  const candidates = items.filter((i) => i.status === 'PENDING' || i.status === 'FAILED');
  let synced = 0;
  let conflicts = 0;
  let failed = 0;

  for (const item of candidates) {
    try {
      const res = await syncItemFn(item, false);
      if (res.status === 'CONFLICT') {
        conflicts++;
        await updateOfflineOutboxItem(item.id, {
          status: 'CONFLICT',
          conflict_reason: res.reason || 'Server record is newer than offline draft.',
          conflict_server_record: res.server_record || null,
          last_error: null,
        });
      } else {
        synced++;
        await updateOfflineOutboxItem(item.id, {
          status: res.status === 'DEDUPLICATED' ? 'DEDUPLICATED' : 'SYNCED',
          last_error: null,
        });
      }
    } catch (err: any) {
      failed++;
      await updateOfflineOutboxItem(item.id, {
        status: 'FAILED',
        retry_count: (item.retry_count || 0) + 1,
        last_error: err?.message || 'Sync attempt failed',
      });
    }
  }

  return { synced, conflicts, failed };
}
