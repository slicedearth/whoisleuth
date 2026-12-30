import type { CaseInput, CaseRecord } from '../cases.ts';
import type { ScanResult } from '../analysis/bulk-result-model.ts';
import { normalizeHttpSummary } from '../analysis/http-summary.ts';
import { CaseSelectionError } from '../../../../packages/cases/case-selection.mts';
import { caseCaptureTime } from '../../../../packages/cases/case-evidence-quality.mts';
import { suppliedObservationTime } from '../../../../packages/evidence/observation.mts';
import { casePruningNotice } from '../analysis/case-mutation-feedback.ts';
import { unavailableNextStep } from '../local-context-load.ts';
import { failedLocalMutationOutcome, summarizeLocalMutationOutcomes, type LocalMutationOutcome } from '../local-mutation-outcome.ts';

type CasesApi = Pick<typeof import('../cases.ts'), 'openCase' | 'editCase' | 'loadCases' | 'setCaseDispositions' | 'dispositionLabel'>
  & Readonly<{ MAX_CASE_BATCH_MUTATIONS: number }>;
export type BulkCaseContext = Readonly<{ api: CasesApi }>;
export type BulkCaseActionState = Readonly<{ busy: boolean; status: string }>;
type Dependencies = Readonly<{
  context: () => Promise<BulkCaseContext | null>;
  publish: (cases: CaseRecord[]) => void;
  changed: (state: BulkCaseActionState) => void;
  confirm: (message: string) => boolean;
}>;

// Case creation is a sequence of individually committed writes, not one transaction.
const MAX_CASE_CREATIONS = 50;
const CASE_OBSERVATION_SOURCES = new Set(['rdap', 'whois', 'availability', 'dns', 'http', 'tls']);
const REFRESH_WARNING = ' The change was saved, but cases could not be reread. The complete committed case snapshot is shown locally; reload to retry the workspace read.';

/** The explicit Bulk-to-Case projection excludes contacts and unreviewed response fields. */
export function bulkCaseInput(row: ScanResult) {
  const saved = row.saved;
  // Receiving a response does not show that any source answered, so it cannot date Case evidence.
  const capturedAt = caseCaptureTime(suppliedObservationTime(saved),
    row.sourceCoverage.filter(item => CASE_OBSERVATION_SOURCES.has(item.source)));
  const evidence = capturedAt ? {
    capturedAt,
    scanDepth: saved.scanDepth, availability: saved.availability, confidence: row.confidence,
    riskModelVersion: saved.riskModelVersion, riskScore: row.risk, riskFactors: saved.riskFactors,
    opportunityModelVersion: saved.opportunityModelVersion, opportunityScore: row.opportunity,
    registrar: row.registrar && row.registrar !== '—' ? row.registrar : null,
    // Compact rows only retain a reported aggregate, not the full registry
    // publication and its qualification. The value stays visible in Bulk.
    createdDate: saved.createdDate, expiryDate: saved.expiryDate,
    hasMx: saved.hasMx, hasSpf: saved.hasSpf, hasDmarc: saved.hasDmarc,
    activityStatus: saved.activityStatus, pageTitle: saved.pageTitle,
    ...(saved.webCollectionQuality ? { webCollectionQuality: saved.webCollectionQuality } : {}),
    ...(normalizeHttpSummary(saved) || {}),
    faviconMatch: saved.faviconMatch, faviconNearMatch: saved.faviconNearMatch,
    reusesOfficialAssets: saved.reusesOfficialAssets, hasPasswordField: saved.hasPasswordField,
    hasExternalFormAction: saved.hasExternalFormAction, hasExternalPasswordForm: saved.hasExternalPasswordForm, phishingLanguageMatch: saved.phishingLanguageMatch,
    privacyProtected: saved.privacyProtected, idnReferenceMatch: saved.idnReferenceMatch,
    pageBaselineMatch: saved.pageBaselineMatch, hasActiveBrandProfile: saved.hasActiveBrandProfile,
    profileContextState: saved.profileContext.sourceState === 'ready' ? 'ready' : 'unavailable',
    profileContextLimitation: saved.profileContext.limitation || null, mutationTypes: saved.mutationTypes,
  } : undefined;
  return { domain: row.domain, source: 'bulk', ...(evidence ? { evidence } : {}),
  // A rank from the list selected in Discover is analyst context, kept beside the evidence.
  ...(row.popularity ? { popularityRank: { rank: row.popularity.rank, listSha256: row.popularity.listSha256 } } : {}),
  } satisfies CaseInput;
}

/** Owns action state; all writes still pass through the existing Case service. */
export class BulkCaseActions {
  state: BulkCaseActionState = { busy: false, status: '' };
  #refreshFailed = false;
  #pruned = 0;
  #omittedRanks = 0;
  #changedCases = 0;
  private readonly dependencies: Dependencies;
  constructor(dependencies: Dependencies) { this.dependencies = dependencies; }

  #set(status: string, busy = this.state.busy) {
    this.state = { status, busy };
    this.dependencies.changed(this.state);
  }

  async #run(operation: (context: BulkCaseContext) => Promise<void>) {
    if (this.state.busy) return;
    this.#refreshFailed = false;
    this.#pruned = 0;
    this.#omittedRanks = 0;
    this.#changedCases = 0;
    this.#set('', true);
    try {
      const context = await this.dependencies.context();
      if (!context) { this.#set(`Cases are unavailable. ${unavailableNextStep(['cases'], () => 'Reload before changing cases.')}`); return; }
      await operation(context);
    } catch (cause) {
      this.#set(cause instanceof Error ? cause.message : 'Could not update the selected cases.');
    } finally {
      const rankNotice = this.#omittedRanks === 1 ? ' One list rank was not saved because the Case already held its maximum number of ranks.'
        : this.#omittedRanks ? ` ${this.#omittedRanks} list ranks were not saved because the Cases already held their maximum number of ranks.` : '';
      this.#set(this.state.status + rankNotice + casePruningNotice(this.#pruned) + (this.#refreshFailed ? REFRESH_WARNING : ''), false);
    }
  }

  async #reconcile(api: CasesApi, committed: { cases: CaseRecord[] }) {
    let records = committed.cases;
    try { records = await api.loadCases(); }
    catch { this.#refreshFailed = true; }
    this.dependencies.publish(records);
  }

  /** Without a Case on screen this may only create one. A Case saved since then has not been reviewed here. */
  async #open(context: BulkCaseContext, row: ScanResult, shown: CaseRecord | undefined): Promise<LocalMutationOutcome | 'unchanged'> {
    try {
      const input = bulkCaseInput(row);
      const opened = await context.api.openCase(input, shown ? { caseId: shown.id } : { onlyIfNone: true });
      const rank = input.popularityRank;
      const changed = opened.created || Boolean(input.evidence || rank);
      const committed = opened.created || !changed ? opened : await context.api.editCase(opened.record.id, {
        ...(input.evidence ? { source: 'bulk', evidence: input.evidence } : {}),
        ...(rank ? { popularityRank: rank, omitPopularityRankAtCapacity: true } : {}),
      });
      // Inspect the committed record, not a preflight read that could be stale by the time the transaction runs.
      if (rank && !committed.record.analystContext?.some(item => item.listSha256 === rank.listSha256)) this.#omittedRanks += 1;
      this.#pruned += committed.pruned;
      await this.#reconcile(context.api, committed);
      this.#set((opened.created || !input.evidence ? `Opened a case for ${committed.record.domain}.`
        : `Refreshed the retained case evidence for ${committed.record.domain}.`)
        + (!input.evidence ? ' No dated snapshot was added.' : ''));
      return changed ? 'committed' : 'unchanged';
    } catch (cause) {
      if (cause instanceof CaseSelectionError) this.#changedCases += 1;
      this.#set(await this.#refused(context.api, cause, 'Could not open the case.'));
      return failedLocalMutationOutcome(cause);
    }
  }

  /** A refused change brings back the Cases as they are now, so that trying again is a new review of them. */
  async #refused(api: CasesApi, cause: unknown, fallback: string): Promise<string> {
    const reason = cause instanceof Error ? cause.message : fallback;
    let records: CaseRecord[];
    try { records = await api.loadCases(); }
    catch { return `${reason} The current Cases could not be read; reload before trying again.`; }
    this.dependencies.publish(records);
    return `${reason} The current values are now shown.`;
  }

  async #classify<T extends { cases: CaseRecord[]; pruned: number }>(api: CasesApi, write: () => Promise<T>): Promise<T> {
    try { return await write(); }
    catch (cause) { throw new Error(await this.#refused(api, cause, 'Could not update the selected cases.'), { cause }); }
  }

  /** The record is the Case that the row showed, or nothing when it offered to create one. */
  open(row: ScanResult, record: CaseRecord | undefined) { return this.#run(async context => { await this.#open(context, row, record); }); }

  /** The record is the Case as it was on screen when the analyst chose, not as it is by the time this runs. */
  setDisposition(row: ScanResult, record: CaseRecord | undefined, disposition: string) {
    return this.#run(async context => {
      if (!record) { this.#set('Select an incident case for this target before changing its disposition.'); return; }
      const committed = await this.#classify(context.api, () => context.api.editCase(record.id, { disposition, expectedDisposition: record.disposition }));
      this.#pruned += committed.pruned;
      await this.#reconcile(context.api, committed);
      this.#set(`Marked ${row.domain} as ${context.api.dispositionLabel(disposition)}.`);
    });
  }

  createSelected(selection: readonly ScanResult[], shown: ReadonlyMap<string, CaseRecord>) {
    const rows = selection.slice(0, MAX_CASE_CREATIONS);
    return this.#run(async context => {
      if (!rows.length || !this.dependencies.confirm(`Create or refresh cases for ${rows.length} selected domain${rows.length === 1 ? '' : 's'}?`)) return;
      const outcomes: LocalMutationOutcome[] = [];
      let unchanged = 0;
      for (const row of rows) {
        const outcome = await this.#open(context, row, shown.get(row.domain));
        if (outcome === 'unchanged') unchanged += 1;
        else outcomes.push(outcome);
        if (outcome === 'unknown') break;
      }
      const summary = summarizeLocalMutationOutcomes(outcomes);
      const attempted = outcomes.length + unchanged;
      const unattempted = rows.length - attempted;
      this.#set(`Reviewed ${attempted} selected domain${attempted === 1 ? '' : 's'} for case creation: ${summary.committed} committed, ${summary.rejected} rejected${this.#changedCases ? ` (${this.#changedCases} because the saved Cases changed after this list was read; review them before trying again)` : ''}${unchanged ? `, ${unchanged} unchanged (no dated evidence to add)` : ''}${summary.unknown ? `, ${summary.unknown} with unknown commit state; reload before retrying` : ''}${unattempted ? `; ${unattempted} not attempted` : ''}${selection.length > rows.length ? `; the action was capped at ${MAX_CASE_CREATIONS}` : ''}.`);
    });
  }

  setSelectedDisposition(selection: readonly ScanResult[], shown: ReadonlyMap<string, CaseRecord>, disposition: string) {
    const rows = [...selection];
    return this.#run(async context => {
      const limit = context.api.MAX_CASE_BATCH_MUTATIONS;
      const records = rows.map(row => shown.get(row.domain)).filter((record): record is CaseRecord => Boolean(record)).slice(0, limit);
      if (!records.length) { this.#set('Select an incident Case for each target before changing its disposition.'); return; }
      const committed = await this.#classify(context.api, () => context.api.setCaseDispositions(records, disposition));
      this.#pruned += committed.pruned;
      await this.#reconcile(context.api, committed);
      const omitted = rows.length - records.length;
      this.#set(`Marked ${committed.changed} selected case${committed.changed === 1 ? '' : 's'} as ${context.api.dispositionLabel(disposition)}.${omitted ? ` ${omitted} target${omitted === 1 ? ' was' : 's were'} not changed: no incident was selected, no Case exists, or the ${limit}-Case batch limit was reached.` : ''}`);
    });
  }
}
