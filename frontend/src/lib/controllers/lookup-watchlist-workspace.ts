import {
  buildLookupWatchlistRecord,
  defaultLookupWatchlistName,
  lookupWatchlistsForDomain,
  singleWatchlistDestination,
} from '../analysis/lookup-watchlist-handoff.ts';
import { shortenedText } from '../../../../packages/workspace/watchlist-storage-review.mts';
import { createLookupWatchlistState, type LookupWatchlistState } from './lookup-view-state.ts';
import type { loadWatchlists, saveSingleDomainWatchlist } from '../watchlists.ts';

type Context = Readonly<{
  target: string;
  revision: number;
  evidence: unknown;
  depth: 'fast' | 'deep';
  observedAt: string | null;
}>;
type Options = Readonly<{
  context: () => Context;
  load: typeof loadWatchlists;
  save: typeof saveSingleDomainWatchlist;
  publish: (state: LookupWatchlistState) => void;
}>;

/** Owns the Lookup watchlist draft, reads and save publication. Storage remains
 * with the transactional watchlist adapter; a late result cannot change targets. */
export class LookupWatchlistWorkspace {
  readonly #options: Options;
  #state = createLookupWatchlistState();
  #read = 0;
  #write = 0;
  #nameRevision = 0;
  #disposed = false;

  constructor(options: Options) {
    this.#options = options;
  }
  get state(): LookupWatchlistState {
    return this.#state;
  }

  #publish(next: LookupWatchlistState): void {
    if (this.#disposed) return;
    this.#state = next;
    this.#options.publish(next);
  }

  #update(patch: Partial<LookupWatchlistState>): void {
    this.#publish({ ...this.#state, ...patch });
  }

  #current(context: Context): boolean {
    const current = this.#options.context();
    return (
      !this.#disposed && context.revision === current.revision && context.target === current.target
    );
  }

  setName(name: string): void {
    this.#nameRevision++;
    this.#update({ name });
  }

  reset(preserveDraft = false): void {
    this.#read++;
    this.#write++;
    this.#publish(createLookupWatchlistState(preserveDraft ? this.#state : undefined));
  }

  dispose(): void {
    this.#read++;
    this.#write++;
    this.#disposed = true;
  }

  async refresh(expectedRevision?: number): Promise<void> {
    const context = this.#options.context();
    if (this.#disposed || (expectedRevision !== undefined && expectedRevision !== context.revision))
      return;
    const read = ++this.#read;
    const nameRevision = this.#nameRevision;
    const targetChanged = context.target !== this.#state.target;
    if (!context.target) {
      this.#update({ names: [], membershipPaused: false, sourceState: 'ready', target: '', name: '' });
      return;
    }
    this.#update({
      sourceState: 'loading',
      ...(targetChanged
        ? {
            names: [],
            membershipPaused: false,
            name: defaultLookupWatchlistName(context.target),
            target: context.target,
          }
        : {}),
    });
    try {
      const all = await this.#options.load();
      if (read !== this.#read || !this.#current(context)) return;
      const names = lookupWatchlistsForDomain(all, context.target);
      const membershipPaused = Object.values(all).some((entry) => entry.membershipRecovery && (
        entry.results.some((row) => row.domain === context.target)
        || entry.domainMetadata.some((row) => row.domain === context.target)
      ));
      const only = names.length === 1 ? names[0] : undefined;
      const entry = only && all[only];
      const suggest = entry && singleWatchlistDestination(entry, context.target)
        && this.#nameRevision === nameRevision && (targetChanged || !this.#state.name.trim());
      this.#update({
        names,
        membershipPaused,
        sourceState: 'ready',
        name: suggest && only ? only : this.#state.name,
      });
    } catch {
      if (read === this.#read && this.#current(context))
        this.#update({ sourceState: 'unavailable' });
    }
  }

  async save(): Promise<void> {
    if (this.#disposed || this.#state.busy) return;
    const context = this.#options.context();
    const name = this.#state.name;
    const record = buildLookupWatchlistRecord(context.target, context.evidence, context.depth);
    if (!record) {
      this.#update({
        status: 'The current Lookup result cannot be saved as a domain watchlist observation.',
      });
      return;
    }
    if (!context.observedAt) {
      this.#update({ status: 'The Lookup has no recorded observation time. Run a new Lookup before updating the watchlist.' });
      return;
    }
    const write = ++this.#write;
    this.#read++;
    this.#update({ busy: true });
    try {
      const saved = await this.#options.save(name, record, context.depth, context.observedAt);
      if (write !== this.#write || !this.#current(context)) return;
      const status = saved.created
        ? `Created the watchlist “${saved.name}” with this ${context.depth} observation.`
        : saved.changes.length
          ? `Updated “${saved.name}” and retained ${saved.changes.length} material change${saved.changes.length === 1 ? '' : 's'}.`
          : `Updated “${saved.name}”; no comparable material change was observed.`;
      this.#update({ name: saved.name, status: `${status}${shortenedText(saved.shortened)}` });
      // Refresh failure changes source readiness, not the already committed save.
      await this.refresh(context.revision);
    } catch (cause) {
      if (write === this.#write && this.#current(context)) {
        this.#update({
          status:
            cause instanceof Error ? cause.message : 'Could not save the watchlist observation.',
        });
      }
    } finally {
      if (write === this.#write) this.#update({ busy: false });
    }
  }
}
