import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, useTheme } from './helpers';

const STORAGE_KEY = 'whoisleuth:theme:v1';

test('theme preparation switches the current document and preserves that choice after navigation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const inheritedTextMatchesTheme = () => page.locator('main').evaluate(element => {
    const reference = document.createElement('span');
    reference.style.color = 'var(--text)';
    document.body.append(reference);
    try { return getComputedStyle(element).color === getComputedStyle(reference).color; }
    finally { reference.remove(); }
  });
  await useTheme(page, 'dark');
  await page.goto('/methodology');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const navigationStart = await page.evaluate(() => performance.timeOrigin);
  await useTheme(page, 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await inheritedTextMatchesTheme()).toBe(true);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(navigationStart);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await useTheme(page, 'dark');
  expect(await inheritedTextMatchesTheme()).toBe(true);
  await page.goto('/resources');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  const activePage = await page.context().newPage();
  try {
    await activePage.setViewportSize({ width: 320, height: 700 });
    await activePage.goto('/lookup');
    await useTheme(activePage, 'light');
    await useTheme(activePage, 'dark');
    await expect(activePage.getByRole('button', { name: 'Toggle navigation', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await activePage.reload();
    await expect(activePage.locator('html')).toHaveAttribute('data-theme', 'dark');
  } finally {
    await activePage.close();
  }
});

async function chooseTheme(page: import('@playwright/test').Page, label: 'Dark' | 'Light' | 'System') {
  const trigger = page.getByRole('button', { name: /^Colour theme,/ });
  await trigger.click();
  await page.getByRole('option', { name: `${label} theme` }).click();
}

async function clearThemePreference(page: import('@playwright/test').Page) {
  await page.addInitScript((key) => {
    const sentinel = 'whoisleuth:e2e-theme-initialized';
    if (sessionStorage.getItem(sentinel)) return;
    localStorage.removeItem(key);
    sessionStorage.setItem(sentinel, '1');
  }, STORAGE_KEY);
}

async function sourceTokenContrast(page: import('@playwright/test').Page, family: 'registry' | 'network' | 'technology') {
  return page.evaluate((sourceFamily) => {
    const parseColour = (value: string): [number, number, number] => {
      const channels = value.match(/[\d.]+/gu)?.slice(0, 3).map(Number);
      if (!channels || channels.length !== 3) throw new Error(`Could not parse computed colour ${value}.`);
      return channels as [number, number, number];
    };
    const luminance = (colour: string) => {
      const channels = parseColour(colour).map((channel) => {
        const normalised = channel / 255;
        return normalised <= 0.04045 ? normalised / 12.92 : ((normalised + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
    };
    const ratio = (foreground: string, background: string) => {
      const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
      return ((values[0] ?? 0) + 0.05) / ((values[1] ?? 0) + 0.05);
    };
    const sample = document.createElement('span');
    document.body.append(sample);
    const resolveColour = (token: string) => {
      sample.style.color = `var(${token})`;
      return getComputedStyle(sample).color;
    };
    const panel = resolveColour('--panel');
    const text = resolveColour(`--source-${sourceFamily}-text`);
    const stroke = resolveColour(`--source-${sourceFamily}-stroke`);
    sample.remove();
    return { text, stroke, textRatio: ratio(text, panel), strokeRatio: ratio(stroke, panel) };
  }, family);
}

async function clusterTokenContrast(page: import('@playwright/test').Page, index: number) {
  return page.evaluate((clusterIndex) => {
    const parseColour = (value: string): [number, number, number] => {
      const channels = value.match(/[\d.]+/gu)?.slice(0, 3).map(Number);
      if (!channels || channels.length !== 3) throw new Error(`Could not parse computed colour ${value}.`);
      return channels as [number, number, number];
    };
    const luminance = (colour: string) => {
      const channels = parseColour(colour).map((channel) => {
        const normalised = channel / 255;
        return normalised <= 0.04045 ? normalised / 12.92 : ((normalised + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
    };
    const ratio = (foreground: string, background: string) => {
      const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
      return ((values[0] ?? 0) + 0.05) / ((values[1] ?? 0) + 0.05);
    };
    const sample = document.createElement('span');
    document.body.append(sample);
    const resolveColour = (token: string) => {
      sample.style.color = `var(${token})`;
      return getComputedStyle(sample).color;
    };
    const contrast = ratio(resolveColour(`--cluster-${clusterIndex}`), resolveColour('--panel'));
    sample.remove();
    return contrast;
  }, index);
}

test('the default system preference follows the operating-system colour scheme', async ({ page }) => {
  await clearThemePreference(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');
  const trigger = page.getByRole('button', { name: 'Colour theme, System selected' });
  await expect(trigger).toHaveAttribute('title', 'System theme');
  await expect(trigger.locator('.theme-trigger-label')).toHaveText('System');
  await expect(trigger.locator('[data-theme-symbol="system"]')).toBeVisible();
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f3f4f6');
  const lightCanvas = await page.locator('body').evaluate(element => getComputedStyle(element).backgroundColor);
  const lightPanel = await page.locator('.hero-preview .lookup-panel').evaluate(element => getComputedStyle(element).backgroundColor);

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0f1115');
  await expect(page.locator('body')).not.toHaveCSS('background-color', lightCanvas);
  await expect(page.locator('.hero-preview .lookup-panel')).not.toHaveCSS('background-color', lightPanel);
});

test('short and long pages keep a solid reading surface without a texture overlay', async ({ page }) => {
  const surfaces = [
    {
      viewport: { width: 3440, height: 1440 },
      theme: 'Light' as const,
      routes: ['/', '/resources', '/resources/lookalike-domain-checker', '/privacy', '/dashboard'],
    },
    {
      viewport: { width: 390, height: 844 },
      theme: 'Dark' as const,
      routes: ['/resources', '/dashboard'],
    },
  ];
  let sawVeryTallDocument = false;

  for (const surface of surfaces) {
    await page.setViewportSize(surface.viewport);
    await page.goto('/');
    await chooseTheme(page, surface.theme);

    for (const route of surface.routes) {
      await page.goto(route);
      await expect(page.locator('main').first()).toBeVisible();
      const surfaceStyle = await page.evaluate(() => ({
        height: document.documentElement.scrollHeight,
        background: getComputedStyle(document.body).backgroundColor,
        image: getComputedStyle(document.body).backgroundImage,
        overlay: getComputedStyle(document.body, '::before').backgroundImage,
      }));
      sawVeryTallDocument ||= surfaceStyle.height > 8_192;
      expect(surfaceStyle.background).not.toBe('rgba(0, 0, 0, 0)');
      expect(surfaceStyle.image).toBe('none');
      expect(surfaceStyle.overlay).toBe('none');
    }
  }

  expect(sawVeryTallDocument).toBe(true);
});

test('light preference applies before reload and persists across public pages', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/');

  await chooseTheme(page, 'Light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f3f4f6');
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe('light');

  await page.goto('/demo');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const trigger = page.getByRole('button', { name: 'Colour theme, Light selected' });
  await expect(trigger.locator('[data-theme-symbol="light"]')).toBeVisible();
  await expect(trigger.locator('.theme-trigger-label')).toHaveText('Light');
});

test('source text and graph stroke tokens stay distinct and contrast-safe in both themes', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/');

  for (const theme of ['Dark', 'Light'] as const) {
    await chooseTheme(page, theme);
    for (const family of ['registry', 'network', 'technology'] as const) {
      const contrast = await sourceTokenContrast(page, family);
      expect(contrast.text).not.toBe(contrast.stroke);
      expect(contrast.textRatio).toBeGreaterThanOrEqual(4.5);
      expect(contrast.strokeRatio).toBeGreaterThanOrEqual(3);
    }
  }
});

test('relationship-map cluster strokes stay contrast-safe in both themes', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/');

  for (const theme of ['Dark', 'Light'] as const) {
    await chooseTheme(page, theme);
    for (let index = 0; index < 8; index += 1) {
      expect(await clusterTokenContrast(page, index)).toBeGreaterThanOrEqual(3);
    }
  }
});

test('light surfaces separate reading layers, structural borders, and controls by role', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/');
  await chooseTheme(page, 'Light');

  const palette = await page.evaluate(() => {
    const sample = document.createElement('span');
    document.body.append(sample);
    const resolveColour = (token: string) => {
      sample.style.color = `var(${token})`;
      return getComputedStyle(sample).color;
    };
    const parseColour = (value: string): [number, number, number] => {
      const channels = value.match(/[\d.]+/gu)?.slice(0, 3).map(Number);
      if (!channels || channels.length !== 3) throw new Error(`Could not parse computed colour ${value}.`);
      return channels as [number, number, number];
    };
    const luminance = (colour: string) => {
      const channels = parseColour(colour).map((channel) => {
        const normalised = channel / 255;
        return normalised <= 0.04045 ? normalised / 12.92 : ((normalised + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
    };
    const contrast = (foreground: string, background: string) => {
      const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
      return ((values[0] ?? 0) + 0.05) / ((values[1] ?? 0) + 0.05);
    };
    const panel = resolveColour('--panel');
    const background = resolveColour('--bg');
    const raised = resolveColour('--panel-raised');
    const tokens = Object.fromEntries(
      ['--text', '--muted', '--muted-subtle', '--accent', '--accent2', '--border', '--border-strong', '--control-border']
        .map((token) => [token, resolveColour(token)]),
    );
    sample.remove();
    return {
      background,
      panel,
      raised,
      contrast: Object.fromEntries(Object.entries(tokens).map(([token, colour]) => [token, contrast(colour, panel)])),
    };
  });

  expect(palette.panel).not.toBe(palette.background);
  expect(palette.raised).not.toBe(palette.panel);
  expect(palette.contrast['--text']).toBeGreaterThanOrEqual(7);
  expect(palette.contrast['--muted']).toBeGreaterThanOrEqual(4.5);
  expect(palette.contrast['--muted-subtle']).toBeGreaterThanOrEqual(4.5);
  expect(palette.contrast['--accent']).toBeGreaterThanOrEqual(4.5);
  expect(palette.contrast['--accent2']).toBeGreaterThanOrEqual(4.5);
  expect(palette.contrast['--border']).toBeGreaterThanOrEqual(1.3);
  expect(palette.contrast['--border']).toBeLessThan(2);
  expect(palette.contrast['--border-strong']).toBeGreaterThanOrEqual(2);
  expect(palette.contrast['--border-strong']).toBeLessThan(3);
  expect(palette.contrast['--control-border']).toBeGreaterThanOrEqual(3);
});

test('decorative chrome follows the theme accent independently of navigation selection', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/lookup');
  await page.getByRole('button', { name: /^Colour theme,/ }).click();
  await page.getByRole('checkbox', { name: 'Terminal-style headers', exact: true }).check();
  await page.keyboard.press('Escape');
  await expect(page.locator('.terminal-strip')).toBeVisible();

  for (const theme of ['Dark', 'Light'] as const) {
    await chooseTheme(page, theme);
    const roles = await page.evaluate(() => {
      const probe = document.createElement('button');
      probe.className = 'btn active';
      probe.textContent = 'Selected';
      document.body.append(probe);
      const colour = (token: string) => {
        probe.style.color = `var(${token})`;
        return getComputedStyle(probe).color;
      };
      const interfaceAccent = colour('--interface-accent');
      const accent = colour('--accent');
      const accent2 = colour('--accent2');
      probe.style.color = '';
      const selected = getComputedStyle(probe);
      const heading = document.querySelector<HTMLElement>('.heading')!;
      const prompt = document.querySelector<HTMLElement>('.terminal-strip .prompt-sigil')!;
      const eyebrow = document.querySelector<HTMLElement>('.heading .eyebrow')!;
      const field = document.querySelector<HTMLElement>('#query')!;
      const result = {
        interfaceAccent,
        accent,
        accent2,
        selectedColour: selected.color,
        selectedBorder: selected.borderTopColor,
        eyebrow: getComputedStyle(eyebrow).color,
        prompt: getComputedStyle(prompt).color,
        headingRule: getComputedStyle(heading, '::after').backgroundImage,
        caret: getComputedStyle(field).caretColor,
      };
      probe.remove();
      return result;
    });

    expect(roles.selectedColour).toBe(roles.interfaceAccent);
    expect(roles.eyebrow).toBe(roles.interfaceAccent);
    expect(roles.prompt).toBe(roles.interfaceAccent);
    expect(roles.caret).toBe(roles.interfaceAccent);
    expect(roles.headingRule).toContain(roles.interfaceAccent);
    expect(roles.headingRule).toContain(roles.accent);

    expect(roles.interfaceAccent).toBe(roles.accent);
    expect(roles.interfaceAccent).not.toBe(roles.accent2);
  }
});

test('form hints and control boundaries remain readable in both colour themes', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/lookup');

  for (const theme of ['Dark', 'Light'] as const) {
    await chooseTheme(page, theme);
    const contrast = await page.evaluate(() => {
      const sample = document.createElement('span');
      document.body.append(sample);
      const colour = (token: string) => {
        sample.style.color = `var(${token})`;
        return getComputedStyle(sample).color;
      };
      const channels = (value: string) => value.match(/[\d.]+/gu)!.slice(0, 3).map(Number);
      const luminance = (value: string) => {
        const [red, green, blue] = channels(value).map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
      };
      const ratio = (left: string, right: string) => {
        const [lighter, darker] = [luminance(left), luminance(right)].sort((a, b) => b - a);
        return (lighter! + 0.05) / (darker! + 0.05);
      };
      const value = {
        hintText: ratio(colour('--muted'), colour('--panel')),
        controlBorder: ratio(getComputedStyle(document.querySelector('#query')!).borderTopColor, colour('--panel')),
      };
      sample.remove();
      return value;
    });
    expect(contrast.hintText).toBeGreaterThanOrEqual(4.5);
    expect(contrast.controlBorder).toBeGreaterThanOrEqual(3);
  }
});

test('text fields retain a visible focus outline in forced-colours mode', { tag: '@native-edge-focus' }, async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/lookup');
  const query = page.locator('#query');
  await query.focus();
  const outline = await query.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
  });
  expect(outline.style).not.toBe('none');
  expect(outline.width).toBeGreaterThanOrEqual(2);
});

test('forced colours preserve active navigation and disclosure affordances', { tag: '@native-edge-navigation' }, async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/cli/commands#command-commands');

  const activeNavigation = page.locator('.reference-tree a[aria-current="page"]');
  const navigationOutline = await activeNavigation.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
  });
  expect(navigationOutline.style).not.toBe('none');
  expect(navigationOutline.width).toBeGreaterThanOrEqual(2);

  const disclosure = page.locator('article[data-command-detail="commands"] .contract-details > summary');
  await disclosure.focus();
  const affordance = await disclosure.evaluate((element) => {
    const focus = getComputedStyle(element);
    return {
      display: focus.display,
      marker: focus.listStyleType,
      outlineStyle: focus.outlineStyle,
      outlineWidth: Number.parseFloat(focus.outlineWidth),
    };
  });
  expect(affordance.display).toBe('list-item');
  expect(affordance.marker).not.toBe('none');
  expect(affordance.outlineStyle).not.toBe('none');
  expect(affordance.outlineWidth).toBeGreaterThanOrEqual(2);
  const details = page.locator('article[data-command-detail="commands"] .contract-details');
  await expect(details).not.toHaveAttribute('open');
  await disclosure.press('Enter');
  await expect(details).toHaveAttribute('open', '');
  await expect(details.getByRole('region', { name: 'Operational boundary', exact: true })).toBeVisible();
  await disclosure.press('Enter');
  await expect(details).not.toHaveAttribute('open');
  await expect(disclosure).toBeFocused();
});

test('system preference follows operating-system colour-scheme changes', async ({ page }) => {
  await clearThemePreference(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await chooseTheme(page, 'System');

  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('the theme trigger identifies its rendered appearance panel', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/');

  const trigger = page.getByRole('button', { name: /^Colour theme,/ });
  await expect(trigger).not.toHaveAttribute('aria-controls');
  const panel = page.getByRole('dialog', { name: 'Appearance' });
  await expect(panel).toHaveCount(0);

  await trigger.click();
  await expect(panel).toBeVisible();
  expect(await trigger.getAttribute('aria-controls')).toBe(await panel.getAttribute('id'));
  for (const label of ['Dark', 'Light', 'System']) {
    const option = page.getByRole('option', { name: `${label} theme` });
    await expect(option.locator('span')).toHaveText(label);
    await expect(option.locator('span')).toBeVisible();
  }

  await page.getByRole('option', { name: 'System theme' }).click();
  await expect(trigger).not.toHaveAttribute('aria-controls');
  await expect(panel).toHaveCount(0);
});

test('terminal headers are optional, reversible and independent of other appearance choices', async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/dashboard');
    await page.evaluate(() => localStorage.setItem('whoisleuth:appearance:v1', 'compact:minimal'));
    await page.reload();
    const mobile = width === 390;
    const toggle = page.getByRole('button', { name: 'Toggle navigation', exact: true });
    const trigger = page.getByRole('button', { name: /^Colour theme,/ });
    if (mobile) await toggle.click();
    const strip = page.locator('.terminal-strip');
    await expect(strip).toHaveCount(1);
    await expect(strip).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    await expect(page.locator('html')).toHaveAttribute('data-effects', 'minimal');
    const terminal = page.getByRole('checkbox', { name: 'Terminal-style headers', exact: true });
    const effects = page.getByRole('checkbox', { name: 'Decorative effects', exact: true });
    const tabToTerminal = async () => {
      await trigger.click();
      await expect(trigger).toBeFocused();
      for (const theme of ['Dark', 'Light', 'System']) {
        await page.keyboard.press('Tab');
        await expect(page.getByRole('option', { name: `${theme} theme`, exact: true })).toBeFocused();
      }
      for (const control of [page.getByLabel('Reading density'), effects, terminal]) {
        await page.keyboard.press('Tab');
        await expect(control).toBeFocused();
        await expect(control).toBeInViewport();
      }
    };
    await tabToTerminal();
    const density = page.getByLabel('Reading density');
    const rowSpacing = () => page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--review-row-padding'));
    const compact = await rowSpacing();
    await density.selectOption('spacious');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'spacious');
    expect(await rowSpacing()).not.toEqual(compact);
    await density.selectOption('compact');
    await terminal.focus();
    await expect(terminal).not.toBeChecked();
    await page.keyboard.press('Shift+Tab');
    await expect(effects).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(terminal).toBeFocused();
    await page.keyboard.press('Space');
    await expect(terminal).toBeChecked();
    await expect(strip).toBeVisible();
    if (mobile) {
      await page.keyboard.press('Tab');
      await expect(page.getByRole('banner').getByRole('link', { name: /^WHOISleuth Dashboard\b/u })).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(trigger).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(mobile ? toggle : trigger).toBeFocused();
    await page.reload();
    if (mobile) await toggle.click();
    await expect(strip).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    await expect(page.locator('html')).toHaveAttribute('data-effects', 'minimal');
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await tabToTerminal();
    await page.keyboard.press('Space');
    await expect(terminal).not.toBeChecked();
    await expect(strip).toBeHidden();
    await page.keyboard.press('Escape');
    await page.reload();
    if (mobile) await toggle.click();
    await expect(strip).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('whoisleuth:appearance:v1'))).toBe('compact:minimal');
  }
});

test('the public theme control inherits its header and keeps an opaque option surface', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/resources');

  for (const theme of ['Light', 'Dark'] as const) {
    await chooseTheme(page, theme);
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
      { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(viewport);
      const trigger = page.getByRole('button', { name: `Colour theme, ${theme} selected` });
      await trigger.click();
      const options = page.getByRole('listbox', { name: 'Colour theme options' });
      await expect(options).toBeVisible();

      const colours = await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.style.cssText = 'position:fixed;background:var(--panel)';
        document.querySelector('.public-header')!.append(probe);
        const result = {
          trigger: getComputedStyle(document.querySelector('.theme-trigger')!).backgroundColor,
          options: getComputedStyle(document.querySelector('.theme-options')!).backgroundColor,
          panel: getComputedStyle(probe).backgroundColor,
        };
        probe.remove();
        return result;
      });
      expect(colours.trigger).toBe('rgba(0, 0, 0, 0)');
      expect(colours.options).not.toBe('rgba(0, 0, 0, 0)');
      expect(colours.options).toBe(colours.panel);

      await trigger.click();
      await expect(options).toHaveCount(0);
    }
  }
});

test('a theme still applies to the current tab when persistent storage is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Storage.prototype, 'getItem', { configurable: true, value: () => { throw new Error('blocked'); } });
    Object.defineProperty(Storage.prototype, 'setItem', { configurable: true, value: () => { throw new Error('blocked'); } });
  });
  await page.goto('/');

  await chooseTheme(page, 'Light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('banner').getByRole('status')).toContainText('Theme applies to this tab only');
});

test('the authenticated console reuses the same persisted selector', async ({ page }) => {
  await clearThemePreference(page);
  await page.goto('/dashboard');

  await chooseTheme(page, 'Light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Colour theme, Light selected' }).locator('[data-theme-symbol="light"]')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('the mobile console theme control inherits the drawer in light and dark modes', async ({ page }) => {
  await clearThemePreference(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Toggle navigation' }).click();

  for (const theme of ['Light', 'Dark'] as const) {
    await chooseTheme(page, theme);
    const trigger = page.getByRole('button', { name: `Colour theme, ${theme} selected` });
    await trigger.click();
    const colours = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.cssText = 'position:fixed;background:var(--panel)';
      document.body.append(probe);
      const result = {
        trigger: getComputedStyle(document.querySelector('#console-navigation .theme-trigger')!).backgroundColor,
        options: getComputedStyle(document.querySelector('#console-navigation .theme-options')!).backgroundColor,
        panel: getComputedStyle(probe).backgroundColor,
      };
      probe.remove();
      return result;
    });
    expect(colours.trigger).toBe('rgba(0, 0, 0, 0)');
    expect(colours.options).toBe(colours.panel);
    await trigger.click();
  }
  await expectNoHorizontalOverflow(page);
});

test('theme controls fit beside authenticated public navigation across common phone widths', async ({ page }) => {
  await clearThemePreference(page);
  for (const width of [320, 360, 375, 390, 412, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const mobileNavigation = page.locator('.public-navigation-mobile');
    const publicBrand = page.locator('.public-brand');
    const menu = mobileNavigation.locator('.site-menu');
    const menuTrigger = menu.locator(':scope > summary');
    const theme = mobileNavigation.locator('.theme-selector');
    const themeTrigger = mobileNavigation.getByRole('button', { name: /^Colour theme,/ });
    const consoleLink = mobileNavigation.getByRole('link', { name: 'Open console' });
    await expect(mobileNavigation).toBeVisible();
    await expect(menuTrigger).toBeVisible();
    await expect(consoleLink).toBeVisible();
    await expect(themeTrigger).toBeVisible();

    const [brandBox, navigationBox, menuTriggerBox, themeBox, themeTriggerBox, consoleBox] = await Promise.all([
      publicBrand.boundingBox(),
      mobileNavigation.boundingBox(),
      menuTrigger.boundingBox(),
      theme.boundingBox(),
      themeTrigger.boundingBox(),
      consoleLink.boundingBox(),
    ]);

    expect(brandBox).not.toBeNull();
    expect(navigationBox).not.toBeNull();
    expect(menuTriggerBox).not.toBeNull();
    expect(themeBox).not.toBeNull();
    expect(themeTriggerBox).not.toBeNull();
    expect(consoleBox).not.toBeNull();
    const brandRight = brandBox!.x + brandBox!.width;
    const brandBottom = brandBox!.y + brandBox!.height;
    const navigationRight = navigationBox!.x + navigationBox!.width;
    const navigationBottom = navigationBox!.y + navigationBox!.height;
    const overlapsBrand = Math.min(brandRight, navigationRight) - Math.max(brandBox!.x, navigationBox!.x) > 0
      && Math.min(brandBottom, navigationBottom) - Math.max(brandBox!.y, navigationBox!.y) > 0;
    expect(overlapsBrand).toBe(false);
    expect(Math.min(brandBottom, navigationBottom) - Math.max(brandBox!.y, navigationBox!.y)).toBeGreaterThan(0);
    expect(navigationBox!.x - brandRight).toBeGreaterThanOrEqual(2);
    expect(navigationRight).toBeLessThanOrEqual(width);
    expect(consoleBox!.x).toBeGreaterThanOrEqual(navigationBox!.x);
    expect(themeBox!.x).toBeGreaterThan(consoleBox!.x + consoleBox!.width);
    expect(menuTriggerBox!.x).toBeGreaterThan(themeBox!.x + themeBox!.width);
    expect(menuTriggerBox!.x + menuTriggerBox!.width).toBeLessThanOrEqual(navigationRight + 1);
    expect(themeTriggerBox!.x).toBeGreaterThanOrEqual(themeBox!.x);
    expect(themeTriggerBox!.width).toBeGreaterThanOrEqual(44);
    expect(themeTriggerBox!.height).toBeGreaterThanOrEqual(44);
    const themeSymbolSize = await themeTrigger.locator('.theme-symbol').evaluate(
      (element) => parseFloat(getComputedStyle(element).width),
    );
    expect(themeSymbolSize).toBeLessThanOrEqual(16);
    const chevron = themeTrigger.locator('.menu-chevron');
    await expect(chevron).toHaveCount(1);
    await expect(chevron).toBeHidden();
    const symbolBox = await themeTrigger.locator('.theme-symbol').boundingBox();
    expect(Math.abs(symbolBox!.x + symbolBox!.width / 2 - themeTriggerBox!.x - themeTriggerBox!.width / 2)).toBeLessThanOrEqual(1);

    await menuTrigger.click();
    const publicNavigation = menu.getByRole('navigation', { name: 'Public navigation' });
    await expect(publicNavigation.getByRole('link', { name: 'Demo', exact: true })).toBeVisible();
    await expect(publicNavigation.getByRole('link', { name: 'Resources', exact: true })).toBeVisible();
    await expect(publicNavigation.getByRole('link', { name: 'CLI', exact: true })).toBeVisible();
    await expect(publicNavigation.getByRole('button', { name: 'Sign out' })).toBeVisible();
    const menuBox = await publicNavigation.boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox!.x).toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(width);
    await menuTrigger.click();
    await expect(publicNavigation).toBeHidden();
    await expectNoHorizontalOverflow(page);
  }

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(page.getByRole('button', { name: /^Colour theme,/ })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('the mobile appearance panel stays connected to its trigger and within the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearThemePreference(page);
  await page.goto('/');

  const trigger = page.getByRole('button', { name: /^Colour theme,/ });
  await expect(trigger.locator('.theme-trigger-label')).toHaveText(/\S/u);
  await expect(trigger.locator('.theme-trigger-label')).toBeHidden();
  await expect(trigger.locator('.theme-symbol')).toBeVisible();
  await trigger.click();
  const options = page.getByRole('listbox', { name: 'Colour theme options' });
  for (const theme of ['Light', 'Dark', 'System']) {
    const option = options.getByRole('option', { name: `${theme} theme`, exact: true });
    await expect(option).toBeVisible();
    await expect(option).toHaveText(theme);
    await expect(option.locator('.theme-symbol')).toBeVisible();
  }
  const triggerBox = await trigger.boundingBox();
  const optionsBox = await options.boundingBox();

  expect(triggerBox).not.toBeNull();
  expect(optionsBox).not.toBeNull();
  expect(optionsBox!.x).toBeGreaterThanOrEqual(0);
  expect(optionsBox!.x + optionsBox!.width).toBeLessThanOrEqual(390);
  expect(optionsBox!.x).toBeLessThan(triggerBox!.x + triggerBox!.width);
  expect(optionsBox!.x + optionsBox!.width).toBeGreaterThan(triggerBox!.x);
  expect(optionsBox!.y).toBeGreaterThanOrEqual(triggerBox!.y + triggerBox!.height + 5);
  expect(await options.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await expectNoHorizontalOverflow(page);
});
