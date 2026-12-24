import { isValidAsciiHostname } from '../../../../packages/contracts/domain-name.mts';
import {
  compareMailReportPeriods, inspectMailAuthentication, type DmarcAggregateRecord, type MailAuthentication,
  type MailReportInputFile, type ParsedMailReport,
} from './mail-report-workbench.ts';

export type RetirementRequest = {
  domain: string; selector: string; strict: boolean;
  files: MailReportInputFile[]; reports: readonly ParsedMailReport[];
};

function assess(row: DmarcAggregateRecord, auth: MailAuthentication | null, domain: string, selector: string, strict: boolean) {
  if (!auth?.header || !isValidAsciiHostname(auth.header) || auth.override) return 'unknown';
  const signatures = auth.dkim.filter(item => item.result === 'pass');
  const valid = (id: string | null) => id !== null && isValidAsciiHostname(id);
  const matches = signatures.filter(item => item.domain === domain && item.selector === selector);
  if (!matches.length) {
    if (auth.dkim.some(item => !['pass','fail'].includes(item.result ?? '') ||
      !valid(item.domain) || !item.selector || !valid(item.selector + '.example'))) return 'unknown';
    if (!signatures.length && row.dkim === 'pass') return 'unknown';
    return auth.dkim.length || row.spf === 'pass' ? 'notReported' : 'unknown';
  }
  if (row.dkim !== 'pass') return 'unknown';
  // Exact equality is reproducible without the historical organisational
  // domain. A relaxed aggregate pass alone cannot identify the aligned signer.
  const targetAligned = domain === auth.header || (signatures.length === 1 && !strict);
  if (!targetAligned) return 'unknown';
  const other = signatures.filter(item => !matches.includes(item));
  if (other.some(item => item.domain === auth.header && item.selector && valid(item.selector + '.example'))) return 'dkim';
  // A single envelope identity can support a recorded SPF alternative.
  // Do not let filtering malformed entries turn conflicting identities into one.
  const envelope = auth.spf.filter(item => item.scope === 'mfrom');
  if (auth.spf.some(item => !valid(item.domain) || (item.scope !== 'mfrom' && item.scope !== 'helo'))
    || envelope.length > 1) return 'unknown';
  const sender = envelope[0];
  if (row.spf === 'pass') {
    if (sender?.result !== 'pass') return 'unknown';
    if (!strict || sender.domain === auth.header) return 'spf';
  } else if (sender && sender.result !== 'fail' && (sender.result !== 'pass' || sender.domain === auth.header)) {
    return 'unknown';
  }
  if (auth.dkim.some(item => item.result !== 'pass' && item.result !== 'fail')
    || other.some(item => !item.selector || !valid(item.selector + '.example') || !valid(item.domain)
      || item.domain === auth.header || !strict)) return 'unknown';
  return 'sole';
}

export async function rehearseRetirement({ domain: rawDomain, selector: rawSelector, strict, files, reports }: RetirementRequest) {
  const domain = rawDomain.trim().toLowerCase(), selector = rawSelector.trim().toLowerCase();
  if (!isValidAsciiHostname(domain) || !isValidAsciiHostname(selector + '.domainkey.' + domain) ||
    !/^[a-z0-9.-]+$/u.test(selector) || !files.length || files.length > 2) {
    throw new TypeError('Enter the complete signing domain, selector and one or two reports.');
  }
  async function period(input: MailReportInputFile) {
    const counts = {dkim:0, spf:0, sole:0, notReported:0, unknown:0, evaluatedPass:0, selectorPass:0};
    const report = await inspectMailAuthentication(input, reports, (row, auth) => {
      if (row.dkim === 'pass' || row.spf === 'pass') counts.evaluatedPass += row.count;
      if (auth?.dkim.some(item => item.result === 'pass' && item.domain === domain && item.selector === selector)) {
        counts.selectorPass += row.count;
      }
      counts[assess(row, auth, domain, selector, strict)] += row.count;
    });
    return { ...counts, total: report.totalMessages, from: report.periodStart, to: report.periodEnd, digest: report.source.digestSha256 };
  }
  const before = await period(files[0]!);
  const after = files[1] ? await period(files[1]) : null;
  if (after && compareMailReportPeriods(reports, before.digest, after.digest).state === 'incomparable') {
    throw new TypeError('Use distinct non-overlapping periods, oldest first, for the same reporting organisation and scope.');
  }
  return {domain, selector, strict, before, after};
}
