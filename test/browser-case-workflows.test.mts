import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createHash } from 'node:crypto';
import { BrowserLocalDataError, BrowserLocalDataProvider, localDataUpdateResult, type BrowserLocalDataUpdater, type BrowserLocalDataUpdateOptions, type LocalDataCollectionDefinition } from '../frontend/src/lib/browser-local-data.ts';
import { prepareCaptureAttachments, prepareCaseAttachmentFiles, readRetainedCaseFile, readRetainedCaseFiles, removeRetainedCaseAttachment, retainCaseAttachments } from '../frontend/src/lib/case-attachments.ts';
import { restoreRetainedCaseFile } from '../frontend/src/lib/case-attachment-recovery.ts';
import { deleteCaseView, loadCaseViews, saveCaseView } from '../frontend/src/lib/case-views.ts';
import { createCase, normalizeCaseStore, serializeCaseStore, updateCase, type CaseRecord } from '../packages/cases/case-model.mts';
import { emptyCaseViewsStore } from '../packages/workspace/case-views.mts';
import { MAX_SELECTED_FILES, MAX_SELECTED_FILE_TOTAL_BYTES } from '../packages/contracts/selected-file-limits.mts';
import type { CaseViewFilters } from '../packages/contracts/case-views-contract.mts';
import { localCaseReviewPin, type LocalCaseReviewSummary } from '../packages/cases/case-review-summary.mts';
import {
  createCaseIncident, editCase, editCaseTagBatch, openCase, recordCaseConclusion,
  recordCaseInvestigationContext, recordCaseRecheckOutcome,
} from '../frontend/src/lib/cases.ts';
import { LookupCaseController } from '../frontend/src/lib/controllers/lookup-case-controller.ts';
import { LookupCaseWorkspace, lookupCaseActions } from '../frontend/src/lib/controllers/lookup-case-workspace.ts';
import { createLookupSessionState, LookupSession } from '../frontend/src/lib/controllers/lookup-session.ts';
import * as caseForm from '../frontend/src/lib/controllers/lookup-case-form.ts';
import { caseInvestigationContext } from '../packages/cases/case-incident-context.mts';
import { recordCaseInvestigationContext as recordContextModel } from '../packages/cases/case-record-operations.mts';
import * as casesApi from '../frontend/src/lib/cases.ts';
import { BulkCaseActions } from '../frontend/src/lib/controllers/bulk-case-actions.ts';
import { recordWebsiteClusterLead } from '../frontend/src/lib/controllers/website-cluster-lead.ts';
import { buildWebsiteProfileClusters } from '../frontend/src/lib/analysis/website-profile-clusters.ts';
import { normalizeWebsiteSnapshotStore } from '../packages/workspace/website-snapshot-model.mts';
import type { ScanResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { prepareCaseTagBatch } from '../packages/cases/case-tag-batch.mts';
import { clearWatchlists, deleteWatchlist } from '../frontend/src/lib/watchlists.ts';
import { clearCtHistory, removeCtHistory } from '../frontend/src/lib/ct-history.ts';
import { clearShortlist } from '../frontend/src/lib/shortlist.ts';
import { runInvestigationPackageOperation, type BrowserCaptureAttachmentReview } from '../frontend/src/lib/investigation-package-worker-model.ts';
import { repeatedCaptureFixture } from './capture-review-fixture.mts';
import { LocalRecordConflictError } from '../frontend/src/lib/local-mutation-outcome.ts';
import { normalizeWatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { normalizeShortlistRecord } from '../packages/workspace/shortlist-model.mts';
import { emptyCtHistoryStore, recordCtHistorySearch } from '../packages/workspace/ct-history.mts';
import type { ClassifiedQuery } from '../lib/classify.mts';
import { resolveDomainRegistration } from '../lib/domain-registration.mts';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';
import { runUnifiedLookup } from '../lib/lookup.mts';
import { createLookupHttpResponse, createLookupViewModel, parseLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { parseRdap } from '../lib/rdap.mts';
import { buildLookupRouteAnalysis } from '../frontend/src/lib/analysis/lookup-route-analysis.ts';

const NOW = '2026-09-01T00:00:00.000Z';
const FILTERS: CaseViewFilters = { status: '', disposition: '', search: '', sort: 'updated' };

// Only the persistence boundary is substituted; forms, validation, conflict
// checks and collection selection use their production owners.
function localStore(t: TestContext, initial: readonly [string, unknown][]) {
  for (const [name, value] of Object.entries({
    indexedDB: { open: () => assert.fail('The unit boundary must not open a real database.') },
    localStorage: { getItem: () => null, setItem: () => assert.fail('No legacy write is expected.') },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
  }
  const state = { documents: new Map(initial), files: new Map<string, Blob | null>(), writes: 0, retry: new Map<string, unknown>(), failure: null as Error | null, options: {} as BrowserLocalDataUpdateOptions };
  t.mock.method(BrowserLocalDataProvider.prototype, 'initialize', async () => ({ state: 'ready', migratedCollections: [] }));
  t.mock.method(BrowserLocalDataProvider.prototype, 'read', async <T,>(definition: LocalDataCollectionDefinition<T>) => state.documents.get(definition.id) as T);
  t.mock.method(BrowserLocalDataProvider.prototype, 'update', async <T, R>(definition: LocalDataCollectionDefinition<T>, updater: BrowserLocalDataUpdater<T, R>, options: BrowserLocalDataUpdateOptions = {}) => {
    if (state.failure) throw state.failure;
    let updated = await updater(state.documents.get(definition.id) as T);
    if (state.retry.has(definition.id)) {
      // Replay the same updater after a peer wins the initial commit attempt.
      state.documents.set(definition.id, state.retry.get(definition.id));
      state.retry.delete(definition.id);
      updated = await updater(state.documents.get(definition.id) as T);
    }
    state.documents.set(definition.id, updated.document); state.options = options; state.writes++;
    return localDataUpdateResult(updated, updated.document);
  });
  t.mock.method(BrowserLocalDataProvider.prototype, 'readFiles', async (definition: LocalDataCollectionDefinition<unknown>, references: readonly { digestSha256: string; byteLength: number }[]) => {
    assert.equal(definition.id, 'cases');
    return new Map(references.map(reference => [reference.digestSha256, state.files.get(reference.digestSha256) ?? null]));
  });
  return state;
}

/** The Lookup page's own Case owners over the stored Cases, opened through a link. */
function lookupCases(domain: string, link: string) {
  const session = new LookupSession(createLookupSessionState(), { invalidateRequest() {}, resetSavedContext() {} });
  session.reconcileUrl(new URL(link, 'https://console.test'));
  session.bindLinkedCase(domain);
  session.state.observation.target = domain;
  const controller = new LookupCaseController();
  const workspace: LookupCaseWorkspace = new LookupCaseWorkspace({ controller, context: () => ({ domain, revision: 0 }), publish() {}, select: id => session.chooseCase(id) });
  const actions = lookupCaseActions(workspace, controller, () => ({ domain, evidence: { capturedAt: NOW, availability: 'registered' }, depth: 'deep',
    incidentUrl: session.state.observation.incidentUrl, target: domain, facts: [] }));
  return { session, controller, workspace, actions, read: () => workspace.refresh(session.linkedCaseId) };
}

test('a Lookup link to a Case that cannot be selected never saves to another Case', async t => {
  const domain = 'example.test', at = (day: number) => `2026-08-0${day}T00:00:00.000Z`;
  const first = createCase({ domain, title: 'First incident' }, at(1)), second = createCase({ domain, title: 'Second incident' }, at(2));
  const elsewhere = createCase({ domain: 'other.test' }, at(3));
  const state = localStore(t, []);
  const stored = () => (state.documents.get('cases') as CaseRecord[]).filter(record => record.domain === domain);
  const observations = () => stored().map(record => [record.title, record.evidenceHistory.length]);
  for (const reference of ['missing-reference', '', 'invalid%20reference', elsewhere.id]) {
    for (const incidents of [[], [first], [first, second]]) {
      const label = `${reference || 'empty'} with ${incidents.length}`, before = [...incidents, elsewhere];
      state.documents.set('cases', before);
      state.writes = 0;
      const page = lookupCases(domain, `/lookup?q=${domain}&case=${reference}`);
      const shown = () => page.workspace.state.record;
      await page.read();
      assert.equal(shown(), null, label);
      assert.match(page.workspace.state.selectionNotice, incidents.length ? /Choose another/u : /separate incident/u, label);
      await page.actions.open();
      assert.equal(page.workspace.state.status, page.workspace.state.selectionNotice, label);
      assert.equal(await page.actions.saveCheckpoint(['dns.mx']), 'rejected', label);
      assert.equal(await page.actions.saveRefreshedCheckpoint([], ['dns.mx']), 'rejected', label);
      // Reading again, as after a failed read, does not forget the link.
      await page.read();
      await page.actions.open();
      assert.equal(state.writes, 0, label);
      assert.deepEqual(state.documents.get('cases'), before, label);
      // Only an explicit choice or a new incident saves the observation.
      if (incidents.length) {
        page.actions.select(first.id);
        await page.actions.open();
        assert.deepEqual(observations(), incidents.map(record => [record.title, record === first ? 1 : 0]), label);
      } else {
        await page.actions.createIncident('Separate review');
        assert.deepEqual(observations(), [['Separate review', 1]], label);
      }
      await page.read();
      assert.equal(page.workspace.state.selectionNotice, '', label);
      assert.equal(shown()?.evidenceHistory.length, 1, label);
    }
  }
  // An exact link still saves to its own Case, and no link keeps the only Case or creates the first.
  for (const [link, incidents, title] of [
    [`&case=${second.id}`, [first, second], 'Second incident'], ['', [first], 'First incident'], ['', [], ''],
  ] as const) {
    state.documents.set('cases', [...incidents, elsewhere]);
    const page = lookupCases(domain, `/lookup?q=${domain}${link}`);
    await page.read();
    await page.actions.open();
    assert.deepEqual(observations().filter(([, count]) => count), [[title, 1]]);
  }
});

test('a response draft names the contact holder that the answer established, and saved actions stay as recorded', async t => {
  const domain = 'reference.test', address = 'desk@example.test';
  const registryAt = '2026-08-13T01:02:03.000Z', referralAt = '2026-08-13T01:02:04.000Z', phone = '+61.212345678';
  const lateAt = '2026-08-13T01:03:00.000Z', readAt = '2026-08-13T01:02:09.000Z';
  // The IANA answer describes the top-level domain. The registry and then the registrar answer for this one.
  const servers = [['whois.iana.org', '2026-08-13T01:02:05.000Z'], ['whois.registry.example', '2026-08-13T01:02:06.000Z'],
    ['whois.registrar.example', '2026-08-13T01:02:07.000Z']] as const;
  const query: ClassifiedQuery = { type: 'domain', value: domain, inputHostname: domain, registrableDomain: domain, isSubdomain: false };
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(readAt) });
  const other = 'help@example.test', card = (email: string, telephone?: string) =>
    ({ vcardArray: ['vcard', [['email', {}, 'text', email], ...(telephone ? [['tel', {}, 'text', telephone]] : [])]] });
  const contact = (email: string, telephone?: string) => ({ objectClassName: 'entity', roles: ['abuse'], ...card(email, telephone) });
  const desk = contact(address);
  const party = (role: string, entities: unknown[] = [desk], handle = 'PARTY-1', email?: string) =>
    ({ objectClassName: 'entity', roles: [role], handle, entities, ...(email ? card(email) : {}) });
  type Answer = { entities: unknown[]; domain?: string; at?: string; limit?: Record<string, unknown> };
  type Hop = { email?: boolean; phone?: boolean; domain?: string | null; at?: string };
  type Published = { registry: Answer; referral?: Answer; whois?: readonly Hop[]; older?: boolean };
  const answer = ({ entities, domain: ldhName = domain, at, limit }: Answer, fallback: string) => ({
    // A server's answer never shares an entity between two places.
    upstreamStatus: 200, fetchedAt: at ?? fallback, parsed: parseRdap('domain', JSON.parse(JSON.stringify({ objectClassName: 'domain', ldhName, entities }))), ...limit,
  });

  const whoisAnswer = ({ email, phone: listed, domain: name = domain, at }: Hop, index: number) => ({
    server: servers[index]![0], queriedAt: at ?? servers[index]![1],
    response: [...(index === 0 ? ['domain: TEST', 'refer: whois.registry.example'] : [...(name ? ['Domain Name: ' + name] : []), 'Registrar: Fixture']),
      ...(email ? ['Registrar Abuse Contact Email: ' + address] : []), ...(listed ? ['Registrar Abuse Contact Phone: ' + phone] : [])].join('\n'),
  });

  /** One Lookup through the response writer, the browser reader and the page's own analysis. */
  async function recipients({ registry, referral, whois, older }: Published, fast: boolean) {
    const rdapRecord = answer(registry, registryAt);
    const collectors = {
      fast,
      featurePolicy: { ...networkFeaturePolicy({}), dns_intelligence: false, website_probe: false, tls_intelligence: false },
      fetchRdapRecord: async () => rdapRecord,
      fetchRegistrarRdapRecord: async () => referral
        ? { status: 'success', endpoint: 'https://registrar.example/domain/' + domain, transportSecurity: 'https', ...answer(referral, referralAt) } : null,
      buildWhoisChain: async () => (whois ?? []).map(whoisAnswer),
      checkDomainAvailability: async () => ({ applicable: true, domain,
        ...(await resolveDomainRegistration(domain, { fast, rdapRecord, whoisChain: null, dnsDelegation: null }, networkFeaturePolicy({}))).registration }),
      collectObservedNetworkContext: async () => null,
    };
    const result = await runUnifiedLookup(query, collectors as unknown as Parameters<typeof runUnifiedLookup>[1]);
    // A response from before the holder and position were recorded differs only in lacking them.
    const wire = JSON.parse(JSON.stringify(createLookupHttpResponse(domain, query, result)),
      (key, value: unknown) => older && ['abuseContactOf', 'abuseContactHops'].includes(key) ? undefined : value);
    const admitted = parseLookupHttpResponse(wire);
    assert.ok(admitted.ok);
    // A contact that offers no action stays readable in the WHOIS record.
    const directory = createLookupViewModel(admitted.value).whoisParsed;
    if (!fast && whois?.some(hop => hop.email && hop.domain !== 'other.test')) assert.equal(directory.abuseEmail, address);
    if (!fast && whois?.some(hop => hop.phone)) assert.equal(directory.abusePhone, phone);
    return buildLookupRouteAnalysis({ now: readAt, result: admitted.value, lookupView: createLookupViewModel(admitted.value),
      profile: null, task: 'general', completedLookupDepth: fast ? 'fast' : 'deep' }).abuseRecipientResolution.recipients;
  }

  const registryCopy = ['registrar_report', 'Registry RDAP abuse entity', registryAt, address] as const;
  const root = ['registry_report', 'Registry RDAP abuse entity', registryAt, address] as const;
  const referred = ['registrar_report', 'Registrar RDAP abuse entity', referralAt, address] as const;
  const rootPhone = ['registry_report', 'Registry RDAP abuse entity', registryAt, phone] as const;
  const copyPhone = ['registrar_report', 'Registry RDAP abuse entity', registryAt, phone] as const;
  const copyOther = ['registrar_report', 'Registry RDAP abuse entity', registryAt, other] as const;
  const directory = (hop: 1 | 2, contact = address) => ['registrar_report', 'WHOIS registrar abuse fields', servers[hop][1], contact] as const;
  type Expected = readonly (readonly [string, string, string, string])[];
  const underRegistrar = { entities: [party('registrar')] }, unresolved = { entities: [party('registrant')] };
  const whois: readonly Hop[] = [{}, { email: true }];
  type Sequence = readonly [string, Published, Expected, Expected];
  const cases: readonly Sequence[] = [
    ['the registrar contact in a registry answer', { registry: underRegistrar }, [registryCopy], [registryCopy]],
    ['the registry contact', { registry: { entities: [desk] } }, [root], [root]],
    ['a registrant contact', { registry: { entities: [party('registrant')] } }, [], []],
    ['two registrars', { registry: { entities: [party('registrar'), party('registrar', [], 'PARTY-2')] } }, [], []],
    ...[[desk, party('registrar')], [party('registrar'), desk]].flatMap((entities, index): Sequence[] => [
      [`one address for the registry and its registrar ${index}`, { registry: { entities } }, [], []],
      [`the same beside a separate referral ${index}`, { registry: { entities }, referral: { entities: [contact(other)] } },
        [], [['registrar_report', 'Registrar RDAP abuse entity', referralAt, other]]],
      [`the same beside WHOIS ${index}`, { registry: { entities }, whois: [{}, { email: true, phone: true }] }, [], [directory(1, phone)]],
    ]),
    ['a shared telephone in another form', { registry: { entities: [contact(address, 'tel:+61-2-1234-5678'), party('registrar', [contact(other, phone)])] } },
      [copyOther, root], [copyOther, root]],
    ['a shared email and the registry\'s own telephone', { registry: { entities: [party('registrar'), contact(address, phone)] } }, [rootPhone], [rootPhone]],
    ['a shared email and the registrar\'s own telephone', { registry: { entities: [desk, party('registrar', [contact(address, phone)])] } }, [copyPhone], [copyPhone]],
    ['a record without a holder', { registry: underRegistrar, older: true }, [], []],
    ['a record without a holder or position', { registry: underRegistrar, whois, older: true }, [], []],
    ['a registrant contact beside WHOIS', { registry: unresolved, whois }, [], [directory(1)]],
    ['a referral that repeats the address', { registry: underRegistrar, referral: { entities: [desk] }, whois }, [registryCopy], [referred]],
    ['a registry contact that the registrar also uses', { registry: { entities: [desk] }, referral: { entities: [desk] } }, [root], []],
    ['the same address in other letter case', { registry: { entities: [desk] }, referral: { entities: [contact(address.toUpperCase())] } }, [root], []],
    ['a registry contact that WHOIS gives for the registrar', { registry: { entities: [desk] }, whois: [{}, { email: true, phone: true }] }, [root], [directory(1, phone)]],
    ['a shared address and the registrar\'s own', { registry: { entities: [desk] }, referral: { entities: [desk, party('registrar', [], 'PARTY-1', other)] } },
      [root], [['registrar_report', 'Registrar RDAP registrar entity', referralAt, other]]],
    ...[{ complete: false }, { truncated: true }, { status: 'partial' }].flatMap((limit): Sequence[] => [
      [`a registry answer with ${JSON.stringify(limit)}`, { registry: { ...underRegistrar, limit }, whois }, [], [directory(1)]],
      [`a referral with ${JSON.stringify(limit)}`, { registry: { entities: [desk] }, referral: { entities: [desk], limit } }, [root], [root]],
    ]),
    ['a registry answer without a time', { registry: { ...underRegistrar, limit: { fetchedAt: null } } }, [], []],
    ['a registry answer with a rejected time', { registry: { ...underRegistrar, at: lateAt }, referral: { entities: [desk] } }, [], [referred]],
    ['a referral about another domain', { registry: underRegistrar, referral: { entities: [desk], domain: 'other.test' } }, [registryCopy], [registryCopy]],
    ['a referral with a rejected time', { registry: underRegistrar, referral: { entities: [desk], at: lateAt } }, [registryCopy], [registryCopy]],
    ['a registry answer about another domain', { registry: { ...underRegistrar, domain: 'other.test' }, whois }, [], [directory(1)]],
    ['WHOIS about another domain', { registry: unresolved, whois: [{}, { email: true, domain: 'other.test' }] }, [], []],
    ['only the IANA answer', { registry: unresolved, whois: [{ email: true, phone: true }, {}, {}] }, [], []],
    ['only the registrar answer', { registry: unresolved, whois: [{}, {}, { email: true, phone: true }] }, [], [directory(2), directory(2, phone)]],
    ['an email and a telephone in different answers', { registry: unresolved, whois: [{}, { phone: true }, { email: true }] }, [], [directory(2), directory(1, phone)]],
    ['the IANA answer and the registry', { registry: unresolved, whois: [{ email: true, phone: true }, { email: true }, {}] }, [], [directory(1)]],
    ['a registrar answer that names no domain', { registry: unresolved, whois: [{}, {}, { email: true, phone: true, domain: null }] }, [], []],
    ['a registrar answer for another domain', { registry: unresolved, whois: [{}, { phone: true }, { email: true, domain: 'other.test' }] }, [], [directory(1, phone)]],
    ['a registrar answer with a rejected time', { registry: unresolved, whois: [{}, { phone: true }, { email: true, at: lateAt }] }, [], [directory(1, phone)]],
    ['a registry copy beside an IANA contact', { registry: underRegistrar, whois: [{ email: true }, {}, {}] }, [registryCopy], [registryCopy]],
  ];

  const state = localStore(t, []);
  for (const [label, published, fastRoutes, fullRoutes] of cases) for (const fast of [true, false]) {
    const name = `${label}, ${fast ? 'fast' : 'full'}`, expected = fast ? fastRoutes : fullRoutes;
    const routes = await recipients(published, fast);
    assert.deepEqual(routes.map(route => [route.actionType, route.source, route.observedAt, route.contact]), expected, name);

    // Record each route beside an action that an earlier release saved, then read the stored Case back.
    state.documents.set('cases', []);
    const opened = (await openCase({ domain })).record;
    const earlier = (await editCase(opened.id, { action: { type: 'registry_report', recipient: address,
      contactSource: 'Registry RDAP abuse entity', routeObservedAt: '2026-08-01T00:00:00.000Z', state: 'sent' } })).record.actions;
    assert.equal(earlier.length, 1, name);
    const controller = new LookupCaseController();
    for (const route of routes) {
      const current = (state.documents.get('cases') as CaseRecord[])[0]!;
      const saved = await controller.recordRecipient(current, route);
      assert.equal(saved.mutationOutcome, route.kind === 'registry' && route.contact === address ? 'rejected' : 'committed', name);
    }
    const stored = normalizeCaseStore(JSON.parse(serializeCaseStore(state.documents.get('cases') as CaseRecord[]))).cases[0]!;
    assert.deepEqual(stored.actions.find(action => action.id === earlier[0]!.id), earlier[0], name);
    // Actions saved at one instant have no set order.
    const added = stored.actions.filter(action => action.id !== earlier[0]!.id)
      .map(action => [action.type, action.contactSource, action.routeObservedAt, action.recipient].join(' | '));
    assert.deepEqual(added.sort(), expected.filter(route => route !== root).map(route => route.join(' | ')).sort(), name);
  }
});

test('a Case saved elsewhere after the read is reviewed before a new observation joins it', async t => {
  const domain = 'example.test', peer = createCase({ domain, title: 'Saved in another tab' }, NOW);
  const evidence = { capturedAt: NOW, availability: 'registered' };
  const state = localStore(t, [['cases', []]]);
  for (const timing of ['before the save', 'during the save']) {
    for (const source of ['lookup', 'replay']) {
      const label = `${source} ${timing}`;
      state.documents.set('cases', []);
      state.writes = 0;
      const { controller, workspace, actions } = lookupCases(domain, '/lookup');
      const save = () => source === 'lookup' ? actions.open() : workspace.open(selection => controller.openReplay(domain, evidence, selection));
      await workspace.refresh();
      if (timing === 'before the save') state.documents.set('cases', [peer]); else state.retry.set('cases', [peer]);
      await save();
      assert.equal(state.writes, 0, label);
      assert.deepEqual(state.documents.get('cases'), [peer], label);
      assert.deepEqual([workspace.state.record, workspace.state.candidates.map(record => record.id), workspace.state.sourceState], [null, [peer.id], 'ready'], label);
      assert.match(workspace.state.selectionNotice, /saved after this view was read/u, label);
      await save();
      assert.equal(state.writes, 0, `${label}: repeating it is not a review`);
      workspace.select(peer.id);
      await save();
      assert.deepEqual((state.documents.get('cases') as CaseRecord[]).map(record => [record.id, record.evidenceHistory.length]), [[peer.id, 1]], label);
    }
  }
  // Nothing is saved before the read has finished, or after it has failed.
  const { controller, workspace } = lookupCases(domain, '/lookup');
  state.documents.set('cases', [peer]);
  state.writes = 0;
  const reading = workspace.refresh();
  assert.equal(await workspace.open(selection => controller.openReplay(domain, evidence, selection)), 'rejected');
  await reading;
  const read = t.mock.method(BrowserLocalDataProvider.prototype, 'read', async () => { throw new Error('Fixture read failure'); });
  await workspace.refresh();
  assert.equal(workspace.state.sourceState, 'unavailable');
  assert.equal(await workspace.open(selection => controller.openReplay(domain, evidence, selection)), 'rejected');
  read.mock.restore();
  assert.equal(state.writes, 0);
  assert.deepEqual(state.documents.get('cases'), [peer]);
});

test('saving Incident context keeps an exact URL only when it was chosen for that URL', async t => {
  const domain = 'example.test', host = 'https://portal.example.test';
  const state = localStore(t, [['cases', []]]);
  const page = lookupCases(domain, '/lookup');
  const saved = () => {
    const [record] = JSON.parse(JSON.stringify(state.documents.get('cases'))) as CaseRecord[];
    const { objective, incidentUrl, urlRetention } = record!.workflowMetadata!.investigationContext!;
    return { objective, incidentUrl, urlRetention };
  };
  async function look(incidentUrl: string) {
    page.workspace.reset();
    page.session.state.observation.incidentUrl = incidentUrl;
    await page.read();
  }
  /** The form as the panel first shows it after a Lookup. */
  async function form(incidentUrl: string) {
    await look(incidentUrl);
    return caseForm.lookupCaseContextDefaults(caseInvestigationContext(page.workspace.state.record), incidentUrl);
  }
  await look(`${host}/one?part=sample`);
  await page.actions.open();
  assert.equal(await page.actions.recordInvestigationContext('Original objective', true), 'committed');
  const first = { objective: 'Original objective', incidentUrl: `${host}/one?part=sample`, urlRetention: 'exact' };
  assert.deepEqual(saved(), first);

  // Without an Incident URL, only the objective changes, even if the saved URL changed after it was shown.
  await look('');
  assert.equal(await page.actions.recordInvestigationContext('Later objective', false), 'committed');
  assert.deepEqual(saved(), { ...first, objective: 'Later objective' });
  assert.match(page.workspace.state.status, /saved Incident URL was not changed/u);
  const [current] = state.documents.get('cases') as CaseRecord[];
  state.retry.set('cases', recordContextModel([current!], current!.id, { objective: 'Later objective', incidentUrl: host, retainExactUrl: false }).cases);
  await page.actions.recordInvestigationContext('Final objective', false);
  assert.deepEqual(saved(), { objective: 'Final objective', incidentUrl: host, urlRetention: 'origin_only' });

  // Another URL on the same host needs its own choice.
  await look(first.incidentUrl);
  await page.actions.recordInvestigationContext('Final objective', true);
  assert.deepEqual(await form(first.incidentUrl), { contextObjective: 'Final objective', retainExactIncidentUrl: true });
  for (const other of [`${host}/two?part=sample`, `${host}/one?part=other`, `${host}/one#part`, `${host}/`]) {
    const { contextObjective, retainExactIncidentUrl } = await form(other);
    assert.equal(retainExactIncidentUrl, false, other);
    await page.actions.recordInvestigationContext(contextObjective, retainExactIncidentUrl);
    assert.deepEqual(saved(), { objective: 'Final objective', incidentUrl: host, urlRetention: 'origin_only' }, other);
  }
  await look(`${host}/two?part=sample`);
  await page.actions.recordInvestigationContext('Final objective', true);
  assert.equal(saved().incidentUrl, `${host}/two?part=sample`);
  // A Case without a saved URL has nothing to keep.
  state.documents.set('cases', [createCase({ domain }, NOW)]);
  state.writes = 0;
  await look('');
  assert.equal(await page.actions.recordInvestigationContext('No URL', false), 'rejected');
  assert.equal(state.writes, 0);
});

test('individual removals and clears recheck the reviewed snapshot on every attempt', async t => {
  const state = localStore(t, []);
  const watch = (domain: string) => normalizeWatchlistEntry({ results: [{ domain }], updatedAt: NOW });
  const history = (domain: string) => recordCtHistorySearch(emptyCtHistoryStore(), 'fixture', [domain], { checkedAt: NOW }).store;
  const shortlist = (domain: string) => [normalizeShortlistRecord({ domain, savedAt: NOW })!];
  const lists = { Reviewed: watch('before.example') };
  const replacement = { Reviewed: watch('after.example') };
  const searches = history('before.example');
  const changed = history('after.example');
  const records = shortlist('before.example');
  const cases: [string, unknown, unknown, () => Promise<unknown>][] = [
    ['watchlists', lists, replacement, () => deleteWatchlist('Reviewed', lists.Reviewed)],
    ['watchlists', lists, { ...lists, Added: replacement.Reviewed }, () => clearWatchlists(lists)],
    ['ct_history', searches, changed, () => removeCtHistory(searches.entries[0]!)],
    ['ct_history', searches, changed, () => clearCtHistory(searches)],
    ['shortlist', records, shortlist('after.example'), () => clearShortlist(records)],
  ];
  for (const [id, before, peer, remove] of cases) {
    for (const retry of [false, true]) {
      state.documents.set(id, structuredClone(retry ? before : peer));
      if (retry) state.retry.set(id, peer);
      await assert.rejects(remove(), LocalRecordConflictError);
      assert.equal(state.writes, 0);
      assert.equal(state.retry.size, 0);
      assert.deepEqual(state.documents.get(id), peer);
    }
  }
  state.documents.set('watchlists', { ...lists, Other: replacement.Reviewed });
  assert.deepEqual(Object.keys(await deleteWatchlist('Reviewed', lists.Reviewed)), ['Other']);
  const merged = recordCtHistorySearch(searches, 'second', ['second.example'], { checkedAt: NOW }).store;
  state.documents.set('ct_history', merged);
  assert.deepEqual((await removeCtHistory(searches.entries[0]!)).entries.map(entry => entry.query), ['second']);
  state.documents.set('shortlist', structuredClone(records));
  await clearShortlist(records);
  assert.deepEqual(state.documents.get('shortlist'), []);
});

test('a Bulk disposition applies only to the classification that was on screen', async t => {
  const cases = ['first', 'second', 'third'].map(name => createCase({ domain: `${name}.example` }, NOW));
  const rows = cases.map(({ domain }) => ({ domain }) as ScanResult);
  const state = localStore(t, []);
  const stored = () => state.documents.get('cases') as CaseRecord[];
  const saved = (record: CaseRecord) => stored().find(item => item.id === record.id)!;
  const later = (record: CaseRecord, patch: Parameters<typeof updateCase>[2]) => updateCase([record], record.id, patch, '2026-09-02T00:00:00.000Z').record;
  const classified = [cases[0]!, later(cases[1]!, { disposition: 'confirmed_abuse', reviewReasonCode: 'other_reviewed' }), cases[2]!];
  const noted = [cases[0]!, later(cases[1]!, { note: 'Unrelated note from another tab' }), cases[2]!];
  function open() {
    let view = new Map(cases.map(record => [record.domain, record]));
    const actions = new BulkCaseActions({ context: async () => ({ api: casesApi }), changed: () => {}, confirm: () => true,
      publish: records => { view = new Map(records.map(record => [record.domain, record])); } });
    return { actions, view: () => view, shown: (domain: string) => view.get(domain)?.disposition,
      single: () => actions.setDisposition(rows[1]!, view.get(rows[1]!.domain), 'false_positive'),
      batch: () => actions.setSelectedDisposition(rows, view, 'false_positive') };
  }
  for (const kind of ['single', 'batch'] as const) {
    // The other tab saves before this one starts, or while this one is committing.
    for (const during of [false, true]) {
      const begin = (peer: CaseRecord[]) => {
        state.writes = 0;
        state.documents.set('cases', during ? cases : peer);
        if (during) state.retry.set('cases', peer);
        return open();
      };
      const label = `${kind}, ${during ? 'during' : 'before'} the write`;
      const page = begin(classified);
      await page[kind]();
      assert.equal(state.writes, 0, label);
      assert.deepEqual(stored(), classified, label);
      assert.match(page.actions.state.status, /disposition changed after this edit was started.*current values are now shown/u, label);
      assert.equal(page.shown('second.example'), 'confirmed_abuse', label);
      // Choosing again is a decision about the value that is now on screen.
      await page[kind]();
      assert.equal(state.writes, 1, label);
      assert.deepEqual(cases.map(record => saved(record).disposition), kind === 'batch' ? Array(3).fill('false_positive') : ['unreviewed', 'false_positive', 'unreviewed'], label);

      const unrelated = begin(noted);
      await unrelated[kind]();
      assert.equal(state.writes, 1, label);
      assert.equal(saved(cases[1]!).disposition, 'false_positive', label);
      assert.equal(saved(cases[1]!).notes[0]?.body, 'Unrelated note from another tab', label);
    }
    // Without a fresh read, the old view is refused again rather than applied.
    state.documents.set('cases', classified);
    state.writes = 0;
    const page = open();
    const read = t.mock.method(BrowserLocalDataProvider.prototype, 'read', async () => { throw new Error('Fixture read failure'); });
    for (let attempt = 0; attempt < 2; attempt++) await page[kind]();
    read.mock.restore();
    assert.equal(state.writes, 0);
    assert.deepEqual(stored(), classified);
    assert.match(page.actions.state.status, /could not be read/u);
  }
  // A Case that another tab deleted leaves the rest of the batch unchanged.
  state.documents.set('cases', cases.slice(0, 2));
  await open().batch();
  assert.equal(state.writes, 0);
  assert.deepEqual(stored(), cases.slice(0, 2));
});

test('Bulk creates a Case only where none was on screen and never adds to one it had not shown', async t => {
  const state = localStore(t, []);
  const stored = () => state.documents.get('cases') as CaseRecord[];
  const row = (domain: string) => ({ domain, sourceCoverage: [], risk: null, opportunity: null, registrar: 'Example registrar',
    saved: { domain, scanDepth: 'fast', observedAt: NOW, availability: 'registered', riskFactors: [], mutationTypes: [],
      profileContext: { sourceState: 'ready', limitation: '' } } }) as unknown as ScanResult;
  const domain = 'incident.example', rows = ['first.example', domain, 'third.example'].map(row);
  const peer = createCase({ domain, title: 'Saved in another tab', evidence: { capturedAt: '2026-08-31T00:00:00.000Z', availability: 'registered', registrar: 'Other registrar' } }, '2026-08-31T01:00:00.000Z');
  const second = createCase({ domain, title: 'Second incident' }, NOW);
  const observations = (record: CaseRecord) => stored().find(item => item.id === record.id)!.evidenceHistory.length;
  /** The page as one tab shows it: what was read is what each click carries. */
  function open(read: CaseRecord[], chosen?: CaseRecord, whileOpening?: () => void) {
    let records = read;
    const view = () => new Map(records.filter(record => !chosen || record.domain !== domain || record.id === chosen.id).map(record => [record.domain, record]));
    const actions = new BulkCaseActions({ context: async () => { whileOpening?.(); return { api: casesApi }; }, changed: () => {}, confirm: () => true,
      publish: next => { records = next; } });
    return { actions, view, refresh: (next: CaseRecord[]) => { records = next; },
      single: () => actions.open(rows[1]!, view().get(domain)), batch: () => actions.createSelected(rows, view()) };
  }
  const begin = (saved: CaseRecord[], retry?: CaseRecord[]) => {
    state.documents.set('cases', saved); state.retry.clear(); state.writes = 0;
    if (retry) state.retry.set('cases', retry);
  };
  for (const kind of ['single', 'batch'] as const) {
    const others = kind === 'batch' ? 2 : 0;
    // The other tab saves before the click, while the click is being handled, or during the write.
    for (const when of ['before', 'handling', 'during'] as const) {
      const label = `${kind}, ${when}`;
      begin(when === 'before' ? [peer] : [], when === 'during' && kind === 'single' ? [peer] : undefined);
      const page: ReturnType<typeof open> = open([], undefined, when === 'handling' ? () => { state.documents.set('cases', [peer]); page.refresh([peer]); } : undefined);
      if (when === 'during' && kind === 'batch') {
        // The first row commits, then the other tab saves while the second is being written.
        const first = createCase({ domain: 'first.example' }, NOW);
        begin([first], [first, peer]);
        page.refresh([first]);
      }
      await page[kind]();
      assert.deepEqual(stored().filter(record => record.domain === domain), [peer], label);
      assert.match(page.actions.state.status, kind === 'single' ? /saved after this view was read.*No data was changed.*now shown/u : /1 rejected \(1 because the saved Cases changed/u, label);
      if (kind === 'single') assert.equal(state.writes, 0, label);
      else assert.equal(stored().length, others + 1, label);
      assert.equal(page.view().get(domain)?.id, peer.id, label);
      // The Case is now listed, so choosing the action again is a decision about that Case.
      await page.single();
      assert.equal(stored().filter(record => record.domain === domain).length, 1, label);
      assert.equal(observations(peer), 2, label);
    }

    // Controls: a new target gets one Case, and an incident chosen among several receives the observation.
    begin([]);
    await open([])[kind]();
    assert.equal(stored().length, others + 1);
    assert.ok(stored().every(record => record.evidenceHistory.length === 1));
    begin([peer, second]);
    await open([peer, second], second)[kind]();
    assert.deepEqual([observations(peer), observations(second), stored().length], [1, 1, others + 2]);

    // The Case on screen was deleted elsewhere: it is not replaced until that is shown.
    begin([]);
    const gone = open([peer]);
    await gone[kind]();
    assert.equal(stored().some(record => record.domain === domain), false);
    await gone.single();
    assert.equal(stored().filter(record => record.domain === domain).length, 1);
  }
});

test('a website review lead never joins a Case that was saved after the relationship was shown', async t => {
  const state = localStore(t, []), domain = 'incident.example';
  const { snapshots } = normalizeWebsiteSnapshotStore([domain, 'related.example'].map((name, index) => ({
    id: `profile-${index}`, domain: name, observedAt: NOW, savedAt: NOW, complete: true, truncated: false,
    technologies: [{ id: 'commerce', name: 'Example platform', category: 'commerce', confidence: 'high', roles: ['application_platform'] }],
  })));
  const cluster = buildWebsiteProfileClusters(snapshots).clusters[0]!;
  assert.deepEqual(cluster.domains, [domain, 'related.example']);
  const peer = createCase({ domain, title: 'Saved in another tab' }, NOW), second = createCase({ domain, title: 'Second incident' }, NOW);
  const stored = () => state.documents.get('cases') as CaseRecord[];
  const leads = () => stored().map(record => [record.title, record.assertions.length]);
  /** Monitor as one tab shows it: the Case it lists for the domain is the one that each click carries. */
  function open(shown: CaseRecord[], chosen = shown[0]) {
    const view = { cases: shown, reads: 0 };
    return { view, record: () => recordWebsiteClusterLead({ api: casesApi, publish: cases => { view.cases = cases; },
      reread: async () => { view.reads++; view.cases = await casesApi.loadCases(); chosen = view.cases[0]; } }, cluster, domain, chosen?.id) };
  }
  // The other tab saves its Case before the click, or while this one is being written.
  for (const when of ['before', 'during'] as const) {
    state.documents.set('cases', when === 'before' ? [peer] : []);
    if (when === 'during') state.retry.set('cases', [peer]);
    state.writes = 0;
    const page = open([]);
    await assert.rejects(page.record(), /saved after this view was read.*No data was changed/u, when);
    assert.deepEqual([stored(), state.writes, page.view.reads, page.view.cases], [[peer], 0, 1, [peer]], when);
    // The Case is now listed, so choosing the action again is a decision about that Case.
    const { record } = await page.record();
    assert.deepEqual([record.id, leads()], [peer.id, [[peer.title, 1]]], when);
    await assert.rejects(page.record(), /already open/u, when);
    assert.deepEqual(leads(), [[peer.title, 1]], when);
  }

  // Controls: a domain without a Case gets one, and an incident chosen among several receives the lead.
  state.documents.set('cases', []);
  const created = await open([]).record();
  assert.deepEqual([stored().map(record => record.id), created.record.assertions.length], [[created.record.id], 1]);
  state.documents.set('cases', [peer, second]);
  await open([peer, second], second).record();
  assert.deepEqual(leads().sort(), [[peer.title, 0], [second.title, 1]]);

  // The Case that was shown is gone: nothing replaces it until that is shown.
  state.documents.set('cases', []);
  const gone = open([peer]);
  await assert.rejects(gone.record());
  assert.deepEqual([stored(), gone.view.reads], [[], 1]);
  await assert.rejects(recordWebsiteClusterLead({ api: casesApi, reread: async () => { throw new Error('Unavailable.'); }, publish: () => {} }, cluster, domain, peer.id),
    /no longer available.*could not be read; reload/u);
  // Only the first of the two writes succeeded: the Case is shown and the lead is not reported as recorded.
  let published = 0;
  await assert.rejects(recordWebsiteClusterLead({ api: { ...casesApi, editCase: async () => { throw new Error('Storage is full.'); } },
    reread: async () => assert.fail('The saved Case is already known.'), publish: cases => { published = cases.length; } }, cluster, domain),
  /was saved, but its website-profile review lead was not recorded/u);
  assert.deepEqual([leads().map(([, count]) => count), published], [[0], 1]);
});

test('Case tag batches capture the reviewed targets before one provider transaction', async t => {
  const cases = ['first', 'second', 'other'].map(domain => createCase({ domain: `${domain}.example` }, NOW));
  const state = localStore(t, [['cases', cases]]);
  const reviewed = prepareCaseTagBatch(cases, { ids: cases.slice(0, 2).map(row => row.id), operation: 'add', tags: ['reviewed'] });
  const pending = editCaseTagBatch(reviewed);
  (reviewed.intent.ids as string[])[0] = cases[2]!.id; (reviewed.intent.tags as string[])[0] = 'later draft';
  const result = await pending;
  assert.equal(state.writes, 1); assert.equal(result.changed, 2); assert.equal(result.pruned, 0);
  assert.equal(result.cases, state.documents.get('cases'));
  assert.deepEqual(result.cases.map(row => row.tags), [['reviewed'], ['reviewed'], []]);
  assert.deepEqual(cases.map(row => row.tags), [[], [], []]);
});

test('a stale member or failed provider prevents every tag change', async t => {
  const cases = ['first', 'second'].map(domain => createCase({ domain: `${domain}.example` }, NOW));
  const state = localStore(t, [['cases', cases]]);
  const reviewed = prepareCaseTagBatch(cases, { ids: cases.map(row => row.id), operation: 'add', tags: ['reviewed'] });
  const peer = cases.map((row, i) => i ? { ...row, tags: ['peer'] } : row);
  state.documents.set('cases', peer);
  await assert.rejects(editCaseTagBatch(reviewed), /changed or became unavailable/iu);
  assert.equal(state.writes, 0); assert.deepEqual(state.documents.get('cases'), peer);
  state.documents.set('cases', cases); state.failure = new Error('Fixture write failure');
  await assert.rejects(editCaseTagBatch(reviewed), /Fixture write failure/u);
  assert.equal(state.writes, 0); assert.deepEqual(state.documents.get('cases'), cases);
});

test('Case mutations return the admitted record from the same document sent to persistence', async t => {
  const initial = createCase({ domain: 'example.test' }, NOW);
  const state = localStore(t, [['cases', [initial]]]);
  const operations = [
    () => editCase(initial.id, { note: 'Retained analyst note' }),
    () => recordCaseInvestigationContext(initial.id, {
      objective: 'Review the selected page.', incidentUrl: 'https://login.example.test/review', retainExactUrl: false,
    }),
    () => recordCaseRecheckOutcome(initial.id, {
      state: 'changed', observedAt: NOW, completeness: 'complete',
      comparisonSummary: 'The selected observation changed.', source: 'Analyst-reviewed comparison',
    }),
    () => recordCaseConclusion(initial.id, {
      disposition: 'suspicious', reviewReasonCode: 'other_reviewed', summary: 'Review required',
      rationale: 'This observation requires corroboration.',
      evidence: [{ stance: 'supports', pin: { label: 'Supplied observation', value: 'Observed change', source: 'Selected record', observedAt: NOW } }],
    }),
    () => openCase({ domain: 'new.example' }),
    () => createCaseIncident({ domain: 'example.test', title: 'Separate incident' }),
  ];
  for (const operation of operations) {
    const saved = await operation();
    const persisted = state.documents.get('cases') as CaseRecord[];
    assert.equal(saved.cases, persisted);
    assert.equal(saved.record, persisted.find(record => record.id === saved.record.id));
    assert.equal(saved.pruned, 0);
  }
  assert.equal(state.writes, operations.length);
  assert.equal(initial.notes.length, 0, 'The caller snapshot remains unchanged.');
  const before = structuredClone(state.documents.get('cases'));
  await assert.rejects(editCase('missing', { note: 'Not saved' }), /no longer exists/u);
  state.failure = new Error('Fixture write failure');
  await assert.rejects(editCase(initial.id, { note: 'Not saved' }), /Fixture write failure/u);
  assert.deepEqual(state.documents.get('cases'), before);
  assert.equal(state.writes, operations.length);
});

test('an inadmissible changed Case cannot be reported saved or replace the store', async t => {
  // Deliberately violate the provider contract to exercise the result boundary.
  const invalid = { ...createCase({ domain: 'example.test' }, NOW), domain: 'not a domain' };
  const original = [invalid];
  const state = localStore(t, [['cases', original]]);
  await assert.rejects(editCase(invalid.id, { note: 'Must not claim a save' }),
    /changed Case could not be retained\. No data was changed/u);
  assert.equal(state.documents.get('cases'), original);
  assert.equal(state.writes, 0);
  assert.equal(invalid.notes.length, 0);
});

test('selected files preserve exact bytes and independent provenance before one Case mutation', async t => {
  const record = createCase({ domain: 'files.example' }, NOW);
  const state = localStore(t, [['cases', [record]]]);
  const input = new File(['original bytes'], 'original.txt');
  const selected = await prepareCaseAttachmentFiles([input], 'Selected observation', NOW);
  assert.equal(selected.length, 1);
  const first = selected[0]!;
  assert.equal(await first.file.text(), 'original bytes');
  assert.equal(first.attachment.digestSha256, `sha256:${createHash('sha256').update('original bytes').digest('hex')}`);
  assert.equal(first.attachment.source, 'Selected observation');
  assert.equal(first.attachment.observedAt, NOW);
  const second = { ...first, attachment: { ...first.attachment, id: 'independent-reference', source: 'Another observation' } };
  const result = await retainCaseAttachments(record.id, [first, second]);
  assert.equal(state.writes, 1); assert.equal(result.pruned, 0);
  assert.deepEqual(result.record.attachments?.map(item => item.source), ['Selected observation', 'Another observation']);
  assert.equal(state.options.files?.length, 1);
  assert.equal(await state.options.files![0]!.file.text(), 'original bytes');
  state.files.set(first.attachment.digestSha256, first.file);
  assert.equal(await (await readRetainedCaseFile(first.attachment)).text(), 'original bytes');
  assert.equal((await readRetainedCaseFiles(result.record.attachments!)).length, 2);
  await removeRetainedCaseAttachment(record.id, result.record.attachments![0]!);
  assert.deepEqual((state.documents.get('cases') as CaseRecord[])[0]!.attachments?.map(item => item.id), ['independent-reference']);
});

/** A capture manifest with the selected attachments, reviewed as the Case page does. */
async function reviewCapture(manifest: Blob, files: Blob[]): Promise<BrowserCaptureAttachmentReview> {
  const response = await runInvestigationPackageOperation({ kind: 'capture', input: { manifest, files } });
  if (response.kind !== 'capture') assert.fail('Expected a capture review.');
  return response.result;
}

test('retained captures keep one reference for each declared observation, however many equal copies are selected', async t => {
  const record = createCase({ domain: 'capture.example' }, NOW);
  const state = localStore(t, []);
  for (const [captures, copies] of [[1, 1], [2, 1], [1, 2], [2, 2], [12, 12]] as const) {
    const label = `${captures} captures with ${copies} copies`;
    const { manifestBytes, screenshot, times } = repeatedCaptureFixture(captures), manifest = new File([manifestBytes], 'manifest.json');
    const review = await reviewCapture(manifest, Array.from({ length: copies }, () => new Blob([screenshot])));
    // The preview still names every copy that matches.
    assert.deepEqual(review.matches.map(match => match.matchingIds.length), Array.from({ length: captures }, () => copies), label);
    state.documents.set('cases', [record]);
    const selected = await prepareCaptureAttachments(manifest, review.document.source.name, review, 0);
    const saved = await retainCaseAttachments(record.id, selected, { findings: review.document });
    const reopened = normalizeCaseStore(JSON.parse(serializeCaseStore([saved.record]))).cases[0]!;
    const [first, ...attachments] = reopened.attachments!;
    assert.equal(first!.fileName, 'manifest.json', label);
    assert.deepEqual(attachments.map(item => item.observedAt), times, label);
    assert.ok(attachments.every(item => item.fileName === 'screenshot.png' && item.mediaType === 'image/png' && item.source === review.document.source.name
      && item.digestSha256 === attachments[0]!.digestSha256), label);
    const bodies = state.options.files!;
    assert.equal(bodies.length, 2, `${label}: the manifest and one shared body`);
    assert.deepEqual(Buffer.from(await bodies[1]!.file.arrayBuffer()), Buffer.from(screenshot), label);
  }
});

test('captures that do not fit the Case are refused with the real counts before any file is read', async () => {
  const { manifestBytes, screenshot } = repeatedCaptureFixture(2), manifest = new File([manifestBytes], 'manifest.json');
  const review = await reviewCapture(manifest, [new Blob([screenshot]), new Blob([screenshot])]);
  const prepare = (file: Blob, retained: number) => prepareCaptureAttachments(file, review.document.source.name, review, retained);
  assert.equal((await prepare(manifest, MAX_SELECTED_FILES - 3)).length, 3);
  const unread = new File([manifestBytes], 'manifest.json');
  Object.defineProperty(unread, 'arrayBuffer', { value: () => assert.fail('The capacity is checked first.') });
  await assert.rejects(prepare(unread, MAX_SELECTED_FILES - 2), (cause: Error) => [3, MAX_SELECTED_FILES - 2, MAX_SELECTED_FILES].every(count => cause.message.includes(String(count))));
  // Without a reviewed attachment, only the manifest is retained.
  assert.equal((await prepareCaptureAttachments(manifest, 'Synthetic capture', null, MAX_SELECTED_FILES - 1)).length, 1);
  await assert.rejects(prepareCaptureAttachments(manifest, 'Synthetic capture', { ...review, contents: new Map() }, 0), /no longer available/u);
});

test('attachment validation rejects invalid selections before reading or writing', async t => {
  const state = localStore(t, [['cases', []]]);
  const file = new File(['x'], 'original.txt');
  const slice = t.mock.method(file, 'slice', () => assert.fail('Invalid provenance must fail before body selection.'));
  await assert.rejects(prepareCaseAttachmentFiles([file], null, 'not-a-date'));
  assert.equal(slice.mock.callCount(), 0);
  for (const files of [[], Array.from({ length: MAX_SELECTED_FILES + 1 }, () => file), [new File([], 'empty.txt')]]) {
    await assert.rejects(prepareCaseAttachmentFiles(files, null, null));
  }
  const oversized = new File(['x'], 'large.txt');
  Object.defineProperty(oversized, 'size', { value: MAX_SELECTED_FILE_TOTAL_BYTES + 1 });
  t.mock.method(oversized, 'slice', () => assert.fail('Oversized files must not be read.'));
  await assert.rejects(prepareCaseAttachmentFiles([oversized], null, null), /64-MiB/u);
  await assert.rejects(retainCaseAttachments('missing', []));
  await assert.rejects(readRetainedCaseFiles([]));
  assert.equal(state.writes, 0);
});

test('local report retention binds the actual file without creating a provider sighting or event time', async t => {
  const record = createCase({ domain: 'files.example' }, NOW);
  const state = localStore(t, [['cases', [record]]]);
  const selected = await prepareCaseAttachmentFiles([new File(['{"review":"selected"}'], 'review.json')], 'Selected local review', null);
  const reviewSummary: LocalCaseReviewSummary = { title: 'Selected local review', summary: 'Two supplied observations were compared.', reviewedAt: NOW,
    reportDigestSha256: selected[0]!.attachment.digestSha256, completeness: 'inconclusive', limitations: ['The source times are not supplied.'] };
  const saved = await retainCaseAttachments(record.id, selected, { reviewSummary });
  assert.equal(state.writes, 1); assert.equal(saved.record.evidencePins.length, 1);
  assert.deepEqual(saved.record.sightings, []);
  assert.equal(saved.record.evidencePins[0]!.observedAt, null);
  assert.equal(saved.record.evidencePins[0]!.source, 'Selected local review');
  assert.equal(saved.record.evidencePins[0]!.label, 'Local review summary');
  assert.match(saved.record.evidencePins[0]!.value, new RegExp(selected[0]!.attachment.digestSha256));
  assert.match(saved.record.evidencePins[0]!.limitations[0]!, /not a source event time or a provider report/u);
  const repeat = await retainCaseAttachments(record.id, selected.map(item => ({ ...item, attachment: { ...item.attachment, id: 'second-review-reference' } })), { reviewSummary });
  assert.equal(repeat.record.evidencePins.length, 1);
  const before = structuredClone(state.documents.get('cases'));
  await assert.rejects(retainCaseAttachments(record.id, selected, { reviewSummary: { ...reviewSummary, reportDigestSha256: `sha256:${'a'.repeat(64)}` } }), /retained in this operation/u);
  for (const patch of [{ reviewedAt: '2026-09-01' }, { completeness: 'complete' }, { title: 'a'.repeat(1000) }, { summary: '\u001b[31m' }]) assert.throws(() => localCaseReviewPin({ ...reviewSummary, ...patch } as LocalCaseReviewSummary));
  state.failure = new Error('Fixture write failure');
  await assert.rejects(retainCaseAttachments(record.id, selected, { reviewSummary: { ...reviewSummary, summary: 'A changed review.' } }), /Fixture write failure/u);
  assert.deepEqual(state.documents.get('cases'), before);
});

test('missing originals, changed references and failed persistence stay explicit', async t => {
  const record = createCase({ domain: 'files.example' }, NOW);
  const state = localStore(t, [['cases', [record]]]);
  const [selected] = await prepareCaseAttachmentFiles([new File(['x'], 'original.txt')], null, null);
  assert.ok(selected);
  await assert.rejects(retainCaseAttachments('missing', [selected]), /no longer available/u);
  await assert.rejects(retainCaseAttachments(record.id, [selected, { ...selected, attachment: { ...selected.attachment, id: 'conflict', digestSha256: `sha256:${'a'.repeat(64)}` } }]), /conflicting content/u);
  assert.equal(state.writes, 0);
  const saved = await retainCaseAttachments(record.id, [selected]);
  await assert.rejects(readRetainedCaseFile(selected.attachment), /original bytes are missing/u);
  await assert.rejects(removeRetainedCaseAttachment(record.id, { ...saved.record.attachments![0]!, source: 'Changed elsewhere' }), /another tab/u);
  await assert.rejects(removeRetainedCaseAttachment('missing', selected.attachment), /no longer available/u);
  const before = structuredClone(state.documents.get('cases'));
  state.failure = new Error('Fixture write failure');
  await assert.rejects(removeRetainedCaseAttachment(record.id, saved.record.attachments![0]!), /Fixture write failure/u);
  assert.deepEqual(state.documents.get('cases'), before); assert.equal(state.writes, 1);
  const large = { ...selected.attachment, byteLength: MAX_SELECTED_FILE_TOTAL_BYTES };
  await assert.rejects(readRetainedCaseFiles([large, { ...large, id: 'second-large' }]), /combined 64-MiB/u);
});

test('restoring an original requires a missing body and the same reference in the selected Case', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(NOW) });
  const record = createCase({ domain: 'files.example' }, NOW);
  const state = localStore(t, [['cases', [record]]]);
  const selected = await prepareCaseAttachmentFiles([new File(['known'], 'original.txt')], 'Selected observation', NOW);
  const saved = (await retainCaseAttachments(record.id, selected)).record;
  const reference = saved.attachments![0]!, signal = new AbortController().signal;
  const sameBytes = new File(['known'], 'a-separate-copy.txt');
  for (const input of [new Blob(['shorter or longer']), new Blob(['wrong'])]) {
    await assert.rejects(restoreRetainedCaseFile(record.id, reference, input, signal), /does not match/u);
  }
  for (const recordInStorage of [record, { ...saved, attachments: [{ ...reference, source: 'Changed source' }] }]) {
    state.documents.set('cases', [recordInStorage]);
    await assert.rejects(restoreRetainedCaseFile(record.id, reference, sameBytes, signal), /changed or was removed/u);
  }
  state.documents.set('cases', [saved]);
  const corrupt = t.mock.method(BrowserLocalDataProvider.prototype, 'readFiles', async () => {
    throw new BrowserLocalDataError('LOCAL_DATA_BINARY_INTEGRITY', 'Stored bytes cannot be verified.');
  });
  await assert.rejects(restoreRetainedCaseFile(record.id, reference, sameBytes, signal), { code: 'LOCAL_DATA_BINARY_INTEGRITY' });
  corrupt.mock.restore();
  state.files.set(reference.digestSha256, sameBytes);
  await assert.rejects(restoreRetainedCaseFile(record.id, reference, sameBytes, signal), /already available/u);
  assert.equal(state.writes, 1);
  state.files.clear();
  const restored = await restoreRetainedCaseFile(record.id, reference, sameBytes, signal);
  assert.deepEqual(restored.record, saved);
  assert.deepEqual(state.documents.get('cases'), [saved]);
  assert.equal(state.writes, 2);
  assert.equal(state.options.files?.length, 1);
  assert.equal(await state.options.files![0]!.file.text(), 'known');
});

test('saved Case views detach submitted filters and retain identity through deliberate edits', async t => {
  const state = localStore(t, [['case_views', emptyCaseViewsStore()]]);
  const input = { name: 'Review next', filters: { ...FILTERS, search: 'selected evidence' } };
  const pending = saveCaseView(input);
  input.name = 'Mutated caller'; input.filters.search = 'changed';
  const first = await pending;
  assert.equal(first.view.name, 'Review next'); assert.equal(first.view.filters.search, 'selected evidence');
  assert.deepEqual(await loadCaseViews(), first.store);
  const edited = await saveCaseView({ name: 'Follow up', filters: FILTERS }, first.view);
  assert.equal(edited.view.id, first.view.id); assert.equal(edited.view.createdAt, first.view.createdAt);
  assert.equal(edited.store.views.length, 1);
  assert.deepEqual((await deleteCaseView(edited.view)).views, []);
  assert.equal(state.writes, 3);
});

test('stale and failed saved-view writes cannot silently overwrite another tab', async t => {
  const state = localStore(t, [['case_views', emptyCaseViewsStore()]]);
  const first = await saveCaseView({ name: 'First', filters: FILTERS });
  const changed = await saveCaseView({ name: 'Other tab', filters: FILTERS }, first.view);
  await assert.rejects(saveCaseView({ name: 'Stale edit', filters: FILTERS }, first.view), { name: 'LocalRecordConflictError' });
  await assert.rejects(deleteCaseView(first.view), { name: 'LocalRecordConflictError' });
  const writes = state.writes;
  await assert.rejects(saveCaseView({ name: '', filters: FILTERS }));
  state.failure = new Error('Fixture write failure');
  await assert.rejects(deleteCaseView(changed.view), /Fixture write failure/u);
  assert.deepEqual(state.documents.get('case_views'), changed.store); assert.equal(state.writes, writes);
});

test('saving a website snapshot cannot evict another at the domain or workspace limit', async t => {
  const { retainWebsiteSnapshot } = await import('../frontend/src/lib/website-snapshots.ts');
  const { MAX_WEBSITE_SNAPSHOTS, MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN, normalizeWebsiteSnapshotStore } =
    await import('../packages/workspace/website-snapshot-model.mts');
  const state = localStore(t, []);
  for (const perDomain of [true, false]) {
    const length = perDomain ? MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN : MAX_WEBSITE_SNAPSHOTS;
    const local = normalizeWebsiteSnapshotStore(Array.from({ length }, (_, index) => ({
      id: `test-${index}`, domain: perDomain ? 'same.example' : `name-${index}.example`, observedAt: NOW, savedAt: NOW,
    }))).snapshots;
    assert.equal(local.length, length);
    state.documents.set('website_snapshots', local);
    const writes = state.writes;
    const next = { ...local[0]!, observedAt: '2026-09-02T00:00:00.000Z', savedAt: '2026-09-02T00:00:00.000Z' };
    await assert.rejects(retainWebsiteSnapshot({ ...next, id: 'additional' }), /snapshot storage is full/u);
    assert.equal(state.writes, writes);
    assert.deepEqual(state.documents.get('website_snapshots'), local);
    const updated = await retainWebsiteSnapshot(next);
    assert.equal(updated.length, length);
    assert.equal(updated.find(item => item.id === next.id)?.observedAt, next.observedAt);
  }
});

test('deleting a retained observation or snapshot removes only the record that was shown', async t => {
  const relationships = await import('../frontend/src/lib/relationship-observations.ts');
  const snapshots = await import('../frontend/src/lib/website-snapshots.ts');
  const at = (hour: number) => `2026-09-02T0${hour}:00:00.000Z`, domains = ['first.example', 'second.example'];
  const state = localStore(t, [['relationship_observations', []], ['website_snapshots', []]]);
  const retain = async (hour: number) => (await relationships.retainRelationshipObservation({ type: 'nameserver_set', normalizedValue: 'ns1.shared.invalid · ns2.shared.invalid', domains,
    sourceEvidence: domains.map(domain => ({ domain, source: 'dns', status: 'success', observedAt: at(hour), complete: true, truncated: false })),
  } as Parameters<typeof relationships.retainRelationshipObservation>[0], { retainedAt: at(hour) })).record;
  const save = async (hour: number) => (await snapshots.retainWebsiteSnapshot({ id: 'saved-profile', domain: domains[0], observedAt: at(hour), savedAt: at(hour) }))[0]!;
  async function check<Shown extends { id: string }>(collection: string, refresh: (hour: number) => Promise<Shown>, load: () => Promise<Shown[]>, remove: (shown: Shown) => Promise<Shown[]>) {
    const stored = () => JSON.stringify(state.documents.get(collection));
    await refresh(1);
    const [shown] = await load(), unchanged = stored();
    const fresh = await refresh(2);
    assert.equal(fresh.id, shown!.id);
    const refreshed = stored(), writes = state.writes;
    // Another tab refreshed the record before the deletion, or while it was being written.
    await assert.rejects(remove(shown!), { name: 'LocalRecordConflictError' }, collection);
    assert.equal(stored(), refreshed);
    state.documents.set(collection, JSON.parse(unchanged));
    state.retry.set(collection, JSON.parse(refreshed));
    await assert.rejects(remove(shown!), { name: 'LocalRecordConflictError' }, collection);
    // An older save that arrives late does not replace it either.
    await assert.rejects(refresh(1), /newer|older/u, collection);
    assert.deepEqual([stored(), state.writes], [refreshed, writes], collection);
    // Confirming the record that is saved now deletes it once.
    const [current] = await load();
    assert.deepEqual(await remove(current!), []);
    await assert.rejects(remove(current!), { name: 'LocalRecordConflictError' }, collection);
    assert.deepEqual([stored(), state.writes], ['[]', writes + 1], collection);
  }
  await check('relationship_observations', retain, relationships.loadRelationshipObservations, relationships.deleteRelationshipObservation);
  await check('website_snapshots', save, snapshots.loadWebsiteSnapshots, snapshots.deleteWebsiteSnapshot);
});

test('a full certificate search history preserves all queries while accepting repeat searches', async t => {
  const { saveCtHistorySearch } = await import('../frontend/src/lib/ct-history.ts');
  const history = await import('../packages/workspace/ct-history.mts');
  let local = history.emptyCtHistoryStore();
  for (let i = 0; i < history.MAX_CT_HISTORY_SEARCHES; i++) {
    local = history.recordCtHistorySearch(local, `query ${i}`, [`d${i}.example`], { checkedAt: NOW }).store;
  }
  assert.equal(local.entries.length, history.MAX_CT_HISTORY_SEARCHES);
  const state = localStore(t, [['ct_history', local]]);
  const options = { certificateCount: 1, truncated: false, checkedAt: '2026-09-02T00:00:00.000Z' };
  await assert.rejects(saveCtHistorySearch('additional', ['new.example'], options), /history is full/u);
  assert.equal(state.writes, 0);
  assert.deepEqual(state.documents.get('ct_history'), local);
  const updated = await saveCtHistorySearch('query 0', ['new.example'], options);
  assert.equal(updated.store.entries.length, local.entries.length);
  assert.deepEqual(updated.store.entries[0]?.domains, ['new.example']);
});
