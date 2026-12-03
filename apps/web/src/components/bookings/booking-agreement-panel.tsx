'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { DEFAULT_CONSENT_TEXT, FirstPartySignModal } from './first-party-sign-modal';

export interface AgreementSummary {
  agreementId: string;
  bookingId: string;
  version: number;
  templateVersion: string;
  status: 'GENERATING' | 'PENDING_SIGNATURES' | 'SIGNED' | 'EXPIRED' | 'SUPERSEDED';
  pdfSha256: string | null;
  signedPdfSha256: string | null;
  provider: string;
  brandSignedAt: string | null;
  creatorSignedAt: string | null;
  expiresAt: string;
  signedAt: string | null;
}

/** Format a date in unambiguous IST format: "03 Dec 2026, 6:28 PM IST" */
function formatIst(input: string | null | undefined): string {
  if (!input) return 'Pending';
  const MONTH = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const IST_OFFSET = 5.5 * 60 * 60 * 1000;
  const utc = new Date(input);
  if (Number.isNaN(utc.getTime())) return input;
  const ist = new Date(utc.getTime() + IST_OFFSET);
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const month = MONTH[ist.getUTCMonth()];
  const year = ist.getUTCFullYear();
  let hours = ist.getUTCHours();
  const mins = String(ist.getUTCMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${day} ${month} ${year}, ${hours}:${mins} ${ampm} IST`;
}

interface BookingAgreementPanelProps {
  bookingId: string;
  bookingStatus: string;
  viewerRole: 'BRAND' | 'CREATOR';
  onStatusUpdated?: () => void;
}

export function BookingAgreementPanel({
  bookingId,
  bookingStatus,
  viewerRole,
  onStatusUpdated,
}: BookingAgreementPanelProps) {
  const [agreement, setAgreement] = useState<AgreementSummary | null>(null);
  const [versions, setVersions] = useState<
    Array<{
      agreementId?: string;
      version: number;
      isActive?: boolean;
      templateVersion: string;
      status: string;
      createdAt: string;
      pdfSha256: string | null;
      signedPdfSha256?: string | null;
      brandSignedAt?: string | null;
      creatorSignedAt?: string | null;
    }>
  >([]);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [templateLegalStatus, setTemplateLegalStatus] = useState<'DRAFT' | 'LEGAL_REVIEW' | 'APPROVED'>('DRAFT');
  const [templateApprovalReasons, setTemplateApprovalReasons] = useState<string[]>([]);
  const [esignConfigured, setEsignConfigured] = useState(false);
  const [firstPartySigningEnabled, setFirstPartySigningEnabled] = useState(false);
  const [canSign, setCanSign] = useState(false);
  const [signingReadiness, setSigningReadiness] = useState<{
    allowed: boolean;
    reasons: string[];
    primaryReason: string | null;
    isLegacyDraft: boolean;
    needsReissue: boolean;
  } | null>(null);
  const [consentVersion, setConsentVersion] = useState('consent_v1_2026_12');
  const [consentText, setConsentText] = useState(DEFAULT_CONSENT_TEXT);
  const [authorizedSignatory, setAuthorizedSignatory] = useState<string | null>(null);
  const [suggestedSignerName, setSuggestedSignerName] = useState('');
  const [suggestedPlace, setSuggestedPlace] = useState('');
  const [signModalOpen, setSignModalOpen] = useState(false);
  const [esignMessage, setEsignMessage] = useState<string | null>(null);
  const [canGenerateInitial, setCanGenerateInitial] = useState(false);
  const [agreementMissing, setAgreementMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const shouldRender =
    bookingStatus !== 'REQUESTED' &&
    bookingStatus !== 'COUNTERED' &&
    bookingStatus !== 'REJECTED';

  const loadAgreement = useCallback(async () => {
    if (!shouldRender) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/agreement`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to load agreement status');
      } else {
        setAgreement(data.agreement ?? null);
        const list = Array.isArray(data.versions) ? data.versions : [];
        setVersions(list);
        setSelectedVersion((prev) => prev ?? data.agreement?.version ?? list[0]?.version ?? null);
        setTemplateLegalStatus(data.templateLegalStatus ?? 'DRAFT');
        setTemplateApprovalReasons(Array.isArray(data.templateApprovalReasons) ? data.templateApprovalReasons : []);
        setEsignConfigured(Boolean(data.esignConfigured));
        setFirstPartySigningEnabled(Boolean(data.firstPartySigningEnabled));
        setCanSign(Boolean(data.canSign));
        setSigningReadiness(data.signingReadiness ?? null);
        if (data.consentVersion) setConsentVersion(String(data.consentVersion));
        if (data.consentText) setConsentText(String(data.consentText));
        setAuthorizedSignatory(data.authorizedSignatory ?? null);
        setSuggestedSignerName(data.suggestedSignerName ?? '');
        setSuggestedPlace(data.suggestedPlace ?? '');
        setEsignMessage(data.esignMessage ?? null);
        setCanGenerateInitial(Boolean(data.canGenerateInitial));
        setAgreementMissing(Boolean(data.agreementMissing));
      }
    } catch {
      setErrorMsg('Network error loading agreement');
    } finally {
      setLoading(false);
    }
  }, [bookingId, shouldRender]);

  useEffect(() => {
    void loadAgreement();
  }, [loadAgreement, bookingStatus]);

  useEffect(() => {
    if (typeof window === 'undefined' || !shouldRender) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('esign') === 'returned') {
      void loadAgreement();
      onStatusUpdated?.();
    }
  }, [loadAgreement, onStatusUpdated, shouldRender]);

  if (!shouldRender) return null;

  const handleGenerate = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/agreement`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to generate agreement PDF');
        return;
      }
      setAgreement(data.agreement ?? null);
      setTemplateLegalStatus(data.templateLegalStatus ?? 'DRAFT');
      setTemplateApprovalReasons(Array.isArray(data.templateApprovalReasons) ? data.templateApprovalReasons : []);
      setEsignConfigured(Boolean(data.esignConfigured));
      setFirstPartySigningEnabled(Boolean(data.firstPartySigningEnabled));
      setCanSign(Boolean(data.canSign));
      setSigningReadiness(data.signingReadiness ?? null);
      if (data.consentVersion) setConsentVersion(String(data.consentVersion));
      if (data.consentText) setConsentText(String(data.consentText));
      setAuthorizedSignatory(data.authorizedSignatory ?? null);
      setSuggestedSignerName(data.suggestedSignerName ?? '');
      setSuggestedPlace(data.suggestedPlace ?? '');
      setEsignMessage(data.esignMessage ?? null);
      onStatusUpdated?.();
    } catch {
      setErrorMsg('Network error generating agreement PDF');
    } finally {
      setBusy(false);
    }
  };

  /**
   * Open the agreement PDF through our secure streaming route.
   * No R2 presigned URL is ever sent to the browser.
   * On error, shows a friendly message in the panel instead of a raw JSON tab.
   */
  const handleViewPdf = async (signed = false, download = false) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (signed) params.set('signed', '1');
      if (download) params.set('download', '1');
      const targetVer = selectedVersion ?? agreement?.version;
      if (targetVer) params.set('version', String(targetVer));
      const url = `/api/bookings/${encodeURIComponent(bookingId)}/agreement/pdf?${params.toString()}`;
      // HEAD-check first to catch errors before opening a tab
      const probe = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (!probe.ok) {
        // Parse error body from a GET since HEAD may not return body
        const errRes = await fetch(url, { cache: 'no-store' });
        const errData = await errRes.json().catch(() => ({}));
        setErrorMsg(errData.detail || errData.error || `PDF unavailable (${probe.status})`);
        return;
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      setErrorMsg('Network error loading agreement PDF');
    } finally {
      setBusy(false);
    }
  };

  /**
   * Regenerate the agreement PDF via PUT endpoint.
   * Supersedes the stale dev-bucket agreement and writes a fresh PDF into the production bucket.
   */
  const handleRegenerate = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/agreement`, {
        method: 'PUT',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to regenerate agreement PDF');
        return;
      }
      setAgreement(data.agreement ?? null);
      setTemplateLegalStatus(data.templateLegalStatus ?? 'DRAFT');
      setTemplateApprovalReasons(Array.isArray(data.templateApprovalReasons) ? data.templateApprovalReasons : []);
      setEsignConfigured(Boolean(data.esignConfigured));
      setFirstPartySigningEnabled(Boolean(data.firstPartySigningEnabled));
      setCanSign(Boolean(data.canSign));
      setSigningReadiness(data.signingReadiness ?? null);
      if (data.consentVersion) setConsentVersion(String(data.consentVersion));
      if (data.consentText) setConsentText(String(data.consentText));
      setAuthorizedSignatory(data.authorizedSignatory ?? null);
      setSuggestedSignerName(data.suggestedSignerName ?? '');
      setSuggestedPlace(data.suggestedPlace ?? '');
      setEsignMessage(data.esignMessage ?? null);
      onStatusUpdated?.();
    } catch {
      setErrorMsg('Network error regenerating agreement PDF');
    } finally {
      setBusy(false);
    }
  };

  const handleSign = async () => {
    if (firstPartySigningEnabled) {
      setSignModalOpen(true);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/agreement/sign`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'E-sign not configured');
        return;
      }
      if (data.signingUrl) {
        window.open(data.signingUrl, '_blank', 'noopener,noreferrer');
      }
    } catch {
      setErrorMsg('Network error starting e-sign session');
    } finally {
      setBusy(false);
    }
  };

  const handleRetryFinalPdf = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/agreement/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry_pdf' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to finalize signed PDF');
        return;
      }
      await loadAgreement();
      onStatusUpdated?.();
    } catch {
      setErrorMsg('Network error finalizing signed PDF');
    } finally {
      setBusy(false);
    }
  };

  const activeSelectedVersion =
    versions.find((v) => v.version === selectedVersion) ?? null;
  const effectivePdfSha256 =
    activeSelectedVersion?.pdfSha256 ?? agreement?.pdfSha256 ?? null;
  const effectiveSignedPdfSha256 =
    activeSelectedVersion && activeSelectedVersion.version !== agreement?.version
      ? (activeSelectedVersion.signedPdfSha256 ?? null)
      : (agreement?.signedPdfSha256 ?? null);
  const isViewingHistorical = Boolean(
    activeSelectedVersion && agreement && activeSelectedVersion.version !== agreement.version
  );

  const viewerSigned =
    viewerRole === 'BRAND' ? Boolean(agreement?.brandSignedAt) : Boolean(agreement?.creatorSignedAt);
  const counterpartySigned =
    viewerRole === 'BRAND' ? Boolean(agreement?.creatorSignedAt) : Boolean(agreement?.brandSignedAt);
  const bothSigned = Boolean(agreement?.brandSignedAt && agreement?.creatorSignedAt);
  const isSigned = bookingStatus === 'SIGNED' || agreement?.status === 'SIGNED';
  const isExpired = bookingStatus === 'EXPIRED' || agreement?.status === 'EXPIRED';
  const isApproved = templateLegalStatus === 'APPROVED';
  const canSignNow = canSign || (isApproved && esignConfigured);
  const needsReissue = Boolean(signingReadiness?.needsReissue && agreement?.status === 'PENDING_SIGNATURES');

  let statusLabel = 'Agreement Ready';
  if (!agreement && (agreementMissing || bookingStatus !== 'ACCEPTED')) {
    statusLabel = 'Record Unavailable';
  } else if (isSigned) {
    statusLabel = 'Signed';
  } else if (isExpired) {
    statusLabel = 'Expired';
  } else if (agreement?.status === 'PENDING_SIGNATURES') {
    if (bothSigned && !agreement.signedPdfSha256) statusLabel = 'Finalizing Signed PDF';
    else if (viewerSigned && !counterpartySigned) statusLabel = 'Waiting for the other signer';
    else if (canSignNow) statusLabel = 'Ready to sign';
    else if (needsReissue) statusLabel = 'Legacy Draft · Reissue Required';
    else if (!esignConfigured) statusLabel = 'E-sign is currently unavailable';
    else statusLabel = 'Draft · Not for signature';
  }

  return (
    <div className="p-4 rounded-xl border border-border bg-muted/30 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-foreground">Agreement &amp; E-Sign</span>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-border bg-card text-foreground">
            {statusLabel}
          </span>
        </div>
        {agreement && (
          <span className="text-[11px] text-muted-foreground">
            {`v${agreement.version} · ${agreement.templateVersion}`}
          </span>
        )}
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <div className="flex items-center gap-2 shrink-0">
            {(errorMsg.includes('403') ||
              errorMsg.includes('Storage returned') ||
              errorMsg.includes('unavailable') ||
              errorMsg.includes('dev') ||
              errorMsg.includes('regenerate') ||
              errorMsg.includes('Regenerate')) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRegenerate()}
                className="underline font-bold"
              >
                Regenerate PDF
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadAgreement()}
              className="underline font-semibold"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-muted-foreground">Loading agreement status...</p>
      ) : !agreement && (agreementMissing || bookingStatus !== 'ACCEPTED') ? (
        <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs space-y-1">
          <div className="font-semibold">Agreement record unavailable</div>
          <p>
            No active agreement metadata record was found for this booking in the database. Existing
            audit events and payment receipts remain preserved; contact workspace support if recovery
            from audit logs is required.
          </p>
        </div>
      ) : !agreement || agreement.status === 'GENERATING' ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {agreement?.status === 'GENERATING'
              ? 'Agreement PDF storage did not complete. Retry generation safely.'
              : 'Terms accepted. Generate the immutable agreement PDF to proceed with signatures.'}
          </p>
          {(canGenerateInitial || bookingStatus === 'ACCEPTED') && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGenerate()}
              className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 !text-white text-xs font-bold"
            >
              {busy
                ? 'Generating...'
                : agreement?.status === 'GENERATING'
                  ? 'Retry Agreement PDF'
                  : 'Generate Agreement'}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
            <div className="p-2 rounded-lg bg-card border border-border">
              <div className="text-muted-foreground">Brand Signature</div>
              <div className="font-semibold text-foreground mt-0.5">
                {agreement.brandSignedAt
                  ? `Signed · ${formatIst(agreement.brandSignedAt)}`
                  : 'Pending'}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-card border border-border">
              <div className="text-muted-foreground">Creator Signature</div>
              <div className="font-semibold text-foreground mt-0.5">
                {agreement.creatorSignedAt
                  ? `Signed · ${formatIst(agreement.creatorSignedAt)}`
                  : 'Pending'}
              </div>
            </div>
            <div className="p-2 rounded-lg bg-card border border-border">
              <div className="text-muted-foreground">Signing Deadline</div>
              <div className="font-semibold text-foreground mt-0.5">
                {formatIst(agreement.expiresAt)}
              </div>
            </div>
          </div>

          {agreement.pdfSha256 && (
            <div className="text-[11px] text-muted-foreground font-mono">
              {`PDF SHA-256: ${agreement.pdfSha256.slice(0, 16)}…`}
            </div>
          )}

          {(bookingStatus === 'SIGNED' || agreement.status === 'SIGNED') && (
            <div className="p-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-medium">
              Agreement signed by both parties.
            </div>
          )}

          {(bookingStatus === 'EXPIRED' || agreement.status === 'EXPIRED') && (
            <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-medium">
              Agreement signing deadline expired. Late signatures are rejected.
            </div>
          )}

          {agreement.status === 'PENDING_SIGNATURES' && needsReissue && (
            <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold">Legacy draft revision.</span>{' '}
                {signingReadiness?.primaryReason ||
                  'Reissue a clean first-party revision to enable typed electronic acceptance.'}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRegenerate()}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 !text-white text-xs font-bold shrink-0"
              >
                {busy ? 'Reissuing...' : 'Reissue for First-Party Signing'}
              </button>
            </div>
          )}

          {agreement.status === 'PENDING_SIGNATURES' && !needsReissue && !canSignNow && !bothSigned && (
            <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
              <span className="font-semibold">
                {!esignConfigured ? 'E-sign is currently unavailable.' : 'Draft · Not for signature.'}
              </span>{' '}
              {signingReadiness?.primaryReason ||
                esignMessage ||
                templateApprovalReasons[0] ||
                'Agreement is not eligible for signing.'}
            </div>
          )}

          {agreement.status === 'PENDING_SIGNATURES' && bothSigned && !agreement.signedPdfSha256 && (
            <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-medium">
              Both parties have signed. Final signed PDF storage is pending—retry safely without signing again.
            </div>
          )}

          {agreement.status === 'PENDING_SIGNATURES' && canSignNow && viewerSigned && !counterpartySigned && (
            <div className="p-2.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-medium">
              Waiting for the other signer.
            </div>
          )}

          {versions.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 pb-1">
              <span className="text-[11px] text-muted-foreground mr-1">Revisions:</span>
              {versions.map((v) => {
                const isSelected = (selectedVersion ?? agreement.version) === v.version;
                return (
                  <button
                    key={v.version}
                    type="button"
                    onClick={() => setSelectedVersion(v.version)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors ${
                      isSelected
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-card text-muted-foreground border-border hover:text-foreground'
                    }`}
                  >
                    {`v${v.version} (${v.isActive ? 'Active' : v.status === 'SUPERSEDED' ? 'Superseded' : v.status})${v.signedPdfSha256 ? ' · Signed' : ''}`}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {effectivePdfSha256 && (
              <>
                <Link
                  href={`/${viewerRole === 'BRAND' ? 'brand' : 'creator'}/offers/${encodeURIComponent(bookingId)}/agreement${selectedVersion ? `?version=${selectedVersion}` : ''}`}
                  className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
                >
                  {isViewingHistorical ? `View Agreement PDF (v${selectedVersion})` : 'View Agreement PDF'}
                </Link>
                <button
                  type="button"
                  onClick={() => handleViewPdf(false, true)}
                  className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
                >
                  {isViewingHistorical ? `Download Agreement PDF (v${selectedVersion})` : 'Download Agreement PDF'}
                </button>
              </>
            )}
            {effectiveSignedPdfSha256 && (
              <>
                <button
                  type="button"
                  onClick={() => handleViewPdf(true, false)}
                  className="px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-semibold hover:bg-muted"
                >
                  {isViewingHistorical ? `View Signed PDF (v${selectedVersion})` : 'View Signed PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => handleViewPdf(true, true)}
                  className="px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-500/20"
                >
                  {isViewingHistorical ? `Download Signed PDF (v${selectedVersion})` : 'Download Signed PDF'}
                </button>
              </>
            )}
            {agreement.status === 'PENDING_SIGNATURES' &&
              bothSigned &&
              !agreement.signedPdfSha256 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRetryFinalPdf()}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 !text-white text-xs font-bold"
                >
                  {busy ? 'Retrying...' : 'Retry Final Signed PDF'}
                </button>
              )}
            {agreement.status === 'PENDING_SIGNATURES' &&
              canSignNow &&
              !viewerSigned && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSign()}
                  className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 !text-white text-xs font-bold"
                >
                  {busy ? 'Starting...' : 'Sign Agreement'}
                </button>
              )}
          </div>
          {agreement.pdfSha256 && (
            <FirstPartySignModal
              open={signModalOpen}
              bookingId={bookingId}
              viewerRole={viewerRole}
              agreementId={agreement.agreementId}
              version={agreement.version}
              templateVersion={agreement.templateVersion}
              pdfSha256={agreement.pdfSha256}
              consentVersion={consentVersion}
              consentText={consentText}
              authorizedSignatory={authorizedSignatory}
              suggestedSignerName={suggestedSignerName}
              suggestedPlace={suggestedPlace}
              onClose={() => setSignModalOpen(false)}
              onSigned={() => {
                void loadAgreement();
                onStatusUpdated?.();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
