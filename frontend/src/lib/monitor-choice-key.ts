import { decodeBase64url, encodeBase64url } from '../../../lib/base64url.mts';
import { recordOrNull } from '../../../lib/json-record.mts';
import type { BrowserLocalDataCodec } from './browser-local-data-content.ts';

// A comparison note is matched with a random key in tab storage, so the downloaded file says nothing by itself. Each note has
// its own key for one hour. A new note, a discard or signing out removes it. Tab storage is not a boundary: a duplicated tab
// can start with a copy, which has the same expiry.
const ENTRY = 'whoisleuth:monitor-choice-key:v1';
const RECORD = Object.freeze({ collection: 'monitor-choice-key', id: 'key' });
const KEY_BYTES = 32;
const MAX_ENTRY_LENGTH = 1024;
export const MONITOR_CHOICE_LIFETIME_MS = 3_600_000;
const CLOCK_ALLOWANCE_MS = 60_000;
let clearings = 0;
type TabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** The unlocked codec of an encrypted workspace. Its passphrase is then needed before a note can be matched. */
type Sealed = NonNullable<BrowserLocalDataCodec['sealed']>;

/** True from the expiry, and when the clock is far enough behind the start to extend it. */
export function monitorChoiceEnded(
  expiresAt: number,
  now: number,
  startedAt = expiresAt - MONITOR_CHOICE_LIFETIME_MS,
): boolean {
  return !(expiresAt > now && startedAt <= now + CLOCK_ALLOWANCE_MS);
}

function remove(storage?: TabStorage): void {
  try {
    (storage ?? sessionStorage).removeItem(ENTRY);
  } catch {
    /* Without tab storage there is no key to remove. */
  }
}

/** The kept entry, whichever workspace made it. An ended, oversized or damaged one is removed as it is read. */
function readEntry(now: number, storage?: TabStorage) {
  let text: string | null = null;
  let fields: Record<string, unknown> | null = null;
  try {
    text = (storage ?? sessionStorage).getItem(ENTRY);
    if (text && text.length <= MAX_ENTRY_LENGTH) fields = recordOrNull(JSON.parse(text));
  } catch {
    /* Without readable tab storage there is no key. */
  }
  const expiresAt = typeof fields?.expiresAt === 'number' ? fields.expiresAt : null;
  const ended = expiresAt === null || monitorChoiceEnded(expiresAt, now);
  if (text !== null && ended) remove(storage);
  return fields && expiresAt !== null ? { fields, expiresAt, ended } : null;
}

/** When the key of this workspace ends, in milliseconds. One that ended is removed, and `now` is returned once for it. */
export function monitorChoiceKeyExpiry(
  workspaceId: string,
  now = Date.now(),
  storage?: TabStorage,
): number | null {
  const entry = readEntry(now, storage);
  if (entry?.fields.workspace !== workspaceId) return null;
  return entry.ended ? now : entry.expiresAt;
}

function importKey(bytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

export async function readMonitorChoiceKey(
  workspaceId: string,
  sealed: Promise<Sealed | null>,
  now = Date.now(),
  storage?: TabStorage,
): Promise<CryptoKey | null> {
  const codec = await sealed;
  const entry = readEntry(now, storage);
  if (!entry || entry.ended || entry.fields.workspace !== workspaceId) return null;
  const { key, lookupKey, payload } = entry.fields;
  try {
    if (!codec) return await importKey(decodeBase64url(key, KEY_BYTES, KEY_BYTES));
    if (typeof lookupKey !== 'string' || typeof payload !== 'string') return null;
    await codec.confirm({ ...RECORD, lookupKey });
    const { collection } = RECORD;
    return await importKey(
      await codec.open({ collection, lookupKey, payload, maximumBytes: KEY_BYTES }),
    );
  } catch {
    return null;
  }
}

/**
 * Keeps a new key in place of an earlier one. It rejects without keeping one when tab storage is unavailable, the encrypted
 * workspace is locked, or the page signs out in the meantime. `sealed` is a promise so that this whole wait is covered.
 */
export async function createMonitorChoiceKey(
  workspaceId: string,
  sealed: Promise<Sealed | null>,
  now = Date.now(),
  storage?: TabStorage,
): Promise<Readonly<{ key: CryptoKey; expiresAt: number }>> {
  const started = clearings;
  const expiresAt = now + MONITOR_CHOICE_LIFETIME_MS;
  const codec = await sealed;
  const bytes = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  const key = await importKey(bytes);
  const kept = codec ? await codec.seal({ ...RECORD, bytes }) : { key: encodeBase64url(bytes) };
  if (started !== clearings) throw new Error('This tab no longer keeps comparison notes.');
  (storage ?? sessionStorage).setItem(
    ENTRY,
    JSON.stringify({ workspace: workspaceId, expiresAt, ...kept }),
  );
  return { key, expiresAt };
}

/** Removes the key, and stops one that is still being prepared from being kept. */
export function clearMonitorChoiceKey(storage?: TabStorage): void {
  clearings += 1;
  remove(storage);
}
