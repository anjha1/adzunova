import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const sessionToken = req.cookies.get(getAdminCookieName('session'))?.value;
  if (!sessionToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as { credentialId?: string };
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const { status, data } = await callAdminApi<Record<string, unknown>>(
    '/internal/auth/security/passkeys/revoke',
    {
      method: 'POST',
      body: {
        sessionToken,
        credentialId: body.credentialId,
        ipAddress: forwardedFor || 'unknown',
      },
    }
  );

  return NextResponse.json(data ?? { error: 'Failed' }, { status });
}
