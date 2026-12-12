import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const sessionToken = req.cookies.get(getAdminCookieName('session'))?.value;
  if (!sessionToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { status, data } = await callAdminApi<{ codes?: string[]; error?: string }>(
    '/internal/auth/recovery-codes/generate',
    {
      method: 'POST',
      body: { sessionToken },
    }
  );

  return NextResponse.json(data ?? { error: 'Failed' }, { status });
}
