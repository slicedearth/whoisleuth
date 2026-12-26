/**
 * Whole-pixel sizes from a resize entry, for `bind:borderBoxSize` and `bind:contentRect`.
 *
 * `bind:offsetWidth` and its relatives read the element inside the resize delivery. That lays the page out again, and while
 * a stylesheet is loading it can change a size already delivered, which browsers report as an undelivered notification.
 */
export type MeasuredSize = Readonly<{ width: number; height: number }>;

export const UNMEASURED: MeasuredSize = Object.freeze({ width: 0, height: 0 });

export function borderSize(boxes: readonly ResizeObserverSize[] | null | undefined): MeasuredSize {
  const box = boxes?.[0];
  return box ? { width: Math.round(box.inlineSize), height: Math.round(box.blockSize) } : UNMEASURED;
}

export function contentSize(rect: DOMRectReadOnly | null | undefined): MeasuredSize {
  return rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : UNMEASURED;
}
