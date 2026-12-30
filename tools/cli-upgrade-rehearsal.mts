import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_UPGRADE_SOURCE_RELEASES } from '../packages/contracts/cli-doctor.mts';
import { cliContractRecordPath, RELEASE_FIXTURES_PATH } from './release-version-contract.mts';
import { withRehearsalCheckout } from './hosted-browser-workspace.mts';
import { readBoundedStableRegularFileSync } from './maintainer-tool-helpers.mts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const doctor = 'packages/contracts/cli-doctor.mts';
const contracts = 'tools/cli-public-contract.mts';

export function rehearsalVersions(current: string) {
  const match = /^3\.(\d+)\.\d+$/u.exec(current);
  if (!match || !Number.isSafeInteger(Number(match[1]) + 2)) {
    throw new Error('Start from a final 3.x version.');
  }
  return [current, '3.' + (Number(match[1]) + 1) + '.0', '3.' + (Number(match[1]) + 2) + '.0'] as const;
}

/** Transform a unique declaration in the private copy. Never guess at a changed layout. */
export function replaceOnce(text: string, marker: string, replacement: string) {
  const parts = text.split(marker);
  if (!marker || parts.length !== 2) throw new Error('The rehearsal input no longer has the expected single declaration.');
  return parts.join(replacement);
}

function rehearse(root: string, install: boolean) {
  const read = (file: string) => readBoundedStableRegularFileSync(
    path.join(root, file), 8 * 1024 * 1024, file,
  ).toString('utf8');
  const write = (file: string, text: string) => writeFileSync(path.join(root, file), text, { encoding: 'utf8' });
  function run(args: string[], refusal?: string) {
    const child = spawnSync(process.execPath, args, {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      // A rehearsal must never produce or consume a workflow's deliverable.
      env: { ...process.env, WHOISLEUTH_CLI_HANDOFF: '', WHOISLEUTH_CLI_SHA256: '', GITHUB_OUTPUT: '' },
      maxBuffer: 1024 * 1024, timeout: install ? 1_200_000 : 180_000,
    });
    if (child.error) throw child.error;
    if (refusal ? child.status !== 2 || !child.stderr.includes(refusal) : child.status !== 0) {
      throw new Error(args.join(' ') + ': unexpected rehearsal result. ' + child.stderr.slice(0, 800));
    }
    return child.stdout;
  }

  const manifest = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  const releases = rehearsalVersions(manifest.version);
  if (lock.version !== releases[0] || lock.packages[''].version !== releases[0]) {
    throw new Error('Start with matching package and lockfile versions.');
  }
  const known = [...CLI_UPGRADE_SOURCE_RELEASES] as string[];
  function setSources(sources: string[]) {
    const prefix = 'export const CLI_UPGRADE_SOURCE_RELEASES = Object.freeze(';
    const source = read(doctor);
    const line = source.split('\n').find(value => value.startsWith(prefix));
    if (!line || !line.endsWith(' as const);')) throw new Error('Review the doctor source list.');
    write(doctor, replaceOnce(source, line, prefix + JSON.stringify(sources) + ' as const);'));
  }
  for (const release of releases) {
    if (release !== releases[0]) {
      manifest.version = lock.version = lock.packages[''].version = release;
      write('package.json', JSON.stringify(manifest, null, 2) + '\n');
      write('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
      known.push(release);
      setSources(known);
      run([contracts, '--release'], 'Record it with');
      run([contracts, '--record']);
      const text = read(path.join(RELEASE_FIXTURES_PATH, cliContractRecordPath(release)));
      const hash = createHash('sha256').update(text).digest('hex');
      const marker = 'const RECORDED: Readonly<Record<string, string>> = {';
      write(contracts, replaceOnce(read(contracts), marker, marker + "\n  '" + release + "': '" + hash + "',"));
    }
    const report = run([contracts, '--release']).trim();
    const checks = [];
    for (const previous of known) {
      const upgrade = JSON.parse(run(['bin/whoisleuth.mts', 'doctor', '--upgrade-from', previous, '--json']));
      if (upgrade.previousRelease !== previous || upgrade.installedRelease !== release) {
        throw new Error('The upgrade report lost its source or destination release.');
      }
      checks.push(previous);
    }
    let installed = '';
    if (install) {
      const result = JSON.parse(run(['tools/cli-package.mts', '--json']));
      if (result.publicationEnabled !== false || result.packageVersion !== release ||
        !Array.isArray(result.installedChecks) || !result.installedChecks.length) {
        throw new Error('Private installation did not verify the simulated version.');
      }
      installed = ' Installed checks: ' + result.installedChecks.length + '. '
        + result.packedEntryCount + ' entries, ' + result.packedBytes + ' packed and ' + result.unpackedBytes + ' unpacked bytes.';
    }
    console.log(release + ' from ' + checks.join(', ') + ': ' + report + installed);
  }
  // A later record must not let an intermediate addition disappear.
  setSources(known.filter(release => release !== releases[1]));
  run([contracts, '--release'], releases[1] + ': doctor: --upgrade-from');
  console.log('Refused both unrecorded additions and the loss of ' + releases[1] + ' support.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== '--install')) throw new Error('Use --install or no arguments.');
  await withRehearsalCheckout(ROOT, root => rehearse(root, args[0] === '--install'));
}
