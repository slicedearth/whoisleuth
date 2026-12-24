import { StringDecoder } from 'node:string_decoder';
import { CliUsageError, hasUnsafeCliText } from './errors.mts';
import { terminalCharacterWidth, type TerminalEnvironment, type WritableTerminal } from './terminal-presentation.mts';

export type TerminalInput = {
  isTTY?: boolean;
  isRaw?: boolean;
  readonly readableFlowing?: boolean | null;
  setRawMode?(enabled: boolean): unknown;
  resume?(): unknown;
  pause?(): unknown;
  isPaused?(): boolean;
  on?(event: 'data' | 'end', listener: (chunk?: unknown) => void): unknown;
  off?(event: 'data' | 'end', listener: (chunk?: unknown) => void): unknown;
};

type LineNavigation = Readonly<{
  render(text: string, movement: number): void;
  select(): string | null;
  listen?(callback: () => void): void;
  unlisten?(callback: () => void): void;
}>;
type TerminalQuestionOptions = Readonly<{
  input: TerminalInput; output: WritableTerminal; signal?: AbortSignal; navigation?: LineNavigation;
}>;

export function terminalInputWasIdle(input: TerminalInput): boolean {
  // A new Node TTY has readableFlowing === null and isPaused() === false.
  // Once resumed, it keeps the process alive until the reader pauses it again.
  const flowing = input.readableFlowing;
  return flowing === undefined ? input.isPaused?.() === true : flowing !== true;
}

export function canReadInteractiveLine(input: TerminalInput | null | undefined, output: WritableTerminal | null | undefined, environment: TerminalEnvironment = process.env): boolean {
  return input?.isTTY === true && output?.isTTY === true
    && typeof input.setRawMode === 'function' && typeof input.resume === 'function'
    && typeof input.pause === 'function' && typeof input.on === 'function'
    && typeof input.off === 'function' && typeof output.write === 'function'
    && !environment.CI;
}

export const MIN_LOOKUP_BROWSER_WIDTH = 40;
export const MIN_LOOKUP_BROWSER_HEIGHT = 12;

export function browserTooSmall(output: WritableTerminal): boolean {
  return (output.columns ?? MIN_LOOKUP_BROWSER_WIDTH) < MIN_LOOKUP_BROWSER_WIDTH
    || (output.rows ?? MIN_LOOKUP_BROWSER_HEIGHT) < MIN_LOOKUP_BROWSER_HEIGHT;
}

export function browseRestriction(
  input: TerminalInput | null | undefined,
  output: WritableTerminal | null | undefined,
  environment: TerminalEnvironment = process.env,
): string | null {
  if (!output || !canReadInteractiveLine(input, output, environment)) {
    if (input?.isTTY && output?.isTTY && environment.CI) return '--browse is unavailable in CI.';
    return '--browse requires interactive terminal input and output. Omit it when redirecting.';
  }
  if (environment.TERM === 'dumb') return '--browse needs cursor controls (TERM=dumb).';
  return browserTooSmall(output)
    ? `--browse needs at least ${MIN_LOOKUP_BROWSER_WIDTH} columns by ${MIN_LOOKUP_BROWSER_HEIGHT} rows.`
    : null;
}

const MAX_INTERACTIVE_ANSWER_SCALARS = 1_024;
const MAX_INTERACTIVE_ANSWER_BYTES = 4_096;

function boundedInteractiveAnswer(value: unknown): string {
  const supplied = typeof value === 'string' ? value : '';
  if (Buffer.byteLength(supplied, 'utf8') > MAX_INTERACTIVE_ANSWER_BYTES
    || Array.from(supplied).length > MAX_INTERACTIVE_ANSWER_SCALARS
    || hasUnsafeCliText(supplied)) {
    throw new CliUsageError('Interactive input must be bounded text without control characters.');
  }
  return supplied.trim();
}

/** A dropped file is one literal argument, not shell input. Only decode one
 * outer quote pair or Finder's escaping. Never expand variables or globs. */
export function interactivePath(answer: unknown): string {
  const value = boundedInteractiveAnswer(answer);
  if (!value) return '';
  const quote = value[0];
  const invalid = () => new CliUsageError('Enter one local file path with matching quotes, or drop a single file.');
  let path = value;
  if (quote === '"' || quote === "'") {
    path = value.slice(1, -1);
    if (!value.endsWith(quote) || !path.trim() || path.includes(quote)) throw invalid();
  } else {
    if (/["']$/u.test(value) && !/\\["']$/u.test(value)) throw invalid();
    if (!/^(?:[a-z]:|\\\\)/iu.test(value)) {
      path = value.replace(/\\([ !"#$&'()*;<>?\[\]\\`{|}~])/gu, '$1');
    }
  }
  if (/^(?:[a-z][a-z0-9+.-]*:\/\/|\\\\|\/\/)/iu.test(path)) throw invalid();
  return path;
}

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function readBoundedInteractiveLine(
  prompt: string,
  options: TerminalQuestionOptions,
): Promise<string> {
  const { input, output, signal, navigation } = options;
  if (signal?.aborted) return Promise.reject(signal.reason || abortError());
  const previousRaw = input.isRaw === true;
  const wasIdle = terminalInputWasIdle(input);
  let receivedBytes = 0;
  let receivedScalars = 0;
  let settled = false;
  let characters: string[] = [];
  const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });
  const decoder = new StringDecoder('utf8');
  let escape = '';
  let escapeTimer: ReturnType<typeof setTimeout> | undefined;

  return new Promise<string>((resolve, reject) => {
    const cleanup = (): Error | null => {
      let failure: Error | null = null;
      const attempt = (operation: () => unknown) => {
        try { operation(); } catch (error) {
          failure ||= error instanceof Error ? error : new Error('Interactive terminal cleanup failed.');
        }
      };
      if (escapeTimer) clearTimeout(escapeTimer);
      attempt(() => navigation?.unlisten?.(redraw));
      attempt(() => input.off?.('data', onData));
      attempt(() => input.off?.('end', onEnd));
      attempt(() => signal?.removeEventListener('abort', onAbort));
      if (wasIdle) attempt(() => input.pause?.());
      attempt(() => input.setRawMode?.(previousRaw));
      return failure;
    };
    const finish = (value?: string, error?: Error) => {
      if (settled) return;
      settled = true;
      const cleanupFailure = cleanup();
      characters = [];
      if (error && cleanupFailure) {
        reject(new AggregateError(
          [error, cleanupFailure],
          `${error.message}; terminal cleanup also failed: ${cleanupFailure.message}`,
        ));
      } else if (error || cleanupFailure) reject(error || cleanupFailure!);
      else resolve(value || '');
    };
    const rejectUsage = () => finish(undefined, new CliUsageError(
      'Interactive input must be bounded text without control characters.',
    ));
    const redraw = (movement = 0) => {
      try { navigation?.render(characters.join(''), movement); } catch (error) {
        finish(undefined, error instanceof Error ? error : new Error('Interactive menu output failed.'));
      }
    };
    const onData = (chunk: unknown) => {
      if (settled) return;
      let rawChunk: Buffer;
      if (Buffer.isBuffer(chunk)) {
        if (chunk.length > MAX_INTERACTIVE_ANSWER_BYTES - receivedBytes) {
          rejectUsage();
          return;
        }
        rawChunk = chunk;
      } else {
        const supplied = String(chunk ?? '');
        if (supplied.length > MAX_INTERACTIVE_ANSWER_BYTES - receivedBytes
          || Buffer.byteLength(supplied, 'utf8') > MAX_INTERACTIVE_ANSWER_BYTES - receivedBytes) {
          rejectUsage();
          return;
        }
        rawChunk = Buffer.from(supplied, 'utf8');
      }
      receivedBytes += rawChunk.length;
      const value = decoder.write(rawChunk);
      receivedScalars += Array.from(value).length;
      if (receivedBytes > MAX_INTERACTIVE_ANSWER_BYTES
        || receivedScalars > MAX_INTERACTIVE_ANSWER_SCALARS
        || value.includes('\ufffd')) {
        rejectUsage();
        return;
      }
      for (const character of value) {
        if (settled) return;
        if (navigation && (escape || character === '\u001b')) {
          if (escapeTimer) clearTimeout(escapeTimer);
          escape += character;
          if (escape === '\u001b' || escape === '\u001b[' || escape === '\u001bO') {
            escapeTimer = setTimeout(() => finish(undefined, abortError()), 80);
          } else if (/^\u001b[\[O][ABCD]$/u.test(escape)) {
            redraw(/[AD]$/u.test(escape) ? -1 : 1);
            escape = '';
          } else {
            finish(undefined, abortError());
            return;
          }
          continue;
        }
        if (character === '\r' || character === '\n') {
          if (navigation) {
            redraw();
            const selection = navigation.select();
            if (selection !== null) finish(selection);
            return;
          }
          try { output.write('\n'); } catch (error) {
            finish(undefined, error instanceof Error ? error : new Error('Interactive terminal output failed.'));
            return;
          }
          finish(characters.join(''));
          return;
        }
        if (character === '\u0003' || character === '\u0004' || character === '\u001b') {
          finish(undefined, abortError());
          return;
        }
        if (character === '\u0008' || character === '\u007f') {
          if (characters.length) {
            // Segment across input chunks. A combining mark belongs to its
            // base; a single wide glyph occupies two terminal cells.
            const line = characters.join('');
            const last = graphemes.segment(line).containing(line.length - 1)!;
            const removed = Array.from(last.segment);
            characters.length -= removed.length;
            if (navigation) continue;
            const cells = Math.max(...removed.map(terminalCharacterWidth));
            const back = '\b'.repeat(cells);
            try { output.write(back + ' '.repeat(cells) + back); } catch (error) {
              finish(undefined, error instanceof Error ? error : new Error('Interactive terminal output failed.'));
              return;
            }
          }
          continue;
        }
        if (hasUnsafeCliText(character)) {
          rejectUsage();
          return;
        }
        characters.push(character);
        if (navigation) {
          if (characters.length > 80) return rejectUsage();
          continue;
        }
        try { output.write(character); } catch (error) {
          finish(undefined, error instanceof Error ? error : new Error('Interactive terminal output failed.'));
          return;
        }
      }
      if (navigation) redraw();
    };
    const onEnd = () => {
      const remainder = decoder.end();
      if (remainder) rejectUsage();
      else finish(undefined, abortError());
    };
    const onAbort = () => finish(undefined, signal?.reason instanceof Error ? signal.reason : abortError());

    try {
      if (navigation) {
        navigation.listen?.(redraw);
        navigation.render('', 0);
      }
      else output.write(prompt);
      input.on?.('data', onData);
      input.on?.('end', onEnd);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) {
        onAbort();
        return;
      }
      input.setRawMode?.(true);
      if (settled) return;
      input.resume?.();
    } catch (error) {
      finish(undefined, error instanceof Error ? error : new Error('Interactive terminal input failed.'));
    }
  });
}

export { MAX_INTERACTIVE_ANSWER_BYTES, MAX_INTERACTIVE_ANSWER_SCALARS, boundedInteractiveAnswer, readBoundedInteractiveLine };
