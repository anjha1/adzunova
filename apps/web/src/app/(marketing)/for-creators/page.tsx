import type { Metadata } from 'next';
import { AudienceTabs } from '@/components/marketing/audience-tabs';
import { TalentBento } from '@/components/marketing/talent-bento';
import { EarlyAccess } from '@/components/marketing/early-access';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildPublicMetadata({
  title: 'For Creators — Verified Profiles & Brand Deals',
  description:
    'Showcase your API-verified audience analytics, publish transparent rate cards, and manage brand collaborations cleanly on Adzunova.',
  path: '/for-creators',
});

export default function ForCreatorsPage() {
  return (
    <div className="py-12">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'For Creators', path: '/for-creators' }])} />
      <div className="max-w-4xl mx-auto px-4 text-center mb-12">
        <h1 className="text-4xl desk:text-5xl font-extrabold text-[var(--color-fg-primary)] tracking-tight mb-4">
          Built for modern content creators.
        </h1>
        <p className="text-base desk:text-lg text-[var(--color-fg-secondary)] max-w-2xl mx-auto">
          From YouTubers and Instagrammers to voice artists, actors, and UGC creators — manage every partnership with guaranteed payments.
        </p>
      </div>

      <AudienceTabs />
      <TalentBento />
      <EarlyAccess />
    </div>
  );
}
