import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLookupSessionState, LookupSession } from '../frontend/src/lib/controllers/lookup-session.ts';
import type { LookupWorkflowState } from '../frontend/src/lib/console-workflow-state.ts';

function harness() {
  const state = createLookupSessionState();
  let invalidations = 0;
  const resets: boolean[] = [];
  const session = new LookupSession(state, {
    invalidateRequest: () => { invalidations++; },
    resetSavedContext: preserve => resets.push(preserve),
  });
  return { state, session, resets, get invalidations() { return invalidations; } };
}

function saved(): LookupWorkflowState {
  return {
    query: 'example.test', lookupMode: 'deep', includeExternalIntelligence: true,
    includeMalwareHostIntelligence: true, includeMalwareIocIntelligence: false, includeSecurityTxt: true,
    completedTarget: 'example.test', completedIncidentUrl: 'https://example.test/review',
    completedLookupDepth: 'deep', error: '',
    result: { query: 'example.test', type: 'domain', rdap: {}, whois: {}, diagnostics: {}, availability: {} },
  };
}

test('Lookup navigation restores request options and evidence without retaining active collection permission', () => {
  const h = harness(), input = saved();
  h.session.restore(input, 'owned', new URL('https://console.test/lookup'));
  assert.deepEqual(h.session.snapshot(), input);
  assert.equal(h.state.collectSelectedUrl, false);
  assert.equal(h.state.task, 'owned');
  assert.equal(h.state.visualView, 'timeline');
  assert.equal(h.state.urlReady, true);
  assert.equal(h.state.observation.receivedAtMs, null);
  const receipt = Date.parse('2026-09-12T03:14:15.000Z');
  h.state.observation.receivedAtMs = receipt;
  h.state.collectSelectedUrl = true;
  h.state.observation.expandedSections.push('web-evidence');
  const restored = harness();
  restored.session.restore(h.session.snapshot(), 'general', new URL('https://console.test/lookup'));
  assert.equal(restored.state.collectSelectedUrl, false);
  assert.equal(restored.state.observation.receivedAtMs, receipt);
  assert.deepEqual(restored.state.observation.expandedSections, []);
  restored.session.clearCompleted();
  assert.equal(restored.state.observation.receivedAtMs, null);
  assert.deepEqual(createLookupSessionState().request.query, '');
});

test('URL reconciliation invalidates a different request and cannot relabel completed evidence', () => {
  const h = harness();
  h.session.restore(saved(), 'general', new URL('https://console.test/lookup'));
  h.state.loading = true;
  h.state.loadingElapsedMs = 42;
  h.session.reconcileUrl(new URL('https://console.test/lookup?q=other.test&depth=fast&task=incident#registry'));
  assert.equal(h.invalidations, 1);
  assert.deepEqual(h.resets, [false]);
  assert.equal(h.state.observation.response, null);
  assert.equal(h.state.observation.target, '');
  assert.equal(h.state.loading, false);
  assert.equal(h.state.loadingElapsedMs, 0);
  assert.equal(h.state.request.query, 'other.test');
  assert.equal(h.state.request.lookupMode, 'fast');
  assert.equal(h.state.task, 'incident');
  assert.equal(h.state.visualView, 'relationships');
  assert.equal(h.state.lastUrl, '/lookup?q=other.test&depth=fast&task=incident');
});

test('a Case link belongs to its target until another link or choice replaces it', () => {
  const at = (h: ReturnType<typeof harness>, link: string) => h.session.reconcileUrl(new URL(link, 'https://console.test'));
  const named = (link: string, target = 'example.test') => {
    const h = harness();
    at(h, link);
    h.session.bindLinkedCase(target);
    h.state.observation.target = target;
    return h.session.linkedCaseId;
  };
  assert.equal(named('/lookup?q=example.test&case=case-1'), 'case-1');
  assert.equal(named('/lookup?q=https%3A%2F%2FEXAMPLE.test%2Fpath&case=case-1'), 'case-1');
  assert.equal(named('/lookup?case=case-1'), 'case-1', 'a link without a target');
  for (const link of ['/lookup?q=example.test&case=', '/lookup?q=example.test&case=invalid%20reference']) assert.equal(named(link), '', link);
  for (const link of ['/lookup', '/lookup?q=example.test', '/lookup?q=other.test&case=case-1']) assert.equal(named(link), null, link);
  assert.equal(named('/lookup?q=example.test&case=case-1', 'other.test'), null);

  const h = harness();
  h.session.restore(saved(), 'general', new URL('https://console.test/lookup?q=example.test&case=missing'));
  // Running again with another depth removes the launch link from the address, not from this result.
  at(h, '/lookup');
  const snapshot = h.session.snapshot();
  h.session.clearCompleted();
  h.state.observation.target = 'example.test';
  assert.equal(h.session.linkedCaseId, 'missing');
  // A kept or revisited result still knows which Case was named for it.
  const restored = harness();
  restored.session.restore(snapshot, 'general', new URL('https://console.test/lookup'));
  assert.equal(restored.session.linkedCaseId, 'missing');
  restored.session.chooseCase('case-2');
  assert.deepEqual([restored.session.linkedCaseId, h.session.linkedCaseId], ['case-2', 'missing']);
  at(h, '/lookup?q=example.test');
  assert.equal(h.session.linkedCaseId, null);
  h.session.chooseCase('case-2');
  assert.equal(h.session.linkedCaseId, null, 'a choice without a link leaves nothing to carry');
});

test('editing an idle draft preserves observation identity while editing a pending request cancels it', () => {
  const h = harness();
  h.session.restore(saved(), 'general', new URL('https://console.test/lookup'));
  h.session.changeQuery('other.test');
  assert.equal(h.state.observation.target, 'example.test');
  assert.equal(h.invalidations, 0);
  h.state.loading = true;
  h.state.error = 'Previous failure';
  h.session.changeQuery('third.test');
  assert.equal(h.invalidations, 1);
  assert.equal(h.state.observation.response, null);
  assert.equal(h.state.error, '');
});

test('ambiguous historical depth is discarded and fragment navigation does not change the request identity', () => {
  const h = harness(), input = saved();
  delete input.completedLookupDepth;
  input.error = 'Old failure';
  h.session.restore(input, 'general', new URL('https://console.test/lookup#registry'));
  assert.equal(h.state.observation.response, null);
  assert.equal(h.state.error, '');
  assert.equal(h.state.lastUrl, '/lookup');
  h.session.selectTask('brand');
  assert.equal(h.state.preferredTask, 'brand');
  assert.equal(h.state.visualView, 'relationships');
  h.session.clearCompleted(true);
  assert.deepEqual(h.resets, [true]);
});
