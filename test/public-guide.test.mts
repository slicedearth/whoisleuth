import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  commonMistakes,
  glossaryTerms,
  guideFaqs,
  publicGuideGoals,
  publicInputRoutes,
  resourceGuideGoals,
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
  PUBLIC_REFERENCE_GROUPS,
  PUBLIC_RESOURCE_HUB_GROUPS,
  publicBreadcrumbTrail,
  publicReferenceCommandNavigation,
} from '../frontend/src/lib/public-reference-navigation.ts';
import { documentationAnchor } from '../frontend/src/lib/documentation-anchors.ts';
import { PUBLIC_RESOURCES } from '../frontend/src/lib/public-resources.ts';
import { publicTerminalFields } from '../frontend/src/lib/analysis/public-terminal-fields.ts';
import { commandTokens } from '../frontend/src/lib/command-tokens.ts';
import { PUBLIC_EXAMPLE_LOADERS } from '../frontend/src/lib/generated/public-examples.ts';
import { PUBLIC_TERMINAL_DEMO } from '../frontend/src/lib/generated/public-terminal-demo.ts';
import { FILE_GUIDE, KEY_GUIDE } from '../frontend/src/lib/reading-reference.ts';
import { parseCliArguments } from '../cli/arguments.mts';
import { CLI_COMMAND_REGISTRY } from '../cli/command-reference.mts';
import { buildLookupBrowserHelpFrame } from '../cli/lookup-browser-view.mts';

test('the resource directory and breadcrumbs lead to real pages or existing guide sections', () => {
  assert.deepEqual(PUBLIC_REFERENCE_GROUPS.map(group => group.label), ['Start', 'Learn', 'Reference']);
  assert.deepEqual(PUBLIC_RESOURCE_HUB_GROUPS.map(group => group.label), PUBLIC_REFERENCE_GROUPS.map(group => group.label));
  const links = PUBLIC_RESOURCE_HUB_GROUPS.flatMap(group => group.items.map(item => item.href));
  assert.equal(new Set(links).size, links.length);
  for (const page of publicResourceHubNavigation) assert.ok(links.includes(page.href));
  assert.ok(links.includes('#topics'));
  for (const { href, label } of PUBLIC_REFERENCE_DESTINATIONS) {
    const trail = publicBreadcrumbTrail(href, 'fallback');
    assert.deepEqual(trail.at(-1), { href, label });
    assert.deepEqual(trail.map(item => item.href), [
      '/', '/resources', ...(href === '/cli/commands' ? ['/cli'] : []), ...(href === '/resources' ? [] : [href]),
    ]);
  }
});

test('the printable shortcut reference covers the actual CLI browser help, including local actions', () => {
  const help = buildLookupBrowserHelpFrame(null, { width: 100, height: 36, diffFocus: true, color: false });
  const rows = KEY_GUIDE.filter(([area]) => area === 'CLI browser');
  for (const [line, keys] of [
    ['←/→ h/l Tab', ['← / → or h / l']],
    ['1-9 select', ['1–9']],
    ['↑/↓ j/k PgUp/PgDn Home/End', ['↑ / ↓ or k / j', 'PgUp / PgDn', 'Home / End']],
    ['/ search panels · n/N next/previous', ['/ then Enter', 'n / N']],
    [':  find a panel or local action', [':']],
    ['f  All → Differences → Unresolved', ['f']],
    ['b  switch to the previous position', ['b']],
    ['? / Esc  return · q quit', ['?', 'Esc', 'q']],
  ] as const) {
    assert.ok(help.includes(line), line);
    for (const key of keys) assert.equal(rows.filter(row => row[1] === key).length, 1, key);
  }
  assert.match(rows.find(row => row[1] === ':')![2], /panel or local action/u);
});

test('the file guide saves a reusable Lookup original and names only flags its commands accept', async () => {
  const lookup = FILE_GUIDE.find(file => file.name === 'Private Lookup JSON')!;
  const words = lookup.from.replace(/^CLI /u, '').split(' ').filter(word => word !== 'with');
  assert.equal(words[0], 'lookup');
  const saved = parseCliArguments(['lookup', 'example.test', ...words.slice(1)]);
  assert.ok(saved.action === 'lookup');
  assert.equal(saved.output, 'json', 'a saved original must be JSON whatever its filename says');
  assert.ok(saved.destination);
  // The written guide gives the same command.
  const guide = await readFile(new URL('../docs/cli-lookup.md', import.meta.url), 'utf8');
  const documented = /^whoisleuth (lookup example\.test .*--json --output \S+)$/mu.exec(guide);
  assert.ok(documented);
  const written = parseCliArguments(documented[1]!.split(' '));
  assert.ok(written.action === 'lookup');
  assert.deepEqual([written.output, written.destination], [saved.output, saved.destination]);
  const readers: readonly (readonly [action: string, ...rest: string[]])[] = [
    ['view'], ['verify-artifact'], ['diff', 'second.json'], ['export', '--output', 'evidence.json'],
  ];
  for (const [action, ...rest] of readers) {
    assert.equal(parseCliArguments([action, saved.destination, ...rest]).action, action);
  }
  for (const file of FILE_GUIDE) for (const text of [file.from, ...Object.values(file.actions)]) {
    const named = [...text.matchAll(/CLI ([a-z][a-z-]*)/gu)].map(match => {
      const command = CLI_COMMAND_REGISTRY.find(item => item.command === match[1]);
      assert.ok(command, `${file.name}: ${match[1]}`);
      return command;
    });
    for (const flag of text.match(/--[a-z][a-z-]*/gu) ?? []) {
      assert.ok(named.some(command => command.grammar.options.some(item => item.option === flag)), `${file.name}: ${flag}`);
    }
  }
});

test('the browser field examples agree with the rendered terminal and the saved JSON or give no match', async () => {
  const sample = await PUBLIC_EXAMPLE_LOADERS['saved-lookup-earlier']();
  assert.equal(sample.command, PUBLIC_TERMINAL_DEMO.command);
  const rows = publicTerminalFields(sample.content);
  assert.deepEqual(rows.map(row => row?.panel), ['target', 'key-facts', 'registration', 'dns', 'collection']);
  for (const row of rows) {
    assert.ok(row);
    const terminal = PUBLIC_TERMINAL_DEMO.panels.find(panel => panel.id === row.panel)!;
    assert.ok(terminal.wide.split('\n').includes(row.line));
    assert.ok(row.line.toLowerCase().includes(row.value.toLowerCase()));
    assert.ok(sample.content.includes(JSON.stringify(row.value)));
  }
  const address = rows.find(row => row?.panel === 'dns')!;
  assert.equal(address.path, 'availability.dns.records.a[0]');
  assert.equal(address.value, JSON.parse(sample.content).availability.dns.records.a[0]);
  const later = await PUBLIC_EXAMPLE_LOADERS['saved-lookup-later']();
  assert.equal(publicTerminalFields(later.content).find(row => row?.panel === 'dns'), undefined);
  assert.ok(publicTerminalFields('{}').every(row => row === null));
  assert.throws(() => publicTerminalFields(' '.repeat(16_384) + '{}'));
});

test('command colour hints preserve whitespace, quotes, filenames, long arguments and manual copies', async () => {
  const command = "whoisleuth lookup 'example.test' --output earlier.json";
  assert.deepEqual(commandTokens(command).filter(item => item.kind !== 'space').map(item => item.kind),
    ['command', 'command', 'value', 'flag', 'file']);
  const commands = (await Promise.all(Object.values(PUBLIC_EXAMPLE_LOADERS).map(load => load()))).map(example => example.command);
  for (const text of [command, ...commands, "  & whoisleuth\t'view' '--' '--report.json'\n", 'whoisleuth view ' + 'x'.repeat(18_000), 'a '.repeat(800)]) {
    const tokens = commandTokens(text);
    assert.ok(tokens.length <= 1024);
    assert.equal(tokens.map(token => token.text).join(''), text);
  }
});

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
  // Resources adds two routes; every step opens instructions that the page or a guide renders.
  assert.deepEqual(resourceGuideGoals.slice(publicGuideGoals.length).map(goal => goal.id), ['see-what-changed', 'report-a-harmful-site']);
  const answers = new Set(guideFaqs.map(item => `#question-${documentationAnchor(item.question)}`));
  const guides = new Set(PUBLIC_RESOURCES.map(item => `/resources/${item.slug}`));
  for (const goal of resourceGuideGoals) {
    assert.equal(unique(goal.steps.map(step => step.href)), true);
    for (const { href } of goal.steps) assert.ok(href.startsWith('#question-') ? answers.has(href) : href.startsWith('#') || guides.has(href), href);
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

test('each kind of input opens a step that exists and says what it sends', () => {
  const steps = new Set([...resourceGuideGoals.map(goal => `#${goal.id}`), ...toolGuides.map(tool => `#tool-${tool.id}`), '/link-inspector']);
  assert.equal(unique(publicInputRoutes.map(input => input.id)), true);
  assert.equal(unique(publicInputRoutes.map(input => input.href)), true);
  for (const input of publicInputRoutes) assert.ok(steps.has(input.href), input.href);
  for (const id of ['link', 'message', 'case']) assert.match(publicInputRoutes.find(input => input.id === id)!.boundary, /Nothing|nothing/u);
  for (const id of ['domain', 'list']) assert.match(publicInputRoutes.find(input => input.id === id)!.boundary, /before any request|only when you start/u);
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
    { href: '/', label: 'Public homepage' },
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
  // The reporting task needs an exact address, so its first step must say which checks can answer for one.
  const checkLive = resourceGuideGoals.find((goal) => goal.id === 'report-a-harmful-site')?.steps.find((step) => step.id === 'check-live');
  const liveAnswer = guideFaqs.find((item) => checkLive?.href === `#question-${documentationAnchor(item.question)}`)?.answer || '';
  assert.match(liveAnswer, /homepage unless[^.]*Collect the selected URL instead of the homepage/iu);
  assert.match(liveAnswer, /sends[^.]*path and query[^.]*application server[^.]*website/iu);
  assert.match(liveAnswer, /same address and website scope/iu);
  assert.match(liveAnswer, /watchlist check never[^.]*page[^.]*hosted monitoring[^.]*no website/iu);
  assert.match(liveAnswer, /failed request[^.]*not removal/iu);
  assert.doesNotMatch(guideFaqs.find((item) => item.question === 'How do I export or delete saved work?')?.answer || '', /local-storage controls/iu);

  const strings = allStrings({ publicInputRoutes, resourceGuideGoals, toolGuides, referenceGuides, resultStates, glossaryTerms, guideFaqs, commonMistakes });
  assert.equal(strings.every((value) => value.length > 0 && value.length <= 500), true);
  assert.equal(strings.every((value) => !/[\x00-\x1f\x7f]/u.test(value)), true);
  assert.equal(strings.every((value) => !value.includes('—')), true);
});
