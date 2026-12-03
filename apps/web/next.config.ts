
import type { NextConfig } from "next";
import path from "node:path";
import { buildCspHeader } from "./src/lib/security/csp";

const cspHeader = buildCspHeader(process.env);

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  transpilePackages: [
    '@adzunova/storage-db',
    '@adzunova/payments-db',
    '@adzunova/money',
    '@adzunova/problem-details',
  ],
  serverExternalPackages: ['sharp', 'mongodb'],

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: cspHeader,
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },

  turbopack: {
    root: path.resolve(process.cwd(), "../.."),

    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
