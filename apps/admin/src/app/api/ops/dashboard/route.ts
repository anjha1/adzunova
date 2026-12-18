import { NextRequest } from 'next/server';
import { proxyOpsRequest } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  return proxyOpsRequest(req, '/internal/ops/dashboard', {});
}
