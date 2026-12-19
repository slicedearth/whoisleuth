import type { ChildProcess } from 'node:child_process';

// On Windows child.kill terminates the process without running the handlers.
// Deliver the event to the real CLI through its test-only IPC channel instead.
// The separate console tests cover a real terminal interrupt.
export const interruptPreload = process.platform === 'win32'
  ? ['--import', 'data:text/javascript,' + encodeURIComponent(`
    process.once('message', signal => {
      if (signal === 'SIGINT' || signal === 'SIGTERM') process.emit(signal);
    });
  `)]
  : [];

export function interruptCli(child: ChildProcess, signal: 'SIGINT' | 'SIGTERM') {
  if (process.platform === 'win32') child.send(signal);
  else child.kill(signal);
}
