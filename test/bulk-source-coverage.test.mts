import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  classifyBulkSourceCoverage,
  describeBulkSourceCoverage,
  isExpectedUnsupportedBulkSource,
  limitedBulkSources,
} from '../frontend/src/lib/analysis/bulk-source-coverage.ts';
import { normalizeBulkSessionResult } from '../frontend/src/lib/analysis/bulk-session-model.ts';
import { fromBulkSessionResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { buildBulkPeerOutlierMatrix } from '../frontend/src/lib/analysis/bulk-peer-outliers.ts';
import { matchesBulkAdvancedFilters } from '../frontend/src/lib/analysis/bulk-triage.ts';

describe('authority-aware Bulk source coverage', () => {
  const unsupportedWhois = { source: 'whois', state: 'unsupported' };

  test('keeps a documented RDAP-only registry out of the limited classification', () => {
    const coverage = [
      { source: 'rdap', state: 'complete' },
      unsupportedWhois,
    ];
    assert.equal(isExpectedUnsupportedBulkSource('example.dev', unsupportedWhois), true);
    assert.equal(classifyBulkSourceCoverage('example.dev', coverage), 'complete');
    assert.deepEqual(limitedBulkSources('example.dev', coverage), []);
    assert.equal(
      describeBulkSourceCoverage('example.dev', unsupportedWhois),
      'WHOIS: unsupported (no IANA-published service)',
    );
  });

  test('keeps an unexpected unsupported source limited when the service is published', () => {
    const coverage = [
      { source: 'rdap', state: 'complete' },
      unsupportedWhois,
    ];
    assert.equal(isExpectedUnsupportedBulkSource('example.com', unsupportedWhois), false);
    assert.equal(classifyBulkSourceCoverage('example.com', coverage), 'limited');
    assert.deepEqual(limitedBulkSources('example.com', coverage), ['whois']);
  });

  test('preserves unavailable, partial and skipped interpretation boundaries', () => {
    assert.equal(classifyBulkSourceCoverage('example.dev', []), 'unrecorded');
    assert.deepEqual(limitedBulkSources('example.dev', [
      { source: 'dns', state: 'unavailable' },
      { source: 'rdap', state: 'partial' },
      { source: 'whois', state: 'skipped' },
    ]), ['dns', 'rdap']);
    assert.deepEqual(limitedBulkSources('example.dev', [
      { source: 'whois', state: 'skipped' },
    ]), []);
  });

  test('fails closed for malformed domains and bounded source entries', () => {
    assert.equal(classifyBulkSourceCoverage('not a domain', [unsupportedWhois]), 'limited');
    assert.equal(classifyBulkSourceCoverage('example.dev', [{ source: 'whois', state: 'error' }]), 'limited');
    assert.equal(classifyBulkSourceCoverage('example.dev', [{ source: '\u0000whois', state: 'unsupported' }]), 'unrecorded');
  });
});

describe('completed source outcomes in saved Bulk rows', () => {
  /** A saved row read back through the real session reader. */
  const saved = (domain: string, sourceCoverage?: readonly Readonly<{ source: string; state: string }>[]) => {
    const row = normalizeBulkSessionResult({ domain, status: 'complete', scanDepth: 'fast',
      profileContext: { sourceState: 'unavailable', activeProfileId: null, profileUpdatedAt: null, limitation: 'Profile unavailable.' },
      ...(sourceCoverage ? { sourceCoverage: sourceCoverage.map(item => ({ ...item, observedAt: null })) } : {}) });
    assert.ok(row, domain);
    return row;
  };
  const cases: [string, ReturnType<typeof saved>, string][] = [
    ['all skipped', saved('skipped.example.com', [{ source: 'rdap', state: 'skipped' }, { source: 'dns', state: 'skipped' }]), 'unrecorded'],
    ['completed with an optional skip', saved('complete.example.com', [{ source: 'rdap', state: 'complete' }, { source: 'whois', state: 'skipped' }]), 'complete'],
    ['explicit not_found for its source', saved('notfound.example.com', [{ source: 'rdap', state: 'not_found' }, { source: 'dns', state: 'skipped' }]), 'complete'],
    ['only an expected unpublished protocol', saved('expected.example.dev', [{ source: 'whois', state: 'unsupported' }, { source: 'dns', state: 'skipped' }]), 'unrecorded'],
    ['expected unpublished protocol beside a completed source', saved('rdaponly.example.dev', [{ source: 'rdap', state: 'complete' }, { source: 'whois', state: 'unsupported' }]), 'complete'],
    ['unexpected unsupported protocol', saved('limited.example.com', [{ source: 'rdap', state: 'complete' }, { source: 'whois', state: 'unsupported' }]), 'limited'],
    ['unavailable source', saved('unavailable.example.com', [{ source: 'dns', state: 'unavailable' }]), 'limited'],
    ['historical row without source diagnostics', saved('historical.example.com'), 'unrecorded'],
  ];

  test('requires a completed outcome for the complete group, without making skips limited', () => {
    for (const [name, row, expected] of cases) {
      assert.equal(classifyBulkSourceCoverage(row.domain, row.sourceCoverage), expected, name);
      if (expected !== 'limited') assert.deepEqual(limitedBulkSources(row.domain, row.sourceCoverage), [], name);
    }
    // The saved source rows themselves are unchanged.
    assert.deepEqual(cases[0]![1].sourceCoverage.map(item => item.state), ['skipped', 'skipped']);
  });

  test('the complete filter and peer coverage take nothing complete from skipped-only history', () => {
    const triage = (row: ReturnType<typeof saved>) => ({ domain: row.domain, sourceCoverage: row.sourceCoverage, createdDate: null, hasMx: null,
      lifecycle: null, registrar: '', caseDisposition: '', mutationTypes: [] }) as unknown as Parameters<typeof matchesBulkAdvancedFilters>[0];
    const filters = { mutation: '', source: '', lifecycle: '', age: '', mail: '', registrar: '', caseDisposition: '' } as unknown as Parameters<typeof matchesBulkAdvancedFilters>[1];
    const skipped = cases[0]![1];
    assert.equal(matchesBulkAdvancedFilters(triage(skipped), { ...filters, source: 'complete' }, Date.parse('2026-09-01T00:00:00Z')), false);
    assert.equal(matchesBulkAdvancedFilters(triage(skipped), { ...filters, source: 'unrecorded' }, Date.parse('2026-09-01T00:00:00Z')), true);
    // Peer comparison: skipped-only history contributes no "complete" source-coverage observation.
    const cohort = (state: string) => Array.from({ length: 8 }, (_, index) => fromBulkSessionResult(saved(`peer-${state}-${index}.example.com`,
      [{ source: 'rdap', state }, { source: 'dns', state: 'skipped' }])));
    const coverage = (state: string) => buildBulkPeerOutlierMatrix(cohort(state)).dimensions.find(item => item.id === 'source_coverage');
    assert.equal(coverage('skipped'), undefined);
    assert.equal(coverage('complete')?.baselineValue, 'complete');
  });
});
