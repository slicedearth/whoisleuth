import { defineConfig } from '@playwright/test';
import base from '../playwright.config.ts';
import { PLAYWRIGHT_FUNCTIONAL_PROJECT } from '../tools/playwright-execution-contract.mts';

const functional = base.projects?.find(project => project.name === PLAYWRIGHT_FUNCTIONAL_PROJECT);
if (!functional) throw new Error('Native browser checks require the functional project.');
const edge = { ...functional.use, channel: 'msedge', launchOptions: { chromiumSandbox: true } };

export default defineConfig({
  ...base,
  testDir: __dirname,
  projects: [
    ...base.projects!.filter(project => functional.dependencies?.includes(project.name ?? '')),
    { ...functional, name: 'edge-guards', testMatch: 'origin-guard.spec.ts', use: edge },
    { ...functional, name: 'edge-recovery', testMatch: ['local-application.spec.ts', 'workspace-recovery.spec.ts'], grep: /@native-edge/, use: edge },
    ...[1, 1.25, 1.5].map(deviceScaleFactor => ({
      ...functional,
      name: `edge-colours-${deviceScaleFactor * 100}`,
      testMatch: 'theme.spec.ts',
      grep: /@native-edge/,
      use: { ...edge, deviceScaleFactor },
    })),
  ],
});
