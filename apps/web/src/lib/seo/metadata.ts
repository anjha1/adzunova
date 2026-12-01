import type { Metadata } from 'next';
import { CANONICAL_ORIGIN } from './redirects';

export interface PublicMetadataInput {
  /** Page title WITHOUT "| Adzunova" (layout template appends "| Adzunova") */
  title: string;
  /** Set true only for the root "/" page so it doesn't get "| Adzunova" appended */
  absoluteTitle?: boolean;
  description: string;
  /** Canonical path starting with "/" (e.g. "/for-brands" or "/") */
  path: string;
}

export function buildPublicMetadata(input: PublicMetadataInput): Metadata {
  const canonicalUrl = `${CANONICAL_ORIGIN}${input.path === '/' ? '' : input.path}`;
  const fullTitle = input.absoluteTitle ? input.title : `${input.title} | Adzunova`;

  return {
    title: input.absoluteTitle ? { absolute: input.title } : input.title,
    description: input.description,
    alternates: {
      canonical: canonicalUrl,
    },
    robots: {
      index: true,
      follow: true,
    },
    openGraph: {
      type: 'website',
      locale: 'en_IN',
      siteName: 'Adzunova',
      url: canonicalUrl,
      title: fullTitle,
      description: input.description,
    },
    twitter: {
      card: 'summary_large_image',
      site: '@adzunova',
      title: fullTitle,
      description: input.description,
    },
  };
}
