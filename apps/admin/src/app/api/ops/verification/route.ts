import { NextRequest, NextResponse } from 'next/server';
import { proxyOpsRequest } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  return proxyOpsRequest(req, '/internal/ops/verification', body);
}
