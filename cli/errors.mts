import { stripVTControlCharacters } from 'node:util';
import type { WritableTerminal } from './terminal-presentation.mts';
import { hasUnsafeCliText } from '../packages/contracts/cli-grammar.mts';

const MAX_CLI_ERROR_MESSAGE_LENGTH = 300;
const MAX_CLI_DIAGNOSTIC_BYTES = 4_096;
const CLI_DEFAULT_IGNORABLE_GLOBAL_RE = /\p{Default_Ignorable_Code_Point}/gu;

export type CliUsageReason = 'input_unavailable' | 'conflicting_options' | 'missing_input' | 'invalid_input';

class CliUsageError extends Error {
  readonly reason: CliUsageReason;

  constructor(message: string, reason: CliUsageReason = 'invalid_input') {
    super(message);
    this.name = 'CliUsageError';
    this.reason = reason;
  }
}

/** For operational diagnostics composed from trusted labels, never raw upstream text. */
export class CliOperationError extends Error {}
// A fixed diagnostic chosen at a command boundary, never reader or collector text.
export class CliReviewError extends Error {}

function errorMessage(error: unknown): unknown {
  if (error && typeof error === 'object' && 'message' in error) return error.message;
  return undefined;
}

function boundedCliErrorMessage(error: unknown, fallback = 'Unexpected command failure'): string {
  return String(errorMessage(error) || error || fallback)
    .slice(0, MAX_CLI_DIAGNOSTIC_BYTES)
    .replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ')
    .replace(CLI_DEFAULT_IGNORABLE_GLOBAL_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CLI_ERROR_MESSAGE_LENGTH) || fallback;
}

function privateDiagnostic(value: string): string {
  return value
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']*/giu, '[URL omitted]')
    .replace(/\b(authorization|cookie|password|passphrase|token|secret|api[-_ ]?key)\s*[:=]\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\r\n,;]*)/giu, '$1=[omitted]')
    .replace(/\b(?:bearer|basic)\s+[^\s,;]+/giu, '[credential omitted]')
    .replace(/(?:^|\s)(?:["']?(?:[a-z]:[\\/]|\\\\|\.{0,2}\/)[^\s].*)/iu, ' [path omitted]');
}

/** Preserve single-line stderr and exit codes for scripts. The problem label
 * names the failed operation; only command-owned reasons and guidance may
 * follow it. A collector's exception can contain URLs, bodies or credentials. */
export function formatCliProblem(label: string, error: unknown, fallback: string, command?: string): string {
  const usage = error instanceof CliUsageError;
  let reason = usage || error instanceof CliOperationError || error instanceof CliReviewError ? privateDiagnostic(boundedCliErrorMessage(error, fallback)) : fallback;
  let next = command ? `Run "whoisleuth ${command} --help".` : 'Run "whoisleuth --help".';
  // Never forward arbitrary reader errors embedded by a command adapter.
  const read = /^(Could not read [^:]+:)(?: (ENOENT|EACCES|EPERM|EISDIR)\b)?/iu.exec(reason);
  if (read) {
    reason = read[1] + ' ' + (read[2] ?? 'input unavailable') + '.';
    next = 'Check the file, permissions and input format.';
  } else if (error instanceof AggregateError && error.message.includes('terminal cleanup also failed')) {
    reason = 'The operation stopped and terminal cleanup also failed.';
    next = 'Check your terminal settings before continuing.';
  } else if (error instanceof CliOperationError || label === 'Output failed') {
    next = 'Check the destination before running the command again.';
  } else if (usage && error.reason === 'input_unavailable') {
    next = 'Check the selected file and permissions.';
  } else if (/\b(?:Try|Run) "whoisleuth /u.test(reason)) {
    const offset = reason.search(/\b(?:Try|Run) "whoisleuth /u);
    next = reason.slice(offset);
    reason = reason.slice(0, offset).trimEnd();
  }
  const suffix = ' Next: ' + next.slice(0, 150);
  return `${label}: ${reason.slice(0, MAX_CLI_ERROR_MESSAGE_LENGTH - label.length - suffix.length)}${suffix}\n`;
}

// A transient stderr preview, never a checkpoint field. Bound before collecting
// and redact request URLs and credential-shaped fields before shortening text.
function createCliDiagnosticOutput(): Readonly<{ stream: WritableTerminal; value(): string }> {
  const chunks: string[] = [];
  let remaining = MAX_CLI_DIAGNOSTIC_BYTES;
  return Object.freeze({
    stream: {
      isTTY: false,
      columns: 80,
      write(chunk: string) {
        if (remaining > 0 && chunk.length > 0) {
          const bytes = Buffer.from(chunk.slice(0, remaining), 'utf8').subarray(0, remaining);
          chunks.push(bytes.toString('utf8'));
          remaining -= bytes.byteLength;
        }
        return true;
      },
    },
    value() {
      const source = stripVTControlCharacters(chunks.join('')).replace(CLI_DEFAULT_IGNORABLE_GLOBAL_RE, '');
      if (!source.trim()) return '';
      return boundedCliErrorMessage(privateDiagnostic(source));
    },
  });
}

function boundedCliInputError(error: unknown, label: string): CliUsageError {
  if (error instanceof CliUsageError) return error;
  const safeLabel = label.replace(/[^A-Za-z0-9 ()_-]+/gu, '').trim().slice(0, 80) || 'Input';
  return new CliUsageError(`${safeLabel} could not be read as a bounded regular file.`, 'input_unavailable');
}

export {
  CliUsageError,
  MAX_CLI_ERROR_MESSAGE_LENGTH,
  boundedCliErrorMessage,
  boundedCliInputError,
  createCliDiagnosticOutput,
  hasUnsafeCliText,
};
