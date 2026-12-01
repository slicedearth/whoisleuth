import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectSelectedSvg, MAX_SVG_INTAKE_BYTES } from '../packages/investigation/svg-intake.mts';

const encode = (source: string) => new TextEncoder().encode(source);
const wrap = (source: string) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${source}</svg>`;

test('SVG review extracts only literal inert link declarations and source-qualified wording', async () => {
  const result = await inspectSelectedSvg(encode(wrap(`
    <a xlink:href="https://actual.example.test/private?secret=omit" onclick="fixture()"><text><tspan>displayed</tspan>.example.test</text></a>
    <text>Paste the command into the terminal</text>
    <script>placeholder</script><image href="https://image.example.test/pixel" />
    <a href="/relative"><text>Relative</text></a>
    <a href="https://first.example.test" xlink:href="https://second.example.test" />
    <defs><a href="https://defined.example.test" /></defs>
    <foreignObject><a href="https://nested.example.test" /></foreignObject>
  `)));
  assert.deepEqual(result.links, [{ origin: 'https://actual.example.test', hostname: 'actual.example.test',
    displayedHostname: 'displayed.example.test', comparison: 'different_host', hasPrivateLocation: true }]);
  assert.equal(result.omittedLinks, 4);
  assert.equal(result.dynamicMarkup, true);
  assert.equal(result.otherReferences, true);
  assert.ok(result.actionHints.includes('clipboard_instruction'));
  assert.doesNotMatch(JSON.stringify(result), /secret=omit|private\?|image\.example|relative|defined\.example|fixture\(\)/u);
});

test('reject document types and over-bound or malformed SVGs without a partial parse result', async () => {
  for (const bytes of [
    encode(`<!DOCTYPE svg>${wrap('<text>Fixture</text>')}`), encode(wrap('<g>')), encode('<svg></svg>'),
    encode(wrap(`${'<g>'.repeat(52)}${'</g>'.repeat(52)}`)), new Uint8Array(MAX_SVG_INTAKE_BYTES + 1),
  ]) await assert.rejects(inspectSelectedSvg(bytes));
});

test('unsupported and capped link declarations never choose a replacement or a truncated displayed hostname', async () => {
  const result = await inspectSelectedSvg(encode(wrap(`
    <a href="hxxps://defanged.example.test"/><a href="https://user:private@destination.example.test"/>
    <a href="https://destination.example.test"><text>label.example.test/${'a'.repeat(320)}</text></a>
    ${'<a href="https://literal.example.test"/>'.repeat(103)}
  `)));
  assert.equal(result.links.length, 100);
  assert.equal(result.links[0]?.displayedHostname, null);
  assert.equal(result.omittedLinks, 6);
});
