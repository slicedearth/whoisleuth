import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { rm, writeFile } from 'node:fs/promises';
import { readBoundedRegularFileWithin } from '../lib/bounded-file.mts';
import { requireJsonRecord as record } from './maintainer-tool-helpers.mts';
import { CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS, offlineInstalledCliProcess, type RunInstalledCli } from './installed-cli-check.mts';
import { writeSourceCache } from '../cli/source-cache.mts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';
import { buildDnsChangeRehearsal, buildDnsChangeRehearsalExport } from '../packages/interchange/dns-change-rehearsal.mts';
import { spawn } from 'node:child_process';

/** Exercise the installed protocol and lazy SDK, not just static command help. */
export async function checkInstalledReadOnlyMcp(executable: string, source: string, environment: NodeJS.ProcessEnv): Promise<void> {
  const invocation = offlineInstalledCliProcess(executable, path.dirname(source), environment);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, invocation.args(['mcp', '--stdio', '--allow-model-disclosure', source]), { ...invocation.options, stdio: ['pipe', 'pipe', 'pipe'] });
    let pending = '', diagnostics = '', received = 0, verified = false, settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer); child.kill('SIGTERM'); reject(error);
    };
    const timer = setTimeout(() => fail(new Error('Installed read-only MCP exchange did not complete.')), CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS);
    const send = (value: unknown) => child.stdin.write(`${JSON.stringify(value)}\n`);
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stderr.on('data', (chunk: Buffer) => {
      if (Buffer.byteLength(diagnostics) + chunk.byteLength > 4_096) return fail(new Error('Installed MCP diagnostics exceeded their bound.'));
      diagnostics += chunk.toString('utf8');
    });
    child.stdout.on('data', (chunk: Buffer) => {
      if ((received += chunk.byteLength) > 128 * 1024) return fail(new Error('Installed MCP protocol output exceeded its bound.'));
      pending += chunk.toString('utf8');
      try {
        let end: number;
        while ((end = pending.indexOf('\n')) >= 0) {
          const message = record(JSON.parse(pending.slice(0, end)), 'Installed MCP response'); pending = pending.slice(end + 1);
          const result = record(message.result, 'Installed MCP result');
          if (message.id === 1) {
            if (record(result.serverInfo, 'Installed MCP identity').name !== 'whoisleuth-evidence') throw new Error('Installed MCP identity is invalid.');
            send({ jsonrpc: '2.0', method: 'notifications/initialized' });
            send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verify_evidence', arguments: { id: 'evidence-1' } } });
          } else if (message.id === 2) {
            const content = Array.isArray(result.content) ? record(result.content[0], 'Installed MCP content') : {};
            const report = typeof content.text === 'string' ? record(JSON.parse(content.text), 'Installed MCP verification') : {};
            if (result.isError === true || report.state !== 'structure_valid'
              || record(report.artifact, 'Installed MCP artefact').kind !== 'saved_lookup') throw new Error('Installed MCP did not verify selected evidence.');
            verified = true; child.stdin.end();
          } else throw new Error('Installed MCP returned an unexpected protocol message.');
        }
      } catch { fail(new Error('Installed MCP exchange did not retain its bounded read-only protocol contract.')); }
    });
    child.on('close', code => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (code !== 0 || !verified || pending.trim() || !/model provider/iu.test(diagnostics)) reject(new Error('Installed MCP exchange did not close successfully with its privacy disclosure.'));
      else resolve();
    });
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'offline-package-check', version: '1' },
    } });
  });
  await invocation.verifyEgress();
}

/** Exact-byte package, folder and encrypted-container round trips. */
export async function checkInstalledCliEvidence(repositoryRoot: string, temporaryRoot: string, run: RunInstalledCli): Promise<void> {
  const packageSource = path.join(temporaryRoot, 'package-source.json');
  const packageOpaque = path.join(temporaryRoot, 'package-source.bin');
  const packageOutput = path.join(temporaryRoot, 'evidence.zip');
  await writeFile(packageSource, await readBoundedRegularFileWithin(repositoryRoot, 'test/fixtures/cli-lookup-v1.json', {
    maximumBytes: 1024 * 1024, minimumBytes: 1, label: 'Public saved Lookup fixture',
  }), { flag: 'wx', mode: 0o600 });
  await writeFile(packageOpaque, new Uint8Array([0, 255, 128, 1]), { flag: 'wx', mode: 0o600 });
  const planPath = path.join(temporaryRoot, 'dns-rehearsal.json');
  const domain = 'example.test';
  const plan = buildDnsChangeRehearsalExport(buildDnsChangeRehearsal({
    domain, currentNameservers: [], registryNameservers: [], proposedNameservers: 'new-ns.example',
    proposedGlue: '', dnssecChange: 'unchanged', registrarLockChange: 'unchanged', certificateKeyChange: 'unchanged',
    certificateReplacementReady: false, ttlLowered: true, zonePrepublished: true, currentEvidenceComplete: false,
  }), { domain, generatedAt: '2026-07-31T00:00:00Z' });
  await writeFile(planPath, JSON.stringify(plan), { flag: 'wx', mode: 0o600 });
  const cutover = record(JSON.parse(await run(['review-evidence', planPath, '--against-lookup', packageSource,
    '--json', '--strict-exit'], 'DNS change verification with incomplete retained evidence', 4)), 'Installed DNS change review');
  if (cutover.kind !== 'dns_change_verification'
    || record(record(cutover.result, 'DNS change result').gate, 'DNS change gate').pass !== false) {
    throw new TypeError('Installed DNS change review must not promote incomplete evidence.');
  }
  const anchorPath = path.join(temporaryRoot, 'root-anchors.xml');
  await writeFile(anchorPath, '<TrustAnchor id="fixture" source="https://publisher.example/root.xml"><Zone>.</Zone>'
    + '<KeyDigest id="fixture-key" validFrom="2026-01-01T00:00:00Z"><KeyTag>1</KeyTag><Algorithm>8</Algorithm>'
    + `<DigestType>2</DigestType><Digest>${'a'.repeat(64)}</Digest></KeyDigest></TrustAnchor>`, { flag: 'wx', mode: 0o600 });
  const rootAnchors = record(JSON.parse(await run(['review-evidence', anchorPath, '--anchor-at', '2026-08-21T00:00:00Z',
    '--json', '--strict-exit'], 'unsigned root anchor publication review', 4)), 'Installed root anchor review');
  const publication = record(rootAnchors.result, 'Root anchor publication');
  if (rootAnchors.kind !== 'root_trust_anchors' || publication.observedSigning !== 'not_assessed'
    || record(publication.signature, 'Detached signature checks').state !== 'not_requested') {
    throw new TypeError('Installed root publication review must not confuse listed keys with signed evidence.');
  }
  // A Static CT checkpoint with hash tiles goes through the installed offline proof review without any request.
  const { staticCtProofFixture } = await import('../fixtures/cryptographic-proofs.mts');
  const staticCt = await staticCtProofFixture({ size: 259, index: 258, precertificate: true });
  const staticPath = path.join(temporaryRoot, 'static-ct-proof.json');
  await writeFile(staticPath, JSON.stringify({ schema: 'whoisleuth.ct-inclusion-proof.input', version: 1, protocol: 'c2sp-static-ct-v1', ...staticCt.selection,
    tiles: staticCt.tiles.map(tile => ({ level: tile.level, index: tile.index, hashesBase64: Buffer.from(tile.hashes).toString('base64') })) }), { flag: 'wx', mode: 0o600 });
  const staticReview = record(JSON.parse(await run(['review-evidence', staticPath, '--json', '--strict-exit'], 'Static CT inclusion proof review')), 'Installed Static CT review');
  const staticResult = record(staticReview.result, 'Static CT review result');
  if (staticReview.kind !== 'ct_inclusion' || staticResult.state !== 'checks_passed' || staticResult.networkRequestsMade !== false) {
    throw new TypeError('Installed Static CT review must check the selected tiles offline.');
  }
  const preview = (await run(['mcp', '--preview', packageSource], 'offline disclosure preview')).trim().split('\n').map(line => JSON.parse(line));
  if (!preview.some(row => row.tool === 'verify_evidence' && row.result?.state === 'structure_valid')
    || preview.some(row => JSON.stringify(row).includes(packageSource))) throw new TypeError('Installed disclosure preview did not verify the file privately.');
  const previewSummary = await run(['mcp', '--preview-summary', packageSource], 'offline disclosure scope summary');
  if (!previewSummary.includes('WHOISleuth local MCP preview summary')
    || !previewSummary.includes('evidence-1 · saved_lookup')
    || !previewSummary.includes('Potential directed pairs: 0')
    || previewSummary.includes(packageSource)
    || previewSummary.includes('{"tool":')) {
    throw new TypeError('Installed disclosure scope summary did not remain local, human-readable and path-free.');
  }
  const sourceCache = path.join(temporaryRoot, 'empty-sslbl-cache.json');
  await writeFile(sourceCache, writeSourceCache({ source: 'sslbl', current: null, lastAttemptAt: '2026-08-01T00:00:00.000Z' }), { flag: 'wx', mode: 0o600 });
  const review = record(JSON.parse(await run(['view', packageSource, '--source-cache', sourceCache, '--json'], 'offline certificate edition review')), 'Certificate edition review');
  if (review.current !== null || review.change !== 'not_comparable') throw new TypeError('An empty SSLBL cache cannot establish certificate membership.');
  const batchText = await run(['certificate-editions', packageSource, '--source-cache', sourceCache, '--previous', sourceCache, '--json'], 'offline certificate edition batch review');
  const batch = record(JSON.parse(batchText), 'Certificate edition batch review');
  const [observation] = Array.isArray(batch.observations) ? batch.observations : [];
  if (batch.schema !== 'whoisleuth.cli.certificate-edition-batch-review' || batch.identifiers !== 'omitted' || batch.chronology !== 'unavailable'
    || record(observation, 'Batch observation').change !== 'unassessed' || batchText.includes(packageSource) || batchText.includes(sourceCache)) {
    throw new TypeError('Installed certificate edition batch review must stay unassessed without editions and keep identifiers and paths private.');
  }
  // A portable evidence export, in the browser-download format, reads and compares offline
  // through the installed command, and terminal browsing still refuses redirected output.
  const evidencePath = path.join(temporaryRoot, 'lookup-evidence.json');
  const evidenceText = await run(['export', packageSource], 'portable Lookup evidence export');
  const evidenceCopy = path.join(temporaryRoot, 'lookup-evidence-copy.json');
  await writeFile(evidencePath, evidenceText, { flag: 'wx', mode: 0o600 });
  await writeFile(evidenceCopy, evidenceText, { flag: 'wx', mode: 0o600 });
  const evidenceView = record(JSON.parse(await run(['view', evidencePath, '--json'], 'portable evidence view')), 'Installed evidence view');
  if (evidenceView.schema !== 'whoisleuth.cli.lookup-evidence-view' || record(evidenceView.replay, 'Installed evidence replay').target !== domain) {
    throw new TypeError('Installed evidence view did not read the portable export for its declared target.');
  }
  const evidenceDiff = record(JSON.parse(await run(['diff', evidencePath, evidenceCopy, '--json'], 'portable evidence comparison')), 'Installed evidence comparison');
  const evidenceCounts = record(record(evidenceDiff.comparison, 'Installed evidence comparison rows').counts, 'Installed evidence comparison counts');
  if (evidenceDiff.schema !== 'whoisleuth.cli.lookup-evidence-diff' || evidenceDiff.target !== domain || evidenceCounts.observedChanges !== 0) {
    throw new TypeError('Installed evidence comparison must report no observed change between identical exports.');
  }
  await run(['view', evidencePath, '--browse'], 'redirected evidence browsing', 2, /--browse requires interactive terminal input and output/u);
  const packageCreation = await run(['manifest', packageSource, packageOpaque,
    '--workflow', 'Evidence review', '--package', '--output', packageOutput], 'evidence package creation');
  if (packageCreation !== '') throw new TypeError('Binary package creation emitted terminal content.');
  const packageReview = record(JSON.parse(await run(
    ['verify-artifact', packageOutput, '--package', '--json', '--strict-exit'], 'evidence package verification')), 'Installed evidence package review');
  const packageDetails = record(packageReview.package, 'Installed evidence package details');
  const packageChecks = record(packageReview.checks, 'Installed evidence package checks');
  if (packageReview.state !== 'verified' || packageDetails.storageEffect !== 'none'
    || packageDetails.signatureTrust !== 'not_checked' || packageDetails.timestampAssurance !== 'not_checked'
    || packageChecks.contentIntegrity !== 'verified' || packageChecks.contentIntegrityScope !== 'manifest_and_files'
    || !Array.isArray(packageDetails.entries) || packageDetails.entries.length !== 2
    || record(packageDetails.entries[0], 'Installed package JSON').state !== 'admitted'
    || record(packageDetails.entries[1], 'Installed package binary').state !== 'opaque'
    || record(packageDetails.entries[1], 'Installed package binary').byteLength !== 4
    || packageDetails.entries.some(entry => record(entry, 'Installed package entry').imageDerivation !== null)) {
    throw new TypeError('Installed package round trip did not preserve file identity and separate assurance.');
  }
  const imageDeclaration = { method: 'png-regions-v1' as const,
    source: { digestSha256: `sha256:${'a'.repeat(64)}`, byteLength: 100 }, operations: ['redact', 'outline'] as const };
  const selectedImage = await buildInvestigationPackage({ workflow: 'Selected image', configurationDigestSha256: null,
    artifacts: [{ content: new Uint8Array([1, 2, 3]), mediaType: 'image/png', imageDerivation: imageDeclaration }],
  }, '2026-10-04T00:00:00.000Z', '2.6.0');
  const imageOutput = path.join(temporaryRoot, 'selected-image.zip');
  await writeFile(imageOutput, selectedImage.bytes, { flag: 'wx', mode: 0o600 });
  const imageReview = record(JSON.parse(await run(['verify-artifact', imageOutput, '--package', '--json', '--strict-exit'],
    'selected image derivation verification')), 'Selected image review');
  const imageEntries = record(imageReview.package, 'Selected image package').entries;
  const imageEntry = Array.isArray(imageEntries) && imageEntries.length === 1 ? record(imageEntries[0], 'Selected image entry') : null;
  if (imageReview.state !== 'verified' || imageEntry?.state !== 'opaque'
    || !isDeepStrictEqual(imageEntry.imageDerivation, imageDeclaration)) {
    throw new TypeError('Installed image review lost declared parent identity or required unselected parent bytes.');
  }
  const folderOutput = path.join(temporaryRoot, 'evidence-folder');
  const encryptedOutput = path.join(temporaryRoot, 'evidence.wlep');
  const packagePassphrase = path.join(temporaryRoot, 'package-passphrase.txt');
  await writeFile(packagePassphrase, 'selected package fixture passphrase\n', { flag: 'wx', mode: 0o600 });
  const encryptedCreation = await run(['manifest', packageSource, packageOpaque,
    '--workflow', 'Evidence review', '--package', '--passphrase-file', packagePassphrase, '--output', encryptedOutput], 'encrypted evidence package creation');
  const encryptedReview = record(JSON.parse(await run(
    ['verify-artifact', encryptedOutput, '--package', '--passphrase-file', packagePassphrase, '--json', '--strict-exit'], 'encrypted evidence package verification')), 'Installed encrypted package review');
  if (encryptedCreation !== '' || encryptedReview.state !== 'verified'
    || record(encryptedReview.checks, 'Encrypted package checks').authenticatedEncryption !== 'verified'
    || JSON.stringify(record(encryptedReview.package, 'Encrypted package details').entries) !== JSON.stringify(packageDetails.entries)
    || JSON.stringify(encryptedReview).includes('selected package fixture passphrase')) {
    throw new TypeError('Installed encrypted package round trip did not authenticate unchanged files privately.');
  }
  await run(['verify-artifact', encryptedOutput, '--package', '--json'],
    'encrypted evidence package locked refusal', 3, /^Artefact verification failed: [^\r\n]+\n$/u);
  const folderManifest = record(JSON.parse(await run(['manifest', packageSource, packageOpaque,
    '--workflow', 'Evidence review', '--folder', folderOutput, '--json'], 'evidence folder creation')), 'Installed folder manifest');
  const folderReview = record(JSON.parse(await run(
    ['verify-artifact', '--folder', folderOutput, '--json', '--strict-exit'], 'evidence folder verification')), 'Installed folder verification');
  const folderDetails = record(folderReview.package, 'Installed folder details');
  const folderBytes = await readBoundedRegularFileWithin(folderOutput, 'artifacts/artifact-2', { maximumBytes: 4, expectedBytes: 4, label: 'Installed folder binary' });
  if (folderManifest.schema !== 'whoisleuth.investigation-manifest' || folderReview.state !== 'verified'
    || JSON.stringify(folderDetails.entries) !== JSON.stringify(packageDetails.entries)
    || !folderBytes.equals(Buffer.from([0, 255, 128, 1]))
    || !Array.isArray(folderReview.limitations) || !folderReview.limitations.some(value => typeof value === 'string' && value.includes('not filesystem metadata'))) {
    throw new TypeError('Installed folder output did not preserve exact files and separate container identity.');
  }
  const bagItZip = path.join(temporaryRoot, 'bagit.zip'), bagItFolder = path.join(temporaryRoot, 'bagit-folder');
  if (await run(['manifest', packageSource, packageOpaque, '--workflow', 'Evidence review',
    '--bagit', '--package', '--output', bagItZip], 'BagIt ZIP creation') !== '') throw new TypeError('BagIt creation emitted terminal binary content.');
  await run(['manifest', packageSource, packageOpaque, '--workflow', 'Evidence review',
    '--bagit', '--folder', bagItFolder, '--quiet'], 'BagIt folder creation');
  for (const [label, selection] of [['ZIP', [bagItZip, '--package']], ['folder', ['--folder', bagItFolder]]] as const) {
    const reviewed = record(JSON.parse(await run(['verify-artifact', ...selection,
      '--bagit', '--json', '--strict-exit'], `BagIt ${label} verification`)), 'Installed BagIt review');
    const bag = record(reviewed.bagit, 'Installed BagIt details');
    if (reviewed.state !== 'integrity_valid' || bag.state !== 'valid' || bag.checksumsVerified !== true || bag.complete !== true
      || !Array.isArray(bag.entries) || bag.entries.length !== 2 || record(bag.entries[1], 'BagIt binary').byteLength !== 4
      || record(reviewed.checks, 'BagIt checks').authenticatedEncryption !== 'not_applicable'
      || JSON.stringify(reviewed).includes('package-source')) throw new TypeError('Installed BagIt verification did not preserve bounded, redacted integrity semantics.');
  }
  const bagItBytes = await readBoundedRegularFileWithin(bagItFolder, 'data/artifact-2', { maximumBytes: 4, expectedBytes: 4, label: 'Installed BagIt binary' });
  if (!bagItBytes.equals(Buffer.from([0, 255, 128, 1]))) throw new TypeError('Installed BagIt output changed selected file bytes.');
  await rm(path.join(bagItFolder, 'data/artifact-2'));
  const missingBag = record(JSON.parse(await run(['verify-artifact', '--folder', bagItFolder,
    '--bagit', '--json', '--strict-exit'], 'BagIt incomplete verification', 4)), 'Installed incomplete BagIt review');
  if (missingBag.state !== 'partial' || record(missingBag.bagit, 'Incomplete BagIt details').state !== 'incomplete') throw new TypeError('Installed BagIt verification concealed an absent original.');
  const originalManifestBytes = await readBoundedRegularFileWithin(folderOutput, 'manifest.json', {
    maximumBytes: 512 * 1024, minimumBytes: 1, label: 'Installed folder manifest',
  });
  const refusal = await run(['manifest', packageSource, '--workflow', 'Evidence review', '--folder', folderOutput, '--quiet'],
    'evidence folder replacement refusal', 2, /^Usage error: [^\r\n]+\n$/u);
  const preservedManifestBytes = await readBoundedRegularFileWithin(folderOutput, 'manifest.json', {
    maximumBytes: 512 * 1024, minimumBytes: 1, label: 'Installed folder manifest',
  });
  if (refusal !== '' || !preservedManifestBytes.equals(originalManifestBytes)) throw new TypeError('Folder replacement refusal changed the existing manifest or emitted success output.');

  const indicatorSource = path.join(temporaryRoot, 'retained-indicators.json');
  const indicatorBytes = await readBoundedRegularFileWithin(repositoryRoot, 'test/fixtures/extracted-domain-lifecycle/managed-indicator-set-v1.json', {
    maximumBytes: 4 * 1024 * 1024, minimumBytes: 1, label: 'Managed indicator fixture',
  });
  await writeFile(indicatorSource, indicatorBytes, { flag: 'wx', mode: 0o600 });
  const indicators = record(JSON.parse(await run(['indicator-set', 'inspect', indicatorSource, '--json'], 'managed indicator inspection')), 'Managed indicator manifest');
  const indicatorVerification = record(JSON.parse(await run(['verify-artifact', indicatorSource, '--json', '--strict-exit'], 'managed indicator verification')), 'Managed indicator verification');
  if (indicatorVerification.state !== 'verified' || indicators.schema !== 'whoisleuth.managed-indicator-set'
    || !Array.isArray(indicators.entries) || indicators.entries.length !== 1) throw new TypeError('Installed indicator manifest did not verify independently.');
  const changed = JSON.parse(indicatorBytes.toString('utf8'));
  changed.integrity.digestSha256 = 'sha256:' + '0'.repeat(64);
  for (const [kind, body, diagnostic, flags] of [
    ['truncated', '{"private":', /invalid JSON/u, []],
    ['duplicate', '{"private":1,"private":2}', /duplicate JSON key/u, ['--json']],
    ['unsupported', '{"schema":"private","version":999}', /unsupported schema or version/u, []],
    ['altered', JSON.stringify(changed), /integrity check failed/u, ['--json', '--strict-exit']],
  ] as const) {
    const file = path.join(temporaryRoot, 'private-' + kind + '.json');
    await writeFile(file, body, { flag: 'wx', mode: 0o600 });
    const expected = new RegExp('^Artefact verification failed: (?!.*(?:private|sha256|[\\\\/]))[^\\r\\n]*'
      + diagnostic.source + '[^\\r\\n]*\\n$', 'u');
    const output = await run(['verify-artifact', file, ...flags], 'offline ' + kind + ' verification refusal', 3, expected);
    if (output !== '') throw new Error('A rejected artefact produced a verification report.');
  }
  const retained = record(indicators.entries[0], 'Retained indicator');
  const indicatorStix = record(JSON.parse(await run(['indicator-set', 'stix', indicatorSource], 'managed indicator STIX export')), 'Managed STIX bundle');
  const indicatorMisp = record(record(JSON.parse(await run(['indicator-set', 'misp', indicatorSource], 'managed indicator MISP export')), 'Managed MISP export').Event, 'Managed MISP event');
  if (!Array.isArray(indicatorStix.objects) || !indicatorStix.objects.some(value => {
    const object = record(value, 'Managed STIX object');
    return object.id === `indicator--${retained.id}` && object.valid_until === retained.expiresAt && object.revoked === false;
  }) || !Array.isArray(indicatorMisp.Attribute) || record(indicatorMisp.Attribute[0], 'Managed attribute').uuid !== retained.id
    || record(indicatorMisp.Attribute[0], 'Managed attribute').deleted !== false) throw new TypeError('Installed native exports changed retained indicator identity or expiry semantics.');
  const indicatorPlan = path.join(temporaryRoot, 'indicator-plan.json');
  await writeFile(indicatorPlan, JSON.stringify({ name: 'Selected indicators', basis: 'Reviewed fixture',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(), selectedDomains: ['selected.example.test'],
    rows: [{ domain: 'selected.example.test', availability: 'registered', risk: 80, analystDisposition: 'suspicious', profileContext: { sourceState: 'ready' } }],
  }), { flag: 'wx', mode: 0o600 });
  const createdIndicators = record(JSON.parse(await run(['indicator-set', 'revise', indicatorPlan, '--json'], 'managed indicator creation')), 'Created indicator manifest');
  if (createdIndicators.revision !== 1 || !Array.isArray(createdIndicators.entries) || createdIndicators.entries.length !== 1
    || record(createdIndicators.entries[0], 'Created indicator').domain !== 'selected.example.test') throw new TypeError('Installed indicator revision did not use the selected eligible input.');

  const earlierRules = path.join(temporaryRoot, 'earlier-rules.txt');
  const proposedRules = path.join(temporaryRoot, 'proposed-rules.txt');
  const inventory = path.join(temporaryRoot, 'dns-rule-inventory.json');
  await writeFile(earlierRules, 'address=/old.example.test/0.0.0.0\n', { flag: 'wx', mode: 0o600 });
  await writeFile(proposedRules, 'address=/new.example.test/0.0.0.0\n', { flag: 'wx', mode: 0o600 });
  await writeFile(inventory, JSON.stringify(['status.old.example.test', 'new.example.test'].map(hostname => ({ hostname, role: 'Synthetic service' }))), { flag: 'wx', mode: 0o600 });
  const impact = record(JSON.parse(await run(['indicator-set', 'impact', proposedRules, '--previous', earlierRules, '--inventory', inventory, '--json'], 'offline DNS rule coverage change')), 'Rule impact delta');
  if (!Array.isArray(impact.newlyCovered) || impact.newlyCovered.length !== 1 || record(impact.newlyCovered[0], 'Added coverage').hostname !== 'new.example.test'
    || !Array.isArray(impact.noLongerCovered) || impact.noLongerCovered.length !== 1 || record(impact.noLongerCovered[0], 'Removed coverage').hostname !== 'status.old.example.test') {
    throw new TypeError('Installed rule impact comparison did not preserve the direction and scope of both changes.');
  }
}
