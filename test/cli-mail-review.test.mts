import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseCliArguments } from '../cli/arguments.mts';
import { buildCliMailReview, formatCliMailReview, mailState } from '../cli/mail-review.mts';
import {
  MAX_MAIL_HEADER_FIELDS,
  MAX_MAIL_HEADER_INPUT_BYTES,
  MAX_MAIL_HEADER_LINE_BYTES,
  buildCliMailHeaderReview,
  formatCliMailHeaderReview,
} from '../cli/mail-header-review.mts';
import { bulkJsonItem } from '../cli/formatters/json.mts';
import { classifyQuery } from '../lib/classify.mts';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';

const ISO = '2026-08-01T01:02:03.000Z';

function bulkItem(domain: string, availability: Record<string, unknown>) {
  const dnsStatus = typeof availability.dnsStatus === 'string' ? availability.dnsStatus : 'success';
  const mx = Array.isArray(availability.mxHosts) ? availability.mxHosts : [];
  return {
    schema: 'whoisleuth.cli.bulk.item', version: 2, generatedAt: ISO,
    query: domain, ok: true, registrableDomain: domain,
    type: 'domain', inputHostname: domain, isSubdomain: false, mode: 'fast',
    availability: { ...availability, mxHosts: mx, dns: { status: dnsStatus } },
    diagnostics: {},
    dnsSummary: {
      status: dnsStatus,
      a: [], aaaa: [], ns: [], mx,
      hasNullMx: availability.hasNullMx ?? null,
      hasSpf: availability.hasSpf ?? null,
      hasDmarc: availability.hasDmarc ?? null,
    },
  };
}

function bulkDocument(items: unknown[]) {
  return JSON.stringify({ schema: 'whoisleuth.cli.bulk', version: 2, generatedAt: ISO, results: items });
}

function capture() {
  let output = '';
  return { stream: { write(chunk: string) { output += chunk; } }, value: () => output };
}

describe('passive mail exposure review', () => {
  test('selects capped provider relationships independently of host collation', t => {
    t.mock.method(String.prototype, 'localeCompare', () => assert.fail('Selection must not use host collation'));
    const providers = ['z.example', 'aa.example', ...Array.from({ length: 100 }, (_, i) => `b${String(i).padStart(3, '0')}.example`)];
    const rows = providers.flatMap((provider, i) => ['first', 'second'].map(side => bulkItem(`${side}-${i}.example`, {
      hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: [`mx.${provider}`],
    })));
    const review = buildCliMailReview(bulkDocument(rows), ISO);
    assert.deepEqual(review.providerRelationships.map(item => item.providerDomain), ['aa.example', ...providers.slice(2, 101)]);
    assert.equal(review.providerCoverage.omittedRelationships, 2);
    assert.deepEqual(buildCliMailReview(bulkDocument([...rows].reverse()), ISO).providerRelationships, review.providerRelationships);
  });

  test('keeps null MX, authentication gaps, and incomplete evidence distinct', () => {
    const document = buildCliMailReview(bulkDocument([
      bulkItem('alpha.example', { hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: ['10 mx.shared.example.'] }),
      bulkItem('beta.example', { hasMx: true, hasNullMx: false, hasSpf: false, hasDmarc: true, mxHosts: ['mx.shared.example'] }),
      bulkItem('null.example', { hasMx: false, hasNullMx: true, hasSpf: false, hasDmarc: false, mxHosts: ['.'] }),
    ]), ISO);
    assert.equal(document.counts.authenticated_mail, 1);
    assert.equal(document.counts.mail_auth_gap, 1);
    assert.equal(document.counts.null_mx, 1);
    assert.deepEqual(document.providerRelationships, [{
      providerDomain: 'shared.example',
      domains: ['alpha.example', 'beta.example'],
      domainCount: 2,
      domainsTruncated: false,
      omittedDomains: 0,
      method: 'Shared registrable domain of an observed MX hostname',
      limitation: 'Shared mail providers are common and do not establish common ownership, control, intent, safety, or maliciousness.',
    }]);
    assert.equal(document.providerCoverage.complete, true);
    assert.match(formatCliMailReview(document), /Passive mail exposure review/u);
    assert.match(formatCliMailReview(document), /MX, SPF and DMARC observed/u);
    assert.doesNotMatch(formatCliMailReview(document), /authenticated mail|receiving MX/iu);
    assert.match(document.limitations.join(' '), /does not establish policy validity, alignment, message authentication or delivery/u);
    assert.doesNotMatch(JSON.stringify(document), /SMTP banner|message acceptance was tested/u);
  });

  test('documents conservative state semantics', () => {
    assert.equal(mailState({ dnsStatus: 'error', hasMx: false, hasNullMx: false, hasSpf: false, hasDmarc: false }), 'evidence_incomplete');
    assert.equal(mailState({ dnsStatus: 'partial', hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true }), 'evidence_incomplete');
    assert.equal(mailState({ dnsStatus: 'success', hasMx: false, hasNullMx: false, hasSpf: false, hasDmarc: false }), 'no_explicit_mx');
    assert.equal(mailState({ dnsStatus: 'success', hasMx: true, hasNullMx: false, hasSpf: null, hasDmarc: null }), 'mail_auth_incomplete');
  });

  test('reports a missing mail record only when the query of that family settled', () => {
    const records = { status: 'success', detail: 'records' }, none = { status: 'not_found', detail: 'no_data' };
    const review = (flags: Record<string, boolean>, diagnostics?: Record<string, unknown>, omitMx = false) => {
      const item = bulkItem('alpha.example', { hasNullMx: false, mxHosts: flags.hasMx ? ['mx.alpha.example'] : [], ...flags });
      const { rows, providerCoverage } = buildCliMailReview(bulkDocument([{
        ...item, availability: { ...item.availability, dns: { ...item.availability.dns,
          ...(flags.hasMx && !omitMx ? { records: { mx: [{ priority: 10, exchange: 'mx.alpha.example' }] } } : {}),
          ...(diagnostics ? { diagnostics } : {}) } },
      }]), ISO);
      const [row] = rows;
      assert.ok(row);
      return [row.state, row.hasMx, row.hasSpf, row.hasDmarc, providerCoverage.rowsWithIncompleteDns];
    };
    const spfAbsent = { hasMx: true, hasSpf: false, hasDmarc: true }, noMail = { hasMx: false, hasSpf: false, hasDmarc: false };
    for (const limited of [{ status: 'success', detail: 'timeout' }, { status: 'error', detail: 'timeout' }, { ...records, discarded: 1 }]) {
      assert.deepEqual(review(spfAbsent, { mx: records, spf: limited, dmarc: records }), ['mail_auth_incomplete', true, null, true, 0]);
      // A record is observed beside a failed or cut query. A query that contradicts itself supports no record either.
      assert.deepEqual(review({ ...spfAbsent, hasSpf: true }, { mx: records, spf: limited, dmarc: records }),
        limited.detail === 'timeout' && limited.status === 'success' ? ['mail_auth_incomplete', true, null, true, 0] : ['authenticated_mail', true, true, true, 0]);
      // A settled DMARC absence is still a gap beside the limited SPF query.
      assert.deepEqual(review({ ...spfAbsent, hasDmarc: false }, { mx: records, spf: limited, dmarc: none }), ['mail_auth_gap', true, null, false, 0]);
      assert.deepEqual(review(noMail, { mx: limited, spf: none, dmarc: none }), ['evidence_incomplete', null, false, false, 1]);
    }
    // A summary host is not the full answer needed to establish that there was no null MX.
    assert.deepEqual(review(spfAbsent, { mx: records, spf: none, dmarc: records }, true),
      ['mail_auth_gap', true, false, true, 1]);
    // Older rows can lack the detail, the query, or every query.
    for (const diagnostics of [{ mx: records, spf: none, dmarc: records }, { spf: { status: 'not_found' } }, {}, undefined]) {
      assert.deepEqual(review(spfAbsent, diagnostics), ['mail_auth_gap', true, false, true, 0]);
    }
    assert.deepEqual(review(noMail, { mx: none, spf: none, dmarc: none }), ['no_explicit_mx', false, false, false, 0]);
  });

  test('accepts Bulk JSONL and rejects unversioned or oversized input', async () => {
    const rows = [bulkItem('alpha.example', { hasMx: false, hasNullMx: false, hasSpf: null, hasDmarc: null })];
    assert.equal(buildCliMailReview(rows.map((row) => JSON.stringify(row)).join('\n')).rows.length, 1);
    assert.throws(() => buildCliMailReview(JSON.stringify({ results: rows })), /schema version 2/u);
    assert.deepEqual(parseCliArguments(['mail-review', 'bulk.json', '--json']), {
      action: 'mail-review', source: 'bulk.json', output: 'json', quiet: false, color: true,
    });

    const stdout = capture();
    const stderr = capture();
    const code = await runCli(['mail-review', '--json'], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      now: () => ISO,
      readMailReviewInput: async () => bulkDocument(rows),
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.cli.mail-review');
    assert.equal(stderr.value(), '');
  });

  test('accepts the exact current Bulk-item writer contract', () => {
    const item = bulkJsonItem({
      index: 0,
      query: 'current.example',
      ok: true,
      classified: classifyQuery('current.example'),
      observedAt: null,
      collectionOrigin: 'current_run',
      result: {
        availability: {
          dns: { status: 'success', records: { a: [], aaaa: [], ns: [], mx: [{ priority: 10, exchange: 'mx.current.example' }] } },
          hasMx: true,
          hasNullMx: false,
          mxHosts: ['mx.current.example'],
          hasSpf: true,
          hasDmarc: true,
        },
        diagnostics: {},
      },
    }, { generatedAt: ISO, deep: false });
    const document = JSON.stringify({ schema: 'whoisleuth.cli.bulk', version: 3, generatedAt: ISO, results: [item] });
    const review = buildCliMailReview(document);
    assert.equal(review.rows[0]?.state, 'authenticated_mail');
    assert.equal(review.rows[0]?.domain, 'current.example');
    assert.equal(review.rows[0]?.provenance.observedAt, null);
    assert.equal(review.rows[0]?.provenance.sourceGeneratedAt, ISO);
    assert.equal(review.inputCoverage.unmeasuredObservationRows, 1);
  });

  test('retains mixed failed inputs and original resumed observation times independently of report time', () => {
    const observedAt = '2026-07-30T01:00:00.000Z';
    const dnsObservedAt = '2026-07-30T00:59:00.000Z';
    const generatedAt = '2026-08-02T01:02:03.000Z';
    const success = bulkJsonItem({
      index: 0, query: 'reviewed.example', ok: true, classified: classifyQuery('reviewed.example'),
      observedAt, collectionOrigin: 'resumed_checkpoint',
      result: {
        availability: {
          dns: { status: 'success', observedAt: dnsObservedAt, records: { a: [], aaaa: [], ns: [], mx: [{ priority: 10, exchange: 'mx.shared.example' }] } },
          hasMx: true, hasNullMx: false, mxHosts: ['mx.shared.example'], hasSpf: true, hasDmarc: true,
        }, diagnostics: {},
      },
    }, { generatedAt: ISO, deep: false });
    const failure = bulkJsonItem({
      index: 1, query: 'https://user:fixture@failed.example/private?token=fixture',
      ok: false, error: 'Private upstream failure diagnostic', observedAt: null, collectionOrigin: 'current_run',
    }, { generatedAt: ISO, deep: false });
    const input = JSON.stringify({ schema: 'whoisleuth.cli.bulk', version: 3, generatedAt: ISO, results: [success, failure] });
    const review = buildCliMailReview(input, generatedAt);
    assert.equal(review.generatedAt, generatedAt);
    assert.deepEqual(review.rows[0]?.provenance, {
      sourceGeneratedAt: ISO, observedAt, dnsObservedAt, collectionOrigin: 'resumed_checkpoint',
    });
    assert.deepEqual(review.inputCoverage, { inputRows: 2, reviewedRows: 1, failedRows: 1, unmeasuredObservationRows: 1 });
    assert.deepEqual(review.failedRows, [{
      rowNumber: 2, target: 'failed.example', state: 'collection_failed',
      provenance: { sourceGeneratedAt: ISO, observedAt: null, dnsObservedAt: null, collectionOrigin: 'current_run' },
    }]);
    assert.equal(review.counts.authenticated_mail, 1);
    assert.equal(review.providerCoverage.complete, false);
    assert.equal(review.providerCoverage.failedRows, 1);
    assert.equal(review.providerCoverage.omittedRelationships, 0);
    const terminal = formatCliMailReview(review);
    assert.match(terminal, /Failed targets\s+1/u);
    assert.match(terminal, /Incomplete\s+1/u);
    assert.match(terminal, /Input 2\s+failed.example.*collection failed/u);
    assert.match(terminal, /2026-07-30T01:00:00.000Z.*resumed checkpoint/u);
    assert.doesNotMatch(JSON.stringify(review) + terminal, /fixture|\/private|Private upstream/u);
    assert.doesNotMatch(review.limitations.join(' '), /reached a configured/u);
    assert.throws(() => buildCliMailReview(JSON.stringify(failure)), /no completed domain results/u);
    const jsonl = buildCliMailReview([success, failure].map((row) => JSON.stringify(row)).join('\n'), generatedAt);
    assert.deepEqual(jsonl, review);
  });

  test('does not substitute legacy generation time or count incomplete DNS as full provider coverage', () => {
    const row = bulkItem('partial.example', {
      dnsStatus: 'partial', hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: ['mx.shared.example'],
    });
    const review = buildCliMailReview(bulkDocument([row]), ISO);
    assert.equal(review.rows[0]?.provenance.observedAt, null);
    assert.equal(review.rows[0]?.provenance.collectionOrigin, 'unknown');
    assert.equal(review.providerCoverage.complete, false);
    assert.equal(review.providerCoverage.rowsWithIncompleteDns, 1);
    assert.equal(review.providerCoverage.failedRows, 0);
    assert.match(review.limitations.join(' '), /incomplete DNS evidence/u);
    assert.throws(() => buildCliMailReview(JSON.stringify({ ...row, version: '2' })), /schema version/u);
    assert.throws(() => buildCliMailReview(bulkDocument([row]), '2026-08-01T01:02:03'), /explicit timezone/u);
  });

  test('rejects weak, contradictory, and duplicate-key Bulk rows', () => {
    const partial = bulkItem('partial.example', {
      dnsStatus: 'partial',
      hasMx: true,
      hasNullMx: false,
      hasSpf: true,
      hasDmarc: true,
      mxHosts: ['10 mx.partial.example'],
    });
    const partialReview = buildCliMailReview(bulkDocument([partial]));
    assert.equal(partialReview.counts.evidence_incomplete, 1);
    assert.equal(partialReview.counts.authenticated_mail, 0);

    const contradictory = {
      ...partial,
      availability: { ...partial.availability, dns: { status: 'success' } },
    };
    assert.throws(() => buildCliMailReview(bulkDocument([contradictory])), /inconsistent DNS source status/u);

    const weak = {
      schema: 'whoisleuth.cli.bulk.item', version: 2, generatedAt: ISO,
      query: 'weak.example', ok: true, registrableDomain: 'weak.example',
      availability: { hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true },
      dnsSummary: { status: 'success', mx: ['mx.weak.example'] },
    };
    assert.throws(() => buildCliMailReview(bulkDocument([weak])), /completed domain Bulk result/u);
    assert.throws(
      () => buildCliMailReview('{"schema":"whoisleuth.cli.bulk.item","schema":"whoisleuth.cli.bulk.item"}'),
      /valid WHOISleuth Bulk JSON or JSONL/u,
    );

    const mismatchedMx = structuredClone(partial);
    mismatchedMx.availability.mxHosts = ['mx.unrelated.example'];
    assert.throws(
      () => buildCliMailReview(bulkDocument([mismatchedMx])),
      /inconsistent availability and DNS summary MX hosts/u,
    );

    for (const invalidMx of ['10 bad_host.example', '10 mx.safe.example\u202e.invalid']) {
      const invalid = bulkItem('invalid.example', {
        hasMx: true,
        hasNullMx: false,
        hasSpf: true,
        hasDmarc: true,
        mxHosts: [invalidMx],
      });
      assert.throws(
        () => buildCliMailReview(bulkDocument([invalid])),
        /safe canonical MX value|valid ASCII MX hostname/u,
      );
    }
  });

  test('does not expose undeclared Bulk fields as a DANE review contract', () => {
    const row = bulkItem('mail.example', {
      hasMx: true,
      hasNullMx: false,
      hasSpf: true,
      hasDmarc: true,
      mxHosts: ['10 mx.mail.example'],
    });
    const document = buildCliMailReview(bulkDocument([{
      ...row,
      tlsaEvidence: {
        serviceName: '_25._tcp.mx.mail.example',
        dnssecState: 'validated',
        records: [{
          usage: 3,
          selector: 0,
          matchingType: 1,
          associationData: '00'.repeat(32),
        }],
        certificateDerBase64: 'Zml4dHVyZQ==',
      },
    }]));

    assert.equal(document.version, 4);
    assert.equal(Object.hasOwn(document, 'daneCounts'), false);
    assert.equal(Object.hasOwn(document.rows[0] ?? {}, 'dane'), false);
    assert.doesNotMatch(JSON.stringify(document), /TLSA|DANE/iu);
    assert.doesNotMatch(formatCliMailReview(document), /TLSA|DANE/iu);
  });

  test('discloses every provider relationship bound in JSON and terminal output', () => {
    const providerHosts = Array.from({ length: 21 }, (_, index) => `mx.provider${index}.example`);
    const rowBound = buildCliMailReview(bulkDocument([
      bulkItem('row-bound.example', {
        hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: providerHosts,
      }),
    ]), ISO);
    assert.equal(rowBound.rows[0]?.providerDomains.length, 20);
    assert.equal(rowBound.rows[0]?.providerDomainsOmitted, 1);
    assert.equal(rowBound.rows[0]?.providerDomainsTruncated, true);
    assert.equal(rowBound.providerCoverage.complete, false);
    assert.match(formatCliMailReview(rowBound), /\+1 omitted/iu);

    const domainBound = buildCliMailReview(bulkDocument(Array.from({ length: 101 }, (_, index) => (
      bulkItem(`domain${index}.example`, {
        hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: ['mx.shared.example'],
      })
    ))), ISO);
    assert.equal(domainBound.providerRelationships[0]?.domainCount, 101);
    assert.equal(domainBound.providerRelationships[0]?.domains.length, 100);
    assert.equal(domainBound.providerRelationships[0]?.omittedDomains, 1);
    assert.equal(domainBound.providerCoverage.omittedRelationshipDomains, 1);

    const relationshipRows = Array.from({ length: 12 }, (_, rowIndex) => {
      const group = Math.floor(rowIndex / 2);
      return bulkItem(`pair${rowIndex}.example`, {
        hasMx: true,
        hasNullMx: false,
        hasSpf: true,
        hasDmarc: true,
        mxHosts: Array.from({ length: 20 }, (_, index) => `mx.provider${group * 20 + index}.example`),
      });
    });
    const relationshipBound = buildCliMailReview(bulkDocument(relationshipRows), ISO);
    assert.equal(relationshipBound.providerCoverage.relationshipCount, 120);
    assert.equal(relationshipBound.providerCoverage.retainedRelationshipCount, 100);
    assert.equal(relationshipBound.providerCoverage.omittedRelationships, 20);
    assert.equal(relationshipBound.providerCoverage.complete, false);
    assert.match(formatCliMailReview(relationshipBound), /20 relationships/iu);
  });

  test('correlates providers before applying the per-row presentation bound', () => {
    const earlier = Array.from({ length: 20 }, (_, index) => `mx.provider-${String(index).padStart(2, '0')}.example`);
    const otherEarlier = Array.from({ length: 20 }, (_, index) => `mx.other-provider-${String(index).padStart(2, '0')}.example`);
    const shared = 'mx.zz-shared.example';
    const review = buildCliMailReview(bulkDocument([
      bulkItem('one.example', {
        hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: [...earlier, shared],
      }),
      bulkItem('two.example', {
        hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: [...otherEarlier, shared],
      }),
    ]), ISO);

    assert.equal(review.rows[0]?.providerDomains.length, 20);
    assert.equal(review.rows[0]?.providerDomainsOmitted, 1);
    assert.deepEqual(review.providerRelationships.find((item) => item.providerDomain === 'zz-shared.example')?.domains, [
      'one.example', 'two.example',
    ]);
    assert.equal(review.providerCoverage.omittedRelationships, 0);

    const distinct = buildCliMailReview(bulkDocument([
      bulkItem('one.example', {
        hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: [...earlier, 'mx.zz-one.example'],
      }),
      bulkItem('two.example', {
        hasMx: true, hasNullMx: false, hasSpf: true, hasDmarc: true, mxHosts: [...otherEarlier, 'mx.zz-two.example'],
      }),
    ]), ISO);
    assert.equal(distinct.providerRelationships.some((item) => item.providerDomain.startsWith('zz-')), false);
  });
});

const MESSAGE = [
  'Received: from relay.sender.test (relay.sender.test [192.0.2.20]) by mx.recipient.test with ESMTPS; Sat, 1 Aug 2026 01:01:00 +0000',
  'Received: from origin.sender.test by relay.sender.test with ESMTP; Sat, 1 Aug 2026 01:00:00 +0000',
  'Authentication-Results: mx.recipient.test; spf=pass smtp.mailfrom=private.sender.test; dkim=pass header.d=sender.test; dmarc=pass header.from=sender.test; arc=none',
  'Received-SPF: pass (mx.recipient.test: domain of private.sender.test designates 192.0.2.20 as permitted sender)',
  'DKIM-Signature: v=1; a=rsa-sha256; d=sender.test; s=mail; bh=private-value; b=private-signature',
  'From: "Private decoy@display.test" <private-person@sender.test>',
  'Reply-To: response@support.sender.test',
  'Return-Path: <bounce@sender.test>',
  'Message-ID: <private-message-id@mailer.sender.test>',
  'Date: Sat, 1 Aug 2026 01:00:00 +0000',
  'Subject: Confidential investigation subject',
  '',
  'Confidential message body and attachment marker',
].join('\r\n');

describe('offline message-header review', () => {
  test('requires an explicit zone and a valid calendar on both message and hop times', () => {
    const utc = '2026-08-01T01:00:00.000Z';
    for (const [date, expected] of [
      ['Sat, 1 Aug 2026 01:00:00', null],
      ['1 Aug 2026 01:00:00 (UTC)', null],
      ['2026-08-01T01:00:00', null],
      ['31 Feb 2026 01:00:00 +0000', null],
      ['1 Aug 2026 01:00:00 +0060', null],
      ['Sat, 1 Aug 2026 01:00:00 +0000', utc],
      ['1 Aug 2026 01:00 UTC', utc],
      ['1 Aug 2026 06:30:00 +0530 (IST)', utc],
      ['31 Jul 2026 21:00:00 -04:00', utc],
      [utc, utc],
    ] as const) {
      const review = buildCliMailHeaderReview(`Received: by relay.example; ${date}\r\nDate: ${date}\r\n\r\n`, ISO);
      assert.deepEqual([review.identity.reportedAt, review.routing.receivedHops[0]?.reportedAt], [expected, expected], date);
    }
  });

  test('projects domain-only identity, reported authentication, and ordered routing', () => {
    const document = buildCliMailHeaderReview(MESSAGE, ISO);
    assert.equal(document.schema, 'whoisleuth.cli.mail-header-review');
    assert.equal(document.version, 2);
    assert.equal(document.generatedAt, ISO);
    assert.deepEqual(document.identity.fromDomains, ['sender.test']);
    assert.deepEqual(document.identity.replyToDomains, ['support.sender.test']);
    assert.deepEqual(document.identity.returnPathDomains, ['sender.test']);
    assert.deepEqual(document.identity.messageIdentifierDomains, ['mailer.sender.test']);
    assert.deepEqual(document.authentication.spf, { state: 'pass', observations: 2 });
    assert.deepEqual(document.authentication.dkim, { state: 'pass', observations: 1 });
    assert.deepEqual(document.authentication.dmarc, { state: 'pass', observations: 1 });
    assert.deepEqual(document.authentication.arc, { state: 'none', observations: 1 });
    assert.equal(document.alignment.fromToReplyTo, 'divergent');
    assert.equal(document.alignment.fromToReturnPath, 'aligned');
    assert.equal(document.alignment.fromToDkimSigner, 'aligned');
    assert.deepEqual(document.routing.receivedHops.map((hop) => [hop.fromDomain, hop.byDomain]), [
      ['relay.sender.test', 'mx.recipient.test'],
      ['origin.sender.test', 'relay.sender.test'],
    ]);
    assert.equal(document.routing.receivedHops[0]?.order, 'most_recent_first');
    assert.equal(document.provenance.bodyRetained, false);
    assert.equal(document.provenance.attachmentsRetained, false);
    assert.equal(document.provenance.localPartsRetained, false);
    const serialised = JSON.stringify(document);
    for (const omitted of [
      'Private decoy',
      'display.test',
      'private-person',
      'response@',
      'bounce@',
      'private-message-id',
      'Confidential investigation subject',
      'Confidential message body',
      'private-signature',
    ]) assert.doesNotMatch(serialised, new RegExp(omitted, 'u'));
    assert.match(formatCliMailHeaderReview(document), /Authentication by source header/u);
    assert.match(formatCliMailHeaderReview(document), /header 3 · authentication-results · mx\.recipient\.test/u);
    assert.match(document.limitations.join(' '), /does not establish spoofing, abuse or maliciousness/u);
  });

  test('keeps conflicting, absent, and unsupported reported states explicit', () => {
    const document = buildCliMailHeaderReview([
      'Authentication-Results: gateway.example.test; spf=pass; dkim=policy; dmarc=temperror',
      'Authentication-Results: backup.example.test; spf=fail; dkim=pass; dmarc=temperror',
      'From: user@example.test',
    ].join('\r\n'), ISO);
    assert.deepEqual(document.authentication.spf, { state: 'mixed', observations: 2 });
    assert.deepEqual(document.authentication.dkim, { state: 'mixed', observations: 2 });
    assert.deepEqual(document.authentication.dmarc, { state: 'temperror', observations: 2 });
    assert.deepEqual(document.authentication.arc, { state: 'unknown', observations: 0 });
    assert.equal(document.alignment.fromToReplyTo, 'unavailable');
  });

  test('ignores address-like text in quoted local parts, display names, and comments', () => {
    const document = buildCliMailHeaderReview([
      'From: "private@localpart.test"@sender.test, "Decoy decoy@display.test" <person@second.test>',
      'Reply-To: person(comment@ignored.test)@reply.test',
      'Return-Path: <bounce@sender.test> (reported@comment.test)',
    ].join('\r\n'), ISO);
    assert.deepEqual(document.identity.fromDomains, ['second.test', 'sender.test']);
    assert.deepEqual(document.identity.replyToDomains, ['reply.test']);
    assert.deepEqual(document.identity.returnPathDomains, ['sender.test']);
    assert.doesNotMatch(JSON.stringify(document), /localpart|display|ignored|comment/u);
  });

  test('reads authentication methods only at lexical result-clause boundaries', () => {
    const document = buildCliMailHeaderReview([
      'Authentication-Results: mx.example.test; dkim=pass reason="reported spf=fail in diagnostic";',
      ' spf = pass smtp.mailfrom=sender.test; dmarc=pass (reported arc=fail); arc=none',
      'Authentication-Results: backup.example.test; spf=pass; spf=pass; dkim=pass',
      'From: "private@localpart.test"@sender.test',
    ].join('\r\n'), ISO);
    assert.deepEqual(document.authentication.spf, { state: 'pass', observations: 3 });
    assert.deepEqual(document.authentication.dkim, { state: 'pass', observations: 2 });
    assert.deepEqual(document.authentication.dmarc, { state: 'pass', observations: 1 });
    assert.deepEqual(document.authentication.arc, { state: 'none', observations: 1 });
    assert.deepEqual(document.identity.fromDomains, ['sender.test']);

    const ambiguous = buildCliMailHeaderReview([
      'Authentication-Results: mx.example.test; dkim=pass reason="unterminated spf=fail',
      'From: person@example.test',
    ].join('\r\n'), ISO);
    assert.deepEqual(ambiguous.authentication.dkim, { state: 'unknown', observations: 0 });
    assert.deepEqual(ambiguous.authentication.spf, { state: 'unknown', observations: 0 });
  });

  test('accepts a header-only file with one trailing line ending', () => {
    const document = buildCliMailHeaderReview('From: analyst@example.test\r\n', ISO);
    assert.deepEqual(document.identity.fromDomains, ['example.test']);
  });

  test('rejects malformed and over-bound header input before projection', () => {
    assert.throws(() => buildCliMailHeaderReview(` continuation\r\nFrom: a@example.test`, ISO), /continuation without a preceding field/u);
    assert.throws(() => buildCliMailHeaderReview('Malformed field', ISO), /malformed/u);
    assert.throws(() => buildCliMailHeaderReview('From: a@example.test\u202e.invalid', ISO), /unsafe control/u);
    assert.throws(
      () => buildCliMailHeaderReview(`X-Test: ${'a'.repeat(MAX_MAIL_HEADER_LINE_BYTES)}\r\n`, ISO),
      /line 1 exceeds/u,
    );
    assert.throws(
      () => buildCliMailHeaderReview(Array.from({ length: MAX_MAIL_HEADER_FIELDS + 1 }, (_, index) => `X-${index}: value`).join('\r\n'), ISO),
      /more than 512 fields/u,
    );
    assert.throws(() => buildCliMailHeaderReview(`X-Test: ${'a'.repeat(MAX_MAIL_HEADER_INPUT_BYTES)}`, ISO), /limited to/u);
    assert.throws(() => buildCliMailHeaderReview('From: a@example.test', 'not-a-time'), /valid ISO 8601 timestamp/u);
  });

  test('registers and executes the command without a network dependency', async () => {
    assert.deepEqual(parseCliArguments(['mail-headers', 'message.eml', '--json']), {
      action: 'mail-headers', source: 'message.eml', output: 'json', quiet: false, color: true,
    });
    const stdout = capture();
    const stderr = capture();
    const unexpectedNetwork = async () => { throw new Error('network path was reached'); };
    const code = await runCli(['mail-headers', '--json'], {
      stdout: stdout.stream,
      stderr: stderr.stream,
      now: () => ISO,
      readMailHeaderInput: async () => MESSAGE,
      safeFetch: unexpectedNetwork as never,
      resolvePublicAddresses: unexpectedNetwork as never,
      whoisQuery: unexpectedNetwork as never,
    });
    assert.equal(code, EXIT_CODES.SUCCESS);
    assert.equal(JSON.parse(stdout.value()).schema, 'whoisleuth.cli.mail-header-review');
    assert.equal(stderr.value(), '');
  });
});
