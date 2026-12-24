import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_OPERATION_LIMITS, operationClassFor } from '../lib/operation-budget.mts';
import { config as login } from '../netlify/functions/login.mts';
import { config as contact } from '../netlify/functions/contact-route.mts';
import { config as feed } from '../netlify/functions/domain-feed.mts';
import { config as infrastructure } from '../netlify/functions/infrastructure-edition.mts';

const guide = readFileSync(new URL('../docs/operations.md', import.meta.url), 'utf8');

test('the operations guide lists the configured edge windows separately from application limits', () => {
  const site = readFileSync(new URL('../netlify.toml', import.meta.url), 'utf8');
  const lookup = site.split('[[redirects]]').find(entry => entry.includes('from = "/api/lookup"'));
  assert.ok(lookup);
  assert.match(lookup, /\[redirects\.rate_limit\]/);
  assert.match(lookup, /aggregate_by\s*=\s*\["ip",\s*"domain"\]/);
  const limit = lookup.match(/window_limit\s*=\s*(\d+)/)?.[1];
  const seconds = lookup.match(/window_size\s*=\s*(\d+)/)?.[1];
  assert.ok(limit && seconds);
  const expected = [`| \`/api/lookup\` | ${limit} | ${seconds} |`];
  for (const { path, rateLimit } of [login, contact, feed, infrastructure]) {
    assert.deepEqual(rateLimit.aggregateBy, ['ip', 'domain']);
    expected.push(`| \`${path}\` | ${rateLimit.windowLimit} | ${rateLimit.windowSize} |`);
  }
  assert.deepEqual(guide.split('\n').filter(line => line.startsWith('| `/api/') && / \| \d+ \| \d+ \|$/.test(line)).sort(), expected.sort());
});

test('the guide names the shared domain-feed search budget and its actual limits', () => {
  const group = operationClassFor('domain_feed_search');
  assert.ok(group);
  const { session, runtime } = DEFAULT_OPERATION_LIMITS[group];
  const row = guide.split('\n').find(line => line.startsWith(`| \`${group}\` |`));
  assert.ok(row?.includes('domain-feed search') && row.endsWith(`| ${session} | ${runtime} |`));
});
