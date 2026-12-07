/**
 * This phone's own storage (IndexedDB): your settings, the list of songs last read from Drive (so
 * the app opens straight away, and works with no signal), song details already read, covers, and
 * songs downloaded for offline play.
 */

const NAME = 'orbit-music'
const STORES = ['kv', 'tags', 'art', 'songs'] as const
export type Store = (typeof STORES)[number]

let opening: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(NAME, 1)
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s)
    }
    req.onsuccess = () => {
      // The phone can close the storage under the app (iPhones do after a while in the background):
      // open it again next time rather than failing.
      req.result.onclose = () => (opening = null)
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  }).catch((err) => {
    opening = null
    throw err
  })
  return opening
}

/** How long one request may take before the storage is taken to be stuck. */
const STUCK_MS = 4000

class StorageStuck extends Error {
  name = 'StorageStuck'
}

function once<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // iPhones can leave the storage connection dead after the app has been in the background, with
    // requests that never finish (and no error). Don't wait for ever: give up, and open it again.
    const timer = setTimeout(() => reject(new StorageStuck('This phone’s storage didn’t answer.')), STUCK_MS)
    const done = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => {
      clearTimeout(timer)
      f(...a)
    }
    db().then((d) => {
      const tx = d.transaction(store, mode)
      const req = fn(tx.objectStore(store))
      tx.oncomplete = done(() => resolve(req.result as T))
      tx.onerror = done(() => reject(tx.error))
      tx.onabort = done(() => reject(tx.error))
    }).catch(done(reject))
  })
}

/** Forgets the current connection to the storage, so the next request opens a new one. */
function reopen(): void {
  const old = opening
  opening = null
  void old?.then((d) => d.close()).catch(() => undefined)
}

/** Runs one request; if the connection to the storage was lost or got stuck, opens it again and tries once more. */
function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return once<T>(store, mode, fn).catch((err: unknown) => {
    const name = (err as DOMException | null)?.name
    if (name !== 'InvalidStateError' && name !== 'UnknownError' && name !== 'StorageStuck') throw err
    reopen()
    return once<T>(store, mode, fn)
  })
}

export const get = <T>(store: Store, key: string): Promise<T | undefined> => run<T | undefined>(store, 'readonly', (s) => s.get(key))
export const put = (store: Store, key: string, value: unknown): Promise<void> => run<unknown>(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined)
export const del = (store: Store, key: string): Promise<void> => run<unknown>(store, 'readwrite', (s) => s.delete(key)).then(() => undefined)
export const keys = (store: Store): Promise<string[]> => run<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String))
export const clear = (store: Store): Promise<void> => run<unknown>(store, 'readwrite', (s) => s.clear()).then(() => undefined)

/** Asks the phone not to clear downloaded songs when it's short of space. */
export function keepStorage(): void {
  void navigator.storage?.persist?.().catch(() => undefined)
}
