// Pure, framework-neutral evidence-timeline display helpers. Consumes the
// committed case-model contract (CaseEvidenceSnapshot, compareCaseEvidence,
// latestCaseEvidence) and produces display-ready derivations and formatted
// values. No browser globals, no DOM access — Node-testable with node --test.

import {
  caseEvidenceTimeline,
  casePublicationDifferences,
  compareCaseEvidence,
  latestCaseEvidence,
} from '../../../../packages/cases/case-evidence-model.mts';
import type { CaseEvidenceSnapshot } from './case-model.ts';
import { httpSecurityHeaderLabel } from './http-summary.ts';
import { webCollectionAllowsComparison, webCollectionScoreLimitation } from '../../../../packages/evidence/collection-quality.mts';
import { MAX_RESPONSE_VALUE_LENGTH } from '../../../../packages/contracts/case-portability.mts';
import { tokenLabel } from '../../../../packages/analysis/display-label.mts';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Human labels for scanDepth machine values. */
const SCAN_DEPTH_LABELS = {
  fast: 'Fast scan',
  deep: 'Deep scan',
  unknown: 'Unknown depth',
};

/** Human labels for every known snapshot field. */
const FIELD_LABELS = {
  inputHostname: 'Submitted hostname',
  observationHostname: 'DNS, TLS and web observation hostname',
  webObservationMode: 'Website target',
  scanDepth: 'Scan depth',
  availability: 'Availability',
  confidence: 'Confidence',
  riskModelVersion: 'Risk model version',
  opportunityModelVersion: 'Opportunity model version',
  riskScore: 'Risk score',
  opportunityScore: 'Opportunity score',
  riskFactors: 'Risk factors',
  opportunityFactors: 'Opportunity factors',
  registrar: 'Registrar',
  createdDate: 'Creation date',
  expiryDate: 'Expiry date',
  nameservers: 'Nameservers',
  hasMx: 'MX',
  hasSpf: 'SPF',
  hasDmarc: 'DMARC',
  activityStatus: 'Website activity',
  websiteProbeDetail: 'Website check detail',
  pageTitle: 'Page title',
  httpEvidenceStatus: 'HTTP evidence status',
  httpFinalOrigin: 'Final website origin',
  httpResponseStatus: 'HTTP response status',
  httpTransportSecurity: 'Website transport',
  httpRedirectCount: 'HTTP redirect count',
  httpCrossOriginRedirect: 'Cross-origin redirect',
  httpHttpsDowngrade: 'HTTPS downgrade',
  httpContentType: 'Website content type',
  httpSecurityHeaders: 'Observed security headers',
  faviconMatch: 'Official favicon match',
  faviconNearMatch: 'Official favicon near-match',
  reusesOfficialAssets: 'Official asset reuse',
  hasPasswordField: 'Password form',
  hasExternalFormAction: 'External form action',
  hasExternalPasswordForm: 'Password form declares external destination',
  phishingLanguageMatch: 'Phishing language',
  profileContextState: 'Brand Profile context',
  profileContextLimitation: 'Profile-context limitation',
  mutationTypes: 'Mutation types',
};

/** Fields grouped into display sections. Order within each group is deliberate. */
type SnapshotField = keyof CaseEvidenceSnapshot;
type EvidenceChange = ReturnType<typeof compareCaseEvidence>[number];
export type TimelineEntry = ReturnType<typeof caseEvidenceTimeline>[number] & {
  displayIndex: number;
  nameserverLimitation?: string;
  publications?: ReturnType<typeof reportedPublicationValues>;
};
type SnapshotGroup = {
  name: string;
  rows: Array<{ field: SnapshotField; label: string; value: unknown; collectionLimited?: true }>;
};

const FIELD_GROUPS: Array<{ name: string; fields: SnapshotField[] }> = [
  {
    name: 'Observation context',
    fields: ['inputHostname', 'observationHostname', 'webObservationMode'],
  },
  {
    name: 'Registration',
    fields: ['availability', 'confidence', 'registrar', 'createdDate', 'expiryDate', 'nameservers'],
  },
  {
    name: 'Scoring',
    fields: ['riskModelVersion', 'riskScore', 'riskFactors', 'opportunityModelVersion', 'opportunityScore', 'opportunityFactors'],
  },
  {
    name: 'Profile provenance and limitations',
    fields: ['profileContextState', 'profileContextLimitation'],
  },
  {
    name: 'Mail and web',
    fields: ['hasMx', 'hasSpf', 'hasDmarc', 'activityStatus', 'websiteProbeDetail', 'pageTitle'],
  },
  {
    name: 'HTTP',
    fields: ['httpEvidenceStatus', 'httpFinalOrigin', 'httpResponseStatus', 'httpTransportSecurity', 'httpRedirectCount', 'httpCrossOriginRedirect', 'httpHttpsDowngrade', 'httpContentType', 'httpSecurityHeaders'],
  },
  {
    name: 'Impersonation',
    fields: ['faviconMatch', 'faviconNearMatch', 'reusesOfficialAssets', 'hasPasswordField', 'hasExternalFormAction', 'hasExternalPasswordForm', 'phishingLanguageMatch', 'mutationTypes'],
  },
];

// ---------------------------------------------------------------------------
// Public formatting helpers
// ---------------------------------------------------------------------------

/**
 * Human label for a scan depth machine value.
 * @param {string} depth
 * @returns {string}
 */
export function scanDepthLabel(depth: unknown): string {
  return typeof depth === 'string' && depth in SCAN_DEPTH_LABELS
    ? SCAN_DEPTH_LABELS[depth as keyof typeof SCAN_DEPTH_LABELS]
    : 'Unknown depth';
}

/**
 * Human label for a known snapshot field.
 * @param {string} field
 * @returns {string}
 */
export function fieldLabel(field: string): string {
  return field in FIELD_LABELS ? FIELD_LABELS[field as keyof typeof FIELD_LABELS] : field;
}

/**
 * Formats a single snapshot field value for display. Never returns raw `null`,
 * `undefined`, or `[object Object]`.
 * @param {string} field
 * @param {unknown} value
 * @returns {string}
 */
export function formatSnapshotValue(field: string, value: unknown): string {
  if (value === null || value === undefined) return 'Not observed';
  if (field === 'webObservationMode' && value === 'selected_url') return 'Selected URL; path and query not retained';
  if (typeof value === 'string' && ['availability', 'confidence', 'activityStatus', 'profileContextState', 'httpEvidenceStatus'].includes(field)) return tokenLabel(value);
  if (field === 'httpTransportSecurity' && (value === 'http' || value === 'https')) return value.toUpperCase();
  if (typeof value === 'boolean') return value ? 'Detected' : 'Not detected';
  if (Array.isArray(value)) {
    if (value.length === 0) return field === 'nameservers' ? 'Not observed' : 'None';
    if (field === 'httpSecurityHeaders') return value.map(httpSecurityHeaderLabel).join(', ');
    // Factor arrays: each element is { label, points }.
    if (field === 'riskFactors' || field === 'opportunityFactors') {
      return value.map((factor) => {
        if (!factor || typeof factor !== 'object') return String(factor);
        const item = factor as Record<string, unknown>;
        const label = String(item.label ?? '');
        const points = typeof item.points === 'number' ? item.points : 0;
        return `${label} (${points > 0 ? '+' : ''}${points})`;
      }).join(', ');
    }
    return value.join(', ');
  }
  if (typeof value === 'number') return field === 'riskModelVersion' || field === 'opportunityModelVersion' ? `v${value}` : String(value);
  return String(value);
}

/**
 * Groups a snapshot's fields into display sections, keeping only fields that
 * have a present (non-null, non-empty) value. Returns an array of groups; each
 * group has `name` and `rows` (array of `{ field, label, value }`). Empty
 * groups are excluded.
 * @param {import('./case-model.ts').CaseEvidenceSnapshot} snapshot
 * @returns {Array<{ name: string, rows: Array<{ field: string, label: string, value: unknown }> }>}
 */
export function snapshotFieldGroups(snapshot: Readonly<Partial<CaseEvidenceSnapshot>>): SnapshotGroup[] {
  const groups: SnapshotGroup[] = [];
  for (const group of FIELD_GROUPS) {
    const rows: SnapshotGroup['rows'] = [];
    for (const field of group.fields) {
      const value = snapshot[field];
      if (isPresentValue(value)) {
        rows.push({ field, label: fieldLabel(field), value,
          ...(!webCollectionAllowsComparison(field, snapshot.webCollectionQuality, snapshot.scanDepth ?? 'unknown')
            ? { collectionLimited: true as const } : {}),
        });
      }
    }
    if (rows.length) groups.push({ name: group.name, rows });
  }
  return groups;
}

function isPresentValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true; // finite numbers and booleans (incl. `false`) are present
}

// ---------------------------------------------------------------------------
// Change formatting
// ---------------------------------------------------------------------------

/**
 * Formats a single change from `compareCaseEvidence` into a display-ready
 * object with human-readable before/after text and a change kind.
 * @param {{ field: string, label: string, before: unknown, after: unknown, tone: string }} change
 * @returns {{ field: string, label: string, beforeText: string, afterText: string, tone: string, kind: string }}
 */
export function formatChangeEntry(change: EvidenceChange) {
  const beforeText = formatChangeValue(change.field, change.before);
  const afterText = formatChangeValue(change.field, change.after);
  const kind = classifyChangeKind(change.field, change.before, change.after);
  return { field: change.field, label: change.label, beforeText, afterText, tone: change.tone, kind };
}

/** Retain whole readable changes, with explicit accounting when a Case pin
 * cannot hold them all. The on-screen comparison still shows every change. */
export function recheckComparisonSummary(changes: readonly EvidenceChange[]): {
  comparisonSummary: string; comparisonTruncated: boolean;
} {
  if (!changes.length) return {
    comparisonSummary: 'No comparable material field change was found between the retained Case observations.',
    comparisonTruncated: false,
  };
  const entries = changes.map(formatChangeEntry).map(change => `${change.label}: ${change.beforeText} to ${change.afterText}`);
  const complete = entries.join('; ');
  if (complete.length <= MAX_RESPONSE_VALUE_LENGTH) return { comparisonSummary: complete, comparisonTruncated: false };
  const retained: string[] = [];
  const omission = (count: number) => `[${count} change${count === 1 ? '' : 's'} omitted from this summary]`;
  for (const entry of entries) {
    const candidate = [...retained, entry, omission(entries.length - retained.length - 1)].join('; ');
    if (candidate.length > MAX_RESPONSE_VALUE_LENGTH) break;
    retained.push(entry);
  }
  return {
    comparisonSummary: [...retained, omission(entries.length - retained.length)].join('; '),
    comparisonTruncated: true,
  };
}

export function reportedPublicationValues(before: CaseEvidenceSnapshot, after: CaseEvidenceSnapshot) {
  return casePublicationDifferences(before, after).map(({ field, label }) => ({
    field, label, earlier: formatChangeValue(field, before[field]), later: formatChangeValue(field, after[field]),
  }));
}

function formatChangeValue(field: string, value: unknown): string {
  if (value === null || value === undefined) return 'Not observed';
  if (Array.isArray(value)) {
    if (value.length === 0) return field === 'nameservers' ? 'Not observed' : 'None';
    if (field === 'httpSecurityHeaders') return value.map(httpSecurityHeaderLabel).join(', ');
    if (field === 'riskFactors' || field === 'opportunityFactors') {
      return value.map((f) => {
        if (typeof f === 'object' && f !== null && 'label' in f && 'points' in f) {
          const label = String(f.label);
          const points = typeof f.points === 'number' ? f.points : 0;
          return `${label} (${points > 0 ? '+' : ''}${points})`;
        }
        return String(f);
      }).join(', ');
    }
    return value.join(', ');
  }
  if (typeof value === 'boolean') return value ? 'Detected' : 'Not detected';
  if (typeof value === 'number') return String(value);
  return String(value);
}

function classifyChangeKind(field: string, before: unknown, after: unknown): string {
  const bPresent = before !== null && before !== undefined && (!Array.isArray(before) || before.length > 0);
  const aPresent = after !== null && after !== undefined && (!Array.isArray(after) || after.length > 0);
  if (field === 'nameservers' && (!bPresent || !aPresent)) return 'not comparable';
  if (!bPresent && aPresent) return 'added';
  if (bPresent && !aPresent) return 'removed';
  if (field === 'riskFactors' || field === 'opportunityFactors') return 'factor-change';
  if (field === 'nameservers' || field === 'mutationTypes') return 'set-change';
  return 'changed';
}

// ---------------------------------------------------------------------------
// Timeline derivation
// ---------------------------------------------------------------------------

/**
 * Derives a display-ready timeline from a case's evidence history. Returns
 * entries in newest-first display order. Does not mutate the input array.
 *
 * Equal or unknown capture times retain their comparison limitations.
 *
 * @param {import('./case-model.ts').CaseEvidenceSnapshot[]} evidenceHistory
 * @returns {TimelineEntry[]}
 */
export function deriveTimeline(evidenceHistory: CaseEvidenceSnapshot[] | null | undefined): TimelineEntry[] {
  return caseEvidenceTimeline(evidenceHistory).reverse().map((entry, index, entries) => {
    const previous = entry.earlierEndpoint?.snapshot ?? entries[index + 1]?.snapshot;
    const current = entry.snapshot.nameservers.length > 0;
    const gap = previous && entry.incomparableReasons.includes('collection-quality') && Boolean(previous.nameservers.length) !== current;
    const publications = previous && !entry.orderingLimitation ? reportedPublicationValues(previous, entry.snapshot) : [];
    return { ...entry, displayIndex: index + 1, publications, ...(gap ? { nameserverLimitation: current
      ? 'Earlier nameserver evidence was unavailable.' : 'Later nameserver evidence was unavailable.' } : {}) };
  });
}

/**
 * Filters timeline entries for the "changed only" view. Always retains the
 * baseline (first chronological) snapshot. Retains entries with reliable
 * non-empty changes. Deliberately excludes depth-incomparable entries
 * (`hasIncomparableChange` but no `changes`) because their field-level
 * differences cannot be reliably compared across scan depths.
 * @param {TimelineEntry[]} entries
 * @returns {TimelineEntry[]}
 */
export function filterChangedOnly(entries: TimelineEntry[]): TimelineEntry[] {
  return entries.filter((e) => e.isBaseline || (e.changes && e.changes.length > 0));
}

/**
 * Human label for an evidence snapshot's capture source. Distinct from the
 * case-level source label (which uses sourceLabel from case-model).
 * @param {string} source
 * @returns {string}
 */
export function evidenceSourceLabel(source: unknown): string {
  const labels = { lookup: 'Lookup', bulk: 'Bulk', monitor: 'Monitor', import: 'Import', unknown: 'Unknown' };
  return typeof source === 'string' && source in labels
    ? labels[source as keyof typeof labels]
    : String(source || '');
}

/**
 * The uniquely latest snapshot's summary, or null when retained capture times
 * cannot establish one. Used by the compact current-evidence summary.
 * @param {import('./case-model.ts').CaseEvidenceSnapshot[] | null | undefined} evidenceHistory
 */
export function currentEvidenceSummary(evidenceHistory: CaseEvidenceSnapshot[] | null | undefined) {
  const latest = latestCaseEvidence(evidenceHistory ? { evidenceHistory } : {});
  if (!latest) return null;
  return {
    availability: latest.availability,
    riskModelVersion: latest.riskModelVersion,
    riskScore: latest.riskScore,
    riskCollectionLimitation: latest.riskScore === null ? null : webCollectionScoreLimitation(latest.webCollectionQuality, latest.scanDepth),
    registrar: latest.registrar,
    activityStatus: latest.activityStatus,
    activityCollectionLimited: latest.activityStatus !== null
      && !webCollectionAllowsComparison('activityStatus', latest.webCollectionQuality, latest.scanDepth),
    profileContextState: latest.profileContextState ?? null,
    profileContextLimitation: latest.profileContextLimitation ?? null,
    capturedAt: latest.capturedAt,
  };
}
