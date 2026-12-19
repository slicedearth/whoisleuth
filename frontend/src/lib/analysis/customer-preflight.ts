import { domain, enumeration, exact, text } from '../../../../packages/evidence/artifact-structure.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';
import { CUSTOMER_ACTIONS, marketCode } from '../../../../packages/workspace/brand-customer-actions.mts';
import { phoneCandidateValue } from '../../../../packages/investigation/intake-phones.mts';

const fields = {
  action: 'Requested action', sender: 'Sender label', label: 'Displayed number', callback: 'Call target',
  wrapper: 'Tracking host', platform: 'Platform', tenant: 'Tenant', destination: 'Support domain',
};
const keys = Object.keys(fields) as (keyof typeof fields)[];
function phone(raw: unknown) {
  if (raw === null) return null;
  const { canonical, extension } = phoneCandidateValue(text(raw, 'number', 96).replace(/^tel:/iu, ''));
  return canonical ? canonical + (extension ? ' ext ' + extension : '') : 'Unresolved';
}
function host(value: unknown) {
  if (value === null) return null;
  domain(value, 'host without protocol, path or query');
  return String(value);
}
function identifier(value: unknown) {
  if (value === null) return null;
  const alias = text(value, 'label', 96);
  if (!/^[\p{L}\p{N} _+@.-]+$/u.test(alias)) throw new TypeError('Use labels or aliases, not URLs or message contents.');
  return alias;
}
function stage(raw: unknown) {
  const item = exact(raw, keys, 'action details');
  const action = enumeration(item.action, Object.keys(CUSTOMER_ACTIONS) as (keyof typeof CUSTOMER_ACTIONS)[], 'requested action');
  const wrapper = host(item.wrapper), platform = host(item.platform);
  return {
    action: CUSTOMER_ACTIONS[action], sender: identifier(item.sender), label: phone(item.label), callback: phone(item.callback),
    wrapper, platform, tenant: identifier(item.tenant) ?? (platform ? 'Unresolved' : null),
    destination: host(item.destination) ?? (wrapper ? 'Unresolved' : null),
  };
}
function compare(left: string | null, right: string | null) {
  if (left === 'Unresolved' || right === 'Unresolved') return 'Unresolved';
  if (left === null && right === null) return 'Not supplied';
  if (left === null || right === null) return 'One side only';
  return left === right ? 'Same' : 'Different';
}

export function preflightCustomerAction(value: unknown, at: string) {
  const raw = exact(value, ['market', 'channel', 'deliveredAt', 'approved', 'exception', 'draft', 'delivered'], 'customer preflight');
  const market = marketCode(raw.market);
  const channel = enumeration(raw.channel, ['email', 'SMS', 'QR', 'support'] as const, 'communication channel');
  const when = timestamp(raw.deliveredAt), now = timestamp(at);
  if (!now || !when || when > now) throw new TypeError('Choose a dated test copy, no later than this review.');
  let approved = stage(raw.approved), exception = 'No exception supplied';
  if (raw.exception !== null) {
    const row = exact(raw.exception, ['market', 'from', 'until', 'route'], 'temporary exception');
    const from = timestamp(row.from), until = timestamp(row.until), alternate = stage(row.route);
    if (!from || !until || from >= until) throw new TypeError('Check the exception dates.');
    const applies = marketCode(row.market) === market && when >= from && when < until;
    exception = (applies ? 'Applied' : 'Not applied') + ' · ' + marketCode(row.market) + ' from ' + from + ' until ' + until;
    if (applies) approved = alternate;
  }
  const draft = stage(raw.draft), delivered = stage(raw.delivered);
  const calls = [approved, draft, delivered].map(item => compare(item.label, item.callback));
  const rows = keys.filter(key => [approved, draft, delivered].some(item => item[key] !== null)).map(key => ({
    field: fields[key], values: [approved[key], draft[key], delivered[key]],
    draft: compare(approved[key], draft[key]), transit: compare(draft[key], delivered[key]),
    result: compare(approved[key], delivered[key]),
  }));
  return { market, channel, when, exception, rows, calls };
}
