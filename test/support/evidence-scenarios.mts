import {
  ADDRESS,
  FULL_DNS,
  at,
  type Consumer,
  type Field,
  type Published,
  type Readings,
} from './evidence-consumers.mts';

/**
 * Regression scenarios that every consumer of Lookup evidence has to read in the same way.
 *
 * Every expectation here is written by hand from what the publishers said. Never calculate one with an application
 * helper, and never copy one from a failing run: decide first what the evidence supports.
 *
 * To add a regression:
 * 1. Add a scenario with what each source published. A source that you leave out answers completely, and null means that
 *    it did not answer. Label the condition, not the defect or the release, and keep the label once it is published.
 * 2. Write `reads` for the fields that the condition affects. A reading is "publisher@second": the publisher whose value
 *    is shown and the second of its own clock, such as "whois@4". Use "@undated" for a time that was not accepted and
 *    add ", limited" to a value that cannot be relied on. DNS fields read "found", "absent" or "unknown".
 * 3. If a limited date gives way to another publisher, write what a conclusion may use in `concludes`.
 * 4. Run the test. `CONSUMERS` turns each reading into what a consumer can keep. If one consumer differs for a good
 *    reason, add it to `differs` with that reason. If there is no good reason, the consumer has a defect.
 * Saved states that need several steps belong in the test file, beside the other sequences. A file from an earlier
 * release belongs in its table of stored files, and must be the published file itself.
 */
export type Scenario = Readonly<{
  label: string;
  published: Published;
  reads: Readings;
  concludes?: Readings;
  differs?: Readonly<Partial<Record<Consumer, Readonly<{ because: string; reads: Readings }>>>>;
  /** The consumers that can receive this evidence, if not all of them can. */
  only?: readonly Consumer[];
}>;

type Keeps = Readonly<{
  fields: readonly Field[];
  /** Whether it records the source's own time. */
  clock: boolean;
  /** Whether it refuses a value without an accepted time. */
  needsClock?: boolean;
  /** Whether it withholds a mail record without an accepted time, because it keeps neither that time nor a limit beside the record. */
  datesMail?: boolean;
  /** Whether it uses the value that a conclusion may rest on, instead of the leading publication as it stands. */
  concludes: boolean;
  /** The one time that a compact row keeps for its whole check. */
  check?: string;
  /** What becomes of a limited value: shown with its limit, kept only if a record was found, or withheld. */
  limited: 'marked' | 'found records only' | 'withheld';
}>;

const REGISTRATION = ['registrar', 'created', 'expires', 'nameservers'] as const,
  ADDRESSES = ['a', 'aaaa'] as const,
  MAIL = ['mx', 'spf', 'dmarc'] as const;

/** What each consumer is meant to keep. This is a statement of the design, so change it only when the design changes. */
export const CONSUMERS: Readonly<Record<Consumer, Keeps>> = {
  'Lookup page': { fields: REGISTRATION, clock: true, concludes: false, limited: 'marked' },
  'Case snapshot': {
    fields: [...REGISTRATION, ...MAIL],
    check: 'observed@9',
    clock: false,
    datesMail: true,
    concludes: true,
    limited: 'found records only',
  },
  'Case checkpoints': {
    fields: [...REGISTRATION, ...ADDRESSES, ...MAIL],
    clock: true,
    needsClock: true,
    concludes: false,
    limited: 'marked',
  },
  'Case recheck from a saved Lookup': {
    fields: [...REGISTRATION, ...ADDRESSES, ...MAIL],
    clock: true,
    needsClock: true,
    concludes: false,
    limited: 'marked',
  },
  // An export carries mail records only for a claim check, and its reader says which fields it cannot recheck.
  'Case recheck from an export': {
    fields: [...REGISTRATION, ...ADDRESSES],
    clock: true,
    needsClock: true,
    concludes: false,
    limited: 'marked',
  },
  'export replay': {
    fields: [...REGISTRATION, ...ADDRESSES],
    clock: true,
    concludes: false,
    limited: 'marked',
  },
  'command-line brief': {
    fields: [...REGISTRATION, ...MAIL],
    clock: true,
    concludes: true,
    limited: 'marked',
  },
  // A compact response has no source times for its values, and a receipt time is not one.
  'Bulk row': {
    fields: [...REGISTRATION, ...ADDRESSES, ...MAIL],
    clock: false,
    datesMail: true,
    concludes: true,
    limited: 'marked',
  },
  'saved Bulk session': {
    fields: [...REGISTRATION, ...ADDRESSES, ...MAIL],
    clock: false,
    datesMail: true,
    concludes: true,
    limited: 'marked',
  },
  // Monitor stores no limits, so it stores no limited value. It does not store addresses.
  'Monitor from Lookup': {
    fields: [...REGISTRATION, ...MAIL],
    check: 'observed@9',
    clock: false,
    concludes: true,
    limited: 'withheld',
  },
  'Monitor from Bulk': {
    fields: [...REGISTRATION, ...MAIL],
    check: 'receipt@9',
    clock: false,
    concludes: true,
    limited: 'withheld',
  },
  'scheduled Monitor check': {
    fields: [...REGISTRATION, ...MAIL],
    check: 'observed@9',
    clock: false,
    concludes: true,
    limited: 'withheld',
  },
};

const isRegistration = (field: Field) => (REGISTRATION as readonly Field[]).includes(field);

/** What one consumer should read, worked out only from the scenario and the statement of its design above. */
export function expectedReadings(
  consumer: Consumer,
  { reads, concludes = {}, differs = {} }: Scenario,
): Readings {
  const keeps = CONSUMERS[consumer];
  const fields = (Object.keys(reads) as Field[])
    .filter((field) => keeps.fields.includes(field))
    .map((field) => {
      const settled = (keeps.concludes ? concludes[field] : undefined) ?? reads[field]!,
        nothing = isRegistration(field) ? 'none' : 'unknown';
      const needsClock =
        keeps.needsClock || (keeps.datesMail && (MAIL as readonly Field[]).includes(field));
      if (needsClock && settled.includes('@undated')) return [field, nothing];
      if (
        settled.endsWith(', limited') &&
        (keeps.limited === 'withheld' ||
          (keeps.limited === 'found records only' && !settled.startsWith('found')))
      )
        return [field, nothing];
      const kept = keeps.limited === 'marked' ? settled : settled.replace(', limited', '');
      return [field, keeps.clock ? kept : kept.replace(/@\w+/u, '')];
    });
  return {
    ...(keeps.check ? { check: keeps.check } : {}),
    ...Object.fromEntries(fields),
    ...differs[consumer]?.reads,
  };
}

const registration = (reading: string): Readings => ({
  registrar: reading,
  created: reading,
  expires: reading,
  nameservers: reading,
});
const dates = (reading: string): Readings => ({ created: reading, expires: reading });
const NO_ANSWERS = {
  a: 'ENODATA',
  aaaa: 'ENODATA',
  mx: 'ENODATA',
  spf: 'ENODATA',
  dmarc: 'ENODATA',
} as const;
/** An RDAP server's own notice that it left something out. */
export const CUT = 'object truncated due to excessive load';
const FULL_LOOKUP = [
  'Lookup page',
  'Case snapshot',
  'Case checkpoints',
  'Case recheck from a saved Lookup',
  'Case recheck from an export',
  'export replay',
  'command-line brief',
  'Monitor from Lookup',
] as const;

const SESSION_ABSENCE = {
  because: 'a saved row keeps no outcome per query, so an empty address list proves nothing',
  reads: { a: 'unknown', aaaa: 'unknown' },
} as const;
const HOSTED_DATES = {
  'scheduled Monitor check': {
    because:
      'a hosted check takes every registration value from the one source that its decision names',
    reads: { created: 'none', expires: 'none' },
  },
} as const;
const MX_HOSTS = {
  because: 'the MX fact lists hosts, so it cannot state that there are none',
  reads: { mx: 'unknown' },
} as const;

/** These state one limit for DNS as a whole, so a settled answer beside a limited one is marked as well. */
const WHOLE_DNS = {
  because: 'it states one limit for the whole DNS collection',
} as const;

const ONE_LIMIT = {
  'command-line brief': {
    ...WHOLE_DNS,
    reads: { mx: 'found@5, limited', dmarc: 'found@5, limited' },
  },
  'saved Bulk session': {
    ...WHOLE_DNS,
    reads: { mx: 'found, limited', dmarc: 'found, limited' },
  },
} as const;
const CHECKPOINT_RECORD = {
  because: 'it keeps the stored flag for inspection, with an error state and as a partial answer',
  reads: { spf: 'found@5, limited' },
} as const;

export const SCENARIOS: readonly Scenario[] = [
  {
    label: 'every source answers completely and names the domain',
    published: { referral: {} },
    reads: {
      ...registration('registry@1'),
      a: 'found@5',
      mx: 'found@5',
      spf: 'found@5',
      dmarc: 'found@5',
    },
  },
  // Which publication speaks for the domain.
  {
    label: 'the registry answers for another domain, beside a valid WHOIS answer',
    published: { registry: { domain: 'other.example' } },
    reads: registration('whois@4'),
  },
  {
    label: 'the registry answer names no domain, beside a valid WHOIS answer',
    published: { registry: { domain: null } },
    reads: registration('whois@4'),
  },
  {
    label: 'WHOIS answers for another domain, beside a valid registry answer',
    published: { whois: { domain: 'other.example' } },
    reads: registration('registry@1'),
  },
  {
    label: 'WHOIS answers for another domain, and the registry does not answer',
    published: { registry: null, whois: { domain: 'other.example' } },
    reads: registration('none'),
    differs: {
      'Case snapshot': {
        because:
          'a snapshot is dated by the last source that answered, which was the WHOIS referral',
        reads: { check: 'observed@3' },
      },
    },
  },
  {
    label: 'a stored registry answer names another domain, beside a valid WHOIS answer',
    published: { storedRegistry: { domain: 'other.example' } },
    reads: registration('whois@4'),
    // The compact response never holds the publication, so it cannot be stored with another name.
    only: FULL_LOOKUP,
  },
  {
    label: 'a stored registry answer names no domain, beside a valid WHOIS answer',
    published: { storedRegistry: { domain: null } },
    reads: registration('whois@4'),
    only: FULL_LOOKUP,
  },
  {
    label: 'the registrar referral answers for another domain',
    published: { referral: { domain: 'other.example' } },
    reads: registration('registry@1'),
  },
  {
    label: 'the registry does not answer, and WHOIS does',
    published: { registry: null },
    reads: registration('whois@4'),
  },
  // A source that says it left something out.
  {
    label: 'the registry says that it cut its answer short, beside a complete WHOIS answer',
    published: { registry: { notice: CUT } },
    reads: registration('registry@1, limited'),
    concludes: dates('whois@4'),
    differs: {
      'command-line brief': {
        because: 'the brief leaves out a registrar or nameservers that the source may have cut',
        reads: { registrar: 'none', nameservers: 'none' },
      },
      'Case recheck from an export': {
        because: 'an export passes on nameservers only as a complete set',
        reads: { nameservers: 'none' },
      },
      ...HOSTED_DATES,
    },
  },
  // Every source keeps its own clock.
  ...(
    [
      ['has no time', null],
      ['has a time that cannot be read', 'yesterday'],
      ['is dated after the collection ended', at(20)],
    ] as const
  ).flatMap(([clock, time]): Scenario[] => [
    {
      label: `the registry answer ${clock}, beside dated referral and WHOIS answers`,
      published: { registry: { at: time }, referral: {} },
      reads: registration('registry@undated, limited'),
      concludes: dates('whois@4'),
      differs: HOSTED_DATES,
    },
    {
      label: `the WHOIS answer ${clock}, and the registry does not answer`,
      published: { registry: null, whois: { at: time } },
      reads: registration('whois@undated, limited'),
      concludes: dates('none'),
    },
  ]),
  {
    label:
      'a stored registry answer is dated after its file was saved, beside a dated WHOIS answer',
    published: { storedRegistry: { at: at(10) } },
    reads: registration('registry@undated, limited'),
    concludes: dates('whois@4'),
    // A collector never leaves such a time in a response, so only the readers of a stored file can meet it.
    only: [
      'Case recheck from a saved Lookup',
      'Case recheck from an export',
      'export replay',
      'command-line brief',
    ],
  },
  {
    label: 'the referral answer has no time, beside a dated registry answer',
    published: { referral: { at: null } },
    reads: registration('registry@1'),
  },
  // What a DNS query established.
  {
    label: 'DNS answers that there are no records',
    published: { dns: NO_ANSWERS },
    reads: { a: 'absent@5', aaaa: 'absent@5', mx: 'absent@5', spf: 'absent@5', dmarc: 'absent@5' },
    differs: {
      'saved Bulk session': SESSION_ABSENCE,
      'Case checkpoints': MX_HOSTS,
      'Case recheck from a saved Lookup': MX_HOSTS,
    },
  },
  {
    label: 'every DNS query fails',
    published: {
      dns: {
        a: 'ETIMEOUT',
        aaaa: 'ESERVFAIL',
        mx: 'ETIMEOUT',
        spf: 'EREFUSED',
        dmarc: 'ESERVFAIL',
      },
    },
    reads: { a: 'unknown', aaaa: 'unknown', mx: 'unknown', spf: 'unknown', dmarc: 'unknown' },
  },
  {
    label: 'DNS answers hold a usable record beside one that was discarded',
    published: {
      dns: {
        ...FULL_DNS,
        a: [ADDRESS, 'not an address'],
        mx: [...FULL_DNS.mx, { priority: 10 }],
        spf: [...FULL_DNS.spf, 7],
      },
    },
    reads: {
      a: 'found@5, limited',
      mx: 'found@5, limited',
      spf: 'found@5, limited',
      dmarc: 'found@5',
    },
    differs: {
      'Case checkpoints': { ...WHOLE_DNS, reads: { dmarc: 'found@5, limited' } },
      'Case recheck from a saved Lookup': { ...WHOLE_DNS, reads: { dmarc: 'found@5, limited' } },
      'command-line brief': { ...WHOLE_DNS, reads: { dmarc: 'found@5, limited' } },
      'saved Bulk session': { ...WHOLE_DNS, reads: { dmarc: 'found, limited' } },
    },
  },
  // One DNS collection has one time, and it limits every answer. A receipt or a file time never stands in for it.
  ...(
    [
      ['is dated after the collection ended', at(10)],
      ['has a time that cannot be read', 'yesterday'],
    ] as const
  ).flatMap(([clock, dnsAt]): Scenario[] => [
    {
      label: `the DNS collection ${clock}, and found every record`,
      published: { dnsAt },
      reads: {
        ...registration('registry@1'),
        a: 'found@undated, limited',
        mx: 'found@undated, limited',
        spf: 'found@undated, limited',
        dmarc: 'found@undated, limited',
      },
    },
    {
      label: `the DNS collection ${clock}, and found no mail records`,
      published: { dnsAt, dns: { a: [ADDRESS] } },
      reads: { mx: 'unknown', spf: 'unknown', dmarc: 'unknown' },
    },
  ]),
  // Each mail query stands on its own, whatever limits the rest of the collection.
  {
    label:
      'the registry cuts its answer short, and the mail queries find a record, no record and no answer',
    published: {
      registry: { notice: CUT },
      dns: { ...FULL_DNS, spf: 'ENODATA', dmarc: 'ETIMEOUT' },
    },
    reads: { mx: 'found@5', spf: 'absent@5', dmarc: 'unknown' },
    differs: {
      'Case checkpoints': {
        ...WHOLE_DNS,
        reads: { mx: 'found@5, limited', spf: 'absent@5, limited' },
      },
      'Case recheck from a saved Lookup': {
        ...WHOLE_DNS,
        reads: { mx: 'found@5, limited', spf: 'absent@5, limited' },
      },
      'command-line brief': {
        ...WHOLE_DNS,
        reads: { mx: 'found@5, limited', spf: 'absent@5, limited' },
      },
      'saved Bulk session': {
        ...WHOLE_DNS,
        reads: { mx: 'found, limited', spf: 'absent, limited' },
      },
    },
  },
  // An answer that contradicts itself is neither a record nor an absence, and leaves the other answers alone.
  ...(
    [
      ['is stored with a status that denies it', { status: 'not_found', detail: 'no_data' }],
      ['is stored with a failure that a status calls complete', { detail: 'timeout' }],
    ] as const
  ).map(([stored, spf]): Scenario => ({
    label: `one mail record ${stored}, beside settled answers`,
    published: { outcomes: { spf } },
    reads: { mx: 'found@5', spf: 'unknown', dmarc: 'found@5' },
    differs: {
      'Case checkpoints': CHECKPOINT_RECORD,
      'Case recheck from a saved Lookup': CHECKPOINT_RECORD,
      ...ONE_LIMIT,
    },
  })),
  {
    label: 'one mail query is stored as finding a record that it does not hold',
    published: {
      dns: { ...FULL_DNS, spf: 'ENODATA' },
      outcomes: { spf: { status: 'success', detail: 'records' } },
    },
    reads: { mx: 'found@5', spf: 'unknown', dmarc: 'found@5' },
    differs: ONE_LIMIT,
  },
  {
    label: 'DNS records are stored with a status that denies them',
    published: {
      outcomes: {
        a: { status: 'not_found', detail: 'no_data' },
        mx: { status: 'not_found' },
        spf: { status: 'not_found', detail: 'no_data' },
        dmarc: { status: 'error' },
      },
    },
    // A failed query claims no answer, so the record beside it only stays limited.
    reads: {
      a: 'found@5, limited',
      mx: 'unknown',
      spf: 'unknown',
      dmarc: 'found@5, limited',
    },
    differs: {
      'Case checkpoints': CHECKPOINT_RECORD,
      'Case recheck from a saved Lookup': CHECKPOINT_RECORD,
    },
  },
  {
    label: 'empty DNS answers are stored with a failure that a status calls complete',
    published: {
      dns: NO_ANSWERS,
      outcomes: {
        a: { detail: 'timeout' },
        aaaa: { detail: 'server_failure' },
        mx: { detail: 'timeout' },
        spf: { detail: 'refused' },
        dmarc: { detail: 'timeout' },
      },
    },
    reads: { a: 'unknown', aaaa: 'unknown', mx: 'unknown', spf: 'unknown', dmarc: 'unknown' },
  },
];
