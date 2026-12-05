/** Support horizontal arrow scrolling on an explicitly focusable overflow region. */
export function horizontalKeyboardScroll(region: HTMLElement) {
  function onKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.target !== region || event.isComposing
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!direction || region.scrollWidth <= region.clientWidth) return;
    const { overflowX } = getComputedStyle(region);
    if (overflowX !== 'auto' && overflowX !== 'scroll') return;

    const before = region.scrollLeft;
    region.scrollBy({ left: direction * Math.ceil(region.clientWidth / 4), behavior: 'instant' });
    if (region.scrollLeft !== before) event.preventDefault();
  }

  region.addEventListener('keydown', onKeydown);
  return { destroy: () => region.removeEventListener('keydown', onKeydown) };
}
