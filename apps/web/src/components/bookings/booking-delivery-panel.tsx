'use client';

import React, { useCallback, useEffect, useState } from 'react';

interface DeliverySubmission {
  submissionId: string;
  kind: 'SCRIPT' | 'DRAFT';
  version: number;
  status: 'SUBMITTED' | 'APPROVED' | 'REVISION_REQUESTED' | 'SUPERSEDED';
  assetId: string | null;
  assetVersion: number | null;
  fileName: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  scriptText: string | null;
  notes: string | null;
  reviewDecision: string | null;
  reviewReason: string | null;
  reviewedAt: string | null;
  reviewDeadlineAt: string | null;
  scanStatus?: string;
  releaseStatus?: string;
  canDownload?: boolean;
  createdAt: string;
}

interface DeliveryComment {
  commentId: string;
  submissionId: string;
  submissionVersion: number;
  authorRole: 'BRAND' | 'CREATOR' | 'SYSTEM';
  body: string;
  createdAt: string;
}

interface LiveLinkVerification {
  verificationId: string;
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'OTHER';
  submittedUrl: string;
  status: 'VERIFIED' | 'MANUAL_REVIEW_REQUIRED' | 'REJECTED';
  verificationSource: string;
  evidence: Record<string, unknown>;
  verifiedAt: string | null;
  createdAt: string;
}

interface DeliveryState {
  bookingId: string;
  bookingStatus: string;
  snapshot: {
    deliverableType: string | null;
    platform: string | null;
    contentFormat: string | null;
    publishOnMyChannel: boolean;
    requiresLiveLink: boolean;
    scriptApprovalRequired: boolean;
    includedRevisions: number;
    deliveryDays: number;
  };
  revisionsUsed: number;
  includedRevisions: number;
  isFrozen: boolean;
  freezeReason: string | null;
  streamPlaybackConfigured: boolean;
  submissions: DeliverySubmission[];
  comments: DeliveryComment[];
  liveLinkVerifications: LiveLinkVerification[];
}

interface BookingDeliveryPanelProps {
  bookingId: string;
  bookingStatus: string;
  viewerRole: 'BRAND' | 'CREATOR';
  onStatusUpdated?: () => void;
}

const DELIVERY_VISIBLE_STATUSES = new Set([
  'PAYMENT_PENDING',
  'FUNDS_SECURED',
  'IN_PRODUCTION',
  'SCRIPT_PENDING',
  'DRAFT_SUBMITTED',
  'REVISION_REQUESTED',
  'DRAFT_APPROVED',
  'LIVE_LINK_PENDING',
  'COMPLETED',
]);

async function computeSha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const hashBuf = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function BookingDeliveryPanel({
  bookingId,
  bookingStatus,
  viewerRole,
  onStatusUpdated,
}: BookingDeliveryPanelProps) {
  const [state, setState] = useState<DeliveryState | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [scriptText, setScriptText] = useState('');
  const [draftNotes, setDraftNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [revisionReason, setRevisionReason] = useState('');
  const [commentText, setCommentText] = useState<Record<string, string>>({});
  const [liveUrl, setLiveUrl] = useState('');

  const shouldRender = DELIVERY_VISIBLE_STATUSES.has(bookingStatus);

  const loadDelivery = useCallback(async () => {
    if (!shouldRender) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/delivery`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to load delivery details');
      } else {
        setState(data as DeliveryState);
      }
    } catch {
      setErrorMsg('Network error loading delivery details');
    } finally {
      setLoading(false);
    }
  }, [bookingId, shouldRender]);

  useEffect(() => {
    void loadDelivery();
  }, [loadDelivery, bookingStatus]);

  if (!shouldRender) return null;

  if (bookingStatus === 'PAYMENT_PENDING') {
    return (
      <div
        className="p-3 rounded-xl border border-border bg-muted/20 text-xs text-muted-foreground"
        data-testid="delivery-funding-locked"
      >
        Delivery locked until funds are secured (`FUNDS_SECURED`).
      </div>
    );
  }

  const handleStartWork = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/delivery/start`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Could not start work');
        return;
      }
      await loadDelivery();
      onStatusUpdated?.();
    } catch {
      setErrorMsg('Network error starting work');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitScript = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/delivery/script`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scriptText }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Could not submit script');
        return;
      }
      setScriptText('');
      await loadDelivery();
      onStatusUpdated?.();
    } catch {
      setErrorMsg('Network error submitting script');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadAndSubmitDraft = async () => {
    if (!selectedFile) {
      setErrorMsg('Select a draft video or PDF file first.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const contentType = selectedFile.type || 'video/mp4';
      const sha256 = await computeSha256Hex(selectedFile);
      const idempotencyKey = `draft:${bookingId}:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;

      const intentRes = await fetch('/api/storage/upload-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: 'campaign_deliverable_draft',
          fileName: selectedFile.name,
          declaredSize: selectedFile.size,
          declaredContentType: contentType,
          expectedSha256: sha256,
          idempotencyKey,
        }),
      });
      const intent = await intentRes.json();
      if (!intentRes.ok) {
        setErrorMsg(intent.detail || intent.error || 'Failed to initiate draft upload');
        return;
      }

      if (intent.mode === 'single' && intent.putUrl) {
        const putRes = await fetch(intent.putUrl, {
          method: 'PUT',
          headers: { 'Content-Type': contentType },
          body: selectedFile,
        });
        if (!putRes.ok) {
          setErrorMsg('Direct upload to storage failed');
          return;
        }
      } else {
        setErrorMsg('Multipart upload not supported in inline quick uploader');
        return;
      }

      const completeRes = await fetch('/api/storage/upload-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: intent.sessionId, parts: [] }),
      });
      const completed = await completeRes.json();
      if (!completeRes.ok || !completed.assetId) {
        setErrorMsg(completed.detail || completed.error || 'Failed to finalize draft upload');
        return;
      }

      const submitRes = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/delivery/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId: completed.assetId, notes: draftNotes }),
      });
      const submitted = await submitRes.json();
      if (!submitRes.ok) {
        setErrorMsg(submitted.detail || submitted.error || 'Failed to submit draft');
        return;
      }

      setSelectedFile(null);
      setDraftNotes('');
      await loadDelivery();
      onStatusUpdated?.();
    } catch {
      setErrorMsg('Network error uploading draft');
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (
    sub: DeliverySubmission,
    decision: 'APPROVED' | 'REVISION_REQUESTED'
  ) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/delivery/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId: sub.submissionId,
          expectedVersion: sub.version,
          decision,
          reason: decision === 'REVISION_REQUESTED' ? revisionReason : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Review action failed');
        return;
      }
      setRevisionReason('');
      await loadDelivery();
      onStatusUpdated?.();
    } catch {
      setErrorMsg('Network error submitting review');
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async (sub: DeliverySubmission) => {
    const text = (commentText[sub.submissionId] || '').trim();
    if (!text) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/delivery/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId: sub.submissionId,
          expectedVersion: sub.version,
          body: text,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to add comment');
        return;
      }
      setCommentText((prev) => ({ ...prev, [sub.submissionId]: '' }));
      await loadDelivery();
    } catch {
      setErrorMsg('Network error adding comment');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadDraft = async (assetId: string, assetVersion: number | null) => {
    setErrorMsg(null);
    try {
      const qs = typeof assetVersion === 'number' ? `?version=${assetVersion}` : '';
      const res = await fetch(
        `/api/bookings/${encodeURIComponent(bookingId)}/delivery/assets/${encodeURIComponent(assetId)}/download${qs}`,
        { cache: 'no-store' }
      );
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Download blocked');
        return;
      }
      if (data.downloadUrl) {
        window.open(data.downloadUrl, '_blank', 'noopener,noreferrer');
      }
    } catch {
      setErrorMsg('Network error authorizing download');
    }
  };

  const handleSubmitLiveLink = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/delivery/live-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: liveUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to verify live link');
        return;
      }
      setLiveUrl('');
      await loadDelivery();
      onStatusUpdated?.();
    } catch {
      setErrorMsg('Network error submitting live link');
    } finally {
      setBusy(false);
    }
  };

  const hasApprovedScript =
    state?.submissions.some((s) => s.kind === 'SCRIPT' && s.status === 'APPROVED') ?? false;
  const scriptGateSatisfied = !state?.snapshot.scriptApprovalRequired || hasApprovedScript;
  const revisionsExhausted =
    state ? state.revisionsUsed >= state.includedRevisions : false;

  return (
    <div
      className="p-3 rounded-xl border border-border bg-muted/20 space-y-3 text-xs"
      data-testid="booking-delivery-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-foreground">Deliverable & Review</span>
        {state && (
          <span className="text-[11px] text-muted-foreground">
            Revisions used: {state.revisionsUsed} / {state.includedRevisions} ·{' '}
            {state.snapshot.requiresLiveLink
              ? 'Creator-published (Live link required)'
              : 'Brand-use Ad Creative (No live link required)'}
          </span>
        )}
      </div>

      {loading && <p className="text-muted-foreground">Loading delivery workspace...</p>}
      {errorMsg && <p className="text-rose-600 dark:text-rose-400 font-medium">{errorMsg}</p>}
      {state?.isFrozen && (
        <p className="text-amber-700 dark:text-amber-300 font-medium">
          Booking frozen ({state.freezeReason || 'Manual hold'}) — automated SLA approvals paused.
        </p>
      )}

      {state && !state.streamPlaybackConfigured && (
        <p className="text-[11px] text-muted-foreground">
          Streaming playback not configured — authorized private download available once scan is Ready.
        </p>
      )}

      {/* Creator: Start Work */}
      {viewerRole === 'CREATOR' && bookingStatus === 'FUNDS_SECURED' && (
        <button
          type="button"
          disabled={busy}
          onClick={handleStartWork}
          className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:opacity-90 disabled:opacity-50"
        >
          {busy ? 'Starting...' : 'Start Work'}
        </button>
      )}

      {/* Creator: Script submission */}
      {viewerRole === 'CREATOR' &&
        bookingStatus === 'IN_PRODUCTION' &&
        state?.snapshot.scriptApprovalRequired &&
        !hasApprovedScript && (
          <div className="space-y-2 border-t border-border pt-2">
            <label className="block font-medium text-foreground">Submit Script for Approval</label>
            <textarea
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
              rows={3}
              placeholder="Enter script or talking points..."
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
            <button
              type="button"
              disabled={busy}
              onClick={handleSubmitScript}
              className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50"
            >
              {busy ? 'Submitting...' : 'Submit Script'}
            </button>
          </div>
        )}

      {/* Creator: Draft Upload */}
      {viewerRole === 'CREATOR' &&
        (bookingStatus === 'IN_PRODUCTION' || bookingStatus === 'REVISION_REQUESTED') &&
        scriptGateSatisfied && (
          <div className="space-y-2 border-t border-border pt-2">
            <label className="block font-medium text-foreground">
              Upload Deliverable Draft (Direct-to-R2)
            </label>
            <input
              type="file"
              accept="video/mp4,video/webm,application/pdf"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              className="block w-full text-xs"
            />
            <input
              type="text"
              value={draftNotes}
              onChange={(e) => setDraftNotes(e.target.value)}
              placeholder="Optional delivery notes..."
              className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
            <button
              type="button"
              disabled={busy || !selectedFile}
              onClick={handleUploadAndSubmitDraft}
              className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50"
            >
              {busy ? 'Uploading...' : 'Upload & Submit Draft'}
            </button>
          </div>
        )}

      {/* Creator: Live Link Submission */}
      {viewerRole === 'CREATOR' && bookingStatus === 'LIVE_LINK_PENDING' && (
        <div className="space-y-2 border-t border-border pt-2">
          <label className="block font-medium text-foreground">Submit Published Live Post URL</label>
          <div className="flex gap-2">
            <input
              type="url"
              value={liveUrl}
              onChange={(e) => setLiveUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=... or https://www.instagram.com/reel/..."
              className="flex-1 px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
            />
            <button
              type="button"
              disabled={busy || !liveUrl.trim()}
              onClick={handleSubmitLiveLink}
              className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-50"
            >
              {busy ? 'Verifying...' : 'Verify & Complete'}
            </button>
          </div>
        </div>
      )}

      {/* Submissions list (Scripts & Draft versions) */}
      {state && state.submissions.length > 0 && (
        <div className="space-y-2 border-t border-border pt-2">
          {state.submissions.map((sub) => {
            const subComments = state.comments.filter((c) => c.submissionId === sub.submissionId);
            const scanReady = sub.scanStatus === 'CLEAN' && sub.releaseStatus === 'RELEASED';
            return (
              <div
                key={sub.submissionId}
                className="p-2.5 rounded-lg border border-border bg-background space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    {sub.kind === 'SCRIPT' ? 'Script' : 'Draft'} v{sub.version} · {sub.status}
                  </span>
                  {sub.kind === 'DRAFT' && (
                    <span className="text-[11px] text-muted-foreground">
                      {sub.fileName} · {scanReady ? 'Ready' : `Scan: ${sub.scanStatus || 'PENDING'}`}
                    </span>
                  )}
                </div>

                {sub.scriptText && (
                  <p className="whitespace-pre-wrap text-foreground bg-muted/30 p-2 rounded">
                    {sub.scriptText}
                  </p>
                )}
                {sub.notes && <p className="text-muted-foreground">Notes: {sub.notes}</p>}
                {sub.reviewReason && (
                  <p className="text-amber-700 dark:text-amber-300">
                    Review note: {sub.reviewReason}
                  </p>
                )}

                {sub.kind === 'DRAFT' && sub.assetId && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!scanReady}
                      onClick={() => handleDownloadDraft(sub.assetId as string, sub.assetVersion)}
                      className="px-2.5 py-1 rounded border border-border font-medium text-foreground hover:bg-muted disabled:opacity-50"
                    >
                      {scanReady ? 'Download Private Draft' : 'Download Blocked (Scan Pending)'}
                    </button>
                  </div>
                )}

                {viewerRole === 'BRAND' && sub.status === 'SUBMITTED' && (
                  <div className="space-y-1.5 pt-1 border-t border-border">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReview(sub, 'APPROVED')}
                        className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold disabled:opacity-50"
                      >
                        Approve {sub.kind === 'SCRIPT' ? 'Script' : `Draft v${sub.version}`}
                      </button>
                      {!(sub.kind === 'DRAFT' && revisionsExhausted) && (
                        <>
                          <input
                            type="text"
                            value={revisionReason}
                            onChange={(e) => setRevisionReason(e.target.value)}
                            placeholder="Revision reason..."
                            className="flex-1 min-w-[160px] px-2 py-1 rounded border border-border bg-background text-foreground"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleReview(sub, 'REVISION_REQUESTED')}
                            className="px-2.5 py-1 rounded border border-amber-500/40 text-amber-700 dark:text-amber-300 font-semibold disabled:opacity-50"
                          >
                            Request Revision
                          </button>
                        </>
                      )}
                    </div>
                    {sub.kind === 'DRAFT' && revisionsExhausted && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300">
                        Included revisions exhausted ({state.revisionsUsed}/{state.includedRevisions}).
                        Paid extra revisions are unavailable.
                      </p>
                    )}
                  </div>
                )}

                {/* Version-tied comments */}
                {subComments.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-border/60">
                    {subComments.map((c) => (
                      <p key={c.commentId} className="text-[11px] text-muted-foreground">
                        <span className="font-semibold text-foreground">{c.authorRole}</span> (v
                        {c.submissionVersion}): {c.body}
                      </p>
                    ))}
                  </div>
                )}

                <div className="flex gap-1.5 pt-1">
                  <input
                    type="text"
                    value={commentText[sub.submissionId] || ''}
                    onChange={(e) =>
                      setCommentText((prev) => ({
                        ...prev,
                        [sub.submissionId]: e.target.value,
                      }))
                    }
                    placeholder={`Comment on v${sub.version}...`}
                    className="flex-1 px-2 py-1 rounded border border-border bg-background text-foreground"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAddComment(sub)}
                    className="px-2 py-1 rounded border border-border font-medium text-foreground hover:bg-muted"
                  >
                    Comment
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Live link verifications */}
      {state && state.liveLinkVerifications.length > 0 && (
        <div className="space-y-1.5 border-t border-border pt-2">
          <p className="font-semibold text-foreground">Live Post Verification</p>
          {state.liveLinkVerifications.map((v) => (
            <div
              key={v.verificationId}
              className="p-2 rounded border border-border bg-background flex flex-wrap items-center justify-between gap-2"
            >
              <div className="space-y-0.5">
                <p className="font-medium text-foreground">
                  {v.platform} ·{' '}
                  {v.status === 'VERIFIED'
                    ? 'Verified'
                    : v.status === 'MANUAL_REVIEW_REQUIRED'
                      ? 'Manual review required'
                      : v.status}
                </p>
                <p className="text-[11px] text-muted-foreground break-all">{v.submittedUrl}</p>
              </div>
              <span className="text-[11px] text-muted-foreground">{v.verificationSource}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
