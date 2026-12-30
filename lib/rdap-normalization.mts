// Bounded normalization of untrusted RDAP response objects.

import net from 'node:net';

import { registryDateIso } from './registry-dates.mts';
import { resolveRegistrarIanaId } from './registrar-standing-contract.mts';
import type { AbuseContactHolder } from '../packages/evidence/registration-nameservers.mts';
import {
  MAX_RDAP_STATUSES,
  MAX_RDAP_REDACTIONS,
  type LooseRdapRecord,
  type NormalizedRdapDsData,
  type NormalizedRdapEvent,
  type NormalizedRdapRecord,
  type NormalizedRdapRecordFor,
  type NormalizedRdapRedaction,
  type NormalizedRdapTextBlock,
  type NormalizedRdapVariant,
  type RdapEntitySummary,
} from './rdap-types.mts';

type LooseRecord = LooseRdapRecord;
type EntitySummary = RdapEntitySummary;

const MAX_RDAP_ENTITIES = 100;
const MAX_RDAP_EVENTS = 100;
const MAX_RDAP_ENTITY_DEPTH = 6;
const MAX_ENTITIES_PER_ROLE = 5;
const MAX_VCARD_ENTRIES = 100;
const MAX_ENTITY_ROLES = 12;
const MAX_CONTACT_VALUES = 8;
// Scalars walked per vCard property, blanks included, before it is partial.
const MAX_CONTACT_SCALARS_PER_PROPERTY = 32;
const MAX_ENTITY_LINKS = 10;
const MAX_RDAP_LINKS = 20;
const MAX_RDAP_VARIANT_GROUPS = 20;
const MAX_RDAP_VARIANT_NAMES = 50;
const MAX_RDAP_SERVER_TRUNCATION_REASONS = 8;
const RDAP_SERVER_TRUNCATION_TYPES = new Set([
  'result set truncated due to authorization',
  'result set truncated due to excessive load',
  'result set truncated due to unexplainable reasons',
  'object truncated due to authorization',
  'object truncated due to excessive load',
  'object truncated due to unexplainable reasons',
  // RFC 9083 erratum 7986 corrects this registered value to singular.
  'object truncated due to unexplainable reason',
]);
const RDAP_CONTACT_ROLES = new Set([
  'registrar', 'registrant', 'administrative', 'technical', 'billing', 'abuse', 'noc',
  'reseller', 'sponsor', 'proxy', 'notifications',
]);
// Roles that name a party to the registration. The others only say what a contact does.
const RDAP_PARTY_ROLES = new Set(['registrar', 'registrant', 'reseller', 'sponsor', 'proxy']);

// ---------------------------------------------------------------------------
// RDAP response parsing (turns the raw JSON into a readable summary)
// ---------------------------------------------------------------------------

function boundedString(value: unknown, maxLength: number, { lower = false }: { lower?: boolean } = {}): string | null {
  if (typeof value !== 'string' || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  return lower ? normalized.toLowerCase() : normalized;
}

function boundedInteger(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max
    ? value as number
    : null;
}

function truncatedText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength).trim() || null;
}

function flattenScalarValuesWithCompleteness(
  value: unknown,
  maxValues = 32,
): { values: string[]; truncated: boolean } {
  const output: string[] = [];
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let visited = 0;
  let truncated = false;
  while (stack.length && output.length < maxValues && visited < 128) {
    const current = stack.pop();
    if (!current) continue;
    visited += 1;
    if (Array.isArray(current.value)) {
      if (current.depth >= MAX_RDAP_ENTITY_DEPTH) {
        if (current.value.length > 0) truncated = true;
        continue;
      }
      if (current.value.length > maxValues) truncated = true;
      for (let i = Math.min(current.value.length, maxValues) - 1; i >= 0; i -= 1) {
        stack.push({ value: current.value[i], depth: current.depth + 1 });
      }
    } else if (typeof current.value === 'string') {
      output.push(current.value);
    } else if (typeof current.value === 'number' && Number.isFinite(current.value)) {
      output.push(String(current.value));
    } else {
      truncated = true;
    }
  }
  if (stack.length > 0) truncated = true;
  return { values: output, truncated };
}

function flattenScalarValues(value: unknown, maxValues = 32): string[] {
  return flattenScalarValuesWithCompleteness(value, maxValues).values;
}

function vcardRawValues(vcardArray: unknown, field: string): unknown[] {
  if (!Array.isArray(vcardArray) || !Array.isArray(vcardArray[1])) return [];
  return vcardArray[1]
    .slice(0, MAX_VCARD_ENTRIES)
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].toLowerCase() === field)
    .map((entry) => entry[3]);
}

// A blank value inside the field bound publishes nothing (vCard requires an
// fn property, so role contacts often carry an empty one). An overlong or
// control-character value is not blank: it is supplied input that cannot be
// retained.
function blankContactValue(value: string, maxLength: number): boolean {
  return value.length <= maxLength && !/[\u0000-\u001f\u007f]/u.test(value) && value.trim() === '';
}

// One bounded walk decides both which contact values are retained and whether
// any supplied value was dropped, so retention and completeness cannot
// disagree. Blank placeholders neither consume the retention budget nor count
// as omitted evidence; every other dropped value marks the field truncated.
function scanContactValues(
  vcardArray: unknown,
  field: string,
  maxLength: number,
  { lower = false }: { lower?: boolean } = {},
): { values: string[]; truncated: boolean } {
  const values: string[] = [];
  const seen = new Set<string>();
  let truncated = false;
  for (const raw of vcardRawValues(vcardArray, field)) {
    const flattened = flattenScalarValuesWithCompleteness(raw, MAX_CONTACT_SCALARS_PER_PROPERTY);
    if (flattened.truncated) truncated = true;
    for (const scalar of flattened.values) {
      if (blankContactValue(scalar, maxLength)) continue;
      const normalized = boundedString(scalar, maxLength, { lower });
      if (!normalized) {
        truncated = true;
        continue;
      }
      const key = normalized.toLowerCase();
      if (seen.has(key)) continue;
      if (values.length >= MAX_CONTACT_VALUES) {
        truncated = true;
        continue;
      }
      seen.add(key);
      values.push(normalized);
    }
  }
  return { values, truncated };
}

function normalizeContactValues(
  vcardArray: unknown,
  field: string,
  maxLength: number,
  options: { lower?: boolean } = {},
): string[] {
  return scanContactValues(vcardArray, field, maxLength, options).values;
}

function normalizeAddresses(vcardArray: unknown): string[] {
  const addresses: string[] = [];
  const seen = new Set<string>();
  for (const raw of vcardRawValues(vcardArray, 'adr')) {
    const parts = flattenScalarValues(raw, 32)
      .map((part) => boundedString(part, 300))
      .filter(Boolean);
    const address = boundedString(parts.join(', '), 1000);
    if (!address || seen.has(address.toLowerCase())) continue;
    seen.add(address.toLowerCase());
    addresses.push(address);
    if (addresses.length >= MAX_CONTACT_VALUES) break;
  }
  return addresses;
}

function contactValuesTruncated(vcardArray: unknown): boolean {
  const scalarFields = [
    { field: 'fn', maxLength: 300, lower: false },
    { field: 'org', maxLength: 300, lower: false },
    { field: 'email', maxLength: 320, lower: true },
    { field: 'tel', maxLength: 100, lower: false },
  ];
  for (const { field, maxLength, lower } of scalarFields) {
    if (scanContactValues(vcardArray, field, maxLength, { lower }).truncated) return true;
  }
  const addressValues = vcardRawValues(vcardArray, 'adr');
  if (addressValues.length > MAX_CONTACT_VALUES) return true;
  for (const raw of addressValues) {
    const flattened = flattenScalarValuesWithCompleteness(raw, 33);
    if (flattened.truncated || flattened.values.length > 32) return true;
    const parts = flattened.values.map((part) => boundedString(part, 300));
    const rejectedNonBlankPart = parts.some((part, index) => {
      if (part !== null) return false;
      const rawPart = flattened.values[index] ?? '';
      return rawPart.length > 300 || /[\u0000-\u001f\u007f]/u.test(rawPart) || rawPart.trim() !== '';
    });
    const retainedParts = parts.filter((part): part is string => part !== null);
    // Empty structured components publish no address; they are not omitted
    // evidence. Supplied non-blank values still pass every validation bound.
    if (rejectedNonBlankPart
      || (retainedParts.length > 0 && boundedString(retainedParts.join(', '), 1000) === null)) return true;
  }
  return false;
}

function malformedVcardEvidence(vcardArray: unknown): boolean {
  if (vcardArray === undefined) return false;
  if (!Array.isArray(vcardArray)
    || String(vcardArray[0]).toLowerCase() !== 'vcard'
    || !Array.isArray(vcardArray[1])) return true;
  const entries = vcardArray[1];
  if (entries.length > MAX_VCARD_ENTRIES) return true;
  return entries.slice(0, MAX_VCARD_ENTRIES).some((entry) => (
    !Array.isArray(entry)
    || entry.length < 4
    || typeof entry[0] !== 'string'
    || !entry[0].trim()
  ));
}

// JSContact (draft-ietf-regext-rdap-jscontact): an entity's "jscontact_card" member carries one Card. Only the
// properties the RDAP profile defines are read, with the same bounds as jCard; other properties and localizations
// are not retained. A card that is not a version 2.0 Card is malformed, not empty.
const MAX_JSCONTACT_MAP_ENTRIES = 32;
type ContactValues = { names: string[]; organizations: string[]; emails: string[]; phones: string[]; addresses: string[]; truncated: boolean };

function jscontactEntries(value: unknown, state: { truncated: boolean }): LooseRecord[] {
  if (value === undefined) return [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) { state.truncated = true; return []; }
  const entries = Object.values(value as LooseRecord);
  if (entries.length > MAX_JSCONTACT_MAP_ENTRIES) state.truncated = true;
  return entries.slice(0, MAX_JSCONTACT_MAP_ENTRIES).filter((entry): entry is LooseRecord => {
    const valid = Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry);
    if (!valid) state.truncated = true;
    return valid;
  });
}

function collectContactValues(raw: readonly unknown[], maxLength: number, state: { truncated: boolean }, lower = false): string[] {
  const values: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    if (value === undefined) continue;
    if (typeof value === 'string' && blankContactValue(value, maxLength)) continue;
    const normalized = boundedString(value, maxLength, { lower });
    if (!normalized) { state.truncated = true; continue; }
    if (seen.has(normalized.toLowerCase())) continue;
    if (values.length >= MAX_CONTACT_VALUES) { state.truncated = true; continue; }
    seen.add(normalized.toLowerCase());
    values.push(normalized);
  }
  return values;
}

function jscontactComponentText(components: unknown, state: { truncated: boolean }): string | undefined {
  if (components === undefined) return undefined;
  if (!Array.isArray(components)) { state.truncated = true; return undefined; }
  if (components.length > MAX_CONTACT_SCALARS_PER_PROPERTY) state.truncated = true;
  const parts: string[] = [];
  for (const component of components.slice(0, MAX_CONTACT_SCALARS_PER_PROPERTY)) {
    const value = component && typeof component === 'object' && !Array.isArray(component) ? (component as LooseRecord).value : undefined;
    const part = boundedString(value, 300);
    if (part) parts.push(part);
    else if (typeof value !== 'string' || value.trim()) state.truncated = true;
  }
  return parts.length ? parts.join(' ') : undefined;
}

function jscontactValues(card: unknown): ContactValues & { malformed: boolean } {
  const empty = { names: [], organizations: [], emails: [], phones: [], addresses: [], truncated: true, malformed: true };
  if (!card || typeof card !== 'object' || Array.isArray(card)) return empty;
  const record = card as LooseRecord;
  if (record.version !== '2.0' || (record['@type'] !== undefined && record['@type'] !== 'Card')) return empty;
  const state = { truncated: false };
  const name = record.name;
  let nameValue: unknown;
  if (name !== undefined) {
    if (!name || typeof name !== 'object' || Array.isArray(name)) state.truncated = true;
    else nameValue = (name as LooseRecord).full ?? jscontactComponentText((name as LooseRecord).components, state);
  }
  const addressValues = jscontactEntries(record.addresses, state).map((address) => {
    if (address.full !== undefined) return address.full;
    const text = jscontactComponentText(address.components, state);
    const country = boundedString(address.countryCode, 8);
    return [text, country].filter(Boolean).join(', ') || undefined;
  });
  return {
    names: collectContactValues([nameValue], 300, state),
    organizations: collectContactValues(jscontactEntries(record.organizations, state).map((entry) => entry.name), 300, state),
    emails: collectContactValues(jscontactEntries(record.emails, state).map((entry) => entry.address), 320, state, true),
    phones: collectContactValues(jscontactEntries(record.phones, state).map((entry) => entry.number), 100, state),
    addresses: collectContactValues(addressValues, 1000, state),
    truncated: state.truncated,
    malformed: false,
  };
}

function jcardValues(vcardArray: unknown): ContactValues {
  return {
    names: normalizeContactValues(vcardArray, 'fn', 300),
    organizations: normalizeContactValues(vcardArray, 'org', 300),
    emails: normalizeContactValues(vcardArray, 'email', 320, { lower: true }),
    phones: normalizeContactValues(vcardArray, 'tel', 100),
    addresses: normalizeAddresses(vcardArray),
    truncated: (Array.isArray(vcardArray) && Array.isArray(vcardArray[1]) && vcardArray[1].length > MAX_VCARD_ENTRIES)
      || malformedVcardEvidence(vcardArray) || contactValuesTruncated(vcardArray),
  };
}

function normalizeLinks(links: unknown, maxLinks = MAX_RDAP_LINKS) {
  const normalized: Array<{ rel: string | null; href: string; type: string | null; title: string | null }> = [];
  if (links === undefined) return { items: normalized, truncated: false };
  if (!Array.isArray(links)) return { items: normalized, truncated: true };
  let truncated = links.length > 100 || links.length > maxLinks;
  for (const linkValue of links.slice(0, 100)) {
    if (!linkValue || typeof linkValue !== 'object' || Array.isArray(linkValue)) {
      truncated = true;
      continue;
    }
    const link = linkValue as LooseRecord;
    const href = boundedString(link.href, 2048);
    if (!href) {
      truncated = true;
      continue;
    }
    try {
      const parsed = new URL(href);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        truncated = true;
        continue;
      }
    } catch {
      truncated = true;
      continue;
    }
    const rel = boundedString(link.rel, 100, { lower: true });
    const type = boundedString(link.type, 160, { lower: true });
    const title = boundedString(link.title, 300);
    if (link.rel !== undefined && !rel
      || link.type !== undefined && !type
      || link.title !== undefined && !title) truncated = true;
    normalized.push({
      rel,
      href,
      type,
      title,
    });
    if (normalized.length >= maxLinks) break;
  }
  return { items: normalized, truncated };
}

function normalizePublicIds(publicIds: unknown) {
  const normalized: Array<{ type: string; identifier: string }> = [];
  if (publicIds === undefined) return { items: normalized, truncated: false };
  if (!Array.isArray(publicIds)) return { items: normalized, truncated: true };
  let truncated = publicIds.length > 100 || publicIds.length > 20;
  for (const itemValue of publicIds.slice(0, 100)) {
    if (!itemValue || typeof itemValue !== 'object' || Array.isArray(itemValue)) {
      truncated = true;
      continue;
    }
    const item = itemValue as LooseRecord;
    const type = boundedString(item.type, 160);
    const identifier = boundedString(item.identifier, 300);
    if (!type || !identifier) {
      truncated = true;
      continue;
    }
    normalized.push({ type, identifier });
    if (normalized.length >= 20) break;
  }
  return { items: normalized, truncated };
}

function normalizeStringList(
  value: unknown,
  maxItems: number,
  maxLength: number,
  { lower = false }: { lower?: boolean } = {},
): { items: string[]; truncated: boolean } {
  if (value === undefined) return { items: [], truncated: false };
  if (!Array.isArray(value)) return { items: [], truncated: true };
  const output: string[] = [];
  const seen = new Set<string>();
  const inspectionLimit = Math.max(maxItems * 4, maxItems);
  let truncated = value.length > inspectionLimit;
  for (const item of value.slice(0, inspectionLimit)) {
    const normalized = boundedString(item, maxLength, { lower });
    if (!normalized) {
      truncated = true;
      continue;
    }
    if (seen.has(normalized.toLowerCase())) continue;
    seen.add(normalized.toLowerCase());
    if (output.length < maxItems) output.push(normalized);
    else truncated = true;
  }
  return { items: output, truncated };
}

function redactionLabel(value: unknown): string | null {
  if (typeof value === 'string') return boundedString(value, 300);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as LooseRecord;
  return boundedString(record.type, 160) || boundedString(record.description, 300);
}

function suppliedBoundedStringRejected(
  record: LooseRecord,
  field: string,
  maxLength: number,
  options: { lower?: boolean } = {},
): boolean {
  return Object.hasOwn(record, field) && boundedString(record[field], maxLength, options) === null;
}

function redactionLabelHasRejectedContent(value: unknown): boolean {
  if (typeof value === 'string') return boundedString(value, 300) === null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return true;
  const label = value as LooseRecord;
  const hasType = Object.hasOwn(label, 'type');
  const hasDescription = Object.hasOwn(label, 'description');
  return (!hasType && !hasDescription)
    || (hasType && boundedString(label.type, 160) === null)
    || (hasDescription && boundedString(label.description, 300) === null);
}

function normalizeRedactions(redacted: unknown) {
  if (redacted === undefined) return { redactions: [], redactionsTruncated: false };
  if (!Array.isArray(redacted)) return { redactions: [], redactionsTruncated: true };
  const redactions: NormalizedRdapRedaction[] = [];
  const candidates = redacted.slice(0, MAX_RDAP_REDACTIONS * 2);
  let stoppedAt = candidates.length;
  let truncated = redacted.length > candidates.length;
  for (let index = 0; index < candidates.length; index += 1) {
    const itemValue = candidates[index];
    if (!itemValue || typeof itemValue !== 'object' || Array.isArray(itemValue)) {
      truncated = true;
      continue;
    }
    const item = itemValue as LooseRecord;
    const entry = {
      name: redactionLabel(item.name),
      reason: redactionLabel(item.reason),
      method: boundedString(item.method, 80, { lower: true }),
      pathLanguage: boundedString(item.pathLang, 80, { lower: true }),
      prePath: boundedString(item.prePath, 512),
      postPath: boundedString(item.postPath, 512),
      replacementPath: boundedString(item.replacementPath, 512),
    };
    if (Object.hasOwn(item, 'name') && redactionLabelHasRejectedContent(item.name)
      || Object.hasOwn(item, 'reason') && redactionLabelHasRejectedContent(item.reason)
      || suppliedBoundedStringRejected(item, 'method', 80, { lower: true })
      || suppliedBoundedStringRejected(item, 'pathLang', 80, { lower: true })
      || suppliedBoundedStringRejected(item, 'prePath', 512)
      || suppliedBoundedStringRejected(item, 'postPath', 512)
      || suppliedBoundedStringRejected(item, 'replacementPath', 512)) {
      truncated = true;
    }
    if (!Object.values(entry).some(Boolean)) {
      truncated = true;
      continue;
    }
    redactions.push(entry);
    if (redactions.length >= MAX_RDAP_REDACTIONS) {
      stoppedAt = index + 1;
      break;
    }
  }
  return {
    redactions,
    redactionsTruncated: truncated || stoppedAt < redacted.length,
  };
}

function normalizeDomainVariants(value: unknown) {
  if (value === undefined) return { variants: [], variantsTruncated: false };
  if (!Array.isArray(value)) return { variants: [], variantsTruncated: true };
  const variants: NormalizedRdapVariant[] = [];
  let truncated = value.length > MAX_RDAP_VARIANT_GROUPS;
  for (const groupValue of value.slice(0, MAX_RDAP_VARIANT_GROUPS)) {
    if (!groupValue || typeof groupValue !== 'object' || Array.isArray(groupValue)) {
      truncated = true;
      continue;
    }
    const group = groupValue as LooseRecord;
    const sourceNames = Array.isArray(group.variantNames) ? group.variantNames : [];
    if (group.variantNames !== undefined && !Array.isArray(group.variantNames)) truncated = true;
    const variantNames: Array<{ ldhName: string | null; unicodeName: string | null }> = [];
    for (const nameValue of sourceNames.slice(0, MAX_RDAP_VARIANT_NAMES * 2)) {
      if (!nameValue || typeof nameValue !== 'object' || Array.isArray(nameValue)) {
        truncated = true;
        continue;
      }
      const name = nameValue as LooseRecord;
      const ldhName = boundedString(name.ldhName, 253);
      const unicodeName = boundedString(name.unicodeName, 253);
      if (suppliedBoundedStringRejected(name, 'ldhName', 253)
        || suppliedBoundedStringRejected(name, 'unicodeName', 253)) truncated = true;
      if (!ldhName && !unicodeName) {
        truncated = true;
        continue;
      }
      variantNames.push({ ldhName, unicodeName });
      if (variantNames.length >= MAX_RDAP_VARIANT_NAMES) break;
    }
    if (sourceNames.length > MAX_RDAP_VARIANT_NAMES) truncated = true;
    const relationInfo = normalizeStringList(group.relation, 20, 100, { lower: true });
    if (relationInfo.truncated) truncated = true;
    const relation = relationInfo.items;
    const idnTable = boundedString(group.idnTable, 300);
    if (group.idnTable !== undefined && !idnTable) truncated = true;
    if (!variantNames.length && !relation.length && !idnTable) {
      truncated = true;
      continue;
    }
    variants.push({ relation, idnTable, variantNames });
  }
  return { variants, variantsTruncated: truncated };
}

function textWouldTruncate(value: unknown, maxLength: number): boolean {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return false;
  return value.replace(/\s+/g, ' ').trim().length > maxLength;
}

function summarizeTextBlocks(blocks: unknown) {
  const output: NormalizedRdapTextBlock[] = [];
  if (blocks === undefined) return { items: output, truncated: false };
  if (!Array.isArray(blocks)) return { items: output, truncated: true };
  let truncated = blocks.length > 50;
  for (const blockValue of blocks.slice(0, 50)) {
    if (!blockValue || typeof blockValue !== 'object' || Array.isArray(blockValue)) {
      truncated = true;
      continue;
    }
    const block = blockValue as LooseRecord;
    const descriptions: string[] = [];
    const sourceDescriptions = Array.isArray(block.description) ? block.description : [];
    if (!Array.isArray(block.description)) truncated = true;
    if (sourceDescriptions.length > 20) truncated = true;
    for (const text of sourceDescriptions.slice(0, 20)) {
      if (textWouldTruncate(text, 800)) truncated = true;
      const description = truncatedText(text, 800);
      if (!description) {
        truncated = true;
        continue;
      }
      if (descriptions.length < 6) descriptions.push(description);
      else truncated = true;
    }
    if (!descriptions.length) {
      truncated = true;
      continue;
    }
    if (textWouldTruncate(block.title, 160)) truncated = true;
    const title = truncatedText(block.title, 160);
    const type = boundedString(block.type, 160, { lower: true });
    if (block.title !== undefined && !title || block.type !== undefined && !type) truncated = true;
    const item = {
      title: title || 'Notice',
      type,
      descriptions,
    };
    if (output.length < 12) output.push(item);
    else truncated = true;
  }
  return { items: output, truncated };
}

function normalizeServerTruncationType(value: unknown): string | null {
  const type = boundedString(value, 160, { lower: true });
  return type && RDAP_SERVER_TRUNCATION_TYPES.has(type) ? type : null;
}

function summarizeServerTruncation(...groups: unknown[]): string[] {
  const reasons = new Set<string>();
  for (const blocks of groups) {
    if (!Array.isArray(blocks)) continue;
    // Match the same bounded source window used by the text-block normalizer.
    // If a server publishes more blocks, noticesTruncated/remarksTruncated
    // separately disclose that the local inspection window was exceeded.
    for (const blockValue of blocks.slice(0, 50)) {
      if (!blockValue || typeof blockValue !== 'object' || Array.isArray(blockValue)) continue;
      const type = normalizeServerTruncationType((blockValue as LooseRecord).type);
      if (!type) continue;
      reasons.add(type);
      if (reasons.size >= MAX_RDAP_SERVER_TRUNCATION_REASONS) break;
    }
    if (reasons.size >= MAX_RDAP_SERVER_TRUNCATION_REASONS) break;
  }
  return [...reasons].sort();
}

function boundedEventString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string' || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value.trim() || null;
}

function normalizedEventInventory(value: unknown): { items: NormalizedRdapEvent[]; truncated: boolean } {
  if (!Array.isArray(value)) return { items: [], truncated: value !== undefined };
  let truncated = value.length > MAX_RDAP_EVENTS;
  const items: NormalizedRdapEvent[] = [];
  for (const event of value.slice(0, MAX_RDAP_EVENTS)) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      truncated = true;
      continue;
    }
    const record = event as LooseRecord;
    const action = boundedEventString(record.eventAction, 100)?.toLowerCase().replace(/\s+/g, ' ') || null;
    const date = boundedEventString(record.eventDate, 64);
    const actor = boundedEventString(record.eventActor, 160);
    if (record.eventAction !== undefined && action === null
      || record.eventDate !== undefined && date === null
      || record.eventActor !== undefined && actor === null) truncated = true;
    if (action || date) items.push({ action, date, actor });
    else truncated = true;
  }
  return { items, truncated };
}

function normalizeRdapEvents(value: unknown): NormalizedRdapEvent[] {
  return normalizedEventInventory(value).items;
}

function lifecycleDate(events: NormalizedRdapEvent[], action: string, newest: boolean): string | null {
  let selected: string | null = null;
  let selectedTime = newest ? -Infinity : Infinity;
  for (const event of events) {
    if (event.action !== action || !event.date) continue;
    const normalized = registryDateIso(event.date);
    if (!normalized) continue;
    const time = Date.parse(normalized);
    if ((newest && time > selectedTime) || (!newest && time < selectedTime)) {
      selected = event.date;
      selectedTime = time;
    }
  }
  return selected;
}

function summarizeLifecycle(events: NormalizedRdapEvent[]) {
  const lifecycle = {
    createdDate: lifecycleDate(events, 'registration', false),
    reregistrationDate: lifecycleDate(events, 'reregistration', true),
    expiryDate: lifecycleDate(events, 'expiration', true),
    updatedDate: lifecycleDate(events, 'last changed', true),
    transferDate: lifecycleDate(events, 'transfer', true),
    deletionDate: lifecycleDate(events, 'deletion', true),
    reinstantiationDate: lifecycleDate(events, 'reinstantiation', true),
    databaseUpdatedDate: lifecycleDate(events, 'last update of rdap database', true),
  };
  return {
    ...lifecycle,
    createdDateIso: registryDateIso(lifecycle.createdDate),
    reregistrationDateIso: registryDateIso(lifecycle.reregistrationDate),
    expiryDateIso: registryDateIso(lifecycle.expiryDate),
    updatedDateIso: registryDateIso(lifecycle.updatedDate),
    transferDateIso: registryDateIso(lifecycle.transferDate),
    deletionDateIso: registryDateIso(lifecycle.deletionDate),
    reinstantiationDateIso: registryDateIso(lifecycle.reinstantiationDate),
    databaseUpdatedDateIso: registryDateIso(lifecycle.databaseUpdatedDate),
  };
}

function normalizeEntityRoles(value: unknown): { roles: string[]; rolesTruncated: boolean } {
  const roles: string[] = [];
  let rolesTruncated = value !== undefined && !Array.isArray(value);
  if (Array.isArray(value)) {
    if (value.length > MAX_ENTITY_ROLES) rolesTruncated = true;
    for (const rawRole of value.slice(0, 100)) {
      const role = boundedString(rawRole, 80, { lower: true });
      if (!role) {
        rolesTruncated = true;
        continue;
      }
      if (roles.includes(role)) continue;
      roles.push(role);
      if (roles.length >= MAX_ENTITY_ROLES) break;
    }
  }
  return { roles, rolesTruncated };
}

/** Whose abuse contact an entity is: the party that it names itself or, failing that, the entity that lists it. */
function abuseContactHolder(roles: readonly string[], parentRoles: readonly string[] | null): AbuseContactHolder {
  const own = roles.filter(role => RDAP_PARTY_ROLES.has(role));
  if (!own.length && !parentRoles) return 'publisher';
  const parties = own.length ? own : parentRoles!.filter(role => RDAP_PARTY_ROLES.has(role));
  return parties.length === 1 && parties[0] === 'registrar' ? 'registrar' : 'unresolved';
}

function summarizeEntity(entity: unknown): EntitySummary | null {
  if (!entity || typeof entity !== 'object' || Array.isArray(entity)) return null;
  const record = entity as LooseRecord;
  const { roles, rolesTruncated } = normalizeEntityRoles(record.roles);
  const handle = boundedString(record.handle, 200);
  const handleTruncated = record.handle !== undefined && handle === null;
  const hasJcard = record.vcardArray !== undefined;
  const hasJscontact = record.jscontact_card !== undefined;
  // One entity must not carry both representations; neither is chosen and nothing is merged.
  const contactSource: 'jcard' | 'jscontact' | 'conflicting' | undefined = hasJcard && hasJscontact ? 'conflicting'
    : hasJscontact ? 'jscontact' : hasJcard ? 'jcard' : undefined;
  const contact: ContactValues = contactSource === 'conflicting'
    ? { names: [], organizations: [], emails: [], phones: [], addresses: [], truncated: true }
    : contactSource === 'jscontact' ? jscontactValues(record.jscontact_card) : jcardValues(record.vcardArray);
  const { names, organizations, emails, phones, addresses } = contact;
  const publicIds = normalizePublicIds(record.publicIds);
  const links = normalizeLinks(record.links, MAX_ENTITY_LINKS);
  const summary = {
    handle,
    roles,
    name: names[0] || null,
    names,
    org: organizations[0] || null,
    organizations,
    email: emails[0] || null,
    emails,
    phone: phones[0] || null,
    phones,
    address: addresses[0] || null,
    addresses,
    publicIds: publicIds.items,
    links: links.items,
    // jCard remains the unmarked default, so existing results and fixtures are unchanged.
    ...(contactSource === 'jscontact' || contactSource === 'conflicting' ? { contactSource } : {}),
    truncated: Boolean(
      rolesTruncated
      || handleTruncated
      || contact.truncated
      || publicIds.truncated
      || links.truncated
    ),
  };
  const hasAny = Boolean(summary.handle || summary.name || summary.org || summary.email
    || summary.phone || summary.address || summary.publicIds.length || summary.links.length);
  return hasAny ? summary : null;
}

function summarizeEntities(entities: unknown, domain: boolean) {
  const summaries: EntitySummary[] = [];
  const abuseContacts: { index: number; holder: AbuseContactHolder }[] = [];
  const registrars: (EntitySummary | null)[] = [];
  const representations = new Set<'jcard' | 'jscontact'>();
  const contactBearing = new Set<EntitySummary>();
  const source = Array.isArray(entities) ? entities : [];
  // Entities beyond a traversal limit could include another registrar.
  let unread = source.length > MAX_RDAP_ENTITIES;
  let truncated = entities !== undefined && !Array.isArray(entities);
  const stack = source
    .slice(0, MAX_RDAP_ENTITIES)
    .reverse()
    .map((entity) => ({ entity, depth: 0, parentRoles: null as string[] | null }));
  const seen = new WeakSet<object>();
  let visited = 0;
  while (stack.length && visited < MAX_RDAP_ENTITIES) {
    const current = stack.pop();
    if (!current) continue;
    const { entity, depth, parentRoles } = current as { entity: unknown; depth: number; parentRoles: string[] | null };
    if (!entity || typeof entity !== 'object' || Array.isArray(entity) || seen.has(entity)) {
      truncated = true;
      continue;
    }
    seen.add(entity);
    visited += 1;
    const summary = summarizeEntity(entity);
    const record = entity as LooseRecord;
    if (record.vcardArray !== undefined) representations.add('jcard');
    if (record.jscontact_card !== undefined) representations.add('jscontact');
    if (summary && (record.vcardArray !== undefined || record.jscontact_card !== undefined)) contactBearing.add(summary);
    // An entity without retained details has no summary, but its roles still count.
    const { roles } = normalizeEntityRoles(record.roles);
    if (roles.includes('registrar')) registrars.push(summary);
    if (summary && roles.includes('abuse')) abuseContacts.push({ index: summaries.length, holder: abuseContactHolder(roles, parentRoles) });
    if (summary) summaries.push(summary);
    else truncated = true;
    if (depth >= MAX_RDAP_ENTITY_DEPTH) {
      if (Array.isArray(record.entities) && record.entities.length) unread = true;
      continue;
    }
    if (record.entities !== undefined && !Array.isArray(record.entities)) truncated = true;
    if (!Array.isArray(record.entities)) continue;
    const remaining = Math.max(0, MAX_RDAP_ENTITIES - visited - stack.length);
    const nested = record.entities.slice(0, remaining);
    if (nested.length < record.entities.length) unread = true;
    for (let i = nested.length - 1; i >= 0; i -= 1) stack.push({ entity: nested[i], depth: depth + 1, parentRoles: roles });
  }
  if (stack.length) unread = true;
  // Draft 27 section 3.1.1: one response uses one contact representation for every entity. When entities in the same
  // response use both, no contact value is presented as usable; handles, roles, identifiers and links remain.
  const mixed = representations.has('jcard') && representations.has('jscontact');
  if (mixed) {
    for (const [index, summary] of summaries.entries()) {
      if (!contactBearing.has(summary)) continue;
      summaries[index] = {
        ...summary, ...withheldContact,
        contactSource: summary.contactSource === 'conflicting' ? 'conflicting' : 'mixed_response',
        truncated: true,
      };
    }
  }
  if (domain) {
    const identified = registrars.length === 1 && registrars[0] !== null && !unread;
    for (const { index, holder } of abuseContacts) {
      summaries[index] = { ...summaries[index]!, abuseContactOf: holder === 'registrar' && !identified ? 'unresolved' : holder };
    }
  }
  return { summaries, truncated: truncated || unread, contactRepresentationsMixed: mixed };
}

const withheldContact = Object.freeze({
  name: null, names: [], org: null, organizations: [], email: null, emails: [], phone: null, phones: [], address: null, addresses: [],
});

function groupEntitiesByRole(entities: EntitySummary[]) {
  const grouped: Record<string, EntitySummary[]> = {};
  const truncatedRoles = new Set<string>();
  for (const entity of entities) {
    for (const role of entity.roles) {
      if (!RDAP_CONTACT_ROLES.has(role)) continue;
      if (!grouped[role]) grouped[role] = [];
      if (grouped[role].length < MAX_ENTITIES_PER_ROLE) grouped[role].push(entity);
      else truncatedRoles.add(role);
    }
  }
  return { entitiesByRole: grouped, truncatedEntityRoles: [...truncatedRoles].sort() };
}

function entityInventory(entities: unknown, domain = false) {
  const collected = summarizeEntities(entities, domain);
  const grouped = groupEntitiesByRole(collected.summaries);
  return {
    ...grouped,
    entitiesTruncated: collected.truncated || grouped.truncatedEntityRoles.length > 0
      || collected.summaries.some((entity) => entity.truncated),
    // Present only when set, so responses with one representation keep their established shape.
    ...(collected.contactRepresentationsMixed ? { contactRepresentationsMixed: true as const } : {}),
  };
}

function parseRdapObject(type: string, data: LooseRecord): NormalizedRdapRecord | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const eventInfo = normalizedEventInventory(data.events);
  const events = eventInfo.items;
  const redactionInfo = normalizeRedactions(data.redacted);
  const noticesInfo = summarizeTextBlocks(data.notices);
  const remarksInfo = summarizeTextBlocks(data.remarks);
  const linksInfo = normalizeLinks(data.links);
  const conformanceInfo = normalizeStringList(data.rdapConformance, 50, 160, { lower: true });
  const serverTruncationReasons = summarizeServerTruncation(data.notices, data.remarks);
  // Preserve the established status-array contract while making it available
  // to every RDAP object type. Unlike set-like fields, status order and
  // repetition remain as published for backwards compatibility.
  const statuses = Array.isArray(data.status)
    ? data.status.slice(0, MAX_RDAP_STATUSES)
        .map((status) => boundedString(status, 160))
        .filter((status): status is string => status !== null)
    : [];
  const inspectedStatusCount = Array.isArray(data.status) ? Math.min(data.status.length, MAX_RDAP_STATUSES) : 0;
  const common = {
    objectClassName: boundedString(data.objectClassName, 80, { lower: true }),
    language: boundedString(data.lang, 35, { lower: true }),
    conformance: conformanceInfo.items,
    conformanceTruncated: conformanceInfo.truncated,
    ...redactionInfo,
    port43: boundedString(data.port43, 300),
    parentHandle: boundedString(data.parentHandle, 300),
    links: linksInfo.items,
    linksTruncated: linksInfo.truncated,
    notices: noticesInfo.items,
    noticesTruncated: noticesInfo.truncated,
    remarks: remarksInfo.items,
    remarksTruncated: remarksInfo.truncated,
    serverTruncated: serverTruncationReasons.length > 0,
    serverTruncationReasons,
    statuses,
    statusesTruncated: data.status !== undefined && (!Array.isArray(data.status)
      || data.status.length > MAX_RDAP_STATUSES
      || statuses.length < inspectedStatusCount),
    events,
    eventsTruncated: eventInfo.truncated,
    lifecycle: summarizeLifecycle(events),
  };

  if (type === 'domain') {
    const { entitiesByRole, entitiesTruncated, truncatedEntityRoles, ...contactRepresentation } = entityInventory(data.entities, true);
    const registrarEntity = entitiesByRole.registrar?.length === 1 ? entitiesByRole.registrar[0] : null;
    let nameserverAddressesTruncated = false;
    let invalidNameservers = 0;
    const nameserverDetails = Array.isArray(data.nameservers)
      ? data.nameservers.slice(0, 200).map((ns) => {
          if (!ns || typeof ns !== 'object' || Array.isArray(ns)) {
            invalidNameservers += 1;
            return null;
          }
          const nameserver = ns as LooseRecord;
          const validIpAddresses = nameserver.ipAddresses !== null
            && typeof nameserver.ipAddresses === 'object'
            && !Array.isArray(nameserver.ipAddresses);
          const ipAddresses = validIpAddresses
            ? nameserver.ipAddresses as LooseRecord
            : {};
          if (nameserver.ipAddresses !== undefined && !validIpAddresses) {
            nameserverAddressesTruncated = true;
          }
          const v4: unknown[] = Array.isArray(ipAddresses.v4) ? ipAddresses.v4 : [];
          const v6: unknown[] = Array.isArray(ipAddresses.v6) ? ipAddresses.v6 : [];
          if (ipAddresses.v4 !== undefined && !Array.isArray(ipAddresses.v4)
            || ipAddresses.v6 !== undefined && !Array.isArray(ipAddresses.v6)) {
            nameserverAddressesTruncated = true;
          }
          const maximumCandidates = 200;
          const maximumAddresses = 20;
          const addresses: string[] = [];
          let visited = 0;
          for (const [candidates, family] of [[v4, 4], [v6, 6]] as const) {
            for (let index = 0; index < candidates.length; index += 1) {
              if (visited >= maximumCandidates || addresses.length >= maximumAddresses) break;
              visited += 1;
              const address = boundedString(candidates[index], 80);
              if (address && net.isIP(address) === family) addresses.push(address);
              else nameserverAddressesTruncated = true;
            }
            if (visited >= maximumCandidates || addresses.length >= maximumAddresses) break;
          }
          if (v4.length + v6.length > visited || v4.length + v6.length > maximumAddresses) {
            nameserverAddressesTruncated = true;
          }
          const name = boundedString(nameserver.ldhName || nameserver.unicodeName, 253);
          if (!name) {
            invalidNameservers += 1;
            return null;
          }
          return {
            name,
            addresses,
          };
        }).filter((ns): ns is { name: string; addresses: string[] } => Boolean(ns?.name))
      : [];
    const secureDns: LooseRecord | null = data.secureDNS
      && typeof data.secureDNS === 'object'
      && !Array.isArray(data.secureDNS)
      ? data.secureDNS as LooseRecord
      : null;
    const variantInfo = normalizeDomainVariants(data.variants);
    let invalidDsData = 0;
    const dsData: NormalizedRdapDsData[] = secureDns && Array.isArray(secureDns.dsData)
      ? secureDns.dsData.slice(0, 50).map((ds) => {
          if (!ds || typeof ds !== 'object' || Array.isArray(ds)) {
            invalidDsData += 1;
            return null;
          }
          const record = ds as LooseRecord;
          const digest = boundedString(record.digest, 512);
          const normalized = {
            keyTag: boundedInteger(record.keyTag, 0, 65535), algorithm: boundedInteger(record.algorithm, 0, 255),
            digestType: boundedInteger(record.digestType, 0, 255),
            digest: digest && digest.length % 2 === 0 && /^[0-9a-f]+$/i.test(digest) ? digest : null,
          };
          if (Object.values(normalized).every((value) => value !== null)) {
            return normalized as NormalizedRdapDsData;
          }
          invalidDsData += 1;
          return null;
        }).filter((value): value is NormalizedRdapDsData => value !== null)
      : [];
    return {
      ...common,
      domain: boundedString(data.ldhName || data.unicodeName, 253),
      unicodeDomain: data.unicodeName && data.unicodeName !== data.ldhName
        ? boundedString(data.unicodeName, 253) : null,
      handle: boundedString(data.handle, 300),
      nameservers: nameserverDetails.map((ns) => ns.name),
      nameserverDetails,
      nameserversTruncated: data.nameservers !== undefined && (!Array.isArray(data.nameservers)
        || data.nameservers.length > 200
        || invalidNameservers > 0),
      nameserverAddressesTruncated,
      dnssec: secureDns && secureDns.delegationSigned === true
        ? 'Signed' : secureDns && secureDns.delegationSigned === false ? 'Unsigned' : 'Unknown',
      zoneSigned: secureDns && typeof secureDns.zoneSigned === 'boolean' ? secureDns.zoneSigned : null,
      delegationSigned: secureDns && typeof secureDns.delegationSigned === 'boolean'
        ? secureDns.delegationSigned : null,
      dsData,
      dsDataTruncated: Boolean(
        data.secureDNS !== undefined && !secureDns
        || secureDns && secureDns.dsData !== undefined && (!Array.isArray(secureDns.dsData)
          || secureDns.dsData.length > 50
          || invalidDsData > 0),
      ),
      ...variantInfo,
      registrarIanaId: resolveRegistrarIanaId({ entitiesByRole, entitiesTruncated, serverTruncated: common.serverTruncated }),
      entitiesByRole,
      entitiesTruncated,
      ...contactRepresentation,
      truncatedEntityRoles,
      registrar: registrarEntity || null,
      registrant: entitiesByRole.registrant?.[0] || null,
      administrative: entitiesByRole.administrative?.[0] || null,
      technical: entitiesByRole.technical?.[0] || null,
      billing: entitiesByRole.billing?.[0] || null,
      abuse: entitiesByRole.abuse?.[0] || null,
    };
  }

  if (type === 'ipv4' || type === 'ipv6') {
    const { entitiesByRole, entitiesTruncated, truncatedEntityRoles, ...contactRepresentation } = entityInventory(data.entities);
    let invalidCidrs = 0;
    const cidrs: string[] = Array.isArray(data.cidr0_cidrs)
      ? data.cidr0_cidrs.slice(0, 200)
          .map((c) => {
            if (!c || typeof c !== 'object' || Array.isArray(c)) {
              invalidCidrs += 1;
              return null;
            }
            const expectedFamily = type === 'ipv4' ? 4 : 6;
            const prefix = boundedString(expectedFamily === 4 ? c.v4prefix : c.v6prefix, 80);
            if (!prefix || net.isIP(prefix) !== expectedFamily) {
              invalidCidrs += 1;
              return null;
            }
            const length = boundedInteger(c.length, 0, expectedFamily === 4 ? 32 : 128);
            if (length === null) {
              invalidCidrs += 1;
              return null;
            }
            return `${prefix}/${length}`;
          })
          .filter((value): value is string => value !== null)
      : [];
    return {
      ...common,
      handle: boundedString(data.handle, 300),
      name: boundedString(data.name, 300),
      startAddress: boundedString(data.startAddress, 80),
      endAddress: boundedString(data.endAddress, 80),
      cidrs,
      cidrsTruncated: data.cidr0_cidrs !== undefined && (!Array.isArray(data.cidr0_cidrs)
        || data.cidr0_cidrs.length > 200
        || invalidCidrs > 0),
      country: boundedString(data.country, 2),
      networkType: boundedString(data.type, 160),
      entitiesByRole,
      entitiesTruncated,
      ...contactRepresentation,
      truncatedEntityRoles,
      org: entitiesByRole.registrant?.[0] || entitiesByRole.administrative?.[0] || null,
      abuse: entitiesByRole.abuse?.[0] || null,
    };
  }

  if (type === 'asn') {
    const { entitiesByRole, entitiesTruncated, truncatedEntityRoles, ...contactRepresentation } = entityInventory(data.entities);
    return {
      ...common,
      handle: boundedString(data.handle, 300),
      name: boundedString(data.name, 300),
      startAutnum: boundedInteger(data.startAutnum, 0, 4294967295),
      endAutnum: boundedInteger(data.endAutnum, 0, 4294967295),
      country: boundedString(data.country, 2),
      autnumType: boundedString(data.type, 160),
      entitiesByRole,
      entitiesTruncated,
      ...contactRepresentation,
      truncatedEntityRoles,
      org: entitiesByRole.registrant?.[0] || null,
      abuse: entitiesByRole.abuse?.[0] || null,
    };
  }

  return null;
}

function parseRdap<const T extends string>(type: T, data: unknown): NormalizedRdapRecordFor<T> | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  // parseRdapObject performs the matching runtime branch before returning.
  // This cast preserves that relationship for literal callers without
  // weakening the untrusted JSON boundary to any.
  return parseRdapObject(type, data as LooseRecord) as NormalizedRdapRecordFor<T> | null;
}

export {
  parseRdap,
  normalizeRdapEvents,
  summarizeServerTruncation as summarizeRdapServerTruncation,
  summarizeTextBlocks as summarizeRdapTextBlocks,
  summarizeLifecycle,
};
