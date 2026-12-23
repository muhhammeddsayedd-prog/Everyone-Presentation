/* c23: who may use the window's session (Studio inside Kylon).
 *
 * The window's cookies are `SameSite=None; Partitioned`: the browser sends them with ANY request made under Kylon's
 * top-level page, including requests from other apps shown inside Kylon. So a request carrying them must also be the
 * browser saying it came from Studio's own page (`Sec-Fetch-Site: same-origin`), or be the window itself loading a
 * Studio page (a navigation into the frame, which reads no data by itself). Writes additionally keep the exact-Origin
 * check every write already has (lib/http.ts requireSameOrigin).
 *
 * Every browser that keeps partitioned cookies sends Fetch Metadata, so a request without it is not Studio's page.
 */
export function embeddedSessionAllowed(headers: { get(name: string): string | null }): boolean {
  const site = headers.get('sec-fetch-site');
  if (site === 'same-origin') return true;
  const mode = headers.get('sec-fetch-mode'); const destination = headers.get('sec-fetch-dest');
  return mode === 'navigate' && (destination === 'iframe' || destination === 'document');
}
