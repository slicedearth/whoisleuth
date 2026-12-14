#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { access, chmod, lstat, mkdtemp, open, opendir, readFile, rename, rm, rmdir, stat, unlink } from 'node:fs/promises';
import { homedir, tmpdir, totalmem } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizedMaintainerText as boundedText } from './maintainer-tool-helpers.mts';
import { forceStopOwnedTree, waitForOwnedTreeExit } from './owned-process.mts';

type ProcessResult = Readonly<{
  exitCode: number;
  stdout: string;
  stderr: string;
}>;
type ProcessOptions = Readonly<{
  cwd: string;
  timeoutMs: number;
  maxOutputBytes: number;
}>;
type ProcessRunner = (
  command: string,
  args: readonly string[],
  options: ProcessOptions,
) => Promise<ProcessResult>;
type CodeqlFinding = Readonly<{
  ruleId: string;
  level: 'error' | 'warning' | 'note' | 'none';
  message: string;
  file: string | null;
  line: number | null;
  primaryLocationLineHash: string | null;
  primaryLocationStartColumnFingerprint: string | null;
}>;
type ParsedCodeqlFindings = Readonly<{
  total: number;
  findings: readonly CodeqlFinding[];
  truncated: boolean;
}>;
type KnownCodeqlFinding = Readonly<{
  ruleId: string;
  file: string;
  primaryLocationLineHash: string;
  primaryLocationStartColumnFingerprint: string;
  reason: 'false_positive' | 'used_in_tests' | 'accepted_behavior';
}>;
type CodeqlFindings = Readonly<{
  total: number;
  known: number;
  new: number;
  displayed: readonly CodeqlFinding[];
  staleBaseline: readonly KnownCodeqlFinding[];
  truncated: boolean;
}>;
type LocalCodeqlReport = Readonly<{
  status: 'pass' | 'findings' | 'baseline_drift';
  codeqlVersion: string;
  language: typeof CODEQL_ANALYSES[number]['language'];
  querySuite: typeof CODEQL_ANALYSES[number]['querySuite'];
  findings: CodeqlFindings;
}>;
type LocalCodeqlOptions = Readonly<{
  language?: typeof CODEQL_ANALYSES[number]['language'];
  repositoryRoot?: string;
  codeqlCommand?: string;
  runProcess?: ProcessRunner;
  temporaryRoot?: string;
  makeTemporaryDirectory?: (prefix: string) => Promise<string>;
  removeTemporaryDirectory?: (directory: string) => Promise<void>;
  cleanupStaleTemporaryDirectories?: (temporaryRoot: string) => Promise<number>;
  reservationCleanupCurrentUid?: number | null;
  knownFindings?: readonly KnownCodeqlFinding[];
}>;
type CodeqlTemporaryReservation = Readonly<{
  directory: string;
  dev: string;
  ino: string;
  reservationId: string;
  uid: number;
}>;
type CodeqlMarkerReader = (markerPath: string) => Promise<Buffer>;
type StaleCodeqlCleanupOptions = Readonly<{
  now?: number;
  currentUid?: number | null;
  processState?: (pid: number) => 'active' | 'dead' | 'unknown';
  readMarker?: CodeqlMarkerReader;
}>;

const CODEQL_QUERY_SUITE = 'javascript-code-scanning.qls';
const CODEQL_LANGUAGE = 'javascript-typescript' as const;
export const CODEQL_ANALYSES = Object.freeze([
  Object.freeze({ language: CODEQL_LANGUAGE, querySuite: CODEQL_QUERY_SUITE }),
  Object.freeze({ language: 'actions' as const, querySuite: 'actions-code-scanning.qls' as const }),
]);
// Operational cancellation bound, not a performance target. Complete analysis
// also runs on memory-constrained and emulated developer environments.
const CODEQL_PROCESS_TIMEOUT_MS = 60 * 60 * 1000;
const MAX_CODEQL_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_CODEQL_SARIF_BYTES = 16 * 1024 * 1024;
const MAX_CODEQL_FINDINGS = 1000;
const MAX_DISPLAYED_FINDINGS = 100;
const MAX_FINDING_TEXT_LENGTH = 500;
const MAX_FINDING_PATH_LENGTH = 1000;
const MAX_CODEQL_COMMAND_LENGTH = 4096;
const MIN_CODEQL_RAM_MB = 2048;
const CODEQL_THREADS = 2;
const CODEQL_TEMP_DIRECTORY_PREFIX = 'whoisleuth-codeql-';
const CODEQL_STALE_DIRECTORY_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CODEQL_TEMP_ROOT_ENTRIES = 4096;
const MAX_STALE_CODEQL_DIRECTORY_REMOVALS = 16;
const CODEQL_TEMP_DIRECTORY_NAME_RE = /^whoisleuth-codeql-[A-Za-z0-9]{6}$/u;
const CODEQL_TEMP_MARKER_NAME = '.whoisleuth-reservation.json';
const CODEQL_TEMP_MARKER_SCHEMA = 'whoisleuth.local-codeql-temporary-reservation';
const CODEQL_TEMP_MARKER_VERSION = 1;
const MAX_CODEQL_TEMP_MARKER_BYTES = 512;
const CODEQL_TEMP_RESERVATION_ID_RE = /^[a-f0-9]{32}$/u;
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// These exact SARIF identities correspond to individually reviewed findings. A new
// location, changed fingerprint, duplicate occurrence, or removed result causes
// review instead of suppressing an entire rule or file.
const KNOWN_CODEQL_FINDINGS: readonly KnownCodeqlFinding[] = Object.freeze([
  // These digests exist only for equal-width timing-safe comparison. They are
  // never stored or returned as password verifiers. The independent session
  // secret signs tokens; the password fallback still derives its key with
  // scrypt. Exact-content and bounded multibyte password tests cover this path.
  Object.freeze({ ruleId: 'js/insufficient-password-hash', file: 'lib/auth.mts', primaryLocationLineHash: '8bc8c9a9fd07538e:1', primaryLocationStartColumnFingerprint: '48', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/insufficient-password-hash', file: 'lib/auth.mts', primaryLocationLineHash: 'a059fee767235f7c:1', primaryLocationStartColumnFingerprint: '48', reason: 'false_positive' as const }),
  // Deep Lookup must finish one bounded handshake even when the peer chain is
  // invalid so it can retain the failure as evidence. Node still exposes the
  // CA-path result through TLSSocket.authorized/authorizationError; endpoint
  // identity is evaluated separately with tls.checkServerIdentity.
  Object.freeze({ ruleId: 'js/disabling-certificate-validation', file: 'lib/tls-intelligence.mts', primaryLocationLineHash: '11f7ddb4d3c0cb28:1', primaryLocationStartColumnFingerprint: '0', reason: 'accepted_behavior' as const }),
  // The authorised SMTP probe must finish a handshake even when the peer chain
  // is invalid so it can retain a bounded certificate observation. Node still
  // exposes CA-path failure through TLSSocket.authorized/authorizationError;
  // endpoint identity is compared separately with tls.checkServerIdentity.
  Object.freeze({ ruleId: 'js/disabling-certificate-validation', file: 'lib/smtp-transport-review.mts', primaryLocationLineHash: '5cfcbf6f51b434cf:1', primaryLocationStartColumnFingerprint: '0', reason: 'accepted_behavior' as const }),
  // The route and file are fixed build-time allowlist entries, and the handler
  // now has its own bounded request middleware. CodeQL does not recognize the
  // project-local limiter, so retain only this exact reviewed fingerprint.
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'server.mts', primaryLocationLineHash: 'c95b56b6acb3e65b:1', primaryLocationStartColumnFingerprint: '23', reason: 'false_positive' as const }),
  // Missing-page file responses use that same HTML limiter before the handler.
  // An actual HTTP regression checks admitted 404, saturated 429/Retry-After
  // and the independent session path. The analyser does not model this custom
  // middleware factory. The isolated fixture only tests fixed-file semantics.
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'server.mts', primaryLocationLineHash: '44571d1430ac2cda:1', primaryLocationStartColumnFingerprint: '34', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'test/server-routing.test.mts', primaryLocationLineHash: '36dabe8dfbdc8902:1', primaryLocationStartColumnFingerprint: '34', reason: 'used_in_tests' as const }),
  // Contact-route verification is preceded by its own bounded per-identity
  // limiter. CodeQL models the token verification as authorization but does
  // not follow the project-local Express middleware factory.
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'server.mts', primaryLocationLineHash: 'e98683a11c64bf47:1', primaryLocationStartColumnFingerprint: '26', reason: 'false_positive' as const }),
  // Every authenticated network GET below places apiRateLimit before both
  // authentication and cross-site request admission. CodeQL models the new
  // admission middleware as authorization but does not recognize the earlier
  // project-local limiter. Exact fingerprints plus runtime admission regressions
  // keep this review narrow and make any route edit require re-review.
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: 'f9955890d8802dc7:1', primaryLocationStartColumnFingerprint: '51', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: 'd958752a942a1329:1', primaryLocationStartColumnFingerprint: '69', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: 'bee55061202d551f:1', primaryLocationStartColumnFingerprint: '52', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: '3580829fea761be5:1', primaryLocationStartColumnFingerprint: '59', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: 'b269a7c62be7cb18:1', primaryLocationStartColumnFingerprint: '56', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: 'e8481cbf82455fde:1', primaryLocationStartColumnFingerprint: '61', reason: 'false_positive' as const }),
  // The separate resolver action uses the same first middleware. The shared
  // API HTTP regression also proves saturation returns 429 before collection.
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: 'da29dc07c5796660:1', primaryLocationStartColumnFingerprint: '63', reason: 'false_positive' as const }),
  // Archive history also runs the shared API limiter before authentication
  // and a separate operation budget before collection. The shared API HTTP
  // regression exercises this exact route and checks 429 and Retry-After.
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: 'dcdef644c612b6ae:1', primaryLocationStartColumnFingerprint: '66', reason: 'false_positive' as const }),
  // Both optional-feed routes run apiRateLimit before authentication,
  // request parsing and service admission. The real HTTP regression in
  // domain-feed-api.test.mts verifies POST and method-fallback saturation,
  // Retry-After and zero service calls after the shared client budget is spent.
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: 'd86df17038d5a808:1', primaryLocationStartColumnFingerprint: '59', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/server/standalone-network-routes.mts', primaryLocationLineHash: '98495f541523ba:1', primaryLocationStartColumnFingerprint: '58', reason: 'false_positive' as const }),
  // Launch admission precedes body parsing. Bounded session validation selects
  // separate anonymous/session API buckets; authenticated requests also consume
  // an aggregate bucket before downstream actions. Real HTTP regressions prove
  // anonymous traffic cannot exhaust admitted capacity, rotating sessions cannot
  // bypass the aggregate ceiling, and excess transactions fail before parsing.
  // CodeQL does not model this conditional middleware; pin these three sites.
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/local-application-host.mts', primaryLocationLineHash: '6bb59177a3517719:1', primaryLocationStartColumnFingerprint: '48', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/local-application-host.mts', primaryLocationLineHash: '1381eb73c7c49b4:1', primaryLocationStartColumnFingerprint: '24', reason: 'false_positive' as const }),
  Object.freeze({ ruleId: 'js/missing-rate-limiting', file: 'lib/local-application-host.mts', primaryLocationLineHash: '64fef5da90a48cc3:1', primaryLocationStartColumnFingerprint: '16', reason: 'false_positive' as const }),
  // CT result domains is a string array. Array.prototype.includes performs
  // exact element membership rather than URL substring sanitization.
  Object.freeze({ ruleId: 'js/incomplete-url-substring-sanitization', file: 'test/ct-search.test.mts', primaryLocationLineHash: '396838f0aee3b68c:1', primaryLocationStartColumnFingerprint: '13', reason: 'false_positive' as const }),
]);

function isMissingPathError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}

function currentProcessState(pid: number): 'active' | 'dead' | 'unknown' {
  try {
    process.kill(pid, 0);
    return 'active';
  } catch (error) {
    return error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH'
      ? 'dead'
      : 'unknown';
  }
}

function parseCodeqlReservationMarker(value: Buffer): Readonly<{
  createdAt: number;
  dev: string;
  ino: string;
  pid: number;
  reservationId: string;
  uid: number;
}> | null {
  if (value.byteLength < 2 || value.byteLength > MAX_CODEQL_TEMP_MARKER_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value.toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const marker = parsed as Record<string, unknown>;
  if (marker.schema !== CODEQL_TEMP_MARKER_SCHEMA || marker.version !== CODEQL_TEMP_MARKER_VERSION) return null;
  if (!Number.isSafeInteger(marker.createdAt) || Number(marker.createdAt) < 0) return null;
  if (!Number.isSafeInteger(marker.pid) || Number(marker.pid) < 1) return null;
  if (!Number.isSafeInteger(marker.uid) || Number(marker.uid) < 0) return null;
  if (typeof marker.dev !== 'string' || !/^\d{1,30}$/u.test(marker.dev)) return null;
  if (typeof marker.ino !== 'string' || !/^\d{1,30}$/u.test(marker.ino)) return null;
  if (typeof marker.reservationId !== 'string'
    || !CODEQL_TEMP_RESERVATION_ID_RE.test(marker.reservationId)) return null;
  return Object.freeze({
    createdAt: Number(marker.createdAt),
    dev: marker.dev,
    ino: marker.ino,
    pid: Number(marker.pid),
    reservationId: marker.reservationId,
    uid: Number(marker.uid),
  });
}

async function readCodeqlReservation(
  directory: string,
  currentUid: number,
  readMarker: CodeqlMarkerReader = (markerPath) => readFile(markerPath),
): Promise<(CodeqlTemporaryReservation & Readonly<{ createdAt: number; mtimeMs: number; pid: number; uid: number }>) | null> {
  let metadata;
  try {
    metadata = await lstat(directory);
  } catch (error) {
    if (isMissingPathError(error)) return null;
    throw error;
  }
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || metadata.uid !== currentUid) return null;
  const markerPath = path.join(directory, CODEQL_TEMP_MARKER_NAME);
  let markerMetadata;
  try {
    markerMetadata = await lstat(markerPath);
  } catch (error) {
    if (isMissingPathError(error)) return null;
    throw error;
  }
  if (!markerMetadata.isFile() || markerMetadata.isSymbolicLink() || markerMetadata.uid !== currentUid
    || markerMetadata.size > MAX_CODEQL_TEMP_MARKER_BYTES) return null;
  let markerBytes: Buffer;
  try {
    markerBytes = await readMarker(markerPath);
  } catch (error) {
    if (isMissingPathError(error)) return null;
    throw error;
  }
  const marker = parseCodeqlReservationMarker(markerBytes);
  if (!marker || marker.uid !== currentUid
    || marker.dev !== String(metadata.dev) || marker.ino !== String(metadata.ino)) return null;
  return Object.freeze({
    directory,
    dev: marker.dev,
    ino: marker.ino,
    reservationId: marker.reservationId,
    createdAt: marker.createdAt,
    mtimeMs: metadata.mtimeMs,
    pid: marker.pid,
    uid: marker.uid,
  });
}

async function initializeCodeqlTemporaryReservation(
  directory: string,
  options: Readonly<{ now?: number; pid?: number; reservationId?: string }> = {},
): Promise<CodeqlTemporaryReservation> {
  const createdAt = options.now ?? Date.now();
  const pid = options.pid ?? process.pid;
  const reservationId = options.reservationId ?? randomBytes(16).toString('hex');
  if (!Number.isSafeInteger(createdAt) || createdAt < 0
    || !Number.isSafeInteger(pid) || pid < 1
    || !CODEQL_TEMP_RESERVATION_ID_RE.test(reservationId)) {
    throw new TypeError('CodeQL temporary reservation metadata is invalid.');
  }
  await chmod(directory, 0o700);
  const metadata = await lstat(directory);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new TypeError('CodeQL temporary reservation must be a real directory.');
  }
  const marker = {
    schema: CODEQL_TEMP_MARKER_SCHEMA,
    version: CODEQL_TEMP_MARKER_VERSION,
    createdAt,
    pid,
    uid: metadata.uid,
    dev: String(metadata.dev),
    ino: String(metadata.ino),
    reservationId,
  } as const;
  const markerPath = path.join(directory, CODEQL_TEMP_MARKER_NAME);
  let markerIdentity: Readonly<{ dev: bigint | number; ino: bigint | number }> | null = null;
  let markerHandle = null;
  try {
    markerHandle = await open(markerPath, 'wx', 0o600);
    const markerMetadata = await markerHandle.stat();
    markerIdentity = { dev: markerMetadata.dev, ino: markerMetadata.ino };
    await markerHandle.writeFile(`${JSON.stringify(marker)}\n`, 'utf8');
    await markerHandle.sync();
    await markerHandle.close();
    markerHandle = null;
  } catch (error) {
    try {
      await markerHandle?.close();
    } catch {
      // Cleanup below remains identity-bound and preserves every ambiguity.
    }
    try {
      const currentDirectory = await lstat(directory);
      if (String(currentDirectory.dev) === marker.dev && String(currentDirectory.ino) === marker.ino) {
        if (markerIdentity) {
          const currentMarker = await lstat(markerPath);
          if (currentMarker.isFile() && !currentMarker.isSymbolicLink()
            && currentMarker.dev === markerIdentity.dev && currentMarker.ino === markerIdentity.ino) {
            await unlink(markerPath);
          }
        }
        await rmdir(directory);
      }
    } catch {
      // A changed or non-empty reservation is preserved for manual review.
    }
    throw error;
  }
  return Object.freeze({ directory, dev: marker.dev, ino: marker.ino, reservationId, uid: marker.uid });
}

async function removeOwnedCodeqlTemporaryReservation(
  reservation: CodeqlTemporaryReservation,
  temporaryRoot: string,
  options: Readonly<{ currentUid?: number | null }> = {},
): Promise<boolean> {
  const root = path.resolve(temporaryRoot);
  if (path.dirname(path.resolve(reservation.directory)) !== root) {
    throw new TypeError('CodeQL temporary reservation is outside the configured temporary root.');
  }
  const currentUid = options.currentUid === undefined ? (process.getuid?.() ?? null) : options.currentUid;
  if (currentUid !== null && currentUid !== reservation.uid) return false;
  const current = await readCodeqlReservation(reservation.directory, reservation.uid);
  if (!current || current.dev !== reservation.dev || current.ino !== reservation.ino
    || current.reservationId !== reservation.reservationId) {
    return false;
  }
  const quarantine = path.join(root, `.whoisleuth-codeql-cleanup-${randomUUID()}`);
  try {
    await rename(reservation.directory, quarantine);
  } catch (error) {
    if (isMissingPathError(error)) return false;
    throw error;
  }
  const quarantined = await readCodeqlReservation(quarantine, reservation.uid);
  if (!quarantined || quarantined.dev !== reservation.dev || quarantined.ino !== reservation.ino
    || quarantined.reservationId !== reservation.reservationId) {
    throw new Error('CodeQL temporary reservation changed during cleanup and was preserved for manual review.');
  }
  await rm(quarantine, { recursive: true, force: false });
  return true;
}

async function removeStaleCodeqlTemporaryDirectories(
  temporaryRoot: string,
  options: StaleCodeqlCleanupOptions = {},
): Promise<number> {
  const now = options.now ?? Date.now();
  if (!Number.isFinite(now) || now < 0) throw new TypeError('CodeQL cleanup time must be a finite timestamp.');
  const currentUid = options.currentUid ?? process.getuid?.() ?? null;
  if (currentUid === null) return 0;
  const processState = options.processState ?? currentProcessState;
  const readMarker = options.readMarker ?? ((markerPath: string) => readFile(markerPath));
  const root = path.resolve(temporaryRoot);
  const directory = await opendir(root);
  let inspected = 0;
  let removed = 0;
  try {
    while (inspected < MAX_CODEQL_TEMP_ROOT_ENTRIES && removed < MAX_STALE_CODEQL_DIRECTORY_REMOVALS) {
      const entry = await directory.read();
      if (!entry) break;
      inspected += 1;
      if (!CODEQL_TEMP_DIRECTORY_NAME_RE.test(entry.name)) continue;
      const candidate = path.join(root, entry.name);
      const reservation = await readCodeqlReservation(candidate, currentUid, readMarker);
      if (!reservation || now - reservation.createdAt < CODEQL_STALE_DIRECTORY_AGE_MS) continue;
      if (now - reservation.mtimeMs < CODEQL_STALE_DIRECTORY_AGE_MS) continue;
      if (processState(reservation.pid) !== 'dead') continue;
      if (await removeOwnedCodeqlTemporaryReservation(reservation, root)) removed += 1;
    }
  } finally {
    try {
      await directory.close();
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ERR_DIR_CLOSED') throw error;
    }
  }
  return removed;
}

function resolveCodeqlCommand(value: unknown = process.env.CODEQL_PATH): string {
  if (value === undefined || value === null || value === '') return 'codeql';
  if (
    typeof value !== 'string'
    || value.length > MAX_CODEQL_COMMAND_LENGTH
    || /[\u0000-\u001f\u007f]/u.test(value)
    || !path.isAbsolute(value)
  ) {
    throw new TypeError('CODEQL_PATH must be a bounded absolute path to the CodeQL executable.');
  }
  return path.normalize(value);
}

async function findCodeqlCommand(value: unknown = process.env.CODEQL_PATH): Promise<string> {
  const command = resolveCodeqlCommand(value);
  if (command !== 'codeql') return command;
  const userLocalCommand = path.join(homedir(), '.local', 'bin', 'codeql');
  try {
    await access(userLocalCommand, fsConstants.X_OK);
    return userLocalCommand;
  } catch {
    return command;
  }
}

function appendBounded(chunks: Buffer[], chunk: Buffer, state: { bytes: number }, maximum: number): boolean {
  if (state.bytes >= maximum) return false;
  const remaining = maximum - state.bytes;
  const kept = chunk.subarray(0, remaining);
  chunks.push(kept);
  state.bytes += kept.byteLength;
  return chunk.byteLength <= remaining;
}

async function runProcessBounded(
  command: string,
  args: readonly string[],
  options: ProcessOptions,
  spawnProcess: typeof spawn = spawn,
  stopProcessTree = forceStopOwnedTree,
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(command, [...args], {
      cwd: options.cwd,
      env: process.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const stdoutState = { bytes: 0 };
    const stderrState = { bytes: 0 };
    let settled = false;
    let exceededOutput = false;
    let terminationReason: 'deadline' | 'output' | null = null;
    let processError: Error | null = null;
    let stoppedProcesses: readonly number[] = [];
    let terminationRequested = false;

    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      callback();
    };
    const terminate = (): void => {
      if (terminationRequested) return;
      terminationRequested = true;
      try {
        stoppedProcesses = stopProcessTree(child);
      } catch (error) {
        processError = error instanceof Error ? error : new Error('Could not terminate the owned analyser process tree.');
        child.kill('SIGKILL');
      }
    };
    const timeout = setTimeout(() => {
      if (terminationReason === null) terminationReason = 'deadline';
      terminate();
    }, options.timeoutMs);

    child.stdout.on('data', (value: Buffer | string) => {
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
      if (!appendBounded(stdout, chunk, stdoutState, options.maxOutputBytes) && !exceededOutput) {
        exceededOutput = true;
        terminationReason = 'output';
        terminate();
      }
    });
    child.stderr.on('data', (value: Buffer | string) => {
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
      if (!appendBounded(stderr, chunk, stderrState, options.maxOutputBytes) && !exceededOutput) {
        exceededOutput = true;
        terminationReason = 'output';
        terminate();
      }
    });
    child.once('error', (error) => {
      processError = error;
    });
    child.once('close', async (code) => {
      try { await waitForOwnedTreeExit(stoppedProcesses); }
      catch (error) { processError ??= error instanceof Error ? error : new Error('Could not observe analyser termination.'); }
      finish(() => {
        if (processError) {
          reject(processError);
          return;
        }
        if (exceededOutput) {
          reject(new Error(`CodeQL process output exceeded ${options.maxOutputBytes} bytes.`));
          return;
        }
        if (terminationReason === 'deadline') {
          reject(new Error(`CodeQL exceeded its ${options.timeoutMs} ms process deadline.`));
          return;
        }
        resolve({
          exitCode: Number.isInteger(code) ? Number(code) : 2,
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
        });
      });
    });
  });
}

function parseCodeqlVersion(stdout: string): string {
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const value = (parsed as Record<string, unknown>).version;
      if (typeof value === 'string') return boundedText(value, 'unknown', 100);
    }
  } catch {
    // Older bundles may not produce JSON for this command; keep the fallback bounded.
  }
  return boundedText(stdout.split(/\r?\n/u)[0], 'unknown', 100);
}

function codeqlRamMegabytes(
  systemMemoryBytes = totalmem(),
  constrainedMemoryBytes = process.constrainedMemory(),
  platform: NodeJS.Platform = process.platform,
): number {
  if (!Number.isSafeInteger(systemMemoryBytes) || systemMemoryBytes <= 0
    || !Number.isInteger(constrainedMemoryBytes) || constrainedMemoryBytes < 0) {
    throw new TypeError('CodeQL requires a valid environment memory limit.');
  }
  // Some runtimes report the cgroup's unsigned "unlimited" sentinel rather
  // than zero. It may exceed safe integer precision, but physical RAM still
  // bounds the calculation before any memory arithmetic is performed.
  const memoryBytes = constrainedMemoryBytes > 0
    ? Math.min(systemMemoryBytes, constrainedMemoryBytes)
    : systemMemoryBytes;
  const memoryMiB = Math.floor(memoryBytes / (1024 * 1024));
  // Match the hosted analyser's OS reserve: 1 GiB (1.5 on Windows), plus
  // 5% above 8 GiB for page tables. Do not halve RAM or cap larger runners.
  // https://github.com/github/codeql-action/blob/main/src/util.ts
  const reserveMiB = (platform === 'win32' ? 1536 : 1024)
    + Math.max(0, memoryMiB - 8192) * 0.05;
  const ramMiB = Math.floor(memoryMiB - reserveMiB);
  if (ramMiB < MIN_CODEQL_RAM_MB) {
    throw new RangeError(`CodeQL needs at least ${MIN_CODEQL_RAM_MB} MiB after the operating-system reserve; this environment permits ${Math.max(0, ramMiB)} MiB. Increase the environment memory allocation before running analysis.`);
  }
  return ramMiB;
}

function boundedDiagnostic(value: unknown, maximum = 1000): string {
  const text = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim()
    : '';
  if (!text) return 'No diagnostic output was returned.';
  if (text.length <= maximum) return text;
  const separator = ' ... ';
  const headLength = Math.floor((maximum - separator.length) * 0.35);
  const tailLength = maximum - separator.length - headLength;
  return `${text.slice(0, headLength)}${separator}${text.slice(-tailLength)}`;
}

function findingLocation(result: Record<string, unknown>): { file: string | null; line: number | null } {
  const locations = Array.isArray(result.locations) ? result.locations : [];
  const location = locations[0];
  if (!location || typeof location !== 'object' || Array.isArray(location)) return { file: null, line: null };
  const physical = (location as Record<string, unknown>).physicalLocation;
  if (!physical || typeof physical !== 'object' || Array.isArray(physical)) return { file: null, line: null };
  const physicalRecord = physical as Record<string, unknown>;
  const artifact = physicalRecord.artifactLocation;
  const region = physicalRecord.region;
  const uri = artifact && typeof artifact === 'object' && !Array.isArray(artifact)
    ? (artifact as Record<string, unknown>).uri
    : null;
  const startLine = region && typeof region === 'object' && !Array.isArray(region)
    ? (region as Record<string, unknown>).startLine
    : null;
  return {
    file: typeof uri === 'string' ? boundedText(uri.split(/[?#]/u)[0], 'unknown', MAX_FINDING_PATH_LENGTH) : null,
    line: Number.isSafeInteger(startLine) && Number(startLine) > 0 ? Number(startLine) : null,
  };
}

function normalizeFinding(value: unknown): CodeqlFinding {
  const result = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const message = result.message && typeof result.message === 'object' && !Array.isArray(result.message)
    ? (result.message as Record<string, unknown>).text
    : null;
  const allowedLevels = new Set(['error', 'warning', 'note', 'none']);
  const level = typeof result.level === 'string' && allowedLevels.has(result.level)
    ? result.level as CodeqlFinding['level']
    : 'warning';
  const partialFingerprints = result.partialFingerprints
    && typeof result.partialFingerprints === 'object'
    && !Array.isArray(result.partialFingerprints)
    ? result.partialFingerprints as Record<string, unknown>
    : {};
  return Object.freeze({
    ruleId: boundedText(result.ruleId, 'unknown-rule', 200),
    level,
    message: boundedText(message, 'CodeQL reported a finding.', MAX_FINDING_TEXT_LENGTH),
    ...findingLocation(result),
    primaryLocationLineHash: typeof partialFingerprints.primaryLocationLineHash === 'string'
      ? boundedText(partialFingerprints.primaryLocationLineHash, 'unknown', 200)
      : null,
    primaryLocationStartColumnFingerprint: typeof partialFingerprints.primaryLocationStartColumnFingerprint === 'string'
      ? boundedText(partialFingerprints.primaryLocationStartColumnFingerprint, 'unknown', 200)
      : null,
  });
}

function parseCodeqlSarif(value: string | Buffer): ParsedCodeqlFindings {
  const bytes = Buffer.isBuffer(value) ? value.byteLength : Buffer.byteLength(value, 'utf8');
  if (bytes > MAX_CODEQL_SARIF_BYTES) {
    throw new RangeError(`CodeQL SARIF output exceeded ${MAX_CODEQL_SARIF_BYTES} bytes.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.isBuffer(value) ? value.toString('utf8') : value);
  } catch {
    throw new TypeError('CodeQL produced malformed SARIF JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('CodeQL produced an unexpected SARIF document.');
  }
  const runs = (parsed as Record<string, unknown>).runs;
  if (!Array.isArray(runs)) throw new TypeError('CodeQL SARIF output is missing its runs array.');

  const findings: CodeqlFinding[] = [];
  let total = 0;
  let truncated = false;
  for (const run of runs) {
    if (!run || typeof run !== 'object' || Array.isArray(run)) continue;
    const results = (run as Record<string, unknown>).results;
    if (!Array.isArray(results)) continue;
    total += results.length;
    if (total > MAX_CODEQL_FINDINGS) truncated = true;
    for (const result of results) {
      if (findings.length >= MAX_CODEQL_FINDINGS) {
        truncated = true;
        break;
      }
      findings.push(normalizeFinding(result));
    }
  }
  return Object.freeze({ total, findings: Object.freeze(findings), truncated });
}

function findingIdentity(finding: Pick<CodeqlFinding, 'ruleId' | 'file' | 'primaryLocationLineHash' | 'primaryLocationStartColumnFingerprint'>): string | null {
  if (!finding.file || !finding.primaryLocationLineHash || !finding.primaryLocationStartColumnFingerprint) return null;
  return JSON.stringify([
    finding.ruleId,
    finding.file,
    finding.primaryLocationLineHash,
    finding.primaryLocationStartColumnFingerprint,
  ]);
}

function classifyCodeqlFindings(
  parsed: ParsedCodeqlFindings,
  baseline: readonly KnownCodeqlFinding[] = KNOWN_CODEQL_FINDINGS,
): CodeqlFindings {
  const availableBaseline = new Map<string, KnownCodeqlFinding[]>();
  for (const entry of baseline) {
    const identity = findingIdentity(entry);
    if (!identity) throw new TypeError('The local CodeQL baseline contains an incomplete identity.');
    const entries = availableBaseline.get(identity) ?? [];
    entries.push(entry);
    availableBaseline.set(identity, entries);
  }

  const newFindings: CodeqlFinding[] = [];
  let known = 0;
  for (const finding of parsed.findings) {
    const identity = findingIdentity(finding);
    const matches = identity ? availableBaseline.get(identity) : null;
    if (matches?.length) {
      matches.pop();
      known += 1;
    } else {
      newFindings.push(finding);
    }
  }
  const staleBaseline = [...availableBaseline.values()].flat();
  return Object.freeze({
    total: parsed.total,
    known,
    new: Math.max(parsed.total - known, newFindings.length),
    displayed: Object.freeze(newFindings.slice(0, MAX_DISPLAYED_FINDINGS)),
    staleBaseline: Object.freeze(staleBaseline),
    truncated: parsed.truncated || newFindings.length > MAX_DISPLAYED_FINDINGS,
  });
}

function processFailure(command: string, result: ProcessResult): Error {
  const detail = boundedDiagnostic(result.stderr || result.stdout);
  return new Error(`${command} failed with exit status ${result.exitCode}: ${detail}`);
}

async function runLocalCodeql(options: LocalCodeqlOptions = {}): Promise<LocalCodeqlReport> {
  const analysis = CODEQL_ANALYSES.find(item => item.language === (options.language ?? CODEQL_LANGUAGE));
  if (!analysis) throw new TypeError('Unsupported local CodeQL language.');
  const ramMiB = codeqlRamMegabytes();
  const repositoryRoot = path.resolve(options.repositoryRoot ?? PROJECT_ROOT);
  const codeqlCommand = await findCodeqlCommand(options.codeqlCommand);
  const runProcess = options.runProcess ?? runProcessBounded;
  const temporaryRoot = path.resolve(options.temporaryRoot ?? tmpdir());
  const makeTemporaryDirectory = options.makeTemporaryDirectory ?? mkdtemp;
  const removeTemporaryDirectory = options.removeTemporaryDirectory
    ?? null;
  const cleanupStaleTemporaryDirectories = options.cleanupStaleTemporaryDirectories
    ?? removeStaleCodeqlTemporaryDirectories;
  await access(repositoryRoot);
  await cleanupStaleTemporaryDirectories(temporaryRoot);

  const temporaryDirectory = await makeTemporaryDirectory(path.join(temporaryRoot, CODEQL_TEMP_DIRECTORY_PREFIX));
  const temporaryReservation = await initializeCodeqlTemporaryReservation(temporaryDirectory);
  const databasePath = path.join(temporaryDirectory, 'database');
  const sarifPath = path.join(temporaryDirectory, 'results.sarif');
  const processOptions = {
    cwd: repositoryRoot,
    timeoutMs: CODEQL_PROCESS_TIMEOUT_MS,
    maxOutputBytes: MAX_CODEQL_OUTPUT_BYTES,
  } as const;

  try {
    const versionResult = await runProcess(codeqlCommand, ['version', '--format=json'], processOptions);
    if (versionResult.exitCode !== 0) throw processFailure('CodeQL version check', versionResult);

    const createResult = await runProcess(codeqlCommand, [
      'database', 'create', databasePath,
      `--language=${analysis.language}`,
      `--source-root=${repositoryRoot}`,
      `--threads=${CODEQL_THREADS}`,
      `--ram=${ramMiB}`,
    ], processOptions);
    if (createResult.exitCode !== 0) throw processFailure('CodeQL database creation', createResult);

    const analyzeResult = await runProcess(codeqlCommand, [
      'database', 'analyze', databasePath,
      analysis.querySuite,
      '--format=sarif-latest',
      `--sarif-category=${analysis.language}`,
      `--output=${sarifPath}`,
      `--threads=${CODEQL_THREADS}`,
      `--ram=${ramMiB}`,
    ], processOptions);
    if (analyzeResult.exitCode !== 0) throw processFailure('CodeQL analysis', analyzeResult);

    const metadata = await stat(sarifPath);
    if (!metadata.isFile()) throw new TypeError('CodeQL did not create a SARIF result file.');
    if (metadata.size > MAX_CODEQL_SARIF_BYTES) {
      throw new RangeError(`CodeQL SARIF output exceeded ${MAX_CODEQL_SARIF_BYTES} bytes.`);
    }
    const findings = classifyCodeqlFindings(
      parseCodeqlSarif(await readFile(sarifPath)),
      options.knownFindings ?? (analysis.language === CODEQL_LANGUAGE ? KNOWN_CODEQL_FINDINGS : []),
    );
    const status = findings.new > 0
      ? 'findings'
      : findings.staleBaseline.length > 0
        ? 'baseline_drift'
        : 'pass';
    return Object.freeze({
      status,
      codeqlVersion: parseCodeqlVersion(versionResult.stdout),
      language: analysis.language,
      querySuite: analysis.querySuite,
      findings,
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new Error('CodeQL CLI was not found. Install the official CodeQL bundle and add its codeql directory to PATH, or set CODEQL_PATH to its absolute executable path.');
    }
    throw error;
  } finally {
    if (removeTemporaryDirectory) await removeTemporaryDirectory(temporaryDirectory);
    else if (!await removeOwnedCodeqlTemporaryReservation(temporaryReservation, temporaryRoot, {
      ...(options.reservationCleanupCurrentUid !== undefined
        ? { currentUid: options.reservationCleanupCurrentUid }
        : {}),
    })) {
      throw new Error('CodeQL temporary reservation changed during the run and was preserved for manual review.');
    }
  }
}

function formatLocalCodeqlReport(report: LocalCodeqlReport): string {
  const lines = [
    'WHOISleuth local CodeQL check',
    `CodeQL: ${report.codeqlVersion}`,
    `Language: ${report.language}`,
    `Suite: ${report.querySuite}`,
    `Result: ${report.status === 'pass' ? 'PASS' : report.status === 'findings' ? 'NEW FINDINGS' : 'BASELINE DRIFT'}`,
    `Findings: ${report.findings.total} total, ${report.findings.known} reviewed, ${report.findings.new} new`,
  ];
  for (const finding of report.findings.displayed) {
    const location = finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ''}` : 'unknown location';
    lines.push('', `${finding.level.toUpperCase()} ${finding.ruleId} at ${location}`, `  ${finding.message}`);
    if (finding.primaryLocationLineHash && finding.primaryLocationStartColumnFingerprint) {
      lines.push(`  Fingerprint: ${finding.primaryLocationLineHash} / ${finding.primaryLocationStartColumnFingerprint}`);
    }
  }
  if (report.findings.truncated) {
    lines.push('', `Output was truncated after ${report.findings.displayed.length} displayed findings.`);
  }
  for (const finding of report.findings.staleBaseline) {
    lines.push('', `STALE BASELINE ${finding.ruleId} at ${finding.file}`, `  Review or remove this ${finding.reason.replaceAll('_', ' ')} entry.`);
  }
  return `${lines.join('\n')}\n`;
}

function parseArguments(args: readonly string[]): void {
  if (args.length > 0) throw new TypeError('Usage: npm run security:codeql');
}

async function main(args = process.argv.slice(2)): Promise<number> {
  try {
    parseArguments(args);
    let status = 0;
    for (const analysis of CODEQL_ANALYSES) {
      const report = await runLocalCodeql({ language: analysis.language });
      process.stdout.write(formatLocalCodeqlReport(report));
      if (report.status !== 'pass') status = 1;
    }
    return status;
  } catch (error) {
    process.stderr.write(`${boundedText(error instanceof Error ? error.message : error, 'Local CodeQL check failed.', 1200)}\n`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}

export {
  CODEQL_LANGUAGE,
  CODEQL_PROCESS_TIMEOUT_MS,
  CODEQL_QUERY_SUITE,
  CODEQL_STALE_DIRECTORY_AGE_MS,
  CODEQL_TEMP_DIRECTORY_PREFIX,
  CODEQL_TEMP_MARKER_SCHEMA,
  CODEQL_TEMP_MARKER_VERSION,
  CODEQL_THREADS,
  MAX_CODEQL_TEMP_ROOT_ENTRIES,
  MAX_CODEQL_TEMP_MARKER_BYTES,
  MAX_STALE_CODEQL_DIRECTORY_REMOVALS,
  MAX_CODEQL_FINDINGS,
  MAX_CODEQL_OUTPUT_BYTES,
  MAX_CODEQL_SARIF_BYTES,
  MAX_DISPLAYED_FINDINGS,
  MIN_CODEQL_RAM_MB,
  KNOWN_CODEQL_FINDINGS,
  boundedDiagnostic,
  classifyCodeqlFindings,
  codeqlRamMegabytes,
  findCodeqlCommand,
  formatLocalCodeqlReport,
  main,
  parseArguments,
  parseCodeqlSarif,
  parseCodeqlVersion,
  initializeCodeqlTemporaryReservation,
  removeOwnedCodeqlTemporaryReservation,
  removeStaleCodeqlTemporaryDirectories,
  resolveCodeqlCommand,
  runLocalCodeql,
  runProcessBounded,
};
export type { CodeqlFinding, CodeqlFindings, CodeqlTemporaryReservation, KnownCodeqlFinding, LocalCodeqlOptions, LocalCodeqlReport, ParsedCodeqlFindings, ProcessResult, StaleCodeqlCleanupOptions };
