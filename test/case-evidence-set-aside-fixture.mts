import { createCase } from '../packages/cases/case-model.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';

// A Case where two feeds repeat one report and a screenshot was captured independently.
export const SET_ASIDE_FIXTURE_TIME = '2026-10-03T10:00:00.000Z';
// Each pin has its own declared source, so shared context is only what a test adds.
const pin = (id: string) => ({ id, label: id, value: `Retained ${id}.`, source: `Fixture ${id}`, sourceState: 'complete', completeness: 'complete',
  truncated: false, observedAt: SET_ASIDE_FIXTURE_TIME, createdAt: SET_ASIDE_FIXTURE_TIME });
const assertion = (id: string, statement: string, evidenceRelations: { evidencePinId: string; stance: 'supports' | 'contradicts' | 'unresolved' }[]) => ({
  id, kind: 'hypothesis', statement, rationale: null, evidencePinIds: evidenceRelations.map((item) => item.evidencePinId), evidenceRelations,
  state: 'open', createdAt: SET_ASIDE_FIXTURE_TIME, updatedAt: SET_ASIDE_FIXTURE_TIME });

export function setAsideFixture(): CaseRecord {
  const base = createCase({ domain: 'set-aside.example.test' }, SET_ASIDE_FIXTURE_TIME);
  return { ...base,
    evidencePins: ['report', 'feed-a', 'feed-b', 'screenshot'].map(pin),
    // Two feeds repeated the original report; the screenshot was captured independently.
    evidenceLinks: [
      { id: 'link-a', fromPinId: 'feed-a', toPinId: 'report', kind: 'derived_from', basis: 'The feed quotes the report.', createdAt: SET_ASIDE_FIXTURE_TIME },
      { id: 'link-b', fromPinId: 'feed-b', toPinId: 'feed-a', kind: 'shared_source', basis: 'Same upstream report.', createdAt: SET_ASIDE_FIXTURE_TIME },
      { id: 'link-old', fromPinId: 'screenshot', toPinId: 'report', kind: 'derived_from', basis: 'Recorded in error.', createdAt: SET_ASIDE_FIXTURE_TIME,
        withdrawal: { at: SET_ASIDE_FIXTURE_TIME, reason: 'The screenshot was captured independently.' } },
    ],
    assertions: [
      assertion('impersonation', 'The page impersonates the brand.', [{ evidencePinId: 'report', stance: 'supports' }, { evidencePinId: 'screenshot', stance: 'supports' }]),
      assertion('attribution', 'The infrastructure belongs to one operator.', [{ evidencePinId: 'report', stance: 'supports' }, { evidencePinId: 'feed-a', stance: 'supports' }, { evidencePinId: 'feed-b', stance: 'supports' }]),
      assertion('unclassified', 'An unclassified citation.', [{ evidencePinId: 'report', stance: 'unresolved' }]),
    ],
    decisions: [{ id: 'decision', summary: 'Prepare a takedown request.', rationale: 'Reviewed.', confidence: 'moderate', confidenceBasis: 'Reviewed.',
      evidencePinIds: ['report'], createdAt: SET_ASIDE_FIXTURE_TIME }],
  } as unknown as CaseRecord;
}
