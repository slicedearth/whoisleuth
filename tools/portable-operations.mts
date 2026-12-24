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
  PortableOperationRecoveryRequired,
} from '../lib/server/portable-operation-state.mts';

const USAGE = `Portable operations (operator only)
Set ${PORTABLE_OPERATION_DIRECTORY_ENV} to an existing private directory.
  init
  monitor --approve-network
  sources --approve-network
  source-status <source> [--explain]
  source-staged <source>
  source-control <source> <selected-json-file>
  source-candidate <source> <selected-json-file>
Jobs run once. Starting the web server does not schedule these jobs.
`;
class PortableOperationUsageError extends TypeError {}

const SQLITE_BUSY = 5, SQLITE_LOCKED = 6;
type SourceId = (typeof HOSTED_SOURCE_IDS)[number];
type ExplainedEdition = Awaited<ReturnType<typeof explainEdition>>;

/** Classifies a failed strictly read-only snapshot without relaying its message, path or SQLite detail. */
function snapshotFailure(error: unknown): 'busy' | 'recovery_required' | 'unavailable' {
  if (error instanceof PortableOperationRecoveryRequired) return 'recovery_required';
  const code = (error as { code?: unknown; errcode?: unknown } | null);
  return code?.code === 'ERR_SQLITE_ERROR' && (code.errcode === SQLITE_BUSY || code.errcode === SQLITE_LOCKED) ? 'busy' : 'unavailable';
}

/** Dates that the source's own admission validates as present and not in the future. */
function validatedDates(admitted: Awaited<ReturnType<typeof admitRetainedSourceData>>): Record<string, string> {
  if (admitted.source === 'sslbl') return { generatedAt: admitted.data.generatedAt };
  if (admitted.source === 'kev') return { releasedAt: admitted.data.releasedAt };
  return {};
}

async function explainEdition(file: ReturnType<typeof parseEditionState>['current'], source: SourceId, now: Date) {
  if (!file) return { state: 'missing' } as const;
  try {
    const admitted = await admitRetainedSourceData(file, source, now);
    return { state: 'verified', digest: file.digest, reviewWindow: admitted.current ? 'current' : 'outside', validatedDates: validatedDates(admitted) } as const;
  } catch { return { state: 'unverified' } as const; }
}

/**
 * Compares a stored reviewed instruction with the validated active edition
 * only. It does not say whether a refresh will run, is running or has run.
 */
function instructionAlignment(start: string | null, target: string | null, active: ExplainedEdition) {
  if (active.state !== 'verified' && active.state !== 'missing') {
    return { alignment: 'not_assessed', note: 'The active edition is not verified, so it is not compared with this instruction.' } as const;
  }
  const digest = active.state === 'verified' ? active.digest : null;
  const subject = digest === null ? 'No active edition is stored, which matches' : 'The verified active edition matches';
  if (digest === target) return { alignment: 'matches_target', note: `${subject} its target.` } as const;
  if (digest === start) return { alignment: 'matches_start', note: `${subject} its starting point, not its target.` } as const;
  return { alignment: 'matches_neither', note: `The ${digest === null ? 'absence of an active edition' : 'verified active edition'} matches neither its starting point nor its target.` } as const;
}

function explainControl(value: string | null, source: SourceId, active: ExplainedEdition) {
  if (source === 'sslbl') return { state: 'retired', effect: 'Historical only. Stored controls and editions are no longer used by refresh or Lookup.' } as const;
  if (value === null) return { state: 'not_configured', effect: 'No control is stored. Refresh treats this source as disabled.' } as const;
  let control: ReturnType<typeof parseEditionControl>;
  try { control = parseEditionControl(value, source); } catch { return { state: 'unreadable', effect: 'The stored control cannot be read. Refresh cannot use it.' } as const; }
  if (control.action === 'hold') return { state: 'hold', effect: 'An explicit hold is stored. No reason is recorded.' } as const;
  if (control.action === 'automatic') return { state: 'automatic', effect: 'An automatic control is stored. A refresh job may check the publisher when it is run.' } as const;
  if (control.action === 'stage') return { state: 'stage', effect: 'A staging control is stored. A refresh job may stage a publisher edition for review when it is run.' } as const;
  if (control.action === 'bundled') {
    // The bundled target is the absence of an active retained edition.
    const { alignment, note } = instructionAlignment(control.from, null, active);
    return { state: 'bundled', from: control.from, alignment, effect: `A reviewed instruction to use the bundled data is stored. ${note}` } as const;
  }
  if ('digest' in control) {
    const { alignment, note } = instructionAlignment(control.from, control.digest, active);
    return { state: control.action, from: control.from, digest: control.digest, alignment,
      effect: `A reviewed ${control.action === 'promote' ? 'promotion' : 'rollback'} instruction is stored. ${note}` } as const;
  }
  return { state: 'unreadable', effect: 'The stored control cannot be read. Refresh cannot use it.' } as const;
}

/**
 * A strictly read-only explanation of stored source state. It reads the
 * control, state and attempt slots in one read transaction, never recovers an
 * interrupted write, makes no publisher call and writes nothing.
 */
async function explainSourceStatus(store: ReturnType<typeof createPortableOperationStore>, source: SourceId, now: Date) {
  const limitations = [
    'This describes stored operation state, not the copy a running Lookup process may have cached.',
    'A stored control is an instruction, not a queued job. This does not say whether a refresh job will run, is running or has finished.',
    'The last attempt is a recorded time only; it does not record whether that attempt succeeded.',
  ];
  const keys = [`control/${source}`, `state/${source}`, `attempt/${source}`] as const;
  let slots: Awaited<ReturnType<typeof store.readSnapshotWithoutRecovery>>;
  try { slots = await store.readSnapshotWithoutRecovery(keys); }
  catch (error) { return { version: 1, store: snapshotFailure(error), limitations }; }
  const [control, state, attempt] = keys.map(key => slots.get(key)?.value ?? null);
  let editions: { active: ExplainedEdition; previous: ExplainedEdition };
  try {
    const parsed = parseEditionState(state ?? null);
    editions = { active: await explainEdition(parsed.current, source, now), previous: await explainEdition(parsed.previous, source, now) };
  } catch { editions = { active: { state: 'unverified' }, previous: { state: 'unverified' } }; }
  const attemptTime = attempt === null || attempt === undefined ? null : Date.parse(attempt);
  const lastAttempt = attempt === null || attempt === undefined ? { state: 'none' }
    : attemptTime !== null && Number.isFinite(attemptTime) && new Date(attemptTime).toISOString() === attempt ? { state: 'recorded', recordedAt: attempt }
    : { state: 'unreadable' };
  return { version: 1, store: 'readable', control: explainControl(control ?? null, source, editions.active), ...editions, lastAttempt, limitations };
}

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
    && !(command === 'source-status' && args.length === 3 && filename === '--explain')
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
  if (source === 'sslbl' && command !== 'source-status') {
    throw new PortableOperationUsageError('SSLBL is historical only. Use source-status to inspect the retained edition.');
  }
  const store = createPortableOperationStore(directory, 'sources');
  if (command === 'source-status' && filename === '--explain') {
    return format({ source, explanation: await explainSourceStatus(store, source, new Date(now())) });
  }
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
