export const BROWSER_WORKER_OPERATION_TIMEOUT_MS = 60_000;

/** The worker could not be constructed, so nothing was sent to it. An error that a worker reports later does not prove this. */
export class BrowserWorkerUnavailableError extends Error {}

/** One local operation with shared cancellation, deadline and teardown. */
export function runBrowserWorkerOperation<Request, Result>(request: Request, options: Readonly<{
  createWorker: () => Worker;
  readResponse: (value: unknown) => Result;
  signal?: AbortSignal;
  timeoutMs?: number;
  transfer?: readonly Transferable[];
  messages: Readonly<{
    cancelled: string;
    unavailable: string;
    timeout: string;
    unreadable: string;
    send: string;
  }>;
}>): Promise<Result> {
  const { messages } = options;
  if (options.signal?.aborted) return Promise.reject(new DOMException(messages.cancelled, 'AbortError'));
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try { worker = options.createWorker(); }
    catch { reject(new BrowserWorkerUnavailableError(messages.unavailable)); return; }
    let settled = false;
    const timeoutMs = Number.isSafeInteger(options.timeoutMs) && options.timeoutMs! > 0 && options.timeoutMs! <= 600_000
      ? options.timeoutMs! : BROWSER_WORKER_OPERATION_TIMEOUT_MS;
    const timer = setTimeout(() => fail(new Error(messages.timeout)), timeoutMs);
    function cleanup() {
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    }
    function fail(error: unknown) { if (!settled) { cleanup(); reject(error); } }
    function abort() { fail(new DOMException(messages.cancelled, 'AbortError')); }
    worker.onmessage = (event: MessageEvent<unknown>) => {
      if (settled) return;
      try { const result = options.readResponse(event.data); cleanup(); resolve(result); }
      catch (error) { fail(error instanceof Error ? error : new Error(messages.unreadable)); }
    };
    worker.onerror = (event) => { event.preventDefault(); fail(new Error(messages.unavailable)); };
    worker.onmessageerror = () => fail(new Error(messages.unreadable));
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) { abort(); return; }
    try { if (options.transfer) worker.postMessage(request, [...options.transfer]); else worker.postMessage(request); }
    catch { fail(new Error(messages.send)); }
  });
}
