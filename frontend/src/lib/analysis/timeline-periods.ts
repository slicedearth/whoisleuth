import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';

const DAY = 86_400_000;
const HOUR = DAY / 24;
const MINUTE = HOUR / 60;
const MAX_BARS = 6;

export type TimelinePeriod = Readonly<{ start: number; end: number; label: string }> | 'undated';
type Bar = { period: Exclude<TimelinePeriod, 'undated'>; count: number };

function millis(value: string | null) {
  const valid = normalizeExplicitIsoTimestamp(value);
  return valid === null ? null : Date.parse(valid);
}

/** Use half-open UTC intervals. The caller supplies bounded items and the event's
 * own clock, never the owning record's storage time. */
export function inTimelinePeriod(value: string | null, period: TimelinePeriod): boolean {
  const time = millis(value);
  return period === 'undated' ? time === null : time !== null && time >= period.start && time < period.end;
}

export function timelinePeriods(times: readonly (string | null)[]) {
  let first = Infinity;
  let last = -Infinity;
  let undated = 0;
  const bars: Bar[] = [];
  const values = times.map(millis);
  for (const value of values) {
    if (value === null) undated++;
    else {
      first = Math.min(first, value);
      last = Math.max(last, value);
    }
  }
  if (first === Infinity) return { bars, undated };
  const unit = [DAY, HOUR, MINUTE].find(size => Math.floor(first / size) !== Math.floor(last / size)) ?? 1000;
  const from = Math.floor(first / unit);
  const until = Math.floor(last / unit) + 1;
  const step = Math.ceil((until - from) / MAX_BARS);
  const day = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const clock = (value: number) => new Date(value).toISOString().slice(11, unit === HOUR ? 16 : 19);
  for (let i = from; i < until; i += step) {
    const start = i * unit;
    const end = Math.min(i + step, until) * unit;
    const label = unit === DAY
      ? day.formatRange(start, end - 1)
      : day.format(start) + ' · ' + clock(start) + (end - start > 1000 ? '–' + clock(end - 1) : '');
    bars.push({ period: { start, end, label }, count: 0 });
  }
  for (const value of values) {
    if (value !== null) bars[Math.floor((Math.floor(value / unit) - from) / step)]!.count++;
  }
  return { bars, undated };
}
