import { withTimeout } from '../lib/abort.mts';
import type { TerminalPresentation } from './terminal-presentation.mts';
import { CLI_COMMAND_REGISTRY } from './command-reference.mts';
import { DOCTOR_SCHEMA, DOCTOR_VERSION, DOCTOR_SUMMARY_SCHEMA, DOCTOR_SUMMARY_VERSION } from '../packages/contracts/cli-doctor.mts';

type ResolvePublicAddresses = typeof import('../lib/safe-fetch.mts').resolvePublicAddresses;
type SafeFetch = typeof import('../lib/safe-fetch.mts').safeFetch;
type WhoisQuery = typeof import('../lib/whois-transport.mts').whoisQuery;

export { DOCTOR_SCHEMA, DOCTOR_VERSION, DOCTOR_SUMMARY_SCHEMA, DOCTOR_SUMMARY_VERSION };
const MINIMUM_NODE_MAJOR = 24;
const NETWORK_HOST = 'whois.iana.org';
const NETWORK_QUERY = 'example.com';
const NETWORK_HTTPS_URL = 'https://data.iana.org/rdap/dns.json';
const NETWORK_TIMEOUT_MS = 6_000;
const MAX_DOCTOR_DETAIL_LENGTH = 180;
const DOCTOR_CHECK_IDS = ['runtime', 'platform', 'terminal', 'offline_features', 'network', 'public_dns', 'https_transport', 'whois_transport'] as const;

type DoctorState = 'pass' | 'partial' | 'skipped';
type DoctorCheck = Readonly<{
  id: typeof DOCTOR_CHECK_IDS[number];
  label: string;
  state: DoctorState;
  detail: string;
}>;
type DoctorReport = Readonly<{
  schema: typeof DOCTOR_SCHEMA;
  version: typeof DOCTOR_VERSION;
  generatedAt: string;
  cliVersion: string;
  state: 'pass' | 'partial';
  networkRequested: boolean;
  checks: readonly DoctorCheck[];
}>;
type DoctorOptions = Readonly<{
  version: string;
  generatedAt: string;
  network: boolean;
  presentation: TerminalPresentation;
  browseStatus?: string;
  nodeVersion?: string;
  platform?: string;
  architecture?: string;
  resolveAddresses?: ResolvePublicAddresses;
  fetchHttps?: SafeFetch;
  queryWhois?: WhoisQuery;
  networkTimeoutMs?: number;
}>;

function boundedDetail(value: unknown, fallback: string): string {
  return String(value || fallback)
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_DOCTOR_DETAIL_LENGTH) || fallback;
}

function parseNodeMajor(version: string): number {
  const major = Number(version.split('.')[0]);
  return Number.isSafeInteger(major) && major >= 0 ? major : 0;
}

async function buildDoctorReport(options: DoctorOptions): Promise<DoctorReport> {
  const nodeVersion = boundedDetail(options.nodeVersion || process.versions.node, 'unknown');
  const nodeSupported = parseNodeMajor(nodeVersion) >= MINIMUM_NODE_MAJOR;
  const checks: DoctorCheck[] = [
    Object.freeze({
      id: 'runtime',
      label: 'Node runtime',
      state: nodeSupported ? 'pass' : 'partial',
      detail: nodeSupported
        ? `Node ${nodeVersion} meets the minimum Node ${MINIMUM_NODE_MAJOR} runtime requirement.`
        : `Node ${nodeVersion} is below the minimum Node ${MINIMUM_NODE_MAJOR} runtime requirement.`,
    }),
    Object.freeze({
      id: 'platform',
      label: 'Platform',
      state: 'pass',
      detail: `${boundedDetail(options.platform || process.platform, 'unknown')} · ${boundedDetail(options.architecture || process.arch, 'unknown')}`,
    }),
    Object.freeze({
      id: 'terminal',
      label: 'Terminal presentation',
      state: 'pass',
      detail: [
        options.presentation.interactive
          ? `Interactive output; semantic colour ${options.presentation.color ? 'enabled' : 'disabled'}.`
          : 'Non-interactive output; colour, wrapping and transient progress disabled.',
        options.browseStatus,
      ].filter(Boolean).join(' '),
    }),
    Object.freeze({
      id: 'offline_features',
      label: 'Offline features',
      state: 'pass',
      detail: 'Help, completion, registry coverage, lookalike generation, archive inspection, comparison, export, and signature verification are available without network access.',
    }),
  ];

  if (!options.network) {
    checks.push(Object.freeze({
      id: 'network',
      label: 'Network checks',
      state: 'skipped',
      detail: 'Not requested. Run doctor --network to test bounded public DNS, HTTPS, and WHOIS connectivity.',
    }));
  } else {
    const safeFetchModule = options.resolveAddresses && options.fetchHttps
      ? null
      : await import('../lib/safe-fetch.mts');
    const whoisModule = options.queryWhois
      ? null
      : await import('../lib/whois-transport.mts');
    const resolve = options.resolveAddresses || safeFetchModule?.resolvePublicAddresses;
    const fetchHttps = options.fetchHttps || safeFetchModule?.safeFetch;
    const query = options.queryWhois || whoisModule?.whoisQuery;
    if (!resolve || !fetchHttps || !query) throw new TypeError('Network diagnostic dependencies are unavailable.');
    const networkTimeoutMs = Number.isSafeInteger(options.networkTimeoutMs)
      && Number(options.networkTimeoutMs) >= 1
      && Number(options.networkTimeoutMs) <= NETWORK_TIMEOUT_MS
      ? Number(options.networkTimeoutMs)
      : NETWORK_TIMEOUT_MS;
    const networkChecks = await Promise.all([
      (async (): Promise<DoctorCheck> => {
        try {
          const addresses = await withTimeout(
            () => resolve(NETWORK_HOST),
            networkTimeoutMs,
            `Public DNS check timed out after ${networkTimeoutMs} ms.`,
          );
          return Object.freeze({
            id: 'public_dns',
            label: 'Public DNS',
            state: addresses.length > 0 ? 'pass' : 'partial',
            detail: addresses.length > 0
              ? `${addresses.length} public address${addresses.length === 1 ? '' : 'es'} validated; addresses were not retained.`
              : 'The fixed diagnostic host returned no validated public addresses.',
          });
        } catch (error) {
          return Object.freeze({
            id: 'public_dns',
            label: 'Public DNS',
            state: 'partial',
            detail: boundedDetail(error && typeof error === 'object' && 'message' in error ? error.message : error, 'Public DNS check failed.'),
          });
        }
      })(),
      (async (): Promise<DoctorCheck> => {
        try {
          const response = await withTimeout(
            () => fetchHttps(NETWORK_HTTPS_URL, {
              headers: { accept: 'application/json' },
              signal: AbortSignal.timeout(networkTimeoutMs),
            }),
            networkTimeoutMs,
            `HTTPS check timed out after ${networkTimeoutMs} ms.`,
          );
          const status = response.status;
          await response.body?.cancel().catch(() => {});
          return Object.freeze({
            id: 'https_transport',
            label: 'HTTPS transport',
            state: response.ok ? 'pass' : 'partial',
            detail: response.ok
              ? `The fixed IANA RDAP bootstrap endpoint returned HTTP ${status}; response content was not retained.`
              : `The fixed IANA RDAP bootstrap endpoint returned HTTP ${status}.`,
          });
        } catch (error) {
          return Object.freeze({
            id: 'https_transport',
            label: 'HTTPS transport',
            state: 'partial',
            detail: boundedDetail(error && typeof error === 'object' && 'message' in error ? error.message : error, 'HTTPS transport check failed.'),
          });
        }
      })(),
      (async (): Promise<DoctorCheck> => {
        try {
          const response = await withTimeout(
            () => query(NETWORK_HOST, NETWORK_QUERY, {
              timeoutMs: Math.max(1, networkTimeoutMs - 1_000),
              totalDeadlineMs: networkTimeoutMs,
            }),
            networkTimeoutMs,
            `WHOIS check timed out after ${networkTimeoutMs} ms.`,
          );
          return Object.freeze({
            id: 'whois_transport',
            label: 'WHOIS transport',
            state: response.trim() ? 'pass' : 'partial',
            detail: response.trim()
              ? 'A bounded port 43 response was received; response content was not retained.'
              : 'The fixed diagnostic query returned an empty response.',
          });
        } catch (error) {
          return Object.freeze({
            id: 'whois_transport',
            label: 'WHOIS transport',
            state: 'partial',
            detail: boundedDetail(error && typeof error === 'object' && 'message' in error ? error.message : error, 'WHOIS transport check failed.'),
          });
        }
      })(),
    ]);
    checks.push(...networkChecks);
  }

  const state = checks.some((check) => check.state === 'partial') ? 'partial' : 'pass';
  return Object.freeze({
    schema: DOCTOR_SCHEMA,
    version: DOCTOR_VERSION,
    generatedAt: options.generatedAt,
    cliVersion: options.version,
    state,
    networkRequested: options.network,
    checks: Object.freeze(checks),
  });
}

function diagnosticVersion(value: string): string | null {
  return /^(\d{1,6}\.\d{1,6}\.\d{1,6})(?:[-+].*)?$/u.exec(value)?.[1] ?? null;
}

function buildDoctorSummary(report: DoctorReport, nodeVersion = process.versions.node) {
  const checkCodes = DOCTOR_CHECK_IDS.flatMap(id => {
    const check = report.checks.find(item => item.id === id);
    if (!check) return [];
    const state = check.state === 'pass' || check.state === 'partial' || check.state === 'skipped' ? check.state : 'unknown';
    return [`${id}_${state}`];
  });
  const omittedCheckCount = report.checks.length - checkCodes.length;
  return Object.freeze({
    schema: DOCTOR_SUMMARY_SCHEMA,
    version: DOCTOR_SUMMARY_VERSION,
    cliVersion: diagnosticVersion(report.cliVersion),
    nodeVersion: diagnosticVersion(nodeVersion),
    state: report.state === 'pass' && omittedCheckCount === 0 ? 'pass' : 'partial',
    networkRequested: report.networkRequested === true,
    checkCodes: Object.freeze(checkCodes),
    omittedCheckCount,
    declaredFormatIdentifiers: Object.freeze([...new Set(CLI_COMMAND_REGISTRY.flatMap(command => command.documentation.supportedSchemaIdentifiers))].sort()),
    formatScope: 'Public command declarations only; not an installed-package or input-compatibility test.',
    omissions: Object.freeze([
      'Targets, URLs, queries and fragments',
      'File paths, folder names and user names',
      'Launch tokens, cookies, credentials and headers',
      'Input files, response content and free-form diagnostic details',
      'Timestamps, platform details and version prerelease/build metadata',
    ]),
  });
}

function formatDoctorReport(report: DoctorReport): string {
  const lines = [
    'Runtime:',
    `CLI version    ${report.cliVersion}`,
    `Overall        ${report.state === 'pass' ? 'Pass' : 'Partial'}`,
    '',
  ];
  for (const check of report.checks) {
    lines.push(`[${check.state.toUpperCase()}] ${check.label}`);
    lines.push(`  Detail       ${check.detail}`);
  }
  return `${lines.join('\n')}\n`;
}

export {
  buildDoctorReport,
  buildDoctorSummary,
  formatDoctorReport,
};
export type { DoctorCheck, DoctorOptions, DoctorReport, DoctorState };
