'use client';

import Link from 'next/link';
import type { PaymentDirectoryItem } from '@/components/finance-payments-view';

export interface LedgerEntryRecord {
  entryId: string;
  bookingId: string | null;
  eventType: string;
  reason: string;
  currency: string;
  totalDebitPaise: string;
  totalCreditPaise: string;
  balanced: boolean;
  createdAt: string;
  lines: Array<{
    accountCode: string;
    ownerType: string;
    ownerId: string;
    direction: 'DEBIT' | 'CREDIT';
    amountPaise: string;
  }>;
}

export interface PaymentDetailRecord {
  payment: PaymentDirectoryItem;
  bookingStatus: string;
  blocker: {
    code: string;
    headline: string;
    detail: string;
    owner: string;
    deliveryEligible: boolean;
    inconsistencies: string[];
  };
  attempts: Array<{
    attemptId: string;
    status: string;
    fundsProtectionStatus: string | null;
    amountPaise: string;
    currency: string;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    errorMessage: string | null;
    createdAt: string;
  }>;
  webhookEvents: Array<{
    eventId: string;
    eventType: string;
    status: string;
    receivedAt: string;
  }>;
  reconciliation: Array<{
    itemId: string;
    status: string;
    expectedState: string;
    observedState: string;
    discrepancyReason: string | null;
    checkedAt: string;
  }>;
  ledgerEntries: LedgerEntryRecord[];
  receipt: {
    receiptNumber: string | null;
    artifactAvailable: boolean;
    taxInvoiceStatus: 'NOT_CONFIGURED';
    taxInvoiceReason: string;
  };
}

function formatMoney(paiseStr: string, currency = 'INR') {
  const n = Number(paiseStr || '0');
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${symbol}${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function FinancePaymentDetailView({ detail }: { detail: PaymentDetailRecord }) {
  const p = detail.payment;

  return (
    <div className="space-y-6">
      {/* Top Status & Blocker */}
      <div
        className="rounded-2xl border p-5 space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-semibold text-violet-300">
                {p.status}
              </span>
              <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-xs uppercase">
                {p.mode} mode
              </span>
              <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-xs">
                Funds Hold: {p.fundsProtectionStatus ?? 'Pending / Unavailable'}
              </span>
              <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-xs">
                Delivery: {detail.blocker.deliveryEligible ? 'Eligible' : 'Locked'}
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Booking:{' '}
              <Link href={`/marketplace/bookings/${encodeURIComponent(p.bookingId)}`} className="font-mono text-sky-300 hover:underline">
                {p.bookingId}
              </Link>{' '}
              · Brand:{' '}
              <Link href={`/brands/${p.brandId}`} className="text-violet-300 hover:underline">
                {p.brandName}
              </Link>{' '}
              · Creator:{' '}
              <Link href={`/creators/${p.creatorId}`} className="text-sky-300 hover:underline">
                {p.creatorName}
              </Link>
            </p>
          </div>
          <div className="flex gap-2">
            <Link
              href={`/finance/ledger?bookingId=${encodeURIComponent(p.bookingId)}`}
              className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              View Ledger →
            </Link>
            <Link
              href="/finance/reconciliation"
              className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Reconciliation →
            </Link>
          </div>
        </div>

        <div
          className="rounded-xl border p-4"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
            Blocker &amp; Next Action ({detail.blocker.owner})
          </p>
          <p className="mt-1 text-sm font-semibold">{detail.blocker.headline}</p>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
            {detail.blocker.detail}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-4 text-xs">
          <div>
            <p style={{ color: 'var(--text-secondary)' }}>Quoted Total</p>
            <p className="mt-1 font-mono text-sm font-semibold">{formatMoney(p.quotedTotalPaise, p.currency)}</p>
          </div>
          <div>
            <p style={{ color: 'var(--text-secondary)' }}>Attempt / Captured Amount</p>
            <p className="mt-1 font-mono text-sm font-semibold text-emerald-300">
              {formatMoney(p.amountPaise, p.currency)}
            </p>
          </div>
          <div>
            <p style={{ color: 'var(--text-secondary)' }}>Receipt</p>
            <p className="mt-1">
              {detail.receipt.receiptNumber ?? 'Unavailable'} (
              {detail.receipt.artifactAvailable ? 'PDF Ready' : 'No Artifact'})
            </p>
          </div>
          <div>
            <p style={{ color: 'var(--text-secondary)' }}>Tax Invoice</p>
            <p className="mt-1 text-amber-300">{detail.receipt.taxInvoiceStatus}</p>
          </div>
        </div>
      </div>

      {/* Safe Webhook Metadata */}
      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Verified Webhook Events (Safe Metadata)</h2>
        {detail.webhookEvents.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            No webhook events recorded for this payment/booking.
          </p>
        ) : (
          <ul className="space-y-2 text-xs">
            {detail.webhookEvents.map((w) => (
              <li key={w.eventId} className="flex justify-between border-b pb-2 last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>
                  <span className="font-mono">{w.eventId}</span> · <strong>{w.eventType}</strong> ({w.status})
                </span>
                <span style={{ color: 'var(--text-secondary)' }}>{new Date(w.receivedAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Posted Ledger Entries */}
      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-semibold">Posted Ledger Entries</h2>
        {detail.ledgerEntries.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            No posted ledger entries found for booking {p.bookingId}.
          </p>
        ) : (
          <div className="space-y-3">
            {detail.ledgerEntries.map((entry) => (
              <div
                key={entry.entryId}
                className="rounded-xl border p-3.5 text-xs space-y-2"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-mono font-semibold">{entry.entryId} · {entry.eventType}</span>
                  <span className={entry.balanced ? 'text-emerald-300' : 'text-rose-300'}>
                    {entry.balanced ? 'Balanced' : 'Unbalanced'} (Dr {formatMoney(entry.totalDebitPaise, entry.currency)} / Cr {formatMoney(entry.totalCreditPaise, entry.currency)})
                  </span>
                </div>
                <div className="grid gap-1 sm:grid-cols-2">
                  {entry.lines.map((l, idx) => (
                    <div key={idx} className="flex justify-between font-mono text-[11px]">
                      <span>{l.direction} {l.accountCode} ({l.ownerType})</span>
                      <span>{formatMoney(l.amountPaise, entry.currency)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
