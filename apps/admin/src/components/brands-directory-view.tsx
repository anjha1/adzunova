'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';

export interface BrandDirectoryItem {
  userId: string;
  companyName: string;
  brandName: string | null;
  website: string | null;
  industry: string;
  accountType: string;
  accountStatus: string;
  companyEmailVerified: boolean;
  onboardingCompleted: boolean;
  verificationStatus: string;
  createdAt: string;
  updatedAt: string;
  nextAction: string | null;
}

interface BrandsDirectoryViewProps {
  items: BrandDirectoryItem[];
  total: number;
  page: number;
  limit: number;
  initialFilters: {
    q: string;
    accountStatus: string;
    verificationStatus: string;
    emailVerified: string;
    onboarding: string;
  };
}

export function BrandsDirectoryView({
  items,
  total,
  page,
  limit,
  initialFilters,
}: BrandsDirectoryViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [q, setQ] = useState(initialFilters.q);
  const [accountStatus, setAccountStatus] = useState(initialFilters.accountStatus);
  const [verificationStatus, setVerificationStatus] = useState(initialFilters.verificationStatus);
  const [emailVerified, setEmailVerified] = useState(initialFilters.emailVerified);
  const [onboarding, setOnboarding] = useState(initialFilters.onboarding);

  const applyFilters = (nextPage = 1) => {
    const params = new URLSearchParams(searchParams.toString());
    const setOrDel = (k: string, v: string) => {
      if (v.trim()) params.set(k, v.trim());
      else params.delete(k);
    };
    setOrDel('q', q);
    setOrDel('accountStatus', accountStatus);
    setOrDel('verificationStatus', verificationStatus);
    setOrDel('emailVerified', emailVerified);
    setOrDel('onboarding', onboarding);
    params.set('page', String(nextPage));
    router.push(`/brands?${params.toString()}`);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    applyFilters(1);
  };

  const handleReset = () => {
    setQ('');
    setAccountStatus('');
    setVerificationStatus('');
    setEmailVerified('');
    setOnboarding('');
    router.push('/brands');
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSubmit}
        className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2 lg:grid-cols-6"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search company, brand, website, ID…"
          className="rounded-lg border px-3 py-2 text-sm outline-none lg:col-span-2"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        />

        <select
          value={accountStatus}
          onChange={(e) => setAccountStatus(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Account Statuses</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="RESTRICTED">RESTRICTED</option>
          <option value="SUSPENDED">SUSPENDED</option>
        </select>

        <select
          value={verificationStatus}
          onChange={(e) => setVerificationStatus(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Verifications</option>
          <option value="PENDING">PENDING</option>
          <option value="UNDER_REVIEW">UNDER_REVIEW</option>
          <option value="VERIFIED">VERIFIED</option>
          <option value="REJECTED">REJECTED</option>
        </select>

        <select
          value={emailVerified}
          onChange={(e) => setEmailVerified(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">Email Verified: Any</option>
          <option value="true">Verified</option>
          <option value="false">Unverified</option>
        </select>

        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-500"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Reset
          </button>
        </div>
      </form>

      <div
        className="rounded-2xl border overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {items.length === 0 ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            No brands matched your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Company / Brand</th>
                  <th className="px-4 py-3 font-medium">Industry</th>
                  <th className="px-4 py-3 font-medium">Account</th>
                  <th className="px-4 py-3 font-medium">Verification</th>
                  <th className="px-4 py-3 font-medium">Onboarding</th>
                  <th className="px-4 py-3 font-medium">Next Action</th>
                  <th className="px-4 py-3 font-medium text-right">Details</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.userId} className="border-b last:border-0 hover:bg-white/5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-4 py-3">
                      <Link href={`/brands/${item.userId}`} className="font-semibold text-violet-300 hover:underline">
                        {item.companyName}
                      </Link>
                      <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {item.brandName || item.website || item.userId}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">{item.industry}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          item.accountStatus === 'ACTIVE'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : item.accountStatus === 'RESTRICTED'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {item.accountStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">{item.verificationStatus}</td>
                    <td className="px-4 py-3 text-xs">
                      {item.onboardingCompleted ? 'Complete' : 'Incomplete'} ·{' '}
                      {item.companyEmailVerified ? 'Email OK' : 'Email Pending'}
                    </td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {item.nextAction ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/brands/${item.userId}`}
                        className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:bg-white/10"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span>
          Showing page {page} of {totalPages} ({total} total brands)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => applyFilters(page - 1)}
            className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => applyFilters(page + 1)}
            className="rounded-lg border px-3 py-1.5 disabled:opacity-40"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
