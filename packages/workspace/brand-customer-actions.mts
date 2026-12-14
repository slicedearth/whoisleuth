import { MAX_CUSTOMER_ACTION_REFERENCES } from '../contracts/workspace-portability.mts';
import { absoluteUrl, array, enumeration, exact, text } from '../evidence/artifact-structure.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';

export const CUSTOMER_ACTION_SCENARIOS = {
  outage: 'Service outage', billing: 'Billing or refund', recovery: 'Account recovery', support: 'Customer support',
} as const;
export const CUSTOMER_ACTIONS = {
  status_page: 'Read the status page', sign_in: 'Sign in', contact_support: 'Contact support',
  payment: 'Make a payment', recovery: 'Use the recovery process', no_action: 'No customer action',
} as const;
export type CustomerActionReference = Readonly<{
  scenario: keyof typeof CUSTOMER_ACTION_SCENARIOS;
  market: string;
  action: keyof typeof CUSTOMER_ACTIONS;
  sourceUrl: string;
  reviewedAt: string;
}>;

const scenarios = Object.keys(CUSTOMER_ACTION_SCENARIOS) as CustomerActionReference['scenario'][];
const actions = Object.keys(CUSTOMER_ACTIONS) as CustomerActionReference['action'][];
const referenceFields = ['scenario', 'market', 'action', 'sourceUrl', 'reviewedAt'] as const;
export function marketCode(value: unknown): string {
  const market = text(value, 'Market (two-letter country code or GLOBAL)', 20).trim();
  if (!/^(?:[Gg][Ll][Oo][Bb][Aa][Ll]|[A-Za-z]{2}(?:-[A-Za-z0-9]{2,10})?)$/u.test(market))
    throw new TypeError('Enter a market such as AU, AU-VIC or GLOBAL.');
  return market.toUpperCase();
}

export function readCustomerActionReferences(raw: unknown): CustomerActionReference[] {
  if (raw === undefined) return [];
  const scopes = new Set<string>();
  return array(raw, 'Customer-action references', MAX_CUSTOMER_ACTION_REFERENCES).map(value => {
    const item = exact(value, referenceFields, 'Customer-action reference');
    const scenario = enumeration(item.scenario, scenarios, 'Customer-action scenario');
    const action = enumeration(item.action, actions, 'Expected customer action');
    const market = marketCode(item.market);
    const source = absoluteUrl(item.sourceUrl, 'Public reference URL without a query or fragment', ['https:', 'http:']);
    if (!normalizeDomain(source.hostname) || source.port) throw new TypeError('Use a public domain URL for the customer-action reference.');
    const reviewedAt = normalizeExplicitIsoTimestamp(item.reviewedAt);
    if (!reviewedAt) throw new TypeError('Choose a valid review date for the customer-action reference.');
    const scope = `${scenario}:${market}`;
    if (scopes.has(scope)) throw new TypeError('Keep one customer-action reference per scenario and market in this Brand Profile.');
    scopes.add(scope);
    return { scenario, action, market, sourceUrl: source.href, reviewedAt };
  });
}

export function compareCustomerAction(
  references: readonly CustomerActionReference[],
  requested: Pick<CustomerActionReference, 'scenario' | 'action' | 'market'>,
  now: string,
) {
  const market = marketCode(requested.market);
  const reference = references.find(row => row.scenario === requested.scenario && row.market === market);
  const reviewClock = normalizeExplicitIsoTimestamp(now);
  if (!reference || !reviewClock || Date.parse(reference.reviewedAt) > Date.parse(reviewClock))
    return { state: 'not_covered' as const, market, reference: null };
  return { state: reference.action === requested.action ? 'consistent' as const : 'different' as const, market, reference };
}
