import { hasUnsafeRetainedText } from '../interchange/retained-text.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { selectedCaseResponseObject } from './case-response-object.mts';
import type { CaseRecord, CaseResponseMutation } from './case-record-contracts.mts';

export const ADVERTISEMENT_LIBRARY_SOURCE = 'Analyst-supplied advertisement transparency record';

type AdvertisementDetails = Readonly<{ library: string; creativeId: string; advertiser: string; market: string; lastShown: string }>;

/** Translate a selected library entry to an ordinary Case pin, not an observed delivery. */
export function prepareCaseAdvertisementPin(record: CaseRecord, selected: string, details: AdvertisementDetails) {
  const responseObject = selectedCaseResponseObject(record, selected);
  if (responseObject?.kind !== 'advertisement') throw new TypeError('Select an exact advertisement object in this Case.');
  const line = (raw: string, label: string, limit: number) => {
    if (raw.length > limit || hasUnsafeRetainedText(raw) || /[\r\n@]|:\/\//u.test(raw)) {
      throw new TypeError(`${label} must be a bounded label without URLs or addresses.`);
    }
    return raw.trim();
  };
  const library = line(details.library, 'Library name', 80);
  const creativeId = details.creativeId.trim();
  if (!library || !/^[A-Za-z0-9._:-]{1,128}$/u.test(creativeId)) throw new TypeError('Supply a library name and the displayed creative ID.');
  const advertiser = line(details.advertiser, 'Displayed advertiser', 120);
  const market = line(details.market, 'Displayed market', 80);
  const lastShown = details.lastShown;
  if (lastShown && (!/^\d{4}-\d{2}-\d{2}$/u.test(lastShown)
    || normalizeExplicitIsoTimestamp(`${lastShown}T00:00:00.000Z`)?.slice(0, 10) !== lastShown)) {
    throw new TypeError('Enter the library’s last-shown date as a calendar date.');
  }
  return {
    label: 'Advertisement library record',
    value: [`Library: ${library}`, `Creative ID: ${creativeId}`,
      ...(advertiser ? [`Displayed advertiser: ${advertiser}`] : []),
      ...(market ? [`Displayed market: ${market}`] : []),
      ...(lastShown ? [`Last shown (platform reported): ${lastShown}`] : []),
    ].join('\n'),
    source: ADVERTISEMENT_LIBRARY_SOURCE, sourceState: 'reported', observedAt: null,
    completeness: 'unknown', responseObject,
    limitations: ['Platform-reported information, not proof of authorisation, delivery or observed landing-page content.'],
  } satisfies NonNullable<CaseResponseMutation['evidencePin']>;
}
