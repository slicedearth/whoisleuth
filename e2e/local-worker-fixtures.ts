import type { Page, Route } from '@playwright/test';

/** The local workers that a save of a large list can take. They are named apart, although they run the same script. */
export const LARGE_SAVE_WORKERS = ['verification', 'preparation'] as const;
export type LargeSaveWorker = typeof LARGE_SAVE_WORKERS[number];
/** Ask for the script of every worker under an address of its own, so that a test can tell them apart and no cache answers. */
export async function routeLargeSaveWorkers(page: Page, answer: (worker: LargeSaveWorker, route: Route) => Promise<void>) {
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
    const worker = LARGE_SAVE_WORKERS.find(known => name?.endsWith(known));
    return worker ? answer(worker, route) : route.continue();
  });
}
