import { LOOKUP_EVIDENCE_REPLAY_MAX_BYTES, parseLookupEvidenceReplay, type LookupEvidenceReplay } from './analysis/lookup-evidence-replay.ts';
import { buildLookupEvidenceReplayDiff } from './analysis/lookup-evidence-replay-diff.ts';
import { lookupEvidenceRenewalSelectionFits } from './lookup-evidence-renewal-selection.ts';
import { MAX_ZEEK_DNS_BYTES, previewZeekDns, type ZeekDnsPreview, type ZeekDnsSelection } from '../../../packages/interchange/zeek-dns-preview.mts';
import type { DnsChangeObservation } from '../../../packages/investigation/dns-change-verification.mts';

export type LookupEvidenceReplayComparison = ReturnType<typeof buildLookupEvidenceReplayDiff>;
export type LookupEvidenceRenewalRow = NonNullable<LookupEvidenceReplay['registrationExpiry']> & Readonly<{ digest: string; exportedAt: string }>;
export type LookupEvidenceRenewalBatch = Readonly<{ rows: readonly LookupEvidenceRenewalRow[]; withoutExpiry: number; unreadable: number }>;
export type LookupEvidenceReplayRequest =
  | Readonly<{ kind: 'read'; file: Blob; expectedSha256: string }>
  | Readonly<{ kind: 'compare'; file: Blob; left: LookupEvidenceReplay }>
  | Readonly<{ kind: 'zeek'; file: Blob; selection: ZeekDnsSelection }>
  | Readonly<{ kind: 'renewal'; files: readonly Blob[] }>
  | Readonly<{ kind: 'dns_change'; file: Blob }>;
/** Only the DNS change projection leaves the worker; the rest of the saved Lookup stays there. */
export type LookupEvidenceDnsChangeRead = Readonly<{ observation: DnsChangeObservation | null }>;
export type LookupEvidenceReplayResponse =
  | { kind: 'read'; result: LookupEvidenceReplay }
  | { kind: 'compare'; result: LookupEvidenceReplayComparison }
  | { kind: 'zeek'; result: ZeekDnsPreview }
  | { kind: 'renewal'; result: LookupEvidenceRenewalBatch }
  | { kind: 'dns_change'; result: LookupEvidenceDnsChangeRead }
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
    if (request.kind === 'dns_change') {
      const replay = await readEvidenceFile(request.file, { includeDnsChangeObservation: true });
      return { kind: 'dns_change', result: { observation: replay.dnsChangeObservation ?? null } };
    }
    if (request.kind === 'zeek') {
      if (request.file.size === 0 || request.file.size > MAX_ZEEK_DNS_BYTES) throw new TypeError('Choose a non-empty Zeek DNS JSONL excerpt of at most 384 KiB.');
      const bytes = new Uint8Array(await request.file.arrayBuffer());
      try { return { kind: 'zeek', result: previewZeekDns(bytes, request.selection) }; }
      finally { bytes.fill(0); }
    }
    if (request.kind !== 'read' && request.kind !== 'compare') throw new TypeError('The evidence replay operation is unsupported.');
    const replay = await readEvidenceFile(request.file, request.kind === 'read' ? { expectedSha256: request.expectedSha256 } : undefined);
    return request.kind === 'read' ? { kind: 'read', result: replay }
      : { kind: 'compare', result: buildLookupEvidenceReplayDiff(request.left, replay) };
  } catch (error) {
    return { kind: 'error', detail: error instanceof Error ? error.message : 'The selected evidence could not be replayed.' };
  }
}
