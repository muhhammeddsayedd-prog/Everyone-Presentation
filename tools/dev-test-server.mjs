import { spawn } from 'node:child_process';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const child = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(process.env.EPS_E2E_PORT || 3100)], {
  cwd: path.join(root, 'apps/web'), stdio: 'inherit',
  env: { ...process.env, CENTRAL_ADAPTER_MODE: 'local_fixture', APP_BASE_URL: `http://127.0.0.1:${process.env.EPS_E2E_PORT || 3100}`,
    APP_ENV: 'test', EPS_TEST_SERVER: 'true', EPS_DATA_DIR: path.join(root, '.local/e2e-studio'),
    // c23: fake Kylon hosts for tests/e2e/kylon-embed.spec.ts (served by Playwright routes, never resolved).
    EPS_EMBED_ENABLED: 'true', EPS_FRAME_ANCESTORS: 'https://kylon-top.test https://kylon-window.test', EPS_KYLON_WINDOW_ORIGINS: 'https://kylon-window.test' }
});
child.on('exit', code => { process.exitCode = code ?? 1; });
