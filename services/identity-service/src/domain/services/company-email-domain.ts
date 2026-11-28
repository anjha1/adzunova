export interface CompanyDomainMatchResult {
  matches: boolean;
  emailDomain: string | null;
  websiteHost: string | null;
  reason?: string;
}

/**
 * Normalizes a brand website URL or host to a lowercase hostname with leading `www.` stripped.
 * Returns null if the input is missing or not a valid domain hostname.
 */
export function normalizeWebsiteHostname(rawWebsite: string | null | undefined): string | null {
  if (!rawWebsite || typeof rawWebsite !== 'string') return null;
  const trimmed = rawWebsite.trim();
  if (!trimmed) return null;

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }

  let host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (host.startsWith('www.')) {
    host = host.slice(4);
  }

  if (!host || !host.includes('.') || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes('..')) {
    return null;
  }
  return host;
}

/**
 * Extracts and lowercases the domain part of an email address.
 */
export function extractEmailDomain(rawEmail: string | null | undefined): string | null {
  if (!rawEmail || typeof rawEmail !== 'string') return null;
  const trimmed = rawEmail.trim().toLowerCase();
  const parts = trimmed.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const domain = parts[1].replace(/\.+$/, '');
  if (!domain.includes('.') || domain.includes('..')) return null;
  return domain;
}

/**
 * Requires an exact match between the lowercase email domain and the normalized website hostname
 * (with leading `www.` stripped). Lookalike suffixes, subdomains, and hosted URL mismatches are rejected.
 */
export function isSameCompanyDomain(
  email: string | null | undefined,
  website: string | null | undefined
): CompanyDomainMatchResult {
  const emailDomain = extractEmailDomain(email);
  const websiteHost = normalizeWebsiteHostname(website);

  if (!emailDomain) {
    return {
      matches: false,
      emailDomain: null,
      websiteHost,
      reason: 'Registered company email is missing or invalid.',
    };
  }
  if (!websiteHost) {
    return {
      matches: false,
      emailDomain,
      websiteHost: null,
      reason: 'Company website URL is missing or invalid. Update your website in onboarding or settings.',
    };
  }
  if (emailDomain !== websiteHost) {
    return {
      matches: false,
      emailDomain,
      websiteHost,
      reason: `Registered email domain (${emailDomain}) must exactly match your company website domain (${websiteHost}). Update your company website or registered email in settings.`,
    };
  }

  return {
    matches: true,
    emailDomain,
    websiteHost,
  };
}

/**
 * Masks an email address for UI display (e.g. ow***@techseva.in).
 */
export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx);
  if (local.length <= 2) {
    return `${local[0]}***${domain}`;
  }
  return `${local.slice(0, 2)}***${domain}`;
}
