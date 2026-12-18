import { NextRequest } from 'next/server';
import { proxyOpsRequest } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  return proxyOpsRequest(req, '/internal/ops/brands', {
    q: p.get('q') || undefined,
    accountStatus: p.get('accountStatus') || undefined,
    verificationStatus: p.get('verificationStatus') || undefined,
    emailVerified: p.get('emailVerified') || undefined,
    onboarding: p.get('onboarding') || undefined,
    sort: p.get('sort') || undefined,
    page: p.get('page') || 1,
    limit: p.get('limit') || 20,
  });
}
