import { decode, convertIndexedToRgb, hasPngSignature } from 'fast-png';
import { Unzlib } from 'fflate';
import { updateCrc32 } from '../interchange/crc32.mts';
import { readEvidenceImageDimensions } from './image-regions.mts';

/** Optional filter reconstruction only. Admission and inflation always stay here. */
export type TruecolourRows = (width: number, channels: 3 | 4) => {
  line: Uint8Array;
  reconstruct(first: boolean): boolean;
};

// A plain 8-bit truecolour image can be reconstructed during the bounded
// inflation pass. Each filter needs at most this line and the previous one.
const portableRows: TruecolourRows = (width, channels) => {
  const line = new Uint8Array(width * channels + 1);
  const row = line.subarray(1), above = new Uint8Array(row.length);
  return {
    line,
    reconstruct() {
      const filter = line[0]!;
      if (filter > 4) return false;
      if (filter !== 0) for (let i = 0; i < row.length; i++) {
        const left = i < channels ? 0 : row[i - channels]!;
        const up = above[i]!;
        let prediction: number;
        if (filter === 1) prediction = left;
        else if (filter === 2) prediction = up;
        else if (filter === 3) prediction = (left + up) >> 1;
        else {
          const corner = i < channels ? 0 : above[i - channels]!;
          const estimate = left + up - corner;
          const a = Math.abs(estimate - left), b = Math.abs(estimate - up), c = Math.abs(estimate - corner);
          prediction = a <= b && a <= c ? left : b <= c ? up : corner;
        }
        row[i] = row[i]! + prediction;
      }
      above.set(row);
      return true;
    },
  };
};

/** Admit PNG structure and inflated work before the image library allocates it. */
function preparePng(bytes: Uint8Array, rows: TruecolourRows) {
  if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || !hasPngSignature(bytes) || bytes.byteLength < 33) throw new TypeError('Select a valid PNG image.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') throw new TypeError('The PNG header is malformed.');
  const { width, height } = readEvidenceImageDimensions(view.getUint32(16), view.getUint32(20));
  if (bytes[24]! < 8 && bytes[28] !== 0) throw new TypeError('Convert this interlaced low-bit-depth PNG to a non-interlaced image before review.');
  const maximumInflatedBytes = width * height * 8 + height * 8 + 64;
  const colour = bytes[25]!;
  const truecolour = bytes[24] === 8 && (colour === 2 || colour === 6)
    && bytes[26] === 0 && bytes[27] === 0 && bytes[28] === 0;
  const rowChannels = colour === 2 ? 3 : 4;
  const stride = width * rowChannels + 1;
  let inflatedBytes = 0;
  let scan: ReturnType<TruecolourRows> | undefined, rgba: Uint8ClampedArray | undefined;
  function accept(chunk: Uint8Array) {
    inflatedBytes += chunk.byteLength;
    if (inflatedBytes > maximumInflatedBytes) throw new TypeError('The PNG exceeds its dimension-derived decompression bound.');
    if (scan && rgba) {
      let at = 0;
      while (at < chunk.length) {
        const start = inflatedBytes - chunk.length + at;
        const offset = start % stride;
        const count = Math.min(stride - offset, chunk.length - at);
        scan.line.set(chunk.subarray(at, at + count), offset);
        at += count;
        if (offset + count === stride) {
          const row = Math.floor(start / stride);
          if (row >= height || !scan.reconstruct(row === 0)) throw new TypeError('Invalid PNG scanline.');
          const target = row * width * 4;
          if (rowChannels === 4) rgba.set(scan.line.subarray(1), target);
          else {
            for (let i = 1, p = target; i < stride; i += 3, p += 4) {
              rgba[p] = scan.line[i]!;
              rgba[p + 1] = scan.line[i + 1]!;
              rgba[p + 2] = scan.line[i + 2]!;
              rgba[p + 3] = 255;
            }
          }
        }
      }
    }
  }
  // Keep contiguous pixel data together, regardless of how many IDAT chunks
  // carry it. At most the header, palette, transparency, data and trailer
  // can be separated by metadata; the row path needs no encoded copy.
  const selected: Uint8Array[] = [];
  let start = 0, omitted = 0, firstData = 0, endData = 0;
  let transparentRgb: Uint16Array | undefined;
  let offset = 8, ended = false, imageData = false, dataEnded = false, header = false, palette = false, transparency = false;
  while (offset < bytes.byteLength) {
    if (bytes.byteLength - offset < 12) throw new TypeError('The PNG contains a truncated chunk.');
    const length = view.getUint32(offset), end = offset + length + 12;
    if (end > bytes.byteLength) throw new TypeError('The PNG contains a truncated chunk.');
    const kind = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!/^[A-Za-z]{4}$/u.test(kind)) throw new TypeError('The PNG contains an invalid chunk type.');
    const crc = (updateCrc32(0xffff_ffff, bytes.subarray(offset + 4, end - 4)) ^ 0xffff_ffff) >>> 0;
    if (crc !== view.getUint32(end - 4)) throw new TypeError('The PNG chunk checksum does not match.');
    if (kind === 'acTL' || kind === 'fcTL' || kind === 'fdAT') throw new TypeError('Select a still PNG image; animated frames are not silently omitted.');
    let keep = true;
    if (kind === 'IHDR') {
      if (header || offset !== 8 || length !== 13) throw new TypeError('The PNG has conflicting headers.');
      header = true;
    } else if (kind === 'PLTE') {
      if (palette || imageData || transparency || colour === 0 || colour === 4 || !length || length > 768 || length % 3)
        throw new TypeError('The PNG palette is malformed.');
      palette = true;
      // In truecolour images this is a suggested palette, not pixel indices.
      keep = colour === 3;
    } else if (kind === 'tRNS') {
      if (transparency || imageData || length > 256
        || !(colour === 0 && length === 2 || colour === 2 && length === 6 || colour === 3 && palette))
        throw new TypeError('The PNG transparency data is malformed.');
      transparency = true;
      if (colour === 2) {
        // One transparent RGB colour, even for a one-pixel image. Compare the
        // native samples before converting 16-bit channels to display bytes.
        transparentRgb = Uint16Array.of(view.getUint16(offset + 8), view.getUint16(offset + 10), view.getUint16(offset + 12));
        keep = false;
      }
    } else if (kind === 'IDAT') {
      if (dataEnded) throw new TypeError('The PNG image-data chunks are not consecutive.');
      if (colour === 3 && !palette) throw new TypeError('The PNG palette is missing.');
      if (!imageData) firstData = offset;
      endData = end;
      imageData = true;
    } else if (kind === 'IEND') {
      if (length || !imageData || end !== bytes.byteLength) throw new TypeError('The PNG trailer is malformed.');
      ended = true;
    } else {
      if (kind[0] === kind[0]!.toUpperCase()) throw new TypeError('The PNG has an unsupported critical chunk.');
      keep = false;
    }
    if (imageData && kind !== 'IDAT') dataEnded = true;
    // Colour-profile and text metadata are irrelevant to QR pixel analysis and
    // may contain independent compressed payloads. Never decode those payloads.
    if (!keep) {
      if (offset > start) selected.push(bytes.subarray(start, offset));
      start = end;
      omitted += length + 12;
    }
    offset = end;
  }
  if (!ended) throw new TypeError('The PNG trailer is missing.');
  if (truecolour && !palette && !transparency) {
    scan = rows(width, rowChannels);
    if (scan.line.length !== stride) throw new TypeError('Invalid scanline width.');
    rgba = new Uint8ClampedArray(width * height * 4);
  }

  function finish() {
    if (truecolour && inflatedBytes !== stride * height) throw new TypeError('Invalid PNG scanline count.');
    if (rgba) return { width, height, pixels: rgba };
    let admitted = bytes;
    if (omitted) {
      selected.push(bytes.subarray(start));
      admitted = new Uint8Array(bytes.byteLength - omitted);
      let position = 0;
      for (const part of selected) { admitted.set(part, position); position += part.byteLength; }
    }
    let image = decode(admitted, { checkCrc: true });
    if (image.width !== width || image.height !== height) throw new TypeError('The decoded PNG dimensions changed.');
    if (image.depth < 8 && !image.palette && image.channels === 1) {
      const maximum = (1 << image.depth) - 1;
      // Use the library's packed-sample conversion for grayscale as well as
      // indexed images; a generated grayscale palette does not parse new bytes.
      image = { ...image, palette: Array.from({ length: maximum + 1 }, (_, value) => {
        const grey = Math.round(value * 255 / maximum);
        return [grey, grey, grey, image.transparency?.[0] === value ? 0 : 255];
      }) };
    }
    const indexed = Boolean(image.palette), samples = indexed ? convertIndexedToRgb(image) : image.data;
    const channels = indexed ? image.palette![0]!.length : image.channels;
    if (![1, 2, 3, 4].includes(channels) || samples.length !== width * height * channels) throw new TypeError('The PNG pixel layout is unsupported.');
    if (channels === 4 && image.depth === 8 && samples instanceof Uint8Array)
      return { width, height, pixels: new Uint8ClampedArray(samples) };
    const transparent = transparentRgb ?? image.transparency;
    const pixels = new Uint8ClampedArray(width * height * 4);
    const sample = (index: number) => image.depth === 16 && !indexed ? Math.round(samples[index]! / 257) : samples[index]!;
    for (let index = 0; index < width * height; index++) {
      const source = index * channels, target = index * 4;
      pixels[target] = sample(source);
      pixels[target + 1] = channels <= 2 ? sample(source) : sample(source + 1);
      pixels[target + 2] = channels <= 2 ? sample(source) : sample(source + 2);
      pixels[target + 3] = channels === 2 || channels === 4 ? sample(source + channels - 1) : 255;
      if (!indexed && transparent && samples[source] === transparent[0]
        && (channels === 1 || (channels === 3 && samples[source + 1] === transparent[1] && samples[source + 2] === transparent[2])))
        pixels[target + 3] = 0;
    }
    return { width, height, pixels };
  }
  return { parts: compressedParts(bytes, view, firstData, endData), accept, finish, simple: Boolean(rgba) };
}

// Feed at most 1 KiB of compressed input at a time, even on a native stream.
// Coalesce tiny consecutive IDATs so a fragmented image cannot demand a
// separate stream operation or allocation for each on-disk chunk.
function* compressedParts(bytes: Uint8Array, view: DataView, first: number, end: number) {
  const size = 1_024;
  let pending = new Uint8Array(size), used = 0;
  for (let offset = first; offset < end;) {
    const stop = offset + 8 + view.getUint32(offset);
    for (let pos = offset + 8; pos < stop;) {
      const count = Math.min(size - used, stop - pos);
      pending.set(bytes.subarray(pos, pos + count), used);
      used += count;
      pos += count;
      if (used === size) {
        yield pending;
        pending = new Uint8Array(size);
        used = 0;
      }
    }
    offset = stop + 4;
  }
  if (used) yield pending.subarray(0, used);
}

function inflatePng(image: ReturnType<typeof preparePng>) {
  const inflater = new Unzlib(image.accept);
  for (const part of image.parts) inflater.push(part, false);
  inflater.push(new Uint8Array(), true);
  return image.finish();
}

export function decodeEvidencePng(bytes: Uint8Array, rows: TruecolourRows = portableRows) {
  return inflatePng(preparePng(bytes, rows));
}

/** For a one-shot worker that owns the input until the decode settles. */
export async function decodeWorkerPng(bytes: Uint8Array, rows: TruecolourRows = portableRows) {
  const image = preparePng(bytes, rows);
  if (!image.simple || typeof DecompressionStream !== 'function') return inflatePng(image);
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      const part = image.parts.next();
      if (part.done) controller.close();
      else controller.enqueue(part.value);
    },
  });
  const reader = source.pipeThrough(new DecompressionStream('deflate')).getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return image.finish();
      image.accept(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
