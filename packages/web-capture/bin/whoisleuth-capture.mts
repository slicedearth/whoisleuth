#!/usr/bin/env node

import manifest from '../package.json' with { type: 'json' };
import { launchCaptureBrowser } from '../browser.mts';

import { captureRenderedPage, createCaptureInterruption, parseCaptureArguments, parseCaptureNavigationPlan, sanitizeCaptureText, formatCaptureSuccess } from '../capture.mts';
import { readBoundedRegularTextFile } from '../../../lib/bounded-file.mts';
import { MAX_CAPTURE_NAVIGATION_PLAN_BYTES } from '../../contracts/capture-navigation.mts';
import {
  compareRenderedCaptures,
  formatRenderedCaptureComparison,
  parseCaptureCompareArguments,
} from '../compare.mts';

const HELP = `WHOISleuth rendered capture companion

Usage:
  whoisleuth-capture <url> --output-dir <new-directory> --authorize-rendered-capture [--navigation-plan <selected-plan.json>] [--timeout-ms <1000-30000>]
  whoisleuth-capture compare <left-manifest.json> <right-manifest.json> [--left-capture <1-5>] [--right-capture <1-5>] [--mask <left,top,width,height>] [--json]
  whoisleuth-capture --version

Capture executes page JavaScript for explicitly authorised public, domain-hosted URLs.
An optional local plan selects up to four subsequent URLs. It never clicks controls or submits forms.
The whole sequence shares request, host, transfer, deadline and aggregate artefact bounds.
It writes each selected page's screenshot/DOM digest and one manifest into a new directory.
The manifest separates supplied/refused/unavailable request channels, disabled transports and unexercised interactions.
Each admitted resource receives its exact URL; no cookies or credentials are forwarded.
Compare verifies selected local artefacts and makes no network requests.
Capture accepts optional --observer and --vantage declarations. Labels do not verify network independence.
Compare reports capture conditions and every changed pixel in a bounded grid. Repeat --mask to exclude rectangles explicitly.

Browser installation is separate: run playwright install chromium explicitly.
The browser sandbox remains enabled. Use a disposable, network-restricted environment for untrusted pages.
Exit 0 means the operation completed; exit 2 means invalid input or an operation failure.
During capture, the first interrupt requests owned-output cleanup and exits 130.
A second interrupt forces emergency exit and may leave incomplete owned output.
`;

// Argument validation has bounded diagnostics. Runtime errors from the
// browser and filesystem may include whole URLs, paths and request details.
let operationFailure: string | null = null;
try {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.length === 1 && ['--help', '-h'].includes(argv[0]!) || argv.length === 2 && argv[0] === 'compare' && ['--help', '-h'].includes(argv[1]!)) {
    process.stdout.write(HELP);
  } else if (argv.length === 1 && argv[0] === '--version') {
    process.stdout.write(`${manifest.version}\n`);
  } else if (argv[0] === 'compare') {
    const options = parseCaptureCompareArguments(argv.slice(1));
    operationFailure = 'Comparison failed. Check the selected manifests and original files.';
    const comparison = await compareRenderedCaptures(options.leftManifest, options.rightManifest, undefined, options.masks,
      { ...(options.leftCaptureIndex !== undefined ? { left: options.leftCaptureIndex } : {}), ...(options.rightCaptureIndex !== undefined ? { right: options.rightCaptureIndex } : {}) });
    process.stdout.write(options.output === 'json'
      ? `${JSON.stringify(comparison, null, 2)}\n`
      : formatRenderedCaptureComparison(comparison));
  } else {
    const options = parseCaptureArguments(argv);
    operationFailure = 'Capture failed. Check the browser installation, selected input and output directory.';
    const navigationTargets = options.navigationPlanSource ? parseCaptureNavigationPlan(await readBoundedRegularTextFile(options.navigationPlanSource,
      { maximumBytes: MAX_CAPTURE_NAVIGATION_PLAN_BYTES, label: 'Selected navigation plan' })) : undefined;
    const interruption = createCaptureInterruption();
    const manifest = await (async () => {
      try {
        return await captureRenderedPage({ ...options, ...(navigationTargets ? { navigationTargets } : {}) }, { launchBrowser: launchCaptureBrowser, signal: interruption.signal });
      } catch (error) {
        if (interruption.signal.aborted) process.exitCode = 130;
        throw error;
      } finally {
        interruption.clear();
      }
    })();
    const capture = manifest.captures[0];
    if (!capture) throw new Error('Rendered capture completed without manifest evidence.');
    process.stdout.write(formatCaptureSuccess(capture.domain, options.outputDirectory));
  }
} catch (error) {
  const message = process.exitCode === 130 ? 'Rendered capture interrupted; owned output cleanup requested.'
    : operationFailure ?? (error instanceof Error ? error.message : 'Rendered capture failed.');
  process.stderr.write(`Capture error: ${sanitizeCaptureText(message, 500)}\n`);
  if (process.exitCode !== 130) process.exitCode = 2;
}
