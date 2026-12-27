import { writeFile } from 'node:fs/promises';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, openBulkFilters, runBulkScan, selectBulkResultView, statusMarkWeights, useTheme } from './helpers';
import { sectionedLookupFixture } from './lookup-design-fixtures';
import { readingProblems } from './interface-reading';

test('reading checks reject a broken example of each rule', async ({ page }) => {
  await page.setContent('<main><h2>Files</h2><h2>Files</h2><a href="#">Here</a><button disabled>Restore</button><label>Watch list</label></main>');
  const problems = await readingProblems(page.locator('main'));
  expect(problems.map(message => message.replace(/ \d+$/u, ''))).toEqual([
    'Repeated heading', 'Unclear link', 'Unexplained disabled control', 'Inconsistent terminology',
  ]);
});

test('a centred outline cannot hide a heavily weighted left side', async ({ page }) => {
  await page.setContent(`<main><svg class="status-mark" viewBox="0 0 16 16" width="16" height="16">
    <g class="ink"><circle cx="5" cy="8" r="4"/><circle cx="14" cy="8" r="1"/></g>
  </svg></main>`);
  const ink = page.locator('.ink');
  expect(await ink.evaluate((node: SVGGraphicsElement) => {
    const bounds = node.getBBox();
    return bounds.x + bounds.width / 2;
  })).toBe(8);
  const [mark] = await statusMarkWeights(page.locator('main'));
  expect(mark?.offset).toBeGreaterThan(2);
});

// Emulate the effective CSS canvas and physical pixel density together.
// This does not exercise the browser chrome or an OS-level magnifier.
for (const [label, scale, width, theme, density] of [
  ['small-desktop', 1.25, 1440, 'light', 'compact'],
  ['dense-tablet', 1.5, 1280, 'dark', 'compact'],
  ['large-text', 2, 1440, 'light', 'comfortable'],
  ['large-phone', 1, 412, 'dark', 'comfortable'],
  ['ultrawide', 1, 1920, 'dark', 'compact'],
] as const) {
  test.describe('Interface gallery: '+label, () => {
    test.use({ deviceScaleFactor: scale, viewport:{ width:Math.round(width/scale), height:Math.round(1080/scale) } });
    test('Inspect empty, dense and selected states', async ({ page }, info) => {
      test.slow();
      page.setDefaultTimeout(12_000);
      await useTheme(page, theme);
      const captions: string[] = [];
      const capture = async (area: Locator, state:string, check = false) => {
        await expect(area).toBeVisible();
        await expectNoHorizontalOverflow(page);
        if (check) expect(await readingProblems(area),state).toEqual([]);
        await page.evaluate(() => document.fonts.ready);
        // Keep the real width, zoom and toolbar. A tall control needs room
        // above it for the sticky header or the saved example loses its top.
        const viewport = page.viewportSize()!;
        const frame = state === 'entry' || state === 'long-subject';
        const targetHeight = frame ? await area.evaluate(element => {
          const toolbar = document.querySelector('.shell > header')?.getBoundingClientRect().height ?? 0;
          return Math.ceil(element.getBoundingClientRect().height + 2 * toolbar + 32);
        }) : 0;
        if (targetHeight > viewport.height) await page.setViewportSize({ ...viewport, height: targetHeight });
        if (frame) {
          await area.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await expect.poll(() => area.evaluate(element => {
            const { left, width, top, bottom } = element.getBoundingClientRect();
            return [top + 4, bottom - 4].every(y => element.contains(document.elementFromPoint(left + width / 2, y)));
          })).toBe(true);
        }
        const image = await area.screenshot({animations:'disabled', caret:'hide', scale:'css'});
        if (targetHeight > viewport.height) await page.setViewportSize(viewport);
        const name = label+'-'+state+'.png';
        expect(image).toMatchSnapshot(name,{maxDiffPixelRatio:0.001});
        captions.push('<figure><figcaption>'+state+'</figcaption><img alt="'+state+'" src="data:image/png;base64,'+image.toString('base64')+'"></figure>');
      };
      await page.goto('/resources#try-evidence');
      await capture(page.locator('#try-evidence'),'exercise',true);
      await page.goto('/resources#keys');
      await expect(page.getByRole('searchbox', { name: 'Find a shortcut' })).toBeVisible();
      await page.locator('#keys input').fill('launcher');
      await capture(page.locator('#keys'),'shortcuts',true);
      await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { writeText: async () => { throw new Error('Unavailable'); } },
      }));
      await page.goto('/cli');
      const sample = page.locator('.run-once .copyable-command');
      await sample.getByRole('button', { name:'Copy run-once help command' }).click();
      await expect(sample.locator('.copy-fallback')).toBeVisible();
      await capture(sample, 'manual-copy');
      await page.goto('/lookup');
      await expect(page.getByLabel('Backend')).not.toContainText('Loading');
      const root = page.locator('html');
      const themeButton = page.getByRole('button', {name:/^Colour theme,/u});
      const openMenu = page.getByRole('button',{name:/^(?:More destinations|Open navigation)$/u});
      const inDrawer = !await themeButton.isVisible();
      if (inDrawer) await openMenu.click();
      await themeButton.click();
      await page.getByLabel('Reading density').selectOption(density);
      await page.getByLabel('Reading density').press('Escape');
      if (inDrawer) await page.getByRole('button',{name:'Close navigation', exact:true}).click();
      await expect(root).toHaveAttribute('data-density',density);
      if (label === 'large-phone' || label === 'large-text') {
        await root.evaluate(node => {node.style.fontSize = '125%';});
      }
      await capture(page.locator('form.search'),'entry');
      await page.locator('#query').focus();
      await capture(page.locator('form.search'), 'focused');
      const domain = 'visual.example';
      const host = 'customer-service-'+'n'.repeat(39)+'.'+domain;
      await page.route('**/api/lookup?*', route => {
        const query = new URL(route.request().url()).searchParams.get('q');
        if (query === host) {
          const result = sectionedLookupFixture(domain);
          Object.assign(result,{query:host,inputHostname:host,isSubdomain:true});
          Object.assign(result.availability,{observationHostname:host});
          return route.fulfill({json:result});
        }
        if (query !== domain && query !== 'second.example') throw new Error('Unexpected gallery request');
        return route.fulfill({json:{
          availability:{applicable:true,domain:query,state:'registered',confidence:'high',registrarName:'Sample registrar'},
          diagnostics:{version:7,rdap:{status:'complete'},whois:{status:'skipped'},availability:{status:'complete'}},
        }});
      });
      await page.locator('#query').fill(host);
      await page.getByRole('button',{name:'Run lookup',exact:true}).click();
      await capture(page.locator('#result .result-head'),'long-subject',true);
      await page.getByRole('button', { name: 'Review checks and questions' }).click();
      await page.keyboard.press('Control+k');
      const palette = page.locator('.command-palette');
      await capture(palette,'actions',true);
      await palette.getByRole('button',{name:'Focus on findings'}).click();
      await capture(page.locator('#result .at-a-glance .metrics'),'findings',true);
      await page.goto('/bulk');
      const scan = page.getByRole('button', { name:'Scan domains', exact:true });
      await expect(scan).toBeDisabled();
      await capture(page.locator('.queue-actions'), 'disabled');
      await page.locator('#domains').fill(Array.from({ length: 1001 }, (_, i) => 'item' + i + '.example').join('\n'));
      await expect(page.locator('.input-limit').first()).toBeVisible();
      await capture(page.locator('.input-limit').first(), 'validation');
      await page.locator('#domains').fill('');
      await runBulkScan(page,[domain,'second.example']);
      await selectBulkResultView(page,'List');
      await openBulkFilters(page);
      await page.getByRole('combobox',{name:'Source coverage',exact:true}).selectOption('complete');
      await capture(page.getByRole('group',{name:'Active result filters'}),'filter',true);
      await page.getByRole('button',{name:/^Remove filter: Coverage/u}).click();
      await expect(page.locator('#bulk-results-title')).toBeFocused();
      const collapse = page.getByRole('checkbox', { name: 'Collapse row controls' });
      if (label === 'ultrawide') await expect(collapse).toBeVisible();
      if (await collapse.isVisible()) await collapse.check();
      if (label === 'ultrawide') {
        const other = page.locator('.results-table tbody tr').nth(1);
        await expect(other.locator('[data-open-lookup]')).toHaveCSS('opacity', '1');
        const create = other.locator('.case-track');
        await expect(create).toHaveCount(1);
        await expect(create).toBeHidden();
        await other.locator('.mobile-row-toggle').click();
        await expect(create).toBeVisible();
        await expect(create).toHaveCSS('opacity', '1');
        await other.locator('.mobile-row-toggle').click();
      }
      await page.locator('.results-table .star').first().focus();
      await capture(page.locator('.results-table'),'table');
      await page.locator('.results-table [data-open-lookup]').first().hover();
      await capture(page.locator('.results-table'), 'hover');
      await writeFile(info.outputPath('gallery.html'),'<!doctype html><meta charset="utf-8"><title>Control gallery</title>'+
        '<style>body{font:16px system-ui;background:#222;color:white;padding:18px}figure{margin:24px 0}img{display:block;max-width:100%;margin-top:10px}</style>'+
        '<h1>'+label+' · '+density+' · '+theme+'</h1>'+captions.join(''));
    });
  });
}

async function measureTask(page: Page, info: TestInfo, task: string, maxKeys: number, steps: () => Promise<void>) {
  const start = page.url();
  const reading = await page.evaluateHandle(() => {
    const counts = { keys: 0, pointerClicks: 0, distance: 0 };
    let position = window.scrollY;
    document.addEventListener('keydown', () => counts.keys++);
    // Keyboard activation also dispatches click, but without a pointer click count.
    document.addEventListener('click', event => { if (event.detail > 0) counts.pointerClicks++; });
    window.addEventListener('scroll', () => {
      counts.distance += Math.abs(window.scrollY - position);
      position = window.scrollY;
    });
    return counts;
  });
  await steps();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const result = await reading.jsonValue();
  await reading.dispose();
  await info.attach(task + '.json', { contentType: 'application/json', body: JSON.stringify(result) });
  expect(page.url()).toBe(start);
  expect(result.keys).toBeGreaterThan(0);
  expect(result.keys).toBeLessThanOrEqual(maxKeys);
  expect(result.pointerClicks).toBe(0);
  expect(result.distance).toBeLessThanOrEqual(page.viewportSize()!.height);
}

test('keyboard task budget: find launcher shortcuts and reach print', async ({ page }, info) => {
  await page.goto('/resources#keys');
  const search = page.getByRole('searchbox', { name: 'Find a shortcut' });
  await search.focus();
  await measureTask(page, info, 'shortcut-task', 9, async () => {
    await page.keyboard.type('launcher');
    await expect(page.locator('#keys dt')).toHaveCount(4);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Print listed shortcuts' })).toBeFocused();
  });
});

test('keyboard task budget: find comparable files', async ({ page }, info) => {
  await page.goto('/resources#files');
  const files = page.locator('#files');
  await files.getByRole('button', { name: 'All tasks' }).focus();
  await measureTask(page, info, 'file-task', 4, async () => {
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(files.getByRole('button', { name: 'Compare', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(files.locator('article h3')).toHaveText(['Private Lookup JSON', 'Lookup evidence JSON', 'Case JSON']);
  });
});

test('keyboard task budget: focus on findings and return to the overview', async ({ page }, info) => {
  const domain = 'visual.example';
  await page.route('**/api/lookup?*', route => route.fulfill({ json: sectionedLookupFixture(domain) }));
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await page.getByRole('button', { name: 'Review checks and questions' }).press('Enter');
  const findings = page.locator('#result button[data-console-action="findings"]');
  await expect(findings).toHaveAccessibleName('Focus on findings');
  await findings.scrollIntoViewIfNeeded();
  await measureTask(page, info, 'findings-task', 8, async () => {
    await page.keyboard.press('Control+k');
    const palette = page.locator('.command-palette');
    await expect(palette.getByRole('combobox')).toBeFocused();
    const action = palette.getByRole('button', { name: 'Focus on findings', exact: true });
    await expect(action).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(action).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(findings).toBeFocused();
    await expect(findings).toHaveAccessibleName('Restore overview');
    await page.keyboard.press('Enter');
    await expect(findings).toHaveAccessibleName('Focus on findings');
    await expect(findings).toBeFocused();
  });
});
