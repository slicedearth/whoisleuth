import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Encoder, Byte } from '@nuintun/qrcode';
import { decode, encode } from 'fast-png';
import { zlibSync } from 'fflate';
import { reviewQrInput } from '../packages/investigation/qr-intake.mts';
import { decodeEvidencePng, decodeWorkerPng } from '../packages/evidence/png-pixels.mts';
import { loadRegionKernel } from '../frontend/src/lib/region-kernel.ts';
import { updateCrc32 } from '../packages/interchange/crc32.mts';
import { createDocumentIntake } from '../packages/investigation/document-intake.mts';
import { selectedQrFixture } from '../fixtures/selected-input-examples.mts';

function image(value: string, inverted = false) {
  const qr = new Encoder().encode(new Byte(value)), width = (qr.size + 8) * 4, data = new Uint8Array(width * width * 4);
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    const qx = Math.floor(x / 4) - 4, qy = Math.floor(y / 4) - 4;
    const black = qx >= 0 && qy >= 0 && qx < qr.size && qy < qr.size && Boolean(qr.get(qx, qy));
    const colour = black !== inverted ? 0 : 255, offset = (y * width + x) * 4;
    data.set([colour, colour, colour, 255], offset);
  }
  return encode({ width, height: width, data, channels: 4 });
}
const now = '2026-09-22T00:00:00Z';

function chunk(kind: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12), view = new DataView(bytes.buffer);
  view.setUint32(0, data.length); bytes.set(new TextEncoder().encode(kind), 4); bytes.set(data, 8);
  view.setUint32(bytes.length - 4, (updateCrc32(0xffff_ffff, bytes.subarray(4, -4)) ^ 0xffff_ffff) >>> 0);
  return bytes;
}
function png(header: Uint8Array, raw: Uint8Array) {
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array())];
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0)); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}

test('RGBA decoding respects input views and owns the returned pixel bytes', () => {
  const data = Uint8Array.of(3, 15, 33, 0, 197, 176, 5, 255);
  const encoded = encode({ width: 2, height: 1, data, channels: 4 });
  const buffer = new Uint8Array(encoded.length + 9);
  buffer.set(encoded, 5);
  const decoded = decodeEvidencePng(buffer.subarray(5, -4));
  buffer.fill(0);
  assert.deepEqual(decoded.pixels, new Uint8ClampedArray(data));
});

for (const channels of [3, 4] as const) test(`all five row filters preserve ${channels}-channel pixels and reject malformed data`, async () => {
  const { rows } = await loadRegionKernel();
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  const width = 421, height = 31;
  view.setUint32(0, width); view.setUint32(4, height);
  header.set([8, channels === 3 ? 2 : 6], 8);
  const stride = width * channels + 1;
  let seed = 7001;
  const raw = Uint8Array.from({ length: height * stride }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return i % stride ? seed >>> 24 : (i / stride) % 5;
  });
  for (let first = 0; first < 5; first++) {
    raw[0] = first;
    const data = png(header, raw);
    const independent = decode(data);
    const pixels = Uint8ClampedArray.from({ length: width * height * 4 }, (_, index) => {
      const component = index % 4;
      return component >= channels ? 255 : independent.data[Math.floor(index / 4) * channels + component]!;
    });
    for (const decoder of [undefined, rows]) {
      assert.deepEqual(decodeEvidencePng(data, decoder), { width, height, pixels });
      assert.deepEqual(await decodeWorkerPng(data, decoder), { width, height, pixels });
    }
  }
  const corrupt = png(header, raw);
  corrupt[corrupt.length - 1]! ^= 1;
  for (const data of [corrupt, png(header, raw.subarray(1)), png(header, new Uint8Array(raw.length + 1))]) {
    assert.throws(() => decodeEvidencePng(data));
    assert.throws(() => decodeEvidencePng(data, rows));
    await assert.rejects(decodeWorkerPng(data, rows));
  }
  raw[stride] = 5;
  assert.throws(() => decodeEvidencePng(png(header, raw), rows));
  await assert.rejects(decodeWorkerPng(png(header, raw), rows));
  assert.throws(() => decodeEvidencePng(png(header, raw)));
});

test('split image data keeps its pixels when metadata surrounds the stream', async () => {
  const { rows } = await loadRegionKernel();
  const original = encode({ width: 1, height: 1, channels: 4, data: Uint8Array.of(17, 3, 72, 208) });
  const header = original.subarray(0, 33);
  const end = original.subarray(-12);
  const note = chunk('tEXt', Uint8Array.of(120, 0, 49));
  const stream = zlibSync(Uint8Array.of(0, 17, 3, 72, 208));
  const first = chunk('IDAT', stream.subarray(0, 1)), last = chunk('IDAT', stream.subarray(1));
  const empty = chunk('IDAT', new Uint8Array());
  const split = Buffer.concat([header, note, note, first, ...Array(512).fill(empty), last, note, end]);
  for (const decoder of [undefined, rows]) {
    assert.deepEqual(decodeEvidencePng(split, decoder), decodeEvidencePng(original));
    for (const invalid of [
      [header, first, note, last, end],
      [header, header.subarray(8), first, last, end],
      [header, chunk('acTL', new Uint8Array(8)), first, last, end],
      [header, chunk('tRNS', Uint8Array.of(0, 0)), first, last, end],
      [header, first, last, end, note],
    ]) assert.throws(() => decodeEvidencePng(Buffer.concat(invalid), decoder));
  }
});

test('complex layouts keep the portable decoder and exact transparency', () => {
  const unexpected = (): never => { throw new Error('Unexpected truecolour filter path'); };
  const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const palette = chunk('PLTE', Uint8Array.of(3, 6, 9, 23, 29, 31));
  for (const [depth, colour, interlace, extra, scanline, pixel] of [
    [8, 3, 0, [palette, chunk('tRNS', Uint8Array.of(255, 64))], [1], [23, 29, 31, 64]],
    [8, 2, 0, [chunk('tRNS', Uint8Array.of(0, 3, 0, 6, 0, 9))], [3, 6, 9], [3, 6, 9, 0]],
    [8, 2, 0, [palette], [85, 72, 65], [85, 72, 65, 255]],
    [16, 2, 0, [chunk('tRNS', Uint8Array.of(3, 3, 6, 6, 9, 9))], [3, 4, 6, 6, 9, 9], [3, 6, 9, 255]],
    [16, 0, 0, [], [128, 128], [128, 128, 128, 255]],
    [8, 6, 1, [], [3, 6, 9, 254], [3, 6, 9, 254]],
  ] as const) {
    const header = chunk('IHDR', Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 1, depth, colour, 0, 0, interlace));
    const bytes = Buffer.concat([signature, header, ...extra,
      chunk('IDAT', zlibSync(Uint8Array.of(0, ...scanline))), chunk('IEND', new Uint8Array())]);
    assert.deepEqual([...decodeEvidencePng(bytes, unexpected).pixels], pixel);
  }
});

test('packed grayscale images preserve row padding and unsupported interlacing is explicit', () => {
  for (const depth of [1, 2, 4]) {
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, 3); view.setUint32(4, 2); header.set([depth, 0, 0, 0, 0], 8);
    const stride = Math.ceil(3 * depth / 8), raw = new Uint8Array((stride + 1) * 2);
    raw.set(new Uint8Array(stride).fill(255), stride + 2);
    const decoded = decodeEvidencePng(png(header, raw));
    assert.deepEqual([...decoded.pixels], [0,0,0,255, 0,0,0,255, 0,0,0,255, 255,255,255,255, 255,255,255,255, 255,255,255,255]);
    header[12] = 1;
    assert.throws(() => decodeEvidencePng(png(header, raw)), /interlaced low-bit-depth/u);
  }
});

test('PNG QR analysis decodes normal and inverted selected images without retaining private query values', async () => {
  for (const inverted of [false, true]) {
    const result = await reviewQrInput(image('https://qr.example/private?token=secret', inverted), now);
    assert.deepEqual(result.report.links.map(link => link.origin), ['https://qr.example']);
    assert.equal(result.report.source.kind, 'qr');
    assert.equal(result.report.coverage.reviewedParts, 1);
    assert.equal(JSON.stringify(result.report).includes('secret'), false);
    assert.match(result.targets[0]!.exactUrl, /token=secret/u);
  }
});

test('the selected-file worker path reviews a PNG without loading email parsers', () => {
  const dispatcher = new URL('../packages/investigation/selected-input-review.mts', import.meta.url);
  const entry = `
    import { readFileSync } from 'node:fs';
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      if (specifier === 'postal-mime' || specifier === 'parse5') throw new Error('An email parser was loaded for QR review.');
      return next(specifier, context);
    }});
    const { reviewSelectedInput } = await import(${JSON.stringify(dispatcher.href)});
    const { report } = await reviewSelectedInput(readFileSync(0), 'qr', ${JSON.stringify(now)});
    process.stdout.write(JSON.stringify(report));
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', entry], {
    input: selectedQrFixture(), encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).links.map((link: { origin: string }) => link.origin), ['https://document-qr.example']);
  assert.doesNotMatch(result.stdout, /private-value/u);
});

test('a decoded non-URL QR is not executed or reported as a collected target', async () => {
  const result = await reviewQrInput(image('WIFI:T:WPA;S:private-name;P:private-password;;'), now);
  assert.equal(result.report.coverage.reviewedParts, 1);
  assert.deepEqual(result.report.links, []);
  assert.equal(JSON.stringify(result.report).includes('private'), false);
  assert.equal(result.report.coverage.state, 'partial');
  assert.deepEqual(result.report.coverage.boundsReached, ['QR network settings were not interpreted (1).']);
});

test('embedded QR content and excluded document links retain the same coverage reasons', async () => {
  const selected = image('WIFI:T:WPA;S:private-name;P:private-password;;');
  const review = await createDocumentIntake(selected, 'pdf', now);
  await review.image(decodeEvidencePng(selected), 1);
  await review.destinations(['https://user:secret@example.test/private'], 1);
  const result = review.finish();
  assert.equal(result.report.coverage.state, 'partial');
  assert.equal(result.report.documentReview?.state, 'partial');
  assert.equal(result.report.coverage.rejectedLinks, 1);
  assert.deepEqual(result.report.documentReview?.notes, [
    'Links containing credentials were not reviewed (1).', 'QR network settings were not interpreted (1).',
  ]);
  assert.deepEqual(result.targets, []);
  assert.doesNotMatch(JSON.stringify(result), /secret|private/u);
});

test('blank, corrupt, oversized and truncated PNGs remain distinct from decoded QR content', async () => {
  const blank = encode({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(255), channels: 4 });
  assert.equal((await reviewQrInput(blank, now)).report.coverage.reviewedParts, 0);
  const corrupt = image('https://example.test'); corrupt[corrupt.length - 1]! ^= 1;
  await assert.rejects(reviewQrInput(corrupt, now), /checksum/u);
  await assert.rejects(reviewQrInput(blank.subarray(0, -8), now), /truncated/u);
  const oversized = blank.slice(); new DataView(oversized.buffer).setUint32(16, 100_000);
  assert.throws(() => decodeEvidencePng(oversized), /width/u);
});

test('PNG inflation cannot exceed its declared image dimensions', async () => {
  const header = new Uint8Array(13), hv = new DataView(header.buffer); hv.setUint32(0, 1); hv.setUint32(4, 1); header.set([8, 6, 0, 0, 0], 8);
  const bomb = png(header, new Uint8Array(1_000_000));
  assert.throws(() => decodeEvidencePng(bomb), /decompression bound/u);
  await assert.rejects(decodeWorkerPng(bomb), /decompression bound/u);
});

test('worker and synchronous decoding accept an image split across tiny and empty data chunks', async () => {
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, 3); view.setUint32(4, 1); header.set([8, 6], 8);
  const raw = Uint8Array.from({ length: 13 }, (_, index) => index);
  const original = png(header, raw);
  const split = Buffer.concat([
    original.subarray(0, 33),
    ...Array.from(zlibSync(raw), byte => chunk('IDAT', Uint8Array.of(byte))),
    chunk('IDAT', new Uint8Array()),
    original.subarray(-12),
  ]);
  const expected = decodeEvidencePng(original);
  assert.deepEqual(await decodeWorkerPng(split), expected);
  assert.deepEqual(decodeEvidencePng(split), expected);
});

test('workers may lack native inflation but cannot fall back after a stream failure', async t => {
  const bytes = encode({ width: 1, height: 1, data: Uint8Array.of(20, 40, 60, 255), channels: 4 });
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'DecompressionStream')!;
  t.after(() => { Object.defineProperty(globalThis, 'DecompressionStream', saved); });
  Object.defineProperty(globalThis, 'DecompressionStream', { configurable: true, value: undefined });
  assert.deepEqual(await decodeWorkerPng(bytes), decodeEvidencePng(bytes));

  const error = new Error('Decoder refused the stream');
  Object.defineProperty(globalThis, 'DecompressionStream', { configurable: true, value: class extends TransformStream {
    constructor() { super({ transform() { throw error; } }); }
  } });
  await assert.rejects(decodeWorkerPng(bytes), caught => caught === error);
});
