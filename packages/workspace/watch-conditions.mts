// A small fixed set of conditions that a watch reason can depend on. They only
// add a prompt when one stops being true. They never hide a change, close a
// Case or start a check.

import { registrarComparisonKey } from '../evidence/registration-object-scope.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import type { RegistrationSupplier } from '../evidence/registration-nameservers.mts';
import { MAX_WATCHLIST_NAMESERVERS, MAX_WATCH_CONDITIONS } from '../contracts/workspace-portability.mts';
import { normalizeWatchNameservers } from './watchlist-nameservers.mts';

export type WatchConditionId = 'registered' | 'unregistered' | 'registrar' | 'nameservers' | 'no_mail' | 'parked' | 'no_password';

export interface WatchCondition {
  id: WatchConditionId;
  /** The check whose evidence the analyst last confirmed. */
  confirmedAt: string;
  /** The registrar or nameservers at that time, with the source that published them. */
  source?: RegistrationSupplier | null;
  value?: string | string[];
}

type ConditionField = 'availability' | 'registrarName' | 'nameservers' | 'hasMx' | 'activityStatus' | 'hasPasswordField';
export interface WatchConditionDefinition {
  id: WatchConditionId;
  label: string;
  field: ConditionField;
  /** The least detailed check that can answer it. */
  needs: 'fast' | 'deep';
}

export const WATCH_CONDITIONS: readonly WatchConditionDefinition[] = Object.freeze([
  { id: 'registered', label: 'Still registered', field: 'availability', needs: 'fast' },
  { id: 'unregistered', label: 'Still not registered', field: 'availability', needs: 'fast' },
  { id: 'registrar', label: 'Same registrar', field: 'registrarName', needs: 'fast' },
  { id: 'nameservers', label: 'Same nameservers', field: 'nameservers', needs: 'fast' },
  { id: 'no_mail', label: 'No mail server (MX)', field: 'hasMx', needs: 'deep' },
  { id: 'parked', label: 'Website still parked', field: 'activityStatus', needs: 'deep' },
  { id: 'no_password', label: 'No password field seen', field: 'hasPasswordField', needs: 'deep' },
] as const);

const DEFINITIONS = new Map(WATCH_CONDITIONS.map(definition => [definition.id, definition]));
const SOURCES = new Set<unknown>(['rdap', 'whois', 'dns']);

export const watchConditionDefinition = (id: WatchConditionId): WatchConditionDefinition => DEFINITIONS.get(id)!;

/** What one check said about a field. `undefined` means that it could not answer. */
export interface ConditionObservation { value: unknown; source: RegistrationSupplier | null; nullMx?: boolean | undefined }

export type ConditionState = 'holds' | 'broken' | 'unchecked';

/** The one rule behind saved conditions, later checks and the preview of past checks. */
export function assessWatchCondition(condition: Pick<WatchCondition, 'id' | 'source' | 'value'>, seen: ConditionObservation): ConditionState {
  const { value } = seen;
  if (value === undefined || value === null) return 'unchecked';
  switch (condition.id) {
    case 'registered': return value === 'available' ? 'broken' : 'holds';
    case 'unregistered': return value === 'available' ? 'holds' : 'broken';
    case 'no_mail': return value === true ? 'broken' : 'holds';
    case 'no_password': return value === true ? 'broken' : 'holds';
    // A site that could not be reached does not show that parking ended.
    case 'parked': return value === 'parked' ? 'holds' : value === 'unreachable' || value === 'unknown' ? 'unchecked' : 'broken';
    case 'registrar':
    case 'nameservers': {
      // Two publishers can state different values for one registration, so only the confirmed source can break this.
      if (!condition.source || seen.source !== condition.source) return 'unchecked';
      const equal = condition.id === 'registrar' ? registrarComparisonKey(condition.value) === registrarComparisonKey(value)
        : JSON.stringify(normalizeWatchNameservers(condition.value)) === JSON.stringify(normalizeWatchNameservers(value));
      return equal ? 'holds' : 'broken';
    }
  }
}

/** What the evidence shows, without reading a missing answer as an absence. */
export function describeConditionEvidence(id: WatchConditionId, seen: ConditionObservation, format: (value: unknown) => string): string {
  const { value } = seen;
  if (value === undefined || value === null) return 'No comparable answer is saved.';
  if (id === 'no_mail') return value === true ? 'A mail server (MX) is set.' : seen.nullMx ? 'The domain states that it accepts no mail (Null MX).' : 'No MX record was seen.';
  if (id === 'no_password') return value === true ? 'A password field was seen on the page.' : 'No password field was seen on the page that was checked.';
  if (id === 'parked') return `The website is recorded as: ${format(value)}.`;
  return `${id === 'registrar' ? 'Registrar' : id === 'nameservers' ? 'Nameservers' : 'Registration'}: ${format(value)}.`;
}

const registrarValue = (value: unknown) => typeof value === 'string' && value.length <= 300 && !/[\x00-\x1f\x7f]/u.test(value) ? value.trim() : '';

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Read saved conditions. An entry that is not one of the fixed conditions, or has no confirmed evidence, is not kept. */
export function normalizeWatchConditions(raw: unknown): WatchCondition[] {
  const output = new Map<string, WatchCondition>();
  for (const item of (Array.isArray(raw) ? raw : []).slice(0, MAX_WATCH_CONDITIONS * 4)) {
    const input = record(item), definition = DEFINITIONS.get(input?.id as WatchConditionId);
    const confirmedAt = normalizeExplicitIsoTimestamp(input?.confirmedAt);
    // The two registration conditions exclude each other, so the first one is kept.
    if (!input || !definition || !confirmedAt || output.has(definition.field) || output.size >= MAX_WATCH_CONDITIONS) continue;
    const condition: WatchCondition = { id: definition.id, confirmedAt };
    if (definition.id === 'registrar' || definition.id === 'nameservers') {
      const value = definition.id === 'registrar' ? registrarValue(input.value) : normalizeWatchNameservers(input.value);
      // A full set of names may have been cut short, so it cannot be compared.
      if (!value.length || Array.isArray(value) && value.length >= MAX_WATCHLIST_NAMESERVERS) continue;
      condition.source = SOURCES.has(input.source) ? input.source as RegistrationSupplier : null;
      condition.value = value;
    }
    output.set(definition.field, condition);
  }
  return WATCH_CONDITIONS.flatMap(definition => { const kept = output.get(definition.field); return kept?.id === definition.id ? [kept] : []; });
}
