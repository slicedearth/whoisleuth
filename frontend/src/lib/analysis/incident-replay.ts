import { parseBoundedJsonObject } from '../../../../packages/analysis/bounded-json.mts';
import { readFrozenCaseExport } from '../../../../packages/cases/case-export-input.mts';
import {
  caseEvidenceFieldScope,
  caseEvidenceIncomparableReasons,
  latestCaseEvidence,
  collectionFieldComparable,
  caseSnapshotObservedHost,
} from '../../../../packages/cases/case-evidence-model.mts';
import type { CaseEvidenceSnapshot } from '../../../../packages/cases/case-record-contracts.mts';
import {
  conditionMatchesCase,
  mergeDetectionRules,
  MAX_RULE_IMPORT_BYTES,
  type DetectionRule,
} from '../../../../packages/workspace/detection-rule-model.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';
import { sha256ArtifactBytes } from '../../../../packages/evidence/artifact-integrity.mts';
import { validReplaySelection } from './incident-replay-scores.ts';

// Only fixed, local explanations may cross the worker boundary. Reader
// exceptions can contain material from an untrusted file.
export class ReplayRefusal extends TypeError {}

export type ReplaySelection = {
  files: Blob[];
  fixed?: boolean;
  baseline: DetectionRule;
  candidate: DetectionRule;
  at: string;
};
export type Prediction = 'match' | 'no match' | 'abstain';

export async function readReplayRules(file: Blob, at: string) {
  const now = timestamp(at);
  const refused = 'Choose a dated, supported rule export up to 2 MiB with no rejected rules.';
  if (!now || !file.size || file.size > MAX_RULE_IMPORT_BYTES) throw new ReplayRefusal(refused);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const raw = parseBoundedJsonObject(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
      maximumBytes: MAX_RULE_IMPORT_BYTES,
      label: 'Historical rule export',
    });
    const { rules, skipped } = mergeDetectionRules([], raw);
    const exportedAt = timestamp(raw.exportedAt);
    if (!rules.length || skipped || !exportedAt || exportedAt > now) throw new ReplayRefusal(refused);
    return { rules, exportedAt, version: Number(raw.version) };
  } catch {
    throw new ReplayRefusal(refused);
  } finally {
    bytes.fill(0);
  }
}

function riskCohortFor({ riskModelVersion, scanDepth, webObservationMode }: CaseEvidenceSnapshot) {
  // Selected pages retain no path to establish that the scoring context is the same.
  if (riskModelVersion == null || webObservationMode === 'selected_url') return null;
  if (scanDepth !== 'fast' && scanDepth !== 'deep') return null;
  return `${scanDepth}:${riskModelVersion}`;
}

function observedValue(snapshot: CaseEvidenceSnapshot, field: string, cohort: string | null) {
  if (!Object.hasOwn(snapshot, field) || !collectionFieldComparable(field, snapshot)) return null;
  if (field === 'riskScore' && cohort === null) return null;
  const value = snapshot[field as keyof CaseEvidenceSnapshot];
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return null;
  if (field === 'availability' && ['unknown', 'error'].includes(String(value))) return null;
  return value;
}

function comparableKey(value: unknown) {
  return JSON.stringify(Array.isArray(value) ? [...new Set(value)].sort() : value);
}

function decide(matches: readonly Prediction[], match: DetectionRule['match']): Prediction {
  if (match === 'all' && matches.includes('no match')) return 'no match';
  if (match === 'any' && matches.includes('match')) return 'match';
  if (!matches.length || matches.includes('abstain')) return 'abstain';
  return match === 'all' ? 'match' : 'no match';
}

function predict(
  snapshot: CaseEvidenceSnapshot,
  rule: DetectionRule,
  cohort: string | null,
) {
  const results = rule.conditions.map((condition): Prediction => {
    if (observedValue(snapshot, condition.field, cohort) === null) return 'abstain';
    return conditionMatchesCase(condition, { evidenceHistory: [snapshot] }) ? 'match' : 'no match';
  });
  return { results, decision: decide(results, rule.match) };
}

export async function incidentReplay({ files, baseline, candidate, at, fixed = false }: ReplaySelection) {
  const now = timestamp(at);
  if (!now || !validReplaySelection(files, fixed)) {
    throw new ReplayRefusal(fixed
      ? 'Choose one frozen Case export up to 16 MiB.'
      : 'Choose 2 to 8 frozen Case exports, up to 16 MiB together.');
  }
  const fields = [
    ...new Set([...baseline.conditions, ...candidate.conditions].map((item) => item.field)),
  ];
  if (fields.some((field) => ['tags', 'status', 'disposition'].includes(field))) {
    throw new ReplayRefusal(
      'Use evidence-only rules. Tags, dispositions and Case status cannot be replayed.',
    );
  }
  let subject = '';
  const steps = [];
  const usesRisk = fields.includes('riskScore');
  const cohorts = new Set<string | null>();
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      const { exportedAt, cases } = readFrozenCaseExport(
        new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      );
      const [record] = cases;
      const snapshot = latestCaseEvidence(record);
      const event = timestamp(snapshot?.capturedAt);
      const knownByExport =
        record &&
        exportedAt &&
        event &&
        exportedAt <= now &&
        event <= exportedAt &&
        record.updatedAt <= exportedAt &&
        record.createdAt <= exportedAt;
      if (cases.length !== 1 || !snapshot || !knownByExport) {
        throw new ReplayRefusal(
          'Select separately dated, single-Case exports with an unambiguous observation known by export time.',
        );
      }
      const host = caseSnapshotObservedHost(record.domain, snapshot);
      const identity = JSON.stringify([record.id, record.domain, host]);
      if (subject && subject !== identity)
        throw new ReplayRefusal('Each checkpoint must refer to the same Case and observed host.');
      subject = identity;
      if (usesRisk) cohorts.add(riskCohortFor(snapshot));
      steps.push({
        event,
        known: exportedAt,
        digest: await sha256ArtifactBytes(bytes),
        host,
        snapshot,
      });
    } finally {
      bytes.fill(0);
    }
  }
  steps.sort((a, b) => a.known.localeCompare(b.known));
  for (let i = 1; i < steps.length; i++) {
    const previous = steps[i - 1]!;
    const current = steps[i]!;
    if (current.known <= previous.known || current.event <= previous.event) {
      throw new ReplayRefusal(
        'Use distinct exports with strictly advancing observations and export times.',
      );
    }
  }
  const riskCohort = cohorts.size === 1 ? ([...cohorts][0] ?? null) : null;
  return steps.map(({ snapshot, ...step }, index, ordered) => {
    const original = predict(snapshot, baseline, riskCohort);
    const draft = predict(snapshot, candidate, riskCohort);
    const prior = ordered[index - 1]?.snapshot;
    const changes: string[] = [];
    if (prior && prior.source !== snapshot.source) {
      changes.push('Capture route changed from ' + prior.source + ' to ' + snapshot.source + '.');
    }
    if (usesRisk && !riskCohort) {
      const changed = prior && prior.riskModelVersion != null && snapshot.riskModelVersion != null
        && prior.riskModelVersion !== snapshot.riskModelVersion;
      changes.push(changed
        ? 'Scoring model changed. Scores are withheld across this replay.'
        : 'No shared scoring model and collection context. Scores are withheld.');
    }
    const contextChanged = prior && caseEvidenceIncomparableReasons(prior, snapshot).includes('observation-context');
    const differentScope = fields.filter(field => {
      const scope = caseEvidenceFieldScope(field);
      return prior && ((contextChanged && (scope === 'page' || scope === 'web'))
        || (scope === 'page' && prior.httpFinalOrigin !== snapshot.httpFinalOrigin));
    });
    if (differentScope.length) {
      changes.push('The same website or page is not established. Read predictions separately for: ' + differentScope.join(', ') + '.');
    }
    const facts = fields.map((field) => {
      const value = observedValue(snapshot, field, riskCohort);
      if (prior && !differentScope.includes(field)) {
        const before = observedValue(prior, field, riskCohort);
        if (before === null && value !== null) changes.push(field + ': now comparable; previously limited.');
        else if (before !== null && value === null) changes.push(field + ': no longer comparable, not a removal.');
        else if (comparableKey(before) !== comparableKey(value)) {
          changes.push(field + ': different recorded evidence.');
        }
      }
      return {
        field,
        value: Array.isArray(value) ? value.join(', ') : String(value ?? 'Not comparable'),
      };
    });
    return {
      ...step,
      source: snapshot.source,
      riskCohort,
      facts,
      sameScope: !differentScope.length,
      changes,
      baseline: original.decision,
      candidate: draft.decision,
      conditions: { baseline: original.results, candidate: draft.results },
    };
  });
}
export type ReplaySteps = Awaited<ReturnType<typeof incidentReplay>>;
