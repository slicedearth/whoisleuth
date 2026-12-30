import '../tools/browser-server-egress-guard.mts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  LOCAL_DATA_PLATFORM_EVALUATION_SCHEMA,
  LOCAL_DATA_PLATFORM_EVALUATION_VERSION,
  LOCAL_STORAGE_REFERENCE_BYTES,
  MAX_LOCAL_DATA_EVALUATION_CANDIDATES,
  MAX_LOCAL_DATA_EVALUATION_DETAIL_LENGTH,
  buildLocalDataPlatformEvaluation,
  formatLocalDataPlatformEvaluation,
  main,
  parseArguments,
} from '../tools/local-data-platform-evaluation.mts';
import { BROWSER_LOCAL_COLLECTIONS } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { BROWSER_LOCAL_COLLECTION_MANIFEST } from '../packages/contracts/browser-local-collection-manifest.mts';

const NOW = new Date('2026-07-22T00:00:00.000Z');
const DECLARED_BROWSER_STORE_BYTES = BROWSER_LOCAL_COLLECTIONS
  .reduce((total, definition) => total + definition.maximumBytes, 0);
const DISPLAYED_BROWSER_STORE_MIB = Math.round(100 * DECLARED_BROWSER_STORE_BYTES / (1024 * 1024)) / 100;

function capture() {
  let value = '';
  return { stream: { write(chunk: unknown) { value += String(chunk); } }, value: () => value };
}

describe('local data platform evaluation', () => {
  test('keeps the dependency-neutral manifest identical to live browser collection metadata', () => {
    assert.deepEqual(BROWSER_LOCAL_COLLECTIONS.map((definition) => ({
      id: definition.id,
      label: definition.label,
      schemaVersion: definition.schemaVersion,
      minimumReadableVersion: definition.minimumReadableVersion,
      acceptsUnversionedLegacy: definition.acceptsUnversionedLegacy,
      maximumBytes: definition.maximumBytes,
      maximumRecords: definition.maximumRecords,
      newerFormatCloses: definition.newerFormatCloses,
    })), BROWSER_LOCAL_COLLECTION_MANIFEST);
  });

  test('derives the aggregate ceiling from the owning browser-store constants', () => {
    const report = buildLocalDataPlatformEvaluation({ now: () => NOW });
    assert.equal(report.schema, LOCAL_DATA_PLATFORM_EVALUATION_SCHEMA);
    assert.equal(report.version, LOCAL_DATA_PLATFORM_EVALUATION_VERSION);
    assert.equal(report.generatedAt, NOW.toISOString());
    assert.equal(report.mode, 'offline_contract_evaluation');
    assert.equal(report.current.storeCount, BROWSER_LOCAL_COLLECTIONS.length);
    assert.equal(report.current.declaredMaximumBytes, DECLARED_BROWSER_STORE_BYTES);
    assert.equal(report.current.declaredMaximumMiB, DISPLAYED_BROWSER_STORE_MIB);
    assert.equal(report.current.localStorageReferenceBytes, LOCAL_STORAGE_REFERENCE_BYTES);
    const excess = Math.max(0, DECLARED_BROWSER_STORE_BYTES - LOCAL_STORAGE_REFERENCE_BYTES);
    assert.equal(report.current.exceedsReferenceByBytes, excess);
    assert.equal(report.current.exceedsReferenceByMiB, Math.round(100 * excess / (1024 * 1024)) / 100);
  });

  test('keeps the evaluation offline and does not inspect or change browser data', () => {
    const report = buildLocalDataPlatformEvaluation({ now: () => NOW });
    assert.deepEqual(report.boundaries, {
      networkRequests: 0,
      browserRecordsRead: 0,
      userDataRead: false,
      productionStorageChanged: false,
    });
    assert.equal(report.current.crossStoreTransactions, true);
    assert.equal(report.current.investigationSearchBuild, 'disposable_bounded_projection');
  });

  test('reports the dependency-free native provider as the approved production backend', () => {
    const report = buildLocalDataPlatformEvaluation({ now: () => NOW });
    assert.equal(report.decision.state, 'native_indexeddb_in_production');
    assert.equal(report.decision.recommendedCandidate, 'native_indexeddb');
    assert.equal(report.decision.migrationApproved, true);
    assert.deepEqual(report.decision.independentFutureWork, ['pwa', 'synchronization']);
    assert.ok(report.candidates.length <= MAX_LOCAL_DATA_EVALUATION_CANDIDATES);

    const native = report.candidates.find((candidate) => candidate.id === 'native_indexeddb');
    assert.deepEqual(native, {
      id: 'native_indexeddb',
      disposition: 'implemented',
      productionDependency: false,
      sameOriginLocal: true,
      supportsTransactions: true,
      supportsIndexedQueries: true,
      detail: 'The dependency-free native IndexedDB provider is the production browser-local storage backend.',
    });
    assert.equal(report.candidates.find((candidate) => candidate.id === 'indexeddb_wrapper')?.disposition, 'optional_later');
    assert.equal(report.candidates.find((candidate) => candidate.id === 'sqlite_wasm')?.disposition, 'defer');
    assert.equal(report.candidates.find((candidate) => candidate.id === 'localstorage')?.disposition, 'rollback_only');
  });

  test('retains bounded explanatory text and distinguishes measured thresholds from limitations', () => {
    const report = buildLocalDataPlatformEvaluation({ now: () => NOW });
    assert.equal(report.findings.find((finding) => finding.id === 'aggregate_capacity')?.status, 'threshold_met');
    assert.equal(report.findings.find((finding) => finding.id === 'queryability')?.status, 'threshold_met');
    assert.equal(report.findings.find((finding) => finding.id === 'privacy')?.status, 'preserve');
    assert.equal(report.findings.find((finding) => finding.id === 'offline')?.status, 'neutral');
    assert.ok([...report.findings, ...report.limitations].every((entry) => {
      const detail = typeof entry === 'string' ? entry : entry.detail;
      return detail.length > 0 && detail.length <= MAX_LOCAL_DATA_EVALUATION_DETAIL_LENGTH;
    }));
    assert.match(report.limitations.join(' '), /not a measurement of one user workspace/i);
    assert.match(report.limitations.join(' '), /quota and eviction behaviour vary/i);
  });

  test('is deterministic under injected time and exposes versioned JSON without user records', async () => {
    const first = buildLocalDataPlatformEvaluation({ now: () => NOW });
    const second = buildLocalDataPlatformEvaluation({ now: () => NOW });
    assert.deepEqual(second, first);
    const keys: string[] = [];
    JSON.stringify(first, (key, value) => {
      if (key) keys.push(key);
      return value;
    });
    assert.ok(keys.every((key) => !/^(?:notes?|registrant|password|session)$/iu.test(key)));

    const stdout = capture();
    const stderr = capture();
    assert.equal(await main(['--json'], { now: () => NOW, stdout: stdout.stream, stderr: stderr.stream }), 0);
    assert.equal(stderr.value(), '');
    assert.deepEqual(JSON.parse(stdout.value()), first);
  });

  test('formats a concise maintainer decision and rejects unsupported arguments', async () => {
    const report = buildLocalDataPlatformEvaluation({ now: () => NOW });
    const output = formatLocalDataPlatformEvaluation(report);
    assert.ok(output.includes(`${DISPLAYED_BROWSER_STORE_MIB} MiB across ${BROWSER_LOCAL_COLLECTIONS.length} stores`));
    assert.match(output, /native_indexeddb \(no production dependency\)/);
    assert.match(output, /Encrypted named workspaces are available/);

    assert.deepEqual(parseArguments([]), { json: false });
    assert.deepEqual(parseArguments(['--json']), { json: true });
    assert.throws(() => parseArguments(['--json', '--json']), /only once/);
    assert.throws(() => parseArguments(['--live']), /Unknown option/);

    const stderr = capture();
    assert.equal(await main(['--live'], { now: () => NOW, stdout: capture().stream, stderr: stderr.stream }), 2);
    assert.match(stderr.value(), /Unknown option/);
  });
});
