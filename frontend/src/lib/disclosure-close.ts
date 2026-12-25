/**
 * Run an action whenever a native disclosure closes, even when it opens again at once. The browser joins both changes into one
 * toggle event that reports only the final state, so this watches the `open` attribute instead. Its changes arrive as soon as
 * the current script ends, before a read that is released afterwards can continue.
 */
export function onDisclosureClose(closed: () => void) {
  return (disclosure: HTMLDetailsElement) => {
    const observer = new MutationObserver(records => {
      const states = [...records.map(record => record.oldValue), disclosure.getAttribute('open')];
      if (states.some((state, index) => index > 0 && state === null && states[index - 1] !== null)) closed();
    });
    observer.observe(disclosure, { attributeFilter: ['open'], attributeOldValue: true });
    return () => observer.disconnect();
  };
}
