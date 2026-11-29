import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseFragment } from 'parse5';
import {
  brandFaviconSvg, brandLogoSvg, brandMarkSvg, brandTileSvg,
  BRAND_FAVICON_PRIMARY, BRAND_FAVICON_SECONDARY, BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY, BRAND_MARK_VIEWBOX,
} from '../frontend/src/lib/brand-identity.ts';

const coordinates = (path: string) => [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map(match => Number(match[0]));

test('static identity variants derive from the shared interface vectors without embedded resources', async () => {
  for (const [file, expected, geometry] of [
    ['favicon.svg', brandFaviconSvg(), [BRAND_FAVICON_PRIMARY, BRAND_FAVICON_SECONDARY]],
    ['logo.svg', brandLogoSvg(), [BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY]],
    ['logo-light.svg', brandLogoSvg(true), [BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY]],
  ] as const) {
    const svg = await readFile(new URL(`../frontend/static/${file}`, import.meta.url), 'utf8');
    assert.equal(svg, expected);
    for (const path of geometry) assert.ok(svg.includes(path));
    assert.doesNotMatch(svg, /<(?:image|script|foreignObject|style)\b|data:image|(?:xlink:)?href=|<!DOCTYPE|<!ENTITY|stroke/i);
  }
  for (const svg of [brandMarkSvg(), brandMarkSvg(true), brandTileSvg(), brandTileSvg(0, 0.68)]) {
    assert.ok(svg.includes(`d="${BRAND_MARK_PRIMARY}"`) && svg.includes(`d="${BRAND_MARK_SECONDARY}"`));
  }
  // The pixel-grid drawing stays inside its 16-unit tile, clear of the rounded corners' edge.
  for (const value of coordinates(BRAND_FAVICON_PRIMARY + BRAND_FAVICON_SECONDARY)) {
    assert.ok(value >= 1 && value <= 15, `favicon coordinate ${value}`);
  }
  const frame = coordinates(BRAND_MARK_VIEWBOX);
  for (const [index, value] of coordinates(BRAND_MARK_PRIMARY + BRAND_MARK_SECONDARY).entries()) {
    const axis = index % 2;
    assert.ok(value > frame[axis]! && value < frame[axis]! + frame[axis + 2]!, 'the full mark has clear space on all sides');
  }
  const component = await readFile(new URL('../frontend/src/lib/components/BrandMark.svelte', import.meta.url), 'utf8');
  assert.match(component, /from '#lib\/brand-identity\.ts'/);
  assert.match(component, /aria-hidden="true"/);
  assert.match(component, /focusable="false"/);
  assert.match(component, /fill:var\(--brand-mark-primary\)/);
  assert.match(component, /fill:var\(--brand-mark-secondary\)/);
  assert.doesNotMatch(component, /\{@html\}|<(?:image|foreignObject)\b/i);
});

test('the full-detail and pixel-grid drawings keep the cut parallel to the handle', () => {
  const points = (path: string) => {
    const values = coordinates(path);
    return Array.from({ length: values.length / 2 }, (_, index) => [values[index * 2]!, values[index * 2 + 1]!] as const);
  };
  const subpaths = (path: string) => path.split(/(?=M)/u).filter(Boolean);
  // Straight edges running at the handle's angle (55 degrees, either direction).
  const handleward = (part: string) => { const corners = points(part); return corners.filter(([x, y], index) => {
    const [nx, ny] = corners[(index + 1) % corners.length]!, length = Math.hypot(nx - x, ny - y);
    if (length < 0.5) return false;
    const angle = ((Math.atan2(ny - y, nx - x) * 180 / Math.PI) + 180) % 180;
    return Math.abs(angle - 55) < 0.6;
  }).length; };
  for (const [name, primary, secondary] of [['mark', BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY], ['favicon', BRAND_FAVICON_PRIMARY, BRAND_FAVICON_SECONDARY]] as const) {
    // The glint (primary) is one piece bounded by the cut where it crosses the outer and inner rings.
    assert.equal(subpaths(primary).length, 1, `${name} glint`);
    assert.ok(handleward(primary) >= 2, `${name} glint has its two cut edges at 55 degrees`);
    // The rest of the lens has the matching cut edges, and the handle's sides run at the same angle.
    const [body, grip] = subpaths(secondary);
    assert.ok(handleward(body!) >= 2, `${name} lens body has its cut edges at 55 degrees`);
    assert.ok(handleward(grip!) >= 2, `${name} handle sides run at 55 degrees`);
  }
});

test('the favicon contains complete native-size PNG entries and public surfaces retain accessible identity', async () => {
  const appHtml = await readFile(new URL('../frontend/src/app.html', import.meta.url), 'utf8');
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  const wordmark = await readFile(new URL('../frontend/src/lib/components/BrandWordmark.svelte', import.meta.url), 'utf8');
  const social = await readFile(new URL('../frontend/static/social-preview.svg', import.meta.url), 'utf8');
  const ico = await readFile(new URL('../frontend/static/favicon.ico', import.meta.url));
  assert.deepEqual([...ico.subarray(0, 6)], [0, 0, 1, 0, 4, 0]);
  let expectedOffset = 70;
  for (const [index, size] of [16, 32, 48, 64].entries()) {
    const offset = 6 + index * 16;
    assert.equal(ico[offset], size); assert.equal(ico[offset + 1], size);
    const bytes = ico.readUInt32LE(offset + 8), start = ico.readUInt32LE(offset + 12);
    assert.equal(start, expectedOffset); assert.ok(bytes > 24 && start + bytes <= ico.length);
    const png = ico.subarray(start, start + bytes);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), size); assert.equal(png.readUInt32BE(20), size);
    expectedOffset += bytes;
  }
  assert.equal(expectedOffset, ico.length);
  assert.match(appHtml, /<link rel="icon" href="\/favicon\.ico" sizes="16x16 32x32 48x48 64x64">/);
  assert.match(appHtml, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg"><link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/);
  const touch = await readFile(new URL('../frontend/static/apple-touch-icon.png', import.meta.url));
  assert.deepEqual([...touch.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(touch.readUInt32BE(16), 180); assert.equal(touch.readUInt32BE(20), 180);
  assert.match(wordmark, /class="sr-only">WHOISleuth<\/span>/);
  assert.match(wordmark, /from '#lib\/brand-identity\.ts'/);
  assert.match(wordmark, /fill:var\(--brand-mark-primary\)/);
  assert.match(wordmark, /aria-hidden="true" focusable="false"/);
  assert.match(social, /<image href="logo\.svg" x="70" y="58" width="310" height="60" \/>/);
  const head = appHtml.indexOf('%sveltekit.head%');
  const theme = appHtml.indexOf('<script src="/theme-init.js"></script>');
  assert.ok(head >= 0 && theme >= 0 && head < theme, 'the generated CSP policy precedes theme initialisation');
  const [readmeTitle] = parseFragment(readme.split('\n\n', 1)[0]!).childNodes;
  assert.ok(readmeTitle && 'tagName' in readmeTitle && readmeTitle.tagName === 'h1');
  const picture = readmeTitle.childNodes.find(node => 'tagName' in node && node.tagName === 'picture');
  assert.ok(picture && 'tagName' in picture);
  const dark = picture.childNodes.find(node => 'tagName' in node && node.tagName === 'source');
  const fallback = picture.childNodes.find(node => 'tagName' in node && node.tagName === 'img');
  assert.ok(dark && 'attrs' in dark && fallback && 'attrs' in fallback);
  assert.equal(dark.attrs.find(attr => attr.name === 'media')?.value, '(prefers-color-scheme: dark)');
  assert.equal(dark.attrs.find(attr => attr.name === 'srcset')?.value, 'frontend/static/logo.svg');
  assert.equal(fallback.attrs.find(attr => attr.name === 'src')?.value, 'frontend/static/logo-light.svg');
  assert.equal(fallback.attrs.find(attr => attr.name === 'alt')?.value, 'WHOISleuth');
});
