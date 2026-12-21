// Keep the homepage independent of the full Case workspace. The demo-model
// checks compare this compact projection against the retained observations.
const changedFields = {
  'credential-lure': ['Risk score', 'Risk factors', 'DMARC', 'Website check detail', 'Page title'],
  'character-edit': ['Website activity', 'Website check detail', 'Page title'],
  'alternate-tld': ['Confidence', 'Website check detail'],
};

export type PreviewId = keyof typeof changedFields;

export function previewTimeline(id: PreviewId) {
  return [
    { label: 'Initial observation', capturedAt: '2026-06-26T11:15:00.000Z', repeated: false, changes: [] },
    { label: 'Repeated observation', capturedAt: '2026-06-27T11:15:00.000Z', repeated: true, changes: [] },
    { label: 'Material change', capturedAt: '2026-07-01T11:15:00.000Z', repeated: false, changes: [...changedFields[id]] },
  ] as const;
}
