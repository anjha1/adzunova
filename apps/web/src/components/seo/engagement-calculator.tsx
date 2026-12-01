'use client';

import React, { useState } from 'react';

export function EngagementCalculator() {
  const [reach, setReach] = useState('25000');
  const [likes, setLikes] = useState('1200');
  const [comments, setComments] = useState('85');
  const [shares, setShares] = useState('140');
  const [budgetInr, setBudgetInr] = useState('15000');

  const r = Math.max(0, Number(reach) || 0);
  const totalEng = Math.max(0, (Number(likes) || 0) + (Number(comments) || 0) + (Number(shares) || 0));
  const fee = Math.max(0, Number(budgetInr) || 0);

  const erPct = r > 0 ? ((totalEng / r) * 100).toFixed(2) : '0.00';
  const cpm = r > 0 ? ((fee / r) * 1000).toFixed(2) : '0.00';
  const cpe = totalEng > 0 ? (fee / totalEng).toFixed(2) : '0.00';

  return (
    <div className="grid grid-cols-1 desk:grid-cols-2 gap-6">
      <div className="p-6 rounded-2xl border border-border bg-card space-y-4">
        <h2 className="text-base font-bold">Campaign Inputs (Runs 100% in Browser)</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-muted-foreground font-medium block">Reach / Views</span>
            <input
              type="number"
              min={0}
              value={reach}
              onChange={(e) => setReach(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background"
            />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground font-medium block">Creator Fee (INR ₹)</span>
            <input
              type="number"
              min={0}
              value={budgetInr}
              onChange={(e) => setBudgetInr(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background"
            />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground font-medium block">Likes</span>
            <input
              type="number"
              min={0}
              value={likes}
              onChange={(e) => setLikes(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background"
            />
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground font-medium block">Comments</span>
            <input
              type="number"
              min={0}
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="text-muted-foreground font-medium block">Shares / Saves</span>
            <input
              type="number"
              min={0}
              value={shares}
              onChange={(e) => setShares(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background"
            />
          </label>
        </div>
      </div>

      <div className="p-6 rounded-2xl border border-border bg-card flex flex-col justify-between gap-4">
        <div className="space-y-4">
          <h2 className="text-base font-bold">Calculated Metrics</h2>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="p-3 rounded-xl bg-muted/50 border border-border">
              <div className="text-[11px] text-muted-foreground">Engagement Rate</div>
              <div className="text-lg font-black text-indigo-600 dark:text-indigo-400 mt-1">{`${erPct}%`}</div>
            </div>
            <div className="p-3 rounded-xl bg-muted/50 border border-border">
              <div className="text-[11px] text-muted-foreground">Est. CPM</div>
              <div className="text-lg font-black mt-1">{`₹${cpm}`}</div>
            </div>
            <div className="p-3 rounded-xl bg-muted/50 border border-border">
              <div className="text-[11px] text-muted-foreground">Est. CPE</div>
              <div className="text-lg font-black mt-1">{`₹${cpe}`}</div>
            </div>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground leading-relaxed border-t border-border pt-3">
          Formula: Engagement Rate = (Likes + Comments + Shares) / Reach × 100. CPM = (Fee / Reach) × 1,000. No inputs
          are transmitted or stored.
        </p>
      </div>
    </div>
  );
}
