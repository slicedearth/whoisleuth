import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';

// A locator action or screenshot scrolls first, so it also succeeds for a control that a pinned bar or the phone dock covers. These
// helpers use the page exactly as it was left. They wait for it to stand still, and never look for a better place.

/** The centre of an area, once it stands still with its centre and all four sides inside the window and uncovered. */
export async function exposedPoint(area: Locator): Promise<Readonly<{ x: number; y: number }>> {
  let point = { x: 0, y: 0 };
  await expect.poll(async () => {
    const { problem, x, y } = await area.evaluate(async element => {
      const before = element.getBoundingClientRect();
      await new Promise<void>(resolve => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); });
      const { left, top, right, bottom } = element.getBoundingClientRect(), x = (left + right) / 2, y = (top + bottom) / 2;
      if (left !== before.left || top !== before.top || right !== before.right || bottom !== before.bottom) return { problem: 'It still moves.', x, y };
      for (const [side, across, down] of [['centre', x, y], ['top', x, top + 3], ['bottom', x, bottom - 3], ['left', left + 3, y], ['right', right - 3, y]] as const) {
        const hit = document.elementFromPoint(across, down);
        if (!hit) return { problem: `Its ${side} is outside the window.`, x, y };
        if (!element.contains(hit)) return { problem: `Its ${side} is under ${hit.tagName}.${hit.getAttribute('class') ?? ''}`, x, y };
      }
      return { problem: '', x, y };
    });
    point = { x, y };
    return problem;
  }, { message: 'the whole area can be read and reached where it is' }).toBe('');
  return point;
}

/** Press a control where it already is. */
export async function pressInPlace(page: Page, control: Locator, touch = false): Promise<void> {
  const { x, y } = await exposedPoint(control);
  await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
}

/** Scroll like a reader, until an area starts just below the controls that are pinned above it. */
export function placeBelowPinned(area: Locator): Promise<void> {
  return area.evaluate(async element => {
    const settled = () => new Promise<void>(resolve => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); });
    element.scrollIntoView({ block: 'start', behavior: 'instant' });
    await settled();
    const pinned = [...document.querySelectorAll('.shell > header, .local-nav-shell, .result-bar, .outstanding .feedback')].map(bar => bar.getBoundingClientRect().bottom);
    window.scrollBy({ top: element.getBoundingClientRect().top - Math.max(0, ...pinned) - 8, behavior: 'instant' });
    await settled();
  });
}

/** Do something that must leave an area where the reader sees it. The area may grow downwards. */
export async function keepsPlace(area: Locator, action: () => Promise<void>): Promise<void> {
  const top = () => area.evaluate(element => new Promise<number>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(element.getBoundingClientRect().top)));
  }));
  const before = await top();
  await action();
  expect(Math.abs(await top() - before), 'the area stays where it was').toBeLessThanOrEqual(2);
}

/** Swipe a strip of tabs, and nothing else, until one of them is inside it. */
const swipeTo = (tab: Locator) => tab.evaluate(element => {
  const strip = element.parentElement!;
  strip.scrollLeft += element.getBoundingClientRect().left - strip.getBoundingClientRect().left - 24;
});

/** Open a key fact with a long value. The page must not move, and the whole value has to be readable without another scroll. */
export async function openFactInPlace(page: Page, id: string, value: string, touch = false): Promise<Locator> {
  const row = page.locator(`.key-facts [data-fact-id="${id}"]`), fact = row.locator('button.fact'), shown = fact.locator('bdi');
  await placeBelowPinned(row);
  await keepsPlace(row, async () => {
    await pressInPlace(page, fact, touch);
    await expect(fact).toHaveAttribute('aria-expanded', 'true');
    await expect(shown).toHaveText(value);
    await exposedPoint(shown);
  });
  expect(await shown.evaluate(element => element.scrollWidth - element.clientWidth), 'no part of the value is cut off').toBeLessThanOrEqual(1);
  return row;
}

/** Change section with the index pinned. The index stays under the pointer, and the new section starts in view below it. */
export async function openSectionInPlace(page: Page, section: string, touch = false): Promise<Locator> {
  const index = page.getByRole('navigation', { name: 'Result sections', exact: true }), tab = index.locator(`a[href="#${section}"]`);
  const heading = page.locator(`#${section}-title`);
  await swipeTo(tab);
  await keepsPlace(index, async () => {
    await pressInPlace(page, tab, touch);
    await expect(tab).toHaveAttribute('aria-current', 'location');
    await expect(page.locator(`#${section} [data-deferred-state="loading"]`)).toHaveCount(0);
    for (const part of [page.getByRole('banner'), tab, heading]) await exposedPoint(part);
  });
  return heading;
}

/** Choose a topic of the open section. The choices stay under the pointer while their content is replaced. */
export async function openTopicInPlace(page: Page, group: string, name: string, touch = false): Promise<Locator> {
  const choices = page.getByRole('group', { name: group, exact: true }), choice = choices.getByRole('button', { name, exact: true });
  await placeBelowPinned(choices);
  await swipeTo(choice);
  await keepsPlace(choices, async () => {
    await pressInPlace(page, choice, touch);
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await exposedPoint(choice);
  });
  return choices;
}
