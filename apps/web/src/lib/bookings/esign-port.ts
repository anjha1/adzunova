import crypto from 'node:crypto';
import { AppProblemError } from '@adzunova/problem-details';
import { loadPaymentsEnv, type ESignProvider } from '../payments/env';

export interface ESignSessionInput {
  agreementId: string;
  bookingId: string;
  version: number;
  pdfSha256: string;
  signerRole: 'BRAND' | 'CREATOR';
  signerId: string;
  signerName: string;
  expiresAt: string;
  existingEnvelopeId?: string | null;
  returnUrl?: string | null;
  webhookUrl?: string | null;
  pdfBase64?: string | null;
}

export interface ESignSessionResult {
  provider: string;
  envelopeId: string;
  signingUrl: string | null;
  status: 'CREATED' | 'NOT_CONFIGURED';
}

export type ESignCallbackEventType = 'SIGNED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';

export interface VerifiedESignCallback {
  eventType?: ESignCallbackEventType;
  callbackId: string;
  provider: string;
  providerEnvelopeId: string | null;
  agreementId: string;
  bookingId: string;
  version: number;
  pdfSha256: string;
  signerRole: 'BRAND' | 'CREATOR';
  signerId: string;
  evidence: Record<string, unknown>;
  signedPdfBytes?: Buffer | null;
  auditCertificateBytes?: Buffer | null;
  reason?: string | null;
}

export interface ESignPort {
  readonly providerName: string;
  isConfigured(): boolean;
  createSigningSession(input: ESignSessionInput): Promise<ESignSessionResult>;
  verifyCallback(input: {
    rawBody: string;
    headers: Record<string, string | undefined>;
  }): Promise<VerifiedESignCallback>;
}

export class UnconfiguredESignAdapter implements ESignPort {
  public readonly providerName = 'UNCONFIGURED';
  private readonly reason: string;

  constructor(reason = 'E-sign not configured: no approved e-sign provider credentials are set.') {
    this.reason = reason;
  }

  isConfigured(): boolean {
    return false;
  }

  async createSigningSession(): Promise<ESignSessionResult> {
    throw new AppProblemError({
      status: 503,
      code: 'ESIGN_NOT_CONFIGURED',
      title: 'E-sign not configured',
      detail: this.reason,
    });
  }

  async verifyCallback(): Promise<VerifiedESignCallback> {
    throw new AppProblemError({
      status: 503,
      code: 'ESIGN_NOT_CONFIGURED',
      title: 'E-sign not configured',
      detail: this.reason,
    });
  }
}

function timingSafeHexOrBase64Equal(provided: string, secret: string, rawBody: string): boolean {
  const clean = provided.replace(/^sha256=/i, '').trim();
  if (!clean) return false;
  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedB64 = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  for (const candidate of [expectedHex, expectedB64]) {
    const a = Buffer.from(clean, 'utf8');
    const b = Buffer.from(candidate, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}

export class HttpESignProviderAdapter implements ESignPort {
  public readonly providerName: string;
  private readonly provider: Exclude<ESignProvider, 'off' | 'first_party'>;
  private readonly apiKey: string;
  private readonly webhookSecret: string;
  private readonly baseUrl: string;
  private readonly workflowId?: string;

  constructor(cfg: {
    provider: Exclude<ESignProvider, 'off' | 'first_party'>;
    apiKey: string;
    webhookSecret: string;
    baseUrl: string;
    workflowId?: string;
  }) {
    this.provider = cfg.provider;
    this.providerName = cfg.provider.toUpperCase();
    this.apiKey = cfg.apiKey;
    this.webhookSecret = cfg.webhookSecret;
    this.baseUrl = cfg.baseUrl.replace(/\/+$/, '');
    this.workflowId = cfg.workflowId;
  }

  isConfigured(): boolean {
    return true;
  }

  async createSigningSession(input: ESignSessionInput): Promise<ESignSessionResult> {
    const endpoint =
      this.provider === 'leegality'
        ? `${this.baseUrl}/sign/request`
        : this.provider === 'digio'
          ? `${this.baseUrl}/document/uploadpdf`
          : `${this.baseUrl}/envelopes`;

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(this.provider === 'leegality'
        ? { 'x-auth-token': this.apiKey }
        : { authorization: `Bearer ${this.apiKey}` }),
    };

    const payload = {
      provider: this.provider,
      existingEnvelopeId: input.existingEnvelopeId ?? undefined,
      workflowId: this.workflowId ?? undefined,
      reference: `${input.agreementId}:v${input.version}`,
      agreementId: input.agreementId,
      bookingId: input.bookingId,
      version: input.version,
      pdfSha256: input.pdfSha256,
      signer: {
        role: input.signerRole,
        id: input.signerId,
        name: input.signerName,
      },
      expiresAt: input.expiresAt,
      returnUrl: input.returnUrl ?? undefined,
      webhookUrl: input.webhookUrl ?? undefined,
      pdfBase64: input.pdfBase64 ?? undefined,
    };

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new AppProblemError({
        status: 503,
        code: 'ESIGN_PROVIDER_UNAVAILABLE',
        title: 'E-Sign Provider Unavailable',
        detail: `Could not reach ${this.providerName} e-sign service. Please retry shortly.`,
      });
    }

    if (!res.ok) {
      throw new AppProblemError({
        status: res.status >= 500 ? 503 : 502,
        code: 'ESIGN_PROVIDER_ERROR',
        title: 'E-Sign Provider Error',
        detail: `${this.providerName} returned HTTP ${res.status} while creating the signing session.`,
      });
    }

    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const data = (body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;
    const envelopeId = String(
      data.envelopeId ?? data.documentId ?? data.irn ?? input.existingEnvelopeId ?? ''
    );
    const signingUrlRaw = data.signingUrl ?? data.signUrl ?? data.url ?? null;
    const signingUrl = typeof signingUrlRaw === 'string' && signingUrlRaw.length > 0 ? signingUrlRaw : null;

    if (!envelopeId || !signingUrl) {
      throw new AppProblemError({
        status: 502,
        code: 'ESIGN_INVALID_RESPONSE',
        title: 'Invalid E-Sign Provider Response',
        detail: `${this.providerName} did not return a valid envelopeId and signingUrl.`,
      });
    }

    return {
      provider: this.providerName,
      envelopeId,
      signingUrl,
      status: 'CREATED',
    };
  }

  async verifyCallback(input: {
    rawBody: string;
    headers: Record<string, string | undefined>;
  }): Promise<VerifiedESignCallback> {
    const signatureHeader =
      input.headers['x-leegality-signature'] ||
      input.headers['x-digio-signature'] ||
      input.headers['x-docusign-signature-1'] ||
      input.headers['x-esign-signature'] ||
      '';

    if (!timingSafeHexOrBase64Equal(signatureHeader, this.webhookSecret, input.rawBody)) {
      throw new AppProblemError({
        status: 401,
        code: 'ESIGN_WEBHOOK_SIGNATURE_INVALID',
        title: 'Invalid E-Sign Webhook Signature',
        detail: 'Webhook HMAC signature verification failed.',
      });
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(input.rawBody) as Record<string, unknown>;
    } catch {
      throw new AppProblemError({
        status: 400,
        code: 'ESIGN_WEBHOOK_INVALID_JSON',
        title: 'Invalid Webhook Payload',
        detail: 'Webhook body must be valid JSON.',
      });
    }

    const rawEvent = String(parsed.eventType ?? parsed.status ?? 'SIGNED').toUpperCase();
    const eventType: ESignCallbackEventType =
      rawEvent === 'DECLINED'
        ? 'DECLINED'
        : rawEvent === 'CANCELLED' || rawEvent === 'CANCELED'
          ? 'CANCELLED'
          : rawEvent === 'EXPIRED'
            ? 'EXPIRED'
            : 'SIGNED';

    const callbackId = String(parsed.callbackId ?? parsed.eventId ?? '');
    const agreementId = String(parsed.agreementId ?? '');
    const bookingId = String(parsed.bookingId ?? '');
    const version = Number(parsed.version ?? 0);
    const pdfSha256 = String(parsed.pdfSha256 ?? '');
    const signerRole = String(parsed.signerRole ?? '').toUpperCase() as 'BRAND' | 'CREATOR';
    const signerId = String(parsed.signerId ?? '');

    if (
      !callbackId ||
      !agreementId ||
      !bookingId ||
      !Number.isInteger(version) ||
      version < 1 ||
      !pdfSha256 ||
      (signerRole !== 'BRAND' && signerRole !== 'CREATOR') ||
      !signerId
    ) {
      throw new AppProblemError({
        status: 400,
        code: 'ESIGN_WEBHOOK_MISSING_FIELDS',
        title: 'Incomplete Webhook Payload',
        detail: 'Required agreement, version, hash, or signer fields are missing.',
      });
    }

    const signedPdfBytes =
      typeof parsed.signedPdfBase64 === 'string' && parsed.signedPdfBase64.length > 0
        ? Buffer.from(parsed.signedPdfBase64, 'base64')
        : null;
    const auditCertificateBytes =
      typeof parsed.auditCertificateBase64 === 'string' && parsed.auditCertificateBase64.length > 0
        ? Buffer.from(parsed.auditCertificateBase64, 'base64')
        : null;

    return {
      eventType,
      callbackId,
      provider: this.providerName,
      providerEnvelopeId:
        typeof parsed.providerEnvelopeId === 'string' ? parsed.providerEnvelopeId : null,
      agreementId,
      bookingId,
      version,
      pdfSha256,
      signerRole,
      signerId,
      evidence: {
        method: `${this.providerName}_WEBHOOK`,
        eventType,
        signedAt: typeof parsed.signedAt === 'string' ? parsed.signedAt : new Date().toISOString(),
        signatureVerified: true,
      },
      signedPdfBytes,
      auditCertificateBytes,
      reason: typeof parsed.reason === 'string' ? parsed.reason : null,
    };
  }
}

export function getESignAdapter(
  rawEnv: Record<string, string | undefined> = process.env
): ESignPort {
  const env = loadPaymentsEnv(rawEnv);
  if (env.esignProvider === 'first_party') {
    return new UnconfiguredESignAdapter(
      'First-party e-signing is active (ESIGN_PROVIDER=first_party); external provider adapter is not used.'
    );
  }
  const creds = env.getESignCredentials();
  if (!creds) {
    return new UnconfiguredESignAdapter(
      env.esignDiagnosticReason ?? 'E-sign is currently unavailable.'
    );
  }
  return new HttpESignProviderAdapter(creds);
}

/**
 * Resolves the adapter used by the external e-sign webhook endpoint.
 * When ESIGN_PROVIDER=off, new signing actions are paused, but already-issued
 * provider callbacks can still verify HMAC and reconcile against pinned records
 * if ESIGN_WEBHOOK_SECRET remains configured.
 */
export function getESignWebhookAdapter(
  rawEnv: Record<string, string | undefined> = process.env
): ESignPort {
  const env = loadPaymentsEnv(rawEnv);
  if (env.esignProvider !== 'off' && env.esignProvider !== 'first_party') {
    return getESignAdapter(rawEnv);
  }
  if (env.esignProvider === 'off' && rawEnv.ESIGN_WEBHOOK_SECRET) {
    const fallbackProvider =
      rawEnv.ESIGN_WEBHOOK_PROVIDER === 'digio' || rawEnv.ESIGN_WEBHOOK_PROVIDER === 'docusign'
        ? rawEnv.ESIGN_WEBHOOK_PROVIDER
        : 'leegality';
    return new HttpESignProviderAdapter({
      provider: fallbackProvider,
      apiKey: rawEnv.ESIGN_API_KEY || 'webhook-reconcile-only',
      webhookSecret: rawEnv.ESIGN_WEBHOOK_SECRET,
      baseUrl: rawEnv.ESIGN_BASE_URL || 'https://sandbox.leegality.com/api/v3.0',
    });
  }
  return getESignAdapter(rawEnv);
}
