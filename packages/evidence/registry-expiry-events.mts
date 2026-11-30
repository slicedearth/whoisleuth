import { registryDateIso } from './registry-dates.mts';

const TYPES = [
  { action: 'expiration', label: 'Registry expiry event' },
  { action: 'registrar expiration', label: 'Registrar registration expiration event' },
] as const;
const MAX_INSPECTED_EVENTS = 64;
const MAX_DATE_TEXT = 1_024;

function own(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

/** Retained publication events only: neither type is an account or billing fact. */
export function describeRegistryExpiryEvents(parsed: unknown, publicationComplete: boolean) {
  const events = own(parsed, 'events');
  const inventory = Array.isArray(events) ? events.slice(0, MAX_INSPECTED_EVENTS) : [];
  const partial = !publicationComplete || !Array.isArray(events) || events.length > inventory.length
    || inventory.some(event => typeof own(event, 'action') !== 'string')
    || own(parsed, 'eventsTruncated') === true || own(parsed, 'serverTruncated') === true;
  return TYPES.map(({ action, label }) => {
    const dates = new Map<string, string>();
    let invalid = false;
    for (const event of inventory) {
      if (own(event, 'action') !== action) continue;
      const value = own(event, 'date');
      const iso = typeof value === 'string' && value.length <= MAX_DATE_TEXT && !/[\u0000-\u001f\u007f]/u.test(value) ? registryDateIso(value) : null;
      if (typeof value === 'string' && iso !== null) dates.set(value, iso);
      else invalid = true;
    }
    const state = new Set(dates.values()).size > 1 ? 'conflicting'
      : partial || invalid ? 'incomplete'
      : dates.size ? 'reported' : 'not_reported';
    return { action, label, state, dates: [...dates.keys()] } as const;
  });
}
