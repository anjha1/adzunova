import Link from 'next/link';
import { Logo } from './logo';

// ---------------------------------------------------------------------------
// Footer link columns
// ---------------------------------------------------------------------------
interface FooterColumn {
  heading: string;
  links: { label: string; href: string }[];
}

const SOCIAL_LINKS = [
  {
    label: 'LinkedIn',
    href: 'https://www.linkedin.com/company/adzunova/about/',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="4" fill="#0A66C2" />
        <path
          fill="#FFFFFF"
          d="M7.5 18.5H5V10h2.5v8.5zM6.25 8.9A1.45 1.45 0 1 1 6.25 6a1.45 1.45 0 0 1 0 2.9zM19 18.5h-2.5v-4.4c0-1.05-.02-2.4-1.46-2.4-1.46 0-1.69 1.14-1.69 2.32v4.48H10.85V10h2.4v1.16h.03c.33-.63 1.15-1.3 2.37-1.3 2.54 0 3.35 1.67 3.35 3.84v4.8z"
        />
      </svg>
    ),
  },
  {
    label: 'YouTube',
    href: 'https://www.youtube.com/channel/UCR4pGWWOTs_QQk84zPbGgvA',
    icon: (
      <svg width="22" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#FF0000"
          d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814z"
        />
        <path fill="#FFFFFF" d="M9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
      </svg>
    ),
  },
  {
    label: 'Instagram',
    href: 'https://www.instagram.com/adzunova1/',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <radialGradient id="adzunova-ig-grad" cx="30%" cy="107%" r="150%">
            <stop offset="0%" stopColor="#fdf497" />
            <stop offset="5%" stopColor="#fdf497" />
            <stop offset="45%" stopColor="#fd5949" />
            <stop offset="60%" stopColor="#d6249f" />
            <stop offset="90%" stopColor="#285AEB" />
          </radialGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="5.5" fill="url(#adzunova-ig-grad)" />
        <path
          fill="#FFFFFF"
          d="M12 7.2A4.8 4.8 0 1 0 12 16.8 4.8 4.8 0 1 0 12 7.2zm0 7.9A3.1 3.1 0 1 1 12 8.9a3.1 3.1 0 0 1 0 6.2zm6.1-8.1a1.12 1.12 0 1 1-2.24 0 1.12 1.12 0 0 1 2.24 0z"
        />
        <rect
          x="5.1"
          y="5.1"
          width="13.8"
          height="13.8"
          rx="3.9"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.5"
        />
      </svg>
    ),
  },
] as const;

const COLUMNS: FooterColumn[] = [
  {
    heading: 'Platform',
    links: [
      { label: 'Product Tour', href: '/product' },
      { label: 'Solutions', href: '/solutions' },
      { label: 'For Creators', href: '/for-creators' },
      { label: 'For Brands', href: '/for-brands' },
      { label: 'Pricing', href: '/pricing' },
    ],
  },
  {
    heading: 'Resources',
    links: [
      { label: 'Blog', href: '/blog' },
      { label: 'Resources Hub', href: '/resources' },
      { label: 'Free Tools', href: '/tools' },
      { label: 'Glossary', href: '/glossary' },
      { label: 'FAQ', href: '/faq' },
    ],
  },
  {
    heading: 'Company',
    links: [
      { label: 'About Us', href: '/about' },
      { label: 'Trust & Safety', href: '/trust' },
      { label: 'Contact', href: '/contact' },
      { label: 'Early Access', href: '/#join' },
      { label: 'Support', href: 'mailto:support@adzunova.tech' },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Privacy Policy', href: '/privacy' },
      { label: 'Terms of Service', href: '/terms' },
      { label: 'Cookie Policy', href: '/cookies' },
      { label: 'Data Deletion', href: '/data-deletion' },
      { label: 'Security Overview', href: '/trust' },
    ],
  },
];

// ---------------------------------------------------------------------------
// Footer — Server Component
// ---------------------------------------------------------------------------

// Year is a module-level constant — evaluated once at build time, not inside
// the render function. Next.js 16 prerendering guard does not flag module-level
// expressions, only render-phase calls to unstable APIs like new Date().
const CURRENT_YEAR = new Date().getFullYear();

export function Footer() {

  return (
    <footer
      style={{
        borderTop: '1px solid var(--color-border)',
        background: 'var(--color-bg-subtle)',
        marginTop: 'auto',
      }}
    >
      {/* Main footer grid */}
      <div
        style={{
          maxWidth: '80rem',
          margin: '0 auto',
          padding: '3.5rem 1.5rem 2.5rem',
        }}
      >
        {/* Top row: Logo + tagline | Columns */}
        <div
          style={{
            display: 'grid',
            gap: '3rem',
            gridTemplateColumns: '1fr',
          }}
          className="sm:grid-cols-2 lg:grid-cols-5"
        >
          {/* Brand column */}
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}
            className="lg:col-span-1"
          >
            <Logo />
            <p
              style={{
                fontSize: '0.875rem',
                color: 'var(--color-fg-secondary)',
                lineHeight: 1.6,
                maxWidth: '16rem',
              }}
            >
              The global marketplace where creators, influencers, and brands
              build lasting partnerships.
            </p>
            <nav aria-label="Adzunova social profiles">
              <ul
                style={{
                  listStyle: 'none',
                  margin: '0.25rem 0 0',
                  padding: 0,
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '0.875rem',
                }}
              >
                {SOCIAL_LINKS.map((social) => (
                  <li key={social.href}>
                    <a
                      href={social.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={social.label}
                      title={social.label}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--color-fg-secondary)',
                        textDecoration: 'none',
                        transition: 'color 100ms ease',
                      }}
                      className="hover:text-[var(--color-fg-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-fg-primary)] rounded-sm"
                    >
                      {social.icon}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>

          {/* Link columns */}
          <div
            style={{
              display: 'grid',
              gap: '2rem',
              gridTemplateColumns: 'repeat(2, 1fr)',
            }}
            className="sm:col-span-1 lg:col-span-4 md:grid-cols-4"
          >
            {COLUMNS.map((col) => (
              <div key={col.heading}>
                <p
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    letterSpacing: '0.07em',
                    textTransform: 'uppercase',
                    color: 'var(--color-fg-muted)',
                    marginBottom: '1rem',
                  }}
                >
                  {col.heading}
                </p>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
                  {col.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        style={{
                          fontSize: '0.875rem',
                          color: 'var(--color-fg-secondary)',
                          textDecoration: 'none',
                          transition: 'color 100ms ease',
                        }}
                        className="hover:text-[var(--color-fg-primary)] focus-visible:outline-none focus-visible:underline"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom bar */}
        <div
          style={{
            marginTop: '3rem',
            paddingTop: '1.5rem',
            borderTop: '1px solid var(--color-border)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <p
            style={{
              fontSize: '0.8125rem',
              color: 'var(--color-fg-muted)',
            }}
          >
            &copy; {CURRENT_YEAR} Adzunova. All rights reserved.
          </p>
          <p
            style={{
              fontSize: '0.8125rem',
              color: 'var(--color-fg-muted)',
            }}
          >
            Global Creator &amp; Brand Collaboration Marketplace
          </p>
        </div>
      </div>
    </footer>
  );
}
