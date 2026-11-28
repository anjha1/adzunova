import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import { getBookingById, submitDeliverableDraft } from '@adzunova/payments-db';
import { StoragePortError } from '@/lib/storage/errors';
import { validateAndLinkBookingDraftAsset } from '@/lib/storage/upload-service';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'CREATOR') {
    return NextResponse.json({ error: 'Unauthorized: Creator session required' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const booking = await getBookingById(id);
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }
    if (booking.creatorId !== session.user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = (await req.json()) as { assetId?: unknown; notes?: unknown };
    const assetId = String(body.assetId ?? '').trim();
    if (!assetId) {
      throw new AppProblemError({
        status: 400,
        code: 'DRAFT_ASSET_REQUIRED',
        title: 'Draft Asset Required',
        detail: 'Upload a draft video first and provide assetId.',
      });
    }

    const linked = await validateAndLinkBookingDraftAsset({
      actor: {
        userId: session.user.id,
        tenantId: `creator:${session.user.id}`,
        ownerType: 'CREATOR',
        ownerId: session.user.id,
      },
      bookingId: id,
      assetId,
    });

    const result = await submitDeliverableDraft({
      bookingId: id,
      creatorId: session.user.id,
      assetId: linked.assetId,
      assetVersion: linked.assetVersion,
      fileName: linked.fileName,
      contentType: linked.contentType,
      sizeBytes: linked.sizeBytes,
      notes: typeof body.notes === 'string' ? body.notes : undefined,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof StoragePortError) {
      return NextResponse.json(err.problem, { status: err.problem.status });
    }
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
