import { goto } from '$app/navigation';
import { handlesLocalLink } from './link-activation.ts';

// View selectors share link and history behaviour with anchors, but replace
// the content under the selector rather than jumping to the new heading.
export function switchView(event: MouseEvent): void {
  if (!handlesLocalLink(event)) return;
  const link = event.currentTarget as HTMLAnchorElement;
  if (!link.hash) return;
  event.preventDefault();
  if (link.hash !== location.hash) void goto(link.hash, { reset: false });
}

/** Reveal the active item along the strip only. Scrolling its ancestors moves the page. */
export function revealSection(strip: HTMLElement, item: HTMLElement) {
  if (strip.scrollWidth <= strip.clientWidth) return;
  const start = item.getBoundingClientRect().left - strip.getBoundingClientRect().left;
  if (start >= 16 && start + item.offsetWidth <= strip.clientWidth - 16) return;
  strip.scrollLeft += start - (strip.clientWidth - item.offsetWidth) / 2;
}

/** Track real overflow without interrupting a swipe to browse the other sections. */
export function sectionStrip(strip: HTMLElement) {
  function edges() {
    const distance =
      getComputedStyle(strip).direction === 'rtl'
        ? strip.scrollWidth - strip.clientWidth + strip.scrollLeft
        : strip.scrollLeft;
    strip.toggleAttribute('data-more-left', distance > 4);
    strip.toggleAttribute('data-more-right', distance + strip.clientWidth < strip.scrollWidth - 4);
  }
  function selected() {
    const item = strip.querySelector<HTMLElement>(
      ':scope > :is([aria-current="page"], [aria-selected="true"], [aria-pressed="true"])',
    );
    if (item) revealSection(strip, item);
    edges();
  }
  // Measuring a changing tab during resize delivery can force a second
  // layout while deferred styles are loading. Read the settled strip once.
  let frame = 0;
  const size = new ResizeObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      selected();
    });
  });
  // A view can replace its entire group without resizing the strip.
  function observeItems() {
    size.disconnect();
    size.observe(strip);
    for (const item of strip.children) size.observe(item);
  }
  const selection = new MutationObserver(changes => {
    if (changes.some(change => change.type === 'childList' && change.target === strip)) observeItems();
    if (changes.some(change => change.type === 'attributes')) selected();
  });
  observeItems();
  selection.observe(strip, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-current', 'aria-selected', 'aria-pressed', 'dir'],
  });
  strip.addEventListener('scroll', edges, { passive: true });
  return () => {
    size.disconnect();
    cancelAnimationFrame(frame);
    selection.disconnect();
    strip.removeEventListener('scroll', edges);
  };
}
