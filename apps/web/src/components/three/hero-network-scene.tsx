'use client';

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { useTheme } from '@/components/theme/theme-provider';
import { usePrefersReducedMotion, useIsMobile } from '@/hooks/use-media-query';

interface CreatorCardData {
  id: string;
  name: string;
  niche: string;
  reach: string;
  engagement: string;
  rate: string;
}

const SAMPLE_CREATORS: CreatorCardData[] = [
  {
    id: '1',
    name: 'Maya Chen',
    niche: 'Tech & Lifestyle',
    reach: '840K Subs',
    engagement: '5.8% Eng.',
    rate: '₹80K Base',
  },
  {
    id: '2',
    name: 'Jordan Fields',
    niche: 'Software & Dev',
    reach: '420K Subs',
    engagement: '6.4% Eng.',
    rate: '₹1.1L Base',
  },
  {
    id: '3',
    name: 'Elena Rostova',
    niche: 'AI & Creative',
    reach: '620K Follows',
    engagement: '7.1% Eng.',
    rate: '₹65K Base',
  },
  {
    id: '4',
    name: 'Marcus Vance',
    niche: 'Longform Reviews',
    reach: '1.2M Subs',
    engagement: '5.1% Eng.',
    rate: '₹1.4L Base',
  },
];

const DRAG_DISTANCE_THRESHOLD_PX = 5;
const TAP_DURATION_THRESHOLD_MS = 250;

export function HeroNetworkScene() {
  const [activeFlipped, setActiveFlipped] = useState<string | null>(null);
  const [orbitAngle, setOrbitAngle] = useState(0);
  const [logoError, setLogoError] = useState(false);

  const isDraggingRef = useRef(false);
  const dragMovedRef = useRef(false);
  const pointerDownTimeRef = useRef(0);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startAngleRef = useRef(0);
  const pressedCardIdRef = useRef<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const isMobile = useIsMobile();

  // Pointer-based drag vs tap detection with pointer capture
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement | null;
    const cardBtn = targetEl?.closest?.('[data-roster-card-id]') as HTMLElement | null;
    pressedCardIdRef.current = cardBtn?.getAttribute('data-roster-card-id') ?? null;

    isDraggingRef.current = true;
    dragMovedRef.current = false;
    pointerDownTimeRef.current = performance.now();
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startAngleRef.current = orbitAngle;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if synthetic event
    }
  };

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;
    if (Math.hypot(dx, dy) > DRAG_DISTANCE_THRESHOLD_PX) {
      dragMovedRef.current = true;
    }
    if (dragMovedRef.current) {
      // 1px delta = 0.008 radians
      setOrbitAngle(startAngleRef.current + dx * 0.008);
    }
  }, []);

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const elapsed = performance.now() - pointerDownTimeRef.current;
    const isTap = !dragMovedRef.current && elapsed <= TAP_DURATION_THRESHOLD_MS;

    if (isTap) {
      const cardId = pressedCardIdRef.current;
      if (cardId) {
        setActiveFlipped((prev) => (prev === cardId ? null : cardId));
      } else {
        // Tapped outside cards -> close any flipped card
        setActiveFlipped(null);
      }
    }
    pressedCardIdRef.current = null;
  };

  // Continuous auto rotation; pauses when dragging, flipped, or reduced motion
  useEffect(() => {
    if (reducedMotion || activeFlipped !== null) return;
    let animId: number;
    function autoRotate() {
      if (!isDraggingRef.current) {
        setOrbitAngle((prev) => prev + 0.003);
      }
      animId = requestAnimationFrame(autoRotate);
    }
    animId = requestAnimationFrame(autoRotate);
    return () => cancelAnimationFrame(animId);
  }, [reducedMotion, activeFlipped]);

  // Background dashed elliptical orbit rings (orb itself is HTML/CSS for crisp retina logo)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let isDestroyed = false;

    function resize() {
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }
    }

    function drawRings() {
      if (isDestroyed || !ctx || !canvas) return;
      resize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;

      ctx.save();
      ctx.translate(cx, cy);

      // Outer orbit guide
      ctx.beginPath();
      ctx.ellipse(0, 0, isMobile ? 130 : 155, isMobile ? 80 : 95, 0, 0, Math.PI * 2);
      ctx.strokeStyle = resolvedTheme === 'dark' ? 'rgba(99, 102, 241, 0.35)' : 'rgba(79, 70, 229, 0.2)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.stroke();

      // Inner faint ring
      ctx.beginPath();
      ctx.ellipse(0, 0, isMobile ? 85 : 100, isMobile ? 50 : 60, 0, 0, Math.PI * 2);
      ctx.strokeStyle = resolvedTheme === 'dark' ? 'rgba(99, 102, 241, 0.15)' : 'rgba(79, 70, 229, 0.1)';
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    drawRings();
    window.addEventListener('resize', drawRings, { passive: true });

    if (!reducedMotion) {
      const loop = () => {
        drawRings();
        animId = requestAnimationFrame(loop);
      };
      animId = requestAnimationFrame(loop);
    }

    return () => {
      isDestroyed = true;
      if (animId) cancelAnimationFrame(animId);
      window.removeEventListener('resize', drawRings);
    };
  }, [resolvedTheme, reducedMotion, isMobile]);

  const displayedCards = isMobile ? SAMPLE_CREATORS.slice(0, 3) : SAMPLE_CREATORS;

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="relative w-full h-full min-h-[290px] max-h-[350px] flex items-center justify-center select-none cursor-grab active:cursor-grabbing touch-none"
      aria-label="Interactive 3D Creator Orbit. Drag to rotate, tap cards to flip."
    >
      {/* Background Orbit Canvas (dashed elliptical rings) */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
      />

      {/* Fixed Center Adzunova Logo Orb (never rotates with orbit) */}
      <div
        aria-hidden="true"
        className={`relative z-30 flex items-center justify-center rounded-full overflow-hidden pointer-events-none select-none ${
          reducedMotion ? '' : 'roster-orb-pulse'
        }`}
        style={{
          width: 'clamp(44px, 6.5vw, 56px)',
          height: 'clamp(44px, 6.5vw, 56px)',
          boxShadow:
            resolvedTheme === 'dark'
              ? '0 0 24px rgba(99, 102, 241, 0.55), 0 0 10px rgba(255, 255, 255, 0.15)'
              : '0 0 18px rgba(99, 102, 241, 0.35), 0 4px 12px rgba(15, 23, 42, 0.18)',
        }}
      >
        {!logoError ? (
          <img
            src="/cropped_circle_image.png"
            alt="ADZUNOVA"
            draggable={false}
            onError={() => setLogoError(true)}
            className="w-full h-full object-cover rounded-full select-none pointer-events-none"
          />
        ) : (
          <span className="w-full h-full flex items-center justify-center bg-slate-900 text-[8px] font-extrabold tracking-tight text-white select-none">
            ADZUNOVA
          </span>
        )}
      </div>

      {/* Orbiting Interactive 3D Flip Cards (3-layer preserve-3d architecture) */}
      <div className="roster-card-wrapper absolute inset-0 flex items-center justify-center pointer-events-none">
        {displayedCards.map((card, idx) => {
          const isFlipped = activeFlipped === card.id;
          const total = displayedCards.length;
          const theta = orbitAngle + (idx / total) * Math.PI * 2;

          const rx = isMobile ? 125 : 155;
          const ry = isMobile ? 75 : 95;
          const x = Math.cos(theta) * rx;
          const y = Math.sin(theta) * ry;

          // Depth sorting and scale for 3D orbital feel
          const depth = Math.sin(theta);
          const scale = isFlipped ? 1.05 : 0.85 + 0.25 * ((depth + 1) / 2);
          const zIndex = isFlipped ? 60 : Math.round((depth + 1) * 20) + 1;
          const zOffset = isFlipped ? 40 : 0;
          const faceOpacity = isFlipped ? 1 : 0.78 + 0.22 * ((depth + 1) / 2);

          return (
            /* Layer 1: orbit-slot — positions the card on the orbit path */
            <div
              key={card.id}
              className="roster-orbit-slot absolute pointer-events-auto"
              style={{
                transform: `translate3d(${x}px, ${y}px, ${zOffset}px) scale(${scale})`,
                zIndex,
              }}
            >
              {/* Layer 2: billboard — keeps card facing viewer; button provides accessible tap/keyboard flip */}
              <button
                type="button"
                data-roster-card-id={card.id}
                aria-pressed={isFlipped}
                aria-label={`${card.name}, ${card.niche}. ${isFlipped ? `Engagement ${card.engagement}, ${card.rate}` : 'Tap to view audited stats'}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    setActiveFlipped((prev) => (prev === card.id ? null : card.id));
                  }
                }}
                className="roster-billboard block w-32 desk:w-36 h-20 rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 text-left"
              >
                {/* Layer 3: flip — ONLY this element rotates 0deg <-> 180deg */}
                <div
                  className="roster-flip"
                  data-flipped={isFlipped ? 'true' : 'false'}
                >
                  {/* Front Face */}
                  <div
                    style={{ opacity: faceOpacity }}
                    className="roster-face roster-face-front rounded-xl border p-2 flex flex-col justify-between shadow-md bg-[var(--color-surface-1)] border-[var(--color-border)] text-[var(--color-fg-primary)] hover:border-brand-500"
                  >
                    <div className="flex items-center justify-between">
                      <div className="w-5 h-5 rounded-full bg-brand-500/20 text-brand-600 dark:text-brand-400 font-bold text-[10px] flex items-center justify-center">
                        {card.name.charAt(0)}
                      </div>
                      <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                        Verified
                      </span>
                    </div>

                    <div>
                      <div className="text-[11px] font-bold truncate leading-tight">
                        {card.name}
                      </div>
                      <div className="text-[9px] text-[var(--color-fg-muted)] truncate">
                        {card.niche}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[9px] pt-1 border-t border-[var(--color-border)]/50">
                      <span className="font-semibold text-[var(--color-fg-secondary)]">{card.reach}</span>
                      <span className="text-brand-600 dark:text-brand-300 font-bold">Tap &rarr;</span>
                    </div>
                  </div>

                  {/* Back Face (pre-rotated 180deg so text reads upright & left-to-right when flipped) */}
                  <div
                    className="roster-face roster-face-back rounded-xl border p-2.5 flex flex-col justify-between shadow-md bg-gradient-to-br from-brand-600 to-brand-800 border-brand-400 text-white text-left"
                  >
                    <div className="flex items-center justify-between text-[9px] font-mono tracking-wide">
                      <span className="font-semibold">AUDITED ✓</span>
                      <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
                        LIVE
                      </span>
                    </div>
                    <div className="text-[11px] font-bold leading-tight">{card.engagement}</div>
                    <div className="text-[9px] opacity-90">{card.rate}</div>
                  </div>
                </div>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
