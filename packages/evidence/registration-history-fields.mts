/** The registration fields that a field history can explain. It has no imports, so command parsing stays small. */
export const REGISTRATION_HISTORY_FIELDS = ['registrar', 'created', 'expires', 'nameservers'] as const;
export type RegistrationHistoryField = typeof REGISTRATION_HISTORY_FIELDS[number];
