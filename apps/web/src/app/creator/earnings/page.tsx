'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { PageHeader, StatCard, EmptyState } from '@/components/creator/ui';
import { ShellIcon } from '@/components/creator/shell/shell-icons';
import { CreatorFinanceDashboard } from '@/components/finance/creator-finance-dashboard';

interface WalletSummary {
  availablePaise: string;
  pendingPaise: string;
  withdrawalPendingPaise: string;
  paidPaise: string;
  tdsWithheldPaise: string;
  kycConfigured: boolean;
  bankVerificationConfigured: boolean;
  payoutConfigured: boolean;
  bankCoolingOffHours: number;
  firstPayoutHoldHours: number;
  kyc: {
    panStatus: string;
    panMasked: string | null;
    panProvider: string;
    panVerifiedAt: string | null;
  } | null;
  bankAccount: {
    bankAccountId: string;
    version: number;
    accountHolderName: string;
    ifsc: string;
    accountNumberMasked: string;
    validationStatus: string;
    validationProvider: string;
    pennyDropVerifiedAt: string | null;
    coolingOffEndsAt: string;
    coolingOffActive: boolean;
  } | null;
  withdrawals: Array<{
    withdrawalId: string;
    amountPaise: string;
    status: string;
    bankAccountVersion: number;
    failureReason: string | null;
    requestedAt: string;
  }>;
  ledgerLines: Array<{
    entryId: string;
    accountCode: string;
    direction: string;
    amountPaise: string;
    bookingId: string | null;
    createdAt: string;
  }>;
}

function formatPaiseInr(paiseStr: string | undefined): string {
  const raw = paiseStr && /^\d+$/.test(paiseStr) ? BigInt(paiseStr) : BigInt(0);
  const rupees = raw / BigInt(100);
  const rem = raw % BigInt(100);
  const formattedRupees = rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return rem === BigInt(0)
    ? `₹${formattedRupees}`
    : `₹${formattedRupees}.${rem.toString().padStart(2, '0')}`;
}

export default function EarningsPage() {
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [panInput, setPanInput] = useState('');
  const [holderInput, setHolderInput] = useState('');
  const [ifscInput, setIfscInput] = useState('');
  const [acctInput, setAcctInput] = useState('');
  const [withdrawRupees, setWithdrawRupees] = useState('');
  const [stepUpOtp, setStepUpOtp] = useState('');

  const loadWallet = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/creator/wallet', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Failed to load wallet');
      } else {
        setWallet(data as WalletSummary);
      }
    } catch {
      setErrorMsg('Network error loading wallet');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  const handleSubmitPan = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/creator/kyc/pan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pan: panInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'PAN verification failed');
        return;
      }
      setPanInput('');
      setNoticeMsg('PAN verification updated.');
      await loadWallet();
    } catch {
      setErrorMsg('Network error submitting PAN');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/creator/kyc/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountHolderName: holderInput,
          ifsc: ifscInput,
          accountNumber: acctInput,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Bank verification failed');
        return;
      }
      setHolderInput('');
      setIfscInput('');
      setAcctInput('');
      setNoticeMsg('Bank account submitted.');
      await loadWallet();
    } catch {
      setErrorMsg('Network error submitting bank account');
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const parsedRupees = Number(withdrawRupees);
      if (!Number.isFinite(parsedRupees) || parsedRupees <= 0) {
        setErrorMsg('Enter a valid withdrawal amount in INR.');
        return;
      }
      const amountPaise = BigInt(Math.round(parsedRupees * 100)).toString();
      const idempotencyKey = `wd:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;

      const res = await fetch('/api/creator/withdrawals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountPaise,
          idempotencyKey,
          otpCode: stepUpOtp,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || data.error || 'Withdrawal request failed');
        return;
      }
      setWithdrawRupees('');
      setStepUpOtp('');
      setNoticeMsg('Withdrawal request submitted.');
      await loadWallet();
    } catch {
      setErrorMsg('Network error submitting withdrawal');
    } finally {
      setBusy(false);
    }
  };

  const canWithdraw =
    Boolean(wallet?.payoutConfigured) &&
    wallet?.kyc?.panStatus === 'VERIFIED' &&
    wallet?.bankAccount?.validationStatus === 'VERIFIED' &&
    !wallet?.bankAccount?.coolingOffActive;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <PageHeader
        title="Wallet & Payouts"
        description="Track sponsorship earnings, KYC & bank verification, and withdrawal requests."
      />

      {errorMsg && (
        <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs">
          {noticeMsg}
        </div>
      )}

      <Suspense fallback={<div className="text-xs text-muted-foreground">Loading creator finance...</div>}>
        <CreatorFinanceDashboard />
      </Suspense>

      <div className="grid grid-cols-1 desk:grid-cols-4 gap-4">
        <StatCard
          label="Available for Withdrawal"
          value={loading ? '...' : formatPaiseInr(wallet?.availablePaise)}
          subValue="Released to wallet"
          icon={<ShellIcon name="CreditCard" size={16} />}
        />
        <StatCard
          label="Pending Clearances"
          value={loading ? '...' : formatPaiseInr(wallet?.pendingPaise)}
          subValue="In hold period or frozen"
          icon={<ShellIcon name="Clock" size={16} />}
        />
        <StatCard
          label="Withdrawal Pending"
          value={loading ? '...' : formatPaiseInr(wallet?.withdrawalPendingPaise)}
          subValue="Reserved for payout"
          icon={<ShellIcon name="FileText" size={16} />}
        />
        <StatCard
          label="Paid Out"
          value={loading ? '...' : formatPaiseInr(wallet?.paidPaise)}
          subValue="Confirmed disbursed"
          icon={<ShellIcon name="TrendingUp" size={16} />}
        />
      </div>

      {/* KYC & Bank Verification */}
      <div className="grid grid-cols-1 desk:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-card border border-border space-y-3" data-testid="creator-pan-kyc-card">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-foreground">Identity / PAN KYC</h2>
            <span className="text-xs px-2 py-0.5 rounded-full border border-border font-semibold">
              {wallet?.kyc?.panStatus || 'UNVERIFIED'}
            </span>
          </div>
          {wallet?.kyc?.panMasked && (
            <p className="text-xs text-muted-foreground">
              PAN: <span className="font-mono text-foreground">{wallet.kyc.panMasked}</span>
            </p>
          )}
          {!wallet?.kycConfigured && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              KYC verification not configured.
            </p>
          )}
          <form onSubmit={handleSubmitPan} className="flex gap-2">
            <input
              type="text"
              value={panInput}
              onChange={(e) => setPanInput(e.target.value)}
              placeholder="ABCDE1234F"
              className="flex-1 px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
            />
            <button
              type="submit"
              disabled={busy || !wallet?.kycConfigured}
              className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-50"
            >
              Verify PAN
            </button>
          </form>
        </div>

        <div className="p-5 rounded-2xl bg-card border border-border space-y-3" data-testid="creator-bank-card">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-foreground">Bank Account Verification</h2>
            <span className="text-xs px-2 py-0.5 rounded-full border border-border font-semibold">
              {wallet?.bankAccount?.validationStatus || 'UNVERIFIED'}
            </span>
          </div>
          {wallet?.bankAccount && (
            <div className="text-xs text-muted-foreground space-y-1">
              <p>
                Account: <span className="font-mono text-foreground">{wallet.bankAccount.accountNumberMasked}</span> · IFSC:{' '}
                <span className="font-mono text-foreground">{wallet.bankAccount.ifsc}</span> (v{wallet.bankAccount.version})
              </p>
              {wallet.bankAccount.coolingOffActive && (
                <p className="text-amber-700 dark:text-amber-300">
                  Cooling-off active until {new Date(wallet.bankAccount.coolingOffEndsAt).toLocaleString()}
                </p>
              )}
            </div>
          )}
          {!wallet?.bankVerificationConfigured && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Bank verification not configured. Withdrawals remain unavailable.
            </p>
          )}
          <form onSubmit={handleSubmitBank} className="space-y-2">
            <input
              type="text"
              value={holderInput}
              onChange={(e) => setHolderInput(e.target.value)}
              placeholder="Account holder name"
              className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={ifscInput}
                onChange={(e) => setIfscInput(e.target.value)}
                placeholder="IFSC (e.g. HDFC0001234)"
                className="w-1/3 px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
              />
              <input
                type="text"
                value={acctInput}
                onChange={(e) => setAcctInput(e.target.value)}
                placeholder="Bank account number"
                className="flex-1 px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
              />
              <button
                type="submit"
                disabled={busy || !wallet?.bankVerificationConfigured}
                className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-50"
              >
                Verify Bank
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Withdrawal Request */}
      <div className="p-5 rounded-2xl bg-card border border-border space-y-3" data-testid="creator-withdrawal-card">
        <h2 className="text-sm font-bold text-foreground">Request Withdrawal</h2>
        {!canWithdraw && (
          <p className="text-xs text-muted-foreground">
            Withdrawals unavailable until PAN KYC, bank verification, cooling-off, and payout provider configuration are complete.
          </p>
        )}
        <form onSubmit={handleWithdraw} className="flex flex-wrap gap-2">
          <input
            type="number"
            min="500"
            value={withdrawRupees}
            onChange={(e) => setWithdrawRupees(e.target.value)}
            placeholder="Amount in INR (min 500)"
            className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground w-48"
          />
          <input
            type="text"
            maxLength={6}
            value={stepUpOtp}
            onChange={(e) => setStepUpOtp(e.target.value)}
            placeholder="6-digit Step-Up OTP"
            className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground w-44"
          />
          <button
            type="submit"
            disabled={busy || !canWithdraw}
            className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-50"
          >
            Withdraw
          </button>
        </form>
      </div>

      {/* Withdrawals & Ledger Table */}
      <div className="p-5 rounded-2xl bg-card border border-border shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-border">
          <h2 className="text-sm font-bold text-foreground">Transaction Ledger</h2>
          <span className="text-xs text-muted-foreground font-mono">Currency: INR</span>
        </div>

        {!wallet || (wallet.ledgerLines.length === 0 && wallet.withdrawals.length === 0) ? (
          <EmptyState
            icon={<ShellIcon name="CreditCard" size={28} className="text-indigo-600 dark:text-indigo-400" />}
            title="No Transactions Yet"
            description="Completed campaign payouts and account withdrawals will appear in your ledger history."
            actionText="View Deals"
            actionHref="/creator/offers"
          />
        ) : (
          <div className="space-y-4 text-xs">
            {wallet.withdrawals.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-semibold text-foreground">Withdrawals</h3>
                {wallet.withdrawals.map((w) => (
                  <div key={w.withdrawalId} className="p-2.5 rounded-lg border border-border flex justify-between">
                    <span>
                      {w.withdrawalId} · Bank v{w.bankAccountVersion} · {w.status}
                    </span>
                    <span className="font-mono font-semibold">{formatPaiseInr(w.amountPaise)}</span>
                  </div>
                ))}
              </div>
            )}
            {wallet.ledgerLines.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-semibold text-foreground">Immutable Ledger Lines</h3>
                {wallet.ledgerLines.map((l, idx) => (
                  <div key={`${l.entryId}-${idx}`} className="p-2 rounded border border-border flex justify-between">
                    <span>
                      {l.accountCode} ({l.direction}) {l.bookingId ? `· ${l.bookingId}` : ''}
                    </span>
                    <span className="font-mono font-semibold">{formatPaiseInr(l.amountPaise)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
