import { normalizeProjectDocument } from "./document";
import type { GraphDocumentV2 } from "./types";

export interface Snapshot {
  id: string;
  name: string;
  project: string;
  created: number;
}

// Store metadata separately so opening the list never decodes every version.
// Both stores participate in the same transaction, including deletion.
async function transaction<T>(mode: IDBTransactionMode, operation: (tx: IDBTransaction) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("depdoodle.versions", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("versions", { keyPath: "id" });
      request.result.createObjectStore("documents");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["versions", "documents"], mode);
      tx.onabort = () => reject(tx.error);
      try {
        const request = operation(tx);
        tx.oncomplete = () => resolve(request.result);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export async function snapshots(): Promise<Snapshot[]> {
  const rows = await transaction("readonly", tx => tx.objectStore("versions").getAll());
  return rows.sort((a, b) => b.created - a.created);
}

export async function snapshot(id: string) {
  return normalizeProjectDocument(await transaction("readonly", tx => tx.objectStore("documents").get(id)));
}

export async function saveSnapshot(name: string, document: GraphDocumentV2) {
  const entry: Snapshot = { id: crypto.randomUUID(), name, project: document.title, created: Date.now() };
  await transaction("readwrite", tx => {
    tx.objectStore("documents").add(document, entry.id);
    return tx.objectStore("versions").add(entry);
  });
}

export async function deleteSnapshot(id: string) {
  await transaction("readwrite", tx => {
    tx.objectStore("documents").delete(id);
    return tx.objectStore("versions").delete(id);
  });
}
