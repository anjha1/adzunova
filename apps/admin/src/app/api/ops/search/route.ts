import { NextRequest } from 'next/server';
import { proxyOpsRequest } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q') || '';
  return proxyOpsRequest(req, '/internal/ops/search', { q });
}
