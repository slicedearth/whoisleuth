const TABLE = (() => {
  const table = new Uint32Array(8 * 256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) !== 0 ? 0xedb8_8320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  // Successive slices include the effect of each trailing zero byte.
  for (let index = 256; index < table.length; index++) {
    const prior = table[index - 256]!;
    table[index] = table[prior & 255]! ^ (prior >>> 8);
  }
  return table;
})();

/** Incremental ZIP/GZIP CRC state; initialise and finalise with 0xffffffff. */
export function updateCrc32(state: number, bytes: Uint8Array): number {
  let next = state >>> 0;
  let i = 0;
  if (bytes.length >= 8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (; i <= bytes.length - 8; i += 8) {
      const first = next ^ view.getUint32(i, true);
      const last = view.getUint32(i + 4, true);
      next = TABLE[1792 + (first & 255)]! ^ TABLE[1536 + (first >>> 8 & 255)]!
        ^ TABLE[1280 + (first >>> 16 & 255)]! ^ TABLE[1024 + (first >>> 24)]!
        ^ TABLE[768 + (last & 255)]! ^ TABLE[512 + (last >>> 8 & 255)]!
        ^ TABLE[256 + (last >>> 16 & 255)]! ^ TABLE[last >>> 24]!;
    }
  }
  for (; i < bytes.length; i++) next = TABLE[(next ^ bytes[i]!) & 255]! ^ (next >>> 8);
  return next >>> 0;
}
