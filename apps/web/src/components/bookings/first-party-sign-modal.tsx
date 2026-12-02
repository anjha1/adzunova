'use client';

import React, { useEffect, useState } from 'react';

export const DEFAULT_CONSENT_TEXT =
  'I have reviewed this agreement. I agree to its terms and intend my typed name to record my acceptance of this version.';

interface FirstPartySignModalProps {
  open: boolean;
  bookingId: string;
  viewerRole: 'BRAND' | 'CREATOR';
  agreementId: string;
  version: number;
  templateVersion: string;
  pdfSha256: string;
  consentVersion: string;
  consentText: string;
  authorizedSignatory?: string | null;
  suggestedSignerName?: string;
  suggestedPlace?: string;
  onClose: () => void;
  onSigned: () => void;
}

export function FirstPartySignModal({
  open,
  bookingId,
  viewerRole,
  agreementId,
  version,
  templateVersion,
  pdfSha256,
  consentVersion,
  consentText,
  authorizedSignatory,
  suggestedSignerName = '',
  suggestedPlace = '',
  onClose,
  onSigned,
}: FirstPartySignModalProps) {
  const [step, setStep] = useState<'consent' | 'details'>('consent');
  const [fullLegalName, setFullLegalName] = useState(suggestedSignerName);
  const [place, setPlace] = useState(suggestedPlace);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setStep('consent');
      setFullLegalName(suggestedSignerName || '');
      setPlace(suggestedPlace || '');
      setErrorMsg(null);
      setBusy(false);
    }
  }, [open, suggestedSignerName, suggestedPlace]);

  if (!open) return null;

  const handleDoNotAgree = () => {
    setErrorMsg(null);
    onClose();
  };

  const handleConfirmAndSign = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = fullLegalName.trim();
    const trimmedPlace = place.trim();
    if (trimmedName.length < 2) {
      setErrorMsg('Please enter your full legal name.');
      return;
    }
    if (trimmedPlace.length < 2) {
      setErrorMsg('Please enter your place (city and state).');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/agreement/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agreementId,
          version,
          pdfSha256,
          agreed: true,
          consentVersion,
          fullLegalName: trimmedName,
          place: trimmedPlace,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || `Signing failed (${res.status})`);
        return;
      }
      onSigned();
      onClose();
    } catch {
      setErrorMsg('Network error submitting signature. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-party-sign-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="first-party-sign-title" className="text-sm font-bold text-foreground">
              Sign Agreement
            </h2>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {`Version v${version} · ${templateVersion} · ${viewerRole === 'BRAND' ? 'Brand Authorised Signatory' : 'Creator'}`}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleDoNotAgree}
            className="text-muted-foreground hover:text-foreground text-xs font-semibold px-2 py-1 rounded-md hover:bg-muted"
          >
            Close
          </button>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/40 border border-border text-[11px] space-y-1">
          <div className="text-muted-foreground">
            PDF SHA-256: <span className="font-mono text-foreground">{`${pdfSha256.slice(0, 16)}…`}</span>
          </div>
          {viewerRole === 'BRAND' && authorizedSignatory && (
            <div className="text-muted-foreground">
              Workspace Authorized Signatory:{' '}
              <span className="font-semibold text-foreground">{authorizedSignatory}</span>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs">
            {errorMsg}
          </div>
        )}

        {step === 'consent' ? (
          <div className="space-y-4">
            <div className="p-3 rounded-xl border border-border bg-background text-xs leading-relaxed text-foreground">
              {consentText || DEFAULT_CONSENT_TEXT}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Electronic acceptance records your typed name, place, role, consent version, and server timestamp in IST against this exact PDF hash.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleDoNotAgree}
                className="px-3.5 py-2 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
              >
                Do not agree
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep('details');
                }}
                className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 !text-white text-xs font-bold"
              >
                Agree
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleConfirmAndSign} className="space-y-3">
            <div>
              <label htmlFor="signer-legal-name" className="block text-[11px] font-semibold text-foreground mb-1">
                Full legal name
              </label>
              <input
                id="signer-legal-name"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={fullLegalName}
                onChange={(e) => setFullLegalName(e.target.value)}
                placeholder={viewerRole === 'BRAND' ? 'Authorized signatory full legal name' : 'Your full legal name'}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="signer-place" className="block text-[11px] font-semibold text-foreground mb-1">
                Place (city and state)
              </label>
              <input
                id="signer-place"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                placeholder="e.g. Darbhanga, Bihar"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setErrorMsg(null);
                  setStep('consent');
                }}
                className="px-3 py-2 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted disabled:opacity-50"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 !text-white text-xs font-bold"
              >
                {busy ? 'Signing...' : 'Confirm and Sign'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
