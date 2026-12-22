import { buildRegistryInsights } from './registry-insights.mts';
import { resolveRegistrarIanaId } from './registrar-standing-contract.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { registrationClockRejected } from '../packages/evidence/registry-dates.mts';
import { registrationPublicationMatchesDomain } from '../packages/evidence/registration-nameservers.mts';

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Transient projection of a source already admitted by a Lookup reader. */
export function recoveryPublication(domain: string, rdap: unknown, diagnostic: unknown, exportedAt: string) {
  const source = object(rdap), status = object(diagnostic), parsed = object(source.parsed);
  if (!registrationPublicationMatchesDomain(parsed.domain, domain) || !['success', 'partial'].includes(String(status.status))) return null;
  if (registrationClockRejected('rdap', status)) return null;
  const observedAt = normalizeExplicitIsoTimestamp(source.fetchedAt ?? status.fetchedAt);
  const savedAt = normalizeExplicitIsoTimestamp(exportedAt);
  if (!observedAt || !savedAt || observedAt > savedAt) return null;
  const facts = buildRegistryInsights({ rdapParsed: parsed, rdapStatus: status.status, rdapFetchedAt: observedAt, generatedAt: savedAt });
  const name = object(parsed.registrar).name;
  return {
    domain, observedAt, registrarId: resolveRegistrarIanaId(parsed),
    name: typeof name === 'string' && name.length <= 240 && !/[\p{Cc}\p{Cf}]/u.test(name) ? name : null,
    complete: facts.publications[0]?.state === 'complete',
    stage: facts.lifecycle.stage, label: facts.lifecycle.label, hold: facts.lifecycle.hold,
    transfer: facts.lifecycle.pendingTransfer, next: facts.lifecycle.acquisitionPath[0],
  };
}
export type RecoveryPublication = NonNullable<ReturnType<typeof recoveryPublication>>;

export function compareRecoveryPublications(records: readonly RecoveryPublication[], domain: string, now: string,
  expected?: { start: string; end: string }) {
  const review = normalizeExplicitIsoTimestamp(now);
  if (!review || records.length !== 2 || records.some(row => row.domain !== domain || row.observedAt > review)) {
    throw new TypeError('Select two dated registry publications for this Case, no later than the review.');
  }
  const [a, b] = records as readonly [RecoveryPublication, RecoveryPublication];
  if (a.observedAt === b.observedAt) throw new TypeError('Same-time publications cannot establish a sequence.');
  const [before, after] = a.observedAt < b.observedAt ? [a, b] : [b, a];
  const start = normalizeExplicitIsoTimestamp(expected?.start), end = normalizeExplicitIsoTimestamp(expected?.end);
  if (expected && (!start || !end || start > end)) throw new TypeError('Specify both ends of the expected change window, in order.');
  const changed = !before.complete || !after.complete || !before.registrarId || !after.registrarId ? 'unknown'
    : before.registrarId !== after.registrarId ? 'id_changed'
    : before.name && after.name && before.name !== after.name ? 'display_changed' : 'same_id';
  // Only the interval between observations is known, not the moment of a transfer.
  const intent = !start || !end ? 'unknown' : before.observedAt >= start && after.observedAt <= end ? 'within'
    : after.observedAt < start || before.observedAt > end ? 'outside' : 'overlap';
  const holdChanged = (['client', 'server'] as const).filter(kind =>
    before.hold[kind] !== null && after.hold[kind] !== null && before.hold[kind] !== after.hold[kind]);
  const next = changed === 'unknown' ? 'Obtain complete registry records with both registrar IDs.'
    : changed === 'id_changed' && intent !== 'within' ? 'Contact the previous registrar through a known account channel to confirm the change.'
    : changed === 'id_changed' ? 'Match the gaining registrar ID to the approved change record.'
    : holdChanged.length ? 'Confirm the reason for the hold change with the registrar.'
    : 'Check your registrar account history if you did not request a change.';
  return { before, after, changed, intent, holdChanged, next } as const;
}
