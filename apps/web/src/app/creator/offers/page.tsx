import React, { Suspense } from 'react';
import { PageHeader } from '@/components/creator/ui';
import { OffersWorkspace } from '@/components/bookings/offers-workspace';

export default function CreatorOffersPage() {
  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <PageHeader
        title="Offers & Bookings"
        description="Track incoming offers, active deliverables, escrow status, agreements, and completed history."
      />
      <Suspense fallback={<div className="text-xs text-muted-foreground">Loading offers workspace...</div>}>
        <OffersWorkspace viewerRole="CREATOR" />
      </Suspense>
    </div>
  );
}
