import { runMessageIntakeOperation, runPaymentReviewOperation, type MessageIntakeRequest, type MessageIntakeResponse, type PaymentReviewRequest, type PaymentReviewResponse } from '../message-intake-worker-model.ts';

type Request = MessageIntakeRequest | PaymentReviewRequest;
const worker = self as unknown as { postMessage(response: MessageIntakeResponse | PaymentReviewResponse): void; onmessage: ((event: MessageEvent<Request>) => void) | null };
let started = false;
async function review(request: Request) {
  if (request.kind === 'pdf' || (request.kind === 'payment-change' && [request.earlier.kind, request.incoming.kind].includes('pdf')))
    return (await import('../pdf-intake-worker.ts')).runPdfIntakeOperation(request);
  return request.kind === 'payment-change' ? runPaymentReviewOperation(request) : runMessageIntakeOperation(request);
}
worker.onmessage = event => {
  if (started) return;
  started = true;
  void review(event.data).then(result => worker.postMessage(result), () => worker.postMessage({ kind: 'error' }));
};
