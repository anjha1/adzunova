import {
  computeBookingQuote,
  serializeBookingQuote,
} from '@adzunova/money';
import { resolveEffectiveFeeConfigForQuote } from '@/lib/payments/fee-config-resolver';
import { AppProblemError } from '@adzunova/problem-details';
import { getRateCardItemById } from '@/lib/rate-card/rate-card-repository';
import { calculateRateCardQuote } from '@/lib/rate-card/quote-calculator';
import type { AddonType } from '@/lib/rate-card/types';
import { getPublicActivePackageById } from '@/lib/creator/packages-repository';

export interface ResolvedBookingQuote {
  itemKind: 'RATE_CARD_ITEM' | 'PACKAGE';
  itemKey: string;
  rateCardItemId: string | null;
  packageId: string | null;
  itemTitle: string;
  pricingType: 'FIXED' | 'NEGOTIABLE';
  itemVersion: number;
  selectedAddons: string[];
  quantity: number;
  feeConfigVersion: string;
  breakdown: Record<string, unknown>;
}

export async function resolveServerBookingQuote(params: {
  creatorId: string;
  rateCardItemId?: string;
  packageId?: string;
  selectedAddons?: string[];
  quantity?: number;
  overrideBasePriceInr?: number;
}): Promise<ResolvedBookingQuote> {
  const quantity = Math.max(1, Math.min(100, Math.trunc(params.quantity ?? 1)));
  const resolved = await resolveEffectiveFeeConfigForQuote();
  const effectiveVersion = resolved.version;
  const effectiveBrandFeeBps = resolved.brandFeeBps;
  const effectiveCreatorFeeBps = resolved.creatorFeeBps;
  const effectiveGstBps = resolved.gstBps;
  const effectiveGstTcsBps = resolved.gstTcsBps;
  const effectiveTdsBps = resolved.tdsBps;

  if (params.packageId) {
    const pkg = await getPublicActivePackageById(params.creatorId, params.packageId);
    if (!pkg) {
      throw new AppProblemError({
        status: 404,
        code: 'PACKAGE_NOT_AVAILABLE',
        title: 'Package Not Available',
        detail: 'Selected creator package is not active or does not exist.',
      });
    }

    const basePricePaise =
      params.overrideBasePriceInr !== undefined
        ? BigInt(Math.round(params.overrideBasePriceInr * 100))
        : BigInt(pkg.discountedPricePaise);

    const quote = computeBookingQuote({
      basePricePaise,
      addonsPaise: [],
      quantity,
      brandFeeBps: effectiveBrandFeeBps,
      creatorFeeBps: effectiveCreatorFeeBps,
      gstBps: effectiveGstBps,
      tdsBps: effectiveTdsBps,
    });

    const exactPaise = serializeBookingQuote(quote);
    return {
      itemKind: 'PACKAGE',
      itemKey: pkg.id,
      rateCardItemId: null,
      packageId: pkg.id,
      itemTitle: pkg.name,
      pricingType: 'FIXED',
      itemVersion: pkg.version,
      selectedAddons: [],
      quantity,
      feeConfigVersion: effectiveVersion,
      breakdown: {
        configVersion: effectiveVersion,
        currency: 'INR',
        basePrice: Number(quote.basePricePaise) / 100,
        addonsTotal: 0,
        subtotal: Number(quote.deliverableTotalPaise) / 100,
        brandFeeAmount: Number(quote.brandFeePaise) / 100,
        taxableValue: Number(quote.taxableValuePaise) / 100,
        commissionAmount: Number(quote.creatorFeePaise) / 100,
        creatorNetPayout: Number(quote.creatorNetPayoutPaise) / 100,
        gstRatePercent: effectiveGstBps / 100,
        gstAmount: Number(quote.gstPaise) / 100,
        gstTcsBps: effectiveGstTcsBps,
        tdsBps: effectiveTdsBps,
        platformRevenue: Number(quote.platformRevenuePaise) / 100,
        totalBrandPayable: Number(quote.brandTotalPayablePaise) / 100,
        exactPaise,
        deliverableType: 'PACKAGE_DELIVERABLE',
        platform: 'INSTAGRAM',
        contentFormat: 'REEL',
        publishOnMyChannel: true,
        scriptApprovalRequired: false,
        includedRevisions: 1,
        deliveryDays: pkg.turnaroundDays ?? 7,
      },
    };
  }

  if (!params.rateCardItemId) {
    throw new AppProblemError({
      status: 400,
      code: 'BOOKING_ITEM_REQUIRED',
      title: 'Deliverable Required',
      detail: 'Select an active rate-card deliverable or package.',
    });
  }

  const item = await getRateCardItemById(params.creatorId, params.rateCardItemId);
  if (!item || item.status !== 'ACTIVE' || item.deletedAt !== null) {
    throw new AppProblemError({
      status: 404,
      code: 'RATE_CARD_ITEM_NOT_AVAILABLE',
      title: 'Deliverable Not Available',
      detail: 'Selected rate-card deliverable is not active or publicly visible.',
    });
  }

  const pricingType = item.priceType === 'NEGOTIABLE' ? 'NEGOTIABLE' : 'FIXED';
  const effectiveItem =
    params.overrideBasePriceInr !== undefined && pricingType === 'NEGOTIABLE'
      ? { ...item, price: params.overrideBasePriceInr }
      : item;

  const selectedAddons = Array.isArray(params.selectedAddons)
    ? (params.selectedAddons as AddonType[])
    : [];

  const breakdown = calculateRateCardQuote(
    effectiveItem,
    selectedAddons,
    {
      version: effectiveVersion,
      commissionPercent: (effectiveBrandFeeBps + effectiveCreatorFeeBps) / 100,
      commissionBps: effectiveBrandFeeBps + effectiveCreatorFeeBps,
      effectiveFrom: resolved.effectiveFrom,
    },
    quantity
  );

  return {
    itemKind: 'RATE_CARD_ITEM',
    itemKey: item.id,
    rateCardItemId: item.id,
    packageId: null,
    itemTitle: item.title,
    pricingType,
    itemVersion: item.version ?? 1,
    selectedAddons: breakdown.selectedAddons.map((a) => a.type),
    quantity,
    feeConfigVersion: breakdown.configVersion,
    breakdown: {
      ...(breakdown as unknown as Record<string, unknown>),
      deliverableType: item.deliverableType,
      platform: item.platform,
      contentFormat: item.contentFormat,
      publishOnMyChannel: item.deliverableType === 'AD_CREATIVE' ? false : Boolean(item.publishOnMyChannel),
      scriptApprovalRequired: Boolean(item.scriptApprovalRequired),
      includedRevisions: Number.isFinite(item.freeRevisions) ? item.freeRevisions : 0,
      deliveryDays: Number.isFinite(item.deliveryDays) ? item.deliveryDays : 7,
    },
  };
}
