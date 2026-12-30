import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { requireJsonRecord as record, boundedUnpaddedText as boundedString } from './maintainer-tool-helpers.mts';
import type { RunInstalledCli } from './installed-cli-check.mts';
import { CLI_COMMANDS } from '../cli/command-reference.mts';
import { selectedDkimExample } from '../fixtures/dkim-verification-example.mts';

/** Installed discovery, help and planning checks; no collection is performed. */
export async function checkInstalledCliDiscovery(temporaryRoot: string, packageVersion: string, run: RunInstalledCli): Promise<void> {
  const help = await run(['--help'], 'help');
  if (!help.startsWith(`WHOISleuth CLI ${packageVersion} · help · offline\n`)
    || !help.includes('Fast lookup is the default; deep collection')
    || !help.includes('Run whoisleuth alone in a terminal for the launcher')
    || !help.includes('asks before collecting')
    || !help.includes('Network commands and bare targets collect without a confirmation prompt.')
    || !/^  lookup\s+[^\n]+\[network unless --plan\]$/mu.test(help)
    || !/^  doctor\s+[^\n]+\[offline unless --network\]$/mu.test(help)
    || !help.includes('For registry-scaffold, --profile selects a fixture; --config is not accepted.')) {
    throw new TypeError('Installed CLI help contract failed.');
  }
  const zeroArgumentHelp = await run([], 'zero-argument redirected help');
  if (zeroArgumentHelp !== help) throw new TypeError('Installed CLI zero-argument redirected invocation did not preserve static help.');
  const shortHelp = await run(['-h'], 'short help');
  if (shortHelp !== help) throw new TypeError('Installed CLI short help alias did not preserve static help.');
  const version = await run(['--version'], 'version');
  if (version !== `${packageVersion}\n`) throw new TypeError('Installed CLI version does not match the generated package manifest.');
  const shortVersion = await run(['-V'], 'short version');
  if (shortVersion !== version) throw new TypeError('Installed CLI short version alias did not preserve the package version.');
  const doctor = await run(['doctor', '--json'], 'doctor');
  const doctorDocument = record(JSON.parse(doctor), 'Installed doctor output');
  if (doctorDocument.schema !== 'whoisleuth.cli.doctor' || doctorDocument.networkRequested !== false) {
    throw new TypeError('Installed offline doctor command returned the wrong contract.');
  }
  const upgrade = record(JSON.parse(await run(['doctor', '--upgrade-from', '2.14.0', '--json'], 'upgrade report')), 'Installed upgrade report');
  if (upgrade.schema !== 'whoisleuth.cli.upgrade-report' || upgrade.version !== 1 || upgrade.previousRelease !== '2.14.0'
    || upgrade.installedRelease !== packageVersion || !Array.isArray(upgrade.changes) || !upgrade.changes.length) {
    throw new TypeError('Installed upgrade report returned the wrong contract.');
  }
  const upgradeText = await run(['doctor', '--upgrade-from', '2.14.0'], 'upgrade report text');
  if (!upgrade.changes.every(item => upgradeText.includes(boundedString(record(item, 'Installed upgrade change').title, 'Installed upgrade change title', 200)))) {
    throw new TypeError('Installed upgrade report text left out a change.');
  }
  if (await run(['doctor', '--upgrade-from', '2.14.0', '--network'], 'upgrade report refuses diagnostics', 2, /--upgrade-from cannot be combined with --network/u)
    || await run(['doctor', '--upgrade-from', '2.13.0'], 'upgrade report refuses other releases', 2, /--upgrade-from requires 2\.14\.0/u)) {
    throw new TypeError('Installed upgrade report wrote output for a refused request.');
  }
  const commands = await run(['commands', '--json'], 'commands');
  const commandCatalogue = record(JSON.parse(commands), 'Installed command catalogue');
  if (commandCatalogue.schema !== 'whoisleuth.cli.command-catalogue'
    || commandCatalogue.version !== 1
    || !Array.isArray(commandCatalogue.commands)
    || Object.keys(commandCatalogue).sort().join(',') !== 'commands,packageVersion,schema,version') {
    throw new TypeError('Installed command catalogue returned the wrong contract.');
  }
  const lookupPlan = await run(['lookup', 'example.test', '--deep', '--plan', '--json'], 'lookup plan');
  const lookupPlanDocument = record(JSON.parse(lookupPlan), 'Installed Lookup plan');
  if (lookupPlanDocument.schema !== 'whoisleuth.cli.lookup-plan'
    || record(lookupPlanDocument.planning, 'Installed Lookup plan collection').networkRequestsMade !== false) {
    throw new TypeError('Installed offline Lookup plan returned the wrong contract.');
  }
  const directLookupPlan = await run(['example.test', '--deep', '--plan', '--json'], 'direct Lookup plan');
  const directLookupPlanDocument = record(JSON.parse(directLookupPlan), 'Installed direct Lookup plan');
  if (directLookupPlanDocument.schema !== 'whoisleuth.cli.lookup-plan'
    || record(directLookupPlanDocument.planning, 'Installed direct Lookup plan collection').networkRequestsMade !== false
    || record(directLookupPlanDocument.target, 'Installed direct Lookup target').query !== record(lookupPlanDocument.target, 'Installed Lookup target').query
    || directLookupPlanDocument.mode !== lookupPlanDocument.mode) {
    throw new TypeError('Installed direct target did not preserve the offline Lookup plan contract.');
  }
  const selectedUrlPlan = await run(['lookup', 'https://portal.example.test/review?item=private-example#local-fragment',
    '--deep', '--exact-url', '--plan', '--json'], 'selected URL plan');
  const selectedUrlPlanDocument = record(JSON.parse(selectedUrlPlan), 'Installed selected URL plan');
  if (selectedUrlPlanDocument.schema !== 'whoisleuth.cli.lookup-plan'
    || record(selectedUrlPlanDocument.target, 'Installed selected URL target').query !== 'portal.example.test'
    || record(selectedUrlPlanDocument.planning, 'Installed selected URL planning').networkRequestsMade !== false
    || !selectedUrlPlan.includes('selected URL path and query')
    || /private-example|local-fragment|\/review/u.test(selectedUrlPlan)) {
    throw new TypeError('Installed selected URL plan did not preserve its offline disclosure boundary.');
  }
  const completionChecks = [
    ['bash', '-F _whoisleuth_completion whoisleuth', '--palette', '--save-lookup'],
    ['zsh', '#compdef whoisleuth', '--palette', '--save-lookup'],
    ['fish', 'complete -c whoisleuth', '-l palette', '-l save-lookup'],
    ['powershell', 'Register-ArgumentCompleter -Native -CommandName whoisleuth', '--palette', '--save-lookup'],
  ] as const;
  for (const [shell, marker, paletteMarker, saveLookupMarker] of completionChecks) {
    const completion = await run(['completion', shell], `${shell} completion`);
    if (!completion.includes(marker) || !completion.includes(paletteMarker) || !completion.includes(saveLookupMarker)) {
      throw new TypeError(`Installed ${shell} completion command returned the wrong script.`);
    }
  }
  const manual = await run(['manual'], 'manual');
  if (!manual.startsWith('.TH WHOISLEUTH 1')
    || !manual.includes('.SS diff')
    || !manual.includes('\\-\\-save\\-lookup')
    || !manual.includes('--palette')) {
    throw new TypeError('Installed CLI manual command returned the wrong document.');
  }
  const report = path.join(temporaryRoot, 'manual.1');
  await writeFile(report, 'keep', { flag: 'wx', mode: 0o600 });
  if (await run(['manual', '--output', report, '--force', '--recover-output'], 'unattended save recovery', 2, /--recover-output.*terminal/u)
    || await readFile(report, 'utf8') !== 'keep') throw new TypeError('Unattended save recovery must refuse before writing.');
  const registrySupport = await run(['registry-support', 'example.test', '--json'], 'registry-support');
  const registryDocument = record(JSON.parse(registrySupport), 'Installed registry-support output');
  if (registryDocument.schema !== 'whoisleuth.cli.registry-support') throw new TypeError('Installed offline registry-support command returned the wrong schema.');
  const registrarRoutes = record(JSON.parse(await run(['registrar-route', '--json'], 'registrar-route')), 'Installed registrar-route output');
  const routeCatalogue = record(registrarRoutes.catalogue, 'Installed registrar-route catalogue');
  if (registrarRoutes.schema !== 'whoisleuth.cli.registrar-route' || !Array.isArray(routeCatalogue.entries) || routeCatalogue.entries.length === 0) {
    throw new TypeError('Installed offline registrar-route command returned the wrong document.');
  }
  const discovery = await run([
    'discover',
    'example.test',
    '--families',
    'character_omission',
    '--tlds',
    'test',
    '--json',
  ], 'discover');
  const discoveryDocument = record(JSON.parse(discovery), 'Installed discover output');
  if (discoveryDocument.schema !== 'whoisleuth.cli.discover') throw new TypeError('Installed offline discover command returned the wrong schema.');
  if (!Array.isArray(discoveryDocument.candidates) || discoveryDocument.candidates.length === 0) {
    throw new TypeError('Installed offline discover command returned no candidates.');
  }
  const discoveryScanHelp = await run(['discover-scan', '--help'], 'discover-scan network disclosure');
  if (!discoveryScanHelp.includes('whoisleuth discover-scan') || !discoveryScanHelp.includes('This command performs network collection.')) {
    throw new TypeError('Installed discover-scan help did not preserve its explicit network boundary.');
  }
  const invalidSourceCache = path.join(temporaryRoot, 'source-cache.json');
  await writeFile(invalidSourceCache, '{}\n', { mode: 0o600 });
  await run(['sources', 'sync', 'kev', invalidSourceCache], 'source sync invalid cache rejected', 2, /existing file.*not a valid source cache/u);
  await run(['sources', 'sync', 'sslbl', invalidSourceCache], 'retired source sync refused', 4, /historical only.*no file was changed/iu);
  await run(['lookup', 'example.test', '--deep', '--source-cache', invalidSourceCache], 'Lookup invalid source cache rejected', 2, /No collection was started/u);
  if (await readFile(invalidSourceCache, 'utf8') !== '{}\n') throw new TypeError('Installed source sync overwrote a file it did not own.');
  const mailHeaderFixture = path.join(temporaryRoot, 'message.eml');
  await writeFile(mailHeaderFixture, [
    'Authentication-Results: mx.example.test; spf=pass; dkim=pass; dmarc=pass',
    'From: private-person@example.test',
    'Subject: private subject',
    '',
    'private body',
  ].join('\r\n'), { encoding: 'utf8', mode: 0o600 });
  const mailHeaderReview = record(JSON.parse(await run(
    ['mail-headers', mailHeaderFixture, '--json'],
    'mail-header review',
  )), 'Installed mail-header review');
  const mailHeaderProvenance = record(mailHeaderReview.provenance, 'Installed mail-header provenance');
  if (mailHeaderReview.schema !== 'whoisleuth.cli.mail-header-review'
    || mailHeaderProvenance.bodyRetained !== false
    || mailHeaderProvenance.attachmentsRetained !== false
    || mailHeaderProvenance.localPartsRetained !== false
    || JSON.stringify(mailHeaderReview).includes('private-person')
    || JSON.stringify(mailHeaderReview).includes('private subject')
    || JSON.stringify(mailHeaderReview).includes('private body')) {
    throw new TypeError('Installed offline mail-header review did not preserve its privacy boundary.');
  }
  const { message: dkimMessage, key: dkimKey } = selectedDkimExample();
  const dkimMessagePath = path.join(temporaryRoot, 'signed-message.eml');
  const dkimKeyPath = path.join(temporaryRoot, 'selected-public-key.json');
  await writeFile(dkimMessagePath, dkimMessage, { mode: 0o600 });
  await writeFile(dkimKeyPath, dkimKey, { mode: 0o600 });
  const dkim = await run(['verify-dkim', dkimMessagePath, dkimKeyPath, '--json', '--strict-exit'], 'offline DKIM verification');
  if (record(JSON.parse(dkim), 'Installed DKIM result').state !== 'matches_supplied_key'
    || /confidential|local@|supplied.*bytes|publicKeySpkiBase64/u.test(dkim)) {
    throw new TypeError('Installed offline DKIM verification did not match the supplied evidence or preserve its privacy boundary.');
  }
  const catalogueCommands = commandCatalogue.commands.map((entry, index) => boundedString(
    record(entry, `Installed command catalogue entry ${index + 1}`).command,
    `Installed command catalogue entry ${index + 1} command`,
    80,
  ));
  if (catalogueCommands.length !== CLI_COMMANDS.length
    || catalogueCommands.some((command, index) => command !== CLI_COMMANDS[index])) {
    throw new TypeError('Installed command catalogue must match the canonical command registry and order.');
  }
  for (const [index, entry] of commandCatalogue.commands.entries()) {
    if (Object.keys(record(entry, `Installed command catalogue entry ${index + 1}`)).sort().join(',')
      !== 'boundary,collection,command,description,example,usage') {
      throw new TypeError(`Installed command catalogue entry ${index + 1} has an unsupported shape.`);
    }
  }
  for (const command of catalogueCommands) {
    const commandHelp = await run([command, '--help'], `${command} help`);
    if (!commandHelp.includes(`whoisleuth ${command}`)) {
      throw new TypeError(`Installed ${command} help did not preserve its command contract.`);
    }
  }
}
