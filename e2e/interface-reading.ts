import type { Locator } from '@playwright/test';

// Check one task surface at a time. Names and evidence stay in the guarded
// browser; diagnostics identify a control by role and position, not content.
export function readingProblems(area: Locator): Promise<string[]> {
  return area.evaluate(root => {
    const problems: string[] = [];
    const nodes = (selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector))
      .filter(node => node.getClientRects().length && !node.closest('[hidden], [inert], .sr-only, [aria-hidden="true"]'));
    const label = (node: HTMLElement) =>
      (node.getAttribute('aria-label') || node.innerText || '').replace(/\s+/gu, ' ').trim();
    const headings = nodes('h1,h2,h3,h4,h5,h6');
    headings.forEach((title, index) => {
      const previous = headings[index - 1];
      if (previous && previous.parentElement === title.parentElement && label(previous) === label(title))
        problems.push('Repeated heading '+index);
    });
    nodes('a[href]').forEach((link, index) => {
      const destination = link.getAttribute('href')!.trim();
      if (/^(?:here|click here|link|this|more)$/iu.test(label(link)) || !destination || destination === '#'
        || (link.hasAttribute('download') && /^open in (?:a )?new tab/iu.test(label(link))))
        problems.push('Unclear link '+index);
    });
    nodes('button:disabled, button[aria-disabled="true"], input:disabled, select:disabled').forEach((control, index) => {
      const description = (control.getAttribute('aria-describedby') ?? '').split(/\s+/u)
        .some(id => id && document.getElementById(id)?.textContent?.trim());
      const group = control.closest('label,fieldset,form,[role="group"]') ?? control.parentElement;
      if (!description && !control.title && !group?.querySelector('p,small,[role="status"],[role="alert"]') &&
        !/loading|working|saving|unavailable|waiting|preparing/iu.test(label(control)))
        problems.push('Unexplained disabled control '+index);
    });
    nodes('button,summary,h1,h2,h3,label').forEach((item, index) => {
      if (/\b(?:casefile|watch list|brandprofile|domain name server records)\b/iu.test(label(item)))
        problems.push('Inconsistent terminology '+index);
    });
    return problems;
  });
}
