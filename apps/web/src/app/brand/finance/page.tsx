import React, { Suspense } from 'react';
import { BrandPageContainer } from '@/components/brand/shell/brand-page-container';
import { BrandFinanceDashboard } from '@/components/finance/brand-finance-dashboard';

export default function BrandFinancePage() {
  return (
    <BrandPageContainer
      title="Finance & Escrow"
      category="FINANCE"
      description="Overview, transactions, payment receipts, escrow holds, and tax document status"
      iconName="CreditCard"
    >
      <Suspense fallback={<div className="text-xs text-muted-foreground">Loading finance...</div>}>
        <BrandFinanceDashboard defaultTab="overview" />
      </Suspense>
    </BrandPageContainer>
  );
}
