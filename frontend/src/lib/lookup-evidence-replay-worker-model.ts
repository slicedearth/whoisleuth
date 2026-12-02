import { LOOKUP_EVIDENCE_REPLAY_MAX_BYTES, parseLookupEvidenceReplay, type LookupEvidenceReplay } from './analysis/lookup-evidence-replay.ts';
import { buildLookupEvidenceReplayDiff } from './analysis/lookup-evidence-replay-diff.ts';
import { lookupEvidenceRenewalSelectionFits } from './lookup-evidence-renewal-selection.ts';

export type LookupEvidenceReplayComparison = ReturnType<typeof buildLookupEvidenceReplayDiff>;
export type LookupEvidenceRenewalRow = NonNullable<LookupEvidenceReplay['registrationExpiry']> & Readonly<{ digest: string; exportedAt: string }>;
export type LookupEvidenceRenewalBatch = Readonly<{ rows: readonly LookupEvidenceRenewalRow[]; withoutExpiry: number; unreadable: number }>;
export type LookupEvidenceReplayRequest =
  | Readonly<{ kind: 'read'; file: Blob; expectedSha256: string }>
  | Readonly<{ kind: 'compare'; file: Blob; left: LookupEvidenceReplay }>
  | Readonly<{ kind: 'renewal'; files: readonly Blob[] }>;
export type LookupEvidenceReplayResponse =
  | { kind: 'read'; result: LookupEvidenceReplay }
  | { kind: 'compare'; result: LookupEvidenceReplayComparison }
  | { kind: 'renewal'; result: LookupEvidenceRenewalBatch }
  | { kind: 'error'; detail: string };

async function readEvidenceFile(file: Blob, options?: Parameters<typeof parseLookupEvidenceReplay>[1]) {
  if (file.size > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) throw new Error('Lookup evidence replay files are limited to 5 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return await parseLookupEvidenceReplay(bytes, options);
  } finally {
    bytes.fill(0);
  }
}

async function reviewRenewalBatch(files: readonly Blob[]): Promise<LookupEvidenceRenewalBatch> {
  if (!Array.isArray(files) || !files.length || !lookupEvidenceRenewalSelectionFits(files)) {
    throw new Error('The selection does not fit the renewal evidence limits.');
  }
  const rows: LookupEvidenceRenewalRow[] = [];
  let withoutExpiry = 0, unreadable = 0;
  for (const file of files) {
    try {
      const replay = await readEvidenceFile(file, { includeRegistrationExpiry: true });
      if (replay.registrationExpiry) rows.push({ ...replay.registrationExpiry, digest: replay.digestSha256, exportedAt: replay.exportedAt });
      else withoutExpiry++;
    } catch { unreadable++; }
  }
  return { rows, withoutExpiry, unreadable };
}

export async function runLookupEvidenceReplayOperation(request: LookupEvidenceReplayRequest): Promise<LookupEvidenceReplayResponse> {
  try {
    if (request.kind === 'renewal') return { kind: 'renewal', result: await reviewRenewalBatch(request.files) };
    if (request.kind !== 'read' && request.kind !== 'compare') throw new TypeError('The evidence replay operation is unsupported.');
    const replay = await readEvidenceFile(request.file, request.kind === 'read' ? { expectedSha256: request.expectedSha256 } : undefined);
    return request.kind === 'read' ? { kind: 'read', result: replay }
      : { kind: 'compare', result: buildLookupEvidenceReplayDiff(request.left, replay) };
  } catch (error) {
    return { kind: 'error', detail: error instanceof Error ? error.message : 'The selected evidence could not be replayed.' };
  }
}
