export type Observation = {
  subject: string;
  field: string;
  value: string;
  source: string;
  time: string | null;
  note: string;
  tool: 'Lookup' | 'Bulk' | 'Discover' | 'Monitor' | 'Case';
  target?: string;
};

export function observationText(item: Observation) {
  return [
    item.subject + ' · ' + item.field,
    item.value,
    item.source + ' · ' + (item.time || 'Time unknown'),
    item.note,
  ]
    .filter(Boolean)
    .join('\n');
}

export function relativeDate(iso: string | null | undefined, now = Date.now()) {
  if (!iso || !iso.includes('T')) return '';
  const d = (Date.parse(iso) - now) / 86400000;
  if (!Number.isFinite(d)) return '';
  if (Math.abs(d) < 1) return d > 0 ? 'in <1 day' : '<1 day ago';
  return new Intl.RelativeTimeFormat('en-AU').format(Math.trunc(d), 'day');
}

export function sameValue(a: Observation, b: Observation) {
  return (
    a.tool === b.tool &&
    a.subject === b.subject &&
    a.field === b.field &&
    a.value === b.value &&
    a.source === b.source &&
    a.time === b.time &&
    a.note === b.note
  );
}
