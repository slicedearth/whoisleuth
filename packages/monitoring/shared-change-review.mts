// Changes that one saved check recorded with the same values on several domains. A group is a way to read the waiting
// changes side by side. It decides nothing: every domain and Brand keeps its own review.

import { sha256IdentityHex } from '../evidence/record-identity.mts';
import {
  comparableWatchlistValue, formatWatchlistValue, hasComparableSupplier, memberObservedAt, sharedWatchlistValueKey, watchlistFieldLabel,
  type WatchlistChange, type WatchlistComparableRecord, type WatchlistEntry, type WatchlistHistoryEvent,
} from '../workspace/watchlist-history.mts';
import { omittedCheckDetails } from '../workspace/watchlist-check-coverage.mts';
import { outstandingSequence } from '../workspace/watchlist-outstanding.mts';
import type { WatchlistReviewRow } from './watchlist-context-review.mts';

/** Groups that are offered at once, and domains that are named when a check could not compare them. */
export const MAX_SHARED_CHANGE_GROUPS = 40;
export const MAX_SHARED_CHANGE_MISSING = 100;

type Row = Pick<WatchlistReviewRow, 'domain' | 'brandProfileId' | 'view'>;

export interface SharedChangeField {
  field: string;
  label: string;
  /** The publisher of a registration value, or null for other evidence and for older records. */
  source: string | null;
  /** The values that the group shares, or null when its domains only share the field. */
  before: string | null;
  after: string | null;
}

export interface SharedChangeDifference {
  label: string;
  /**
   * `cut` means that the saved text may be shortened, so it cannot be shown to be equal. Without a recorded change, the
   * domain has a latest answer only (`current`), could not be compared (`missing`), or the history does not say (`unrecorded`).
   */
  state: 'different' | 'cut' | 'ambiguous' | 'unsourced' | 'current' | 'missing' | 'unrecorded';
  before: string | null;
  /** The value after the change, or the latest value without a recorded change. */
  after: string | null;
}

export interface SharedChangeMember {
  domain: string;
  /** Empty when the domain shares every value of the group. */
  differences: readonly SharedChangeDifference[];
  /** Other fields that the same check recorded for this domain. */
  also: readonly string[];
  /** Fields that later checks recorded for this domain, so its values here may not be its latest. */
  since: readonly string[];
}

export interface SharedChangeGroup {
  /** Names the check and the shared values. It stays the same while decisions are recorded. */
  id: string;
  /** Changes when this check or a later one records something else for these domains, so an open comparison can be refused. A review does not change it. */
  readonly evidence: string;
  checkedAt: string | null;
  mode: WatchlistHistoryEvent['mode'];
  /** `field` means that only the field is shared. That is a lead, not a shared value. */
  kind: 'values' | 'field';
  fields: readonly SharedChangeField[];
  sharing: readonly SharedChangeMember[];
  differing: readonly SharedChangeMember[];
  /** Domains whose latest saved check has no comparable value for one of the fields. Null when the history cannot say. */
  missing: { total: number; domains: readonly Readonly<{ domain: string; fields: readonly string[] }>[] } | null;
  /** Changes of this check that were counted without detail, so other domains can belong here. */
  omittedChanges: number;
  /** The keys of the waiting rows, see `sharedChangeRowKey`. */
  waiting: ReadonlySet<string>;
}

export interface SharedChangeReview {
  groups: readonly SharedChangeGroup[];
  omittedGroups: number;
}

export const sharedChangeRowKey = (row: Pick<Row, 'domain' | 'brandProfileId'>) => JSON.stringify([row.domain, row.brandProfileId]);

const fieldKey = (change: Pick<WatchlistChange, 'field' | 'source'>) => `${change.field}\0${change.source ?? ''}`;
const digest = (value: unknown) => sha256IdentityHex(new TextEncoder().encode(JSON.stringify(value)));

interface Recorded { change: WatchlistChange; field: string; tuple: string | null; ambiguous: boolean }

/** Each domain's recorded changes by field. A derived score follows the other evidence, so it neither makes nor splits a group. */
function recordedChanges(event: WatchlistHistoryEvent): Map<string, Map<string, Recorded>> {
  const domains = new Map<string, Map<string, Recorded>>();
  for (const change of event.changes) {
    if (change.field === 'riskScore') continue;
    const field = fieldKey(change), before = sharedWatchlistValueKey(change.field, change.before), after = sharedWatchlistValueKey(change.field, change.after);
    const fields = domains.get(change.domain) ?? new Map<string, Recorded>();
    domains.set(change.domain, fields);
    const prior = fields.get(field);
    if (prior) {
      if (JSON.stringify([prior.change.before, prior.change.after, prior.change.observedAt]) !==
          JSON.stringify([change.before, change.after, change.observedAt])) {
        prior.ambiguous = true;
        prior.tuple = null;
      }
      continue;
    }
    const comparable = before !== null && after !== null && hasComparableSupplier(change.field, change.source);
    fields.set(field, { change, field, tuple: comparable ? JSON.stringify([field, before, after]) : null, ambiguous: false });
  }
  return domains;
}

/**
 * The values that belong together: the one that most domains share, then every other value that at least half of those
 * domains also share. One domain with another value then stands out instead of splitting the group.
 */
function sharedPatterns(domains: ReadonlyMap<string, ReadonlyMap<string, Recorded>>): string[][] {
  const holders = new Map<string, Set<string>>();
  for (const [domain, fields] of domains) for (const { tuple } of fields.values()) {
    if (tuple === null) continue;
    const held = holders.get(tuple) ?? new Set<string>();
    holders.set(tuple, held.add(domain));
  }
  const open = [...holders].filter(([, held]) => held.size > 1).sort((left, right) => right[1].size - left[1].size || (left[0] < right[0] ? -1 : 1));
  const used = new Set<string>(), patterns: string[][] = [];
  for (const [tuple, held] of open) {
    if (used.has(tuple)) continue;
    const pattern = [tuple], fields = new Set([JSON.parse(tuple)[0] as string]), least = Math.max(2, Math.ceil(held.size / 2));
    let sharing = held;
    const overlaps = open.flatMap(([other, others]) => {
      if (other === tuple || used.has(other)) return [];
      const both = [...held].filter(domain => others.has(domain)).length;
      return both >= least ? [{ other, others, both }] : [];
    }).sort((left, right) => right.both - left.both || (left.other < right.other ? -1 : 1));
    for (const { other, others } of overlaps) {
      const field = JSON.parse(other)[0] as string, next = new Set([...sharing].filter(domain => others.has(domain)));
      if (fields.has(field) || next.size < least) continue;
      pattern.push(other); fields.add(field); sharing = next;
    }
    pattern.forEach(item => used.add(item));
    patterns.push(pattern);
  }
  return patterns;
}

const text = (field: string, value: unknown) => formatWatchlistValue(field, value).slice(0, 300);

/** `row` is the saved answer of this same check, when the list still has it. */
function member(domain: string, fields: ReadonlyMap<string, Recorded>, pattern: ReadonlyMap<string, string | null>, labels: ReadonlyMap<string, string>,
  row: WatchlistComparableRecord | undefined, since: readonly string[]): SharedChangeMember {
  const differences: SharedChangeDifference[] = [];
  for (const [field, tuple] of pattern) {
    const recorded = fields.get(field), label = labels.get(field)!;
    if (!recorded) {
      const [id, source] = field.split('\0') as [string, string];
      const value = hasComparableSupplier(id, source, row) ? comparableWatchlistValue(id, row) : undefined;
      differences.push({ label, state: !row ? 'unrecorded' : value === undefined ? 'missing' : 'current', before: null, after: value === undefined ? null : text(id, value) });
    } else if (recorded.ambiguous) {
      differences.push({ label, state: 'ambiguous', before: null, after: null });
    } else if (tuple === null || recorded.tuple !== tuple) differences.push({ label,
      state: !hasComparableSupplier(recorded.change.field, recorded.change.source) ? 'unsourced' : recorded.tuple === null ? 'cut' : 'different',
      before: text(recorded.change.field, recorded.change.before), after: text(recorded.change.field, recorded.change.after) });
  }
  return { domain, differences, also: [...fields].filter(([field]) => !pattern.has(field)).map(([, { change }]) => watchlistFieldLabel(change.field)), since };
}

/** Whether a waiting row still holds this recorded change. The time, the publisher and both values must agree. */
function waitsFor(row: Row, { change }: Recorded, checkedAt: string | null): boolean {
  return Boolean(row.view?.changes.some(waiting => waiting.field === change.field && waiting.source === (change.source ?? null)
    && outstandingSequence(waiting).steps.some(({ step, previous }) => (change.observedAt ? step.at === change.observedAt : step.at === null && (step.recordedBy ?? null) === checkedAt)
      && JSON.stringify(step.value) === JSON.stringify(change.after) && (previous === undefined || JSON.stringify(previous) === JSON.stringify(change.before)))));
}

/**
 * Group what the retained checks of one list recorded, for the rows that still wait. `rows` keep the order of the review
 * inbox, and the groups follow it.
 */
export function reviewSharedChanges(name: string, entry: Pick<WatchlistEntry, 'history' | 'results'>, rows: readonly Row[]): SharedChangeReview {
  const byDomain = new Map<string, { row: Row; place: number }[]>();
  const include = <T,>(map: Map<string, T[]>, key: string, value: T) => { const held = map.get(key); if (held) held.push(value); else map.set(key, [value]); };
  rows.forEach((row, place) => { if (row.view) include(byDomain, row.domain, { row, place }); });
  const latest = entry.history.length - 1, checked = new Map(entry.results.map(row => [row.domain, row]));
  const found: { build: () => SharedChangeGroup; place: number; size: number; kind: SharedChangeGroup['kind'] }[] = [];
  if (byDomain.size) entry.history.forEach((event, index) => {
    const domains = recordedChanges(event);
    if (domains.size < 2) return;
    const labels = new Map<string, string>(), sample = new Map<string, Recorded>();
    const holders = new Map<string, string[]>();
    for (const [domain, fields] of domains) for (const [field, recorded] of fields) {
      labels.set(field, watchlistFieldLabel(recorded.change.field));
      if (recorded.tuple !== null) sample.set(recorded.tuple, recorded);
      include(holders, field, domain);
    }
    // Checks can share a time, for example updates to different parts of a list.
    const place = entry.history.slice(0, index).filter(other => other.checkedAt === event.checkedAt && other.mode === event.mode).length;
    const answered = (domain: string, fields: ReadonlyMap<string, Recorded>) => {
      const row = index === latest ? checked.get(domain) : undefined, observedAt = [...fields.values()][0]!.change.observedAt;
      return row && observedAt && memberObservedAt(row) === observedAt ? row : undefined;
    };
    const later = new Map<string, WatchlistChange[]>();
    for (const next of entry.history.slice(index + 1)) for (const change of next.changes) if (domains.has(change.domain)) include(later, change.domain, change);
    const sinceThen = (domain: string) => [...new Set((later.get(domain) ?? []).map(change => watchlistFieldLabel(change.field)))];
    const populations = new Map<string, { involved: Set<string>; waiting: Set<string>; rank: number }>();
    const add = (kind: SharedChangeGroup['kind'], pattern: ReadonlyMap<string, string | null>) => {
      const keys = [...pattern.keys()];
      const key = JSON.stringify([...keys].sort());
      let population = populations.get(key);
      if (!population) {
        const involved = new Set<string>(), waiting = new Set<string>();
        let rank = Infinity;
        for (const [domain, fields] of domains) {
          if (!keys.some(field => fields.has(field))) continue;
          involved.add(domain);
          for (const item of byDomain.get(domain) ?? []) {
            if (!keys.some(field => {
              const recorded = fields.get(field);
              return recorded && !recorded.ambiguous && waitsFor(item.row, recorded, event.checkedAt);
            })) continue;
            waiting.add(sharedChangeRowKey(item.row));
            rank = Math.min(rank, item.place);
          }
        }
        population = { involved, waiting, rank };
        populations.set(key, population);
      }
      const { involved, waiting, rank } = population;
      if (!waiting.size) return;
      // A large list can yield hundreds of patterns. Only build the members for groups we actually show.
      const build = (): SharedChangeGroup => {
        const members = [...involved].map(domain => {
          const fields = domains.get(domain)!;
          return member(domain, fields, pattern, labels, answered(domain, fields), sinceThen(domain));
        });
        const fields = [...pattern].map(([field, tuple]): SharedChangeField => {
          const change = tuple === null ? null : sample.get(tuple)!.change, [id, source] = field.split('\0') as [string, string];
          return { field: id, label: labels.get(field)!, source: source || null, before: change && text(id, change.before), after: change && text(id, change.after) };
        });
        let evidence: string | undefined;
        return {
          id: digest([name, event.checkedAt, event.mode, place, kind, [...pattern]]).slice(0, 24),
          get evidence() { return evidence ??= digest([event.resultCount, event.omittedChanges, event.changes.filter(change => involved.has(change.domain)), [...involved].map(domain => later.get(domain) ?? [])]); },
          checkedAt: event.checkedAt, mode: event.mode, kind, fields,
          sharing: kind === 'values' ? members.filter(item => !item.differences.length) : [],
          differing: kind === 'values' ? members.filter(item => item.differences.length) : members,
          missing: index === latest ? missingComparisons(entry, fields, involved) : null,
          omittedChanges: omittedCheckDetails(event), waiting,
        };
      };
      found.push({ place: rank, size: waiting.size, kind, build });
    };
    const patterned = new Set<string>();
    for (const pattern of sharedPatterns(domains)) {
      const fields = new Map(pattern.map(tuple => [JSON.parse(tuple)[0] as string, tuple] as const));
      fields.forEach((_, field) => patterned.add(field));
      add('values', new Map([...fields].sort(([left], [right]) => labels.get(left)! < labels.get(right)! ? -1 : 1)));
    }
    // Fields that changed on exactly the same domains without any shared value are one lead.
    const leads = new Map<string, string[]>();
    for (const [field, held] of holders) if (held.length > 1 && !patterned.has(field)) include(leads, held.join('\n'), field);
    for (const fields of leads.values()) add('field', new Map(fields.map(field => [field, null])));
  });
  found.sort((left, right) => Number(left.kind === 'field') - Number(right.kind === 'field') || left.place - right.place || right.size - left.size);
  return { groups: found.slice(0, MAX_SHARED_CHANGE_GROUPS).map(item => item.build()), omittedGroups: Math.max(0, found.length - MAX_SHARED_CHANGE_GROUPS) };
}

/** Only the latest saved row of a domain says what could be compared. The history keeps changes, not every answer. */
function missingComparisons(entry: Pick<WatchlistEntry, 'results'>, fields: readonly SharedChangeField[], involved: ReadonlySet<string>): NonNullable<SharedChangeGroup['missing']> {
  const domains = entry.results.flatMap(row => {
    if (involved.has(row.domain)) return [];
    const absent = fields.filter(({ field, source }) => !hasComparableSupplier(field, source, row) || comparableWatchlistValue(field, row) === undefined).map(field => field.label);
    return absent.length ? [{ domain: row.domain, fields: absent }] : [];
  });
  return { total: domains.length, domains: domains.slice(0, MAX_SHARED_CHANGE_MISSING) };
}
