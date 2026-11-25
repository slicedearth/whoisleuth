import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseActionRecord, CaseProviderOutcome } from './case-response-records.mts';

// Your own recorded response history, grouped by the recipient and route you
// used. It counts sent requests, recorded acknowledgements and outcomes, and
// times only exact submitted-then-acknowledged pairs. It is not a provider
// rating, and an acknowledgement or provider-reported outcome is not
// independently observed remediation.

export const MAX_RECIPIENT_HISTORY_GROUPS = 50;

export type CaseRecipientHistory = Readonly<{
  recipient: string;
  actionType: CaseActionRecord['type'];
  /** Requests with an applied submitted event. */
  sent: number;
  acknowledged: number;
  /** Sent requests with no recorded acknowledgement or provider outcome. */
  notRecorded: number;
  outcomes: Readonly<Partial<Record<CaseProviderOutcome, number>>>;
  /** Hours from first submission to first acknowledgement, for valid pairs only. */
  elapsedHours: readonly number[];
  caseCount: number;
}>;

function firstAt(action: CaseActionRecord, test: (event: CaseActionRecord['history'][number]) => boolean): number | null {
  const times = action.history.filter((event) => event.applied && test(event)).map((event) => Date.parse(event.occurredAt)).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}

/**
 * A route's identity keeps its case-sensitive parts: a URL keeps its path, query
 * and fragment exactly (only the scheme and host are case-insensitive), since a
 * hash-routed form can name a different form in its fragment, and an email
 * address keeps its local part. Anything else is compared exactly.
 */
export function caseRecipientIdentity(value: string): string {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'http:' || url.protocol === 'https:') return `${url.protocol}//${url.host}${url.pathname}${url.search}${url.hash}`;
  } catch { /* not a URL */ }
  const at = trimmed.lastIndexOf('@');
  if (at > 0 && at < trimmed.length - 1 && !/\s/u.test(trimmed)) return `${trimmed.slice(0, at)}@${trimmed.slice(at + 1).toLowerCase()}`;
  return trimmed;
}

export type CaseRecipientHistoryWindow = Readonly<{ startTime: number | null; endTime: number }>;

/**
 * Groups sent requests within the operations report's window: an action is included
 * when its latest applied event falls inside it, as the report itself counts actions.
 */
export function caseRecipientHistory(records: readonly CaseRecord[], window: CaseRecipientHistoryWindow = { startTime: null, endTime: Number.POSITIVE_INFINITY }): Readonly<{ groups: readonly CaseRecipientHistory[]; omittedGroups: number }> {
  const groups = new Map<string, { recipient: string; actionType: CaseActionRecord['type']; sent: number; acknowledged: number; notRecorded: number;
    outcomes: Partial<Record<CaseProviderOutcome, number>>; elapsedHours: number[]; cases: Set<string> }>();
  for (const record of records) {
    for (const action of record.actions) {
      // Redacted recipients cannot be grouped honestly.
      if (!action.recipient || action.recipient === '[redacted]') continue;
      const submitted = firstAt(action, (event) => event.nextState === 'submitted');
      if (submitted === null) continue;
      const latest = Date.parse(action.history.filter((event) => event.applied).at(-1)?.occurredAt ?? '');
      if (!Number.isFinite(latest) || latest > window.endTime || (window.startTime !== null && latest < window.startTime)) continue;
      const key = JSON.stringify([action.type, caseRecipientIdentity(action.recipient)]);
      const group = groups.get(key) ?? { recipient: action.recipient, actionType: action.type, sent: 0, acknowledged: 0, notRecorded: 0, outcomes: {}, elapsedHours: [], cases: new Set<string>() };
      group.sent += 1;
      group.cases.add(record.id);
      const acknowledged = firstAt(action, (event) => event.nextState === 'acknowledged');
      const outcomes = action.history.filter((event) => event.applied && event.providerOutcome).map((event) => event.providerOutcome!);
      for (const outcome of new Set(outcomes)) group.outcomes[outcome] = (group.outcomes[outcome] ?? 0) + 1;
      const responded = outcomes.some((outcome) => outcome !== 'no_response');
      if (acknowledged !== null) group.acknowledged += 1;
      if (acknowledged === null && !responded) group.notRecorded += 1;
      // An acknowledgement recorded before the submission cannot be timed.
      if (acknowledged !== null && acknowledged >= submitted) group.elapsedHours.push((acknowledged - submitted) / 3_600_000);
      groups.set(key, group);
    }
  }
  const all = [...groups.values()].sort((left, right) => right.sent - left.sent || left.recipient.localeCompare(right.recipient));
  return Object.freeze({
    groups: Object.freeze(all.slice(0, MAX_RECIPIENT_HISTORY_GROUPS).map(({ cases, elapsedHours, outcomes, ...group }) => Object.freeze({
      ...group, outcomes: Object.freeze({ ...outcomes }), elapsedHours: Object.freeze([...elapsedHours].sort((left, right) => left - right)), caseCount: cases.size,
    }))),
    omittedGroups: Math.max(0, all.length - MAX_RECIPIENT_HISTORY_GROUPS),
  });
}

/** The middle value of an ordered list, or null when there is none. */
export function medianHours(values: readonly number[]): number | null {
  if (!values.length) return null;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2;
}
