import { tokenLabel } from '../../packages/analysis/display-label.mts';

const MAX_TERMINAL_VALUE_LENGTH = 240;
const MAX_TLS_TERMINAL_ALT_NAMES = 10;
const MAX_TLS_TERMINAL_PURPOSES = 8;
// Archive values are attacker-controlled evidence. Remove the complete Unicode
// default-ignorable class so visually identical identifiers cannot differ only
// through soft hyphens, combining grapheme joiners, variation selectors, tag
// characters, bidi controls, or other zero-width formatting code points.
const TERMINAL_DEFAULT_IGNORABLE_RE = /\p{Default_Ignorable_Code_Point}/gu;

// Terminal documents have different versioned shapes. Every scalar crosses
// safeTerminalValue before display, while the runner supplies bounded arrays.
type TerminalRecord = Record<string, unknown>;
type MutationLabels = Record<string, string>;
type TerminalBulkItem = {
  ok: boolean;
  query: unknown;
  error?: unknown;
  result?: unknown;
};
type TerminalBulkMetadata = {
  collectedTotal?: number;
  duplicates?: number;
  filter?: 'all' | 'errors' | 'inconclusive' | 'registered';
};

function safeTerminalValue(value: unknown, fallback = '—', maximum = MAX_TERMINAL_VALUE_LENGTH): string {
  if (!Number.isSafeInteger(maximum) || maximum < 1) throw new TypeError('Terminal text requires a positive finite character bound.');
  if (value === null || value === undefined || value === '') return fallback;
  const normalized = String(value)
    .replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ')
    .replace(TERMINAL_DEFAULT_IGNORABLE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return fallback;
  return normalized.length > maximum
    ? `${normalized.slice(0, maximum - 1)}…`
    : normalized;
}

export function formatSavedLookupFreshness({ state, ageDays }: Readonly<{ state: string; ageDays: number | null }>): string {
  const age = ageDays === null ? 'age unknown' : `${ageDays} day${ageDays === 1 ? '' : 's'}`;
  return `${safeTerminalValue(state, 'unknown')} · ${age} as of right-hand capture (offline)`;
}

function boundedTerminalList(values: readonly string[], omitted: number): string {
  const suffix = omitted > 0 ? ` · +${omitted} more` : '';
  const maximumBodyLength = Math.max(1, MAX_TERMINAL_VALUE_LENGTH - suffix.length);
  const joined = values.join(', ');
  const body = joined.length > maximumBodyLength
    ? `${joined.slice(0, Math.max(0, maximumBodyLength - 1))}…`
    : joined;
  return `${body}${suffix}`;
}

function boundedTerminalComponent(value: unknown, maximum: number): string {
  const normalized = safeTerminalValue(value);
  return normalized.length > maximum ? `${normalized.slice(0, Math.max(0, maximum - 1))}…` : normalized;
}

function boundedTerminalWithSuffix(value: string, suffix: string): string {
  if (!suffix) return safeTerminalValue(value);
  const retainedSuffix = suffix.length >= MAX_TERMINAL_VALUE_LENGTH
    ? `${suffix.slice(0, MAX_TERMINAL_VALUE_LENGTH - 1)}…`
    : suffix;
  const maximumValueLength = Math.max(1, MAX_TERMINAL_VALUE_LENGTH - retainedSuffix.length);
  const retainedValue = value.length > maximumValueLength
    ? `${value.slice(0, Math.max(0, maximumValueLength - 1))}…`
    : value;
  return `${retainedValue}${retainedSuffix}`;
}

function titleCase(value: unknown): string {
  return tokenLabel(safeTerminalValue(value, 'unknown'));
}

function terminalRecord(value: unknown): TerminalRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as TerminalRecord
    : {};
}

/** A retained count, or null when the record holds none. A recorded zero is a measurement; a missing value is not. */
function terminalMeasuredCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function terminalDisplayCount(value: unknown): string {
  const count = terminalMeasuredCount(value);
  return count === null ? 'not recorded' : String(count);
}

/** A count before its label, such as `2 inputs`, or `inputs not recorded` when the record holds none. */
function terminalCountText(value: unknown, one: string, many = one, subject = many): string {
  const count = terminalMeasuredCount(value);
  return count === null ? `${subject} not recorded` : `${count} ${count === 1 ? one : many}`;
}

/** The length of a retained list, or null when the record holds no list. */
function terminalListCount(value: unknown): number | null {
  return Array.isArray(value) ? value.length : null;
}

function terminalCountSummary(
  value: unknown,
  labels: ReadonlyArray<readonly [string, string]>,
): string {
  const source = terminalRecord(value);
  return labels
    .map(([key, label]) => {
      const count = Number(source[key]);
      return [label, Number.isSafeInteger(count) && count >= 0 ? count : 0] as const;
    })
    .filter(([, count]) => count > 0)
    .map(([label, count]) => `${label} ${terminalDisplayCount(count)}`)
    .join(', ');
}

function appendSection(lines: string[], label: string, values: string[]): void {
  if (!values.length) return;
  if (lines.length) lines.push('');
  lines.push(`${label}:`, ...values);
}

export {
  MAX_TERMINAL_VALUE_LENGTH,
  MAX_TLS_TERMINAL_ALT_NAMES,
  MAX_TLS_TERMINAL_PURPOSES,
  appendSection,
  boundedTerminalComponent,
  boundedTerminalList,
  boundedTerminalWithSuffix,
  safeTerminalValue,
  terminalCountSummary,
  terminalCountText,
  terminalDisplayCount,
  terminalListCount,
  terminalMeasuredCount,
  terminalRecord,
  titleCase,
};
export type { MutationLabels, TerminalBulkItem, TerminalBulkMetadata, TerminalRecord };
