// Cross-runtime deterministic normalization for lifecycle dates published by RDAP and
// WHOIS services. Raw upstream strings remain the provenance source; these
// helpers only produce additive Date/ISO companions for comparison, storage,
// and presentation.

import { normalizeExplicitIsoTimestamp, qualifyObservationTime as registrationTime } from './observation.mts';

const REGISTRY_MONTHS: Readonly<Record<string, number>> = Object.freeze({
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
});
const REGISTRY_MONTH_NAMES: Readonly<Record<string, number>> = Object.freeze({
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
});

function utcDateFromParts(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
): Date | null {
  if (![year, month, day, hour, minute, second, millisecond].every(Number.isInteger)) return null;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1
    || hour < 0 || hour > 23 || minute < 0 || minute > 59
    || second < 0 || second > 59 || millisecond < 0 || millisecond > 999) return null;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millisecond));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
    || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute
    || date.getUTCSeconds() !== second || date.getUTCMilliseconds() !== millisecond) return null;
  return date;
}

// Parse the explicit non-ISO formats observed across supported ccTLD WHOIS
// services before considering ISO-shaped input. Runtime Date parsing treats
// dotted dates ambiguously and timezone-less timestamps in the host's local
// timezone, so every accepted shape is validated and normalized through UTC.
function parseRegistryDate(input: unknown): Date | null {
  if (typeof input !== 'string') return null;
  // The documented .nz WHOIS examples place one space before the RFC3339
  // `T` separator. Canonicalize that registry-specific presentation quirk
  // before applying the existing strict ISO-shaped parser.
  const value = input.trim()
    .replace(/^(\d{4}-\d{2}-\d{2})[ ]+[Tt](?=\d{2}:)/, '$1T')
    // The .ee WHOIS service separates an otherwise ISO-shaped numeric
    // timezone from its clock with one space.
    .replace(/^(\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?)[ ]+([+-]\d{2}:?\d{2})$/, '$1$2');
  if (!value) return null;

  // DD.MM.YYYY[ HH:MM:SS] - e.g. 14.03.2024 10:46:48
  let match = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?$/);
  if (match) {
    const [, day = '', month = '', year = '', hour = '0', minute = '0', second = '0'] = match;
    return utcDateFromParts(+year, +month, +day, +(hour || 0), +(minute || 0), +(second || 0));
  }

  // YYYY. MM. DD. - e.g. 2006. 09. 18.
  match = value.match(/^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\.?$/);
  if (match) {
    const [, year = '', month = '', day = ''] = match;
    return utcDateFromParts(+year, +month, +day);
  }

  // YYYY.MM.DD HH:MM:SS - used by NASK's .pl WHOIS service.
  match = value.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})$/);
  if (match) {
    const [, year = '', month = '', day = '', hour = '', minute = '', second = ''] = match;
    return utcDateFromParts(+year, +month, +day, +hour, +minute, +second);
  }

  // YYYY/MM/DD - an unambiguous year-first form used by CIRA WHOIS.
  match = value.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (match) {
    const [, year = '', month = '', day = ''] = match;
    return utcDateFromParts(+year, +month, +day);
  }

  // YYYYMMDD with an optional time or Registro.br contact-reference suffix.
  // The raw value remains available as provenance while the validated date
  // and optional clock time are projected into the additive ISO companion.
  match = value.match(/^(\d{4})(\d{2})(\d{2})(?:\s+(\d{1,2}):(\d{2}):(\d{2})|\s+#[0-9]{1,20})?$/);
  if (match) {
    const [, year = '', month = '', day = '', hour = '0', minute = '0', second = '0'] = match;
    return utcDateFromParts(+year, +month, +day, +(hour || 0), +(minute || 0), +(second || 0));
  }

  // YYYY-Mon-DD. - e.g. 1999-Feb-16.
  match = value.match(/^(\d{4})-([A-Za-z]{3})-(\d{1,2})\.?$/);
  if (match) {
    const month = REGISTRY_MONTHS[(match[2] ?? '').toLowerCase()];
    return month ? utcDateFromParts(+(match[1] ?? ''), month, +(match[3] ?? '')) : null;
  }

  // DD-Mon-YYYY[ HH:MM:SS] - used by several ICANN-style ccTLD services.
  match = value.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?$/);
  if (match) {
    const month = REGISTRY_MONTHS[(match[2] ?? '').toLowerCase()];
    return month
      ? utcDateFromParts(
        +(match[3] ?? ''),
        month,
        +(match[1] ?? ''),
        +(match[4] || 0),
        +(match[5] || 0),
        +(match[6] || 0),
      )
      : null;
  }

  // DD-MM-YYYY - the day-first form published by the currently profiled
  // registries that use bare numeric hyphen dates. A future month-first
  // source must receive its own marker-gated parser rather than reusing this
  // global shape. The four-digit final year remains distinct from ISO below.
  match = value.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (match) {
    const [, day = '', month = '', year = ''] = match;
    return utcDateFromParts(+year, +month, +day);
  }

  // YYYY-MM-DD HH:MM:SS (GMT+H:MM) - the explicit offset form published by
  // the Kazakhstan registry. Parentheses and the GMT marker are required so
  // unrelated prose is not accepted as a lifecycle timestamp.
  match = value.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})\s+\(GMT([+-])(\d{1,2}):(\d{2})\)$/i);
  if (match) {
    const [
      ,
      year = '',
      month = '',
      day = '',
      hour = '',
      minute = '',
      second = '',
      sign = '',
      offsetHours = '',
      offsetMinutes = '',
    ] = match;
    const local = utcDateFromParts(+year, +month, +day, +hour, +minute, +second);
    if (!local || +offsetHours > 23 || +offsetMinutes > 59) return null;
    const offsetMs = (+offsetHours * 60 + +offsetMinutes) * 60000;
    return new Date(local.getTime() + (sign === '+' ? -offsetMs : offsetMs));
  }

  // DD-MM-YYYY HH:MM:SS GMT+H - the Tunisian registry's bounded local-time
  // presentation. Accept an optional minute component but require the GMT
  // marker and validate the calendar and offset before normalization.
  match = value.match(/^(\d{1,2})-(\d{1,2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+GMT([+-])(\d{1,2})(?::(\d{2}))?$/i);
  if (match) {
    const [
      ,
      day = '',
      month = '',
      year = '',
      hour = '',
      minute = '',
      second = '',
      sign = '',
      offsetHours = '',
      offsetMinutes = '0',
    ] = match;
    const local = utcDateFromParts(+year, +month, +day, +hour, +minute, +second);
    if (!local || +offsetHours > 23 || +offsetMinutes > 59) return null;
    const offsetMs = (+offsetHours * 60 + +offsetMinutes) * 60000;
    return new Date(local.getTime() + (sign === '+' ? -offsetMs : offsetMs));
  }

  // DD Mon YYYY - the compact English month form published by THNIC.
  match = value.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  if (match) {
    const month = REGISTRY_MONTHS[(match[2] ?? '').toLowerCase()];
    return month ? utcDateFromParts(+(match[3] ?? ''), month, +(match[1] ?? '')) : null;
  }

  // Ordinal-day Month YYYY[ at HH:MM:SS.sss] - the English form published
  // by the Channel Islands registry. The suffix and `at` token are required
  // so ordinary prose containing a month name is not accepted as lifecycle
  // evidence.
  match = value.match(/^(\d{1,2})(st|nd|rd|th)\s+([A-Za-z]{3,9})\s+(\d{4})(?:\s+at\s+(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?)?$/i);
  if (match) {
    const day = +(match[1] ?? '');
    const suffix = (match[2] ?? '').toLowerCase();
    const expectedSuffix = day % 100 >= 11 && day % 100 <= 13
      ? 'th'
      : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] || 'th');
    if (suffix !== expectedSuffix) return null;
    const monthText = (match[3] ?? '').toLowerCase();
    const month = REGISTRY_MONTH_NAMES[monthText] || REGISTRY_MONTHS[monthText];
    const millisecond = match[8] ? Number(`${match[8]}00`.slice(0, 3)) : 0;
    return month
      ? utcDateFromParts(
        +(match[4] ?? ''), month, day, +(match[5] || 0), +(match[6] || 0),
        +(match[7] || 0), millisecond,
      )
      : null;
  }

  // Ddd Mon DD YYYY[ HH:MM:SS] - the English textual form used by the
  // Belgian registry. Weekday text is presentation-only; the validated
  // calendar components determine the canonical UTC companion.
  match = value.match(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?$/i);
  if (match) {
    const month = REGISTRY_MONTHS[(match[1] ?? '').toLowerCase()];
    return month
      ? utcDateFromParts(
        +(match[3] ?? ''),
        month,
        +(match[2] ?? ''),
        +(match[4] || 0),
        +(match[5] || 0),
        +(match[6] || 0),
      )
      : null;
  }

  // Month DD YYYY - ISNIC publishes English month names with variable
  // spacing and no timezone. Keep the accepted shape narrow and accept only
  // the twelve exact English names from a fixed table.
  match = value.match(/^([A-Za-z]{3,9})\s+(\d{1,2})\s+(\d{4})$/);
  if (match) {
    const month = REGISTRY_MONTH_NAMES[(match[1] ?? '').toLowerCase()];
    return month ? utcDateFromParts(+(match[3] ?? ''), month, +(match[2] ?? '')) : null;
  }

  // ISO 8601-shaped dates and timestamps. A missing timezone is deliberately
  // interpreted as UTC so Express and function deployments agree.
  match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:([Zz])|([+-])(\d{2}):?(\d{2}))?)?$/);
  if (!match) return null;
  const [
    ,
    year = '',
    month = '',
    day = '',
    hour = '0',
    minute = '0',
    second = '0',
    fraction,
    zulu,
    offsetSign,
    offsetHours = '0',
    offsetMinutes = '0',
  ] = match;
  const millisecond = fraction ? Number(`${fraction}000`.slice(0, 3)) : 0;
  const local = utcDateFromParts(+year, +month, +day, +(hour || 0), +(minute || 0), +(second || 0), millisecond);
  if (!local) return null;
  if (!offsetSign || zulu) return local;
  const offsetHour = +offsetHours;
  const offsetMinute = +offsetMinutes;
  if (offsetHour > 23 || offsetMinute > 59) return null;
  const offsetMs = (offsetHour * 60 + offsetMinute) * 60000;
  return new Date(local.getTime() + (offsetSign === '+' ? -offsetMs : offsetMs));
}

function registryDateIso(value: unknown): string | null {
  const date = parseRegistryDate(value);
  return date ? date.toISOString() : null;
}

type Publication = Readonly<Record<string, unknown>>;
export type RegistrationDateField = 'createdDate' | 'expiryDate' | 'updatedDate';
export const DATE_ONLY_ORDER_UNKNOWN = 'Date only, with no time or time zone. The day is later than the UTC check date, so it cannot be used for chronology.';

export { registrationTime };

/** A partial collector explicitly clearing its timestamp is not the same as
 * an older record omitting the field. Never recover that time from raw data. */
export function registrationClockRejected(source: 'rdap' | 'whois', diagnostic: Publication): boolean {
  if (diagnostic.timeStatus !== undefined) {
    return diagnostic.timeStatus !== 'accepted' && diagnostic.timeStatus !== 'legacy';
  }
  return diagnostic.status === 'partial' && diagnostic[source === 'rdap' ? 'fetchedAt' : 'queriedAt'] === null;
}

/** When one server in a WHOIS chain gave its own answer, so that its contact never takes another server's time.
 * Null when that time is missing, is after the boundary, or does not follow the queries before it. */
export function whoisAnswerTime(chain: unknown, hop: unknown, boundary?: unknown): string | null {
  if (!Array.isArray(chain) || typeof hop !== 'number' || !Number.isInteger(hop) || hop < 1 || hop >= chain.length) return null;
  let previous = '', time: string | null = null;
  for (const answer of chain.slice(0, hop + 1) as (Publication | null | undefined)[]) {
    if (typeof answer?.server !== 'string' || !answer.server.trim()) return null;
    time = answer.queriedAt == null ? null : normalizeExplicitIsoTimestamp(answer.queriedAt);
    if (answer.queriedAt != null && (!time || time < previous)) return null;
    previous = time ?? previous;
  }
  return chain[hop].error == null ? registrationTime(time, boundary ?? time).observedAt : null;
}

/** A cleared or contradictory clock must not be treated like a field omitted
 * by an older writer. The empty string keeps registrationDate constrained. */
export function rdapPublicationTime(source: Publication, diagnostic: Publication, boundary?: unknown) {
  if (registrationClockRejected('rdap', diagnostic)) return '';
  const value = source.fetchedAt ?? diagnostic.fetchedAt;
  if (value == null) return null;
  const time = registrationTime(value, boundary ?? value).observedAt;
  if (!time || (diagnostic.fetchedAt != null && normalizeExplicitIsoTimestamp(diagnostic.fetchedAt) !== time)) return '';
  return time;
}

// Display can retain an incomplete publication's date. Compact projections,
// comparisons and chronology must additionally require complete === true.
// A repeated availability value belongs to the same source, not a new one.
export function registrationDate(
  publication: Publication,
  field: RegistrationDateField,
  observedAt?: unknown,
  boundary?: unknown,
  fallback?: Publication,
): { value: string | null; raw: string | null; iso: string | null; complete: boolean; sourceComplete: boolean; dateOnlyOrderUnknown: boolean } {
  const created = field === 'createdDate';
  const expiry = field === 'expiryDate';
  const alias = created ? 'created' : expiry ? 'expires' : 'updated';
  const action = created ? 'registration' : expiry ? 'expiration' : 'last changed';
  const observed = normalizeExplicitIsoTimestamp(observedAt);
  const limit = normalizeExplicitIsoTimestamp(boundary);
  function limited(source: Publication) {
    const omitted = source.fieldsTruncated;
    return source.eventsTruncated === true || source.serverTruncated === true
      || source.truncated === true || source.complete === false || source.chainStatus === 'partial'
      || source[field + 'Truncated'] === true
      || Array.isArray(omitted) && (omitted.length > 64 || omitted.includes('events') || omitted.includes('lifecycle')
        || omitted.includes(field) || omitted.includes(field + 'Iso'));
  }
  let sourceComplete = !limited(publication);
  let complete = sourceComplete && !(observedAt != null && !observed
    || boundary != null && !limit || observed && limit && observed > limit);
  const lifecycle = publication.lifecycle && typeof publication.lifecycle === 'object'
    ? publication.lifecycle as Publication : {};
  let raw: string | null = null, value: string | null = null, iso: string | null = null;
  let hasClock = false, laterDay: string | null = null;
  function retain(input: unknown, companion: boolean) {
    if (input == null) return;
    if (typeof input !== 'string' || input.length > 64) { complete = false; return; }
    const time = companion ? normalizeExplicitIsoTimestamp(input) : registryDateIso(input);
    if (!time || iso && iso !== time) complete = false;
    if (time && !expiry && (observed && time > observed || limit && time > limit)) laterDay = time.slice(0, 10);
    value ??= input;
    iso ??= time;
    if (!companion) {
      raw ??= input;
      // All accepted clock forms contain a colon. A generated ISO companion does not supply a source clock.
      if (input.includes(':')) hasClock = true;
    }
  }
  for (const key of [field + 'Iso', alias + 'Iso', field, alias]) {
    retain(lifecycle[key], key.endsWith('Iso'));
    retain(publication[key], key.endsWith('Iso'));
  }
  // Legacy publications may only carry events. Apply the parser's earliest
  // registration / latest update or expiry rule, never first array position.
  const events = publication.events;
  if (events != null && (!Array.isArray(events) || events.length > 100)) complete = false;
  else if (Array.isArray(events)) {
    let selected: string | null = null, selectedTime: string | null = null;
    for (const event of events) {
      if (typeof event?.action !== 'string') { complete = false; continue; }
      if (event.action !== action) continue;
      const time = typeof event.date === 'string' && event.date.length <= 64 ? registryDateIso(event.date) : null;
      if (!time) { complete = false; continue; }
      if (!selectedTime || (created ? time < selectedTime : time > selectedTime)) {
        selected = event.date;
        selectedTime = time;
      }
    }
    retain(selected, false);
  }
  if (!value && fallback) {
    if (limited(fallback)) {
      sourceComplete = false;
      complete = false;
    }
    retain(fallback[field + 'Iso'], true);
    retain(fallback[field], false);
  }
  // Only consistent values can still be complete. Keep the chronology gate for both calendar dates and instants,
  // but never present a parser's midnight as the time of an event that the source could not place before capture.
  const dateOnlyOrderUnknown = complete && laterDay !== null && raw !== null && !hasClock;
  return { value: dateOnlyOrderUnknown ? laterDay : value, raw, iso, complete: complete && laterDay === null,
    sourceComplete, dateOnlyOrderUnknown };
}

export { parseRegistryDate, registryDateIso };
