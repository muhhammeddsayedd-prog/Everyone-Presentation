import type { Metadata } from 'next';
import { InviteAccept } from '../../../components/members/InviteAccept';

export const dynamic = 'force-dynamic';
// The link token must never leak through a Referer header.
export const metadata: Metadata = { title: 'Project invitation — everyone.', referrer: 'no-referrer', robots: { index: false, follow: false } };
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InviteAccept entryToken={token} />;
}
