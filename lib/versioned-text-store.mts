// Storage adapters must provide joined value/version reads and atomic writes.
// A null version matches only an absent key, never an unreadable entry.
export type VersionedTextSnapshot = { value: string | null; version: string | null };
type ReadOptions = { signal?: AbortSignal };
export type VersionedTextStore = {
  read: (key: string, options?: ReadOptions) => Promise<VersionedTextSnapshot>;
  compareAndSet: (key: string, expectedVersion: string | null, nextValue: string, options?: ReadOptions) => Promise<boolean>;
};
export type ConditionalVersionedTextReader = Pick<VersionedTextStore, 'read'> & {
  readIfChanged: (key: string, version: string, options?: ReadOptions) => Promise<VersionedTextSnapshot | 'unchanged'>;
};

/** Corrupt data must not be treated as an outage eligible for stale reuse. */
export class InvalidVersionedTextEntry extends TypeError {
  constructor(message = 'Storage returned an invalid versioned text entry.') { super(message); }
}
