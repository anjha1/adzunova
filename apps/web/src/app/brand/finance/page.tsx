import React from 'react';
import Link from 'next/link';
import { BrandPageContainer, BrandEmptyState } from '@/components/brand/shell/brand-page-container';
import { getSession } from '@/lib/auth';
import { getPaymentsMongoDb } from '@adzunova/payments-db';

function formatPaiseInr(paise: bigint): string {
  const rupees = paise / BigInt(100);
  const rem = paise % BigInt(100);
  const formatted = rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return rem === BigInt(0) ? `₹${formatted}` : `₹${formatted}.${rem.toString().padStart(2, '0')}`;
}

function toBigIntPaise(val: unknown): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') return BigInt(Math.trunc(val));
  if (val && typeof val === 'object' && 'toBigInt' in val && typeof (val as { toBigInt: () => bigint }).toBigInt === 'function') {
    return (val as { toBigInt: () => bigint }).toBigInt();
  }
  return BigInt(String(val ?? 0));
}

export default async function BrandFinancePage() {
  const session = await getSession();
  let protectedEscrowPaise = BigInt(0);
  let pendingProtectionPaise = BigInt(0);
  let completedDisbursedPaise = BigInt(0);
  let attempts: Array<{
    attemptId: string;
    bookingId: string;
    amountPaise: bigint;
    status: string;
    holdOrSettlementStatus: string;
    receiptNumber: string | null;
    createdAt: string;
  }> = [];

  if (session?.user?.id && session.user.role === 'BRAND') {
    try {
      const db = await getPaymentsMongoDb();
      const [attemptDocs, bookingDocs] = await Promise.all([
        db
          .collection('pay_payment_attempts')
          .find({ brandId: session.user.id, status: 'CAPTURED' })
          .sort({ createdAt: -1 })
          .limit(25)
          .toArray(),
        db
          .collection('pay_bookings')
          .find({ brandId: session.user.id, status: 'COMPLETED' })
          .toArray(),
      ]);

      const completedBookingIds = new Set(bookingDocs.map((b) => String(b.bookingId)));

      attempts = attemptDocs.map((a) => {
        const amt = toBigIntPaise(a.amountPaise);
        const holdStatus = String(a.holdOrSettlementStatus || 'NONE');
        const bId = String(a.bookingId);
        if (completedBookingIds.has(bId)) {
          completedDisbursedPaise += amt;
        } else if (holdStatus === 'ROUTE_HELD' || holdStatus === 'SETTLED_VIA_ROUTE') {
          protectedEscrowPaise += amt;
        } else if (holdStatus === 'CAPTURED_NO_ROUTE') {
          pendingProtectionPaise += amt;
        }
        return {
          attemptId: String(a.attemptId),
          bookingId: bId,
          amountPaise: amt,
          status: String(a.status),
          holdOrSettlementStatus: holdStatus,
          receiptNumber: a.receiptNumber ? String(a.receiptNumber) : null,
          createdAt: new Date(a.createdAt as Date | string).toISOString(),
        };
      });
    } catch {
      // Fail closed with empty ledger if DB is temporarily unreachable
    }
  }

  return (
    <BrandPageContainer
      title="Wallet & Escrow"
      category="FINANCE"
      description="Workspace escrow locks, funds protection status, receipts, and completed campaign disbursements"
      iconName="CreditCard"
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-5 rounded-2xl bg-card border border-border space-y-1">
            <span className="text-xs text-muted-foreground">Protected in Escrow / Hold</span>
            <div className="text-2xl font-bold text-foreground">{formatPaiseInr(protectedEscrowPaise)}</div>
            <span className="text-[10px] text-muted-foreground">Active bookings with verified hold</span>
          </div>
          <div className="p-5 rounded-2xl bg-card border border-border space-y-1">
            <span className="text-xs text-muted-foreground">Captured — Hold Pending</span>
            <div className="text-2xl font-bold text-foreground">{formatPaiseInr(pendingProtectionPaise)}</div>
            <span className="text-[10px] text-muted-foreground">CAPTURED_NO_ROUTE awaiting protection</span>
          </div>
          <div className="p-5 rounded-2xl bg-card border border-border space-y-1">
            <span className="text-xs text-muted-foreground">Completed Campaigns</span>
            <div className="text-2xl font-bold text-foreground">{formatPaiseInr(completedDisbursedPaise)}</div>
            <span className="text-[10px] text-muted-foreground">Total captured for completed deals</span>
          </div>
        </div>

        {attempts.length === 0 ? (
          <BrandEmptyState
            title="No Transaction History"
            description="Workspace financial transactions, campaign escrow deposits, and payment receipts will appear here."
            iconName="CreditCard"
            actionLabel="View Offers & Bookings"
            actionHref="/brand/offers"
          />
        ) : (
          <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-bold text-foreground">Captured Booking Payments</h2>
            <div className="space-y-2 text-xs">
              {attempts.map((a) => (
                <div
                  key={a.attemptId}
                  className="p-3 rounded-xl border border-border flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <Link href="/brand/offers" className="font-semibold text-foreground hover:underline">
                      {a.bookingId}
                    </Link>
                    <p className="text-[11px] text-muted-foreground">
                      {a.holdOrSettlementStatus} · {a.receiptNumber ? `Receipt: ${a.receiptNumber}` : 'Receipt pending'}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-foreground">{formatPaiseInr(a.amountPaise)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </BrandPageContainer>
  );
}
