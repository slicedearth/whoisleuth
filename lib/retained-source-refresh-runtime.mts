import { REFRESH_SOURCE_IDS } from '../packages/contracts/retained-source-edition.mts';
import { runSourceEditionCycle, type EditionCycle } from './retained-source-channel.mts';
import { assessAutomaticSourceEdition, readAutomaticPublisher } from './retained-source-refresh.mts';
import { observeReviewCandidate } from './retained-source-candidates.mts';
import type { VersionedTextStore } from './versioned-text-store.mts';

/** Shared bounded job for the fixed public editions; callers own opt-in and scheduling. */
export async function runRetainedSourceRefreshCycle({
  openStore, readPublisher = readAutomaticPublisher, readCandidate = observeReviewCandidate, now = new Date(),
}: Readonly<{
  openStore: (signal: AbortSignal) => VersionedTextStore;
  readPublisher?: typeof readAutomaticPublisher;
  readCandidate?: typeof observeReviewCandidate;
  now?: Date;
}>): Promise<EditionCycle[]> {
  // The budget includes storage. The only parallel lanes are fixed sources.
  const signal = AbortSignal.timeout(20_000);
  try {
    const store = openStore(signal);
    return await Promise.all(REFRESH_SOURCE_IDS.map(source => runSourceEditionCycle({
      source, store, now, signal,
      async observe(id, current) {
        const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
        const text = await readPublisher(id, downloadSignal);
        return assessAutomaticSourceEdition(id, text, current, now);
      },
      observeCandidate: (id, current, staged) => readCandidate(id, current, { now, signal, staged }),
    })));
  } catch {
    return REFRESH_SOURCE_IDS.map(source => ({ source, status: 'unavailable' as const }));
  }
}
