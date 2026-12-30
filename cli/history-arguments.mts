import { REGISTRATION_HISTORY_FIELDS, type RegistrationHistoryField } from '../packages/evidence/registration-history-fields.mts';
import { type ParsedCommandArguments } from './command-argument-grammar.mts';
import { CliUsageError } from './errors.mts';
import {
  terminalOptions,
  jsonOutput,
  parseTwoFileComparisonArguments,
  uniqueSources,
  type TerminalOptions,
} from './argument-values.mts';

type DiffArguments = {
  action: 'diff';
  leftSource: string;
  rightSource: string;
  leftSessionId: string | null;
  rightSessionId: string | null;
  output: 'terminal' | 'json';
  browse?: boolean;
} & TerminalOptions;

type ViewArguments = {
  action: 'view';
  source: string | null;
  browse: boolean;
  edition?: { path: string; digest?: string };
  previousCache: string | null;
  output: 'terminal' | 'json';
} & TerminalOptions;

type CertificateEditionsArguments = {
  action: 'certificate-editions';
  sources: readonly string[];
  edition: { path: string; digest?: string };
  previousCache: string;
  includeIdentifiers: boolean;
  output: 'terminal' | 'json';
} & TerminalOptions;

type McpArguments = { action: 'mcp'; sources: readonly string[]; mode: 'preview' | 'summary' | 'stdio' };

type ReconcileArguments = {
  action: 'reconcile';
  sources: readonly string[];
  output: 'terminal' | 'json';
} & TerminalOptions;

type TimelineArguments = {
  action: 'timeline';
  sources: readonly string[];
  field?: RegistrationHistoryField;
  domain?: string;
  output: 'terminal' | 'json';
} & TerminalOptions;

type PriorRegistrationArguments = {
  action: 'prior-registration';
  source: string | null;
  certificateResults: string | null;
  archiveHistory: string | null;
  output: 'terminal' | 'json';
} & TerminalOptions;

type ExportArguments = {
  action: 'export';
  source: string | null;
  format: 'json' | 'markdown' | 'html';
  compact: boolean;
  includeAttribution: boolean;
};

function parseDiffArguments(parsed: ParsedCommandArguments<DiffArguments['action']>): DiffArguments {
  const compared = parseTwoFileComparisonArguments(parsed, 'diff');
  const leftSessionId = parsed.optionValue('--left-session');
  const rightSessionId = parsed.optionValue('--right-session');
  for (const [option, value] of [
    ['--left-session', leftSessionId],
    ['--right-session', rightSessionId],
  ] as const) {
    if (value !== null && !/^[A-Za-z0-9_-]{1,128}$/u.test(value)) {
      throw new CliUsageError(`${option} requires one bounded saved-session ID.`);
    }
  }
  return { action: 'diff', ...compared, leftSessionId, rightSessionId, ...(parsed.hasOption('--browse') ? { browse: true } : {}) };
}

export const HISTORY_ARGUMENT_PARSERS = Object.freeze({
  mcp: (parsed: ParsedCommandArguments<McpArguments['action']>): McpArguments => {
    const sources = parsed.positionalValues('sources');
    const mode = parsed.hasOption('--preview') ? 'preview' : parsed.hasOption('--preview-summary') ? 'summary'
      : parsed.hasOption('--stdio') ? 'stdio' : null;
    if (!mode) {
      throw new CliUsageError('Use --preview or --preview-summary locally, or --stdio with --allow-model-disclosure to connect a client.');
    }
    if (sources.includes('-') || new Set(sources).size !== sources.length) throw new CliUsageError('MCP requires distinct named evidence files; stdin is reserved for the protocol.');
    return { action: 'mcp', sources, mode };
  },
  view: (parsed: ParsedCommandArguments<ViewArguments['action']>): ViewArguments => {
    const path = parsed.optionValue('--source-edition') || parsed.optionValue('--source-cache');
    const digest = parsed.optionValue('--source-digest'), previousCache = parsed.optionValue('--previous');
    if (path === '-' || previousCache === '-') throw new CliUsageError('Select named local source files.');
    return { action: 'view', source: parsed.positionalValue('source'), browse: parsed.hasOption('--browse'),
      ...(path ? { edition: { path, ...(digest ? { digest } : {}) } } : {}), previousCache: previousCache ?? null,
      output: jsonOutput(parsed), ...terminalOptions(parsed) };
  },
  'certificate-editions': (parsed: ParsedCommandArguments<CertificateEditionsArguments['action']>): CertificateEditionsArguments => {
    const path = parsed.optionValue('--source-edition') || parsed.optionValue('--source-cache');
    const digest = parsed.optionValue('--source-digest'), previousCache = parsed.optionValue('--previous');
    if (!path) throw new CliUsageError('Select the current SSLBL edition with --source-cache, or --source-edition with --source-digest.');
    if (!previousCache) throw new CliUsageError('Select the earlier SSLBL cache with --previous.');
    if (path === '-' || previousCache === '-') throw new CliUsageError('Select named local source files.');
    const sources = parsed.positionalValues('sources');
    if (sources.includes('-') || new Set(sources).size !== sources.length) throw new CliUsageError('Select distinct named saved Lookup files.');
    return { action: 'certificate-editions', sources, edition: { path, ...(digest ? { digest } : {}) }, previousCache,
      includeIdentifiers: parsed.hasOption('--include-identifiers'), output: jsonOutput(parsed), ...terminalOptions(parsed) };
  },
  diff: parseDiffArguments,
  reconcile: (parsed: ParsedCommandArguments<ReconcileArguments['action']>): ReconcileArguments => ({
    action: 'reconcile',
    sources: uniqueSources(parsed, 'reconcile'),
    output: jsonOutput(parsed),
    ...terminalOptions(parsed),
  }),
  timeline: (parsed: ParsedCommandArguments<TimelineArguments['action']>): TimelineArguments => {
    const field = REGISTRATION_HISTORY_FIELDS.find(item => item === parsed.optionValue('--field')), domain = parsed.optionValue('--domain');
    return {
      action: 'timeline',
      sources: uniqueSources(parsed, 'timeline'),
      ...(field ? { field } : {}),
      ...(domain ? { domain } : {}),
      output: jsonOutput(parsed),
      ...terminalOptions(parsed),
    };
  },
  'prior-registration': (parsed: ParsedCommandArguments<PriorRegistrationArguments['action']>): PriorRegistrationArguments => ({
    action: 'prior-registration',
    source: parsed.positionalValue('source'),
    certificateResults: parsed.optionValue('--ct-results'),
    archiveHistory: parsed.optionValue('--archive-history'),
    output: jsonOutput(parsed),
    ...terminalOptions(parsed),
  }),
  export: (parsed: ParsedCommandArguments<ExportArguments['action']>): ExportArguments => ({
    action: 'export',
    source: parsed.positionalValue('source'),
    format: parsed.hasOption('--markdown') ? 'markdown' : parsed.hasOption('--html') ? 'html' : 'json',
    compact: parsed.hasOption('--compact'),
    includeAttribution: !parsed.hasOption('--no-attribution'),
  }),
});
