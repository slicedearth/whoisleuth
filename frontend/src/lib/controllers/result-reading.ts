import { getContext, setContext } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';

const reading = Symbol('result-reading');
type Visit = { position: number; restore: () => void; focus?: HTMLElement | undefined };

// History gets only an opaque visit number. The view, elements and restoration
// callbacks live no longer than the current result, including in a shared tab.
export function resultHistory(capture: () => () => void, restore: (visit: Visit) => void) {
  const visits = new Map<number, Visit>();
  let current = 0;
  let initialHash = '';
  let serial = 0;
  let generation = 0;
  function snapshot(focus?: HTMLElement): Visit {
    return { position: window.scrollY, restore: capture(), focus };
  }
  function show(href: string, update: () => void, focus?: HTMLElement) {
    if (!visits.size) initialHash = location.hash;
    visits.set(
      current,
      snapshot(
        focus ??
          (document.activeElement instanceof HTMLElement ? document.activeElement : undefined),
      ),
    );
    update();
    current = ++serial;
    visits.set(current, snapshot());
    if (visits.size > 100) visits.delete(visits.keys().next().value!);
    void goto(href || location.pathname + location.search, {
      shallow: true,
      state: { ...page.state, reading: [generation, current] },
    });
  }
  setContext(reading, show);
  function back() {
    const leaving = current;
    const last = snapshot();
    const expected = generation;
    // Let the router restore the entry before reading its transient state.
    requestAnimationFrame(() => {
      if (expected !== generation || !visits.size) return;
      const { reading: entry } = page.state;
      if (!entry && location.hash !== initialHash) return;
      const to = entry ? (entry[0] === generation ? entry[1] : undefined) : 0;
      const destination = to === undefined ? null : visits.get(to);
      if (!destination || to === undefined || current !== leaving || current === to) return;
      visits.set(leaving, last);
      current = to;
      restore(destination);
    });
  }
  return {
    show,
    back,
    reset() {
      generation++;
      current = 0;
      visits.clear();
    },
  };
}

export function readingChoice() {
  return getContext<(url: string, update: () => void, focus?: HTMLElement) => void>(reading);
}
