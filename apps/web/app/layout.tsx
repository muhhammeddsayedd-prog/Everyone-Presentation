import type { Metadata } from 'next';
import { THEME_BOOT_SCRIPT } from '../components/theme/theme';
import './globals.css';

export const metadata: Metadata = { title: 'Presentation Studio — everyone.', description: 'Everyone casting presentation workspace.', robots: { index: false, follow: false } };

/* The theme (dark by default; light per user, owner 2026-12-06) is set on <html> before first paint by a tiny inline
   script, so a light page never flashes dark. React does not own that attribute, hence suppressHydrationWarning. */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} /></head>
    <body>{children}</body>
  </html>;
}
