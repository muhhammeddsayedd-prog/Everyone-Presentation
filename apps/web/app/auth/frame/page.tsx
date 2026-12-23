import { FramePopup } from '../../../components/FramePopup';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in — Presentation Studio' };
/** c23: the sign-in pop-up for Studio inside Kylon. Never shown in a frame (lib/security-headers.ts). */
export default function FrameSignInPage() { return <FramePopup />; }
