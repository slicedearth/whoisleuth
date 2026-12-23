import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { join } from 'node:path';

import {
  PUBLIC_RESOURCES,
  PUBLIC_RESOURCE_SLUGS,
  publicResource,
} from '../frontend/src/lib/public-resources.ts';
import { PUBLIC_RESOURCE_ROUTES } from '../lib/public-resource-routes.mts';
import { WHOISLEUTH_SITE_ORIGIN } from '../lib/project-metadata.mts';

function allStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(allStrings);
  return [];
}

test('public resources expose a bounded unique set of useful investigation topics', () => {
  const registerHost = 'www.asic.gov.au';
  const referenceHosts = new Set([
    'certificate.transparency.dev',
    registerHost,
    'www.icann.org',
    'www.iana.org',
    'www.rfc-editor.org',
    'www.unicode.org',
    'www.w3.org',
    'www.linkedin.com',
    'www.meta.com',
    'www.tiktok.com',
    'help.x.com',
    'support.google.com',
    'telegram.org',
    'www.shopify.com',
  ]);
  assert.ok(PUBLIC_RESOURCES.length > 0 && PUBLIC_RESOURCES.length <= 32);
  assert.deepEqual(PUBLIC_RESOURCE_SLUGS, PUBLIC_RESOURCES.map((resource) => resource.slug));
  assert.equal(new Set(PUBLIC_RESOURCE_SLUGS).size, PUBLIC_RESOURCE_SLUGS.length);

  for (const resource of PUBLIC_RESOURCES) {
    assert.match(resource.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
    assert.ok(resource.summary.length > 0);
    const practice = resource.steps.filter(step => step.exercise);
    assert.equal(practice.length, 1, `${resource.slug} needs an exercise attached to a step`);
    assert.match(practice[0]!.exercise!.question, /\?$/u);
    assert.ok(practice[0]!.exercise!.answer.trim());
    for (const section of ['steps', 'evidence', 'questions'] as const) {
      assert.ok(resource[section].length > 0, `${resource.slug}: ${section} must contain useful content`);
    }
    const urls = resource.references.map(reference => new URL(reference.href));
    const registerLinks = urls.filter(url => url.hostname === registerHost);
    assert.equal(registerLinks.length, resource.slug === 'lookalike-domain-checker' ? 1 : 0);
    const maximumReferences = resource.slug === 'reporting-and-takedown-guidance' ? 11 : 3 + registerLinks.length;
    assert.ok(resource.references.length >= 2 && resource.references.length <= maximumReferences);
    if (resource.slug === 'reporting-and-takedown-guidance') assert.equal(resource.references.length, 11);
    assert.equal(new Set(resource.references.map((reference) => reference.href)).size, resource.references.length);
    assert.ok(`${resource.seoTitle} | WHOISleuth`.length <= 60);
    assert.doesNotMatch(resource.seoTitle, /WHOISleuth|\|/u);
    for (const url of urls) {
      assert.equal(url.protocol, 'https:');
      assert.equal(referenceHosts.has(url.hostname), true);
    }
    const demo = new URL(resource.demoHref, WHOISLEUTH_SITE_ORIGIN);
    assert.equal(demo.origin, WHOISLEUTH_SITE_ORIGIN);
    assert.equal(demo.pathname, '/demo');
    assert.ok(['', '#case-practice'].includes(demo.hash));
    assert.equal(demo.search, '');
    assert.match(resource.guideHref, /^\/resources#[a-z0-9-]+$/u);
    assert.match(resource.repositoryDoc, /^docs\/[a-z0-9-]+\.md$/u);
  }
});

test('public resource lookup is exact, neutral for invalid input, and does not invent routes', () => {
  const resource = publicResource('rdap-vs-whois');
  assert.equal(resource?.slug, 'rdap-vs-whois');
  assert.equal(publicResource('RDAP-vs-WHOIS'), null);
  assert.equal(publicResource('../privacy'), null);
  assert.equal(publicResource(null), null);
});

test('evidence and response walkthroughs link to the existing isolated Case practice', () => {
  for (const slug of ['domain-investigation-workflow', 'reporting-and-takedown-guidance']) assert.equal(publicResource(slug)?.demoHref, '/demo#case-practice');
  const repositoryRoot = join(import.meta.dirname, '..');
  for (const resource of PUBLIC_RESOURCES) assert.equal(existsSync(join(repositoryRoot, resource.repositoryDoc)), true);
});

test('public resource copy remains bounded, plain text, and precise', () => {
  const strings = allStrings(PUBLIC_RESOURCES);
  assert.equal(strings.every((value) => value.length > 0 && value.length <= 600), true);
  assert.equal(strings.every((value) => !/[\x00-\x1f\x7f]/u.test(value)), true);
  assert.equal(strings.every((value) => !value.includes('—')), true);

  const completeCopy = strings.join(' ');
  assert.match(completeCopy, /does not (?:prove|establish)|not evidence|cannot|limitation/iu);
  assert.match(completeCopy, /partial|unavailable|inconclusive/iu);
  assert.doesNotMatch(completeCopy, /\bguaranteed safe\b|\bproves malicious\b|\bowns? the\b/iu);
});

test('the sitemap and social preview remain aligned with the public resource contract', () => {
  const repositoryRoot = join(import.meta.dirname, '..');
  const sitemap = readFileSync(join(repositoryRoot, 'frontend', 'static', 'sitemap.xml'), 'utf8');
  for (const route of PUBLIC_RESOURCE_ROUTES) {
    assert.ok(sitemap.includes(`<loc>${WHOISLEUTH_SITE_ORIGIN}${route}</loc>`));
  }

  const previewSource = readFileSync(join(repositoryRoot, 'frontend', 'static', 'social-preview.svg'), 'utf8');
  assert.equal(existsSync(join(repositoryRoot, 'docs', 'assets', 'social-preview.svg')), false);
  assert.match(previewSource, /<svg[^>]+width="1280" height="640"[^>]+viewBox="0 0 1280 640"/u);
  assert.match(previewSource, /<title>WHOISleuth evidence map preview<\/title>/u);
  assert.match(previewSource, />EVIDENCE MAP</u);
  assert.match(previewSource, />LOOKUP TARGET</u);
  assert.doesNotMatch(previewSource, /<(?:script|foreignObject)\b|(?:href|xlink:href)="https?:\/\//iu);

  const preview = readFileSync(join(repositoryRoot, 'frontend', 'static', 'social-preview.png'));
  assert.deepEqual([...preview.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(preview.readUInt32BE(16), 1280);
  assert.equal(preview.readUInt32BE(20), 640);
  assert.ok(preview.byteLength <= 1_048_576);
});
