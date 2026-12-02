import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  acceptBooking,
  closePaymentsDb,
  createBookingRequest,
  getActiveAgreementForBooking,
  getBookingById,
  getBookingPaymentSummary,
  getPaymentsMongoDb,
  listAgreementsForBooking,
  recordVerifiedAgreementSignature,
} from '../../packages/payments-db/src/index.ts';
import { closeStorageDb } from '../../packages/storage-db/src/index.ts';
import {
  evaluateAgreementSigningReadiness,
  getTemplateApprovalMetadata,
} from '../../apps/web/src/lib/bookings/clause-library.ts';
import {
  FIRST_PARTY_CONSENT_TEXT,
  FIRST_PARTY_CONSENT_VERSION,
  generateOrGetBookingAgreement,
  initiateAgreementSigning,
  issueAuthorizedAgreementPdfUrl,
  issueReplacementBookingAgreement,
  retryFinalSignedAgreementPdf,
  submitFirstPartyAgreementSignature,
} from '../../apps/web/src/lib/bookings/agreement-service.ts';
import { getESignWebhookAdapter } from '../../apps/web/src/lib/bookings/esign-port.ts';

function createMemoryStorage(options = { failNextPut: false }) {
  const objects = new Map();
  let shouldFailPut = Boolean(options.failNextPut);

  return {
    objects,
    setFailNextPut(val) {
      shouldFailPut = val;
    },
    putPort: {
      async put(bucket, key, body) {
        if (shouldFailPut) {
          shouldFailPut = false;
          throw new Error('Simulated R2 transient outage');
        }
        objects.set(`${bucket}/${key}`, Buffer.from(body));
      },
    },
    readerPort: {
      async presignGet(bucket, key) {
        return `memory://${bucket}/${key}`;
      },
    },
  };
}

async function createIsolatedBooking(suffix) {
  const brandId = `brand_fp_${suffix}`;
  const creatorId = `creator_fp_${suffix}`;
  const created = await createBookingRequest({
    brandId,
    brandName: 'GLA University',
    creatorId,
    creatorName: 'Achhuta Nand Jha',
    itemKind: 'RATE_CARD_ITEM',
    itemKey: `rc_${suffix}`,
    rateCardItemId: `rc_${suffix}`,
    itemTitle: `Instagram Sponsored Reel ${suffix}`,
    pricingType: 'FIXED',
    selectedAddons: [],
    quantity: 1,
    deliveryDate: '2026-12-20',
    brief: 'Admissions Open campaign brief for first-party e-sign test.',
    referenceLinks: [],
    assetIds: [],
    quoteSnapshot: {
      currency: 'INR',
      feeConfigVersion: 'fee_v1_2026_11',
      rateCardItemVersion: 1,
      totalBrandPayable: 322140,
      creatorNetPayout: 247000,
      pricing: {
        baseAmount: 200000,
        addonsTotal: 60000,
        agreedFee: 260000,
        brandPlatformFee: 13000,
        creatorPlatformFee: 13000,
        gstAmount: 49140,
        totalBrandPayable: 322140,
        creatorNetPayout: 247000,
      },
    },
    feeConfigVersion: 'fee_v1_2026_11',
    rateCardItemVersion: 1,
  });
  const booking = await acceptBooking({
    bookingId: created.bookingId,
    creatorId,
  });
  return { booking, brandId, creatorId };
}

async function approveAgreementFixture(agreementId) {
  const db = await getPaymentsMongoDb();
  const doc = await db.collection('pay_agreements').findOne({ agreementId });
  assert.ok(doc, 'Agreement doc must exist');
  const snap = JSON.parse(String(doc.termsSnapshotJson));
  snap.templateApproval = {
    templateVersion: doc.templateVersion,
    clauseLibraryVersion: 'cl_v1_2026_11',
    legalStatus: 'APPROVED',
    approvalRef: 'LEGAL-FIXTURE-2026-12',
    approvedBy: 'Test Legal Counsel',
    approvedAt: '2026-12-01T00:00:00.000Z',
  };
  snap.missingRequiredFields = [];
  snap.clauses = [{ id: 'C-01', status: 'APPROVED' }];
  snap.decisions = [{ id: 'Q-01', status: 'DECIDED' }];
  await db.collection('pay_agreements').updateOne(
    { agreementId },
    { $set: { termsSnapshotJson: JSON.stringify(snap) } }
  );
}

test('First-party typed e-signing end-to-end (ESIGN_PROVIDER=first_party)', async (t) => {
  process.env.ESIGN_PROVIDER = 'first_party';
  delete process.env.ESIGN_API_KEY;
  delete process.env.ESIGN_WEBHOOK_SECRET;
  process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/?replicaSet=rs0';
  process.env.PAYMENTS_MONGODB_DB_NAME = `adzunova_test_first_party_esign_${Date.now()}`;

  await getPaymentsMongoDb();
  const db = await getPaymentsMongoDb();

  t.after(async () => {
    await db.dropDatabase().catch(() => {});
    await closeStorageDb();
    await closePaymentsDb();
  });

  await t.test('1. Legacy v1 draft -> failed reissue keeps v1 active -> reissue v2 -> sign -> payment handoff (no CA approval ref)', async () => {
    const storage = createMemoryStorage();
    const { booking, brandId, creatorId } = await createIsolatedBooking('legacy_reissue');

    // Generate v1 while ESIGN_PROVIDER=off (legacy draft without issuanceMode)
    process.env.ESIGN_PROVIDER = 'off';
    const { agreement: v1 } = await generateOrGetBookingAgreement({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    const v1Sha = v1.pdfSha256;
    assert.equal(v1.version, 1);
    assert.equal(v1.termsSnapshot.issuanceMode, undefined);
    assert.equal(v1.termsSnapshot.templateApproval.legalStatus, 'DRAFT');

    // Switch to ESIGN_PROVIDER=first_party: v1 is still a legacy draft and cannot be signed directly
    process.env.ESIGN_PROVIDER = 'first_party';
    const v1Readiness = evaluateAgreementSigningReadiness({
      templateApproval: getTemplateApprovalMetadata(v1.templateVersion),
      missingRequiredFields: v1.termsSnapshot.missingRequiredFields,
      esignConfigured: true,
      esignProvider: 'first_party',
      issuanceMode: null,
      isAgreementActive: true,
      isExpired: false,
      hasImmutablePdf: true,
    });
    assert.equal(v1Readiness.allowed, false);
    assert.equal(v1Readiness.isLegacyDraft, true);
    assert.equal(v1Readiness.needsReissue, true);
    assert.doesNotMatch(v1Readiness.primaryReason ?? '', /CA|counsel/i);

    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: booking.bookingId,
          actorId: creatorId,
          actorRole: 'CREATOR',
          agreementId: v1.agreementId,
          version: v1.version,
          pdfSha256: v1.pdfSha256,
          agreed: true,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Achhuta Nand Jha',
          place: 'Darbhanga, Bihar',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'AGREEMENT_LEGACY_DRAFT_REISSUE_REQUIRED' && err.status === 409
    );

    // Failed reissue leaves v1 active and accessible
    storage.setFailNextPut(true);
    await assert.rejects(
      () =>
        issueReplacementBookingAgreement({
          bookingId: booking.bookingId,
          actorId: brandId,
          actorRole: 'BRAND',
          reason: 'Reissue for first-party signing',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'AGREEMENT_STORAGE_FAILED' && err.status === 503
    );
    const stillV1 = await getActiveAgreementForBooking(booking.bookingId);
    assert.equal(stillV1.agreementId, v1.agreementId);
    assert.equal(stillV1.status, 'PENDING_SIGNATURES');

    // Successful reissue activates v2 with FIRST_PARTY_TYPED (without fabricating CA approvalRef)
    const v2 = await issueReplacementBookingAgreement({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      reason: 'Reissue for first-party signing',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(v2.version, 2);
    assert.equal(v2.status, 'PENDING_SIGNATURES');
    assert.equal(v2.termsSnapshot.issuanceMode, 'FIRST_PARTY_TYPED');
    assert.equal(v2.termsSnapshot.templateApproval.approvalRef, null);
    assert.notEqual(v2.pdfSha256, v1Sha);

    const history = await listAgreementsForBooking(booking.bookingId);
    assert.equal(history.length, 2);
    const oldV1 = history.find((h) => h.version === 1);
    assert.equal(oldV1.status, 'SUPERSEDED');
    assert.equal(oldV1.pdfSha256, v1Sha);

    // Both Brand and Creator sign v2
    await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      agreementId: v2.agreementId,
      version: v2.version,
      pdfSha256: v2.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Raghav Sharma',
      place: 'Mathura, Uttar Pradesh',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    const signedRes = await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: creatorId,
      actorRole: 'CREATOR',
      agreementId: v2.agreementId,
      version: v2.version,
      pdfSha256: v2.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Achhuta Nand Jha',
      place: 'Darbhanga, Bihar',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(signedRes.agreement.status, 'SIGNED');
    assert.equal(signedRes.bookingStatus, 'SIGNED');
    assert.ok(signedRes.agreement.signedPdfSha256);

    // Hand off to payment: payment summary reflects SIGNED and authorized Brand quote (even with FEATURE_PAYMENTS=false)
    const paySummary = await getBookingPaymentSummary({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
    });
    assert.equal(paySummary.bookingStatus, 'SIGNED');
    assert.equal(paySummary.roleAmountPaise, '32214000');
    assert.equal(paySummary.latestAttempt, null);
  });

  await t.test('2. Do not agree, Brand -> Creator order, duplicate clicks, audit trail, and identical signed PDF', async () => {
    const storage = createMemoryStorage();
    const { booking, brandId, creatorId } = await createIsolatedBooking('order_bc');
    const { agreement } = await generateOrGetBookingAgreement({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });

    const originalKey = agreement.pdfObjectKey;
    const originalSha = agreement.pdfSha256;

    // Unauthorized participant rejected
    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: booking.bookingId,
          actorId: 'intruder_user',
          actorRole: 'CREATOR',
          agreementId: agreement.agreementId,
          version: agreement.version,
          pdfSha256: agreement.pdfSha256,
          agreed: true,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Intruder',
          place: 'Delhi',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'BOOKING_FORBIDDEN' && err.status === 403
    );

    // "Do not agree" rejected without changing state
    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: booking.bookingId,
          actorId: brandId,
          actorRole: 'BRAND',
          agreementId: agreement.agreementId,
          version: agreement.version,
          pdfSha256: agreement.pdfSha256,
          agreed: false,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Raghav Sharma',
          place: 'Mathura, Uttar Pradesh',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'AGREEMENT_CONSENT_REQUIRED' && err.status === 400
    );

    const afterDecline = await getActiveAgreementForBooking(booking.bookingId);
    assert.equal(afterDecline.status, 'PENDING_SIGNATURES');
    assert.equal(afterDecline.brandSignedAt, null);
    assert.equal(afterDecline.creatorSignedAt, null);

    // Brand signs first
    const brandRes = await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      agreementId: agreement.agreementId,
      version: agreement.version,
      pdfSha256: agreement.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Raghav Sharma',
      place: 'Mathura, Uttar Pradesh',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(brandRes.waitingForOtherSigner, true);
    assert.equal(brandRes.duplicate, false);
    assert.equal(brandRes.agreement.status, 'PENDING_SIGNATURES');
    assert.ok(brandRes.agreement.brandSignedAt);
    assert.equal(brandRes.agreement.creatorSignedAt, null);

    // Duplicate click by Brand is safe
    const dupBrand = await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      agreementId: agreement.agreementId,
      version: agreement.version,
      pdfSha256: agreement.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Raghav Sharma',
      place: 'Mathura, Uttar Pradesh',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(dupBrand.duplicate, true);
    assert.equal(dupBrand.waitingForOtherSigner, true);
    assert.equal(dupBrand.agreement.status, 'PENDING_SIGNATURES');

    // Creator ("Achhuta Nand Jha") signs second
    const creatorRes = await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: creatorId,
      actorRole: 'CREATOR',
      agreementId: agreement.agreementId,
      version: agreement.version,
      pdfSha256: agreement.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Achhuta Nand Jha',
      place: 'Darbhanga, Bihar',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(creatorRes.waitingForOtherSigner, false);
    assert.equal(creatorRes.agreement.status, 'SIGNED');
    assert.equal(creatorRes.bookingStatus, 'SIGNED');
    assert.equal(creatorRes.agreement.pdfObjectKey, originalKey);
    assert.equal(creatorRes.agreement.pdfSha256, originalSha);
    assert.ok(creatorRes.agreement.signedPdfObjectKey);
    assert.notEqual(creatorRes.agreement.signedPdfObjectKey, originalKey);
    assert.ok(creatorRes.agreement.signedPdfSha256);
    assert.notEqual(creatorRes.agreement.signedPdfSha256, originalSha);

    // Identical signed PDF downloads for both parties
    const brandDl = await issueAuthorizedAgreementPdfUrl({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      signed: true,
      readerOverride: storage.readerPort,
    });
    const creatorDl = await issueAuthorizedAgreementPdfUrl({
      bookingId: booking.bookingId,
      actorId: creatorId,
      actorRole: 'CREATOR',
      signed: true,
      readerOverride: storage.readerPort,
    });
    assert.equal(brandDl.downloadUrl, creatorDl.downloadUrl);
    assert.equal(brandDl.sha256, creatorDl.sha256);
    assert.equal(brandDl.sha256, creatorRes.agreement.signedPdfSha256);

    const signedBytes = storage.objects.get(`private-vault/${creatorRes.agreement.signedPdfObjectKey}`);
    assert.ok(signedBytes && signedBytes.length > 1000, 'Signed PDF bytes stored');
    assert.equal(
      crypto.createHash('sha256').update(signedBytes).digest('hex'),
      creatorRes.agreement.signedPdfSha256
    );

    // Verify valid separate signed PDF buffer & recorded signature details
    assert.equal(signedBytes.subarray(0, 5).toString('utf8'), '%PDF-');
    assert.equal(creatorRes.agreement.brandSignatureEvidence?.typedName, 'Raghav Sharma');
    assert.equal(creatorRes.agreement.brandSignatureEvidence?.place, 'Mathura, Uttar Pradesh');
    assert.equal(creatorRes.agreement.creatorSignatureEvidence?.typedName, 'Achhuta Nand Jha');
    assert.equal(creatorRes.agreement.creatorSignatureEvidence?.place, 'Darbhanga, Bihar');

    // Audit trail verification
    const audits = await db
      .collection('pay_audit_events')
      .find({ resourceType: 'AGREEMENT', resourceId: agreement.agreementId })
      .toArray();
    const sigAudit = audits.find(
      (a) => a.action === 'AGREEMENT_SIGNATURE_RECORDED' && a.actorRole === 'BRAND'
    );
    assert.ok(sigAudit, 'Brand signature audit entry exists');
    const sigPayload = JSON.parse(String(sigAudit.payloadJson));
    assert.equal(sigPayload.typedName, 'Raghav Sharma');
    assert.equal(sigPayload.place, 'Mathura, Uttar Pradesh');
    assert.equal(sigPayload.consentVersion, FIRST_PARTY_CONSENT_VERSION);
    assert.equal(sigPayload.pdfSha256, originalSha);
    assert.ok(sigPayload.serverTimestamp);

    const creatorAudit = audits.find(
      (a) => a.action === 'AGREEMENT_SIGNATURE_RECORDED' && a.actorRole === 'CREATOR'
    );
    assert.ok(creatorAudit, 'Creator signature audit entry exists');
    const creatorPayload = JSON.parse(String(creatorAudit.payloadJson));
    assert.equal(creatorPayload.typedName, 'Achhuta Nand Jha');
    assert.equal(creatorPayload.place, 'Darbhanga, Bihar');
    assert.equal(creatorPayload.consentVersion, FIRST_PARTY_CONSENT_VERSION);
    assert.equal(creatorPayload.pdfSha256, originalSha);
    assert.ok(creatorPayload.serverTimestamp);
    assert.equal(FIRST_PARTY_CONSENT_TEXT.includes('intend my typed name'), true);
  });

  await t.test('3. Creator -> Brand order and concurrent submissions', async () => {
    const storage = createMemoryStorage();
    const { booking, brandId, creatorId } = await createIsolatedBooking('order_cb');
    const { agreement } = await generateOrGetBookingAgreement({
      bookingId: booking.bookingId,
      actorId: creatorId,
      actorRole: 'CREATOR',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });

    const creatorRes = await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: creatorId,
      actorRole: 'CREATOR',
      agreementId: agreement.agreementId,
      version: agreement.version,
      pdfSha256: agreement.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Achhuta Nand Jha',
      place: 'Darbhanga, Bihar',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(creatorRes.waitingForOtherSigner, true);

    const brandRes = await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      agreementId: agreement.agreementId,
      version: agreement.version,
      pdfSha256: agreement.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Raghav Sharma',
      place: 'Mathura, Uttar Pradesh',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(brandRes.agreement.status, 'SIGNED');
    assert.ok(brandRes.agreement.signedPdfSha256);

    // Concurrent both-party signing on a fresh booking
    const { booking: b2, brandId: br2, creatorId: cr2 } = await createIsolatedBooking('concurrent');
    const { agreement: a2 } = await generateOrGetBookingAgreement({
      bookingId: b2.bookingId,
      actorId: br2,
      actorRole: 'BRAND',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });

    const [r1, r2] = await Promise.all([
      submitFirstPartyAgreementSignature({
        bookingId: b2.bookingId,
        actorId: br2,
        actorRole: 'BRAND',
        agreementId: a2.agreementId,
        version: a2.version,
        pdfSha256: a2.pdfSha256,
        agreed: true,
        consentVersion: FIRST_PARTY_CONSENT_VERSION,
        fullLegalName: 'Raghav Sharma',
        place: 'Mathura, Uttar Pradesh',
        storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
      }),
      submitFirstPartyAgreementSignature({
        bookingId: b2.bookingId,
        actorId: cr2,
        actorRole: 'CREATOR',
        agreementId: a2.agreementId,
        version: a2.version,
        pdfSha256: a2.pdfSha256,
        agreed: true,
        consentVersion: FIRST_PARTY_CONSENT_VERSION,
        fullLegalName: 'Achhuta Nand Jha',
        place: 'Darbhanga, Bihar',
        storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
      }),
    ]);

    assert.ok(r1.agreement.status === 'SIGNED' || r2.agreement.status === 'SIGNED');
    const finalA2 = await getActiveAgreementForBooking(b2.bookingId);
    assert.equal(finalA2.status, 'SIGNED');
    assert.ok(finalA2.signedPdfSha256);
  });

  await t.test('4. Expired and superseded versions are rejected', async () => {
    const storage = createMemoryStorage();
    const { booking, brandId, creatorId } = await createIsolatedBooking('exp_sup');
    const { agreement: v1 } = await generateOrGetBookingAgreement({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });

    // Supersede v1 with v2
    const v2 = await issueReplacementBookingAgreement({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      reason: 'Superseded for test',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });

    // Attempt signing superseded v1
    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: booking.bookingId,
          actorId: creatorId,
          actorRole: 'CREATOR',
          agreementId: v1.agreementId,
          version: v1.version,
          pdfSha256: v1.pdfSha256,
          agreed: true,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Achhuta Nand Jha',
          place: 'Darbhanga, Bihar',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'AGREEMENT_VERSION_MISMATCH' && err.status === 409
    );

    // Expire v2
    await db
      .collection('pay_agreements')
      .updateOne({ agreementId: v2.agreementId }, { $set: { expiresAt: new Date(Date.now() - 60_000) } });

    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: booking.bookingId,
          actorId: creatorId,
          actorRole: 'CREATOR',
          agreementId: v2.agreementId,
          version: v2.version,
          pdfSha256: v2.pdfSha256,
          agreed: true,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Achhuta Nand Jha',
          place: 'Darbhanga, Bihar',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'AGREEMENT_EXPIRED' && err.status === 409
    );
  });

  await t.test('5. PDF storage failure on second signature recovers via retry without re-signing', async () => {
    const storage = createMemoryStorage();
    const { booking, brandId, creatorId } = await createIsolatedBooking('pdf_retry');
    const { agreement } = await generateOrGetBookingAgreement({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });

    // Brand signs cleanly
    await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      agreementId: agreement.agreementId,
      version: agreement.version,
      pdfSha256: agreement.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Raghav Sharma',
      place: 'Mathura, Uttar Pradesh',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });

    // Creator signs while storage fails for final signed PDF
    storage.setFailNextPut(true);
    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: booking.bookingId,
          actorId: creatorId,
          actorRole: 'CREATOR',
          agreementId: agreement.agreementId,
          version: agreement.version,
          pdfSha256: agreement.pdfSha256,
          agreed: true,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Achhuta Nand Jha',
          place: 'Darbhanga, Bihar',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'SIGNED_AGREEMENT_PDF_STORAGE_FAILED' && err.status === 503
    );

    // Both signatures are persisted, status still PENDING_SIGNATURES
    const midAgr = await getActiveAgreementForBooking(booking.bookingId);
    assert.ok(midAgr.brandSignedAt);
    assert.ok(midAgr.creatorSignedAt);
    assert.equal(midAgr.status, 'PENDING_SIGNATURES');
    assert.equal(midAgr.signedPdfObjectKey, null);

    // Retry final signed PDF without re-signing
    const retried = await retryFinalSignedAgreementPdf({
      bookingId: booking.bookingId,
      actorId: creatorId,
      actorRole: 'CREATOR',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(retried.agreement.status, 'SIGNED');
    assert.equal(retried.bookingStatus, 'SIGNED');
    assert.ok(retried.agreement.signedPdfSha256);

    const bAfter = await getBookingById(booking.bookingId);
    assert.equal(bAfter.status, 'SIGNED');
  });

  await t.test('6. ESIGN_PROVIDER modes (off, leegality incomplete, pre-activity env switch, and pinned mismatch)', async () => {
    const storage = createMemoryStorage();
    const { booking, brandId, creatorId } = await createIsolatedBooking('modes');

    // Generate while ESIGN_PROVIDER=leegality (with missing credentials) -> PDF is UNPINNED
    process.env.ESIGN_PROVIDER = 'leegality';
    delete process.env.ESIGN_API_KEY;
    delete process.env.ESIGN_WEBHOOK_SECRET;

    const { agreement } = await generateOrGetBookingAgreement({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(agreement.provider, 'UNPINNED');

    // leegality with missing credentials: external initiate unavailable AND no fallback to first-party
    await assert.rejects(
      () =>
        initiateAgreementSigning({
          bookingId: booking.bookingId,
          actorId: brandId,
          actorRole: 'BRAND',
        }),
      (err) => err.code === 'ESIGN_NOT_CONFIGURED' && err.status === 503
    );
    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: booking.bookingId,
          actorId: brandId,
          actorRole: 'BRAND',
          agreementId: agreement.agreementId,
          version: agreement.version,
          pdfSha256: agreement.pdfSha256,
          agreed: true,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Raghav Sharma',
          place: 'Mathura, Uttar Pradesh',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'ESIGN_PROVIDER_MISMATCH' && err.status === 409
    );

    // ESIGN_PROVIDER=off: rejects new signing actions
    process.env.ESIGN_PROVIDER = 'off';
    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: booking.bookingId,
          actorId: brandId,
          actorRole: 'BRAND',
          agreementId: agreement.agreementId,
          version: agreement.version,
          pdfSha256: agreement.pdfSha256,
          agreed: true,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Raghav Sharma',
          place: 'Mathura, Uttar Pradesh',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'ESIGN_NOT_CONFIGURED' && err.status === 503
    );

    // Env change before signing activity applies immediately: switch to first_party, reissue for first-party, and Brand signs
    process.env.ESIGN_PROVIDER = 'first_party';
    const fpAgreement = await issueReplacementBookingAgreement({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      reason: 'Reissue for first-party signing after env switch',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    const first = await submitFirstPartyAgreementSignature({
      bookingId: booking.bookingId,
      actorId: brandId,
      actorRole: 'BRAND',
      agreementId: fpAgreement.agreementId,
      version: fpAgreement.version,
      pdfSha256: fpAgreement.pdfSha256,
      agreed: true,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      fullLegalName: 'Raghav Sharma',
      place: 'Mathura, Uttar Pradesh',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    assert.equal(first.agreement.provider, 'ADZUNOVA_FIRST_PARTY');

    // Switching to leegality for second signature is blocked (cannot mix providers on one version)
    process.env.ESIGN_PROVIDER = 'leegality';
    process.env.ESIGN_API_KEY = 'test_leegality_key';
    process.env.ESIGN_WEBHOOK_SECRET = 'test_leegality_secret';
    await assert.rejects(
      () =>
        initiateAgreementSigning({
          bookingId: booking.bookingId,
          actorId: creatorId,
          actorRole: 'CREATOR',
        }),
      (err) => err.code === 'ESIGN_PROVIDER_MISMATCH' && err.status === 409
    );

    // Now test reverse pin: agreement pinned to LEEGALITY -> switching to first_party blocked,
    // and switching to off still allows already-issued Leegality callback to reconcile safely.
    const { booking: b2, brandId: br2, creatorId: cr2 } = await createIsolatedBooking('leegality_pin');
    const { agreement: agr2 } = await generateOrGetBookingAgreement({
      bookingId: b2.bookingId,
      actorId: br2,
      actorRole: 'BRAND',
      storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
    });
    await approveAgreementFixture(agr2.agreementId);

    const mockLeegality = {
      providerName: 'LEEGALITY',
      isConfigured: () => true,
      async createSigningSession() {
        return {
          provider: 'LEEGALITY',
          envelopeId: 'env_pin_123',
          signingUrl: 'https://sandbox.leegality.com/sign/env_pin_123',
          status: 'CREATED',
        };
      },
      async verifyCallback() {
        throw new Error('unused');
      },
    };
    await initiateAgreementSigning({
      bookingId: b2.bookingId,
      actorId: br2,
      actorRole: 'BRAND',
      esignOverride: mockLeegality,
    });

    process.env.ESIGN_PROVIDER = 'first_party';
    await assert.rejects(
      () =>
        submitFirstPartyAgreementSignature({
          bookingId: b2.bookingId,
          actorId: cr2,
          actorRole: 'CREATOR',
          agreementId: agr2.agreementId,
          version: agr2.version,
          pdfSha256: agr2.pdfSha256,
          agreed: true,
          consentVersion: FIRST_PARTY_CONSENT_VERSION,
          fullLegalName: 'Achhuta Nand Jha',
          place: 'Darbhanga, Bihar',
          storageOverride: { port: storage.putPort, privateBucket: 'private-vault' },
        }),
      (err) => err.code === 'ESIGN_PROVIDER_MISMATCH' && err.status === 409
    );

    // ESIGN_PROVIDER=off pauses new signing but allows already-issued Leegality webhook callback to reconcile
    process.env.ESIGN_PROVIDER = 'off';
    process.env.ESIGN_WEBHOOK_SECRET = 'test_leegality_secret';
    const webhookAdapter = getESignWebhookAdapter(process.env);
    const cbPayload = JSON.stringify({
      callbackId: `cb_${crypto.randomUUID()}`,
      eventType: 'SIGNED',
      agreementId: agr2.agreementId,
      bookingId: b2.bookingId,
      version: agr2.version,
      pdfSha256: agr2.pdfSha256,
      signerRole: 'CREATOR',
      signerId: cr2,
      providerEnvelopeId: 'env_pin_123',
    });
    const sig = crypto.createHmac('sha256', 'test_leegality_secret').update(cbPayload).digest('hex');
    const verified = await webhookAdapter.verifyCallback({
      rawBody: cbPayload,
      headers: { 'x-esign-signature': sig },
    });
    const reconciled = await recordVerifiedAgreementSignature({
      agreementId: verified.agreementId,
      bookingId: verified.bookingId,
      version: verified.version,
      pdfSha256: verified.pdfSha256,
      signerRole: verified.signerRole,
      signerId: verified.signerId,
      callbackId: verified.callbackId,
      provider: verified.provider,
      providerEnvelopeId: verified.providerEnvelopeId,
      evidence: verified.evidence,
      requireSignedPdfOnCompletion: true,
    });
    assert.ok(reconciled.agreement.creatorSignedAt);
    assert.equal(reconciled.agreement.provider, 'LEEGALITY');

    // Restore first_party for clean state
    process.env.ESIGN_PROVIDER = 'first_party';
  });
});
