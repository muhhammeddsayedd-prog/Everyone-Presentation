import { createHmac } from 'node:crypto';

/** c15: names of built decks in the private export cache (m72 bucket `eps-export-cache`).
 *
 * A writer in a version's folder is any member who may open that version, so the folder itself is not trusted. The name the
 * server reads is an HMAC of the version, the builder and the template under a server-only key: nobody without the key can
 * place a file under that name, so a cached deck is always one this server built. Without a key the cache is off and every
 * download is built fresh, exactly as before. */
export const PPTX_BUILDER = 'pptx-c15-1';

/** `EPS_EXPORT_CACHE_KEY_HEX` (64 hex) when set; otherwise a key derived (HMAC, own label) from the guest replay key that
 * every deployment already holds; otherwise none. */
export function exportCacheKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const own = env.EPS_EXPORT_CACHE_KEY_HEX;
  if (typeof own === 'string' && /^[a-f0-9]{64}$/u.test(own)) return Buffer.from(own, 'hex');
  const replay = env.EPS_REVIEW_REPLAY_KEY;
  if (typeof replay === 'string' && /^[a-f0-9]{64}$/u.test(replay)) return createHmac('sha256', Buffer.from(replay, 'hex')).update('eps-export-cache-name-v1').digest();
  return null;
}

/** `{builder}-{mac}`: one name per version, builder and template (PowerPoint and Keynote share the same bytes). */
export function exportCacheName(key: Buffer, versionId: string, template: { version: string; content_sha256: string }): string {
  const mac = createHmac('sha256', key).update(`${PPTX_BUILDER}\n${versionId}\n${template.version}\n${template.content_sha256}`).digest('base64url');
  return `${PPTX_BUILDER}-${mac}`;
}
