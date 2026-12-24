import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  formatSslblSnapshotHealth,
  sslblStatusMain,
} from '../tools/source-health.mts';
import {
  SSLBL_SNAPSHOT_EXPIRED_AGE_MS,
  SSLBL_SNAPSHOT_MAX_AGE_MS,
  sslblSnapshotHealth,
} from '../lib/sslbl-intelligence.mts';
import { SSLBL_CERTIFICATE_SNAPSHOT } from '../lib/sslbl-certificates.generated.mts';

function atAge(ageMs: number): string {
  return new Date(
    Date.parse(SSLBL_CERTIFICATE_SNAPSHOT.sourceUpdatedAt) + ageMs,
  ).toISOString();
}

describe('local SSLBL snapshot health command', () => {
  test('verifies only the frozen publication even after the old expiry deadline', () => {
    for (const age of [SSLBL_SNAPSHOT_MAX_AGE_MS + 1, SSLBL_SNAPSHOT_EXPIRED_AGE_MS + 1, 365 * 86_400_000]) {
      let stdout = '';
      assert.equal(sslblStatusMain(['--json'], {
        now: atAge(age),
        stdout: { write(value) { stdout += value; } },
      }), 0);
      const health = JSON.parse(stdout);
      assert.equal(health.state, 'historical');
      assert.equal(health.sourceUpdatedAt, SSLBL_CERTIFICATE_SNAPSHOT.sourceUpdatedAt);
      assert.equal(health.entryCount, 11_413);
    }
    const snapshot = { ...SSLBL_CERTIFICATE_SNAPSHOT, sourceDigestSha256: '0'.repeat(64) };
    assert.equal(sslblStatusMain([], { snapshot, stderr: { write() {} } }), 2);
  });

  test('formats bounded metadata and rejects unknown options', () => {
    const health = sslblSnapshotHealth({ now: atAge(1_000) });
    const output = formatSslblSnapshotHealth(health);
    assert.match(output, /Network requests: 0/u);
    assert.doesNotMatch(output, /fingerprintChunks|listing reason/iu);
    let stderr = '';
    assert.equal(sslblStatusMain(['--unknown'], {
      stdout: { write() {} },
      stderr: { write(value) { stderr += value; } },
    }), 2);
    assert.match(stderr, /Usage:/u);
  });
});
