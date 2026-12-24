import assert from 'node:assert/strict';
import test from 'node:test';
import { rootCertificates } from 'node:tls';
import { readMailerDbConfig, readSmtpConfig, readAppBaseUrl, type MailerDbConfig, type SmtpConfig } from '../../apps/web/lib/mail/config.ts';
import { renderInviteEmail, renderOutboxEmail, OUTBOX_KINDS, type InviteEmailInput } from '../../apps/web/lib/mail/templates.ts';
import { drainMailOutboxWith, kickMailOutboxWith, resetMailWarningsForTests, runMailerTickWith, sendInviteEmailWith,
  type MailerDb, type MailerDependencies } from '../../apps/web/lib/mail/mailer.ts';
import { createSmtpTransport, type MailTransport } from '../../apps/web/lib/mail/transport.ts';
import { cronAuthorised, handleMailTick } from '../../apps/web/lib/mail/cron-http.ts';
import { readableDate, relativeDays, singleAddress } from '../../apps/web/lib/mail/text.ts';

const NOW = new Date('2027-01-24T07:00:00Z');
const BASE = 'https://studio.example.test';
const PROJECT = 'a25c0000-0000-4000-8000-000000000001';
const SECRET_MARK = 'SMTP_PASSWORD_MUST_NOT_APPEAR_123';
const DB_MARK = 'DB_PASSWORD_MUST_NOT_APPEAR_456';
const HOSTILE = 'Olive <script>alert("x")</script> & Co\r\nBcc: victim@example.test';

/** A public root from Node's own bundle stands in for the Supabase CA (no certificate is stored in the repo). */
const CA_PEM = rootCertificates[0];

const ENV_SMTP = { EPS_SMTP_USER: 'studio@example.test', EPS_SMTP_PASSWORD: SECRET_MARK, EPS_MAIL_FROM: 'Everyone Studio <studio@example.test>',
  APP_BASE_URL: `${BASE}/` };
function envFull(extra: Record<string, string> = {}) {
  return { ...ENV_SMTP, EPS_MAILER_DATABASE_URL: `postgresql://eps_mailer.abcdefghijklmnop:${DB_MARK}@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    EPS_MAILER_PG_CA_BASE64: Buffer.from(CA_PEM).toString('base64'), ...extra };
}

interface Sent { from: string; to: string; subject: string; text: string; html: string }
function fakeTransport(fail: (n: number) => unknown = () => null) {
  const sent: Sent[] = []; let closed = 0; let created = 0; const configs: SmtpConfig[] = [];
  const factory = async (config: SmtpConfig): Promise<MailTransport> => {
    created += 1; configs.push(config);
    return { async sendMail(message) { const error = fail(sent.length); sent.push(message); if (error) throw error; return { messageId: 'x' }; },
      close() { closed += 1; } };
  };
  return { factory, sent, configs, get closed() { return closed; }, get created() { return created; } };
}
function fakeDb(rows: unknown[], tickResult: unknown = { queued: 2 }) {
  const calls: { text: string; values?: unknown[] }[] = []; let ended = 0; const configs: MailerDbConfig[] = [];
  const factory = async (config: MailerDbConfig): Promise<MailerDb> => {
    configs.push(config);
    return { async query(text, values) {
      calls.push({ text, values });
      if (text.includes('eps_mailer_claim')) return { rows };
      if (text.includes('eps_mailer_tick')) return { rows: [{ result: tickResult }] };
      return { rows: [{}] };
    }, async end() { ended += 1; } };
  };
  return { factory, calls, configs, get ended() { return ended; } };
}
function deps(env: Record<string, string>, transport = fakeTransport(), db = fakeDb([])): MailerDependencies & { lines: string[] } {
  const lines: string[] = [];
  return { env, createTransport: transport.factory, connectDb: db.factory, log: line => lines.push(line), now: () => NOW, lines };
}
const invite: InviteEmailInput = { to: 'Guest@Example.test', inviterName: 'Olive Owner', scopeType: 'project', scopeName: 'Spring Campaign',
  role: 'editor', accessEndsAt: '2027-01-27T12:00:00Z', inviteUrl: 'https://studio.example.test/invite/abc', message: 'Hi!\nPlease look.' };

test('dates read as "27 January 2027" and relative days count calendar days', () => {
  assert.equal(readableDate('2027-01-27T12:00:00Z'), '27 January 2027');
  assert.equal(readableDate('nonsense'), null);
  assert.equal(relativeDays('2027-01-27T00:30:00Z', NOW), 'in 3 days');
  assert.equal(relativeDays('2027-01-25T23:00:00Z', NOW), 'tomorrow');
  assert.equal(relativeDays('2027-01-24T23:00:00Z', NOW), 'today');
  assert.equal(relativeDays('2027-01-20T00:00:00Z', NOW), null);
});

test('one recipient only: lists, display names and header breaks are refused', () => {
  assert.equal(singleAddress(' A@B.example '), 'a@b.example');
  for (const bad of ['a@b.example, c@d.example', 'A <a@b.example>', 'a@b.example\r\nBcc: x@y.example', 'nope', '']) assert.equal(singleAddress(bad), null);
});

test('invite email: plain wording, escaped HTML, single-line subject, what Studio is', () => {
  const mail = renderInviteEmail(invite)!;
  assert.equal(mail.subject, 'Olive Owner invited you to “Spring Campaign”');
  assert.match(mail.text, /Olive Owner invited you to “Spring Campaign” as an Editor\./u);
  assert.match(mail.text, /Your access ends on 27 January 2027\./u);
  assert.match(mail.text, /Their message:\nHi!\nPlease look\./u);
  assert.match(mail.text, /Accept the invitation: https:\/\/studio\.example\.test\/invite\/abc/u);
  assert.match(mail.text, /Everyone Studio is .* Sign in with this email address \(Guest@Example\.test\)/u);
  assert.match(mail.html, /href="https:\/\/studio\.example\.test\/invite\/abc"/u);
  const folder = renderInviteEmail({ ...invite, scopeType: 'folder', role: 'viewer', accessEndsAt: null, message: null, inviterName: null })!;
  assert.match(folder.text, /^Someone at Everyone invited you to the folder “Spring Campaign” as a Viewer\./u);
  assert.doesNotMatch(folder.text, /access ends|message/iu);

  const hostile = renderInviteEmail({ ...invite, inviterName: HOSTILE, scopeName: HOSTILE, message: `<img src=x onerror=alert(1)>${HOSTILE}` })!;
  assert.doesNotMatch(hostile.subject, /[\r\n]/u);
  assert.doesNotMatch(hostile.html, /<script|<img/u);
  assert.match(hostile.html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; Co/u);
  assert.equal(renderInviteEmail({ ...invite, inviteUrl: 'javascript:alert(1)' }), null);
  assert.equal(renderInviteEmail({ ...invite, role: 'owner' as never }), null);
});

test('outbox templates: every kind renders, links go to the project, payload text is escaped', () => {
  const payload = { project_id: PROJECT, project_name: 'Spring Campaign', actor_name: 'Olive Owner', role: 'editor', expires_at: '2027-01-27T12:00:00Z' };
  const added = renderOutboxEmail('access_added', payload, BASE, NOW)!;
  assert.equal(added.subject, 'Olive Owner added you to “Spring Campaign”');
  assert.match(added.text, /Olive Owner added you to “Spring Campaign” as an Editor\./u);
  assert.match(added.text, new RegExp(`Open the project: ${BASE}/projects/${PROJECT}`, 'u'));
  assert.match(added.text, /Sign in with this email address/u);
  const removed = renderOutboxEmail('access_removed', payload, BASE, NOW)!;
  assert.equal(removed.subject, 'Your access to “Spring Campaign” has been removed');
  assert.doesNotMatch(removed.text, /\/projects\//u);
  const owner = renderOutboxEmail('ownership_transferred', payload, BASE, NOW)!;
  assert.match(owner.text, /Olive Owner made you the owner of “Spring Campaign”\./u);
  const ending = renderOutboxEmail('access_ending', payload, BASE, NOW)!;
  assert.equal(ending.subject, 'Your access to “Spring Campaign” ends in 3 days');
  assert.match(ending.text, /ends on 27 January 2027 \(in 3 days\)\./u);
  for (const kind of OUTBOX_KINDS) {
    const mail = renderOutboxEmail(kind, { ...payload, project_name: HOSTILE, actor_name: HOSTILE }, BASE, NOW)!;
    assert.ok(mail, kind);
    assert.doesNotMatch(mail.subject, /[\r\n]/u, kind);
    assert.doesNotMatch(mail.html, /<script/u, kind);
    assert.ok(mail.text.length > 20 && mail.html.startsWith('<!DOCTYPE html>'), kind);
  }
  const folder = renderOutboxEmail('access_added', { actor_name: 'Olive', role: 'viewer', scope: { type: 'folder', id: PROJECT, name: 'Ads 2027' } }, BASE, NOW)!;
  assert.match(folder.text, /Olive added you to the folder “Ads 2027” as a Viewer\./u);
  assert.match(folder.text, new RegExp(`Open Everyone Studio: ${BASE}/projects\\n`, 'u'));
  const flat = renderOutboxEmail('access_added', { scope_type: 'folder', scope_name: 'Flat' }, BASE, NOW)!;
  assert.match(flat.text, /Someone at Everyone added you to the folder “Flat”\./u);
  const badId = renderOutboxEmail('access_added', { project_id: '../../evil', project_name: 'X' }, BASE, NOW)!;
  assert.match(badId.text, new RegExp(`${BASE}/projects\\n`, 'u'));
  assert.equal(renderOutboxEmail('something_else', payload, BASE, NOW), null);
  assert.equal(renderOutboxEmail('access_added', [1], BASE, NOW), null);
});

test('config: defaults to Gmail 465 secure; missing values are fixed codes', () => {
  const smtp = readSmtpConfig(ENV_SMTP);
  assert.ok('config' in smtp);
  assert.deepEqual({ host: smtp.config.host, port: smtp.config.port, secure: smtp.config.secure }, { host: 'smtp.gmail.com', port: 465, secure: true });
  const starttls = readSmtpConfig({ ...ENV_SMTP, EPS_SMTP_PORT: '587' });
  assert.ok('config' in starttls && starttls.config.secure === false);
  assert.deepEqual(readSmtpConfig({}), { problem: 'SMTP_NOT_CONFIGURED' });
  assert.deepEqual(readSmtpConfig({ ...ENV_SMTP, EPS_MAIL_FROM: 'A <a@b.example>\r\nBcc: x@y.example' }), { problem: 'SMTP_CONFIG_INVALID' });
  assert.equal(readAppBaseUrl({ APP_BASE_URL: 'https://x.example/' }), 'https://x.example');
  assert.deepEqual(readMailerDbConfig({}), { problem: 'MAILER_DB_NOT_CONFIGURED' });
  const full = envFull();
  assert.deepEqual(readMailerDbConfig({ ...full, EPS_MAILER_PG_CA_BASE64: '' }), { problem: 'MAILER_DB_CA_MISSING' });
  assert.deepEqual(readMailerDbConfig({ ...full, EPS_MAILER_DATABASE_URL: full.EPS_MAILER_DATABASE_URL.replace('eps_mailer.abcdefghijklmnop', 'postgres') }),
    { problem: 'MAILER_DB_CONFIG_INVALID' });
  const db = readMailerDbConfig(full);
  assert.ok('config' in db);
  assert.equal(db.config.user, 'eps_mailer.abcdefghijklmnop');
  assert.equal(db.config.password, DB_MARK);
});

test('not configured: invite and drain are no-ops, one warning, no secrets', async () => {
  resetMailWarningsForTests();
  const transport = fakeTransport(); const db = fakeDb([{ id: PROJECT }]);
  const d = deps({ APP_BASE_URL: BASE, EPS_SMTP_PASSWORD: SECRET_MARK }, transport, db);
  assert.deepEqual(await sendInviteEmailWith(invite, d), { sent: false });
  assert.deepEqual(await sendInviteEmailWith(invite, d), { sent: false });
  assert.deepEqual(await drainMailOutboxWith({ limit: 5 }, d), { sent: 0, failed: 0 });
  assert.equal(transport.created, 0); assert.equal(db.calls.length, 0);
  assert.equal(d.lines.length, 1);
  assert.deepEqual(JSON.parse(d.lines[0]), { event: 'eps.mail.not_configured', code: 'SMTP_NOT_CONFIGURED' });
  assert.ok(!d.lines.join('').includes(SECRET_MARK));
});

test('invite: sends one message to the normalised address; failures return sent:false with a code only', async () => {
  resetMailWarningsForTests();
  const ok = fakeTransport(); const d = deps(ENV_SMTP, ok);
  assert.deepEqual(await sendInviteEmailWith(invite, d), { sent: true });
  assert.equal(ok.sent.length, 1); assert.equal(ok.sent[0].to, 'guest@example.test');
  assert.equal(ok.sent[0].from, 'Everyone Studio <studio@example.test>'); assert.equal(ok.closed, 1);
  const failing = fakeTransport(() => Object.assign(new Error(`535 auth failed for studio@example.test ${SECRET_MARK}`), { code: 'EAUTH' }));
  const f = deps(ENV_SMTP, failing);
  assert.deepEqual(await sendInviteEmailWith(invite, f), { sent: false });
  assert.deepEqual(JSON.parse(f.lines[0]), { event: 'eps.mail.invite_failed', code: 'SMTP_EAUTH' });
  assert.ok(!f.lines.join('').includes(SECRET_MARK) && !f.lines.join('').includes('@'));
  const bad = deps(ENV_SMTP, fakeTransport());
  assert.deepEqual(await sendInviteEmailWith({ ...invite, to: 'a@b.example, c@d.example' }, bad), { sent: false });
  assert.deepEqual(await sendInviteEmailWith(null as never, bad), { sent: false });
});

test('drain: claims, sends, finishes each row ok or with a short code; payload never picks recipients', async () => {
  resetMailWarningsForTests();
  const id = (n: number) => `b25c0000-0000-4000-8000-00000000000${n}`;
  const rows = [
    { id: id(1), to_email: 'one@example.test', kind: 'access_added', payload: { project_id: PROJECT, project_name: 'Spring', actor_name: 'Olive', role: 'viewer', to_email: 'attacker@evil.test' }, attempts: 0 },
    { id: id(2), to_email: 'two@example.test', kind: 'access_ending', payload: { project_id: PROJECT, project_name: 'Spring', expires_at: '2027-01-27T00:00:00Z' }, attempts: 1 },
    { id: id(3), to_email: 'three@example.test', kind: 'unknown_kind', payload: {}, attempts: 0 },
    { id: id(4), to_email: 'not an address', kind: 'access_removed', payload: {}, attempts: 0 },
    { id: 'not-a-uuid', to_email: 'five@example.test', kind: 'access_removed', payload: {}, attempts: 0 },
  ];
  const transport = fakeTransport(n => n === 1 ? Object.assign(new Error('550 mailbox two@example.test'), { code: 'EENVELOPE' }) : null);
  const db = fakeDb(rows);
  const d = deps(envFull(), transport, db);
  assert.deepEqual(await drainMailOutboxWith({ limit: 7 }, d), { sent: 1, failed: 4 });
  assert.deepEqual(transport.sent.map(m => m.to), ['one@example.test', 'two@example.test']);
  assert.equal(transport.created, 1); assert.equal(transport.closed, 1); assert.equal(db.ended, 1);
  assert.deepEqual(db.calls[0], { text: 'select id, to_email, kind, payload, attempts from public.eps_mailer_claim($1::int)', values: [7] });
  const finishes = db.calls.filter(c => c.text.includes('eps_mailer_finish')).map(c => c.values);
  assert.deepEqual(finishes, [[id(1), true, null], [id(2), false, 'SMTP_EENVELOPE'], [id(3), false, 'RENDER_FAILED'], [id(4), false, 'INVALID_ADDRESS']]);
  assert.equal(db.configs[0].password, DB_MARK);
  const log = d.lines.join('\n');
  assert.ok(!log.includes('@') && !log.includes(DB_MARK) && !log.includes(SECRET_MARK) && !log.includes('Spring'));
  assert.deepEqual(JSON.parse(d.lines.at(-1)!), { event: 'eps.mail.drained', sent: 1, failed: 4 });
});

test('drain: an SMTP login failure stops the batch; the rest keep their lease', async () => {
  resetMailWarningsForTests();
  const rows = [1, 2, 3].map(n => ({ id: `c25c0000-0000-4000-8000-00000000000${n}`, to_email: `p${n}@example.test`, kind: 'access_removed',
    payload: { project_name: 'X' }, attempts: 0 }));
  const transport = fakeTransport(() => Object.assign(new Error('no'), { code: 'EAUTH' }));
  const db = fakeDb(rows);
  const d = deps(envFull(), transport, db);
  assert.deepEqual(await drainMailOutboxWith(undefined, d), { sent: 0, failed: 1 });
  assert.equal(db.calls.filter(c => c.text.includes('eps_mailer_finish')).length, 1);
  assert.deepEqual(db.calls[0].values, [20]);
});

test('drain: database failure is a code; empty outbox opens no SMTP connection', async () => {
  resetMailWarningsForTests();
  const transport = fakeTransport();
  const empty = fakeDb([]);
  assert.deepEqual(await drainMailOutboxWith({ limit: 50 }, deps(envFull(), transport, empty)), { sent: 0, failed: 0 });
  assert.equal(transport.created, 0); assert.equal(empty.ended, 1);
  const d = deps(envFull(), transport, fakeDb([]));
  d.connectDb = async () => { throw Object.assign(new Error(`password authentication failed ${DB_MARK}`), { code: '28P01' }); };
  assert.deepEqual(await drainMailOutboxWith({}, d), { sent: 0, failed: 0 });
  assert.deepEqual(JSON.parse(d.lines[0]), { event: 'eps.mail.drain_failed', code: 'DB_28P01' });
});

test('tick returns queued count; kick is a no-op without the database URL and outside a request scope', async () => {
  resetMailWarningsForTests();
  const db = fakeDb([], { queued: 3 });
  assert.deepEqual(await runMailerTickWith(deps(envFull(), fakeTransport(), db)), { ok: true, queued: 3 });
  assert.equal(db.calls[0].text, 'select public.eps_mailer_tick() as result');
  assert.deepEqual(await runMailerTickWith(deps(ENV_SMTP)), { ok: false, code: 'MAILER_DB_NOT_CONFIGURED' });
  let scheduled = 0;
  kickMailOutboxWith(deps(ENV_SMTP), () => { scheduled += 1; return true; });
  assert.equal(scheduled, 0);
  assert.doesNotThrow(() => kickMailOutboxWith(deps(envFull()), () => { throw new Error('after() outside a request scope'); }));
  let task: (() => Promise<unknown>) | undefined;
  const transport = fakeTransport(); const kdb = fakeDb([]);
  kickMailOutboxWith(deps(envFull(), transport, kdb), t => { task = t; return true; });
  assert.ok(task); await task!();
  assert.deepEqual(kdb.calls[0].values, [20]);
});

test('cron: only Bearer CRON_SECRET passes; answer is counts only', async () => {
  const env = { CRON_SECRET: 'cron-secret-0123456789abcdef' };
  const url = 'https://studio.example.test/api/v1/internal/mail/tick';
  const runtime = { tick: async () => ({ ok: true as const, queued: 2 }), drain: async ({ limit }: { limit: number }) => { assert.equal(limit, 50); return { sent: 2, failed: 0 }; } };
  for (const headers of [{} as Record<string, string>, { authorization: 'Bearer wrong' }, { authorization: env.CRON_SECRET }, { authorization: `bearer ${env.CRON_SECRET}` }]) {
    const response = await handleMailTick(new Request(url, { headers }), env, runtime);
    assert.equal(response.status, 401);
  }
  assert.equal(cronAuthorised(new Request(url, { headers: { authorization: 'Bearer ' } }), { CRON_SECRET: '' }), false);
  assert.equal(cronAuthorised(new Request(url, { headers: { authorization: 'Bearer short' } }), { CRON_SECRET: 'short' }), false);
  const ok = await handleMailTick(new Request(url, { headers: { authorization: `Bearer ${env.CRON_SECRET}` } }), env, runtime);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { queued: 2, sent: 2, failed: 0 });
  const down = await handleMailTick(new Request(url, { headers: { authorization: `Bearer ${env.CRON_SECRET}` } }), env,
    { ...runtime, tick: async () => ({ ok: false as const, code: 'DB_FAILED' }) });
  assert.equal(down.status, 503);
  assert.deepEqual(await down.json(), { queued: 0, sent: 2, failed: 0, tick_error: 'DB_FAILED' });
});

test('real nodemailer: SMTP transport builds without connecting; hostile text cannot add headers to the raw message', async () => {
  const smtp = readSmtpConfig(ENV_SMTP);
  assert.ok('config' in smtp);
  const transport = await createSmtpTransport(smtp.config, false);
  assert.equal(typeof transport.sendMail, 'function'); transport.close();
  const { default: nodemailer } = await import('nodemailer');
  const stream = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  const mail = renderInviteEmail({ ...invite, inviterName: HOSTILE, scopeName: HOSTILE })!;
  const info = await stream.sendMail({ from: smtp.config.from, to: 'guest@example.test', subject: mail.subject, text: mail.text, html: mail.html });
  const raw = (info.message as Buffer).toString('utf8');
  const head = raw.slice(0, raw.indexOf('\n\n'));
  assert.doesNotMatch(head, /^Bcc:/mu);
  assert.equal(head.split('\n').filter(line => /^Subject:/u.test(line)).length, 1);
  assert.deepEqual(info.envelope.to, ['guest@example.test']);
});

test('route: GET without the cron secret is 401', async () => {
  const { GET } = await import('../../apps/web/app/api/v1/internal/mail/tick/route.ts');
  const response = await GET(new Request('https://studio.example.test/api/v1/internal/mail/tick'));
  assert.equal(response.status, 401);
});
