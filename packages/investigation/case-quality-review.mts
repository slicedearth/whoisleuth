import { casePublisherValidityState } from '../cases/case-assertion-publisher-validity.mts';
import { buildCaseDecisionOverview } from '../cases/case-decision-overview.mts';
import { caseEvidenceTimeline, currentCaseEvidence } from '../cases/case-evidence-model.mts';
import { casePinHasCompleteObservation } from '../cases/case-evidence-quality.mts';
import { caseEvidenceReferenceResolver } from '../cases/case-evidence-references.mts';
import { caseRequestedEvidenceQueue } from '../cases/case-response-queue.mts';
import type { CaseRecord } from '../cases/case-record-contracts.mts';
import { normalizeExplicitIsoTimestamp, qualifyPublishedTime } from '../evidence/observation.mts';
import { buildCaseDecisionQualityReport } from './case-decision-quality.mts';

export type OriginalCheck = 'not_checked' | 'verified' | 'missing' | 'unverified' | 'omitted';
type Prompt = Readonly<{ subject: string; reason: string }>;

/** One admitted Case only. Do not search other Cases, infer support from a citation, or age all observations
 * against a single arbitrary lifetime. Each prompt identifies retained material, not a reason to block work. */
export function caseQualityReview(record: CaseRecord, now: string, originalState: (id: string) => OriginalCheck) {
  const support: Prompt[] = [], contrary: Prompt[] = [], time: Prompt[] = [], questions: Prompt[] = [], files: Prompt[] = [];
  const overview = buildCaseDecisionOverview(record, now);
  const resolve = caseEvidenceReferenceResolver(record.evidencePins);
  const clock = normalizeExplicitIsoTimestamp(now);
  const current = currentCaseEvidence(record);
  const quality = buildCaseDecisionQualityReport([record]);
  for (const item of quality.findings) {
    if (item.kind === 'disposition_without_reason' || item.kind === 'strong_disposition_without_evidence'
      || item.kind === 'escalation_without_action' || item.kind === 'monitoring_without_follow_up')
      support.push({ subject: item.title, reason: item.detail });
  }
  for (const decision of record.decisions) {
    const references = resolve(decision.evidencePinIds);
    const subject = `Decision: ${decision.summary}`;
    if (!references.length) support.push({ subject, reason: 'No observation is cited. Link the basis for this decision or explain the limitation in Assessment.' });
    else if (references.some(ref => !ref.pin)) support.push({ subject, reason: 'A citation cannot be resolved uniquely. Recover the exact observation or qualify the decision.' });
  }
  for (const row of overview.conclusions) {
    if (row.evidenceAddedLater) time.push({ subject: `Decision: ${row.decision.summary}`,
      reason: 'Evidence was added after this decision. Review its scope and observation time before relying on the decision.' });
  }
  const dated = record.evidencePins.flatMap(pin => {
    const { observedAt } = qualifyPublishedTime(pin.observedAt, pin.createdAt, now);
    if (!observedAt && normalizeExplicitIsoTimestamp(pin.observedAt)) {
      time.push({ subject: pin.label + ' · ' + pin.source,
        reason: 'The observation time does not fit the saved or review time. Check the original before relying on its chronology.' });
    }
    // The same hostname cannot identify a selected URL or a separate incident object.
    return observedAt && casePinHasCompleteObservation(pin) && pin.observationHostname && pin.field
      && !pin.webObservationMode && !pin.responseObject ? [{ pin, observedAt }] : [];
  });
  for (const { assertion, references } of overview.claims) {
    const subject = assertion.statement;
    const states = new Set(references.map(ref => ref.stance));
    if (assertion.kind === 'verified_fact' || assertion.kind === 'hypothesis') {
      if (!references.length) support.push({ subject, reason: 'No observation is linked. Cite retained evidence or explain the gap in Assessment.' });
      else if (!references.some(ref => ref.pin && ref.stance === 'supports')) support.push({ subject, reason: 'No retained observation is marked as supporting this claim. Check the relationships before treating it as supported.' });
    }
    if (references.some(ref => !ref.pin)) support.push({ subject, reason: 'A linked observation is missing or ambiguous. Check the original citation in Assessment.' });
    if (states.has('contradicts') || assertion.kind === 'contradiction')
      contrary.push({ subject, reason: 'A contradiction is recorded. Compare the opposing sources, subjects and observation times in Assessment.' });
    if (states.has('unresolved')) contrary.push({ subject, reason: 'A relationship is unresolved. Review the linked observation before relying on it.' });
    if (assertion.kind === 'unknown') questions.push({ subject, reason: 'This question is still open. Record what remains unknown and who should follow it up.' });
    const validity = assertion.provenance?.publisherValidity;
    if (validity && clock) {
      const state = casePublisherValidityState(validity, new Date(clock));
      if (state !== 'within_validity') time.push({ subject, reason: state === 'validity_ended'
        ? `The publisher’s validity ended at ${validity.validUntil}. Recheck its stated scope before citing it as current.`
        : `The publisher’s validity starts at ${validity.validFrom}. Do not present it as already in force.` });
    }
    const assessedAt = normalizeExplicitIsoTimestamp(assertion.updatedAt);
    if (assessedAt && references.some(ref => {
      const cited = dated.find(row => row.pin === ref.pin);
      return cited && dated.some(({ pin, observedAt }) => observedAt > assessedAt && observedAt > cited.observedAt
        && pin.observationHostname === cited.pin.observationHostname && pin.field === cited.pin.field
        && pin.source === cited.pin.source && pin.value !== cited.pin.value);
    })) time.push({ subject, reason: 'A later observation of the cited field records a different value. Compare the times and scope in Evidence.' });
    if (current.snapshot && current.capturedAt && Date.parse(current.capturedAt) > Date.parse(assertion.updatedAt))
      time.push({ subject, reason: 'A retained snapshot is newer than this assessment. Compare it before carrying the assessment forward.' });
  }
  for (const item of record.assertions) {
    if (item.kind === 'next_step' && item.state === 'open') questions.push({ subject: item.statement, reason: item.recheck
      ? 'The recheck question is open. Review the exact target, baseline and conditions in Response.'
      : 'This next step is open. Resolve it or explain what remains in Assessment.' });
  }
  for (const request of caseRequestedEvidenceQueue(record, now)) {
    if (request.editable && !request.deliveries.length) questions.push({ subject: request.request.summary,
      reason: `${request.label}. Review the request for ${request.recipient} in Response; delivery is not recorded.` });
  }
  for (const pin of overview.evidenceGaps) {
    const subject = `${pin.label} · ${pin.source}`;
    if (pin.sourceState === 'stale') time.push({ subject, reason: 'The source is marked stale. Review the observation time before relying on it.' });
    const observed = normalizeExplicitIsoTimestamp(pin.observedAt);
    if (pin.sourceState !== 'stale' || pin.truncated || pin.completeness !== 'complete' || !observed) {
      const status = pin.completeness + (pin.truncated ? ', truncated' : '');
      support.push({ subject, reason: `Check the observation in Evidence: ${status}, source state ${pin.sourceState ?? 'unknown'}, ${observed ?? 'time unavailable'}.` });
    }
  }
  if (current.limitation) time.push({ subject: 'Snapshot order', reason: current.limitation });
  for (const item of caseEvidenceTimeline(record.evidenceHistory)) {
    if (item.changes?.length) time.push({ subject: `Snapshot: ${item.snapshot.capturedAt}`,
      reason: `Comparable changes: ${item.changes.map(change => change.label).join(', ')}. Review these fields in Evidence; a change is not a contradiction by itself.` });
  }
  for (const review of record.observedEffects.reviews) {
    if (review.state === 'changed') time.push({ subject: `${review.source} · ${review.observedAt}`,
      reason: `An independent review records a change (${review.completeness}). Check its exact scope and limitations in Response.` });
  }
  for (const [index, file] of (record.attachments ?? []).entries()) {
    const state = originalState(file.id);
    if (state === 'verified') continue;
    files.push({ subject: `Reference ${index + 1}: ${file.fileName}`, reason: state === 'omitted'
      ? 'No matching bytes in this copy. Include the original deliberately or tell the recipient about this omission.'
      : state === 'missing' ? 'Missing locally. Restore the matching file in Evidence or note the gap.'
      : state === 'unverified' ? 'Could not verify local bytes. Check workspace access before relying on this reference.'
      : 'Availability unchecked. Check the original bytes before relying on this reference.' });
  }
  return [
    { label: 'Evidence and support', items: support }, { label: 'Contrary or unresolved evidence', items: contrary },
    { label: 'Timing and changes', items: time }, { label: 'Open questions and requests', items: questions },
    { label: 'Original files', items: files },
  ];
}
