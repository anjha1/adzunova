import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const token =
    req.cookies.get(getAdminCookieName('session'))?.value ||
    req.cookies.get(getAdminCookieName('mfa'))?.value;

  if (!token) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { status, data } = await callAdminApi<Record<string, unknown>>(
    '/internal/auth/webauthn/register/options',
    {
      method: 'POST',
      body: { sessionToken: token },
    }
  );

  return NextResponse.json(data ?? { error: 'Failed' }, { status });
}
