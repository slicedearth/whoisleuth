import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  MAX_OFFLINE_ARTIFACT_BYTES,
  formatOfflineArtifactVerification,
  verifyOfflineArtifact,
} from '../cli/artifact-verify.mts';
import * as artifactStructureFacade from '../cli/artifact-structure.mts';
import * as offlineArtifactValidation from '../cli/offline-artifact-validation.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { buildInvestigationManifest } from '../cli/investigation-manifest.mts';
import { runCli } from '../cli/runner.mts';
import { MAX_SAVED_LOOKUP_INPUT_BYTES } from '../cli/saved-lookup.mts';
import {
  buildWorkspaceArchive,
} from '../frontend/src/lib/analysis/workspace-archive.ts';
import {
  encryptWorkspaceArchive,
  WORKSPACE_ARCHIVE_PBKDF2_ITERATIONS,
  type EncryptedWorkspaceArchiveEnvelope,
} from '../frontend/src/lib/analysis/workspace-archive-crypto.ts';
import {
  sha256ArtifactDigest,
  sha256ArtifactDigestV2,
} from '../frontend/src/lib/analysis/artifact-integrity.ts';
import { buildLookupAssetGraph } from '../packages/investigation/lookup-asset-graph.mts';
import { buildInvestigationCapsule } from '../frontend/src/lib/analysis/investigation-capsule.ts';
import { buildBulkReviewManifest } from '../frontend/src/lib/analysis/bulk-review-export.ts';
import {
  BULK_REVIEW_MANIFEST_SCHEMA,
  BULK_REVIEW_MANIFEST_VERSION,
  INVESTIGATION_CAPSULE_SCHEMA,
  INVESTIGATION_CAPSULE_VERSION,
  PUBLIC_INVESTIGATION_CAPSULE_VERSION,
} from '../packages/contracts/investigation-portability.mts';
import {
  buildCaseResponsePacket,
  CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
  CASE_RESPONSE_REVIEW_INPUTS_VERSION,
  MAX_RESPONSE_ACTION_HISTORY,
} from '../frontend/src/lib/analysis/case-response-packet.ts';
import {
  CASE_RESPONSE_PACKET_SCHEMA,
  CASE_RESPONSE_PACKET_VERSION,
  PUBLIC_CASE_RESPONSE_PACKET_VERSION,
} from '../packages/contracts/case-portability.mts';
import { buildCliCasePack } from '../cli/case-pack.mts';
import { buildCliEvidenceExport } from '../cli/export-evidence.mts';
import { WHOISLEUTH_APPLICATION_VERSION } from '../lib/application-version.mts';
import * as lookupEvidenceModule from '../lib/evidence-export.mts';
import { buildRegistryInsights } from '../lib/registry-insights.mts';
import { CASE_SELECTED_EVIDENCE_SOURCE_LIMITATION } from '../packages/cases/case-evidence-links.mts';
import { CASE_SCHEMA_VERSION, createCase, normalizeCaseStore } from '../frontend/src/lib/analysis/case-model.ts';
import {
  appendCaseAction,
  appendCaseActionTransition,
  MAX_CASE_ACTIONS,
  MAX_CASE_ASSERTIONS,
  MAX_CASE_DECISIONS,
  MAX_CASE_EVIDENCE_PINS,
} from '../frontend/src/lib/analysis/case-response-model.ts';
import { buildDomainControlManifest, DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA } from '../lib/domain-control-manifest.mts';
import { loadLookupEvidenceV26Fixture } from './lookup-evidence-v26-fixture.mts';
import { loadLookupEvidenceV27Fixture } from './lookup-evidence-v27-fixture.mts';
import { loadCliLookupV1Fixture } from './cli-lookup-v1-fixture.mts';
import {
  httpDeliveryMetadataFixture,
  pagePublicationMetadataFixture,
} from './homepage-metadata-fixtures.mts';
import {
  createDecisionFact,
  projectDecisionFacts,
} from '../packages/evidence/decision-fact.mts';
import {
  LOOKUP_INVESTIGATION_BRIEF_SCHEMA,
  LOOKUP_INVESTIGATION_BRIEF_VERSION,
  type LookupInvestigationBrief,
} from '../packages/investigation/lookup-investigation-brief.mts';

const PASSPHRASE = 'fixture archive passphrase';
const CAPSULE_OBSERVED_AT = '2026-08-04T00:00:00.000Z';
const CAPSULE_GENERATED_AT = '2026-08-04T01:00:00.000Z';

function currentCapsuleGraph() {
  return buildLookupAssetGraph({ target: 'example.test' });
}

function currentCapsuleBrief(): LookupInvestigationBrief {
  const decisionFact = createDecisionFact({
    id: 'registration-and-delegation',
    question: 'Do registration and delegated DNS observations agree?',
    conclusion: 'The retained sources require analyst reconciliation.',
    importance: 'high',
    evidenceState: 'partial',
    freshness: 'current',
    consistency: 'contradictory',
    contributors: [
      {
        id: 'dns-observation',
        label: 'DNS observation',
        provenance: 'direct_observation',
        evidenceState: 'observed',
        references: ['dns:A', '#dns-evidence'],
        observedAt: CAPSULE_OBSERVED_AT,
        limitations: ['The bounded query covered selected record families.'],
      },
      {
        id: 'registry-observation',
        label: 'Registry observation',
        provenance: 'provider_reported',
        evidenceState: 'partial',
        references: ['rdap:status', '#registry-evidence'],
        observedAt: CAPSULE_OBSERVED_AT,
        limitations: ['The registry response omitted some fields.'],
      },
    ],
    references: ['#dns-evidence', '#registry-evidence'],
    contradictions: [
      'DNS and registry timestamps differ.',
      'Registration status conflicts with delegated DNS.',
    ],
    limitations: [
      'The observations do not establish control.',
      'The sources were observed at different layers.',
    ],
    nextActions: [
      {
        id: 'compare-registration',
        label: 'Compare registration evidence',
        reason: 'Resolve the source disagreement.',
        expectedOutcome: 'Record whether the sources can be reconciled.',
        href: '#registry-evidence',
        importance: 'high',
      },
      {
        id: 'review-dns',
        label: 'Review DNS evidence',
        reason: 'Confirm the bounded delegation observation.',
        expectedOutcome: 'Record the observed delegation state.',
        href: '#dns-evidence',
        importance: 'medium',
      },
    ],
  });
  return {
    schema: LOOKUP_INVESTIGATION_BRIEF_SCHEMA,
    schemaVersion: LOOKUP_INVESTIGATION_BRIEF_VERSION,
    generatedAt: CAPSULE_OBSERVED_AT,
    target: 'example.test',
    targetType: 'domain',
    task: 'general',
    taskLabel: 'General review',
    question: 'What is known?',
    summary: 'Review the attributed evidence and unresolved source disagreement.',
    observation: {
      observedAt: CAPSULE_OBSERVED_AT,
      evidenceAgeDays: 0,
      completeSources: 1,
      limitedSources: 1,
      freshnessPolicy: {
        version: 1,
        id: 'task-default',
        task: 'general',
        thresholdsDays: { registration: 30, network: 7, web: 3 },
      },
    },
    decisionFacts: projectDecisionFacts([decisionFact]),
    relationships: { nodes: 1, edges: 0, truncated: false, kinds: [] },
    limitations: ['One source remains partial.'],
  };
}

async function buildCurrentCapsule(brief = currentCapsuleBrief()) {
  return buildInvestigationCapsule({
    applicationVersion: WHOISLEUTH_APPLICATION_VERSION,
    lookupEvidence: { schema: 'whoisleuth.lookup-evidence', schemaVersion: 27 },
    brief,
    graph: currentCapsuleGraph(),
    generatedAt: CAPSULE_GENERATED_AT,
  });
}

function record(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function items(value: unknown): unknown[] {
  const values = record(value).items;
  assert.ok(Array.isArray(values));
  return values;
}

function currentProjectedFact(brief: Record<string, unknown>): Record<string, unknown> {
  const facts = record(brief.decisionFacts).facts;
  assert.ok(Array.isArray(facts) && facts.length === 1);
  return record(facts[0]);
}

async function resignCapsule(value: Record<string, unknown>): Promise<Record<string, unknown>> {
  const capsule = structuredClone(value);
  const briefDigest = await sha256ArtifactDigestV2(capsule.investigationBrief);
  const graphDigest = await sha256ArtifactDigestV2(capsule.graphSnapshot);
  const analystRecordsDigest = capsule.analystRecords === null
    ? null
    : await sha256ArtifactDigestV2(capsule.analystRecords);
  assert.ok(Array.isArray(capsule.sourceContracts));
  capsule.sourceContracts = capsule.sourceContracts.map((candidate) => {
    const contract = record(candidate);
    if (contract.id === 'investigation-brief') return { ...contract, digest: briefDigest };
    if (contract.id === 'asset-graph') return { ...contract, digest: graphDigest };
    if (contract.id === 'analyst-records') return { ...contract, digest: analystRecordsDigest };
    return contract;
  });
  delete capsule.integrity;
  return {
    ...capsule,
    integrity: {
      algorithm: 'SHA-256',
      canonicalization: 'sorted-json-v2',
      scope: 'capsule excluding integrity',
      briefDigest,
      graphDigest,
      analystRecordsDigest,
      digestSha256: await sha256ArtifactDigestV2(capsule),
    },
  };
}
async function unsupportedCaseContracts(): Promise<{
  retired: { cliCasePack: Record<string, unknown>; responsePacket: Record<string, unknown> };
}> {
  return JSON.parse(await readFile(
    new URL('./fixtures/case-consolidation/unsupported-contracts-v1.json', import.meta.url),
    'utf8',
  )) as {
    retired: { cliCasePack: Record<string, unknown>; responsePacket: Record<string, unknown> };
  };
}

function decodeBase64url(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(Buffer.from(value, 'base64url'));
}

async function replaceAuthenticatedWorkspacePlaintext(
  envelope: EncryptedWorkspaceArchiveEnvelope,
  value: unknown,
): Promise<EncryptedWorkspaceArchiveEnvelope> {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey('raw', encoder.encode(PASSPHRASE), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({
    name: 'PBKDF2', hash: 'SHA-256', salt: decodeBase64url(envelope.kdf.salt), iterations: WORKSPACE_ARCHIVE_PBKDF2_ITERATIONS,
  }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const metadata = {
    schema: envelope.schema,
    version: envelope.version,
    createdAt: envelope.createdAt,
    content: envelope.content,
    kdf: envelope.kdf,
    cipher: envelope.cipher,
  };
  const ciphertext = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv: decodeBase64url(envelope.cipher.iv), additionalData: encoder.encode(JSON.stringify(metadata)), tagLength: 128,
  }, key, encoder.encode(JSON.stringify(value)));
  return { ...envelope, ciphertext: Buffer.from(ciphertext).toString('base64url') };
}

async function resignArtifact<T extends Record<string, unknown>>(value: T): Promise<T> {
  const { integrity: _integrity, ...unsigned } = value;
  return {
    ...unsigned,
    integrity: {
      algorithm: 'SHA-256',
      canonicalization: 'sorted-json-v2',
      digestSha256: await sha256ArtifactDigestV2(unsigned),
    },
  } as unknown as T;
}

async function resignCaseResponsePacket<T extends Record<string, unknown>>(value: T): Promise<T> {
  const { integrity: _integrity, ...unsigned } = value;
  return {
    ...unsigned,
    integrity: {
      algorithm: 'SHA-256',
      canonicalization: 'sorted-json-v2',
      scope: 'packet excluding integrity',
      digestSha256: (await sha256ArtifactDigestV2(unsigned)).slice('sha256:'.length),
    },
  } as unknown as T;
}

async function rebindCaseResponseReview<T extends Record<string, unknown>>(value: T): Promise<T> {
  const profile = value.profile as Record<string, unknown>;
  const reviewMaterial = {
    contract: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    version: CASE_RESPONSE_REVIEW_INPUTS_VERSION,
    profile: {
      id: profile.id,
      label: profile.label,
      audience: profile.audience,
      subject: profile.subject,
      checklist: profile.checklist,
      includedEvidence: profile.includedEvidence,
      excludedEvidence: profile.excludedEvidence,
      redactions: profile.redactions,
    },
    case: value.case,
    incident: value.incident,
    contacts: value.contacts,
    recipientRoute: value.recipientRoute,
    actionBinding: value.actionBinding,
    selectedEvidence: value.selectedEvidence,
    contradictions: value.contradictions,
    readiness: value.readiness,
    artefactReferences: value.artefactReferences,
    escalationHistory: value.escalationHistory,
    escalationHistoryOmitted: value.escalationHistoryOmitted,
    escalationHistoryLimitations: value.escalationHistoryLimitations,
    responseLifecycle: value.responseLifecycle,
    sourceQualifications: (value.provenance as { limitations: string[] }).limitations
      .filter(item => item === CASE_SELECTED_EVIDENCE_SOURCE_LIMITATION),
  };
  const authorisation = value.authorisation as Record<string, unknown>;
  authorisation.reviewedInputDigestSha256 = (await sha256ArtifactDigestV2(reviewMaterial)).slice('sha256:'.length);
  return value;
}

function lookupEvidenceArtifact(): Record<string, unknown> {
  const lookup = {
    schema: 'whoisleuth.cli.lookup',
    version: 1,
    generatedAt: '2026-07-15T00:00:00.000Z',
    mode: 'fast',
    query: 'example.test',
    type: 'domain',
    inputHostname: 'example.test',
    registrableDomain: 'example.test',
    isSubdomain: false,
    diagnostics: {
      version: 7,
      rdap: { status: 'success' },
      whois: { status: 'skipped' },
      availability: { status: 'complete' },
    },
    rdap: {
      upstreamStatus: 200,
      rdapServer: 'https://rdap.example.test/domain/example.test',
      transportSecurity: 'https',
      fetchedAt: '2026-07-15T00:00:00.000Z',
      attempts: [],
      parsed: { domain: 'EXAMPLE.TEST' },
      data: { objectClassName: 'domain' },
    },
    availability: { applicable: true, state: 'registered', confidence: 'high' },
  };
  return buildCliEvidenceExport(
    JSON.stringify(lookup),
    lookupEvidenceModule,
    '2026-07-15T01:00:00.000Z',
  );
}

describe('offline artifact verifier', () => {
  test('keeps the historical structure module as an exact compatibility facade', () => {
    assert.deepEqual(artifactStructureFacade, offlineArtifactValidation);
  });

  test('validates workspace manifests and section checksums without printing contents', async () => {
    const archive = await buildWorkspaceArchive({
      cases: {
        version: 1,
        cases: [],
      },
    }, {
      generatedAt: '2026-07-15T00:00:00.000Z',
    });
    const report = await verifyOfflineArtifact(JSON.stringify(archive));
    assert.equal(report.artifact.kind, 'workspace_archive');
    assert.equal(report.state, 'integrity_valid');
    assert.equal(report.checks.contentIntegrity, 'verified');
    assert.equal(report.checks.contentIntegrityScope, 'embedded_projections');
    assert.match(report.limitations.join(' '), /not root metadata/iu);
    assert.ok((report.summary.sectionCount ?? 0) > 0);
    assert.equal(report.summary.unsupportedSectionCount, 0);
    const terminal = formatOfflineArtifactVerification(report);
    assert.match(terminal, /--strict-exit for exit 4 on incomplete verification; default exit 0 means the report was produced/u);
    assert.doesNotMatch(terminal, /fixture archive passphrase/u);
    assert.doesNotMatch(terminal, /"cases"/u);
  });

  test('reports integrity-valid archive sections that this version cannot import', async () => {
    const archive = structuredClone(await buildWorkspaceArchive({}, {
      generatedAt: '2026-07-15T00:00:00.000Z',
    }));
    const cases = archive.manifest.sections.find((section) => section.id === 'cases');
    assert.ok(cases);
    Reflect.set(archive.sections.cases, 'version', 999);
    cases.version = 999;
    cases.bytes = new TextEncoder().encode(JSON.stringify(archive.sections.cases)).byteLength;
    cases.checksum = await sha256ArtifactDigest(archive.sections.cases);
    const report = await verifyOfflineArtifact(JSON.stringify(archive));
    assert.equal(report.state, 'integrity_valid');
    assert.equal(report.summary.unsupportedSectionCount, 1);
    assert.match(report.limitations.join(' '), /cannot be imported/iu);
  });

  test('keeps integrity valid while reporting malformed ordinary and encrypted workspace records as partially importable', async () => {
    const archive = structuredClone(await buildWorkspaceArchive({}, {
      generatedAt: '2026-07-15T00:00:00.000Z',
    }));
    const profiles = archive.manifest.sections.find((section) => section.id === 'brandProfiles');
    assert.ok(profiles);
    Reflect.set(archive.sections.brandProfiles, 'profiles', [{ secret: 'must-not-appear' }]);
    profiles.recordCount = 1;
    archive.manifest.totalRecords += 1;
    profiles.bytes = new TextEncoder().encode(JSON.stringify(archive.sections.brandProfiles)).byteLength;
    profiles.checksum = await sha256ArtifactDigest(archive.sections.brandProfiles);

    const ordinary = await verifyOfflineArtifact(JSON.stringify(archive));
    assert.equal(ordinary.state, 'integrity_valid');
    assert.equal(ordinary.checks.contentIntegrityScope, 'embedded_projections');
    assert.equal(ordinary.summary.fullyImportable, false);
    assert.equal(ordinary.summary.skippedRecordCount, 1);
    assert.equal(ordinary.summary.unsupportedSectionCount, 0);
    assert.doesNotMatch(JSON.stringify(ordinary), /must-not-appear/iu);

    const encrypted = await encryptWorkspaceArchive(archive, PASSPHRASE);
    const decrypted = await verifyOfflineArtifact(JSON.stringify(encrypted), { passphrase: PASSPHRASE });
    assert.equal(decrypted.state, 'verified');
    assert.equal(decrypted.summary.fullyImportable, false);
    assert.equal(decrypted.summary.skippedRecordCount, 1);
    assert.doesNotMatch(JSON.stringify(decrypted), /must-not-appear|fixture archive passphrase/iu);
  });

  test('does not promote mutable ordinary archive metadata to whole-artifact integrity', async () => {
    const archive = structuredClone(await buildWorkspaceArchive({}, {
      generatedAt: '2026-07-15T00:00:00.000Z',
    }));
    archive.generatedAt = '2026-07-16T00:00:00.000Z';
    const report = await verifyOfflineArtifact(JSON.stringify(archive));
    assert.equal(report.state, 'integrity_valid');
    assert.equal(report.checks.contentIntegrity, 'verified');
    assert.equal(report.checks.contentIntegrityScope, 'embedded_projections');

    const strictCode = await runCli(['verify-artifact', '--json', '--strict-exit'], {
      stdout: { write() {} }, stderr: { write() {} },
      readArtifactInput: async () => JSON.stringify(archive),
    });
    assert.equal(strictCode, EXIT_CODES.PARTIAL_FAILURE);

    const encrypted = await encryptWorkspaceArchive(archive, PASSPHRASE);
    const encryptedReport = await verifyOfflineArtifact(JSON.stringify(encrypted), { passphrase: PASSPHRASE });
    assert.equal(encryptedReport.state, 'verified');
    assert.equal(encryptedReport.checks.contentIntegrityScope, 'whole_artifact');
  });

  test('withholds workspace integrity and importability claims for undeclared ordinary or authenticated data', async () => {
    const archive = await buildWorkspaceArchive({}, { generatedAt: '2026-07-15T00:00:00.000Z' });
    Reflect.set(archive, 'uncheckedPolicy', { rawWhoisPayload: 'private material', credential: 'private material' });
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(archive)),
      /envelope contains missing or undeclared fields/iu,
    );

    const valid = await buildWorkspaceArchive({}, { generatedAt: '2026-07-15T00:00:00.000Z' });
    const envelope = await encryptWorkspaceArchive(valid, PASSPHRASE);
    const encryptedAttack = await replaceAuthenticatedWorkspacePlaintext(envelope, archive);
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(encryptedAttack), { passphrase: PASSPHRASE }),
      /envelope contains missing or undeclared fields/iu,
    );
  });

  test('distinguishes structural envelope inspection from authenticated decryption', async () => {
    const archive = await buildWorkspaceArchive({}, {
      generatedAt: '2026-07-15T00:00:00.000Z',
    });
    const encrypted = await encryptWorkspaceArchive(archive, PASSPHRASE);
    const raw = JSON.stringify(encrypted);

    const inspected = await verifyOfflineArtifact(raw);
    assert.equal(inspected.state, 'envelope_valid');
    assert.equal(inspected.checks.contentIntegrity, 'not_checked');
    assert.equal(inspected.checks.authenticatedEncryption, 'not_checked');

    const verified = await verifyOfflineArtifact(raw, { passphrase: PASSPHRASE });
    assert.equal(verified.state, 'verified');
    assert.equal(verified.checks.contentIntegrity, 'verified');
    assert.equal(verified.checks.authenticatedEncryption, 'verified');
    await assert.rejects(
      verifyOfflineArtifact(raw, { passphrase: 'incorrect fixture passphrase' }),
      /incorrect or .* corrupted/iu,
    );
  });

  test('validates known signed review manifests and rejects changes', async () => {
    const artifact = (await buildBulkReviewManifest({
      rows: [], reviewStates: [], lookupProfile: 'fast',
      generatedAt: '2026-07-15T00:00:00.000Z', observedAt: '2026-07-15T00:00:00.000Z',
      view: {
        primaryFilter: 'all', mutationFilter: '', signalFilters: [], sourceFilter: '', lifecycleFilter: '',
        ageFilter: '', mailFilter: '', registrarFilter: '', caseDispositionFilter: '', reviewStateFilter: '',
        groupBy: '', sortKey: 'risk', sortDirection: -1,
      },
    })).document;
    const report = await verifyOfflineArtifact(JSON.stringify(artifact));
    assert.equal(report.artifact.kind, 'signed_review_artifact');
    assert.equal(report.checks.contentIntegrity, 'verified');

    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify({ ...artifact, generatedAt: '2026-07-16T00:00:00.000Z' })),
      /failed its SHA-256/iu,
    );

    const mismatchedCount = structuredClone(artifact) as unknown as Record<string, unknown>;
    (mismatchedCount.selection as Record<string, unknown>).count = 1;
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await resignArtifact(mismatchedCount))),
      /selection.*malformed structure/iu,
    );
    const extraField = structuredClone(artifact) as unknown as Record<string, unknown>;
    (extraField.selection as Record<string, unknown>).extra = true;
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await resignArtifact(extraField))),
      /selection.*malformed structure/iu,
    );

    const unsupportedReaderOnly = {
      schema: 'whoisleuth.bulk-review-manifest', version: 1,
      integrity: { algorithm: 'SHA-256', digestSha256: await sha256ArtifactDigest({ schema: 'whoisleuth.bulk-review-manifest', version: 1 }) },
    };
    await assert.rejects(verifyOfflineArtifact(JSON.stringify(unsupportedReaderOnly)), /not supported|malformed structure/iu);
  });

  test('verifies a reviewed CLI case pack before browser import', async () => {
    const cases = normalizeCaseStore({
      version: CASE_SCHEMA_VERSION,
      cases: [{
        id: 'portable-case', domain: 'portable.invalid', status: 'new', disposition: 'unreviewed',
        brandProfileIds: [],
        tags: [], notes: [], source: 'lookup', evidenceHistory: [],
        createdAt: '2026-07-15T00:00:00.000Z', updatedAt: '2026-07-15T00:00:00.000Z',
      }],
    });
    const pack = buildCliCasePack(JSON.stringify(cases), {
      audience: 'trusted',
      reviewed: true,
    }, '2026-07-15T01:00:00.000Z');
    const report = await verifyOfflineArtifact(JSON.stringify(pack));
    assert.equal(report.artifact.kind, 'cli_case_pack');
    assert.equal(report.artifact.schema, 'whoisleuth.cli.case-pack');
    assert.equal(report.summary.recordCount, 1);
    assert.equal(report.checks.contentIntegrity, 'verified');

    const changed = structuredClone(pack);
    Reflect.set(changed.cases[0]!, 'status', 'closed');
    await assert.rejects(verifyOfflineArtifact(JSON.stringify(changed)), /would be repaired|failed its SHA-256/iu);
  });

  test('inherits strict nested Brand Profile reference checks for recomputed CLI case packs', async () => {
    const source = normalizeCaseStore({
      version: CASE_SCHEMA_VERSION,
      cases: [{
        id: 'strict-portable-case', domain: 'strict-portable.invalid', status: 'new', disposition: 'unreviewed',
        brandProfileIds: [], tags: [], notes: [], source: 'lookup', evidenceHistory: [],
        createdAt: '2026-07-15T00:00:00.000Z', updatedAt: '2026-07-15T00:00:00.000Z',
      }],
    });
    const pack = structuredClone(buildCliCasePack(JSON.stringify(source), {
      audience: 'public',
      reviewed: true,
    }, '2026-07-15T01:00:00.000Z')) as unknown as Record<string, unknown>;
    (pack.packet as Record<string, unknown>).unexpected = { brandProfileIds: ['hidden-reference'] };
    const recomputed = await resignArtifact(pack);
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(recomputed)),
      /unexpected packet envelope field/iu,
    );
  });

  test('rejects a retired Case-pack before reading its historical projections', async () => {
    const { retired } = await unsupportedCaseContracts();
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(retired.cliCasePack)),
      /case-pack version 1 is retired.*no data was changed/iu,
    );
  });

  test('validates saved Lookup structure without claiming content integrity', async () => {
    const lookup = {
      schema: 'whoisleuth.cli.lookup',
      version: 1,
      generatedAt: '2026-07-15T00:00:00.000Z',
      mode: 'fast',
      query: 'example.test',
      type: 'domain',
      registrableDomain: 'example.test',
      diagnostics: {
        rdap: { status: 'success' },
        whois: { status: 'skipped' },
      },
      rdap: { parsed: { domain: 'EXAMPLE.TEST' } },
    };
    const report = await verifyOfflineArtifact(JSON.stringify(lookup));
    assert.equal(report.artifact.kind, 'saved_lookup');
    assert.equal(report.state, 'structure_valid');
    assert.equal(report.checks.structure, 'verified');
    assert.equal(report.checks.contentIntegrity, 'not_checked');
    assert.match(report.limitations[0] || '', /no embedded checksum or signature/u);
    assert.doesNotMatch(JSON.stringify(report), /example\.test|\bfast\b/u);

    const frozenLegacy = await verifyOfflineArtifact(await loadCliLookupV1Fixture());
    assert.equal(frozenLegacy.artifact.version, 1);
    const current = await verifyOfflineArtifact(JSON.stringify({ ...lookup, version: 2 }));
    assert.equal(current.artifact.version, 2);
    const asn = await verifyOfflineArtifact(
      await readFile(new URL('./fixtures/cli-lookup-asn-v2.json', import.meta.url), 'utf8'),
    );
    assert.equal(asn.artifact.kind, 'saved_lookup');
    assert.equal(asn.artifact.version, 2);
    assert.equal(asn.state, 'structure_valid');
    assert.doesNotMatch(JSON.stringify(asn), /AS64496|\bfast\b/u);

    const strictCode = await runCli(['verify-artifact', '--json', '--strict-exit'], {
      stdout: { write() {} }, stderr: { write() {} },
      readArtifactInput: async () => JSON.stringify(lookup),
    });
    assert.equal(strictCode, EXIT_CODES.SUCCESS);

    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify({ ...lookup, diagnostics: { rdap: { status: 'success' }, whois: { status: 'complete' } } })),
      /missing normalised parsed data/iu,
    );
  });

  test('saved Lookup verification retains its own byte and byte-order-mark rules', async () => {
    const lookup = await loadCliLookupV1Fixture();
    const oversized = lookup + ' '.repeat(MAX_SAVED_LOOKUP_INPUT_BYTES + 1 - Buffer.byteLength(lookup));
    await assert.rejects(verifyOfflineArtifact(oversized), /Saved Lookup artefact.*limited/u);
    await assert.rejects(verifyOfflineArtifact('\uFEFF' + lookup), /only/u);
  });

  test('validates a real current Lookup-evidence export without claiming content integrity', async () => {
    const evidence = lookupEvidenceArtifact();
    const report = await verifyOfflineArtifact(JSON.stringify(evidence));
    assert.equal(report.artifact.kind, 'lookup_evidence');
    assert.equal(report.artifact.schema, lookupEvidenceModule.LOOKUP_EVIDENCE_SCHEMA);
    assert.equal(report.artifact.version, lookupEvidenceModule.LOOKUP_EVIDENCE_SCHEMA_VERSION);
    assert.equal(report.state, 'structure_valid');
    assert.equal(report.checks.structure, 'verified');
    assert.equal(report.checks.contentIntegrity, 'not_checked');
    assert.equal(report.checks.contentIntegrityScope, 'not_applicable');
    assert.match(report.limitations.join(' '), /no embedded checksum or signature/iu);
    assert.match(report.limitations.join(' '), /manifest-entry identity/iu);

    let stdout = '';
    const strictCode = await runCli(['verify-artifact', '--json', '--strict-exit'], {
      stdout: { write(value) { stdout += value; } }, stderr: { write() {} },
      readArtifactInput: async () => JSON.stringify(evidence),
    });
    assert.equal(strictCode, EXIT_CODES.SUCCESS);
    assert.equal(JSON.parse(stdout).artifact.kind, 'lookup_evidence');
  });

  test('keeps one frozen strict schema-26 Lookup export readable after later schemas become current', async () => {
    const report = await verifyOfflineArtifact(await loadLookupEvidenceV26Fixture());
    assert.deepEqual(report.artifact, {
      kind: 'lookup_evidence',
      schema: lookupEvidenceModule.LOOKUP_EVIDENCE_SCHEMA,
      version: lookupEvidenceModule.V1_PUBLIC_LOOKUP_EVIDENCE_SCHEMA_VERSION,
    });
    assert.equal(report.state, 'structure_valid');
  });

  test('keeps the frozen published-v2 schema-27 Lookup export readable after schema 28 becomes current', async () => {
    const report = await verifyOfflineArtifact(await loadLookupEvidenceV27Fixture());
    assert.deepEqual(report.artifact, {
      kind: 'lookup_evidence',
      schema: lookupEvidenceModule.LOOKUP_EVIDENCE_SCHEMA,
      version: lookupEvidenceModule.PUBLISHED_V2_LOOKUP_EVIDENCE_SCHEMA_VERSION,
    });
    assert.equal(report.state, 'structure_valid');
    assert.equal(report.checks.structure, 'verified');
    assert.equal(report.checks.contentIntegrity, 'not_checked');
  });

  test('binds saved capability declarations to their source and recorded catalogue epoch', async () => {
    for (const reviewedAt of ['2026-07-31', '2026-08-15', '2026-10-14']) {
      const evidence = JSON.parse(await loadLookupEvidenceV27Fixture());
      const { rdap, whois } = evidence.sources;
      rdap.parsed.conformance = ['rdap_level_0', 'reliabilityAssessment'];
      evidence.analysis.registryInsights = lookupEvidenceModule.projectLookupEvidenceRegistryInsights(buildRegistryInsights({
        rdapParsed: rdap.parsed, rdapStatus: rdap.status, rdapFetchedAt: rdap.fetchedAt,
        whoisParsed: whois.parsed, whoisStatus: whois.status, whoisQueriedAt: whois.queriedAt,
      }, { version: 1, rdapCapabilityCatalogReviewedAt: reviewedAt }));
      const capabilities = evidence.analysis.registryInsights.rdapCapabilities;
      assert.equal(capabilities.registry.declarations[1].category, reviewedAt === '2026-10-14' ? 'operator' : 'unknown');
      const before = JSON.stringify(evidence);
      assert.equal((await verifyOfflineArtifact(before)).state, 'structure_valid');
      assert.equal(JSON.stringify(evidence), before);

      const mutations: readonly [string, (value: typeof capabilities) => void][] = [
        ['unknown inspection version', (value) => { value.registry.version = 2; }],
        ['mismatched review dates', (value) => { value.registrar.catalogReviewedAt = '2026-09-01'; }],
        ['unreviewed epoch', (value) => { value.registry.catalogReviewedAt = value.registrar.catalogReviewedAt = '9999-12-31'; }],
        ['invented source declaration', (value) => { value.registry.declarations[0].identifier = 'not_declared'; }],
        ['changed classification', (value) => { value.registry.declarations[1].category = 'standard'; }],
        ['changed label', (value) => { value.registry.declarations[0].label = 'Changed catalogue interpretation'; }],
      ];
      for (const [label, mutate] of mutations) {
        const forged = structuredClone(evidence);
        mutate(forged.analysis.registryInsights.rdapCapabilities);
        await assert.rejects(verifyOfflineArtifact(JSON.stringify(forged)), /unsupported or malformed structure/iu, label);
      }
    }
  });

  test('accepts exact current homepage metadata while rejecting malformed and pre-homepage injection', async () => {
    const current = lookupEvidenceArtifact();
    const availability = (current.analysis as Record<string, Record<string, unknown>>).availability!;
    availability.pageIdentity = { status: 'success', publicationMetadata: pagePublicationMetadataFixture() };
    availability.http = { status: 'success', response: { deliveryMetadata: httpDeliveryMetadataFixture() } };
    const report = await verifyOfflineArtifact(JSON.stringify(current));
    assert.equal(report.artifact.version, lookupEvidenceModule.LOOKUP_EVIDENCE_SCHEMA_VERSION);

    const malformed = structuredClone(current);
    const malformedAvailability = (malformed.analysis as Record<string, Record<string, unknown>>).availability!;
    (((malformedAvailability.http as Record<string, unknown>).response as Record<string, unknown>).deliveryMetadata as Record<string, unknown>).version = 2;
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(malformed)),
      /Lookup evidence HTTP delivery metadata.*malformed structure/iu,
    );

    for (const family of ['page', 'http'] as const) {
      const unavailableParent = structuredClone(current);
      const unavailableAvailability = (unavailableParent.analysis as Record<string, Record<string, unknown>>).availability!;
      if (family === 'page') {
        (unavailableAvailability.pageIdentity as Record<string, unknown>).status = 'error';
      } else {
        (unavailableAvailability.http as Record<string, unknown>).status = 'error';
      }
      await assert.rejects(
        verifyOfflineArtifact(JSON.stringify(unavailableParent)),
        /(?:page publication|HTTP delivery) metadata source state/iu,
      );
    }

    const legacy = JSON.parse(await loadLookupEvidenceV26Fixture()) as Record<string, unknown>;
    const legacyAvailability = (legacy.analysis as Record<string, Record<string, unknown>>).availability!;
    legacyAvailability.pageIdentity = { publicationMetadata: pagePublicationMetadataFixture() };
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(legacy)),
      /Lookup evidence homepage metadata epoch.*malformed structure/iu,
    );
  });

  test('rejects malformed, over-bound, legacy, and future Lookup-evidence documents', async () => {
    const missingSource = structuredClone(lookupEvidenceArtifact());
    delete (missingSource.sources as Record<string, unknown>).whois;
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(missingSource)),
      /Lookup evidence sources.*malformed structure/iu,
    );

    const unexpected = structuredClone(lookupEvidenceArtifact());
    Reflect.set(unexpected, 'credential', 'must not be accepted');
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(unexpected)),
      /Lookup evidence.*malformed structure/iu,
    );

    const unknownSourceState = structuredClone(lookupEvidenceArtifact());
    (unknownSourceState.sources as Record<string, Record<string, unknown>>).whois!.status = 'pending';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(unknownSourceState)),
      /Lookup evidence WHOIS status.*malformed structure/iu,
    );

    const contradictorySourceState = structuredClone(lookupEvidenceArtifact());
    (contradictorySourceState.diagnostics as Record<string, Record<string, unknown>>).rdap!.status = 'unsupported';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(contradictorySourceState)),
      /Lookup evidence RDAP source state.*malformed structure/iu,
    );

    const privateAttemptField = structuredClone(lookupEvidenceArtifact());
    (privateAttemptField.sources as Record<string, Record<string, unknown>>).rdap!.attempts = [{
      endpoint: 'https://rdap.example.test/domain/example.test',
      transportSecurity: 'https', status: 200, outcome: 'success', detail: null, selected: true,
      authorization: 'Bearer private',
    }];
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(privateAttemptField)),
      /Lookup evidence RDAP attempt.*malformed structure/iu,
    );

    const secretBearingAttemptUrl = structuredClone(lookupEvidenceArtifact());
    (secretBearingAttemptUrl.sources as Record<string, Record<string, unknown>>).rdap!.attempts = [{
      endpoint: 'https://rdap.example.test/domain/example.test?token=private',
      transportSecurity: 'https', status: 200, outcome: 'success', detail: null, selected: true,
    }];
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(secretBearingAttemptUrl)),
      /Lookup evidence RDAP attempt 1 endpoint.*malformed structure/iu,
    );

    const privateDiagnosticField = structuredClone(lookupEvidenceArtifact());
    const privateDiagnosticRdap = (privateDiagnosticField.diagnostics as Record<string, Record<string, unknown>>).rdap!;
    privateDiagnosticRdap.authorization = 'Bearer private';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(privateDiagnosticField)),
      /Lookup evidence RDAP diagnostics.*malformed structure/iu,
    );

    const secretDiagnosticEndpoint = structuredClone(lookupEvidenceArtifact());
    (secretDiagnosticEndpoint.diagnostics as Record<string, Record<string, unknown>>).rdap!.endpoint = 'https://rdap.example.test/domain/example.test?token=private';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(secretDiagnosticEndpoint)),
      /Lookup evidence RDAP diagnostic endpoint.*malformed structure/iu,
    );

    const secretMainEndpoint = structuredClone(lookupEvidenceArtifact());
    (secretMainEndpoint.sources as Record<string, Record<string, unknown>>).rdap!.endpoint = 'https://rdap.example.test/domain/example.test?token=private';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(secretMainEndpoint)),
      /Lookup evidence RDAP endpoint.*malformed structure/iu,
    );

    for (const branch of ['availability', 'idn', 'registryInsights', 'registrarPublicationComparison'] as const) {
      const privateAnalysis = structuredClone(lookupEvidenceArtifact());
      const analysis = privateAnalysis.analysis as Record<string, Record<string, unknown>>;
      const target = analysis[branch] || (analysis[branch] = {});
      target.sessionToken = 'must-not-be-accepted';
      await assert.rejects(
        verifyOfflineArtifact(JSON.stringify(privateAnalysis)),
        /Lookup evidence.*malformed structure/iu,
      );
    }

    const compositePrivateAnalysis = structuredClone(lookupEvidenceArtifact());
    const compositeAvailability = (compositePrivateAnalysis.analysis as Record<string, Record<string, unknown>>).availability!;
    compositeAvailability.http = {
      sessionCookie: 'session=private',
      authorizationHeader: 'Bearer private',
      password: 'private',
      xApiKey: 'private',
    };
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(compositePrivateAnalysis)),
      /Lookup evidence availability analysis.*malformed structure/iu,
    );

    for (const field of [
      'authHeader', 'sessionKey', 'passwordValue', 'credentialSurfaceSecret', 'unknownExtension',
    ]) {
      const nestedAvailabilityExtension = structuredClone(lookupEvidenceArtifact());
      const availability = (nestedAvailabilityExtension.analysis as Record<string, Record<string, unknown>>).availability!;
      availability.http = { status: 'success', [field]: 'unreviewed-value' };
      await assert.rejects(
        verifyOfflineArtifact(JSON.stringify(nestedAvailabilityExtension)),
        /Lookup evidence availability analysis.*malformed structure/iu,
      );
    }

    const submittedUrl = structuredClone(lookupEvidenceArtifact());
    (submittedUrl.query as Record<string, unknown>).submitted = 'https://example.test/private/path?token=private#fragment';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(submittedUrl)),
      /Lookup evidence query.*malformed structure/iu,
    );

    const unknownRegistryInsight = structuredClone(lookupEvidenceArtifact());
    (unknownRegistryInsight.analysis as Record<string, Record<string, unknown>>).registryInsights!.unknownExtension = 'self-asserted';
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(unknownRegistryInsight)),
      /registry insight derivation.*malformed structure/iu,
    );

    const privateWhoisHopField = structuredClone(lookupEvidenceArtifact());
    (privateWhoisHopField.sources as Record<string, Record<string, unknown>>).whois!.chain = [{
      server: 'whois.example.test', address: null, queriedAt: null, queryProfile: null,
      responseEncoding: null, status: 'unknown', detail: null, cookie: 'private',
    }];
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(privateWhoisHopField)),
      /Lookup evidence WHOIS chain item.*malformed structure/iu,
    );

    const unavailableNetworkPublication = structuredClone(lookupEvidenceArtifact());
    (unavailableNetworkPublication.sources as Record<string, unknown>).network = {
      contextVersion: 1, version: 1, status: 'unsupported', observedAt: null,
      scanMode: null, source: null, durationMs: null, complete: true, truncated: false,
      limitations: [], diagnostics: null, detail: null,
      endpoint: { address: '192.0.2.10', family: 4, selectedFrom: 'dns_a' },
      rdap: null, network: null,
    };
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(unavailableNetworkPublication)),
      /Lookup evidence unavailable network publication.*malformed structure/iu,
    );

    const unavailablePtrPublication = structuredClone(lookupEvidenceArtifact());
    (unavailablePtrPublication.sources as Record<string, unknown>).reverseDns = {
      version: 1, status: 'unsupported', observedAt: null, scanMode: null,
      source: 'reverse_dns', durationMs: null, complete: false, truncated: false,
      limitations: [], diagnostics: null, records: { ptr: ['injected.example.test'] },
    };
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(unavailablePtrPublication)),
      /Lookup evidence reverse DNS unavailable records.*malformed structure/iu,
    );

    const injectedComparison = structuredClone(lookupEvidenceArtifact());
    const comparison = (injectedComparison.analysis as Record<string, Record<string, unknown>>).registryComparison!;
    comparison.fields = [{
      label: 'Registrar', status: 'rdap_only', rdapState: 'value', whoisState: 'unavailable',
      rdapDisplay: 'Injected Registrar', whoisDisplay: 'Source skipped',
    }];
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(injectedComparison)),
      /registry comparison derivation.*malformed structure/iu,
    );

    const injectedDisclosure = structuredClone(lookupEvidenceArtifact());
    const insights = (injectedDisclosure.analysis as Record<string, Record<string, unknown>>).registryInsights!;
    (insights.contactDisclosure as Record<string, Record<string, unknown>>).whois = {
      source: 'whois', state: 'public', detail: 'Injected positive source claim.',
    };
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(injectedDisclosure)),
      /registry insight derivation.*malformed structure/iu,
    );

    const impossibleSslbl = structuredClone(lookupEvidenceArtifact());
    (impossibleSslbl.sources as Record<string, unknown>).sslbl = {
      sslblVersion: 1,
      source: 'sslbl',
      status: 'success',
      verdict: 'inconclusive',
      complete: true,
      observedAt: '2026-07-15T00:00:00.000Z',
      fingerprintSha1: 'a'.repeat(40),
      referenceUrl: 'https://other.example.test/ssl-certificates/sha1/value/',
      snapshot: { sourceUpdatedAt: null, generatedAt: null, ageSeconds: null, entryCount: null, digestSha256: null },
      detail: null,
      limitations: [],
    };
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(impossibleSslbl)),
      /Lookup evidence SSLBL (?:state|reference).*malformed structure/iu,
    );

    const oversizedArray = structuredClone(lookupEvidenceArtifact());
    (oversizedArray.analysis as Record<string, unknown>).privateValues = Array.from({ length: 10_001 }, () => null);
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(oversizedArray)),
      /(?:Lookup evidence portable bounds.*malformed structure|container with more than 10000 items)/iu,
    );

    const overDepth = structuredClone(lookupEvidenceArtifact());
    let nested: Record<string, unknown> = {};
    (overDepth.analysis as Record<string, unknown>).availability = nested;
    for (let depth = 0; depth < 25; depth += 1) {
      nested.next = {};
      nested = nested.next as Record<string, unknown>;
    }
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(overDepth)),
      /Lookup evidence portable bounds.*malformed structure/iu,
    );

    const overBytes = structuredClone(lookupEvidenceArtifact());
    (overBytes.analysis as Record<string, Record<string, unknown>>).availability = {
      padding: Array.from({ length: 5_500 }, () => 'x'.repeat(1_000)),
    };
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(overBytes)),
      /limited to 5 MiB/iu,
    );

    for (const schemaVersion of [lookupEvidenceModule.V1_PUBLIC_LOOKUP_EVIDENCE_SCHEMA_VERSION - 1, lookupEvidenceModule.LOOKUP_EVIDENCE_SCHEMA_VERSION + 1]) {
      const unsupported = { ...lookupEvidenceArtifact(), schemaVersion };
      await assert.rejects(
        verifyOfflineArtifact(JSON.stringify(unsupported)),
        /Lookup-evidence document version is not supported/iu,
      );
    }
  });

  test('accepts complete no-data network observations and rejects diagnostic/source contradictions', async () => {
    const artifact = structuredClone(lookupEvidenceArtifact());
    const diagnostics = artifact.diagnostics as Record<string, unknown>;
    diagnostics.reverseDns = {
      status: 'not_found', observedAt: '2026-07-15T00:00:00.000Z', complete: true, truncated: false,
    };
    diagnostics.network = {
      status: 'not_found', address: null, family: null, addressSource: null,
      endpoint: null, transportSecurity: null, httpStatus: null, fetchedAt: null, attempts: [],
    };
    const sources = artifact.sources as Record<string, unknown>;
    sources.reverseDns = {
      version: 1, status: 'not_found', observedAt: '2026-07-15T00:00:00.000Z',
      scanMode: 'deep', source: 'reverse_dns', durationMs: 1, complete: true,
      truncated: false, limitations: [], diagnostics: null, records: { ptr: [] },
    };
    sources.network = {
      contextVersion: 1, version: 1, status: 'not_found', observedAt: '2026-07-15T00:00:00.000Z',
      scanMode: 'deep', source: 'ip_rdap', durationMs: 1, complete: true,
      truncated: false, limitations: [], diagnostics: null, detail: 'No matching network object was published.',
      endpoint: null, rdap: null, network: null,
    };

    const report = await verifyOfflineArtifact(JSON.stringify(artifact));
    assert.equal(report.state, 'structure_valid');

    (sources.reverseDns as Record<string, unknown>).complete = false;
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(artifact)),
      /Lookup evidence reverse DNS completeness.*malformed structure/iu,
    );
  });

  test('reports whole-capsule assurance and detects changed metadata or embedded projections', async () => {
    const capsule = await buildCurrentCapsule();
    const report = await verifyOfflineArtifact(JSON.stringify(capsule));
    assert.equal(report.artifact.kind, 'investigation_capsule');
    assert.equal(report.state, 'verified');
    assert.equal(report.checks.contentIntegrity, 'verified');
    assert.equal(report.checks.contentIntegrityScope, 'whole_artifact');
    assert.match(report.limitations.join(' '), /whole capsule/iu);
    await assert.rejects(verifyOfflineArtifact(JSON.stringify({
      ...capsule,
      generatedAt: '2026-08-04T02:00:00.000Z',
    })), /integrity checks/iu);
    await assert.rejects(verifyOfflineArtifact(JSON.stringify({
      ...capsule,
      graphSnapshot: { ...capsule.graphSnapshot, nodes: [{ ...capsule.graphSnapshot.nodes[0]!, detail: 'Changed retained description' }] },
    })), /embedded projection integrity/u);

    const strictCode = await runCli(['verify-artifact', '--json', '--strict-exit'], {
      stdout: { write() {} }, stderr: { write() {} },
      readArtifactInput: async () => JSON.stringify(capsule),
    });
    assert.equal(strictCode, EXIT_CODES.SUCCESS);
  });

  test('rejects malformed current Decision Fact projections after recomputed integrity', async () => {
    const mutations: readonly Readonly<{
      label: string;
      mutate(brief: Record<string, unknown>): void;
    }>[] = [
      {
        label: 'projection version',
        mutate: (brief) => { record(brief.decisionFacts).version = 2; },
      },
      {
        label: 'projection total',
        mutate: (brief) => { record(brief.decisionFacts).total = 2; },
      },
      {
        label: 'projection displayed count',
        mutate: (brief) => { record(brief.decisionFacts).displayed = 0; },
      },
      {
        label: 'projection state count',
        mutate: (brief) => { record(brief.decisionFacts).contradictory = 0; },
      },
      {
        label: 'fact version',
        mutate: (brief) => { currentProjectedFact(brief).version = 2; },
      },
      {
        label: 'fact identifier',
        mutate: (brief) => { currentProjectedFact(brief).id = 'invalid identifier'; },
      },
      {
        label: 'fact evidence state',
        mutate: (brief) => { currentProjectedFact(brief).evidenceState = 'complete'; },
      },
      {
        label: 'fact completeness',
        mutate: (brief) => { currentProjectedFact(brief).completeness = 'complete'; },
      },
      {
        label: 'dependency linkage',
        mutate: (brief) => { items(currentProjectedFact(brief).dependencies)[0] = 'unlinked-source'; },
      },
      {
        label: 'dependency count',
        mutate: (brief) => { record(currentProjectedFact(brief).dependencies).total = 3; },
      },
      {
        label: 'collection item count',
        mutate: (brief) => {
          const fact = currentProjectedFact(brief);
          for (const value of [fact.dependencies, fact.sources]) {
            const collection = record(value);
            collection.displayed = 1;
            collection.omitted = 1;
          }
        },
      },
      {
        label: 'source-reference ordering',
        mutate: (brief) => { items(currentProjectedFact(brief).sourceReferences).reverse(); },
      },
      {
        label: 'source ordering',
        mutate: (brief) => { items(currentProjectedFact(brief).sources).reverse(); },
      },
      {
        label: 'source provenance',
        mutate: (brief) => { record(items(currentProjectedFact(brief).sources)[0]).provenance = 'unknown'; },
      },
      {
        label: 'source observation time',
        mutate: (brief) => { record(items(currentProjectedFact(brief).sources)[0]).observedAt = 'not-a-time'; },
      },
      {
        label: 'source-reference count',
        mutate: (brief) => {
          record(record(items(currentProjectedFact(brief).sources)[0]).references).displayed = 0;
        },
      },
      {
        label: 'contradiction ordering',
        mutate: (brief) => { items(currentProjectedFact(brief).contradictions).reverse(); },
      },
      {
        label: 'safe-action ordering',
        mutate: (brief) => { items(currentProjectedFact(brief).safeNextActions).reverse(); },
      },
      {
        label: 'safe-action destination',
        mutate: (brief) => {
          record(items(currentProjectedFact(brief).safeNextActions)[0]).href = 'https://outside.example/path';
        },
      },
    ];

    for (const { label, mutate } of mutations) {
      const brief = structuredClone(currentCapsuleBrief()) as unknown as Record<string, unknown>;
      mutate(brief);
      const capsule = await buildCurrentCapsule(brief as unknown as LookupInvestigationBrief);
      await assert.rejects(
        verifyOfflineArtifact(JSON.stringify(capsule)),
        /unsupported or malformed structure/iu,
        label,
      );
    }
  });

  test('validates non-empty public brief facts, decisions, and actions', async () => {
    const fixture = JSON.parse(await readFile(
      new URL('./fixtures/investigation-capsule-v2.json', import.meta.url),
      'utf8',
    )) as Record<string, unknown>;
    const brief = record(fixture.investigationBrief);
    brief.verifiedFacts = [{
      label: 'Registration evidence',
      value: 'Observed',
      detail: 'A bounded registry observation was retained.',
      provenance: {
        sources: ['Registry observation'],
        observedAt: CAPSULE_OBSERVED_AT,
        fieldFamilies: ['registration'],
        normalization: 'Canonical domain fields only.',
        completeness: 'Partial evidence.',
        limitations: ['The source omitted some fields.'],
        conflicts: [],
        decisionImpact: 'Review the source limitation.',
      },
    }];
    brief.contradictions = [{
      id: 'source-conflict',
      state: 'conflict',
      importance: 'high',
      title: 'Sources disagree',
      detail: 'The retained observations require reconciliation.',
      sources: ['DNS observation', 'Registry observation'],
      href: '#registry-evidence',
    }];
    brief.unknowns = [{
      id: 'control-unknown',
      state: 'uncertain',
      importance: 'medium',
      title: 'Control is unknown',
      detail: 'The bounded evidence does not establish control.',
      sources: ['Registry observation'],
      href: '#registry-evidence',
    }];
    brief.nextActions = [{
      id: 'review-registration',
      label: 'Review registration evidence',
      reason: 'Resolve the source disagreement.',
      expectedOutcome: 'Record the reconciled observation.',
      href: '#registry-evidence',
      priority: 'high',
    }];
    const capsule = await resignCapsule(fixture);
    const report = await verifyOfflineArtifact(JSON.stringify(capsule));
    assert.equal(report.state, 'verified');

    for (const mutate of [
      (value: Record<string, unknown>) => { record((record(value.investigationBrief).verifiedFacts as unknown[])[0]).label = ''; },
      (value: Record<string, unknown>) => { record((record(value.investigationBrief).contradictions as unknown[])[0]).state = 'resolved'; },
      (value: Record<string, unknown>) => { record((record(value.investigationBrief).unknowns as unknown[])[0]).href = 'https://outside.example/path'; },
      (value: Record<string, unknown>) => { record((record(value.investigationBrief).nextActions as unknown[])[0]).priority = 'urgent'; },
    ]) {
      const malformed = structuredClone(capsule);
      mutate(malformed);
      await assert.rejects(
        verifyOfflineArtifact(JSON.stringify(await resignCapsule(malformed))),
        /unsupported or malformed structure/iu,
      );
    }
  });

  test('rejects unsupported, malformed, and oversized input', async () => {
    await assert.rejects(verifyOfflineArtifact('{'), /not valid JSON/iu);
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify({ schema: 'whoisleuth.unknown', version: 1 })),
      /not supported/iu,
    );
    await assert.rejects(
      verifyOfflineArtifact('x'.repeat(MAX_OFFLINE_ARTIFACT_BYTES + 1)),
      /between 1 byte/iu,
    );
    await assert.rejects(
      verifyOfflineArtifact('{"schema":"whoisleuth.bulk-review-manifest","schema":"whoisleuth.bulk-review-manifest","version":1}'),
      /duplicate object key/iu,
    );
    await assert.rejects(
      verifyOfflineArtifact(`${'{"nested":'.repeat(50)}null${'}'.repeat(50)}`),
      /nesting limit/iu,
    );
  });

  test('rejects recomputed content-free digest envelopes at supported version edges', async () => {
    const unsigned = { schema: BULK_REVIEW_MANIFEST_SCHEMA, version: BULK_REVIEW_MANIFEST_VERSION };
    await assert.rejects(verifyOfflineArtifact(JSON.stringify({
      ...unsigned,
      integrity: {
        algorithm: 'SHA-256',
        canonicalization: 'sorted-json-v2',
        digestSha256: await sha256ArtifactDigestV2(unsigned),
      },
    })), /unsupported or malformed structure/iu);

    for (const schemaVersion of [PUBLIC_CASE_RESPONSE_PACKET_VERSION, CASE_RESPONSE_PACKET_VERSION]) {
      const packetUnsigned = { schema: CASE_RESPONSE_PACKET_SCHEMA, schemaVersion };
      await assert.rejects(verifyOfflineArtifact(JSON.stringify({
        ...packetUnsigned,
        integrity: {
          algorithm: 'SHA-256', canonicalization: 'sorted-json-v2', scope: 'packet excluding integrity',
          digestSha256: (await sha256ArtifactDigestV2(packetUnsigned)).slice('sha256:'.length),
        },
      })), /unsupported or malformed structure/iu);
    }
    for (const schemaVersion of [PUBLIC_INVESTIGATION_CAPSULE_VERSION, INVESTIGATION_CAPSULE_VERSION]) {
      await assert.rejects(verifyOfflineArtifact(JSON.stringify({
        schema: INVESTIGATION_CAPSULE_SCHEMA, schemaVersion,
        integrity: { algorithm: 'SHA-256', canonicalization: 'sorted-json-v2', scope: 'capsule excluding integrity', briefDigest: `sha256:${'0'.repeat(64)}`, graphDigest: `sha256:${'0'.repeat(64)}`, analystRecordsDigest: null, digestSha256: `sha256:${'0'.repeat(64)}` },
      })), /unsupported or malformed structure/iu);
    }
  });

  test('rejects retired response packets and verifies the current packet with the exact review binding', async () => {
    const { retired } = await unsupportedCaseContracts();
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(retired.responsePacket)),
      /version 5 is retired.*no data was changed/iu,
    );

    const caseRecord = createCase({
      domain: 'review-binding.example',
      status: 'escalated',
      disposition: 'confirmed_abuse',
      evidence: { availability: 'registered', capturedAt: '2026-07-15T00:00:00.000Z' },
      action: {
        recipient: 'Reserved response desk', type: 'registrar_report',
        contactSource: 'fixture_registry', routeObservedAt: '2026-07-15T00:00:00.000Z',
      },
    }, '2026-07-15T00:00:00.000Z');
    const packet = (await buildCaseResponsePacket(caseRecord, {
      actionId: caseRecord.actions[0]!.id,
      category: 'Reserved review',
      affectedParty: 'Reserved service',
      abusiveUrls: ['https://review-binding.example/review'],
      observedHarm: 'A reserved synthetic observation.',
      observedAt: '2026-07-15T00:00:00.000Z',
      artefactReferences: [{
        id: 'capture-one', label: 'Capture metadata', mediaType: 'image/png',
        capturedAt: '2026-07-15T00:00:00.000Z', source: 'analyst capture',
        digestSha256: 'a'.repeat(64), byteLength: 1024,
      }],
    }, '2026-07-15T01:00:00.000Z')).json;
    const raw = JSON.stringify(packet);
    const manifest = await buildInvestigationManifest({
      workflow: 'response packet review', configurationDigestSha256: null, artifacts: [{ content: raw }],
    }, '2026-07-15T02:00:00.000Z', WHOISLEUTH_APPLICATION_VERSION);
    const verified = await verifyOfflineArtifact(raw, {
      manifest: { raw: JSON.stringify(manifest), entryId: 'artifact-1' },
      onVerifiedPacketReferences(references) {
        const reference = references?.[0];
        assert.ok(reference);
        assert.equal(reference.label, 'Capture metadata');
        reference.label = 'Local review label';
      },
    });
    assert.equal(verified.state, 'verified');
    assert.equal(verified.artifact.version, CASE_RESPONSE_PACKET_VERSION);
    assert.equal(verified.manifestIdentity?.state, 'identity_verified');

    const rebound = await rebindCaseResponseReview(structuredClone(packet) as unknown as Record<string, unknown>);
    assert.equal((await verifyOfflineArtifact(JSON.stringify(await resignCaseResponsePacket(rebound)))).state, 'verified');

    const forged = structuredClone(packet) as unknown as Record<string, unknown>;
    const authorisation = forged.authorisation as Record<string, unknown>;
    authorisation.reviewedInputDigestSha256 = 'f'.repeat(64);
    authorisation.suppliedReviewDigestSha256 = 'f'.repeat(64);
    authorisation.digestMatches = true;
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await resignCaseResponsePacket(forged))),
      /case-response .*unsupported or malformed structure/iu,
    );
  });

  test('rejects contradictory selected-action routes after valid digest rebinding', async (t) => {
    const at = '2026-07-15T00:00:00.000Z';
    const record = createCase({
      domain: 'route-binding.example',
      evidence: { availability: 'registered', capturedAt: at },
      action: { type: 'registrar_report', recipient: 'Reserved response desk',
        contactSource: 'fixture_registry', routeObservedAt: at },
    }, at);
    const packet = (await buildCaseResponsePacket(record, {
      actionId: record.actions[0]!.id, category: 'Reserved review', affectedParty: 'Reserved service',
      abusiveUrls: ['https://route-binding.example/review'], observedHarm: 'Synthetic observation', observedAt: at,
    }, '2026-07-15T01:00:00.000Z')).json;
    const original = JSON.stringify(packet);
    const rebound = await rebindCaseResponseReview(structuredClone(packet) as unknown as Record<string, unknown>);
    assert.equal((await verifyOfflineArtifact(JSON.stringify(await resignCaseResponsePacket(rebound)))).state, 'verified');

    for (const [field, value] of [
      ['contactSource', 'different_provenance'],
      ['recipient', 'Other reserved response desk'],
      ['routeObservedAt', '2026-07-14T00:00:00.000Z'],
      ['routeReviewAfter', '2026-07-16T00:00:00.000Z'],
      ['type', 'network_hosting_report'],
    ] as const) await t.test(field, async () => {
      const forged = structuredClone(packet) as unknown as Record<string, unknown>;
      (forged.escalationHistory as Record<string, unknown>[])[0]![field] = value;
      await rebindCaseResponseReview(forged);
      await assert.rejects(verifyOfflineArtifact(JSON.stringify(await resignCaseResponsePacket(forged))),
        /recipient route must match its selected action/u);
    });
    assert.equal(JSON.stringify(packet), original);
  });

  test('reconstructs the current provider lifecycle projection instead of trusting a re-signed summary', async () => {
    const base = createCase({
      domain: 'provider-lifecycle.example',
      status: 'escalated',
      disposition: 'confirmed_abuse',
      evidence: { availability: 'registered', capturedAt: '2026-07-15T00:00:00.000Z' },
      action: {
        recipient: 'Reserved response desk', type: 'registrar_report',
        contactSource: 'fixture_registry', routeObservedAt: '2026-07-15T00:00:00.000Z',
      },
    }, '2026-07-15T00:00:00.000Z');
    const actionId = base.actions[0]!.id;
    let actions = base.actions;
    for (const [index, nextState] of (['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const).entries()) {
      actions = appendCaseActionTransition(actions, actionId, { nextState, sourceClass: 'analyst' },
        new Date(Date.parse('2026-07-15T00:00:00.000Z') + (index + 1) * 60_000).toISOString());
    }
    actions = appendCaseActionTransition(actions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider', providerOutcome: 'provider_reports_resolved',
      outcomeDetail: 'The provider reported resolution.', provenance: 'provider_reported_resolution',
    }, '2026-07-15T01:00:00.000Z');
    actions = appendCaseActionTransition(actions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider',
      outcomeDetail: 'A later response supplied procedural detail only.', provenance: 'provider_detail_only',
    }, '2026-07-15T01:30:00.000Z');
    const packet = (await buildCaseResponsePacket({ ...base, actions, updatedAt: '2026-07-15T01:30:00.000Z' }, {
      actionId,
      category: 'Reserved review',
      affectedParty: 'Reserved service',
      abusiveUrls: ['https://provider-lifecycle.example/review'],
      observedHarm: 'A reserved synthetic observation.',
      observedAt: '2026-07-15T00:00:00.000Z',
    }, '2026-07-15T02:00:00.000Z')).json;
    const verified = await verifyOfflineArtifact(JSON.stringify(packet));
    assert.equal(verified.state, 'verified');
    assert.equal(packet.escalationHistory[0]?.providerOutcome, 'provider_reports_resolved');

    const forged = structuredClone(packet) as unknown as Record<string, unknown>;
    const lifecycle = forged.responseLifecycle as Record<string, unknown>;
    const latest = lifecycle.latestProviderOutcome as Record<string, unknown>;
    latest.outcome = 'duplicate';
    await rebindCaseResponseReview(forged);
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await resignCaseResponsePacket(forged))),
      /case-response .*unsupported or malformed structure/iu,
    );
  });

  test('accepts explicit bounded packet action omissions only with conservative provider timing', async () => {
    const base = createCase({
      domain: 'bounded-packet-actions.example',
      status: 'reviewing',
      disposition: 'suspicious',
      evidence: { availability: 'registered', capturedAt: '2026-07-15T00:00:00.000Z' },
    }, '2026-07-15T00:00:00.000Z');
    let actions = base.actions;
    let originActionId: string | null = null;
    for (let index = 0; index <= MAX_RESPONSE_ACTION_HISTORY; index += 1) {
      actions = appendCaseAction(actions, {
        recipient: `Bounded local reviewer ${index}`,
        originActionId,
      },
        new Date(Date.parse('2026-07-15T00:00:00.000Z') + index * 60_000).toISOString());
      originActionId = actions.at(-1)!.id;
    }
    const packet = (await buildCaseResponsePacket({ ...base, actions }, {
      actionId: originActionId,
      category: 'Reserved review', affectedParty: 'Reserved service',
      abusiveUrls: ['https://bounded-packet-actions.example/review'],
      observedHarm: 'A reserved synthetic observation.', observedAt: '2026-07-15T00:00:00.000Z',
    }, '2026-07-15T02:00:00.000Z')).json;
    assert.equal(packet.escalationHistoryOmitted, 1);
    assert.equal(packet.responseLifecycle.providerOutcomeState, 'ambiguous');
    assert.equal((await verifyOfflineArtifact(JSON.stringify(packet))).state, 'verified');

    const forged = structuredClone(packet) as unknown as Record<string, unknown>;
    (forged.responseLifecycle as Record<string, unknown>).providerOutcomeState = 'missing';
    await rebindCaseResponseReview(forged);
    await assert.rejects(
      verifyOfflineArtifact(JSON.stringify(await resignCaseResponsePacket(forged))),
      /case-response .*unsupported or malformed structure/iu,
    );
  });

  test('enforces current Case collection maxima before accepting a recomputed packet digest', async () => {
    const caseRecord = createCase({
      domain: 'bounded-response.example',
      status: 'escalated',
      disposition: 'confirmed_abuse',
      evidence: { availability: 'registered', capturedAt: '2026-07-15T00:00:00.000Z' },
      action: {
        type: 'registrar_report',
        recipient: 'c'.repeat(320),
        contactSource: 's'.repeat(80),
        routeObservedAt: '2026-07-15T00:00:00.000Z',
        contactLimitations: Array.from({ length: 8 }, (_, index) => `${String(index)}${'l'.repeat(239)}`),
      },
    }, '2026-07-15T00:00:00.000Z');
    const packet = (await buildCaseResponsePacket(caseRecord, {
      actionId: caseRecord.actions[0]!.id,
      category: 'Credential review',
      affectedParty: 'Example service',
      abusiveUrls: ['https://bounded-response.example/review'],
      observedHarm: 'A credential request was observed.',
      observedAt: '2026-07-15T00:00:00.000Z',
    }, '2026-07-15T01:00:00.000Z')).json;
    const verified = await verifyOfflineArtifact(JSON.stringify(packet));
    assert.equal(verified.state, 'verified');
    assert.equal(packet.contacts[0]?.contact.length, 320);
    assert.equal(packet.contacts[0]?.source.length, 80);
    assert.deepEqual(packet.contacts[0]?.limitations.map((item) => item.length), Array(8).fill(240));

    const overBoundMutations: Array<(value: Record<string, unknown>) => void> = [
      (value) => {
        const preflight = value.preflight as Record<string, unknown>;
        const summary = preflight.actionSummary as Record<string, unknown>;
        summary.total = MAX_CASE_ACTIONS + 1;
        summary.active = MAX_CASE_ACTIONS + 1;
      },
      (value) => { (value.provenance as Record<string, unknown>).evidencePinCount = MAX_CASE_EVIDENCE_PINS + 1; },
      (value) => { (value.provenance as Record<string, unknown>).decisionCount = MAX_CASE_DECISIONS + 1; },
      (value) => { (value.provenance as Record<string, unknown>).assertionCount = MAX_CASE_ASSERTIONS + 1; },
    ];
    for (const mutate of overBoundMutations) {
      const changed = structuredClone(packet) as unknown as Record<string, unknown>;
      mutate(changed);
      await assert.rejects(
        verifyOfflineArtifact(JSON.stringify(await resignCaseResponsePacket(changed))),
        /case-response .*unsupported or malformed structure/iu,
      );
    }

    const parityMutations: Array<(value: Record<string, unknown>) => void> = [
      (value) => { (value.profile as Record<string, unknown>).label = 'Changed profile label'; },
      (value) => {
        const urls = (value.incident as Record<string, unknown>).abusiveUrls as string[];
        urls[0] = 'https://bounded-response.example:443/review';
      },
      (value) => {
        const checks = ((value.preflight as Record<string, unknown>).checks as unknown[]);
        [checks[0], checks[1]] = [checks[1], checks[0]];
      },
      (value) => { ((value.provenance as Record<string, unknown>).observationAge as Record<string, unknown>).ageSeconds = 3_601; },
      (value) => {
        const contact = { kind: 'registrar', contact: 'abuse@example.test', source: 'fixture', limitations: [] };
        value.contacts = [contact, { ...contact, contact: 'ABUSE@EXAMPLE.TEST' }];
      },
      (value) => {
        const contact = ((value.contacts as Array<Record<string, unknown>>)[0]!);
        contact.limitations = Array.from({ length: 9 }, (_, index) => `limit-${index}`);
      },
      (value) => {
        const contact = ((value.contacts as Array<Record<string, unknown>>)[0]!);
        contact.limitations = ['l'.repeat(241)];
      },
      (value) => {
        const contact = ((value.contacts as Array<Record<string, unknown>>)[0]!);
        contact.freshness = 'stale';
      },
      (value) => {
        const rows = (value.readiness as Record<string, unknown>).rows as Array<Record<string, unknown>>;
        rows.find((row) => row.id === 'exact_url')!.requiredForAuthorisation = false;
      },
      (value) => {
        const rows = (value.readiness as Record<string, unknown>).rows as Array<Record<string, unknown>>;
        rows.find((row) => row.id === 'exact_url')!.state = 'partial';
      },
      (value) => {
        value.escalationHistory = [{
          type: 'unregistered_action', recipient: 'Fixture reviewer', contactSource: 'fixture', state: 'submitted',
          reference: null, outcome: null, createdAt: '2026-07-15T00:00:00.000Z', updatedAt: '2026-07-15T00:00:00.000Z',
        }];
      },
    ];
    for (const mutate of parityMutations) {
      const changed = structuredClone(packet) as unknown as Record<string, unknown>;
      mutate(changed);
      await assert.rejects(
        verifyOfflineArtifact(JSON.stringify(await resignCaseResponsePacket(changed))),
        /case-response .*unsupported or malformed structure/iu,
      );
    }
  });

  test('redacts attacker-selected domain-control field names at the offline verification boundary', async () => {
    const manifest = buildDomainControlManifest({
      schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA,
      version: 1,
      expiresAt: '2026-09-15T00:00:00.000Z',
      entries: [{ domain: 'bounded-control.example', nameservers: ['ns1.bounded-control.example'] }],
    }, '2026-07-15T00:00:00.000Z');
    const unknownKey = 'privateCredentialTokenMustNotAppear';
    const malformed = { ...manifest, [unknownKey]: true };
    let message = '';
    await assert.rejects(verifyOfflineArtifact(JSON.stringify(malformed)), (error: unknown) => {
      message = error instanceof Error ? error.message : String(error);
      return /domain control manifest.*unsupported or malformed structure/iu.test(message);
    });
    assert.doesNotMatch(message, new RegExp(unknownKey, 'u'));
  });

  test('offline readers identify invalid input without echoing private values or filenames', async () => {
    const oversized = 'x'.repeat(MAX_OFFLINE_ARTIFACT_BYTES + 1);
    for (const command of ['source-report', 'inspect-archive', 'interchange-report', 'verify-signature']) {
      for (const [input, problem] of [
        ['{"private":', /invalid JSON/u],
        ['{"private":1,"private":2}', /duplicate JSON key/u],
        ['["private"]', /structure or limits/u],
        [oversized, /structure or limits/u],
        // The interchange report deliberately summarises unknown schemas.
        ...(command === 'interchange-report' ? [] : [
          ['{"schema":"private","version":999}', /structure or limits|format, version/u] as const,
        ]),
      ] as const) {
        for (const flags of [[], ['--json']]) {
          let stdout = '', stderr = '';
          const code = await runCli([command, 'private.json', ...flags], {
            readArtifactInput: async () => input,
            readSourceReliabilityInput: async () => input,
            stdout: { write(value) { stdout += value; } },
            stderr: { write(value) { stderr += value; } },
          });
          assert.equal(code, EXIT_CODES.LOOKUP_FAILED, command);
          assert.equal(stdout, '');
          assert.match(stderr, problem, command);
          assert.doesNotMatch(stderr, /private|TypeError|[\r\x1b]/iu);
        }
      }
    }
  });

  test('reports a safe verification category in terminal and JSON modes without publishing input', async () => {
    const manifest = buildDomainControlManifest({
      schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA,
      version: 1,
      expiresAt: '2026-09-15T00:00:00.000Z',
      entries: [{ domain: 'private.example', nameservers: ['ns1.private.example'] }],
    }, '2026-07-15T00:00:00.000Z');
    const changed = { ...manifest, integrity: { ...manifest.integrity, digestSha256: `sha256:${'0'.repeat(64)}` } };
    for (const [input, problem] of [
      ['{"private":', /invalid JSON/u],
      ['{"private":1,"private":2}', /duplicate JSON key/u],
      ['{"schema":"private","version":999}', /unsupported schema or version/u],
      [JSON.stringify({ ...manifest, private: true }), /structure or limits/u],
      [JSON.stringify(changed), /integrity check failed/u],
    ] as const) {
      for (const flags of [[], ['--json', '--strict-exit']]) {
        let stdout = '', stderr = '';
        const code = await runCli(['verify-artifact', 'private.json', ...flags], {
          readArtifactInput: async () => input,
          stdout: { write(value) { stdout += value; } },
          stderr: { write(value) { stderr += value; } },
        });
        assert.equal(code, EXIT_CODES.LOOKUP_FAILED);
        assert.equal(stdout, '');
        assert.match(stderr, problem);
        assert.match(stderr, /^Artefact verification failed: [^\n]{1,270}\n$/u);
        assert.doesNotMatch(stderr, /private|sha256|TypeError|[\r\x1b]/iu);
      }
    }
  });

  test('runs through the CLI without exposing the passphrase or artifact contents', async () => {
    const archive = await buildWorkspaceArchive({}, {
      generatedAt: '2026-07-15T00:00:00.000Z',
    });
    const encrypted = await encryptWorkspaceArchive(archive, PASSPHRASE);
    let stdout = '';
    let stderr = '';
    const code = await runCli([
      'verify-artifact',
      'fixture.workspace.json',
      '--passphrase-file',
      'fixture.passphrase',
      '--json',
    ], {
      stdout: { write(value) { stdout += value; } },
      stderr: { write(value) { stderr += value; } },
      readArtifactInput: async () => JSON.stringify(encrypted),
      readPassphraseFile: async () => `${PASSPHRASE}\n`,
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(stderr, '');
    const report = JSON.parse(stdout);
    assert.equal(report.state, 'verified');
    assert.equal(report.checks.authenticatedEncryption, 'verified');
    assert.doesNotMatch(stdout, new RegExp(PASSPHRASE, 'u'));
    assert.equal(stdout.includes(encrypted.ciphertext.slice(0, 32)), false);

    const envelopeCode = await runCli(['verify-artifact', '--json', '--strict-exit'], {
      stdout: { write() {} }, stderr: { write() {} },
      readArtifactInput: async () => JSON.stringify(encrypted),
    });
    assert.equal(envelopeCode, EXIT_CODES.PARTIAL_FAILURE);
  });
});
