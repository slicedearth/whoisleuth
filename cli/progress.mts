import {
  terminalPresentation,
  terminalCharacterWidth,
  tone,
  type TerminalEnvironment,
  type TerminalPalette,
  type WritableTerminal,
} from './terminal-presentation.mts';

type ProgressOptions = Readonly<{
  enabled: boolean;
  color: boolean;
  environment?: TerminalEnvironment;
  palette?: TerminalPalette;
  now?: () => number;
}>;

type TerminalProgress = Readonly<{
  enabled: boolean;
  start(message: string): void;
  update(message: string): void;
  stop(): void;
}>;

const PROGRESS_FRAMES = Object.freeze(['◐', '◓', '◑', '◒']);
const MAX_PROGRESS_MESSAGE_LENGTH = 160;

function safeProgressMessage(value: unknown): string {
  return String(value || 'Working')
    .slice(0, MAX_PROGRESS_MESSAGE_LENGTH * 2)
    .replace(/[\u0000-\u001f\u007f-\u009f]+|\p{Default_Ignorable_Code_Point}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_PROGRESS_MESSAGE_LENGTH) || 'Working';
}

export function lookupStage(source: Readonly<{ state: string; complete: boolean; truncated: boolean }>) {
  if (source.state === 'pending') return 'pending';
  if (source.state === 'error') return 'failed';
  if (!source.complete || source.truncated || !['success', 'not_found'].includes(source.state)) return 'limited';
  return 'completed';
}

function createTerminalProgress(
  stream: WritableTerminal | null | undefined,
  options: ProgressOptions,
): TerminalProgress {
  const environment = options.environment || process.env;
  const presentation = terminalPresentation(stream, options.color, environment, options.palette);
  const enabled = options.enabled
    && presentation.interactive
    && environment.WHOISLEUTH_NO_PROGRESS !== '1';
  const now = options.now || Date.now;
  let startedAt = 0;
  let frame = 0;
  let message = '';
  let timer: NodeJS.Timeout | null = null;

  function render(): void {
    if (!enabled || !stream) return;
    const elapsedSeconds = Math.max(0, Math.floor((now() - startedAt) / 1000));
    const marker = tone(PROGRESS_FRAMES[frame % PROGRESS_FRAMES.length] || '·', 'accent', presentation.color ? presentation.palette : false);
    const elapsed = tone(`${elapsedSeconds}s`, 'dim', presentation.color ? presentation.palette : false);
    let space = Math.max(1, (stream.columns ?? 100) - String(elapsedSeconds).length - 7);
    let visible = '';
    for (const character of message) {
      if ((space -= terminalCharacterWidth(character)) < 0) break;
      visible += character;
    }
    stream.write(`\r\u001b[2K${marker} ${visible} · ${elapsed}`);
    frame += 1;
  }

  function start(nextMessage: string): void {
    if (!enabled || timer) return;
    startedAt = now();
    message = safeProgressMessage(nextMessage);
    render();
    timer = setInterval(render, 250);
    timer.unref?.();
  }

  function update(nextMessage: string): void {
    if (!enabled) return;
    message = safeProgressMessage(nextMessage);
    render();
  }

  function stop(): void {
    if (!enabled || !stream) return;
    if (timer) clearInterval(timer);
    timer = null;
    stream.write('\r\u001b[2K');
  }

  return Object.freeze({ enabled, start, update, stop });
}

export {
  createTerminalProgress,
  safeProgressMessage,
};
export type { ProgressOptions, TerminalProgress };
