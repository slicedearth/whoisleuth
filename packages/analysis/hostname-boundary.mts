import { parse } from 'tldts';

import { canonicalRegistrableDomain, privatePlatformSuffix } from './registrable-domain.mts';

/** Where a hostname's registrable domain begins, and what the text in front of it can be mistaken for. */
export type HostnameBoundary = Readonly<{
  registrableDomain: string;
  /** Everything before the registrable domain, or an empty string. Its operator can choose any text here. */
  prefix: string;
  /** The start of the hostname when it reads as another domain, such as example.com in example.com.signin.example. */
  leadingDomain: string | null;
  /** A shared platform suffix that separate customers have names under. */
  platformSuffix: string | null;
  /** False when the bundled suffix list has no rule for this ending, so the boundary is only the last two labels. */
  listed: boolean;
}>;

/** A name with a listed public ending. A lone "www" in front of an ending is a common prefix, not a familiar name. */
function readsAsDomain(value: string): boolean {
  const parsed = parse(value);
  return parsed.isIcann === true && parsed.domain !== null && parsed.domainWithoutSuffix !== 'www';
}

function leadingDomain(labels: readonly string[], boundary: number): string | null {
  for (let end = 2; end <= boundary; end++) {
    const start = labels.slice(0, end).join('.');
    if (!readsAsDomain(start)) continue;
    // Keep an ending with several labels whole, such as co.uk instead of co.
    const longer = labels.slice(0, end + 1).join('.');
    return end < boundary && parse(longer).publicSuffix === labels.slice(end - 1, end + 1).join('.') ? longer : start;
  }
  if (boundary < 1) return null;
  // A hyphen can hide the boundary: example.com-signin.example is on com-signin.example.
  const [ending, ...rest] = labels[boundary]!.split('-');
  const start = [...labels.slice(0, boundary), ending].join('.');
  return ending && rest.length && readsAsDomain(start) ? start : null;
}

/** Text facts from the bundled suffix list only. Nothing here shows who runs a site or whether a name is registered. */
export function describeHostnameBoundary(hostname: string): HostnameBoundary | null {
  const registrableDomain = canonicalRegistrableDomain(hostname);
  if (!registrableDomain || hostname !== registrableDomain && !hostname.endsWith(`.${registrableDomain}`)) return null;
  const labels = hostname.split('.'), boundary = labels.length - registrableDomain.split('.').length;
  return {
    registrableDomain, prefix: labels.slice(0, boundary).join('.'), leadingDomain: leadingDomain(labels, boundary),
    platformSuffix: privatePlatformSuffix(hostname), listed: parse(hostname).isIcann === true,
  };
}
