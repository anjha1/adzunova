import React from 'react';
import { BrandPageContainer, BrandEmptyState } from '@/components/brand/shell/brand-page-container';

export default function BrandSafetyPage() {
  return (
    <BrandPageContainer
      title="Brand Safety & Compliance"
      category="WORKSPACE"
      description="Content safety guidelines, competitor negative targeting lists and domain verification controls"
      iconName="ShieldCheck"
    >
      <BrandEmptyState
        title="DNS TXT Domain Ownership & Brand Safety (Placeholder — Next Phase)"
        description="Automated DNS TXT domain ownership checks, content safety guidelines, and competitor exclusions are deferred to the next phase and remain optional. Verified Brand status is granted via same-domain company email OTP in Brand Onboarding."
        iconName="ShieldCheck"
      />
    </BrandPageContainer>
  );
}
