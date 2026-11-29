// Resellers named by the registration sources of one Lookup. Registry RDAP,
// registrar RDAP and WHOIS stay separately attributed: an identical name from
// several sources is listed once with every source that published it. A
// redaction placeholder is not a reseller, and an absent reseller says nothing
// about whether the domain was sold through one.

import { isRedactionMarker } from '../evidence/redaction-markers.mts';

export type RegistrationResellerSource = 'Registry RDAP' | 'Registrar RDAP' | 'WHOIS';

export type RegistrationReseller = Readonly<{
  name: string;
  sources: readonly RegistrationResellerSource[];
}>;

export const MAX_REGISTRATION_RESELLERS = 3;
const MAX_RESELLER_NAME_LENGTH = 160;
const MAX_ENTITIES_READ = 5;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function resellerName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, MAX_RESELLER_NAME_LENGTH);
  return name && !isRedactionMarker(name) ? name : null;
}

function rdapResellers(parsed: unknown): string[] {
  const entities = record(record(parsed).entitiesByRole).reseller;
  if (!Array.isArray(entities)) return [];
  return entities.slice(0, MAX_ENTITIES_READ).flatMap((value) => {
    const entity = record(value);
    const name = resellerName(entity.name) ?? resellerName(entity.org) ?? resellerName(entity.handle);
    return name ? [name] : [];
  });
}

/** Accepts a Lookup response or CLI Lookup document with `rdap` and `whois` members. */
export function registrationResellers(lookup: unknown): readonly RegistrationReseller[] {
  const rdap = record(record(lookup).rdap);
  const candidates: [string, RegistrationResellerSource][] = [
    ...rdapResellers(rdap.parsed).map((name) => [name, 'Registry RDAP'] as [string, RegistrationResellerSource]),
    ...rdapResellers(record(rdap.registrarRdap).parsed).map((name) => [name, 'Registrar RDAP'] as [string, RegistrationResellerSource]),
  ];
  const whoisName = resellerName(record(record(record(lookup).whois).parsed).reseller);
  if (whoisName) candidates.push([whoisName, 'WHOIS']);
  const byName = new Map<string, { name: string; sources: RegistrationResellerSource[] }>();
  for (const [name, source] of candidates) {
    const key = name.toLowerCase();
    const existing = byName.get(key);
    if (existing) {
      if (!existing.sources.includes(source)) existing.sources.push(source);
    } else if (byName.size < MAX_REGISTRATION_RESELLERS) {
      byName.set(key, { name, sources: [source] });
    }
  }
  return Object.freeze([...byName.values()].map((item) => Object.freeze({ name: item.name, sources: Object.freeze(item.sources) })));
}
