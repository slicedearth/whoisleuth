import { readFrozenCaseExport } from '../../../../packages/cases/case-export-input.mts';
import {
  latestCaseEvidence,
  collectionFieldComparable,
  caseSnapshotObservedHost,
} from '../../../../packages/cases/case-evidence-model.mts';
import type { CaseEvidenceSnapshot } from '../../../../packages/cases/case-record-contracts.mts';
import {
  conditionMatchesCase,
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
  baseline: DetectionRule;
  candidate: DetectionRule;
  at: string;
};
export type Prediction = 'match' | 'no match' | 'abstain';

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

function predict(
  snapshot: CaseEvidenceSnapshot,
  rule: DetectionRule,
  cohort: string | null,
): Prediction {
  const matches = rule.conditions.map((condition) => {
    if (observedValue(snapshot, condition.field, cohort) === null) return null;
    return conditionMatchesCase(condition, { evidenceHistory: [snapshot] });
  });
  if (rule.match === 'all' && matches.includes(false)) return 'no match';
  if (rule.match === 'any' && matches.includes(true)) return 'match';
  if (!matches.length || matches.includes(null)) return 'abstain';
  return rule.match === 'all' ? 'match' : 'no match';
}

export async function incidentReplay({ files, baseline, candidate, at }: ReplaySelection) {
  const now = timestamp(at);
  if (!now || !validReplaySelection(files)) {
    throw new ReplayRefusal('Choose 2 to 8 frozen Case exports, up to 16 MiB together.');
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
  return steps.map(({ snapshot, ...step }) => ({
    ...step,
    source: snapshot.source,
    riskCohort,
    facts: fields.map((field) => {
      const value = observedValue(snapshot, field, riskCohort);
      return {
        field,
        value: Array.isArray(value) ? value.join(', ') : String(value ?? 'Not comparable'),
      };
    }),
    baseline: predict(snapshot, baseline, riskCohort),
    candidate: predict(snapshot, candidate, riskCohort),
  }));
}
export type ReplaySteps = Awaited<ReturnType<typeof incidentReplay>>;
