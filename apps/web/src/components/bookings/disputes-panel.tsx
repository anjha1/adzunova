'use client';

import React, { useCallback, useEffect, useState } from 'react';

interface DisputeItem {
  disputeId: string;
  bookingId: string;
  openedByRole: 'BRAND' | 'CREATOR';
  reason: string;
  description: string;
  status: string;
  resolutionNotes: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

interface BookingOption {
  bookingId: string;
  status: string;
  deliverableSummary?: string;
}

const ELIGIBLE_STATUSES = new Set([
  'FUNDS_SECURED',
  'IN_PRODUCTION',
  'SCRIPT_PENDING',
  'DRAFT_SUBMITTED',
  'REVISION_REQUESTED',
  'DRAFT_APPROVED',
  'LIVE_LINK_PENDING',
  'COMPLETED',
]);

export function DisputesPanel({ viewerRole }: { viewerRole: 'BRAND' | 'CREATOR' }) {
  const [disputes, setDisputes] = useState<DisputeItem[]>([]);
  const [bookings, setBookings] = useState<BookingOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [bookingId, setBookingId] = useState('');
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [disputesRes, bookingsRes] = await Promise.all([
        fetch('/api/disputes', { cache: 'no-store' }),
        fetch('/api/bookings', { cache: 'no-store' }),
      ]);
      if (disputesRes.ok) {
        const d = (await disputesRes.json()) as { disputes?: DisputeItem[] };
        setDisputes(d.disputes ?? []);
      }
      if (bookingsRes.ok) {
        const b = (await bookingsRes.json()) as { bookings?: BookingOption[] };
        const eligible = (b.bookings ?? []).filter((item) => ELIGIBLE_STATUSES.has(item.status));
        setBookings(eligible);
        if (eligible.length > 0 && !bookingId) {
          setBookingId(eligible[0].bookingId);
        }
      }
    } catch {
      setErrorMsg('Failed to load disputes.');
    } finally {
      setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleOpenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await fetch('/api/disputes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId, reason, description }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Could not open dispute.');
      } else {
        setSuccessMsg(`Dispute ${data.dispute?.disputeId} opened and booking funds frozen.`);
        setReason('');
        setDescription('');
        await loadData();
      }
    } catch {
      setErrorMsg('Network error opening dispute.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs">
          {successMsg}
        </div>
      )}

      <div className="p-5 rounded-xl border border-border bg-card space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Open a Booking Dispute</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Opening a dispute freezes automatic release, SLA auto-approval, and payouts for the booking until resolved via maker-checker admin review.
          </p>
        </div>

        {bookings.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No funded {viewerRole.toLowerCase()} bookings are currently eligible for a dispute.
          </p>
        ) : (
          <form onSubmit={handleOpenDispute} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">Booking</label>
              <select
                value={bookingId}
                onChange={(e) => setBookingId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-xs text-foreground"
                required
              >
                {bookings.map((b) => (
                  <option key={b.bookingId} value={b.bookingId}>
                    {b.bookingId} ({b.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">Reason</label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Deliverable non-compliance or missed deadline"
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-xs text-foreground"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground mb-1">Description</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="Describe the issue and reference any agreement clauses or deliverables."
                className="w-full px-3 py-2 rounded-lg border border-border bg-background text-xs text-foreground"
                required
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Open Dispute & Freeze Funds'}
            </button>
          </form>
        )}
      </div>

      <div className="p-5 rounded-xl border border-border bg-card space-y-3">
        <h3 className="text-sm font-semibold text-foreground">Your Disputes</h3>
        {loading ? (
          <p className="text-xs text-muted-foreground">Loading disputes...</p>
        ) : disputes.length === 0 ? (
          <p className="text-xs text-muted-foreground">No disputes recorded for this workspace.</p>
        ) : (
          <div className="space-y-3">
            {disputes.map((d) => (
              <div
                key={d.disputeId}
                className="p-3.5 rounded-lg border border-border bg-muted/20 space-y-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    {d.disputeId} · Booking {d.bookingId}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-border bg-card">
                    {d.status}
                  </span>
                </div>
                <div className="text-foreground font-medium">{d.reason}</div>
                <div className="text-muted-foreground">{d.description}</div>
                {d.resolutionNotes && (
                  <div className="text-emerald-700 dark:text-emerald-300">
                    Resolution: {d.resolutionNotes}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
