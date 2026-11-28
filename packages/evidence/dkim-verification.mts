import { scanBoundedJson } from '../analysis/bounded-json.mts';
import { isValidAsciiDomainName, isValidAsciiHostname, MAX_DOMAIN_NAME_LENGTH } from '../contracts/domain-name.mts';
import { DKIM_VERIFICATION_SCHEMA, DKIM_VERIFICATION_VERSION, MAX_DKIM_KEY_BYTES, MAX_DKIM_MESSAGE_BYTES, MAX_DKIM_SIGNATURES,
  type DkimCheck, type DkimScope, type DkimVerification } from '../contracts/dkim-verification.mts';
import { exact } from './artifact-structure.mts';
import { sha256ArtifactBytes } from './artifact-integrity.mts';
import { decodeCryptoBase64 } from './bounded-crypto-material.mts';

const MAX_HEADER_BYTES = 256 * 1024;
const MAX_HEADER_FIELDS = 2_048;
const MAX_SIGNED_FIELDS = 128;
type Header = { name: string; raw: string; position: number };
type Tag = { value: string; start: number; end: number };
type Canonicalization = 'simple' | 'relaxed';
class DkimInputError extends TypeError {}

function scopeFor(domain: unknown, selector: unknown): DkimScope | null {
  return isValidAsciiDomainName(domain) && isValidAsciiHostname(selector, { requireDot: false })
    && selector.length + '._domainkey.'.length + domain.length <= MAX_DOMAIN_NAME_LENGTH
    ? { signingDomain: domain.toLowerCase(), selector: selector.toLowerCase() } : null;
}
function readKey(text: string) {
  if (text.length > MAX_DKIM_KEY_BYTES || new TextEncoder().encode(text).length > MAX_DKIM_KEY_BYTES) throw new DkimInputError('The key declaration exceeds its byte limit.');
  scanBoundedJson(text);
  const value = exact(JSON.parse(text), ['signingDomain', 'selector', 'publicKeySpkiBase64'], 'Selected DKIM key');
  const scope = scopeFor(value.signingDomain, value.selector);
  if (!scope) throw new DkimInputError('Select the key’s exact signing domain and selector.');
  return { scope, spki: decodeCryptoBase64(value.publicKeySpkiBase64, 1_024, 'Public key SPKI') };
}
function binaryString(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 4096) parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 4096)));
  return parts.join('');
}
const FIELD_NAME = /^[!-9;-~]+$/u;
const trimWsp = (value: string) => value.replace(/^[ \t]+|[ \t]+$/gu, '');
function parseMessage(bytes: Uint8Array) {
  // Read at most the bounded header prefix. Do not decode MIME, re-encode
  // line endings, or interpret arbitrary message octets as Unicode.
  const prefix = binaryString(bytes.subarray(0, MAX_HEADER_BYTES + 4));
  const end = prefix.indexOf('\r\n\r\n');
  if (end <= 0 || end > MAX_HEADER_BYTES) throw new DkimInputError('Use an original message with a bounded CRLF header block.');
  const headerBlock = prefix.slice(0, end);
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|(?<!\r)\n|\r(?!\n)/u.test(headerBlock)) throw new DkimInputError('The message header has invalid controls or line endings.');
  const fields: Header[] = [];
  let parts: string[] = [], name = '';
  function complete() {
    if (!parts.length) return;
    if (fields.length === MAX_HEADER_FIELDS) throw new DkimInputError('The message has too many header fields.');
    fields.push({ name, raw: parts.join('\r\n'), position: fields.length + 1 });
  }
  for (const line of headerBlock.split('\r\n')) {
    if (/^[ \t]/u.test(line)) {
      if (!parts.length) throw new DkimInputError('The message begins with an invalid folded field.');
      parts.push(line);
      continue;
    }
    complete();
    const colon = line.indexOf(':');
    // RFC 5322 obsolete header syntax permits WSP before the colon.
    const field = colon > 0 ? line.slice(0, colon).replace(/[ \t]+$/u, '') : '';
    if (!FIELD_NAME.test(field)) throw new DkimInputError('The message contains an invalid field name.');
    name = field.toLowerCase(); parts = [line];
  }
  complete();
  return { fields, body: bytes.subarray(end + 4) };
}
function parseTags(raw: string) {
  if (raw.length > 16_384) throw new DkimInputError('The selected DKIM-Signature exceeds its byte bound.');
  const tags = new Map<string, Tag>();
  let offset = raw.indexOf(':') + 1;
  for (const clause of raw.slice(offset).split(';')) {
    const end = offset + clause.length;
    const match = /^[ \t\r\n]*([A-Za-z][A-Za-z0-9_]*)[ \t\r\n]*=/u.exec(clause);
    if (!match) {
      if (end !== raw.length || /[^ \t\r\n]/u.test(clause)) throw new DkimInputError('The selected signature contains a malformed tag.');
    } else {
      const start = offset + match[0].length, key = match[1]!;
      const value = trimWsp(raw.slice(start, end).replaceAll('\r\n', ''));
      if (!/^[ -~\t]*$/u.test(value) || tags.has(key) || tags.size === 32) throw new DkimInputError('The selected signature has invalid or repeated tags.');
      tags.set(key, { value, start, end });
    }
    offset = end + 1;
  }
  return tags;
}
function canonicalHeader(raw: string, mode: Canonicalization) {
  if (mode === 'simple') return raw;
  const colon = raw.indexOf(':');
  return trimWsp(raw.slice(0, colon)).toLowerCase() + ':' + trimWsp(raw.slice(colon + 1).replaceAll('\r\n', '').replace(/[ \t]+/gu, ' '));
}
function canonicalBody(body: Uint8Array, mode: Canonicalization): Uint8Array<ArrayBuffer> {
  // At most two appended octets, one bounded pass and no MIME or text decoding.
  const output = new Uint8Array(body.length + 2);
  let size = 0, lineStart = 0, lastContent = 0, pendingSpace = false;
  for (let offset = 0; offset <= body.length; offset++) {
    const octet = body[offset];
    if (octet === 10 || (octet === 13 && body[offset + 1] !== 10)) throw new DkimInputError('Use original CRLF message bytes, not a text conversion.');
    if (octet === 13 || octet === undefined) {
      if (size > lineStart) lastContent = size + 2;
      output[size++] = 13; output[size++] = 10;
      if (octet === 13) offset++;
      lineStart = size; pendingSpace = false;
    } else if (mode === 'relaxed' && (octet === 9 || octet === 32)) pendingSpace = true;
    else {
      if (pendingSpace) { output[size++] = 32; pendingSpace = false; }
      output[size++] = octet;
    }
  }
  return output.subarray(0, lastContent || (mode === 'simple' ? 2 : 0));
}

/** Compare original canonical bytes with an explicitly scoped, supplied public key. No DNS or policy verdict. */
export async function verifyDkimWithSelectedKey(bytes: Uint8Array, keyText: string, selectedIndex?: number): Promise<DkimVerification> {
  if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || !bytes.length || bytes.length > MAX_DKIM_MESSAGE_BYTES)
    throw new DkimInputError('Select one non-empty original EML of at most 16 MiB.');
  const unavailable: DkimVerification = {
    schema: DKIM_VERIFICATION_SCHEMA, schemaVersion: DKIM_VERIFICATION_VERSION,
    state: 'unavailable', reason: null, signatureCount: 0, signatureIndex: null,
    scope: null, messageDigestSha256: await sha256ArtifactBytes(bytes), signedHeaders: [], body: 'not_checked', headers: 'not_checked',
  };
  let result = unavailable;
  try {
    const original = parseMessage(bytes);
    const signatures = original.fields.filter(field => field.name === 'dkim-signature');
    result = { ...result, signatureCount: signatures.length };
    if (signatures.length > MAX_DKIM_SIGNATURES) throw new DkimInputError('The message exceeds the DKIM signature review bound.');
    if (!signatures.length) throw new DkimInputError('No outer DKIM-Signature header was found.');
    const signatureIndex = selectedIndex ?? (signatures.length === 1 ? 1 : 0);
    const field = signatures[signatureIndex - 1];
    if (!Number.isSafeInteger(signatureIndex) || !field) throw new DkimInputError('Select one DKIM signature by its ordinal, in header order.');
    result = { ...result, signatureIndex };
    const tags = parseTags(field.raw);
    const get = (key: string) => tags.get(key)?.value;
    if (get('v') !== '1' || tags.keys().next().value !== 'v' || get('a') !== 'rsa-sha256')
      throw new DkimInputError('Only version 1 RSA-SHA256 signatures are supported.');
    if (tags.has('l')) throw new DkimInputError('Partial-body signatures using l= are not checked.');
    const canonical = /^(simple|relaxed)(?:\/(simple|relaxed))?$/u.exec(get('c') ?? 'simple/simple');
    if (!canonical) throw new DkimInputError('Unsupported DKIM canonicalization.');
    const scope = scopeFor(get('d'), get('s'));
    if (!scope) throw new DkimInputError('The signature has no supported signing domain and selector.');
    result = { ...result, scope };
    const key = readKey(keyText);
    if (scope.signingDomain !== key.scope.signingDomain || scope.selector !== key.scope.selector)
      throw new DkimInputError('The selected key declaration is for a different signing domain or selector.');

    const names = (get('h') ?? '').split(':').map(name => trimWsp(name).toLowerCase());
    if (names.length > MAX_SIGNED_FIELDS || !names.every(name => FIELD_NAME.test(name)) || !names.includes('from')
      || original.fields.filter(header => header.name === 'from').length !== 1)
      throw new DkimInputError('The signature must cover an unambiguous From field and a bounded header list.');
    const buckets = new Map<string, Header[]>();
    for (const header of original.fields) {
      if (header === field) continue;
      const bucket = buckets.get(header.name);
      if (bucket) bucket.push(header); else buckets.set(header.name, [header]);
    }
    const covered = names.flatMap(name => buckets.get(name)?.pop() ?? []);
    result = { ...result, signedHeaders: covered.map(({ name, position }) => ({ name, position })) };
    const b = tags.get('b');
    if (!b || !get('bh')) throw new DkimInputError('The signature or body digest is missing.');
    const signature = decodeCryptoBase64(b.value.replace(/[ \t]/gu, ''), 512, 'Signature');
    const claimedBody = decodeCryptoBase64(get('bh')!.replace(/[ \t]/gu, ''), 32, 'Body digest');
    if (claimedBody.length !== 32) throw new DkimInputError('The body digest is not SHA-256.');
    let publicKey: CryptoKey;
    try { publicKey = await crypto.subtle.importKey('spki', key.spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']); }
    catch { throw new DkimInputError('The selected material is not a supported RSA public SPKI key.'); }
    const modulus = (publicKey.algorithm as RsaKeyAlgorithm).modulusLength;
    if (modulus < 1024 || modulus > 4096) throw new DkimInputError('Only RSA public keys from 1024 to 4096 bits are supported.');
    const bodyDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', canonicalBody(original.body, (canonical[2] ?? 'simple') as Canonicalization)));
    const body: DkimCheck = bodyDigest.every((value, index) => value === claimedBody[index]) ? 'match' : 'mismatch';
    const mode = canonical[1] as Canonicalization;
    const signed = covered.map(header => canonicalHeader(header.raw, mode) + '\r\n').join('')
      + canonicalHeader(field.raw.slice(0, b.start) + field.raw.slice(b.end), mode);
    const headers: DkimCheck = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, signature,
      Uint8Array.from(signed, character => character.charCodeAt(0))) ? 'match' : 'mismatch';
    return { ...result, body, headers, state: body === 'match' && headers === 'match' ? 'matches_supplied_key' : 'mismatch' };
  } catch (cause) {
    // Only module-owned fixed diagnostics; never echo message/key bytes, parser payloads or paths.
    return { ...result, reason: cause instanceof DkimInputError ? cause.message : 'Selected evidence is malformed or unsupported.' };
  }
}
