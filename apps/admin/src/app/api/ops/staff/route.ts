import { NextRequest } from 'next/server';
import { proxyOpsRequest } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  return proxyOpsRequest(req, '/internal/ops/staff', {
    q: p.get('q') || undefined,
    role: p.get('role') || undefined,
    status: p.get('status') || undefined,
    invitationState: p.get('invitationState') || undefined,
  });
}
