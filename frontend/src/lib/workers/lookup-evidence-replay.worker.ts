import { LOOKUP_EVIDENCE_REPLAY_MAX_BYTES, parseLookupEvidenceReplay } from '../analysis/lookup-evidence-replay.ts';
import { buildLookupEvidenceReplayDiff } from '../analysis/lookup-evidence-replay-diff.ts';
import type { LookupEvidenceReplayRequest, LookupEvidenceReplayResponse } from '../lookup-evidence-replay-worker.ts';

const worker = self as unknown as {
  postMessage: (response: LookupEvidenceReplayResponse) => void;
  onmessage: ((event: MessageEvent<LookupEvidenceReplayRequest>) => void) | null;
};

worker.onmessage = async ({ data: request }) => {
  worker.onmessage = null;
  try {
    if (request.file.size > LOOKUP_EVIDENCE_REPLAY_MAX_BYTES) throw new Error('Lookup evidence replay files are limited to 5 MB.');
    const bytes = new Uint8Array(await request.file.arrayBuffer());
    try {
      const replay = await parseLookupEvidenceReplay(bytes, request.kind === 'read' ? { expectedSha256: request.expectedSha256 } : {});
      worker.postMessage(request.kind === 'read' ? { kind: 'read', result: replay }
        : { kind: 'compare', result: buildLookupEvidenceReplayDiff(request.left, replay) });
    } finally {
      bytes.fill(0);
    }
  } catch (error) {
    worker.postMessage({ kind: 'error', detail: error instanceof Error ? error.message : 'The selected evidence could not be replayed.' });
  }
};
