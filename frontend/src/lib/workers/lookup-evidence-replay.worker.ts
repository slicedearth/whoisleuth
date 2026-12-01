import { runLookupEvidenceReplayOperation, type LookupEvidenceReplayRequest, type LookupEvidenceReplayResponse } from '../lookup-evidence-replay-worker-model.ts';

const worker = self as unknown as {
  postMessage: (response: LookupEvidenceReplayResponse) => void;
  onmessage: ((event: MessageEvent<LookupEvidenceReplayRequest>) => void) | null;
};

worker.onmessage = async ({ data: request }) => {
  worker.onmessage = null;
  worker.postMessage(await runLookupEvidenceReplayOperation(request));
};
