import { CANONICAL_ORIGIN } from './redirects';

export interface BreadcrumbItem {
  name: string;
  path: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

/**
 * Safely serialize JSON-LD for <script type="application/ld+json">,
 * escaping `<` as `\u003c` to prevent XSS / script-tag breakout.
 */
export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function buildOrganizationJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Adzunova',
    url: CANONICAL_ORIGIN,
    logo: `${CANONICAL_ORIGIN}/favicon/logo/android-chrome-512x512.png`,
    sameAs: [
      'https://www.linkedin.com/company/adzunova/about/',
      'https://www.youtube.com/channel/UCR4pGWWOTs_QQk84zPbGgvA',
      'https://www.instagram.com/adzunova1/',
    ],
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      email: 'support@adzunova.tech',
      areaServed: 'IN',
      availableLanguage: ['en-IN', 'en'],
    },
  };
}

export function buildWebSiteJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Adzunova',
    url: CANONICAL_ORIGIN,
    inLanguage: 'en-IN',
  };
}

export function buildBreadcrumbJsonLd(items: BreadcrumbItem[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: `${CANONICAL_ORIGIN}${item.path === '/' ? '' : item.path}`,
    })),
  };
}

export function buildFaqJsonLd(faqs: readonly FaqItem[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: f.a,
      },
    })),
  };
}
