// Shared bounded CSV serialization for browser and CLI exports, plus a bounded
// reader for maintainer-supplied source files. Values can contain upstream
// evidence, so normalize controls and prevent spreadsheet formula execution
// before applying ordinary CSV quoting.

const CSV_FORMULA_TRIGGER_RE = /^[=+\-@]/u;

export const MAX_CSV_CELL_LENGTH = 32_768;

function csvText(value: unknown): string {
  const raw = Array.isArray(value)
    ? value.map((item) => item == null ? '' : String(item)).join(' | ')
    : value == null ? '' : String(value);
  return raw
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_CSV_CELL_LENGTH);
}

export function serializeCsvCell(value: unknown): string {
  const text = csvText(value);
  const safe = CSV_FORMULA_TRIGGER_RE.test(text) ? `'${text}` : text;
  return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function serializeCsvRows(rows: readonly (readonly unknown[])[]): string {
  return rows.map((row) => row.map(serializeCsvCell).join(',')).join('\n');
}

export type CsvReadLimits = Readonly<{ maximumBytes: number; maximumRows: number; label: string }>;

/**
 * Reads RFC 4180-style rows, skipping blank lines. Size and row limits are
 * enforced before and during accumulation, so an oversized file is refused
 * rather than parsed.
 */
export function parseBoundedCsvRows(value: unknown, limits: CsvReadLimits): string[][] {
  if (typeof value !== 'string' || new TextEncoder().encode(value).byteLength > limits.maximumBytes) {
    throw new RangeError(`${limits.label} exceeded ${limits.maximumBytes.toLocaleString('en')} bytes.`);
  }
  if (value.includes('\u0000')) throw new TypeError(`${limits.label} contained a NUL byte.`);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  function finishRow(): void {
    row.push(field);
    if (row.some((item) => item.length > 0)) {
      // The limit counts data records; the first row is the header.
      if (rows.length >= limits.maximumRows + 1) {
        throw new RangeError(`${limits.label} exceeded ${limits.maximumRows.toLocaleString('en')} records.`);
      }
      rows.push(row);
    }
    field = '';
    row = [];
  }

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === '"') {
      if (quoted && value[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && value[index + 1] === '\n') index += 1;
      finishRow();
    } else {
      field += character ?? '';
    }
  }
  if (quoted) throw new TypeError(`${limits.label} ended inside a quoted field.`);
  finishRow();
  return rows;
}
