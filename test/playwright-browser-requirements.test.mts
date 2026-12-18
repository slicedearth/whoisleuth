import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { devices } from 'playwright-core';
import {
  browserPreflightError, CROSS_BROWSER_DEVICES, isRunnableFile, FULL_CHROMIUM_SPECS, locateManagedBrowsers, missingBrowsers,
  pinnedBrowserRevision, requiredBrowsers, requiredBrowsersForLanes, type PlaywrightRegistryLike,
} from '../tools/playwright-browser-requirements.mts';

const cache = '/fixture/ms-playwright';
const metadata = { browsers: [{ name: 'chromium', revision: '1259' }, { name: 'chromium-headless-shell', revision: '1259' }, { name: 'firefox', revision: '1586' }, { name: 'webkit', revision: '2405' }] };
// A stand-in for the pinned registry's own platform resolution.
const executables = {
  'chromium-headless-shell': [`${cache}/chromium_headless_shell-1259`, 'chrome-headless-shell-linux64/chrome-headless-shell'],
  chromium: [`${cache}/chromium-1259`, 'chrome-linux64/chrome'],
  firefox: [`${cache}/firefox-1586`, 'firefox/firefox'],
  webkit: [`${cache}/webkit-2405`, 'pw_run.sh'],
} as const;
const registry: PlaywrightRegistryLike = {
  findExecutable: (name) => ({ directory: executables[name][0], executablePath: () => `${executables[name][0]}/${executables[name][1]}` }),
  markerFile: (directory) => `${directory}/INSTALLATION_COMPLETE`,
};

describe('browser verification requirements', () => {
  test('derive executables from the selected lane and specifications', () => {
    assert.deepEqual(requiredBrowsers('functional', ['e2e/brand-posture.spec.ts'], devices), ['chromium-headless-shell']);
    assert.deepEqual(requiredBrowsers('functional', ['e2e/native-tab-boundary.spec.ts'], devices), ['chromium-headless-shell', 'chromium']);
    assert.deepEqual(requiredBrowsers('functional', 'all', devices), ['chromium-headless-shell', 'chromium']);
    assert.deepEqual(requiredBrowsers('performance', 'all', devices), ['chromium-headless-shell']);
    assert.deepEqual(requiredBrowsers('performance', ['e2e/native-tab-boundary.spec.ts'], devices), ['chromium-headless-shell']);
    assert.deepEqual(requiredBrowsers('critical', 'all', devices), ['chromium-headless-shell', 'firefox', 'webkit']);
    assert.deepEqual(requiredBrowsersForLanes([{ lane: 'performance', specs: 'all' }, { lane: 'functional', specs: ['e2e/cases.spec.ts'] }], devices), ['chromium-headless-shell']);
    assert.throws(() => requiredBrowsers('critical', 'all', { 'Desktop Firefox': { defaultBrowserType: 'chromium' } }), /does not name a managed engine/u);
  });

  test('the declared full Chromium and cross-browser inputs match the specifications and configuration', () => {
    const e2e = path.join(process.cwd(), 'e2e');
    const launching = readdirSync(e2e).filter((file) => file.endsWith('.spec.ts'))
      .filter((file) => /channel:\s*'chromium'/u.test(readFileSync(path.join(e2e, file), 'utf8'))).map((file) => `e2e/${file}`);
    assert.deepEqual(launching, [...FULL_CHROMIUM_SPECS]);
    assert.match(readFileSync(path.join(e2e, 'cross-browser.config.ts'), 'utf8'), /\.\.\.CROSS_BROWSER_DEVICES\.map\(/u);
    assert.deepEqual(CROSS_BROWSER_DEVICES.map((name) => devices[name]?.defaultBrowserType), ['firefox', 'webkit']);
  });

  test('locate managed installations through the pinned registry and report each missing engine exactly', () => {
    const all = ['chromium-headless-shell', 'chromium', 'firefox', 'webkit'] as const;
    const locations = locateManagedBrowsers(registry, all);
    assert.equal(locations.get('chromium-headless-shell')?.executable, `${cache}/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell`);
    const present = (files: readonly string[]) => { const set = new Set(files); return { exists: (file: string) => set.has(file), runnable: (file: string) => set.has(file) }; };
    const installed = (browser: keyof typeof executables) => [`${executables[browser][0]}/INSTALLATION_COMPLETE`, `${executables[browser][0]}/${executables[browser][1]}`];
    const missing = missingBrowsers(all, locations, present([...installed('chromium-headless-shell'), ...installed('chromium'), installed('firefox')[1]!]));
    assert.deepEqual(missing.map((item) => [item.browser, item.revision]), [['firefox', '1586'], ['webkit', '2405']]);
    assert.match(missing[0]!.message, /^Firefox revision 1586 is not installed\. Install it with `npx playwright install firefox`/u);
    assert.match(browserPreflightError(missing)?.message ?? '', /No browser was downloaded or substituted\.\n- Firefox[^\n]+\n- WebKit revision 2405/u);
    assert.equal(browserPreflightError([]), null);
    // A completion marker without the resolved executable is not an installation, for the headless shell too.
    const markerOnly = missingBrowsers(['chromium-headless-shell', 'chromium'], locations, present([installed('chromium-headless-shell')[0]!, ...installed('chromium')]));
    assert.deepEqual(markerOnly.map((item) => item.browser), ['chromium-headless-shell']);
    assert.match(markerOnly[0]!.message, /Managed Chromium headless shell revision 1259 .*--only-shell chromium/u);
    const fullMissing = missingBrowsers(['chromium'], locations, present(installed('chromium-headless-shell')));
    assert.match(fullMissing[0]!.message, /Full Chromium \(explicit channel 'chromium'\) revision 1259 .*native-tab-boundary\.spec\.ts.*--no-shell chromium/u);
    // A marker with a file that cannot be run does not count.
    const notRunnable = missingBrowsers(['chromium-headless-shell'], locations, { exists: () => true, runnable: () => false });
    assert.equal(notRunnable.length, 1);
    // Only the selected engines are resolved: an engine this lane does not use cannot block it.
    const partial = { ...registry, findExecutable: (name: keyof typeof executables) => name === 'firefox' ? undefined : registry.findExecutable(name) };
    assert.deepEqual([...locateManagedBrowsers(partial, ['chromium-headless-shell']).keys()], ['chromium-headless-shell']);
    assert.throws(() => locateManagedBrowsers(partial, ['chromium-headless-shell', 'firefox']), /did not resolve a pinned firefox/u);
  });

  test('pinned revisions must be single and numeric, and the registry must resolve each executable', () => {
    assert.equal(pinnedBrowserRevision(metadata, 'firefox'), '1586');
    for (const value of [null, {}, { browsers: [] }, { browsers: [{ name: 'firefox', revision: 'x' }] }, { browsers: [{ name: 'firefox', revision: '1' }, { name: 'firefox', revision: '2' }] }]) {
      assert.throws(() => pinnedBrowserRevision(value, 'firefox'), TypeError);
    }
    for (const broken of [{ ...registry, findExecutable: () => undefined }, { ...registry, findExecutable: () => ({ directory: `${cache}/chromium-1259`, executablePath: () => undefined }) },
      { ...registry, findExecutable: () => ({ directory: `${cache}/chromium-1259`, executablePath: () => '/elsewhere/chrome' }) }]) {
      assert.throws(() => locateManagedBrowsers(broken, ['chromium']), /did not resolve a pinned/u);
    }
  });

  test('a runnable executable is a regular file with execute permission on POSIX, and a regular file on Windows', async (t) => {
    const { chmod, mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const directory = await mkdtemp(path.join(tmpdir(), 'browser-executable-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'chrome-headless-shell');
    await writeFile(file, '#!/bin/sh\n');
    await chmod(file, 0o644);
    if (process.platform !== 'win32') assert.equal(isRunnableFile(file), false, 'a marker plus a non-executable file is not an installation');
    assert.equal(isRunnableFile(file, 'win32'), true);
    await chmod(file, 0o755);
    assert.equal(isRunnableFile(file), true);
    await mkdir(path.join(directory, 'folder'));
    assert.equal(isRunnableFile(path.join(directory, 'folder')), false);
    assert.equal(isRunnableFile(path.join(directory, 'missing')), false);
  });
});
