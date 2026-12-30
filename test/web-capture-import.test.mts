import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { captureReviewFixture } from './capture-review-fixture.mts';
import { readWebCaptureManifest } from '../packages/interchange/web-capture-import.mts';
import {
  WEB_CAPTURE_SUMMARY_SCHEMA,
  WEB_CAPTURE_MANIFEST_SCHEMA,
  WEB_CAPTURE_MANIFEST_VERSION,
  parseWebCaptureManifest,
  parseWebCaptureSummary,
} from '../frontend/src/lib/analysis/web-capture-import.ts';

describe('sanitised web-capture import', () => {
  test('declared domains are not URLs and request omissions qualify both the capture and its findings', () => {
    const { manifest } = captureReviewFixture();
    const first = manifest.captures[0]!;
    const open = (domain: string, requestDomains: string[]) => readWebCaptureManifest({ ...manifest,
      captures: [{ ...first, domain, requestDomains, completeness: 'complete', pageBehaviour: { ...first.pageBehaviour, state: 'observed' } }] });
    const summary = (domain: string) => parseWebCaptureSummary({ schema: WEB_CAPTURE_SUMMARY_SCHEMA, schemaVersion: 1,
      source: manifest.source, captures: [{ domain, capturedAt: first.capturedAt, completeness: 'complete', pageTitle: 'Example' }] });
    for (const value of ['https://first.example/other.example', 'first.example/path', ' first.example', '192.0.2.1', 'mis_formed.example']) {
      assert.throws(() => open(value, []), /domain is invalid/u);
      assert.throws(() => summary(value), /domain is invalid/u);
    }
    const good = open('Bücher.example.', ['192.0.2.1', '[2001:db8::1]', 'LOCAL', 'bücher.example.']);
    assert.equal(good.captures[0]?.domain, 'xn--bcher-kva.example');
    assert.equal(summary('bücher.example.').findings[0]?.domain, good.captures[0]?.domain);
    assert.equal(good.captures[0]?.completeness, 'complete');
    const descriptions = good.document.findings.map(item => item.summary).join(' ');
    for (const host of ['192.0.2.1', '2001:db8::1', 'local', 'xn--bcher-kva.example']) assert.ok(descriptions.includes(host), host);
    const partial = open('first.example', ['other.example/ignored', 'bad_name.example', '192.0.2.1']);
    assert.equal(partial.captures[0]?.completeness, 'partial');
    assert.doesNotMatch(JSON.stringify(partial), /other\.example/u);
    assert.ok(partial.document.findings.length);
    for (const finding of partial.document.findings) {
      assert.equal(finding.completeness, 'partial');
      assert.match(finding.limitations.join(' '), /Invalid request hosts omitted: 2/u);
    }
  });

  test('accounts for supplied qualification omissions before summary and manifest projection', () => {
    const limitations = Array.from({ length: 8 }, (_, index) => `Qualification ${index + 1}`);
    const { manifest } = captureReviewFixture();
    const summary = parseWebCaptureSummary({ schema: WEB_CAPTURE_SUMMARY_SCHEMA, schemaVersion: 1,
      source: manifest.source, captures: [{ domain: 'capture.example', capturedAt: manifest.captures[0]!.capturedAt,
        completeness: 'complete', pageTitle: 'Example page', limitations }] });
    const capture = parseWebCaptureManifest({ ...manifest, schemaVersion: 2,
      captures: [{ ...manifest.captures[0]!, pageBehaviour: undefined, completeness: 'complete', limitations }] });
    for (const document of [summary, capture]) {
      assert.ok(document.findings.length > 0);
      for (const finding of document.findings) {
        assert.equal(finding.completeness, 'partial');
        assert.equal(finding.limitations.length, 8);
        assert.deepEqual(finding.limitations.slice(1, 7), limitations.slice(0, 6));
        assert.match(finding.limitations[7]!, /^2 supplied limitations were omitted /u);
      }
    }
  });

  test('preserves bounded declared conditions without inventing them for older captures', () => {
    const { manifest } = captureReviewFixture();
    assert.equal(readWebCaptureManifest(manifest).captures[0]!.conditions, null);
    const conditions = { browser: 'chromium', browserVersion: '151.0', viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1, locale: 'en-AU', timezone: 'UTC', colourScheme: 'light' };
    const declared = { ...manifest, captures: [{ ...manifest.captures[0]!, conditions, observerLabel: 'Analyst A', vantageLabel: 'Office' }] };
    const parsed = readWebCaptureManifest(declared);
    assert.deepEqual(parsed.captures[0]!.conditions, conditions);
    assert.equal(parsed.captures[0]!.observerLabel, 'Analyst A');
    const retained = parsed.document.findings.map(finding => finding.summary).join(' ');
    assert.match(retained, /1024.*768.*en-AU/u); assert.match(retained, /Analyst A/u);
    for (const [invalid, expected] of [
      [{ ...conditions, timezone: 'x'.repeat(81) }, /Capture timezone/u],
      [{ ...conditions, viewport: { width: 0, height: 768 } }, /Image width has an unsupported or malformed structure/u],
      [{ ...conditions, cookies: [] }, /Capture conditions has an unsupported or malformed structure/u],
    ] as const) {
      assert.throws(() => readWebCaptureManifest({ ...declared, captures: [{ ...declared.captures[0]!, conditions: invalid }] }), expected);
    }
  });
  test('requires explicit zones for the current manifest and rejects reader-only version 1', () => {
    const zoneLess = '2026-07-01T12:00:00.000';
    assert.throws(() => parseWebCaptureSummary({
      schema: WEB_CAPTURE_SUMMARY_SCHEMA,
      schemaVersion: 1,
      source: { name: 'Current summary', reference: null, collectedAt: zoneLess },
      captures: [{ domain: 'example.test', capturedAt: zoneLess, pageTitle: 'Fixture page' }],
    }), /explicit timezone/u);

    const manifest = (schemaVersion: number, capturedAt: string) => ({
      schema: WEB_CAPTURE_MANIFEST_SCHEMA,
      schemaVersion,
      source: { name: 'Capture manifest', reference: null, collectedAt: capturedAt },
      captures: [{
        domain: 'example.test',
        capturedAt,
        artifacts: [{
          kind: 'dom_digest', fileName: 'digest.json', mimeType: 'application/json',
          sha256: 'a'.repeat(64), bytes: 100,
        }],
      }],
    });
    assert.throws(() => parseWebCaptureManifest(manifest(WEB_CAPTURE_MANIFEST_VERSION, zoneLess)), /explicit timezone/u);
    assert.throws(
      () => parseWebCaptureManifest(manifest(1, '2026-07-01T12:00:00.000Z')),
      /schema version/u,
    );
    assert.equal(
      parseWebCaptureManifest(manifest(2, '2026-07-01T12:00:00.000+01:00')).findings[0]?.observedAt,
      '2026-07-01T11:00:00.000Z',
    );
  });

  test('converts bounded capture summaries into separately attributed findings', () => {
    const document = parseWebCaptureSummary({
      schema: WEB_CAPTURE_SUMMARY_SCHEMA,
      schemaVersion: 1,
      source: { name: 'Reviewed browser capture', reference: null, collectedAt: '2026-07-01T00:00:00Z' },
      captures: [{
        domain: 'example.test',
        capturedAt: '2026-07-01T00:00:00Z',
        completeness: 'partial',
        limitations: ['Client-side requests may be incomplete.'],
        pageTitle: 'Example sign-in',
        finalOrigin: 'https://example.test',
        screenshotSha256: 'a'.repeat(64),
        technologies: ['Example framework'],
        networkOrigins: ['https://static.example.test'],
      }],
    });
    assert.equal(document.findings.length, 1);
    assert.ok(document.findings.every((finding) => finding.domain === 'example.test'));
    assert.ok(document.findings.every((finding) => finding.completeness === 'partial'));
    assert.match(document.findings[0]?.limitations.join(' ') ?? '', /did not collect or independently verify/i);
    assert.match(document.findings[0]?.summary ?? '', /Example sign-in.*Example framework.*static\.example\.test.*SHA-256/is);
  });

  test('rejects complete URLs and unsupported raw capture fields', () => {
    const document = {
      schema: WEB_CAPTURE_SUMMARY_SCHEMA,
      schemaVersion: 1,
      source: { name: 'Capture', reference: null, collectedAt: null },
      captures: [{
        domain: 'example.test',
        capturedAt: '2026-07-01T00:00:00Z',
        finalOrigin: 'https://example.test',
      }],
    };
    assert.doesNotThrow(() => parseWebCaptureSummary(document));
    assert.throws(() => parseWebCaptureSummary({ ...document, captures: [{ ...document.captures[0], finalOrigin: 'https://example.test/private?token=secret' }] }), /origin without credentials/iu);
    assert.throws(() => parseWebCaptureSummary({ ...document, captures: [{ ...document.captures[0], rawHtml: '<p>private</p>' }] }), /unsupported fields/iu);
  });

  test('does not accept embedded screenshot data in place of a digest', () => {
    assert.throws(() => parseWebCaptureSummary({
      schema: WEB_CAPTURE_SUMMARY_SCHEMA,
      schemaVersion: 1,
      source: { name: 'Capture', reference: null, collectedAt: null },
      captures: [{
        domain: 'example.test',
        capturedAt: '2026-07-01T00:00:00Z',
        screenshotSha256: 'data:image/png;base64,private',
      }],
    }), /must be SHA-256/);
  });

  test('applies capture bounds before converting to the external-finding envelope', () => {
    assert.throws(() => parseWebCaptureSummary({
      schema: WEB_CAPTURE_SUMMARY_SCHEMA,
      schemaVersion: 1,
      source: { name: 'Capture', reference: null, collectedAt: null },
      captures: Array.from({ length: 26 }, (_, index) => ({
        domain: `site-${index}.example.test`,
        capturedAt: '2026-07-01T00:00:00Z',
        pageTitle: 'Observed page',
      })),
    }), /25-domain limit/);

    assert.throws(() => parseWebCaptureSummary({
      schema: WEB_CAPTURE_SUMMARY_SCHEMA,
      schemaVersion: 1,
      source: { name: 'Capture', reference: null, collectedAt: null },
      captures: Array.from({ length: 21 }, () => ({
        domain: 'example.test',
        capturedAt: '2026-07-01T00:00:00Z',
        pageTitle: 'Observed page',
      })),
    }), /20-summary per-domain limit/);
  });

  test('validates bounded capture artifact metadata without accepting artifact bytes', () => {
    const document = parseWebCaptureManifest({
      schema: WEB_CAPTURE_MANIFEST_SCHEMA,
      schemaVersion: 2,
      source: { name: 'Reviewed isolated capture', reference: 'capture-17', collectedAt: '2026-07-01T00:00:00Z' },
      captures: [{
        domain: 'example.test',
        capturedAt: '2026-07-01T00:00:00Z',
        completeness: 'partial',
        limitations: ['Client-side requests may be incomplete.'],
        page: { title: 'Example sign-in', finalOrigin: 'https://example.test' },
        requestDomains: ['static.example.test', 'api.example.test'],
        technologies: ['Example framework'],
        artifacts: [{
          kind: 'screenshot',
          fileName: 'capture.png',
          mimeType: 'image/png',
          sha256: 'a'.repeat(64),
          bytes: 120_000,
          width: 1440,
          height: 900,
        }, {
          kind: 'dom_digest',
          fileName: 'dom-digest.json',
          mimeType: 'application/json',
          sha256: 'b'.repeat(64),
          bytes: 800,
        }],
      }],
    });
    assert.equal(document.findings.length, 1);
    assert.match(document.findings[0]?.summary || '', /api\.example\.test.*1440x900.*DOM digest/isu);
    assert.match(document.findings[0]?.limitations.join(' ') || '', /artefact bytes and separate byte checks are not retained/iu);
  });

  test('partitions maximum bounded manifest metadata without slicing supported evidence', () => {
    const title = 'T'.repeat(300);
    const requestDomains = Array.from(
      { length: 30 },
      (_, index) => `asset-${String(index).padStart(2, '0')}-${'x'.repeat(24)}.example.test`,
    );
    const artifacts = [{
      kind: 'screenshot', fileName: 'maximum-capture.png', mimeType: 'image/png',
      sha256: 'a'.repeat(64), perceptualHash: '0123456789abcdef', bytes: 10_000,
      width: 1024, height: 768,
    }, {
      kind: 'dom_digest', fileName: 'maximum-dom-digest.json', mimeType: 'application/json',
      sha256: 'b'.repeat(64), bytes: 1_000,
    }];
    const document = parseWebCaptureManifest({
      schema: WEB_CAPTURE_MANIFEST_SCHEMA,
      schemaVersion: 2,
      source: { name: 'Local capture package', reference: null, collectedAt: '2026-08-01T00:00:00Z' },
      captures: [{
        domain: 'one.example.test', capturedAt: '2026-08-01T00:00:00Z', completeness: 'partial',
        conditions: { browser: 'B'.repeat(40), browserVersion: 'V'.repeat(80), viewport: { width: 4096, height: 4096 }, deviceScaleFactor: 8, locale: 'L'.repeat(80), timezone: 'Z'.repeat(80), colourScheme: 'dark' },
        observerLabel: 'O'.repeat(80), vantageLabel: 'N'.repeat(80),
        limitations: ['One bounded request was unavailable.'],
        page: { title, finalOrigin: 'https://one.example.test' },
        requestDomains,
        technologies: [],
        artifacts,
      }, {
        domain: 'two.example.test', capturedAt: '2026-08-01T00:01:00Z', completeness: 'complete',
        page: { title: 'Second capture', finalOrigin: 'https://two.example.test' },
        requestDomains: [], technologies: [], artifacts,
      }],
    });
    const first = document.findings.filter((finding) => finding.domain === 'one.example.test');
    assert.ok(first.length > 1);
    assert.ok(first.every((finding) => finding.completeness === 'partial' && finding.summary.length <= 900));
    const retained = first.map((finding) => finding.summary).join(' ');
    for (const [letter, count] of [['B', 40], ['V', 80], ['L', 80], ['Z', 80], ['O', 80], ['N', 80]] as const) assert.ok(retained.includes(letter.repeat(count)));
    assert.ok(retained.includes(title));
    for (const domain of requestDomains) assert.ok(retained.includes(domain), domain);
    assert.match(retained, /maximum-capture\.png.*maximum-dom-digest\.json/isu);
    assert.ok(document.findings.some((finding) => finding.domain === 'two.example.test'));
  });

  test('accepts current screenshot perceptual hashes and rejects reader-only version 1', () => {
    const current = parseWebCaptureManifest({
      schema: WEB_CAPTURE_MANIFEST_SCHEMA,
      schemaVersion: 2,
      source: { name: 'Local capture package', reference: null, collectedAt: '2026-08-01T00:00:00Z' },
      captures: [{
        domain: 'example.test',
        capturedAt: '2026-08-01T00:00:00Z',
        artifacts: [{
          kind: 'screenshot', fileName: 'capture.png', mimeType: 'image/png',
          sha256: 'a'.repeat(64), perceptualHash: '0123456789abcdef', bytes: 100, width: 100, height: 100,
        }],
      }],
    });
    assert.match(current.findings[0]?.summary ?? '', /dHash 0123456789abcdef/u);
    assert.throws(() => parseWebCaptureManifest({
      schema: WEB_CAPTURE_MANIFEST_SCHEMA,
      schemaVersion: 1,
      source: { name: 'Legacy capture', reference: null, collectedAt: null },
      captures: [{
        domain: 'example.test', capturedAt: '2026-08-01T00:00:00Z',
        artifacts: [{
          kind: 'screenshot', fileName: 'capture.png', mimeType: 'image/png',
          sha256: 'a'.repeat(64), perceptualHash: '0123456789abcdef', bytes: 100, width: 100, height: 100,
        }],
      }],
    }), /schema version/u);
  });

  test('rejects path traversal, archive payloads, and unsupported artifact declarations', () => {
    const base = {
      schema: WEB_CAPTURE_MANIFEST_SCHEMA,
      schemaVersion: 2,
      source: { name: 'Capture', reference: null, collectedAt: null },
      captures: [{
        domain: 'example.test',
        capturedAt: '2026-07-01T00:00:00Z',
        artifacts: [{
          kind: 'screenshot',
          fileName: '../capture.png',
          mimeType: 'image/png',
          sha256: 'a'.repeat(64),
          bytes: 100,
          width: 10,
          height: 10,
        }],
      }],
    };
    const baseCapture = base.captures[0]!;
    const baseArtifact = baseCapture.artifacts[0]!;
    assert.throws(() => parseWebCaptureManifest(base), /plain file name without a path/iu);
    assert.throws(() => parseWebCaptureManifest({
      ...base,
      captures: [{ ...baseCapture, archive: 'data:application/zip;base64,private' }],
    }), /unsupported fields or archive content/iu);
    assert.throws(() => parseWebCaptureManifest({
      ...base,
      captures: [{
        ...baseCapture,
        artifacts: [{
          ...baseArtifact,
          fileName: 'capture.zip',
          mimeType: 'application/zip',
        }],
      }],
    }), /MIME type is unsupported/iu);
  });
});
