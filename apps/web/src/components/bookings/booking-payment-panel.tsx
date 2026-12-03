'use client';

import React, { useCallback, useEffect, useState } from 'react';

interface PaymentSummary {
  bookingStatus: string;
  latestAttempt: {
    attemptId: string;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    amountPaise: string;
    currency: string;
    status: string;
    receiptNumber: string | null;
    lastError: string | null;
  } | null;
  receiptNumber: string | null;
  taxInvoiceStatus: string;
  holdNote: string;
  holdOrSettlementStatus?: string;
  routeTransferStatus?: string | null;
  settlementStatus?: string | null;
  refundStatus?: string | null;
  refundedPaise?: string;
  pendingTimerDecision?: string | null;
  roleAmountPaise?: string;
  escrowHeldPaise?: string;
  creatorFeePaise?: string;
  brandTotalPaise?: string;
  currency?: string;
  featurePaymentsEnabled: boolean;
  razorpayMode: string;
  razorpayConfigured?: boolean;
  razorpayWebhookConfigured?: boolean;
  checkoutEligible?: boolean;
  paymentBlockerReason?: string | null;
}

function formatInrFromPaise(paiseStr: string | undefined): string {
  if (!paiseStr) return '—';
  const paise = Number(paiseStr);
  if (!Number.isFinite(paise)) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

interface BookingPaymentPanelProps {
  bookingId: string;
  bookingStatus: string;
  viewerRole: 'BRAND' | 'CREATOR';
  onStatusUpdated?: () => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: Record<string, unknown>) => void) => void;
    };
  }
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  const existing = document.querySelector<HTMLScriptElement>(
    'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
  );
  if (existing) {
    existing.remove();
  }
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function BookingPaymentPanel({
  bookingId,
  bookingStatus,
  viewerRole,
  onStatusUpdated,
}: BookingPaymentPanelProps) {
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const shouldRender =
    bookingStatus === 'SIGNED' ||
    bookingStatus === 'PAYMENT_PENDING' ||
    bookingStatus === 'FUNDS_SECURED' ||
    bookingStatus === 'COMPLETED';

  const loadSummary = useCallback(async () => {
    if (!shouldRender) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/payment`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to load payment status');
      } else {
        setSummary(data as PaymentSummary);
      }
    } catch {
      setErrorMsg('Network error loading payment status');
    } finally {
      setLoading(false);
    }
  }, [bookingId, shouldRender]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, bookingStatus]);

  useEffect(() => {
    if (summary?.latestAttempt?.status !== 'VERIFICATION_PENDING') return;
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      if (ticks > 20) {
        clearInterval(timer);
        return;
      }
      void loadSummary();
    }, 3000);
    return () => clearInterval(timer);
  }, [summary?.latestAttempt?.status, loadSummary]);

  if (!shouldRender) return null;

  const handlePayNow = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Could not start checkout');
        return;
      }

      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        await loadSummary();
        setErrorMsg('Payment window could not load. Please disable blockers or retry');
        return;
      }
      if (!data.publicKeyId) {
        await loadSummary();
        setErrorMsg('Razorpay public key is unavailable.');
        return;
      }

      const amountPaise = Number(data.order.amountPaise);
      if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
        setErrorMsg('Invalid payment amount returned by server.');
        return;
      }

      const rzp = new window.Razorpay({
        key: data.publicKeyId,
        amount: amountPaise,
        currency: data.order.currency,
        name: 'Adzunova',
        description: `Booking ${bookingId}`,
        order_id: data.order.id,
        handler: async (response: Record<string, unknown>) => {
          await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/checkout/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(response),
          });
          await loadSummary();
          onStatusUpdated?.();
        },
        modal: {
          ondismiss: async () => {
            await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/checkout/cancel`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                attemptId: data.attempt?.attemptId,
                status: 'CANCELLED',
                reason: 'Checkout dismissed by user',
              }),
            });
            await loadSummary();
          },
        },
      });
      rzp.on('payment.failed', async (failedEvent: Record<string, unknown>) => {
        const errObj = failedEvent?.error as Record<string, unknown> | undefined;
        const reason =
          typeof errObj?.description === 'string' && errObj.description.trim()
            ? errObj.description.trim().slice(0, 200)
            : 'Razorpay checkout reported failure';
        await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/checkout/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            attemptId: data.attempt?.attemptId,
            status: 'FAILED',
            reason,
          }),
        });
        setErrorMsg(reason);
        await loadSummary();
      });
      rzp.open();
    } catch {
      setErrorMsg('Network error starting payment checkout');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="text-xs text-muted-foreground">Loading payment status...</div>;
  }

  if (!summary) return null;

  if (!summary.featurePaymentsEnabled && bookingStatus === 'SIGNED') {
    return (
      <div className="p-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
        Agreement signed. Payment is not enabled yet.
      </div>
    );
  }

  const attemptStatus = summary.latestAttempt?.status;
  const isCapturedHoldPending =
    attemptStatus === 'CAPTURED' && bookingStatus !== 'FUNDS_SECURED';

  return (
    <div className="p-4 rounded-xl border border-border bg-muted/30 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-foreground">Payment &amp; Funds Status</span>
        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-border bg-card text-foreground">
          {bookingStatus === 'FUNDS_SECURED'
            ? 'FUNDS_SECURED'
            : isCapturedHoldPending
              ? 'CAPTURED_NO_ROUTE'
              : attemptStatus === 'VERIFICATION_PENDING'
                ? 'Payment verification pending.'
                : bookingStatus}
        </span>
      </div>

      {errorMsg && (
        <div className="p-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {summary.roleAmountPaise && (
        <div className="text-[11px] text-muted-foreground space-y-0.5">
          <div>
            {viewerRole === 'BRAND'
              ? `Authorized Brand Total: ${formatInrFromPaise(summary.roleAmountPaise)}`
              : `Creator Net Payout (before applicable TDS): ${formatInrFromPaise(summary.roleAmountPaise)}`}
          </div>
          {viewerRole === 'CREATOR' && summary.escrowHeldPaise && (
            <div>
              {`Deliverable Gross: ${formatInrFromPaise(summary.escrowHeldPaise)}${
                summary.creatorFeePaise && summary.creatorFeePaise !== '0'
                  ? ` − Platform Fee: ${formatInrFromPaise(summary.creatorFeePaise)}`
                  : ''
              }`}
            </div>
          )}
        </div>
      )}

      {bookingStatus === 'FUNDS_SECURED' || bookingStatus === 'COMPLETED' ? (
        <div className="space-y-1.5">
          <div className="p-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-medium">
            {summary.holdNote}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {`Payment Receipt: ${summary.receiptNumber ?? 'Issued'} · Hold/Settlement: ${summary.holdOrSettlementStatus ?? 'NONE'}${summary.routeTransferStatus ? ` (${summary.routeTransferStatus})` : ''}${summary.refundStatus ? ` · Refund: ${summary.refundStatus} (${formatInrFromPaise(summary.refundedPaise)})` : ''} · Tax Invoice: ${summary.taxInvoiceStatus} (pending approved tax config)`}
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {summary.receiptNumber && (
              <a
                href={`/api/bookings/${encodeURIComponent(bookingId)}/receipt/pdf`}
                className="underline font-semibold text-primary"
              >
                Download Receipt PDF
              </a>
            )}
            <a
              href={
                viewerRole === 'BRAND'
                  ? `/brand/finance?bookingId=${encodeURIComponent(bookingId)}`
                  : `/creator/earnings?bookingId=${encodeURIComponent(bookingId)}`
              }
              className="underline font-semibold text-foreground"
            >
              View in Finance →
            </a>
          </div>
          {summary.pendingTimerDecision && (
            <div className="text-[11px] text-amber-700 dark:text-amber-300">
              {`Pending Timer Policy: ${summary.pendingTimerDecision}`}
            </div>
          )}
        </div>
      ) : isCapturedHoldPending ? (
        <div className="space-y-1.5">
          <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-medium">
            Payment captured · Funds hold pending. Creator work remains locked until funds protection is verified.
          </div>
          <div className="text-[11px] text-muted-foreground">
            {`Payment Receipt: ${summary.receiptNumber ?? 'Issued'} · Tax Invoice: ${summary.taxInvoiceStatus} (pending approved tax config)`}
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {summary.receiptNumber && (
              <a
                href={`/api/bookings/${encodeURIComponent(bookingId)}/receipt/pdf`}
                className="underline font-semibold text-primary"
              >
                Download Receipt PDF
              </a>
            )}
            <a
              href={
                viewerRole === 'BRAND'
                  ? `/brand/finance?bookingId=${encodeURIComponent(bookingId)}`
                  : `/creator/earnings?bookingId=${encodeURIComponent(bookingId)}`
              }
              className="underline font-semibold text-foreground"
            >
              View in Finance →
            </a>
          </div>
        </div>
      ) : attemptStatus === 'VERIFICATION_PENDING' ? (
        <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2">
          <span>Payment verification pending. Creator work unlocks only after verified webhook confirmation.</span>
          <button
            type="button"
            onClick={() => void loadSummary()}
            className="underline font-semibold shrink-0"
          >
            Refresh status
          </button>
        </div>
      ) : summary.paymentBlockerReason ? (
        <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
          {summary.paymentBlockerReason}
        </div>
      ) : summary.featurePaymentsEnabled && summary.razorpayWebhookConfigured === false ? (
        <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
          Razorpay webhook secret is not configured on the server — checkout disabled.
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground">
            {viewerRole === 'BRAND'
              ? `Agreement signed. Proceed to Razorpay (${summary.razorpayMode} mode) checkout to fund this booking.`
              : 'Agreement signed. Awaiting brand payment verification.'}
          </span>
          {viewerRole === 'BRAND' && summary.featurePaymentsEnabled && summary.checkoutEligible !== false && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePayNow()}
              className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 !text-white text-xs font-bold"
            >
              {busy ? 'Opening Checkout...' : attemptStatus === 'FAILED' || attemptStatus === 'CANCELLED' ? 'Retry Payment' : 'Pay Now'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
