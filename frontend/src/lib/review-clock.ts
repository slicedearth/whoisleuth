import { readable } from 'svelte/store';

/** Calls `refresh` now, every minute that the page is visible, and whenever somebody comes back to it. */
function whileMounted(refresh: () => void): (() => void) | undefined {
  refresh();
  if (typeof window === 'undefined') return;
  const visible = () => { if (document.visibilityState === 'visible') refresh(); };
  const timer = window.setInterval(visible, 60_000);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('focus', refresh);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('focus', refresh);
  };
}

/** One clock for mounted review views; no persisted timestamps are changed. */
export const reviewClock = readable(Date.now(), (set) => whileMounted(() => set(Date.now())));

/** Counts those moments, for a view that keeps a result. A clock that was set back can show a time that it showed before. */
export const reviewClockChecks = readable(0, (_set, update) => whileMounted(() => update((count) => count + 1)));

/** Whether a result made at `at`, which holds until `next`, must be made again. A device clock that was set back also ends it. */
export const reviewTimeChanged = (at: number, next: number | null, now: number) => now < at || (next !== null && now >= next);
