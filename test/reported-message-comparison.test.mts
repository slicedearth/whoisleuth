import assert from 'node:assert/strict';
import test from 'node:test';
import { compareReportedMessages, MAX_REPORTED_HOSTS, MAX_REPORTED_PLACES } from '../packages/investigation/reported-message-comparison.mts';
import { reviewSelectedInput } from '../packages/investigation/selected-input-review.mts';
import type { MessageIntakeKind, MessageIntakeReport } from '../packages/contracts/message-intake.mts';

const AT = '2026-06-01T00:00:00.000Z';
const read = async (name: string, kind: MessageIntakeKind, content: string) => ({ name, kind, report: (await reviewSelectedInput(new TextEncoder().encode(content), kind, AT)).report });
const html = (subject: string, body: string) => `From: notice@sender.example\r\nSubject: ${subject}\r\nContent-Type: text/html\r\n\r\n${body}`;
const wrap = (subject: string, inner: string) => `Subject: ${subject}\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nPlease look at this ${subject}.\r\n--b\r\nContent-Type: message/rfc822\r\n\r\n${inner}\r\n--b--\r\n`;
const LURE = html('Parcel', '<a href="https://track.lure.example/r?url=https%3A%2F%2Fpay.lure.example%2Fsecret">parcel.example</a>');

test('names, links and embedded destinations keep their roles, their file and their part', async () => {
  const result = compareReportedMessages([await read('one.eml', 'email', LURE), await read('two.txt', 'text', 'Go to https://track.lure.example/private-token now')]);
  const host = (name: string) => result.hosts.find(item => item.hostname === name)!;
  assert.deepEqual(host('parcel.example').places.displayed, [{ file: 0, where: 'Message', other: 'track.lure.example' }]);
  assert.deepEqual(host('parcel.example').places.link, [], 'a name that is only shown is never a link');
  assert.deepEqual(host('track.lure.example').places.link, [{ file: 0, where: 'Message', other: 'parcel.example' }]);
  assert.deepEqual(host('track.lure.example').places.text, [{ file: 1, where: 'Whole file', other: null }]);
  assert.deepEqual(host('pay.lure.example').places.embedded, [{ file: 0, where: 'Message', other: 'track.lure.example' }]);
  assert.deepEqual([host('track.lure.example').files, host('track.lure.example').distinctReports], [[0, 1], 2]);
  assert.equal(result.hosts[0]!.hostname, 'track.lure.example', 'what most reports share is read first');
  assert.equal(JSON.stringify(result).includes('private-token') || JSON.stringify(result).includes('/secret'), false, 'only names leave the comparison');
});

test('an identical file or attached message is one report, while every selected file stays listed', async () => {
  const inputs = [await read('first.eml', 'email', wrap('first', LURE)), await read('second.eml', 'email', wrap('second', LURE)), await read('original.eml', 'email', LURE), await read('copy.eml', 'email', LURE)];
  const result = compareReportedMessages(inputs), host = result.hosts.find(item => item.hostname === 'track.lure.example')!;
  assert.deepEqual([host.files, host.distinctReports], [[0, 1, 2, 3], 1]);
  assert.deepEqual(host.places.link.map(place => place.where), ['Attached part 2', 'Attached part 2', 'Message', 'Message']);
  assert.deepEqual(result.files.map(file => file.sameAs), [null, null, null, 2]);
  const other = compareReportedMessages([...inputs, await read('other.eml', 'email', html('Different', '<a href="https://track.lure.example/x">open</a>'))]);
  assert.equal(other.hosts.find(item => item.hostname === 'track.lure.example')!.distinctReports, 2);
});

test('document parts are located by page, and only identical part bytes join two different documents', () => {
  const report = (digest: string, part: { id: string; digest: string; identity: 'original_part_bytes' | 'extracted_text' }): MessageIntakeReport => ({
    source: { kind: 'pdf', digestSha256: digest, byteLength: 1 }, messageParts: [], coverage: { state: 'reviewed', reviewedParts: 1, unreviewedAttachments: 0, rejectedLinks: 0, boundsReached: [] },
    documentReview: { state: 'reviewed', pageCount: 3, reviewedPages: 3, notes: [], parts: [{ id: part.id, kind: 'image', page: 3, parentDigestSha256: digest, digestSha256: part.digest, identity: part.identity, byteLength: 1, state: 'reviewed' }] },
    links: [{ id: 'link-1', origin: 'https://qr.example', hostname: 'qr.example', registrationDomain: 'qr.example', source: 'document_qr', location: { partId: part.id, page: 3 }, parentId: null, displayedHostname: null, displayedDestination: 'not_a_hostname', hasPrivateLocation: false, authorisation: null }],
  } as unknown as MessageIntakeReport);
  const compare = (identity: 'original_part_bytes' | 'extracted_text') => compareReportedMessages(['a', 'b'].map(name => ({ name, kind: 'pdf' as const, report: report(name, { id: 'part-9', digest: 'same', identity }) }))).hosts[0]!;
  assert.deepEqual(compare('original_part_bytes').places.qr, [{ file: 0, where: 'Page 3, image', other: null }, { file: 1, where: 'Page 3, image', other: null }]);
  assert.equal(compare('original_part_bytes').distinctReports, 1);
  assert.equal(compare('extracted_text').distinctReports, 2, 'equal extracted text does not show that a part was copied');
});

test('an unreadable file stays in the list, and long results are counted rather than dropped', async () => {
  const many = Array.from({ length: MAX_REPORTED_HOSTS + 3 }, (_, index) => `https://h${index}.many.example/`).join('\n');
  const result = compareReportedMessages([{ name: 'broken.eml', kind: 'email', report: null }, await read('many.txt', 'text', many)]);
  assert.deepEqual(result.files.map(file => file.state), ['unavailable', 'reviewed']);
  assert.deepEqual([result.hosts.length, result.omittedHosts], [MAX_REPORTED_HOSTS, 3]);
  const parts = await read('parts.eml', 'email', `Content-Type: multipart/mixed; boundary=b\r\n\r\n${Array.from({ length: MAX_REPORTED_PLACES + 2 }, (_, index) => `--b\r\nContent-Type: message/rfc822\r\n\r\nSubject: ${index}\r\n\r\nhttps://same.example/${index}\r\n`).join('')}--b--\r\n`);
  const [host] = compareReportedMessages([parts]).hosts;
  assert.deepEqual([host!.places.text.length, host!.omittedPlaces], [MAX_REPORTED_PLACES, 2]);
});

test('a link extracted from a nested message is not a displayed name', async () => {
  const nested = wrap('notice', html('Parcel', '<a href="https://destination.example/notice">Continue</a>'));
  const result = compareReportedMessages([await read('notice.eml', 'email', nested), await read('copy.txt', 'text', 'A second report')]);
  const host = result.hosts.find(item => item.hostname === 'destination.example')!;
  assert.ok(host.places.link.length > 0);
  assert.deepEqual(host.places.displayed, []);
});
