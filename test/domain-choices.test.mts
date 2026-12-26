import assert from 'node:assert/strict';
import { test } from 'node:test';
import { domainChoices, MAX_DOMAIN_CHOICES } from '../frontend/src/lib/analysis/domain-choices.ts';

const DOMAINS = Array.from({ length: 2_000 }, (_, index) => `shop${index}.example`).sort();

test('a list of choices stays bounded, and tells how many domains match in all', () => {
  const all = domainChoices(DOMAINS, '');
  assert.deepEqual(all, { shown: DOMAINS.slice(0, MAX_DOMAIN_CHOICES), matching: 2_000, exact: null });
  const some = domainChoices(DOMAINS, 'shop19');
  assert.equal(some.matching, 111, 'shop19, shop190 to shop199 and shop1900 to shop1999');
  assert.equal(some.shown.length, MAX_DOMAIN_CHOICES);
  assert.ok(some.shown.every(domain => domain.startsWith('shop19')));
  const small = DOMAINS.slice(0, 3);
  assert.deepEqual(domainChoices(small, ''), { shown: small, matching: 3, exact: null });
});

test('every domain can be reached by its name, however it is written', () => {
  for (const domain of [DOMAINS[0]!, DOMAINS[1_234]!, DOMAINS.at(-1)!]) for (const typed of [domain, ` ${domain.toUpperCase()} `, `${domain}.`]) {
    const { shown, exact } = domainChoices(DOMAINS, typed);
    assert.equal(exact, domain, typed);
    assert.equal(shown[0], domain, typed);
  }
  const international = ['shop.example', 'xn--bcher-kva.example'];
  assert.equal(domainChoices(international, 'bücher.example').exact, 'xn--bcher-kva.example');
});

test('the closest names come first, and a search without a match offers none', () => {
  const domains = ['a-mail.example', 'inmail.example', 'mail.example', 'mailbox.example', 'shop.example'];
  assert.deepEqual(domainChoices(domains, 'mail').shown, ['mail.example', 'mailbox.example', 'a-mail.example', 'inmail.example']);
  assert.deepEqual(domainChoices(domains, 'mail.example').shown, ['mail.example', 'a-mail.example', 'inmail.example']);
  assert.deepEqual(domainChoices(domains, 'other'), { shown: [], matching: 0, exact: null });
});

test('the domain that is open stays among the choices, but is not counted as a match', () => {
  const last = DOMAINS.at(-1)!;
  const { shown, matching } = domainChoices(DOMAINS, 'shop19', last);
  assert.equal(shown[0], last);
  assert.equal(shown.length, MAX_DOMAIN_CHOICES + 1);
  assert.equal(matching, 111);
  assert.deepEqual(domainChoices(DOMAINS, 'shop19', 'shop19.example').shown.filter(domain => domain === 'shop19.example'), ['shop19.example']);
});
