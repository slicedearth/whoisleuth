// One saved workspace through generated orders of what people do around an upgrade: saving, approving or leaving a review,
// editing in two tabs, exporting, importing, going back to 2.14, meeting a later version and reopening. The product's own
// provider, projections and files do the work. What each step should leave behind is worked out here from the steps alone, and
// the saved lists are read by the test's own version 9 reader, so the product is never compared with itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { BrowserLocalDataError, BrowserLocalDataProvider, BrowserLocalDataUpgradeError, type BrowserLocalDataUpgradeReview } from '../frontend/src/lib/browser-local-data.ts';
import { BROWSER_LOCAL_COLLECTIONS } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { createBrowserLocalDataService } from '../frontend/src/lib/browser-local-data-service.ts';
import { createUpgradeBackupDownload } from '../frontend/src/lib/workspace-archive.ts';
import { analystReviewMaterialFingerprint, analystReviewSubjectKey, setAnalystReviewDecision, type AnalystReviewItem, type AnalystReviewStateStore } from '../packages/monitoring/analyst-review-state.mts';
import { buildWatchlistsWithoutHistory, mergeWatchlistCapabilityFile, serializeWatchlistCapabilityFile, unknownWatchlistParts } from '../packages/workspace/watchlist-capability-file.mts';
import type { LocalDataCapture } from '../packages/workspace/local-data-storage.mts';
import { applyReviewedWatchlistUpdate, mergeWatchlistStores, packWatchlistStore, parseWatchlistExport, planWatchlistUpdate, serializeWatchlistExport, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { buildWorkspaceArchive, mergeReadyWorkspaceArchiveData, previewWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { workspaceRelease } from '../packages/workspace/workspace-releases.mts';
import { workspaceAccess } from '../packages/workspace/workspace-upgrade.mts';
import { fastCheckParameters } from './helpers/fast-check-config.mts';
import { MemoryStorage } from './local-data-fixture.mts';
import { currentCaseFixture } from './support/current-case.mts';
import { earlierWatchlists, LISTS_7 } from './support/earlier-watchlists.mts';
import { readWatchlistVersion9 } from './support/watchlist-version-9.mts';

Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });

type Json = Record<string, any>;
type Slot = 0 | 1;
/** `lost answer` saves the change, but the tab never hears of it. The other two are a second tab that saves first. */
type Fault = 'none' | 'no space' | 'lost answer' | 'other list first' | 'same list first';
type Clock = 'observed' | 'receipt' | 'undated';
type Step =
  | Readonly<{ do: 'check'; tab: Slot; list: Slot; member: Slot; changed: boolean; clock: Clock; when: 'later' | 'earlier'; fault: Fault }>
  | Readonly<{ do: 'delete list'; tab: Slot; list: Slot }>
  | Readonly<{ do: 'add Case'; tab: Slot; fault: 'none' | 'no space' | 'lost answer' }>
  | Readonly<{ do: 'decide'; tab: Slot; disposition: 'resolved' | 'open' }>
  | Readonly<{ do: 'approve'; tab: Slot; earlierSavesFirst: boolean; fault: 'none' | 'no space' | 'lost answer' }>
  | Readonly<{ do: 'export' | 'export without history' | 'back up' | 'reopen'; tab: Slot }>
  | Readonly<{ do: 'import'; tab: Slot; part: 'none' | 'required' | 'optional' | 'optional and agreed' | 'newer file' }>
  | Readonly<{ do: 'import elsewhere' | 'later version saves lists' | 'return to the copy' }>;

/** What one list says, as a person would check it. */
interface List {
  readonly members: Record<string, { registrar: string; source: string | null; hour: number; clock: Clock }>;
  checks: number[];
  changes: string[];
  earlier: 'known' | 'unknown';
  latest: number;
}
interface Tab { service: ReturnType<typeof openTab>; state: 'closed' | 'ready' | 'read-only' | 'unconfirmed'; review: Readonly<{ review: BrowserLocalDataUpgradeReview; saves: number }> | null }

const at = (hour: number) => new Date(Date.UTC(2026, 6, 19, 2) + hour * 3_600_000).toISOString();
const MEMBERS = [['a.example', 'rdap'], ['b.example', 'whois']] as const;
const SUBJECT = ['case', 'case-0', 'case-0', 'review.example'];
const ITEM = { subjectKey: analystReviewSubjectKey('case', SUBJECT), evidenceFamily: 'case', materialFingerprint: analystReviewMaterialFingerprint(SUBJECT), completeness: 'complete', age: 'current',
  caseIds: ['case-0'], campaignIds: [] } as unknown as AnalystReviewItem;
type Decision = readonly [disposition: string, rationale: string, reviewedAt: string];
const decisionOf = (disposition: 'resolved' | 'open', hour: number): Decision => [disposition, `Reviewed as ${disposition} in hour ${hour}`, at(hour)];
const decide = (state: AnalystReviewStateStore, [disposition, rationale, reviewedAt]: Decision) => setAnalystReviewDecision(state, ITEM, { disposition: disposition as 'open', rationale, reviewedAt });
const caseRecord = (index: number) => currentCaseFixture({ id: `case-${index}`, domain: `case-${index}.example` });
/** The newest sections that 2.14 imports, written down from that release. */
const SECTIONS_2_14: Readonly<Record<string, number>> = { cases: 24, campaigns: 1, brandProfiles: 12, watchlists: 7, shortlist: 3, detectionRules: 2, relationshipObservations: 2, bulkSessions: 8,
  websiteSnapshots: 6, investigationTemplates: 3, bulkReview: 2, analystReviewState: 1, caseViews: 1, settings: 1 };
/** What each release can do with the workspace while its Watchlists are saved in this format. Everything else is in a format that both write. */
const ACCESS = { 7: ['edit', 'convert'], 9: ['refused', 'edit'], 10: ['refused', 'read'] } as const;

/** A list exactly as 2.14 saves it, with one check that found one change. */
function earlierList(index: number): [string, Json] {
  const text = JSON.stringify(LISTS_7.Review).replaceAll('saved.example', `saved-${index}.example`);
  return [`Saved ${index}`, JSON.parse(text)];
}
const openTab = (storage: MemoryStorage) => createBrowserLocalDataService({ loadCollections: async () => BROWSER_LOCAL_COLLECTIONS, createProvider: () => new BrowserLocalDataProvider({ storageAdapter: storage }) });

/** A workspace with one Case and one decision that 2.14 last saved, or that this version just created. Built once and copied. */
const START = await (async () => {
  const storage = new MemoryStorage(), service = openTab(storage);
  await service.initialize();
  await service.update('cases', () => ({ document: [caseRecord(0)], result: null }));
  await service.update('analyst_review_state', document => ({ document: decide(document, decisionOf('resolved', 0)), result: null }));
  return storage.held;
})();
async function saveEarlier(storage: MemoryStorage, lists: Json) {
  const { manifest, records } = await earlierWatchlists(lists);
  storage.edit(before => ({ manifest: { ...before.manifest, ...manifest, revision: before.manifest.revision + 1 }, records }));
}

function project(lists: Json) {
  return Object.fromEntries(Object.entries(lists).map(([name, list]) => {
    const changes = list.history.flatMap((event: Json) => event.changes) as Json[];
    return [name, {
      members: Object.fromEntries(list.results.map((row: Json) => [row.domain, [row.registrarName, row.registrationSource ?? null, row.observedAt ?? null, row.observedAtBasis ?? null]])),
      checks: list.history.filter((event: Json) => event.mode !== 'saved').map((event: Json) => event.checkedAt),
      changes: changes.map(change => `${change.domain}: ${change.before} to ${change.after}`),
      waiting: [...new Set((list.outstanding?.members ?? changes).map((item: Json) => item.domain))].sort(),
      // 2.14 kept no record of changes awaiting review, so what came before its history is unknown.
      earlier: list.outstanding?.earlier ?? 'unknown',
    }];
  }));
}
const readFile = (watchlists: Json) => project(readWatchlistVersion9({ schema: 'whoisleuth.watchlists', version: 9, exportedAt: null, watchlists }));
const readPacked = (lists: unknown) => readFile(JSON.parse(JSON.stringify(packWatchlistStore(lists).watchlists)));
const values = ({ records }: LocalDataCapture) => records.map(({ payload }) => JSON.parse(payload) as { id: string; value: Json });
/** The decision on one item, and then the earlier ones that it replaced. */
const readDecisions = (record: Json): Decision[] => [record, ...record.history].map(item => [item.disposition, item.rationale, item.reviewedAt]);
function readSaved(storage: MemoryStorage) {
  const capture = storage.held.get('watchlists')!, lists = Object.fromEntries(values(capture).map(({ id, value }) => [id, value]));
  return { format: capture.manifest.schemaVersion, lists: capture.manifest.schemaVersion === 7 ? project(lists) : readFile(lists),
    cases: values(storage.held.get('cases')!).map(({ id }) => id).sort(),
    decisions: values(storage.held.get('analyst_review_state')!).flatMap(({ value }) => readDecisions(value)) };
}
const describeLists = (lists: ReadonlyMap<string, List>) => Object.fromEntries([...lists].map(([name, { members, checks, changes, earlier }]) => [name, {
  members: Object.fromEntries(Object.entries(members).map(([domain, { registrar, source, hour, clock }]) => [domain, [registrar, source, clock === 'undated' ? null : at(hour), clock === 'receipt' ? 'receipt' : null]])),
  // The history is bounded, and only its newest checks and their changes stay.
  checks: checks.slice(-12).map(at), changes, waiting: [...new Set(changes.map(change => change.split(':')[0]))].sort(), earlier,
}]));

/** Play the steps on one workspace, and compare everything that is saved after each of them. Returns what happened, for the coverage check. */
async function play(origin: '2.14' | 'new', steps: readonly Step[], claims: Readonly<{ rollback?: boolean }> = {}) {
  const storage = new MemoryStorage(), happened = new Set<string>();
  storage.held = structuredClone(START);
  let format: 7 | 9 | 10 = origin === 'new' ? 9 : 7, now = 1, serial = 0, earlierSaves = 0;
  let raw: Json = {}, copy: Readonly<{ capture: LocalDataCapture; format: 7 | 9 }> | null = null;
  const lists = new Map<string, List>(), slots: [string | null, string | null] = [null, null], cases = ['case-0'];
  let decisions = [decisionOf('resolved', 0)];
  let file: Readonly<{ text: string; lists: ReadonlyMap<string, List>; withoutHistory: boolean }> | null = null;
  const saveAsEarlier = async () => {
    const [name, list] = earlierList(earlierSaves++), domain = list.results[0].domain as string;
    raw = { ...raw, [name]: list };
    await saveEarlier(storage, raw);
    lists.set(name, { members: { [domain]: { registrar: 'Example Registrar', source: null, hour: 0, clock: 'undated' } }, checks: [0], changes: [`${domain}: Earlier registrar to Example Registrar`], earlier: 'unknown', latest: 0 });
  };
  if (origin === '2.14') await saveAsEarlier();
  const tabs: [Tab, Tab] = [{ service: openTab(storage), state: 'closed', review: null }, { service: openTab(storage), state: 'closed', review: null }];

  /** What a tab may do with a section now. A closed tab looks at the workspace again each time, as the console does. */
  const access = (tab: Tab, section: 'watchlists' | 'other', firstOperation: 'read' | 'update' = 'read'): 'open' | 'review' | 'closed' | 'unconfirmed' => {
    // An unconfirmed tab must reload before writing. A separate read can still encounter a newer format first.
    if (firstOperation === 'update' && tab.state === 'unconfirmed') return 'unconfirmed';
    // An open tab meets the later format when it next uses that section. Everything else is asked in a tab that opened after it.
    if (format === 10 && section === 'other' && tab.state === 'ready') Object.assign(tab, { service: openTab(storage), state: 'closed' });
    if (tab.state === 'closed') {
      if (format === 7) return 'review';
      tab.state = format === 10 ? 'read-only' : 'ready';
    }
    return tab.state === 'read-only' || format === 10 ? 'closed' : tab.state === 'unconfirmed' ? 'unconfirmed' : 'open';
  };
  const REFUSALS = { review: 'LOCAL_DATA_UPGRADE', closed: /^LOCAL_DATA_(?:READ_ONLY|FUTURE_SCHEMA)$/u, unconfirmed: 'LOCAL_DATA_COMMIT_UNKNOWN' } as const;
  const refused = async (work: Promise<unknown>, reason: Exclude<ReturnType<typeof access>, 'open'>, label: string) => {
    await assert.rejects(work, (cause: unknown) => {
      if (reason === 'review') return cause instanceof BrowserLocalDataUpgradeError;
      const expected = REFUSALS[reason];
      return cause instanceof BrowserLocalDataError && (typeof expected === 'string' ? cause.code === expected : expected.test(cause.code));
    }, label);
    happened.add(`refused: ${reason}`);
  };
  /** Make the next commit meet a fault. Returns how to put the storage back when no commit came. */
  const arrange = (fault: Fault, otherTab: () => Promise<void> = async () => {}) => {
    if (fault === 'none') return () => {};
    const commit = storage.commit.bind(storage), restore = () => { storage.commit = commit; };
    storage.commit = async change => {
      restore();
      if (fault === 'no space') throw new BrowserLocalDataError('LOCAL_DATA_QUOTA', 'No space is left.');
      if (fault !== 'lost answer') await otherTab();
      await commit(change);
      if (fault === 'lost answer') throw new Error('The connection closed.');
    };
    return restore;
  };
  /** One write that every section allows. `apply` changes the model, only when the change is saved. */
  const write = async (tab: Tab, work: () => Promise<unknown>, fault: Fault, apply: () => void, label: string, otherTab?: () => Promise<void>) => {
    const restore = arrange(fault, otherTab);
    try {
      if (fault === 'no space') await assert.rejects(work(), { code: 'LOCAL_DATA_QUOTA' }, label);
      else if (fault === 'lost answer') { await assert.rejects(work(), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' }, label); apply(); tab.state = 'unconfirmed'; }
      else if (fault === 'same list first') await assert.rejects(work(), /changed after review/u, label);
      else { await work(); apply(); }
      happened.add(`write: ${fault}`);
    } finally { restore(); }
  };
  const recordCheck = (name: string, domain: string, source: string, registrar: string, hour: number, clock: Clock) => {
    const list = lists.get(name) ?? { members: {}, checks: [], changes: [], earlier: 'known' as const, latest: 0 }, before = list.members[domain];
    if (before && before.registrar !== registrar) list.changes.push(`${domain}: ${before.registrar} to ${registrar}`);
    list.members[domain] = { registrar, source, hour, clock };
    list.checks.push(hour);
    list.latest = Math.max(list.latest, hour);
    lists.set(name, list);
  };
  const rowOf = (domain: string, source: string, registrarName: string, hour: number, clock: Clock) => ({ domain, scanDepth: 'fast' as const, availability: 'registered' as const, registrarName,
    registrationSource: source as 'rdap', observedAt: clock === 'undated' ? null : at(hour), ...(clock === 'receipt' ? { observedAtBasis: 'receipt' as const } : {}), mutationTypes: [] });

  for (const [index, step] of steps.entries()) {
    const label = `${origin} workspace, step ${index + 1}: ${JSON.stringify(step)}`, before = structuredClone(storage.held), commits = storage.commits;
    const tab = 'tab' in step ? tabs[step.tab] : null;
    let writes = false;
    now += 2;
    if (step.do === 'check') {
      const may = access(tab!, 'watchlists'), name = slots[step.list] ?? `List ${serial}`, list = lists.get(name);
      const [domain, source] = MEMBERS[step.member], known = list?.members[domain];
      const hour = step.when === 'earlier' && list ? list.latest - 1 : now, registrar = known && !step.changed ? known.registrar : `Registrar ${++serial}`;
      const save = async () => {
        const plan = planWatchlistUpdate(await tab!.service.read('watchlists'), name, [rowOf(domain, source, registrar, hour, step.clock)], 'fast', 'merge');
        return tab!.service.update('watchlists', current => ({ document: applyReviewedWatchlistUpdate(current, plan, at(now)).watchlists, result: null }));
      };
      // A save dates the history event, not an undated member. Only a member with its own time can lose it.
      const outOfOrder = known && (step.clock === 'undated'
        ? known.clock !== 'undated'
        : hour < list!.latest || hour <= known.hour);
      const repeated = known && known.clock !== 'undated' && step.clock !== 'undated'
        && hour === known.hour && registrar === known.registrar;
      if (may !== 'open') await refused(save(), may, label);
      else if (repeated && (known.clock === 'receipt' || step.clock === 'observed')) {
        // Identical evidence is a no-op, so there is no commit to interrupt.
        await save();
      } else if (!repeated && outOfOrder) {
        await assert.rejects(save(), /newer check|same check time|time is unavailable/u, label);
        happened.add(step.clock === 'undated' ? 'refused: undated check' : 'refused: older check');
      } else {
        const other = step.fault === 'same list first' && list ? name : 'Other list', fault = step.fault === 'same list first' && !list ? 'other list first' : step.fault;
        const [otherDomain, otherRegistrar] = [`other-${index}.example`, `Registrar ${++serial}`];
        await write(tab!, save, fault, () => {
          // A repeated answer may supply the receipt marker missing from an earlier copy.
          if (repeated) known.clock = 'receipt';
          else recordCheck(name, domain, source, registrar, step.clock === 'undated' ? now : hour, step.clock);
          slots[step.list] = name;
        }, label, async () => {
          await openTab(storage).update('watchlists', current => ({ result: null, document: applyReviewedWatchlistUpdate(current,
            planWatchlistUpdate(current, other, [rowOf(otherDomain, 'rdap', otherRegistrar, now, 'observed')], 'fast', 'merge'), at(now)).watchlists }));
          recordCheck(other, otherDomain, 'rdap', otherRegistrar, now, 'observed');
        });
        happened.add(`check: ${step.clock}`);
        writes = fault !== 'no space';
      }
    } else if (step.do === 'delete list') {
      const may = access(tab!, 'watchlists', 'update'), name = slots[step.list];
      const remove = () => tab!.service.update('watchlists', ({ [name ?? '']: _removed, ...rest }) => ({ document: rest, result: null }));
      if (may !== 'open') await refused(remove(), may, label);
      else if (name) { await write(tab!, remove, 'none', () => { lists.delete(name); slots[step.list] = null; }, label); writes = true; }
    } else if (step.do === 'add Case' || step.do === 'decide') {
      const may = access(tab!, 'other', 'update'), id = cases.length, next = step.do === 'decide' ? decisionOf(step.disposition, now) : null;
      const save = (): Promise<unknown> => next ? tab!.service.update('analyst_review_state', document => ({ document: decide(document, next), result: null }))
        : tab!.service.update('cases', current => ({ document: [...current, caseRecord(id)], result: null }));
      if (may !== 'open') await refused(save(), may, label);
      else {
        const fault = step.do === 'decide' ? 'none' : step.fault;
        await write(tab!, save, fault, () => { if (next) decisions = [next, ...decisions].slice(0, 9); else cases.push(`case-${id}`); }, label);
        writes = fault !== 'no space';
      }
    } else if (step.do === 'reopen') {
      Object.assign(tab!, { service: openTab(storage), state: 'closed' });
      const state = await tab!.service.initialize();
      const expected = access(tab!, 'watchlists');
      assert.equal(state.state, expected === 'review' ? 'upgrade' : 'ready', label);
      if (state.state === 'upgrade') {
        tab!.review = { review: state.review, saves: earlierSaves };
        assert.deepEqual(state.review.collections.filter(item => item.savedVersion !== item.currentVersion).map(item => [item.id, item.records, item.savedVersion]), [['watchlists', lists.size, 7]], label);
      }
      if (state.state === 'ready') assert.deepEqual(state.initialization.readOnly?.newer.map(({ id, savedVersion }) => [id, savedVersion]), expected === 'closed' ? [['watchlists', 10]] : undefined, label);
      happened.add(`reopened: ${expected}`);
    } else if (step.do === 'approve') {
      // Only a tab that shows a review can approve one.
      if (tab!.state !== 'closed' || !tab!.review) continue;
      if (step.earlierSavesFirst && format === 7) await saveAsEarlier();
      const { review, saves } = tab!.review, current = structuredClone(storage.held), restore = arrange(format === 7 && saves === earlierSaves ? step.fault : 'none');
      const state = await tab!.service.approveUpgrade(review);
      restore();
      if (format !== 7) { assert.equal(state.state, 'ready', label); tab!.state = format === 10 ? 'read-only' : 'ready'; happened.add('approved after another tab'); }
      else if (saves !== earlierSaves) {
        assert.ok(state.state === 'upgrade' && state.changed, label);
        tab!.review = { review: state.review, saves: earlierSaves };
        assert.deepEqual(storage.held, current, label);
        happened.add('approval of older data');
      } else if (step.fault === 'none') { assert.equal(state.state, 'ready', label); tab!.state = 'ready'; format = 9; happened.add('converted'); }
      else {
        assert.equal(state.state === 'error' && state.code, step.fault === 'no space' ? 'LOCAL_DATA_QUOTA' : 'LOCAL_DATA_COMMIT_UNKNOWN', label);
        if (step.fault === 'lost answer') format = 9; else assert.deepEqual(storage.held, current, label);
        happened.add(`conversion: ${step.fault}`);
      }
      writes = true;
    } else if (step.do === 'export' || step.do === 'export without history') {
      const may = access(tab!, 'watchlists'), withoutHistory = step.do === 'export without history';
      // A tab that lost an answer can still read.
      if (may === 'review' || may === 'closed') await refused(tab!.service.read('watchlists'), may, label);
      else {
        const saved = await tab!.service.read('watchlists');
        const text = withoutHistory ? serializeWatchlistCapabilityFile(buildWatchlistsWithoutHistory(saved, at(now))) : serializeWatchlistExport(saved, at(now));
        const held = new Map(structuredClone([...lists]));
        if (withoutHistory) for (const list of held.values()) Object.assign(list, { checks: [], changes: [], earlier: 'unknown' });
        const document = parseWatchlistExport(text) as Json;
        assert.deepEqual(readFile((withoutHistory ? document.file : document).watchlists), describeLists(held), label);
        file = { text, lists: held, withoutHistory };
        happened.add(step.do);
      }
    } else if (step.do === 'back up') {
      const may = access(tab!, 'watchlists');
      if (may === 'closed') continue;
      let archive: Json;
      if (may === 'review') {
        if (!tab!.review) continue;
        const { review, saves } = tab!.review, prepared = createUpgradeBackupDownload(review, null, at(now), tab!.service.readUpgradeSource);
        if (saves !== earlierSaves) { await assert.rejects(prepared, BrowserLocalDataUpgradeError, label); happened.add('no backup of older data'); continue; }
        archive = JSON.parse((await prepared).content);
        assert.deepEqual(archive.sections.watchlists.watchlists, raw, `${label}: 2.14 gets its lists back as it saved them`);
      } else {
        const [records, watchlists, analystReviewState] = [await tab!.service.read('cases'), await tab!.service.read('watchlists'), await tab!.service.read('analyst_review_state')];
        archive = JSON.parse(JSON.stringify(await buildWorkspaceArchive({ cases: records, watchlists, analystReviewState }, { generatedAt: at(now) })));
      }
      const tooNew = (archive.manifest.sections as Json[]).filter(({ id, version }) => !(version <= SECTIONS_2_14[id]!)).map(({ id }) => id);
      assert.deepEqual(tooNew, claims.rollback || format === 7 ? [] : ['watchlists'], `${label}: a way back to 2.14`);
      happened.add(format === 7 ? 'backup that 2.14 imports' : 'backup that 2.14 cannot import');
      // Either file still restores everything into an empty workspace of this version.
      const { sections, generatedAt } = await previewWorkspaceArchive(archive, {});
      const merged = new Map(mergeReadyWorkspaceArchiveData({ cases: [], watchlists: {} }, sections.filter(({ id, status }) => ['cases', 'watchlists'].includes(id) && status === 'ready') as never, generatedAt)
        .map(section => [section.id as string, section.document as Json]));
      assert.deepEqual([readPacked(merged.get('watchlists')), (merged.get('cases') as Json[]).map(({ id }) => id).sort()], [describeLists(lists), [...cases].sort()], label);
      assert.deepEqual((archive.sections.analystReviewState.records as Json[]).flatMap(readDecisions), decisions, label);
    } else if (step.do === 'import elsewhere') {
      if (!file) continue;
      const document = parseWatchlistExport(file.text), merged: WatchlistCollection = (file.withoutHistory ? mergeWatchlistCapabilityFile({}, document) : mergeWatchlistStores({}, document)).watchlists;
      assert.deepEqual(readPacked(merged), describeLists(file.lists), label);
      happened.add(`imported elsewhere${file.withoutHistory ? ' without history' : ''}`);
    } else if (step.do === 'import') {
      if (!file) continue;
      const may = access(tab!, 'watchlists', 'update'), { withoutHistory, lists: held } = file, document = parseWatchlistExport(file.text) as Json;
      const part = withoutHistory || step.part === 'newer file' ? step.part : 'none';
      if (part === 'newer file') document.version += 1;
      else if (part !== 'none') document.capabilities.push({ id: 'colour-groups', version: 1, required: part === 'required', counts: { groups: index } });
      const add = () => tab!.service.update('watchlists', current => ({ result: null, document: (withoutHistory
        ? mergeWatchlistCapabilityFile(current, document, part === 'optional and agreed' ? unknownWatchlistParts(document) : []) : mergeWatchlistStores(current, document)).watchlists }));
      if (may !== 'open') await refused(add(), may, label);
      else if (part === 'newer file') { await assert.rejects(add(), /newer (?:schema 10|format 2)/u, label); happened.add('refused: newer file'); }
      else if (part === 'required' || part === 'optional') { await assert.rejects(add(), /colour-groups \(version 1\)/u, label); happened.add(`refused: ${part} part`); }
      else if (withoutHistory && [...held.keys()].some(name => lists.has(name))) { await assert.rejects(add(), /already saved here/u, label); happened.add('refused: would lose history'); }
      else {
        // A copy of a list that is still here is not newer than it. A list that is gone comes back as the file holds it.
        await write(tab!, add, 'none', () => { for (const [name, list] of held) if (!lists.has(name)) { lists.set(name, structuredClone(list)); happened.add(`import added a list${withoutHistory ? ' without history' : ''}`); } }, label);
        if (part === 'optional and agreed') happened.add('optional part left out');
        writes = true;
      }
    } else if (step.do === 'later version saves lists') {
      if (format === 10) continue;
      copy = { capture: structuredClone(storage.held.get('watchlists')!), format };
      // Its records stand for anything, and here they stay readable to the test, so that any change to them would show.
      if (format === 7) await openTab(storage).initialize().then(async state => { assert.equal(state.state, 'upgrade', label); });
      storage.edit(({ manifest, records }) => ({ manifest: { ...manifest, schemaVersion: 10, revision: manifest.revision + 1 }, records }));
      format = 10; writes = true;
      happened.add('later version');
    } else if (step.do === 'return to the copy') {
      if (!copy || format !== 10) continue;
      storage.held.set('watchlists', copy.capture);
      ({ format } = copy); writes = true;
      happened.add('returned to the copy');
    }

    // Whatever happened, the workspace holds exactly what the steps say, and a refusal wrote nothing.
    if (!writes) assert.deepEqual([storage.commits, storage.held], [commits, before], label);
    const saved: ReturnType<typeof readSaved> = format === 10 && copy!.format === 7 ? { ...readSaved({ ...storage, held: new Map([...storage.held, ['watchlists', copy!.capture]]) } as MemoryStorage), format: 10 } : readSaved(storage);
    assert.deepEqual(saved, { format, lists: describeLists(lists), cases: [...cases].sort(), decisions }, label);
    const formats = [...storage.held].map(([id, { manifest }]) => ({ id, version: manifest.schemaVersion }));
    assert.deepEqual(['2.14', '3.0'].map(id => workspaceAccess(workspaceRelease(id), formats)), claims.rollback ? ['edit', ACCESS[format][1]] : ACCESS[format], label);
  }
  return happened;
}

test('a later save cannot date an undated member or replace dated evidence with an undated check', async () => {
  const check = { do: 'check', tab: 0, list: 0, member: 1, changed: false, clock: 'undated', when: 'later', fault: 'none' } as const;
  for (const clock of ['observed', 'receipt'] as const) {
    const events = await play('new', [
      { do: 'reopen', tab: 0 }, check, check, { do: 'export', tab: 0 },
      { do: 'reopen', tab: 1 }, { ...check, tab: 1, clock }, { ...check, changed: true },
      { do: 'reopen', tab: 0 }, { do: 'export', tab: 0 },
    ]);
    assert.ok(events.has('refused: undated check'));
  }
});

test('after a lost reply a direct write needs a reload, but a preview first meets the newer list format', async () => {
  const check = { do: 'check', tab: 0, list: 0, member: 0, changed: false, clock: 'observed', when: 'later', fault: 'none' } as const;
  const events = await play('new', [
    { do: 'reopen', tab: 0 }, check, { do: 'add Case', tab: 0, fault: 'lost answer' },
    { do: 'later version saves lists' }, check, { do: 'delete list', tab: 0, list: 0 },
    { do: 'reopen', tab: 0 }, { do: 'delete list', tab: 0, list: 0 },
  ]);
  assert.ok(events.has('refused: unconfirmed'));
  assert.ok(events.has('refused: closed'));
});

test('replaying an earlier member adds no event, preserves a receipt and refuses a different answer', async () => {
  const first = { do: 'check', tab: 0, list: 1, member: 0, changed: false, clock: 'observed', when: 'later', fault: 'none' } as const;
  const earlier = { ...first, member: 1, when: 'earlier' } as const;
  await play('new', [
    { do: 'reopen', tab: 0 }, first, earlier, earlier,
    { ...earlier, clock: 'receipt' }, earlier, { ...earlier, changed: true },
    { do: 'export', tab: 0 }, { do: 'reopen', tab: 1 },
  ]);
});

const tab = fc.constantFrom<Slot[]>(0, 1);
const generatedStep: fc.Arbitrary<Step> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: fc.constant('check' as const), tab, list: tab, member: tab, changed: fc.boolean(), clock: fc.constantFrom<Clock[]>('observed', 'observed', 'receipt', 'undated'),
    when: fc.constantFrom('later' as const, 'later' as const, 'earlier' as const), fault: fc.constantFrom<Fault[]>('none', 'none', 'none', 'no space', 'lost answer', 'other list first', 'same list first') }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('approve' as const), tab, earlierSavesFirst: fc.constantFrom(false, false, true), fault: fc.constantFrom('none' as const, 'none' as const, 'no space' as const, 'lost answer' as const) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('export' as const, 'export without history' as const, 'back up' as const, 'reopen' as const, 'reopen' as const), tab }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('import' as const), tab, part: fc.constantFrom('none' as const, 'none' as const, 'required' as const, 'optional' as const, 'optional and agreed' as const, 'newer file' as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('delete list' as const), tab, list: tab }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('add Case' as const), tab, fault: fc.constantFrom('none' as const, 'no space' as const, 'lost answer' as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('decide' as const), tab, disposition: fc.constantFrom('resolved' as const, 'open' as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constantFrom('import elsewhere' as const, 'later version saves lists' as const, 'return to the copy' as const) }) },
);
const origins = fc.constantFrom('2.14' as const, '2.14' as const, 'new' as const);

test('a workspace keeps what was saved through any order of upgrades, edits, files, later versions and reopened tabs', async () => {
  await fc.assert(fc.asyncProperty(origins, fc.array(generatedStep, { minLength: 4, maxLength: 14 }), async (origin, steps) => {
    // A 2.14 workspace starts with its review, so that the generated steps reach the other side of it too.
    await play(origin, [{ do: 'reopen', tab: 0 }, ...steps, { do: 'reopen', tab: 1 }]);
  }), fastCheckParameters(40, 261230));
});
