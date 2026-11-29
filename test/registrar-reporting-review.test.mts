import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  MAX_ICANN_REPORT_BYTES,
  MAX_ICANN_REPORT_ROWS,
  buildRegistrarRouteReview,
  formatRegistrarRouteReview,
  main,
  parseArguments,
  summariseIcannReport,
} from '../tools/registrar-reporting-review.mts';
import { REGISTRAR_REPORTING_ROUTE_CATALOGUE } from '../packages/investigation/registrar-reporting-routes.mts';

const [ENTRY] = REGISTRAR_REPORTING_ROUTE_CATALOGUE;
assert.ok(ENTRY, 'the catalogue must not be empty');
const DAY_MS = 86_400_000;
const at = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS);
const catalogued = new Set(REGISTRAR_REPORTING_ROUTE_CATALOGUE.flatMap((item) => item.ianaIds));
const freeId = Math.max(...catalogued) + 1;

function report(rows: readonly (readonly (string | number)[])[]): string {
  return ['registrar-name,iana-id,total-domains,total-nameservers', ...rows.map((row) => row.join(','))].join('\n');
}

describe('registrar reporting-route review', () => {
  test('classifies entries as current, due and stale from the review clock', () => {
    const fresh = buildRegistrarRouteReview(at(ENTRY.reviewedAt, 1), 45, null);
    assert.equal(fresh.entries.find((item) => item.id === ENTRY.id)?.state, 'current');
    const due = buildRegistrarRouteReview(at(ENTRY.reviewAfter, -10), 45, null);
    assert.equal(due.entries.find((item) => item.id === ENTRY.id)?.state, 'due');
    const stale = buildRegistrarRouteReview(at(ENTRY.reviewAfter, 0), 45, null);
    assert.equal(stale.entries.find((item) => item.id === ENTRY.id)?.state, 'stale');
    assert.ok(formatRegistrarRouteReview(stale).includes(ENTRY.officialSourceUrl));
    assert.equal(Object.values(stale.counts).reduce((sum, count) => sum + count, 0), REGISTRAR_REPORTING_ROUTE_CATALOGUE.length);
  });

  test('ranks uncatalogued registrars from a supplied monthly report', () => {
    const summary = summariseIcannReport(report([
      ['Example Registrar A', ENTRY.ianaIds[0]!, 300, 0],
      ['"Example Registrar, B"', freeId, 600, 0],
      ['Example Registrar C', freeId + 1, 100, 0],
      ['Malformed row', 'not-an-id', 50, 0],
      ['Unreported count', freeId + 2, '', 0],
    ]), catalogued);
    assert.equal(summary.registrarCount, 3);
    assert.equal(summary.omittedRows, 2);
    assert.equal(summary.cataloguedShare, 0.3);
    assert.deepEqual(summary.largestUncatalogued.map((item) => item.ianaId), [freeId, freeId + 1]);
    assert.equal(summary.largestUncatalogued[0]?.registrarName, 'Example Registrar, B');
  });

  test('does not rank registry-sponsored names as a registrar gap or invent a share from zero domains', () => {
    const rank = summariseIcannReport(report([
      ['Zero registrations', freeId, 0, 0],
      ['Sponsoring registry', 9999, 400, 0],
    ]), catalogued);
    assert.deepEqual(rank.largestUncatalogued.map(item => item.ianaId), [freeId]);
    assert.equal(summariseIcannReport(report([['No domains', freeId, 0, 0]]), catalogued).cataloguedShare, null);
    assert.throws(() => summariseIcannReport(report([
      ['First report', freeId, 5, 0], ['Repeated identity', freeId, 9, 0],
    ]), catalogued), TypeError);
    assert.throws(() => summariseIcannReport('registrar-name,iana-id,total-domains,total-domains\nExample,1,2,3', catalogued), TypeError);
  });

  test('refuses a report without the expected columns or within its bounds', () => {
    assert.throws(() => summariseIcannReport('name,id\nExample,1', catalogued), /registrar-name column/u);
    assert.throws(() => summariseIcannReport(report([['Example', 'x', 'y', 0]]), catalogued), /no registrar rows/u);
    assert.throws(() => summariseIcannReport('x'.repeat(MAX_ICANN_REPORT_BYTES + 1), catalogued), /exceeded/u);
  });

  test('enforces the record limit with or without a final line break', () => {
    const rows = Array.from({ length: MAX_ICANN_REPORT_ROWS }, (_, index) => ['Example Registrar', freeId + index, 100, 0]);
    assert.equal(summariseIcannReport(report(rows), catalogued).registrarCount, rows.length);
    const oversized = report([...rows, ['Other Registrar', freeId + rows.length, 100, 0]]);
    for (const ending of ['', '\r\n']) {
      assert.throws(() => summariseIcannReport(oversized + ending, catalogued), RangeError);
    }
  });

  test('accepts only its declared arguments', async () => {
    assert.deepEqual(parseArguments(['--due-within', '30', '--json']), { dueWithinDays: 30, icannReport: null, json: true });
    for (const args of [['--due-within', '0'], ['--due-within', '1.5'], ['--unknown']]) assert.throws(() => parseArguments(args));
    let output = '';
    let errors = '';
    const code = await main(['--json'], {
      now: () => at(ENTRY.reviewedAt, 1),
      stdout: { write: (text: string) => { output += text; } },
      stderr: { write: (text: string) => { errors += text; } },
    });
    assert.equal(code, 0);
    assert.equal(errors, '');
    assert.equal(JSON.parse(output).entries.length, REGISTRAR_REPORTING_ROUTE_CATALOGUE.length);
    assert.equal(await main(['--unknown'], { stdout: { write: () => undefined }, stderr: { write: () => undefined } }), 2);
  });
});
