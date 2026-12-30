import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseSvelte } from 'svelte/compiler';
import ts from 'typescript';

import { readVerificationSourceInventory } from './verification-ownership.mts';
import { isProductionSource } from './verification-policy.mts';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COMPONENT_SUFFIX = '.svelte';
const MARKUP_SCOPE = 'markup';
const MODULE_SCOPE = 'module';

export type RawEvidenceRule = Readonly<{
  id: string;
  /** The conclusion that the bare field does not support. */
  risk: string;
  fields: readonly string[];
  /** The value read has a type that declares one of these fields, or that has this name. */
  declares?: readonly string[];
  named?: string;
  /** Also covers a value without a declared shape, for a field name that means the same thing wherever it appears. */
  undeclared?: true;
  use: string;
  /** Modules that produce the raw value or define its qualified reader. */
  owners: readonly string[];
  /** Existing direct readers, as `file#function`, with what makes each one legitimate. */
  reviewed: Readonly<Record<string, string>>;
}>;

export type RawEvidenceRead = Readonly<{ rule: string; field: string; file: string; line: number; scope: string }>;

/**
 * Fields that a new consumer has repeatedly been able to misread. A rule belongs here only while the declared types can
 * tell the raw value from the qualified one and its list of reviewed readers stays short.
 */
export const RAW_EVIDENCE_RULES: readonly RawEvidenceRule[] = Object.freeze([
  {
    id: 'check-time',
    risk: 'The time can be when a result was received, not when the source was observed.',
    fields: ['observedAt'],
    declares: ['observedAtBasis', 'registrationAlternates'],
    use: 'Use suppliedObservationTime or memberObservedAt for an observation, or retainedCheckTime to keep the time with its basis.',
    owners: ['packages/evidence/observation.mts'],
    reviewed: {
      'frontend/src/lib/analysis/bulk-retry-plan.ts#freshness': 'Ages the local check, received or observed, to suggest a retry. The plan says that this is not the age of the source.',
      'frontend/src/lib/controllers/bulk-monitor-actions.ts#submit': 'Gives the save the time of its own check, to order it in the list. The saved row keeps its basis.',
      'lib/registration-field-history.mts#bulkRegistrationCopy': 'Takes the time and its basis together from retainedCheckTime.',
      'packages/monitoring/scheduled-monitor-dispatcher.mts#continue': 'Keeps the time that the lookup supplied, or uses the end of that lookup.',
      'packages/monitoring/scheduled-monitor-model.mts#createScheduledWatchlist': 'Drops a time later than the admission, because it could not order the checks that follow.',
      'packages/workspace/shortlist-model.mts#normalizeShortlistRecord': 'Leaves the time out of the saved format.',
      'packages/workspace/watchlist-history.mts#appendWatchlistScan': 'Orders the checks of a list and restores a known receipt marker.',
      'packages/workspace/watchlist-history.mts#compactRecord': 'Takes the time and its basis together from retainedCheckTime.',
      'packages/workspace/watchlist-history.mts#mergeWatchlistBaseline': 'Leaves the time out of the last-known values.',
      'packages/workspace/watchlist-history.mts#sameMemberEvidence': 'Leaves the time out of a comparison.',
      'packages/workspace/watchlist-history.mts#watchlistMemberOrder': 'Orders two checks of one member. A receipt can order them, and neither is dated by it.',
      'packages/workspace/watchlist-store.mts#losesDatedMember': 'Orders two copies of one member. A receipt can order them, and neither is dated by it.',
      'packages/workspace/watchlist-store.mts#planWatchlistUpdate': 'Leaves a row without a time undated in the preview. The row keeps its basis.',
      'packages/workspace/watchlist-store.mts#withKnownReceipts': 'Matches the same answer by its time, to restore the receipt marker that a copy lost.',
    },
  },
  {
    id: 'registration-source',
    risk: 'The row names one supplier, but a single field can come from another or from none.',
    fields: ['registrationSource', 'registrationFieldSources'],
    declares: ['registrationFieldSources'],
    use: 'Use registrationFieldSource with the field, or readRegistrationProvenance to keep the whole record.',
    owners: ['packages/evidence/registration-nameservers.mts'],
    reviewed: {
      'frontend/src/lib/analysis/bulk-peer-outliers.ts#dimensionValue': 'DNSSEC has no supplier of its own, so only the row can qualify it.',
      'packages/investigation/bulk-domain-comparison.mts#projectBulkDomainComparison': 'Labels the row as a whole. Each field uses its own supplier.',
      'packages/workspace/shortlist-model.mts#normalizeShortlistRecord': 'Leaves the suppliers out of the saved format.',
      'packages/workspace/watchlist-history.mts#mergeWatchlistBaseline': 'Removes the earlier suppliers before rebuilding them by field.',
      'packages/workspace/watchlist-history.mts#recordsSources': 'Asks whether any supplier was recorded, not which one.',
      'packages/workspace/watchlist-history.mts#retainRegistrationSources': 'Removes the earlier suppliers before rebuilding them by field.',
      'packages/workspace/watchlist-history.mts#sameMemberEvidence': 'Compares complete provenance and names no supplier.',
    },
  },
  {
    id: 'abuse-contact',
    risk: 'The answer that publishes an abuse contact does not say whose contact it is.',
    fields: ['abuse', 'abuseContactOf', 'abuseEmail', 'abusePhone'],
    declares: ['abuse', 'abuseContactOf', 'abuseEmail'],
    undeclared: true,
    use: 'Use publishedContactRoutes, which ties each address to a recipient role and withholds a contested one.',
    owners: ['lib/rdap-normalization.mts', 'lib/registry-insights.mts', 'lib/whois-dialects.mts', 'lib/whois-parser.mts'],
    reviewed: {
      'frontend/src/lib/analysis/bulk-scan-normalizer.ts#normalizeBulkScanResult': 'Keeps the compact contact that the response already checked.',
      'lib/domain-registration.mts#resolveDomainRegistration': 'Builds the compact contact together with its publication.',
      'lib/lookup-response-contract.mts#createLookupViewModel': 'Withholds the compact contact of another registration.',
      'lib/lookup-response-contract.mts#validRdapContact': 'Checks the recorded holder against the contract.',
      'lib/lookup-response.mts#buildUnifiedLookupResponse': 'Withholds the compact contact of another registration.',
      'lib/observed-network-context.mts#networkAbuseEntities': 'Reads the registration of an IP network, where the contact is the network\'s own.',
    },
  },
  {
    id: 'saved-dns-records',
    risk: 'An empty or short list can come from a failed or limited query, not from a complete answer.',
    fields: ['records'],
    named: 'BulkSessionDnsEvidence',
    use: 'Check retainedBulkDnsSourceState first, and do not read an absence from a limited answer.',
    owners: ['packages/workspace/bulk-session-model.mts'],
    reviewed: {
      'frontend/src/lib/analysis/bulk-export.ts#buildBulkResultsCsv': 'Writes the DNS state beside the values.',
      'frontend/src/lib/analysis/bulk-peer-outliers.ts#dimensionValue': 'Reads the values only after a complete DNS state.',
      'packages/investigation/bulk-domain-comparison.mts#dnsValues': 'Lists the values. The comparison qualifies them with the DNS state.',
    },
  },
]);

type Segment = Readonly<{ generated: number; original: number; length: number }>;
type SourceText = Readonly<{ file: string; original: string; text: string; segments: readonly Segment[] }>;
type Node = Record<string, unknown> & { type?: string; start?: number; end?: number };

/**
 * One TypeScript module for a component: its scripts, then its markup expressions inside the blocks that bind their
 * names. It exists only to give each expression its declared type. It is never written or run.
 */
function componentSource(file: string, original: string): SourceText {
  const root = parseSvelte(original, { filename: file, modern: true }) as unknown as Record<string, Node>;
  const segments: Segment[] = [];
  let text = '';
  const copy = (node: unknown) => {
    const { start, end } = node as { start: number; end: number };
    segments.push({ generated: text.length, original: start, length: end - start });
    text += original.slice(start, end);
  };
  const evaluate = (node: unknown) => { text += ';('; copy(node); text += ');\n'; };
  const block = (...children: unknown[]) => { text += '{\n'; children.forEach(visit); text += '}\n'; };
  function visit(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== 'object') return;
    const node = value as Node;
    switch (node.type) {
      case 'Text': case 'Comment': return;
      case 'Fragment': block(node.nodes); return;
      case 'IfBlock':
        text += 'if ('; copy(node.test); text += ') '; block(node.consequent);
        text += 'else '; block(node.alternate);
        return;
      case 'EachBlock':
        text += 'for (const ';
        if (node.context) copy(node.context); else text += '__item';
        text += ' of __each('; copy(node.expression); text += ')) {\n';
        if (typeof node.index === 'string') text += `const ${node.index}: number = 0;\n`;
        if (node.key) evaluate(node.key);
        visit(node.body); text += '}\n';
        visit(node.fallback);
        return;
      case 'AwaitBlock':
        block(node.pending);
        text += '{\n';
        if (node.value) { text += 'const '; copy(node.value); text += ' = '; }
        text += 'await ('; copy(node.expression); text += ');\n';
        visit(node.then); text += '}\n{\n';
        if (node.error) { text += 'const '; copy(node.error); text += ': unknown = null;\n'; }
        visit(node.catch); text += '}\n';
        return;
      case 'SnippetBlock':
        text += 'function '; copy(node.expression); text += '(';
        (node.parameters as unknown[]).forEach((parameter, index) => { if (index) text += ', '; copy(parameter); });
        text += ') '; block(node.body);
        return;
      case 'ConstTag': copy(node.declaration); text += ';\n'; return;
      default:
        if (node.expression && typeof node.expression === 'object') evaluate(node.expression);
        visit(node.attributes); visit(node.value); visit(node.fragment);
    }
  }
  for (const script of [root.module, root.instance]) if (script) { copy(script.content); text += '\n'; }
  text += `async function ${MARKUP_SCOPE}() `;
  visit(root.fragment);
  text += 'declare function __each<T>(items: Iterable<T> | ArrayLike<T> | null | undefined): Iterable<T>;\n';
  return { file, original, text, segments };
}

const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  // Browser and Node globals carry no evidence. Svelte's types give component state its declared type.
  lib: ['lib.es2023.d.ts'], types: ['svelte'],
  allowImportingTsExtensions: true, resolveJsonModule: true, noEmit: true, skipLibCheck: true,
  strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true,
};

/** Production source, including files that Git does not track yet. */
export function productionSourceFiles(repositoryRoot = REPOSITORY_ROOT): readonly string[] {
  return readVerificationSourceInventory(repositoryRoot)
    .filter(file => isProductionSource(file) && existsSync(path.join(repositoryRoot, file)));
}

/**
 * Lists each direct read of a guarded field in the given files: a property access, an access by a literal key or a
 * destructured name. The declared type of the value decides whether a rule covers it, so an alias or a new file name makes
 * no difference. `additional` holds source that is not on disk, by repository path.
 *
 * This is a tripwire for ordinary code, not a proof. It cannot see a computed key, a value whose type was cast away or
 * narrowed to a type without the qualifying field, or a whole row that is copied or passed on. It says nothing about how a
 * reviewed reader uses the value.
 */
export function findRawEvidenceReads(
  files: readonly string[],
  options: Readonly<{ rules?: readonly RawEvidenceRule[]; additional?: ReadonlyMap<string, string>; repositoryRoot?: string }> = {},
): readonly RawEvidenceRead[] {
  const { rules = RAW_EVIDENCE_RULES, additional = new Map<string, string>(), repositoryRoot = REPOSITORY_ROOT } = options;
  const byField = new Map<string, RawEvidenceRule[]>();
  for (const rule of rules) for (const field of rule.fields) byField.set(field, [...byField.get(field) ?? [], rule]);
  const mention = new RegExp(`\\b(?:${[...byField.keys()].join('|')})\\b`, 'u');
  const filename = (file: string) => path.join(repositoryRoot, file).split(path.sep).join('/');
  const read = (file: string) => additional.get(file) ?? readFileSync(path.join(repositoryRoot, file), 'utf8');

  // The compiler finds every import by itself, so only a file that names a guarded field has to be a starting point.
  const sources = new Map<string, SourceText>();
  for (const file of new Set([...files, ...additional.keys()])) {
    const original = read(file);
    const component = file.endsWith(COMPONENT_SUFFIX);
    if (!component && !additional.has(file) && !mention.test(original)) continue;
    if (component && !mention.test(original)) continue;
    sources.set(filename(file) + (component ? '.ts' : ''), component ? componentSource(file, original)
      : { file, original, text: original, segments: [{ generated: 0, original: 0, length: original.length }] });
  }

  const host = ts.createCompilerHost(COMPILER_OPTIONS);
  const { fileExists, readFile, getSourceFile } = host;
  host.getCurrentDirectory = () => repositoryRoot;
  host.fileExists = name => sources.has(name) || fileExists(name);
  host.readFile = name => sources.get(name)?.text ?? readFile(name);
  host.getSourceFile = (name, version, ...rest) => {
    const source = sources.get(name);
    return source ? ts.createSourceFile(name, source.text, version, true) : getSourceFile(name, version, ...rest);
  };
  const program = ts.createProgram([...sources.keys()], COMPILER_OPTIONS, host);
  const checker = program.getTypeChecker();

  const covers = (rule: RawEvidenceRule, field: string, receiver: ts.Node): boolean => {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    const members = (type.isUnion() ? type.types : [type]).map(member => checker.getApparentType(member));
    if (members.some(member => (rule.named !== undefined && member.aliasSymbol?.name === rule.named)
      || rule.declares?.some(name => checker.getPropertyOfType(member, name)))) return true;
    return rule.undeclared === true && members.some(member => (member.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0
      || (!checker.getPropertyOfType(member, field) && checker.getIndexInfoOfType(member, ts.IndexKind.String) !== undefined));
  };
  const scopeOf = (node: ts.Node): string => {
    for (let current = node.parent; current; current = current.parent) {
      if ((ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current) || ts.isVariableDeclaration(current)
        || ts.isPropertyDeclaration(current)) && current.name && ts.isIdentifier(current.name)
        && (!ts.isVariableDeclaration(current) || ts.isSourceFile(current.parent.parent.parent))) return current.name.text;
    }
    return MODULE_SCOPE;
  };

  const reads: RawEvidenceRead[] = [];
  for (const [name, source] of sources) {
    const parsed = program.getSourceFile(name);
    if (!parsed) throw new Error(`The evidence guard could not read ${source.file}.`);
    const syntax = program.getSyntacticDiagnostics(parsed)[0];
    if (syntax) throw new Error(`The evidence guard could not parse ${source.file}: ${ts.flattenDiagnosticMessageText(syntax.messageText, ' ')}`);
    const record = (field: string, receiver: ts.Node, at: ts.Node) => {
      for (const rule of byField.get(field) ?? []) {
        if (rule.owners.includes(source.file) || !covers(rule, field, receiver)) continue;
        const start = at.getStart(parsed);
        const segment = source.segments.find(item => item.generated <= start && start < item.generated + item.length);
        const offset = segment ? segment.original + start - segment.generated : 0;
        reads.push({ rule: rule.id, field, file: source.file, scope: scopeOf(at), line: source.original.slice(0, offset).split('\n').length });
      }
    };
    const replaced = (node: ts.Node) => ts.isBinaryExpression(node.parent) && node.parent.left === node
      && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node)) {
        if (!replaced(node)) record(node.name.text, node.expression, node.name);
      } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && !replaced(node)) {
        record(node.argumentExpression.text, node.expression, node.argumentExpression);
      } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const key = node.propertyName ?? node.name;
        if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) record(key.text, node.parent, key);
      } else if (ts.isObjectLiteralExpression(node) && replaced(node)) {
        // `({ field } = row)` destructures into variables that already exist.
        for (const { name: key } of node.properties) {
          if (key && (ts.isIdentifier(key) || ts.isStringLiteralLike(key))) record(key.text, (node.parent as ts.BinaryExpression).right, key);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
  }
  return reads;
}

/** Problems with the current reads: a direct reader that nobody has reviewed, or a reviewed reader that no longer exists. */
export function reviewRawEvidenceReads(
  reads: readonly RawEvidenceRead[],
  rules: readonly RawEvidenceRule[] = RAW_EVIDENCE_RULES,
): readonly string[] {
  return rules.flatMap(rule => {
    const own = reads.filter(read => read.rule === rule.id);
    const reader = (read: RawEvidenceRead) => `${read.file}#${read.scope}`;
    return [
      ...own.filter(read => !Object.hasOwn(rule.reviewed, reader(read)))
        .map(read => `${read.file}:${read.line} reads ${read.field} directly in ${read.scope}. ${rule.risk} ${rule.use}`),
      ...Object.keys(rule.reviewed).filter(entry => !own.some(read => reader(read) === entry))
        .map(entry => `${entry} no longer reads ${rule.fields.join(' or ')} directly. Remove its entry from ${rule.id}.`),
    ];
  });
}
