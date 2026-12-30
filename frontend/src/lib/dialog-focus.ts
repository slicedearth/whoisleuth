/**
 * Return focus to the control that opened a native dialog, but only if closing the dialog lost it.
 * The browser restores focus before the close event arrives, so focus on another control by then is
 * where the reader has moved on to.
 */
export function recoverDialogFocus(
  trigger: HTMLElement | null | undefined,
  dialog?: HTMLElement | null,
): void {
  if (!trigger?.isConnected) return;
  const focused = trigger.ownerDocument.activeElement;
  // A pointer press can leave focus on the page or a landmark around the control. Neither is a choice.
  if (!focused || focused.contains(trigger) || dialog?.contains(focused))
    trigger.focus({ preventScroll: true });
}
