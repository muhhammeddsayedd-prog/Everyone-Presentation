/** Small, pure helpers for mail text. Every value from a user or the database passes through one of these. */

// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu;

/** Plain text for a body line: control characters (CR/LF included) become spaces, runs collapse, length is capped. */
export function cleanText(value: unknown, max = 200): string {
  if (typeof value !== 'string') return '';
  const flat = value.replace(CONTROL, ' ').replace(/\s+/gu, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** A multi-line note (the inviter's message): keeps line breaks, drops other control characters, caps length. */
export function cleanMessage(value: unknown, max = 1000): string {
  if (typeof value !== 'string') return '';
  const lines = value.replace(/\r\n?/gu, '\n').split('\n')
    .map(line => line.replace(CONTROL, ' ').replace(/[ \t]+/gu, ' ').trim());
  const joined = lines.join('\n').replace(/\n{3,}/gu, '\n\n').trim();
  return joined.length > max ? `${joined.slice(0, max - 1).trimEnd()}…` : joined;
}

/** A header value (subject, display name): never contains CR, LF or any other control character. */
export function headerSafe(value: unknown, max = 160): string {
  return cleanText(value, max);
}

export function escapeHtml(value: string): string {
  return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;').replace(/'/gu, '&#39;');
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "27 January 2027", or null when the value is not a real timestamp. */
export function readableDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? DATE.format(new Date(time)) : null;
}

/** "today", "tomorrow", "in 3 days" (calendar days in UTC); null for a past or invalid date. */
export function relativeDays(value: unknown, now: Date): string | null {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const day = (t: number) => Math.floor(t / 86_400_000);
  const days = day(time) - day(now.getTime());
  if (days < 0) return null;
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/** One recipient address, lower case. Refuses lists, display names, quotes and anything header-unsafe. */
export function singleAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const address = value.trim().toLowerCase();
  if (address.length < 3 || address.length > 254) return null;
  return /^[a-z0-9.!#$%&*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u.test(address)
    ? address : null;
}

/** An absolute http(s) link without credentials, or null. */
export function safeLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch { return null; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export function isUuid(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
