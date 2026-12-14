import { createHash } from 'node:crypto';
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
const MAX_CONTEXT_SCALARS = 48;
const BACK = Symbol('back');

/** Case text is untrusted: show it on one line, without control or invisible characters, and visibly shortened. */
function display(value: string, maximum = MAX_DISPLAY_SCALARS): string {
  const scalars = Array.from(value).map(character => hasUnsafeCliText(character) ? '�' : character);
  return scalars.length > maximum ? `${scalars.slice(0, maximum - 1).join('')}…` : scalars.join('');
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const selectionRef = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 16);

/** Which Case in this copy an observation belongs to, and how many of its originals the copy carries. */
function caseContextLine(candidate: CaseClaimCandidate): string {
  const { ordinal, caseCount, domain, title, referencedOriginals } = candidate.caseContext;
  const carried = candidate.originals.filter(original => original.status !== 'not_in_copy').length;
  const carriedText = referencedOriginals > candidate.originals.length ? `${carried} of the ${candidate.originals.length} listed` : String(carried);
  return [`Case ${ordinal} of ${caseCount}`, display(domain, MAX_CONTEXT_SCALARS), ...(title ? [`“${display(title, MAX_CONTEXT_SCALARS)}”`] : []),
    `${plural(referencedOriginals, 'original')} referenced, ${carriedText} in this package`].join(' · ');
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
 * Prompt on stderr for one eligible pin and then one original that pin's Case references. Each observation shows which
 * Case in this copy it belongs to, so identical observations in different Cases can be told apart. Every choice is
 * explicit, even when only one is listed; b returns from the originals to the observations, and q or an empty answer
 * cancels without a report.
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
  const choose = async <T,>(items: readonly T[], prompt: string, allowBack = false): Promise<T | typeof BACK> => {
    for (;;) {
      const answer = (await ask(prompt)).toLowerCase();
      if (answer === '' || answer === 'q') throw cancelled();
      if (allowBack && answer === 'b') return BACK;
      const index = /^\d{1,3}$/u.test(answer) ? Number(answer) - 1 : -1;
      const item = items[index];
      if (item !== undefined) return item;
      options.output.write(allowBack ? 'Choose a listed number, b to go back, or q to cancel.\n' : 'Choose a listed number, or q to cancel.\n');
    }
  };
  return async (candidates: readonly CaseClaimCandidate[], omitted: number, withoutOriginal = 0): Promise<CaseClaimSelection | null> => {
    const write = (lines: readonly string[]) => options.output.write(`${lines.join('\n')}\n`);
    // Only observations whose Case references at least one original are listed; the rest are counted.
    if (!candidates.length) {
      return nothingToSelect(write, withoutOriginal ? 'The eligible Case observations in this package belong to Cases that reference no original file.'
        : 'No Case observation in this package is eligible for a claim check.');
    }
    for (;;) {
      write([
        '', 'Retained observations that can be checked (shown here only; the report does not repeat them):',
        ...candidates.flatMap((candidate, index) => [
          `  ${index + 1}  ${candidate.field} · ${display(candidate.hostname)} · observed ${candidate.observedAt} · ref ${selectionRef(candidate.pinId)}`,
          `     ${caseContextLine(candidate)}`,
        ]),
        ...(omitted ? [`  ${omitted} more eligible observation(s) not listed; select them with --claim-pin.`] : []),
        ...(withoutOriginal ? [`  ${withoutOriginal} eligible observation(s) in Cases that reference no original are not listed.`] : []),
        '  q  Cancel', '',
      ]);
      const pin = await choose(candidates, 'Observation: ');
      if (pin === BACK) continue;
      const unlisted = pin.caseContext.referencedOriginals - pin.originals.length;
      write([
        '', `Originals referenced by that Case (${caseContextLine(pin)}).`,
        'Choose the one you expect to support the observation; none is chosen for you:',
        ...pin.originals.map((original, index) => `  ${index + 1}  ${display(original.fileName)} · ${original.mediaType} · ${original.byteLength} bytes · ${ORIGINAL_STATUS[original.status]} · ref ${selectionRef(original.attachmentId)}`),
        ...(unlisted > 0 ? [`  ${unlisted} more original(s) not listed; select one with --claim-pin and --claim-file.`] : []),
        '  b  Back to observations', '  q  Cancel', '',
      ]);
      const original = await choose(pin.originals, 'Original: ', true);
      if (original === BACK) continue;
      return Object.freeze({ pinId: pin.pinId, attachmentId: original.attachmentId });
    }
  };
}
