import React, { Suspense } from 'react';
import { BrandPageContainer } from '@/components/brand/shell/brand-page-container';
import { OffersWorkspace } from '@/components/bookings/offers-workspace';

export default function BrandOffersPage() {
  return (
    <BrandPageContainer
      title="Offers & Bookings"
      category="WORK"
      description="Manage offers, active deliverables, escrow payments, agreements, and completed history"
      iconName="FileCheck"
    >
      <Suspense fallback={<div className="text-xs text-muted-foreground">Loading offers workspace...</div>}>
        <OffersWorkspace viewerRole="BRAND" />
      </Suspense>
    </BrandPageContainer>
  );
}
