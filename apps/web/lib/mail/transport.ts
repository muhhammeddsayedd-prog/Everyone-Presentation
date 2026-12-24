import type { SmtpConfig } from './config.ts';
import type { RenderedMail } from './templates.ts';

/** The part of a nodemailer transporter the mailer uses (a fake in tests). */
export interface MailTransport {
  sendMail(message: { from: string; to: string; subject: string; text: string; html: string;
    headers?: Record<string, string> }): Promise<unknown>;
  close(): void;
}
export type TransportFactory = (config: SmtpConfig, pooled: boolean) => Promise<MailTransport>;

export const createSmtpTransport: TransportFactory = async (config, pooled) => {
  const { default: nodemailer } = await import('nodemailer');
  const common = {
    host: config.host, port: config.port, secure: config.secure, requireTLS: !config.secure,
    auth: { user: config.user, pass: config.password },
    tls: { servername: config.host, minVersion: 'TLSv1.2' as const, rejectUnauthorized: true },
    // Serverless functions: fail fast rather than hold the function open for the 2-minute library default.
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000, dnsTimeout: 10_000,
    disableFileAccess: true, disableUrlAccess: true, logger: false, debug: false,
  };
  return pooled ? nodemailer.createTransport({ ...common, pool: true, maxConnections: 1, maxMessages: 100 })
    : nodemailer.createTransport(common);
};

/** Fixed short code for a send failure; never the library message, which may quote addresses or server replies. */
export function sendFailureCode(error: unknown): string {
  try {
    const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
    if (typeof code === 'string' && /^E[A-Z_]{2,30}$/u.test(code)) return `SMTP_${code}`;
  } catch { /* hostile getter */ }
  return 'SMTP_FAILED';
}

export async function deliver(transport: MailTransport, from: string, to: string, mail: RenderedMail,
  headers?: Record<string, string>): Promise<void> {
  await transport.sendMail({ from, to, subject: mail.subject, text: mail.text, html: mail.html, ...(headers ? { headers } : {}) });
}
