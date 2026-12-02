import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadPaymentsEnv } from '../../apps/web/src/lib/payments/env.ts';
import {
  getESignAdapter,
  HttpESignProviderAdapter,
  UnconfiguredESignAdapter,
} from '../../apps/web/src/lib/bookings/esign-port.ts';
import {
  evaluateAgreementSigningReadiness,
  getTemplateApprovalMetadata,
} from '../../apps/web/src/lib/bookings/clause-library.ts';

test('M4 E-Sign Provider Configuration, Adapter, Webhook HMAC, and Draft Gate', async (t) => {
  await t.test('1. Provider off and missing credentials fail closed with clear diagnostics', async () => {
    const offEnv = loadPaymentsEnv({ ESIGN_PROVIDER: 'off' });
    assert.equal(offEnv.esignConfigured, false);
    assert.match(offEnv.esignDiagnosticReason ?? '', /ESIGN_PROVIDER=off/);
    const offAdapter = getESignAdapter({ ESIGN_PROVIDER: 'off' });
    assert.equal(offAdapter instanceof UnconfiguredESignAdapter, true);
    await assert.rejects(
      () =>
        offAdapter.createSigningSession({
          agreementId: 'agr_1',
          bookingId: 'bkg_1',
          version: 1,
          pdfSha256: 'a'.repeat(64),
          signerRole: 'BRAND',
          signerId: 'brand_1',
          signerName: 'Brand One',
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      /ESIGN_PROVIDER=off/
    );

    const missingKeyEnv = loadPaymentsEnv({ ESIGN_PROVIDER: 'leegality', ESIGN_WEBHOOK_SECRET: 'sec' });
    assert.equal(missingKeyEnv.esignConfigured, false);
    assert.match(missingKeyEnv.esignDiagnosticReason ?? '', /ESIGN_API_KEY/);

    const missingSecEnv = loadPaymentsEnv({ ESIGN_PROVIDER: 'digio', ESIGN_API_KEY: 'key' });
    assert.equal(missingSecEnv.esignConfigured, false);
    assert.match(missingSecEnv.esignDiagnosticReason ?? '', /ESIGN_WEBHOOK_SECRET/);
  });

  await t.test('2. Real tpl_v4_2026_11 remains DRAFT and blocks signing; isolated APPROVED fixture allows signing', () => {
    const realMeta = getTemplateApprovalMetadata('tpl_v4_2026_11');
    assert.equal(realMeta.legalStatus, 'DRAFT');
    const draftReadiness = evaluateAgreementSigningReadiness({
      templateApproval: realMeta,
      missingRequiredFields: [],
      esignConfigured: true,
    });
    assert.equal(draftReadiness.allowed, false);
    assert.ok(draftReadiness.reasons.length > 0);

    const isolatedApprovedFixture = {
      templateVersion: 'tpl_test_approved',
      legalStatus: 'APPROVED',
      approvedBy: 'Test Counsel',
      approvedAt: '2026-12-01T00:00:00.000Z',
      approvalRef: 'LEGAL-TEST-001',
    };
    const approvedReadiness = evaluateAgreementSigningReadiness({
      templateApproval: isolatedApprovedFixture,
      missingRequiredFields: [],
      esignConfigured: true,
      clauses: [{ status: 'APPROVED' }],
      decisions: [{ id: 'Q-01', status: 'DECIDED' }],
    });
    assert.equal(approvedReadiness.allowed, true);
    assert.equal(approvedReadiness.reasons.length, 0);
  });

  await t.test('3. HttpESignProviderAdapter creates/reuses session and handles outage cleanly', async () => {
    const adapter = getESignAdapter({
      ESIGN_PROVIDER: 'leegality',
      ESIGN_API_KEY: 'sandbox_api_key_placeholder',
      ESIGN_WEBHOOK_SECRET: 'sandbox_webhook_secret_placeholder',
      ESIGN_BASE_URL: 'https://sandbox.leegality.com/api/v3.0',
    });
    assert.equal(adapter instanceof HttpESignProviderAdapter, true);
    assert.equal(adapter.isConfigured(), true);

    const origFetch = globalThis.fetch;
    try {
      let capturedBody = null;
      globalThis.fetch = async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(
          JSON.stringify({
            data: {
              envelopeId: capturedBody.existingEnvelopeId || 'env_leegality_123',
              signingUrl: 'https://sandbox.leegality.com/sign/session_abc',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      };

      const first = await adapter.createSigningSession({
        agreementId: 'agr_test_1',
        bookingId: 'bkg_test_1',
        version: 4,
        pdfSha256: 'b'.repeat(64),
        signerRole: 'BRAND',
        signerId: 'brand_1',
        signerName: 'GLA University',
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        returnUrl: 'https://adzunova.tech/brand/offers?bookingId=bkg_test_1&esign=returned',
        webhookUrl: 'https://adzunova.tech/api/bookings/agreements/webhook',
      });
      assert.equal(first.envelopeId, 'env_leegality_123');
      assert.equal(first.signingUrl, 'https://sandbox.leegality.com/sign/session_abc');

      const retry = await adapter.createSigningSession({
        agreementId: 'agr_test_1',
        bookingId: 'bkg_test_1',
        version: 4,
        pdfSha256: 'b'.repeat(64),
        signerRole: 'CREATOR',
        signerId: 'creator_1',
        signerName: 'Creator One',
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        existingEnvelopeId: first.envelopeId,
      });
      assert.equal(retry.envelopeId, first.envelopeId);
      assert.equal(capturedBody.existingEnvelopeId, first.envelopeId);

      // Simulate provider outage
      globalThis.fetch = async () => {
        throw new Error('ECONNREFUSED');
      };
      await assert.rejects(
        () =>
          adapter.createSigningSession({
            agreementId: 'agr_test_1',
            bookingId: 'bkg_test_1',
            version: 4,
            pdfSha256: 'b'.repeat(64),
            signerRole: 'BRAND',
            signerId: 'brand_1',
            signerName: 'GLA University',
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
          }),
        /Could not reach LEEGALITY/
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await t.test('4. Webhook HMAC verification accepts valid signatures, rejects tampered, and parses PDFs + declined events', async () => {
    const secret = 'sandbox_webhook_secret_placeholder';
    const adapter = new HttpESignProviderAdapter({
      provider: 'leegality',
      apiKey: 'sandbox_api_key_placeholder',
      webhookSecret: secret,
      baseUrl: 'https://sandbox.leegality.com/api/v3.0',
    });

    const signedPdfBytes = Buffer.from('%PDF-1.4\n%Signed test artifact\n%%EOF');
    const rawBody = JSON.stringify({
      eventType: 'SIGNED',
      callbackId: 'cb_valid_1',
      providerEnvelopeId: 'env_leegality_123',
      agreementId: 'agr_test_1',
      bookingId: 'bkg_test_1',
      version: 4,
      pdfSha256: 'b'.repeat(64),
      signerRole: 'CREATOR',
      signerId: 'creator_1',
      signedAt: '2026-12-02T15:00:00.000Z',
      signedPdfBase64: signedPdfBytes.toString('base64'),
    });
    const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    const verified = await adapter.verifyCallback({
      rawBody,
      headers: { 'x-leegality-signature': validSig },
    });
    assert.equal(verified.eventType, 'SIGNED');
    assert.equal(verified.callbackId, 'cb_valid_1');
    assert.equal(verified.signedPdfBytes?.toString('utf8'), signedPdfBytes.toString('utf8'));

    // Reject tampered signature
    await assert.rejects(
      () =>
        adapter.verifyCallback({
          rawBody,
          headers: { 'x-leegality-signature': '0'.repeat(64) },
        }),
      /HMAC signature verification failed/
    );

    // Declined event
    const declinedBody = JSON.stringify({
      eventType: 'DECLINED',
      callbackId: 'cb_declined_1',
      agreementId: 'agr_test_1',
      bookingId: 'bkg_test_1',
      version: 4,
      pdfSha256: 'b'.repeat(64),
      signerRole: 'BRAND',
      signerId: 'brand_1',
      reason: 'Signer declined terms',
    });
    const declinedSig = crypto.createHmac('sha256', secret).update(declinedBody).digest('base64');
    const declined = await adapter.verifyCallback({
      rawBody: declinedBody,
      headers: { 'x-leegality-signature': declinedSig },
    });
    assert.equal(declined.eventType, 'DECLINED');
    assert.equal(declined.reason, 'Signer declined terms');
  });
});
