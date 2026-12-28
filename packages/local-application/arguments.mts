import { parseArgs } from 'node:util';
import { LOCAL_WORKSPACE_MAX_DIRECTORY_CHARACTERS, localApplicationPortProblem } from '../contracts/local-application.mts';

export function parseLocalApplicationArguments(args: readonly string[]) {
  if (args.length > 12 || args.some(value => value.length > LOCAL_WORKSPACE_MAX_DIRECTORY_CHARACTERS || /[\u0000-\u001f\u007f]/u.test(value))) throw new TypeError('Local application arguments exceed their bounds.');
  if (!args.length || args.length === 1 && ['--help', '-h'].includes(args[0]!)) return { operation: 'help' as const };
  if (args.length === 1 && args[0] === '--version') return { operation: 'version' as const };
  let parsed;
  try {
    parsed = parseArgs({ args: [...args], strict: true, allowPositionals: false, tokens: true, options: {
      workspace: { type: 'string' }, port: { type: 'string' }, init: { type: 'boolean' }, offline: { type: 'boolean' },
      'check-workspace': { type: 'boolean' }, 'check-contents': { type: 'boolean' },
    } });
  } catch {
    // Native argument diagnostics can include the selected directory.
    throw new TypeError('Invalid local application arguments. Use --help for supported options.');
  }
  const names = parsed.tokens.filter(token => token.kind === 'option').map(token => token.name);
  if (new Set(names).size !== names.length) throw new TypeError('Specify each local application option once.');
  const workspace = parsed.values.workspace;
  if (!workspace?.trim()) throw new TypeError('Choose --workspace <directory> explicitly. Add --init only to create a new workspace.');
  const contents = parsed.values['check-contents'] === true;
  if (contents || parsed.values['check-workspace']) {
    if (contents && parsed.values['check-workspace'] || parsed.values.init || parsed.values.offline || parsed.values.port !== undefined) {
      throw new TypeError('Use --check-workspace or --check-contents only with --workspace. Neither creates nor starts a workspace.');
    }
    return { operation: 'check' as const, workspace, contents };
  }
  const rawPort = parsed.values.port ?? '0';
  const port = /^(?:0|[1-9][0-9]{0,4})$/u.test(rawPort) ? Number(rawPort) : Number.NaN;
  const problem = localApplicationPortProblem(port);
  if (problem) throw new TypeError(problem);
  return { operation: 'start' as const, workspace, port, create: parsed.values.init ?? false, offline: parsed.values.offline ?? false };
}
