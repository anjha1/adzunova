'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';

export interface CreatorDirectoryItem {
  userId: string;
  displayName: string;
  handle: string | null;
  category: string;
  country: string;
  accountStatus: string;
  profileStatus: string;
  storefrontVisibility: string | null;
  connectedPlatforms: string[];
  lastSyncAt: string | null;
  activeBookingsCount: number;
  createdAt: string;
}

interface CreatorsDirectoryViewProps {
  items: CreatorDirectoryItem[];
  total: number;
  page: number;
  limit: number;
  initialFilters: {
    q: string;
    accountStatus: string;
    profileStatus: string;
    category: string;
    platform: string;
  };
}

export function CreatorsDirectoryView({
  items,
  total,
  page,
  limit,
  initialFilters,
}: CreatorsDirectoryViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [q, setQ] = useState(initialFilters.q);
  const [accountStatus, setAccountStatus] = useState(initialFilters.accountStatus);
  const [profileStatus, setProfileStatus] = useState(initialFilters.profileStatus);
  const [category, setCategory] = useState(initialFilters.category);
  const [platform, setPlatform] = useState(initialFilters.platform);

  const applyFilters = (nextPage = 1) => {
    const params = new URLSearchParams(searchParams.toString());
    const setOrDel = (k: string, v: string) => {
      if (v.trim()) params.set(k, v.trim());
      else params.delete(k);
    };
    setOrDel('q', q);
    setOrDel('accountStatus', accountStatus);
    setOrDel('profileStatus', profileStatus);
    setOrDel('category', category);
    setOrDel('platform', platform);
    params.set('page', String(nextPage));
    router.push(`/creators?${params.toString()}`);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    applyFilters(1);
  };

  const handleReset = () => {
    setQ('');
    setAccountStatus('');
    setProfileStatus('');
    setCategory('');
    setPlatform('');
    router.push('/creators');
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
          placeholder="Search name, handle, category, ID…"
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
          value={profileStatus}
          onChange={(e) => setProfileStatus(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Profile Statuses</option>
          <option value="UNDER_REVIEW">UNDER_REVIEW</option>
          <option value="APPROVED">APPROVED</option>
          <option value="CHANGES_REQUESTED">CHANGES_REQUESTED</option>
          <option value="HIDDEN">HIDDEN</option>
        </select>

        <select
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All Platforms</option>
          <option value="INSTAGRAM">Instagram</option>
          <option value="YOUTUBE">YouTube</option>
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
            No creators matched your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Creator</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Account / Profile</th>
                  <th className="px-4 py-3 font-medium">Connected Platforms</th>
                  <th className="px-4 py-3 font-medium">Active Bookings</th>
                  <th className="px-4 py-3 font-medium text-right">Details</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.userId} className="border-b last:border-0 hover:bg-white/5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-4 py-3">
                      <Link href={`/creators/${item.userId}`} className="font-semibold text-violet-300 hover:underline">
                        {item.displayName}
                      </Link>
                      <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {item.handle ? `@${item.handle}` : item.userId} · {item.country}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">{item.category}</td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={`mr-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          item.accountStatus === 'ACTIVE'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {item.accountStatus}
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>{item.profileStatus}</span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {item.connectedPlatforms.length > 0 ? item.connectedPlatforms.join(', ') : 'None'}
                      {item.lastSyncAt && (
                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          Synced {new Date(item.lastSyncAt).toLocaleDateString()}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {item.activeBookingsCount > 0 ? (
                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                          {item.activeBookingsCount} active
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-secondary)' }}>0</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/creators/${item.userId}`}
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

      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span>
          Showing page {page} of {totalPages} ({total} total creators)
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
