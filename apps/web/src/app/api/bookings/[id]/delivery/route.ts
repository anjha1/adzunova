import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import { getBookingById, getBookingDeliveryState } from '@adzunova/payments-db';
import { getBookingDraftAssetsStatus } from '@/lib/storage/upload-service';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const booking = await getBookingById(id);
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }
    if (
      (session.user.role === 'BRAND' && booking.brandId !== session.user.id) ||
      (session.user.role === 'CREATOR' && booking.creatorId !== session.user.id)
    ) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const state = await getBookingDeliveryState(id);
    if (!state) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    const draftAssets = state.submissions
      .filter((s) => s.kind === 'DRAFT' && s.assetId)
      .map((s) => ({ assetId: s.assetId as string, assetVersion: s.assetVersion }));

    let statusMap: Record<string, { scanStatus: string; releaseStatus: string; canDownload: boolean }> = {};
    try {
      statusMap = await getBookingDraftAssetsStatus({ items: draftAssets });
    } catch {
      statusMap = {};
    }

    const streamPlaybackConfigured = Boolean(process.env.CLOUDFLARE_STREAM_CUSTOMER_CODE);

    return NextResponse.json({
      ...state,
      streamPlaybackConfigured,
      submissions: state.submissions.map((s) => {
        if (s.kind !== 'DRAFT' || !s.assetId) return s;
        const key = `${s.assetId}:v${s.assetVersion ?? 'latest'}`;
        const st = statusMap[key] ?? {
          scanStatus: 'NOT_SCANNED',
          releaseStatus: 'BLOCKED',
          canDownload: false,
        };
        return {
          ...s,
          scanStatus: st.scanStatus,
          releaseStatus: st.releaseStatus,
          canDownload: st.canDownload,
        };
      }),
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
