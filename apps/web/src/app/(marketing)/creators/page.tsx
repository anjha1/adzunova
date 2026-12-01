import type { Metadata } from 'next';
import Link from 'next/link';
import { buildPublicMetadata } from '@/lib/seo/metadata';
import { JsonLdScript } from '@/components/seo/json-ld';
import { buildBreadcrumbJsonLd } from '@/lib/seo/jsonld';

const baseMeta = buildPublicMetadata({
  title: 'Creator Directory',
  description:
    'Explore verified creators on Adzunova. Public creator profiles appear once creators opt in and complete API-backed verification.',
  path: '/creators',
});

// Keep directory hub noindex until minimum qualifying consented creator count is met
export const metadata: Metadata = {
  ...baseMeta,
  robots: {
    index: false,
    follow: true,
  },
};

export default function CreatorsDirectoryPage() {
  return (
    <div className="max-w-4xl mx-auto px-4 desk:px-8 py-12 desk:py-16 text-foreground space-y-8">
      <JsonLdScript data={buildBreadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Creators', path: '/creators' }])} />

      <header className="space-y-3 border-b border-border pb-6">
        <span className="inline-flex items-center px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
          Creator Directory
        </span>
        <h1 className="text-3xl desk:text-5xl font-black tracking-tight">Verified Creators on Adzunova</h1>
        <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
          Public creator profiles are listed only when a creator explicitly opts in to search indexing and completes
          platform API verification.
        </p>
      </header>

      <div className="p-6 rounded-2xl border border-border bg-card space-y-4">
        <h2 className="text-base font-bold">Public Directory Launching Soon</h2>
        <p className="text-sm text-muted-foreground">
          Brands can discover and shortlist creators directly inside the Brand Workspace, while creators can build
          verified rate cards and media kits today.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/for-brands" className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 !text-white text-xs font-bold">
            Explore For Brands
          </Link>
          <Link href="/for-creators" className="px-4 py-2 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold">
            Explore For Creators
          </Link>
        </div>
      </div>
    </div>
  );
}
