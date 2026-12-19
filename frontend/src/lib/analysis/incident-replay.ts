import { readFrozenCaseExport } from '../../../../packages/cases/case-export-input.mts';
import { latestCaseEvidence, collectionFieldComparable, caseSnapshotObservedHost } from '../../../../packages/cases/case-evidence-model.mts';
import type { CaseEvidenceSnapshot } from '../../../../packages/cases/case-record-contracts.mts';
import { conditionMatchesCase, type DetectionRule } from '../../../../packages/workspace/detection-rule-model.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';
import { sha256ArtifactBytes } from '../../../../packages/evidence/artifact-integrity.mts';

// Only fixed, local explanations may cross the worker boundary. Reader
// exceptions can contain material from an untrusted file.
export class ReplayRefusal extends TypeError {}

export type ReplaySelection = { files:Blob[]; baseline:DetectionRule; candidate:DetectionRule; at:string };
export type Prediction = 'match' | 'no match' | 'abstain';

function predict(snapshot:CaseEvidenceSnapshot, rule:DetectionRule):Prediction {
  const matches = rule.conditions.map(condition => {
    const key = condition.field;
    if (!Object.hasOwn(snapshot,key) || !collectionFieldComparable(key,snapshot)) return null;
    const value = snapshot[key as keyof CaseEvidenceSnapshot];
    if (value == null || value === '' || Array.isArray(value) && !value.length ||
        key === 'availability' && ['unknown','error'].includes(String(value))) return null;
    return conditionMatchesCase(condition, {evidenceHistory:[snapshot]});
  });
  if (rule.match === 'all' && matches.includes(false)) return 'no match';
  if (rule.match === 'any' && matches.includes(true)) return 'match';
  if (!matches.length || matches.includes(null)) return 'abstain';
  return rule.match === 'all' ? 'match' : 'no match';
}

export async function incidentReplay({ files, baseline, candidate, at }:ReplaySelection) {
  const now = timestamp(at);
  if (!now || files.length < 2 || files.length > 8 || files.reduce((sum,file) => sum + file.size,0) > 16*1024*1024) {
    throw new ReplayRefusal('Choose 2 to 8 frozen Case exports, up to 16 MiB together.');
  }
  if ([baseline,candidate].some(rule => rule.conditions.some(item => ['tags','status','disposition'].includes(item.field)))) {
    throw new ReplayRefusal('Use evidence-only rules. Tags, dispositions and Case status cannot be replayed.');
  }
  let subject = '';
  const steps = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      const { exportedAt, cases } = readFrozenCaseExport(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
      const record = cases[0], snapshot = latestCaseEvidence(record);
      const event = timestamp(snapshot?.capturedAt);
      if (!record || cases.length !== 1 || !exportedAt || exportedAt > now || !snapshot || !event ||
        event > exportedAt || record.updatedAt > exportedAt || record.createdAt > exportedAt) {
        throw new ReplayRefusal('Select separately dated, single-Case exports with an unambiguous observation known by export time.');
      }
      const host = caseSnapshotObservedHost(record.domain,snapshot);
      const identity = JSON.stringify([record.id,record.domain,host]);
      if (subject && subject !== identity) throw new ReplayRefusal('Each checkpoint must refer to the same Case and observed host.');
      subject = identity;
      const fields = [...new Set([...baseline.conditions,...candidate.conditions].map(item => item.field))];
      steps.push({ event, known:exportedAt, digest:await sha256ArtifactBytes(bytes), host, source:snapshot.source,
        facts:fields.map(field => {
          const value = snapshot[field as keyof CaseEvidenceSnapshot];
          const visible = collectionFieldComparable(field,snapshot) && value != null && value !== '';
          return {field, value:visible ? String(value).slice(0,256) : 'Not comparable'};
        }),
        baseline:predict(snapshot,baseline), candidate:predict(snapshot,candidate) });
    } finally { bytes.fill(0); }
  }
  steps.sort((a,b) => a.known.localeCompare(b.known));
  if (steps.some((step,i,ordered) => i && (step.known <= ordered[i-1]!.known || step.event <= ordered[i-1]!.event))) {
    throw new ReplayRefusal('Use distinct exports with strictly advancing observations and export times.');
  }
  return steps;
}
export type ReplaySteps = Awaited<ReturnType<typeof incidentReplay>>;
