import type { Locator } from '@playwright/test';
import { expect } from './fixtures';

/**
 * Wait for a dialog to open, then act on a control when its native close event arrives, ahead of the page's own handler.
 * The browser has already closed the dialog and restored focus by then. The result waits for that moment.
 */
export async function atNativeClose(
  dialog: Locator,
  control: Locator,
  action: 'focus' | 'blur' | 'click',
) {
  await expect(dialog).toBeVisible();
  const opened = await dialog.evaluateHandle((element: HTMLDialogElement) => element);
  const probe = await control.evaluateHandle(
    (element: HTMLElement, { opened, action }) => ({
      closed: new Promise<void>((resolve) => {
        opened.addEventListener(
          'close',
          () => {
            element[action]();
            resolve();
          },
          { capture: true, once: true },
        );
      }),
    }),
    { opened, action },
  );
  return () => probe.evaluate(({ closed }) => closed);
}

/** Closing a dialog returns lost focus to its trigger, but leaves it on another control that already has it. */
export async function expectCloseToRespectFocus(
  dialog: Locator,
  close: Locator,
  trigger: Locator,
  onward: Locator,
) {
  const lost = await atNativeClose(dialog, trigger, 'blur');
  await close.click();
  await lost();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  const movedOn = await atNativeClose(dialog, onward, 'focus');
  await close.click();
  await movedOn();
  await expect(dialog).toBeHidden();
  await expect(onward).toBeFocused();
}
