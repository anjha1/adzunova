import crypto from 'node:crypto';
import { AppProblemError } from '@adzunova/problem-details';
import { loadPaymentsEnv } from './env';

export interface PanVerificationResult {
  verified: boolean;
  status: 'VERIFIED' | 'FAILED' | 'PENDING';
  provider: string;
  providerRef: string | null;
  detail: string;
}

export interface KycPort {
  readonly providerName: string;
  readonly configured: boolean;
  verifyPan(params: { pan: string; creatorId: string }): Promise<PanVerificationResult>;
}

export interface BankValidationResult {
  verified: boolean;
  status: 'VERIFIED' | 'FAILED' | 'PENDING';
  provider: string;
  providerRef: string | null;
  detail: string;
}

export interface BankValidationPort {
  readonly providerName: string;
  readonly configured: boolean;
  validateBankAccount(params: {
    creatorId: string;
    accountHolderName: string;
    ifsc: string;
    accountNumber: string;
  }): Promise<BankValidationResult>;
}

export interface PayoutDispatchResult {
  outcome: 'SUBMITTED' | 'PENDING' | 'TIMEOUT_UNKNOWN' | 'TERMINAL_FAILED';
  provider: string;
  providerPayoutId: string | null;
  failureReason?: string;
}

export interface PayoutPort {
  readonly providerName: string;
  readonly configured: boolean;
  createPayout(params: {
    withdrawalId: string;
    creatorId: string;
    amountPaise: bigint;
    accountHolderName: string;
    ifsc: string;
    accountNumber: string;
  }): Promise<PayoutDispatchResult>;
}

export class UnconfiguredKycAdapter implements KycPort {
  readonly providerName = 'UNCONFIGURED';
  readonly configured = false;

  async verifyPan(): Promise<PanVerificationResult> {
    throw new AppProblemError({
      status: 503,
      code: 'KYC_NOT_CONFIGURED',
      title: 'KYC Verification Not Configured',
      detail: 'KYC verification not configured.',
    });
  }
}

export class UnconfiguredBankValidationAdapter implements BankValidationPort {
  readonly providerName = 'UNCONFIGURED';
  readonly configured = false;

  async validateBankAccount(): Promise<BankValidationResult> {
    throw new AppProblemError({
      status: 503,
      code: 'BANK_VERIFICATION_NOT_CONFIGURED',
      title: 'Bank Verification Not Configured',
      detail: 'Bank verification not configured.',
    });
  }
}

export class UnconfiguredPayoutAdapter implements PayoutPort {
  readonly providerName = 'UNCONFIGURED';
  readonly configured = false;

  async createPayout(): Promise<PayoutDispatchResult> {
    throw new AppProblemError({
      status: 503,
      code: 'PAYOUT_NOT_CONFIGURED',
      title: 'Payout Provider Not Configured',
      detail: 'Payout provider is not configured or disabled.',
    });
  }
}

export class RazorpayXPayoutAdapter implements BankValidationPort, PayoutPort {
  readonly providerName = 'RAZORPAYX';
  readonly configured = true;

  constructor(
    private readonly creds: { keyId: string; keySecret: string; accountNumber: string },
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private authHeader(): string {
    return `Basic ${Buffer.from(`${this.creds.keyId}:${this.creds.keySecret}`).toString('base64')}`;
  }

  async validateBankAccount(params: {
    creatorId: string;
    accountHolderName: string;
    ifsc: string;
    accountNumber: string;
  }): Promise<BankValidationResult> {
    const res = await this.fetchImpl('https://api.razorpay.com/v1/fund_accounts/validations', {
      method: 'POST',
      headers: {
        Authorization: this.authHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        account_number: this.creds.accountNumber,
        fund_account: {
          account_type: 'bank_account',
          bank_account: {
            name: params.accountHolderName,
            ifsc: params.ifsc,
            account_number: params.accountNumber,
          },
        },
        amount: 100,
        currency: 'INR',
        notes: { creatorId: params.creatorId },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        verified: false,
        status: 'FAILED',
        provider: this.providerName,
        providerRef: null,
        detail: 'Bank account validation failed at provider.',
      };
    }

    const st = String(data.status || 'created');
    return {
      verified: st === 'completed',
      status: st === 'completed' ? 'VERIFIED' : st === 'failed' ? 'FAILED' : 'PENDING',
      provider: this.providerName,
      providerRef: data.id ? String(data.id) : null,
      detail: st === 'completed' ? 'Bank account verified via penny drop.' : `Validation status: ${st}`,
    };
  }

  async createPayout(params: {
    withdrawalId: string;
    creatorId: string;
    amountPaise: bigint;
    accountHolderName: string;
    ifsc: string;
    accountNumber: string;
  }): Promise<PayoutDispatchResult> {
    try {
      const res = await this.fetchImpl('https://api.razorpay.com/v1/payouts', {
        method: 'POST',
        headers: {
          Authorization: this.authHeader(),
          'Content-Type': 'application/json',
          'X-Payout-Idempotency': params.withdrawalId,
        },
        body: JSON.stringify({
          account_number: this.creds.accountNumber,
          amount: Number(params.amountPaise),
          currency: 'INR',
          mode: 'IMPS',
          purpose: 'payout',
          reference_id: params.withdrawalId,
          fund_account: {
            account_type: 'bank_account',
            bank_account: {
              name: params.accountHolderName,
              ifsc: params.ifsc,
              account_number: params.accountNumber,
            },
          },
          notes: { creatorId: params.creatorId, withdrawalId: params.withdrawalId },
        }),
      });

      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status >= 500) {
        return {
          outcome: 'TIMEOUT_UNKNOWN',
          provider: this.providerName,
          providerPayoutId: null,
          failureReason: `Provider HTTP ${res.status}`,
        };
      }
      if (!res.ok) {
        return {
          outcome: 'TERMINAL_FAILED',
          provider: this.providerName,
          providerPayoutId: null,
          failureReason: String((data.error as Record<string, unknown> | undefined)?.description || `HTTP ${res.status}`),
        };
      }

      const pStatus = String(data.status || 'queued');
      return {
        outcome: pStatus === 'rejected' || pStatus === 'cancelled' || pStatus === 'reversed' ? 'TERMINAL_FAILED' : 'SUBMITTED',
        provider: this.providerName,
        providerPayoutId: data.id ? String(data.id) : null,
      };
    } catch (err) {
      return {
        outcome: 'TIMEOUT_UNKNOWN',
        provider: this.providerName,
        providerPayoutId: null,
        failureReason: err instanceof Error ? err.message : 'Network timeout',
      };
    }
  }
}

export function getKycPort(): KycPort {
  const env = loadPaymentsEnv();
  if (!env.kycConfigured) {
    return new UnconfiguredKycAdapter();
  }
  return new UnconfiguredKycAdapter();
}

export function getBankValidationPort(): BankValidationPort {
  const env = loadPaymentsEnv();
  const creds = env.getRazorpayXCredentials();
  if (!creds || env.razorpayMode === 'off') {
    return new UnconfiguredBankValidationAdapter();
  }
  return new RazorpayXPayoutAdapter(creds);
}

export function getPayoutPort(): PayoutPort {
  const env = loadPaymentsEnv();
  const creds = env.getRazorpayXCredentials();
  if (!creds || !env.featurePayments || env.razorpayMode === 'off') {
    return new UnconfiguredPayoutAdapter();
  }
  return new RazorpayXPayoutAdapter(creds);
}

export function verifyRazorpayXWebhookSignature(
  rawBody: string,
  signature: string | null | undefined,
  secret: string | undefined
): boolean {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
