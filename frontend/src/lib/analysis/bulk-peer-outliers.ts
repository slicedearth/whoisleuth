import type { ScanResult } from './bulk-result-model.ts';
import { compactRegistrationState, registrationFieldSource } from '../../../../packages/evidence/registration-nameservers.mts';
import { MAX_BULK_NAMESERVERS, retainedBulkDnsSourceState, retainedBulkTlsState } from './bulk-session-model.ts';
import { classifyBulkSourceCoverage, limitedBulkSources } from './bulk-source-coverage.ts';
import { rowsToCsv } from './utils.ts';
import { bulkTechnologyAllowsComparison, webCollectionAllowsComparison } from '../../../../packages/evidence/collection-quality.mts';
import { MAX_DOMAIN_NAME_LENGTH } from '../../../../packages/contracts/domain-name.mts';

export type BulkPeerDimensionId =
  | 'activity'
  | 'address_set'
  | 'certificate_fingerprint'
  | 'cname_set'
  | 'dnssec'
  | 'favicon'
  | 'form_destination'
  | 'mail_posture'
  | 'nameserver_set'
  | 'official_asset_host_set'
  | 'registrar'
  | 'source_coverage'
  | 'technology_set'
  | 'tls_issuer'
  | 'tls_spki'
  | 'tracking_identifier_set';

export type BulkPeerDimension = Readonly<{
  id: BulkPeerDimensionId;
  label: string;
  observedCount: number;
  excludedCount: number;
  baselineValue: string;
  baselineCount: number;
  outlierFrequencyMaximum: number;
  baselineShare: number;
  consensus: 'strong' | 'moderate' | 'fragmented';
}>;

export type BulkPeerOutlier = Readonly<{
  dimension: BulkPeerDimensionId;
  label: string;
  value: string;
  frequency: number;
  observedCount: number;
  baselineValue: string;
  baselineCount: number;
  observedShare: number;
  baselineShare: number;
  contrast: number;
  strength: 'strong' | 'moderate';
}>;

export type BulkPeerOutlierRow = Readonly<{
  domain: string;
  findings: readonly BulkPeerOutlier[];
  reviewScore: number;
  strongFindingCount: number;
}>;

export type BulkPeerOutlierMatrix = Readonly<{
  version: 2;
  cohortSize: number;
  dimensions: readonly BulkPeerDimension[];
  rows: readonly BulkPeerOutlierRow[];
  excludedRows: number;
  profileContextExcludedRows: number;
  limitations: readonly string[];
}>;

const MAX_ROWS = 500;
const MIN_COHORT = 3;
export const MAX_BULK_PEER_OUTLIER_FILTER_LENGTH = 100;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/gu;

const DIMENSION_LABELS: Readonly<Record<BulkPeerDimensionId, string>> = Object.freeze({
  activity: 'Website activity',
  address_set: 'Observed address set',
  certificate_fingerprint: 'Leaf certificate fingerprint',
  cname_set: 'CNAME set',
  dnssec: 'DNSSEC publication',
  favicon: 'Favicon fingerprint',
  form_destination: 'External form destination',
  mail_posture: 'Mail posture',
  nameserver_set: 'Nameserver set',
  official_asset_host_set: 'Official asset host set',
  registrar: 'Registrar',
  source_coverage: 'Source coverage',
  technology_set: 'Technology identifier set',
  tls_issuer: 'TLS issuer label',
  tls_spki: 'TLS public-key fingerprint',
  tracking_identifier_set: 'Tracking identifier set',
});

function text(value: unknown, maximum = 300): string {
  return String(value ?? '')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maximum);
}

function normalizedSet(value: unknown, maximum = 180): string | null {
  if (!Array.isArray(value)) return null;
  const values = [...new Set(value
    .map((item) => text(item, maximum).toLowerCase().replace(/\.$/u, ''))
    .filter(Boolean))]
    .sort();
  return values.length ? values.join(' | ') : null;
}

function mailPosture(row: ScanResult): string | null {
  const hasMx = row.saved.hasMx;
  const hasNullMx = row.saved.hasNullMx;
  const hasSpf = row.saved.hasSpf;
  const hasDmarc = row.saved.hasDmarc;
  if (![hasMx, hasNullMx, hasSpf, hasDmarc].every(value => typeof value === 'boolean')) return null;
  return [
    hasNullMx ? 'null MX' : hasMx ? 'MX present' : 'no MX observed',
    hasSpf ? 'SPF' : 'no SPF observed',
    hasDmarc ? 'DMARC' : 'no DMARC observed',
  ].join(' · ');
}

function sourceCoverage(row: ScanResult): string | null {
  const coverageClass = classifyBulkSourceCoverage(row.domain, row.sourceCoverage);
  if (coverageClass === 'unrecorded') return null;
  if (coverageClass === 'complete') return 'complete';
  const sources = [...new Set(limitedBulkSources(row.domain, row.sourceCoverage))].sort();
  return sources.length ? `limited: ${sources.join(' | ')}` : 'limited';
}

function observedRegistrar(row: ScanResult): string | null {
  const value = text(row.saved.registrarName, 180) || text(row.registrar, 180);
  return value && value !== '—' ? value : null;
}

function dimensionValue(row: ScanResult, dimension: BulkPeerDimensionId): string | null {
  const webComparable = (field: string) => webCollectionAllowsComparison(field, row.saved.webCollectionQuality, row.saved.scanDepth ?? 'unknown');
  if (dimension !== 'source_coverage' && row.status !== 'complete') return null;
  if (dimension === 'registrar' || dimension === 'nameserver_set' || dimension === 'dnssec') {
    const supplier = dimension === 'dnssec' ? row.saved.registrationSource ?? null
      : registrationFieldSource(row.saved, dimension === 'registrar' ? 'registrarName' : 'nameservers');
    if (compactRegistrationState(row.sourceCoverage, supplier) !== 'complete') return null;
  }
  if (['certificate_fingerprint', 'tls_issuer', 'tls_spki'].includes(dimension) && retainedBulkTlsState(row) !== 'complete') return null;
  if (dimension === 'registrar') return observedRegistrar(row);
  if (dimension === 'nameserver_set') return row.nameservers.length < MAX_BULK_NAMESERVERS
    ? normalizedSet(row.nameservers, MAX_DOMAIN_NAME_LENGTH) : null;
  if (dimension === 'mail_posture') return retainedBulkDnsSourceState(row) === 'complete' ? mailPosture(row) : null;
  if (dimension === 'activity') return webComparable('activityStatus') ? text(row.saved.activityStatus, 80) || null : null;
  if (dimension === 'dnssec') return row.dnssec?.toLowerCase() === 'unknown' ? null : text(row.dnssec, 80) || null;
  if (dimension === 'favicon') return webComparable('faviconHash') ? text(row.faviconHash, 128) || null : null;
  if (dimension === 'form_destination') {
    return row.hasExternalFormAction === null || !webComparable('hasExternalFormAction')
      ? null
      : row.hasExternalFormAction ? 'External form action observed' : 'No external form action observed';
  }
  if (dimension === 'address_set' || dimension === 'cname_set') {
    if (!row.dns || retainedBulkDnsSourceState(row) !== 'complete') return null;
    const observed = dimension === 'cname_set' ? row.dns.records.cname : [...row.dns.records.a, ...row.dns.records.aaaa];
    return normalizedSet(observed, MAX_DOMAIN_NAME_LENGTH);
  }
  if (dimension === 'certificate_fingerprint') {
    return text(row.relationship.certificateFingerprint, 128).toLowerCase() || null;
  }
  if (dimension === 'official_asset_host_set') {
    if (row.saved.profileContext?.sourceState !== 'ready' || !webComparable('reusesOfficialAssets')) return null;
    return normalizedSet(row.relationship.officialAssetHosts);
  }
  if (dimension === 'tracking_identifier_set') {
    return webComparable('trackingIdentifiers') && !row.relationship.sourceEvidence?.tracking_identifier?.some(item => item.truncated)
      ? normalizedSet(row.relationship.trackingIdentifiers) : null;
  }
  if (dimension === 'technology_set') {
    return bulkTechnologyAllowsComparison(row.comparisonEvidence?.technology, row.saved.webCollectionQuality)
      ? normalizedSet(row.comparisonEvidence?.technology.ids) : null;
  }
  if (dimension === 'tls_issuer') {
    return text(row.comparisonEvidence?.tls.issuerLabel, 240).toLowerCase() || null;
  }
  if (dimension === 'tls_spki') {
    return text(row.comparisonEvidence?.tls.spkiSha256, 64).toLowerCase() || null;
  }
  return sourceCoverage(row);
}

function frequencyMap(values: readonly string[]): Map<string, number> {
  const frequencies = new Map<string, number>();
  for (const value of values) frequencies.set(value, (frequencies.get(value) ?? 0) + 1);
  return frequencies;
}

export function buildBulkPeerOutlierMatrix(rows: readonly ScanResult[]): BulkPeerOutlierMatrix {
  const cohort = rows.slice(0, MAX_ROWS);
  const truncated = rows.length > cohort.length;
  const profileContextExcludedRows = cohort.filter((row) => row.saved.profileContext?.sourceState !== 'ready').length;
  const dimensions = (Object.keys(DIMENSION_LABELS) as BulkPeerDimensionId[]);
  const dimensionSummaries: BulkPeerDimension[] = [];
  const rowFindings = new Map<string, BulkPeerOutlier[]>();

  if (cohort.length >= MIN_COHORT) {
    for (const dimension of dimensions) {
      const observations = cohort.flatMap((row) => {
        const value = dimensionValue(row, dimension);
        return value ? [{ domain: row.domain, value }] : [];
      });
      const frequencies = frequencyMap(observations.map((item) => item.value));
      const ranked = [...frequencies.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
      const baseline = ranked[0];
      if (!baseline || observations.length < MIN_COHORT) continue;
      const majorityRequired = Math.ceil(observations.length * 0.5);
      const outlierMaximum = Math.max(1, Math.floor(observations.length * 0.2));
      const baselineShare = baseline[1] / observations.length;
      dimensionSummaries.push({
        id: dimension,
        label: DIMENSION_LABELS[dimension],
        observedCount: observations.length,
        excludedCount: cohort.length - observations.length,
        baselineValue: baseline[0],
        baselineCount: baseline[1],
        outlierFrequencyMaximum: outlierMaximum,
        baselineShare,
        consensus: baselineShare >= 0.8
          ? 'strong'
          : baseline[1] >= majorityRequired
            ? 'moderate'
            : 'fragmented',
      });
      if (baseline[1] < majorityRequired) continue;
      for (const observation of observations) {
        const frequency = frequencies.get(observation.value) ?? 0;
        if (observation.value === baseline[0] || frequency > outlierMaximum) continue;
        const findings = rowFindings.get(observation.domain) ?? [];
        findings.push({
          dimension,
          label: DIMENSION_LABELS[dimension],
          value: observation.value,
          frequency,
          observedCount: observations.length,
          baselineValue: baseline[0],
          baselineCount: baseline[1],
          observedShare: frequency / observations.length,
          baselineShare,
          contrast: Math.max(0, Math.min(1, baselineShare - (frequency / observations.length))),
          strength: baselineShare >= 0.8 && frequency === 1 ? 'strong' : 'moderate',
        });
        rowFindings.set(observation.domain, findings);
      }
    }
  }

  const outputRows = cohort
    .flatMap((row) => {
      const findings = rowFindings.get(row.domain);
      return findings?.length
        ? [{
            domain: row.domain,
            findings: findings.sort((left, right) => right.contrast - left.contrast || left.label.localeCompare(right.label)),
            reviewScore: Math.round((findings.reduce((total, finding) => total + finding.contrast, 0) / findings.length) * 100),
            strongFindingCount: findings.filter((finding) => finding.strength === 'strong').length,
          }]
        : [];
    })
    .sort((left, right) => right.reviewScore - left.reviewScore || right.findings.length - left.findings.length || left.domain.localeCompare(right.domain));

  return {
    version: 2,
    cohortSize: cohort.length,
    dimensions: dimensionSummaries,
    rows: outputRows,
    excludedRows: rows.length - cohort.length,
    profileContextExcludedRows,
    limitations: [
      'Outliers are low-frequency values relative only to the current analyst-selected and filtered cohort.',
      'An uncommon value does not establish maliciousness, ownership, control, or misconfiguration.',
      `A dimension needs at least ${MIN_COHORT} comparable rows. Incomplete DNS answers are excluded; source coverage is compared separately.`,
      ...(profileContextExcludedRows
        ? [`Official-asset outlier analysis excluded ${profileContextExcludedRows} row${profileContextExcludedRows === 1 ? '' : 's'} whose Brand Profile context was not ready.`]
        : []),
      'Expected unpublished registry protocols remain in the retained result but do not create a source-coverage outlier.',
      'The matrix uses existing compact Bulk evidence and does not start additional requests.',
      ...(truncated ? [`The comparison was capped at ${MAX_ROWS} rows.`] : []),
    ],
  };
}

export function filterBulkPeerOutlierRows(
  matrix: BulkPeerOutlierMatrix,
  query: unknown = '',
  dimension: unknown = 'all',
): BulkPeerOutlierRow[] {
  const normalizedQuery = text(query, MAX_BULK_PEER_OUTLIER_FILTER_LENGTH).toLowerCase();
  const normalizedDimension = (Object.keys(DIMENSION_LABELS) as BulkPeerDimensionId[])
    .includes(dimension as BulkPeerDimensionId)
    ? dimension as BulkPeerDimensionId
    : null;
  return matrix.rows.flatMap((row) => {
    const findings = row.findings.filter((finding) => {
      if (normalizedDimension && finding.dimension !== normalizedDimension) return false;
      if (!normalizedQuery) return true;
      return [row.domain, finding.label, finding.value, finding.baselineValue]
        .some((value) => value.toLowerCase().includes(normalizedQuery));
    });
    return findings.length ? [{
      domain: row.domain,
      findings,
      reviewScore: Math.round((findings.reduce((total, finding) => total + finding.contrast, 0) / findings.length) * 100),
      strongFindingCount: findings.filter((finding) => finding.strength === 'strong').length,
    }] : [];
  });
}

export function buildBulkPeerOutlierExport(
  matrix: BulkPeerOutlierMatrix,
  generatedAt: string,
): Readonly<{ content: string; filename: string }> {
  const rows: unknown[][] = [[
    'domain',
    'dimension',
    'observed_value',
    'local_frequency',
    'observed_cohort',
    'cohort_baseline',
    'baseline_frequency',
    'contrast_percent',
    'review_strength',
  ]];
  for (const row of matrix.rows) {
    for (const finding of row.findings) {
      rows.push([
        row.domain,
        finding.label,
        finding.value,
        finding.frequency,
        finding.observedCount,
        finding.baselineValue,
        finding.baselineCount,
        Math.round(finding.contrast * 100),
        finding.strength,
      ]);
    }
  }
  return {
    content: rowsToCsv(rows),
    filename: `whoisleuth-bulk-peer-outliers-${generatedAt.slice(0, 10)}.csv`,
  };
}
