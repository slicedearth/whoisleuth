type WritableTerminal = {
  write(value: string): unknown;
  isTTY?: boolean;
  columns?: number;
  rows?: number;
};

type TerminalEnvironment = Readonly<Record<string, string | undefined>>;

type TerminalPresentation = Readonly<{
  color: boolean;
  interactive: boolean;
  palette: TerminalPalette;
  width: number | null;
}>;

type TerminalTone = 'accent' | 'danger' | 'dim' | 'info' | 'success' | 'warning';
type TerminalPalette = 'auto' | 'light' | 'dark';

const MIN_TERMINAL_WIDTH = 40;
const MAX_TERMINAL_WIDTH = 160;
const DEFAULT_TERMINAL_WIDTH = 100;
const ANSI_RESET = '\u001b[0m';
const ANSI_BY_PALETTE: Readonly<Record<TerminalPalette, Readonly<Record<TerminalTone, string>>>> = Object.freeze({
  auto: Object.freeze({
    accent: '\u001b[1;36m',
    danger: '\u001b[31m',
    dim: '\u001b[2m',
    info: '\u001b[36m',
    success: '\u001b[32m',
    warning: '\u001b[33m',
  }),
  light: Object.freeze({
    accent: '\u001b[1;34m',
    danger: '\u001b[31m',
    dim: '\u001b[2;30m',
    info: '\u001b[34m',
    success: '\u001b[32m',
    warning: '\u001b[33m',
  }),
  dark: Object.freeze({
    accent: '\u001b[1;96m',
    danger: '\u001b[91m',
    dim: '\u001b[2m',
    info: '\u001b[96m',
    success: '\u001b[92m',
    warning: '\u001b[93m',
  }),
});

const SECTION_LABELS = new Set([
  'Assure',
  'Boundary',
  'Sends',
  'Never sends',
  'Retains',
  'Interactive review',
  'Failure policies',
  'Certificate warning data',
  'Command catalogue',
  'Command options',
  'Common options',
  'Collection',
  'Example',
  'Key facts',
  'Live collection',
  'Options',
  'Respond',
  'Usage',
  'Utilities',
  'DNS',
  'Discover',
  'Integrity and calibration',
  'Investigate',
  'Network',
  'Mail',
  'Quick start',
  'Quick start (no requests)',
  'Registration',
  'Result',
  'Review saved evidence',
  'Runtime',
  'Source health',
  'Target',
  'Terminal',
  'TLS and certificate',
  'Website and security',
]);

export function terminalCharacterWidth(character: string): number {
  const codePoint = character.codePointAt(0) || 0;
  if (/\p{Mark}/u.test(character)
    || codePoint === 0x200d
    || codePoint >= 0xfe00 && codePoint <= 0xfe0f
    || codePoint >= 0xe0100 && codePoint <= 0xe01ef) return 0;
  return codePoint >= 0x1100 && (
    codePoint <= 0x115f
    || codePoint === 0x2329
    || codePoint === 0x232a
    || codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f
    || codePoint >= 0xac00 && codePoint <= 0xd7a3
    || codePoint >= 0xf900 && codePoint <= 0xfaff
    || codePoint >= 0xfe10 && codePoint <= 0xfe19
    || codePoint >= 0xfe30 && codePoint <= 0xfe6f
    || codePoint >= 0xff00 && codePoint <= 0xff60
    || codePoint >= 0xffe0 && codePoint <= 0xffe6
    || codePoint >= 0x1f300 && codePoint <= 0x1faff
    || codePoint >= 0x20000 && codePoint <= 0x3fffd
  ) ? 2 : 1;
}

function boundedTerminalWidth(value: unknown): number {
  const width = Number(value);
  if (!Number.isSafeInteger(width)) return DEFAULT_TERMINAL_WIDTH;
  return Math.max(MIN_TERMINAL_WIDTH, Math.min(MAX_TERMINAL_WIDTH, width));
}

function terminalPresentation(
  stream: WritableTerminal | null | undefined,
  requestedColor = true,
  environment: TerminalEnvironment = process.env,
  palette: TerminalPalette = 'auto',
): TerminalPresentation {
  const interactive = stream?.isTTY === true
    && environment.TERM !== 'dumb'
    && !environment.CI;
  const color = interactive
    && requestedColor
    && (environment.NO_COLOR === undefined || environment.NO_COLOR === '');
  return Object.freeze({
    color,
    interactive,
    palette,
    width: interactive ? boundedTerminalWidth(stream?.columns) : null,
  });
}

function tone(
  value: string,
  selectedTone: TerminalTone,
  presentation: boolean | TerminalPalette,
): string {
  if (presentation === false) return value;
  const palette = presentation === true ? 'auto' : presentation;
  return `${ANSI_BY_PALETTE[palette][selectedTone]}${value}${ANSI_RESET}`;
}

/** A caret rail marks the span between the shared prefix and suffix of two
 * bounded display values. Only the comparison owner decides comparability.
 * Keep the values intact; neither a marker nor ANSI becomes evidence. */
export function fieldPair(left: string, right: string, columns: number | null, palette: TerminalPalette | false = false): [string[], string[]] {
  if (!columns) return [[left], [right]];
  const width = columns;
  const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });
  function side(line: string) {
    const prefix = line.match(/^ *[^:]+: */u)?.[0] ?? '';
    const units = Array.from(segmenter.segment(line.slice(prefix.length)), part => part.segment);
    return { prefix, units };
  }
  const a = side(left), b = side(right);
  const limit = Math.min(a.units.length, b.units.length);
  let start = 0, end = 0;
  while (start < limit && a.units[start] === b.units[start]) start++;
  while (start + end < limit && a.units.at(-1 - end) === b.units.at(-1 - end)) end++;
  // A shortened preview cannot establish where the difference ends.
  const shortened = left.endsWith('…') || right.endsWith('…');
  function rows({ prefix, units }: ReturnType<typeof side>) {
    const lines: string[] = [];
    let row = prefix, rail = ' '.repeat(prefix.length);
    function flush() {
      lines.push(row);
      if (rail.trim()) lines.push(tone(rail.trimEnd(), 'accent', palette));
      row = rail = '';
    }
    for (const [i, unit] of units.entries()) {
      const cells = Array.from(unit).reduce((count, character) => count + terminalCharacterWidth(character), 0);
      if (rail.length + cells > width) flush();
      row += unit;
      rail += (!shortened && i >= start && i < units.length - end ? '^' : ' ').repeat(cells);
    }
    flush();
    return lines;
  }
  return [rows(a), rows(b)];
}

function statusTone(value: string): TerminalTone | null {
  const normalized = value.trim().toLowerCase();
  if (/^(?:success|complete|completed|pass|passed)(?:\b|\s|·|\()/u.test(normalized)) {
    return 'success';
  }
  if (/^(?:error|failed|failure|danger|conflict|invalid)(?:\b|\s|·|\()/u.test(normalized)) {
    return 'danger';
  }
  if (/^(?:partial|warning|review|unknown|inconclusive|rate limited|rate_limited|unsupported|unavailable|skipped|not found)(?:\b|\s|·|\()/u.test(normalized)) {
    return 'warning';
  }
  return null;
}

function splitAtWord(value: string, maximum: number): readonly [string, string] | null {
  if (value.length <= maximum) return null;
  const boundary = value.lastIndexOf(' ', maximum);
  if (boundary <= 0) {
    const nextBoundary = value.indexOf(' ', maximum);
    return nextBoundary > 0
      ? [value.slice(0, nextBoundary), value.slice(nextBoundary + 1).trimStart()]
      : null;
  }
  return [value.slice(0, boundary), value.slice(boundary + 1).trimStart()];
}

function wrapLine(line: string, width: number): string[] {
  if (!line || line.length <= width) return [line];
  if (/^\s*(?:whoisleuth\b|node\s+bin\/whoisleuth\.mts\b|(?:cat|printf)\b.*\|\s*whoisleuth\b)/u.test(line)) {
    return [line];
  }
  const keyValue = line.match(/^(\s{0,4}\S(?:.*?\S)?)(\s{2,})(\S.*)$/u);
  const leading = line.match(/^\s*/u)?.[0] || '';
  const prefix = keyValue ? `${keyValue[1]}${keyValue[2]}` : leading;
  let remaining = keyValue ? keyValue[3] || '' : line.slice(leading.length);
  const firstPrefix = prefix;
  const flagList = /^\s*(?:(?:With [^,]+, )?[Ii]ncompatible with|Available|Selected|Needed|Requires): --/u.test(line);
  const continuationPrefix = flagList ? leading + '  ' : ' '.repeat(Math.min(prefix.length, Math.floor(width / 2)));
  const lines: string[] = [];
  let currentPrefix = firstPrefix;
  while (remaining) {
    const available = Math.max(16, width - currentPrefix.length);
    const split = splitAtWord(remaining, available);
    if (!split) {
      lines.push(`${currentPrefix}${remaining}`);
      break;
    }
    lines.push(`${currentPrefix}${split[0]}`);
    remaining = split[1];
    currentPrefix = continuationPrefix;
  }
  return lines.length ? lines : [line];
}

function wrapTerminalOutput(value: string, width: number | null): string {
  if (width === null) return value;
  const trailingNewline = value.endsWith('\n');
  const lines = value.replace(/\n$/u, '').split('\n').flatMap((line) => wrapLine(line, width));
  return `${lines.join('\n')}${trailingNewline ? '\n' : ''}`;
}

// Usage is a synopsis, not a copyable command. Keep option arguments together,
// and only split an oversized choice at an explicit alternative separator.
function wrapSynopsis(line: string, width: number): string[] {
  const rows: string[] = [];
  let row = '    ';
  for (const group of line.trim().split(/ (?=\[--)/u)) {
    const parts = group.length + 4 <= width ? [group] : group.split(/(?<=\|)(?=--)/u);
    for (const part of parts) {
      if (row.trim() && row.length + part.length + 1 > width) {
        rows.push(row);
        row = '    ';
      }
      row += (row.trim() && !row.endsWith('|') ? ' ' : '') + part;
    }
  }
  return [...rows, row];
}

const COMMAND_ROW = /^(\s*)([a-z][a-z-]*)(?: {2,}(.+?))? (\[(?:offline|network)[^\]]*\])$/u;

function wrapGuidance(line: string, width: number): string[] {
  if (line.length <= width) return [line];
  const match = line.match(COMMAND_ROW);
  if (match?.[3]) return [`${match[1]}${match[2]} ${match[4]}`, ...wrapLine('    ' + match[3], width)];
  if (line.startsWith('    [--')) return wrapSynopsis(line, width);
  if (line.startsWith('WHOISleuth CLI ')) return line.split(/ · (?=[^·]+ · offline$)/u);
  // Keep the quick-start example runnable on a single line.
  if (line === '  whoisleuth commands --find "compare saved lookups"') return ['  whoisleuth commands --find "compare"'];
  if (line.startsWith('More: ')) return line.split(' · ').map((part, index) => index ? '  ' + part : part);
  if (line.startsWith('Flags: ')) return ['Flags:', '  ' + line.slice(7)];
  if (line.startsWith('Source and licence: https://')) {
    const url = line.slice('Source and licence: '.length);
    return ['Source and licence:', url.length > width ? url.slice('https://'.length) : url];
  }
  return wrapLine(line, width);
}

function colorizeGuidance(line: string, palette: TerminalPalette): string {
  const match = line.match(COMMAND_ROW);
  if (match) {
    const name = match[2]!, effect = match[4]!;
    return line.replace(name, tone(name, 'accent', palette))
      .replace(effect, tone(effect, effect === '[offline]' ? 'info' : 'warning', palette));
  }
  if (/^  (?:Network|Offline unless)/u.test(line)) {
    return line.replace(/^[^:]+:/u, label => tone(label, 'warning', palette));
  }
  if (/--[a-z]|<[^>]+>/u.test(line)) {
    return line.replace(/--[a-z][a-z0-9-]*|<[^>]+>/gu, part => tone(part, part.startsWith('--') ? 'info' : 'dim', palette));
  }
  return colorizeLine(line, palette);
}

function colorizeLine(line: string, palette: TerminalPalette): string {
  const trimmed = line.trim();
  if (!trimmed) return line;
  const section = trimmed.endsWith(':') ? trimmed.slice(0, -1) : trimmed;
  if (SECTION_LABELS.has(section)) {
    const prefixLength = line.indexOf(trimmed);
    return `${line.slice(0, prefixLength)}${tone(trimmed, 'accent', palette)}${line.slice(prefixLength + trimmed.length)}`;
  }
  if (trimmed.startsWith('✓')) return line.replace('✓', tone('✓', 'success', palette));
  if (trimmed.startsWith('!')) return line.replace('!', tone('!', 'danger', palette));
  if (/^(?:Limitation|Access note|Boundary)\s{2,}/u.test(trimmed)) {
    return tone(line, 'dim', palette);
  }
  const bracket = line.match(/^(\s*)\[([^\]]+)\](.*)$/u);
  if (bracket) {
    const selectedTone = statusTone(bracket[2] || '') || 'info';
    return `${bracket[1]}${tone(`[${bracket[2]}]`, selectedTone, palette)}${bracket[3]}`;
  }
  const keyValue = line.match(/^(\s*)(\S(?:.*?\S)?)(\s{2,})(\S.*)$/u);
  if (keyValue) {
    const value = keyValue[4] || '';
    const selectedTone = statusTone(value);
    return `${keyValue[1]}${tone(keyValue[2] || '', 'info', palette)}${keyValue[3]}${selectedTone ? tone(value, selectedTone, palette) : value}`;
  }
  return line;
}

// Command output can carry upstream or imported text. Neutralise controls and
// invisible formatting before wrapping or colour so no value can emit terminal
// sequences, rewrite earlier lines or reorder what the analyst reads.
const UNSAFE_TERMINAL_CONTROL_RE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu;
const TERMINAL_DEFAULT_IGNORABLE_RE = /\p{Default_Ignorable_Code_Point}/gu;

function neutralizeTerminalText(value: string): string {
  return value.replace(UNSAFE_TERMINAL_CONTROL_RE, ' ').replace(TERMINAL_DEFAULT_IGNORABLE_RE, '');
}

function presentTerminalOutput(value: string, presentation: TerminalPresentation): string {
  if (presentation.width === null && !presentation.color) return value;
  const guidance = /^WHOISleuth CLI [^\n]*(?:\bhelp · offline|option guide · offline|\nCommand catalogue)\n/u.test(value);
  const colorize = guidance ? colorizeGuidance : colorizeLine;
  return value.split('\n').map((line, index) => {
    const header = index === 0 && line.startsWith('WHOISleuth CLI ') && (guidance || line.endsWith(' · offline'));
    const wrap = guidance || header ? wrapGuidance : wrapLine;
    const rows = presentation.width === null ? [line] : wrap(line, presentation.width);
    if (!presentation.color) return rows.join('\n');
    if (header) return rows.map(row => row.split(' · ').map(part =>
      tone(part, part.startsWith('WHOISleuth CLI ') ? 'dim' : part === 'offline' ? 'info' : 'accent', presentation.palette),
    ).join(' · ')).join('\n');
    return rows.map(row => colorize(row, presentation.palette)).join('\n');
  }).join('\n');
}

export {
  neutralizeTerminalText,
  presentTerminalOutput,
  terminalPresentation,
  tone,
  wrapTerminalOutput,
};
export type {
  TerminalEnvironment,
  TerminalPalette,
  TerminalPresentation,
  TerminalTone,
  WritableTerminal,
};
