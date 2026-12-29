import { encodeBase64url } from '../../../lib/base64url.mts';
import { recordOrNull } from '../../../lib/json-record.mts';
import {
  MAX_MONITOR_CHOICE_NOTE_BYTES,
  MONITOR_CHOICE_NOTE_SCHEMA,
  MONITOR_CHOICE_NOTE_VERSION,
} from '../../../packages/contracts/monitoring-portability.mts';
import { ALLOWED_SCHEDULE_INTERVAL_HOURS } from '../../../packages/monitoring/scheduled-monitor-model.mts';
import { MONITOR_CHOICE_LIFETIME_MS, monitorChoiceEnded } from './monitor-choice-key.ts';
import type { ScheduledWatchlist } from './scheduled-monitoring.ts';
import type { WatchlistEntry, Watchlists } from './watchlists.ts';

// Reloading a page in the wrong version loses an unsent hosted change. This note lets the analyst compare that choice with the
// lists that the new page reads. It cannot make a change: it holds no list content, command, review or content precondition.
/**
 * What this page knows about sending a choice. The host refused it or it was not sent, this exact choice was sent without a
 * confirmed result, or an earlier change for the same list was. No later list turns an unknown result into a known one.
 */
const DELIVERIES = ['not_accepted', 'unknown', 'earlier_unknown'] as const;
type MonitorChoiceDelivery = (typeof DELIVERIES)[number];
export type MonitorChoice = Readonly<{
  localName: string;
  entry: WatchlistEntry;
  /** The hosted copy to replace, or null when the list was not scheduled yet. */
  hosted: ScheduledWatchlist | null;
  /** The chosen interval, or null when a replacement keeps the hosted one. */
  intervalHours: number | null;
  delivery: MonitorChoiceDelivery;
}>;
/** The parts of a sent change that tell it apart from a later selection for the same list. */
export type SentMonitorChoice = Readonly<{
  entry: WatchlistEntry;
  hostedId: string | null;
  intervalHours: number | null;
}>;

/** Keyed digests. The parts are separate, so that a comparison can say what changed. */
type SourceMark = Readonly<{ list: string; domains: string; state: string }>;
export type MonitorChoiceNote = Readonly<{
  schema: typeof MONITOR_CHOICE_NOTE_SCHEMA;
  version: typeof MONITOR_CHOICE_NOTE_VERSION;
  createdAt: string;
  expiresAt: string;
  action: 'schedule' | 'replace';
  interval: Readonly<{ from: number | null; to: number }> | null;
  delivery: MonitorChoiceDelivery;
  saved: SourceMark;
  hosted: SourceMark | null;
}>;
type SourceChange = 'same' | 'domains' | 'updated';
export type MonitorChoiceComparison = Readonly<{
  localName: string | null;
  saved: SourceChange | 'missing';
  /** The hosted copy that a new review would replace. */
  item: ScheduledWatchlist | null;
  hosted: SourceChange | 'missing' | 'renamed' | 'unscheduled' | 'appeared';
  /** The hosted copy now has the chosen domains and any chosen interval. Nothing else is compared for this. */
  matchesChoice: boolean;
}>;

const encoder = new TextEncoder();
const bytes = (parts: readonly unknown[]) => encoder.encode(JSON.stringify(parts));

async function mark(key: CryptoKey, kind: string, ...parts: unknown[]): Promise<string> {
  return encodeBase64url(
    new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes([kind, ...parts]))),
  );
}

/** `sent` is the unconfirmed change for this list, null when only its existence is known, or undefined when there is none. */
export function monitorChoiceDelivery(
  current: SentMonitorChoice,
  sent: SentMonitorChoice | null | undefined,
): MonitorChoiceDelivery {
  if (sent === undefined) return 'not_accepted';
  return sent?.hostedId === current.hostedId &&
    sent.intervalHours === current.intervalHours &&
    (sent.entry === current.entry || JSON.stringify(sent.entry) === JSON.stringify(current.entry))
    ? 'unknown'
    : 'earlier_unknown';
}

// Only names, domains, times and the schedule are compared. A new version can add other fields without looking like a change.
const domainMark = (key: CryptoKey, entry: Pick<WatchlistEntry, 'results'>) =>
  mark(key, 'domains', ...entry.results.map((row) => row.domain).sort());
const lastCheck = (entry: Pick<WatchlistEntry, 'history'>) =>
  entry.history.at(-1)?.checkedAt ?? null;
const savedListMark = (key: CryptoKey, name: string) => mark(key, 'saved-list', name);
const hostedListMark = (key: CryptoKey, item: ScheduledWatchlist) =>
  mark(key, 'hosted-list', item.id);

async function savedSource(
  key: CryptoKey,
  name: string,
  entry: WatchlistEntry,
): Promise<SourceMark> {
  const [list, domains, state] = await Promise.all([
    savedListMark(key, name),
    domainMark(key, entry),
    mark(key, 'saved-state', entry.updatedAt, lastCheck(entry)),
  ]);
  return { list, domains, state };
}

async function hostedSource(key: CryptoKey, item: ScheduledWatchlist): Promise<SourceMark> {
  const { updatedAt, revision, enabled, intervalHours, lastRunAt, entry } = item;
  const [list, domains, state] = await Promise.all([
    hostedListMark(key, item),
    domainMark(key, entry),
    mark(
      key,
      'hosted-state',
      updatedAt,
      revision,
      enabled,
      intervalHours,
      lastRunAt,
      lastCheck(entry),
    ),
  ]);
  return { list, domains, state };
}

function sourceChange(before: SourceMark, now: SourceMark): SourceChange {
  if (before.domains !== now.domains) return 'domains';
  return before.state === now.state ? 'same' : 'updated';
}

const sameName = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** The complete file. The key signs it, so that it opens only unchanged, where that key is kept, until the key expires. */
export async function createMonitorChoiceNote(
  { key, expiresAt }: Readonly<{ key: CryptoKey; expiresAt: number }>,
  choice: MonitorChoice,
  now = Date.now(),
): Promise<string> {
  const { hosted, intervalHours } = choice;
  const note: MonitorChoiceNote = {
    schema: MONITOR_CHOICE_NOTE_SCHEMA,
    version: MONITOR_CHOICE_NOTE_VERSION,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
    action: hosted ? 'replace' : 'schedule',
    interval:
      intervalHours === null ? null : { from: hosted?.intervalHours ?? null, to: intervalHours },
    delivery: choice.delivery,
    saved: await savedSource(key, choice.localName, choice.entry),
    hosted: hosted && (await hostedSource(key, hosted)),
  };
  const signature = await mark(key, 'note', JSON.stringify(note));
  return `${JSON.stringify({ ...note, signature }, null, 2)}\n`;
}

/** The value as a record with exactly these fields. */
function exactFields(value: unknown, names: readonly string[]): Record<string, unknown> | null {
  const fields = recordOrNull(value);
  const exact = fields && Object.keys(fields).length === names.length;
  return exact && names.every((name) => Object.hasOwn(fields, name)) ? fields : null;
}

const isMark = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/u.test(value);
const isInterval = (value: unknown): value is number =>
  typeof value === 'number' && ALLOWED_SCHEDULE_INTERVAL_HOURS.includes(value);

function readTime(value: unknown): number | null {
  const time = typeof value === 'string' && value.length === 24 ? Date.parse(value) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : null;
}

function readSourceMark(value: unknown): SourceMark | null {
  const { list, domains, state } = exactFields(value, ['list', 'domains', 'state']) ?? {};
  return isMark(list) && isMark(domains) && isMark(state) ? { list, domains, state } : null;
}

/** Builds the note again from checked values, or returns null. Files and tab storage can both be edited, so a signature is not enough. */
function readNoteFields(input: Record<string, unknown>): MonitorChoiceNote | null {
  const names =
    'schema version createdAt expiresAt action interval delivery saved hosted signature';
  const fields = exactFields(input, names.split(' '));
  const createdAt = readTime(fields?.createdAt);
  const expiresAt = readTime(fields?.expiresAt);
  const delivery = DELIVERIES.find((value) => value === fields?.delivery);
  const saved = readSourceMark(fields?.saved);
  const hosted = readSourceMark(fields?.hosted);
  if (!fields || createdAt === null || expiresAt === null || !delivery || !saved) return null;
  if (expiresAt <= createdAt || expiresAt - createdAt > MONITOR_CHOICE_LIFETIME_MS) return null;
  // Scheduling needs an interval and has no hosted copy. A replacement names its copy and may keep the interval.
  const action = hosted ? 'replace' : 'schedule';
  if (fields.action !== action || (!hosted && fields.hosted !== null)) return null;
  let interval: MonitorChoiceNote['interval'] = null;
  if (fields.interval !== null || !hosted) {
    const { from, to } = exactFields(fields.interval, ['from', 'to']) ?? {};
    if (!isInterval(to) || (hosted ? !isInterval(from) : from !== null)) return null;
    interval = { from: isInterval(from) ? from : null, to };
  }
  return {
    schema: MONITOR_CHOICE_NOTE_SCHEMA,
    version: MONITOR_CHOICE_NOTE_VERSION,
    createdAt: new Date(createdAt).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
    action,
    interval,
    delivery,
    saved,
    hosted,
  };
}

function requireCurrent(note: MonitorChoiceNote, now: number): void {
  if (monitorChoiceEnded(Date.parse(note.expiresAt), now, Date.parse(note.createdAt)))
    throw new Error(
      'This comparison note has expired. Make your choice again from the current lists.',
    );
}

/** Opens only a complete, unexpired note that this key signed. Each failure says why, and nothing is compared. */
export async function readMonitorChoiceNote(
  key: CryptoKey,
  text: string,
  now = Date.now(),
): Promise<MonitorChoiceNote> {
  let input: Record<string, unknown> | null = null;
  if (text.length <= MAX_MONITOR_CHOICE_NOTE_BYTES) {
    try {
      input = recordOrNull(JSON.parse(text));
    } catch {
      /* Reported below with other files. */
    }
  }
  if (input?.schema !== MONITOR_CHOICE_NOTE_SCHEMA)
    throw new Error('This file is not a comparison note.');
  if (input.version !== MONITOR_CHOICE_NOTE_VERSION)
    throw new Error(
      'This comparison note uses another version. Make your choice again from the current lists.',
    );
  const note = readNoteFields(input);
  if (!note) throw new Error('This comparison note is damaged or incomplete.');
  if (input.signature !== (await mark(key, 'note', JSON.stringify(note))))
    throw new Error(
      'This comparison note was changed or replaced by a later one, or was made in another tab, workspace or session.',
    );
  requireCurrent(note, now);
  return note;
}

/** What the current lists say about a noted choice that has not expired. It reads the lists it is given and changes nothing. */
export async function compareMonitorChoice(
  key: CryptoKey,
  note: MonitorChoiceNote,
  hosted: readonly ScheduledWatchlist[],
  watchlists: Watchlists,
  now = Date.now(),
): Promise<MonitorChoiceComparison> {
  requireCurrent(note, now);
  const names = Object.keys(watchlists);
  const nameMarks = await Promise.all(names.map((name) => savedListMark(key, name)));
  const localName = names[nameMarks.indexOf(note.saved.list)] ?? null;
  const entry = localName === null ? undefined : watchlists[localName];
  const saved =
    localName !== null && entry
      ? sourceChange(note.saved, await savedSource(key, localName, entry))
      : 'missing';

  const namesake =
    localName === null ? undefined : hosted.find((item) => sameName(item.name, localName));
  let item = namesake;
  let state: MonitorChoiceComparison['hosted'] = namesake ? 'appeared' : 'unscheduled';
  if (note.hosted) {
    const idMarks = await Promise.all(hosted.map((candidate) => hostedListMark(key, candidate)));
    const original = hosted[idMarks.indexOf(note.hosted.list)];
    if (original && localName !== null && !sameName(original.name, localName)) {
      item = undefined;
      state = 'renamed';
    } else if (original) {
      item = original;
      state = sourceChange(note.hosted, await hostedSource(key, original));
    } else if (!namesake) state = 'missing';
  }
  const matchesChoice = Boolean(
    item &&
    note.saved.domains === (await domainMark(key, item.entry)) &&
    (!note.interval || note.interval.to === item.intervalHours),
  );
  return { localName, saved, item: item ?? null, hosted: state, matchesChoice };
}
