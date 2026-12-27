/** Keep keyboard and post-operation focus clear of sticky controls and viewport edges. */
export function keepFocusBelow(
  container: HTMLElement,
  boundary: () => HTMLElement | null | undefined,
  lowerBoundary?: () => HTMLElement | null | undefined,
) {
  let pointerActive = false;
  const startPointer = () => { pointerActive = true; };
  const endPointer = () => { pointerActive = false; };
  const reveal = () => {
    const target = document.activeElement, surface = boundary();
    // Moving a pressed target can change what receives pointer release. Modal
    // controls belong to their own scroll container, not the page behind it.
    // A touch on plain text can focus the whole tabindex="-1" container
    // after pointerup. Only its descendants need positioning below the bar.
    if (pointerActive || !surface || target === container || !(target instanceof HTMLElement)
      || !container.contains(target) || surface.contains(target) || target.closest('dialog[open]')) return;
    const edge = surface.getBoundingClientRect(), control = target.getBoundingClientRect();
    if (edge.bottom <= 0 || control.bottom <= edge.top) return;
    const dock = lowerBoundary?.()?.getBoundingClientRect();
    const top = edge.bottom + 12;
    const bottom = (dock?.height ? Math.min(dock.top, window.innerHeight) : window.innerHeight) - 12;
    // Keep a short field and its live feedback together when they fit.
    const group = target.closest('[data-focus-group]')?.getBoundingClientRect();
    const position = group && group.height <= bottom - top ? group : control;
    // The first scroll region of a disclosure needs its summary in view too.
    // Leave room for the region itself when text is enlarged.
    const previous = target.previousElementSibling;
    const heading = previous?.tagName === 'SUMMARY' && target.getAttribute('role') === 'region'
      ? previous.getBoundingClientRect() : null;
    const start = heading && position.top - heading.top <= (bottom - top) / 2
      ? heading.top : position.top;
    if (start < top) {
      window.scrollBy({ top: Math.floor(start - top), behavior: 'instant' });
    } else if (position.bottom > bottom && position.bottom - position.top <= bottom - top) {
      // Native focus scrolling can leave a fractional lower edge clipped. Round
      // outward and retain clearance without hiding an oversized target's top.
      window.scrollBy({ top: Math.ceil(position.bottom - bottom), behavior: 'instant' });
    }
  };
  container.addEventListener('pointerdown', startPointer, true);
  window.addEventListener('pointerup', endPointer, true);
  window.addEventListener('pointercancel', endPointer, true);
  window.addEventListener('blur', endPointer);
  // Clear enclosing chrome before any sticky controls inside the focused view.
  container.addEventListener('focusin', reveal, { capture: true });
  return { reveal, destroy() {
    container.removeEventListener('pointerdown', startPointer, true);
    window.removeEventListener('pointerup', endPointer, true);
    window.removeEventListener('pointercancel', endPointer, true);
    window.removeEventListener('blur', endPointer);
    container.removeEventListener('focusin', reveal, { capture: true });
  } };
}
