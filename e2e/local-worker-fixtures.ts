import { expect, type Page, type Route } from '@playwright/test';

/** The local workers that a save of a large list can take. They are named apart, although they run the same script. */
export const LARGE_SAVE_WORKERS = ['verification', 'preparation'] as const;
export type LargeSaveWorker = typeof LARGE_SAVE_WORKERS[number];
/** The worker that only sizes lists after the page saved them itself. */
export const MEASURING_WORKER = 'measurement';
type LocalWorker = LargeSaveWorker | typeof MEASURING_WORKER;

/** Ask for the script of every worker under an address of its own, so that a test can tell them apart and no cache answers. */
export async function routeLargeSaveWorkers<Worker extends LocalWorker = LargeSaveWorker>(page: Page, answer: (worker: Worker, route: Route) => Promise<void>, workers: readonly LocalWorker[] = LARGE_SAVE_WORKERS) {
  await page.addInitScript(() => {
    let started = 0;
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        const address = new URL(url, location.href);
        address.searchParams.set('worker', options?.name ?? '');
        address.searchParams.set('started', `${performance.timeOrigin}-${++started}`);
        super(address, options);
      }
    };
  });
  await page.route('**/browser-local-data.worker*', route => {
    const name = new URL(route.request().url()).searchParams.get('worker');
    const worker = workers.find(known => name?.endsWith(known));
    return worker ? answer(worker as Worker, route) : route.continue();
  });
}

/**
 * Hold the next save that the page makes itself, without a worker. It stops after the stored lists were read and before anything is
 * written, at the work in between: a digest for plain records, or the encryption of protected ones.
 */
export async function holdPageSave(page: Page, step: 'digest' | 'encrypt') {
  await page.evaluate(step => {
    const crypto = SubtleCrypto.prototype, work = crypto[step] as (...input: unknown[]) => Promise<ArrayBuffer>;
    const databases = IDBDatabase.prototype, open = databases.transaction, state = { read: false, held: false, release: () => {} };
    const released = new Promise<void>(resolve => { state.release = resolve; });
    Reflect.set(window, 'heldPageSave', state);
    databases.transaction = function (this: IDBDatabase, ...input: Parameters<typeof open>) {
      const transaction = open.apply(this, input);
      transaction.addEventListener('complete', () => { state.read = true; });
      return transaction;
    };
    Reflect.set(crypto, step, async function (this: SubtleCrypto, ...input: unknown[]) {
      if (state.read && !state.held) {
        state.held = true;
        databases.transaction = open;
        await released;
      }
      return work.apply(this, input);
    });
  }, step);
  const held = () => page.evaluate(() => (Reflect.get(window, 'heldPageSave') as { held: boolean }).held);
  return {
    reached: () => expect.poll(held, 'the page reads the lists and saves them itself').toBe(true),
    release: () => page.evaluate(() => { (Reflect.get(window, 'heldPageSave') as { release: () => void }).release(); }),
  };
}
