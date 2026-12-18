'use client';

import Link from 'next/link';

export interface ReceiptDocumentRecord {
  receiptNumber: string | null;
  attemptId: string;
  bookingId: string;
  amountPaise: string;
  currency: string;
  mode: 'test' | 'live';
  issuedAt: string;
  artifactAvailable: boolean;
  taxInvoiceStatus: 'NOT_CONFIGURED';
  taxInvoiceReason: string;
}

function formatMoney(paiseStr: string, currency = 'INR') {
  const n = Number(paiseStr || '0');
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${symbol}${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function FinanceReceiptsView({ items }: { items: ReceiptDocumentRecord[] }) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
        <strong>Tax Invoicing Status: NOT_CONFIGURED</strong> — Payment receipts are distinct from GST tax invoices. Tax invoice generation remains disabled until CA-approved GST/SAC tax configuration and invoice numbering are enabled.
      </div>

      <div
        className="rounded-2xl border overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {items.length === 0 ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            No payment receipts found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Receipt Ref</th>
                  <th className="px-4 py-3 font-medium">Booking / Payment</th>
                  <th className="px-4 py-3 font-medium">Amount / Mode</th>
                  <th className="px-4 py-3 font-medium">Receipt Artifact</th>
                  <th className="px-4 py-3 font-medium">Tax Invoice</th>
                  <th className="px-4 py-3 font-medium">Issued</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.attemptId} className="border-b last:border-0" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold">
                      {r.receiptNumber ?? 'Unavailable'}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <Link
                        href={`/marketplace/bookings/${encodeURIComponent(r.bookingId)}`}
                        className="font-mono text-sky-300 hover:underline"
                      >
                        {r.bookingId}
                      </Link>
                      <div className="mt-0.5">
                        <Link
                          href={`/finance/payments/${encodeURIComponent(r.attemptId)}`}
                          className="font-mono text-violet-300 hover:underline"
                        >
                          {r.attemptId}
                        </Link>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>{formatMoney(r.amountPaise, r.currency)}</div>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase">{r.mode}</span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.artifactAvailable ? (
                        <span className="text-emerald-300">Available</span>
                      ) : (
                        <span className="text-amber-300">Unavailable</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                        {r.taxInvoiceStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                      {new Date(r.issuedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
