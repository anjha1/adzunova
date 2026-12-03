import crypto from 'node:crypto';
import { AppProblemError, scrubSecrets } from '@adzunova/problem-details';
import { loadPaymentsEnv, type ValidatedPaymentsEnv } from './env';
import { assertGatewayOperationAllowed } from './razorpay-guard';

export interface RazorpayPaymentResult {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  method: string | null;
}

export interface RazorpayOrderResult {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}

export interface RazorpayTransferResult {
  supported: boolean;
  reason?: string;
  id?: string;
  source?: string;
  recipient?: string;
  amount?: number;
  currency?: string;
  onHold?: boolean;
  status?: string;
  settlementStatus?: string | null;
}

export interface RazorpayRefundResult {
  id: string;
  paymentId: string;
  amount: number;
  currency: string;
  status: 'pending' | 'processed' | 'failed';
}

export interface PaymentGatewayPort {
  createOrder(input: {
    amountPaise: bigint;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<RazorpayOrderResult>;
  fetchOrder(orderId: string): Promise<RazorpayOrderResult>;
  fetchPayment(paymentId: string): Promise<RazorpayPaymentResult>;
  fetchOrdersByReceipt(receipt: string): Promise<RazorpayOrderResult[]>;
  createTransfer(input: {
    paymentId: string;
    linkedAccountId: string;
    amountPaise: bigint;
    currency: string;
    onHold: boolean;
    onHoldUntilUnix?: number;
    notes?: Record<string, string>;
  }): Promise<RazorpayTransferResult>;
  fetchPaymentTransfers(paymentId: string): Promise<RazorpayTransferResult[]>;
  releaseTransferHold(transferId: string): Promise<RazorpayTransferResult>;
  fetchTransfer(transferId: string): Promise<RazorpayTransferResult>;
  createRefund(input: {
    paymentId: string;
    amountPaise: bigint;
    reverseTransfer?: boolean;
    notes?: Record<string, string>;
  }): Promise<RazorpayRefundResult>;
  fetchRefund(refundId: string): Promise<RazorpayRefundResult>;
  fetchPaymentRefunds(paymentId: string): Promise<RazorpayRefundResult[]>;
  verifyCheckoutSignature(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean;
  verifyWebhookSignature(input: { rawBody: string; signature: string }): boolean;
}

export class RazorpayGatewayAdapter implements PaymentGatewayPort {
  private readonly env: ValidatedPaymentsEnv;

  constructor(rawEnv: Record<string, string | undefined> = process.env) {
    this.env = loadPaymentsEnv(rawEnv);
  }

  private getTestCredentials(): { keyId: string; keySecret: string; webhookSecret?: string } {
    if (this.env.razorpayMode !== 'test') {
      throw new AppProblemError({
        status: 503,
        code: 'RAZORPAY_TEST_MODE_REQUIRED',
        title: 'Payment Gateway Disabled',
        detail: `Checkout requires RAZORPAY_MODE=test (current: ${this.env.razorpayMode}).`,
      });
    }
    if (this.env.isLiveKey) {
      throw new AppProblemError({
        status: 403,
        code: 'RAZORPAY_LIVE_KEY_REFUSED',
        title: 'Live Key Refused',
        detail: 'Live Razorpay keys are strictly forbidden on checkout paths.',
      });
    }
    const creds = this.env.getRazorpayCredentials();
    if (!creds || !creds.keyId.startsWith('rzp_test_')) {
      throw new AppProblemError({
        status: 503,
        code: 'RAZORPAY_NOT_CONFIGURED',
        title: 'Razorpay Test Keys Missing',
        detail: 'Valid rzp_test_* credentials are required for test-mode checkout.',
      });
    }
    return creds;
  }

  async createOrder(input: {
    amountPaise: bigint;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<RazorpayOrderResult> {
    await assertGatewayOperationAllowed({
      env: this.env,
      operation: 'PROBE_CREATE_UNPAID_ORDER',
      amountPaise: input.amountPaise,
      callerContext: 'USER_REQUEST',
    });

    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: Number(input.amountPaise),
          currency: input.currency,
          receipt: input.receipt.slice(0, 40),
          notes: input.notes,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        const errObj = data.error as Record<string, unknown> | undefined;
        throw new AppProblemError({
          status: res.status >= 500 ? 502 : 400,
          code: 'RAZORPAY_ORDER_FAILED',
          title: 'Razorpay Order Creation Failed',
          detail: scrubSecrets(String(errObj?.description || 'Failed to create Razorpay order')),
        });
      }

      return {
        id: String(data.id),
        amount: Number(data.amount),
        currency: String(data.currency),
        receipt: String(data.receipt || input.receipt),
        status: String(data.status || 'created'),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchOrder(orderId: string): Promise<RazorpayOrderResult> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers: { Authorization: auth },
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new AppProblemError({
        status: 502,
        code: 'RAZORPAY_FETCH_ORDER_FAILED',
        title: 'Razorpay Order Fetch Failed',
        detail: 'Unable to fetch order status from Razorpay.',
      });
    }
    return {
      id: String(data.id),
      amount: Number(data.amount),
      currency: String(data.currency),
      receipt: String(data.receipt || ''),
      status: String(data.status || ''),
    };
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPaymentResult> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: { Authorization: auth },
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new AppProblemError({
        status: 502,
        code: 'RAZORPAY_FETCH_PAYMENT_FAILED',
        title: 'Razorpay Payment Fetch Failed',
        detail: 'Unable to fetch payment status from Razorpay.',
      });
    }
    return {
      id: String(data.id),
      orderId: String(data.order_id || ''),
      amount: Number(data.amount),
      currency: String(data.currency || 'INR'),
      status: String(data.status || ''),
      captured: Boolean(data.captured),
      method: data.method ? String(data.method) : null,
    };
  }

  async fetchOrdersByReceipt(receipt: string): Promise<RazorpayOrderResult[]> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(
      `https://api.razorpay.com/v1/orders?receipt=${encodeURIComponent(receipt.slice(0, 40))}`,
      {
        method: 'GET',
        headers: { Authorization: auth },
        signal: AbortSignal.timeout(10_000),
      }
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return [];
    }
    const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
    return items.map((item) => ({
      id: String(item.id),
      amount: Number(item.amount),
      currency: String(item.currency),
      receipt: String(item.receipt || ''),
      status: String(item.status || ''),
    }));
  }

  async createTransfer(input: {
    paymentId: string;
    linkedAccountId: string;
    amountPaise: bigint;
    currency: string;
    onHold: boolean;
    onHoldUntilUnix?: number;
    notes?: Record<string, string>;
  }): Promise<RazorpayTransferResult> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(input.paymentId)}/transfers`,
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          transfers: [
            {
              account: input.linkedAccountId,
              amount: Number(input.amountPaise),
              currency: input.currency,
              on_hold: input.onHold ? 1 : 0,
              ...(input.onHoldUntilUnix ? { on_hold_until: input.onHoldUntilUnix } : {}),
              ...(input.notes ? { notes: input.notes } : {}),
            },
          ],
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = data.error as Record<string, unknown> | undefined;
      const desc = scrubSecrets(String(errObj?.description || 'Route transfer unavailable'));
      if (res.status === 400 || res.status === 404) {
        return { supported: false, reason: desc };
      }
      throw new AppProblemError({
        status: res.status >= 500 ? 502 : 400,
        code: 'RAZORPAY_TRANSFER_FAILED',
        title: 'Razorpay Route Transfer Failed',
        detail: desc,
      });
    }

    const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
    const trf = items[0] ?? data;
    return {
      supported: true,
      id: String(trf.id || ''),
      source: String(trf.source || input.paymentId),
      recipient: String(trf.recipient || input.linkedAccountId),
      amount: Number(trf.amount ?? Number(input.amountPaise)),
      currency: String(trf.currency || input.currency),
      onHold: Boolean(trf.on_hold),
      status: String(trf.status || 'pending'),
      settlementStatus: trf.settlement_status ? String(trf.settlement_status) : null,
    };
  }

  async fetchPaymentTransfers(paymentId: string): Promise<RazorpayTransferResult[]> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/transfers`,
      {
        method: 'GET',
        headers: { Authorization: auth },
        signal: AbortSignal.timeout(10_000),
      }
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return [];
    }
    const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
    return items.map((trf) => ({
      supported: true,
      id: String(trf.id || ''),
      source: String(trf.source || paymentId),
      recipient: String(trf.recipient || ''),
      amount: Number(trf.amount ?? 0),
      currency: String(trf.currency || 'INR'),
      onHold: Boolean(trf.on_hold),
      status: String(trf.status || ''),
      settlementStatus: trf.settlement_status ? String(trf.settlement_status) : null,
    }));
  }

  async releaseTransferHold(transferId: string): Promise<RazorpayTransferResult> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(
      `https://api.razorpay.com/v1/transfers/${encodeURIComponent(transferId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ on_hold: false }),
        signal: AbortSignal.timeout(10_000),
      }
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = data.error as Record<string, unknown> | undefined;
      throw new AppProblemError({
        status: res.status >= 500 ? 502 : 400,
        code: 'RAZORPAY_RELEASE_FAILED',
        title: 'Razorpay Hold Release Failed',
        detail: scrubSecrets(String(errObj?.description || 'Failed to release transfer hold.')),
      });
    }
    return {
      supported: true,
      id: String(data.id || transferId),
      source: data.source ? String(data.source) : undefined,
      recipient: data.recipient ? String(data.recipient) : undefined,
      amount: Number(data.amount ?? 0),
      currency: String(data.currency || 'INR'),
      onHold: Boolean(data.on_hold),
      status: String(data.status || 'pending'),
      settlementStatus: data.settlement_status ? String(data.settlement_status) : null,
    };
  }

  async fetchTransfer(transferId: string): Promise<RazorpayTransferResult> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(
      `https://api.razorpay.com/v1/transfers/${encodeURIComponent(transferId)}`,
      {
        method: 'GET',
        headers: { Authorization: auth },
        signal: AbortSignal.timeout(10_000),
      }
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new AppProblemError({
        status: 502,
        code: 'RAZORPAY_FETCH_TRANSFER_FAILED',
        title: 'Razorpay Transfer Fetch Failed',
        detail: 'Unable to fetch transfer status from Razorpay.',
      });
    }
    return {
      supported: true,
      id: String(data.id || transferId),
      source: data.source ? String(data.source) : undefined,
      recipient: data.recipient ? String(data.recipient) : undefined,
      amount: Number(data.amount ?? 0),
      currency: String(data.currency || 'INR'),
      onHold: Boolean(data.on_hold),
      status: String(data.status || ''),
      settlementStatus: data.settlement_status ? String(data.settlement_status) : null,
    };
  }

  async createRefund(input: {
    paymentId: string;
    amountPaise: bigint;
    reverseTransfer?: boolean;
    notes?: Record<string, string>;
  }): Promise<RazorpayRefundResult> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(input.paymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: Number(input.amountPaise),
          speed: 'normal',
          ...(input.reverseTransfer ? { reverse_all: 1 } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = data.error as Record<string, unknown> | undefined;
      throw new AppProblemError({
        status: res.status >= 500 ? 502 : 400,
        code: 'RAZORPAY_REFUND_FAILED',
        title: 'Razorpay Refund Failed',
        detail: scrubSecrets(String(errObj?.description || 'Failed to initiate Razorpay refund.')),
      });
    }
    return {
      id: String(data.id || ''),
      paymentId: String(data.payment_id || input.paymentId),
      amount: Number(data.amount ?? Number(input.amountPaise)),
      currency: String(data.currency || 'INR'),
      status: (String(data.status || 'pending') as 'pending' | 'processed' | 'failed'),
    };
  }

  async fetchRefund(refundId: string): Promise<RazorpayRefundResult> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(
      `https://api.razorpay.com/v1/refunds/${encodeURIComponent(refundId)}`,
      {
        method: 'GET',
        headers: { Authorization: auth },
        signal: AbortSignal.timeout(10_000),
      }
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new AppProblemError({
        status: 502,
        code: 'RAZORPAY_FETCH_REFUND_FAILED',
        title: 'Razorpay Refund Fetch Failed',
        detail: 'Unable to fetch refund status from Razorpay.',
      });
    }
    return {
      id: String(data.id || refundId),
      paymentId: String(data.payment_id || ''),
      amount: Number(data.amount ?? 0),
      currency: String(data.currency || 'INR'),
      status: (String(data.status || 'pending') as 'pending' | 'processed' | 'failed'),
    };
  }

  async fetchPaymentRefunds(paymentId: string): Promise<RazorpayRefundResult[]> {
    const creds = this.getTestCredentials();
    const auth = `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`;
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refunds`,
      {
        method: 'GET',
        headers: { Authorization: auth },
        signal: AbortSignal.timeout(10_000),
      }
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return [];
    const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
    return items.map((r) => ({
      id: String(r.id || ''),
      paymentId: String(r.payment_id || paymentId),
      amount: Number(r.amount ?? 0),
      currency: String(r.currency || 'INR'),
      status: (String(r.status || 'pending') as 'pending' | 'processed' | 'failed'),
    }));
  }

  verifyCheckoutSignature(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean {
    const creds = this.getTestCredentials();
    const expected = crypto
      .createHmac('sha256', creds.keySecret)
      .update(`${input.orderId}|${input.paymentId}`)
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(input.signature.trim(), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  verifyWebhookSignature(input: { rawBody: string; signature: string }): boolean {
    const creds = this.getTestCredentials();
    if (!creds.webhookSecret) {
      throw new AppProblemError({
        status: 503,
        code: 'RAZORPAY_WEBHOOK_NOT_CONFIGURED',
        title: 'Webhook Secret Not Configured',
        detail: 'RAZORPAY_WEBHOOK_SECRET is not configured.',
      });
    }
    const expected = crypto
      .createHmac('sha256', creds.webhookSecret)
      .update(input.rawBody)
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(input.signature.trim(), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}
