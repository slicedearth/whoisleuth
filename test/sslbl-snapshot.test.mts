import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  MAX_SSLBL_SOURCE_BYTES,
  MAX_SSLBL_SNAPSHOT_SHRINK_RATIO,
  assessSslblSnapshotUpdate,
  buildSslblSnapshotModule,
  parseSslblCertificateCsv,
  parseSslblSnapshotArguments,
} from '../tools/sslbl-snapshot.mts';
import { readFile } from 'node:fs/promises';
import { SSLBL_CERTIFICATE_SNAPSHOT } from '../lib/sslbl-certificates.generated.mts';
import { buildSslblSnapshotData } from '../lib/sslbl-source.mts';
import { admitSslblSnapshot } from '../lib/sslbl-intelligence.mts';
import { MAX_SSLBL_SNAPSHOT_ENTRIES } from '../packages/contracts/sslbl-snapshot.mts';
import {
  packSslblFingerprints, packedSslblFingerprintLength, readPackedSslblFingerprintChunks, sslblFingerprintChunks, unpackSslblFingerprintChunks,
} from '../lib/sslbl-fingerprint-packing.mts';

const HEADER = `################################################################
# abuse.ch SSLBL SSL Certificate Blacklist (SHA1 Fingerprints) #
# Last updated: 2026-07-29 08:12:44 UTC                        #
# Listingdate,SHA1,Listingreason
`;

function currentSnapshot(fingerprints: readonly string[], overrides: Record<string, unknown> = {}) {
  const sorted = [...fingerprints].sort();
  return {
    sourceUpdatedAt: '2026-07-28T08:12:44.000Z',
    sourceDigestSha256: 'd'.repeat(64),
    entriesDigestSha256: createHash('sha256').update(sorted.join('\n'), 'utf8').digest('hex'),
    entryCount: sorted.length,
    fingerprintChunks: [sorted.join('\n') + '\n'],
    ...overrides,
  };
}

describe('SSLBL snapshot generator', () => {
  test('normalizes a bounded operator-downloaded feed and omits reasons', () => {
    const raw = `${HEADER}2026-07-29 08:12:44,${'b'.repeat(40)},Fixture family C&C
2026-07-29 08:12:40,${'a'.repeat(40)},Another fixture reason
`;
    const parsed = parseSslblCertificateCsv(raw);
    assert.equal(parsed.sourceUpdatedAt, '2026-07-29T08:12:44.000Z');
    assert.deepEqual(parsed.fingerprints, ['a'.repeat(40), 'b'.repeat(40)]);
    assert.match(parsed.sourceDigestSha256, /^[a-f0-9]{64}$/u);
    const output = buildSslblSnapshotModule(parsed, '2026-07-29T09:00:00.000Z');
    assert.match(output, /entryCount: 2/u);
    assert.doesNotMatch(output, /Fixture family|Another fixture reason/u);
  });

  test('rejects malformed, duplicate, empty, and oversized feeds', () => {
    assert.throws(() => parseSslblCertificateCsv(''), /between 1 byte/iu);
    assert.throws(
      () => parseSslblCertificateCsv(`${HEADER}bad row\n`),
      /malformed row/iu,
    );
    const duplicate = `${HEADER}2026-07-29 08:12:44,${'a'.repeat(40)},One
2026-07-29 08:12:44,${'a'.repeat(40)},Two
`;
    assert.throws(() => parseSslblCertificateCsv(duplicate), /duplicate fingerprint/iu);
    assert.throws(
      () => parseSslblCertificateCsv('x'.repeat(MAX_SSLBL_SOURCE_BYTES + 1)),
      /between 1 byte/iu,
    );
  });

  test('requires an input path and bounds CLI options', () => {
    assert.deepEqual(
      parseSslblSnapshotArguments([
        '--input=/tmp/feed.csv',
        '--output=/tmp/snapshot.mts',
        '--generated-at=2026-07-29T09:00:00Z',
      ]),
      {
        input: '/tmp/feed.csv',
        output: '/tmp/snapshot.mts',
        generatedAt: '2026-07-29T09:00:00.000Z',
        checkOnly: false,
        allowLargeShrink: false,
      },
    );
    assert.deepEqual(
      parseSslblSnapshotArguments([
        '--input=/tmp/feed.csv',
        '--generated-at=2026-07-29T09:00:00Z',
        '--check-only',
        '--allow-large-shrink',
      ]),
      {
        input: '/tmp/feed.csv',
        output: 'lib/sslbl-certificates.generated.mts',
        generatedAt: '2026-07-29T09:00:00.000Z',
        checkOnly: true,
        allowLargeShrink: true,
      },
    );
    assert.throws(() => parseSslblSnapshotArguments([]), /input/iu);
    assert.throws(
      () => parseSslblSnapshotArguments(['--input=/tmp/feed.csv', '--generated-at=2026-07-29T09:00:00']),
      /explicit timezone/iu,
    );
    assert.equal(
      parseSslblSnapshotArguments(['--input=/tmp/feed.csv', '--generated-at=2026-07-29T09:00:00+01:00']).generatedAt,
      '2026-07-29T08:00:00.000Z',
    );
    assert.throws(
      () => parseSslblSnapshotArguments(['--input=/tmp/feed.csv', '--unexpected=yes']),
      /unknown option/iu,
    );
  });

  test('reports update deltas and rejects rollback, future data, and implausible shrinkage', () => {
    const retained = Array.from({ length: 8 }, (_, index) => index.toString(16).padStart(40, '0'));
    const added = 'f'.repeat(40);
    const next = {
      sourceUpdatedAt: '2026-07-29T08:12:44.000Z',
      sourceDigestSha256: 'e'.repeat(64),
      entriesDigestSha256: createHash('sha256').update([...retained, added].sort().join('\n'), 'utf8').digest('hex'),
      fingerprints: [...retained, added].sort(),
    };
    const assessment = assessSslblSnapshotUpdate(next, '2026-07-29T09:00:00.000Z', {
      currentSnapshot: currentSnapshot(retained),
    });
    assert.deepEqual(
      { added: assessment.added, removed: assessment.removed, unchanged: assessment.unchanged },
      { added: 1, removed: 0, unchanged: 8 },
    );
    assert.throws(
      () => assessSslblSnapshotUpdate(
        { ...next, sourceUpdatedAt: '2026-07-27T08:12:44.000Z' },
        '2026-07-29T09:00:00.000Z',
        { currentSnapshot: currentSnapshot(retained) },
      ),
      /moved backwards/iu,
    );
    assert.throws(
      () => assessSslblSnapshotUpdate(next, '2026-07-29T07:00:00.000Z', {
        currentSnapshot: currentSnapshot(retained),
      }),
      /must not be later/iu,
    );
    const kept = retained.slice(0, Math.floor(retained.length * (1 - MAX_SSLBL_SNAPSHOT_SHRINK_RATIO)) - 1);
    const shrunk = {
      sourceUpdatedAt: '2026-07-29T08:12:44.000Z',
      sourceDigestSha256: 'e'.repeat(64),
      entriesDigestSha256: createHash('sha256').update(kept.join('\n'), 'utf8').digest('hex'),
      fingerprints: kept,
    };
    assert.throws(
      () => assessSslblSnapshotUpdate(shrunk, '2026-07-29T09:00:00.000Z', {
        currentSnapshot: currentSnapshot(retained),
      }),
      /allow-large-shrink/iu,
    );
    assert.equal(
      assessSslblSnapshotUpdate(shrunk, '2026-07-29T09:00:00.000Z', {
        currentSnapshot: currentSnapshot(retained),
        allowLargeShrink: true,
      }).largeShrink,
      true,
    );
  });
});

describe('packed SSLBL snapshot storage', () => {
  const fingerprintsOf = (chunks: readonly string[]) => chunks.join('').split('\n').filter(Boolean);

  test('the checked-in module is exactly the generator packing of its own entries and keeps the snapshot shape', async () => {
    const text = await readFile(new URL('../lib/sslbl-certificates.generated.mts', import.meta.url), 'utf8');
    const fingerprints = fingerprintsOf(SSLBL_CERTIFICATE_SNAPSHOT.fingerprintChunks);
    assert.equal(fingerprints.length, SSLBL_CERTIFICATE_SNAPSHOT.entryCount);
    assert.deepEqual(fingerprints, [...new Set(fingerprints)].sort());
    assert.equal(createHash('sha256').update(fingerprints.join('\n'), 'utf8').digest('hex'), SSLBL_CERTIFICATE_SNAPSHOT.entriesDigestSha256);
    const { sourceUpdatedAt, sourceDigestSha256, entriesDigestSha256, generatedAt } = SSLBL_CERTIFICATE_SNAPSHOT;
    assert.equal(buildSslblSnapshotModule({ sourceUpdatedAt, sourceDigestSha256, entriesDigestSha256, fingerprints }, generatedAt), text);
    const data = buildSslblSnapshotData({ sourceUpdatedAt, sourceDigestSha256, entriesDigestSha256, fingerprints }, generatedAt);
    assert.deepEqual({ ...SSLBL_CERTIFICATE_SNAPSHOT }, { ...data });
    assert.ok(Object.isFrozen(SSLBL_CERTIFICATE_SNAPSHOT) && Object.isFrozen(SSLBL_CERTIFICATE_SNAPSHOT.fingerprintChunks));
    assert.equal(admitSslblSnapshot(SSLBL_CERTIFICATE_SNAPSHOT).entryCount, fingerprints.length);
    assert.doesNotMatch(text, /[a-f0-9]{40}\\n/u, 'no hex fingerprint list remains in storage');
  });

  test('packing round-trips any bounded sorted fingerprint set, including every padding length', () => {
    for (const count of [1, 2, 3, 80, 81, 150, 151]) {
      const fingerprints = Array.from({ length: count }, (_, index) => createHash('sha1').update(`fixture-${index}`).digest('hex')).sort();
      const packed = packSslblFingerprints(fingerprints);
      assert.equal(packed.length, packedSslblFingerprintLength(count));
      assert.deepEqual(unpackSslblFingerprintChunks(packed, count), sslblFingerprintChunks(fingerprints), String(count));
    }
  });

  test('decoding validates the declared count, length, alphabet and canonical form before expanding entries', () => {
    const fingerprints = ['0'.repeat(40), 'f'.repeat(40)];
    const packed = packSslblFingerprints(fingerprints);
    assert.ok(packed.endsWith('/w=='));
    const rejected: Array<[unknown, unknown, RegExp]> = [
      [packed, 0, /between 1 and/u], [packed, MAX_SSLBL_SNAPSHOT_ENTRIES + 1, /between 1 and/u], [packed, 1.5, /between 1 and/u],
      [packed, 3, /declared entry count/u], [packed.slice(1), 2, /declared entry count/u], [42, 2, /declared entry count/u],
      [`${packed.slice(0, -2)}A=`, 2, /non-canonical padding/u], [`*${packed.slice(1)}`, 2, /alphabet/u],
      // The final ff byte encodes as /w==; x sets trailing bits that a canonical encoder leaves at zero.
      [`${packed.slice(0, -3)}x==`, 2, /not canonical base64/u],
    ];
    for (const [value, count, pattern] of rejected) {
      assert.throws(() => unpackSslblFingerprintChunks(value, count), pattern, `${String(count)} ${String(value).slice(0, 12)}`);
      assert.deepEqual(readPackedSslblFingerprintChunks(value, count), [], 'the module-load form yields no entries');
    }
    // An empty chunk list fails snapshot admission rather than matching nothing as a complete miss.
    assert.throws(() => admitSslblSnapshot({ ...SSLBL_CERTIFICATE_SNAPSHOT, fingerprintChunks: readPackedSslblFingerprintChunks('', 2) }), /Invalid/u);
    assert.throws(() => packSslblFingerprints(['A'.repeat(40)]), /lowercase/u);
  });
});
