import type { BulkAgeFilter, BulkMailFilter, BulkSourceFilter } from './bulk-review-model.ts';

// The same stored value can mean different things in different filters.
export const sourceLabels: Readonly<Record<BulkSourceFilter, string>> = {
  '': 'Any coverage',
  complete: 'A completed source, none limited',
  limited: 'At least one limited source',
  unrecorded: 'No usable source outcome recorded',
};

export const ageLabels: Readonly<Record<BulkAgeFilter, string>> = {
  '': 'Any observed age',
  new_30: '30 days or newer',
  new_365: '31 to 365 days',
  older_365: 'Older than 365 days',
  unknown: 'Not observed',
};

export const mailLabels: Readonly<Record<BulkMailFilter, string>> = {
  '': 'Any mail state',
  mail: 'MX observed',
  no_mail: 'No MX observed',
  authenticated: 'MX, SPF and DMARC observed',
  auth_gap: 'MX observed, SPF or DMARC gap',
  unknown: 'Incomplete evidence',
};

export const signalOptions = [
  ['favicon', 'Favicon'],
  ['password', 'Password field'],
  ['phishing', 'Phishing language'],
  ['asset_reuse', 'Official assets'],
  ['idn', 'IDN / confusable'],
] as const;
