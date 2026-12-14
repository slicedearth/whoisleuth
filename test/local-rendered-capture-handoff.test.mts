import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildLocalRenderedCaptureHandoff } from '../frontend/src/lib/analysis/local-rendered-capture-handoff.ts';

describe('local rendered-capture handoff', () => {
  test('builds one explicit installed-companion command for the exact retained URL', () => {
    const handoff = buildLocalRenderedCaptureHandoff(
      'https://login.review.example/session?flow=fixture#step',
      new Date('2026-09-04T05:06:07.000Z'),
    );
    assert.equal(handoff.hostname, 'login.review.example');
    assert.equal(handoff.outputDirectory, '~/whoisleuth-capture-login.review.example-20260904T050607Z');
    assert.equal(handoff.manifestPath, `${handoff.outputDirectory}/manifest.json`);
    assert.equal(
      handoff.command,
      "./node_modules/.bin/whoisleuth-capture 'https://login.review.example/session?flow=fixture#step' --output-dir ~/whoisleuth-capture-login.review.example-20260904T050607Z --authorize-rendered-capture",
    );
  });

  test('quotes apostrophes without opening a shell argument boundary', () => {
    const handoff = buildLocalRenderedCaptureHandoff(
      "https://review.example/a'b",
      new Date('2026-09-04T00:00:00.000Z'),
    );
    assert.ok(handoff.command.includes(`a'\"'\"'b`));
  });

  test('PowerShell keeps the entire Incident URL literal and uses the same home-relative destination', () => {
    const now = new Date('2026-09-04T00:00:00.000Z');
    const fragment = 'a'.repeat(1_100);
    const url = `https://review.example/a'b'c?x=%25&stage=$HOME#${fragment}`;
    const original = buildLocalRenderedCaptureHandoff(url, now);
    const windows = buildLocalRenderedCaptureHandoff(url, now, 'powershell');
    assert.equal(windows.exactUrl, url);
    assert.equal(windows.manifestPath, original.manifestPath);
    assert.ok(windows.command.includes(
      `'https://review.example/a''b''c?x=%25&stage=$HOME#${fragment}' --output-dir "$HOME/${original.outputDirectory.slice(2)}"`,
    ));
    assert.match(windows.command, /^node .*\/whoisleuth-capture\.mjs /u);
    assert.ok(windows.command.endsWith('--authorize-rendered-capture'));
  });

  test('rejects invalid URLs and non-default ports', () => {
    assert.throws(() => buildLocalRenderedCaptureHandoff('review.example'), /absolute HTTP\(S\)/u);
    assert.throws(
      () => buildLocalRenderedCaptureHandoff('https://review.example:8443/path'),
      /non-default target port/u,
    );
  });
});
