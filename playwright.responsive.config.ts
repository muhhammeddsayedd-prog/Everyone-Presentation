import { defineConfig, devices } from '@playwright/test';

/* Responsive suite (package H): every screen in tests/responsive/screens.ts at the audit widths, a short window,
   and Arabic (right-to-left) content. Its own port (default 3180) so it can run beside the e2e suite.
   Run: npm run test:responsive   ·   update baselines: npm run test:responsive -- --update-snapshots
   Baselines are per platform (Windows and the Linux CI render text differently). */
const port = Number(process.env.EPS_RESPONSIVE_PORT || 3180);
const base = `http://127.0.0.1:${port}`;
const desktop = devices['Desktop Chrome'];
const phone = { ...desktop, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const width = (name: string, w: number, h: number, use: object = desktop, metadata: Record<string, unknown> = {}) =>
  ({ name, metadata, use: { ...use, viewport: { width: w, height: h } } });

export default defineConfig({
  testDir: './tests/responsive',
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{projectName}/{arg}{ext}',
  fullyParallel: false,
  workers: Number(process.env.RESPONSIVE_WORKERS || 2),
  retries: 0,
  timeout: 60_000,
  expect: { toHaveScreenshot: { scale: 'css' } },
  use: { baseURL: base, trace: 'off', screenshot: 'off', reducedMotion: 'reduce', colorScheme: 'dark', locale: 'en-GB', timezoneId: 'Africa/Cairo', actionTimeout: 10_000 },
  projects: [
    width('w360', 360, 740, phone),
    width('w390', 390, 844, phone),
    width('w768', 768, 1024, { ...desktop, hasTouch: true }),
    width('w1024', 1024, 768),
    width('w1280', 1280, 800),
    width('w1440', 1440, 900),
    width('w1920', 1920, 1080),
    width('short1280', 1280, 700),
    width('ar390', 390, 844, phone, { arabic: true }),
    width('ar1280', 1280, 800, desktop, { arabic: true }),
  ],
  reporter: [['list'], ['json', { outputFile: 'test-results/responsive-results.json' }]],
  webServer: { command: 'node tools/dev-test-server.mjs', url: base, reuseExistingServer: !process.env.CI, timeout: 180_000, env: { EPS_E2E_PORT: String(port) } },
});
