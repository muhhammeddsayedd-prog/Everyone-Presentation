import { readAppBaseUrl, readMailerDbConfig, readSmtpConfig, type MailConfigProblem, type MailerDbConfig } from './config.ts';
import { renderInviteEmail, renderOutboxEmail, type InviteEmailInput } from './templates.ts';
import { createSmtpTransport, deliver, sendFailureCode, type MailTransport, type TransportFactory } from './transport.ts';
import { isUuid, singleAddress } from './text.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** The part of a pg client the mailer uses (a fake in tests). */
export interface MailerDb {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  end(): Promise<void>;
}
export type MailerDbFactory = (config: MailerDbConfig) => Promise<MailerDb>;

export interface MailerDependencies {
  env: Env;
  createTransport: TransportFactory;
  connectDb: MailerDbFactory;
  /** Receives one JSON line. Only fixed event names, codes and counts are ever passed. */
  log: (line: string) => void;
  now: () => Date;
}

/** Connects as the dedicated eps_mailer login role with verified TLS (the specs runtime gateway pattern). */
export const connectMailerDb: MailerDbFactory = async config => {
  const { Client } = await import('pg');
  const client = new Client({
    host: config.host, port: config.port, database: config.database, user: config.user, password: config.password,
    ssl: { ca: config.caPem, rejectUnauthorized: true, servername: config.host, minVersion: 'TLSv1.2' },
    enableChannelBinding: true, application_name: 'eps-mailer', fallback_application_name: 'eps-mailer', client_encoding: 'UTF8',
    options: '-c search_path=pg_catalog', connectionTimeoutMillis: 5000, statement_timeout: 8000, lock_timeout: 2000,
    query_timeout: 10_000, idle_in_transaction_session_timeout: 10_000,
  });
  client.on('error', () => { /* Never log a driver error or credential-bearing client. */ });
  await client.connect();
  return { query: async (text, values) => await client.query(text, values), end: async () => { await client.end(); } };
};

export function defaultMailerDependencies(): MailerDependencies {
  return { env: process.env, createTransport: createSmtpTransport, connectDb: connectMailerDb,
    log: line => console.warn('EPS mail', line), now: () => new Date() };
}

const warned = new Set<string>();
function warnOnce(deps: MailerDependencies, problem: MailConfigProblem) {
  if (warned.has(problem)) return;
  warned.add(problem);
  safeLog(deps, { event: 'eps.mail.not_configured', code: problem });
}
function safeLog(deps: MailerDependencies, event: Record<string, string | number | boolean>) {
  try { deps.log(JSON.stringify(event)); } catch { /* logging never breaks mail */ }
}
/** Test seam: forget which configuration warnings were already written. */
export function resetMailWarningsForTests() { warned.clear(); }

const AUTO_HEADERS = { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' };

export async function sendInviteEmailWith(input: InviteEmailInput, deps: MailerDependencies): Promise<{ sent: boolean }> {
  let transport: MailTransport | undefined;
  try {
    const smtp = readSmtpConfig(deps.env);
    if ('problem' in smtp) { warnOnce(deps, smtp.problem); return { sent: false }; }
    const to = singleAddress(input?.to);
    const mail = to ? renderInviteEmail({ ...input, to }) : null;
    if (!to || !mail) { safeLog(deps, { event: 'eps.mail.invite_failed', code: 'INVALID_INPUT' }); return { sent: false }; }
    transport = await deps.createTransport(smtp.config, false);
    await deliver(transport, smtp.config.from, to, mail, AUTO_HEADERS);
    return { sent: true };
  } catch (error) {
    safeLog(deps, { event: 'eps.mail.invite_failed', code: sendFailureCode(error) });
    return { sent: false };
  } finally {
    try { transport?.close(); } catch { /* ignore */ }
  }
}

interface ClaimedRow { id: string; to: string | null; kind: unknown; payload: unknown }
function claimedRow(value: unknown): ClaimedRow | null {
  if (value === null || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (!isUuid(row.id)) return null;
  return { id: row.id, to: singleAddress(row.to_email), kind: row.kind, payload: row.payload };
}

const CLAIM_SQL = 'select id, to_email, kind, payload, attempts from public.eps_mailer_claim($1::int)';
const FINISH_SQL = 'select public.eps_mailer_finish($1::uuid, $2::boolean, $3::text)';
const TICK_SQL = 'select public.eps_mailer_tick() as result';
/** Leave rows not reached in time to their 5-minute lease rather than overrun the function. */
const DRAIN_BUDGET_MS = 45_000;
const STOP_CODES = new Set(['SMTP_EAUTH', 'SMTP_ECONNECTION', 'SMTP_ETIMEDOUT', 'SMTP_ESOCKET', 'SMTP_EDNS', 'SMTP_ETLS']);

export async function drainMailOutboxWith(options: { limit?: number } | undefined, deps: MailerDependencies)
  : Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const limit = Math.min(Math.max(Math.trunc(Number(options?.limit ?? 20)) || 20, 1), 100);
  const smtp = readSmtpConfig(deps.env);
  if ('problem' in smtp) { warnOnce(deps, smtp.problem); return result; }
  const base = readAppBaseUrl(deps.env);
  if (!base) { warnOnce(deps, 'APP_BASE_URL_MISSING'); return result; }
  const dbConfig = readMailerDbConfig(deps.env);
  if ('problem' in dbConfig) { warnOnce(deps, dbConfig.problem); return result; }
  const started = deps.now().getTime();
  let db: MailerDb | undefined; let transport: MailTransport | undefined;
  try {
    db = await deps.connectDb(dbConfig.config);
    const claimed = (await db.query(CLAIM_SQL, [limit])).rows;
    if (!claimed.length) return result;
    for (const value of claimed) {
      if (deps.now().getTime() - started > DRAIN_BUDGET_MS) break;
      const row = claimedRow(value);
      if (!row) { result.failed += 1; safeLog(deps, { event: 'eps.mail.row_unusable', code: 'INVALID_ROW' }); continue; }
      let ok = false; let code: string | null = null;
      const mail = row.to ? renderOutboxEmail(row.kind, row.payload, base, deps.now()) : null;
      if (!row.to) code = 'INVALID_ADDRESS';
      else if (!mail) code = 'RENDER_FAILED';
      else {
        try {
          transport ??= await deps.createTransport(smtp.config, true);
          await deliver(transport, smtp.config.from, row.to, mail, AUTO_HEADERS);
          ok = true;
        } catch (error) { code = sendFailureCode(error); }
      }
      if (ok) result.sent += 1; else result.failed += 1;
      try { await db.query(FINISH_SQL, [row.id, ok, code]); }
      catch (error) { safeLog(deps, { event: 'eps.mail.finish_failed', code: dbFailureCode(error) }); }
      // The mail server itself is unreachable or refused the login: stop; the rest keep their lease and come back later.
      if (code !== null && STOP_CODES.has(code)) { safeLog(deps, { event: 'eps.mail.smtp_unavailable', code }); break; }
    }
    return result;
  } catch (error) {
    safeLog(deps, { event: 'eps.mail.drain_failed', code: dbFailureCode(error) });
    return result;
  } finally {
    try { transport?.close(); } catch { /* ignore */ }
    try { await db?.end(); } catch { /* ignore */ }
    if (result.sent || result.failed) safeLog(deps, { event: 'eps.mail.drained', sent: result.sent, failed: result.failed });
  }
}

export async function runMailerTickWith(deps: MailerDependencies): Promise<{ ok: true; queued: number } | { ok: false; code: string }> {
  const dbConfig = readMailerDbConfig(deps.env);
  if ('problem' in dbConfig) { warnOnce(deps, dbConfig.problem); return { ok: false, code: dbConfig.problem }; }
  let db: MailerDb | undefined;
  try {
    db = await deps.connectDb(dbConfig.config);
    const row = (await db.query(TICK_SQL)).rows[0] as { result?: unknown } | undefined;
    const queued = row?.result !== null && typeof row?.result === 'object' ? (row.result as { queued?: unknown }).queued : undefined;
    return { ok: true, queued: Number.isSafeInteger(queued) ? queued as number : 0 };
  } catch (error) {
    const code = dbFailureCode(error);
    safeLog(deps, { event: 'eps.mail.tick_failed', code });
    return { ok: false, code };
  } finally {
    try { await db?.end(); } catch { /* ignore */ }
  }
}

/** SQLSTATE or a network code only; never a driver message (it can quote SQL or parameters). */
function dbFailureCode(error: unknown): string {
  try {
    const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
    if (typeof code === 'string' && (/^[0-9A-Z]{5}$/u.test(code) || /^E[A-Z_]{2,30}$/u.test(code))) return `DB_${code}`;
  } catch { /* hostile getter */ }
  return 'DB_FAILED';
}

let draining = false;
/** One drain at a time per server instance for kicks; the database leases keep separate instances apart. */
export function kickMailOutboxWith(deps: MailerDependencies, schedule: (task: () => Promise<unknown>) => boolean) {
  if (!deps.env.EPS_MAILER_DATABASE_URL?.trim() || draining) return;
  const task = async () => {
    if (draining) return;
    draining = true;
    try { await drainMailOutboxWith({ limit: 20 }, deps); } finally { draining = false; }
  };
  try { schedule(task); } catch { /* outside a request scope: nothing runs */ }
}
