import path from 'node:path';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Byte, Encoder } from '@nuintun/qrcode';
import { encode } from 'fast-png';
import { readBoundedRegularFileWithin } from '../lib/bounded-file.mts';
import { requireJsonRecord as record } from './maintainer-tool-helpers.mts';
import type { RunInstalledCli } from './installed-cli-check.mts';
import { CLI_INVESTIGATION_RUN_SCHEMA, CLI_INVESTIGATION_RUN_VERSION, MAX_INVESTIGATION_RUN_BYTES } from '../packages/contracts/investigation-run.mts';
import { checkInstalledDomainFeed } from './cli-domain-feed-package-check.mts';
import { bimiCertificateFixture } from '../fixtures/bimi-certificate.mts';
import { ctInclusionFixture, timestampTokenFixture } from '../fixtures/cryptographic-proofs.mts';
import { MONITORING_PLAN_INPUT_SCHEMA, MONITORING_PLAN_VERSION } from '../packages/contracts/monitoring-plan.mts';
import { SELECTED_SERVICE_CONTEXT_INPUT_SCHEMA, SELECTED_SERVICE_CONTEXT_VERSION } from '../packages/contracts/selected-service-context.mts';

/** Offline resumption, retained artefact reuse and independent review approval. */
export async function checkInstalledCliWorkflows(repositoryRoot: string, temporaryRoot: string, run: RunInstalledCli): Promise<void> {
  const workflowFixture = path.join(temporaryRoot, 'workflow.json');
  await writeFile(workflowFixture, await readBoundedRegularFileWithin(repositoryRoot, 'test/fixtures/cli-investigation-run-v2.json', {
    maximumBytes: MAX_INVESTIGATION_RUN_BYTES, minimumBytes: 1, label: 'Public workflow checkpoint fixture',
  }), { mode: 0o600, flag: 'wx' });
  const workflow = record(JSON.parse(await run([
    'workflow-run', 'domain-triage', 'example.test', '--resume', workflowFixture,
    '--use-artifact', 'export:1=collect', '--use-artifact', 'verify:1=export', '--json',
  ], 'offline workflow artefact reuse', 4)), 'Installed workflow');
  if (workflow.schema !== CLI_INVESTIGATION_RUN_SCHEMA || workflow.version !== CLI_INVESTIGATION_RUN_VERSION || workflow.state !== 'partial'
    || !Array.isArray(workflow.completedSteps) || workflow.completedSteps.length !== 3
    || record(workflow.completedSteps[1], 'Installed workflow export').command !== 'export'
    || record(workflow.completedSteps[2], 'Installed workflow verification').command !== 'verify-artifact') {
    throw new TypeError('Installed workflow did not retain and reuse the partial public observation offline.');
  }
  const handoffEvidence = path.join(temporaryRoot, 'handoff-evidence.json');
  const handoffCases = path.join(temporaryRoot, 'handoff-cases.json');
  const handoffCheckpoint = path.join(temporaryRoot, 'handoff-checkpoint.json');
  const publicCases = record(JSON.parse((await readBoundedRegularFileWithin(repositoryRoot,
    'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v15.json', {
      maximumBytes: MAX_INVESTIGATION_RUN_BYTES, minimumBytes: 1, label: 'Public Case-pack fixture',
    })).toString('utf8')), 'Public Case-pack fixture');
  await writeFile(handoffEvidence, JSON.stringify(record(workflow.completedSteps[1], 'Retained export').result), { flag: 'wx', mode: 0o600 });
  await writeFile(handoffCases, JSON.stringify({ version: publicCases.version, exportedAt: publicCases.exportedAt, cases: publicCases.cases }), { flag: 'wx', mode: 0o600 });
  const handoff = record(JSON.parse(await run([
    'workflow-run', 'evidence-handoff', 'Example review', '--select', `verify=${handoffEvidence}`,
    '--select', `package=${handoffCases}`, '--confirm-review', 'package', '--json',
  ], 'offline handoff review boundary')), 'Installed handoff');
  if (handoff.state !== 'awaiting_review_confirmation' || record(handoff.currentStep, 'Handoff review step').id !== 'lint'
    || !Array.isArray(handoff.completedSteps) || handoff.completedSteps.length !== 2
    || JSON.stringify(handoff.artifactBindings) !== JSON.stringify([{ stepId: 'lint', input: 1, sourceStepId: 'package' }])) {
    throw new TypeError('Installed handoff did not pause before the separately declared sharing review.');
  }
  await writeFile(handoffCheckpoint, JSON.stringify(handoff), { flag: 'wx', mode: 0o600 });
  const resumedHandoff = record(JSON.parse(await run([
    'workflow-run', 'evidence-handoff', 'Example review', '--resume', handoffCheckpoint, '--json',
  ], 'offline handoff checkpoint approval isolation')), 'Resumed handoff');
  if (resumedHandoff.state !== 'awaiting_review_confirmation' || !Array.isArray(resumedHandoff.reviewsConfirmedForThisRun)
    || resumedHandoff.reviewsConfirmedForThisRun.length !== 0) throw new TypeError('A handoff checkpoint granted a review confirmation.');
  const reviewedHandoff = record(JSON.parse(await run([
    'workflow-run', 'evidence-handoff', 'Example review', '--resume', handoffCheckpoint, '--confirm-review', 'lint', '--json',
  ], 'offline handoff completion')), 'Reviewed handoff');
  if (reviewedHandoff.state !== 'complete' || !Array.isArray(reviewedHandoff.completedSteps)
    || reviewedHandoff.completedSteps.length !== 3 || reviewedHandoff.networkApprovedForThisRun !== false) {
    throw new TypeError('Installed handoff did not finish offline after the selected review confirmation.');
  }
  await checkInstalledWorkflowFiles(temporaryRoot, handoffEvidence, handoffCases, run);
  await checkInstalledIntakeAndContext(repositoryRoot, temporaryRoot, run);
  await checkInstalledLocalMmdb(repositoryRoot, temporaryRoot, run);
  await checkInstalledDomainFeed(temporaryRoot, run);
}

/** Saved workflow files through a failed step, its retry and a refused text report. Each file is read back by the installed command. */
async function checkInstalledWorkflowFiles(temporaryRoot: string, evidence: string, cases: string, run: RunInstalledCli): Promise<void> {
  const state = path.join(temporaryRoot, 'handoff-run.json');
  const recipe = ['workflow-run', 'evidence-handoff', 'Example review'], save = ['--json', '--output', state];
  const saved = async () => record(JSON.parse(await readFile(state, 'utf8')), 'Saved workflow file');
  const steps = async (label: string) => {
    const preview = record(JSON.parse(await run([...recipe, '--resume', state, '--preview', '--json'], label)), 'Saved workflow preview');
    if (preview.recipe !== 'evidence-handoff' || preview.subject !== 'example review' || !Array.isArray(preview.steps)) throw new TypeError('A saved workflow file lost its identity.');
    return preview.steps.map(step => record(step, 'Saved workflow step').state).join();
  };
  // Lookup evidence can be verified, but it holds no Cases to package.
  const failed = await run([...recipe, '--select', `verify=${evidence}`, '--select', `package=${evidence}`, '--confirm-review', 'package', ...save],
    'offline failed workflow step', 2, /The checkpoint was saved\./u);
  const document = await saved();
  if (failed || document.schema !== CLI_INVESTIGATION_RUN_SCHEMA || document.version !== CLI_INVESTIGATION_RUN_VERSION || document.state !== 'step_failed'
    || await steps('offline failed workflow preview') !== 'retained_complete,retryable_failure,remaining') {
    throw new TypeError('An installed workflow did not save its completed work and the failed step to retry.');
  }
  const before = await readFile(state, 'utf8');
  await run([...recipe, '--resume', state, '--output', state, '--force'], 'offline text report over a saved workflow', 2, /--json/u);
  if (await readFile(state, 'utf8') !== before) throw new TypeError('An installed text report replaced a saved workflow.');
  await run([...recipe, '--resume', state, '--select', `package=${cases}`, '--confirm-review', 'package', ...save, '--force'], 'offline failed step retry');
  if (await steps('offline retried workflow preview') !== 'retained_complete,retained_complete,remaining') throw new TypeError('An installed workflow did not retry its failed step.');
  await run([...recipe, '--resume', state, '--confirm-review', 'lint', ...save, '--force'], 'offline workflow completion in place');
  if ((await saved()).state !== 'complete') throw new TypeError('An installed workflow did not finish from its own saved file.');
}

/** Exercise the compiled reader's self-module worker without a database download. */
export async function checkInstalledLocalMmdb(repositoryRoot: string, temporaryRoot: string, run: RunInstalledCli): Promise<void> {
  const fixturePath = 'fixtures/mmdb/maxmind-db-test-data/GeoIP2-City-Test.mmdb';
  const fixture = await readBoundedRegularFileWithin(repositoryRoot, fixturePath, {
    maximumBytes: MAX_INVESTIGATION_RUN_BYTES, minimumBytes: 1, label: 'Pinned synthetic local database fixture',
  });
  const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const expectedDigest = 'ed972738e4e03a3e56e12041a6af4d91592249d110f7e4a647e5f2fa0e639c09';
  if (fixture.length !== 22569 || digest(fixture) !== expectedDigest) throw new TypeError('Installed local database check requires the exact pinned fixture.');
  // This exact fixture encodes build_epoch as four unsigned payload bytes.
  // Zeroing only that payload preserves tree offsets and makes stale admission
  // independent of the fixture's original date or a narrow current-age window.
  const buildField = Buffer.from('4b6275696c645f65706f636804026983ccf9', 'hex');
  const offset = fixture.indexOf(buildField);
  if (offset < 0 || offset !== fixture.lastIndexOf(buildField)) throw new TypeError('Pinned local database build field is not unique.');
  const staleFixture = Buffer.from(fixture);
  staleFixture.fill(0, offset + buildField.length - 4, offset + buildField.length);
  const staleDigest = '51bc8f456f02d3b9a19e5276a0f2ccbb2a844f0e477e8a2715d3e50f49a23844';
  if (digest(staleFixture) !== staleDigest) throw new TypeError('Synthetic stale database changed beyond its build epoch.');
  const selected = path.join(temporaryRoot, 'selected-local-database.mmdb');
  const staleSelected = path.join(temporaryRoot, 'stale-local-database.mmdb');
  await writeFile(selected, fixture, { flag: 'wx', mode: 0o600 });
  await writeFile(staleSelected, staleFixture, { flag: 'wx', mode: 0o600 });
  const declared = { schema: 'whoisleuth.local-mmdb-query', address: '81.2.69.142',
    sourceLabel: 'Pinned synthetic test database', databaseVersion: 'Declared fixture edition', license: 'MIT' };
  const input = { ...declared, version: 2,
    freshnessPolicy: { maxAgeDays: 3_000_000, rationale: 'Accept this pinned synthetic fixture for installed-code verification only; not a policy for operational attribution' } };
  for (const kind of ['current', 'stale', 'historical'] as const) {
    const queryPath = path.join(temporaryRoot, `local-database-${kind}.json`);
    const freshnessPolicy = kind === 'stale' ? { maxAgeDays: 1, rationale: 'Deliberately stale synthetic fixture for refusal verification' } : input.freshnessPolicy;
    const query = kind === 'historical' ? { ...declared, version: 1 } : { ...input, freshnessPolicy };
    await writeFile(queryPath, JSON.stringify(query), { flag: 'wx', mode: 0o600 });
    const output = await run(['review-evidence', queryPath, '--mmdb', kind === 'stale' ? staleSelected : selected, '--json', '--strict-exit'],
      `offline ${kind} local database review`, kind === 'stale' ? 4 : 0);
    if ([repositoryRoot, temporaryRoot, fixturePath].some(value => output.includes(value) || output.includes(JSON.stringify(value).slice(1, -1)))) {
      throw new TypeError('Installed local database review leaked a source path.');
    }
    const document = record(JSON.parse(output), 'Installed local database review');
    const result = record(document.result, 'Installed local database result');
    if (document.schema !== 'whoisleuth.cli.offline-evidence-review' || document.version !== 1 || document.kind !== 'geoip'
      || result.address !== input.address || record(result.source, 'Database source').version !== input.databaseVersion) {
      throw new TypeError('Installed local database review changed its envelope or declared source.');
    }
    if (kind === 'historical') {
      if (Object.keys(result).sort().join(',') !== 'address,limitations,match,source,state' || result.state !== 'matched'
        || record(result.match, 'Historical database match').network !== '81.2.69.142/31') {
        throw new TypeError('Installed historical local database shape changed.');
      }
      continue;
    }
    const database = record(result.database, 'Database identity'), metadata = record(database.metadata, 'Intrinsic metadata');
    const binary = record(metadata.binaryFormat, 'Database binary format'), freshness = record(result.freshness, 'Database freshness');
    if (result.schema !== 'whoisleuth.local-mmdb-review' || result.version !== 1 || database.byteLength !== 22569
      || database.sha256 !== (kind === 'stale' ? staleDigest : expectedDigest) || metadata.databaseType !== 'GeoIP2-City'
      || metadata.builtAt !== (kind === 'stale' ? '1970-01-01T00:00:00.000Z' : '2026-02-04T22:49:29.000Z')
      || binary.major !== 2 || binary.minor !== 0 || metadata.ipVersion !== 6 || freshness.checkedAt !== document.generatedAt
      || record(freshness.policy, 'Freshness policy').maxAgeDays !== freshnessPolicy.maxAgeDays
      || record(freshness.policy, 'Freshness policy').rationale !== freshnessPolicy.rationale) {
      throw new TypeError('Installed current local database identity or metadata changed.');
    }
    if (kind === 'stale') {
      if (result.state !== 'unavailable' || result.reason !== 'stale_database' || result.completeness !== 'unavailable'
        || result.match !== null || freshness.state !== 'stale') throw new TypeError('Installed stale local database review supplied attribution.');
    } else {
      const match = record(result.match, 'Current database match');
      if (result.state !== 'matched' || result.reason !== 'matched' || result.completeness !== 'complete' || freshness.state !== 'current'
        || match.network !== '81.2.69.142/31' || match.countryCode !== 'GB' || match.city !== 'London') {
        throw new TypeError('Installed current local database review lost its known synthetic match.');
      }
    }
  }
}

async function checkInstalledIntakeAndContext(repositoryRoot: string, temporaryRoot: string, run: RunInstalledCli): Promise<void> {
  const markInput = await bimiCertificateFixture({ reviewedAt: new Date().toISOString() });
  const markFile = path.join(temporaryRoot, 'selected-mark-certificate.json');
  await writeFile(markFile, JSON.stringify(markInput), { flag: 'wx', mode: 0o600 });
  const markOutput = await run(['review-evidence', markFile, '--json', '--strict-exit'], 'offline mark-certificate and logo review');
  const markReview = record(record(JSON.parse(markOutput), 'Installed mark review').result, 'Mark result');
  if (markReview.state !== 'checks_passed' || markReview.domain !== 'example.test'
    || /BEGIN CERTIFICATE|data:image|<svg|Example Mark Root/u.test(markOutput)) {
    throw new TypeError('Installed mark-certificate review lost its cryptographic or privacy boundary.');
  }
  await writeFile(markFile, JSON.stringify({ ...markInput, domain: 'other.example.test' }));
  const mismatch = record(record(JSON.parse(await run(['review-evidence', markFile, '--json', '--strict-exit'],
    'offline mark-certificate hostname mismatch', 4)), 'Installed mark mismatch').result, 'Mark mismatch result');
  if (mismatch.state !== 'review_required') throw new TypeError('Installed mark review admitted a different hostname.');

  for (const [name, input] of [['certificate-log', await ctInclusionFixture()], ['timestamp', await timestampTokenFixture()]] as const) {
    const selected = path.join(temporaryRoot, `selected-${name}.json`);
    await writeFile(selected, JSON.stringify(input), { flag: 'wx', mode: 0o600 });
    const output = await run(['review-evidence', selected, '--json', '--strict-exit'], `offline ${name} verification`);
    const report = record(record(JSON.parse(output), 'Installed proof review').result, 'Installed proof result');
    if (report.state !== 'checks_passed' || report.networkRequestsMade !== false || /BEGIN CERTIFICATE|artifactBase64|leafInputBase64|tokenDerBase64/u.test(output)) {
      throw new TypeError('Installed proof verification lost its check or minimisation boundary.');
    }
    const incomplete = name === 'certificate-log' ? { ...input, auditPath: [] } : { ...input, crlsDerBase64: [] };
    await writeFile(selected, JSON.stringify(incomplete));
    await run(['review-evidence', selected, '--quiet', '--strict-exit'], `offline incomplete ${name} exit`, 4);
  }
  const planFile = path.join(temporaryRoot, 'selected-monitoring-plan.json');
  const now = new Date().toISOString();
  await writeFile(planFile, JSON.stringify({ schema: MONITORING_PLAN_INPUT_SCHEMA, version: MONITORING_PLAN_VERSION,
    watchlists: { Example: { updatedAt: now, results: [{ domain: 'example.test', availability: 'registered' }], baseline: [], history: [] } },
    purpose: 'configuration', intervalHours: 24 }), { flag: 'wx', mode: 0o600 });
  const plan = record(record(JSON.parse(await run(['review-evidence', planFile, '--json'], 'offline monitoring workload preview')), 'Installed plan').result, 'Plan result');
  if (plan.mode !== 'deep' || record(plan.counts, 'Plan counts').plannedLookupsPerWeek !== 7 || plan.changesSchedules !== false) throw new TypeError('Installed monitoring plan changed workload or execution boundaries.');
  const localPlan = record(JSON.parse(await run(['monitor-tick', planFile, '--json'], 'offline local monitoring preview')), 'Installed local monitoring preview');
  if (localPlan.mode !== 'deep' || localPlan.networkRequestsMade !== false || localPlan.changesSchedules !== false) throw new TypeError('Installed local monitoring preview changed its no-request boundary.');
  const { readLocalMonitoringPlan, prepareLocalMonitorState } = await import('../cli/local-monitor.mts');
  const monitorState = path.join(temporaryRoot, 'selected-monitoring-state.json');
  const stateContent = JSON.stringify(await prepareLocalMonitorState(readLocalMonitoringPlan(await readFile(planFile, 'utf8'), now), null, now));
  await writeFile(monitorState, stateContent, { mode: 0o600, flag: 'wx' });
  const localPreviewText = await run(['monitor-tick', planFile, '--state', monitorState, '--preview-state', '--json'], 'offline state-aware monitoring preview');
  const localPreview = record(JSON.parse(localPreviewText), 'Installed state-aware monitoring preview');
  if (record(localPreview.next, 'Initial dispatch').action !== 'start' || localPreview.networkRequestsMade !== false
    || localPreview.stateChanged !== false || localPreviewText.includes('example.test') || await readFile(monitorState, 'utf8') !== stateContent) {
    throw new TypeError('Installed state preview lost its dispatch or read-only boundary.');
  }
  const { parseLocalMonitorState, serializeLocalMonitorState } = await import('../cli/local-monitor.mts');
  const { appendWatchlistScan } = await import('../packages/workspace/watchlist-history.mts');
  const { normalizeScheduledMonitorState } = await import('../packages/monitoring/scheduled-monitor-model.mts');
  const changed = parseLocalMonitorState(stateContent);
  for (const [index, hasMx] of [false, true].entries()) for (const list of changed.scheduler.watchlists) {
    const checkedAt = new Date(Date.parse(now) + index).toISOString();
    list.entry = appendWatchlistScan(list.entry, [{ domain: 'example.test', scanDepth: 'deep', availability: 'registered', observedAt: checkedAt, hasMx }], { checkedAt, mode: 'deep' }).entry as typeof list.entry;
  }
  await writeFile(monitorState, serializeLocalMonitorState({ ...changed, scheduler: normalizeScheduledMonitorState(changed.scheduler) }), { mode: 0o600 });
  const waiting = record(JSON.parse(await run(['monitor-review', monitorState, '--json'], 'offline local monitoring review')), 'Installed monitoring review');
  if (waiting.waitingDomains !== 1 || waiting.networkRequestsMade !== false || waiting.stateChanged !== false || typeof waiting.reviewCode !== 'string') {
    throw new TypeError('Installed monitoring review did not list the saved change without a request.');
  }
  const reviewed = record(JSON.parse(await run(['monitor-review', monitorState, '--acknowledge', waiting.reviewCode, '--json'], 'offline local monitoring acknowledgement')), 'Installed monitoring acknowledgement');
  if (reviewed.reviewedDomains !== 1 || reviewed.waitingDomains !== 0 || reviewed.stateChanged !== true) throw new TypeError('Installed monitoring review did not record the acknowledged change.');
  const contextFile = path.join(temporaryRoot, 'selected-service-context.json');
  await writeFile(contextFile, JSON.stringify({ schema: SELECTED_SERVICE_CONTEXT_INPUT_SCHEMA, version: SELECTED_SERVICE_CONTEXT_VERSION,
    role: 'research_scanner', targets: ['192.0.2.1'], provenance: {}, warningListJson: JSON.stringify({ name: 'Synthetic scanner range',
      version: Number(now.slice(0, 10).replaceAll('-', '')), type: 'cidr', list: ['192.0.2.0/24'] }) }), { flag: 'wx', mode: 0o600 });
  const context = record(record(JSON.parse(await run(['review-evidence', contextFile, '--json', '--strict-exit'], 'offline selected service context')), 'Installed selected context').result, 'Context result');
  if (record(context.counts, 'Context counts').matchedTargets !== 1 || context.networkRequestsMade !== false) throw new TypeError('Installed selected context did not preserve its exact offline match.');

  const reconFile = path.join(temporaryRoot, 'selected-recon.jsonl');
  await writeFile(reconFile, JSON.stringify({ host: 'child.example.test', timestamp: '2026-10-01T00:00:00.000Z', a: ['192.0.2.10'] }) + '\n', { flag: 'wx', mode: 0o600 });
  const recon = record(JSON.parse(await run(['map-observations', reconFile, '--input-format', 'dnsx-jsonl', '--json'],
    'offline reconnaissance JSONL import', 0, /^Imported preview: [^\r\n]+\r?\n$/u)), 'Installed recon conversion');
  if (!Array.isArray(recon.findings) || recon.findings.length !== 1
    || record(recon.findings[0], 'Recon finding').domain !== 'child.example.test') {
    throw new TypeError('Installed reconnaissance conversion lost its exact hostname.');
  }
  const savedLookup = path.join(temporaryRoot, 'diff-lookup.json');
  await writeFile(savedLookup, await readBoundedRegularFileWithin(repositoryRoot, 'test/fixtures/cli-lookup-v1.json', {
    maximumBytes: MAX_INVESTIGATION_RUN_BYTES, minimumBytes: 1, label: 'Public saved Lookup fixture',
  }), { mode: 0o600, flag: 'wx' });
  // Two exports of one observation compare as unchanged in either order.
  const firstEvidence = path.join(temporaryRoot, 'first-evidence.json'), secondEvidence = path.join(temporaryRoot, 'second-evidence.json');
  await writeFile(firstEvidence, await run(['export', savedLookup], 'offline evidence export for diff'), { flag: 'wx', mode: 0o600 });
  await writeFile(secondEvidence, await run(['export', savedLookup], 'offline second evidence export for diff'), { flag: 'wx', mode: 0o600 });
  const evidenceDiff = record(JSON.parse(await run(['diff', secondEvidence, firstEvidence, '--json'], 'offline evidence export diff')), 'Installed evidence diff');
  const evidenceCounts = record(record(evidenceDiff.comparison, 'Evidence diff comparison').counts, 'Evidence diff counts');
  if (evidenceDiff.schema !== 'whoisleuth.cli.lookup-evidence-diff' || evidenceCounts.observedChanges !== 0 || evidenceCounts.interpretationDifferences !== 0) {
    throw new TypeError('Installed evidence diff did not compare two exports of one observation as unchanged.');
  }
  const evidenceView = record(JSON.parse(await run(['view', firstEvidence, '--json'], 'offline evidence export view')), 'Installed evidence view');
  if (evidenceView.schema !== 'whoisleuth.cli.lookup-evidence-view' || record(evidenceView.replay, 'Evidence view replay').target !== 'example.test') {
    throw new TypeError('Installed evidence view did not read the exported target.');
  }
  const datedLookup = path.join(temporaryRoot, 'dated-lookup.json'), ctResults = path.join(temporaryRoot, 'ct-results.json');
  const dated = record(JSON.parse(await readFile(savedLookup, 'utf8')), 'Saved Lookup fixture');
  record(record(dated.rdap, 'Saved Lookup RDAP').parsed, 'Saved Lookup RDAP publication').lifecycle = { createdDateIso: '2024-03-01T00:00:00.000Z' };
  await writeFile(datedLookup, JSON.stringify(dated), { flag: 'wx', mode: 0o600 });
  await writeFile(ctResults, JSON.stringify({ schema: 'whoisleuth.cli.ct-search', version: 1, keyword: 'example', certCount: 1, truncated: false, matches: [
    { domain: 'example.test', hostnames: ['example.test'], firstObservedAt: '2019-06-10T12:00:00.000Z', lastObservedAt: null, certificateCount: 1 },
  ] }), { flag: 'wx', mode: 0o600 });
  const prior = record(JSON.parse(await run(['prior-registration', datedLookup, '--ct-results', ctResults, '--json'], 'offline prior registration review')), 'Installed prior registration review');
  if (prior.schema !== 'whoisleuth.cli.prior-registration' || record(prior.review, 'Prior registration result').state !== 'earlier_observation') {
    throw new TypeError('Installed prior registration review did not compare the certificate observation with the creation date.');
  }
  const emailFile = path.join(temporaryRoot, 'selected-message.eml');
  await writeFile(emailFile, 'From: private-local-part@sender.example\r\nContent-Type: text/html\r\n\r\n<a href="https://destination.example/private?token=excluded-value">https://sender.example</a>', { flag: 'wx', mode: 0o600 });
  const intake = record(JSON.parse(await run(['intake', 'email', emailFile, '--reported-action', 'entered_password', '--json'], 'offline message and identity intake')), 'Installed intake');
  const links = intake.links;
  if (intake.schema !== 'whoisleuth.message-intake' || !Array.isArray(links) || links.length !== 2
    || record(links[0], 'Intake link').displayedDestination !== 'different_host'
    || JSON.stringify(intake).includes('excluded-value') || JSON.stringify(intake).includes('private-local-part')
    || !JSON.stringify(intake.identityRecovery).includes('entered_password')) throw new TypeError('Installed message intake lost its extraction or minimisation contract.');
  const symbol = new Encoder().encode(new Byte('https://qr.example/private?token=excluded-qr-value'));
  const width = (symbol.size + 8) * 4, pixels = new Uint8Array(width * width * 4);
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    const sx = Math.floor(x / 4) - 4, sy = Math.floor(y / 4) - 4;
    const colour = sx >= 0 && sy >= 0 && sx < symbol.size && sy < symbol.size && symbol.get(sx, sy) ? 0 : 255;
    pixels.set([colour, colour, colour, 255], (y * width + x) * 4);
  }
  const qrFile = path.join(temporaryRoot, 'selected-qr.png');
  await writeFile(qrFile, encode({ width, height: width, data: pixels, channels: 4 }), { flag: 'wx', mode: 0o600 });
  const qr = record(JSON.parse(await run(['intake', 'qr', qrFile, '--json'], 'offline PNG QR intake')), 'Installed QR intake');
  if (!Array.isArray(qr.links) || qr.links.length !== 1 || record(qr.links[0], 'QR link').origin !== 'https://qr.example'
    || JSON.stringify(qr).includes('excluded-qr-value')) throw new TypeError('Installed PNG QR intake did not decode and minimise the selected image.');

  const caseExport = record(JSON.parse((await readBoundedRegularFileWithin(repositoryRoot, 'test/fixtures/case-lifecycle/case-export-v16.json', {
    maximumBytes: MAX_INVESTIGATION_RUN_BYTES, minimumBytes: 1, label: 'Current editable Case fixture',
  })).toString('utf8')), 'Current Case export');
  if (!Array.isArray(caseExport.cases) || !caseExport.cases.length) throw new TypeError('The package history fixture needs one retained Case.');
  const date = '2026-09-22T00:00:00.000Z';
  const storefront = (hostname: string) => ({ hostname, observedAt: date, source: 'Selected fixture', brandNames: ['Example shop'], contactDomains: [], policyHashes: [], checkoutOrigins: [], paymentMethods: ['card'], assetHashes: [] });
  const contexts = [
    { kind: 'domain_history', schema: 'whoisleuth.domain-history.input', evidence: { caseExport, caseId: record(caseExport.cases[0], 'Selected Case').id, declarations: { expectedChanges: [], retiredDependencies: [] } } },
    { kind: 'platform_continuity', schema: 'whoisleuth.platform-continuity.input', evidence: [{ platformOrigin: 'https://platform.example', objectType: 'extension', objectId: 'extension-17', version: '1.0.0', observedAt: date, source: 'Selected manifest', report: 'acknowledged', providerOutcome: 'provider_reports_resolved', recheck: 'still_observed', recheckedAt: date }] },
    { kind: 'storefront', schema: 'whoisleuth.storefront-review.input', evidence: { official: storefront('official.example'), candidate: storefront('candidate.example'), authorisedComparator: true, resellerStatus: 'unknown', resellerSource: null } },
    { kind: 'connector', schema: 'whoisleuth.connector-review.input', evidence: { current: { servers: { selected: { url: 'https://connector.example/private?token=excluded-connector-value', headers: { Authorization: 'excluded-auth-value' } } } }, previous: null } },
    { kind: 'incident_sequence', schema: 'whoisleuth.incident-sequence.input', evidence: [{ id: 'stage-1', kind: 'credential_entry', basis: 'reported_action', description: 'The reporter described entering a password.', occurredAt: null, hostname: 'example.test', source: 'Selected interview', reference: 'interview-17', referenceSha256: null, completeness: 'unknown', limitations: [] }] },
  ];
  for (const context of contexts) {
    const selected = path.join(temporaryRoot, `${context.kind}.json`);
    await writeFile(selected, JSON.stringify({ schema: context.schema, version: 1, evidence: context.evidence }), { flag: 'wx', mode: 0o600 });
    const output = record(JSON.parse(await run(['review-evidence', selected, '--json'], `offline ${context.kind} review`)), 'Installed context review');
    const result = record(output.result, 'Context result');
    if (output.kind !== context.kind || result.kind !== context.kind || result.schema !== 'whoisleuth.context-review'
      || !Array.isArray(result.observations) || !['reviewed', 'partial'].includes(String(result.state))
      || /excluded-connector-value|excluded-auth-value/u.test(JSON.stringify(output))) throw new TypeError('Installed contextual review changed its evidence or privacy contract.');
    if (context.kind === 'incident_sequence') {
      if (record(result.observations[0], 'Incident observation').observedAt !== null) throw new TypeError('Installed incident review invented an event time.');
      await run(['review-evidence', selected, '--json', '--strict-exit'], 'offline partial incident exit', 4);
    }
  }
}
