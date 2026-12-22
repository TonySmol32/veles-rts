/* Тонкая обёртка над IndexedDB для тел сохранений (строки JSON). Без зависимостей от игры.
   Если IndexedDB недоступна (приватный режим старых браузеров, ошибка открытия, таймаут) — openDb() даёт null,
   и saveStore.ts работает через localStorage, как раньше. Все операции возвращают промисы и никогда не «висят»:
   у открытия есть таймаут. */

const DB_NAME = 'veles-saves';
const STORE = 'data';
const OPEN_TIMEOUT = 4000;

let dbp: Promise<IDBDatabase | null> | null = null;

export function openDb(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  dbp = new Promise<IDBDatabase | null>(resolve => {
    let done = false;
    const fin = (v: IDBDatabase | null) => { if (!done) { done = true; resolve(v); } };
    try {
      if (typeof indexedDB === 'undefined') { fin(null); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); dbp = null; };
        db.onclose = () => { dbp = null; };
        fin(db);
      };
      req.onerror = () => fin(null);
      req.onblocked = () => fin(null);
      setTimeout(() => fin(null), OPEN_TIMEOUT);
    } catch { fin(null); }
  });
  return dbp;
}

function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (st: IDBObjectStore) => void, result?: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      const t = db.transaction(STORE, mode);
      run(t.objectStore(STORE));
      t.oncomplete = () => resolve(result ? result() : (undefined as T));
      t.onerror = () => reject(t.error ?? new Error('IndexedDB: ошибка транзакции'));
      t.onabort = () => reject(t.error ?? new Error('IndexedDB: транзакция отменена'));
    } catch (e) { reject(e); }
  });
}

/** Все записи хранилища (имя → строка JSON). null — IndexedDB недоступна. */
export async function idbGetAll(): Promise<Map<string, string> | null> {
  const db = await openDb(); if (!db) return null;
  const out = new Map<string, string>();
  try {
    return await tx(db, 'readonly', st => {
      const c = st.openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { if (typeof cur.value === 'string') out.set(String(cur.key), cur.value); cur.continue(); } };
    }, () => out);
  } catch { return null; }
}
/** Записать строку. Бросает исключение при ошибке (в том числе QuotaExceededError); если IndexedDB недоступна — тоже. */
export async function idbPut(name: string, value: string): Promise<void> {
  const db = await openDb(); if (!db) throw new Error('IndexedDB недоступна');
  await tx<void>(db, 'readwrite', st => { st.put(value, name); });
}
export async function idbDelete(names: string[]): Promise<void> {
  const db = await openDb(); if (!db || !names.length) return;
  try { await tx<void>(db, 'readwrite', st => { for (const n of names) st.delete(n); }); } catch { /* ignore */ }
}
export async function idbClear(): Promise<void> {
  const db = await openDb(); if (!db) return;
  try { await tx<void>(db, 'readwrite', st => { st.clear(); }); } catch { /* ignore */ }
}
export const isQuotaError = (e: any) => !!e && (e.name === 'QuotaExceededError' || e.code === 22 || e.name === 'NS_ERROR_DOM_QUOTA_REACHED');
