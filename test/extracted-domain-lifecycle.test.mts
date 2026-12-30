import { SCHEDULED_MONITOR_SCHEMA_VERSION, SCHEDULED_MONITOR_SUPPORTED_VERSIONS } from '../packages/contracts/monitoring-portability.mts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';

import { buildCliDomainControlReview } from '../cli/domain-control-observations.mts';
import { buildCliPageComparison } from '../cli/page-compare.mts';
import { buildCliRetainedArtifactDiff } from '../cli/retained-artifact-diff.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { buildSyntheticDemoExport } from '../frontend/src/lib/analysis/demo-case-model.ts';
import { classifyQuery } from '../lib/classify.mts';
import { DOMAIN_PORTFOLIO_INPUT_SCHEMA, reviewDomainPortfolio } from '../lib/domain-portfolio-review.mts';
import { extractHtmlSignals } from '../lib/html-signals.mts';
import { serialiseAnalystInterchangeJson } from '../packages/contracts/analyst-interchange.mts';
import type { SchemaLifecycleShape } from '../packages/contracts/schema-lifecycle.mts';
import { SCHEMA_LIFECYCLE_REGISTRY } from '../packages/contracts/schema-lifecycle-registry.mts';
import { buildBrandProtectionOperationsReport } from '../packages/interchange/brand-protection-operations-report.mts';
import { buildDefensiveIndicatorExport } from '../packages/interchange/defensive-indicator-export.mts';
import { parseCacaoInvestigationPlaybook, INVESTIGATION_CACAO_PROFILE_VERSION } from '../packages/interchange/investigation-playbook-interchange.mts';
import { buildMailReportReview } from '../packages/interchange/mail-report-workbench.mts';
import { buildMispIndicatorExport } from '../packages/interchange/misp-indicator-export.mts';
import { buildRegistrationDisclosurePlan } from '../packages/interchange/registration-disclosure-plan.mts';
import { buildStixIndicatorExport } from '../packages/interchange/stix-indicator-export.mts';
import { buildCampaignTemporalExport } from '../packages/investigation/campaign-temporal-review.mts';
import { parseSerializedHandoff } from '../packages/investigation/candidate-handoff.mts';
import { readDnsChangePlan } from '../packages/investigation/dns-change-verification.mts';
import { STATIC_PAGE_PATTERN_PACK_VERSION, validateStaticPagePatternPack } from '../packages/interchange/static-page-pattern-packs.mts';
import {
  parseWebCaptureManifest,
  parseWebCaptureSummary,
} from '../packages/interchange/web-capture-import.mts';
import { normalizeScheduledMonitorDelivery } from '../packages/monitoring/scheduled-monitor-dispatcher.mts';
import { normalizeScheduledMonitorState } from '../packages/monitoring/scheduled-monitor-model.mts';
import { buildCaseRelationshipClusterExport, buildCaseRelationshipClusters } from '../packages/relationships/case-relationship-clusters.mts';
import { buildRelationshipGraphDocument } from '../packages/relationships/case-relationship-graph-export.mts';
import { schemaLifecycleShapeIssues } from '../tools/schema-lifecycle-repository.mts';
import { dnsChangePlan } from './dns-change-verification-fixture.mts';

const EXTRACTED_FAMILY_IDS = new Set([
  'tab-portability',
  'monitoring-portability',
  'investigation-projections',
  'relationship-portability',
  'analyst-interchange',
]);
const FIXTURE_ROOT = 'test/fixtures/extracted-domain-lifecycle/';

async function fixture(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

const NOW = '2026-08-04T02:00:00.000Z';

function disclosurePlan() {
  return buildRegistrationDisclosurePlan({
    domain: 'example.test',
    observedAt: '2026-08-04T01:02:03.000Z',
    registryRdapEndpoint: 'https://rdap.example.test/domain/example.test',
    registrarName: 'Example Registrar',
    registrarRdapEndpoint: 'https://registrar.example.test/rdap/domain/example.test',
    redactions: [{ name: 'Registrant Email', method: 'removal', reason: 'Server policy' }],
  }, {
    purpose: 'cybersecurity-investigation',
    justification: 'The requested contact is needed to investigate a documented impersonation incident.',
    requestedFields: ['registrant-email'],
    publicDataReviewed: true, dataMinimised: true, rightsImpactConsidered: true, currentProcessReviewed: true,
    gtldScopeReviewed: true, registrarParticipationReviewed: true, requesterMaterialsReady: true, caseReference: 'CASE-104',
  }, NOW);
}

async function savedDeepLookup(domain: string): Promise<string> {
  const signals = await extractHtmlSignals(`<title>${domain}</title><main><h1>Account centre</h1></main>`, domain, { observedAt: NOW });
  return serializeCliLookupDocument(buildCliLookupDocument(domain, classifyQuery(domain), {
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } }, rdap: { parsed: { domain } }, availability: { domain, ...signals },
  }, NOW, 'deep'));
}

function savedPortfolio(autoRenew: boolean): string {
  return JSON.stringify(reviewDomainPortfolio({
    schema: DOMAIN_PORTFOLIO_INPUT_SCHEMA, version: 1, portfolioLabel: 'Fixture portfolio',
    assets: [{
      domain: 'portfolio.example', criticality: 'standard', registrar: 'Example Registrar', registrarAccount: 'Primary',
      expiresAt: '2027-08-01T00:00:00.000Z', autoRenew, dnsProviders: ['Example DNS'], mailProviders: ['Example Mail'],
      certificateProviders: ['Example CA'], recoveryDomains: [], reviewedAt: NOW,
    }],
  }, NOW));
}

/** One document from the real writer of every format that WHOISleuth only writes. */
async function currentOutputs(): Promise<Readonly<Record<string, unknown>>> {
  const rows = [{
    domain: 'candidate.example', availability: 'registered', risk: 80, trusted: null, status: 'complete',
    profileContext: { sourceState: 'ready', activeProfileId: null, profileUpdatedAt: null, limitation: '' },
    saved: { scanDepth: 'deep', riskModelVersion: 4, observedAt: NOW },
  }];
  const indicators = buildDefensiveIndicatorExport(rows, { generatedAt: NOW });
  const mail = await fixture(`${FIXTURE_ROOT}mail-report-review-v4.json`) as {
    reports: Parameters<typeof buildMailReportReview>[0]; profileScope: { officialDomains: string[] }; generatedAt: string;
  };
  const campaign = await fixture(`${FIXTURE_ROOT}campaign-temporal-review-v2.json`) as {
    campaign: Parameters<typeof buildCampaignTemporalExport>[0]; review: Parameters<typeof buildCampaignTemporalExport>[1]; generatedAt: string;
  };
  const relationships = { version: 1, groups: [], truncated: false, limitations: ['Local relationship evidence is bounded.'] };
  return {
    'export.brand-protection-operations-report': buildBrandProtectionOperationsReport([], { now: NOW }),
    'export.defensive-indicators': indicators,
    'export.defensive-indicator-manifest': JSON.parse(indicators.manifestContent),
    'export.defensive-indicator-rollback': JSON.parse(indicators.rollbackContent),
    'export.stix-indicators': JSON.parse(buildStixIndicatorExport(rows, { generatedAt: NOW }).content),
    'export.misp-indicators': JSON.parse(buildMispIndicatorExport(rows, { generatedAt: NOW }).content),
    'export.dns-change-rehearsal': dnsChangePlan('example.test'),
    'export.registration-disclosure-plan': disclosurePlan(),
    'export.mail-report-review': await buildMailReportReview(mail.reports, mail.profileScope.officialDomains, mail.generatedAt),
    'export.campaign-temporal-review': await buildCampaignTemporalExport(campaign.campaign, campaign.review, campaign.generatedAt),
    'export.relationship-graph': buildRelationshipGraphDocument(relationships, { generatedAt: NOW }),
    'export.reviewed-relationship-clusters': buildCaseRelationshipClusterExport(
      buildCaseRelationshipClusters(relationships), { labels: {}, dismissed: [], merged: [], splitCases: {} }, NOW,
    ),
    'export.synthetic-demo': buildSyntheticDemoExport({
      version: 1, started: true, profileReady: true, candidatesReady: true, selectedCandidateId: 'credential-lure',
      caseReady: true, caseStatus: 'reviewing', note: '', followUpReady: true,
    }, NOW),
    'cli.page-compare': buildCliPageComparison(await savedDeepLookup('left.example'), await savedDeepLookup('right.example'), NOW),
    'cli.comparison-ledger': buildCliRetainedArtifactDiff(savedPortfolio(true), savedPortfolio(false), {}, NOW),
    'cli.domain-control-observation-review': buildCliDomainControlReview(
      await readFile('test/fixtures/cli-domain-control-review-input-v3.json', 'utf8'), '2026-08-20T00:00:00.000Z',
    ),
  };
}

function currentShape(compatibilityId: string): SchemaLifecycleShape {
  for (const family of SCHEMA_LIFECYCLE_REGISTRY) {
    const contract = family.contracts.find((candidate) => candidate.compatibilityId === compatibilityId && candidate.emitted);
    if (!contract || !('metadata' in family)) continue;
    const shape = family.metadata.shapes.find((candidate) => (
      candidate.schema === contract.schema && candidate.versions.includes(contract.version)
    ));
    if (shape) return shape;
  }
  throw new Error(`${compatibilityId} declares no current shape.`);
}

/** Field names and value kinds at every level, without the wording. */
function outline(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(outline);
  if (!value || typeof value !== 'object') return value === null ? 'null' : typeof value;
  return Object.fromEntries(Object.entries(value).map(([key, held]) => [key, outline(held)]));
}

describe('extracted domain lifecycle contracts', () => {
  test('bind every newly claimed epoch to exact immutable repository bytes', async () => {
    const families = SCHEMA_LIFECYCLE_REGISTRY.filter((family) => EXTRACTED_FAMILY_IDS.has(family.id));
    assert.deepEqual(new Set(families.map((family) => family.id)), EXTRACTED_FAMILY_IDS);
    for (const family of families) {
      for (const contract of family.contracts) assert.equal(contract.fixtureIds.length, 1);
      for (const registered of family.fixtures) {
        const bytes = await readFile(registered.path);
        assert.equal(bytes.byteLength, registered.bytes, registered.id);
        assert.equal(createHash('sha256').update(bytes).digest('hex'), registered.sha256, registered.id);
      }
      for (const descriptor of family.compatibility.filter((item) => item.futureVersionBehavior === 'not_applicable')) {
        const contracts = family.contracts.filter((contract) => contract.compatibilityId === descriptor.id);
        assert.ok(contracts.length > 0);
        assert.ok(contracts.every((contract) => contract.readable === false));
        assert.ok(contracts.every((contract) => contract.migrationTarget === null));
        assert.equal(contracts.filter((contract) => contract.emitted).length, 1);
      }
    }
  });

  test('admits every readable compatibility fixture through its canonical validator', async () => {
    assert.ok(parseSerializedHandoff(await readFile(`${FIXTURE_ROOT}candidate-handoff-v2.json`, 'utf8')));
    for (const version of SCHEDULED_MONITOR_SUPPORTED_VERSIONS) {
      assert.equal(normalizeScheduledMonitorState(await fixture(`${FIXTURE_ROOT}scheduled-monitor-v${version}.json`)).version, SCHEDULED_MONITOR_SCHEMA_VERSION);
    }
    assert.ok(normalizeScheduledMonitorDelivery(await fixture(`${FIXTURE_ROOT}scheduled-monitor-delivery-v1.json`)));
    assert.ok(parseCacaoInvestigationPlaybook(await fixture(`${FIXTURE_ROOT}investigation-cacao-profile-v2.json`)));
    assert.ok(parseWebCaptureSummary(await fixture(`${FIXTURE_ROOT}web-capture-summary-v1.json`)));
    assert.ok(parseWebCaptureManifest(await fixture(`${FIXTURE_ROOT}web-capture-manifest-v2.json`)));
    assert.ok(validateStaticPagePatternPack(await fixture(`${FIXTURE_ROOT}static-page-pattern-pack-v2.json`)));
  });

  test('rejects unsupported future input before returning a partial normalisation', async () => {
    const candidate = await fixture(`${FIXTURE_ROOT}candidate-handoff-v2.json`) as Record<string, unknown>;
    assert.equal(parseSerializedHandoff(JSON.stringify({ ...candidate, version: 3 })), null);

    const monitor = await fixture(`${FIXTURE_ROOT}scheduled-monitor-v${SCHEDULED_MONITOR_SCHEMA_VERSION}.json`) as Record<string, unknown>;
    assert.throws(() => normalizeScheduledMonitorState({ ...monitor, version: SCHEDULED_MONITOR_SCHEMA_VERSION + 1 }), /unsupported schema version/u);

    const cacao = structuredClone(await fixture(`${FIXTURE_ROOT}investigation-cacao-profile-v2.json`)) as Record<string, unknown>;
    const extensions = cacao.playbook_extensions as Record<string, Record<string, unknown>>;
    const profile = Object.values(extensions)[0];
    assert.ok(profile);
    profile.profile_version = INVESTIGATION_CACAO_PROFILE_VERSION + 1;
    assert.throws(() => parseCacaoInvestigationPlaybook(cacao), /profile metadata is missing or invalid/u);

    const summary = await fixture(`${FIXTURE_ROOT}web-capture-summary-v1.json`) as Record<string, unknown>;
    assert.throws(() => parseWebCaptureSummary({ ...summary, schemaVersion: 2 }), /schema version 1/u);
    const manifest = await fixture(`${FIXTURE_ROOT}web-capture-manifest-v2.json`) as Record<string, unknown>;
    assert.throws(() => parseWebCaptureManifest({ ...manifest, schemaVersion: 1 }), /schema version/u);
    assert.throws(() => parseWebCaptureManifest({ ...manifest, schemaVersion: 999 }), /schema version/u);
    const pattern = await fixture(`${FIXTURE_ROOT}static-page-pattern-pack-v2.json`) as Record<string, unknown>;
    assert.throws(
      () => validateStaticPagePatternPack({ ...pattern, version: STATIC_PAGE_PATTERN_PACK_VERSION + 1 }),
      { message: `This page-pattern pack requires schema ${STATIC_PAGE_PATTERN_PACK_VERSION}.` },
    );
  });

  test('every output-only format declares exactly the fields its real writer produces', async () => {
    const outputs = await currentOutputs();
    const outputOnly = SCHEMA_LIFECYCLE_REGISTRY.flatMap((family) => family.compatibility)
      .filter((descriptor) => descriptor.futureVersionBehavior === 'not_applicable').map((descriptor) => descriptor.id);
    assert.deepEqual(Object.keys(outputs).sort(), [...outputOnly].sort());
    for (const id of outputOnly) {
      const shape = currentShape(id);
      const written = JSON.parse(JSON.stringify(outputs[id])) as Record<string, unknown>;
      assert.deepEqual(schemaLifecycleShapeIssues(written, shape), [], id);
      const root = shape.objects.find((object) => object.path === '$');
      assert.ok(root?.requiredKeys.length, id);
      for (const key of root.requiredKeys) {
        const { [key]: removed, ...rest } = written;
        assert.notEqual(removed, undefined, `${id} ${key}`);
        assert.deepEqual(schemaLifecycleShapeIssues(rest, shape).filter((issue) => issue.startsWith('$ ')), [`$ is missing ${key}`], id);
      }
      assert.deepEqual(schemaLifecycleShapeIssues({ ...written, unexpectedField: true }, shape), ['$ has undeclared unexpectedField'], id);
    }
  });

  test('the frozen DNS and disclosure plans are real exports, and the older hand-written ones are not', async () => {
    for (const [id, name, rebuilt] of [
      ['export.dns-change-rehearsal', 'dns-change-rehearsal', dnsChangePlan('example.test')],
      ['export.registration-disclosure-plan', 'registration-disclosure-plan', disclosurePlan()],
    ] as const) {
      const shape = currentShape(id);
      const frozen = await fixture(`${FIXTURE_ROOT}${name}-export-v2.json`);
      assert.deepEqual(schemaLifecycleShapeIssues(frozen, shape), [], id);
      assert.deepEqual(outline(frozen), outline(JSON.parse(serialiseAnalystInterchangeJson(rebuilt))), id);
      const issues = schemaLifecycleShapeIssues(await fixture(`${FIXTURE_ROOT}${name}-v2.json`), shape);
      assert.ok(issues.includes('$ is missing schemaVersion') && issues.includes('$ has undeclared version'), id);
    }
    const plan = await readFile(`${FIXTURE_ROOT}dns-change-rehearsal-export-v2.json`, 'utf8');
    assert.equal(readDnsChangePlan(plan).domain, 'example.test');
    assert.throws(() => readDnsChangePlan(plan.replace('"schemaVersion"', '"version"')), /supported DNS change rehearsal/u);
    const handWritten = await readFile(`${FIXTURE_ROOT}dns-change-rehearsal-v2.json`, 'utf8');
    assert.throws(() => readDnsChangePlan(handWritten), /supported DNS change rehearsal/u);
  });

  test('keeps internal lifecycle identities out of formats without a public schema member', async () => {
    const families = SCHEMA_LIFECYCLE_REGISTRY.filter((family) => EXTRACTED_FAMILY_IDS.has(family.id));
    for (const family of families) {
      const schemaLessIds = new Set(family.compatibility.filter((entry) => entry.schema === null).map((entry) => entry.id));
      for (const contract of family.contracts.filter((entry) => schemaLessIds.has(entry.compatibilityId))) {
        for (const fixtureId of contract.fixtureIds) {
          const registered = family.fixtures.find((entry) => entry.id === fixtureId);
          assert.ok(registered);
          const root = await fixture(registered.path) as Record<string, unknown>;
          assert.equal(Object.hasOwn(root, 'schema'), false, fixtureId);
        }
      }
    }
  });
});
