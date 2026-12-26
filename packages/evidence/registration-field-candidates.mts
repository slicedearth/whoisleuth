import { registrationValueLimited, type registrationPublications, type RegistrationPublication } from './registration-nameservers.mts';
import { registrationDate } from './registry-dates.mts';
import type { RegistrationHistoryField } from './registration-history-fields.mts';

// Every published value of one registration field that a retained answer still holds, with the reason that the value
// shown to the reader came from another publication. Nothing is chosen here: the caller states what its own rule chose.

export interface RegistrationCandidate {
  /** The publication, or null when the retained copy does not name it. */
  source: string | null;
  value: string;
  /** The date as its registry wrote it, when that text was kept. */
  published?: string | null;
  names?: readonly string[];
  state: string;
  complete: boolean | null;
  observedAt: string | null;
}
export interface RegistrationFieldReading {
  chosen: RegistrationCandidate | null;
  others: readonly (RegistrationCandidate & Readonly<{ reason: string }>)[];
}
export type RegistrationReadings = Readonly<Record<RegistrationHistoryField, RegistrationFieldReading>>;
type Clock = Readonly<{ state: string; complete: boolean | null; observedAt: string | null }>;

const entity = (value: unknown): string | null => {
  const item = value && typeof value === 'object' && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : null;
  const name = item ? item.name ?? item.org ?? item.handle : value;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
};
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && Boolean(item)) : [];

/** What one publication states for a field, whether or not the Lookup used it. */
function publishedCandidate(field: RegistrationHistoryField, publication: RegistrationPublication, clock: Clock): RegistrationCandidate | null {
  const base = { source: publication.label, state: clock.state, observedAt: clock.observedAt };
  if (field === 'created' || field === 'expires') {
    const date = registrationDate(publication.parsed, field === 'created' ? 'createdDate' : 'expiryDate', clock.observedAt);
    return date.value === null ? null : { ...base, value: date.value, published: date.raw, complete: publication.unbound || !date.complete ? false : clock.complete };
  }
  const complete = registrationValueLimited(publication, field) ? false : clock.complete;
  if (field === 'registrar') {
    const name = entity(publication.parsed.registrar);
    return name === null ? null : { ...base, value: name, complete };
  }
  const names = strings(publication.parsed.nameservers);
  return names.length ? { ...base, value: names.join(', '), names, complete } : null;
}

/** Why a value that the copy still holds is not the one it shows. Each reason follows from the retained publications. */
function passedOverReason(field: RegistrationHistoryField, publication: RegistrationPublication, chosen: string | null, whoisLeads: boolean): string {
  if (publication.mismatched) return 'Its publication names another domain.';
  if (publication.unnamed && !whoisLeads) return 'Its publication does not name this domain.';
  if (whoisLeads && publication.id === 'rdap') return 'WHOIS names this domain and the RDAP answer does not.';
  if (publication.id === 'whois' && chosen === 'Registry RDAP') return 'Registry RDAP is read before WHOIS.';
  if (publication.id === 'rdap' && chosen === 'WHOIS' && (field === 'created' || field === 'expires')) return 'WHOIS publishes this date itself. The RDAP answer supported it only through the registration decision.';
  return 'This copy does not record why it was not used.';
}

type ShownValue = Readonly<{ source: string; value: string | null; sourceState: string; complete: boolean | null; observedAt: string | null }>;

/** Pairs the value that a copy shows with every other value it holds. `repeatedNames` are the nameservers that the decision repeats. */
export function registrationReadings(
  publications: ReturnType<typeof registrationPublications>,
  clocks: Readonly<Record<'rdap' | 'whois', Clock>>,
  shown: (field: RegistrationHistoryField) => ShownValue | null | undefined,
  repeatedNames: unknown,
): RegistrationReadings {
  const read = (field: RegistrationHistoryField): RegistrationFieldReading => {
    const display = shown(field);
    const sources = [publications.rdap, publications.whois].map(publication => ({ publication, candidate: publishedCandidate(field, publication, clocks[publication.id]) }));
    // A replay can display out-of-scope content for diagnosis. Keep it as an alternative, never the selected value.
    const supplier = sources.find(({ publication }) => publication.label === display?.source);
    const value = supplier?.publication.unbound ? null : display;
    const own = value?.value ? sources.find(({ publication, candidate }) => candidate && publication.label === value.source)?.candidate : null;
    const names = strings(repeatedNames);
    const chosen = !value?.value ? null : own ? { ...own, state: value.sourceState, complete: own.complete === false || value.sourceState === 'partial' ? false : value.complete }
      : { source: value.source, value: value.value, ...(field === 'nameservers' && names.length ? { names, value: names.join(', ') } : {}), state: value.sourceState, complete: value.complete, observedAt: value.observedAt };
    return { chosen, others: sources.flatMap(({ publication, candidate }) => candidate && candidate !== own
      ? [{ ...candidate, reason: publication.registrarAmbiguous && field === 'registrar' ? 'It lists more than one registrar.' : passedOverReason(field, publication, chosen?.source ?? null, publications.whoisLeads) }] : []) };
  };
  return { registrar: read('registrar'), created: read('created'), expires: read('expires'), nameservers: read('nameservers') };
}
