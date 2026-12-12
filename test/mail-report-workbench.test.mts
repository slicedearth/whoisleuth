import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { gzipSync, Zip, ZipDeflate, zipSync } from 'fflate';
import zipFixtures from '../fixtures/zip-fixtures.mts';

import {
  buildMailReportReview,
  compareMailReportPeriods,
  expandMailReportFile,
  importMailReportReview,
  MAX_DMARC_RECORDS,
  MAX_MAIL_REPORT_REVIEW_REPORTS,
  MAX_MAIL_REPORT_REVIEW_SOURCE_BYTES,
  MAX_MAIL_REPORT_EXPANDED_BYTES,
  parseMailReportFiles,
} from '../frontend/src/lib/analysis/mail-report-workbench.ts';

const { patchZipDataDescriptorUncompressedSize, patchZipDeclaredUncompressedSize } = zipFixtures;

const encoder = new TextEncoder();
const ISO = '2026-08-04T00:00:00.000Z';

async function streamingZip(name: string, bytes: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const archive = new Zip((error, chunk, final) => {
      if (error) {
        reject(error);
        return;
      }
      chunks.push(chunk.slice());
      total += chunk.byteLength;
      if (!final) return;
      const output = new Uint8Array(total);
      let offset = 0;
      for (const retained of chunks) {
        output.set(retained, offset);
        offset += retained.byteLength;
      }
      resolve(output);
    });
    const entry = new ZipDeflate(name);
    archive.add(entry);
    entry.push(bytes, true);
    archive.end();
  });
}

const DMARC_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feedback>
  <report_metadata><org_name>Example Reporter</org_name><report_id>report-1</report_id><date_range><begin>1785801600</begin><end>1785888000</end></date_range></report_metadata>
  <policy_published><domain>example.test</domain></policy_published>
  <record><row><source_ip>192.0.2.10</source_ip><count>12</count><policy_evaluated><disposition>none</disposition><dkim>pass</dkim><spf>fail</spf></policy_evaluated></row><identifiers><header_from>example.test</header_from></identifiers></record>
  <record><row><source_ip>198.51.100.7</source_ip><count>3</count><policy_evaluated><disposition>reject</disposition><dkim>fail</dkim><spf>fail</spf></policy_evaluated></row><identifiers><header_from>outside.example</header_from></identifiers></record>
</feedback>`;

const TLS_REPORT = {
  'organization-name': 'Example Reporter',
  'report-id': 'tls-1',
  'date-range': {
    'start-datetime': '2026-08-03T00:00:00Z',
    'end-datetime': '2026-08-04T00:00:00Z',
  },
  policies: [{
    policy: {
      'policy-type': 'sts',
      'policy-domain': 'example.test',
      'mx-host': ['mx1.example.test'],
    },
    summary: {
      'total-successful-session-count': 20,
      'total-failure-session-count': 4,
    },
    'failure-details': [
      { 'result-type': 'certificate-expired', 'failed-session-count': 3 },
      { 'result-type': 'certificate-expired', 'failed-session-count': 1 },
    ],
  }],
};

test('compares complete non-overlapping reports with the exact reporter and scope', async () => {
  const laterXml = DMARC_XML.replace('report-1', 'report-2').replace('1785888000', '1785974400').replace('1785801600', '1785888000');
  const parse = async (xml: string) => (await parseMailReportFiles('period.xml', encoder.encode(xml)))[0]!;
  const earlier = await parse(DMARC_XML), later = await parse(laterXml.replace('<count>3</count>', '<count>1</count>'));
  const pair = (left: typeof earlier, right: typeof later, copies: typeof earlier[] = []) =>
    compareMailReportPeriods([left, right, ...copies], left.source.digestSha256, right.source.digestSha256);
  const compared = pair(earlier, later);
  assert.equal(compared.state, 'compared');
  if (compared.state === 'compared') assert.deepEqual(compared.rows.find(row => row.id === 'bothFailed'), {
    id: 'bothFailed', label: 'Both DMARC alignment checks failed', earlier: { count: 3, total: 15 }, later: { count: 1, total: 13 },
  });
  const combined = await buildMailReportReview([earlier, later], [], ISO);
  assert.equal(combined.summary.dmarcBothFailed, 4);
  assert.equal(combined.summary.dmarcDkimPass, 24);
  assert.deepEqual(pair(later, earlier), { state: 'incomparable', reason: 'order' });
  assert.deepEqual(pair(earlier, await parse(laterXml.replace('1785888000', '1785887999'))), { state: 'incomparable', reason: 'overlap' });
  assert.deepEqual(pair(earlier, await parse(laterXml.replace('<begin>1785888000</begin>', ''))), { state: 'incomparable', reason: 'period' });
  assert.deepEqual(pair(earlier, await parse(laterXml.replace('Example Reporter', 'Example  Reporter'))), { state: 'incomparable', reason: 'scope' });
  assert.deepEqual(pair(earlier, await parse(laterXml.replace('<domain>example.test</domain>', '<domain>different.example</domain>'))), { state: 'incomparable', reason: 'scope' });
  assert.deepEqual(pair(earlier, later, [await parse(DMARC_XML.replace('<count>12</count>', '<count>13</count>'))]), { state: 'incomparable', reason: 'copies' });
  assert.deepEqual(pair({ ...earlier, truncated: true }, later), { state: 'incomparable', reason: 'incomplete' });
});

test('a DMARC period pair shows reported messages by canonical connecting IP, apart from unattributed rows', async () => {
  const row = (ip: string | null, count: number, dkim: string, spf: string) =>
    `<record><row>${ip === null ? '' : `<source_ip>${ip}</source_ip>`}<count>${count}</count><policy_evaluated><disposition>none</disposition><dkim>${dkim}</dkim><spf>${spf}</spf></policy_evaluated></row><identifiers><header_from>example.test</header_from></identifiers></record>`;
  const report = (id: string, begin: number, rows: readonly string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<feedback><report_metadata><org_name>Example Reporter</org_name><report_id>${id}</report_id><date_range><begin>${begin}</begin><end>${begin + 86400}</end></date_range></report_metadata>
<policy_published><domain>example.test</domain></policy_published>${rows.join('')}</feedback>`;
  const parse = async (xml: string) => (await parseMailReportFiles('period.xml', encoder.encode(xml)))[0]!;
  // Equal totals and equal outcome counts, but every message came from different addresses, and IPv6 is spelt differently.
  const earlier = await parse(report('ip-1', 1785801600, [row('192.0.2.10', 10, 'pass', 'fail'), row('2001:db8::1', 5, 'fail', 'fail'), row(null, 2, 'pass', 'pass')]));
  const later = await parse(report('ip-2', 1785888000, [row('198.51.100.7', 10, 'pass', 'fail'), row('2001:DB8:0:0::1', 5, 'fail', 'fail'), row('not-an-address', 2, 'pass', 'pass'), row('203.0.113.5', 0, 'pass', 'pass')]));
  // The breakdown canonicalises every row of both reports, so the plain comparison does not build it.
  const plain = compareMailReportPeriods([earlier, later], earlier.source.digestSha256, later.source.digestSha256);
  assert.ok(plain.state === 'compared' && plain.kind === 'dmarc' && plain.sources === null);
  const compared = compareMailReportPeriods([earlier, later], earlier.source.digestSha256, later.source.digestSha256, { connectingIps: true });
  assert.equal(compared.state, 'compared');
  if (compared.state !== 'compared') return;
  assert.deepEqual(compared.rows, plain.rows);
  assert.ok(compared.rows.every(row => row.failureTypes === undefined), 'DMARC rows carry no TLS failure types');
  assert.deepEqual(compared.rows.map(item => [item.label, item.earlier, item.later]), [
    ['DKIM alignment passed', { count: 12, total: 17 }, { count: 12, total: 17 }],
    ['SPF alignment passed', { count: 2, total: 17 }, { count: 2, total: 17 }],
    ['Both DMARC alignment checks failed', { count: 5, total: 17 }, { count: 5, total: 17 }],
  ]);
  assert.deepEqual(compared.sources?.rows, [
    { ip: '192.0.2.10', earlier: { rows: 1, messages: 10, bothFailed: 0 }, later: null },
    { ip: '198.51.100.7', earlier: null, later: { rows: 1, messages: 10, bothFailed: 0 } },
    { ip: '2001:db8::1', earlier: { rows: 1, messages: 5, bothFailed: 5 }, later: { rows: 1, messages: 5, bothFailed: 5 } },
    // Listed with zero messages is not the same as not listed.
    { ip: '203.0.113.5', earlier: null, later: { rows: 1, messages: 0, bothFailed: 0 } },
  ]);
  assert.deepEqual(compared.sources?.unattributed, { earlier: { rows: 1, messages: 2, bothFailed: 0 }, later: { rows: 1, messages: 2, bothFailed: 0 } });
  // The exported review and its totals are unchanged by the comparison.
  const review = await buildMailReportReview([earlier, later], [], ISO);
  assert.deepEqual([review.summary.dmarcMessages, review.summary.dmarcBothFailed], [34, 10]);
  assert.ok(!JSON.stringify(review).includes('unattributed'));
  // An incomparable pair shows no source breakdown.
  const overlapping = await parse(report('ip-3', 1785801600 + 3600, [row('192.0.2.10', 1, 'pass', 'pass')]));
  assert.deepEqual(compareMailReportPeriods([earlier, overlapping], earlier.source.digestSha256, overlapping.source.digestSha256, { connectingIps: true }), { state: 'incomparable', reason: 'overlap' });
});

test('matched TLS policies keep each period\'s reported failure types beside unchanged totals', async () => {
  const period = (id: string, start: string, end: string, details: readonly Readonly<{ 'result-type'?: string; 'failed-session-count': number }>[] | null, policyType = 'sts') => ({
    ...structuredClone(TLS_REPORT), 'report-id': id, 'date-range': { 'start-datetime': start, 'end-datetime': end },
    policies: [{ ...structuredClone(TLS_REPORT.policies[0]!), policy: { ...TLS_REPORT.policies[0]!.policy, 'policy-type': policyType },
      summary: { 'total-successful-session-count': 20, 'total-failure-session-count': 4 }, 'failure-details': details ?? undefined }],
  });
  const from = async (value: unknown) => (await parseMailReportFiles('types.json', encoder.encode(JSON.stringify(value))))[0]!;
  const compare = (left: Awaited<ReturnType<typeof from>>, right: Awaited<ReturnType<typeof from>>) =>
    compareMailReportPeriods([left, right], left.source.digestSha256, right.source.digestSha256);
  // The same headline failure total in both periods, but entirely different reported types; a listed zero stays a zero.
  const earlier = await from(period('types-1', '2026-08-03T00:00:00Z', '2026-08-04T00:00:00Z', [
    { 'result-type': 'certificate-expired', 'failed-session-count': 3 }, { 'result-type': 'certificate-expired', 'failed-session-count': 1 },
    { 'result-type': 'starttls-not-supported', 'failed-session-count': 0 },
  ]));
  const later = await from(period('types-2', '2026-08-04T00:00:00Z', '2026-08-05T00:00:00Z', [
    { 'result-type': 'certificate-host-mismatch', 'failed-session-count': 3 },
    { 'result-type': 'unclassified', 'failed-session-count': 1 }, { 'failed-session-count': 2 },
  ]));
  const compared = compare(earlier, later);
  assert.equal(compared.state, 'compared');
  if (compared.state !== 'compared') return;
  // The existing summary row is unchanged.
  assert.deepEqual([compared.rows[0]!.label, compared.rows[0]!.earlier, compared.rows[0]!.later], ['example.test · sts failed sessions', { count: 4, total: 24 }, { count: 4, total: 24 }]);
  assert.deepEqual(compared.rows[0]!.failureTypes, {
    earlierDetails: 3, laterDetails: 2, laterPartial: true,
    types: [
      { type: 'certificate-expired', earlier: 4, later: null },
      { type: 'certificate-host-mismatch', earlier: null, later: 3 },
      { type: 'unclassified', earlier: null, later: 1 },
      { type: 'starttls-not-supported', earlier: 0, later: null },
    ],
    shortened: { earlier: [], later: [] },
  });
  // Two different reported types that share their first 100 characters are retained under one shortened label, so
  // labels at that bound are listed per period and never paired; ordinary types, zeros and unlisted types still compare.
  const prefix = 'x'.repeat(100);
  const clippedEarlier = await from(period('types-7', '2026-08-03T00:00:00Z', '2026-08-04T00:00:00Z', [
    { 'result-type': `${prefix}A`, 'failed-session-count': 4 }, { 'result-type': 'certificate-expired', 'failed-session-count': 2 },
    { 'result-type': 'starttls-not-supported', 'failed-session-count': 0 },
  ]));
  const clippedLater = await from(period('types-8', '2026-08-04T00:00:00Z', '2026-08-05T00:00:00Z', [
    { 'result-type': `${prefix}B`, 'failed-session-count': 4 }, { 'result-type': 'certificate-expired', 'failed-session-count': 2 },
    { 'result-type': 'dnssec-invalid', 'failed-session-count': 1 },
  ]));
  // The parser's retained output is unchanged: each report keeps the 100-character label.
  assert.ok(clippedEarlier.kind === 'tls-rpt' && clippedEarlier.policies[0]!.failureTypes.some(item => item.type === prefix && item.count === 4));
  const clipped = compare(clippedEarlier, clippedLater);
  assert.ok(clipped.state === 'compared');
  if (clipped.state === 'compared') {
    assert.deepEqual(clipped.rows[0]!.failureTypes, {
      earlierDetails: 3, laterDetails: 3,
      types: [
        { type: 'certificate-expired', earlier: 2, later: 2 },
        { type: 'dnssec-invalid', earlier: null, later: 1 },
        { type: 'starttls-not-supported', earlier: 0, later: null },
      ],
      shortened: { earlier: [{ type: prefix, count: 4 }], later: [{ type: prefix, count: 4 }] },
    });
    assert.ok(!clipped.rows[0]!.failureTypes!.types.some(item => item.type === prefix), 'a shortened label is never a paired row');
  }
  // A period that supplies no failure details has unavailable types, not absent ones.
  const undetailed = await from(period('types-3', '2026-08-05T00:00:00Z', '2026-08-06T00:00:00Z', null));
  const unavailable = compare(earlier, undetailed);
  assert.ok(unavailable.state === 'compared');
  if (unavailable.state === 'compared') {
    assert.equal(unavailable.rows[0]!.failureTypes!.laterDetails, 0);
    assert.ok(unavailable.rows[0]!.failureTypes!.types.every(item => item.later === null));
  }
  // The existing incomparable cases give no breakdown at all.
  const otherType = await from(period('types-4', '2026-08-05T00:00:00Z', '2026-08-06T00:00:00Z', [], 'tlsa'));
  assert.deepEqual(compare(earlier, otherType), { state: 'incomparable', reason: 'policies' });
  const overlapping = await from(period('types-5', '2026-08-03T12:00:00Z', '2026-08-04T12:00:00Z', []));
  assert.deepEqual(compare(earlier, overlapping), { state: 'incomparable', reason: 'overlap' });
  const ambiguous = await from({ ...period('types-6', '2026-08-05T00:00:00Z', '2026-08-06T00:00:00Z', []), policies: [...period('x', '', '', []).policies, ...period('y', '', '', []).policies] });
  assert.deepEqual(compare(earlier, ambiguous), { state: 'incomparable', reason: 'policies' });
});

test('the connecting-IP breakdown keeps exact canonical grouping when identical spellings repeat past the reuse bound', async () => {
  const row = (ip: string, count: number) => `<record><row><source_ip>${ip}</source_ip><count>${count}</count><policy_evaluated><disposition>none</disposition><dkim>fail</dkim><spf>fail</spf></policy_evaluated></row><identifiers><header_from>example.test</header_from></identifiers></record>`;
  const report = (id: string, begin: number, rows: readonly string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<feedback><report_metadata><org_name>Example Reporter</org_name><report_id>${id}</report_id><date_range><begin>${begin}</begin><end>${begin + 86400}</end></date_range></report_metadata>
<policy_published><domain>example.test</domain></policy_published>${rows.join('')}</feedback>`;
  // 1,200 distinct addresses, more than the per-pass reuse bound, each spelled twice; the later report spells IPv6 differently.
  const address = (index: number, upper: boolean) => index % 2 ? `${upper ? '2001:DB8:0:0' : '2001:db8:0:0'}::${index.toString(16)}` : `10.0.${index >> 8}.${index & 255}`;
  const earlierRows = Array.from({ length: 2400 }, (_, index) => row(address(index % 1200, false), 1));
  const laterRows = [...Array.from({ length: 2400 }, (_, index) => row(address(index % 1200, true), 2)), row('not-an-address', 3), row('not-an-address', 4)];
  const [earlier] = await parseMailReportFiles('reuse-1.xml', encoder.encode(report('reuse-1', 1785801600, earlierRows)));
  const [later] = await parseMailReportFiles('reuse-2.xml', encoder.encode(report('reuse-2', 1785888000, laterRows)));
  const compared = compareMailReportPeriods([earlier!, later!], earlier!.source.digestSha256, later!.source.digestSha256, { connectingIps: true });
  assert.ok(compared.state === 'compared' && compared.sources);
  if (compared.state !== 'compared' || !compared.sources) return;
  // Every address joins its other spelling in one row, with both periods' own counts.
  assert.equal(compared.sources.rows.length, 1200);
  assert.ok(compared.sources.rows.every(item => item.earlier?.rows === 2 && item.earlier.messages === 2 && item.later?.rows === 2 && item.later.messages === 4));
  assert.ok(compared.sources.rows.some(item => item.ip === '2001:db8::4af'));
  assert.deepEqual(compared.sources.unattributed, { earlier: { rows: 0, messages: 0, bothFailed: 0 }, later: { rows: 2, messages: 7, bothFailed: 7 } });
});

test('compares TLS session denominators separately for matching domain and policy types', async () => {
  const before = structuredClone(TLS_REPORT);
  const tlsa = structuredClone(before.policies[0]!);
  tlsa.policy['policy-type'] = 'tlsa';
  before.policies.push(tlsa);
  const after = structuredClone(before);
  after['report-id'] = 'tls-2';
  after['date-range'] = { 'start-datetime': '2026-08-04T00:00:00Z', 'end-datetime': '2026-08-05T00:00:00Z' };
  after.policies[0]!.summary['total-failure-session-count'] = 2;
  after.policies.reverse();
  const from = async (value: typeof before) => (await parseMailReportFiles('separate.json', encoder.encode(JSON.stringify(value))))[0]!;
  const earlier = await from(before), later = await from(after);
  const compared = compareMailReportPeriods([earlier, later], earlier.source.digestSha256, later.source.digestSha256);
  assert.equal(compared.state, 'compared');
  const requested = compareMailReportPeriods([earlier, later], earlier.source.digestSha256, later.source.digestSha256, { connectingIps: true });
  assert.ok(requested.state === 'compared' && requested.sources === null, 'TLS reports have no connecting IP breakdown');
  if (compared.state === 'compared') assert.deepEqual(compared.rows.map(({ label, earlier, later }) => [label, earlier, later]), [
    ['example.test · sts failed sessions', { count: 4, total: 24 }, { count: 2, total: 22 }],
    ['example.test · tlsa failed sessions', { count: 4, total: 24 }, { count: 4, total: 24 }],
  ]);
  after.policies[1]!.policy['policy-type'] = 'tlsa';
  const ambiguous = await from(after);
  assert.deepEqual(compareMailReportPeriods([earlier, ambiguous], earlier.source.digestSha256, ambiguous.source.digestSha256), { state: 'incomparable', reason: 'policies' });
});

describe('local aggregate mail report parsing', () => {
  test('parses bounded DMARC XML without expanding document entities', async () => {
    const [report] = await parseMailReportFiles('aggregate.xml', encoder.encode(DMARC_XML));
    assert.equal(report?.kind, 'dmarc');
    if (!report || report.kind !== 'dmarc') throw new Error('Expected one DMARC report.');
    assert.equal(report.domain, 'example.test');
    assert.equal(report.totalMessages, 15);
    assert.deepEqual(report.records[0], {
      sourceIp: '192.0.2.10',
      count: 12,
      disposition: 'none',
      dkim: 'pass',
      spf: 'fail',
      headerFrom: 'example.test',
    });
    assert.match(report.source.digestSha256, /^sha256:[a-f0-9]{64}$/u);

    await assert.rejects(
      () => parseMailReportFiles('entity.xml', encoder.encode(`<!DOCTYPE feedback [<!ENTITY xxe SYSTEM "file:///secret">]><feedback>&xxe;</feedback>`)),
      /document types or entities/u,
    );
  });

  test('reduces nested markup and encoded angle brackets to plain report text', async () => {
    const markedUp = DMARC_XML.replace(
      '<org_name>Example Reporter</org_name>',
      '<org_name>Example <b>Reporter</b> &lt;script&gt;</org_name>',
    );
    const [report] = await parseMailReportFiles('aggregate.xml', encoder.encode(markedUp));
    assert.equal(report?.kind, 'dmarc');
    if (!report || report.kind !== 'dmarc') throw new Error('Expected one DMARC report.');
    assert.equal(report.organization, 'Example Reporter script');
    assert.doesNotMatch(report.organization ?? '', /[<>]/u);
  });

  test('scans adversarial unmatched XML tags within a bounded main-thread cost', { timeout: 1_000 }, async () => {
    const malformed = `<feedback>${'<record>'.repeat(50_000)}</feedback>`;
    await assert.rejects(
      () => parseMailReportFiles('aggregate.xml', encoder.encode(malformed)),
      /elements must be balanced/u,
    );
  });

  test('requires decision evidence to remain inside one feedback root and record row', async () => {
    await assert.rejects(
      () => parseMailReportFiles('detached-feedback.xml', encoder.encode(
        DMARC_XML.replace('<feedback>', '<feedback/>').replace('</feedback>', ''),
      )),
      /one feedback root/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('missing-row.xml', encoder.encode(
        DMARC_XML.replace('<row>', '').replace('</row>', ''),
      )),
      /DMARC record row must appear once with content/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('empty-feedback.xml', encoder.encode('<feedback><report_metadata/></feedback>')),
      /must contain at least one record/u,
    );
  });

  test('rejects comment, CDATA, and processing-instruction constructs instead of normalizing them into evidence', async () => {
    const firstRecord = DMARC_XML.match(/<record>.*?<\/record>/u)?.[0];
    assert.ok(firstRecord);
    await assert.rejects(
      () => parseMailReportFiles(
        'commented-record.xml',
        encoder.encode(DMARC_XML.replace(firstRecord, `<!--${firstRecord}-->`)),
      ),
      /comments, CDATA, and processing instructions are not accepted/u,
    );
    await assert.rejects(
      () => parseMailReportFiles(
        'cdata-record.xml',
        encoder.encode(DMARC_XML.replace(firstRecord, `<![CDATA[${firstRecord}]]>`)),
      ),
      /comments, CDATA, and processing instructions are not accepted/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('unterminated-comment.xml', encoder.encode(`${DMARC_XML}<!--`)),
      /comments, CDATA, and processing instructions are not accepted/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('unterminated-cdata.xml', encoder.encode(`${DMARC_XML}<![CDATA[`)),
      /comments, CDATA, and processing instructions are not accepted/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('empty-pi.xml', encoder.encode(DMARC_XML.replace(/^<\?xml.*?\?>/u, '<??>'))),
      /comments, CDATA, and processing instructions are not accepted/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('malformed-declaration.xml', encoder.encode(DMARC_XML.replace(/^<\?xml.*?\?>/u, '<?xml?>'))),
      /XML declaration is malformed/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('encoding-mismatch.xml', encoder.encode(DMARC_XML.replace('encoding="UTF-8"', 'encoding="UTF-16"'))),
      /XML declaration is malformed/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('comment-in-tag.xml', encoder.encode(DMARC_XML.replace('<feedback>', '<feedback<!--x-->>'))),
      /comments, CDATA, and processing instructions are not accepted/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('trailing-hyphen-comment.xml', encoder.encode(DMARC_XML.replace('<feedback>', '<feedback><!--x--->'))),
      /comments, CDATA, and processing instructions are not accepted/u,
    );
  });

  test('parses TLS-RPT policy outcomes and aggregates repeated failure types', async () => {
    const [report] = await parseMailReportFiles('tls.json', encoder.encode(JSON.stringify(TLS_REPORT)));
    assert.equal(report?.kind, 'tls-rpt');
    if (!report || report.kind !== 'tls-rpt') throw new Error('Expected one TLS-RPT report.');
    assert.equal(report.successfulSessions, 20);
    assert.equal(report.failedSessions, 4);
    assert.equal(report.periodStart, '2026-08-03T00:00:00.000Z');
    assert.deepEqual(report.policies[0]?.failureTypes, [{ type: 'certificate-expired', count: 4 }]);
  });

  test('a DMARC row uses only its direct source IP declaration in the feedback namespace', async () => {
    const withExtension = DMARC_XML.replace('<feedback>', '<feedback xmlns="urn:example:dmarc" xmlns:ext="urn:example:extension">')
      .replace('<source_ip>192.0.2.10</source_ip>',
        '<ext:source_ip>192.0.2.12</ext:source_ip><ext:context><source_ip>192.0.2.13</source_ip></ext:context>');
    const [scoped] = await parseMailReportFiles('aggregate.xml', encoder.encode(withExtension));
    assert.equal(scoped?.kind, 'dmarc');
    if (scoped?.kind !== 'dmarc') return;
    assert.deepEqual([scoped.totalMessages, ...scoped.records.map(row => row.sourceIp)], [15, null, '198.51.100.7']);
    const prefixed = DMARC_XML.replace(/<(\/?)([a-z_]+)(?=[>\s])/gu, '<$1d:$2').replace('<d:feedback>', '<d:feedback xmlns:d="urn:example:dmarc">');
    const [namespaced] = await parseMailReportFiles('namespaced.xml', encoder.encode(prefixed));
    assert.equal(namespaced?.kind, 'dmarc');
    if (namespaced?.kind === 'dmarc') assert.deepEqual(namespaced.records.map(row => row.sourceIp), ['192.0.2.10', '198.51.100.7']);
    await assert.rejects(() => parseMailReportFiles('nested-count.xml', encoder.encode(
      DMARC_XML.replace('<count>12</count>', '<count><extra>12</extra></count>'),
    )), /DMARC message count/u);
    await assert.rejects(() => parseMailReportFiles('two-roots.xml', encoder.encode(`${DMARC_XML}<extension />`)), /one feedback root/u);
  });

  test('requires explicit ordered TLS-RPT timestamps and current review time', async () => {
    await assert.rejects(() => parseMailReportFiles('tls.json', encoder.encode(JSON.stringify({
      ...TLS_REPORT,
      'date-range': {
        'start-datetime': '2026-08-03T12:00:00.000',
        'end-datetime': '2026-08-04T12:00:00.000',
      },
    }))), /explicit timezones/u);
    const [offset] = await parseMailReportFiles('tls.json', encoder.encode(JSON.stringify({
      ...TLS_REPORT,
      'date-range': {
        'start-datetime': '2026-08-03T12:00:00.000+01:00',
        'end-datetime': '2026-08-04T12:00:00.000+01:00',
      },
    })));
    assert.equal(offset?.periodStart, '2026-08-03T11:00:00.000Z');
    await assert.rejects(() => buildMailReportReview(offset ? [offset] : [], [], '2026-08-04T12:00:00.000'), /explicit timezone/u);
  });

  test('rejects unavailable or malformed outcome counts instead of inventing exact totals', async () => {
    await assert.rejects(
      () => parseMailReportFiles('malformed-count.xml', encoder.encode(DMARC_XML.replace('<count>12</count>', '<count>many</count>'))),
      /DMARC message count must be an integer/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('missing-auth.xml', encoder.encode(DMARC_XML.replace('<dkim>pass</dkim>', ''))),
      /DMARC DKIM result must be pass or fail/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('negative-count.json', encoder.encode(JSON.stringify({
        ...TLS_REPORT,
        policies: [{
          ...TLS_REPORT.policies[0],
          summary: {
            ...TLS_REPORT.policies[0]!.summary,
            'total-failure-session-count': -1,
          },
        }],
      }))),
      /TLS-RPT failure session count must be an integer/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('duplicate-count.json', encoder.encode('{"policies":[],"policies":[]}')),
      /duplicate object key/u,
    );
  });

  test('rejects duplicate DMARC singleton evidence and attribution fields', async () => {
    await assert.rejects(
      () => parseMailReportFiles('duplicate-count.xml', encoder.encode(
        DMARC_XML.replace('<count>12</count>', '<count>12</count><count>999</count>'),
      )),
      /DMARC message count must appear at most once/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('duplicate-auth.xml', encoder.encode(
        DMARC_XML.replace('<dkim>pass</dkim>', '<dkim>pass</dkim><dkim>fail</dkim>'),
      )),
      /DMARC DKIM result must appear at most once/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('self-closing-count.xml', encoder.encode(
        DMARC_XML.replace('<count>12</count>', '<count>12</count><count/>'),
      )),
      /DMARC message count must appear at most once/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('self-closing-auth.xml', encoder.encode(
        DMARC_XML.replace('<dkim>pass</dkim>', '<dkim>pass</dkim><dkim/>'),
      )),
      /DMARC DKIM result must appear at most once/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('unmatched-count.xml', encoder.encode(
        DMARC_XML.replace('</count>', '</count></count>'),
      )),
      /elements must be balanced/u,
    );
    await assert.rejects(
      () => parseMailReportFiles('duplicate-id.xml', encoder.encode(
        DMARC_XML.replace('<report_id>report-1</report_id>', '<report_id>report-1</report_id><report_id>report-2</report_id>'),
      )),
      /DMARC report identifier must appear at most once/u,
    );
  });

  test('supports bounded gzip and ZIP containers while rejecting unsafe archive paths', async () => {
    const compressed = gzipSync(encoder.encode(DMARC_XML));
    const gzipReports = await parseMailReportFiles('aggregate.xml.gz', compressed);
    assert.equal(gzipReports[0]?.kind, 'dmarc');

    const archive = zipSync({
      'aggregate.xml': encoder.encode(DMARC_XML),
      'tls.json': encoder.encode(JSON.stringify(TLS_REPORT)),
      'ignored.txt': encoder.encode('not a report'),
    });
    const archiveReports = await parseMailReportFiles('reports.zip', archive);
    assert.deepEqual(archiveReports.map((report) => report.kind).sort(), ['dmarc', 'tls-rpt']);
    assert.deepEqual(archiveReports[0]?.source.container, { format: 'zip', entries: { supplied: 3, inspected: 3, retained: 2, rejected: 0 } });

    const streamingArchive = await streamingZip('aggregate.xml', encoder.encode(DMARC_XML));
    const streamingReports = await parseMailReportFiles('streaming.zip', streamingArchive);
    assert.equal(streamingReports[0]?.kind, 'dmarc');
    const inconsistentDescriptor = patchZipDataDescriptorUncompressedSize(
      streamingArchive,
      'aggregate.xml',
      encoder.encode(DMARC_XML).byteLength + 7,
    );
    assert.throws(
      () => expandMailReportFile('inconsistent-descriptor.zip', inconsistentDescriptor),
      /inconsistent ZIP metadata/u,
    );

    const unsafe = zipSync({ '../outside.xml': encoder.encode(DMARC_XML) });
    assert.throws(() => expandMailReportFile('unsafe.zip', unsafe), /unsafe path/u);

    const understated = patchZipDeclaredUncompressedSize(zipSync({
      'large.xml': new Uint8Array(MAX_MAIL_REPORT_EXPANDED_BYTES + 1),
    }), 'large.xml', 1);
    assert.throws(
      () => expandMailReportFile('understated.zip', understated),
      /decompression limit/u,
    );
  });

  test('neutralises Unicode formatting controls in retained mail labels', async () => {
    const unsafeXml = DMARC_XML
      .replace('Example Reporter', 'Example\u202eReporter')
      .replace('report-1', 'report\u2060-1');
    const reports = await parseMailReportFiles('aggregate\u202e.xml', encoder.encode(unsafeXml));
    assert.equal(reports[0]?.source.name, 'aggregate .xml');
    assert.equal(reports[0]?.organization, 'Example Reporter');
    assert.equal(reports[0]?.reportId, 'report -1');
    assert.doesNotMatch(JSON.stringify(reports), /[\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/u);
  });

  test('builds a deterministic profile-scoped review without changing evidence meaning', async () => {
    const reports = [
      ...await parseMailReportFiles('aggregate.xml', encoder.encode(DMARC_XML)),
      ...await parseMailReportFiles('tls.json', encoder.encode(JSON.stringify(TLS_REPORT))),
    ];
    const review = await buildMailReportReview(reports, ['official.example'], ISO);
    assert.deepEqual(review.summary, {
      dmarcReports: 1,
      tlsReports: 1,
      dmarcMessages: 15,
      dmarcDkimPass: 12,
      dmarcSpfPass: 0,
      dmarcBothFailed: 3,
      tlsSuccessfulSessions: 20,
      tlsFailedSessions: 4,
      truncatedReports: 0,
      equivalentCopies: 0,
      uncountedReports: 0,
      overlappingReportPairs: 0,
    });
    assert.deepEqual(review.profileScope, {
      state: 'complete',
      officialDomains: ['official.example'],
      outsideScopeDomains: ['example.test'],
      unresolvedScopeDomains: [],
      coverage: { supplied: 1, inspected: 1, retained: 1, rejected: 0 },
    });
    assert.match(review.integrity.digestSha256, /^sha256:[a-f0-9]{64}$/u);
    const repeated = await buildMailReportReview(reports, ['official.example'], ISO);
    assert.equal(repeated.integrity.digestSha256, review.integrity.digestSha256);
  });

  test('admits fifty thousand DMARC rows and counts every later uninspected row', async () => {
    const row = '<record><row><count>1</count><policy_evaluated><disposition>none</disposition><dkim>pass</dkim><spf>fail</spf></policy_evaluated></row></record>';
    assert.equal(MAX_DMARC_RECORDS, 50_000);
    for (const supplied of [50_000, 50_003]) {
      const [report] = await parseMailReportFiles('capacity.xml.gz', gzipSync(encoder.encode(`<feedback>${row.repeat(supplied)}</feedback>`)));
      assert.ok(report?.kind === 'dmarc');
      assert.equal(report.records.length, 50_000);
      assert.equal(report.totalMessages, 50_000);
      assert.deepEqual(report.recordCoverage, { supplied, inspected: 50_000, retained: 50_000, rejected: 0 });
      assert.equal(report.truncated, supplied > 50_000);
      const review = await buildMailReportReview([report], [], ISO);
      assert.equal(review.summary.dmarcMessages, 50_000);
      if (report.truncated) assert.match(review.limitations[0] ?? '', /Uninspected input/u);
    }
  });

  test('accepts rich advertised TLS detail capacity and keeps every failure type and MX host', async () => {
    const original = TLS_REPORT.policies[0]!;
    const failures = Array.from({ length: 10_003 }, (_, i) => ({
      'result-type': `failure-${i % 150}`, 'failed-session-count': 1,
      'sending-mta-ip': '192.0.2.1', 'receiving-mx-hostname': 'mx.example',
      'receiving-mx-helo': 'mx.example', 'receiving-ip': '192.0.2.2', 'failure-reason-code': 'fixture',
    }));
    const document = { ...TLS_REPORT, policies: [{ ...original,
      policy: { ...original.policy, 'mx-host': Array.from({ length: 60 }, (_, i) => `mx-${i}.example`) },
      summary: { 'total-successful-session-count': 0, 'total-failure-session-count': 10_003 },
      'failure-details': failures,
    }] };
    const [report] = await parseMailReportFiles('capacity.json', encoder.encode(JSON.stringify(document)));
    assert.ok(report?.kind === 'tls-rpt');
    assert.equal(report.failedSessions, 10_003, 'reported summary is not replaced by the inspected detail total');
    const policy = report.policies[0]!;
    assert.equal(policy.failureTypes.length, 150);
    assert.equal(policy.failureTypes.reduce((n, item) => n + item.count, 0), 10_000);
    assert.ok(policy.failureTypes.some((item) => item.type === 'failure-149'));
    assert.equal(policy.mxHosts.length, 60);
    assert.ok(policy.mxHosts.includes('mx-59.example'));
    assert.deepEqual(policy.failureDetailCoverage, { supplied: 10_003, inspected: 10_000, retained: 10_000, rejected: 0 });
    assert.equal(report.truncated, true);
  });

  test('reports TLS policy and MX admission separately without inspecting discarded failure details', async () => {
    const policy = { ...TLS_REPORT.policies[0]!, 'failure-details': [] };
    const policies = Array.from({ length: 10_002 }, () => policy);
    policies[0] = { ...policy, policy: { ...policy.policy, 'mx-host': Array.from({ length: 10_002 }, (_, i) => `mx-${i}.example`) } };
    const [report] = await parseMailReportFiles('policies.json.gz', gzipSync(encoder.encode(JSON.stringify({ ...TLS_REPORT, policies }))));
    assert.ok(report?.kind === 'tls-rpt');
    assert.deepEqual(report.policyCoverage, { supplied: 10_002, inspected: 10_000, retained: 10_000, rejected: 0 });
    assert.deepEqual(report.policies[0]?.mxHostCoverage, { supplied: 10_002, inspected: 10_000, retained: 10_000, rejected: 0 });
    assert.equal(report.truncated, true);
  });

  test('uses full canonical profile capacity and does not label missing partial-scope domains outside', async () => {
    const reports = await parseMailReportFiles('scope.xml', encoder.encode(DMARC_XML));
    const official = [...Array.from({ length: 199 }, (_, i) => `official-${i}.example`), 'example.test'];
    const complete = await buildMailReportReview(reports, official, ISO);
    assert.equal(complete.profileScope.state, 'complete');
    assert.equal(complete.profileScope.officialDomains.length, 200);
    assert.deepEqual(complete.profileScope.outsideScopeDomains, []);
    const partial = await buildMailReportReview(reports, ['first.example', ...official], ISO);
    assert.equal(partial.profileScope.state, 'partial');
    assert.deepEqual(partial.profileScope.outsideScopeDomains, []);
    assert.deepEqual(partial.profileScope.unresolvedScopeDomains, ['example.test']);
    const invalid = await buildMailReportReview(reports, ['x'.repeat(254)], ISO);
    assert.equal(invalid.profileScope.state, 'partial');
    assert.equal(invalid.profileScope.coverage.rejected, 1);
  });

  test('retains complete report batches, deduplicates before capacity and rejects atomic overflows', async () => {
    const bytes = encoder.encode(DMARC_XML);
    const [first] = await parseMailReportFiles('one.xml', bytes);
    assert.ok(first);
    const reports = Array.from({ length: MAX_MAIL_REPORT_REVIEW_REPORTS }, (_, i) => ({ ...first, source: { ...first.source, digestSha256: i ? `sha256:${i.toString(16).padStart(64, '0')}` : first.source.digestSha256 } }));
    assert.equal((await buildMailReportReview(reports, [], ISO)).reports.length, 512);
    const repeated = await importMailReportReview([{ name: 'one.xml', bytes }], reports, [], ISO);
    assert.equal(repeated.review.reports.length, 512);
    assert.equal(repeated.duplicateReports, 1);
    const before = structuredClone(reports);
    await assert.rejects(() => importMailReportReview([{ name: 'new.xml', bytes: encoder.encode(DMARC_XML.replace('report-1', 'new-report')) }], reports, [], ISO), /512 unique aggregate reports/u);
    assert.deepEqual(reports, before);
    const exact = { ...first, source: { ...first.source, bytes: MAX_MAIL_REPORT_REVIEW_SOURCE_BYTES } };
    assert.equal((await buildMailReportReview([exact], [], ISO)).reports.length, 1);
    await assert.rejects(() => buildMailReportReview([{ ...exact, source: { ...exact.source, bytes: MAX_MAIL_REPORT_REVIEW_SOURCE_BYTES + 1 } }], [], ISO), /20 MiB/u);
    await assert.rejects(() => buildMailReportReview([...reports, first], [], ISO), /512 unique aggregate reports/u);
  });

  test('imports actual maximum report batches and does not retain unselected source content', async () => {
    const files = Array.from({ length: 16 }, (_, file) => ({ name: `batch-${file}.zip`, bytes: zipSync(Object.fromEntries(
      Array.from({ length: 32 }, (_, entry) => [`report-${entry}.xml`, encoder.encode(DMARC_XML
        .replace('report-1', `report-${file}-${entry}`).replace('</feedback>', '<message_body>private-content-sentinel</message_body></feedback>'))]),
    )) }));
    const imported = await importMailReportReview(files, [], ['example.test'], ISO);
    assert.equal(imported.loadedReports, 512);
    assert.equal(imported.review.reports.length, 512);
    assert.equal(imported.review.reports[511]?.reportId, 'report-15-31');
    assert.equal(imported.duplicateReports, 0);
    assert.doesNotMatch(JSON.stringify(imported.review), /private-content-sentinel|message_body|<feedback>/u);
    const repeated = await importMailReportReview(files, imported.review.reports, ['example.test'], ISO);
    assert.equal(repeated.review.reports.length, 512);
    assert.equal(repeated.duplicateReports, 512);
  });

  test('admits an actual exact-byte expanded source and rejects one byte beyond it', async () => {
    const source = `${DMARC_XML}${' '.repeat(MAX_MAIL_REPORT_EXPANDED_BYTES - encoder.encode(DMARC_XML).byteLength)}`;
    assert.equal(encoder.encode(source).byteLength, 20 * 1024 * 1024);
    const result = await importMailReportReview([{ name: 'exact.xml.gz', bytes: gzipSync(encoder.encode(source)) }], [], [], ISO);
    assert.equal(result.review.reports[0]?.source.bytes, 20 * 1024 * 1024);
    assert.equal(result.review.reports[0]?.kind, 'dmarc');
    assert.equal(result.review.summary.dmarcMessages, 15);
    await assert.rejects(() => importMailReportReview([{ name: 'over.xml.gz', bytes: gzipSync(encoder.encode(`${source} `)) }], [], [], ISO), /decompression limit/u);
    await assert.rejects(() => parseMailReportFiles('too-many-values.json.gz', gzipSync(encoder.encode(JSON.stringify({ ...TLS_REPORT, policies: Array.from({ length: 100_001 }, () => null) })))), /container.*100000/u);
  });
});

describe('aggregate report retransmissions', () => {
  const reformatted = (xml: string) => xml.replaceAll('><', '>\n  <');
  const compare = async (first: string, second: string) => (await importMailReportReview(
    [first, second].map((xml, index) => ({ name: `${index}.xml`, bytes: encoder.encode(xml) })), [], [], ISO,
  )).review;

  test('compares report IDs and reporters before shortening or cleaning their display labels', async () => {
    const file = (xml: string) => ({ name: 'report.xml', bytes: encoder.encode(xml) });
    const first = await importMailReportReview([file(DMARC_XML.replace('report-1', 'r&gt;1'))], [], [], ISO);
    // The browser retains the parsed reports across worker requests, not the original XML.
    const retained = structuredClone(first.retainedReports);
    const different = await importMailReportReview([file(DMARC_XML.replace('report-1', 'r 1'))], retained, [], ISO);
    assert.deepEqual(different.review.reports.map((r) => r.reportId), ['r 1', 'r 1']);
    assert.equal(different.review.summary.dmarcMessages, 30);
    assert.equal(different.review.summary.overlappingReportPairs, 1);
    assert.deepEqual(different.review.retransmissions, []);
    assert.doesNotMatch(JSON.stringify(different.review), /comparisonKeys|r&gt;1|r>1/u);
    const same = await importMailReportReview([file(DMARC_XML.replace('report-1', 'r>1'))], retained, [], ISO);
    assert.equal(same.review.summary.uncountedReports, 2);
    assert.equal((await compare(DMARC_XML.replace('report-1', '&gt;'), DMARC_XML.replace('report-1', '>'))).summary.uncountedReports, 2);
    const long = 'a'.repeat(300);
    assert.equal((await compare(DMARC_XML.replace('report-1', long + '1'), DMARC_XML.replace('report-1', long + '2'))).summary.dmarcReports, 2);
    const tls = await importMailReportReview(['Example  Reporter', 'Example Reporter'].map((name) => ({
      name: 'report.json', bytes: encoder.encode(JSON.stringify({ ...TLS_REPORT, 'organization-name': name })),
    })), [], [], ISO);
    assert.equal(tls.review.summary.tlsReports, 2);
    assert.equal(tls.review.summary.overlappingReportPairs, 0);
  });

  test('compares copies of the same decoded identity before counting messages', async () => {
    for (const [plain, encoded] of [
      ['report-1', 'report-&#49;'], ['Example Reporter', 'Example&#x20;Reporter'], ['example.test', 'example&#46;test'],
    ] as const) {
      const review = await compare(DMARC_XML, DMARC_XML.replace(plain, encoded));
      assert.equal(review.retransmissions[0]?.state, 'conflicting');
      assert.equal(review.summary.dmarcMessages, 0);
      assert.equal(new Set(review.retransmissions[0].sourceDigests).size, 2);
    }
    // An escaped ampersand is literal text, not a second round of decoding.
    const separate = await compare(DMARC_XML, DMARC_XML.replace('report-1', 'report-&amp;#49;'));
    assert.deepEqual(separate.retransmissions, []);
    assert.equal(separate.summary.dmarcMessages, 30);
  });

  test('preserves whitespace in text fields, mixed extensions and inherited xml:space', async () => {
    const policy = '</policy_published>';
    for (const [left, right] of [
      ['<note> </note>', '<note></note>'],
      ['<extension><part>no</part> <part>match</part></extension>', '<extension><part>no</part><part>match</part></extension>'],
      ['<record xml:space="preserve"><row> ', '<record xml:space="preserve"><row>'],
    ] as const) {
      const withText = (value: string) => value.startsWith('<record')
        ? DMARC_XML.replace('<record><row>', value) : DMARC_XML.replace(policy, policy + value);
      const review = await compare(withText(left), withText(right));
      assert.equal(review.retransmissions[0]?.state, 'conflicting');
      assert.equal(review.summary.dmarcMessages, 0);
    }
  });

  test('counts an equivalent DMARC retransmission once whatever its formatting, keeping both file digests', async () => {
    const original = await importMailReportReview([{ name: 'original.xml', bytes: encoder.encode(DMARC_XML) }], [], ['example.test'], ISO);
    const copy = await importMailReportReview([{ name: 'resent.xml', bytes: encoder.encode(reformatted(DMARC_XML)) }], original.review.reports, ['example.test'], ISO);
    assert.equal(copy.duplicateReports, 0);
    assert.equal(copy.review.reports.length, 2);
    assert.equal(copy.review.summary.dmarcMessages, original.review.summary.dmarcMessages);
    assert.equal(copy.review.summary.dmarcReports, 1);
    assert.equal(copy.review.summary.equivalentCopies, 1);
    assert.equal(copy.review.retransmissions[0]?.state, 'equivalent');
    assert.deepEqual(copy.review.retransmissions[0]?.sourceDigests, copy.review.reports.map((report) => report.source.digestSha256));
  });

  test('counts a resend once when only legal tag spelling differs, but not when a value differs', async () => {
    const respelled = DMARC_XML.replaceAll('<record>', '<record >').replaceAll('</record>', '</record\n>')
      .replace('<feedback>', '<feedback b="2"  a=\'1\'>').replace('<org_name>Example Reporter</org_name>', '<org_name>Example Reporter</org_name ><extra/>');
    const original = DMARC_XML.replace('<feedback>', '<feedback a="1" b="2">').replace('</org_name>', '</org_name><extra></extra>');
    const review = (await importMailReportReview([
      { name: 'original.xml', bytes: encoder.encode(original) },
      { name: 'resent.xml', bytes: encoder.encode(respelled) },
    ], [], [], ISO)).review;
    assert.equal(review.retransmissions[0]?.state, 'equivalent');
    assert.equal(review.summary.dmarcMessages, 15);
    assert.equal(new Set(review.reports.map((report) => report.source.digestSha256)).size, 2);

    const otherAttribute = (await importMailReportReview([
      { name: 'original.xml', bytes: encoder.encode(original) },
      { name: 'resent.xml', bytes: encoder.encode(original.replace('b="2"', 'b="3"')) },
    ], [], [], ISO)).review;
    assert.equal(otherAttribute.retransmissions[0]?.state, 'conflicting');
  });

  test('never equates copies whose character data or quoted values could differ', async () => {
    const withComment = (comment: string) => DMARC_XML.replace('<domain>example.test</domain>', `<domain>example.test</domain><comment>${comment}</comment>`);
    const pairs: [string, string][] = [
      [withComment('Code &#65;'), withComment('Code &amp;#65;')],
      [withComment('Code  A'), withComment('Code A')],
      [DMARC_XML.replace('<feedback>', '<feedback note="a  b">'), DMARC_XML.replace('<feedback>', '<feedback note="a b">')],
    ];
    for (const [first, second] of pairs) {
      const review = (await importMailReportReview([
        { name: 'first.xml', bytes: encoder.encode(first) },
        { name: 'second.xml', bytes: encoder.encode(second) },
      ], [], [], ISO)).review;
      assert.equal(review.retransmissions[0]?.state, 'conflicting');
      assert.equal(review.summary.dmarcMessages, 0);
    }
  });

  test('reads a field whose quoted attribute holds ">" the same way however it is escaped', async () => {
    const literal = DMARC_XML.replace('<report_id>report-1</report_id>', '<report_id x="a>b">report-1</report_id>');
    const escaped = DMARC_XML.replace('<report_id>report-1</report_id>', '<report_id x="a&gt;b">report-1</report_id>');
    for (const order of [[literal, escaped], [escaped, literal]]) {
      const review = (await importMailReportReview(order.map((xml, index) => ({ name: `${index}.xml`, bytes: encoder.encode(xml) })), [], [], ISO)).review;
      assert.deepEqual(review.reports.map((report) => report.reportId), ['report-1', 'report-1']);
      // The same report is never counted twice; differently written copies are withheld.
      assert.equal(review.retransmissions.length, 1);
      assert.notEqual(review.summary.dmarcMessages, 30);
    }
    const [nested] = await parseMailReportFiles('nested.xml', encoder.encode(DMARC_XML.replace('<org_name>Example Reporter</org_name>', '<org_name><b title="x>y">Example</b> Reporter</org_name>')));
    assert.equal(nested?.organization, 'Example Reporter');
  });

  test('an incomparable group keeps only the period bounds its copies share, whatever the order', async () => {
    const undated = DMARC_XML.replace(/<date_range>.*<\/date_range>/u, '');
    for (const order of [[DMARC_XML, undated], [undated, DMARC_XML]]) {
      const review = (await importMailReportReview(order.map((xml, index) => ({ name: `${index}.xml`, bytes: encoder.encode(xml) })), [], [], ISO)).review;
      assert.equal(review.retransmissions[0]?.state, 'incomparable');
      assert.equal(review.retransmissions[0]?.periodStart, null);
      assert.equal(review.retransmissions[0]?.periodEnd, null);
      assert.equal(review.summary.dmarcMessages, 0);
      // Each report keeps its own dates.
      assert.deepEqual(review.reports.map((report) => report.periodStart !== null), order.map((xml) => xml === DMARC_XML));
    }
  });

  test('counts an equivalent TLS retransmission once', async () => {
    const compact = encoder.encode(JSON.stringify(TLS_REPORT));
    const pretty = encoder.encode(JSON.stringify(TLS_REPORT, null, 2));
    const review = (await importMailReportReview([{ name: 'a.json', bytes: compact }, { name: 'b.json', bytes: pretty }], [], [], ISO)).review;
    assert.equal(review.reports.length, 2);
    assert.equal(review.summary.tlsSuccessfulSessions, 20);
    assert.equal(review.summary.tlsFailedSessions, 4);
    assert.equal(review.retransmissions[0]?.state, 'equivalent');
  });

  test('shows conflicting copies and counts none of them instead of choosing one', async () => {
    const changed = DMARC_XML.replace('<count>12</count>', '<count>13</count>');
    const review = (await importMailReportReview([
      { name: 'first.xml', bytes: encoder.encode(DMARC_XML) },
      { name: 'second.xml', bytes: encoder.encode(changed) },
    ], [], [], ISO)).review;
    assert.equal(review.reports.length, 2);
    assert.equal(review.retransmissions[0]?.state, 'conflicting');
    assert.equal(review.summary.uncountedReports, 2);
    assert.equal(review.summary.dmarcReports, 0);
    assert.equal(review.summary.dmarcMessages, 0);
    assert.ok(review.limitations.some((item) => /None of those copies is counted/u.test(item)));
  });

  test('does not infer equivalence without a complete identity or from a truncated copy', async () => {
    const anonymous = DMARC_XML.replace('<report_id>report-1</report_id>', '');
    const unnamed = (await importMailReportReview([
      { name: 'a.xml', bytes: encoder.encode(anonymous) },
      { name: 'b.xml', bytes: encoder.encode(reformatted(anonymous)) },
    ], [], [], ISO)).review;
    assert.deepEqual(unnamed.retransmissions, []);
    assert.equal(unnamed.summary.dmarcReports, 2);

    const [report] = await parseMailReportFiles('a.xml', encoder.encode(DMARC_XML));
    assert.ok(report);
    const truncated = { ...report, truncated: true, source: { ...report.source, digestSha256: `sha256:${'1'.repeat(64)}` } };
    const review = await buildMailReportReview([report, truncated], [], ISO);
    assert.equal(review.retransmissions[0]?.state, 'incomparable');
    assert.equal(review.summary.uncountedReports, 2);
  });

  test('does not treat copies as equivalent when retained content the totals omit differs', async () => {
    const withPolicy = (policy: string) => DMARC_XML.replace('<domain>example.test</domain>', `<domain>example.test</domain><p>${policy}</p>`);
    const dmarc = (await importMailReportReview([
      { name: 'none.xml', bytes: encoder.encode(withPolicy('none')) },
      { name: 'reject.xml', bytes: encoder.encode(withPolicy('reject')) },
    ], [], [], ISO)).review;
    assert.equal(dmarc.retransmissions[0]?.state, 'conflicting');
    assert.equal(dmarc.summary.dmarcMessages, 0);
    const policyString = (value: string) => encoder.encode(JSON.stringify({ ...TLS_REPORT, policies: [{ ...TLS_REPORT.policies[0], policy: { ...TLS_REPORT.policies[0]!.policy, 'policy-string': [value] } }] }));
    const tls = (await importMailReportReview([
      { name: 'a.json', bytes: policyString('mode: enforce') },
      { name: 'b.json', bytes: policyString('mode: testing') },
    ], [], [], ISO)).review;
    assert.equal(tls.retransmissions[0]?.state, 'conflicting');
  });

  test('a missing period is unresolved, and a reused report ID with another period is a separate report', async () => {
    const undated = DMARC_XML.replace(/<date_range>.*<\/date_range>/u, '');
    const missing = (await importMailReportReview([
      { name: 'a.xml', bytes: encoder.encode(undated) },
      { name: 'b.xml', bytes: encoder.encode(reformatted(undated)) },
    ], [], [], ISO)).review;
    assert.equal(missing.retransmissions[0]?.state, 'incomparable');
    assert.equal(missing.summary.uncountedReports, 2);

    const reusedId = DMARC_XML.replace('<begin>1785801600</begin>', '<begin>1785844800</begin>').replace('<end>1785888000</end>', '<end>1785931200</end>');
    const reused = (await importMailReportReview([
      { name: 'day-1.xml', bytes: encoder.encode(DMARC_XML) },
      { name: 'day-2.xml', bytes: encoder.encode(reusedId) },
    ], [], [], ISO)).review;
    assert.deepEqual(reused.retransmissions, []);
    assert.equal(reused.summary.dmarcMessages, 30);
    assert.equal(reused.summary.overlappingReportPairs, 1);
  });

  test('flags overlapping periods from one reporter and scope without adjusting totals', async () => {
    const overlapping = DMARC_XML.replace('report-1', 'report-2').replace('<begin>1785801600</begin>', '<begin>1785844800</begin>').replace('<end>1785888000</end>', '<end>1785931200</end>');
    const review = (await importMailReportReview([
      { name: 'day-1.xml', bytes: encoder.encode(DMARC_XML) },
      { name: 'day-2.xml', bytes: encoder.encode(overlapping) },
    ], [], [], ISO)).review;
    assert.deepEqual(review.retransmissions, []);
    assert.equal(review.summary.overlappingReportPairs, 1);
    assert.equal(review.summary.dmarcMessages, 30);
    assert.ok(review.limitations.some((item) => /overlapping periods/u.test(item)));
  });
});
