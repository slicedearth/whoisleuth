import type { UnknownRecord } from './saved-lookup.mts';
import { lookupStrictExitFindings } from './strict-exit.mts';
import type { CliFailPolicy } from './fail-policy-options.mts';
export { CLI_FAIL_POLICIES, CLI_FAIL_POLICIES_BY_COMMAND, parseCliFailPolicies,
  type CliFailPolicy, type CliFailPolicyCommand } from './fail-policy-options.mts';
import { RISK_REVIEW_THRESHOLD } from '../packages/analysis/risk-scoring.mts';
import { prepareProfileSignals, type BrandProfileSignalProfile } from '../packages/analysis/brand-profile-signals.mts';
import { explainCliLookupRisk } from './risk-policy.mts';
import type { CliProgressEvents } from './progress-events.mts';
import { DOMAIN_CONTROL_REVIEW_SCHEMA } from '../packages/contracts/domain-control-review.mts';

type FailPolicyFinding = Readonly<{ policy: CliFailPolicy; reason: string }>;

function record(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
}

function availabilityStates(document: UnknownRecord): string[] {
  const direct = String(record(document.availability).state || '').toLowerCase();
  const review = String(record(document.review).state || '').toLowerCase();
  const results = Array.isArray(document.results) ? document.results : [];
  const resultStates = results.flatMap((value) => {
    const item = record(value);
    const state = item.availabilityState ?? record(item.availability).state;
    return typeof state === 'string' ? [state.toLowerCase()] : [];
  });
  return [direct, review, ...resultStates].filter(Boolean);
}

export function evaluateCliFailPolicies(
  document: unknown,
  policies: readonly CliFailPolicy[],
  profile: BrandProfileSignalProfile | null = null,
  currentSourceFailureCount = 0,
): FailPolicyFinding[] {
  const root = record(document);
  const findings: FailPolicyFinding[] = [];
  for (const policy of policies) {
    if (policy === 'source-failure') {
      const resultDocuments = Array.isArray(root.results) ? root.results.map(record).filter((item) => Object.keys(record(item.diagnostics)).length) : [];
      const sourceFindings = Object.keys(record(root.diagnostics)).length
        ? lookupStrictExitFindings(root)
        : resultDocuments.flatMap((item) => lookupStrictExitFindings(item));
      const collection = record(root.collection);
      const summary = record(root.summary);
      const failed = Number(collection.failed ?? summary.failed ?? 0);
      const failures = sourceFindings.length + failed + currentSourceFailureCount;
      if (failures > 0) findings.push({ policy, reason: `${failures} failed or incomplete collection state(s)` });
    } else if (policy === 'inconclusive') {
      const review = record(root.review);
      const comparisons = review.schema === DOMAIN_CONTROL_REVIEW_SCHEMA;
      const counts = record(review.counts);
      const count = comparisons
        ? Number(counts.partial ?? 0) + Number(counts.unavailable ?? 0) + Number(counts.unsupported ?? 0)
        : availabilityStates(root).filter((state) => ['unknown', 'inconclusive', 'partial', 'unavailable'].includes(state)).length;
      if (count) findings.push({ policy, reason: `${count} ${comparisons ? 'requested comparison(s)' : 'authority or availability state(s)'} remained inconclusive` });
    } else if (policy === 'danger') {
      const documents = [root, ...(Array.isArray(root.results) ? root.results.map(record) : [])];
      const signals = prepareProfileSignals(profile);
      const risks = documents.flatMap(item => {
        const risk = explainCliLookupRisk(item, profile, item.mode ?? root.mode, signals);
        return risk ? [risk] : [];
      });
      const highestRisk = risks.reduce<(typeof risks)[number] | null>((highest, risk) => (
        !highest || risk.score > highest.score ? risk : highest
      ), null);
      if (highestRisk && highestRisk.score >= RISK_REVIEW_THRESHOLD) {
        findings.push({
          policy,
          reason: `risk score ${highestRisk.score} met the ${RISK_REVIEW_THRESHOLD} review threshold; model v${highestRisk.modelVersion}; evidence ${highestRisk.evidenceQuality.state} (heuristic, not a verdict)`,
        });
      }
    } else {
      const summary = record(record(root.flightRecorder).summary);
      const unexpected = Number(summary.unexpectedChanges ?? 0);
      if (unexpected > 0) findings.push({ policy, reason: `${unexpected} unexpected complete observation change(s)` });
    }
  }
  return findings;
}

export function formatFailPolicyNotice(findings: readonly FailPolicyFinding[]): string {
  return `Failure policy matched: ${findings.map((item) => `${item.policy} (${item.reason})`).join('; ')}.\n`;
}

export function reportCliFailPolicies(
  findings: readonly FailPolicyFinding[],
  writeStderr: (value: string) => void,
  progress: CliProgressEvents,
): void {
  if (!findings.length) return;
  if (!progress.enabled) writeStderr(formatFailPolicyNotice(findings));
  else for (const finding of findings) {
    progress.emit({ event: 'warning', state: 'failure_policy_matched', source: finding.policy, reason: finding.reason });
  }
}
