import React from 'react';
import Link from 'next/link';
import { BrandPageContainer, BrandEmptyState } from '@/components/brand/shell/brand-page-container';
import { getSession } from '@/lib/auth';
import { listBookingsForUser, type BookingRecord } from '@adzunova/payments-db';

export default async function BrandCampaignsPage() {
  const session = await getSession();
  let bookings: BookingRecord[] = [];

  if (session?.user?.id && session.user.role === 'BRAND') {
    try {
      const res = await listBookingsForUser({
        userId: session.user.id,
        role: 'BRAND',
        limit: 20,
      });
      bookings = res.items;
    } catch {
      bookings = [];
    }
  }

  return (
    <BrandPageContainer
      title="Campaigns"
      category="MAIN"
      description="Manage active creator campaign briefs, deliverables, timelines and budget spend"
      iconName="Briefcase"
    >
      {bookings.length === 0 ? (
        <BrandEmptyState
          title="No Active Campaigns"
          description="Create your first creator campaign brief to send collaboration proposals, fund escrow, and track deliverable milestones."
          iconName="Briefcase"
          actionLabel="Create Campaign Brief"
          actionHref="/brand/discover"
        />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-foreground">Creator Campaign Briefs ({bookings.length})</h2>
            <Link
              href="/brand/discover"
              className="px-3.5 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:opacity-90"
            >
              + New Creator Brief
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-3">
            {bookings.map((b) => (
              <div
                key={b.bookingId}
                className="p-4 rounded-2xl border border-border bg-card flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-foreground">{b.itemTitle}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full border border-border font-semibold">
                      {b.status}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Creator: {b.creatorName} · Delivery: {b.deliveryDate}
                  </p>
                </div>
                <Link
                  href="/brand/offers"
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  Open Brief & Escrow →
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}
    </BrandPageContainer>
  );
}
