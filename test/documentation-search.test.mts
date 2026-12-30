import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDocumentationSearch, documentationSearchDocuments, suggestDocumentation } from '../frontend/src/lib/documentation-search.ts';
import { findCommands } from '../frontend/src/lib/command-search.ts';
import { PUBLIC_EXAMPLES_INDEX } from '../frontend/src/lib/generated/public-examples-index.ts';
import { CLI_COMMAND_REGISTRY } from '../cli/command-reference.mts';
import { selectCliCommands } from '../cli/command-catalogue.mts';
import { resolveCommandReferenceHash, commandReferenceSections } from '../frontend/src/lib/public-cli-sections.ts';
import { relatedPublicReferences } from '../frontend/src/lib/public-reference-navigation.ts';
import { PUBLIC_PRERENDERED_ROUTES } from '../lib/prerendered-routes.mts';

test('guide questions link to the section that answers the search', () => {
  const search = createDocumentationSearch();
  const guide = '/resources/ip-asn-investigation';
  assert.ok(search('redirect').some(result => result.href === guide + '#questions'));
  assert.ok(search('routing pivot').some(result => result.href === guide), 'more than one section matches');
});

const publicRoutes = new Set<string>(PUBLIC_PRERENDERED_ROUTES);

test('every installed option finds precisely the accepting commands in both search surfaces', () => {
  const search = createDocumentationSearch();
  const options = new Set(CLI_COMMAND_REGISTRY.flatMap(command => command.grammar.options.map(o => o.option)));
  for (const find of options) {
    const accepted = CLI_COMMAND_REGISTRY.filter(command => command.grammar.options.some(o => o.option === find))
      .map(command => command.command).sort();
    assert.deepEqual(search(find).map(item => item.href).sort(), accepted.map(id => `/cli/commands#command-${id}--inputs`).sort(), find);
    assert.deepEqual(findCommands(find).map(item => item.id).sort(), accepted, find);
    assert.deepEqual([...selectCliCommands(CLI_COMMAND_REGISTRY, { find, common: false, group: null, mode: null })].sort(), accepted, find);
  }
  assert.deepEqual(search('verify-artifact --pick-claim').map(r => r.title), ['verify-artifact']);
  assert.deepEqual(search('--pick-cliam'), []);
  assert.equal(suggestDocumentation('--pick-cliam'), '--pick-claim');
  assert.equal(suggestDocumentation('verfiy-artifact'), 'verify-artifact');
  assert.equal(suggestDocumentation('/personal/file'), null);
  assert.ok(findCommands('email').some(item => item.id === 'mail-review'));
});

test('everyday tasks find the same existing commands in the CLI and on the public site', () => {
  const search = createDocumentationSearch();
  for (const [query, expected] of [
    ['takedown', ['registrar-route', 'case', 'case-pack']], ['phishing', ['intake', 'mail-headers', 'discover', 'registrar-route']],
    ['renewal', ['lookup', 'bulk', 'assurance']], ['what changed', ['monitor-review', 'diff', 'timeline']], ['still live', ['lookup', 'bulk', 'http']],
    ['compare saved lookups', ['diff']],
  ] as const) {
    const found = findCommands(query).map(item => item.id);
    assert.deepEqual([...found].sort(), [...selectCliCommands(CLI_COMMAND_REGISTRY, { find: query, common: false, group: null, mode: null })].sort(), query);
    for (const command of expected) assert.ok(found.includes(command), `${query}: ${command}`);
    assert.ok(query === 'compare saved lookups' || search(query).some(result => expected.some(command => result.href === `/cli/commands#command-${command}`)), query);
  }
  // A saved file cannot show that something is still live, so only commands that make a request may be offered.
  assert.ok(findCommands('still live').every(item => item.networkEffect !== 'offline'));
  assert.deepEqual(selectCliCommands(CLI_COMMAND_REGISTRY, { find: 'still live', common: false, group: null, mode: 'offline' }), []);
  // No task suggests that a report is sent, a domain is renewed or a saved result is a new check.
  for (const { command, help, execution } of CLI_COMMAND_REGISTRY) for (const task of help.tasks) {
    if (/takedown/iu.test(task)) assert.match(task, /nothing is sent$/u, command);
    if (/renewal/iu.test(task)) assert.match(task, /nothing is renewed$|no new check is made$/u, command);
    if (/changed/iu.test(task)) assert.match(task, execution.networkEffect === 'offline' ? /no new check is made$/u : /new requests|after approval/u, command);
  }
  assert.deepEqual(findCommands('zebra crossing'), []);
});

test('an everyday question leads with a task or answer before single commands', () => {
  const search = createDocumentationSearch();
  for (const [query, href] of [
    ['what changed', '/resources#see-what-changed'], ['takedown', '/resources#report-a-harmful-site'], ['phishing', '/resources#review-a-message'],
    ['renewal', '/resources#question-how-do-i-keep-track-of-a-renewal'], ['still live', '/resources#question-how-do-i-check-whether-a-site-is-still-live'],
    ['history limit', '/resources#question-how-much-monitoring-history-is-kept'], ['missed checks', '/resources#question-when-do-monitoring-checks-run'],
    ['mark as reviewed', '/resources#question-what-does-mark-as-reviewed-cover'],
    ['install local application', '/cli#local-application'], ['upgrade', '/cli#local-application'],
  ] as const) assert.equal(search(query)[0]?.href, href, query);
});

function isPublicDocumentationHref(href: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//') || href.includes('?')) return false;
  const url = new URL(href, 'https://docs.example');
  return url.origin === 'https://docs.example' && publicRoutes.has(url.pathname)
    && href.split('#')[0] === url.pathname;
}

test('documentation search finds commands, concepts and tasks using only public content', () => {
  const search = createDocumentationSearch();
  assert.ok(search('verify-artifact').some(result => result.href === '/cli/commands#command-verify-artifact'));
  assert.ok(search('DMARC').some(result => result.href === '/resources#term-dmarc'));
  assert.ok(search('brand lookalikes').some(result => result.href === '/resources#find-brand-lookalikes'));
  assert.ok(search('supplied message').some(result => result.href === '/resources#review-a-message'));
  assert.ok(search('encrypted workspace').some(result => result.href === '/resources#track-important-findings'));
  assert.ok(search('link inspector').some(result => result.href === '/link-inspector'));
  assert.deepEqual(search('  '), []);
  assert.deepEqual(search('unmatchabletokenexample'), []);
  assert.ok(search('domain').length <= 12);
  assert.deepEqual(search('x'.repeat(256) + ' DMARC'), search('x'.repeat(256)));
  const documents = documentationSearchDocuments();
  assert.equal(new Set(documents.map(item => item.href)).size, documents.length);
  assert.ok(documents.filter(item => item.category === 'Methodology').length > 1);
  for (const item of documents) {
    assert.ok(isPublicDocumentationHref(item.href), `Documentation destination must use an exact public route: ${item.href}`);
    assert.ok(!item.href.includes('?'));
    assert.ok(item.description.length > 0);
  }
  // Independent privacy expectations must survive a mistaken classification.
  for (const href of ['/dashboard', '/lookup#result', '/discover', '/bulk', '/cases', '/monitor', '/brands', '/login',
    'https://docs.example/cli', 'https://external.example/cli', '//docs.example/cli', '//external.example/cli',
    '/cli?target=private', '/link-inspector?input=private', '/resources/../lookup', '/cli/']) {
    assert.equal(isPublicDocumentationHref(href), false, 'Private, external, query-bearing and aliased destinations must remain excluded.');
  }
});

test('search labels every fictional example by the direction its page shows', () => {
  const documents = new Map(documentationSearchDocuments().map(item => [item.href, item]));
  const labels = { input: 'Example input', output: 'Example output' } as const;
  const directions = new Set<string>();
  for (const example of PUBLIC_EXAMPLES_INDEX.examples) {
    const href = `/examples#example-${example.id}`;
    directions.add(example.direction);
    assert.equal(documents.get(href)?.category, labels[example.direction], example.id);
  }
  assert.deepEqual([...directions].sort(), Object.keys(labels));
  const search = createDocumentationSearch();
  for (const id of ['claim-check-package', 'case-handoff']) {
    const example = PUBLIC_EXAMPLES_INDEX.examples.find(item => item.id === id)!;
    assert.equal(search(example.title).find(result => result.href === `/examples#example-${id}`)?.category, labels[example.direction], id);
  }
  assert.equal([...documents.keys()].filter(href => href.startsWith('/examples#example-')).length, PUBLIC_EXAMPLES_INDEX.examples.length);
});

test('command subsection links resolve exactly without confusing command names', () => {
  assert.deepEqual(resolveCommandReferenceHash('#command-lookup'), { id: 'lookup', anchor: 'command-lookup' });
  assert.deepEqual(resolveCommandReferenceHash('#command-lookup--inputs'), { id: 'lookup', anchor: 'command-lookup--inputs' });
  for (const section of commandReferenceSections('workflow-run')) assert.equal(resolveCommandReferenceHash(section.href)?.id, 'workflow-run');
  for (const hash of ['#commands', '#command-lookup-other', '#command-lookup--unknown', '#command-unknown--inputs', '#command-lookup%23inputs']) assert.equal(resolveCommandReferenceHash(hash), null);
});

test('related documentation follows the guide task rather than catalogue ordering', () => {
  const related = relatedPublicReferences('/resources/lookalike-domain-checker');
  assert.ok(related.some(item => item.href.startsWith('/demo')));
  assert.ok(related.some(item => item.href.startsWith('/resources#')));
  assert.ok(!related.some(item => item.href === '/resources/lookalike-domain-checker'));
  assert.ok(relatedPublicReferences('/cli').some(item => item.href === '/examples'));
});

test('results show a short excerpt near the match and land in the one guide section that holds it', () => {
  const search = createDocumentationSearch();
  // The matching step appears far past the start of the guide's description.
  const guide = documentationSearchDocuments().find(item => item.href === '/resources/certificate-transparency-brand-protection')!;
  assert.ok(guide.description.toLowerCase().indexOf('wildcard') > 200);
  const wildcard = search('wildcard').find(result => result.href.startsWith('/resources/certificate-transparency-brand-protection'));
  assert.ok(wildcard, 'the CT guide is found');
  assert.equal(wildcard.href, '/resources/certificate-transparency-brand-protection#steps');
  assert.match(wildcard.description, /wildcard/iu);
  assert.ok(wildcard.description.startsWith('…') && wildcard.description.length <= 200);
  // Terms found in more than one section leave the guide destination alone.
  assert.ok(search('certificate transparency').some(result => result.href === '/resources/certificate-transparency-brand-protection'));
  // A guide matched only through its title keeps its destination and opening excerpt.
  const versus = search('versus').find(result => result.href.split('#')[0] === '/resources/rdap-vs-whois');
  assert.equal(versus?.href, '/resources/rdap-vs-whois');
  assert.ok(!versus?.description.startsWith('…'));
  // Glossary and command destinations and their short descriptions are unchanged.
  assert.deepEqual(search('DMARC')[0], { href: '/resources#term-dmarc', title: 'DMARC', category: 'Glossary',
    description: documentationSearchDocuments().find(item => item.href === '/resources#term-dmarc')!.description });
  assert.equal(search('verify-artifact')[0]?.href, '/cli/commands#command-verify-artifact');
  for (const query of ['domain', 'certificate', 'wildcard', 'evidence']) {
    const results = search(query);
    assert.ok(results.length <= 12);
    for (const result of results) {
      assert.ok(result.description.length <= 200 && !/[<>]/u.test(result.description), result.href);
      assert.ok(isPublicDocumentationHref(result.href), result.href);
    }
  }
});
