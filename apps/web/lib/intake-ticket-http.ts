import { DomainError } from '@eps/domain';
import { createCentralIntakeTicketHolder } from '@eps/central';
import { failure, json, readJson } from './http';
import { createRateLimiter } from './rate-limit';

/* c18 Bring in cast: Claude's cast-folder script hands over a folder listing and picks up the upload targets with a
 * ticket (X-EPS-Intake-Ticket, never in the URL). The ticket acts as nobody: it can only do these two things, and
 * everything that needs the person runs in their own session through Claude (journey tools). */
export function isIntakeTicketRoute(s: string[]): boolean {
  return s.length === 2 && s[0] === 'cast-intake-tickets' && (s[1] === 'listing' || s[1] === 'targets');
}

/** The listing of a 5000-file folder with prepared photos stays well under this. */
export const INTAKE_LISTING_BYTES = 6 * 1024 * 1024;
const ticketRateLimit = createRateLimiter({ perMinute: 120, label: 'folder hand-over' });
type Holder = ReturnType<typeof createCentralIntakeTicketHolder>;

export async function handleIntakeTicketRequest(request: Request, s: string[], holder: () => Promise<Holder>, requestId: string): Promise<Response> {
  const noStore = (response: Response) => { response.headers.set('Cache-Control', 'no-store'); response.headers.set('Referrer-Policy', 'no-referrer'); return response; };
  try {
    if (!isIntakeTicketRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'Folder hand-over operation not found.', 404);
    if (new URL(request.url).search) throw new DomainError('INVALID_REQUEST', 'Folder hand-over takes no query parameters.', 400);
    const ticket = request.headers.get('x-eps-intake-ticket');
    if (!ticket) throw new DomainError('AUTH_REQUIRED', 'Send the ticket Claude gave you in the X-EPS-Intake-Ticket header.', 401);
    ticketRateLimit(ticket);
    if (s[1] === 'listing') {
      if (request.method !== 'PUT') throw new DomainError('METHOD_NOT_ALLOWED', 'Use PUT to hand over a listing.', 405);
      return noStore(json(await (await holder()).putListing(ticket, await readJson(request, INTAKE_LISTING_BYTES)), requestId));
    }
    if (request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET to read the upload targets.', 405);
    return noStore(json(await (await holder()).getTargets(ticket), requestId));
  } catch (error) { return noStore(failure(error, requestId)); }
}
