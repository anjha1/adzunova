import React, { Suspense } from 'react';
import { BrandPageContainer } from '@/components/brand/shell/brand-page-container';
import { BrandFinanceDashboard } from '@/components/finance/brand-finance-dashboard';

export default function BrandInvoicesPage() {
  return (
    <BrandPageContainer
      title="Invoices & Tax Documents"
      category="FINANCE"
      description="Payment receipts and GST tax invoice availability"
      iconName="Receipt"
    >
      <Suspense fallback={<div className="text-xs text-muted-foreground">Loading documents...</div>}>
        <BrandFinanceDashboard defaultTab="documents" />
      </Suspense>
    </BrandPageContainer>
  );
}
