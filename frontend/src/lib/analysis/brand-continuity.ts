import { reviewHarInput } from '../../../../packages/investigation/har-intake.mts';
import { previewZeekDns } from '../../../../packages/interchange/zeek-dns-preview.mts';
import { normalizeDomain } from '../../../../packages/evidence/domain-name.mts';

export async function endpointSightings(bytes: Uint8Array, source: 'har' | 'dns', hostname: string, reviewedAt: string) {
  if (source === 'dns') {
    const preview = previewZeekDns(bytes, { hostname });
    return { partial: Boolean(preview.counts.unreadable || preview.counts.omitted),
      rows: preview.rows.map(row => ({ source, at: row.eventAt, position: row.line })) };
  }
  const { report } = await reviewHarInput(bytes, reviewedAt);
  const sightings = report.harReview?.entries.filter(row => row.origin && normalizeDomain(row.origin) === hostname) ?? [];
  return { partial: report.coverage.state !== 'reviewed' || sightings.length > 100,
    rows: sightings.slice(0, 100).map(row => ({ source, at: row.startedAt, position: row.sequence })) };
}
