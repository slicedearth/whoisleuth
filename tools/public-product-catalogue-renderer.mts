import { readFileSync } from 'node:fs';
import { buildCliCasePack } from '../cli/case-pack.mts';
import { buildPublicClaimExample } from './public-claim-example.mts';
import { applyCliCaseOperation } from '../cli/case-command.mts';
import { parseCliArguments } from '../cli/arguments.mts';
import { CLI_COMMAND_REGISTRY, commandNetworkLabel, commandOptionHelp } from '../cli/command-reference.mts';
import {
  buildInvestigationPlan,
  buildWorkflowRecipeCatalogue,
  formatInvestigationPlan,
} from '../cli/investigation-plan.mts';
import { buildCliLookupPlan, formatCliLookupPlan } from '../cli/lookup-plan.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { buildLookupBrowserPanels, buildLookupBrowserFrame } from '../cli/lookup-browser-view.mts';
import {
  RPKI_ROUTE_INPUT_SCHEMA,
  buildOfflineEvidenceReview,
  formatOfflineEvidenceReview,
} from '../cli/offline-evidence-review.mts';
import { classifyQuery } from '../lib/classify.mts';
import { registryStandardsCoverageSnapshot } from '../lib/registry-capabilities.mts';
import { createCase } from '../packages/cases/case-model.mts';
import { CAPABILITY_MANIFEST, cliOperationForCommand } from '../packages/contracts/capability-manifest.mts';
import { CLI_HELP_GROUP_ORDER } from '../packages/contracts/cli-command-semantics.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import {
  CLI_PUBLIC_GUIDANCE,
  COVERAGE_DISTINCTIONS,
  METHODOLOGY_TOPICS,
  PUBLIC_CLI_LOOKUP_SAMPLES,
} from '../packages/contracts/public-product.mts';

const EXAMPLE_TIME = '2026-08-23T00:00:00.000Z';
const EARLIER_LOOKUP_TIME = '2026-08-22T00:00:00.000Z';
const SYNTHETIC_NOTICE = 'Synthetic reserved-domain example. It is not a live finding and no request was made.';
const ROOT_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
// Built once with the real package writer; the generator is deterministic for fixed identifiers and times.
const CLAIM_EXAMPLE = await buildPublicClaimExample(ROOT_VERSION);
const CLAIM_EXAMPLE_FILE = 'synthetic-claim-review.zip';
const CLAIM_EXAMPLE_COMMAND = `whoisleuth verify-artifact ${CLAIM_EXAMPLE_FILE} --package --pick-claim`;

const GENERATED_MODULE_NOTICE = '// Generated from canonical runtime-neutral metadata. Do not edit by hand.\n';

function sourceJson(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replaceAll('<', '\\u003c')
    .replaceAll('whoisleuth.', 'whoisleuth\\u002e');
}

function moduleSource(name: string, value: unknown): string {
  return `${GENERATED_MODULE_NOTICE}export const ${name} = ${sourceJson(value)} as const;\n`;
}

function publicCliCatalogue() {
  const workflowCatalogue = buildWorkflowRecipeCatalogue();
  const commands = CLI_COMMAND_REGISTRY.map((definition) => {
    const operation = cliOperationForCommand(definition.command);
    if (!operation) throw new Error(`Capability metadata is missing for CLI command ${definition.command}.`);
    return Object.freeze({
      id: definition.command,
      summary: definition.help.summary,
      tasks: definition.help.tasks,
      description: definition.reference.description,
      group: definition.help.group,
      common: definition.documentation.common,
      usage: definition.reference.usage,
      example: definition.reference.example,
      boundary: definition.reference.boundary,
      collection: definition.collection,
      inputs: Object.freeze(definition.grammar.positionals.map((input) => Object.freeze({
        name: input.name,
        valueKind: input.valueKind,
        minimum: input.minimum,
        maximum: input.maximum,
        values: input.values,
        inputSource: input.inputSource,
        requiredWhenOptions: input.requiredWhenOptions,
      }))),
      importantOptions: definition.completion.options,
      options: commandOptionHelp(definition.command),
      networkEffect: definition.execution.networkEffect,
      disclosureClass: definition.documentation.disclosureClass,
      explicitAuthorisationRequired: definition.documentation.explicitAuthorisationRequired,
      planSupport: definition.documentation.planSupport,
      failurePolicySupport: definition.documentation.failurePolicySupport,
      supportedSchemaIdentifiers: definition.documentation.supportedSchemaIdentifiers,
      inputLimits: definition.documentation.inputLimits,
      outputLimits: definition.documentation.outputLimits,
      presentationOptions: definition.documentation.presentationOptions,
      fileOutput: definition.documentation.fileOutput,
      primaryEvidenceArtefacts: definition.documentation.primaryEvidenceArtefacts,
      capability: Object.freeze({
        familyId: operation.capabilityFamilyId,
        networkMode: operation.networkMode,
        dataSent: operation.disclosedData,
        recipients: operation.recipients,
        authorisation: operation.authorisation,
        retention: operation.retention,
        export: operation.export,
        outcomes: operation.outcomes,
        documentStates: operation.documentStates ?? Object.freeze([]),
        privacyLimitations: operation.privacyLimitations,
      }),
    });
  });
  return Object.freeze({
    commandCount: commands.length,
    groups: CLI_HELP_GROUP_ORDER,
    modes: Object.freeze(['offline', 'network']),
    commands: Object.freeze(commands),
    workflows: Object.freeze({
      recipes: workflowCatalogue.recipes,
      limitations: workflowCatalogue.limitations,
    }),
    limitations: Object.freeze([
      'This browser catalogue is fixed generated metadata. Searching, filtering, or opening a command makes no request and reads no local evidence.',
      'Collection and runtime availability are evaluated only after a deliberate installed CLI invocation.',
    ]),
  });
}

function publicCoverage() {
  const registry = registryStandardsCoverageSnapshot();
  return Object.freeze({
    distinctions: COVERAGE_DISTINCTIONS,
    summary: Object.freeze({
      capabilityFamilies: CAPABILITY_MANIFEST.capabilities.length,
      cliOperations: CAPABILITY_MANIFEST.cliOperations.length,
      registrySnapshot: Object.freeze({
        schema: registry.schema,
        version: registry.version,
        verifiedAt: registry.verifiedAt,
        counts: registry.counts,
        exceptionCount: registry.exceptions.length,
        interpretation: registry.interpretation,
      }),
    }),
    capabilities: Object.freeze(CAPABILITY_MANIFEST.capabilities.map((capability) => Object.freeze({
      id: capability.id,
      title: capability.title,
      job: capability.job,
      implemented: true,
      reviewBasis: 'Versioned capability contract and deterministic repository verification',
      optionalOrConfigurationDependent: capability.trigger === 'deployment_configuration'
        || capability.trigger === 'variant_specific'
        || capability.planes.includes('optional_worker')
        || capability.credentialModel !== 'none',
      executionPlanes: capability.planes,
      scanModes: capability.scanModes,
      networkMode: capability.networkMode,
      runtimeAvailability: 'not_evaluated_by_public_catalogue',
      outcomes: capability.outcomes,
      partialResultContract: capability.partialResults,
      limitations: capability.privacyLimitations,
    }))),
    intentionallyExcluded: Object.freeze([
      'The catalogue does not claim to cover the entire internet or measure service uptime.',
      'A catalogue entry does not let you run arbitrary commands, paths, queries or protocols, submit reports, enforce decisions or start monitoring.',
      'A check alone cannot establish who owns or controls a site, whether it is safe or lawful, what someone intended or whether you have all the evidence.',
      'Missing, stale, unavailable, unsupported, partial, blocked or conflicting results do not establish absence.',
    ]),
  });
}

function publicMethodology() {
  const { observation, contraryObservation, recheck } = publicCaseExampleInputs();
  return Object.freeze({
    topics: METHODOLOGY_TOPICS,
    examples: [
      {
        id: 'conflicting-page-accounts', title: 'Two reviews of a page disagree',
        claim: 'A password form appeared in the supplied capture.',
        conclusion: 'The capture supports that limited statement. It does not establish what every visitor saw, who controlled the page or whether credentials were submitted.',
        sources: [
          { id: 'capture', role: 'Supporting observation', ...observation },
          { id: 'other-review', role: 'Different finding', ...contraryObservation },
        ],
        unknowns: ['The other review did not record the page path or the size of the visible page area. The results are not directly comparable.', 'We do not know what the page shows now, who runs it or whether anyone entered a password.'],
        rule: { href: '#method-families', label: 'Keep each source separate' },
        example: { href: '/examples#example-case-assess-input', label: 'Inspect the fictional assessment input' },
      },
      {
        id: 'unavailable-page-recheck', title: 'A later recheck did not complete',
        claim: 'The password form has been removed.',
        conclusion: 'Not established. The recheck returned no later page content. The earlier capture is not evidence for or against the current state.',
        sources: [
          { id: 'earlier-capture', role: 'Earlier capture only', ...observation },
          { id: 'recheck', role: 'Unavailable later observation', label: 'Incomplete page recheck', value: recheck.comparisonSummary,
            source: recheck.source, observedAt: recheck.observedAt, completeness: recheck.completeness,
            sourceState: recheck.state, observationHostname: null, limitations: recheck.limitations },
        ],
        unknowns: ['We cannot tell whether the form is still there. A fresh check of the same page under similar conditions could help.'],
        rule: { href: '#method-evidence-state', label: 'When a check cannot answer the question' },
        example: { href: '/examples#example-case-recheck-input', label: 'Inspect the fictional recheck input' },
      },
    ],
  });
}

function publicCaseExampleInputs() {
  const observation = { label: 'Selected page observation', value: 'A form asking for a password appears in the supplied fictional capture.', source: 'Analyst supplied fictional capture',
    observedAt: '2026-08-22T00:00:00.000Z', completeness: 'partial', sourceState: 'partial', observationHostname: 'example.test', limitations: ['One supplied page only. No credentials were submitted.'] };
  const contraryObservation = { label: 'Separate page review', value: 'A separate supplied review reports that no password form was seen.', source: 'Fictional separate reviewer account',
    observedAt: '2026-08-22T00:00:00.000Z', completeness: 'partial', sourceState: 'partial', observationHostname: 'example.test', limitations: ['The reviewed path and viewport were not recorded. This cannot resolve the supplied capture.'] };
  const recheck = { state: 'unavailable', observedAt: EXAMPLE_TIME, completeness: 'partial', source: 'Fictional later capture', comparisonSummary: 'The later capture did not complete.', limitations: ['No later page content is available.'] };
  const inputs: ReadonlyArray<{ operation: 'pin' | 'assess' | 'recheck'; title: string; summary: string; value: Record<string, unknown> }> = [
    { operation: 'pin', title: 'Case evidence-pin input', summary: 'An observation with its own source, time and partial coverage.', value: observation },
    { operation: 'assess', title: 'Case assessment input', summary: 'A reviewed disposition linked to separate supporting and contrary source accounts. Replace every fictional claim before using it.',
      value: { disposition: 'suspicious', reviewReasonCode: 'other_reviewed', summary: 'Review the apparent credential request', rationale: 'Keep both accounts; the separate review has no recorded path or viewport.', evidence: [{ pin: observation, stance: 'supports' }, { pin: contraryObservation, stance: 'contradicts' }] } },
    { operation: 'recheck', title: 'Case incomplete-recheck input', summary: 'An unavailable observation, not a removal or takedown conclusion.', value: recheck },
  ];
  return { observation, contraryObservation, recheck, inputs };
}

function syntheticSavedLookup(address: string, observedAt: string) {
  const target = 'example.test';
  return buildCliLookupDocument(target, classifyQuery(target), {
    rdap: { parsed: { domain: target, registrar: { name: 'Example Registrar' }, nameservers: ['ns1.example.test'], statuses: ['active'] } },
    availability: { domain: target, observationHostname: target, state: 'registered', confidence: 'high',
      dns: { status: 'success', complete: true, observedAt,
        diagnostics: { a: { status: 'success', detail: 'records' }, aaaa: { status: 'success', detail: 'records' } },
        records: { a: [address], aaaa: ['2001:db8::10'], mx: [{ priority: 10, exchange: 'mail.example.test' }] } } },
    diagnostics: { rdap: { status: 'success', complete: true }, whois: { status: 'skipped' } },
  }, observedAt, 'deep');
}

function savedLookupSample(when: 'earlier' | 'later') {
  const { id, filename } = PUBLIC_CLI_LOOKUP_SAMPLES[when];
  const earlier = when === 'earlier';
  const commandId = earlier ? 'inspect' : 'compare';
  return Object.freeze({ id, direction: 'input' as const, title: `Saved Lookup · ${when} observation`, format: 'JSON',
    command: CLI_PUBLIC_GUIDANCE.commonWorkflows.find(workflow => workflow.id === commandId)!.command,
    summary: earlier ? 'The first reserved-domain observation, suitable for offline inspection or comparison.'
      : 'A later observation of the same example domain with a changed IPv4 address.',
    synthetic: true, notice: SYNTHETIC_NOTICE, large: false,
    content: serializeCliLookupDocument(syntheticSavedLookup(earlier ? '192.0.2.10' : '192.0.2.22', earlier ? EARLIER_LOOKUP_TIME : EXAMPLE_TIME)),
    downloadName: filename, mediaType: 'application/json' });
}

function publicExamples() {
  const classified = classifyQuery('example.test');
  if (!classified) throw new Error('Reserved example target did not classify for generated public examples.');
  const lookupPlan = buildCliLookupPlan('example.test', classified, true);
  const offlineReview = buildOfflineEvidenceReview(JSON.stringify({
    schema: RPKI_ROUTE_INPUT_SCHEMA,
    version: 1,
    routePrefix: '192.0.2.0/24',
    originAsn: 'AS64496',
    authorizations: [],
  }), EXAMPLE_TIME);
  const workflow = buildInvestigationPlan('evidence-handoff', 'Example Review', EXAMPLE_TIME);
  const createdCase = createCase({ domain: 'example.test', source: 'manual', tags: ['synthetic'] }, EXAMPLE_TIME);
  const syntheticCase = Object.freeze({ ...createdCase, id: 'case-synthetic-example' });
  const { inputs } = publicCaseExampleInputs();
  const inputExamples = inputs.map(input => {
    const filename = `synthetic-${input.operation}.json`;
    const argv = ['case', input.operation, 'synthetic-cases.json', '--input', filename, '--output', 'reviewed-cases.json'];
    const args = parseCliArguments(argv);
    if (args.action !== 'case') throw new Error('Case input example selected another command.');
    applyCliCaseOperation([syntheticCase], args, input.value, null, EXAMPLE_TIME);
    return Object.freeze({ id: `case-${input.operation}-input`, title: input.title, format: 'JSON', direction: 'input' as const,
      command: `whoisleuth ${argv.join(' ')}`, summary: input.summary, synthetic: true, notice: SYNTHETIC_NOTICE,
      content: JSON.stringify(input.value, null, 2), large: false, downloadName: filename, mediaType: 'application/json' });
  });
  const casePack = buildCliCasePack(JSON.stringify({
    version: CASE_SCHEMA_VERSION,
    exportedAt: EXAMPLE_TIME,
    cases: [syntheticCase],
  }), { audience: 'public', reviewed: true }, EXAMPLE_TIME);
  const examples = Object.freeze([
    Object.freeze({
      id: 'lookup-preflight',
      direction: 'output' as const,
      title: 'Deep Lookup preflight',
      format: 'terminal',
      command: 'whoisleuth lookup example.test --deep --plan',
      summary: 'A request-free plan naming intended source families and disclosures.',
      synthetic: true,
      notice: SYNTHETIC_NOTICE,
      content: `${SYNTHETIC_NOTICE}\n\n${formatCliLookupPlan(lookupPlan)}`,
      large: false,
      downloadName: 'synthetic-lookup-preflight.txt',
      mediaType: 'text/plain',
    }),
    Object.freeze({
      id: 'offline-route-review',
      direction: 'output' as const,
      title: 'Offline route-origin review',
      format: 'terminal',
      command: 'whoisleuth review-evidence synthetic-route.json',
      summary: 'An offline comparison against an empty analyst-supplied reserved-address authorisation set.',
      synthetic: true,
      notice: SYNTHETIC_NOTICE,
      content: `${SYNTHETIC_NOTICE}\n\n${formatOfflineEvidenceReview(offlineReview)}`,
      large: false,
      downloadName: 'synthetic-offline-route-review.txt',
      mediaType: 'text/plain',
    }),
    Object.freeze({
      id: 'workflow-plan',
      direction: 'output' as const,
      title: 'Reviewed evidence-handoff workflow',
      format: 'terminal',
      command: 'whoisleuth workflow-plan evidence-handoff "Example Review"',
      summary: 'A fixed plan that verifies, packages, and lints reviewed material without submitting it.',
      synthetic: true,
      notice: SYNTHETIC_NOTICE,
      content: `${SYNTHETIC_NOTICE}\n\n${formatInvestigationPlan(workflow)}`,
      large: false,
      downloadName: 'synthetic-evidence-handoff-plan.txt',
      mediaType: 'text/plain',
    }),
    Object.freeze({
      id: 'case-handoff',
      direction: 'output' as const,
      title: 'Importable public Case handoff',
      format: 'JSON',
      command: 'whoisleuth case-pack synthetic-cases.json --audience public --reviewed --json',
      summary: `A complete public Case-pack v2 built from one reserved-domain Case schema ${CASE_SCHEMA_VERSION} record, with a verifiable digest.`,
      synthetic: true,
      notice: SYNTHETIC_NOTICE,
      content: JSON.stringify(casePack, null, 2),
      large: true,
      downloadName: 'synthetic-reviewed-case-handoff.json',
      mediaType: 'application/json',
    }),
    ...inputExamples,
    Object.freeze({
      id: 'claim-check-package',
      direction: 'input' as const,
      title: 'Evidence package with one claim to check',
      format: 'ZIP',
      command: CLAIM_EXAMPLE_COMMAND,
      summary: 'One reserved-domain Case with a retained MX observation and the Lookup evidence it came from, for the browser recipient review and the CLI claim picker.',
      synthetic: true,
      notice: SYNTHETIC_NOTICE,
      content: [
        SYNTHETIC_NOTICE, '',
        `${CLAIM_EXAMPLE_FILE} · ${CLAIM_EXAMPLE.bytes.byteLength} bytes · SHA-256 ${CLAIM_EXAMPLE.digestSha256}`,
        'Contains one Case review file for example.test with one retained MX observation, and the Lookup evidence export that Case references.', '',
        'Browser: Dashboard → Package and review evidence files → Review evidence package → Open temporary Case review. Select MX hosts and lookup-evidence.json, then Check claim.',
        `CLI: ${CLAIM_EXAMPLE_COMMAND}, then choose 1 and 1 at the prompts.`, '',
        'Expected outcome: Reproduced from this copy. The report does not repeat the hostnames, values or identifiers.',
      ].join('\n'),
      binaryBase64: Buffer.from(CLAIM_EXAMPLE.bytes).toString('base64'),
      large: false,
      downloadName: CLAIM_EXAMPLE_FILE,
      mediaType: 'application/zip',
    }),
    savedLookupSample('earlier'),
    savedLookupSample('later'),
  ]);
  return Object.freeze({
    generatedAt: EXAMPLE_TIME,
    examples,
    limitations: Object.freeze([
      SYNTHETIC_NOTICE,
      'Copying or downloading an example changes no workspace data and does not execute the displayed command.',
    ]),
  });
}

function renderPublicCliCatalogueModule(): string {
  const catalogue = publicCliCatalogue();
  const sharedOptions: ReturnType<typeof commandOptionHelp>[number][] = [];
  const optionIndices = new Map<string, number>();
  const commandSources = catalogue.commands.map((command) => {
    const references = command.options.map((option) => {
      const identity = JSON.stringify(option);
      let index = optionIndices.get(identity);
      if (index === undefined) {
        index = sharedOptions.length;
        optionIndices.set(identity, index);
        sharedOptions.push(option);
      }
      return `SHARED_COMMAND_OPTIONS[${index}]`;
    });
    return sourceJson({ ...command, options: [] })
      .replace('  "options": []', () => `  "options": [${references.join(', ')}]`)
      .split('\n').map((line) => `    ${line}`).join('\n');
  });
  return `${GENERATED_MODULE_NOTICE}const SHARED_COMMAND_OPTIONS = ${sourceJson(sharedOptions)} as const;\n`
    + `export const PUBLIC_CLI_CATALOGUE = ${sourceJson({ ...catalogue, commands: [] })
      .replace('  "commands": []', () => `  "commands": [\n${commandSources.join(',\n')}\n  ]`)} as const;\n`;
}

function renderPublicCliGrammarModule(): string {
  const shared: unknown[] = [], indices = new Map<string, number>();
  const commands = CLI_COMMAND_REGISTRY.map(definition => {
    const references = definition.grammar.options.map(option => {
      const key = JSON.stringify(option);
      let index = indices.get(key);
      if (index === undefined) { index = shared.length; indices.set(key, index); shared.push(option); }
      return `SHARED_OPTIONS[${index}]`;
    });
    const grammar = sourceJson({ ...definition.grammar, options: [] })
      .replace('  "options": []', () => `  "options": [${references.join(', ')}]`);
    return `${JSON.stringify(definition.command)}: ${grammar}`;
  });
  return `${GENERATED_MODULE_NOTICE}import type { CliCommandGrammar } from '../../../../packages/contracts/cli-grammar.mts';\n`
    + `const SHARED_OPTIONS = ${sourceJson(shared)} as const;\n`
    + `export const PUBLIC_CLI_GRAMMAR = {\n${commands.join(',\n')}\n} as const satisfies Readonly<Record<string, CliCommandGrammar>>;\n`;
}

function renderPublicCliIndexModule(): string {
  const catalogue = publicCliCatalogue();
  return moduleSource('PUBLIC_CLI_INDEX', Object.freeze({
    version: ROOT_VERSION,
    commandCount: catalogue.commandCount,
    groups: catalogue.groups,
    commands: Object.freeze(catalogue.commands.map((command) => Object.freeze({
      id: command.id,
      summary: command.summary,
      tasks: command.tasks,
      group: command.group,
      common: command.common,
      networkEffect: command.networkEffect,
      networkDefault: command.networkEffect === 'conditional_network'
        ? commandNetworkLabel(command.id).replace(/^./u, first => first.toUpperCase())
        : null,
      options: command.options.map(option => option.option).join(' '),
    }))),
    examples: CLI_PUBLIC_GUIDANCE.commonWorkflows.map(({ command, input, output }) => ({ command: command.split(' ')[1], input, output })),
    workflows: Object.freeze(catalogue.workflows.recipes.map((recipe) => Object.freeze({
      id: recipe.id,
      label: recipe.label,
      objective: recipe.objective,
      subjectRequirement: recipe.subjectRequirement,
      runnableByWorkflowRun: recipe.runnableByWorkflowRun,
    }))),
  }));
}

function renderPublicCliGuidanceModule(): string {
  const operationModes = CLI_PUBLIC_GUIDANCE.operationModes.map(({ packageManifest, ...mode }) => {
    if (!packageManifest) return { ...mode, nodeRequirement: null };
    const manifest: unknown = JSON.parse(readFileSync(new URL(`../${packageManifest}`, import.meta.url), 'utf8'));
    const engines = (manifest as { engines?: { node?: unknown } }).engines;
    if (typeof engines?.node !== 'string' || !engines.node.trim()) throw new TypeError('Package guidance requires its declared Node.js runtime.');
    return { ...mode, nodeRequirement: engines.node };
  });
  return moduleSource('PUBLIC_CLI_GUIDANCE', { ...CLI_PUBLIC_GUIDANCE, operationModes });
}

function renderPublicCoverageModule(): string {
  return moduleSource('PUBLIC_COVERAGE', publicCoverage());
}

function renderPublicCoverageSummaryModule(): string {
  const coverage = publicCoverage();
  return moduleSource('PUBLIC_COVERAGE_SUMMARY', Object.freeze({
    distinctions: coverage.distinctions,
    summary: coverage.summary,
    intentionallyExcluded: coverage.intentionallyExcluded,
  }));
}

function renderPublicMethodologyModule(): string {
  return moduleSource('PUBLIC_METHODOLOGY', publicMethodology());
}

function renderPublicExamplesModule(): string {
  const entries = renderPublicExampleOutputModules().map(({ id, name }) =>
    `  ${sourceJson(id)}: () => import(${sourceJson(`./${name}`)}).then(module => module.PUBLIC_EXAMPLE),`);
  return `${GENERATED_MODULE_NOTICE}export const PUBLIC_EXAMPLE_LOADERS = {\n${entries.join('\n')}\n} as const;\n`
    + 'export type PublicExampleId = keyof typeof PUBLIC_EXAMPLE_LOADERS;\n'
    + 'export type PublicExampleOutput = Awaited<ReturnType<typeof PUBLIC_EXAMPLE_LOADERS[PublicExampleId]>>;\n';
}

function renderPublicTerminalDemoModule(): string {
  const document = syntheticSavedLookup('192.0.2.10', EARLIER_LOOKUP_TIME);
  const panels = buildLookupBrowserPanels(document);
  return moduleSource('PUBLIC_TERMINAL_DEMO', {
    notice: 'Example investigation · fictional data',
    command: CLI_PUBLIC_GUIDANCE.commonWorkflows.find(workflow => workflow.id === 'inspect')!.command,
    comparisonCommand: CLI_PUBLIC_GUIDANCE.commonWorkflows.find(workflow => workflow.id === 'browse-diff')!.command,
    panels: panels.slice(0, 6).map((panel, activeIndex) => ({ id: panel.id, label: panel.label,
      wide: buildLookupBrowserFrame(document, { activeIndex, width: 80, height: 19 }).value,
      narrow: buildLookupBrowserFrame(document, { activeIndex, width: 40, height: 20 }).value,
    })),
  });
}

function renderPublicExampleOutputModules(examples = publicExamples().examples) {
  const ids = new Set<string>();
  return examples.map(example => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(example.id) || ids.has(example.id)) {
      throw new TypeError('Public examples require unique filename-safe identities.');
    }
    ids.add(example.id);
    return Object.freeze({ id: example.id, name: `public-example-outputs/${example.id}.ts`,
      content: moduleSource('PUBLIC_EXAMPLE', example) });
  });
}

function renderPublicExamplesIndexModule(): string {
  const examples = publicExamples();
  return moduleSource('PUBLIC_EXAMPLES_INDEX', Object.freeze({
    generatedAt: examples.generatedAt,
    examples: Object.freeze(examples.examples.map((example) => Object.freeze({
      id: example.id,
      direction: example.direction,
      title: example.title,
      format: example.format,
      command: example.command,
      summary: example.summary,
      synthetic: example.synthetic,
      notice: example.notice,
      large: example.large,
    }))),
    limitations: examples.limitations,
  })) + moduleSource('CLAIM_WALKTHROUGH', {
    ...CLAIM_EXAMPLE.walkthrough,
    file: CLAIM_EXAMPLE_FILE,
    command: CLAIM_EXAMPLE_COMMAND,
  });
}

export {
  GENERATED_MODULE_NOTICE,
  publicCliCatalogue,
  publicCoverage,
  publicExamples,
  publicMethodology,
  renderPublicCliCatalogueModule,
  renderPublicCliGrammarModule,
  renderPublicCliGuidanceModule,
  renderPublicCliIndexModule,
  renderPublicCoverageModule,
  renderPublicCoverageSummaryModule,
  renderPublicExamplesIndexModule,
  renderPublicExamplesModule,
  renderPublicTerminalDemoModule,
  renderPublicExampleOutputModules,
  renderPublicMethodologyModule,
};
