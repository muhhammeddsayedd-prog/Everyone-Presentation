import { Buffer } from 'node:buffer';
import { X509Certificate } from 'node:crypto';
import { cleanText, safeLink } from './text.ts';

type Env = Readonly<Record<string, string | undefined>>;

export interface SmtpConfig {
  host: string; port: number; secure: boolean; user: string; password: string;
  /** A complete From header value, already free of CR/LF. */
  from: string;
}
export interface MailerDbConfig {
  host: string; port: number; database: string; user: string; password: string; caPem: string;
}

/** Fixed codes only: never the values. */
export type MailConfigProblem = 'SMTP_NOT_CONFIGURED' | 'SMTP_CONFIG_INVALID' | 'MAILER_DB_NOT_CONFIGURED' | 'MAILER_DB_CONFIG_INVALID'
  | 'MAILER_DB_CA_MISSING' | 'APP_BASE_URL_MISSING';

const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/iu;

function port(value: string | undefined, fallback: number): number | null {
  if (value === undefined || value.trim() === '') return fallback;
  if (!/^\d{1,5}$/u.test(value.trim())) return null;
  const n = Number(value.trim());
  return n >= 1 && n <= 65535 ? n : null;
}

export function readSmtpConfig(env: Env): { config: SmtpConfig } | { problem: MailConfigProblem } {
  const user = env.EPS_SMTP_USER?.trim(); const password = env.EPS_SMTP_PASSWORD;
  if (!user || !password) return { problem: 'SMTP_NOT_CONFIGURED' };
  const host = (env.EPS_SMTP_HOST?.trim() || 'smtp.gmail.com').toLowerCase();
  const p = port(env.EPS_SMTP_PORT, 465);
  if (!HOST.test(host) || p === null || /[\r\n]/u.test(user) || /[\r\n]/u.test(password) || password.length > 512)
    return { problem: 'SMTP_CONFIG_INVALID' };
  const rawFrom = env.EPS_MAIL_FROM?.trim() || `Everyone Studio <${user}>`;
  if (/[\r\n]/u.test(rawFrom) || rawFrom.length > 254 || !rawFrom.includes('@')) return { problem: 'SMTP_CONFIG_INVALID' };
  return { config: { host, port: p, secure: p === 465, user, password, from: cleanText(rawFrom, 254) } };
}

/** The base for links in emails, without a trailing slash. */
export function readAppBaseUrl(env: Env): string | null {
  const link = safeLink(env.APP_BASE_URL?.trim());
  if (!link) return null;
  const url = new URL(link);
  return `${url.origin}${url.pathname.replace(/\/+$/u, '')}`;
}

function caPem(env: Env): string | null {
  const encoded = (env.EPS_MAILER_PG_CA_BASE64 || env.EPS_SPECS_PG_CA_BASE64)?.trim();
  if (!encoded || encoded.length > 24_000 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) return null;
  const pem = Buffer.from(encoded, 'base64').toString('utf8');
  if (!/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----\r?\n?$/u.test(pem)) return null;
  try { return new X509Certificate(pem).ca ? pem : null; } catch { return null; }
}

/**
 * EPS_MAILER_DATABASE_URL is read as values only (host, port, database, user, password). Query options such as
 * sslmode are ignored: TLS is always verified against the CA in EPS_MAILER_PG_CA_BASE64 (or the shared
 * EPS_SPECS_PG_CA_BASE64), the same rule the specs runtime gateway uses.
 */
export function readMailerDbConfig(env: Env): { config: MailerDbConfig } | { problem: MailConfigProblem } {
  const raw = env.EPS_MAILER_DATABASE_URL?.trim();
  if (!raw) return { problem: 'MAILER_DB_NOT_CONFIGURED' };
  let url: URL;
  try { url = new URL(raw); } catch { return { problem: 'MAILER_DB_CONFIG_INVALID' }; }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return { problem: 'MAILER_DB_CONFIG_INVALID' };
  const p = port(url.port || undefined, 5432);
  let user: string; let password: string;
  try { user = decodeURIComponent(url.username); password = decodeURIComponent(url.password); }
  catch { return { problem: 'MAILER_DB_CONFIG_INVALID' }; }
  const database = decodeURIComponent(url.pathname.replace(/^\//u, '')) || 'postgres';
  if (!url.hostname || !HOST.test(url.hostname) || p === null || !user || !password || password.length > 512
    || !/^eps_mailer(?:\.[a-z0-9]+)?$/u.test(user) || !/^[A-Za-z0-9_-]{1,63}$/u.test(database))
    return { problem: 'MAILER_DB_CONFIG_INVALID' };
  const ca = caPem(env);
  if (!ca) return { problem: 'MAILER_DB_CA_MISSING' };
  return { config: { host: url.hostname.toLowerCase(), port: p, database, user, password, caPem: ca } };
}
