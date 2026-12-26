/*
 * Work that a reader does not wait for, done one piece at a time. Every piece starts after the browser had a chance to draw what
 * is already on the page, and no two pieces share a frame. A frame callback runs before its frame is drawn, so each piece waits
 * for the task after one.
 */
const waiting = new Set<() => void>();
let frame = 0, timer: ReturnType<typeof setTimeout> | undefined;

function next(): void {
  timer = undefined;
  const [work] = waiting;
  if (!work) return;
  waiting.delete(work);
  schedule();
  work();
}

function schedule(): void {
  if (!waiting.size || frame || timer !== undefined) return;
  // A hidden page draws no frames, and nobody waits for them.
  if (document.hidden) { timer = setTimeout(next); return; }
  frame = requestAnimationFrame(() => { frame = 0; timer = setTimeout(next); });
}

/** Do this after the next paint, or after the paints that earlier work is still waiting for. The result cancels it. */
export function afterPaint(work: () => void): () => void {
  const piece = () => work();
  waiting.add(piece);
  schedule();
  return () => {
    waiting.delete(piece);
    if (waiting.size) return;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = 0;
    timer = undefined;
  };
}
