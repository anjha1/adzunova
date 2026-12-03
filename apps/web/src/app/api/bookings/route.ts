import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import {
  createBookingRequest,
  enrichBookingsWithWorkspaceContext,
  isPaymentFeatureEnabled,
  listBookingsForUser,
} from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';
import { resolveServerBookingQuote } from '@/lib/bookings/quote-service';
import { isCreatorDateBlackout } from '@/lib/creator/availability-repository';
import { validateAndLinkBookingAttachments } from '@/lib/storage/upload-service';
import { evaluateBrandBookingEligibility } from '@/lib/bookings/brand-eligibility';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const url = new URL(req.url);
    const cursor = url.searchParams.get('cursor');
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const [result, dbFeaturePayments] = await Promise.all([
      listBookingsForUser({
        userId: session.user.id,
        role: session.user.role,
        cursor,
        limit,
      }),
      isPaymentFeatureEnabled('FEATURE_PAYMENTS'),
    ]);
    const env = loadPaymentsEnv();
    const checkoutInfraReady =
      env.featurePayments &&
      dbFeaturePayments &&
      env.razorpayMode !== 'off' &&
      env.razorpayConfigured &&
      env.razorpayWebhookConfigured &&
      env.publicKeyMatchesServerKey;
    const enrichedItems = await enrichBookingsWithWorkspaceContext(result.items, {
      checkoutInfraReady,
    });
    return NextResponse.json({ ...result, items: enrichedItems });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'BRAND') {
    return NextResponse.json(
      { error: 'Unauthorized: Brand session required' },
      { status: 401 }
    );
  }

  try {
    const eligibility = await evaluateBrandBookingEligibility(session);
    if (!eligibility.eligible) {
      const status =
        eligibility.code === 'FEATURE_BOOKINGS_DISABLED'
          ? 503
          : eligibility.code === 'BRAND_SIGN_IN_REQUIRED'
            ? 401
            : 403;
      throw new AppProblemError({
        status,
        code: eligibility.code === 'FEATURE_BOOKINGS_DISABLED' ? 'FEATURE_BOOKINGS_DISABLED' : 'BRAND_NOT_VERIFIED',
        title: eligibility.title,
        detail: eligibility.reason,
      });
    }

    const body = (await req.json()) as Record<string, unknown>;
    const creatorId = String(body.creatorId ?? '').trim();
    const creatorName = String(body.creatorName ?? 'Creator').trim();
    const creatorSlug = body.creatorSlug ? String(body.creatorSlug).trim() : null;
    const deliveryDate = String(body.deliveryDate ?? '').trim();
    const brief = String(body.brief ?? '').trim();

    if (!creatorId || !deliveryDate || brief.length < 10) {
      throw new AppProblemError({
        status: 400,
        code: 'INVALID_BOOKING_REQUEST',
        title: 'Invalid Booking Request',
        detail: 'creatorId, deliveryDate, and a brief of at least 10 characters are required.',
      });
    }

    const isBlackout = await isCreatorDateBlackout(creatorId, deliveryDate);
    if (isBlackout) {
      throw new AppProblemError({
        status: 409,
        code: 'CREATOR_DATE_UNAVAILABLE',
        title: 'Date Unavailable',
        detail: 'The creator has marked this delivery date as blackout or busy.',
      });
    }

    const resolved = await resolveServerBookingQuote({
      creatorId,
      rateCardItemId: body.rateCardItemId ? String(body.rateCardItemId) : undefined,
      packageId: body.packageId ? String(body.packageId) : undefined,
      selectedAddons: Array.isArray(body.selectedAddons)
        ? body.selectedAddons.map(String)
        : [],
      quantity: body.quantity !== undefined ? Number(body.quantity) : 1,
    });

    const referenceLinks = Array.isArray(body.referenceLinks)
      ? body.referenceLinks.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 10)
      : [];
    const assetIds = Array.isArray(body.assetIds)
      ? body.assetIds.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 10)
      : [];

    if (assetIds.length > 0) {
      await validateAndLinkBookingAttachments({
        actor: {
          userId: session.user.id,
          tenantId: `brand:${session.user.id}`,
          ownerType: 'BRAND',
          ownerId: session.user.id,
        },
        bookingId: `pending:${session.user.id}`,
        assetIds,
        validateOnly: true,
      });
    }

    const brandProfile = session.profile as Record<string, string | undefined> | undefined;
    const brandName =
      brandProfile?.brandName ||
      brandProfile?.companyName ||
      session.user.displayName ||
      session.user.email;

    const booking = await createBookingRequest({
      brandId: session.user.id,
      brandName,
      creatorId,
      creatorName,
      creatorSlug,
      itemKind: resolved.itemKind,
      itemKey: resolved.itemKey,
      rateCardItemId: resolved.rateCardItemId,
      packageId: resolved.packageId,
      itemTitle: resolved.itemTitle,
      pricingType: resolved.pricingType,
      selectedAddons: resolved.selectedAddons,
      quantity: resolved.quantity,
      deliveryDate,
      brief,
      referenceLinks,
      assetIds,
      budgetNote: body.budgetNote ? String(body.budgetNote) : null,
      quoteSnapshot: resolved.breakdown,
      feeConfigVersion: resolved.feeConfigVersion,
      rateCardItemVersion: resolved.itemVersion,
    });

    if (assetIds.length > 0) {
      await validateAndLinkBookingAttachments({
        actor: {
          userId: session.user.id,
          tenantId: `brand:${session.user.id}`,
          ownerType: 'BRAND',
          ownerId: session.user.id,
        },
        bookingId: booking.bookingId,
        assetIds,
      });
    }

    return NextResponse.json({ booking }, { status: 201 });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
