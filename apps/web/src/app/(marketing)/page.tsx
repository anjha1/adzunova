import type { Metadata } from 'next';
import { HomeAuthRedirect } from '@/components/auth/home-auth-redirect';
import { V2Hero } from '@/components/marketing/v2-hero';
import { V2QuickVideo } from '@/components/marketing/v2-quick-video';
import { V2FourSteps } from '@/components/marketing/v2-four-steps';
import { V2Showcase } from '@/components/marketing/v2-showcase';
import { V2EarlyAccess } from '@/components/marketing/v2-early-access';
import { StickyCta } from '@/components/layout/sticky-cta';
import { buildPublicMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPublicMetadata({
  title: 'Adzunova — Creator & Brand Collaboration Platform',
  absoluteTitle: true,
  description:
    'Connect with API-verified creators and brands on Adzunova. Structured briefs, transparent pricing, and contract workflows in one workspace.',
  path: '/',
});

export default function HomePage() {
  return (
    <>
      {/* Client-side auth redirect for logged-in sessions without breaking static prerendering */}
      <HomeAuthRedirect />

      {/* 1. Hero: <8 word headline, 1-line subhead, Creator-first CTA, 3D card ring */}
      <V2Hero />

      {/* 2. See it in 10 seconds: Animated loop player + 3 captions + category marquee */}
      <V2QuickVideo />

      {/* 3. How it works in 4 steps: Discover, Agree, Create, Get paid */}
      <V2FourSteps />

      {/* 4. Product showcase: 1 panel with 3 tabs */}
      <V2Showcase />

      {/* 5. Early access: Compact form + trust chips */}
      <V2EarlyAccess />

      {/* Mobile-only sticky bottom CTA */}
      <StickyCta />
    </>
  );
}
