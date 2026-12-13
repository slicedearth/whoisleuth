// Runtime-neutral text primitives for bounded file and stream readers.

/**
 * Decode UTF-8 strictly, without replacement-character normalisation. The BOM
 * is deliberately retained so re-encoding the returned string preserves the
 * exact bytes used by artefact identity and manifest checks.
 */
export function decodeBoundedUtf8(bytes: Uint8Array, label = 'Input'): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe && !(bytes[2] === 0 && bytes[3] === 0))
      || (bytes[0] === 0xfe && bytes[1] === 0xff);
    const hint = utf16 ? ' The byte-order mark suggests UTF-16. Save a separate UTF-8 copy. For CLI exports, use --output where supported instead of shell redirection.' : '';
    throw new TypeError(`${label.trim().slice(0, 120) || 'Input'} must contain valid UTF-8 text.${hint}`);
  }
}

/**
 * The UTF-8 byte length of a string, counting a lone surrogate as the three
 * bytes of its replacement character. Counting stops once it passes `stopAfter`,
 * so an oversized string is rejected without a full scan.
 */
export function utf8ByteLength(text: string, stopAfter = Number.POSITIVE_INFINITY): number {
  let bytes = 0;
  for (let index = 0; index < text.length && bytes <= stopAfter; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}
