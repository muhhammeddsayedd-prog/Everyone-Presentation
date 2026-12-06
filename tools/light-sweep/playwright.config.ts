// Light sweep: the whole e2e suite in light mode with the contrast scanner (see playwright-test.ts).
// Run from the repo root: LIGHT_SWEEP_OUT=<dir> EPS_E2E_PORT=3318 npx playwright test -c tools/light-sweep/playwright.config.ts
import base from '../../playwright.config';
export default { ...base, testDir: '../../tests/e2e', tsconfig: './tsconfig.json', timeout: 45_000, expect: { timeout: 4_000 },
  reporter: [['line']], use: { ...base.use, screenshot: 'off' },
  webServer: { ...(base.webServer as object), cwd: '../..' } };
