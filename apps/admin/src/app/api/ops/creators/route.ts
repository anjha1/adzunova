import { NextRequest } from 'next/server';
import { proxyOpsRequest } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  return proxyOpsRequest(req, '/internal/ops/creators', {
    q: p.get('q') || undefined,
    accountStatus: p.get('accountStatus') || undefined,
    profileStatus: p.get('profileStatus') || undefined,
    category: p.get('category') || undefined,
    platform: p.get('platform') || undefined,
    sort: p.get('sort') || undefined,
    page: p.get('page') || 1,
    limit: p.get('limit') || 20,
  });
}
