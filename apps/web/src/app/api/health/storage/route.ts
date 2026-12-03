import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { runStorageBucketPreflight } from '@/lib/storage/preflight';

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function GET(req: NextRequest) {
  const expectedSecret = process.env.INTERNAL_CRON_SECRET || '';
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  let authorized = false;
  if (expectedSecret && token && timingSafeMatch(token, expectedSecret)) {
    authorized = true;
  } else {
    const session = await getSession();
    if (session?.user && (session.user.role === 'ADMIN' || session.user.role === 'SUPER_ADMIN')) {
      authorized = true;
    }
  }

  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await runStorageBucketPreflight();
  return NextResponse.json(result, { status: result.ok ? 200 : 503 });
}
