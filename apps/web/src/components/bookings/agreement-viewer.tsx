'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { AgreementSummary } from './booking-agreement-panel';
import { DEFAULT_CONSENT_TEXT, FirstPartySignModal } from './first-party-sign-modal';

interface OutlineItem {
  id: string;
  label: string;
  match: RegExp;
  page: number;
}

const OUTLINE_DEFS: Array<{ id: string; label: string; match: RegExp }> = [
  { id: 'summary', label: 'Summary', match: /CREATOR.?BRAND COLLABORATION AGREEMENT|KEY TERMS AT A GLANCE/i },
  { id: 'commercial', label: 'Commercial Terms', match: /1\.\s*COMMERCIAL TERMS/i },
  { id: 'terms', label: 'Agreement Terms', match: /2\.\s*USAGE RIGHTS|STANDARD TERMS/i },
  { id: 'brief', label: 'Campaign Brief', match: /SCHEDULE A/i },
  { id: 'signatures', label: 'Signatures', match: /EXECUTION\s*&\s*SIGNATURES|SIGNATURE PAGE/i },
];

function formatIst(input: string | null | undefined): string {
  if (!input) return 'Pending';
  const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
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

function friendlyRef(agreementId: string, createdAt?: string): string {
  const clean = agreementId.replace(/[^0-9a-f]/gi, '');
  const tail = clean.slice(-6) || '1';
  const seq = (parseInt(tail, 16) % 999999) + 1;
  const year = createdAt ? new Date(createdAt).getFullYear() || new Date().getFullYear() : new Date().getFullYear();
  return `AGR-${year}-${String(seq).padStart(6, '0')}`;
}

interface AgreementViewerProps {
  bookingId: string;
  viewerRole: 'BRAND' | 'CREATOR';
  backHref: string;
}

interface PageTextEntry {
  pageNum: number;
  text: string;
}

export function AgreementViewer({ bookingId, viewerRole, backHref }: AgreementViewerProps) {
  const [agreement, setAgreement] = useState<(AgreementSummary & { createdAt?: string }) | null>(null);
  const [versions, setVersions] = useState<Array<{ version: number; templateVersion: string; status: string }>>([]);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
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
  const [templateLegalStatus, setTemplateLegalStatus] = useState<'DRAFT' | 'LEGAL_REVIEW' | 'APPROVED'>('DRAFT');
  const [consentVersion, setConsentVersion] = useState('consent_v1_2026_12');
  const [consentText, setConsentText] = useState(DEFAULT_CONSENT_TEXT);
  const [authorizedSignatory, setAuthorizedSignatory] = useState<string | null>(null);
  const [suggestedSignerName, setSuggestedSignerName] = useState('');
  const [suggestedPlace, setSuggestedPlace] = useState('');
  const [signModalOpen, setSignModalOpen] = useState(false);
  const [esignMessage, setEsignMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // PDF.js state
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState<number>(1);
  const [fitMode, setFitMode] = useState<'width' | 'custom'>('width');
  const [pageTexts, setPageTexts] = useState<PageTextEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedHash, setCopiedHash] = useState(false);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setErrorCode(null);
    setPdfDoc(null);
    setPageTexts([]);

    try {
      // 1. Fetch agreement metadata
      const metaRes = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/agreement`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const metaJson = await metaRes.json().catch(() => ({}));
      if (!metaRes.ok) {
        setErrorMsg(metaJson.detail || metaJson.error || `Unable to load agreement (${metaRes.status})`);
        setErrorCode(metaJson.code || null);
        setLoading(false);
        return;
      }

      const agr = metaJson.agreement ?? null;
      setAgreement(agr);
      setVersions(Array.isArray(metaJson.versions) ? metaJson.versions : []);
      const targetVer = selectedVersion ?? agr?.version ?? null;
      if (selectedVersion === null && agr?.version) {
        setSelectedVersion(agr.version);
      }
      setEsignConfigured(Boolean(metaJson.esignConfigured));
      setFirstPartySigningEnabled(Boolean(metaJson.firstPartySigningEnabled));
      setCanSign(Boolean(metaJson.canSign));
      setSigningReadiness(metaJson.signingReadiness ?? null);
      setTemplateLegalStatus(metaJson.templateLegalStatus ?? 'DRAFT');
      if (metaJson.consentVersion) setConsentVersion(String(metaJson.consentVersion));
      if (metaJson.consentText) setConsentText(String(metaJson.consentText));
      setAuthorizedSignatory(metaJson.authorizedSignatory ?? null);
      setSuggestedSignerName(metaJson.suggestedSignerName ?? '');
      setSuggestedPlace(metaJson.suggestedPlace ?? '');
      setEsignMessage(metaJson.esignMessage ?? null);

      if (!agr || !agr.pdfSha256) {
        setErrorMsg('Agreement PDF has not been generated yet.');
        setErrorCode('AGREEMENT_PDF_NOT_READY');
        setLoading(false);
        return;
      }

      // 2. Fetch PDF bytes through authorized same-origin endpoint (prefer signed PDF once SIGNED)
      const qsParams = new URLSearchParams();
      if (targetVer) qsParams.set('version', String(targetVer));
      if (agr.status === 'SIGNED' && agr.signedPdfSha256 && targetVer === agr.version) {
        qsParams.set('signed', '1');
      }
      const verQs = qsParams.toString() ? `?${qsParams.toString()}` : '';
      const pdfUrl = `/api/bookings/${encodeURIComponent(bookingId)}/agreement/pdf${verQs}`;
      const pdfRes = await fetch(pdfUrl, { cache: 'no-store', credentials: 'include' });
      if (!pdfRes.ok) {
        const errData = await pdfRes.json().catch(() => ({}));
        setErrorMsg(errData.detail || errData.error || `PDF unavailable (${pdfRes.status})`);
        setErrorCode(errData.code || null);
        setLoading(false);
        return;
      }

      const buf = await pdfRes.arrayBuffer();
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = '/workers/pdf.worker.min.mjs';

      const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
      const loadedDoc = await loadingTask.promise;
      setPdfDoc(loadedDoc);
      setNumPages(loadedDoc.numPages);
      setCurrentPage(1);

      // Extract text for outline detection & live search
      const extracted: PageTextEntry[] = [];
      for (let i = 1; i <= loadedDoc.numPages; i++) {
        const p = await loadedDoc.getPage(i);
        const tc = await p.getTextContent();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const text = tc.items.map((it: any) => ('str' in it ? it.str : '')).join(' ');
        extracted.push({ pageNum: i, text });
      }
      setPageTexts(extracted);
    } catch {
      setErrorMsg('Network error loading agreement PDF. Please retry.');
    } finally {
      setLoading(false);
    }
  }, [bookingId, selectedVersion]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Compute effective scale for Fit Width vs Custom Zoom
  const computeEffectiveScale = useCallback(
    (pageViewportWidthAt1: number): number => {
      if (fitMode === 'custom') return scale;
      const hostW = containerRef.current?.clientWidth ?? 720;
      const avail = Math.max(260, hostW - 32);
      const fit = avail / pageViewportWidthAt1;
      // On desktop cap fit-to-width around 1.25 for crisp readability
      return Math.min(1.25, Math.max(0.45, fit));
    },
    [fitMode, scale]
  );

  // Render active page + selectable text layer
  useEffect(() => {
    let cancelled = false;
    async function renderPage() {
      if (!pdfDoc || !canvasRef.current) return;
      const pg = await pdfDoc.getPage(currentPage);
      if (cancelled) return;

      const baseVp = pg.getViewport({ scale: 1 });
      const effScale = computeEffectiveScale(baseVp.width);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = pg.getViewport({ scale: effScale });

      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = `${Math.floor(vp.width)}px`;
      canvas.style.height = `${Math.floor(vp.height)}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;

      // Render selectable text layer
      if (textLayerRef.current && !cancelled) {
        const tl = textLayerRef.current;
        tl.innerHTML = '';
        tl.style.width = `${Math.floor(vp.width)}px`;
        tl.style.height = `${Math.floor(vp.height)}px`;

        const pdfjs = await import('pdfjs-dist');
        const tc = await pg.getTextContent();
        if (typeof pdfjs.TextLayer === 'function') {
          const textLayer = new pdfjs.TextLayer({
            textContentSource: tc,
            container: tl,
            viewport: vp,
          });
          await textLayer.render();
        }
      }
    }
    void renderPage();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, currentPage, computeEffectiveScale]);

  // Re-render on window resize when in fit-width mode
  useEffect(() => {
    if (fitMode !== 'width') return;
    const onResize = () => {
      setScale((s) => s); // trigger re-render via state
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [fitMode]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if (e.key === '/' && !isInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape' && isInput) {
        setSearchQuery('');
        target?.blur();
      } else if (!isInput && (e.key === 'ArrowRight' || e.key === 'PageDown')) {
        setCurrentPage((p) => Math.min(numPages || 1, p + 1));
      } else if (!isInput && (e.key === 'ArrowLeft' || e.key === 'PageUp')) {
        setCurrentPage((p) => Math.max(1, p - 1));
      } else if (!isInput && (e.key === '+' || e.key === '=')) {
        setFitMode('custom');
        setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))));
      } else if (!isInput && e.key === '-') {
        setFitMode('custom');
        setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [numPages]);

  const outlineItems: OutlineItem[] = useMemo(() => {
    return OUTLINE_DEFS.map((def) => {
      const found = pageTexts.find((pt) => def.match.test(pt.text));
      return { ...def, page: found?.pageNum ?? 1 };
    });
  }, [pageTexts]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return pageTexts.filter((pt) => pt.text.toLowerCase().includes(q)).map((pt) => pt.pageNum);
  }, [searchQuery, pageTexts]);

  const handleRegenerate = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/agreement`, {
        method: 'PUT',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to regenerate agreement PDF');
        return;
      }
      await loadAll();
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
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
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
      await loadAll();
    } catch {
      setErrorMsg('Network error finalizing signed PDF');
    } finally {
      setBusy(false);
    }
  };

  const agrRef = agreement ? friendlyRef(agreement.agreementId, agreement.createdAt) : 'Agreement';
  const viewerSigned =
    viewerRole === 'BRAND' ? Boolean(agreement?.brandSignedAt) : Boolean(agreement?.creatorSignedAt);
  const counterpartySigned =
    viewerRole === 'BRAND' ? Boolean(agreement?.creatorSignedAt) : Boolean(agreement?.brandSignedAt);
  const bothSigned = Boolean(agreement?.brandSignedAt && agreement?.creatorSignedAt);
  const isApproved = templateLegalStatus === 'APPROVED';
  const canSignNow = canSign || (isApproved && esignConfigured);
  const needsReissue = Boolean(signingReadiness?.needsReissue && agreement?.status === 'PENDING_SIGNATURES');

  let statusLabel = 'Draft · Not for Signature';
  if (agreement?.status === 'SIGNED' && agreement.brandSignedAt && agreement.creatorSignedAt) {
    statusLabel = 'Signed';
  } else if (agreement?.status === 'EXPIRED') {
    statusLabel = 'Expired';
  } else if (agreement?.status === 'PENDING_SIGNATURES') {
    if (bothSigned && !agreement.signedPdfSha256) statusLabel = 'Finalizing Signed PDF';
    else if (viewerSigned && !counterpartySigned) statusLabel = 'Waiting for the other signer';
    else if (canSignNow) statusLabel = 'Ready to sign';
    else if (needsReissue) statusLabel = 'Legacy Draft · Reissue Required';
    else if (!esignConfigured) statusLabel = 'E-sign is currently unavailable';
    else statusLabel = 'Draft · Not for Signature';
  }

  const downloadUrl = `/api/bookings/${encodeURIComponent(bookingId)}/agreement/pdf?${
    selectedVersion ? `version=${selectedVersion}&` : ''
  }${agreement?.status === 'SIGNED' && agreement?.signedPdfSha256 ? 'signed=1&' : ''}download=1`;

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      {/* Top Toolbar */}
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            href={backHref}
            className="px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            ← Back
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold truncate">{agrRef}</span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                {statusLabel}
              </span>
              {agreement && (
                versions.length > 1 ? (
                  <select
                    aria-label="Select agreement version"
                    value={selectedVersion ?? agreement.version}
                    onChange={(e) => setSelectedVersion(Number(e.target.value))}
                    className="px-2 py-0.5 rounded-md border border-border bg-background text-[11px] font-mono"
                  >
                    {versions.map((v) => (
                      <option key={v.version} value={v.version}>
                        {`v${v.version} · ${v.templateVersion}`}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[11px] text-muted-foreground font-mono">
                    {`v${agreement.version} · ${agreement.templateVersion}`}
                  </span>
                )
              )}
            </div>
          </div>
        </div>

        {/* Controls: Page Nav, Zoom, Search, Download */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {numPages > 0 && (
            <>
              <div className="flex items-center border border-border rounded-lg bg-background overflow-hidden">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-2 py-1 text-xs font-semibold hover:bg-muted disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  aria-label="Previous page"
                >
                  ‹
                </button>
                <span className="px-2 text-xs font-medium tabular-nums">
                  {`${currentPage} / ${numPages}`}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= numPages}
                  onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                  className="px-2 py-1 text-xs font-semibold hover:bg-muted disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  aria-label="Next page"
                >
                  ›
                </button>
              </div>

              <div className="hidden sm:flex items-center border border-border rounded-lg bg-background overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setFitMode('custom');
                    setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))));
                  }}
                  className="px-2 py-1 text-xs font-semibold hover:bg-muted"
                  aria-label="Zoom out"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => setFitMode(fitMode === 'width' ? 'custom' : 'width')}
                  className="px-2 py-1 text-xs font-medium hover:bg-muted"
                  title="Toggle Fit Width / Custom Zoom"
                >
                  {fitMode === 'width' ? 'Fit' : `${Math.round(scale * 100)}%`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode('custom');
                    setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))));
                  }}
                  className="px-2 py-1 text-xs font-semibold hover:bg-muted"
                  aria-label="Zoom in"
                >
                  +
                </button>
              </div>

              <div className="relative flex items-center">
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchQuery(val);
                    const q = val.trim().toLowerCase();
                    if (q) {
                      const hit = pageTexts.find((pt) => pt.text.toLowerCase().includes(q));
                      if (hit) setCurrentPage(hit.pageNum);
                    }
                  }}
                  placeholder="Search (/)"
                  aria-label="Search agreement text"
                  className="w-28 sm:w-40 px-2.5 py-1 rounded-lg border border-border bg-background text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                />
                {searchQuery.trim() && (
                  <span className="ml-1.5 text-[11px] text-muted-foreground tabular-nums">
                    {searchMatches.length > 0 ? `p.${searchMatches.join(',')}` : '0'}
                  </span>
                )}
              </div>
            </>
          )}

          <a
            href={downloadUrl}
            download
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 !text-white text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            Download PDF
          </a>

          <button
            type="button"
            onClick={() => setMobileDetailsOpen((o) => !o)}
            className="lg:hidden px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs font-semibold"
          >
            {mobileDetailsOpen ? 'Hide Details' : 'Details'}
          </button>
        </div>
      </header>

      {/* Main Layout: Outline (Desktop) + Document Canvas + Details Rail */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left Outline (Desktop) */}
        <aside className="hidden lg:block w-52 shrink-0 border-r border-border bg-card/50 p-4 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
            Sections
          </div>
          {outlineItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setCurrentPage(item.page)}
              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between transition ${
                currentPage === item.page
                  ? 'bg-indigo-600/10 text-indigo-700 dark:text-indigo-300 font-semibold'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <span>{item.label}</span>
              <span className="text-[10px] tabular-nums opacity-70">{`p.${item.page}`}</span>
            </button>
          ))}
        </aside>

        {/* Mobile Collapsible Details + Section Jump */}
        {mobileDetailsOpen && (
          <div className="lg:hidden border-b border-border bg-card p-4 space-y-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {outlineItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setCurrentPage(item.page);
                    setMobileDetailsOpen(false);
                  }}
                  className="px-2.5 py-1 rounded-full border border-border bg-background text-[11px] font-medium"
                >
                  {`${item.label} (p.${item.page})`}
                </button>
              ))}
            </div>
            {agreement && (
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-muted-foreground">Brand: </span>
                  <span className="font-semibold">
                    {agreement.brandSignedAt ? formatIst(agreement.brandSignedAt) : 'Pending'}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Creator: </span>
                  <span className="font-semibold">
                    {agreement.creatorSignedAt ? formatIst(agreement.creatorSignedAt) : 'Pending'}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-muted-foreground">Signing Deadline: </span>
                  <span className="font-semibold">{formatIst(agreement.expiresAt)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Document Canvas (keeps white paper page in both light & dark chrome) */}
        <main
          ref={containerRef}
          className="flex-1 overflow-auto bg-muted/60 dark:bg-zinc-900/80 p-3 sm:p-6 flex flex-col items-center"
        >
          {loading ? (
            <div className="w-full max-w-[620px] aspect-[1/1.414] rounded-xl bg-card border border-border animate-pulse flex items-center justify-center text-xs text-muted-foreground">
              Loading agreement document...
            </div>
          ) : errorMsg ? (
            <div className="max-w-md w-full mt-8 p-5 rounded-2xl border border-rose-500/30 bg-card text-center space-y-3">
              <div className="text-sm font-bold text-foreground">Agreement PDF Unavailable</div>
              <p className="text-xs text-muted-foreground">{errorMsg}</p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void loadAll()}
                  className="px-3.5 py-1.5 rounded-lg border border-border bg-background text-xs font-semibold hover:bg-muted"
                >
                  Retry
                </button>
                {(errorCode === 'AGREEMENT_PDF_ENV_MISMATCH' ||
                  errorMsg.includes('403') ||
                  errorMsg.includes('development') ||
                  errorMsg.includes('regenerate')) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRegenerate()}
                    className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 !text-white text-xs font-bold"
                  >
                    {busy ? 'Regenerating...' : 'Regenerate PDF'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="relative bg-white shadow-xl border border-border/60 rounded-sm overflow-hidden">
              <canvas ref={canvasRef} className="block" />
              <div
                ref={textLayerRef}
                className="absolute inset-0 overflow-hidden select-text opacity-25 mix-blend-multiply"
                style={{ color: 'transparent', lineHeight: 1 }}
              />
            </div>
          )}
        </main>

        {/* Right Details Panel (Desktop) */}
        <aside className="hidden lg:flex w-76 shrink-0 border-l border-border bg-card/50 p-4 flex-col gap-4 text-xs">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
              Agreement Details
            </div>
            {agreement ? (
              <div className="space-y-2.5">
                <div className="p-2.5 rounded-xl bg-card border border-border space-y-1">
                  <div className="text-[11px] text-muted-foreground">Reference</div>
                  <div className="font-bold text-foreground">{agrRef}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-card border border-border space-y-1">
                  <div className="text-[11px] text-muted-foreground">Brand Signature</div>
                  <div className="font-semibold">
                    {agreement.brandSignedAt ? formatIst(agreement.brandSignedAt) : 'Pending'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-card border border-border space-y-1">
                  <div className="text-[11px] text-muted-foreground">Creator Signature</div>
                  <div className="font-semibold">
                    {agreement.creatorSignedAt ? formatIst(agreement.creatorSignedAt) : 'Pending'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-card border border-border space-y-1">
                  <div className="text-[11px] text-muted-foreground">Signing Deadline</div>
                  <div className="font-semibold">{formatIst(agreement.expiresAt)}</div>
                </div>
                {agreement.pdfSha256 && (
                  <div className="p-2.5 rounded-xl bg-card border border-border space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-muted-foreground">SHA-256 Fingerprint</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(agreement.pdfSha256!);
                          setCopiedHash(true);
                          setTimeout(() => setCopiedHash(false), 1800);
                        }}
                        className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        {copiedHash ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <div className="font-mono text-[11px] break-all text-muted-foreground">
                      {agreement.pdfSha256.slice(0, 24)}...
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">No metadata available.</p>
            )}
          </div>

          {/* E-Sign & Signed PDF Actions */}
          {agreement?.status === 'PENDING_SIGNATURES' && needsReissue && (
            <div className="pt-2 border-t border-border space-y-2">
              <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px]">
                {signingReadiness?.primaryReason ||
                  'This revision was issued as a draft. Reissue a clean first-party revision to enable typed electronic acceptance.'}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRegenerate()}
                className="w-full px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 !text-white text-xs font-bold"
              >
                {busy ? 'Reissuing...' : 'Reissue for First-Party Signing'}
              </button>
            </div>
          )}

          {agreement?.status === 'PENDING_SIGNATURES' && !needsReissue && !canSignNow && !bothSigned && (
            <div className="pt-2 border-t border-border">
              <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px]">
                {signingReadiness?.primaryReason || esignMessage || 'Draft · Not for signature.'}
              </div>
            </div>
          )}

          {agreement?.status === 'PENDING_SIGNATURES' && canSignNow && !viewerSigned && (
            <div className="pt-2 border-t border-border space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSign()}
                className="w-full px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 !text-white text-xs font-bold"
              >
                Sign Agreement
              </button>
            </div>
          )}

          {agreement?.status === 'PENDING_SIGNATURES' && canSignNow && viewerSigned && !counterpartySigned && (
            <div className="pt-2 border-t border-border">
              <div className="p-2.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium">
                Waiting for the other signer.
              </div>
            </div>
          )}

          {agreement?.status === 'PENDING_SIGNATURES' && bothSigned && !agreement.signedPdfSha256 && (
            <div className="pt-2 border-t border-border space-y-2">
              <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px]">
                Both signatures recorded. Final signed PDF storage is pending.
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRetryFinalPdf()}
                className="w-full px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 !text-white text-xs font-bold"
              >
                {busy ? 'Retrying...' : 'Retry Final Signed PDF'}
              </button>
            </div>
          )}

          {agreement?.signedPdfSha256 && (
            <div className="pt-2 border-t border-border space-y-2">
              <a
                href={`/api/bookings/${encodeURIComponent(bookingId)}/agreement/pdf?signed=1`}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full text-center px-3.5 py-2 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-xs font-semibold"
              >
                View Signed PDF
              </a>
              <a
                href={`/api/bookings/${encodeURIComponent(bookingId)}/agreement/pdf?signed=1&download=1`}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full text-center px-3.5 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold"
              >
                Download Signed PDF
              </a>
            </div>
          )}
        </aside>
      </div>
      {agreement?.pdfSha256 && (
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
            void loadAll();
          }}
        />
      )}
    </div>
  );
}
