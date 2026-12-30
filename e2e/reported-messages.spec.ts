import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { selectedDocxFixture, selectedPdfFixture, selectedQrFixture } from '../fixtures/selected-input-examples.mts';
import { expect, isLookupEndpointUrl, test } from './fixtures';
import { expectNoHorizontalOverflow, useTheme } from './helpers';

const EMAIL = 'From: notice@sender.example\r\nSubject: Parcel\r\nContent-Type: text/html\r\n\r\n<a href="https://document-qr.example/r?url=https%3A%2F%2Finside.example%2Fprivate-value">parcel.example</a>';
const file = (name: string, mimeType: string, content: Uint8Array | string) => ({ name, mimeType, buffer: Buffer.from(content) });

async function openComparison(page: Page) {
  const requests: string[] = [];
  await page.route(url => isLookupEndpointUrl(url.href) || url.hostname.endsWith('.example'), route => { requests.push(route.request().url()); return route.abort(); });
  await page.goto('/lookup');
  const tool = page.locator('#reported-messages');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Compare messages', exact: true }).press('Enter');
  await expect(tool.getByLabel(/^Add files/u)).toBeVisible();
  return { tool, requests };
}

test('reports in different formats are lined up by address, and nothing is opened or kept', async ({ page }) => {
  const { tool, requests } = await openComparison(page);
  const input = tool.getByLabel(/^Add files/u), compare = tool.getByRole('button', { name: /^Compare/u });
  await input.setInputFiles([file('notice.eml', 'message/rfc822', EMAIL)]);
  await expect(compare, 'one file has nothing to compare with').toBeDisabled();
  await input.setInputFiles([file('invoice.pdf', 'text/plain', selectedPdfFixture()), file('poster.png', 'image/png', selectedQrFixture()), file('copy.png', 'image/png', selectedQrFixture()),
    file('broken.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'not a document')]);
  await tool.getByText('Add pasted text', { exact: true }).click();
  await tool.getByLabel('Text of one message', { exact: true }).fill('Pay at https://pdf-text.example/private-value');
  await tool.getByRole('button', { name: 'Add this text', exact: true }).click();
  await compare.click();

  const result = tool.getByRole('region', { name: 'Addresses in these reports', exact: true });
  await expect(result.getByRole('heading', { level: 3 })).toBeFocused();
  const files = tool.getByRole('list', { name: 'Selected files', exact: true }).locator(':scope > li');
  await expect(files).toHaveCount(6);
  await expect(files.nth(3)).toContainText('identical to file 3');
  await expect(files.nth(4), 'an unreadable file is named and does not hide the others').toContainText('Could not be read');
  const row = (hostname: string) => result.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${hostname}`, 'u') }) });
  const shared = row('document-qr.example');
  // The email link, the code in the document and the image are three reports. The second copy of the image is not a fourth.
  await expect(shared.getByRole('rowheader')).toContainText('In 4 of 6 files · counts as 3 after identical copies');
  await expect(shared.locator('td[data-label="QR code"]')).toContainText('File 3');
  await expect(shared.locator('td[data-label="QR code"]')).toContainText('File 2Page 1, image');
  await expect(shared.locator('td[data-label="Link in the file"]')).toContainText('shown as parcel.example');
  await expect(row('inside.example').locator('td[data-label="Inside another link"]')).toContainText('inside a link to document-qr.example');
  await expect(row('parcel.example').locator('td[data-label="Link in the file"]')).toHaveClass(/empty/u);
  await expect(row('pdf-text.example').locator('td[data-label="Extracted text"] p')).toHaveCount(2);
  await expect(result).not.toContainText('private-value');
  await result.getByRole('checkbox', { name: /^Only where a displayed name/u }).check();
  await expect(result.getByRole('rowheader')).toHaveCount(2);
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.reported').analyze()).violations).toEqual([]);
  }
  await row('document-qr.example').getByRole('button', { name: 'Use in Lookup: document-qr.example', exact: true }).click();
  await expect(page.locator('#query')).toHaveValue('document-qr.example');
  await page.reload();
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Compare messages', exact: true }).press('Enter');
  await expect(tool.getByRole('list', { name: 'Selected files', exact: true })).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('a selection is refused as a whole, and removing a file discards the earlier comparison', async ({ page }) => {
  const { tool } = await openComparison(page);
  const input = tool.getByLabel(/^Add files/u), files = tool.getByRole('list', { name: 'Selected files', exact: true }).locator(':scope > li');
  await input.setInputFiles([file('a.eml', 'message/rfc822', EMAIL), file('table.csv', 'text/csv', 'a,b')]);
  await expect(tool.getByRole('alert')).toContainText('table.csv is not a supported format. No file was added.');
  await expect(files).toHaveCount(0);
  await input.setInputFiles(Array.from({ length: 13 }, (_, index) => file(`${index}.txt`, 'text/plain', `https://h${index}.example`)));
  await expect(tool.getByRole('alert')).toContainText('No file was added');
  await input.setInputFiles([file('a.eml', 'message/rfc822', EMAIL), file('b.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', selectedDocxFixture()), file('c.txt', 'text/plain', 'No address here')]);
  await tool.getByRole('button', { name: 'Compare 3 files', exact: true }).click();
  const result = tool.getByRole('region', { name: 'Addresses in these reports', exact: true });
  await expect(result).toBeVisible();
  await tool.getByRole('button', { name: 'Remove file 3, c.txt', exact: true }).click();
  await expect(result).toHaveCount(0);
  await expect(files).toHaveCount(2);
});
