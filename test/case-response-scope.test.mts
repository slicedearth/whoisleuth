import assert from 'node:assert/strict';
import { test } from 'node:test';

import { caseExactResponseHandoff, caseResponseScopeReview } from '../packages/cases/case-response-scope.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import { SCOPE_FIXTURE_TIME as NOW, responseScopeFixture as fixture } from './case-response-scope-fixture.mts';

test('removing an advert leaves its landing page, and says which other request covers it', () => {
  const { record, page, advertOnly, domainWide } = fixture();
  const review = caseResponseScopeReview(record, advertOnly)!;
  assert.deepEqual(review.unaddressed.map((item) => item.url), [page.url]);
  assert.deepEqual(review.unaddressed[0]?.otherActionIds, [domainWide]);
  assert.equal(review.broaderThanEvidence, false);
  assert.deepEqual(review.concerns, []);
});

test('an edited exact incident URL is not covered by an old action that shares its row ID', () => {
  const { record, advert, advertOnly } = fixture();
  const changed = { ...record, workflowMetadata: { ...record.workflowMetadata!, incidentTargets:
    record.workflowMetadata!.incidentTargets.map(target => target.id === advert.id ? { ...target, url: 'https://ads.example.test/another' } : target) } };
  const review = caseResponseScopeReview(changed, advertOnly, new Date(NOW))!;
  assert.ok(review.unaddressed.some(item => item.incidentTargetId === advert.id));
  assert.equal(review.targetContext.find(item => item.id === advert.id)?.covered, false);
  assert.deepEqual(caseExactResponseHandoff(record, advert.url), { host: 'ads.example.test', retained: true, exactActions: 1, broaderActions: 0 });
  assert.deepEqual(caseExactResponseHandoff(changed, 'https://ads.example.test/another'), { host: 'ads.example.test', retained: true, exactActions: 0, broaderActions: 0 });
  assert.equal(caseExactResponseHandoff(record, 'https://scope.example.test/not-retained').broaderActions, 1);
});

test('a child host observation and its destination do not retarget the registration or the request', () => {
  const { record, page, domainWide } = fixture();
  const host = `login.${record.domain}`;
  const updated = { ...record, workflowMetadata: { ...record.workflowMetadata!, incidentTargets:
    [{ ...page, url: `https://${host}/review?private=retained` }] },
    evidenceHistory: [{ ...record.evidenceHistory[0], observationHostname: host, capturedAt: NOW, source: 'Fixture Lookup',
      registrar: 'Fixture Registrar', httpFinalOrigin: 'https://destination.example.test/?private=omit' }] } as CaseRecord;
  const context = caseResponseScopeReview(updated, domainWide, new Date(NOW))!.targetContext[0]!;
  assert.equal(context.scope?.relation, 'child');
  assert.equal(context.scope?.registrableDomain, record.domain);
  assert.equal(context.destination?.hostname, 'destination.example.test');
  assert.equal(context.registrar?.name, 'Fixture Registrar');
  assert.equal(context.route.platform, null);
  assert.doesNotMatch(JSON.stringify(context), /private=/u);
});

test('a whole-domain request is broader than the page evidence and names retained collateral concerns only', () => {
  const { record, advert, domainWide } = fixture();
  const unknown = caseResponseScopeReview(record, domainWide)!;
  assert.equal(unknown.broaderThanEvidence, true);
  assert.deepEqual(unknown.unaddressed.map((item) => item.url), [advert.url]);
  // No retained snapshot: the mail effect is unknown, not absent.
  assert.equal(unknown.concerns.find((item) => item.id.startsWith('mail'))?.id, 'mail_unknown');
  assert.deepEqual(unknown.concerns.find((item) => item.id === 'other_hostnames')?.hostnames, ['mail.scope.example.test']);

  const snapshot = { ...record.evidenceHistory[0], capturedAt: NOW, hasMx: true } as CaseRecord['evidenceHistory'][number];
  const withMail = { ...record, evidenceHistory: [snapshot] } as CaseRecord;
  assert.equal(caseResponseScopeReview(withMail, domainWide)!.concerns[0]?.id, 'mail_observed');
  const noMail = { ...record, evidenceHistory: [{ ...snapshot, hasMx: false }] } as CaseRecord;
  assert.equal(caseResponseScopeReview(noMail, domainWide)!.concerns.some((item) => item.id.startsWith('mail')), false);
  assert.equal(caseResponseScopeReview(record, 'missing'), null);
});

test('mail is judged from the requested host\'s own latest observation, never a sibling\'s or a tie', () => {
  const { record } = fixture();
  const at = (hours: number) => new Date(Date.parse(NOW) + hours * 3_600_000).toISOString();
  const snap = (observationHostname: string, capturedAt: string, hasMx: boolean) =>
    ({ capturedAt, observationHostname, inputHostname: observationHostname, hasMx }) as unknown as CaseRecord['evidenceHistory'][number];
  const request = (identifier: string, kind: 'hostname' | 'domain', evidenceHistory: CaseRecord['evidenceHistory']) => {
    const action = { ...record.actions[0]!, id: 'scope-request', responseObjects: [{ kind, identifier, incidentTargetId: null }] };
    return caseResponseScopeReview({ ...record, evidenceHistory, actions: [action] } as CaseRecord, 'scope-request')!.concerns;
  };
  const mail = (concerns: readonly { id: string; hostname?: string }[]) => concerns.filter((item) => item.id !== 'other_hostnames')
    .map((item) => `${item.id}:${item.hostname}`);

  // A sibling's MX does not describe the requested host.
  assert.deepEqual(mail(request('a.scope.example.test', 'hostname', [snap('b.scope.example.test', at(1), true)])), ['mail_unknown:a.scope.example.test']);
  assert.deepEqual(mail(request('a.scope.example.test', 'hostname', [snap('a.scope.example.test', at(1), false), snap('b.scope.example.test', at(2), true)])), []);
  // Two snapshots of the same host at the same time that disagree give no result.
  assert.deepEqual(mail(request('a.scope.example.test', 'hostname', [snap('a.scope.example.test', at(1), true), snap('a.scope.example.test', at(1), false)])),
    ['mail_conflicting:a.scope.example.test']);
  // A later snapshot of the host decides; an older positive one does not.
  assert.deepEqual(mail(request('a.scope.example.test', 'hostname', [snap('a.scope.example.test', at(1), true), snap('a.scope.example.test', at(2), false)])), []);
  // A domain-wide request names a child host with recorded mail, separately from the apex.
  assert.deepEqual(mail(request('scope.example.test', 'domain', [snap('scope.example.test', at(1), false), snap('b.scope.example.test', at(1), true)])),
    ['child_mail_observed:b.scope.example.test']);
});

test('agreeing snapshots that could each be latest still decide; one host is described once', () => {
  const { withDomainAndApex } = fixture();
  const at = new Date(Date.parse(NOW) + 3_600_000).toISOString();
  const snap = (hasMx: boolean, registrar: string) =>
    ({ capturedAt: at, observationHostname: 'scope.example.test', inputHostname: 'scope.example.test', hasMx, registrar }) as unknown as CaseRecord['evidenceHistory'][number];
  const { record: both, domainAndApex } = withDomainAndApex();
  const review = (evidenceHistory: CaseRecord['evidenceHistory']) => caseResponseScopeReview({ ...both, evidenceHistory } as CaseRecord, domainAndApex)!;

  // Same time, both recorded MX, only another field differs: mail was observed, not disputed.
  const agreeing = review([snap(true, 'Registrar A'), snap(true, 'Registrar B')]);
  assert.deepEqual(agreeing.objects.map((object) => object.kind), ['domain', 'hostname']);
  assert.deepEqual(agreeing.concerns.filter((item) => item.id !== 'other_hostnames').map((item) => `${item.id}:${item.hostname}`), ['mail_observed:scope.example.test']);
  assert.deepEqual(review([snap(false, 'Registrar A'), snap(false, 'Registrar B')]).concerns.filter((item) => item.id.startsWith('mail')), []);
  assert.equal(review([snap(true, 'Registrar A'), snap(false, 'Registrar B')]).concerns.filter((item) => item.id.startsWith('mail')).length, 1);
  // An unknown value among the candidates is not read as a negative.
  const unknown = { ...snap(true, 'Registrar B'), hasMx: undefined } as unknown as CaseRecord['evidenceHistory'][number];
  assert.deepEqual(review([snap(false, 'Registrar A'), unknown]).concerns.filter((item) => item.id.startsWith('mail')).map((item) => item.id), ['mail_unknown']);
});
