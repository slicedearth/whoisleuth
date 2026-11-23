import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Writable } from 'node:stream';

import EXIT_CODES from '../cli/exit-codes.mts';
import { REGISTRAR_ROUTE_SCHEMA, REGISTRAR_ROUTE_SCHEMA_VERSION } from '../cli/registrar-route.mts';
import { runCli } from '../cli/runner.mts';
import { REGISTRAR_REPORTING_ROUTE_CATALOGUE } from '../packages/investigation/registrar-reporting-routes.mts';

// Values come from the catalogue itself, so adding or rechecking an entry needs
// no test change; only the command contract is fixed here.
const [ENTRY] = REGISTRAR_REPORTING_ROUTE_CATALOGUE;
assert.ok(ENTRY, 'the catalogue must not be empty');
const IANA_ID = String(ENTRY.ianaIds[0]);
const DAY_MS = 86_400_000;
const at = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString();
const WITHIN_REVIEW = at(ENTRY.reviewedAt, 1);
const AFTER_REVIEW = at(ENTRY.reviewAfter, 1);

function capture() {
  let value = '';
  return {
    stream: new Writable({ write(chunk, _encoding, callback) { value += chunk.toString(); callback(); } }),
    value: () => value,
  };
}

async function run(args: string[], now = WITHIN_REVIEW) {
  const stdout = capture();
  const stderr = capture();
  let collectionStarted = false;
  const code = await runCli(args, {
    stdout: stdout.stream,
    stderr: stderr.stream,
    now: () => now,
    runUnifiedLookup: async () => { collectionStarted = true; },
  });
  return { code, stdout: stdout.value(), stderr: stderr.value(), collectionStarted };
}

describe('registrar-route command', () => {
  test('shows one catalogued route offline with its notes', async () => {
    const json = await run(['registrar-route', IANA_ID, '--json']);
    assert.equal(json.code, EXIT_CODES.SUCCESS);
    assert.equal(json.collectionStarted, false);
    const document = JSON.parse(json.stdout);
    assert.equal(document.schema, REGISTRAR_ROUTE_SCHEMA);
    assert.equal(document.version, REGISTRAR_ROUTE_SCHEMA_VERSION);
    assert.equal(document.request.ianaId, IANA_ID);
    assert.equal(document.resolution.state, 'found');
    assert.equal(document.resolution.route.contact, ENTRY.contact);
    assert.deepEqual(document.resolution.route.reportingNotes, ENTRY.reportingNotes);

    const terminal = await run(['registrar-route', `0${IANA_ID}`, '--no-color']);
    assert.equal(terminal.code, EXIT_CODES.SUCCESS);
    assert.ok(terminal.stdout.includes(ENTRY.contact));
    assert.ok(terminal.stdout.includes(ENTRY.officialSourceUrl));
    for (const note of ENTRY.reportingNotes) assert.ok(terminal.stdout.includes(note));
  });

  test('withholds a route after its recheck date and reports uncatalogued IDs', async () => {
    const stale = JSON.parse((await run(['registrar-route', IANA_ID, '--json'], AFTER_REVIEW)).stdout);
    assert.equal(stale.resolution.state, 'stale');
    assert.equal(stale.resolution.route, null);
    assert.ok(!(await run(['registrar-route', IANA_ID, '--no-color'], AFTER_REVIEW)).stdout.includes(ENTRY.contact));

    const unknownId = String(Math.max(...REGISTRAR_REPORTING_ROUTE_CATALOGUE.flatMap((item) => item.ianaIds)) + 1);
    const missing = JSON.parse((await run(['registrar-route', unknownId, '--json'])).stdout);
    assert.equal(missing.resolution.state, 'not_catalogued');
  });

  test('lists every entry with its review state when no ID is given', async () => {
    const document = JSON.parse((await run(['registrar-route', '--json'])).stdout);
    assert.equal(document.request, null);
    assert.equal(document.resolution, null);
    assert.equal(document.catalogue.entryCount, REGISTRAR_REPORTING_ROUTE_CATALOGUE.length);
    assert.equal(document.catalogue.entries.length, REGISTRAR_REPORTING_ROUTE_CATALOGUE.length);
    assert.ok(document.catalogue.entries.every((item: { state: string }) => item.state === 'current'));
    const later = JSON.parse((await run(['registrar-route', '--json'], AFTER_REVIEW)).stdout);
    assert.ok(later.catalogue.entries.some((item: { state: string }) => item.state === 'stale'));

    const terminal = await run(['registrar-route', '--no-color']);
    assert.ok(terminal.stdout.includes(ENTRY.registrarLabel));
  });

  test('rejects an identifier that is not a positive number as a usage error', async () => {
    for (const value of ['abc', '0', '1.5', '123456789']) {
      const result = await run(['registrar-route', value]);
      assert.equal(result.code, EXIT_CODES.USAGE, value);
      assert.equal(result.stdout, '');
    }
  });
});
