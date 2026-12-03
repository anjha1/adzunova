import React from 'react';
import { BrandPageContainer } from '@/components/brand/shell/brand-page-container';
import { DisputesPanel } from '@/components/bookings/disputes-panel';

export default function BrandDisputesPage() {
  return (
    <BrandPageContainer
      title="Disputes & Resolution"
      category="TRUST"
      description="Formal arbitration tickets, deliverable non-compliance reviews and milestone freezes"
      iconName="Scale"
    >
      <DisputesPanel viewerRole="BRAND" />
    </BrandPageContainer>
  );
}
