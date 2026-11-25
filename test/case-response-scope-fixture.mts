import { createCase, updateCase } from '../packages/cases/case-model.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';

// A Case with an advert and its landing page as incident links, an advert-only
// request and a whole-domain request, and a retained hostname under the domain.
export const SCOPE_FIXTURE_TIME = '2026-10-03T10:00:00.000Z';
let clock = Date.parse(SCOPE_FIXTURE_TIME);
const time = () => new Date(clock += 1000).toISOString();

export function responseScopeFixture() {
  let record = createCase({ domain: 'scope.example.test', incidentTarget: 'https://ads.example.test/listing?id=7',
    evidencePin: { label: 'Retained login page', value: 'A retained page observation.', source: 'Fixture', sourceState: 'complete',
      completeness: 'complete', observedAt: SCOPE_FIXTURE_TIME, observationHostname: 'mail.scope.example.test' } }, SCOPE_FIXTURE_TIME);
  record = updateCase([record], record.id, { incidentTarget: 'https://scope.example.test/login' }, time()).record;
  const [advert, page] = record.workflowMetadata!.incidentTargets;
  const action = (patch: Record<string, unknown>) => {
    record = updateCase([record], record.id, { action: { type: 'internal_review', contactSource: 'Fixture route', routeObservedAt: SCOPE_FIXTURE_TIME, ...patch } }, time()).record;
    return record.actions.at(-1)!.id;
  };
  const advertOnly = action({ recipient: 'Ad platform desk', responseObjects: [{ kind: 'advertisement', identifier: advert!.url, incidentTargetId: advert!.id }] });
  const domainWide = action({ recipient: 'Registrar desk', responseObjects: [{ kind: 'domain', identifier: 'scope.example.test', incidentTargetId: null }] });
  const domainWideRecord = record as CaseRecord;
  /** The same Case plus one request naming both the domain and its apex hostname. */
  const withDomainAndApex = () => {
    const id = action({ recipient: 'Host and domain desk', responseObjects: [
      { kind: 'domain', identifier: 'scope.example.test', incidentTargetId: null },
      { kind: 'hostname', identifier: 'scope.example.test', incidentTargetId: null },
    ] });
    return { record: record as CaseRecord, domainAndApex: id };
  };
  return { record: domainWideRecord, advert: advert!, page: page!, advertOnly, domainWide, withDomainAndApex };
}
