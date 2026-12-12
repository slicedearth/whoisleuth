import assert from 'node:assert/strict';
import test from 'node:test';
import { brandApplicationLabels, compareTldApplicationCsv, compareTldApplicationEditions } from '../frontend/src/lib/analysis/tld-application-review.ts';

test('matches exact IDNA labels and keeps replacement records and status separate', () => {
  const terms = brandApplicationLabels({ name: 'Example Brand', officialDomains: ['example.com.au'], productNames: ['Bücher', 'Two words'] });
  assert.deepEqual(terms, ['example', 'xn--bcher-kva']);
  const result = compareTldApplicationCsv([
    '\uFEFF"Please note: this synthetic source has a preface."',
    'Priority,Primary String,Primary String Unicode Label,Application ID,Applicant Name,Application Status',
    '1,example,,A1,"Example, Ltd",Active', '1,example,,A1-R,"Example, Ltd",Deactivated',
    '2,xn--bcher-kva,bücher,A2,Example A,Withdrawn',
    '2,xn--bcher-kva,bücher,A2,Example A,Withdrawn',
    '3,examples,,A3,Example B,Active', '4,xn--bcher-kva,different,A4,Example C,Active',
  ].join('\r\n'), terms);
  assert.deepEqual(result.matches.map(({ id, status }) => [id, status]), [
    ['A1', 'Active'], ['A1-R', 'Deactivated'], ['A2', 'Withdrawn'],
  ]);
  assert.equal(result.unreadable, 1);
});

test('conflicting application rows and ambiguous columns cannot become a positive match', () => {
  const header = 'Primary String,Application ID,Applicant Name,Application Status';
  const conflict = compareTldApplicationCsv([header, 'example,EX-A,Example,Active', 'example,EX-A,Example,Withdrawn'].join('\n'), ['.EXAMPLE']);
  assert.equal(conflict.conflicts, 1);
  assert.deepEqual(conflict.matches, []);
  assert.throws(() => compareTldApplicationCsv(header + ',Applied-for String', ['example']), /unambiguous/u);
  assert.throws(() => compareTldApplicationCsv(header, ['example.net']), /one exact DNS label/u);
});

const EDITION_HEADER = 'Priority,Primary String,Primary String Unicode Label,Application ID,Applicant Name,Application Status,Application Type,Contention Set';
const edition = (...rows: string[]) => ['﻿"Please note: synthetic edition."', EDITION_HEADER, ...rows].join('\r\n');

test('two dated editions keep an original and its replacement apart and never read absence as withdrawal', () => {
  const earlier = edition(
    '1,example,,EX1,Example Registry,Active,New gTLD,CS-1',
    '1,examplereplacement,,EX1,Example Registry,Active,Replacement String,',
    '2,xn--bcher-kva,bücher,EX2,Example Books,Active,New gTLD,',
    '3,exampleshop,,EX3,Example Shop,Active,New gTLD,CS-1',
    '4,unrelated,,EX4,Other Registry,Active,New gTLD,',
    '4,unrelated,,EX4,Other Registry,Active,New gTLD,',
  );
  const later = edition(
    '1,example,,EX1,Example Registry,Deactivated,New gTLD,',
    '1,examplereplacement,,EX1,Example Registry,Active,Replacement String,',
    '2,xn--bcher-kva,bücher,EX2,Example Books,Withdrawn,New gTLD,',
    '5,examplenew,,EX5,Example New,Active,New gTLD,',
    '4,unrelated,,EX4,Other Registry,Active,New gTLD,',
  );
  const result = compareTldApplicationEditions(earlier, later, ['example', 'examplereplacement', 'bücher', 'exampleshop', 'examplenew']);
  assert.equal(result.pairing, 'id_and_role');
  assert.equal(result.contentionCompared, true);
  const row = (id: string, role: string) => result.relevant.find(item => item.id === id && item.role === role);
  assert.deepEqual(row('EX1', 'original')?.changes, ['status_changed', 'contention_changed']);
  assert.equal(row('EX1', 'original')?.finalStatus, 'Deactivated');
  assert.deepEqual(row('EX1', 'replacement')?.changes, ['unchanged']);
  assert.equal(row('EX1', 'replacement')?.later?.label, 'examplereplacement');
  assert.deepEqual(row('EX2', 'original')?.changes, ['status_changed']);
  assert.equal(row('EX2', 'original')?.finalStatus, 'Withdrawn');
  // A record missing from the later file is reported as missing, with no status inferred.
  assert.deepEqual(row('EX3', 'original')?.changes, ['not_in_later']);
  assert.equal(row('EX3', 'original')?.finalStatus, null);
  assert.deepEqual(row('EX5', 'original')?.changes, ['not_in_earlier']);
  assert.equal(result.relevant.some(item => item.id === 'EX4'), false);
  assert.equal(result.counts.unchanged, 2);
  assert.equal(result.editions.earlier.duplicates, 1);
  assert.deepEqual(result.headers, { added: [], removed: [] });
});

test('edition differences in roles, headers, duplicates and unfamiliar types are stated rather than guessed', () => {
  const withoutRoles = ['Primary String,Application ID,Applicant Name,Application Status',
    'example,EX1,Example Registry,Active', 'exampleshop,EX3,Example Shop,Active', 'exampleshop,EX3,Example Shop,Withdrawn'].join('\n');
  const later = edition(
    '1,example,,EX1,Example Registry,Active,New gTLD,',
    '1,examplereplacement,,EX1,Example Registry,Active,Replacement String,',
    '3,exampleshop,,EX3,Example Shop,Active,Variant,',
  );
  const result = compareTldApplicationEditions(withoutRoles, later, ['example', 'exampleshop']);
  assert.equal(result.pairing, 'id_only');
  assert.deepEqual(result.roles, { earlier: false, later: true });
  // EX1 has two role records in the later file, so it cannot pair with the unroled earlier row.
  assert.equal(result.roleUnpaired, 1);
  assert.equal(result.unrecognisedRoles, 1);
  // The earlier EX3 rows disagree, so they are present but not compared, never shown as absent.
  assert.equal(result.editions.earlier.conflicts, 1);
  assert.deepEqual(result.relevant.map(item => [item.id, item.changes, item.ambiguousLabels]), [['EX3', ['ambiguous_in_earlier', 'ambiguous_in_later'], ['exampleshop']]]);
  assert.deepEqual(result.headers.added, ['priority', 'primary string unicode label', 'application type', 'contention set']);
  assert.equal(result.contentionCompared, false);
  assert.throws(() => compareTldApplicationEditions(withoutRoles, withoutRoles.replace('Application Status', 'Status'), ['example']), /unambiguous/u);
});

test('a present application with a missing status is not a disappearance, even under separate roles', () => {
  const result = compareTldApplicationEditions(
    edition('1,example,,EX1,Example Registry,Active,New gTLD,', '2,example,,EX2,Example Registry,Active,New gTLD,'),
    edition('1,example,,EX1,Example Registry,,New gTLD,'),
    ['example'],
  );
  assert.deepEqual(result.relevant.map(item => [item.id, item.role, item.changes]), [
    ['EX1', 'original', ['ambiguous_in_later']], ['EX2', 'original', ['not_in_later']],
  ]);
  assert.equal(result.editions.later.unreadable, 1);
});

test('a changed string under one application and role is reported as a string change', () => {
  const result = compareTldApplicationEditions(
    edition('1,example,,EX1,Example Registry,Active,Replacement String,'),
    edition('1,exampletwo,,EX1,Example Registry,Active,Replacement String,'),
    ['example'],
  );
  assert.deepEqual(result.relevant.map(item => [item.id, item.role, item.changes]), [['EX1', 'replacement', ['string_changed']]]);
  assert.equal(result.relevant[0]?.earlier?.label, 'example');
});

test('an application with conflicting rows in the later file is ambiguous there, not absent; real absence stays absent', () => {
  const result = compareTldApplicationEditions(
    edition('1,example,,EX1,Example Registry,Active,New gTLD,', '2,exampletwo,,EX2,Example Two,Active,New gTLD,'),
    edition('1,example,,EX1,Example Registry,Active,New gTLD,', '1,example,,EX1,Example Registry,Withdrawn,New gTLD,'),
    ['example', 'exampletwo'],
  );
  const byId = Object.fromEntries(result.relevant.map(item => [item.id, item]));
  assert.deepEqual(byId.EX1?.changes, ['ambiguous_in_later']);
  assert.equal(byId.EX1?.finalStatus, null);
  assert.deepEqual(byId.EX1?.ambiguousLabels, ['example']);
  assert.equal(result.counts.not_in_later, 1);
  assert.deepEqual(byId.EX2?.changes, ['not_in_later']);
  assert.equal(result.editions.later.conflicts, 1);
});
