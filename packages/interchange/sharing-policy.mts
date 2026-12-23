/** Sharing declarations are not encryption, redaction or an authority to disclose. */
export const TLP_MARKINGS = ['clear', 'green', 'amber', 'amber-strict', 'red'] as const;
export const RECIPIENT_SCOPES = ['public', 'community', 'organization', 'named-recipients'] as const;
export type TlpMarking = typeof TLP_MARKINGS[number];
export type RecipientScope = typeof RECIPIENT_SCOPES[number];

const RISKY_KEYS = new Set([
  'authorization', 'cookie', 'cookies', 'credential', 'credentials', 'email', 'emails',
  'entities', 'password', 'phone', 'raw', 'rawrdap', 'rawwhois', 'registrant', 'session', 'token',
]);
const MARKING_KEYS = new Set([
  'informationmarking', 'marking', 'markings', 'sharingmarking',
  'tlp', 'tlplabel', 'tlpmarking', 'trafficlightprotocol',
]);

export function markingFromText(value: string): TlpMarking | null {
  const normalized = value.toUpperCase().replace(/\s+/gu, '').replace('TLP:', '').replace('+STRICT', '-STRICT').toLowerCase();
  return TLP_MARKINGS.includes(normalized as TlpMarking) ? normalized as TlpMarking : null;
}

export function expectedScope(marking: TlpMarking): RecipientScope {
  if (marking === 'clear') return 'public';
  if (marking === 'green') return 'community';
  if (marking === 'red') return 'named-recipients';
  return 'organization';
}

export function tlpLabel(marking: TlpMarking): `TLP:${string}` {
  return `TLP:${marking === 'amber-strict' ? 'AMBER+STRICT' : marking.toUpperCase()}`;
}

/** Only a TLP namespace tag declares handling rules. Free text and ordinary colour labels do not. */
function mispMarking(value: unknown): TlpMarking | null {
  return typeof value === 'string' && /^tlp:/iu.test(value.trim()) ? markingFromText(value) : null;
}

export function mispTagMarkings(tags: unknown): TlpMarking[] {
  const markings = new Set<TlpMarking>();
  if (Array.isArray(tags)) for (const tag of tags) {
    const marking = mispMarking(tag?.name);
    if (marking) markings.add(marking);
  }
  return TLP_MARKINGS.filter(marking => markings.has(marking));
}

/** Older MISP imports retained their structured tags only as provenance labels. */
export function claimSharingMarkings(provenance: { format: string; markings: readonly string[]; labels: readonly string[] }) {
  const result = new Set(provenance.markings);
  if (provenance.format === 'misp') for (const label of provenance.labels) {
    const marking = mispMarking(label);
    if (marking) result.add(tlpLabel(marking));
  }
  return [...result];
}

/** Scan an already admitted, byte/node/depth-bounded JSON tree, not arbitrary objects. */
export function scanSharingMetadata(root: Record<string, unknown>): Readonly<{
  importedMarkings: readonly TlpMarking[];
  riskyKeyCount: number;
}> {
  const stack: Array<{ value: unknown; marking: boolean }> = [{ value: root, marking: false }];
  const markings = new Set<TlpMarking>();
  let riskyKeyCount = 0;
  while (stack.length) {
    const next = stack.pop()!;
    if (typeof next.value === 'string') {
      if (next.marking) {
        const marking = markingFromText(next.value);
        if (marking) markings.add(marking);
      }
    } else if (Array.isArray(next.value)) {
      for (const value of next.value) stack.push({ value, marking: next.marking });
    } else if (next.value && typeof next.value === 'object') {
      const item = next.value as Record<string, unknown>;
      const event = item.Event as Record<string, unknown> | undefined;
      if (event && (Array.isArray(event.Attribute) || Array.isArray(event.Object))) {
        const readAttributes = (attributes: unknown) => {
          if (Array.isArray(attributes)) for (const attribute of attributes) {
            for (const label of mispTagMarkings(attribute?.Tag)) markings.add(label);
          }
        };
        for (const label of mispTagMarkings(event.Tag)) markings.add(label);
        readAttributes(event.Attribute);
        if (Array.isArray(event.Object)) for (const object of event.Object) readAttributes(object?.Attribute);
      }
      if (item.origin === 'external_import' && item.format === 'misp' && Array.isArray(item.labels)) {
        for (const label of item.labels) {
          const marking = mispMarking(label);
          if (marking) markings.add(marking);
        }
      }
      for (const [key, value] of Object.entries(next.value)) {
        const normalized = key.toLowerCase().replace(/[^a-z0-9]/gu, '');
        if (RISKY_KEYS.has(normalized)) riskyKeyCount++;
        stack.push({ value, marking: MARKING_KEYS.has(normalized) });
      }
    }
  }
  return { importedMarkings: [...markings], riskyKeyCount };
}
