import type { NextConfig } from 'next';
import path from 'node:path';
import { assertHostedDeploymentConfig } from './lib/hosting-pilot';
import { readEmbedConfig } from './lib/embed-config';
import { securityHeaderRules } from './lib/security-headers';

// Build admission and runtime use the same explicit central deployment modes.
if (process.env.VERCEL === '1' || process.env.EPS_RELEASE_MODE !== undefined) assertHostedDeploymentConfig(process.env);
// c23: which sites may show Studio in their window. A bad value fails the build, so a typo never ships.
const embed = readEmbedConfig(process.env);

const config: NextConfig = {
  distDir: process.env.EPS_TEST_SERVER === 'true' ? '.next-e2e' : '.next',
  agentRules: false,
  // The fixture e2e server must not depend on a live npm advisory lookup: Next's dev-only
  // upgrade check otherwise opens a Security Insight dialog and can stop `next dev` at start.
  // Dependency advisories are tracked through the release/dependency gate, not browser tests.
  ...(process.env.EPS_TEST_SERVER === 'true' ? { experimental: { agentUpgrade: false as const } } : {}),
  // OAuth callback codes and future share credentials must never enter URL logs.
  logging: { incomingRequests: false, fetches: { fullUrl: false } },
  // The fixture repository reads private runtime files. Keep those dynamic paths
  // out of Turbopack's source dependency graph (Node 24 loads the typed workspace).
  serverExternalPackages: ['@eps/domain'],
  transpilePackages: ['@eps/central'],
  outputFileTracingRoot: path.resolve(__dirname, '../..'),
  turbopack: { root: path.resolve(__dirname, '../..') },
  poweredByHeader: false,
  // The page tells the Kylon window App which Studio page is open (studio:location), only to these exact origins.
  env: { NEXT_PUBLIC_EPS_KYLON_WINDOW_ORIGINS: embed.windowOrigins.join(' ') },
  // App pages may show inside the listed Kylon addresses; sensitive addresses never show inside any window.
  async headers() { return securityHeaderRules(embed); }
};
export default config;
