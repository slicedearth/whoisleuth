import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observationText, relativeDate, sameValue, type Observation } from '../frontend/src/lib/investigation-observation.ts';

const observation: Observation = {
  subject: 'reviewed.example', field: 'Registrar', value: 'Fixture Registrar', source: 'RDAP',
  time: '2026-07-01T10:00:00.000Z', note: 'Partial', tool: 'Lookup',
};

test('a kept value is the same only when its subject, source, time and qualification all agree', () => {
  assert.equal(sameValue(observation, { ...observation }), true);
  // The place it was opened from is not part of the value.
  assert.equal(sameValue(observation, { ...observation, target: '#registry' }), true);
  for (const change of [
    { subject: 'other.example' }, { field: 'Registrant' }, { value: 'Another Registrar' }, { source: 'WHOIS' },
    { time: '2026-07-01T10:00:00.001Z' }, { time: null }, { note: '' }, { tool: 'Bulk' },
  ] satisfies Partial<Observation>[]) assert.equal(sameValue(observation, { ...observation, ...change }), false, JSON.stringify(change));
});

test('copied text carries the source and time, and says so when the time is unknown', () => {
  const lines = observationText(observation).split('\n');
  assert.equal(lines.length, 4);
  for (const [index, parts] of [['reviewed.example', 'Registrar'], ['Fixture Registrar'], ['RDAP', '2026-07-01T10:00:00.000Z'], ['Partial']].entries()) {
    for (const part of parts) assert.ok(lines[index]!.includes(part), part);
  }
  const undated = observationText({ ...observation, time: null, note: '' }).split('\n');
  assert.equal(undated.length, 3);
  assert.match(undated[2]!, /unknown/iu);
});

test('an age is given only for a real instant, and never rounds a partial day up', () => {
  const now = Date.parse('2026-07-10T12:00:00.000Z');
  assert.match(relativeDate('2026-07-08T12:00:00.000Z', now), /2 days ago/u);
  assert.equal(relativeDate('2026-07-07T12:00:01.000Z', now), relativeDate('2026-07-08T12:00:00.000Z', now));
  assert.match(relativeDate('2026-07-12T12:00:00.000Z', now), /in 2 days/u);
  assert.match(relativeDate('2026-07-10T11:59:00.000Z', now), /<1 day ago/u);
  assert.match(relativeDate('2026-07-10T12:01:00.000Z', now), /in <1 day/u);
  // A date without a time names a day, not an instant.
  for (const value of ['2026-07-08', 'Tomorrow', '', null, undefined]) assert.equal(relativeDate(value, now), '', String(value));
});
