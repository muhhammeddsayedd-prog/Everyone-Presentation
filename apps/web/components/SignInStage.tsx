'use client';
import type { ReactNode } from 'react';
import AnimatedContent from './ui/AnimatedContent';
import DotGrid from './ui/DotGrid';

/**
 * The signed-out stage, ported from Everyone Bidding (AUTH_PAGES_DESIGN.md): one box in the middle of a black page, over
 * React Bits' DotGrid in the brand green. Its contents rise in one after another (React Bits AnimatedContent). Under
 * prefers-reduced-motion the dots stay still and the box appears at once. The stage covers the whole viewport; the shell's
 * navigation and account are not rendered before sign-in. Change the contents by changing `stateKey`: the rise replays
 * while the dots keep running.
 */
export function SignInStage({ children, busy, labelledBy, stateKey, environment }: {
  children: ReactNode; busy?: boolean; labelledBy: string; stateKey: string; environment: { label: string; detail: string };
}) {
  return (
    <div className="si-stage">
      <DotGrid className="si-dots" dotSize={3} gap={26} baseColor="#3a3a40" activeColor="#00cd6d" proximity={160} strength={0.9}
        shockRadius={280} shockStrength={4} glow={0.7} swell={0.9} fade={0.55} />
      <div className="si-glow" aria-hidden="true" />
      <section className="si-box" aria-labelledby={labelledBy} aria-busy={busy || undefined}>
        <AnimatedContent key={stateKey} className="si-box-in" trigger="mount" distance={18} blur={6} duration={0.8} stagger={0.07} ease="power3.out">
          <img className="si-logo" src="/brand/everyone-calligraphy.png" alt="everyone. الناس كلها" width={457} height={240} fetchPriority="high" />
          {children}
          <p className="si-foot"><span className="si-env" title={environment.detail}>{environment.label}</span></p>
        </AnimatedContent>
      </section>
    </div>
  );
}
