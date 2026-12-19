function extractOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl.trim()).origin;
  } catch {
    return null;
  }
}

export const RAZORPAY_CSP_ORIGINS = {
  scriptSrc: ['https://checkout.razorpay.com'],
  frameSrc: ['https://api.razorpay.com', 'https://checkout.razorpay.com'],
  connectSrc: [
    'https://api.razorpay.com',
    'https://lumberjack.razorpay.com',
    'https://checkout.razorpay.com',
  ],
  imgSrc: ['https://checkout.razorpay.com'],
} as const;

export function buildCspHeader(
  env: Record<string, string | undefined> = process.env
): string {
  const r2Origins = Array.from(
    new Set([extractOrigin(env.R2_ENDPOINT), extractOrigin(env.R2_DEV_ENDPOINT)].filter(Boolean))
  ).join(' ');

  const cdnOrigin =
    extractOrigin(env.NEXT_PUBLIC_CDN_BASE) ||
    extractOrigin(env.NEXT_PUBLIC_DEV_CDN_BASE) ||
    '';

  const connectSources = [
    "'self'",
    r2Origins,
    ...RAZORPAY_CSP_ORIGINS.connectSrc,
  ]
    .filter(Boolean)
    .join(' ');

  const imgSources = [
    "'self'",
    'data:',
    'blob:',
    'https://lh3.googleusercontent.com',
    'https://yt3.ggpht.com',
    'https://yt3.googleusercontent.com',
    'https://*.cdninstagram.com',
    'https://*.fbcdn.net',
    cdnOrigin,
    ...RAZORPAY_CSP_ORIGINS.imgSrc,
  ]
    .filter(Boolean)
    .join(' ');

  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${RAZORPAY_CSP_ORIGINS.scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `frame-src 'self' ${RAZORPAY_CSP_ORIGINS.frameSrc.join(' ')}`,
    `img-src ${imgSources}`,
    `media-src 'self' blob: ${cdnOrigin}`.trim(),
    `connect-src ${connectSources}`,
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
  ].join('; ');
}
