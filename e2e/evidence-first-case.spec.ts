import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';
import { storedFiles } from './case-attachment-fixtures';
import { sourceImage } from './case-image-fixtures';

test('screenshot-led Case reopens without a domain, attributes selected email claims and restores metadata separately from originals', async ({ page }) => {
  const png = sourceImage();
  const screenshot = { name: 'private-source.png', mimeType: 'image/png', buffer: png };
  const eml = Buffer.from('From: Private <address@sender.example>\r\nContent-Type: text/plain\r\n\r\nhttps://lead.example/private-path?token=example https://other.example\r\n');
  const digest = (bytes: Buffer) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const requests: string[] = [];
  page.on('request', request => { const path = new URL(request.url()).pathname; if (path.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(path)) requests.push(path); });
  await page.goto('/cases');
  const summary = page.getByText('Evidence-first Cases', { exact:true });
  await summary.click();
  const panel = page.getByRole('region', { name:'Evidence-first Cases' }), actions = panel.getByText('Export, restore original or delete', { exact:true });
  const download = async (name: string) => {
    const pending = page.waitForEvent('download'); await panel.getByRole('button', {name, exact:true}).click();
    return readFile((await (await pending).path())!);
  };
  await panel.getByLabel('Evidence Case title').fill('Submitted screenshot');
  await panel.getByLabel('Screenshot to retain (.png)').setInputFiles(screenshot);
  await panel.getByRole('button', { name:'Create evidence Case', exact:true }).click();
  await expect(panel.getByRole('heading', {name:'Submitted screenshot'})).toBeVisible();
  const current = (await readBrowserLocalCollection(page, 'evidence_cases', { minimumRecords:1 })).records[0]!.value;
  expect(current.screenshot.digestSha256).toBe(digest(png)); expect(current).not.toHaveProperty('domain');
  await actions.click(); expect((await download('Download readable Case report')).toString()).toContain('Reviewed email references: 0');
  await page.reload(); await summary.click();
  await panel.getByRole('button', { name:/Open Submitted screenshot/u }).click();
  await panel.getByRole('button', { name:'View retained screenshot' }).click();
  await expect(panel.getByRole('img', { name:/Case screenshot, 640 by 360 pixels/u })).toBeVisible();
  await panel.getByRole('button', { name:'Close screenshot preview' }).click();
  await panel.getByLabel('Email to review (.eml)').setInputFiles({name:'private.eml', mimeType:'message/rfc822', buffer:eml});
  await panel.getByRole('button', {name:'Review selected email'}).click();
  const lead = panel.getByRole('checkbox', {name:/lead\.example/u});
  await expect(lead).not.toBeChecked(); await lead.check();
  await panel.getByRole('checkbox', {name:/sender\.example/u}).check();
  await panel.getByRole('button', {name:'Save email reference and 2 selected leads'}).click();
  await expect(panel.getByText(/Email reviewed .*2 selected leads/u)).toBeVisible();
  await actions.click();
  const report = await download('Download Case metadata report'), serialized = report.toString(), metadata = JSON.parse(serialized).records[0];
  expect(metadata.id).toBe(current.id);
  expect(metadata.messages[0].sourceDigestSha256).toBe(digest(eml));
  expect(metadata.messages[0].leads.map((item: { hostname: string }) => item.hostname)).toEqual(['sender.example','lead.example']);
  expect(serialized).not.toMatch(/private|other\.example|address@|token=|data:image/iu);
  for (const theme of ['dark','light'] as const) {
    await useTheme(page, theme);
    for (const width of [320,1280]) { await page.setViewportSize({width,height:900}); await panel.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page); }
  }
  page.once('dialog', dialog => dialog.accept());
  await panel.getByRole('button', {name:'Delete evidence Case'}).click();
  await expect(panel.getByLabel('Evidence Case title')).toBeVisible();
  expect(await storedFiles(page)).toEqual([]);
  await panel.getByText('Restore an evidence Case', {exact:true}).click();
  await panel.getByLabel('Evidence Case title').fill('Unsaved independent investigation');
  await panel.getByLabel('Screenshot to retain (.png)').setInputFiles(screenshot);
  await panel.getByLabel('Evidence Case metadata file').setInputFiles({name:'case.json', mimeType:'application/json', buffer:report});
  page.once('dialog', dialog => dialog.dismiss());
  await panel.getByRole('button', {name:'Restore Case metadata'}).click();
  await expect(panel.getByLabel('Evidence Case title')).toHaveValue('Unsaved independent investigation');
  expect((await readBrowserLocalCollection(page, 'evidence_cases')).records).toEqual([]);
  page.once('dialog', dialog => dialog.accept());
  await panel.getByRole('button', {name:'Restore Case metadata'}).click();
  await panel.getByRole('button', {name:'Download private original PNG'}).click();
  await expect(panel.getByRole('status')).toContainText('original bytes are missing');
  await actions.click();
  await panel.getByLabel('Restore matching original PNG').setInputFiles(screenshot);
  await expect(panel.getByRole('status')).toContainText('Matching original PNG restored');
  expect(await download('Download private original PNG')).toEqual(png);

  // A metadata report can identify bytes by digest without proving they are an image.
  const notPng = Buffer.from('Ordinary text, not a PNG image.');
  const wrongType = JSON.parse(serialized);
  wrongType.records[0] = { ...metadata, id: '00000000-0000-4000-8000-000000000001', title: 'Type mismatch',
    screenshot: { digestSha256: digest(notPng), byteLength: notPng.length } };
  const beforeInvalidRestore = await storedFiles(page);
  await panel.getByRole('button', { name: 'Back to evidence Cases' }).click();
  const restoreFile = panel.getByLabel('Evidence Case metadata file');
  if (!await restoreFile.isVisible()) await panel.getByText('Restore an evidence Case', { exact: true }).click();
  await restoreFile.setInputFiles({ name: 'type-mismatch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(wrongType)) });
  await panel.getByRole('button', { name: 'Restore Case metadata' }).click();
  await actions.click();
  await panel.getByLabel('Restore matching original PNG').setInputFiles({ name: 'wrong.png', mimeType: 'image/png', buffer: notPng });
  await expect(panel.getByRole('status')).toContainText('PNG header');
  expect(await storedFiles(page)).toEqual(beforeInvalidRestore);
  expect((await readBrowserLocalCollection(page, 'cases')).records).toEqual([]);
  expect(requests).toEqual([]);
});
