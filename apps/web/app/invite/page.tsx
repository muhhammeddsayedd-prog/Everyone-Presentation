import type { Metadata } from 'next';
import { InviteAccept } from '../../components/members/InviteAccept';

export const dynamic = 'force-dynamic';
/** /invite after the token has moved into this browser's storage (and where sign-in returns). */
export const metadata: Metadata = { title: 'Project invitation — everyone.', referrer: 'no-referrer', robots: { index: false, follow: false } };
export default function InviteReturnPage() { return <InviteAccept />; }
