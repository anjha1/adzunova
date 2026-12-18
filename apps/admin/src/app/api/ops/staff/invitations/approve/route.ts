import { NextRequest } from 'next/server';
import { proxyOpsRequest } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  return proxyOpsRequest(req, '/internal/ops/staff/invitations/approve');
}
