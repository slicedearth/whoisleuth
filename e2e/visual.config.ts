import { defineConfig } from '@playwright/test';
import base from '../playwright.config.ts';
import { PLAYWRIGHT_FUNCTIONAL_PROJECT } from '../tools/playwright-execution-contract.mts';

// Font rasterisation is machine-specific. Keep these opt-in reference images
// outside the portable functional lane, using its real login and egress guard.
const functional = base.projects?.find(project => project.name === PLAYWRIGHT_FUNCTIONAL_PROJECT);
if (!functional) throw new Error('The visual suite requires the functional browser configuration.');

export default defineConfig({
  ...base,
  testDir: __dirname,
  snapshotPathTemplate: '{testDir}/../playwright/visual-baselines/{platform}/{projectName}/{arg}{ext}',
  updateSnapshots: 'none',
  projects: [
    ...base.projects!.filter(project => functional.dependencies?.includes(project.name ?? '')),
    { ...functional, testMatch: ['visual-checks.ts', 'interface-lab.ts'], use: { ...functional.use, reducedMotion: 'reduce', timezoneId: 'UTC' } },
  ],
});
