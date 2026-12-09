import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { OfflineCountDraft } from '../types/supply';

interface MedGridOfflineSchema extends DBSchema {
  offline_counts: {
    key: string;
    value: OfflineCountDraft;
  };
}

const DB_NAME = 'medgrid-offline-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<MedGridOfflineSchema>> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

async function getDb(): Promise<IDBPDatabase<MedGridOfflineSchema> | null> {
  if (!isIndexedDbAvailable()) return null;
  if (!dbPromise) {
    dbPromise = openDB<MedGridOfflineSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('offline_counts')) {
          db.createObjectStore('offline_counts', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

export async function loadOfflineDraftsFromDb(): Promise<OfflineCountDraft[]> {
  try {
    const db = await getDb();
    if (!db) return [];
    const items = await db.getAll('offline_counts');
    return items.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  } catch {
    return [];
  }
}

export async function saveOfflineDraftToDb(draft: OfflineCountDraft): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.put('offline_counts', draft);
  } catch {
    // Non-fatal in private browsing or restricted contexts
  }
}

export async function saveAllOfflineDraftsToDb(drafts: OfflineCountDraft[]): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    const tx = db.transaction('offline_counts', 'readwrite');
    for (const d of drafts) {
      await tx.store.put(d);
    }
    await tx.done;
  } catch {
    // Non-fatal
  }
}

export async function clearOfflineDraftsInDb(): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.clear('offline_counts');
  } catch {
    // Non-fatal
  }
}
