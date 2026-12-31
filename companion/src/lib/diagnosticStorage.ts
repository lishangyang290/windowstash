import { retainEvents, sanitizeEvent, type DiagnosticEvent } from '../../../shared/diagnostics';

// Separate from v1 localStorage: old versions and interrupted upgrades keep their data.
async function transaction<T>(key: string, mode: IDBTransactionMode, run: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(key.replace('diagnostics:v1:', 'diagnostics:v2:'), 1);
    open.onupgradeneeded = () => open.result.createObjectStore('events', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('events', mode);
      let result: T;
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error('diagnostic_transaction_aborted')); };
      try { run(tx.objectStore('events'), value => { result = value; }); }
      catch (error) { tx.abort(); reject(error); }
    };
  });
}

export async function appendDiagnostic(key: string, input: DiagnosticEvent): Promise<void> {
  const event = sanitizeEvent(input);
  if (!event) return;
  await transaction<void>(key, 'readwrite', (store, done) => {
    const read = store.getAll();
    read.onsuccess = () => {
      const previous = read.result as DiagnosticEvent[];
      // The read and pruning share the write transaction, including across WebViews.
      const retained = retainEvents([...previous.filter(e => e.id !== event.id), event].sort((a, b) => a.timestamp.localeCompare(b.timestamp)));
      const ids = new Set(retained.map(e => e.id));
      for (const old of previous) if (!ids.has(old.id)) store.delete(old.id);
      if (ids.has(event.id) && !previous.some(e => e.id === event.id)) store.add(event);
      done();
    };
  });
}

export async function readDiagnostics(key: string): Promise<DiagnosticEvent[]> {
  let legacy: DiagnosticEvent[] = [];
  try { const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); if (Array.isArray(value)) legacy = value; }
  catch { /* A damaged legacy diagnostic record must not hide new events. */ }
  const current = await transaction<DiagnosticEvent[]>(key, 'readonly', (store, done) => {
    const read = store.getAll();
    read.onsuccess = () => done(read.result as DiagnosticEvent[]);
  }).catch(() => []);
  return retainEvents([...new Map([...legacy, ...current].map(sanitizeEvent).filter((e): e is DiagnosticEvent => !!e).map(e => [e.id, e])).values()]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp)));
}
