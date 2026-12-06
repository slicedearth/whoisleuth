import { pathToFileURL } from 'node:url';
import { HOSTED_SOURCE_IDS, MAX_RETAINED_SOURCE_EDITION_BYTES, REVIEW_SOURCE_IDS } from '../packages/contracts/retained-source-edition.mts';
import { digestSourceEdition } from '../packages/evidence/retained-source-edition.mts';
import { readBoundedRegularTextFile } from '../lib/bounded-file.mts';
import { parseEditionControl, parseEditionState, SOURCE_CONTROL_BYTES } from '../lib/retained-source-channel.mts';
import { admitRetainedSourceData } from '../lib/retained-source-data.mts';
import type { runRetainedSourceRefreshCycle } from '../lib/retained-source-refresh-runtime.mts';
import type { createScheduledMonitorRuntime } from '../lib/scheduled-monitor-runtime.mts';
import {
  createPortableOperationStore, initialisePortableOperationState, portableOperationDirectory, PORTABLE_OPERATION_DIRECTORY_ENV,
} from '../lib/server/portable-operation-state.mts';

const USAGE = `Portable operations (operator only)
Set ${PORTABLE_OPERATION_DIRECTORY_ENV} to an existing private directory.
  init
  monitor --approve-network
  sources --approve-network
  source-status <source>
  source-staged <source>
  source-control <source> <selected-json-file>
  source-candidate <source> <selected-json-file>
Jobs run once. Starting the web server does not schedule these jobs.
`;
class PortableOperationUsageError extends TypeError {}

export async function runPortableOperations(args: readonly string[], options: Readonly<{
  env?: Record<string, unknown>;
  now?: () => number;
  runMonitor?: typeof createScheduledMonitorRuntime;
  runSourceRefresh?: typeof runRetainedSourceRefreshCycle;
}> = {}): Promise<string> {
  const [command, selection, filename] = args;
  if (args.length === 1 && command === '--help') return USAGE;
  if (command === 'monitor' || command === 'sources') {
    if (args.length !== 2 || selection !== '--approve-network') throw new PortableOperationUsageError('Jobs require explicit --approve-network.');
  } else if (!(command === 'init' && args.length === 1)
    && !((command === 'source-status' || command === 'source-staged') && args.length === 2)
    && !((command === 'source-control' || command === 'source-candidate') && args.length === 3 && filename)) {
    throw new PortableOperationUsageError('Unknown operation or invalid arguments. Use --help.');
  }

  const env = options.env ?? process.env;
  const directory = portableOperationDirectory(env);
  if (!directory) throw new PortableOperationUsageError(`Set ${PORTABLE_OPERATION_DIRECTORY_ENV} to an absolute private state directory.`);
  const now = options.now ?? Date.now;
  const format = (result: unknown) => `${JSON.stringify(result)}\n`;
  if (command === 'init') {
    await initialisePortableOperationState(directory);
    return format({ status: 'initialised' });
  }
  if (command === 'monitor') {
    const createRuntime = options.runMonitor ?? (await import('../lib/scheduled-monitor-runtime.mts')).createScheduledMonitorRuntime;
    const runtime = createRuntime({ env, now,
      openStore: () => createPortableOperationStore(directory, 'monitor'),
    });
    return format(await runtime.run());
  }
  if (command === 'sources') {
    if (env.RETAINED_SOURCE_EDITIONS !== '1') return format({ status: 'disabled' });
    const refresh = options.runSourceRefresh ?? (await import('../lib/retained-source-refresh-runtime.mts')).runRetainedSourceRefreshCycle;
    const cycles = await refresh({ now: new Date(now()),
      openStore: () => createPortableOperationStore(directory, 'sources'),
    });
    return format({ cycles });
  }

  const source = HOSTED_SOURCE_IDS.find(id => id === selection);
  if (!source) throw new PortableOperationUsageError('Select a supported retained source.');
  const store = createPortableOperationStore(directory, 'sources');
  if (command === 'source-status') {
    const state = parseEditionState((await store.read(`state/${source}`)).value);
    const digest = async (file: typeof state.current) => {
      if (!file) return null;
      try { await admitRetainedSourceData(file, source, new Date(now())); return file.digest; }
      catch { return 'unverified'; }
    };
    return format({ source, current: await digest(state.current), previous: await digest(state.previous) });
  }
  if (command === 'source-staged') {
    if (!REVIEW_SOURCE_IDS.some(id => id === source)) throw new PortableOperationUsageError('This source does not use staged publisher reviews.');
    const text = (await store.read(`staged/${source}`)).value;
    if (!text) throw new PortableOperationUsageError('No publisher edition is staged for this source.');
    await admitRetainedSourceData({ text, digest: await digestSourceEdition(text) }, source, new Date(now()));
    return text;
  }

  const control = command === 'source-control';
  const key = `${control ? 'control' : 'candidate'}/${source}`;
  // Observe the version before reading the selected file; a concurrent review
  // or a replacement command is never silently lost during slow admission.
  const { version } = await store.read(key);
  const text = await readBoundedRegularTextFile(filename!, {
    maximumBytes: control ? SOURCE_CONTROL_BYTES : MAX_RETAINED_SOURCE_EDITION_BYTES,
    label: control ? 'Selected source control' : 'Selected source edition',
  });
  let digest: string | undefined;
  if (control) parseEditionControl(text, source);
  else {
    digest = await digestSourceEdition(text);
    await admitRetainedSourceData({ text, digest }, source, new Date(now()));
  }
  if (!await store.compareAndSet(key, version, text)) throw new Error('The selected source slot changed concurrently. Review it before retrying.');
  return format({ source, status: control ? 'control_saved' : 'candidate_saved', ...(digest ? { digest } : {}) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.stdout.write(await runPortableOperations(process.argv.slice(2))); }
  catch (error) {
    // Only intentional admission messages are relayed. Filesystem, storage
    // and transport exceptions can contain private paths or publisher details.
    process.stderr.write(`${error instanceof PortableOperationUsageError ? error.message : 'Portable operation failed. Check state configuration, the selected input and readiness.'}\n`);
    process.exitCode = 1;
  }
}
