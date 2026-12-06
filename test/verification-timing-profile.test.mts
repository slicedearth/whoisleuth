import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  MAX_TIMING_PROVENANCE,
  parseVerificationTimingProfile,
  VERIFICATION_TIMING_PROFILE_PATH,
} from '../tools/verification-timing-profile.mts';

function rawProfile(): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`../${VERIFICATION_TIMING_PROFILE_PATH}`, import.meta.url), 'utf8')) as Record<string, unknown>;
}

test('rejects missing, duplicate, unknown, malformed, and unmeasured timing identities', () => {
  const retained = rawProfile();
  const inventory = (retained.files as Array<{ file: string }>).map((item) => item.file);
  assert.doesNotThrow(() => parseVerificationTimingProfile(JSON.stringify(retained), inventory));
  const variants: Array<readonly [string, RegExp, (value: Record<string, unknown>) => void]> = [
    ['missing', /inventory mismatch: 1 missing and 0 unknown/u, (value) => { (value.files as unknown[]).pop(); }],
    ['duplicate', /test identities must not repeat/u, (value) => { (value.files as unknown[]).push(structuredClone((value.files as unknown[])[0])); }],
    ['unknown', /inventory mismatch: 0 missing and 1 unknown/u, (value) => {
      const files = value.files as Array<Record<string, unknown>>;
      const unit = files.find((item) => item.lane === 'unit');
      assert.ok(unit);
      files.push({ ...unit, file: 'test/unknown.test.mts' });
    }],
    ['malformed', /repository-relative maintained test identity/u, (value) => { ((value.files as Array<Record<string, unknown>>)[0]!).file = '../outside.test.mts'; }],
    ['unmeasured', /Timing weight .* must be an integer between 1 and/u, (value) => { ((value.files as Array<Record<string, unknown>>)[0]!).weightMs = 0; }],
    ['excess provenance', /must retain 1 to \d+ provenance records/u, (value) => {
      const provenance = value.provenance as Array<Record<string, unknown>>;
      while (provenance.length <= MAX_TIMING_PROVENANCE) {
        provenance.push({
          id: `unit-excess-${provenance.length}`,
          lane: 'unit',
          environmentClass: 'fixture',
          sampleBasis: 'fixture',
          sampleCount: 1,
        });
      }
    }],
  ];
  for (const [label, expected, mutate] of variants) {
    const value = rawProfile();
    mutate(value);
    assert.throws(() => parseVerificationTimingProfile(JSON.stringify(value), inventory), expected, label);
  }
});
