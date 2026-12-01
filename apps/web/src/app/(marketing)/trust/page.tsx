import type { Metadata } from 'next';
import { TrustAndAI } from '@/components/marketing/trust-and-ai';
import { EarlyAccess } from '@/components/marketing/early-access';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildPublicMetadata({
  title: 'Trust, Safety & Verification',
  description:
    'Learn how Adzunova verifies creator analytics via official platform APIs, protects agreements, and keeps humans in control.',
  path: '/trust',
});

export default function TrustPage() {
  return (
    <div className="py-12">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Trust & Safety', path: '/trust' }])} />
      <div className="max-w-4xl mx-auto px-4 text-center mb-12">
        <h1 className="text-4xl desk:text-5xl font-extrabold text-[var(--color-fg-primary)] tracking-tight mb-4">
          Trust &amp; Verification Infrastructure
        </h1>
        <p className="text-base desk:text-lg text-[var(--color-fg-secondary)] max-w-2xl mx-auto">
          Every creator metric is platform-verified. Every deal is secured by milestone escrow. Every AI insight serves humans who make the final call.
        </p>
      </div>

      <TrustAndAI />
      <EarlyAccess />
    </div>
  );
}
