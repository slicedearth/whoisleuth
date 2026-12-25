import { compareCtSearchWithPrevious, filterCtSearchToNew, MAX_PREVIOUS_CT_SEARCH_BYTES, readPreviousCtSearch } from './ct-search-previous.mts';
import {
  runDiscriminatedCommandHandler,
  type DiscriminatedCommandHandlerMap,
} from './discriminated-command-handlers.mts';
import { fetchHomepage } from '../lib/availability.mts';
import { searchCertificateTransparency } from '../lib/ct-search.mts';
import {
  checkDomainPosture,
  normalizeAuditDomain,
  normalizeDkimSelectors,
} from '../lib/domain-posture.mts';
import { collectTlsIntelligence, normalizeTlsHostname } from '../lib/tls-intelligence.mts';
import {
  MAX_DNSSEC_TRUST_ANCHOR_BYTES,
  formatDnssecChainReport,
  validateDnssecChain,
} from '../lib/dnssec-chain-validation.mts';
import {
  MAX_MAIL_TRANSPORT_INPUT_BYTES,
  collectMailTransportReview,
  formatMailTransportReview,
} from '../lib/smtp-transport-review.mts';
import type { CliArguments } from './arguments.mts';
import type { CliCommandFor } from './command-reference.mts';
import { CliUsageError } from './errors.mts';
import { buildCliCtSearchDocument, buildCliHttpDocument, buildCliPostureDocument, buildCliTlsDocument } from './formatters/json.mts';
import { formatJsonDocument } from '../packages/interchange/json-output.mts';
import {
  formatTerminalCtSearch,
  formatTerminalHttp,
  formatTerminalPosture,
  formatTerminalTls,
} from './formatters/terminal.mts';
import { buildHttpProbeResult } from './http.mts';
import { normalizePostureSelectors } from './posture.mts';
import type { CliCommandContext } from './runner-types.mts';
import type { DomainPostureOptions } from '../lib/domain-posture.mts';
import type { UnknownRecord } from './saved-lookup.mts';
import EXIT_CODES from './exit-codes.mts';
import { buildPostureSarif } from './ci-report.mts';
import { collectResolverComparison, formatResolverComparison } from '../lib/resolver-comparison.mts';
import { normaliseResolverComparisonRequest } from '../packages/evidence/resolver-comparison.mts';
import { collectWebArchiveHistory, formatWebArchiveHistory } from '../lib/web-archive-history.mts';
import { normaliseWebArchiveRequest } from '../packages/evidence/web-archive-history.mts';
import { collectPeeringDirectory, formatPeeringDirectory, normaliseDirectoryAsn } from '../lib/peering-directory.mts';

export type NetworkCommandDependencies = {
  collectPeeringDirectory?: typeof collectPeeringDirectory;
  collectResolverComparison?: typeof collectResolverComparison;
  collectWebArchiveHistory?: typeof collectWebArchiveHistory;
  signal?: AbortSignal;
  searchCertificateTransparency?: (keyword: unknown) => unknown | Promise<unknown>;
  readPreviousCtSearchInput?: (source: string) => string | Promise<string>;
  normalizeAuditDomain?: (raw: unknown) => string | null;
  normalizeDkimSelectors?: (raw: unknown) => string[];
  checkDomainPosture?: (
    domain: string,
    options?: DomainPostureOptions,
  ) => unknown | Promise<unknown>;
  fetchHomepage?: (domain: string) => unknown | Promise<unknown>;
  readTrustAnchorInput?: (source: string) => string | Promise<string>;
  validateDnssecChain?: typeof validateDnssecChain;
  readMailTransportInput?: (source?: string | null) => string | Promise<string>;
  collectMailTransportReview?: typeof collectMailTransportReview;
  normalizeTlsHostname?: (value: unknown) => string | null;
  collectTlsIntelligence?: (hostname: string) => unknown | Promise<unknown>;
};

type NetworkCommandArguments = Extract<CliArguments, { action: CliCommandFor<'network'> }>;

const networkCommandHandlers = {
  'peeringdb-context': async (args, dependencies, context) => {
    context.setFailureLabel('Network directory context');
    let asn;
    try { asn = normaliseDirectoryAsn(args.asn); }
    catch { throw new CliUsageError('peeringdb-context requires one valid ASN.'); }
    const result = await context.withProgress('Reading selected directory context', () =>
      (dependencies.collectPeeringDirectory ?? collectPeeringDirectory)(asn, {
        permittedUse: args.permittedUse, ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      }));
    if (!args.quiet) context.writeStdout(context.terminal(formatPeeringDirectory(result), args.color));
    return result.state === 'unavailable' ? EXIT_CODES.PARTIAL_FAILURE : EXIT_CODES.SUCCESS;
  },
  'resolver-compare': async (args, dependencies, context) => {
    context.setFailureLabel('Resolver comparison');
    let request;
    try { request = normaliseResolverComparisonRequest(args.hostname, args.resolvers); }
    catch (error) { throw new CliUsageError(error instanceof Error ? error.message : 'Invalid resolver selection.'); }
    const report = await context.withProgress('Comparing selected DNS resolvers', () =>
      (dependencies.collectResolverComparison ?? collectResolverComparison)(request.hostname, request.resolvers,
        dependencies.signal ? { signal: dependencies.signal } : {}));
    if (!args.quiet) context.writeStdout(args.output === 'json' ? formatJsonDocument(report)
      : context.terminal(formatResolverComparison(report), args.color));
    return report.queries.every(query => query.comparisonState === 'observed') ? EXIT_CODES.SUCCESS : EXIT_CODES.PARTIAL_FAILURE;
  },
  'archive-history': async (args, dependencies, context) => {
    context.setFailureLabel('Web archive history');
    let request;
    try { request = normaliseWebArchiveRequest(args.domain); }
    catch (error) { throw new CliUsageError(error instanceof Error ? error.message : 'Invalid domain.'); }
    const report = await context.withProgress('Reading web archive capture history', () =>
      (dependencies.collectWebArchiveHistory ?? collectWebArchiveHistory)(request.domain,
        dependencies.signal ? { signal: dependencies.signal } : {}));
    if (!args.quiet) context.writeStdout(args.output === 'json' ? formatJsonDocument(report)
      : context.terminal(formatWebArchiveHistory(report), args.color));
    return report.queries.every(query => query.outcome === 'capture' || query.outcome === 'no_capture') ? EXIT_CODES.SUCCESS : EXIT_CODES.PARTIAL_FAILURE;
  },
  'ct-search': async (args, dependencies, context) => {
    context.setFailureLabel('Certificate Transparency search');
    const keyword = args.keyword || (await context.readSingleInput());
    if (!keyword)
      throw new CliUsageError('ct-search requires one keyword as an argument or on stdin.');
    // Validate the earlier output before collection so a mismatched file makes no request.
    const previous = args.previousSource
      ? readPreviousCtSearch(dependencies.readPreviousCtSearchInput
        ? await dependencies.readPreviousCtSearchInput(args.previousSource)
        : await context.readInput(args.previousSource, MAX_PREVIOUS_CT_SEARCH_BYTES, 'Previous certificate search'), keyword)
      : null;
    const search = dependencies.searchCertificateTransparency || searchCertificateTransparency;
    const result = await context.withProgress('Searching certificate observations', () =>
      search(keyword),
    );
    let document = buildCliCtSearchDocument(keyword, result as UnknownRecord, context.now());
    if (previous) {
      const comparison = compareCtSearchWithPrevious(previous, document);
      document = { ...(args.newOnly ? filterCtSearchToNew(document, comparison.newDomains) : document), previous: comparison, newOnly: args.newOnly === true };
    }
    if (!args.quiet) {
      context.writeStdout(
        args.output === 'json'
          ? formatJsonDocument(document)
          : context.terminal(formatTerminalCtSearch(document), args.color),
      );
    }
    return EXIT_CODES.SUCCESS;
  },

  posture: async (args, dependencies, context) => {
    context.setFailureLabel('Domain posture audit');
    const requestedDomain = args.domain || (await context.readSingleInput());
    if (!requestedDomain)
      throw new CliUsageError('posture requires one domain as an argument or on stdin.');
    const normalizeDomain = dependencies.normalizeAuditDomain || normalizeAuditDomain;
    const domain = normalizeDomain(requestedDomain);
    if (!domain) throw new CliUsageError('posture requires a valid domain name.');
    const normalizeSelectors = dependencies.normalizeDkimSelectors || normalizeDkimSelectors;
    const dkimSelectors = normalizePostureSelectors(args.selectorText, normalizeSelectors);
    const retiredDkimSelectors = normalizePostureSelectors(
      args.retiredSelectorText,
      normalizeSelectors,
    )
      .filter((selector) => !dkimSelectors.includes(selector))
      .slice(0, Math.max(0, 10 - dkimSelectors.length));
    const audit = dependencies.checkDomainPosture || checkDomainPosture;
    const report = await context.withProgress('Collecting domain posture evidence', () =>
      audit(domain, {
        dkimSelectors,
        retiredDkimSelectors,
        mailProtectionProfile: args.mailProfile,
        ...(args.includeInheritedDns ? { includeInheritedDns: true } : {}),
        ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      }),
    );
    const document = buildCliPostureDocument(
      requestedDomain,
      report as UnknownRecord,
      context.now(),
    );
    if (!args.quiet) {
      context.writeStdout(
        args.output === 'json'
          ? formatJsonDocument(document)
          : args.output === 'sarif'
            ? formatJsonDocument(buildPostureSarif(document))
            : context.terminal(formatTerminalPosture(document), args.color),
      );
    }
    return EXIT_CODES.SUCCESS;
  },

  http: async (args, dependencies, context) => {
    context.setFailureLabel('HTTP probe');
    const requestedDomain = args.domain || (await context.readSingleInput());
    if (!requestedDomain)
      throw new CliUsageError('http requires one domain as an argument or on stdin.');
    const normalizeDomain = dependencies.normalizeAuditDomain || normalizeAuditDomain;
    const domain = normalizeDomain(requestedDomain);
    if (!domain) throw new CliUsageError('http requires a valid domain name.');
    const probe = dependencies.fetchHomepage || fetchHomepage;
    const result = buildHttpProbeResult(
      domain,
      await context.withProgress('Inspecting the homepage request', () => probe(domain)),
    );
    const document = buildCliHttpDocument(requestedDomain, result, context.now());
    if (!args.quiet) {
      context.writeStdout(
        args.output === 'json'
          ? formatJsonDocument(document)
          : context.terminal(formatTerminalHttp(document), args.color),
      );
    }
    return EXIT_CODES.SUCCESS;
  },

  'dnssec-validate': async (args, dependencies, context) => {
    context.setFailureLabel('DNSSEC chain validation');
    let anchorInput: string;
    try {
      anchorInput = dependencies.readTrustAnchorInput
        ? await dependencies.readTrustAnchorInput(args.trustAnchorSource)
        : await context.readInput(
            args.trustAnchorSource,
            MAX_DNSSEC_TRUST_ANCHOR_BYTES,
            'DNSSEC trust anchor',
          );
    } catch (error) {
      if (error instanceof CliUsageError) throw error;
      throw new CliUsageError(
        `Could not read DNSSEC trust anchor: ${String(error instanceof Error ? error.message : error).slice(0, 240)}`,
      );
    }
    const validate = dependencies.validateDnssecChain ?? validateDnssecChain;
    const report = await context.withProgress('Validating the isolated DNSSEC chain', () =>
      validate({
        target: args.target,
        resolver: args.resolver,
        trustAnchor: anchorInput,
        observedAt: context.now(),
        ownedOrAuthorized: args.ownedOrAuthorized,
      }),
    );
    if (!args.quiet) {
      context.writeStdout(
        args.output === 'json'
          ? formatJsonDocument(report)
          : context.terminal(formatDnssecChainReport(report), args.color),
      );
    }
    return report.state === 'secure' || report.state === 'insecure'
      ? EXIT_CODES.SUCCESS
      : EXIT_CODES.PARTIAL_FAILURE;
  },

  'mail-transport': async (args, dependencies, context) => {
    context.setFailureLabel('Mail transport review');
    let input: string;
    let anchorInput: string;
    try {
      input = await (dependencies.readMailTransportInput
        ? dependencies.readMailTransportInput(args.source)
        : context.readInput(args.source, MAX_MAIL_TRANSPORT_INPUT_BYTES, 'Mail transport input'));
    } catch (error) {
      if (error instanceof CliUsageError) throw error;
      throw new CliUsageError(
        `Could not read mail transport input: ${String(error instanceof Error ? error.message : error).slice(0, 240)}`,
      );
    }
    try {
      anchorInput = await (dependencies.readTrustAnchorInput
        ? dependencies.readTrustAnchorInput(args.trustAnchorSource)
        : context.readInput(
            args.trustAnchorSource,
            MAX_DNSSEC_TRUST_ANCHOR_BYTES,
            'DNSSEC trust anchor',
          ));
    } catch (error) {
      if (error instanceof CliUsageError) throw error;
      throw new CliUsageError(
        `Could not read DNSSEC trust anchor: ${String(error instanceof Error ? error.message : error).slice(0, 240)}`,
      );
    }
    if (!input.trim())
      throw new CliUsageError(
        'mail-transport requires one versioned JSON file or a document on stdin.',
      );
    const collect = dependencies.collectMailTransportReview ?? collectMailTransportReview;
    let review;
    try {
      review = await context.withProgress('Reviewing selected authorised mail transports', () =>
        collect(input, {
          resolver: args.resolver,
          trustAnchor: anchorInput,
          ownedOrAuthorized: args.ownedOrAuthorized,
          activeProbeAcknowledged: args.activeProbeAcknowledged,
        }),
      );
    } catch (error) {
      if (error instanceof TypeError) throw new CliUsageError(error.message);
      throw error;
    }
    if (!args.quiet) {
      context.writeStdout(
        args.output === 'json'
          ? formatJsonDocument(review)
          : context.terminal(formatMailTransportReview(review), args.color),
      );
    }
    return review.runState === 'complete' ? EXIT_CODES.SUCCESS : EXIT_CODES.PARTIAL_FAILURE;
  },

  tls: async (args, dependencies, context) => {
    context.setFailureLabel('TLS evidence collection');
    const requestedHostname = args.hostname || (await context.readSingleInput());
    if (!requestedHostname)
      throw new CliUsageError('tls requires one hostname as an argument or on stdin.');
    const normalizeHostname = dependencies.normalizeTlsHostname || normalizeTlsHostname;
    const hostname = normalizeHostname(requestedHostname);
    if (!hostname) throw new CliUsageError('tls requires a valid DNS hostname, not an IP address.');
    const collect = dependencies.collectTlsIntelligence || collectTlsIntelligence;
    const result = await context.withProgress('Inspecting the current TLS connection', () =>
      collect(hostname),
    );
    const document = buildCliTlsDocument(requestedHostname, result as UnknownRecord, context.now());
    if (!args.quiet) {
      context.writeStdout(
        args.output === 'json'
          ? formatJsonDocument(document)
          : context.terminal(formatTerminalTls(document), args.color),
      );
    }
    return EXIT_CODES.SUCCESS;
  },
} satisfies DiscriminatedCommandHandlerMap<
  NetworkCommandArguments,
  [NetworkCommandDependencies, CliCommandContext],
  number
>;

async function runNetworkCommand(
  args: NetworkCommandArguments,
  dependencies: NetworkCommandDependencies,
  context: CliCommandContext,
): Promise<number> {
  return runDiscriminatedCommandHandler(networkCommandHandlers, args, dependencies, context);
}

export { runNetworkCommand };
