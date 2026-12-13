import { abortable } from './abort.mts';
import { parseEditionState } from './retained-source-channel.mts';
import { admitRetainedSourceData, type LookupSourceEditions } from './retained-source-data.mts';
import { InvalidVersionedTextEntry, type ConditionalVersionedTextReader } from './versioned-text-store.mts';
import { LOOKUP_SOURCE_IDS, type LookupSourceId } from '../packages/contracts/retained-source-edition.mts';

type ReadResult = { [Source in LookupSourceId]: { source: Source; data: NonNullable<LookupSourceEditions[Source]> } }[LookupSourceId];
const STORE_TIMEOUT_MS = 1_200;
const CACHE_TTL_MS = 10 * 60_000;
const ERROR_BACKOFF_MS = 60_000;
const TRANSPORT_FALLBACK_MS = 60 * 60_000;

/** Each worker caches only fixed public projections. No target reaches storage. */
export function createRetainedLookupSourceReader(openStore: (signal: AbortSignal) => ConditionalVersionedTextReader, now = Date.now) {
  type Entry = {
    cached?: { edition: ReadResult; version: string | null } | undefined;
    expires: number;
    readAt: number;
    pending?: Promise<ReadResult | undefined> | undefined;
  };
  const cache = new Map<LookupSourceId, Entry>();
  function read(source: LookupSourceId): Promise<ReadResult | undefined> {
    const entry = cache.get(source) ?? { expires: 0, readAt: 0 };
    cache.set(source, entry);
    const time = now();
    if (entry.pending) return entry.pending;
    if (entry.expires > time) return Promise.resolve(entry.cached?.edition);
    entry.pending = (async () => {
      let stored;
      try {
        const signal = AbortSignal.timeout(STORE_TIMEOUT_MS);
        const store = openStore(signal);
        const key = `state/${source}`;
        const version = entry.cached?.version;
        stored = version ? await store.readIfChanged(key, version, { signal }) : await store.read(key, { signal });
      } catch (error) {
        if (error instanceof InvalidVersionedTextEntry) {
          entry.expires = time + CACHE_TTL_MS;
          entry.cached = undefined;
          return undefined;
        }
        // Brief provider outages can use a previously verified edition.
        // A successful read of missing/invalid state is not an outage.
        const failedAt = now();
        const fallbackUntil = entry.readAt + TRANSPORT_FALLBACK_MS;
        if (failedAt >= fallbackUntil) entry.cached = undefined;
        entry.expires = entry.cached ? Math.min(failedAt + ERROR_BACKOFF_MS, fallbackUntil) : failedAt + ERROR_BACKOFF_MS;
        return entry.cached?.edition;
      }
      entry.expires = time + CACHE_TTL_MS;
      entry.readAt = time;
      if (stored === 'unchanged') return entry.cached?.edition;
      entry.cached = undefined;
      try {
        const active = parseEditionState(stored.value).current;
        if (active) {
          const admitted = await admitRetainedSourceData(active, source, new Date(time));
          if (admitted.source !== 'infrastructure') entry.cached = { edition: admitted, version: stored.version };
        }
      } catch { /* Fall back to bundled data, not to corrupt or unverified data. */ }
      return entry.cached?.edition;
    })().finally(() => { entry.pending = undefined; });
    return entry.pending;
  }
  return async (signal?: AbortSignal): Promise<LookupSourceEditions> => {
    const editions = await abortable(() => Promise.all(LOOKUP_SOURCE_IDS.map(read)), signal);
    const sslbl = editions.find(edition => edition?.source === 'sslbl');
    const kev = editions.find(edition => edition?.source === 'kev');
    const registrar = editions.find(edition => edition?.source === 'registrar');
    return {
      ...(sslbl?.source === 'sslbl' ? { sslbl: sslbl.data } : {}),
      ...(kev?.source === 'kev' ? { kev: kev.data } : {}),
      ...(registrar?.source === 'registrar' ? { registrar: registrar.data } : {}),
    };
  };
}
