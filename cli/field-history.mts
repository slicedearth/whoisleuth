import { normalizeEvidenceDomain } from '../packages/evidence/domain-name.mts';
import { readRegistrationCopies, sharedRegistrationDomain } from '../lib/registration-field-files.mts';
import {
  datePrecision, FIELD_COMPARISON_LABELS, FIELD_HISTORY_LIMITATIONS, MAX_FIELD_HISTORY_COPIES, REGISTRATION_HISTORY_LABELS, registrationFieldHistory, registrationValueText, RETAINED_COPY_LABELS, UNEXPLAINED_DIFFERENCE,
  type FieldComparison, type RegistrationHistoryField, type RetainedCopyKind, type RetainedRegistrationCopy,
} from '../lib/registration-field-history.mts';
import { CliUsageError } from './errors.mts';
import { safeTerminalValue } from './formatters/terminal-shared.mts';
import { CLI_SAVED_LOOKUP_ADMISSION } from './saved-lookup.mts';

export const CLI_FIELD_HISTORY_SCHEMA = 'whoisleuth.cli.field-history';
export const CLI_FIELD_HISTORY_VERSION = 1;

type FieldHistoryValue = Readonly<{ value: string; source: string | null; sourceState: string; complete: boolean | null; observedAt: string | null; precision: 'time' | 'day' | 'unknown' | null }>;
type FieldHistoryCopy = Readonly<{
  copy: number;
  /** The place of its file in the selection. Filenames are never kept. */
  file: number;
  kind: RetainedCopyKind;
  requestedHostname: string | null;
  recordedAt: string | null;
  recordedAs: RetainedRegistrationCopy['recordedAs'];
  selected: FieldHistoryValue | null;
  passedOver: readonly (FieldHistoryValue & Readonly<{ reason: string }>)[];
  formatOmits: string | null;
  comparedWithFirst: FieldComparison | null;
}>;
export type FieldHistoryDocument = Readonly<{
  schema: typeof CLI_FIELD_HISTORY_SCHEMA;
  version: typeof CLI_FIELD_HISTORY_VERSION;
  generatedAt: string;
  domain: string;
  field: RegistrationHistoryField;
  distinctValues: number;
  copies: readonly FieldHistoryCopy[];
  omittedCopies: number;
  /** Where the omitted copies came from. A file without any is left out. */
  omittedByFile: readonly Readonly<{ file: number; copies: number }>[];
  privacy: Readonly<{ filenamesRetained: 0; rawRegistryPayloadsCopied: 0 }>;
  limitations: readonly string[];
}>;

export async function buildCliFieldHistory(
  inputs: readonly string[], options: Readonly<{ field: RegistrationHistoryField; domain: string | null; generatedAt: string }>,
): Promise<FieldHistoryDocument> {
  const { field, generatedAt } = options, files: RetainedRegistrationCopy[][] = [];
  for (const [index, input] of inputs.entries()) {
    try { files.push(await readRegistrationCopies(input, index + 1, CLI_SAVED_LOOKUP_ADMISSION)); }
    catch (error) { throw new CliUsageError(`Input ${index + 1} could not be read: ${error instanceof Error ? error.message : 'its format is not supported.'}`); }
  }
  const requested = options.domain === null ? null : normalizeEvidenceDomain(options.domain);
  if (options.domain !== null && !requested) throw new CliUsageError('--domain requires one valid domain.');
  const domain = requested ?? sharedRegistrationDomain(files);
  if (!domain) throw new CliUsageError('The selected copies do not share exactly one domain. Choose it with --domain.');
  const chosen = files.map(copies => copies.filter(copy => copy.domain === domain && copy.fields[field]));
  const empty = chosen.findIndex(copies => !copies.length);
  if (empty >= 0) throw new CliUsageError(`Input ${empty + 1} holds no copy of this field for the selected domain.`);
  const history = registrationFieldHistory(chosen.flat(), field)!, origin = new Map(chosen.flatMap((copies, index) => copies.map(copy => [copy.id, index + 1] as const)));
  const dated = field === 'created' || field === 'expires';
  const value = (item: NonNullable<NonNullable<typeof history.rows[number]['reading']>['chosen']>): FieldHistoryValue => ({
    value: registrationValueText(field, item), source: item.source, sourceState: item.state, complete: item.complete, observedAt: item.observedAt, precision: dated ? datePrecision(item) : null,
  });
  return {
    schema: CLI_FIELD_HISTORY_SCHEMA, version: CLI_FIELD_HISTORY_VERSION, generatedAt, domain, field, distinctValues: history.distinctValues,
    copies: history.rows.map(({ copy, reading, comparison }, index) => ({
      copy: index + 1, file: origin.get(copy.id)!, kind: copy.kind, requestedHostname: copy.requestedHostname, recordedAt: copy.recordedAt, recordedAs: copy.recordedAs,
      selected: reading?.chosen ? value(reading.chosen) : null, passedOver: (reading?.others ?? []).map(other => ({ ...value(other), reason: other.reason })),
      formatOmits: copy.omits, comparedWithFirst: comparison,
    })),
    omittedCopies: history.omittedCopies, omittedByFile: history.omittedByFile,
    privacy: { filenamesRetained: 0, rawRegistryPayloadsCopied: 0 }, limitations: FIELD_HISTORY_LIMITATIONS,
  };
}

const origin = (item: FieldHistoryValue) => [item.source ?? 'Publication not recorded', item.sourceState === 'not_recorded' ? '' : item.sourceState.replaceAll('_', ' '),
  item.complete === false ? 'incomplete' : '', item.observedAt ? `observed ${item.observedAt}` : 'observation time not recorded'].filter(Boolean).join(', ');

export function formatCliFieldHistory(document: FieldHistoryDocument): string {
  const output = [`${REGISTRATION_HISTORY_LABELS[document.field]} across ${document.copies.length} retained ${document.copies.length === 1 ? 'copy' : 'copies'}`,
    `Domain             ${safeTerminalValue(document.domain)}`, `Different values   ${document.distinctValues}`];
  for (const item of document.copies) {
    output.push('', `Copy ${item.copy}: ${RETAINED_COPY_LABELS[item.kind]} from input ${item.file}, ${item.recordedAt ? `${item.recordedAs} ${safeTerminalValue(item.recordedAt)}` : 'time not recorded'}`);
    if (item.requestedHostname) output.push(`  Requested        ${safeTerminalValue(item.requestedHostname)}`);
    output.push(item.selected ? `  Value            ${safeTerminalValue(item.selected.value)}` : '  Value            Not held by this copy');
    if (item.selected) output.push(`  Source           ${safeTerminalValue(origin(item.selected))}`);
    for (const other of item.passedOver) output.push(`  Passed over      ${safeTerminalValue(other.value)} (${safeTerminalValue(origin(other))})`, `                   ${safeTerminalValue(other.reason)}`);
    if (item.comparedWithFirst) {
      const { state, reasons, unexplained } = item.comparedWithFirst;
      output.push(`  Against copy 1   ${FIELD_COMPARISON_LABELS[state]}`, ...(unexplained ? [`                   ${UNEXPLAINED_DIFFERENCE}`] : []), ...reasons.map(reason => `                   ${safeTerminalValue(reason)}`));
    }
    if (item.formatOmits && !item.comparedWithFirst?.reasons.includes(item.formatOmits)) output.push(`  Not recorded     ${safeTerminalValue(item.formatOmits)}`);
  }
  if (document.omittedCopies) output.push('', `Not compared       ${document.omittedCopies} more ${document.omittedCopies === 1 ? 'copy' : 'copies'}: ${document.omittedByFile.map(item => `${item.copies} from input ${item.file}`).join(', ')}`,
    `                   One comparison holds ${MAX_FIELD_HISTORY_COPIES} copies and keeps at least one from each input.`);
  output.push('', 'Limitations:', ...document.limitations.map(item => `  - ${safeTerminalValue(item)}`));
  return `${output.join('\n')}\n`;
}
