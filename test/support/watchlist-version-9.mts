import assert from 'node:assert/strict';

// Reads a Watchlist version 9 file as release 3.0 does. It is written apart from the product's reader and writer and stays as
// it is, so a change to those cannot also change what this file accepts. It refuses a part of a file or list that 3.0 does not know.

type Row = Record<string, unknown>;
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
const row = (value: unknown): Row => { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); return value as Row; };
const rows = (value: unknown): Row[] => { assert.ok(Array.isArray(value)); return value.map(row); };
const only = (value: Row, keys: string) => assert.deepEqual(Object.keys(value).filter(key => !keys.split(' ').includes(key)), []);

/** The numbers of one column: plain, as steps (`+`), as runs (`*`) or as places in a list (`#`). */
function numberReader(text: string) {
  let at = 0;
  const until = (end: string) => { const stop = text.indexOf(end, at); assert.ok(stop >= 0); const value = Number(text.slice(at, stop)); assert.ok(Number.isSafeInteger(value)); at = stop + 1; return value; };
  const plain = (count: number): number[] => {
    if (!count) return [];
    const steps = text[at] === '+';
    if (steps) at += 1;
    const width = Number(text[at++]), output = steps ? [until(',')] : [], base = until(','), unit = until(';');
    while (output.length < count) {
      const digits = [...text.slice(at, at += width)].map(digit => DIGITS.indexOf(digit));
      assert.ok(digits.length === width && !digits.includes(-1));
      output.push(digits.reduce((total, digit) => total * 64 + digit, 0) * unit + base + (steps ? output.at(-1)! : 0));
    }
    return output;
  };
  const numbers = (count: number): number[] => {
    const form = count ? text[at] : '';
    if (form !== '*' && form !== '#') return plain(count);
    at += 1;
    const values = plain(until(';'));
    if (form === '#') return plain(count).map(place => values[place]!);
    return plain(values.length).flatMap((length, index) => Array<number>(length).fill(values[index]!));
  };
  return { numbers, end: () => assert.equal(at, text.length) };
}

function records(packed: unknown): Row {
  const { columns, values, ...rest } = row(packed);
  assert.deepEqual(rest, {});
  const texts = (values as unknown[][]).flat(), left = new Map(Object.entries(row(columns)) as [string, string][]);
  const column = (path: string, count: number): unknown[] => {
    const text = left.get(path);
    assert.equal(typeof text, 'string', path);
    left.delete(path);
    const reader = numberReader(text!), kinds = reader.numbers(count), of = (kind: number) => reader.numbers(kinds.filter(item => item === kind).length);
    const [integers, places, instants, days, names, lengths] = [of(4), of(5), of(6), of(7), of(8), of(9)] as const;
    reader.end();
    const items = lengths.some(length => length > 0) ? column(`${path}[]`, lengths.reduce((total, length) => total + length, 0)) : [];
    const nested = fields(path, kinds.filter(kind => kind === 10).length);
    return kinds.map(kind => [undefined, null, false, true][kind] ?? (kind < 4 ? [undefined, null][kind] : kind === 4 ? integers.shift() : kind === 5 ? texts[places.shift()!]
      : kind === 6 ? new Date(instants.shift()!).toISOString() : kind === 7 ? new Date(days.shift()! * 86_400_000).toISOString().slice(0, 10)
        : kind === 8 ? names.shift()!.toString(16).padStart(12, '0') : kind === 9 ? items.splice(0, lengths.shift()) : nested.shift()));
  };
  const fields = (path: string, count: number): Row[] => {
    const output = Array.from({ length: count }, (): Row => ({}));
    if (!count) return output;
    const head = path ? `${path}.` : '', own = [...left.keys()].filter(key => key.startsWith(head) && /^\w+$/u.test(key.slice(head.length)));
    for (const key of own) column(key, count).forEach((value, index) => { if (value !== undefined) output[index]![key.slice(head.length)] = value; });
    return output;
  };
  const [output] = fields('', 1);
  assert.deepEqual([...left.keys()], []);
  return output!;
}

function entry(packed: Row): Row {
  only(packed, 'updatedAt domains current history waiting membershipRecovery');
  const names = packed.domains as string[], domain = (place: unknown) => { const name = names[place as number]; assert.equal(typeof name, 'string'); return name; };
  const current = records(packed.current), history = records(packed.history);
  only(current, 'domainMetadata results baseline');
  only(history, 'events');
  const results = rows(current.results).map(item => ({ ...item, domain: domain(item.domain) })) as Row[];
  const check = new Set(['observedAt', 'observedAtBasis']);
  return {
    updatedAt: packed.updatedAt, results,
    baseline: rows(current.baseline).map(({ without = [], ...changed }, index) => ({
      ...Object.fromEntries(Object.entries(results[index]!).filter(([field]) => !check.has(field) && !(without as string[]).includes(field))), ...changed })),
    history: rows(history.events).map(event => ({ ...event, changes: rows(event.changes).map(change => ({ ...change, domain: domain(change.domain) })) })),
    domainMetadata: rows(current.domainMetadata).map(member => ({ ...member, domain: domain(member.domain),
      candidate: member.candidate && { domain: domain(member.domain), ...row(member.candidate) } })),
    ...(packed.waiting === undefined ? {} : { outstanding: waiting(records(packed.waiting), domain) }),
    ...(packed.membershipRecovery === undefined ? {} : { membershipRecovery: packed.membershipRecovery }),
  };
}

function waiting({ members, ...rest }: Row, domain: (place: unknown) => string | undefined): Row {
  only(rest, 'from earlier');
  return { ...rest, members: rows(members).map(({ times, sets, changes, shortened, ...member }) => {
    const time = (value: unknown) => typeof value === 'number' ? (times as string[])[value] : value;
    const span = (run: Row) => ({ ...run, firstAt: time(run.firstAt), lastAt: time(run.lastAt) });
    const step = (item: Row) => ({ ...item, at: time(item.at), ...(item.recordedBy === undefined ? {} : { recordedBy: time(item.recordedBy) }) });
    return { ...member, domain: domain(member.domain),
      changes: rows(changes).map(change => ({ ...change, steps: rows(change.steps).map(step), ...(change.skipped ? { skipped: rows(change.skipped).map(span) } : {}) })),
      ...(shortened ? { shortened: rows(shortened).map(span) } : {}), ...(sets ? { sets: rows(sets).map(set => `${set.count}:${set.sum}`) } : {}) };
  }) };
}

/** The lists of a version 9 file, as ordinary records. */
export function readWatchlistVersion9(document: unknown): Record<string, Row> {
  const file = row(document);
  only(file, 'schema version exportedAt watchlists');
  assert.deepEqual([file.schema, file.version], ['whoisleuth.watchlists', 9]);
  return Object.fromEntries(Object.entries(row(file.watchlists)).map(([name, value]) => [name, entry(row(value))]));
}
