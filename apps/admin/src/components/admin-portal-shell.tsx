'use client';

import { startAuthentication } from '@simplewebauthn/browser';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import type { AuthenticatedAdminContext } from '@/lib/server-auth';

const PortalShellMountedContext = createContext(false);

interface SearchResultItem {
  entityType: 'BRAND' | 'CREATOR' | 'STAFF' | 'BOOKING';
  id: string;
  title: string;
  subtitle: string;
  status: string;
  href: string;
}

interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface AdminPortalShellProps {
  context: AuthenticatedAdminContext;
  breadcrumbs?: BreadcrumbItem[];
  title?: string;
  subtitle?: string;
  headerActions?: ReactNode;
  children: ReactNode;
}

const SIDEBAR_STORAGE_KEY = 'adzunova_admin_sidebar_collapsed';

export function AdminPortalShell({
  context,
  breadcrumbs,
  title,
  subtitle,
  headerActions,
  children,
}: AdminPortalShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isMountedInLayout = useContext(PortalShellMountedContext);

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [stepUpActive, setStepUpActive] = useState(context.session.stepUpActive);
  const [stepUpUntil, setStepUpUntil] = useState(context.session.stepUpUntil);
  const [stepUpBusy, setStepUpBusy] = useState(false);
  const [stepUpMessage, setStepUpMessage] = useState<string | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  // Global search modal state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === 'true') setCollapsed(true);
    } catch {
      // ignore storage failures
    }
  }, []);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
  };

  // Ctrl+K / Cmd+K shortcut for Global Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setSearchResults([]);
      setSearchError(null);
      return;
    }
    setSearchLoading(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/ops/search?q=${encodeURIComponent(q.trim())}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Search failed');
      }
      setSearchResults(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed');
      setSearchResults([]);
    } finally {
      setSearchLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const timer = setTimeout(() => {
      void runSearch(searchQuery);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQuery, searchOpen, runSearch]);

  async function handleStepUp() {
    setStepUpBusy(true);
    setStepUpMessage(null);
    try {
      const optRes = await fetch('/api/auth/webauthn/auth/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'step_up' }),
      });
      if (!optRes.ok) throw new Error('Unable to initiate step-up challenge.');
      const optionsJSON = await optRes.json();
      const assertion = await startAuthentication({ optionsJSON });
      const verifyRes = await fetch('/api/auth/webauthn/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'step_up', response: assertion }),
      });
      const data = await verifyRes.json();
      if (!verifyRes.ok || !data.verified) {
        throw new Error(data.error || 'Step-up verification failed.');
      }
      setStepUpActive(true);
      setStepUpUntil(data.stepUpUntil);
      setStepUpMessage('Step-up granted for 5 minutes.');
    } catch (err) {
      setStepUpMessage(err instanceof Error ? err.message : 'Step-up failed.');
    } finally {
      setStepUpBusy(false);
    }
  }

  async function handleLogout(everywhere: boolean) {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ everywhere }),
    });
    window.location.assign('/login');
  }

  if (isMountedInLayout) {
    return (
      <>
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav
            aria-label="Page Breadcrumb"
            className="mb-3 flex items-center gap-1.5 text-xs"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Link href="/" className="hover:underline">
              Portal
            </Link>
            {breadcrumbs.map((crumb, idx) => (
              <span key={`${crumb.label}-${idx}`} className="flex items-center gap-1.5">
                <span>/</span>
                {crumb.href ? (
                  <Link href={crumb.href} className="hover:underline">
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    {crumb.label}
                  </span>
                )}
              </span>
            ))}
          </nav>
        )}
        {(title || headerActions) && (
          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div>
              {title && <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>}
              {subtitle && (
                <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
                  {subtitle}
                </p>
              )}
            </div>
            {headerActions && <div className="flex flex-wrap items-center gap-2">{headerActions}</div>}
          </div>
        )}
        {children}
      </>
    );
  }

  const isNavItemActive = (href: string) => {
    if (href === '/') return pathname === '/';
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex h-full flex-col">
      <div
        className="flex h-16 items-center justify-between border-b px-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <Link href="/" className="flex items-center gap-2.5 overflow-hidden" onClick={() => setMobileOpen(false)}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-sm font-bold text-white">
            A
          </div>
          {(!collapsed || isMobile) && (
            <div className="truncate">
              <span className="block text-sm font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                Adzunova
              </span>
              <span className="block text-[10px] font-medium uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                Operations
              </span>
            </div>
          )}
        </Link>
        {!isMobile && (
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-md p-1.5 text-xs transition hover:bg-slate-200/70 dark:hover:bg-white/5"
            style={{ color: 'var(--text-secondary)' }}
          >
            {collapsed ? '»' : '«'}
          </button>
        )}
        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1.5 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            ✕
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {context.navGroups.map((group) => (
          <div key={group.group}>
            {(!collapsed || isMobile) && (
              <p
                className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-widest"
                style={{ color: 'var(--text-secondary)' }}
              >
                {group.group}
              </p>
            )}
            <ul className="space-y-1">
              {group.items.map((item) => {
                const active = item.available && isNavItemActive(item.href);
                if (!item.available) {
                  return (
                    <li key={`${group.group}-${item.label}`}>
                      <div
                        className="flex items-center justify-between rounded-lg px-2.5 py-2 text-xs opacity-50"
                        style={{ color: 'var(--text-secondary)' }}
                        title={`${item.label} (Planned)`}
                      >
                        <span className="truncate">{collapsed && !isMobile ? item.label.slice(0, 2) : item.label}</span>
                        {(!collapsed || isMobile) && (
                          <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-slate-700 dark:bg-white/10 dark:text-slate-300">
                            Planned
                          </span>
                        )}
                      </div>
                    </li>
                  );
                }

                return (
                  <li key={`${group.group}-${item.label}`}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                        active
                          ? 'bg-violet-600/15 text-violet-700 ring-1 ring-violet-500/40 dark:bg-violet-600/20 dark:text-violet-300'
                          : 'hover:bg-slate-100 dark:hover:bg-white/5'
                      }`}
                      style={!active ? { color: 'var(--text-primary)' } : undefined}
                      title={item.label}
                    >
                      <span className="truncate">{collapsed && !isMobile ? item.label.slice(0, 2) : item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t p-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <div
          className="rounded-lg border px-2.5 py-2 text-xs"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          {(!collapsed || isMobile) ? (
            <>
              <div className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                {context.staff.displayName}
              </div>
              <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                {context.staff.primaryRole}
              </div>
            </>
          ) : (
            <div className="text-center font-semibold" style={{ color: 'var(--text-primary)' }}>
              {context.staff.displayName.slice(0, 2).toUpperCase()}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <PortalShellMountedContext.Provider value={true}>
    <div className="flex min-h-screen" style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}>
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 border-r transition-all duration-200 md:block ${
          collapsed ? 'w-16' : 'w-64'
        }`}
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="sticky top-0 h-screen">{renderSidebarContent(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside
            className="relative z-10 h-full w-64 border-r"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header
          className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b px-4 sm:px-6"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border px-2.5 py-1.5 text-sm md:hidden"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              aria-label="Open navigation"
            >
              ☰
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs sm:text-sm truncate">
              <Link href="/" className="hover:underline" style={{ color: 'var(--text-secondary)' }}>
                Portal
              </Link>
              {breadcrumbs?.map((crumb, idx) => (
                <span key={`${crumb.label}-${idx}`} className="flex items-center gap-1.5 truncate">
                  <span style={{ color: 'var(--text-secondary)' }}>/</span>
                  {crumb.href ? (
                    <Link href={crumb.href} className="hover:underline truncate" style={{ color: 'var(--text-secondary)' }}>
                      {crumb.label}
                    </Link>
                  ) : (
                    <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      {crumb.label}
                    </span>
                  )}
                </span>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs sm:text-sm transition hover:bg-slate-100 dark:hover:bg-white/5"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <span>Search…</span>
              <kbd className="hidden rounded border border-slate-300 px-1.5 py-0.5 text-[10px] dark:border-white/15 sm:inline">Ctrl K</kbd>
            </button>

            <button
              type="button"
              onClick={handleStepUp}
              disabled={stepUpBusy}
              title={
                stepUpActive && stepUpUntil
                  ? `Step-up active until ${new Date(stepUpUntil).toLocaleTimeString()}`
                  : 'Verify passkey for sensitive actions'
              }
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                stepUpActive
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {stepUpBusy ? 'Verifying…' : stepUpActive ? 'Step-Up Active' : 'Step-Up'}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setAccountMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <span className="hidden sm:inline">{context.staff.displayName}</span>
                <span className="sm:hidden">{context.staff.displayName.slice(0, 2).toUpperCase()}</span>
                <span className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>▼</span>
              </button>

              {accountMenuOpen && (
                <div
                  className="absolute right-0 mt-2 w-60 rounded-xl border p-2 shadow-xl z-40"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="border-b px-3 py-2 mb-1" style={{ borderColor: 'var(--border-subtle)' }}>
                    <p className="text-xs font-semibold truncate">{context.staff.displayName}</p>
                    <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                      {context.staff.email}
                    </p>
                    <p className="mt-1 text-[10px] font-medium uppercase tracking-wider text-violet-400">
                      {context.staff.primaryRole}
                    </p>
                  </div>
                  <Link
                    href="/security"
                    onClick={() => setAccountMenuOpen(false)}
                    className="block rounded-lg px-3 py-2 text-xs hover:bg-slate-100 dark:hover:bg-white/5"
                  >
                    Security Center ({context.passkeyCount} passkeys)
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleLogout(false)}
                    className="block w-full rounded-lg px-3 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-white/5"
                  >
                    Sign Out
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLogout(true)}
                    className="block w-full rounded-lg px-3 py-2 text-left text-xs text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                  >
                    Sign Out Everywhere ({context.activeSessionsCount})
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {stepUpMessage && (
          <div className="border-b border-violet-500/30 bg-violet-500/10 px-6 py-2 text-xs text-violet-200 flex items-center justify-between">
            <span>{stepUpMessage}</span>
            <button type="button" onClick={() => setStepUpMessage(null)} className="text-xs underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Page Header & Body */}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
          {(title || headerActions) && (
            <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
              <div>
                {title && <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>}
                {subtitle && (
                  <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
                    {subtitle}
                  </p>
                )}
              </div>
              {headerActions && <div className="flex flex-wrap items-center gap-2">{headerActions}</div>}
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Global Search Modal */}
      {searchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-20">
          <div
            className="w-full max-w-xl rounded-2xl border shadow-2xl overflow-hidden"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center border-b px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search brands, creators, or portal staff by name, email, handle, or ID…"
                className="w-full bg-transparent text-sm outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="ml-2 rounded px-2 py-1 text-xs"
                style={{ color: 'var(--text-secondary)' }}
              >
                ESC
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {searchLoading && (
                <p className="px-3 py-4 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Searching…
                </p>
              )}
              {searchError && (
                <p className="px-3 py-4 text-center text-xs text-rose-400">{searchError}</p>
              )}
              {!searchLoading && !searchError && searchQuery.trim() && searchResults.length === 0 && (
                <p className="px-3 py-4 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  No permitted records matched &ldquo;{searchQuery.trim()}&rdquo;.
                </p>
              )}
              {!searchQuery.trim() && (
                <p className="px-3 py-4 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Type a brand name, creator handle, staff email, or ID to jump directly to a record.
                </p>
              )}
              {searchResults.map((item) => (
                <button
                  key={`${item.entityType}-${item.id}`}
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    router.push(item.href);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition hover:bg-white/5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-violet-300">
                        {item.entityType}
                      </span>
                      <span className="truncate text-sm font-medium">{item.title}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {item.subtitle}
                    </p>
                  </div>
                  <span className="ml-3 shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[10px] font-medium">
                    {item.status}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
    </PortalShellMountedContext.Provider>
  );
}
