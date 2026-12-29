import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { recoverDialogFocus } from '../frontend/src/lib/dialog-focus.ts';

type Holder = { contains(other: unknown): boolean };

function closedDialog(connected = true) {
  const calls: (FocusOptions | undefined)[] = [];
  const document: { activeElement: Holder | null } = { activeElement: null };
  const trigger = {
    isConnected: connected,
    ownerDocument: document,
    focus: (options?: FocusOptions) => {
      calls.push(options);
    },
  };
  const page: Holder = { contains: () => true };
  const control: Holder = { contains: () => false };
  const inside: Holder = { contains: () => false };
  const dialog: Holder = { contains: (other) => other === inside };
  const recover = (holder: Holder | null, within: Holder | null = dialog) => {
    calls.length = 0;
    document.activeElement = holder;
    recoverDialogFocus(trigger as unknown as HTMLElement, within as unknown as HTMLElement | null);
    return [...calls];
  };
  return { recover, page, control, inside };
}

describe('focus after a native dialog closes', () => {
  it('returns lost focus to the trigger without scrolling', () => {
    const { recover, page, inside } = closedDialog();
    for (const holder of [null, page, inside])
      assert.deepEqual(recover(holder), [{ preventScroll: true }]);
  });

  it('leaves focus on a control that already has it', () => {
    const { recover, control } = closedDialog();
    assert.deepEqual(recover(control), []);
  });

  it('still recovers lost focus when the dialog has been removed', () => {
    const { recover, page, control } = closedDialog();
    assert.deepEqual(recover(page, null), [{ preventScroll: true }]);
    assert.deepEqual(recover(control, null), []);
  });

  it('does nothing without a connected trigger', () => {
    const { recover, page } = closedDialog(false);
    assert.deepEqual(recover(page), []);
    assert.doesNotThrow(() => recoverDialogFocus(null));
    assert.doesNotThrow(() => recoverDialogFocus(undefined));
  });
});
