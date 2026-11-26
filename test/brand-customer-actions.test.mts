import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildBrandProfileExport, mergeBrandProfiles, normalizeBrandProfileStore } from '../packages/workspace/brand-profile-model.mts';
import { compareCustomerAction, readCustomerActionReferences } from '../packages/workspace/brand-customer-actions.mts';

const now = '2026-10-02T00:00:00.000Z';
const browser = JSON.parse(readFileSync(new URL('./fixtures/workspace-lifecycle/browser-brand-v12.json', import.meta.url), 'utf8'));
const portable = JSON.parse(readFileSync(new URL('./fixtures/workspace-lifecycle/portable-brand-v12.json', import.meta.url), 'utf8'));

test('customer guidance survives store, export and import without adopting another market or authenticating a message', () => {
  const stored = normalizeBrandProfileStore(browser);
  const exported = buildBrandProfileExport(stored.profiles, now);
  const [profile] = mergeBrandProfiles([], portable).profiles;
  const references = profile!.customerActionReferences!;
  assert.deepEqual(exported.profiles[0]?.customerActionReferences, references);
  assert.equal(compareCustomerAction(references, { scenario: 'outage', market: 'au', action: 'status_page' }, now).state, 'consistent');
  const compared = compareCustomerAction(references, { scenario: 'outage', market: 'AU', action: 'sign_in' }, now);
  assert.equal(compared.state, 'different');
  assert.equal(compared.reference?.sourceUrl, 'https://status.example.test/guidance');
  assert.equal(compareCustomerAction(references, { scenario: 'outage', market: 'NZ', action: 'status_page' }, now).state, 'not_covered');
  assert.equal(compareCustomerAction(references, { scenario: 'outage', market: 'AU', action: 'status_page' }, '2026-09-30T00:00:00Z').state, 'not_covered');
});

test('historical Brand copies do not invent, transfer or erase scoped guidance', () => {
  const local = normalizeBrandProfileStore(browser);
  const legacy = { ...portable, version: 11, profiles: portable.profiles.map(({ customerActionReferences: _removed, ...profile }: typeof browser.profiles[number]) => ({ ...profile, updatedAt: now })) };
  assert.equal(mergeBrandProfiles([], legacy).profiles[0]?.customerActionReferences, undefined);
  assert.deepEqual(mergeBrandProfiles(local, legacy).profiles[0]?.customerActionReferences, local.profiles[0]?.customerActionReferences);
  assert.throws(() => mergeBrandProfiles([], { ...portable, version: 11 }), /require Brand Profile schema/u);
  assert.throws(() => mergeBrandProfiles(local, { ...portable, profiles: [{ ...portable.profiles[0], id: 'another-profile' }] }), /different Brand Profile/u);
  const [reference] = local.profiles[0]!.customerActionReferences!;
  assert.throws(() => readCustomerActionReferences([reference, { ...reference, market: 'au' }]), /per scenario and market/u);
  assert.throws(() => readCustomerActionReferences([{ ...reference, market: 'ß' }]), /market/u);
  assert.throws(() => readCustomerActionReferences([{ ...reference, sourceUrl: 'https://status.example.test/?token=private' }]), /without a query/u);
});
