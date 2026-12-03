import React from 'react';
import { PageHeader } from '@/components/creator/ui';
import { DisputesPanel } from '@/components/bookings/disputes-panel';

export default function CreatorDisputesPage() {
  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <PageHeader
        title="Disputes & Protection"
        description="Open or track formal booking disputes and fund-freeze reviews."
      />
      <DisputesPanel viewerRole="CREATOR" />
    </div>
  );
}
