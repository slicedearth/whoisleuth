import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  buildBalancedBrowserShardPlan,
  MAX_TIMING_PROVENANCE,
  parsePlaywrightTimingData,
  verificationTestInventoryFingerprint,
  parseVerificationTimingProfile,
  VERIFICATION_TIMING_PROFILE_PATH,
} from '../tools/verification-timing-profile.mts';

function rawProfile(): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`../${VERIFICATION_TIMING_PROFILE_PATH}`, import.meta.url), 'utf8')) as Record<string, unknown>;
}

test('requires a clean run and an initial pass even when the report shows only one result', () => {
  const fixture = (retry: number, errors: unknown[]) => ({
    errors,
    stats: { expected: 1, unexpected: 0, flaky: 0, skipped: 0 },
    suites: [{ specs: [{
      file: 'e2e/example.spec.ts',
      tests: [{ status: 'expected', results: [{ status: 'passed', duration: 10, retry }] }],
    }] }],
  });
  assert.equal(parsePlaywrightTimingData(fixture(0, [])).get('e2e/example.spec.ts'), 10);
  assert.throws(() => parsePlaywrightTimingData(fixture(1, [])), /no retries/u);
  assert.throws(() => parsePlaywrightTimingData(fixture(0, [{ message: 'Fixture teardown failed' }])), /run errors/u);
});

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

test('unit and browser lanes keep the entire inventory across the former combined limit', () => {
  const retained = rawProfile();
  const records = retained.files as Array<{ file: string; lane: string }>;
  const row = (lane: string) => {
    const item = records.find((candidate) => candidate.lane === lane);
    assert.ok(item);
    return item;
  };
  const setup = row('browser_setup');
  const browser = Array.from({ length: 8 }, (_, n) => ({ ...row('browser'), file: `e2e/flow-${n}.spec.ts` }));
  const units = Array.from({ length: 1_001 }, (_, n) => ({ ...row('unit'), file: `test/data-${n}.test.mts`, weightMs: 1 }));
  for (const count of [999, 1_000, 1_001]) {
    const files = [...units.slice(0, count - 9), ...browser, setup];
    const inventory = files.map((item) => item.file);
    const inventoryFingerprint = verificationTestInventoryFingerprint(inventory);
    const profile = parseVerificationTimingProfile(JSON.stringify({ ...retained, files, inventoryFingerprint }));
    assert.deepEqual(profile.files.map((entry) => entry.file).sort(), inventory.sort());
    const plan = buildBalancedBrowserShardPlan(profile, 4, [...inventory].reverse());
    assert.equal(plan.inventoryFingerprint, inventoryFingerprint);
    assert.deepEqual(plan.setupFiles, [setup.file]);
    assert.deepEqual(plan.shards.flatMap((shard) => shard.files).sort(), browser.map((entry) => entry.file));
    assert.deepEqual(plan.unmeasuredFiles, []);
  }
  const combined = [...units.slice(0, 850), ...Array.from({ length: 700 }, (_, index) => ({
    ...row('browser'), file: `e2e/retained-evidence-review-client-journey-${index}.spec.ts`, weightMs: 1,
  })), setup];
  const names = combined.map(item => item.file);
  const expanded = JSON.stringify({ ...retained, files: combined, inventoryFingerprint: verificationTestInventoryFingerprint(names) }, null, 2);
  assert.ok(Buffer.byteLength(expanded) > 256 * 1024);
  assert.deepEqual(parseVerificationTimingProfile(expanded).files.map(item => item.file).sort(), names.sort());
  assert.throws(() => verificationTestInventoryFingerprint(units.map((item) => item.file)), /lane/u);
  const full = Array.from({ length: 1_000 }, (_, n) => `e2e/check-${n}.spec.ts`);
  assert.throws(() => verificationTestInventoryFingerprint([...full, setup.file]), /lane/u);
});
