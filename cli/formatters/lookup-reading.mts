import type { LookupEvidenceReplay } from '../../lib/lookup-evidence-replay.mts';
import { registrationObservationClocks } from '../../lib/lookup-key-facts.mts';
import { normalizeExplicitIsoTimestamp } from '../../packages/evidence/observation.mts';
import type { CliLookupPlan } from '../lookup-plan.mts';
import { safeTerminalValue, terminalRecord, type TerminalRecord } from './terminal-shared.mts';

// Only primary, directly timed sources. In particular the replay's submitted
// query is dated with the export time and is not an observation.
const SOURCES = ['rdap', 'whois', 'dns', 'http', 'tls', 'reverse-dns'] as const;
type Source = typeof SOURCES[number];
type Stamp = Readonly<{ source: Source; status: string; observedAt: string | null }>;

function status(value: unknown, incomplete: boolean): string {
  const state = typeof value === 'string' && /^[a-z_]{1,40}$/u.test(value) ? value : 'unknown';
  return state + (incomplete ? ' (incomplete)' : '');
}

function stamp(source: Source, state: string, value: unknown, madeAt: unknown): Stamp {
  const at = normalizeExplicitIsoTimestamp(value);
  const limit = normalizeExplicitIsoTimestamp(madeAt);
  const inconsistent = at && limit && Date.parse(at) > Date.parse(limit);
  return {
    source,
    status: state + (inconsistent ? ' (time after file creation)' : ''),
    observedAt: inconsistent ? null : at,
  };
}

export function savedLookupStamps(document: TerminalRecord): readonly Stamp[] {
  const clocks = registrationObservationClocks(document);
  const diagnostics = terminalRecord(document.diagnostics);
  const availability = terminalRecord(document.availability);
  return SOURCES.flatMap(source => {
    const registry = source === 'rdap' || source === 'whois';
    const key = source === 'reverse-dns' ? 'reverseDns' : source;
    const origin = terminalRecord(registry || key === 'reverseDns' ? document[key] : availability[key]);
    const detail = terminalRecord(registry ? diagnostics[key] : undefined);
    if (!registry && !Object.keys(origin).length) return [];
    const state = status(detail.status ?? origin.status,
      detail.complete === false || origin.complete === false || detail.truncated === true || origin.truncated === true);
    const time = source === 'rdap' ? clocks.rdapFetchedAt
      : source === 'whois' ? clocks.whoisQueriedAt : origin.observedAt;
    return [stamp(source, state, time, document.generatedAt)];
  });
}

export function replayStamps(replay: LookupEvidenceReplay): readonly Stamp[] {
  return SOURCES.flatMap(source => {
    const matches = replay.sources.filter(item => item.id === source);
    const item = matches[0];
    if (!item || matches.length !== 1) return [];
    return [stamp(source, status(item.state, item.complete === false), item.observedAt, replay.exportedAt)];
  });
}

function elapsed(left: string, right: string): string {
  const delta = Date.parse(right) - Date.parse(left);
  const seconds = Math.abs(delta) / 1_000;
  const duration = seconds && seconds % 86_400 === 0 ? `${seconds / 86_400}d`
    : seconds && seconds % 3_600 === 0 ? `${seconds / 3_600}h` : `${seconds}s`;
  return duration + (delta < 0 ? ' (right earlier)' : '');
}

/** A presentation companion only. Keep the comparison JSON unchanged and
 * never replace an absent source clock with either document's timestamp. */
export function observationRows(left: readonly Stamp[], right: readonly Stamp[]): string[] {
  const rows: string[] = [];
  const clock = (item?: Stamp) => item?.observedAt ?? 'not reported';
  for (const source of SOURCES) {
    const a = left.find(item => item.source === source);
    const b = right.find(item => item.source === source);
    if (!a && !b) continue;
    rows.push(`${source.toUpperCase()} coverage: left ${a?.status ?? 'unknown'} · right ${b?.status ?? 'unknown'}`);
    if (a?.observedAt || b?.observedAt) {
      const gap = a?.observedAt && b?.observedAt ? elapsed(a.observedAt, b.observedAt) : 'unknown';
      rows.push(`  Observed: left ${clock(a)} · right ${clock(b)} · elapsed ${gap}`);
    }
  }
  if (!left.some(item => item.observedAt) && !right.some(item => item.observedAt)) {
    rows.push('Source observation times not reported or invalid; elapsed unknown.');
  }
  return rows;
}

function sourceLines(stamps: readonly Stamp[]) {
  return stamps.map(item => `${item.source}: ${item.status}; observed: ${item.observedAt ?? 'unknown'}`);
}

export function plainSavedLookup(document: TerminalRecord): string {
  const availability = terminalRecord(document.availability);
  return [
    `target: ${safeTerminalValue(document.inputHostname ?? document.query)}`,
    `type: ${safeTerminalValue(document.type)}`,
    `mode: ${safeTerminalValue(document.mode)}`,
    `generated: ${safeTerminalValue(document.generatedAt)}`,
    ...(document.type === 'domain' ? [
      `availability: ${status(availability.state, false)}`,
      `confidence: ${status(availability.confidence, false)}`,
      `decision source: ${status(availability.source, false)}`,
    ] : []),
    ...sourceLines(savedLookupStamps(document)),
  ].join('\n') + '\n';
}

export function plainReplay(replay: LookupEvidenceReplay): string {
  return [
    `target: ${safeTerminalValue(replay.target)}`,
    `exported: ${safeTerminalValue(replay.exportedAt)}`,
    `availability: ${safeTerminalValue(replay.availability, 'unknown')}`,
    `confidence: ${safeTerminalValue(replay.confidence, 'unknown')}`,
    ...sourceLines(replayStamps(replay)),
    `unknowns: ${replay.unknowns.length}`,
    `contradictions: ${replay.contradictions.length}`,
  ].join('\n') + '\n';
}

export function plainLookupPlan(plan: CliLookupPlan): string {
  return [
    `target: ${plan.target.normalized}`,
    ...(plan.target.inputHostname !== undefined ? [`hostname: ${plan.target.inputHostname}`] : []),
    `mode: ${plan.mode}`,
    'plan: offline; collection requires network',
    ...plan.planning.sources.map(item => `${item.source}${item.conditional ? ' (conditional)' : ''}: ${item.disclosure}`),
    ...plan.limitations.map(item => `limit: ${item}`),
  ].join('\n') + '\n';
}
