import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  MAX_RELEASE_VERSION_LENGTH,
  MAX_RELEASE_DERIVED_REPORTS,
  RELEASE_IDENTITY_PATHS,
  RELEASE_VERSION_CHECK_SCHEMA,
  RELEASE_VERSION_CHECK_VERSION,
  assertReleaseVersionDerivedCasePack,
  assertTaggedCliRecords,
  buildReleaseVersionReport,
  formatReleaseVersionReport,
  inspectReleaseVersionIdentity,
  inspectReleaseVersionDerivedOutputs,
  inspectPublicCompatibilityVersion,
  selectPublicCompatibilityVersion,
  main,
  normalizeSemanticVersion,
  parseArguments,
} from '../tools/release-version-check.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { WHOISLEUTH_APPLICATION_VERSION } from '../lib/application-version.mts';
import { buildCaseSupportedContractBaseline } from '../packages/contracts/case-supported-contract-baseline.mts';
import { CASE_SUPPORTED_CONTRACT_BASELINE_PATH } from '../tools/case-supported-contract-baseline.mts';
import { releasePreparationCommands, runReleasePreparation } from '../tools/prepare-release.mts';
import { npmInvocation } from '../tools/maintainer-tool-helpers.mts';
import { checkCliPackage } from '../tools/cli-package.mts';

function capture() {
  let value = '';
  return { stream: { write(chunk: unknown) { value += String(chunk); return true; } }, value: () => value };
}

function manifests(version = '1.5.0') {
  return {
    packageManifest: { name: 'whoisleuth', version, private: true },
    lockfile: {
      name: 'whoisleuth',
      version,
      packages: { '': { name: 'whoisleuth', version } },
    },
  };
}

function git(repositoryRoot: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgSign=false', ...args], {
    cwd: repositoryRoot, stdio: 'ignore', timeout: 10_000,
  });
}

/** Write a file of a disposable repository, with its folders. */
async function put(repositoryRoot: string, file: string, contents: string): Promise<void> {
  await mkdir(path.dirname(path.join(repositoryRoot, file)), { recursive: true });
  await writeFile(path.join(repositoryRoot, file), contents);
}
/** The CLI record that a release from 3.0.0 on has to hold. */
const recordFile = (release: string) => `test/fixtures/cli-release-${release}/contract.json`;
const putRecord = (repositoryRoot: string, release: string, contents = `{"release":"${release}"}\n`) => put(repositoryRoot, recordFile(release), contents);
function commit(repositoryRoot: string, message: string, ...tags: string[]): void {
  git(repositoryRoot, 'add', '--all');
  git(repositoryRoot, 'commit', '--quiet', '--allow-empty', '-m', message);
  for (const tag of tags) git(repositoryRoot, 'tag', tag);
}
async function putManifests(repositoryRoot: string, version: string): Promise<void> {
  const { packageManifest, lockfile } = manifests(version);
  await put(repositoryRoot, 'package.json', JSON.stringify(packageManifest));
  await put(repositoryRoot, 'package-lock.json', JSON.stringify(lockfile));
}
/** A repository with everything that the release check reads, committed and tagged. It has no installed packages. */
async function releaseRepository(name: string, version: string, ...tags: string[]): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), `whoisleuth-${name}-`));
  await putManifests(directory, version);
  await put(directory, CASE_SUPPORTED_CONTRACT_BASELINE_PATH, JSON.stringify(buildCaseSupportedContractBaseline()));
  await put(directory, 'cli/runtime.mts', 'export const value = 1;\n');
  git(directory, 'init', '--quiet');
  git(directory, 'config', 'user.name', 'Release fixture');
  git(directory, 'config', 'user.email', 'release@example.test');
  commit(directory, 'Retain release fixture', ...tags);
  return directory;
}

describe('release semantic-version validation', () => {
  test('disposable release commits and tags do not invoke inherited signing configuration', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-release-signing-'));
    try {
      git(directory, 'init', '--quiet');
      git(directory, 'config', 'user.name', 'Release fixture');
      git(directory, 'config', 'user.email', 'release@example.test');
      git(directory, 'config', 'commit.gpgsign', 'true');
      git(directory, 'config', 'tag.gpgSign', 'true');
      git(directory, 'config', 'gpg.program', path.join(directory, 'must-not-run'));
      await writeFile(path.join(directory, 'fixture.txt'), 'Release fixture');
      git(directory, 'add', 'fixture.txt');
      git(directory, 'commit', '--quiet', '-m', 'Retain fixture');
      git(directory, 'tag', 'v4.1.0');
      assert.equal(execFileSync('git', ['cat-file', '-t', 'v4.1.0'], { cwd: directory, encoding: 'utf8' }).trim(), 'commit');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  test('prepares approved versions through existing writers without tags or dependency scripts', () => {
    const commands = releasePreparationCommands('4.1.1', '4.1.0');
    const [npm, prefix] = npmInvocation([]);
    assert.deepEqual(commands[0], [npm, ...prefix, 'version', '4.1.1', '--no-git-tag-version', '--ignore-scripts']);
    assert.deepEqual(commands.slice(1), [
      [process.execPath, 'tools/public-product-catalogue.mts', '--write'],
      [process.execPath, 'tools/evidence-storage-measurement.mts', '--write'],
      [process.execPath, 'tools/release-version-check.mts'],
    ]);
    assert.deepEqual(releasePreparationCommands('4.1.1', '4.1.1'), commands.slice(1));
    assert.throws(() => releasePreparationCommands('--force', '4.1.0'));
  });
  test('accepts stable, prerelease, and build semantic versions', () => {
    for (const version of ['0.1.0', '1.5.0', '2.0.0-rc.1', '2.0.0-rc.1+build.42']) {
      assert.equal(normalizeSemanticVersion(version), version);
    }
  });

  test('stops at a failed preparation phase and resumes an already updated version without another bump', () => {
    for (let failedPhase = 0; failedPhase < releasePreparationCommands('4.1.1', '4.1.0').length; failedPhase++) {
      const stderr = capture();
      let current = '4.1.0';
      const executed: string[][] = [];
      assert.equal(runReleasePreparation('4.1.1', current, (command, args) => {
        executed.push([command, ...args]);
        if (executed.length - 1 === failedPhase) return { status: 1 };
        if (args.includes('version')) current = args[args.indexOf('version') + 1]!;
        return { status: 0 };
      }, stderr.stream), 2);
      assert.equal(executed.length, failedPhase + 1);
      assert.equal(current, failedPhase === 0 ? '4.1.0' : '4.1.1');
      assert.match(stderr.value(), /Earlier edits remain/u);
      assert.match(stderr.value(), /rerun npm run release:prepare -- 4\.1\.1/u);
      const resumed: string[][] = [];
      assert.equal(runReleasePreparation('4.1.1', current, (command, args) => {
        resumed.push([command, ...args]);
        return { status: 0 };
      }, stderr.stream), 0);
      assert.equal(resumed.filter(command => command.includes('version')).length, failedPhase === 0 ? 1 : 0);
      assert.deepEqual(resumed.slice(-3).map(command => command.slice(1)), [
        ['tools/public-product-catalogue.mts', '--write'], ['tools/evidence-storage-measurement.mts', '--write'], ['tools/release-version-check.mts'],
      ]);
    }
    const stderr = capture();
    let attempts = 0;
    assert.throws(() => runReleasePreparation('4.1.1', '4.1.0', () => {
      attempts += 1;
      return { status: null, error: new Error('fixture execution failed') };
    }, stderr.stream), /fixture execution failed/u);
    assert.equal(attempts, 1);
    assert.match(stderr.value(), /Earlier edits remain/u);
  });

  test('rejects prefixes, whitespace, missing components, leading zeroes, and invalid identifiers', () => {
    for (const version of [
      'v1.5.0',
      ' 1.5.0',
      '1.5',
      '1.05.0',
      '1.5.0-01',
      '1.5.0-',
      '1.5.0+',
      '1.5.0+bad/value',
      '1.5.0++build',
      '1'.repeat(MAX_RELEASE_VERSION_LENGTH + 1),
    ]) {
      assert.throws(() => normalizeSemanticVersion(version), /Release/);
    }
  });
});

describe('release manifest lockstep', () => {
  test('returns a bounded report without publishing or tagging', () => {
    const { packageManifest, lockfile } = manifests();
    const report = buildReleaseVersionReport(packageManifest, lockfile);
    assert.deepEqual(report, {
      schema: RELEASE_VERSION_CHECK_SCHEMA,
      version: RELEASE_VERSION_CHECK_VERSION,
      releaseVersion: '1.5.0',
      expectedTag: 'v1.5.0',
      packagePublishing: 'disabled',
      manifestLockstep: true,
      releaseIdentity: {
        state: 'unreleased',
        checkedPaths: RELEASE_IDENTITY_PATHS.length,
      },
    });
    assert.match(formatReleaseVersionReport(report), /Expected tag: v1\.5\.0/);
    assert.match(formatReleaseVersionReport(report), /Package publishing: disabled/);
  });

  test('rejects mismatched versions, renamed packages, and accidental publication', () => {
    const mismatch = manifests();
    mismatch.lockfile.packages[''].version = '1.4.0';
    assert.throws(() => buildReleaseVersionReport(mismatch.packageManifest, mismatch.lockfile), /versions must match/);

    const renamed = manifests();
    renamed.lockfile.name = 'other-package';
    assert.throws(() => buildReleaseVersionReport(renamed.packageManifest, renamed.lockfile), /names must match/);

    const publishable = manifests();
    publishable.packageManifest.private = false;
    assert.throws(() => buildReleaseVersionReport(publishable.packageManifest, publishable.lockfile), /remain private/);
  });

  test('requires current generated Case-pack reports to match the release version', () => {
    const fixture = {
      version: CASE_SCHEMA_VERSION,
      packet: {
        schema: 'whoisleuth.cli.case-pack',
        reports: [{ application: { name: 'WHOISleuth', version: '2.2.0' } }],
      },
    };
    assert.equal(assertReleaseVersionDerivedCasePack(fixture, '2.2.0'), 1);
    assert.throws(
      () => assertReleaseVersionDerivedCasePack(fixture, '2.2.1'),
      /must match release version 2\.2\.1.*canonical writer/u,
    );
    assert.throws(
      () => assertReleaseVersionDerivedCasePack({ ...fixture, version: CASE_SCHEMA_VERSION - 1 }, '2.2.0'),
      /current Case schema/u,
    );
    assert.throws(
      () => assertReleaseVersionDerivedCasePack({
        ...fixture,
        packet: { ...fixture.packet, reports: Array(MAX_RELEASE_DERIVED_REPORTS + 1).fill(null) },
      }, '2.2.0'),
      /invalid or unbounded/u,
    );
  });

  test('selects the latest reachable stable tag before the current release', () => {
    assert.equal(selectPublicCompatibilityVersion('2.2.0', [
      'v1.47.4',
      'v2.0.1',
      'v2.1.0',
      'v2.2.0',
      'v2.3.0',
      'v2.2.0-rc.1',
      'not-a-release',
    ]), '2.1.0');
    assert.equal(selectPublicCompatibilityVersion('2.1.1', ['v2.1.0', 'v2.0.10']), '2.1.0');
    assert.throws(
      () => selectPublicCompatibilityVersion('2.0.0', ['v2.0.0', 'v2.1.0']),
      /No preceding public release tag/u,
    );
    assert.throws(
      () => selectPublicCompatibilityVersion('2.2.0', []),
      /tag inventory/u,
    );
  });

  test('contributions retain the current public boundary and cannot downgrade it through the manifest', () => {
    const tags = ['v2.0.10', 'v2.1.0', 'v2.2.0-rc.1'];
    assert.equal(selectPublicCompatibilityVersion('2.1.0', tags, 'contribution'), '2.1.0');
    assert.equal(selectPublicCompatibilityVersion('2.2.0', tags, 'contribution'), '2.1.0');
    assert.throws(() => selectPublicCompatibilityVersion('2.0.10', tags, 'contribution'), /precedes the latest reachable public release/u);
  });

  test('checks generated writer metadata without rewriting a published same-schema fixture', async () => {
    const fixturePath = new URL('./fixtures/case-lifecycle/cli-case-pack-v2-case-v16-current.json', import.meta.url);
    const frozenBytes = await readFile(fixturePath);
    const published = JSON.parse(await readFile(new URL('./fixtures/case-lifecycle/cli-case-pack-v2-case-v15.json', import.meta.url), 'utf8'));
    assert.equal(published.packet.reports[0].application.version, '2.3.0');
    assert.deepEqual(await inspectReleaseVersionDerivedOutputs(process.cwd(), WHOISLEUTH_APPLICATION_VERSION), {
      checkedFixtures: 1, checkedReports: 1,
    });
    await assert.rejects(
      inspectReleaseVersionDerivedOutputs(process.cwd(), '0.0.0'),
      /application metadata must match release version/u,
    );
    assert.deepEqual(await readFile(fixturePath), frozenBytes);
  });

  test('checks the actual preceding tag without a manually maintained application-release declaration', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-public-boundary-'));
    try {
      await mkdir(path.join(directory, 'docs'));
      const filename = path.join(directory, CASE_SUPPORTED_CONTRACT_BASELINE_PATH);
      const baseline = buildCaseSupportedContractBaseline();
      await writeFile(filename, JSON.stringify(baseline));
      await putRecord(directory, '4.0.0');
      git(directory, 'init', '--quiet');
      git(directory, 'config', 'user.name', 'Release fixture');
      git(directory, 'config', 'user.email', 'release@example.test');
      git(directory, 'add', '.');
      git(directory, 'commit', '--quiet', '-m', 'Retain published contracts');
      git(directory, 'tag', 'v4.1.0');
      assert.equal(inspectPublicCompatibilityVersion(directory, '4.1.1'), '4.1.0');
      const missingContract = { ...baseline.commitments.contracts[0]!, key: 'browser.cases@999', version: 999 };
      await writeFile(filename, JSON.stringify({ ...baseline, commitments: {
        ...baseline.commitments, contracts: [...baseline.commitments.contracts, missingContract],
      } }));
      git(directory, 'add', '.');
      git(directory, 'commit', '--quiet', '-m', 'Add a published contract');
      git(directory, 'tag', 'v4.1.1');
      assert.throws(() => inspectPublicCompatibilityVersion(directory, '4.1.2'), /browser\.cases@999 disappeared/u);
      assert.throws(() => inspectPublicCompatibilityVersion(directory, '4.1.1', 'contribution'), /browser\.cases@999 disappeared/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('checks repository manifests through the no-argument command', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-release-check-'));
    const { packageManifest, lockfile } = manifests('2.1.0');
    try {
      await writeFile(path.join(directory, 'package.json'), JSON.stringify(packageManifest), 'utf8');
      await writeFile(path.join(directory, 'package-lock.json'), JSON.stringify(lockfile), 'utf8');
      const stdout = capture();
      const stderr = capture();
      assert.equal(await main([], {
        repositoryRoot: directory,
        stdout: stdout.stream,
        stderr: stderr.stream,
        inspectIdentity: () => ({ state: 'unreleased', checkedPaths: RELEASE_IDENTITY_PATHS.length }),
        inspectPublicBoundary: () => '2.1.0',
      }), 0);
      assert.match(stdout.value(), /Version: 2\.1\.0/);
      assert.match(stdout.value(), /Release identity: untagged version/u);
      assert.match(stdout.value(), /Preceding public compatibility boundary: v2\.1\.0/u);
      assert.equal(stderr.value(), '');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects command arguments and malformed manifests without leaking their contents', async () => {
    assert.equal(parseArguments([]), 'release');
    assert.equal(parseArguments(['--contribution']), 'contribution');
    assert.throws(() => parseArguments(['--contribution', '--contribution']), /Usage/u);
    assert.throws(() => parseArguments(['--tag']), /Usage/);

    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-release-check-'));
    try {
      await writeFile(path.join(directory, 'package.json'), '{"secret":"not-json"', 'utf8');
      await writeFile(path.join(directory, 'package-lock.json'), '{}', 'utf8');
      const stdout = capture();
      const stderr = capture();
      assert.equal(await main([], { repositoryRoot: directory, stdout: stdout.stream, stderr: stderr.stream }), 2);
      assert.equal(stdout.value(), '');
      assert.match(stderr.value(), /package\.json is not valid JSON/);
      assert.doesNotMatch(stderr.value(), /secret/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('release source identity', () => {
  test('same-version contributions pass while release checks and direct candidate assembly reject changed inputs', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-contribution-version-'));
    try {
      await mkdir(path.join(directory, 'docs'));
      await mkdir(path.join(directory, 'cli'));
      const { packageManifest, lockfile } = manifests('4.1.0');
      await writeFile(path.join(directory, 'package.json'), JSON.stringify(packageManifest));
      await writeFile(path.join(directory, 'package-lock.json'), JSON.stringify(lockfile));
      await writeFile(path.join(directory, CASE_SUPPORTED_CONTRACT_BASELINE_PATH), JSON.stringify(buildCaseSupportedContractBaseline()));
      await writeFile(path.join(directory, 'cli/runtime.mts'), 'export const value = 1;\n');
      await putRecord(directory, '4.0.0');
      git(directory, 'init', '--quiet');
      git(directory, 'config', 'user.name', 'Release fixture');
      git(directory, 'config', 'user.email', 'release@example.test');
      git(directory, 'add', '.');
      git(directory, 'commit', '--quiet', '-m', 'Retain release fixture');
      git(directory, 'tag', 'v4.0.0');
      git(directory, 'tag', 'v4.1.0');

      for (const [file, contents] of [
        ['package-lock.json', JSON.stringify({ ...lockfile, packages: {
          ...lockfile.packages, 'node_modules/example-parser': { version: '1.1.1', dev: true },
        } })],
        ['cli/runtime.mts', 'export const value = 2;\n'],
      ]) {
        await writeFile(path.join(directory, file!), contents!);
        const stdout = capture();
        const stderr = capture();
        assert.equal(await main(['--contribution'], { repositoryRoot: directory, stdout: stdout.stream, stderr: stderr.stream }), 0);
        assert.match(stdout.value(), /Public compatibility boundary: v4\.1\.0/u);
        assert.match(stdout.value(), /Release identity and unrecorded CLI additions: not assessed/u);
        assert.doesNotMatch(stdout.value(), /untagged version|existing tag matches/u);
        assert.equal(stderr.value(), '');
        assert.equal(await main([], { repositoryRoot: directory, stdout: capture().stream, stderr: stderr.stream }), 2);
        assert.match(stderr.value(), /already identifies different release inputs/u);
        await assert.rejects(checkCliPackage(directory, {
          publicationEnabled: true, expectedTag: 'v4.1.0', artifactDirectory: path.join(directory, 'candidate'),
        }), /already identifies different release inputs/u);
        await assert.rejects(readFile(path.join(directory, 'candidate/cli-package-report.json')), { code: 'ENOENT' });
        git(directory, 'add', file!);
        git(directory, 'commit', '--quiet', '-m', 'Update contribution fixture');
      }
      assert.equal(await main(['--contribution'], { repositoryRoot: directory, stdout: capture().stream, stderr: capture().stream }), 0);
      await writeFile(path.join(directory, 'package.json'), JSON.stringify({ ...packageManifest, version: '4.2.0' }));
      const stderr = capture();
      assert.equal(await main(['--contribution'], { repositoryRoot: directory, stdout: capture().stream, stderr: stderr.stream }), 2);
      assert.match(stderr.value(), /versions must match/u);

      const shallow = path.join(directory, 'shallow');
      git(directory, 'clone', '--quiet', '--depth=1', pathToFileURL(directory).href, shallow);
      assert.throws(() => inspectPublicCompatibilityVersion(shallow, '4.1.0', 'contribution'), /non-shallow Git checkout/u);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('allows a new version and an unchanged tagged source boundary', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-release-identity-'));
    try {
      await mkdir(path.join(directory, 'cli'), { recursive: true });
      await mkdir(path.join(directory, 'docs'), { recursive: true });
      const { packageManifest, lockfile } = manifests('2.1.0');
      await writeFile(path.join(directory, 'package.json'), JSON.stringify(packageManifest), 'utf8');
      await writeFile(path.join(directory, 'package-lock.json'), JSON.stringify(lockfile), 'utf8');
      await writeFile(path.join(directory, 'cli', 'runtime.mts'), 'export const value = 1;\n', 'utf8');
      await writeFile(path.join(directory, 'docs', 'application-guide.md'), '# Guide\n', 'utf8');
      git(directory, 'init', '--quiet');
      git(directory, 'config', 'user.name', 'Release identity fixture');
      git(directory, 'config', 'user.email', 'release-identity@example.test');
      git(directory, 'add', '.');
      git(directory, 'commit', '--quiet', '-m', 'Create fixture release');
      git(directory, 'tag', 'v2.1.0');

      assert.deepEqual(inspectReleaseVersionIdentity(directory, 'v2.1.0'), {
        state: 'tagged_current_sources',
        checkedPaths: RELEASE_IDENTITY_PATHS.length,
      });
      assert.deepEqual(inspectReleaseVersionIdentity(directory, 'v2.2.0'), {
        state: 'unreleased',
        checkedPaths: RELEASE_IDENTITY_PATHS.length,
      });

      await writeFile(path.join(directory, 'docs', 'application-guide.md'), '# Revised guide\n', 'utf8');
      assert.equal(inspectReleaseVersionIdentity(directory, 'v2.1.0').state, 'tagged_current_sources');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects committed, staged, unstaged, and untracked release-input drift', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-release-identity-'));
    try {
      await mkdir(path.join(directory, 'cli'), { recursive: true });
      await mkdir(path.join(directory, 'docs'));
      const { packageManifest, lockfile } = manifests('2.1.0');
      await writeFile(path.join(directory, 'package.json'), JSON.stringify(packageManifest), 'utf8');
      await writeFile(path.join(directory, 'package-lock.json'), JSON.stringify(lockfile), 'utf8');
      await writeFile(path.join(directory, 'cli', 'runtime.mts'), 'export const value = 1;\n', 'utf8');
      await writeFile(path.join(directory, 'docs', 'offline-intake-context.md'), '# Packaged guide\n', 'utf8');
      git(directory, 'init', '--quiet');
      git(directory, 'config', 'user.name', 'Release identity fixture');
      git(directory, 'config', 'user.email', 'release-identity@example.test');
      git(directory, 'add', '.');
      git(directory, 'commit', '--quiet', '-m', 'Create fixture release');
      git(directory, 'tag', 'v2.1.0');

      await writeFile(path.join(directory, 'docs', 'offline-intake-context.md'), '# Changed package bytes\n', 'utf8');
      assert.throws(() => inspectReleaseVersionIdentity(directory, 'v2.1.0'), /already identifies different release inputs/u);
      git(directory, 'add', 'docs/offline-intake-context.md');
      assert.throws(() => inspectReleaseVersionIdentity(directory, 'v2.1.0'), /already identifies different release inputs/u);
      git(directory, 'commit', '--quiet', '-m', 'Change fixture runtime');
      assert.throws(() => inspectReleaseVersionIdentity(directory, 'v2.1.0'), /already identifies different release inputs/u);

      git(directory, 'tag', '--force', 'v2.1.0');
      assert.equal(inspectReleaseVersionIdentity(directory, 'v2.1.0').state, 'tagged_current_sources');
      await writeFile(path.join(directory, 'docs', 'infrastructure-observations.md'), '# New packaged guide\n', 'utf8');
      assert.throws(() => inspectReleaseVersionIdentity(directory, 'v2.1.0'), /already identifies different release inputs/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('tools and settings that change shipped bytes block reuse of a version, and other tools do not', async () => {
    const inputs = [
      'LICENSES/example-parser-1.0.0.txt', 'tsconfig.json',
      'frontend/build-identity.ts', 'frontend/tsconfig.json',
      'tools/cli-package-contract.mts', 'tools/cli-package.mts', 'tools/cli-source-executable.mts', 'tools/frontend-worker-build.mts',
      'tools/maintainer-tool-helpers.mts', 'tools/package-source.mts', 'tools/third-party-notices.mts',
    ];
    // These check, measure or limit an output, or build a companion with its own version.
    const unrelated = [
      'docs/application-guide.md', 'frontend/analysis-tsconfig.json', 'test/example.test.mts',
      'tools/cli-footprint.mts', 'tools/local-application-package.mts', 'tools/package-resource-bounds.mts', 'tools/source-health.mts',
    ];
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-release-producers-'));
    const change = async (file: string, contents: string) => {
      await mkdir(path.dirname(path.join(directory, file)), { recursive: true });
      await writeFile(path.join(directory, file), contents);
    };
    const refused = (label: string) => assert.throws(() => inspectReleaseVersionIdentity(directory, 'v2.1.0'), /already identifies different release inputs/u, label);
    const accepted = (label: string) => assert.equal(inspectReleaseVersionIdentity(directory, 'v2.1.0').state, 'tagged_current_sources', label);
    try {
      const { packageManifest, lockfile } = manifests('2.1.0');
      await change('package.json', JSON.stringify(packageManifest));
      await change('package-lock.json', JSON.stringify(lockfile));
      for (const file of [...inputs, ...unrelated]) await change(file, 'first\n');
      git(directory, 'init', '--quiet');
      git(directory, 'config', 'user.name', 'Release identity fixture');
      git(directory, 'config', 'user.email', 'release-identity@example.test');
      git(directory, 'add', '.');
      git(directory, 'commit', '--quiet', '-m', 'Create fixture release');
      git(directory, 'tag', 'v2.1.0');
      accepted('unchanged release');

      for (const file of unrelated) await change(file, 'second\n');
      accepted('unrelated files changed in the worktree');
      git(directory, 'add', '.');
      accepted('unrelated files staged');
      git(directory, 'commit', '--quiet', '-m', 'Change unrelated files');
      accepted('unrelated files committed after the tag');

      for (const file of inputs) {
        await change(file, 'second\n');
        refused(`${file} changed in the worktree`);
        git(directory, 'add', file);
        refused(`${file} staged`);
        git(directory, 'commit', '--quiet', '-m', 'Change one release input');
        refused(`${file} committed after the tag`);
        git(directory, 'tag', '--force', 'v2.1.0');
        accepted(`${file} released`);
      }

      await change('LICENSES/new-parser-1.0.0.txt', 'first\n');
      refused('an untracked licence that the notices can copy');
      await rm(path.join(directory, 'LICENSES/new-parser-1.0.0.txt'));
      accepted('no licence added');

      // Candidate assembly stops at the same boundary, before it writes anything.
      await change('tools/third-party-notices.mts', 'third\n');
      const artifactDirectory = path.join(directory, 'candidate');
      await assert.rejects(checkCliPackage(directory, { publicationEnabled: true, expectedTag: 'v2.1.0', artifactDirectory }),
        /already identifies different release inputs/u);
      await assert.rejects(readFile(path.join(artifactDirectory, 'cli-package-report.json')), { code: 'ENOENT' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('each local module behind the CLI archive is a release input or a named tool that cannot change its bytes', async () => {
    const root = path.resolve(import.meta.dirname, '..');
    const pending = ['tools/cli-package.mts'], seen = new Set(pending), unlisted: string[] = [];
    for (const file of pending) {
      const source = await readFile(path.join(root, file), 'utf8');
      for (const [, specifier] of source.matchAll(/from '(\.\.?\/[^']+)'/gu)) {
        const imported = path.posix.join(path.posix.dirname(file), specifier!);
        if (seen.has(imported)) continue;
        seen.add(imported);
        if (!RELEASE_IDENTITY_PATHS.some(input => imported === input || imported.startsWith(`${input}/`))) unlisted.push(imported);
        else if (imported.startsWith('tools/')) pending.push(imported);
      }
    }
    assert.ok(pending.includes('tools/package-source.mts'));
    assert.deepEqual(unlisted.filter(file => !file.endsWith('-check.mts')).sort(), [
      'tools/cli-archive-difference.mts', 'tools/cli-footprint.mts', 'tools/installed-dependency-evidence.mts',
      'tools/optional-package.mts', 'tools/package-resource-bounds.mts',
    ]);
  });

  test('rejects malformed tag identities and repositories without Git history', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'whoisleuth-release-identity-'));
    try {
      assert.throws(() => inspectReleaseVersionIdentity(directory, '2.1.0'), /exact semantic-version tag/u);
      assert.throws(() => inspectReleaseVersionIdentity(directory, 'v2.1.0'), /Git checkout with complete local tag history/u);
      assert.throws(() => inspectPublicCompatibilityVersion(directory, '2.1.0', 'contribution'), /Git checkout with complete local tag history/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('CLI records and release tags', () => {
  /** Both checks have to agree, because a contribution can lose history as well. */
  const refuses = async (directory: string, version: string, reason: RegExp) => {
    await putManifests(directory, version);
    for (const args of [[], ['--contribution']]) {
      const stderr = capture();
      assert.equal(await main(args, { repositoryRoot: directory, stdout: capture().stream, stderr: stderr.stream, inspectIdentity: () => assert.fail('the records come first') }), 2);
      assert.match(stderr.value(), reason);
    }
  };

  test('have nothing to compare before a release from 3.0.0 on is tagged', async () => {
    const directory = await releaseRepository('records-bootstrap', '3.0.0', 'v2.14.0');
    try {
      // The records of 2.14.0 and 3.0.0 were both written after the last public tag.
      await putRecord(directory, '2.14.0');
      await putRecord(directory, '3.0.0');
      commit(directory, 'Record the CLI contract');
      git(directory, 'tag', 'v3.0.0-rc.1');
      assert.equal(assertTaggedCliRecords(directory, ['v2.14.0', 'v3.0.0-rc.1', 'not-a-release']), 0);
      for (const mode of ['release', 'contribution'] as const) assert.equal(inspectPublicCompatibilityVersion(directory, '3.0.0', mode), '2.14.0');
      // A record that no release holds yet is not history.
      await putRecord(directory, '3.0.0', '{"release":"3.0.0","revised":true}\n');
      assert.equal(inspectPublicCompatibilityVersion(directory, '3.0.0'), '2.14.0');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('stay as each reachable tag holds them, whatever the checkout says about them', async () => {
    const directory = await releaseRepository('records-kept', '3.0.0', 'v2.14.0'), exchange = 'test/fixtures/cli-release-3.0.0/watchlists-v9.json';
    try {
      await putRecord(directory, '2.14.0');
      await putRecord(directory, '3.0.0');
      await put(directory, exchange, '{"version":9}\n');
      commit(directory, 'Release 3.0.0', 'v3.0.0');
      assert.equal(assertTaggedCliRecords(directory, ['v2.14.0', 'v3.0.0']), 1);
      // The next release adds a record and a fixture beside the earlier ones. Other fixtures are free to change.
      await putRecord(directory, '3.1.0');
      const late = 'test/fixtures/cli-release-3.0.0/further.json';
      await put(directory, late, '{}\n');
      assert.throws(() => assertTaggedCliRecords(directory, ['v3.0.0']), /further\.json is not in release tag/u);
      await rm(path.join(directory, late));
      await put(directory, 'test/fixtures/cli-release-3.1.0/further.json', '{}\n');
      await put(directory, 'test/fixtures/lookup.json', '{}\n');
      assert.equal(inspectPublicCompatibilityVersion(directory, '3.1.0'), '3.0.0');
      commit(directory, 'Release 3.1.0', 'v3.1.0');
      commit(directory, 'Release 3.1.1', 'v3.1.1');
      await put(directory, 'test/fixtures/lookup.json', '{"changed":true}\n');
      assert.equal(assertTaggedCliRecords(directory, ['v3.1.1', 'v3.0.0', 'v2.14.0', 'v3.1.0']), 3);
      assert.equal(inspectPublicCompatibilityVersion(directory, '3.1.2', 'contribution'), '3.1.1');

      for (const file of [recordFile('2.14.0'), recordFile('3.0.0'), recordFile('3.1.0'), exchange]) {
        const original = await readFile(path.join(directory, file), 'utf8'), named = file.replaceAll('.', '\\.');
        // Leading whitespace leaves the JSON value intact but changes the released bytes.
        await writeFile(path.join(directory, file), ' ' + original);
        await refuses(directory, '3.1.2', new RegExp(`^${named} was changed since release v3\\.`, 'u'));
        await rm(path.join(directory, file));
        await refuses(directory, '3.1.2', new RegExp(`^${named} is missing since release v3\\.`, 'u'));
        // The same bytes behind a link are not the record.
        await put(directory, 'elsewhere.json', original);
        await symlink(path.join(directory, 'elsewhere.json'), path.join(directory, file));
        await refuses(directory, '3.1.2', new RegExp(`^${named} was changed`, 'u'));
        await rm(path.join(directory, file));
        await writeFile(path.join(directory, file), original);
      }
      assert.equal(inspectPublicCompatibilityVersion(directory, '3.1.2'), '3.1.1');
      // Committing the loss does not hide it.
      await rm(path.join(directory, 'test/fixtures'), { recursive: true });
      commit(directory, 'Lose the fixtures');
      await refuses(directory, '3.1.2', /is missing since release v3\.0\.0/u);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('cannot be added for a release that is already tagged, and a tag cannot lack its first record', async () => {
    const directory = await releaseRepository('records-late', '3.0.0', 'v2.14.0');
    try {
      await putRecord(directory, '3.0.0');
      commit(directory, 'Release 3.0.0', 'v3.0.0');
      commit(directory, 'Release 3.0.2', 'v3.0.2');
      for (const late of ['3.0.1', '3.0.2']) {
        await putRecord(directory, late);
        await refuses(directory, '3.0.3', new RegExp(`record of ${late.replaceAll('.', '\\.')} is not in release tag v3\\.0\\.2`, 'u'));
        await rm(path.join(directory, `test/fixtures/cli-release-${late}`), { recursive: true });
      }
      await putRecord(directory, '3.0.3');
      assert.equal(inspectPublicCompatibilityVersion(directory, '3.0.3'), '3.0.2');
      git(directory, 'tag', 'v4.0.0');
      await refuses(directory, '4.0.1', /tag v4\.0\.0 holds no CLI contract record of 4\.0\.0/u);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('are compared only with tags that the checkout is built on, and need the complete history', async () => {
    const directory = await releaseRepository('records-reachable', '3.0.0', 'v2.14.0');
    try {
      await putRecord(directory, '3.0.0');
      commit(directory, 'Release 3.0.0', 'v3.0.0');
      git(directory, 'switch', '--quiet', '--create', 'other');
      await putRecord(directory, '3.0.0', '{"release":"3.0.0","other":true}\n');
      commit(directory, 'Release from another line', 'v3.0.9');
      await refuses(directory, '3.1.0', /cli-release-3\.0\.0\/contract\.json was changed since release v3\.0\.0/u);
      git(directory, 'switch', '--quiet', '--detach', 'v3.0.0');
      assert.equal(inspectPublicCompatibilityVersion(directory, '3.1.0'), '3.0.0');
      const shallow = path.join(directory, 'shallow');
      git(directory, 'clone', '--quiet', '--depth=1', pathToFileURL(directory).href, shallow);
      for (const mode of ['release', 'contribution'] as const) assert.throws(() => inspectPublicCompatibilityVersion(shallow, '3.1.0', mode), /non-shallow Git checkout/u);
      assert.throws(() => inspectReleaseVersionIdentity(shallow, 'v3.1.0', () => assert.fail('the history comes first')), /non-shallow Git checkout/u);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

describe('unrecorded CLI additions', () => {
  // Stands in for the contract check, which reads the real CLI. It fails unless it is asked about a release.
  const contractCheck = (exit: number, reason: string) =>
    `if (process.argv.slice(2).join(' ') !== '--release') process.exit(70);\nprocess.stderr.write(${JSON.stringify(reason)});\nprocess.exitCode = ${exit};\n`;

  test('stop a release and the assembly of its package, but not a contribution', async () => {
    const directory = await releaseRepository('unrecorded-addition', '3.0.0', 'v2.14.0'), tool = 'tools/cli-public-contract.mts';
    const release = async () => {
      const stdout = capture(), stderr = capture();
      return { code: await main([], { repositoryRoot: directory, stdout: stdout.stream, stderr: stderr.stream }), stdout: stdout.value(), stderr: stderr.value() };
    };
    const assemble = () => checkCliPackage(directory, { publicationEnabled: true, expectedTag: 'v3.0.0', artifactDirectory: path.join(directory, 'candidate') });
    try {
      await putRecord(directory, '3.0.0');
      await put(directory, tool, contractCheck(2, 'This build adds an example option.\n'));
      commit(directory, 'Add an option');
      assert.deepEqual(await release(), { code: 2, stdout: '', stderr: 'This build adds an example option.\n' });
      await assert.rejects(assemble(), /^Error: This build adds an example option\.$/u);
      await assert.rejects(readFile(path.join(directory, 'candidate/cli-package-report.json')), { code: 'ENOENT' });
      const stdout = capture();
      assert.equal(await main(['--contribution'], { repositoryRoot: directory, stdout: stdout.stream, stderr: capture().stream }), 0);
      assert.match(stdout.value(), /unrecorded CLI additions: not assessed/u);

      // The same version cannot be released again with the addition either, although its tools are no release input.
      git(directory, 'tag', 'v3.0.0');
      assert.equal((await release()).code, 2);
      await assert.rejects(assemble(), /adds an example option/u);

      await put(directory, tool, contractCheck(0, ''));
      const accepted = await release();
      assert.deepEqual([accepted.code, accepted.stderr], [0, '']);

      // A check that could not run, for example because nothing is installed yet, is not a pass.
      for (const broken of [contractCheck(1, 'private detail'), 'import "example-package-that-is-not-installed";\n']) {
        await put(directory, tool, broken);
        const { code, stderr } = await release();
        assert.equal(code, 2);
        assert.match(stderr, /could not be checked\. Install the locked dependencies/u);
        assert.doesNotMatch(stderr, /private detail|example-package/u);
      }
      await rm(path.join(directory, tool));
      assert.match((await release()).stderr, /could not be checked/u);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('are looked for only where a record exists, after the cheaper checks', async () => {
    const directory = await releaseRepository('unrecorded-order', '3.0.0', 'v2.14.0'), asked: string[] = [];
    const inspect = (tag: string) => inspectReleaseVersionIdentity(directory, tag, root => { asked.push(`${tag} ${root}`); });
    try {
      // Releases before 3.0.0 have no record.
      inspect('v2.14.0');
      inspect('v2.15.0');
      assert.deepEqual(asked, []);
      await putRecord(directory, '3.0.0');
      commit(directory, 'Release 3.0.0', 'v3.0.0');
      assert.equal(inspect('v3.0.0').state, 'tagged_current_sources');
      assert.equal(inspect('v3.1.0').state, 'unreleased');
      assert.equal(inspect('v3.1.0-rc.1').state, 'unreleased');
      assert.deepEqual(asked, ['v3.0.0', 'v3.1.0', 'v3.1.0-rc.1'].map(tag => `${tag} ${directory}`));
      asked.length = 0;
      await putRecord(directory, '3.0.0', '{}\n');
      assert.throws(() => inspect('v3.1.0'), /was changed since release v3\.0\.0/u);
      await put(directory, 'cli/runtime.mts', 'export const value = 2;\n');
      assert.throws(() => inspect('v3.0.0'), /already identifies different release inputs/u);
      assert.deepEqual(asked, []);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
