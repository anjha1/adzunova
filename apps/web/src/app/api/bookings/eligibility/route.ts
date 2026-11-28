import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { generateRequestId } from '@/lib/request-id';
import { evaluateBrandBookingEligibility } from '@/lib/bookings/brand-eligibility';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const requestId = req.headers.get('x-request-id') ?? generateRequestId();
  try {
    const session = await getSession(requestId);
    const eligibility = await evaluateBrandBookingEligibility(session);
    return NextResponse.json(eligibility, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Unable to check brand booking eligibility right now.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
