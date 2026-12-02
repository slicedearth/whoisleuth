import { defineConfig, devices } from '@playwright/test';
import { installedLocalRecoveryEntry, LOCAL_APPLICATION_RECOVERY_SPEC, LOCAL_APPLICATION_RECOVERY_TAG } from '../tools/local-application-process.mts';
import { resolvePlaywrightExecutionContract } from '../tools/playwright-execution-contract.mts';

if (!installedLocalRecoveryEntry()) throw new Error('Select the installed local application entry to verify recovery.');
const execution = resolvePlaywrightExecutionContract();

// The fixture owns the offline process, session and egress guards. Do not
// import the normal configuration, which starts a second, unrelated server.
export default defineConfig({
  testDir: __dirname,
  testMatch: `**/${LOCAL_APPLICATION_RECOVERY_SPEC}`,
  grep: new RegExp(`(?:^|\\s)${LOCAL_APPLICATION_RECOVERY_TAG}(?:\\s|$)`, 'u'),
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: execution.testTimeoutMs,
  expect: { timeout: execution.assertionTimeoutMs },
  use: { ...devices['Desktop Chrome'], trace: execution.trace, screenshot: execution.screenshot },
});
