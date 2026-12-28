import { buildManagedIndicatorRevision, managedIndicatorState, parseManagedIndicatorJson, readManagedIndicatorSet, reviewManagedIndicatorDeadlines } from '../packages/interchange/managed-indicator-set.mts';
import { exportManagedIndicators } from '../packages/interchange/managed-indicator-export.mts';
import { MAX_MANAGED_INDICATOR_PLAN_BYTES, MAX_MANAGED_INDICATOR_SET_BYTES } from '../packages/contracts/analyst-interchange.mts';
import type { CliArguments } from './arguments.mts';
import type { CliCommandContext } from './runner-types.mts';

import { safeTerminalValue } from './formatters/terminal.mts';
import EXIT_CODES from './exit-codes.mts';
import { compareDefensiveIndicatorImpact, MAX_DNS_RULE_PREVIEW_BYTES, reviewDefensiveIndicatorImpact } from '../packages/interchange/defensive-indicator-export.mts';
import { CliReviewError, CliUsageError } from './errors.mts';

export type IndicatorSetCommandDependencies = {
  signal?: AbortSignal;
  readArtifactInput?: (source?: string | null) => string | Promise<string>;
};

export async function runIndicatorSetCommand(args: Extract<CliArguments, { action: 'indicator-set' }>, dependencies: IndicatorSetCommandDependencies, context: CliCommandContext): Promise<number> {
  if (args.operation === 'impact') {
    context.setFailureLabel('DNS rule impact');
    const [rules, inventory, previous] = await Promise.all([
      context.readInput(args.source, MAX_DNS_RULE_PREVIEW_BYTES, 'Selected DNS rule export'),
      context.readInput(args.inventorySource!, MAX_DNS_RULE_PREVIEW_BYTES, 'Known-good inventory'),
      args.previousRuleSource ? context.readInput(args.previousRuleSource, MAX_DNS_RULE_PREVIEW_BYTES, 'Earlier DNS rule export') : null,
    ]);
    let report: ReturnType<typeof reviewDefensiveIndicatorImpact> | ReturnType<typeof compareDefensiveIndicatorImpact>;
    try { report = previous === null ? reviewDefensiveIndicatorImpact(rules, inventory) : compareDefensiveIndicatorImpact(previous, rules, inventory); }
    catch (cause) { throw new CliUsageError(cause instanceof Error ? cause.message : 'The selected rule or inventory could not be read.'); }
    dependencies.signal?.throwIfAborted();
    if (!args.quiet) {
      if (args.output === 'json') context.writeStdout(`${JSON.stringify(report)}\n`);
      else {
        const describe = (row: ReturnType<typeof reviewDefensiveIndicatorImpact>['matches'][number]) => `${row.hostname} · ${safeTerminalValue(row.role)} · ${row.rule}`;
        const lines = 'newlyCovered' in report ? [
          `Compared ${report.previousRules} earlier and ${report.proposedRules} proposed rules for ${report.inventory} supplied hostnames.`,
          `Newly covered: ${report.newlyCovered.length}`, ...report.newlyCovered.map(describe),
          `No longer covered: ${report.noLongerCovered.length}`, ...report.noLongerCovered.map(describe),
          `Still covered: ${report.stillCovered} · Still uncovered: ${report.stillUncovered}`,
        ] : [`${report.matches.length} of ${report.inventory} supplied hostnames match ${report.rules} reviewed rule${report.rules === 1 ? '' : 's'}.`, ...report.matches.map(describe)];
        context.writeStdout(context.terminal([...lines, ...report.limitations, ''].join('\n'), args.color));
      }
    }
    return EXIT_CODES.SUCCESS;
  }
  context.setFailureLabel('Indicator revision');
  const raw = dependencies.readArtifactInput ? await dependencies.readArtifactInput(args.source)
    : await context.readInput(args.source, args.operation === 'revise' ? MAX_MANAGED_INDICATOR_PLAN_BYTES : MAX_MANAGED_INDICATOR_SET_BYTES, 'Indicator input');
  const maximum = args.operation === 'revise' ? MAX_MANAGED_INDICATOR_PLAN_BYTES : MAX_MANAGED_INDICATOR_SET_BYTES;
  if (dependencies.readArtifactInput && (raw.length > maximum || Buffer.byteLength(raw) > maximum))
    throw new CliReviewError(`Managed indicator input is limited to ${maximum} bytes.`);
  const input = parseManagedIndicatorJson(raw, args.operation === 'revise');
  const now = context.now();
  const revision = args.operation === 'revise' ? await buildManagedIndicatorRevision(input, now) : null;
  const manifest = revision?.manifest ?? await readManagedIndicatorSet(input);
  dependencies.signal?.throwIfAborted();
  if (args.quiet) return EXIT_CODES.SUCCESS;
  if (args.operation === 'stix' || args.operation === 'misp') context.writeStdout((await exportManagedIndicators(manifest, args.operation)).content);
  else if (args.output === 'json') context.writeStdout((await exportManagedIndicators(manifest, 'manifest')).content);
  else {
    const lines = [`${safeTerminalValue(manifest.name)} · revision ${manifest.revision}`, `Set ${manifest.id}`, `Content digest ${manifest.integrity.digestSha256}`,
      'Content verified; authorship and earlier revisions are not authenticated.'];
    if (revision) lines.push(`Changes: ${revision.changes.length} · unchanged: ${revision.unchanged} · excluded candidates: ${revision.exclusions.length}`);
    if (args.operation === 'inspect') {
      const deadlines = reviewManagedIndicatorDeadlines(manifest, now, 30);
      if (!deadlines) lines.push('Deadline review unavailable: the review time precedes this revision.');
      else {
        lines.push(`Review deadlines through ${deadlines.through}: ${deadlines.upcoming.length} upcoming · ${deadlines.expired} expired · ${deadlines.withdrawn} withdrawn.`);
        const next = deadlines.upcoming[0];
        if (next) lines.push(`Earliest upcoming deadline: ${next.domain} · ${next.expiresAt}.`);
      }
    }
    for (const entry of manifest.entries) lines.push(`${entry.domain} · ${managedIndicatorState(entry, now, manifest.modifiedAt)} · ${entry.id}`,
      `  Review expires ${entry.expiresAt} · source observed ${entry.observation.observedAt ?? 'time unavailable'}`,
      `  ${safeTerminalValue(entry.reviewBasis)}`);
    lines.push('Save the manifest for the next revision. Nothing was submitted or applied.');
    context.writeStdout(context.terminal(`${lines.join('\n')}\n`, args.color));
  }
  return EXIT_CODES.SUCCESS;
}
