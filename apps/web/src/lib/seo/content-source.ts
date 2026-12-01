import { z } from 'zod';

export const ContentPostSchema = z.object({
  slug: z.string().trim().min(3).regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(10).max(110),
  description: z.string().trim().min(50).max(170),
  datePublished: z.string().datetime(),
  dateModified: z.string().datetime().optional(),
  author: z.object({
    name: z.string().trim().min(2),
    role: z.string().trim().min(2),
  }),
  category: z.enum(['Brands', 'Creators', 'Trust & Compliance']),
  tags: z.array(z.string().trim().min(2)).min(1),
  sources: z.array(z.object({ label: z.string(), url: z.string().url() })).default([]),
  reviewedBy: z.string().trim().optional(),
  disclaimer: z.string().trim().optional(),
  draft: z.boolean().default(false),
  publishAt: z.string().datetime().optional(),
  noindex: z.boolean().default(false),
  sections: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        heading: z.string().trim().min(2),
        paragraphs: z.array(z.string().trim().min(1)).min(1),
      })
    )
    .min(2),
});

export type ContentPost = z.infer<typeof ContentPostSchema>;

export interface ContentSourcePort {
  listPublishedPosts(now?: Date): ContentPost[];
  getPostBySlug(slug: string, now?: Date): ContentPost | null;
}

const RAW_POSTS: unknown[] = [
  {
    slug: 'audience-verification-via-platform-apis',
    title: 'How API-Based Creator Audience Verification Works',
    description:
      'Why static screenshots are unreliable for influencer campaigns and how official read-only platform APIs verify reach, engagement, and account ownership.',
    datePublished: '2026-11-28T09:00:00.000Z',
    dateModified: '2026-12-01T09:00:00.000Z',
    author: { name: 'Adzunova Editorial', role: 'Product & Trust Team' },
    category: 'Trust & Compliance',
    tags: ['verification', 'analytics', 'brand-safety'],
    sources: [
      { label: 'Meta Instagram Graph API Overview', url: 'https://developers.facebook.com/docs/instagram-api' },
      { label: 'YouTube Analytics API Documentation', url: 'https://developers.google.com/youtube/analytics' },
    ],
    draft: false,
    noindex: false,
    sections: [
      {
        id: 'why-screenshots-fail',
        heading: 'Why Static Screenshots Fall Short',
        paragraphs: [
          'Traditional creator media kits rely on manually exported screenshots or PDFs. Those snapshots age within days and can omit key context such as recent post consistency or audience geography.',
          'When brands evaluate partnerships using stale or unverified metrics, both sides spend extra time reconciling expectations before a brief can even start.',
        ],
      },
      {
        id: 'how-oauth-api-sync-works',
        heading: 'How Read-Only Official API Connections Work',
        paragraphs: [
          'With OAuth-based read-only authorization, a creator grants temporary, revocable permission to read aggregate insights directly from the social platform. Adzunova never requests account passwords and never posts on a creator’s behalf.',
          'Every synced metric carries a timestamp so brands can see when the underlying platform insights were last refreshed, and creators can revoke access at any time from their workspace or social account settings.',
        ],
      },
    ],
  },
  {
    slug: 'influencer-disclosure-rules-india-ccpa-asci',
    title: 'Influencer Paid-Partnership Disclosure Rules in India',
    description:
      'An overview of paid-partnership labeling under CCPA 2022 Endorsement Guidelines and ASCI influencer rules in India for brands and creators.',
    datePublished: '2026-11-29T09:00:00.000Z',
    dateModified: '2026-12-01T09:00:00.000Z',
    author: { name: 'Adzunova Editorial', role: 'Compliance Research' },
    category: 'Brands',
    tags: ['compliance', 'disclosures', 'india'],
    sources: [
      { label: 'CCPA Endorsements Know-Hows (2022)', url: 'https://consumeraffairs.nic.in/' },
      { label: 'ASCI Influencer Advertising Guidelines', url: 'https://www.ascionline.in/' },
    ],
    reviewedBy: 'Pending Counsel Review',
    disclaimer: 'Informational summary only — not legal advice. Consult qualified counsel for campaign-specific compliance.',
    draft: false,
    noindex: false,
    sections: [
      {
        id: 'clear-disclosure-labels',
        heading: 'Clear and Prominent Disclosure Labels',
        paragraphs: [
          'Under India’s Central Consumer Protection Authority (CCPA) guidelines and ASCI standards, material connections between a brand and an influencer must be disclosed clearly using unambiguous labels such as #ad, #sponsored, or #paidpartnership.',
          'Disclosures should be placed where viewers can see them without expanding truncated captions, and platform branded-content tools should be enabled whenever available.',
        ],
      },
      {
        id: 'claim-substantiation',
        heading: 'Substantiating Brand Claims in Regulated Categories',
        paragraphs: [
          'When a campaign promotes claims around education outcomes, health, or financial products, brands should provide written substantiation in the campaign brief before production begins.',
          'Separating brief instructions from operative legal terms helps ensure neither party relies on informal chat messages for compliance obligations.',
        ],
      },
    ],
  },
  {
    slug: 'how-to-brief-creators-for-brand-campaigns',
    title: 'How to Write a Structured Creator Campaign Brief',
    description:
      'A practical checklist for writing clear creator campaign briefs covering objectives, deliverables, do/don’t rules, mandatory disclosures, and timelines.',
    datePublished: '2026-11-30T09:00:00.000Z',
    dateModified: '2026-12-01T09:00:00.000Z',
    author: { name: 'Adzunova Editorial', role: 'Marketplace Operations' },
    category: 'Creators',
    tags: ['briefs', 'campaigns', 'deliverables'],
    sources: [],
    draft: false,
    noindex: false,
    sections: [
      {
        id: 'essential-brief-fields',
        heading: 'Essential Elements of a Clear Campaign Brief',
        paragraphs: [
          'A strong brief separates creative direction from commercial terms. Start with the campaign objective, target deliverable format (for example Instagram Reel or YouTube integration), quantity, and target delivery date with timezone.',
          'Include explicit do and don’t guardrails, required brand mentions or hashtags, and any mandatory statutory disclosures.',
        ],
      },
      {
        id: 'revisions-and-precedence',
        heading: 'Alignment on Revisions and Precedence',
        paragraphs: [
          'State the included revision count upfront so creators and brand teams share the same review expectations.',
          'In formal agreements, operative contract clauses should always prevail over free-text brief notes if any wording conflicts.',
        ],
      },
    ],
  },
];

const VALIDATED_POSTS: ContentPost[] = RAW_POSTS.map((p) => ContentPostSchema.parse(p));

export const localContentSource: ContentSourcePort = {
  listPublishedPosts(now?: Date) {
    return VALIDATED_POSTS.filter((post) => {
      if (post.draft) return false;
      if (post.publishAt && now && new Date(post.publishAt).getTime() > now.getTime()) return false;
      return true;
    }).sort((a, b) => Date.parse(b.datePublished) - Date.parse(a.datePublished));
  },
  getPostBySlug(slug: string, now?: Date) {
    return this.listPublishedPosts(now).find((p) => p.slug === slug) ?? null;
  },
};

export function estimateReadingMinutes(post: ContentPost): number {
  const words = post.sections
    .flatMap((s) => [s.heading, ...s.paragraphs])
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export interface GlossaryEntry {
  term: string;
  fullName: string;
  definition: string;
}

export const GLOSSARY_TERMS: readonly GlossaryEntry[] = [
  { term: 'CPM', fullName: 'Cost Per Mille (Thousand Impressions)', definition: 'Total campaign fee divided by thousands of impressions delivered.' },
  { term: 'CPV', fullName: 'Cost Per View', definition: 'Total campaign fee divided by verified video views.' },
  { term: 'CPE', fullName: 'Cost Per Engagement', definition: 'Total campaign fee divided by total likes, comments, shares, and saves.' },
  { term: 'UGC', fullName: 'User-Generated Content', definition: 'Creator-produced photo or video assets delivered for brand channels without requiring the creator to post on their own feed.' },
  { term: 'Whitelisting', fullName: 'Paid Media / Creator Handle Boosting', definition: 'Permission for a brand to run paid ads through a creator’s social handle for a defined duration and territory.' },
  { term: 'Usage Rights', fullName: 'Content Licensing Scope', definition: 'Specific channels, territory, duration, and modification rights granted by the creator to the brand.' },
  { term: 'Exclusivity', fullName: 'Category Non-Compete Window', definition: 'Agreed period during which a creator refrains from promoting competing brands in a defined category.' },
  { term: 'Engagement Rate', fullName: 'Audience Interaction Ratio', definition: 'Total interactions divided by reach or follower count, expressed as a percentage.' },
];
