import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  LookupCaseController,
  type LookupCaseApi,
} from '../frontend/src/lib/controllers/lookup-case-controller.ts';
import { createCase, openOrCreateCase, updateCase } from '../frontend/src/lib/analysis/case-model.ts';
import { LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../frontend/src/lib/analysis/evidence-export.ts';
import type { ResolvedAbuseRecipient } from '../frontend/src/lib/analysis/abuse-recipient-resolver.ts';
import { buildLookupCheckpointFacts, type CheckpointFact } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { MAX_CASE_CHECKPOINT_FACTS } from '../packages/contracts/case-portability.mts';
import { readFileSync } from 'node:fs';
import { parseLookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';

function unused(): Promise<never> {
  throw new Error('Unused test dependency');
}

function fixtureFact(field = 'dns.mx'): CheckpointFact {
  return {
    version: 1 as const,
    field,
    category: 'dns',
    label: 'MX hosts',
    value: 'mx.case-context.example',
    source: 'DNS',
    sourceState: 'success' as const,
    observedAt: '2026-07-29T01:00:00.000Z',
    collectionDepth: 'deep' as const,
    completeness: 'complete' as const,
    truncated: false,
    limitations: [],
    sourceSchema: {
      collection: 'lookup_result' as const,
      schema: 'whoisleuth.lookup-evidence',
      version: LOOKUP_EVIDENCE_SCHEMA_VERSION,
    },
  };
}

function fixtureApi(overrides: Partial<LookupCaseApi> = {}): LookupCaseApi {
  return {
    getForDomain: unused,
    open: unused,
    addNote: unused,
    edit: unused,
    ...overrides,
  };
}

describe('Lookup case controller', () => {
  test('oversized checkpoint and conclusion selections report failure without writing or rejecting their handler', async () => {
    let writes = 0;
    const failIfWritten = async () => { writes += 1; throw new Error('Must not write an oversized selection.'); };
    const controller = new LookupCaseController(fixtureApi({ edit: failIfWritten, conclude: failIfWritten }));
    const record = createCase({ domain: 'example.test' }, '2026-07-29T01:00:00.000Z');
    const facts = Array.from({ length: MAX_CASE_CHECKPOINT_FACTS + 1 }, (_, index) => fixtureFact(`dns.fact-${index}`));
    const results = [
      await controller.recordCheckpoint(record, facts, facts.map(fact => fact.field)),
      await controller.recordConclusion(record, facts, 'suspicious', '', 'Review the retained observations.',
        facts.map(fact => ({ field: fact.field, stance: 'supports' as const }))),
    ];
    for (const result of results) {
      assert.equal(result.mutationOutcome, 'rejected');
      assert.match(result.status, /No selection was saved/u);
      assert.equal(result.record, record);
    }
    assert.equal(writes, 0);
  });
  test('a registration publication for another or an unnamed domain cannot be saved to a Case', async () => {
    const at = '2026-07-29T01:00:00.000Z';
    const record = createCase({ domain: 'example.test' }, at);
    let writes = 0;
    const write = async () => { writes += 1; return { record, cases: [record], pruned: 0 }; };
    const controller = new LookupCaseController(fixtureApi({ edit: write, conclude: write }));
    const fields = ['registration.registrar', 'registration.statuses'];
    for (const domain of ['example.test', 'other.test', undefined]) {
      const facts = buildLookupCheckpointFacts({ query: 'www.example.test', type: 'domain', inputHostname: 'www.example.test', registrableDomain: 'example.test',
        rdap: { fetchedAt: at, parsed: { ...(domain ? { domain } : {}), registrar: { name: 'Example Registrar' }, statuses: ['active'] } }, whois: {}, availability: {},
        diagnostics: { rdap: { status: 'success' } } });
      const outcomes = [await controller.recordCheckpoint(record, facts, fields),
        await controller.recordConclusion(record, facts, 'suspicious', '', 'Review the retained observations.', fields.map(field => ({ field, stance: 'supports' as const })))];
      assert.deepEqual(outcomes.map(outcome => outcome.mutationOutcome), Array(2).fill(domain === 'example.test' ? 'committed' : 'rejected'), String(domain));
    }
    assert.equal(writes, 2);
  });
  test('reads and writes only an explicitly selected same-domain incident without granting selection from domain membership', async () => {
    const domain = 'incident.example';
    const first = createCase({ domain, title: 'First incident' }, '2026-08-20T00:00:00.000Z');
    const second = createCase({ domain, title: 'Second incident' }, '2026-08-21T00:00:00.000Z');
    let records = [first, second];
    const controller = new LookupCaseController(fixtureApi({
      getForDomain: async () => records,
      open: async (input, selection) => {
        const result = openOrCreateCase(records, input, '2026-08-22T00:00:00.000Z', selection);
        records = result.cases; return { ...result, pruned: 0 };
      },
      edit: async (id, patch) => {
        const result = updateCase(records, id, patch, '2026-08-22T00:00:00.000Z');
        records = result.cases; return { ...result, pruned: 0 };
      },
    }));
    const ambiguous = await controller.refresh(domain);
    assert.equal(ambiguous.record, null);
    assert.equal(ambiguous.records.length, 2);
    assert.equal(ambiguous.sourceState, 'ready');
    assert.equal((await controller.refresh(domain, first.id)).record?.id, first.id);
    assert.equal((await controller.refresh(domain, 'unavailable-id')).record, null);
    const before = structuredClone(records);
    const rejected = await controller.open(domain, { availability: 'registered' }, 'fast');
    assert.notEqual(rejected.mutationOutcome, 'committed');
    assert.deepEqual(records, before);
    const saved = await controller.open(domain, { availability: 'registered' }, 'fast', { caseId: second.id });
    assert.equal(saved.record?.id, second.id);
    assert.equal(records.find(record => record.id === first.id)?.evidenceHistory.length, 0);
    assert.equal(records.find(record => record.id === second.id)?.evidenceHistory.length, 1);
    const fresh = await controller.open(domain, { availability: 'registered' }, 'fast', { newIncident: true }, 'Third incident');
    assert.equal(fresh.mutationOutcome, 'committed');
    assert.equal(fresh.record?.title, 'Third incident');
    assert.equal(records.length, 3);
    assert.equal((await controller.openReplay(domain, { availability: 'registered' }, { caseId: first.id })).record?.id, first.id);
  });
  test('returns an empty result when there is no domain context', async () => {
    const api: LookupCaseApi = {
      getForDomain: unused,
      open: unused,
      addNote: unused,
      edit: unused,
    };
    const controller = new LookupCaseController(api);

    assert.deepEqual(await controller.refresh(''), {
      record: null,
      records: [],
      status: '',
      sourceState: 'ready',
    });
  });

  test('returns a clear status after browser-local case context loads', async () => {
    const api: LookupCaseApi = {
      getForDomain: async () => [],
      open: unused,
      addNote: unused,
      edit: unused,
    };
    const controller = new LookupCaseController(api);

    assert.deepEqual(await controller.refresh('case-context.example'), {
      record: null,
      records: [],
      status: '',
      sourceState: 'ready',
    });
  });

  test('keeps browser-local case failure separate from collected evidence', async () => {
    const api: LookupCaseApi = {
      getForDomain: async () => {
        throw new Error('IndexedDB unavailable');
      },
      open: unused,
      addNote: unused,
      edit: unused,
    };
    const controller = new LookupCaseController(api);

    assert.deepEqual(await controller.refresh('case-context.example'), {
      record: null,
      records: [],
      sourceState: 'unavailable',
      status:
        'Saved Case context is unavailable. The collected lookup evidence remains available.',
    });
  });

  test('propagates the exact Lookup hostname only through deliberate Case create and refresh actions', async () => {
    let records = [] as ReturnType<typeof createCase>[];
    let clock = 0;
    const now = () => `2026-08-${String(20 + clock++).padStart(2, '0')}T00:00:00.000Z`;
    const api: LookupCaseApi = {
      getForDomain: async (domain) => records.filter((record) => record.domain === domain),
      open: async (input) => {
        const existing = records.find((record) => record.domain === input.domain);
        if (existing) return { record: existing, cases: records, created: false, pruned: 0 };
        const record = createCase(input, now());
        records = [record, ...records];
        return { record, cases: records, created: true, pruned: 0 };
      },
      addNote: unused,
      edit: async (id, patch) => {
        const updated = updateCase(records, id, patch, now());
        records = updated.cases;
        return { ...updated, pruned: 0 };
      },
    };
    const controller = new LookupCaseController(api);

    const created = await controller.open('example.test', {
      inputHostname: 'login.example.test',
      availability: 'registered',
    }, 'deep');
    assert.match(created.status, /Opened a new case/iu);
    assert.equal(created.record?.domain, 'example.test');
    assert.equal(created.record?.evidenceHistory[0]?.inputHostname, 'login.example.test');

    const refreshed = await controller.open('example.test', {
      inputHostname: 'account.example.test',
      availability: 'registered',
    }, 'deep');
    assert.match(refreshed.status, /Saved this Lookup observation to the Case/iu);
    assert.deepEqual(refreshed.record?.evidenceHistory.map((snapshot) => snapshot.inputHostname), [
      'login.example.test',
      'account.example.test',
    ]);
  });

  test('an undated Lookup or replay can open a Case but cannot create or refresh a snapshot', async () => {
    let records: ReturnType<typeof createCase>[] = [];
    let edits = 0;
    const controller = new LookupCaseController(fixtureApi({
      open: async (input, selection) => {
        const result = openOrCreateCase(records, input, '2026-08-20T00:00:00.000Z', selection);
        records = result.cases;
        return { ...result, pruned: 0 };
      },
      edit: async () => { edits += 1; return unused(); },
    }));
    for (const open of [
      () => controller.open('live.example.test', { capturedAt: null, availability: 'registered' }, 'deep'),
      () => controller.openReplay('replay.example.test', null),
    ]) {
      const created = await open();
      assert.equal(created.mutationOutcome, 'committed');
      assert.deepEqual(created.record?.evidenceHistory, []);
      const repeated = await open();
      assert.equal(repeated.mutationOutcome, 'rejected');
      assert.equal(repeated.record?.id, created.record?.id);
    }
    assert.equal(edits, 0);
  });

  test('persists one explicit checkpoint batch through the existing case boundary', async () => {
    const record = createCase({ domain: 'case-context.example' }, '2026-07-29T01:00:00.000Z');
    let stored = [record];
    const api: LookupCaseApi = {
      getForDomain: unused,
      open: unused,
      addNote: unused,
      edit: async (id, value) => {
        const result = updateCase(stored, id, value, '2026-07-29T02:00:00.000Z');
        stored = result.cases;
        return { ...result, pruned: 0 };
      },
    };
    const controller = new LookupCaseController(api);
    const receipt = parseLookupCollectionReceipt(JSON.parse(readFileSync(new URL('./fixtures/cli-lookup-v3.json', import.meta.url), 'utf8')).collectionReceipt)!;
    const facts = [fixtureFact(), { ...fixtureFact('dns.ns'), observedAt: null }];
    const incomplete = await controller.recordCheckpoint(record, facts, ['dns.mx', 'dns.ns'], {}, receipt);
    assert.equal(incomplete.mutationOutcome, 'rejected');
    assert.deepEqual(stored, [record]);

    const result = await controller.recordCheckpoint(record, [fixtureFact(), fixtureFact('dns.ns')], ['dns.mx'], {}, receipt);

    assert.match(result.status, /Saved 1 analyst-selected checkpoint fact/u);
    assert.equal(stored[0]!.evidencePins.length, 1);
    assert.equal(stored[0]!.evidencePins[0]!.field, 'dns.mx');
    assert.deepEqual(stored[0]!.evidenceHistory, []);
    assert.deepEqual(stored[0]!.checkpointCollectionReceipts, [{checkpointId: stored[0]!.evidencePins[0]!.checkpointId, collectionReceipt: receipt}]);
    assert.deepEqual(record.evidencePins, []);
    assert.equal(record.checkpointCollectionReceipts, undefined);
  });

  test('opens replay evidence as a historical imported snapshot', async () => {
    let records = [] as ReturnType<typeof createCase>[];
    const edits: Array<Parameters<LookupCaseApi['edit']>[1]> = [];
    const api = fixtureApi({
      open: async (input) => {
        const existing = records.find((record) => record.domain === input.domain);
        if (existing) return { record: existing, cases: records, created: false, pruned: 0 };
        const record = createCase(input, '2026-08-20T00:00:00.000Z');
        records = [record];
        return { record, cases: records, created: true, pruned: 0 };
      },
      edit: async (id, patch) => {
        edits.push(patch);
        const updated = updateCase(records, id, patch, '2026-08-21T00:00:00.000Z');
        records = updated.cases;
        return { ...updated, pruned: 0 };
      },
    });
    const controller = new LookupCaseController(api);
    const evidence = {
      capturedAt: '2026-07-31T00:00:00.000Z',
      inputHostname: 'portal.example.test',
      availability: 'registered',
    };

    const created = await controller.openReplay('example.test', evidence);
    assert.match(created.status, /Created a Case/u);
    assert.equal(created.record?.source, 'manual');
    assert.equal(created.record?.evidenceHistory[0]?.source, 'import');
    assert.equal(created.record?.evidenceHistory[0]?.capturedAt, '2026-07-31T00:00:00.000Z');
    assert.equal(created.record?.evidenceHistory[0]?.inputHostname, 'portal.example.test');
    assert.equal(created.record?.evidenceHistory[0]?.scanDepth, 'unknown');

    const refreshed = await controller.openReplay('example.test', {
      ...evidence,
      pageTitle: 'Later imported evidence',
    });
    assert.match(refreshed.status, /Added the historical replay evidence/u);
    assert.equal(edits[0]?.source, undefined);
    assert.equal((edits[0]?.evidence as Record<string, unknown>).source, 'import');
    assert.equal((edits[0]?.evidence as Record<string, unknown>).scanDepth, 'unknown');
    const withheld = await controller.openReplay('example.test', { ...evidence, availability: 'for sale' });
    assert.match(withheld.status, /No dated snapshot was added/u);
    assert.equal(edits.length, 1);
    records = [];
    const empty = await controller.openReplay('example.test', { ...evidence, availability: 'unknown' });
    assert.match(empty.status, /No dated snapshot was added/u);
    assert.deepEqual(empty.record?.evidenceHistory, []);
  });

  test('handles absent create context, bounded pruning, and both open failure forms', async () => {
    const record = createCase({ domain: 'case-context.example' }, '2026-07-29T01:00:00.000Z');
    assert.deepEqual(await new LookupCaseController(fixtureApi()).open('', {}, 'fast'), { record: null, status: '', mutationOutcome: 'rejected' });

    const created = await new LookupCaseController(fixtureApi({
      open: async () => ({ record, cases: [record], created: true, pruned: 1 }),
    })).open(record.domain, {}, 'fast');
    assert.match(created.status, /pruned 1 old evidence snapshot/u);

    const existing = await new LookupCaseController(fixtureApi({
      open: async () => ({ record, cases: [record], created: false, pruned: 0 }),
      edit: async () => ({ record, cases: [record], pruned: 2 }),
    })).open(record.domain, {}, 'deep');
    assert.match(existing.status, /pruned 2 old evidence snapshots/u);

    const explicit = await new LookupCaseController(fixtureApi({
      open: async () => { throw new Error('Case storage denied.'); },
    })).open(record.domain, {}, 'fast');
    assert.equal(explicit.status, 'Case storage denied.');
    const fallback = await new LookupCaseController(fixtureApi({
      open: async () => { throw 'unknown failure'; },
    })).open(record.domain, {}, 'fast');
    assert.equal(fallback.status, 'Could not open the case.');
  });

  test('validates notes and preserves the retained record across write failures', async () => {
    const record = createCase({ domain: 'case-context.example' }, '2026-07-29T01:00:00.000Z');
    const controller = new LookupCaseController(fixtureApi());
    assert.deepEqual(await controller.appendNote(null, 'note'), { record: null, status: '', mutationOutcome: 'rejected' });
    assert.deepEqual(await controller.appendNote(record, '   '), { record, status: 'A note cannot be empty.', mutationOutcome: 'rejected' });

    const saved = await new LookupCaseController(fixtureApi({
      addNote: async (_id, note) => {
        assert.equal(note, 'reviewed note');
        return { record, cases: [record], pruned: 1 };
      },
    })).appendNote(record, ' reviewed note ');
    assert.equal(saved.clearNote, true);
    assert.match(saved.status, /pruned 1 old evidence snapshot/u);

    const explicit = await new LookupCaseController(fixtureApi({
      addNote: async () => { throw new Error('Note write denied.'); },
    })).appendNote(record, 'note');
    assert.deepEqual(explicit, { record, status: 'Note write denied.', mutationOutcome: 'rejected' });
    const fallback = await new LookupCaseController(fixtureApi({
      addNote: async () => { throw null; },
    })).appendNote(record, 'note');
    assert.deepEqual(fallback, { record, status: 'Could not add the note.', mutationOutcome: 'rejected' });
  });

  test('records a disposition and reviewed reason together', async () => {
    const record = createCase({ domain: 'case-context.example' }, '2026-07-29T01:00:00.000Z');
    const controller = new LookupCaseController(fixtureApi());
    assert.match((await controller.classify(null, 'suspicious', 'insufficient_evidence')).status, /Create or open/u);
    assert.match((await controller.classify(record, 'suspicious', '')).status, /Select the reviewed reason/u);

    const patches: Array<Parameters<LookupCaseApi['edit']>[1]> = [];
    const saved = await new LookupCaseController(fixtureApi({
      edit: async (_id, patch) => {
        patches.push(patch);
        const updated = updateCase([record], record.id, patch, '2026-07-29T01:01:00.000Z');
        return { ...updated, pruned: 1 };
      },
    })).classify(record, 'suspicious', 'insufficient_evidence');
    assert.deepEqual(patches[0], {
      disposition: 'suspicious',
      reviewReasonCode: 'insufficient_evidence',
    });
    assert.equal(saved.record?.disposition, 'suspicious');
    assert.equal(saved.record?.reviewReasonCode, 'insufficient_evidence');
    assert.match(saved.status, /pruned 1 old evidence snapshot/u);

    const cleared = await new LookupCaseController(fixtureApi({
      edit: async (_id, patch) => {
        patches.push(patch);
        const updated = updateCase([record], record.id, patch, '2026-07-29T01:02:00.000Z');
        return { ...updated, pruned: 0 };
      },
    })).classify(record, 'unreviewed', 'confirmed_malware');
    assert.deepEqual(patches[1], { disposition: 'unreviewed', reviewReasonCode: '' });
    assert.equal(cleared.record?.reviewReasonCode, null);

    const explicit = await new LookupCaseController(fixtureApi({
      edit: async () => { throw new Error('Classification write denied.'); },
    })).classify(record, 'suspicious', 'other_reviewed');
    assert.equal(explicit.status, 'Classification write denied.');
    const fallback = await new LookupCaseController(fixtureApi({
      edit: async () => { throw false; },
    })).classify(record, 'suspicious', 'other_reviewed');
    assert.equal(fallback.status, 'Could not save the analyst classification.');
  });

  test('records one evidence-linked conclusion through the atomic Case boundary', async () => {
    const record = createCase({ domain: 'case-context.example' }, '2026-07-29T01:00:00.000Z');
    const inputs: unknown[] = [];
    const saved = await new LookupCaseController(fixtureApi({
      conclude: async (_id, input) => {
        inputs.push(input);
        const updated = updateCase([record], record.id, {
          disposition: input.disposition,
          reviewReasonCode: input.reviewReasonCode,
        }, '2026-07-29T01:01:00.000Z');
        return { ...updated, pruned: 0 };
      },
    })).recordConclusion(
      record,
      [fixtureFact()],
      'suspicious',
      'insufficient_evidence',
      'The MX observation requires further review.',
      [{ field: 'dns.mx', stance: 'supports' }],
    );

    assert.match(saved.status, /evidence-linked analyst conclusion using 1 selected fact/iu);
    assert.equal(saved.record?.disposition, 'suspicious');
    assert.equal(inputs.length, 1);
    assert.deepEqual((inputs[0] as { evidence: Array<{ stance: string }> }).evidence.map((item) => item.stance), ['supports']);
  });

  test('hands explicit Incident URL retention to one Case transaction', async () => {
    const record = createCase({ domain: 'example.test' }, '2026-07-29T01:00:00.000Z');
    let received: Parameters<NonNullable<LookupCaseApi['recordContext']>>[1] | null = null;
    const controller = new LookupCaseController(fixtureApi({
      recordContext: async (_id, input) => {
        received = input;
        return { record, cases: [record], pruned: 0 };
      },
    }));
    const result = await controller.recordInvestigationContext(record, {
      objective: 'Review the exact observed page.',
      incidentUrl: 'https://login.example.test/path?token=secret',
      retainExactUrl: true,
    });
    assert.deepEqual(received, {
      objective: 'Review the exact observed page.',
      incidentUrl: 'https://login.example.test/path?token=secret',
      retainExactUrl: true,
    });
    assert.match(result.status, /Retained the exact Incident URL/u);
  });

  test('records one reviewed recheck handoff through the atomic Case boundary', async () => {
    const record = createCase({ domain: 'example.test' }, '2026-07-29T01:00:00.000Z');
    let received: Parameters<NonNullable<LookupCaseApi['recordRecheck']>>[1] | null = null;
    const controller = new LookupCaseController(fixtureApi({
      recordRecheck: async (_id, input) => {
        received = input;
        return { record, cases: [record], pruned: 0 };
      },
    }));
    const input = {
      state: 'changed',
      observedAt: '2026-07-30T01:00:00.000Z',
      completeness: 'partial',
      comparisonSummary: 'Mail evidence changed.',
      source: 'Analyst-reviewed Lookup recheck',
      followUpAt: null,
      limitations: ['One source was unavailable.'],
      collectionDepth: 'deep' as const,
    };
    const result = await controller.recordRecheckOutcome(record, input);
    assert.deepEqual(received, input);
    assert.match(result.status, /linked comparison evidence/u);
  });

  test('keeps replay, conclusion, Incident context, and recheck failures local and bounded', async () => {
    const record = createCase({ domain: 'example.test' }, '2026-07-29T01:00:00.000Z');
    const facts = [fixtureFact()];
    const conclusion = [
      { field: 'dns.mx', stance: 'supports' as const },
    ];
    const recheck = {
      state: 'changed',
      observedAt: '2026-07-30T01:00:00.000Z',
      completeness: 'partial',
      comparisonSummary: 'Mail evidence changed.',
      source: 'Analyst-reviewed Lookup recheck',
      followUpAt: null,
      limitations: ['One source was unavailable.'],
      collectionDepth: 'deep' as const,
    };

    assert.deepEqual(await new LookupCaseController(fixtureApi()).openReplay('', {}), { record: null, status: '', mutationOutcome: 'rejected' });
    const replayError = await new LookupCaseController(fixtureApi({
      open: async () => { throw new Error('Replay write denied.'); },
    })).openReplay(record.domain, {});
    assert.equal(replayError.status, 'Replay write denied.');
    const replayFallback = await new LookupCaseController(fixtureApi({
      open: async () => { throw null; },
    })).openReplay(record.domain, {});
    assert.equal(replayFallback.status, 'Could not save the replay evidence to a Case.');

    const duplicateSelection = await new LookupCaseController(fixtureApi()).recordConclusion(
      record,
      facts,
      'suspicious',
      'insufficient_evidence',
      'Review the retained observation.',
      [...conclusion, ...conclusion],
    );
    assert.match(duplicateSelection.status, /selected only once/u);
    const conclusionError = await new LookupCaseController(fixtureApi({
      conclude: async () => { throw new Error('Conclusion write denied.'); },
    })).recordConclusion(record, facts, 'suspicious', 'insufficient_evidence', 'Review the retained observation.', conclusion);
    assert.equal(conclusionError.status, 'Conclusion write denied.');
    const conclusionFallback = await new LookupCaseController(fixtureApi({
      conclude: async () => { throw false; },
    })).recordConclusion(record, facts, 'suspicious', 'insufficient_evidence', 'Review the retained observation.', conclusion);
    assert.equal(conclusionFallback.status, 'Could not record the analyst conclusion.');

    assert.match((await new LookupCaseController(fixtureApi()).recordInvestigationContext(null, {
      objective: 'Review the exact page.',
      incidentUrl: 'https://example.test/path',
      retainExactUrl: true,
    })).status, /Create or open/u);
    const contextError = await new LookupCaseController(fixtureApi({
      recordContext: async () => { throw new Error('Context write denied.'); },
    })).recordInvestigationContext(record, {
      objective: 'Review the exact page.',
      incidentUrl: 'https://example.test/path',
      retainExactUrl: true,
    });
    assert.equal(contextError.status, 'Context write denied.');
    const contextFallback = await new LookupCaseController(fixtureApi({
      recordContext: async () => { throw undefined; },
    })).recordInvestigationContext(record, {
      objective: 'Review the exact page.',
      incidentUrl: 'https://example.test/path',
      retainExactUrl: false,
    });
    assert.equal(contextFallback.status, 'Could not retain the Incident context.');

    assert.match((await new LookupCaseController(fixtureApi()).recordRecheckOutcome(null, recheck)).status, /Create or open/u);
    const recheckError = await new LookupCaseController(fixtureApi({
      recordRecheck: async () => { throw new Error('Recheck write denied.'); },
    })).recordRecheckOutcome(record, recheck);
    assert.equal(recheckError.status, 'Recheck write denied.');
    const recheckFallback = await new LookupCaseController(fixtureApi({
      recordRecheck: async () => { throw 'unknown failure'; },
    })).recordRecheckOutcome(record, recheck);
    assert.equal(recheckFallback.status, 'Could not record the recheck outcome.');
  });

  test('rejects incomplete or stale conclusion inputs before writing', async () => {
    const record = createCase({ domain: 'case-context.example' }, '2026-07-29T01:00:00.000Z');
    const controller = new LookupCaseController(fixtureApi());
    const absentConclusion = await controller.recordConclusion(null, [], 'suspicious', 'insufficient_evidence', 'Reason', []);
    assert.match(absentConclusion.status, /Create or open/iu);
    assert.equal(absentConclusion.mutationOutcome, 'rejected');
    assert.match((await controller.recordConclusion(record, [fixtureFact()], 'suspicious', 'insufficient_evidence', '   ', [{ field: 'dns.mx', stance: 'supports' }])).status, /Explain/iu);
    assert.match((await controller.recordConclusion(record, [fixtureFact()], 'suspicious', 'insufficient_evidence', 'Reason', [])).status, /at least one/iu);
    assert.match((await controller.recordConclusion(record, [fixtureFact()], 'suspicious', 'insufficient_evidence', 'Reason', [{ field: 'dns.a', stance: 'supports' }])).status, /no longer available/iu);
  });

  test('records one reviewed response route and rejects absent or duplicate actions', async () => {
    const record = createCase({ domain: 'case-context.example' }, '2026-07-29T01:00:00.000Z');
    const route: ResolvedAbuseRecipient = {
      id: 'registrar-email',
      kind: 'network_hosting',
      channel: 'email',
      contact: 'abuse@provider.example',
      source: 'RDAP',
      observedAt: null,
      reviewAfter: '2026-08-01T00:00:00.000Z',
      limitations: ['Delivery was not tested.'],
      actionType: 'network_hosting_report',
    };
    const controller = new LookupCaseController(fixtureApi());
    assert.match((await controller.recordRecipient(null, route)).status, /Create or open/u);

    const duplicate = updateCase([record], record.id, { action: {
      type: route.actionType,
      recipient: route.contact.toUpperCase(),
      contactSource: route.source,
      contactLimitations: [...route.limitations],
      state: 'planned',
    } }, '2026-07-29T01:01:00.000Z').record;
    assert.match((await controller.recordRecipient(duplicate, route)).status, /already recorded/u);

    const patches: Array<Parameters<LookupCaseApi['edit']>[1]> = [];
    const saved = await new LookupCaseController(fixtureApi({
      edit: async (_id, value) => {
        patches.push(value);
        return { record, cases: [record], pruned: 2 };
      },
    })).recordRecipient(record, route);
    assert.deepEqual(patches[0]?.action, {
      type: 'network_hosting_report',
      recipient: 'abuse@provider.example',
      contactSource: 'RDAP',
      routeObservedAt: null,
      routeReviewAfter: '2026-08-01T00:00:00.000Z',
      contactLimitations: ['Delivery was not tested.'],
      state: 'planned',
    });
    assert.match(saved.status, /observed endpoint network-registration contact.*pruned 2/iu);

    // A route carrying the recipient's own reporting notes records them as route guidance.
    const guidance = { sourceUrl: 'https://registrar.example/report-abuse', notes: ['Include the exact URL.'], reviewAfter: '2027-01-01T00:00:00.000Z' };
    const guided: ResolvedAbuseRecipient = { ...route, kind: 'registrar', actionType: 'registrar_report', routeGuidance: guidance };
    await new LookupCaseController(fixtureApi({
      edit: async (_id, value) => { patches.push(value); return { record, cases: [record], pruned: 0 }; },
    })).recordRecipient(record, guided);
    assert.deepEqual((patches[1]?.action as { routeGuidance?: unknown } | undefined)?.routeGuidance, guidance);

    const explicit = await new LookupCaseController(fixtureApi({
      edit: async () => { throw new Error('Route write denied.'); },
    })).recordRecipient(record, route);
    assert.equal(explicit.status, 'Route write denied.');
    const fallback = await new LookupCaseController(fixtureApi({
      edit: async () => { throw undefined; },
    })).recordRecipient(record, route);
    assert.equal(fallback.status, 'Could not record the response route.');
  });

  test('requires observed checkpoint facts and records reviewed transition plans', async () => {
    const record = createCase({ domain: 'case-context.example' }, '2026-07-29T01:00:00.000Z');
    const controller = new LookupCaseController(fixtureApi());
    assert.match((await controller.recordCheckpoint(null, [], [])).status, /Create or open/u);
    assert.match((await controller.recordCheckpoint(record, [fixtureFact()], [])).status, /Select at least one/u);

    const saved = await new LookupCaseController(fixtureApi({
      edit: async () => ({ record, cases: [record], pruned: 2 }),
    })).recordCheckpoint(record, [fixtureFact()], ['dns.mx'], { 'dns.mx': 'change' });
    assert.match(saved.status, /1 analyst-selected checkpoint fact with a reviewed transition plan.*pruned 2/iu);

    const explicit = await new LookupCaseController(fixtureApi({
      edit: async () => { throw new Error('Checkpoint write denied.'); },
    })).recordCheckpoint(record, [fixtureFact()], ['dns.mx']);
    assert.equal(explicit.status, 'Checkpoint write denied.');
    const fallback = await new LookupCaseController(fixtureApi({
      edit: async () => { throw false; },
    })).recordCheckpoint(record, [fixtureFact()], ['dns.mx']);
    assert.equal(fallback.status, 'Could not save the evidence checkpoint.');
  });

});
