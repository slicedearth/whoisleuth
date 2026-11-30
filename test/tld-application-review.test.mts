import assert from 'node:assert/strict';
import test from 'node:test';
import { brandApplicationLabels, compareTldApplicationCsv } from '../frontend/src/lib/analysis/tld-application-review.ts';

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
