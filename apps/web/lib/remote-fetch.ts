import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { DomainError } from '@eps/domain';

/**
 * Fetch a file a person shared by link (public https, Google Drive "anyone with the link", Dropbox) for import.
 * SSRF guards: https on port 443 only; every DNS answer must be a public address, and the connection is pinned to
 * the address that was checked (no rebinding); redirects are followed by hand (at most 5) and checked again;
 * the body is capped while streaming; nothing is sent but a plain GET with no cookies or credentials.
 */
export interface RemoteFile { bytes: Uint8Array; mimeType: string; filename: string; sourceHost: string }

function fail(message: string, status = 422): never { throw new DomainError('IMPORT_LINK_FAILED', message, status); }

/** Share-page links become direct-download links. */
export function directDownloadUrl(input: string): URL {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return fail('That is not a link.', 400); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443') fail('Use an https link without a username or port.', 400);
  const host = url.hostname.toLowerCase();
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const id = url.pathname.match(/\/(?:file\/)?d\/([A-Za-z0-9_-]{10,200})/u)?.[1] ?? url.searchParams.get('id');
    if (!id || !/^[A-Za-z0-9_-]{10,200}$/u.test(id)) fail('This Google Drive link does not point at a file.', 400);
    return new URL(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`);
  }
  if (host === 'www.dropbox.com' || host === 'dropbox.com') { url.searchParams.set('dl', '1'); return url; }
  return url;
}

/** Public unicast only: no private, loopback, link-local, CGNAT, multicast, reserved or metadata ranges. */
export function publicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168
      || a === 100 && b >= 64 && b <= 127 || a === 192 && b === 0 || a === 198 && (b === 18 || b === 19));
  }
  if (isIP(address) === 6) {
    const lower = address.toLowerCase();
    if (lower === '::' || lower === '::1' || /^f[cd]/u.test(lower) || /^fe[89ab]/u.test(lower) || lower.startsWith('ff')) return false;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/u)?.[1];
    return mapped ? publicAddress(mapped) : true;
  }
  return false;
}

type Lookup = typeof dnsLookup;
const guardedLookup: Lookup = ((hostname: string, options: unknown, callback: (error: NodeJS.ErrnoException | null, address?: string | { address: string; family: number }[], family?: number) => void) => {
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error);
    const list = addresses as { address: string; family: number }[];
    if (!list.length || list.some(entry => !publicAddress(entry.address))) {
      const blocked = Object.assign(new Error('Blocked address'), { code: 'EPS_BLOCKED_ADDRESS' }) as NodeJS.ErrnoException; return callback(blocked);
    }
    // Pin the connection to the first checked address.
    const all = typeof options === 'object' && options !== null && (options as { all?: boolean }).all;
    if (all) callback(null, [list[0]]); else callback(null, list[0].address, list[0].family);
  });
}) as Lookup;

function once(url: URL, maxBytes: number, deadline: number): Promise<{ status: number; location?: string; type?: string; disposition?: string; bytes?: Uint8Array }> {
  return new Promise((resolve, reject) => {
    const remaining = Math.max(1000, deadline - Date.now());
    const req = request(url, { method: 'GET', lookup: guardedLookup, timeout: remaining, headers: { 'User-Agent': 'EveryonePresentationStudio-Import/1.0', Accept: '*/*' } }, response => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) { response.resume(); return resolve({ status, location: response.headers.location }); }
      if (status !== 200) { response.resume(); return resolve({ status }); }
      const declared = Number(response.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxBytes) { response.destroy(); return reject(new DomainError('IMPORT_LINK_FAILED', `The file is larger than ${Math.round(maxBytes / 1048576)} MB.`, 413)); }
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', (chunk: Buffer) => { size += chunk.length; if (size > maxBytes) { response.destroy(new DomainError('IMPORT_LINK_FAILED', `The file is larger than ${Math.round(maxBytes / 1048576)} MB.`, 413)); return; } chunks.push(chunk); });
      response.on('end', () => resolve({ status, type: response.headers['content-type'], disposition: response.headers['content-disposition'], bytes: new Uint8Array(Buffer.concat(chunks)) }));
      response.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new DomainError('IMPORT_LINK_FAILED', 'The link took too long to download.', 504)));
    req.on('error', error => reject((error as NodeJS.ErrnoException).code === 'EPS_BLOCKED_ADDRESS' ? new DomainError('IMPORT_LINK_FAILED', 'That link points at a private or local address.', 400) : error));
    req.end();
  });
}

/** Detects the real type from the bytes (the server's label is only a hint). */
export function sniffType(bytes: Uint8Array, hint = '', name = ''): string | null {
  const head = (n: number) => Buffer.from(bytes.subarray(0, n));
  if (head(5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (head(8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (head(3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (head(4).toString('latin1') === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'WEBP') return 'image/webp';
  if (head(4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && (/\.docx$/iu.test(name) || hint.includes('wordprocessingml'))) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp') return Buffer.from(bytes.subarray(8, 10)).toString('latin1') === 'qt' ? 'video/quicktime' : 'video/mp4';
  if (head(4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return /\.mkv$/iu.test(name) || hint.includes('matroska') ? 'video/x-matroska' : 'video/webm';
  if (/^text\/plain/u.test(hint) || /\.txt$/iu.test(name)) { try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return 'text/plain'; } catch { return null; } }
  return null;
}

function filenameOf(disposition: string | undefined, url: URL): string {
  const star = disposition?.match(/filename\*=UTF-8''([^;]+)/iu)?.[1];
  const plain = disposition?.match(/filename="?([^";]+)"?/iu)?.[1];
  let name = star ? decodeURIComponent(star) : plain ?? decodeURIComponent(url.pathname.split('/').pop() ?? '');
  name = name.replace(/[\p{C}\\/:*?"<>|]+/gu, '_').trim().slice(0, 120);
  return name || 'imported-file';
}

export async function fetchRemoteFile(link: string, maxBytes: number, timeoutMs = 90_000): Promise<RemoteFile> {
  let url = directDownloadUrl(link);
  const deadline = Date.now() + timeoutMs;
  for (let hop = 0; hop <= 5; hop++) {
    if (isIP(url.hostname) && !publicAddress(url.hostname)) fail('That link points at a private or local address.', 400);
    const result = await once(url, maxBytes, deadline);
    if (result.location !== undefined) {
      let next: URL; try { next = new URL(result.location, url); } catch { return fail('The link redirected somewhere invalid.'); }
      if (next.protocol !== 'https:' || next.username || next.password || next.port && next.port !== '443') fail('The link redirected to a non-https address.');
      url = next; continue;
    }
    if (result.status === 401 || result.status === 403) fail('The file is not shared publicly. Set it to "anyone with the link" and try again.', 403);
    if (result.status === 404) fail('Nothing was found at that link.', 404);
    if (result.status !== 200 || !result.bytes) fail(`The link answered ${result.status}.`);
    if (!result.bytes.length) fail('The link returned an empty file.');
    const filename = filenameOf(result.disposition, url);
    const type = sniffType(result.bytes, result.type ?? '', filename);
    if (!type) fail(result.type?.startsWith('text/html') ? 'The link opened a web page, not a file. Share the file itself ("anyone with the link").' : 'That file type cannot be imported.');
    return { bytes: result.bytes, mimeType: type, filename, sourceHost: url.hostname };
  }
  return fail('The link redirected too many times.');
}
