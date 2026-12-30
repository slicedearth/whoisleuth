import { canonicalIpAddress } from '../contracts/ip-address.mts';
import { canonicalRegistrableDomain } from './registrable-domain.mts';

/** One nameserver with the addresses supplied for it. `partial` means that more addresses may exist than were supplied. */
export type SuppliedNameserver = Readonly<{ nameserver: string; addresses: readonly string[]; partial?: boolean }>;

/**
 * - `single_name`: there is only one name, so there is nothing to compare.
 * - `identical`: every name has a complete supplied set, and the sets are the same.
 * - `shared`: at least one supplied address serves two or more names.
 * - `separate`: every name has a complete supplied set, and no address appears twice.
 * - `unknown`: no shared address was supplied, but some addresses are missing or partial.
 */
export type NameserverAddressSharing = 'single_name' | 'identical' | 'shared' | 'separate' | 'unknown';

export type NameserverDependencies = Readonly<{
  names: number;
  /** Registrable parents of the names, largest group first. */
  parents: readonly Readonly<{ parent: string; nameservers: readonly string[] }>[];
  parentUnknown: readonly string[];
  addressSharing: NameserverAddressSharing;
  /** Addresses supplied for two or more names. */
  sharedAddresses: readonly Readonly<{ address: string; nameservers: readonly string[] }>[];
  addressCoverage: Readonly<{ supplied: readonly string[]; partial: readonly string[]; missing: readonly string[] }>;
}>;

export const NAMESERVER_DEPENDENCY_LIMITATION = 'A shared parent name or address is a fact about the supplied names. It does not show one operator, one physical system or that they would fail together, because one address can be served from many places.';

function grouped(pairs: readonly (readonly [key: string, nameserver: string])[]): readonly (readonly [string, readonly string[]])[] {
  const groups = new Map<string, Set<string>>();
  for (const [key, nameserver] of pairs) groups.set(key, (groups.get(key) ?? new Set()).add(nameserver));
  return [...groups].map(([key, names]) => [key, Object.freeze([...names].sort())] as const)
    .sort((left, right) => right[1].length - left[1].length || (left[0] < right[0] ? -1 : 1));
}

/** Describe what a set of nameservers has in common, using only the names and addresses already supplied. */
export function describeNameserverDependencies(servers: readonly SuppliedNameserver[]): NameserverDependencies {
  const rows = [...new Map(servers.map(server => [server.nameserver, server])).values()].map(server => ({
    nameserver: server.nameserver,
    parent: canonicalRegistrableDomain(server.nameserver),
    addresses: [...new Set(server.addresses.flatMap(address => canonicalIpAddress(address) ?? []))].sort(),
    partial: server.partial === true,
  }));
  const names = (selected: typeof rows) => Object.freeze(selected.map(row => row.nameserver).sort());
  const complete = rows.filter(row => row.addresses.length && !row.partial);
  const shared = grouped(rows.flatMap(row => row.addresses.map(address => [address, row.nameserver] as const))).filter(([, nameservers]) => nameservers.length > 1);
  const everySetKnown = complete.length === rows.length;
  const addressSharing = rows.length < 2 ? 'single_name'
    : everySetKnown && new Set(rows.map(row => row.addresses.join(' '))).size === 1 ? 'identical'
      : shared.length ? 'shared'
        : everySetKnown ? 'separate' : 'unknown';
  return Object.freeze({
    names: rows.length,
    parents: Object.freeze(grouped(rows.flatMap(row => row.parent ? [[row.parent, row.nameserver] as const] : []))
      .map(([parent, nameservers]) => Object.freeze({ parent, nameservers }))),
    parentUnknown: names(rows.filter(row => !row.parent)),
    addressSharing,
    sharedAddresses: Object.freeze(shared.map(([address, nameservers]) => Object.freeze({ address, nameservers }))),
    addressCoverage: Object.freeze({
      supplied: names(complete),
      partial: names(rows.filter(row => row.addresses.length && row.partial)),
      missing: names(rows.filter(row => !row.addresses.length)),
    }),
  });
}

/** How the names relate, as one sentence for a reader. */
export function nameserverParentSummary({ names, parents, parentUnknown }: NameserverDependencies): string {
  if (!names) return 'No nameservers are recorded.';
  const [largest] = parents;
  if (names === 1) return `One name${largest ? `, under ${largest.parent}` : ''}.`;
  if (!largest) return `${names} names; their parent domains could not be read.`;
  const unread = parentUnknown.length ? ` The parent of ${parentUnknown.length} could not be read.` : '';
  if (largest.nameservers.length === names) return `All ${names} names are under ${largest.parent}.`;
  if (largest.nameservers.length === 1) return `${parents.length} names under ${parents.length} different parent domains.${unread}`;
  return `${largest.nameservers.length} of ${names} names are under ${largest.parent}.${unread}`;
}

export function nameserverAddressSummary({ names, addressSharing, sharedAddresses, addressCoverage }: NameserverDependencies): string {
  const known = addressCoverage.supplied.length, incomplete = names - known;
  const gap = incomplete ? ` Complete addresses were supplied for ${known} of ${names} names, so more may be shared.` : '';
  if (addressSharing === 'single_name') return names ? 'There is only one name to compare.' : 'No nameservers are recorded.';
  if (addressSharing === 'identical') return `All ${names} names use the same supplied ${sharedAddresses.length === 1 ? 'address' : 'addresses'}.`;
  if (addressSharing === 'separate') return 'No supplied address is used by more than one name.';
  if (addressSharing === 'unknown') return `Shared addresses are unknown. Complete addresses were supplied for ${known} of ${names} names.`;
  const sharing = new Set(sharedAddresses.flatMap(item => item.nameservers)).size;
  return `${sharing} of ${names} names share at least one supplied address.${gap}`;
}
