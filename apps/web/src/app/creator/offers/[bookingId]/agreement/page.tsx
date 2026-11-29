import React, { Suspense } from 'react';
import { AgreementViewer } from '@/components/bookings/agreement-viewer';

async function CreatorAgreementContent({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const { bookingId } = await params;
  return (
    <AgreementViewer
      bookingId={bookingId}
      viewerRole="CREATOR"
      backHref="/creator/offers"
    />
  );
}

export default function CreatorAgreementViewerPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-xs text-muted-foreground">Loading agreement viewer...</div>}>
      <CreatorAgreementContent params={params} />
    </Suspense>
  );
}
