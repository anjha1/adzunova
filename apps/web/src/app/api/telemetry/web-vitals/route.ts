import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

const WebVitalSchema = z.object({
  name: z.enum(['CLS', 'FCP', 'INP', 'LCP', 'TTFB']),
  value: z.number().finite().min(0).max(120_000),
  rating: z.enum(['good', 'needs-improvement', 'poor']),
  id: z.string().trim().min(1).max(128),
  path: z.string().trim().min(1).max(256).startsWith('/'),
});

/**
 * POST /api/telemetry/web-vitals
 * Privacy-preserving RUM endpoint (no cookies, no IP, no userId, no PII).
 */
export async function POST(req: NextRequest) {
  try {
    const raw = await req.json().catch(() => null);
    const parsed = WebVitalSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid web-vital payload' }, { status: 400 });
    }
    return NextResponse.json({ accepted: true }, { status: 202 });
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
}
