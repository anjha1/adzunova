import Link from 'next/link';
import { Suspense } from 'react';
import { callAdminApi } from '@/lib/admin-api-client';
import { requireServerAdminContext } from '@/lib/server-auth';
import { AdminPortalShell } from '@/components/admin-portal-shell';
import { CreatorsDirectoryView, type CreatorDirectoryItem } from '@/components/creators-directory-view';

interface CreatorsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? '' : v ?? '';
}

async function CreatorsPageContent({ searchParams }: CreatorsPageProps) {
  const context = await requireServerAdminContext();
  const sp = await searchParams;

  if (!context.permissions.includes('creators:read')) {
    return (
      <AdminPortalShell
        context={context}
        breadcrumbs={[{ label: 'Creators' }]}
        title="Access Denied"
        subtitle="Your role does not include creators:read permission."
      >
        <div
          className="rounded-2xl border p-6 text-sm text-rose-300"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          You do not have permission to view the Creator Directory.
        </div>
      </AdminPortalShell>
    );
  }

  const q = getStr(sp.q);
  const accountStatus = getStr(sp.accountStatus);
  const profileStatus = getStr(sp.profileStatus);
  const category = getStr(sp.category);
  const platform = getStr(sp.platform);
  const page = Math.max(1, Number(getStr(sp.page) || '1') || 1);
  const limit = 20;

  const res = await callAdminApi<{
    items: CreatorDirectoryItem[];
    total: number;
    page: number;
    limit: number;
  }>('/internal/ops/creators', {
    method: 'POST',
    body: {
      sessionToken: context.sessionToken,
      q: q || undefined,
      accountStatus: accountStatus || undefined,
      profileStatus: profileStatus || undefined,
      category: category || undefined,
      platform: platform || undefined,
      page,
      limit,
    },
  });

  const ok = res.status === 200 && res.data !== null;
  const data = ok && res.data ? res.data : { items: [], total: 0, page, limit };

  return (
    <AdminPortalShell
      context={context}
      breadcrumbs={[{ label: 'Creators' }]}
      title="Creator Management"
      subtitle="Searchable directory of creators, connected social accounts, storefront status, and active bookings."
      headerActions={
        <Link
          href="/verification?entityType=CREATOR"
          className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          Open Verification Queue →
        </Link>
      }
    >
      {!ok && (
        <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          Failed to load creators directory.
        </div>
      )}
      <CreatorsDirectoryView
        items={data.items}
        total={data.total}
        page={data.page}
        limit={data.limit}
        initialFilters={{ q, accountStatus, profileStatus, category, platform }}
      />
    </AdminPortalShell>
  );
}

export default function CreatorsPage(props: CreatorsPageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[280px] items-center justify-center rounded-2xl border p-8 text-sm opacity-70" style={{ borderColor: "var(--border-subtle)" }}>
          Loading Creators…
        </div>
      }
    >
      <CreatorsPageContent {...props} />
    </Suspense>
  );
}
