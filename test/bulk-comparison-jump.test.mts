import assert from 'node:assert/strict';
import test from 'node:test';

import { comparisonJumpPlacement, sameComparisonPair } from '../frontend/src/lib/controllers/bulk-comparison-jump.ts';

const rows = Array.from({ length: 60 }, (_, index) => ({ domain: `row-${index}.example` }));
const place = (target: (typeof rows)[number] | null, filtered: typeof rows, currentPage: number, revealed = false) =>
  comparisonJumpPlacement({ target, results: rows, filtered, pageSize: 25, currentPage, revealed });

test('a compared result is placed on its filtered page and only counts as shown when it is mounted', () => {
  assert.deepEqual({ ...place(rows[30]!, rows, 2) }, { index: 30, position: 30, page: 2, shown: true });
  assert.equal(place(rows[30]!, rows, 1).shown, false);
  // Filters exclude it: it has no page, and is shown only when explicitly revealed on its own.
  const filtered = rows.filter((_, index) => index % 2 === 0);
  assert.deepEqual({ ...place(rows[31]!, filtered, 1) }, { index: 31, position: -1, page: 0, shown: false });
  assert.equal(place(rows[31]!, filtered, 1, true).shown, true);
  // A result no longer present is never shown, even when revealed.
  assert.deepEqual({ ...place({ domain: 'gone.example' }, rows, 1, true) }, { index: -1, position: -1, page: 0, shown: false });
  assert.deepEqual({ ...place(null, rows, 1) }, { index: -1, position: -1, page: 0, shown: false });
});

test('return to a comparison requires the same ordered pair to still be compared', () => {
  const [left, right] = [rows[0]!, rows[1]!];
  assert.equal(sameComparisonPair(true, [left, right], [left, right]), true);
  assert.equal(sameComparisonPair(true, [right, left], [left, right]), false);
  assert.equal(sameComparisonPair(false, [left, right], [left, right]), false);
  assert.equal(sameComparisonPair(true, [left, undefined], [left, right]), false);
});
