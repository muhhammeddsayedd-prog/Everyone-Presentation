import { FrameDone } from '../../../../components/FramePopup';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Signed in — Presentation Studio' };
export default async function FrameDonePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <FrameDone outcome={(await searchParams).outcome === 'ready' ? 'ready' : 'failed'} />;
}
