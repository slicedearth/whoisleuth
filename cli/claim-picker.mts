import { hasUnsafeCliText } from '../packages/contracts/cli-grammar.mts';
import type { CaseClaimCandidate, CaseClaimChooser, CaseClaimOriginalStatus, CaseClaimSelection } from '../lib/case-claim-evidence.mts';
import { CliUsageError } from './errors.mts';
import { boundedInteractiveAnswer, canReadInteractiveLine, readBoundedInteractiveLine, type TerminalInput } from './terminal-input.mts';
import type { WritableTerminal } from './terminal-presentation.mts';

type ClaimPickerOptions = Readonly<{
  output: WritableTerminal;
  input?: TerminalInput;
  signal?: AbortSignal;
  question?: (prompt: string) => Promise<string>;
}>;

const ORIGINAL_STATUS: Readonly<Record<CaseClaimOriginalStatus, string>> = Object.freeze({
  present_within_limit: 'in this package, within the size limit (support is checked after you choose it)',
  too_large: 'in this package, too large for claim comparison',
  not_in_copy: 'not in this package',
});
const MAX_DISPLAY_SCALARS = 96;

/** Case text is untrusted: show it on one line, without control or invisible characters, and visibly shortened. */
function display(value: string): string {
  const scalars = Array.from(value).map(character => hasUnsafeCliText(character) ? '�' : character);
  return scalars.length > MAX_DISPLAY_SCALARS ? `${scalars.slice(0, MAX_DISPLAY_SCALARS - 1).join('')}…` : scalars.join('');
}

function cancelled(): DOMException {
  return new DOMException('Claim selection cancelled', 'AbortError');
}

/** No selection was possible: this is not a cancellation, and the package report still follows on stdout. */
function nothingToSelect(write: (lines: readonly string[]) => void, reason: string): null {
  write([reason, 'No claim check ran. The package verification below is unchanged.']);
  return null;
}

/** The picker needs a terminal; scripts select by identifier instead. Checked before the package is read. */
export function assertClaimPickerAvailable(options: ClaimPickerOptions): void {
  if (options.question) return;
  if (!canReadInteractiveLine(options.input ?? process.stdin, options.output)) {
    throw new CliUsageError('--pick-claim requires terminal input and a terminal on stderr. In scripts, use --claim-pin and --claim-file.');
  }
}

/**
 * Prompt on stderr for one eligible pin and then one original that pin's Case references. Every choice is explicit,
 * even when only one is listed; q or an empty answer cancels without a report.
 */
export function createClaimPicker(options: ClaimPickerOptions): CaseClaimChooser {
  const input = options.input ?? process.stdin;
  const ask = async (prompt: string) => {
    options.signal?.throwIfAborted();
    const answer = boundedInteractiveAnswer(await (options.question ? options.question(prompt)
      : readBoundedInteractiveLine(prompt, { input, output: options.output, ...(options.signal ? { signal: options.signal } : {}) })));
    options.signal?.throwIfAborted();
    return answer;
  };
  const choose = async <T,>(items: readonly T[], prompt: string): Promise<T> => {
    for (;;) {
      const answer = (await ask(prompt)).toLowerCase();
      if (answer === '' || answer === 'q') throw cancelled();
      const index = /^\d{1,3}$/u.test(answer) ? Number(answer) - 1 : -1;
      const item = items[index];
      if (item !== undefined) return item;
      options.output.write('Choose a listed number, or q to cancel.\n');
    }
  };
  return async (eligible: readonly CaseClaimCandidate[], omitted: number): Promise<CaseClaimSelection | null> => {
    const write = (lines: readonly string[]) => options.output.write(`${lines.join('\n')}\n`);
    // Only observations whose Case references at least one original can be paired with one.
    const candidates = eligible.filter(candidate => candidate.originals.length > 0);
    if (!candidates.length) {
      return nothingToSelect(write, eligible.length ? 'The eligible Case observations listed here belong to Cases that reference no original file.'
        + (omitted ? ` ${omitted} more were not listed; select one with --claim-pin and --claim-file.` : '')
        : 'No Case observation in this package is eligible for a claim check.');
    }
    write([
      '', 'Retained observations that can be checked (shown here only; the report does not repeat them):',
      ...candidates.map((candidate, index) => `  ${index + 1}  ${candidate.field} · ${display(candidate.hostname)} · observed ${candidate.observedAt}`),
      ...(omitted ? [`  ${omitted} more eligible observation(s) not listed; select them with --claim-pin.`] : []),
      '  q  Cancel', '',
    ]);
    const pin = await choose(candidates, 'Observation: ');
    write([
      '', 'Originals referenced by that Case. Choose the one you expect to support the observation; none is chosen for you:',
      ...pin.originals.map((original, index) => `  ${index + 1}  ${display(original.fileName)} · ${original.mediaType} · ${original.byteLength} bytes · ${ORIGINAL_STATUS[original.status]}`),
      '  q  Cancel', '',
    ]);
    const original = await choose(pin.originals, 'Original: ');
    return Object.freeze({ pinId: pin.pinId, attachmentId: original.attachmentId });
  };
}
