import { SOURCE_EDITION_DIGEST_HEADER } from '../packages/contracts/retained-source-edition.mts';
import { json } from './http.mts';
import { parseEditionState } from './retained-source-channel.mts';
import { admitRetainedSourceData } from './retained-source-data.mts';
import type { VersionedTextStore } from './versioned-text-store.mts';

/** Serve only the admitted active edition; never fetch or promote source data. */
export async function readInfrastructureEdition(
  openStore: (signal: AbortSignal) => Pick<VersionedTextStore, 'read'>,
  requestSignal: AbortSignal,
  now = () => new Date(),
) {
  try {
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(1_200)]);
    signal.throwIfAborted();
    const stored = await openStore(signal).read('state/infrastructure', { signal });
    const file = parseEditionState(stored.value).current;
    if (!file) return json(404, { error: 'No infrastructure edition has been activated.' });
    const edition = await admitRetainedSourceData(file, 'infrastructure', now());
    signal.throwIfAborted();
    if (!edition.current) return json(409, { error: 'The hosted infrastructure edition is outside its review window.' });
    return { ...json(200, null, { [SOURCE_EDITION_DIGEST_HEADER]: file.digest }), body: file.text };
  } catch {
    return json(503, { error: 'The active infrastructure edition could not be verified.' });
  }
}
