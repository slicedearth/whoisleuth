import assert from 'node:assert/strict';
import test from 'node:test';
import { runArcStructureOperation } from '../frontend/src/lib/message-intake-worker-model.ts';
import { reviewMessageInput } from '../packages/investigation/message-intake.mts';
import { reviewArcPartStructure, MAX_ARC_HEADERS_PER_PART } from '../packages/investigation/arc-header-structure.mts';

const AT = '2026-08-21T00:00:00.000Z';
const seal = (i: number | string, extra = '') => `ARC-Seal: i=${i}; a=rsa-sha256; cv=${i === 1 ? 'none' : 'pass'}; d=sealer.example; s=sel; t=1; b=PRIVATESEALSIGNATURE${extra}`;
const sig = (i: number | string, a = 'rsa-sha256') => `ARC-Message-Signature: i=${i}; a=${a}; c=relaxed/relaxed; d=sealer.example; s=sel; h=from:to; bh=PRIVATEBODYHASH; b=PRIVATEMESSAGESIG`;
const aar = (i: number | string) => `ARC-Authentication-Results: i=${i}; mx.private-relay.example; spf=pass smtp.mailfrom=user@sender.example; dkim=fail header.d=sender.example; dmarc=pass`;

function eml(arcHeaders: readonly string[], body = 'Hello') {
  return new TextEncoder().encode([...arcHeaders, 'From: sender@sender.example', 'To: analyst@recipient.example', 'Subject: Example', 'Content-Type: text/plain', '', body, ''].join('\r\n'));
}

test('ARC headers are grouped by instance within each message part, with incomplete, duplicate and unreadable structure separate', async () => {
  const inner = new TextDecoder().decode(eml([seal(1), sig(1), aar(1)], 'Inner'));
  const outer = [
    seal(1), sig(1), aar(1),
    seal(2), sig(2),
    seal(3), seal(3, 'X'), sig(3), aar(3),
    seal(5), sig(5, 'ed25519-sha256'), aar(5),
    'ARC-Seal: i=6; a=rsa-sha256; i=6; b=x', 'ARC-Message-Signature: a=rsa-sha256; b=x', aar(51),
    'From: sender@sender.example', 'To: analyst@recipient.example', 'Subject: Forwarded',
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b1"', '',
    '--b1', 'Content-Type: text/plain', '', 'See attached',
    '--b1', 'Content-Type: text/calendar', '', 'BEGIN:VCALENDAR', 'VERSION:2.0', 'END:VCALENDAR',
    '--b1', 'Content-Type: message/rfc822', '', inner, '--b1--', '',
  ].join('\r\n');
  const response = await runArcStructureOperation({ kind: 'arc-structure', message: new Blob([outer]), reviewedAt: AT });
  assert.equal(response.kind, 'arc-structure');
  if (response.kind !== 'arc-structure') return;
  const [top, nested] = response.result.parts;
  assert.equal(response.result.messageParts, 2);
  // Numbering still refers to the original message/attachment sequence, not a renumbered list.
  assert.deepEqual(response.result.parts.map(part => part.part), [1, 3]);
  assert.deepEqual(top!.sets.map(set => [set.instance, set.state]), [[1, 'complete'], [2, 'incomplete'], [3, 'duplicate'], [5, 'complete']]);
  assert.deepEqual(top!.missingInstances, [4]);
  assert.deepEqual(top!.issues.map(item => [item.header, item.issue]), [
    ['message_signature', 'unsupported_algorithm'], ['seal', 'unreadable_tags'], ['message_signature', 'missing_instance'], ['authentication_results', 'instance_out_of_range'],
  ]);
  // Reported values are claims only; a duplicate seal leaves the chain validation it reports unknown.
  assert.deepEqual([top!.sets[0]!.reportedChainValidation, top!.sets[2]!.reportedChainValidation], ['none', null]);
  assert.deepEqual(top!.sets[0]!.reportedResults, [{ method: 'spf', result: 'pass' }, { method: 'dkim', result: 'fail' }, { method: 'dmarc', result: 'pass' }]);
  assert.deepEqual(nested!.sets.map(set => [set.instance, set.state]), [[1, 'complete']]);
  // No header text, identity, selector, hash or signature leaves the projection.
  const serialised = JSON.stringify(response.result);
  for (const value of ['PRIVATE', 'sealer.example', 'private-relay', 'sender.example', 'smtp.mailfrom', 'sel']) assert.ok(!serialised.includes(value), value);
});

test('the ARC preview does not change the intake report, and a message without ARC headers reports none', async () => {
  const bytes = eml([seal(1), sig(1), aar(1)]);
  const plain = await reviewMessageInput(new Uint8Array(bytes), 'email', AT);
  const observed = await reviewMessageInput(new Uint8Array(bytes), 'email', AT, undefined, undefined, undefined, () => undefined);
  assert.deepEqual(observed, plain);
  const none = await runArcStructureOperation({ kind: 'arc-structure', message: new Blob([eml([])]), reviewedAt: AT });
  assert.deepEqual(none.kind === 'arc-structure' && [none.result.parts, none.result.messageParts, none.result.coverage], [[], 1, 'reviewed']);
  assert.deepEqual(await runArcStructureOperation({ kind: 'arc-structure', message: new Blob([]), reviewedAt: AT }), { kind: 'error' });
});

test('the per-part ARC reader is bounded before grouping', () => {
  const headers = Array.from({ length: MAX_ARC_HEADERS_PER_PART + 3 }, (_, index) => ({ name: 'arc-seal', value: `i=${(index % 50) + 1}; a=rsa-sha256; cv=none; b=x` }));
  const structure = reviewArcPartStructure(1, headers)!;
  assert.equal(structure.bounded, true);
  assert.equal(structure.sets.reduce((total, set) => total + set.counts.seal, 0), MAX_ARC_HEADERS_PER_PART);
  assert.equal(reviewArcPartStructure(1, [{ name: 'dkim-signature', value: 'v=1' }]), null);
});

test('reported ARC results come only from well-formed top-level clauses, never from comments, quoted reasons or clipped clauses', async () => {
  const folded = [
    'ARC-Authentication-Results: i=1 (first hop); mx.relay.example;',
    '\tspf=pass smtp.mailfrom=sender.example (dmarc=pass appears only in this comment);',
    '\tdkim=fail reason="looks like \\"arc=pass\\" and spf=softfail" header.d=sender.example;',
    '\tdmarc=none',
  ].join('\r\n');
  const headers = [
    folded,
    'ARC-Authentication-Results: i=2; mx.relay.example; spf=pass; dkim=; dmarc; dkim=pass header.d=',
    'ARC-Authentication-Results: i=3; mx.relay.example; spf=pass (unclosed comment',
    `ARC-Authentication-Results: i=4; mx.relay.example; ${Array.from({ length: 70 }, () => 'spf=pass').join('; ')}`,
    'ARC-Authentication-Results: i=5; mx.relay.example; (dkim=pass only in a comment)',
  ];
  const response = await runArcStructureOperation({ kind: 'arc-structure', message: new Blob([eml(headers)]), reviewedAt: AT });
  assert.equal(response.kind, 'arc-structure');
  if (response.kind !== 'arc-structure') return;
  const [part] = response.result.parts;
  const results = (instance: number) => part!.sets.find(set => set.instance === instance)?.reportedResults.map(item => `${item.method}=${item.result}`);
  // The folded header keeps its three genuine results; the commented and quoted look-alikes are not results.
  assert.deepEqual(results(1), ['spf=pass', 'dkim=fail', 'dmarc=none']);
  // A malformed clause adds nothing, and its well-formed neighbour is still reported.
  assert.deepEqual(results(2), ['spf=pass']);
  // Clauses beyond the reader's bound are not read, and the reported list stays bounded.
  assert.ok(results(4)!.length <= 16 && results(4)!.every(value => value === 'spf=pass'));
  assert.deepEqual(results(5), []);
  // An unbalanced comment after a plain instance prefix counts towards that instance, with no results read from it.
  assert.deepEqual(part!.sets.find(set => set.instance === 3)?.counts.authenticationResults, 1);
  assert.deepEqual(results(3), []);
  assert.deepEqual(part!.sets.map(set => [set.instance, set.reportedResultsPartial]), [[1, false], [2, true], [3, true], [4, true], [5, true]]);
  assert.deepEqual(part!.issues.filter(item => item.header === 'authentication_results').map(item => item.issue),
    ['unreadable_results', 'unreadable_results', 'unreadable_results', 'unreadable_results']);
  const serialised = JSON.stringify(response.result);
  for (const value of ['relay.example', 'sender.example', 'looks like', 'comment', 'softfail', 'arc=pass']) assert.ok(!serialised.includes(value), value);
});

test('an incomplete property alone qualifies the reported results without hiding a valid clause', async () => {
  const value = 'ARC-Authentication-Results: i=1; mx.relay.example; spf=pass smtp.mailfrom=; dkim=fail header.d=example.test';
  const response = await runArcStructureOperation({ kind: 'arc-structure', message: new Blob([eml([value])]), reviewedAt: AT });
  assert.equal(response.kind, 'arc-structure');
  const set = response.result.parts[0]?.sets[0];
  assert.equal(set?.reportedResultsPartial, true);
  assert.deepEqual(set?.reportedResults, [{ method: 'dkim', result: 'fail' }]);
});

test('result headers keep their instance for duplicate counting, and omitted or capped results are disclosed as partial', async () => {
  const headers = [
    // Instance 1: one valid set plus a second results header with the same plain prefix and an unclosed comment.
    seal(1), sig(1), aar(1),
    'ARC-Authentication-Results: i=1; mx.relay.example; dmarc=fail (unclosed comment',
    // Instance 2: a supported SPF result beside an unsupported DMARC token and an unsupported DKIM method version.
    seal(2), sig(2), 'ARC-Authentication-Results: i=2; mx.relay.example; spf=pass; dmarc=bestguesspass; dkim/2=pass',
    // Instance 3: seventeen well-formed results, the last a DMARC failure beyond the listing cap.
    seal(3), sig(3), `ARC-Authentication-Results: i=3; mx.relay.example; ${[...Array.from({ length: 16 }, () => 'spf=pass'), 'dmarc=fail'].join('; ')}`,
    // Instance 4: a method outside this preview beside a supported one.
    seal(4), sig(4), 'ARC-Authentication-Results: i=4; mx.relay.example; iprev=pass; spf=pass',
    // Instance 5: every result supported and listed.
    seal(5), sig(5), aar(5),
    // An instance prefix that is itself inside unbalanced text cannot be read and stays ungrouped.
    'ARC-Authentication-Results: i=6 (unclosed; mx.relay.example; spf=pass',
  ];
  const response = await runArcStructureOperation({ kind: 'arc-structure', message: new Blob([eml(headers)]), reviewedAt: AT });
  assert.equal(response.kind, 'arc-structure');
  if (response.kind !== 'arc-structure') return;
  const [part] = response.result.parts;
  const set = (instance: number) => part!.sets.find(item => item.instance === instance)!;
  const listed = (instance: number) => set(instance).reportedResults.map(item => `${item.method}=${item.result}`);
  // The malformed second header still counts, so instance 1 is a duplicate and neither header's results are shown.
  assert.deepEqual([set(1).state, set(1).counts.authenticationResults, set(1).reportedResults, set(1).reportedResultsPartial], ['duplicate', 2, [], false]);
  assert.deepEqual([listed(2), set(2).reportedResultsPartial], [['spf=pass'], true]);
  // The cap is unchanged; the omission of the seventeenth result is disclosed.
  assert.deepEqual([listed(3).length, listed(3).every(value => value === 'spf=pass'), set(3).reportedResultsPartial], [16, true, true]);
  assert.deepEqual([listed(4), set(4).reportedResultsPartial], [['spf=pass'], true]);
  assert.deepEqual([listed(5), set(5).reportedResultsPartial], [['spf=pass', 'dkim=fail', 'dmarc=pass'], false]);
  assert.deepEqual(part!.sets.map(item => [item.instance, item.state]), [[1, 'duplicate'], [2, 'complete'], [3, 'complete'], [4, 'complete'], [5, 'complete']]);
  assert.deepEqual(part!.issues.map(item => [item.header, item.issue]), [['authentication_results', 'unreadable_results'], ['authentication_results', 'unreadable_tags']]);
  assert.deepEqual([part!.ungrouped, response.result.coverage], [1, 'partial']);
  // Withheld values never leave the worker, and neither does header text.
  const serialised = JSON.stringify(response.result);
  for (const value of ['bestguesspass', 'iprev', 'relay.example', 'unclosed', 'sealer.example', '"method":"dmarc","result":"fail"']) {
    assert.ok(!serialised.includes(value), value);
  }
  // A message whose ARC headers are all grouped keeps reviewed coverage.
  const clean = await runArcStructureOperation({ kind: 'arc-structure', message: new Blob([eml([seal(1), sig(1), aar(1)])]), reviewedAt: AT });
  assert.deepEqual(clean.kind === 'arc-structure' && [clean.result.coverage, clean.result.parts[0]!.ungrouped, clean.result.parts[0]!.sets[0]!.reportedResultsPartial], ['reviewed', 0, false]);
});

test('a commented instance segment still counts when only the later result text is unreadable, and its results are withheld', async () => {
  const read = async (second: string) => {
    const response = await runArcStructureOperation({ kind: 'arc-structure', message: new Blob([eml([seal(1), sig(1), aar(1), second])]), reviewedAt: AT });
    assert.equal(response.kind, 'arc-structure');
    if (response.kind !== 'arc-structure') throw new Error('unreachable');
    return response.result;
  };
  // The same balanced first segment is read whether the suffix is well formed or has an unclosed comment.
  for (const second of [
    'ARC-Authentication-Results: i=1 (first hop); mx.relay.example; dmarc=fail',
    'ARC-Authentication-Results: i=1 (first hop); mx.relay.example; dmarc=fail (unclosed comment',
    'ARC-Authentication-Results: i=1 (first; hop); mx.relay.example; dmarc=fail (unclosed comment',
    'ARC-Authentication-Results: i = 1 ("quoted" (nested) hop) ; mx.relay.example; spf=pass "unclosed quote',
  ]) {
    const result = await read(second);
    const [set] = result.parts[0]!.sets;
    assert.deepEqual([set!.instance, set!.state, set!.counts.authenticationResults, set!.reportedResults, set!.reportedResultsPartial],
      [1, 'duplicate', 2, [], false], second);
    assert.equal(result.parts[0]!.ungrouped, 0, second);
  }
  // An unbalanced, unsupported or overlong first segment stays unreadable and ungrouped, and the review is partial.
  for (const second of [
    'ARC-Authentication-Results: i=1 (first hop; mx.relay.example; dmarc=fail',
    'ARC-Authentication-Results: i=1 "label"; mx.relay.example; dmarc=fail (unclosed comment',
    'ARC-Authentication-Results: i=1) ; mx.relay.example; dmarc=fail (unclosed comment',
    `ARC-Authentication-Results: i=1 (${'x'.repeat(64)}); mx.relay.example; dmarc=fail (unclosed comment`,
  ]) {
    const result = await read(second);
    const part = result.parts[0]!;
    assert.deepEqual([part.sets[0]!.state, part.sets[0]!.counts.authenticationResults, part.ungrouped, result.coverage],
      ['complete', 1, 1, 'partial'], second.slice(0, 60));
    assert.deepEqual(part.issues.map(item => item.issue), ['unreadable_tags'], second.slice(0, 60));
  }
  const serialised = JSON.stringify(await read('ARC-Authentication-Results: i=1 (first hop); mx.relay.example; dmarc=fail (unclosed comment'));
  for (const value of ['first hop', 'relay.example', 'unclosed', 'dmarc']) assert.ok(!serialised.includes(value), value);
});
