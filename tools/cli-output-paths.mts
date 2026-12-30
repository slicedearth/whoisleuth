// Expected parts of a JSON result, one line each, down to any level that a script can read:
//
//   review.state = "blocked"                        exactly this value
//   sources[].detail string|null                    every entry has the field, and unknown stays null instead of missing
//   sources[].observedAt? string                    an entry may leave the field out, but some entry has it
//   checks[id="spf"].status = "pass"                the entry with this id, wherever later releases put it in the list
//   watchlists{}.domains array                      every member, when the names are chosen by a person
//   columns["results[].domain"] string              a key that is not a plain name, so its dots and brackets are no path
//
// `[]` and `{}` need at least one entry, so an empty result cannot satisfy a line about its entries. Write `list = []` for a
// list that has to be empty. Fields, entries and members that no line names can be added freely.

const KINDS = ['null', 'boolean', 'number', 'string', 'array', 'object'] as const;
type Kind = typeof KINDS[number];
type Scalar = string | number | boolean | null;
type Step = Readonly<{ kind: 'key'; key: string; optional: boolean } | { kind: 'index'; index: number } | { kind: 'where'; key: string; value: Scalar } | { kind: 'entries'; optional: boolean } | { kind: 'members'; optional: boolean }>;
export type ExpectedPart = Readonly<{ line: string; path: string; steps: readonly Step[]; kinds: readonly Kind[] } & ({ exact: false } | { exact: true; value: unknown })>;

const MAX_LINE_LENGTH = 400;
const MAX_STEPS = 16;
/** Values that one line may look at. A result that needs more is no fixed sample. */
const MAX_VALUES = 20_000;
const MAX_SHOWN = 80;

const PLAIN_KEY = /^[A-Za-z_$][\w$-]*$/u;
const JSON_STRING = '"(?:[^"\\\\]|\\\\.)*"';
const TOKENS = {
  plain: /\.?([A-Za-z_$][\w$-]*)(\?)?/uy,
  quoted: new RegExp(`\\[(${JSON_STRING})\\](\\?)?`, 'uy'),
  where: new RegExp(`\\[([A-Za-z_$][\\w$-]*)=(${JSON_STRING}|-?\\d+|true|false|null)\\]`, 'uy'),
  index: /\[(0|[1-9]\d{0,5})\]/uy,
  entries: /\[\](\?)?/uy,
  members: /\{\}(\?)?/uy,
};

export const kindOf = (value: unknown): Kind => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value as Kind;
const isScalar = (value: unknown): value is Scalar => value === null || ['string', 'number', 'boolean'].includes(typeof value);
/** An exact value is a scalar or a list of scalars, so that a later release can still add a field to any object. */
const isExact = (value: unknown): boolean => isScalar(value) || Array.isArray(value) && value.every(isScalar);

function formatStep(step: Step, first: boolean): string {
  switch (step.kind) {
    case 'key': return `${PLAIN_KEY.test(step.key) ? `${first ? '' : '.'}${step.key}` : `[${JSON.stringify(step.key)}]`}${step.optional ? '?' : ''}`;
    case 'index': return `[${step.index}]`;
    case 'where': return `[${step.key}=${JSON.stringify(step.value)}]`;
    case 'entries': return `[]${step.optional ? '?' : ''}`;
    case 'members': return `{}${step.optional ? '?' : ''}`;
  }
}
const formatPath = (steps: readonly Step[]): string => steps.map((step, index) => formatStep(step, index === 0)).join('');

/** Read one line. A line that could be written in another way is refused, so each path has a single spelling. */
export function readExpectedPart(line: string): ExpectedPart {
  const invalid = (reason: string) => new TypeError(`The expected part ${JSON.stringify(line.slice(0, MAX_LINE_LENGTH))} ${reason}.`);
  if (line.length > MAX_LINE_LENGTH) throw invalid('is too long');
  const steps: Step[] = [];
  let at = 0;
  const take = (token: RegExp) => { token.lastIndex = at; const found = token.exec(line); if (found) at = token.lastIndex; return found; };
  while (at < line.length && line[at] !== ' ') {
    let found: RegExpExecArray | null;
    if ((found = take(TOKENS.plain))) steps.push({ kind: 'key', key: found[1]!, optional: found[2] === '?' });
    else if ((found = take(TOKENS.quoted))) steps.push({ kind: 'key', key: JSON.parse(found[1]!) as string, optional: found[2] === '?' });
    else if ((found = take(TOKENS.where))) steps.push({ kind: 'where', key: found[1]!, value: JSON.parse(found[2]!) as Scalar });
    else if ((found = take(TOKENS.index))) steps.push({ kind: 'index', index: Number(found[1]) });
    else if ((found = take(TOKENS.entries))) steps.push({ kind: 'entries', optional: found[1] === '?' });
    else if ((found = take(TOKENS.members))) steps.push({ kind: 'members', optional: found[1] === '?' });
    else throw invalid('has a path that cannot be read');
  }
  const path = line.slice(0, at), rest = line.slice(at + 1);
  if (!steps.length || steps.length > MAX_STEPS) throw invalid(`needs a path of 1 to ${MAX_STEPS} steps`);
  if (formatPath(steps) !== path) throw invalid(`has to spell its path as ${formatPath(steps)}`);
  if (rest.startsWith('= ')) {
    let value: unknown;
    try { value = JSON.parse(rest.slice(2)); } catch { throw invalid('has a value that is not JSON'); }
    if (!isExact(value)) throw invalid('may fix only a scalar or a list of scalars');
    return { line, path, steps, kinds: [kindOf(value)], exact: true, value };
  }
  const kinds = rest.split('|') as Kind[];
  if (!kinds.every(kind => KINDS.includes(kind)) || new Set(kinds).size !== kinds.length) throw invalid('has to end with a value or with kinds of value');
  return { line, path, steps, kinds, exact: false };
}

const show = (value: unknown): string => {
  const text = isExact(value) ? JSON.stringify(value) : `${/^[ao]/u.test(kindOf(value)) ? 'an' : 'a'} ${kindOf(value)}`;
  return text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}…` : text;
};
const isSame = (left: unknown, right: unknown): boolean => Array.isArray(left) && Array.isArray(right)
  ? left.length === right.length && left.every((item, index) => item === right[index]) : left === right;

/** Why a result does not contain an expected part, or nothing when it does. */
export function expectedPartBreaks(document: unknown, part: ExpectedPart): string[] {
  const breaks = new Set<string>();
  let found = 0, visited = 0;
  const visit = (value: unknown, position: number): void => {
    if (++visited > MAX_VALUES) throw new RangeError(`The path ${part.path} reaches more than ${MAX_VALUES} values.`);
    const step = part.steps[position], at = formatPath(part.steps.slice(0, position)) || 'the result';
    if (!step) {
      found += 1;
      if (part.exact ? !isSame(value, part.value) : !part.kinds.includes(kindOf(value))) breaks.add(`${at} is ${show(value)}, not ${part.exact ? show(part.value) : part.kinds.join(' or ')}`);
      return;
    }
    // Only a field that may be left out can also be null where the path goes on.
    const earlier = part.steps[position - 1];
    if (value === null && earlier?.kind === 'key' && earlier.optional) return;
    const wanted = step.kind === 'key' && step.key === 'length' && Array.isArray(value) ? 'array' : step.kind === 'key' || step.kind === 'members' ? 'object' : 'array';
    if (kindOf(value) !== wanted) { breaks.add(`${at} is ${show(value)}, not an ${wanted}`); return; }
    if (step.kind === 'key') {
      const next = formatPath([...part.steps.slice(0, position), { ...step, optional: false }]);
      if (Object.hasOwn(value as object, step.key)) visit((value as Record<string, unknown>)[step.key], position + 1);
      else if (!step.optional) breaks.add(`${next} is missing`);
      return;
    }
    if (step.kind === 'members' || step.kind === 'entries') {
      const items = Object.values(value as object);
      if (!items.length && !step.optional) breaks.add(`${at} has no ${step.kind === 'members' ? 'member' : 'entry'}`);
      for (const item of items) visit(item, position + 1);
      return;
    }
    const list = value as readonly unknown[], items = step.kind === 'index' ? list.slice(step.index, step.index + 1)
      : list.filter(item => kindOf(item) === 'object' && Object.hasOwn(item as object, step.key) && (item as Record<string, unknown>)[step.key] === step.value);
    if (!items.length) breaks.add(`${formatPath(part.steps.slice(0, position + 1))} is missing`);
    for (const item of items) visit(item, position + 1);
  };
  visit(document, 0);
  // A field that is optional everywhere and that no entry has any more is gone all the same.
  if (!found && !breaks.size) breaks.add(`${part.path} occurs nowhere`);
  return [...breaks];
}

/** The lines that a result does not satisfy. */
export const resultBreaks = (document: unknown, lines: readonly string[]): string[] => lines.flatMap(line => expectedPartBreaks(document, readExpectedPart(line)));
