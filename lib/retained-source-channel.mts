// Target-free controls for preparing and activating bounded source editions.
import { parseBoundedJsonObject } from '../packages/analysis/bounded-json.mts';
import { operationOutcome } from '../packages/contracts/operation-outcome.mts';
import {
  isAutomaticSourceId, REVIEW_SOURCE_IDS, MAX_RETAINED_SOURCE_EDITION_BYTES, MIN_SOURCE_CHECK_INTERVAL_MS,
  type AutomaticSourceId, type EditionReview, type HostedSourceId, type ReviewSourceId,
} from '../packages/contracts/retained-source-edition.mts';
import { digestSourceEdition, SOURCE_EDITION_DIGEST } from '../packages/evidence/retained-source-edition.mts';
import { admitRetainedSourceData, type EditionFile } from './retained-source-data.mts';
import type { VersionedTextStore } from './versioned-text-store.mts';

export type { EditionReview } from '../packages/contracts/retained-source-edition.mts';

export const RETAINED_SOURCE_STORE = 'retained-source-editions-v1';
export const MAX_EDITION_STATE_BYTES = 8 * 1024 * 1024;
export const SOURCE_CONTROL_BYTES = 512;

type Control = Readonly<
  { version: 1; action: 'hold' | 'automatic' | 'stage' }
  | { version: 1; action: 'promote'; from: string | null; digest: string }
  | { version: 1; action: 'rollback'; from: string | null; digest: string }
  | { version: 1; action: 'bundled'; from: string }
>;
type State = Readonly<{ version: 1; current: EditionFile | null; previous: EditionFile | null }>;
export type EditionCycle = Readonly<{
  source: HostedSourceId;
  status: 'disabled' | 'not_due' | 'unchanged' | 'updated' | 'staged' | 'rolled_back' | 'bundled' | 'conflict' | 'review_required' | 'unavailable';
  digest?: string | null;
  candidateDigest?: string;
  review?: EditionReview;
}>;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_EDITION_DIGEST.test(value);
}

function isReviewSource(source: HostedSourceId): source is ReviewSourceId {
  return REVIEW_SOURCE_IDS.some(id => source === id);
}

export function parseEditionControl(text: string, source: HostedSourceId): Control {
  if (text.length > SOURCE_CONTROL_BYTES) throw new TypeError('Source control exceeds its byte bound.');
  const value = parseBoundedJsonObject(text, { maximumBytes: SOURCE_CONTROL_BYTES, label: 'Source control' });
  const fields = Object.keys(value).length;
  if (value.version === 1) {
    if (fields === 2 && (value.action === 'hold' || (value.action === 'automatic' && isAutomaticSourceId(source))
      || (value.action === 'stage' && isReviewSource(source)))) {
      return { version: 1, action: value.action };
    }
    if (fields === 4 && (value.action === 'promote' || value.action === 'rollback') && isDigest(value.digest)
      && (value.from === null || isDigest(value.from)) && value.from !== value.digest) {
      return { version: 1, action: value.action, from: value.from, digest: value.digest };
    }
    if (fields === 3 && value.action === 'bundled' && isDigest(value.from)) return { version: 1, action: 'bundled', from: value.from };
  }
  throw new TypeError('Unsupported source control or source action.');
}

function editionFile(value: unknown): EditionFile | null {
  if (value === null) return null;
  const entry = record(value);
  if (!entry || Object.keys(entry).length !== 2 || !isDigest(entry.digest) || typeof entry.text !== 'string'
    || !entry.text.length || entry.text.length > MAX_RETAINED_SOURCE_EDITION_BYTES) throw new TypeError('Invalid source edition reference.');
  return { digest: entry.digest, text: entry.text };
}

export function parseEditionState(text: string | null): State {
  if (text === null) return { version: 1, current: null, previous: null };
  if (text.length > MAX_EDITION_STATE_BYTES) throw new TypeError('Source state exceeds its byte bound.');
  const value = parseBoundedJsonObject(text, { maximumBytes: MAX_EDITION_STATE_BYTES, label: 'Source state' });
  if (value.version !== 1 || Object.keys(value).length !== 3) throw new TypeError('Unsupported source edition state.');
  const current = editionFile(value.current);
  const previous = editionFile(value.previous);
  if (current && current.digest === previous?.digest) throw new TypeError('Repeated source edition state.');
  return { version: 1, current, previous };
}

type RefreshResult = EditionFile | 'unchanged' | 'review_required' | 'unavailable' | EditionReview;

// Reserve a slot before fetching so concurrent invocations and manual reruns
// respect the same minimum interval.
async function claimAutomaticAttempt(store: VersionedTextStore, source: HostedSourceId, now: Date, signal: AbortSignal) {
  const key = `attempt/${source}`;
  const attempt = await store.read(key, { signal });
  if (attempt.value !== null) {
    const timestamp = Date.parse(attempt.value);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== attempt.value) {
      throw new TypeError('Invalid source attempt timestamp.');
    }
    if (now.getTime() - timestamp < MIN_SOURCE_CHECK_INTERVAL_MS) return false;
  }
  return store.compareAndSet(key, attempt.version, now.toISOString(), { signal });
}

// A lost reply or a refused resend can follow a successful write. Confirm only the complete bytes
// under the same deadline. This cannot prove who acquired a fetch slot, so never use it for claims.
async function saveEdition(store: VersionedTextStore, key: string, version: string | null, text: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const acknowledged = await store.compareAndSet(key, version, text, { signal }).catch(() => null);
  signal.throwIfAborted();
  if (acknowledged === true) return true;
  const stored = await store.read(key, { signal });
  signal.throwIfAborted();
  switch (operationOutcome({ acknowledged, verification: stored.value === text ? 'exact' : 'different' })) {
    case 'committed': return true;
    case 'rejected': return false;
    case 'unknown': throw new Error('Edition storage did not confirm the update.');
  }
}

export async function runSourceEditionCycle(options: Readonly<{
  source: HostedSourceId;
  store: VersionedTextStore;
  now: Date;
  signal: AbortSignal;
  observe: (source: AutomaticSourceId, current: EditionFile | null) => Promise<RefreshResult>;
  observeCandidate?: (source: ReviewSourceId, current: EditionFile | null, staged: EditionFile | null) => Promise<RefreshResult>;
}>): Promise<EditionCycle> {
  const { source, store, now, signal } = options;
  if (source === 'sslbl') return { source, status: 'disabled' };
  const controlKey = `control/${source}`;
  const stateKey = `state/${source}`;
  try {
    const command = await store.read(controlKey, { signal });
    if (command.value === null) return { source, status: 'disabled' };
    const control = parseEditionControl(command.value, source);
    if (control.action === 'hold') return { source, status: 'disabled' };
    const stored = await store.read(stateKey, { signal });
    const state = parseEditionState(stored.value);
    const from = state.current?.digest ?? null;
    if ('from' in control && control.from !== from) {
      // Completed commands remain idempotent; stale commands do not undo another promotion.
      const alreadyApplied = control.action === 'bundled' ? from === null : control.digest === from;
      return { source, status: alreadyApplied ? 'unchanged' : 'conflict', digest: from };
    }
    // A damaged active edition must not prevent an explicit rollback or
    // fallback. Only keep a previous edition that can actually be read.
    const active = state.current;
    const verifiedActive = active && await admitRetainedSourceData(active, source, now).then(() => active, () => null);
    if (control.action === 'stage' && isReviewSource(source) && options.observeCandidate) {
      if (active && !verifiedActive) return { source, status: 'review_required', digest: from, review: { reason: 'stored_edition_unverified' } };
      if (!await claimAutomaticAttempt(store, source, now, signal)) return { source, status: 'not_due', digest: from };
      const stagedKey = `staged/${source}`;
      const staged = await store.read(stagedKey, { signal });
      let previousCandidate: EditionFile | null = null;
      if (staged.value !== null) {
        try {
          previousCandidate = { text: staged.value, digest: await digestSourceEdition(staged.value) };
          await admitRetainedSourceData(previousCandidate, source, now);
        } catch {
          return { source, status: 'review_required', digest: from, review: { reason: 'stored_edition_unverified' } };
        }
      }
      const candidate = await options.observeCandidate(source, verifiedActive ?? state.previous, previousCandidate);
      if (typeof candidate === 'string') return { source, status: candidate, digest: from };
      if ('reason' in candidate) return { source, status: 'review_required', digest: from, review: candidate };
      if (candidate.digest === from || candidate.digest === previousCandidate?.digest) {
        return { source, status: 'unchanged', digest: from };
      }
      if (!(await admitRetainedSourceData(candidate, source, now)).current) {
        return { source, status: 'review_required', digest: from, review: { reason: 'candidate_not_current' } };
      }
      if ((await store.read(controlKey, { signal })).version !== command.version) return { source, status: 'conflict', digest: from };
      signal.throwIfAborted();
      const committed = await saveEdition(store, stagedKey, staged.version, candidate.text, signal);
      return committed
        ? { source, status: 'staged', digest: from, candidateDigest: candidate.digest }
        : { source, status: 'conflict', digest: from };
    }
    let next: State;
    let status: EditionCycle['status'];
    if (control.action === 'bundled') {
      next = { version: 1, current: null, previous: verifiedActive ?? state.previous };
      status = 'bundled';
    } else if (control.action === 'rollback') {
      if (!state.previous || state.previous.digest !== control.digest) return { source, status: 'conflict', digest: from };
      // An explicit rollback preserves the original dates and may be stale.
      await admitRetainedSourceData(state.previous, source, now);
      next = { version: 1, current: state.previous, previous: verifiedActive };
      status = 'rolled_back';
    } else {
      let candidate: RefreshResult;
      if (control.action === 'automatic' && isAutomaticSourceId(source)) {
        if (active && !verifiedActive) return { source, status: 'review_required', digest: from, review: { reason: 'stored_edition_unverified' } };
        if (!await claimAutomaticAttempt(store, source, now, signal)) return { source, status: 'not_due', digest: from };
        candidate = await options.observe(source, state.current ?? state.previous);
      } else if (control.action === 'promote') {
        const pending = await store.read(`candidate/${source}`, { signal });
        let text = pending.value;
        if (isReviewSource(source) && (text === null || await digestSourceEdition(text).catch(() => null) !== control.digest)) {
          const staged = await store.read(`staged/${source}`, { signal });
          if (staged.value !== null && await digestSourceEdition(staged.value).catch(() => null) === control.digest) text = staged.value;
        }
        if (text === null) return { source, status: 'unavailable', digest: from };
        candidate = { text, digest: control.digest };
      } else {
        return { source, status: 'review_required', digest: from, review: { reason: 'unsupported_source_action' } };
      }
      if (typeof candidate === 'string') return { source, status: candidate, digest: from };
      if ('reason' in candidate) return { source, status: 'review_required', digest: from, review: candidate };
      if (candidate.digest === from) return { source, status: 'unchanged', digest: from };
      if (!(await admitRetainedSourceData(candidate, source, now)).current) return { source, status: 'review_required', digest: from, review: { reason: 'candidate_not_current' } };
      const prior = verifiedActive ?? state.previous;
      next = { version: 1, current: candidate, previous: candidate.digest === prior?.digest ? null : prior };
      status = 'updated';
    }
    // Stop if the operator changed the instruction during acquisition. The state CAS
    // also prevents a second invocation from replacing a more recent edition.
    if ((await store.read(controlKey, { signal })).version !== command.version) return { source, status: 'conflict', digest: from };
    signal.throwIfAborted();
    const content = JSON.stringify(next);
    const committed = status === 'updated'
      ? await saveEdition(store, stateKey, stored.version, content, signal)
      : await store.compareAndSet(stateKey, stored.version, content, { signal });
    return { source, status: committed ? status : 'conflict', digest: committed ? next.current?.digest ?? null : from };
  } catch {
    // Do not log untrusted payloads, provider errors, paths or secrets.
    return { source, status: 'unavailable' };
  }
}
