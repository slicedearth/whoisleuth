import { registryDateIso } from '../evidence/registry-dates.mts';
import { registrationFieldSource, type RegistrationProvenance, type RegistrationSupplier } from '../evidence/registration-nameservers.mts';

/** The part of a saved Bulk row that describes when its current registration was created. */
export type BulkCreationRecord = RegistrationProvenance & Readonly<{ createdDate?: string | null | undefined; observedAt?: string | null | undefined }>;

/**
 * The creation date that one Bulk row supports, with the source that supplied it. The collected value already follows the
 * Lookup date rule, so nothing is chosen again here. An unreadable date, or one later than the check itself, is unknown.
 */
export function bulkCreationDate(record: BulkCreationRecord | null | undefined): Readonly<{ iso: string; source: RegistrationSupplier | null }> | null {
  const iso = registryDateIso(record?.createdDate);
  if (!record || !iso || record.observedAt && iso > record.observedAt) return null;
  return { iso, source: registrationFieldSource(record, 'createdDate') };
}
