import React, { Suspense } from 'react';
import { AgreementViewer } from '@/components/bookings/agreement-viewer';

async function BrandAgreementContent({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const { bookingId } = await params;
  return (
    <AgreementViewer
      bookingId={bookingId}
      viewerRole="BRAND"
      backHref="/brand/offers"
    />
  );
}

export default function BrandAgreementViewerPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-xs text-muted-foreground">Loading agreement viewer...</div>}>
      <BrandAgreementContent params={params} />
    </Suspense>
  );
}
