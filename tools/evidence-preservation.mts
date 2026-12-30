/** Handoffs for the unified Lookup registration and resolver projections.
 * Source values and clocks in fixture expectations stay outside this contract. */
export type Field = 'registrar' | 'created' | 'expires' | 'nameservers'
  | 'a' | 'aaaa' | 'mx' | 'spf' | 'dmarc';

export type Keeps = Readonly<{
  because: string;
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
  check?: 'observed' | 'receipt';
  /** What becomes of a limited value: shown with its limit, kept only if a record was found, or withheld. */
  limited: 'marked' | 'found records only' | 'withheld';
}>;

export const REGISTRATION = ['registrar', 'created', 'expires', 'nameservers'] as const,
  ADDRESSES = ['a', 'aaaa'] as const,
  MAIL = ['mx', 'spf', 'dmarc'] as const;

/** What each consumer is meant to keep. This is a statement of the design, so change it only when the design changes. */
export const PRESERVATION = {
  'Lookup page': {
    because: 'Registration key facts attribute a publication. Resolver results have a separate evidence view.',
    fields: REGISTRATION, clock: true, concludes: false, limited: 'marked',
  },
  'Case snapshot': {
    because: 'A compact history point keeps mail flags and one check time, not the detailed address answers or per-source clocks.',
    fields: [...REGISTRATION, ...MAIL],
    check: 'observed',
    clock: false,
    datesMail: true,
    concludes: true,
    limited: 'found records only',
  },
  'Case checkpoints': {
    because: 'Selected facts keep their own time and limits. An undated fact cannot support a dated checkpoint.',
    fields: [...REGISTRATION, ...ADDRESSES, ...MAIL],
    clock: true,
    needsClock: true,
    concludes: false,
    limited: 'marked',
  },
  'Case recheck from a saved Lookup': {
    because: 'A recheck requires an observation clock. The file’s save time cannot replace it.',
    fields: [...REGISTRATION, ...ADDRESSES, ...MAIL],
    clock: true,
    needsClock: true,
    concludes: false,
    limited: 'marked',
  },
  // An export carries mail records only for a claim check, and its reader says which fields it cannot recheck.
  'Case recheck from an export': {
    because: 'The portable recheck reader does not admit mail flags from the separate claim projection.',
    fields: [...REGISTRATION, ...ADDRESSES],
    clock: true,
    needsClock: true,
    concludes: false,
    limited: 'marked',
  },
  'export replay': {
    because: 'Replay lists the recorded facts, not the separate mail claims or a compact check time.',
    fields: [...REGISTRATION, ...ADDRESSES],
    clock: true,
    concludes: false,
    limited: 'marked',
  },
  'command-line brief': {
    because: 'The summary retains source-qualified registration and mail facts, not address lists.',
    fields: [...REGISTRATION, ...MAIL],
    clock: true,
    concludes: true,
    limited: 'marked',
  },
  // A compact response has no source times for its values, and a receipt time is not one.
  'Bulk row': {
    because: 'A compact row has source and query states but no individual publication clocks.',
    fields: [...REGISTRATION, ...ADDRESSES, ...MAIL],
    clock: false,
    datesMail: true,
    concludes: true,
    limited: 'marked',
  },
  'saved Bulk session': {
    because: 'The saved summary drops per-query diagnostics. Empty address lists cannot establish absence.',
    fields: [...REGISTRATION, ...ADDRESSES, ...MAIL],
    clock: false,
    datesMail: true,
    concludes: true,
    limited: 'marked',
  },
  // Monitor stores no limits, so it stores no limited value. It does not store addresses.
  'Monitor from Lookup': {
    because: 'The list keeps dated checks, not address sets or a limit per value. Limited values cannot form baselines.',
    fields: [...REGISTRATION, ...MAIL],
    check: 'observed',
    clock: false,
    concludes: true,
    limited: 'withheld',
  },
  'Monitor from Bulk': {
    because: 'The row supplies only receipt time. No address sets or limited values enter the change baseline.',
    fields: [...REGISTRATION, ...MAIL],
    check: 'receipt',
    clock: false,
    concludes: true,
    limited: 'withheld',
  },
  'scheduled Monitor check': {
    because: 'The schedule records its check and selected publication. It drops address lists and cannot store per-value limits.',
    fields: [...REGISTRATION, ...MAIL],
    check: 'observed',
    clock: false,
    concludes: true,
    limited: 'withheld',
  },
} as const satisfies Record<string, Keeps>;
