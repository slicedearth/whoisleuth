import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commonMistakes,
  glossaryTerms,
  guideFaqs,
  publicGuideGoals,
  referenceGuides,
  resultStates,
  toolGuides,
} from '../frontend/src/lib/public-guide.ts';
import {
  dashboard,
  brandsNavigation,
  consoleNavigation,
  consoleNavigationGroups,
  bulkNavigation,
  casesNavigation,
  discoverNavigation,
  isNavigationItemActive,
  isProtectedDestination,
  lookupNavigation,
  monitorAssuranceNavigation,
  monitorNavigation,
  protectedDestinations,
  protectedReturnTarget,
  publicCommandNavigation,
  publicFooterNavigation,
  publicHeaderNavigation,
  publicHomepage,
  publicPolicyNavigation,
  publicPrimaryNavigation,
  publicReferenceNavigation,
  publicReferenceSectionNavigation,
  publicResourceHubNavigation,
  publicResources,
  publicSiteNavigation,
  referenceNavigation,
  referenceResources,
  toolNavigation,
} from '../frontend/src/lib/workspaces.ts';
import {
  PUBLIC_REFERENCE_DESTINATIONS,
  publicReferenceCommandNavigation,
} from '../frontend/src/lib/public-reference-navigation.ts';

function unique<T>(values: readonly T[]): boolean {
  return new Set(values).size === values.length;
}

function allStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(allStrings);
  return [];
}

test('public guide separates domain, supplied-message, Brand and retained-Case starting points', () => {
  assert.equal(unique(publicGuideGoals.map((goal) => goal.id)), true);
  assert.deepEqual(publicGuideGoals.map((goal) => goal.id), [
    'inspect-one-domain',
    'review-a-message',
    'find-brand-lookalikes',
    'track-important-findings',
  ]);
  assert.equal(publicGuideGoals.every((goal) => goal.steps.length >= 3 && goal.steps.length <= 4), true);
  for (const goal of publicGuideGoals) {
    assert.equal(unique(goal.steps.map((step) => step.id)), true);
    assert.equal(goal.steps.every((step) => /^#[a-z][a-z0-9-]*$/u.test(step.href)), true);
    assert.ok(goal.title && goal.summary && goal.requirements && goal.example.label);
    assert.match(goal.requirements, /Console access/u);
    if (goal.id !== 'review-a-message') assert.match(goal.example.href, /^\/demo(?:#case-practice)?$/u);
  }
  const message = publicGuideGoals.find(goal => goal.id === 'review-a-message')!;
  assert.equal(message.example.href, '/demo?practice=email-only#case-practice');
  assert.match(message.summary, /locally/u);
  assert.match(message.requirements, /does not open its links/u);
  const retainedCase = publicGuideGoals.find(goal => goal.id === 'track-important-findings')!;
  assert.match(retainedCase.requirements, /browser or local-application filesystem workspace/u);
  assert.match(retainedCase.requirements, /compatible backup/u);
  assert.match(retainedCase.requirements, /if the browser workspace is encrypted/u);
});

test('tool guide covers every public-facing investigation tool once', () => {
  assert.equal(unique(toolGuides.map((tool) => tool.id)), true);
  assert.deepEqual(toolGuides.map((tool) => tool.name), [
    'Lookup',
    'Brands',
    'Discover',
    'Bulk',
    'Cases',
    'Review inbox',
  ]);
  const monitor = toolGuides.find((tool) => tool.id === 'monitor');
  assert.match(monitor?.result || '', /Monitoring has watchlists, timelines, certificates and custom rules/iu);
  assert.match(monitor?.result || '', /Evidence gaps.*unavailable and partial sources/iu);
  assert.match(monitor?.next || '', /Collection, response submission and control changes remain separate actions/iu);
});

test('navigation, tool guide, and reference guide use one canonical product vocabulary', () => {
  const routeLabel = (item: { href: string; label: string }): [string, string] => [item.href.slice(1), item.label];
  const guideLabel = (item: { id: string; name: string }): [string, string] => [item.id, item.name];
  const sortById = (entries: ReadonlyArray<[string, string]>): Array<[string, string]> => (
    [...entries].sort(([left], [right]) => left.localeCompare(right))
  );

  assert.deepEqual(sortById(toolNavigation.map(routeLabel)), sortById(toolGuides.map(guideLabel)));
  assert.deepEqual(sortById(referenceResources.map(routeLabel)), sortById(referenceGuides.map(guideLabel)));
  assert.deepEqual(consoleNavigation, [
    dashboard,
    lookupNavigation,
    discoverNavigation,
    bulkNavigation,
    casesNavigation,
    monitorNavigation,
    monitorAssuranceNavigation,
    brandsNavigation,
  ]);
  assert.deepEqual(consoleNavigationGroups.map((group) => ({
    label: group.label,
    items: group.items.map((item) => item.label),
  })), [
    { label: 'Start', items: ['Dashboard'] },
    { label: 'Investigate', items: ['Lookup', 'Discover', 'Bulk'] },
    { label: 'Respond', items: ['Cases', 'Review inbox'] },
    { label: 'Assure', items: ['Monitoring', 'Brands'] },
  ]);
  assert.deepEqual(consoleNavigationGroups.flatMap((group) => group.items), consoleNavigation);
  assert.deepEqual(protectedDestinations, [...consoleNavigation, ...referenceResources]);
  assert.deepEqual(publicResources.map(({ href, label }) => ({ href, label })), [
    { href: '/resources', label: 'Resources' },
  ]);
  assert.deepEqual(referenceNavigation, [...referenceResources, ...publicResources]);
  assert.deepEqual(publicCommandNavigation.map(({ href, label }) => ({ href, label })), [
    { href: '/', label: 'Overview' },
    { href: '/demo', label: 'Demo' },
    { href: '/resources', label: 'Resources' },
    { href: '/cli', label: 'CLI' },
    { href: '/cli/commands', label: 'CLI commands' },
    { href: '/methodology', label: 'Methodology' },
    { href: '/coverage', label: 'Coverage' },
    { href: '/examples', label: 'Examples' },
    { href: '/link-inspector', label: 'Link Inspector' },
    { href: '/privacy', label: 'Privacy' },
    { href: '/terms', label: 'Terms' },
    { href: '/request-policy', label: 'Request policy' },
    { href: '/contact', label: 'Contact' },
  ]);
  assert.equal(publicCommandNavigation.includes(publicHomepage), true);
  assert.deepEqual(
    publicReferenceCommandNavigation.map(({ href, label }) => ({ href, label })),
    PUBLIC_REFERENCE_DESTINATIONS.map(({ href, label }) => ({ href, label })),
  );
  assert.deepEqual(publicPrimaryNavigation.map((item) => item.label), ['Demo', 'Resources', 'CLI']);
  assert.deepEqual(publicReferenceNavigation.map((item) => item.href), ['/cli/commands', '/methodology', '/coverage', '/examples', '/link-inspector']);
  assert.deepEqual(publicPolicyNavigation.map((item) => item.label), ['Privacy', 'Terms', 'Request policy', 'Contact']);
  // Derived consumers must not repeat the independent vocabulary expectation.
  const cli = publicPrimaryNavigation.find(item => item.href === '/cli');
  assert.ok(cli);
  assert.deepEqual(publicReferenceSectionNavigation, [publicResources[0], cli, ...publicReferenceNavigation]);
  assert.deepEqual(publicResourceHubNavigation, [cli, ...publicReferenceNavigation]);
  assert.deepEqual(publicHeaderNavigation, publicPrimaryNavigation);
  assert.deepEqual(publicFooterNavigation, publicPolicyNavigation);
  assert.deepEqual(publicSiteNavigation, [
    publicHomepage,
    ...publicPrimaryNavigation,
    ...publicReferenceNavigation,
    ...publicPolicyNavigation,
  ]);
  assert.equal(unique(publicCommandNavigation.map((item) => item.href)), true);
  assert.equal(allStrings({ consoleNavigation, toolNavigation, referenceResources, publicResources, publicSiteNavigation }).some((value) => /\b(?:portal|workspace)\b/iu.test(value)), false);
});

test('shared Monitor destinations keep exactly one workflow active without changing the route', () => {
  for (const path of ['/monitor', '/monitor?view=inbox', '/monitor?view=cases&case=case-1', '/monitor?view=campaigns', '/monitor?view=relationships', '/monitor?view=unsupported']) {
    const url = new URL(path, 'https://console.example');
    assert.equal(isNavigationItemActive(monitorNavigation, url), true);
    assert.equal(isNavigationItemActive(monitorAssuranceNavigation, url), false);
    assert.equal(isProtectedDestination(url), true);
  }
  for (const path of ['/monitor?view=certificates', '/monitor?view=timeline', '/monitor?view=watchlists&watchlist=review', '/monitor?view=rules']) {
    const url = new URL(path, 'https://console.example');
    assert.equal(isNavigationItemActive(monitorNavigation, url), false);
    assert.equal(isNavigationItemActive(monitorAssuranceNavigation, url), true);
    assert.equal(isProtectedDestination(url), true);
  }
  assert.equal(isNavigationItemActive(brandsNavigation, new URL('/brands', 'https://console.example')), true);
  assert.equal(isProtectedDestination(new URL('/privacy', 'https://console.example')), false);
});

test('sign-in preserves bounded protected deep links without duplicating page query policies', () => {
  const origin = 'https://console.example';
  for (const href of [
    '/lookup?q=continuation.invalid&task=brand&depth=deep#query',
    '/monitor?view=cases&case=case-1&response=1#case-response-case-1',
    '/cases?case=case-1#case-response-case-1',
    '/monitor?view=watchlists&watchlist=review',
    '/brands?profile=profile-1&workbench=baselines#desired-posture-baseline',
    '/lookup?q=https%3A%2F%2Foutside.invalid%2Fa%3Fb%3Dc',
    '/lookup?unrecognised=page-owned',
    ...protectedDestinations.map((item) => item.href),
  ]) assert.equal(protectedReturnTarget(href, origin), href);
  const prefix = '/lookup?q=';
  const boundary = prefix + 'a'.repeat(4_096 - prefix.length);
  assert.equal(protectedReturnTarget(boundary, origin), boundary);
  assert.equal(protectedReturnTarget(`${boundary}a`, origin), '/dashboard');
});

test('sign-in cannot redirect to another origin, a public page or a normalised path alias', () => {
  const origin = 'https://console.example';
  for (const input of [
    null, '', 'lookup', '/privacy', '/login', '/api/lookup', '/lookup/extra',
    'https://outside.invalid/lookup', 'https://console.example/lookup',
    '//outside.invalid/lookup', '/\\outside.invalid/lookup', '\\lookup',
    'javascript:alert(1)', 'data:text/plain,example', '/%2foutside.invalid/lookup',
    '/lookup/../dashboard', '/unknown/%2e%2e/lookup', '/%6cookup', '/lookup/',
    '/lookup\n?task=brand', '/lookup\t', ' /lookup', '/lookup\u007f',
  ]) assert.equal(protectedReturnTarget(input, origin), '/dashboard', String(input));
});

test('glossary, FAQ, state, and mistake content is bounded and deterministic', () => {
  assert.equal(glossaryTerms.length, 59);
  assert.ok(guideFaqs.length > 0);
  assert.equal(resultStates.length, 9);
  assert.equal(commonMistakes.length, 5);
  assert.equal(unique(glossaryTerms.map((item) => item.term)), true);
  assert.equal(unique(guideFaqs.map((item) => item.question)), true);
  assert.deepEqual(glossaryTerms.map((item) => item.term), [...glossaryTerms].map((item) => item.term).sort((a, b) => a.localeCompare(b)));
  assert.match(glossaryTerms.find((item) => item.term === 'Unicode confusable')?.definition || '', /not proof/i);
  assert.match(glossaryTerms.find((item) => item.term === 'PTR')?.definition || '', /not proof/i);
  assert.match(glossaryTerms.find((item) => item.term === 'SOA')?.definition || '', /primary nameserver/i);
  assert.match(glossaryTerms.find((item) => item.term === 'HTTPS service binding')?.definition || '', /does not follow/i);
  const lookupDepthAnswer = guideFaqs.find((item) => item.question === 'Should I use Fast or Deep lookup?')?.answer || '';
  assert.match(lookupDepthAnswer, /Deep adds DNS.*SOA/iu);
  assert.match(lookupDepthAnswer, /PTR names/iu);
  assert.match(glossaryTerms.find((item) => item.term === 'Browser-library advisory match')?.definition || '', /not proof/i);
  assert.match(glossaryTerms.find((item) => item.term === 'EPP status')?.definition || '', /does not guarantee/i);
  assert.match(glossaryTerms.find((item) => item.term === 'Registration disclosure')?.definition || '', /unavailable/i);
  assert.match(glossaryTerms.find((item) => item.term === 'Structured identity metadata')?.definition || '', /not verified/i);
  const credentialSurfaceDefinition = glossaryTerms.find((item) => item.term === 'Credential collection surface')?.definition || '';
  assert.match(credentialSurfaceDefinition, /destinations associated with individual forms/iu);
  assert.match(credentialSurfaceDefinition, /Unknown associations remain explicit/iu);
  assert.match(credentialSurfaceDefinition, /forms are not submitted/iu);
  assert.match(glossaryTerms.find((item) => item.term === 'Website profile snapshot')?.definition || '', /not proof of compromise/i);
  assert.doesNotMatch(guideFaqs.find((item) => item.question === 'How do I export or delete saved work?')?.answer || '', /local-storage controls/iu);

  const strings = allStrings({ publicGuideGoals, toolGuides, referenceGuides, resultStates, glossaryTerms, guideFaqs, commonMistakes });
  assert.equal(strings.every((value) => value.length > 0 && value.length <= 500), true);
  assert.equal(strings.every((value) => !/[\x00-\x1f\x7f]/u.test(value)), true);
  assert.equal(strings.every((value) => !value.includes('—')), true);
});
