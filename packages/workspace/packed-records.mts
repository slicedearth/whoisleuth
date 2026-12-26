// A lossless saved form for long lists of similar records. Every field becomes
// one column of text, a repeated value is written once, and evenly spaced or
// repeated numbers are written as a rule. Nothing is rounded or left out: what
// is read back is the JSON value that was packed. The reader counts the size
// that the records will have before it builds them.

import { MAX_WORKSPACE_INPUT_ARRAY_LENGTH } from '../contracts/workspace-portability.mts';

export interface PackedRecords {
  /** One column for each field path. `rows[].name` is the field `name` of every item in the list `rows`. */
  columns: Record<string, string>;
  /** Each different text or uncommon number once, in lists that every reader accepts. */
  values: (string | number)[][];
}

/** What one document may still open to. Reader and writer spend it in the same way, over all its records. */
export interface UnpackedBudget {
  /** Close to the size of the records as JSON. */
  remaining: number;
  /** Places for values, also for absent ones. Each takes memory, so the reader takes its places before it makes a list. */
  cells: number;
}

export class UnpackedSizeError extends RangeError {
  constructor() { super('The saved records exceed the size that this application can open.'); }
}

export const spendUnpacked = (budget: UnpackedBudget, amount: number): void => {
  budget.remaining -= amount;
  if (budget.remaining < 0) throw new UnpackedSizeError();
};
/** Take the places first, then make the list. */
export const takeCells = (budget: UnpackedBudget, count: number): void => {
  budget.cells -= count;
  if (budget.cells < 0) spendUnpacked(budget, Infinity);
};
const invalid = (): never => { throw new TypeError('The packed records are invalid. Nothing was changed.'); };

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
const DIGIT_CODES = [...DIGITS].map(digit => digit.charCodeAt(0));
const DIGIT_VALUES = Array.from({ length: 128 }, (_, code) => { const value = DIGIT_CODES.indexOf(code); return value < 0 ? NaN : value; });
/** Sums and differences of two such numbers stay exact. */
const MAX_NUMBER = 2 ** 48;
const MAX_WIDTH = 9;

function digits(values: readonly number[], base: number, unit: number, width: number): string {
  const codes = new Uint8Array(values.length * width);
  values.forEach((value, index) => {
    let rest = (value - base) / unit;
    for (let at = (index + 1) * width - 1; at >= index * width; at -= 1) { codes[at] = DIGIT_CODES[rest % 64]!; rest = Math.floor(rest / 64); }
  });
  return new TextDecoder().decode(codes);
}

/** A text whose length is known before it is written, so that only the shortest one is. */
interface Written { length: number; text: () => string }
const joined = (head: string, ...parts: readonly Written[]): Written =>
  ({ length: parts.reduce((length, part) => length + part.length, head.length), text: () => head + parts.map(part => part.text()).join('') });

const commonDivisor = (left: number, right: number): number => { while (right) [left, right] = [right, left % right]; return left; };

/** Every number as a fixed count of digits above the smallest one, in steps of their common divisor. */
function fixed(values: readonly number[]): { base: number; unit: number; width: number; written: Written } {
  let base = values[0]!, top = base;
  for (const value of values) { if (value < base) base = value; if (value > top) top = value; }
  let unit = 0;
  for (const value of values) { unit = commonDivisor(value - base, unit); if (unit === 1) break; }
  unit ||= 1;
  let width = 0;
  for (let range = (top - base) / unit; range >= 1; range /= 64) width += 1;
  return { base, unit, width, written: { length: values.length * width, text: () => digits(values, base, unit, width) } };
}

/**
 * The shorter of the numbers themselves and the steps between them:
 * `<width><base>,<unit>;<digits>` or `+<width><first>,<base>,<unit>;<digits>`. A width of 0 needs no digits.
 */
function plain(values: readonly number[]): Written {
  if (!values.length) return joined('');
  const whole = fixed(values);
  if (!whole.width) return joined(`0${whole.base},1;`);
  const steps = fixed(values.slice(1).map((value, index) => value - values[index]!));
  return steps.width < whole.width && steps.width <= MAX_WIDTH
    ? joined(`+${steps.width}${values[0]},${steps.base},${steps.unit};`, steps.written)
    : joined(`${whole.width}${whole.base},${whole.unit};`, whole.written);
}

/** Numbers, also as `*` runs of equal ones or as `#` positions in a short list of different ones when that is shorter. */
function encodeNumbers(values: readonly number[]): string {
  let best = plain(values);
  if (best.length < 24) return best.text();
  const starts = values.flatMap((value, index) => index && value === values[index - 1] ? [] : [index]);
  if (starts.length * 2 < values.length) {
    const runs = joined(`*${starts.length};`, plain(starts.map(index => values[index]!)), plain(starts.map((index, place) => (starts[place + 1] ?? values.length) - index)));
    if (runs.length < best.length) best = runs;
  }
  const distinct = [...new Set(values)].sort((left, right) => left - right);
  if (distinct.length * 2 < values.length) {
    const places = new Map(distinct.map((value, index) => [value, index]));
    const listed = joined(`#${distinct.length};`, plain(distinct), plain(values.map(value => places.get(value)!)));
    if (listed.length < best.length) best = listed;
  }
  return best.text();
}

class NumberReader {
  readonly #text: string;
  #at = 0;
  constructor(text: string) { this.#text = text; }

  get finished(): boolean { return this.#at === this.#text.length; }

  #number(end: ',' | ';'): number {
    const stop = this.#text.indexOf(end, this.#at), text = this.#text.slice(this.#at, stop);
    if (stop < 0 || !/^(?:0|-?[1-9]\d{0,15})$/u.test(text) || !Number.isSafeInteger(Number(text))) invalid();
    this.#at = stop + 1;
    return Number(text);
  }

  #plain(count: number): number[] {
    if (!count) return [];
    const stepped = this.#text[this.#at] === '+';
    if (stepped) this.#at += 1;
    const width = Number(this.#text[this.#at++] ?? NaN);
    if (!(width >= 0 && width <= MAX_WIDTH)) invalid();
    const first = stepped ? this.#number(',') : 0, base = this.#number(','), unit = this.#number(';'), written = stepped ? count - 1 : count;
    if (unit < 1 || this.#text.length - this.#at < written * width) invalid();
    const output: number[] = stepped ? [first] : [];
    for (let index = 0; index < written; index += 1) {
      let value = 0;
      for (let place = 0; place < width; place += 1) value = value * 64 + (DIGIT_VALUES[this.#text.charCodeAt(this.#at++)] ?? NaN);
      value = value * unit + base + (stepped ? output[index]! : 0);
      if (!Number.isSafeInteger(value)) invalid();
      output.push(value);
    }
    return output;
  }

  numbers(count: number): number[] {
    const form = count ? this.#text[this.#at] : '';
    if (form !== '*' && form !== '#') return this.#plain(count);
    this.#at += 1;
    const size = this.#number(';');
    if (size < 1 || size > count) invalid();
    const values = this.#plain(size);
    if (form === '#') return this.#plain(count).map(place => values[place] ?? invalid());
    const lengths = this.#plain(size);
    if (lengths.some(length => length < 1 || length > count) || lengths.reduce((total, length) => total + length, 0) !== count) invalid();
    return values.flatMap((value, index) => new Array<number>(lengths[index]!).fill(value));
  }
}

/** What a cell holds. These numbers are part of the saved form. */
const ABSENT = 0, NULL = 1, FALSE = 2, TRUE = 3, INTEGER = 4, VALUE = 5, INSTANT = 6, DAY = 7, NAME = 8, LIST = 9, RECORD = 10;
/**
 * About the JSON length of a cell without its key and, for text, without its characters. A list or a record counts for more,
 * because it takes more memory than its brackets, and an absent cell still takes a place while it is read.
 */
const CELL_SIZE = [2, 5, 6, 5, 9, 3, 27, 13, 15, 32, 32];
const keySize = (key: string) => key ? key.length + 3 : 0;
const SCALARS = [INTEGER, VALUE, INSTANT, DAY, NAME];
const DAY_LENGTH = 86_400_000;
const FIELD_RE = /^[A-Za-z][A-Za-z0-9]*$/u;
/** Longer than any path of nested fields here. It also bounds how deeply a hostile document can nest. */
const MAX_PATH_LENGTH = 200;
const DATE_RE = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d\.\d{3}Z)?$/u, NAME_RE = /^[0-9a-f]{12}$/u;

const isoTime = (time: number): string => { const date = new Date(time); return Number.isFinite(date.getTime()) ? date.toISOString() : invalid(); };

/** Text that is exactly a date, a UTC time or a short digest is kept as the number that it stands for. */
function readText(value: string): readonly [number, number] | null {
  if (value.length === 12 && NAME_RE.test(value)) return [NAME, Number.parseInt(value, 16)];
  if (value.length !== 10 && value.length !== 24 || !DATE_RE.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const text = new Date(time).toISOString();
  return value === text ? [INSTANT, time] : value === text.slice(0, 10) ? [DAY, time / DAY_LENGTH] : null;
}

/** The same dates and times fill long columns, so each different one is converted once. */
function remembered<Key, Value>(convert: (key: Key) => Value): (key: Key) => Value {
  const found = new Map<Key, Value>();
  return key => {
    let value = found.get(key);
    if (value === undefined) { value = convert(key); found.set(key, value); }
    return value;
  };
}

const WRITE_TEXT: Readonly<Record<number, (value: number) => string>> = {
  [INSTANT]: isoTime, [DAY]: value => isoTime(value * DAY_LENGTH).slice(0, 10),
  [NAME]: value => value >= 0 && value < MAX_NUMBER ? value.toString(16).padStart(12, '0') : invalid(),
};

/**
 * Pack one record of plain JSON data. A field that is `undefined` is absent, as it is in JSON. Without `write`, it only
 * spends from the budget what a reader of the packed record would.
 */
export function packRecords(root: Readonly<Record<string, unknown>>, budget: UnpackedBudget, write = true): PackedRecords {
  const columns: Record<string, string> = {}, texts: (string | number)[] = [], places = new Map<string | number, number>(), textAsNumber = remembered(readText);
  const place = (value: string | number): number => {
    const found = places.get(value);
    if (found !== undefined) return found;
    places.set(value, texts.length);
    return texts.push(value) - 1;
  };
  const column = (path: string, key: string, cells: readonly unknown[]): void => {
    if (!key && cells.includes(undefined)) invalid(); // JSON has no absent list item.
    takeCells(budget, cells.length);
    const kinds: number[] = [], scalars: number[][] = SCALARS.map(() => []), lists: (readonly unknown[])[] = [], records: Readonly<Record<string, unknown>>[] = [];
    let size = 0;
    for (const cell of cells) {
      let kind = ABSENT, number = 0;
      if (cell === null) kind = NULL;
      else if (typeof cell === 'boolean') kind = cell ? TRUE : FALSE;
      else if (typeof cell === 'number' && Number.isFinite(cell)) {
        if (Number.isInteger(cell) && Math.abs(cell) < MAX_NUMBER) { kind = INTEGER; number = cell || 0; } else { kind = VALUE; if (write) number = place(cell); }
      } else if (typeof cell === 'string') {
        // Each kind of text counts for its own length, so a measurement can count all of it as a value.
        [kind, number] = write ? textAsNumber(cell) ?? [VALUE, place(cell)] : [VALUE, 0];
        if (kind === VALUE) size += cell.length;
      } else if (Array.isArray(cell)) { if (cell.length > MAX_WORKSPACE_INPUT_ARRAY_LENGTH) invalid(); kind = LIST; lists.push(cell); }
      else if (typeof cell === 'object') { kind = RECORD; records.push(cell as Record<string, unknown>); }
      else if (cell !== undefined) invalid();
      size += CELL_SIZE[kind]! + (kind === ABSENT ? 0 : keySize(key));
      if (!write) continue;
      if (kind >= INTEGER && kind <= NAME) scalars[kind - INTEGER]!.push(number);
      kinds.push(kind);
    }
    spendUnpacked(budget, size);
    if (write) columns[path] = encodeNumbers(kinds) + scalars.map(encodeNumbers).join('') + encodeNumbers(lists.map(list => list.length));
    const items = lists.flat();
    if (items.length) column(`${path}[]`, '', items);
    fields(path, records);
  };
  const fields = (path: string, records: readonly Readonly<Record<string, unknown>>[]): void => {
    const keys = new Set<string>();
    for (const record of records) for (const key of Object.keys(record)) if (record[key] !== undefined) keys.add(key);
    for (const key of keys) {
      if (!FIELD_RE.test(key)) invalid();
      column(path ? `${path}.${key}` : key, key, records.map(record => Object.hasOwn(record, key) ? record[key] : undefined));
    }
  };
  fields('', [root]);
  const values: (string | number)[][] = [];
  for (let start = 0; start < texts.length; start += MAX_WORKSPACE_INPUT_ARRAY_LENGTH) values.push(texts.slice(start, start + MAX_WORKSPACE_INPUT_ARRAY_LENGTH));
  return { columns, values };
}

const record = (value: unknown): Readonly<Record<string, unknown>> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid();

/** Read a packed record. Anything that no writer produces, such as an unused column, refuses the whole record. */
export function unpackRecords(packed: unknown, budget: UnpackedBudget): Record<string, unknown> {
  const { columns: rawColumns, values: rawValues, ...rest } = record(packed), columns = record(rawColumns);
  if (Object.keys(rest).length || !Array.isArray(rawValues) || rawValues.some(list => !Array.isArray(list))) invalid();
  const texts = (rawValues as unknown[][]).flat(), writeText = Object.fromEntries(Object.entries(WRITE_TEXT).map(([kind, write]) => [kind, remembered(write)]));
  if (texts.some(value => typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value)))) invalid();
  const children = new Map<string, [key: string, path: string][]>(), unread = new Set<string>();
  for (const path of Object.keys(columns)) {
    if (path.length > MAX_PATH_LENGTH) invalid();
    unread.add(path);
    if (path.endsWith('[]')) continue;
    const split = path.lastIndexOf('.'), parent = path.slice(0, Math.max(0, split)), key = path.slice(split + 1);
    if (!FIELD_RE.test(key)) invalid();
    const list = children.get(parent);
    if (list) list.push([key, path]); else children.set(parent, [[key, path]]);
  }
  const column = (path: string, key: string, count: number): unknown[] => {
    const text = unread.delete(path) ? columns[path] : undefined;
    if (typeof text !== 'string') return invalid();
    takeCells(budget, count);
    spendUnpacked(budget, count);
    const reader = new NumberReader(text), kinds = reader.numbers(count), counts = new Array<number>(CELL_SIZE.length).fill(0);
    for (const kind of kinds) { if (kind < (key ? ABSENT : NULL) || kind > RECORD) invalid(); counts[kind]! += 1; }
    spendUnpacked(budget, counts.reduce((total, amount, kind) => total + amount * (CELL_SIZE[kind]! - 1 + (kind === ABSENT ? 0 : keySize(key))), 0));
    const cells: unknown[][] = SCALARS.map(kind => reader.numbers(counts[kind]!).map(number => {
      if (kind === INTEGER) return number;
      if (kind !== VALUE) return writeText[kind]!(number);
      const value = texts[number];
      if (value === undefined) return invalid();
      if (typeof value === 'string') spendUnpacked(budget, value.length);
      return value;
    }));
    const lengths = reader.numbers(counts[LIST]!);
    if (!reader.finished || lengths.some(length => length < 0 || length > MAX_WORKSPACE_INPUT_ARRAY_LENGTH)) invalid();
    const total = lengths.reduce((sum, length) => sum + length, 0);
    // The size counts before the items are read, so a short column cannot ask for an unlimited list.
    if (total > budget.remaining) spendUnpacked(budget, total);
    const items = total ? column(`${path}[]`, '', total) : [], records = fields(path, counts[RECORD]!);
    const used = new Array<number>(CELL_SIZE.length).fill(0);
    let item = 0;
    return kinds.map(kind => {
      if (kind <= TRUE) return kind === ABSENT ? undefined : kind === NULL ? null : kind === TRUE;
      const index = used[kind]!++;
      if (kind === LIST) return items.slice(item, item += lengths[index]!);
      return kind === RECORD ? records[index] : cells[kind - INTEGER]![index];
    });
  };
  const fields = (path: string, count: number): Record<string, unknown>[] => {
    const output = Array.from({ length: count }, (): Record<string, unknown> => ({}));
    if (count) for (const [key, child] of children.get(path) ?? []) {
      const cells = column(child, key, count);
      for (let index = 0; index < count; index += 1) if (cells[index] !== undefined) output[index]![key] = cells[index];
    }
    return output;
  };
  const [root] = fields('', 1);
  if (unread.size) invalid();
  return root!;
}
