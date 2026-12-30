import { LOCAL_DATA_BINARY_STORE, LOCAL_DATA_DATABASE_VERSION, LOCAL_DATA_MANIFEST_STORE, LOCAL_DATA_RECORD_STORE } from '../packages/contracts/browser-local-storage.mts';

type Key = string | number | readonly Key[];
type Row = Readonly<Record<string, unknown>>;
type Range = Readonly<{ lower: Key; upper: Key }>;

const rank = (key: Key) => typeof key === 'number' ? 0 : typeof key === 'string' ? 1 : 2;
function compare(left: Key, right: Key): number {
  if (typeof left !== 'object' || typeof right !== 'object') return rank(left) - rank(right) || (left < right ? -1 : left > right ? 1 : 0);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = compare(left[index]!, right[index]!);
    if (order) return order;
  }
  return left.length - right.length;
}
const within = (key: Key, range: Key | Range) => typeof range === 'object' && 'lower' in range
  ? compare(key, range.lower) >= 0 && compare(key, range.upper) <= 0 : compare(key, range) === 0;

/** The object stores of one origin, as far as the workspace storage uses them. Requests settle later, and an abort restores what was held. */
export class MemoryIndexedDb {
  readonly databases = new Map<string, Map<string, Row[]>>();
  writes = 0;
  /** Runs when a save starts, and again with its first record, so a test can change other data at that moment. */
  onsave: ((step: 'started' | 'writing') => void) | null = null;
  static readonly IDBKeyRange = { bound: (lower: Key, upper: Key): Range => ({ lower, upper }) };

  rows(database: string, store: string): Row[] { return this.databases.get(database)!.get(store)!; }

  open(name: string) {
    const existing = this.databases.get(name), stores = existing ?? new Map<string, Row[]>();
    const database = { onversionchange: null, close() {}, objectStoreNames: { contains: (store: string) => stores.has(store) },
      createObjectStore: (store: string) => { stores.set(store, []); return { createIndex() {} }; },
      transaction: (_names: unknown, mode = 'readonly') => this.#transaction(stores, mode) };
    const request: Record<string, unknown> = { result: database };
    setImmediate(() => {
      if (!existing) { this.databases.set(name, stores); (request.onupgradeneeded as (event: unknown) => void)({ oldVersion: 0, newVersion: LOCAL_DATA_DATABASE_VERSION }); }
      (request.onsuccess as () => void)();
    });
    return request;
  }

  #transaction(stores: Map<string, Row[]>, mode: string) {
    const held = new Map([...stores].map(([store, rows]) => [store, [...rows]]));
    const transaction: Record<string, unknown> = { error: null };
    const pending = new Set<Record<string, unknown>>();
    let ended = false, writing = false;
    if (mode === 'readwrite') this.onsave?.('started');
    const settle = () => setImmediate(() => {
      if (ended || pending.size) return;
      ended = true;
      if (mode === 'readwrite') this.writes++;
      (transaction.oncomplete as () => void)();
    });
    const answer = (result: unknown) => {
      const request: Record<string, unknown> = { result: structuredClone(result) };
      pending.add(request);
      setImmediate(() => { if (ended) return; (request.onsuccess as undefined | (() => void))?.(); pending.delete(request); settle(); });
      return request;
    };
    transaction.abort = () => {
      if (ended) throw new DOMException('The transaction has finished.', 'InvalidStateError');
      ended = true;
      for (const [store, rows] of held) stores.set(store, rows);
      // A browser also ends the requests that were still waiting.
      for (const request of pending) { request.error = new DOMException('The transaction was aborted.', 'AbortError'); (request.onerror as undefined | (() => void))?.(); }
      (transaction.onabort as () => void)();
    };
    transaction.objectStore = (store: string) => {
      const path = store === LOCAL_DATA_MANIFEST_STORE ? 'collection' : 'key', rows = () => stores.get(store)!;
      const key = (row: Row) => row[path] as Key;
      return {
        get: (value: Key) => answer(rows().find(row => within(key(row), value))),
        count: (range: Range) => answer(rows().filter(row => within(key(row), range)).length),
        put: (row: Row) => { if (!writing) this.onsave?.('writing'); writing = true; stores.set(store, [...rows().filter(item => compare(key(item), key(row)) !== 0), structuredClone(row)]); return answer(key(row)); },
        delete: (range: Key | Range) => { stores.set(store, rows().filter(row => !within(key(row), range))); return answer(undefined); },
        index: (name: string) => {
          const indexed = (row: Row): Key => name === 'collection' ? String(row.collection) : [String(row.collection), Number(row.ordinal)];
          const found = (range: Key | Range) => rows().filter(row => within(indexed(row), range)).sort((left, right) => compare(indexed(left), indexed(right)));
          return { count: (range: Key) => answer(found(range).length), getAll: (range: Range, limit: number) => answer(found(range).slice(0, limit)) };
        },
      };
    };
    settle();
    return transaction;
  }
}
export { LOCAL_DATA_BINARY_STORE, LOCAL_DATA_MANIFEST_STORE, LOCAL_DATA_RECORD_STORE };
