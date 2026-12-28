import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createLookupCaseDraft,
  resetLookupCaseDraft,
  hasLookupCaseDraftEdits,
  lookupCaseContextDefaults,
  recheckDiscardsLookupCaseEdits,
} from '../frontend/src/lib/controllers/lookup-case-form.ts';
import { currentCaseFixture } from './support/current-case.mts';

const cleanState = { record: null, note: '', disposition: 'unreviewed', reviewReason: '' };

test('Case form reset creates detached defaults while preserving only the new-incident title', () => {
  const draft = createLookupCaseDraft();
  draft.incidentTitle = 'Separate report';
  draft.conclusionRationale = 'Pending review';
  draft.conclusionEvidence.push({ field: 'page.title', stance: 'supports' });
  draft.contextObjective = 'Check the report';
  draft.retainExactIncidentUrl = true;
  draft.appliedContextKey = 'case-example';
  draft.recheckDraftEdited = true;
  assert.deepEqual(resetLookupCaseDraft(draft), {
    conclusionRationale: '',
    conclusionEvidence: [],
    contextObjective: '',
    retainExactIncidentUrl: false,
    appliedContextKey: '',
    incidentTitle: 'Separate report',
    recheckDraftEdited: false,
  });
  assert.equal(draft.conclusionEvidence.length, 1);
  assert.deepEqual(createLookupCaseDraft().conclusionEvidence, []);
});

test('unsaved Case edits include notes, conclusions, context, recheck and changed decisions', () => {
  assert.equal(hasLookupCaseDraftEdits(createLookupCaseDraft(), cleanState, null, ''), false);
  for (const patch of [
    { conclusionRationale: 'Pending review' },
    { conclusionEvidence: [{ field: 'page.title', stance: 'supports' as const }] },
    { contextObjective: 'Changed objective' },
    { retainExactIncidentUrl: true },
    { recheckDraftEdited: true },
  ])
    assert.equal(
      hasLookupCaseDraftEdits({ ...createLookupCaseDraft(), ...patch }, cleanState, null, ''),
      true,
    );
  assert.equal(
    hasLookupCaseDraftEdits(createLookupCaseDraft(), { ...cleanState, note: 'Pending note' }, null, ''),
    true,
  );
  const record = currentCaseFixture();
  const state = {
    ...cleanState,
    record,
    disposition: record.disposition,
    reviewReason: record.reviewReasonCode ?? '',
  };
  assert.equal(hasLookupCaseDraftEdits(createLookupCaseDraft(), state, null, ''), false);
  assert.equal(
    hasLookupCaseDraftEdits(createLookupCaseDraft(), { ...state, disposition: 'changed' }, null, ''),
    true,
  );
  assert.equal(
    hasLookupCaseDraftEdits(createLookupCaseDraft(), { ...state, reviewReason: 'changed' }, null, ''),
    true,
  );
  assert.equal(
    hasLookupCaseDraftEdits(
      { ...createLookupCaseDraft(), incidentTitle: 'Independent title' },
      state,
      null,
      '',
    ),
    false,
  );
});

test('keeping an exact Incident URL starts as a new choice for every other URL', () => {
  const url = 'https://portal.example.test/one?part=sample';
  const context = { id: 'context', objective: 'Review the page', updatedAt: '2026-09-01T00:00:00.000Z' };
  const exact = { ...context, incidentUrl: url, urlRetention: 'exact' as const };
  const defaults = (current: string, retained = exact) => lookupCaseContextDefaults(retained, current);
  assert.deepEqual(defaults(url), { contextObjective: 'Review the page', retainExactIncidentUrl: true });
  for (const other of ['https://portal.example.test/two?part=sample', 'https://portal.example.test/one?part=other',
    'https://portal.example.test/one', 'https://portal.example.test/', `${url}#part`, 'http://portal.example.test/one?part=sample', '']) {
    assert.deepEqual(defaults(other), { contextObjective: 'Review the page', retainExactIncidentUrl: false }, other);
    // The unticked default is not an edit, and ticking it is.
    const draft = { ...createLookupCaseDraft(), ...defaults(other) };
    assert.equal(hasLookupCaseDraftEdits(draft, cleanState, exact, other), false, other);
    assert.equal(hasLookupCaseDraftEdits({ ...draft, retainExactIncidentUrl: true }, cleanState, exact, other), true, other);
  }
  const origin = { ...context, incidentUrl: 'https://portal.example.test', urlRetention: 'origin_only' as const };
  assert.equal(lookupCaseContextDefaults(origin, url).retainExactIncidentUrl, false);
  assert.deepEqual(lookupCaseContextDefaults(null, url), { contextObjective: '', retainExactIncidentUrl: false });
});

test('a recheck asks before it discards any typed value, and never for an untouched form', () => {
  const clean = createLookupCaseDraft();
  assert.equal(recheckDiscardsLookupCaseEdits(clean, cleanState, null, ''), false);
  assert.equal(recheckDiscardsLookupCaseEdits({ ...clean, incidentTitle: '  ' }, cleanState, null, ''), false);
  for (const patch of [{ incidentTitle: 'Separate report' }, { conclusionRationale: 'Pending review' }, { contextObjective: 'Changed objective' },
    { retainExactIncidentUrl: true }, { recheckDraftEdited: true }]) {
    assert.equal(recheckDiscardsLookupCaseEdits({ ...clean, ...patch }, cleanState, null, ''), true, JSON.stringify(patch));
  }
  assert.equal(recheckDiscardsLookupCaseEdits(clean, { ...cleanState, note: 'Pending note' }, null, ''), true);
  assert.equal(recheckDiscardsLookupCaseEdits(clean, { ...cleanState, record: currentCaseFixture(), disposition: 'changed' }, null, ''), true);
});
