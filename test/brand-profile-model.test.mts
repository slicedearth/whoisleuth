import { requiredValue } from './value-assertions.mts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBrandProfileFieldPatch,
  addBrandAllowlistValues,
  assertBrandProfileStoreBudget,
  BRAND_PROFILE_SCHEMA_VERSION,
  brandProfileStoreVersion,
  buildBrandProfileExport,
  MAX_DKIM_SELECTORS,
  MAX_PROFILE_NAME_LENGTH,
  MAX_PROFILE_STORE_BYTES,
  MAX_PROFILE_TEXT_LENGTH,
  MAX_PROFILE_VALUE_INPUTS,
  MAX_PROFILE_VALUES,
  mergeBrandProfiles,
  normalizeBrandProfile,
  normalizeBrandProfileId,
  normalizeBrandProfileStore,
  normalizeDkimSelectors,
  normalizeProtectionAttestations,
  reviewProtectionAttestations,
  normalizeProfileDomains,
  normalizeProfileTextValues,
  normalizeProfileTlds,
  serializeBrandProfileStore,
} from '../frontend/src/lib/analysis/brand-profile-model.ts';

const NOW = '2026-07-14T08:00:00.000Z';

function profile(overrides = {}) {
  return {
    id: 'profile-1',
    name: 'Example Brand',
    officialDomains: ['example.invalid'],
    officialChannels: [],
    productNames: ['Example Account'],
    tlds: ['invalid'],
    approvedPartnerDomains: [],
    allowlistedDomains: [],
    allowlistedRegistrars: [],
    dkimSelectors: ['selector1'],
    retiredDkimSelectors: [],
    mailProtectionProfile: 'standard',
    protectionAttestations: [],
    desiredPostureBaselines: [],
    trademarkOwner: '',
    trademarkRegistration: '',
    rightsReferences: [],
    officialFaviconHash: '',
    officialFaviconPHash: '',
    pageBaseline: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

test('normalizes semantic list fields and drops unusable values', () => {
  const result = normalizeBrandProfile(profile({
    officialDomains: ['HTTPS://Example.INVALID/path', 'example.invalid.', 'bad value'],
    productNames: ['  Account   Centre  ', 'account centre', 'bad\nvalue'],
    tlds: ['.COM', 'co.uk', '-bad'],
    approvedPartnerDomains: ['Partner.INVALID'],
    allowlistedDomains: ['Allow.INVALID'],
    allowlistedRegistrars: ['  Example   Registrar  ', 'bad\tregistrar'],
    dkimSelectors: [' MAIL.ONE ', '.mail.one.', 'bad_selector'],
  }));
  assert.ok(result);
  assert.deepEqual(result.officialDomains, ['example.invalid']);
  assert.deepEqual(result.productNames, ['Account Centre']);
  assert.deepEqual(result.tlds, ['com']);
  assert.deepEqual(result.approvedPartnerDomains, ['partner.invalid']);
  assert.deepEqual(result.allowlistedDomains, ['allow.invalid']);
  assert.deepEqual(result.allowlistedRegistrars, ['Example Registrar']);
  assert.deepEqual(result.dkimSelectors, ['mail.one']);
});

test('field-owned profile updates preserve transaction-current sibling fields', () => {
  const current = requiredValue(normalizeBrandProfile(profile({
    officialDomains: ['current.example.invalid'],
    productNames: ['Concurrent product name'],
    updatedAt: '2026-07-14T08:01:00.000Z',
  })));
  const allowlisted = applyBrandProfileFieldPatch(current, {
    allowlistedDomains: ['allowed.example.invalid'],
    allowlistedRegistrars: ['Reviewed Registrar'],
  }, { nowIso: '2026-07-14T08:02:00.000Z' });
  assert.deepEqual(allowlisted.officialDomains, ['current.example.invalid']);
  assert.deepEqual(allowlisted.productNames, ['Concurrent product name']);
  assert.deepEqual(allowlisted.allowlistedDomains, ['allowed.example.invalid']);

  const attested = applyBrandProfileFieldPatch(allowlisted, {
    protectionAttestations: [{
      control: 'registrar_mfa',
      state: 'observed',
      assertedAt: NOW,
      expiresAt: null,
      note: 'Reviewed with the domain owner.',
    }],
  }, { nowIso: '2026-07-14T08:03:00.000Z' });
  assert.equal(attested.protectionAttestations.length, 1);
  assert.deepEqual(attested.allowlistedDomains, ['allowed.example.invalid']);

  const baselined = applyBrandProfileFieldPatch(attested, {
    desiredPostureBaselines: [{
      version: 1,
      domain: 'current.example.invalid',
      nameservers: [],
      ds: [],
      mx: [],
      caa: [],
      tlsIssuer: '',
      tlsSanPatterns: [],
      tlsSpkiSha256: '',
      registrarLock: 'unconfigured',
      renewalReviewAt: null,
      zoneIntent: 'unconfigured',
      lifecycle: 'active',
      recoveryDependency: '',
      approvedChangeWindows: [],
      suppressions: [],
      note: '',
      previousObservation: null,
      updatedAt: NOW,
    }],
  }, { nowIso: '2026-07-14T08:04:00.000Z' });
  assert.equal(baselined.desiredPostureBaselines.length, 1);
  assert.deepEqual(baselined.productNames, ['Concurrent product name']);
  assert.deepEqual(baselined.allowlistedDomains, ['allowed.example.invalid']);
  assert.equal(baselined.id, current.id);
  assert.equal(baselined.createdAt, current.createdAt);
  assert.equal(baselined.updatedAt, '2026-07-14T08:04:00.000Z');
});

test('official channels preserve distinct path case while canonicalising host case', () => {
  const record = normalizeBrandProfile(profile({ officialChannels: [
    { platform: 'other', url: 'https://SOCIAL.example/Profile' },
    { platform: 'other', url: 'https://social.example/Profile' },
    { platform: 'other', url: 'https://social.example/profile' },
  ] }));
  assert.deepEqual(record?.officialChannels.map(item => item.url), ['https://social.example/Profile', 'https://social.example/profile']);
});

test('normalizes reviewed official channels and rights references without retaining credentials', () => {
  const result = normalizeBrandProfile(profile({
    officialChannels: [
      { platform: 'instagram', url: 'https://social.example/example/', handle: '@example', role: 'Primary', reviewedAt: NOW },
      { platform: 'instagram', url: 'https://SOCIAL.example/example/', handle: 'duplicate' },
      { platform: 'other', url: 'https://user:secret@social.example/private', handle: 'discarded' },
      { platform: 'unsupported', url: 'https://social.example/unsupported' },
    ],
    rightsReferences: [
      { kind: 'trademark', owner: 'Example Rights Holder', identifier: 'TM-123', jurisdiction: 'AU', sourceUrl: 'https://register.example/record/123', reviewedAt: NOW, note: 'Reviewed registry record.' },
      { kind: 'trademark', owner: 'example rights holder', identifier: 'tm-123', jurisdiction: 'au', sourceUrl: 'https://register.example/duplicate' },
      { kind: 'copyright', owner: 'Example Rights Holder', identifier: '', sourceUrl: 'https://user:secret@register.example/private' },
      { kind: 'future', owner: 'Discarded' },
    ],
  }));
  assert.ok(result);
  assert.deepEqual(result.officialChannels, [{
    platform: 'instagram',
    url: 'https://social.example/example/',
    handle: '@example',
    role: 'Primary',
    reviewedAt: NOW,
  }]);
  assert.deepEqual(result.rightsReferences, [{
    kind: 'trademark',
    owner: 'Example Rights Holder',
    identifier: 'TM-123',
    jurisdiction: 'AU',
    sourceUrl: 'https://register.example/record/123',
    reviewedAt: NOW,
    note: 'Reviewed registry record.',
  }]);
});

test('bounds names and free-text values without retaining controls', () => {
  const result = normalizeBrandProfile(profile({
    name: `  ${'N'.repeat(MAX_PROFILE_NAME_LENGTH + 20)}  `,
    productNames: ['P'.repeat(MAX_PROFILE_TEXT_LENGTH + 20)],
    trademarkOwner: 'Owner\u0000hidden',
    trademarkRegistration: 'R'.repeat(MAX_PROFILE_TEXT_LENGTH + 20),
  }));
  assert.ok(result);
  assert.equal(result.name.length, MAX_PROFILE_NAME_LENGTH);
  assert.equal(requiredValue(result.productNames[0]).length, MAX_PROFILE_TEXT_LENGTH);
  assert.equal(result.trademarkOwner, '');
  assert.equal(result.trademarkRegistration.length, MAX_PROFILE_TEXT_LENGTH);
});

test('caps each general list and DKIM selectors at their effective limits', () => {
  const values = Array.from({ length: MAX_PROFILE_VALUES + 10 }, (_, index) => `Product ${index}`);
  const selectors = Array.from({ length: MAX_PROFILE_VALUES }, (_, index) => `selector-${index}`);
  assert.equal(normalizeProfileTextValues(values).length, MAX_PROFILE_VALUES);
  assert.equal(normalizeDkimSelectors(selectors).length, MAX_DKIM_SELECTORS);
});

test('allowlist additions validate every input and reject the whole over-capacity draft', () => {
  const owner = { officialDomains: ['official.example'], approvedPartnerDomains: ['partner.example'] };
  assert.deepEqual(addBrandAllowlistValues(owner, 'domains', ['retained.example'], 'retained.example,NEW.example\nofficial.example\npartner.example'), ['retained.example', 'new.example']);
  assert.deepEqual(addBrandAllowlistValues(owner, 'registrars', ['Reviewed Registrar'], 'reviewed registrar\n  Another   Registrar  '), ['Reviewed Registrar', 'Another Registrar']);
  const retained = Array.from({ length: MAX_PROFILE_VALUES - 1 }, (_, index) => `retained-${index}.example`);
  assert.equal(addBrandAllowlistValues(owner, 'domains', retained, 'last.example').length, MAX_PROFILE_VALUES);
  assert.throws(() => addBrandAllowlistValues(owner, 'domains', retained, 'first.example\nlast.example'), /201 entries.*200.*No entries were added/u);
  assert.equal(retained.length, MAX_PROFILE_VALUES - 1);
  assert.throws(() => addBrandAllowlistValues(owner, 'domains', [], 'valid.example\nnot a domain'), /entry 2.*No entries were added/u);
  assert.throws(() => addBrandAllowlistValues(owner, 'registrars', [], 'R'.repeat(MAX_PROFILE_TEXT_LENGTH + 1)), /entry 1.*too long/u);
  assert.throws(() => addBrandAllowlistValues(owner, 'domains', [], 'official.example'), /No new entries/u);
  assert.throws(() => addBrandAllowlistValues(owner, 'domains', [], Array(MAX_PROFILE_VALUE_INPUTS + 1).fill('repeated.example').join('\n')), /entries at a time/u);
});

test('account-control review stamps only submitted controls and keeps independent retained clocks', () => {
  const before = normalizeProtectionAttestations([
    { control: 'registrar_mfa', state: 'observed', assertedAt: NOW, expiresAt: '2026-08-01', note: 'Previous review' },
    { control: 'registry_lock', state: 'needs_confirmation', assertedAt: '2026-07-01T00:00:00.000Z', note: 'Untouched' },
  ]);
  const unchanged = structuredClone(before);
  const now = '2026-09-01T10:00:00.000Z';
  const after = reviewProtectionAttestations(before, [
    { control: 'registrar_mfa', state: 'observed', expiresAt: '2026-10-01T23:59:59.999Z', note: 'Reconfirmed' },
  ], now);
  assert.equal(after.length, 2);
  assert.deepEqual(after[1], before[1]);
  assert.equal(after[0]?.assertedAt, now);
  assert.equal(after[0]?.expiresAt, '2026-10-01T23:59:59.999Z');
  assert.deepEqual(before, unchanged);
  assert.deepEqual(reviewProtectionAttestations(before, [], now), before);
});

test('invalid account-control reviews fail without refreshing or dropping retained statements', () => {
  const before = normalizeProtectionAttestations([{ control: 'registrar_mfa', state: 'observed', assertedAt: NOW }]);
  const valid = { control: 'registrar_mfa', state: 'observed', expiresAt: null, note: 'Reviewed' } as const;
  assert.throws(() => reviewProtectionAttestations(before, [valid], 'not-a-time'), /review time/u);
  assert.throws(() => reviewProtectionAttestations(before, [{ ...valid, expiresAt: '2026-02-30T23:59:59.999Z' }], NOW), /expiry date/u);
  assert.throws(() => reviewProtectionAttestations(before, [{ ...valid, note: 'bad\ncontrol' }], NOW), /control characters/u);
  assert.throws(() => reviewProtectionAttestations(before, [valid, valid], NOW), /repeated/u);
  assert.throws(() => reviewProtectionAttestations(before, Array(7).fill(valid), NOW), /Too many/u);
  assert.equal(before[0]?.assertedAt, NOW);
});

test('normalizes defensive mail profiles, retired selectors, and expiring analyst attestations', () => {
  const result = normalizeBrandProfile(profile({
    dkimSelectors: ['active'],
    retiredDkimSelectors: ['retired', 'active'],
    mailProtectionProfile: 'defensive_no_mail',
    protectionAttestations: [
      { control: 'registrar_mfa', state: 'observed', assertedAt: NOW, expiresAt: '2026-10-01', note: 'Reviewed with owner.' },
      { control: 'registrar_mfa', state: 'not_observed', assertedAt: NOW },
      { control: 'future_control', state: 'observed', assertedAt: NOW },
    ],
  }));
  assert.ok(result);
  assert.deepEqual(result.retiredDkimSelectors, ['retired']);
  assert.equal(result.mailProtectionProfile, 'defensive_no_mail');
  assert.deepEqual(result.protectionAttestations, [{
    control: 'registrar_mfa',
    state: 'observed',
    assertedAt: NOW,
    expiresAt: '2026-10-01T00:00:00.000Z',
    note: 'Reviewed with owner.',
  }]);
  assert.deepEqual(normalizeProtectionAttestations([{ control: 'registry_lock', state: 'future', assertedAt: NOW }]), []);
});

test('normalizes bounded desired posture baselines and retained observations', () => {
  const result = normalizeBrandProfile(profile({
    desiredPostureBaselines: [{
      version: 1,
      domain: 'EXAMPLE.INVALID.',
      nameservers: ['NS2.EXAMPLE.INVALID.', 'ns1.example.invalid', 'ns1.example.invalid'],
      ds: ['12345 13 2 abcdef'],
      mx: ['10 mail.example.invalid'],
      caa: ['0 issue "ca.invalid"'],
      tlsIssuer: 'Reviewed issuer',
      tlsSanPatterns: ['EXAMPLE.INVALID.', '*.EXAMPLE.INVALID', '*.*.invalid', '*.example.invalid'],
      tlsSpkiSha256: 'A'.repeat(64),
      registrarLock: 'required',
      renewalReviewAt: '2026-12-01',
      zoneIntent: 'active_service',
      lifecycle: 'change_planned',
      recoveryDependency: 'Primary registrar account',
      approvedChangeWindows: [
        { startsAt: '2026-09-02T02:00:00Z', endsAt: '2026-09-02T03:00:00Z', summary: 'Move nameservers.' },
        { startsAt: '2026-09-01T02:00:00Z', endsAt: '2026-09-01T03:00:00Z', summary: 'Rotate mail records.' },
        { startsAt: 'invalid', endsAt: '2026-09-01T03:00:00Z', summary: 'Discard me.' },
      ],
      suppressions: [
        { field: 'mx', reason: 'Reviewed transition.', expiresAt: '2026-10-01' },
        { field: 'future', reason: 'Discard me.' },
      ],
      note: 'Reviewed with the domain owner.',
      previousObservation: {
        observedAt: NOW,
        checks: [
          { id: 'mx', status: 'pass', records: ['10 mail.example.invalid'] },
          { id: 'mx', status: 'danger', records: [] },
          { id: 'future', status: 'invalid', records: [] },
        ],
      },
      updatedAt: NOW,
    }, {
      version: 1,
      domain: 'not-official.invalid',
    }],
  }));
  assert.ok(result);
  assert.equal(result.desiredPostureBaselines.length, 1);
  const baseline = requiredValue(result.desiredPostureBaselines[0]);
  assert.equal(baseline.domain, 'example.invalid');
  assert.deepEqual(baseline.nameservers, ['ns1.example.invalid', 'ns2.example.invalid']);
  assert.deepEqual(baseline.tlsSanPatterns, ['*.example.invalid', 'example.invalid']);
  assert.equal(baseline.tlsSpkiSha256, 'a'.repeat(64));
  assert.equal(baseline.zoneIntent, 'active_service');
  assert.equal(baseline.lifecycle, 'change_planned');
  assert.equal(baseline.recoveryDependency, 'Primary registrar account');
  assert.deepEqual(baseline.approvedChangeWindows.map((window) => window.summary), ['Rotate mail records.', 'Move nameservers.']);
  assert.deepEqual(baseline.suppressions, [{
    field: 'mx',
    reason: 'Reviewed transition.',
    expiresAt: '2026-10-01T00:00:00.000Z',
  }]);
  assert.deepEqual(baseline.previousObservation?.checks, [{
    id: 'mx',
    status: 'pass',
    records: ['10 mail.example.invalid'],
  }]);
  assert.deepEqual(baseline.observationHistory, [baseline.previousObservation]);
});

test('migrates Brand Profile v6 change windows to deterministic identities in the current schema', () => {
  const legacy = {
    version: 6,
    profiles: [profile({
      desiredPostureBaselines: [{
        domain: 'example.invalid',
        approvedChangeWindows: [
          { startsAt: '2026-09-01T02:00:00Z', endsAt: '2026-09-01T03:00:00Z', summary: 'Reviewed change.' },
          { startsAt: '2026-09-01T02:00:00Z', endsAt: '2026-09-01T03:00:00Z', summary: 'Reviewed change.' },
        ],
        updatedAt: NOW,
      }],
    })],
  };
  const first = normalizeBrandProfileStore(legacy);
  const second = normalizeBrandProfileStore(structuredClone(legacy));
  const firstWindows = requiredValue(first.profiles[0]).desiredPostureBaselines[0]?.approvedChangeWindows ?? [];
  const secondWindows = requiredValue(second.profiles[0]).desiredPostureBaselines[0]?.approvedChangeWindows ?? [];
  assert.equal(first.version, BRAND_PROFILE_SCHEMA_VERSION);
  assert.deepEqual(firstWindows.map((window) => window.id), secondWindows.map((window) => window.id));
  assert.equal(new Set(firstWindows.map((window) => window.id)).size, 2);
  assert.ok(firstWindows.every((window) => /^cw-[a-f0-9]{32}$/u.test(window.id)));
  assert.equal(Object.hasOwn(first, 'analystDecisions'), false);
});

test('bounds attacker-controlled list input before searching for usable values', () => {
  const values = [...Array.from({ length: MAX_PROFILE_VALUE_INPUTS }, () => ''), 'late valid value'];
  assert.deepEqual(normalizeProfileTextValues(values), []);
});

test('rejects overlong and syntactically invalid domains, TLDs, and selectors', () => {
  assert.deepEqual(normalizeProfileDomains(['a'.repeat(254), 'valid.invalid']), ['valid.invalid']);
  assert.deepEqual(normalizeProfileTlds(['a'.repeat(64), 'valid']), ['valid']);
  assert.deepEqual(normalizeDkimSelectors(['a'.repeat(254), 'valid.selector']), ['valid.selector']);
});

test('normalizes hash fields and discards degenerate perceptual hashes', () => {
  const result = normalizeBrandProfile(profile({
    officialFaviconHash: 'A'.repeat(64),
    officialFaviconPHash: '0000000000000000',
  }));
  assert.ok(result);
  assert.equal(result.officialFaviconHash, 'a'.repeat(64));
  assert.equal(result.officialFaviconPHash, '');
});

test('retains a bounded page baseline only while its domain remains official', () => {
  const baseline = {
    baselineVersion: 1,
    domain: 'example.invalid',
    lookupDomain: 'example.invalid',
    observedAt: NOW,
    pageIdentityVersion: 3,
    fingerprintVersion: 1,
    pageTitle: null,
    canonicalHost: null,
    faviconHash: null,
    faviconPHash: null,
    normalizedHtml: { algorithm: 'sha256', value: 'a'.repeat(64), tokenCount: 1, truncated: false },
    visibleText: null,
    domStructure: { algorithm: 'sha256', value: 'b'.repeat(64), nodeCount: 1, parser: 'static-tag-sequence-v1', truncated: false },
    formStructure: null,
    resourceHosts: { algorithm: 'set-sha256', value: null, values: [], truncated: false },
    trackingIdentifiers: { algorithm: 'set-sha256', value: null, values: [], truncated: false },
    complete: true,
    truncated: false,
  };
  const retained = normalizeBrandProfile(profile({ pageBaseline: baseline }));
  const discarded = normalizeBrandProfile(profile({
    officialDomains: ['other.invalid'],
    officialFaviconHash: 'a'.repeat(64),
    officialFaviconPHash: '1234567890abcdef',
    pageBaseline: baseline,
  }));
  assert.ok(retained);
  assert.ok(discarded);
  assert.ok(retained.pageBaseline);
  assert.equal(discarded.pageBaseline, null);
  assert.equal(discarded.officialFaviconHash, '');
  assert.equal(discarded.officialFaviconPHash, '');
});

test('requires a bounded safe id and usable name', () => {
  assert.equal(normalizeBrandProfile(profile({ id: '../bad' })), null);
  assert.equal(normalizeBrandProfile(profile({ name: ' ' })), null);
  const generated = normalizeBrandProfile(profile({ id: '../bad' }), { makeId: () => 'generated-id' });
  assert.ok(generated);
  assert.equal(generated.id, 'generated-id');
  assert.equal(normalizeBrandProfileId('profile_1-accepted'), 'profile_1-accepted');
  assert.equal(normalizeBrandProfileId('x'.repeat(129)), null);
  assert.equal(normalizeBrandProfileId('profile/invalid'), null);
});

test('preserves existing identity and creation time while touching updates', () => {
  const existing = profile({ id: 'existing-id', createdAt: '2026-07-01T00:00:00.000Z' });
  const result = normalizeBrandProfile(profile({ id: 'replacement-id', name: 'Updated' }), { existing, touch: true, nowIso: NOW });
  assert.ok(result);
  assert.equal(result.id, 'existing-id');
  assert.equal(result.createdAt, '2026-07-01T00:00:00.000Z');
  assert.equal(result.updatedAt, NOW);
});

test('internal profile collections normalize to the current envelope', () => {
  const result = normalizeBrandProfileStore([profile()]);
  assert.equal(result.version, BRAND_PROFILE_SCHEMA_VERSION);
  assert.equal(result.profiles.length, 1);
});

test('store normalization drops unknown fields and does not mutate input', () => {
  const source = [{ ...profile(), unknown: { secret: true } }];
  const before = structuredClone(source);
  const parsed = JSON.parse(serializeBrandProfileStore(source));
  assert.deepEqual(source, before);
  assert.equal(parsed.version, BRAND_PROFILE_SCHEMA_VERSION);
  assert.equal(parsed.profiles[0].unknown, undefined);
});

test('duplicate ids retain the most recently updated bounded record', () => {
  const result = normalizeBrandProfileStore([
    profile({ name: 'Older', updatedAt: '2026-07-01T00:00:00.000Z' }),
    profile({ name: 'Newer', updatedAt: '2026-07-02T00:00:00.000Z' }),
  ]);
  assert.equal(result.profiles.length, 1);
  assert.equal(requiredValue(result.profiles[0]).name, 'Newer');
});

test('structured imports merge by case-insensitive profile name', () => {
  const local = profile({ id: 'local', name: 'Example Brand' });
  const imported = profile({ id: 'imported', name: 'example brand', productNames: ['Updated'], updatedAt: '2026-07-15T08:00:00.000Z' });
  const result = mergeBrandProfiles([local], { schema: 'whoisleuth.brand-profiles', version: 6, profiles: [imported] }, { nowIso: NOW, makeId: () => 'new-id' });
  assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 0, updated: 1, skipped: 0 });
  assert.equal(requiredValue(result.profiles[0]).id, 'local');
  assert.deepEqual(requiredValue(result.profiles[0]).productNames, ['Updated']);
  assert.equal(result.profiles[0]?.updatedAt, imported.updatedAt);
});

test('imports preserve newer local profiles and unresolved timestamp ties without touching their age', () => {
  const local = profile({ officialDomains: ['current.example'] });
  const before = structuredClone(local);
  for (const updatedAt of ['2026-07-01T00:00:00Z', NOW, 'invalid', undefined]) {
    const result = mergeBrandProfiles([local], {
      schema: 'whoisleuth.brand-profiles', version: BRAND_PROFILE_SCHEMA_VERSION,
      profiles: [profile({ officialDomains: ['older.example'], updatedAt })],
    }, { nowIso: '2026-09-01T00:00:00Z' });
    assert.deepEqual(result.profiles, [normalizeBrandProfile(local)]);
    assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 0, updated: 0, skipped: 1 });
    assert.deepEqual(local, before);
  }
});

test('restoring a missing profile preserves its exported modification time', () => {
  const exportedUpdatedAt = '2026-07-01T03:04:05.000Z';
  const result = mergeBrandProfiles([], {
    schema: 'whoisleuth.brand-profiles',
    version: BRAND_PROFILE_SCHEMA_VERSION,
    profiles: [profile({ updatedAt: exportedUpdatedAt })],
  }, { nowIso: NOW });

  assert.deepEqual(
    { added: result.added, updated: result.updated, skipped: result.skipped },
    { added: 1, updated: 0, skipped: 0 },
  );
  assert.equal(requiredValue(result.profiles[0]).updatedAt, exportedUpdatedAt);
});

test('rejects exact identifier reuse across different normalised profile names atomically', () => {
  const local = profile({ id: 'stable-profile', name: 'Stable Profile' });
  const conflicting = {
    schema: 'whoisleuth.brand-profiles',
    version: BRAND_PROFILE_SCHEMA_VERSION,
    profiles: [profile({ id: 'stable-profile', name: 'Different Profile' })],
  };
  assert.throws(
    () => mergeBrandProfiles([local], conflicting, { nowIso: NOW }),
    /one exact identifier for different normalised profile names.*No profiles were imported/iu,
  );
  assert.equal(local.name, 'Stable Profile');

  assert.throws(
    () => mergeBrandProfiles([], {
      schema: 'whoisleuth.brand-profiles',
      version: BRAND_PROFILE_SCHEMA_VERSION,
      profiles: [profile({ id: 'shared-id', name: 'First Profile' }), profile({ id: 'shared-id', name: 'Second Profile' })],
    }, { nowIso: NOW }),
    /one exact identifier for different normalised profile names/iu,
  );
});

test('allows the same exact identifier for the same normalised name and checks generated ids', () => {
  const same = mergeBrandProfiles([], {
    schema: 'whoisleuth.brand-profiles',
    version: BRAND_PROFILE_SCHEMA_VERSION,
    profiles: [profile({ id: 'same-id', name: 'Same   Profile' }), profile({ id: 'same-id', name: 'same profile' })],
  }, { nowIso: NOW });
  assert.equal(same.profiles.length, 1);
  assert.equal(requiredValue(same.profiles[0]).id, 'same-id');

  assert.throws(
    () => mergeBrandProfiles([], {
      schema: 'whoisleuth.brand-profiles',
      version: BRAND_PROFILE_SCHEMA_VERSION,
      profiles: [{ ...profile({ name: 'Generated One' }), id: undefined }, { ...profile({ name: 'Generated Two' }), id: undefined }],
    }, { nowIso: NOW, makeId: () => 'generated-collision' }),
    /one exact identifier for different normalised profile names/iu,
  );
});

test('imports report malformed records as skipped', () => {
  const result = mergeBrandProfiles([], {
    schema: 'whoisleuth.brand-profiles',
    version: BRAND_PROFILE_SCHEMA_VERSION,
    profiles: [profile({ id: '../bad', name: 'Valid' }), { name: '' }],
  }, { nowIso: NOW, makeId: () => 'generated' });
  assert.equal(result.added, 1);
  assert.equal(result.skipped, 1);
});

test('imports reject unrelated and future schemas', () => {
  assert.throws(() => mergeBrandProfiles([], {}), /not a WHOISleuth Brand Profile export/i);
  assert.throws(() => mergeBrandProfiles([], [profile()]), /not a WHOISleuth Brand Profile export/i);
  assert.throws(() => mergeBrandProfiles([], { schema: 'whoisleuth.cases', version: 2, profiles: [] }), /not a WHOISleuth Brand Profile export/);
  assert.throws(() => mergeBrandProfiles([], { schema: 'whoisleuth.brand-profiles', version: 1, profiles: [] }), /Expected a WHOISleuth Brand Profile export using schema/);
  assert.throws(() => mergeBrandProfiles([], { schema: 'whoisleuth.brand-profiles', version: BRAND_PROFILE_SCHEMA_VERSION + 1, profiles: [] }), /newer schema/);
});

test('serialized stores stay within a dedicated UTF-8 byte budget', () => {
  const store = assertBrandProfileStoreBudget([profile({ name: '界'.repeat(MAX_PROFILE_NAME_LENGTH) })]);
  const bytes = new TextEncoder().encode(JSON.stringify(store)).byteLength;
  assert.ok(bytes <= MAX_PROFILE_STORE_BYTES);
});

test('oversized normalized stores fail before browser storage is touched', () => {
  const profiles = Array.from({ length: 100 }, (_, profileIndex) => profile({
    id: `profile-${profileIndex}`,
    name: `Profile ${profileIndex}`,
    productNames: Array.from({ length: MAX_PROFILE_VALUES }, (_, valueIndex) => `${profileIndex}-${valueIndex}-${'界'.repeat(MAX_PROFILE_TEXT_LENGTH)}`),
  }));
  assert.ok(new TextEncoder().encode(JSON.stringify(normalizeBrandProfileStore(profiles))).byteLength > MAX_PROFILE_STORE_BYTES);
  assert.throws(() => assertBrandProfileStoreBudget(profiles), /Brand profile storage is full/);
});

test('fractional future store versions remain visible to downgrade guards', () => {
  assert.equal(brandProfileStoreVersion({ version: 2.5, profiles: [] }), 2.5);
});

test('portable exports carry schema identity and only normalized profiles', () => {
  const result = buildBrandProfileExport([{ ...profile(), private: 'drop me' }], NOW);
  assert.equal(result.schema, 'whoisleuth.brand-profiles');
  assert.equal(result.version, BRAND_PROFILE_SCHEMA_VERSION);
  assert.equal(result.exportedAt, NOW);
  assert.equal(Reflect.get(requiredValue(result.profiles[0]), 'private'), undefined);
});
