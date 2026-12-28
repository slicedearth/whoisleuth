// WHOIS response parsing. Transport, referral-chain and stable public exports
// remain owned by the facade in whois.mts.

import { registryDateIso } from './registry-dates.mts';
import { whoisAnswerTime } from '../packages/evidence/registry-dates.mts';
import { normalizedRegistrarIanaId } from './registrar-standing-contract.mts';
import { analyzeWhoisChainAuthority, whoisHopFailure, whoisHopIdentifiesDomain, whoisResponseMatchesDomain } from './whois-authority.mts';
import { normalizeWhoisChain } from './whois-normalization.mts';
import { applyWhoisCommonFormats } from './whois-common-formats.mts';
import { applyWhoisDialects } from './whois-dialects.mts';
import {
  WHOIS_FIELD_PATTERNS,
  normalizedWhoisContact,
} from './whois-parser-support.mts';
import {
  boundedWhoisValue,
  whoisFieldLimit,
} from './whois-values.mts';
import type {
  ParsedWhoisRecord,
  WhoisAbuseContactHops,
  WhoisContact,
  WhoisLifecycle,
  WhoisScalarFields,
} from './whois-contracts.mts';

const ABUSE_FIELDS = [['email', 'abuseEmail'], ['phone', 'abusePhone']] as const;

function parseWhoisChain(chain: unknown, requestedDomain?: string, collectedAt?: string): ParsedWhoisRecord {
  const source = normalizeWhoisChain(chain);
  // Assess every hop, but never treat text in a failed response as
  // registration data, even if it contains recognisable record labels.
  const authority = analyzeWhoisChainAuthority(source, requestedDomain);
  const fields: WhoisScalarFields = {};
  const truncatedFields = new Set<string>();
  const expandedStreetFields = new Set<string>();
  const nameservers = new Set<string>();
  const registryStatuses = new Set<string>();
  const abuseContactHops: WhoisAbuseContactHops = {};
  let registrarIdentifiers = 0;

  source.forEach((hop, hopIndex) => {
    const text = hop.response;
    if (!text || (authority.failedHop !== null && whoisHopFailure(hop))) return;
    if (hopIndex > 0 && requestedDomain !== undefined && !whoisResponseMatchesDomain(text, requestedDomain)) return;

    // hopIndex 0 is always whois.iana.org, whose "domain:"/"created:"/
    // "changed:" fields describe the TLD's own root delegation record, not
    // the queried domain - e.g. "created: 1992-08-14" for .gt is Guatemala's
    // delegation date, not any individual .gt domain's registration date.
    // The broadened alternate labels (everything past index 0 in each
    // pattern array) are common enough on real registries' per-domain
    // responses that they'd false-match that IANA hop too, so they're only
    // tried against later, registry-level hops.
    const isRootHop = hopIndex === 0;
    // The published clock belongs to the registry. Later referrals may
    // enrich contacts but cannot supply lifecycle facts under that clock.
    const statuses = hopIndex === 1 ? registryStatuses : new Set<string>();
    const dates = ['createdDate', 'expiryDate', 'updatedDate'] as const;
    const priorDates = dates.map(key => fields[key]);
    // An answer that names the domain replaces an abuse value from one that does not. Otherwise the first value stays.
    const identified = requestedDomain !== undefined && whoisHopIdentifiesDomain(hop, hopIndex, requestedDomain);
    const priorAbuse = ABUSE_FIELDS.map(([channel, key]) => {
      const prior = { value: fields[key], truncated: truncatedFields.has(key) };
      if (identified && !abuseContactHops[channel]) {
        delete fields[key];
        truncatedFields.delete(key);
      }
      return prior;
    });
    for (const [key, res] of Object.entries(WHOIS_FIELD_PATTERNS)) {
      // IANA's root hop describes the TLD and its operator, never a contact
      // for the queried registrable domain. Domain contacts therefore come
      // only from registry/registrar hops.
      if (isRootHop && /^(?:registrant|admin|tech|billing)/.test(key)) continue;
      if (key === 'registrarIanaId') {
        if (isRootHop || truncatedFields.has(key)) continue;
        // The same ID can recur at both the registry and registrar. Never
        // let line or hop order break a tie between different identifiers.
        for (const match of text.matchAll(WHOIS_FIELD_PATTERNS.registrarIanaId[0]!)) {
          const raw = match[1]!.trim();
          // Some publishers report longer numeric IDs. Preserve the bounded
          // text for display without admitting it to the standing index.
          const id = normalizedRegistrarIanaId(raw) ??
            (raw.length <= whoisFieldLimit(key) && /^\d{9,}$/u.test(raw) ? raw : null);
          if (!id || ++registrarIdentifiers > 20 || fields[key] && fields[key] !== id) {
            delete fields[key];
            truncatedFields.add(key);
            break;
          }
          fields[key] = id;
        }
        continue;
      }
      if (fields[key]) continue; // earlier hop already set it - don't let a later, less-authoritative hop overwrite
      const candidates = isRootHop ? res.slice(0, 1) : res;
      for (const re of candidates) {
        const m = text.match(re);
        const matchedValue = m?.[1];
        if (matchedValue) {
          const value = matchedValue.trim();
          // Some WHOIS formats use "Registered: yes/no" as a boolean state,
          // while others use "Registered: <date>" for creation time. Never
          // store the boolean form as a date ("no" previously became a truthy
          // createdDate and could make availability look registered).
          if (key === 'createdDate' && /^(?:yes|no|true|false|available|free)$/i.test(value)) continue;
          const bounded = boundedWhoisValue(value, whoisFieldLimit(key));
          if (!bounded.value) continue;
          fields[key] = bounded.value;
          if (bounded.truncated) truncatedFields.add(key);
          break;
        }
      }
    }

    const dialects = applyWhoisDialects(text, isRootHop, {
      expandedStreetFields,
      fields,
      nameservers,
      statuses,
      truncatedFields,
    });
    applyWhoisCommonFormats(text, isRootHop, dialects, {
      expandedStreetFields,
      fields,
      nameservers,
      statuses,
      truncatedFields,
    });
    ABUSE_FIELDS.forEach(([channel, key], index) => {
      const prior = priorAbuse[index]!;
      if (fields[key] === undefined && prior.value !== undefined) {
        fields[key] = prior.value;
        if (prior.truncated) truncatedFields.add(key);
      } else if (fields[key] !== undefined && (fields[key] !== prior.value || identified && !abuseContactHops[channel])) {
        abuseContactHops[channel] = isRootHop || identified ? hopIndex : null;
      }
    });
    if (hopIndex !== 1) {
      dates.forEach((key, index) => {
        if (priorDates[index] !== undefined) fields[key] = priorDates[index];
        else delete fields[key];
      });
    }
  });

  // Dedicated legacy-format parsers above populate some fields outside the
  // generic pattern loop. Apply the same string/control bounds to every
  // scalar before constructing compatibility and normalized contact views.
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value !== 'string') continue;
    const bounded = boundedWhoisValue(value, whoisFieldLimit(key));
    if (!bounded.value) delete fields[key];
    else fields[key] = bounded.value;
    if (bounded.truncated) truncatedFields.add(key);
  }

  const createdDateIso = registryDateIso(fields.createdDate);
  const expiryDateIso = registryDateIso(fields.expiryDate);
  const updatedDateIso = registryDateIso(fields.updatedDate);
  const lifecycle: WhoisLifecycle = {
    createdDate: fields.createdDate || null,
    expiryDate: fields.expiryDate || null,
    updatedDate: fields.updatedDate || null,
    createdDateIso,
    expiryDateIso,
    updatedDateIso,
  };
  const contactsByRole: Record<string, WhoisContact[]> = {};
  for (const [prefix, role] of [
    ['registrant', 'registrant'], ['admin', 'administrative'],
    ['tech', 'technical'], ['billing', 'billing'],
  ] as const) {
    const contact = normalizedWhoisContact(fields, prefix, role, truncatedFields);
    if (contact) contactsByRole[role] = [contact];
  }
  if (fields.abuseEmail || fields.abusePhone) {
    contactsByRole.abuse = [{
      handle: null, roles: ['abuse'], name: null, names: [], org: fields.registrar || null,
      organizations: fields.registrar ? [fields.registrar] : [],
      email: fields.abuseEmail || null, emails: fields.abuseEmail ? [fields.abuseEmail] : [],
      phone: fields.abusePhone || null, phones: fields.abusePhone ? [fields.abusePhone] : [],
      address: null, addresses: [], publicIds: [], links: [],
    }];
  }
  // A time rejected at collection cannot support the contact later, even though the hop keeps it.
  for (const [channel] of ABUSE_FIELDS) {
    const hop = abuseContactHops[channel];
    if (hop && collectedAt !== undefined && !whoisAnswerTime(source, hop, collectedAt)) abuseContactHops[channel] = null;
  }
  return {
    ...fields,
    nameservers: [...nameservers],
    statuses: [...registryStatuses],
    createdDateIso,
    expiryDateIso,
    updatedDateIso,
    lifecycle,
    contactsByRole,
    ...(requestedDomain !== undefined && Object.keys(abuseContactHops).length ? { abuseContactHops } : {}),
    fieldsTruncated: [...truncatedFields].sort(),
    ...authority,
  };
}

export { parseWhoisChain };
