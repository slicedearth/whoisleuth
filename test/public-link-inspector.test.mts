import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectPublicLinks, MAX_PUBLIC_LINK_TEXT_BYTES, MAX_PUBLIC_LINK_URL_BYTES, publicLinkParts, publicLinkScopeNote } from '../frontend/src/lib/analysis/public-link-inspector.ts';
import { MAX_EMBEDDED_LINK_DEPTH, MAX_INTAKE_LINKS } from '../packages/contracts/message-intake.mts';

test('public link review distinguishes supplied spelling, normalised host and displayed destination without collection', () => {
  const supplied = 'hxxps://EXAMPLE[.]COM/private?token=private-marker#local';
  const result = inspectPublicLinks('link', supplied, 'different.example');
  assert.equal(result.state, 'reviewed');
  if (result.state !== 'reviewed') return;
  assert.equal(supplied, 'hxxps://EXAMPLE[.]COM/private?token=private-marker#local');
  assert.equal(result.intake.links[0]?.hostname, 'example.com');
  assert.equal(result.intake.links[0]?.displayedHostname, 'different.example');
  assert.equal(result.intake.links[0]?.displayedDestination, 'different_host');
  assert.equal(result.intake.targets[0]?.exactUrl, 'https://example.com/private?token=private-marker#local');
  assert.ok(!JSON.stringify(result.intake.links).includes('private-marker'));
});

test('public link review preserves exact supported path punctuation and separate embedded link identity', () => {
  const direct = inspectPublicLinks('link', 'https://parent.example/report!');
  assert.equal(direct.state, 'reviewed');
  if (direct.state !== 'reviewed') return;
  assert.equal(direct.intake.targets[0]?.exactUrl, 'https://parent.example/report!');
  const nested = inspectPublicLinks('link', 'https://parent.example/?next=https%3A%2F%2Fchild.example%2Fprivate%3Ftoken%3Dchild-marker');
  assert.equal(nested.state, 'reviewed');
  if (nested.state !== 'reviewed') return;
  assert.deepEqual(nested.intake.links.map(link => [link.id, link.hostname, link.parentId]), [
    ['link-1', 'parent.example', null], ['link-2', 'child.example', 'link-1'],
  ]);
  assert.equal(nested.intake.targets[1]?.exactUrl, 'https://child.example/private?token=child-marker');
});

test('address parts retain only protocol and encoded path from the matching admitted target', () => {
  const result = inspectPublicLinks('link', 'hxxps://signin.example/a%2Fb//next/?next=http%3A%2F%2Fchild.example%2F%3Ftoken%3Dprivate-marker#private');
  assert.equal(result.state, 'reviewed');
  const [direct, nested] = result.intake.links;
  const [first, second] = result.intake.targets;
  assert.ok(direct && nested && first && second);
  assert.deepEqual(publicLinkParts(direct, first), { protocol: 'https:', path: '/a%2Fb//next/', pathLabel: '2 non-empty segments' });
  assert.deepEqual(publicLinkParts(nested, second), { protocol: 'http:', path: '/', pathLabel: '/ (root)' });
  assert.equal(publicLinkParts(nested, first), null);
  for (const exactUrl of ['http://signin.example/', 'https://elsewhere.example/', 'https://user@signin.example/', 'https://signin.example:8443/']) {
    assert.equal(publicLinkParts(direct, { ...first, exactUrl }), null);
  }
});

test('public link review rejects unsupported destinations through fixed non-sensitive explanations', () => {
  for (const input of ['https://private-user:private-password@target.example/', 'ftp://target.example/private-marker', 'https://127.0.0.1/', 'https://localhost/', 'https://target.example:8443/', 'javascript:private-marker', 'https://[::1]/']) {
    const result = inspectPublicLinks('link', input);
    assert.equal(result.state, 'reviewed');
    if (result.state !== 'reviewed') continue;
    assert.equal(result.intake.links.length, 0);
    assert.equal(result.intake.targets.length, 0);
    assert.equal(result.intake.rejected, 1);
    assert.ok(result.intake.limitations.length > 0);
    assert.doesNotMatch(JSON.stringify(result.intake), /private-(?:user|password|marker)/u);
  }
});

test('public input byte admission accepts its exact boundary and refuses multibyte overflow before parsing', () => {
  const prefix = 'https://boundary.example/?x=';
  const exact = prefix + 'a'.repeat(MAX_PUBLIC_LINK_URL_BYTES - prefix.length);
  const accepted = inspectPublicLinks('link', exact);
  assert.equal(accepted.state, 'reviewed');
  if (accepted.state === 'reviewed') assert.equal(accepted.intake.links.length, 1);
  assert.equal(inspectPublicLinks('link', exact + 'a').state, 'unavailable');
  assert.equal(inspectPublicLinks('link', 'é'.repeat(MAX_PUBLIC_LINK_URL_BYTES / 2 + 1)).state, 'unavailable');
  assert.equal(inspectPublicLinks('text', 'a'.repeat(MAX_PUBLIC_LINK_TEXT_BYTES)).state, 'reviewed');
  assert.equal(inspectPublicLinks('text', 'a'.repeat(MAX_PUBLIC_LINK_TEXT_BYTES + 1)).state, 'unavailable');
  assert.equal(inspectPublicLinks('link', 'https://target.example/', 'é'.repeat(MAX_PUBLIC_LINK_URL_BYTES / 2 + 1)).state, 'unavailable');
  assert.equal(inspectPublicLinks('text', '').state, 'unavailable');
});

test('pasted text uses existing prose cleanup and Unicode admission without retaining page markup', () => {
  const result = inspectPublicLinks('text', 'Supplied <script>private-marker</script> (https://example.com/path). https://b\u00fccher.example/');
  assert.equal(result.state, 'reviewed');
  if (result.state !== 'reviewed') return;
  assert.deepEqual(result.intake.targets.map(target => target.exactUrl), ['https://example.com/path', 'https://xn--bcher-kva.example/']);
  const retainedLinks = JSON.stringify(result.intake.links);
  assert.equal(retainedLinks.includes('<script>'), false);
  assert.equal(retainedLinks.includes('private-marker'), false);
});

test('a full link list says more may be left out, and a shorter one makes no such claim', () => {
  const review = (input: string) => {
    const result = inspectPublicLinks('text', input);
    assert.ok(result.state === 'reviewed');
    return result.intake;
  };
  const pasted = (count: number) => review(Array.from({ length: count }, (_, index) => `https://link-${index}.example/`).join('\n'));
  const cases: readonly (readonly [count: number, listed: number, bounded: boolean])[] = [
    [MAX_INTAKE_LINKS - 1, MAX_INTAKE_LINKS - 1, false],
    [MAX_INTAKE_LINKS, MAX_INTAKE_LINKS, true],
    [MAX_INTAKE_LINKS + 1, MAX_INTAKE_LINKS, true],
  ];
  for (const [count, listed, bounded] of cases) {
    const intake = pasted(count);
    assert.equal(intake.links.length, listed, String(count));
    assert.equal(intake.bounded, bounded, String(count));
    const note = publicLinkScopeNote(intake);
    if (!bounded) { assert.equal(note, null); continue; }
    // The same intake cannot tell an exact fit from an overflow, so neither may claim that something was missed.
    assert.match(note!, new RegExp(`up to ${MAX_INTAKE_LINKS} addresses.*may be left out`, 'u'), String(count));
    assert.doesNotMatch(note!, /only part/iu, String(count));
  }
  // A nested link past the depth limit really was left unexamined.
  let nested = 'https://notice.example/';
  for (let depth = 0; depth <= MAX_EMBEDDED_LINK_DEPTH; depth++) nested = `https://portal.example/?next=${encodeURIComponent(nested)}`;
  assert.match(publicLinkScopeNote(review(nested))!, /only part/iu);
  assert.match(publicLinkScopeNote(review('https://portal.example:8443/'))!, /excluded/iu);
});
