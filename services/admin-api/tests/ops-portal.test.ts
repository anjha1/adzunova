import crypto from 'node:crypto';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashOpaqueToken } from '../src/auth/login-policy';
import { loadConfig } from '../src/config';
import { MemoryOpsStore } from '../src/infrastructure/memory-ops-store';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';
import { createAdminApp } from '../src/main';

describe('Operations Portal RBAC, Brand, Creator & Staff Governance', () => {
  const internalSecret = 'test-internal-secret-32-chars-minimum-length';
  const sessionSecret = 'test-session-secret-32-chars-minimum-length';
  const store = new MemoryStaffStore();
  const opsStore = new MemoryOpsStore(store);

  let server: http.Server;
  let baseUrl = '';

  const superAdminToken1 = 'tok_super_admin_1';
  const superAdminToken2 = 'tok_super_admin_2';
  const supportAgentToken = 'tok_support_agent_1';
  const verifierToken = 'tok_verifier_1';
  const financeOpToken = 'tok_finance_op_1';
  const financeAppToken = 'tok_finance_app_1';

  async function postInternal(path: string, body: Record<string, unknown>) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-internal-secret': internalSecret,
      },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_IDENTITY_MODE: 'workspace_domain',
      ADMIN_ALLOWED_GOOGLE_DOMAIN: 'adzunova.tech',
      ADMIN_SESSION_SECRET: sessionSecret,
      ADMIN_INTERNAL_API_SECRET: internalSecret,
      ADMIN_ORIGIN: 'https://admin.adzunova.tech',
    });

    const sa1 = await store.createStaffAccount({
      id: 'sa_ops_1',
      email: 'sa1@adzunova.tech',
      displayName: 'Super Admin One',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    const sa2 = await store.createStaffAccount({
      id: 'sa_ops_2',
      email: 'sa2@adzunova.tech',
      displayName: 'Super Admin Two',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    const support = await store.createStaffAccount({
      id: 'sup_ops_1',
      email: 'support1@adzunova.tech',
      displayName: 'Support Agent One',
      primaryRole: 'SUPPORT_AGENT',
      status: 'ACTIVE',
    });
    const verifier = await store.createStaffAccount({
      id: 'ver_ops_1',
      email: 'verifier1@adzunova.tech',
      displayName: 'Verification Reviewer One',
      primaryRole: 'VERIFICATION_REVIEWER',
      status: 'ACTIVE',
    });
    const financeOp = await store.createStaffAccount({
      id: 'fin_op_1',
      email: 'finop1@adzunova.tech',
      displayName: 'Finance Operator One',
      primaryRole: 'FINANCE_OPERATOR',
      status: 'ACTIVE',
    });
    const financeApp = await store.createStaffAccount({
      id: 'fin_app_1',
      email: 'finapp1@adzunova.tech',
      displayName: 'Finance Approver One',
      primaryRole: 'FINANCE_APPROVER',
      status: 'ACTIVE',
    });

    const now = new Date();
    const exp = new Date(now.getTime() + 60 * 60 * 1000);
    const stepUp = new Date(now.getTime() + 5 * 60 * 1000);

    await store.createSession({
      id: 'sess_sa_1',
      staffId: sa1.id,
      tokenHash: hashOpaqueToken(superAdminToken1),
      state: 'ACTIVE',
      stepUpUntil: stepUp,
      idleExpiresAt: exp,
      expiresAt: exp,
      ipHash: 'ip_1',
      userAgentHash: 'ua_1',
      createdAt: now,
    });
    await store.createSession({
      id: 'sess_sa_2',
      staffId: sa2.id,
      tokenHash: hashOpaqueToken(superAdminToken2),
      state: 'ACTIVE',
      stepUpUntil: stepUp,
      idleExpiresAt: exp,
      expiresAt: exp,
      ipHash: 'ip_2',
      userAgentHash: 'ua_2',
      createdAt: now,
    });
    await store.createSession({
      id: 'sess_sup_1',
      staffId: support.id,
      tokenHash: hashOpaqueToken(supportAgentToken),
      state: 'ACTIVE',
      stepUpUntil: null,
      idleExpiresAt: exp,
      expiresAt: exp,
      ipHash: 'ip_3',
      userAgentHash: 'ua_3',
      createdAt: now,
    });
    await store.createSession({
      id: 'sess_ver_1',
      staffId: verifier.id,
      tokenHash: hashOpaqueToken(verifierToken),
      state: 'ACTIVE',
      stepUpUntil: null,
      idleExpiresAt: exp,
      expiresAt: exp,
      ipHash: 'ip_4',
      userAgentHash: 'ua_4',
      createdAt: now,
    });
    await store.createSession({
      id: 'sess_fin_op_1',
      staffId: financeOp.id,
      tokenHash: hashOpaqueToken(financeOpToken),
      state: 'ACTIVE',
      stepUpUntil: stepUp,
      idleExpiresAt: exp,
      expiresAt: exp,
      ipHash: 'ip_5',
      userAgentHash: 'ua_5',
      createdAt: now,
    });
    await store.createSession({
      id: 'sess_fin_app_1',
      staffId: financeApp.id,
      tokenHash: hashOpaqueToken(financeAppToken),
      state: 'ACTIVE',
      stepUpUntil: stepUp,
      idleExpiresAt: exp,
      expiresAt: exp,
      ipHash: 'ip_6',
      userAgentHash: 'ua_6',
      createdAt: now,
    });

    opsStore.brands.set('brand_1', {
      userId: 'brand_1',
      email: 'finance@acme.example',
      emailVerified: true,
      accountStatus: 'ACTIVE',
      companyName: 'Acme Studio Pvt Ltd',
      brandName: 'Acme',
      website: 'https://acme.example',
      industry: 'D2C',
      accountType: 'BRAND',
      contactName: 'Rohan Mehta',
      country: 'IN',
      companySize: '11-50',
      onboardingCompleted: true,
      verificationStatus: 'PENDING',
      pan: 'ABCDE1234F',
      gstin: '27ABCDE1234F1Z5',
      cin: 'U12345MH2024PTC000001',
      createdAt: now,
      updatedAt: now,
    });

    opsStore.creators.set('creator_1', {
      userId: 'creator_1',
      email: 'ananya@creator.example',
      accountStatus: 'ACTIVE',
      displayName: 'Ananya Verma',
      handle: 'ananyav',
      category: 'Tech & Lifestyle',
      country: 'IN',
      bio: 'Short-form tech reviewer',
      location: 'Bengaluru',
      profileStatus: 'UNDER_REVIEW',
      storefrontVisibility: 'PUBLIC',
      kycStatus: 'VERIFIED',
      socialAccounts: [
        {
          platform: 'INSTAGRAM',
          handle: 'ananyav',
          connectionStatus: 'CONNECTED',
          followersCount: 120000,
          engagementRate: 4.5,
          lastSyncedAt: now.toISOString(),
        },
      ],
      packages: [
        {
          id: 'pkg_1',
          title: '60s Dedicated Reel',
          pricePaise: '2500000',
          status: 'ACTIVE',
        },
      ],
      activeBookingsCount: 2,
      createdAt: now,
    });

    opsStore.bookings.set('bkg_captured_no_route', {
      bookingId: 'bkg_captured_no_route',
      brandId: 'brand_1',
      brandName: 'Acme Studio Pvt Ltd',
      creatorId: 'creator_1',
      creatorName: 'Ananya Verma',
      itemTitle: '60s Dedicated Instagram Reel',
      status: 'PAYMENT_PENDING',
      quoteSnapshot: {
        basePricePaise: '200000',
        addonsTotalPaise: '0',
        deliverableTotalPaise: '200000',
        brandFeePaise: '10000',
        taxableValuePaise: '210000',
        gstPaise: '37800',
        brandTotalPayablePaise: '247800',
        creatorFeePaise: '10000',
        creatorNetPaise: '190000',
        currency: 'INR',
      },
      agreement: {
        agreementId: 'agr_1',
        version: 2,
        templateVersion: 'tpl_v4_2026_11',
        status: 'SIGNED',
        provider: 'ADZUNOVA_FIRST_PARTY',
        brandSignedAt: now.toISOString(),
        creatorSignedAt: now.toISOString(),
        pdfObjectKey: 'agreements/agr_1.pdf',
        signedPdfObjectKey: 'agreements/agr_1_signed.pdf',
      },
      paymentAttempts: [
        {
          attemptId: 'att_1',
          status: 'CAPTURED_NO_ROUTE',
          amountPaise: '247800',
          currency: 'INR',
          providerOrderId: 'order_test_1',
          providerPaymentId: 'pay_test_1',
          fundsProtectionStatus: 'PENDING_ROUTE',
          receiptAvailable: true,
          errorMessage: null,
          createdAt: now.toISOString(),
        },
      ],
      events: [
        {
          id: 'ev_1',
          eventType: 'BOOKING_CREATED',
          actorId: 'brand_1',
          actorRole: 'BRAND',
          fromStatus: null,
          toStatus: 'REQUESTED',
          reason: null,
          createdAt: new Date(now.getTime() - 60_000).toISOString(),
        },
        {
          id: 'ev_2',
          eventType: 'PAYMENT_CAPTURED_NO_ROUTE',
          actorId: 'system',
          actorRole: 'SYSTEM',
          fromStatus: 'PAYMENT_PENDING',
          toStatus: 'PAYMENT_PENDING',
          reason: 'Captured without Route hold',
          createdAt: now.toISOString(),
        },
      ],
      createdAt: new Date(now.getTime() - 60_000),
      updatedAt: now,
    });

    opsStore.bookings.set('bkg_historical_missing', {
      bookingId: 'bkg_historical_missing',
      brandId: 'brand_1',
      brandName: 'Acme Studio Pvt Ltd',
      creatorId: 'creator_1',
      creatorName: 'Ananya Verma',
      itemTitle: 'Legacy Story Package',
      status: 'PAYMENT_PENDING',
      quoteSnapshot: {
        brandTotalPayablePaise: '118000',
        creatorNetPaise: '95000',
        currency: 'INR',
      },
      agreement: null,
      paymentAttempts: [],
      events: [],
      createdAt: new Date(now.getTime() - 120_000),
      updatedAt: new Date(now.getTime() - 120_000),
    });

    opsStore.ledgerEntries.set('led_1', {
      entryId: 'led_1',
      bookingId: 'bkg_captured_no_route',
      eventType: 'PAYMENT_CAPTURED',
      reason: 'Brand payment captured via Razorpay',
      currency: 'INR',
      totalDebitPaise: '247800',
      totalCreditPaise: '247800',
      balanced: true,
      createdAt: now.toISOString(),
      lines: [
        {
          accountCode: 'BRAND_PAYMENT_CLEARING',
          ownerType: 'PLATFORM',
          ownerId: 'platform',
          direction: 'DEBIT',
          amountPaise: '247800',
        },
        {
          accountCode: 'ESCROW_HELD',
          ownerType: 'PLATFORM',
          ownerId: 'platform',
          direction: 'CREDIT',
          amountPaise: '247800',
        },
      ],
    });

    opsStore.reconciliationItems.set('rec_1', {
      itemId: 'rec_1',
      bookingId: 'bkg_captured_no_route',
      attemptId: 'att_1',
      exceptionType: 'ROUTE_HOLD_MISSING',
      status: 'OPEN',
      expectedState: 'CAPTURED_AND_HELD',
      observedState: 'CAPTURED_NO_ROUTE',
      discrepancyReason: 'Payment captured but Route transfer hold pending',
      assignedToStaffId: null,
      assignedToName: null,
      lastCheckedAt: now.toISOString(),
      history: [],
    });

    opsStore.financeApprovals.set('req_refund_ok', {
      requestId: 'req_refund_ok',
      actionType: 'REFUND',
      bookingId: 'bkg_captured_no_route',
      paymentId: 'att_1',
      amountPaise: '247800',
      currency: 'INR',
      requestedByStaffId: 'sa_ops_1',
      requestedByName: 'Super Admin One',
      status: 'PENDING',
      version: 1,
      reason: 'Mutual cancellation refund',
      maskedDestination: 'Original Brand Payment Method',
      capabilityStatus: 'AVAILABLE',
      capabilityDetail: 'Razorpay refund API available',
      createdAt: now.toISOString(),
      history: [],
    });

    opsStore.financeApprovals.set('req_payout_blocked', {
      requestId: 'req_payout_blocked',
      actionType: 'PAYOUT',
      bookingId: 'bkg_captured_no_route',
      paymentId: 'att_1',
      amountPaise: '190000',
      currency: 'INR',
      requestedByStaffId: 'sa_ops_1',
      requestedByName: 'Super Admin One',
      status: 'PENDING',
      version: 1,
      reason: 'Creator payout test',
      maskedDestination: 'XXXX1234',
      capabilityStatus: 'CAPABILITY_PENDING',
      capabilityDetail: 'RazorpayX live payout capability is not active in test mode.',
      createdAt: now.toISOString(),
      history: [],
    });

    const app = createAdminApp(config, { store, opsStore });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      if (server) server.close(() => resolve());
      else resolve();
    });
  });

  it('denies SUPPORT_AGENT on privileged endpoints while allowing read-only brand/creator views', async () => {
    const brandsList = await postInternal('/internal/ops/brands', {
      sessionToken: supportAgentToken,
      page: 1,
      limit: 10,
    });
    expect(brandsList.status).toBe(200);
    expect(Array.isArray(brandsList.json.items)).toBe(true);

    const denyBrandAction = await postInternal('/internal/ops/brands/action', {
      sessionToken: supportAgentToken,
      userId: brandsList.json.items[0].userId,
      action: 'ADD_NOTE',
      reason: 'Trying to modify as support agent',
    });
    expect(denyBrandAction.status).toBe(403);

    const denyReveal = await postInternal('/internal/ops/brands/reveal', {
      sessionToken: supportAgentToken,
      userId: brandsList.json.items[0].userId,
      field: 'pan',
      reason: 'Trying to reveal T3 field',
    });
    expect(denyReveal.status).toBe(403);

    const denyStaffList = await postInternal('/internal/ops/staff', {
      sessionToken: supportAgentToken,
    });
    expect(denyStaffList.status).toBe(403);

    const denyStaffInvite = await postInternal('/internal/ops/staff/invite', {
      sessionToken: supportAgentToken,
      email: 'someone@adzunova.tech',
      displayName: 'Someone',
      role: 'SUPPORT_AGENT',
      reason: 'Unauthorized invite',
    });
    expect(denyStaffInvite.status).toBe(403);
  });

  it('supports Brand search, masked T3 fields, Step-Up Reveal audit, and 409 stale-state protection', async () => {
    const listRes = await postInternal('/internal/ops/brands', {
      sessionToken: superAdminToken1,
      page: 1,
      limit: 10,
    });
    expect(listRes.status).toBe(200);
    expect(listRes.json.items.length).toBeGreaterThan(0);
    const brandId = listRes.json.items[0].userId as string;

    const detailRes = await postInternal('/internal/ops/brands/detail', {
      sessionToken: superAdminToken1,
      userId: brandId,
    });
    expect(detailRes.status).toBe(200);
    expect(detailRes.json.overview.maskedPan).toContain('*');

    const revealRes = await postInternal('/internal/ops/brands/reveal', {
      sessionToken: superAdminToken1,
      userId: brandId,
      field: 'pan',
      reason: 'Verifying PAN against KYC document #42',
    });
    expect(revealRes.status).toBe(200);
    expect(revealRes.json.value).toBeTruthy();

    // Stale expectedCurrentStatus triggers 409
    const staleRes = await postInternal('/internal/ops/brands/action', {
      sessionToken: superAdminToken1,
      userId: brandId,
      action: 'SUSPEND',
      reason: 'Testing concurrency guard',
      expectedCurrentStatus: 'NON_EXISTENT_STATUS',
    });
    expect(staleRes.status).toBe(409);

    // Valid status transition succeeds
    const validRes = await postInternal('/internal/ops/brands/action', {
      sessionToken: superAdminToken1,
      userId: brandId,
      action: 'ADD_NOTE',
      reason: 'Verified company domain ownership',
      expectedCurrentStatus: detailRes.json.overview.accountStatus,
    });
    expect(validRes.status).toBe(200);
  });

  it('supports Creator search, social/storefront detail, and active-booking impact on suspend', async () => {
    const listRes = await postInternal('/internal/ops/creators', {
      sessionToken: superAdminToken1,
      page: 1,
      limit: 10,
    });
    expect(listRes.status).toBe(200);
    expect(listRes.json.items.length).toBeGreaterThan(0);
    const creatorId = listRes.json.items[0].userId as string;

    const detailRes = await postInternal('/internal/ops/creators/detail', {
      sessionToken: superAdminToken1,
      userId: creatorId,
    });
    expect(detailRes.status).toBe(200);
    expect(Array.isArray(detailRes.json.socialAccounts)).toBe(true);
    expect(detailRes.json.storefront).toBeTruthy();

    const suspendRes = await postInternal('/internal/ops/creators/action', {
      sessionToken: superAdminToken1,
      userId: creatorId,
      action: 'SUSPEND',
      reason: 'Policy review with active bookings check',
      expectedCurrentStatus: detailRes.json.overview.accountStatus,
    });
    expect(suspendRes.status).toBe(200);
    expect(typeof suspendRes.json.activeBookingsImpacted).toBe('number');
  });

  it('enforces @adzunova.tech domain, duplicate 409, dual-approval SoD, resend/revoke, and blocks self-role-update', async () => {
    // Non-company domain rejected
    const badDomain = await postInternal('/internal/ops/staff/invite', {
      sessionToken: superAdminToken1,
      email: 'outsider@gmail.com',
      displayName: 'Outsider',
      role: 'SUPPORT_AGENT',
      reason: 'Should fail domain check',
    });
    expect(badDomain.status).toBe(400);

    // Privileged invite requires dual approval
    const inviteEmail = `reviewer-${crypto.randomUUID().slice(0, 6)}@adzunova.tech`;
    const inviteRes = await postInternal('/internal/ops/staff/invite', {
      sessionToken: superAdminToken1,
      email: inviteEmail,
      displayName: 'Privileged Reviewer',
      role: 'FINANCE_APPROVER',
      reason: 'Scaling finance approval coverage',
    });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.json.requiresDualApproval).toBe(true);
    const invitationId = inviteRes.json.invitationId as string;

    // Duplicate pending invite returns 409
    const dupRes = await postInternal('/internal/ops/staff/invite', {
      sessionToken: superAdminToken1,
      email: inviteEmail,
      displayName: 'Privileged Reviewer',
      role: 'FINANCE_APPROVER',
      reason: 'Duplicate attempt',
    });
    expect(dupRes.status).toBe(409);

    // Self-approval blocked (403)
    const selfApprove = await postInternal('/internal/ops/staff/invitations/approve', {
      sessionToken: superAdminToken1,
      invitationId,
    });
    expect(selfApprove.status).toBe(403);

    // Second Super Admin approves
    const secondApprove = await postInternal('/internal/ops/staff/invitations/approve', {
      sessionToken: superAdminToken2,
      invitationId,
    });
    expect(secondApprove.status).toBe(200);
    expect(secondApprove.json.ok).toBe(true);

    // Resend works
    const resendRes = await postInternal('/internal/ops/staff/invitations/resend', {
      sessionToken: superAdminToken1,
      invitationId,
    });
    expect(resendRes.status).toBe(200);

    // Revoke works
    const revokeRes = await postInternal('/internal/ops/staff/invitations/revoke', {
      sessionToken: superAdminToken1,
      invitationId,
    });
    expect(revokeRes.status).toBe(200);

    // Self-role-update blocked (403)
    const selfUpdate = await postInternal('/internal/ops/staff/update', {
      sessionToken: superAdminToken1,
      staffId: 'sa_ops_1',
      role: 'SUPPORT_AGENT',
      reason: 'Attempting self modification',
    });
    expect(selfUpdate.status).toBe(403);
  });

  it('supports Verification Queue views, case signals, claim/evidence/second-review workflow, RBAC denial, and 409 stale-state', async () => {
    const queueRes = await postInternal('/internal/ops/verification', {
      sessionToken: superAdminToken1,
      view: 'all',
      page: 1,
      limit: 20,
    });
    expect(queueRes.status).toBe(200);
    expect(queueRes.json.items.length).toBeGreaterThanOrEqual(2);
    expect(queueRes.json.viewCounts.unassigned).toBeGreaterThanOrEqual(2);

    const brandCaseId = 'brand:brand_1';
    const detailRes = await postInternal('/internal/ops/verification/detail', {
      sessionToken: superAdminToken1,
      caseId: brandCaseId,
    });
    expect(detailRes.status).toBe(200);
    expect(detailRes.json.signals.length).toBe(4);
    expect(detailRes.json.evidenceChecklist.length).toBe(4);

    // SUPPORT_AGENT cannot claim or decide a verification case
    const supportClaim = await postInternal('/internal/ops/verification/action', {
      sessionToken: supportAgentToken,
      caseId: brandCaseId,
      action: 'CLAIM',
    });
    expect(supportClaim.status).toBe(403);

    // Reviewer 1 claims the case
    const claimRes = await postInternal('/internal/ops/verification/action', {
      sessionToken: superAdminToken1,
      caseId: brandCaseId,
      action: 'CLAIM',
      expectedVersion: detailRes.json.version,
    });
    expect(claimRes.status).toBe(200);
    expect(claimRes.json.reviewState).toBe('IN_REVIEW');
    expect(claimRes.json.assignedToStaffId).toBe('sa_ops_1');

    // Stale version triggers 409
    const staleRes = await postInternal('/internal/ops/verification/action', {
      sessionToken: superAdminToken1,
      caseId: brandCaseId,
      action: 'REQUEST_EVIDENCE',
      reason: 'Need clearer GST certificate',
      expectedVersion: detailRes.json.version,
    });
    expect(staleRes.status).toBe(409);
    expect(staleRes.json.latest.version).toBe(claimRes.json.version);

    // Request evidence with valid version
    const reqEvRes = await postInternal('/internal/ops/verification/action', {
      sessionToken: superAdminToken1,
      caseId: brandCaseId,
      action: 'REQUEST_EVIDENCE',
      reason: 'Need clearer GST certificate',
      expectedVersion: claimRes.json.version,
    });
    expect(reqEvRes.status).toBe(200);
    expect(reqEvRes.json.reviewState).toBe('AWAITING_EVIDENCE');

    // Escalate to high-risk second review
    const escalateRes = await postInternal('/internal/ops/verification/action', {
      sessionToken: superAdminToken1,
      caseId: brandCaseId,
      action: 'ESCALATE',
      reason: 'High-value enterprise domain check',
      expectedVersion: reqEvRes.json.version,
    });
    expect(escalateRes.status).toBe(200);
    expect(escalateRes.json.reviewState).toBe('NEEDS_SECOND_REVIEW');

    // Same reviewer cannot perform second-review approval (403)
    const sameActorApprove = await postInternal('/internal/ops/verification/action', {
      sessionToken: superAdminToken1,
      caseId: brandCaseId,
      action: 'APPROVE',
      reason: 'Trying self second review',
      expectedVersion: escalateRes.json.version,
    });
    expect(sameActorApprove.status).toBe(403);

    // Second distinct reviewer approves
    const secondApprove = await postInternal('/internal/ops/verification/action', {
      sessionToken: superAdminToken2,
      caseId: brandCaseId,
      action: 'APPROVE',
      reason: 'Second review verified PAN, GSTIN, and domain',
      expectedVersion: escalateRes.json.version,
    });
    expect(secondApprove.status).toBe(200);
    expect(secondApprove.json.reviewState).toBe('APPROVED');
    expect(secondApprove.json.history.length).toBeGreaterThanOrEqual(4);
  });

  it('supports Booking Explorer search/filter, RBAC denial, historical missing records, CAPTURED_NO_ROUTE blocker, and chronological timeline', async () => {
    // Role without bookings:read is denied (403)
    const deniedList = await postInternal('/internal/ops/bookings', {
      sessionToken: verifierToken,
      page: 1,
      limit: 10,
    });
    expect(deniedList.status).toBe(403);

    const deniedDetail = await postInternal('/internal/ops/bookings/detail', {
      sessionToken: verifierToken,
      bookingId: 'bkg_captured_no_route',
    });
    expect(deniedDetail.status).toBe(403);

    // Authorized search + filter
    const listRes = await postInternal('/internal/ops/bookings', {
      sessionToken: superAdminToken1,
      q: 'bkg_captured_no_route',
      page: 1,
      limit: 10,
    });
    expect(listRes.status).toBe(200);
    expect(listRes.json.items.length).toBe(1);
    expect(listRes.json.items[0].quotedTotalPaise).toBe('247800');
    expect(listRes.json.items[0].capturedAmountPaise).toBe('247800');

    // CAPTURED_NO_ROUTE detail shows funds protection pending & delivery locked
    const capturedDetail = await postInternal('/internal/ops/bookings/detail', {
      sessionToken: superAdminToken1,
      bookingId: 'bkg_captured_no_route',
    });
    expect(capturedDetail.status).toBe(200);
    expect(capturedDetail.json.blocker.code).toBe('CAPTURED_NO_ROUTE');
    expect(capturedDetail.json.blocker.headline).toContain('Funds protection pending');
    expect(capturedDetail.json.blocker.deliveryEligible).toBe(false);
    expect(capturedDetail.json.quote.brandTotalPayablePaise).toBe('247800');
    expect(capturedDetail.json.quote.creatorNetPaise).toBe('190000');
    expect(capturedDetail.json.timeline.length).toBe(2);
    expect(capturedDetail.json.timeline[0].eventType).toBe('BOOKING_CREATED');
    expect(capturedDetail.json.timeline[1].eventType).toBe('PAYMENT_CAPTURED_NO_ROUTE');

    // Historical booking with missing agreement & payment remains readable
    const histDetail = await postInternal('/internal/ops/bookings/detail', {
      sessionToken: superAdminToken1,
      bookingId: 'bkg_historical_missing',
    });
    expect(histDetail.status).toBe(200);
    expect(histDetail.json.agreement).toBeNull();
    expect(histDetail.json.blocker.inconsistencies.length).toBeGreaterThan(0);

    // Admin note is recorded into timeline
    const noteRes = await postInternal('/internal/ops/bookings/action', {
      sessionToken: superAdminToken1,
      bookingId: 'bkg_captured_no_route',
      action: 'ESCALATE_FINANCE',
      reason: 'Escalating Route hold check to Finance',
    });
    expect(noteRes.status).toBe(200);
  });

  it('supports Finance Payments, Ledger, Reconciliation, Receipts, RBAC denial, and Maker-Checker Approvals', async () => {
    // Non-finance role denied (403)
    const deniedPayments = await postInternal('/internal/ops/finance/payments', {
      sessionToken: supportAgentToken,
      page: 1,
      limit: 10,
    });
    expect(deniedPayments.status).toBe(403);

    // Trace booking -> payment -> ledger -> reconciliation -> receipt
    const payDetail = await postInternal('/internal/ops/finance/payments/detail', {
      sessionToken: superAdminToken1,
      paymentId: 'att_1',
    });
    expect(payDetail.status).toBe(200);
    expect(payDetail.json.payment.status).toBe('CAPTURED_NO_ROUTE');
    expect(payDetail.json.blocker.headline).toContain('Funds protection pending');
    expect(payDetail.json.payment.deliveryEligible).toBe(false);
    expect(payDetail.json.ledgerEntries.length).toBe(1);
    expect(payDetail.json.ledgerEntries[0].balanced).toBe(true);
    expect(payDetail.json.receipt.taxInvoiceStatus).toBe('NOT_CONFIGURED');

    // Duplicate-safe reconciliation recheck preserves single ledger entry
    const rec1 = await postInternal('/internal/ops/finance/reconciliation/action', {
      sessionToken: financeOpToken,
      itemId: 'rec_1',
      action: 'RECHECK',
      reason: 'Re-checking Route transfer state',
    });
    expect(rec1.status).toBe(200);

    const ledgerAfter = await postInternal('/internal/ops/finance/ledger', {
      sessionToken: superAdminToken1,
      bookingId: 'bkg_captured_no_route',
      page: 1,
      limit: 10,
    });
    expect(ledgerAfter.status).toBe(200);
    expect(ledgerAfter.json.items.length).toBe(1);

    // FINANCE_OPERATOR cannot approve (403)
    const opApprove = await postInternal('/internal/ops/finance/approvals/decide', {
      sessionToken: financeOpToken,
      requestId: 'req_refund_ok',
      decision: 'APPROVE',
      reason: 'Operator trying to approve',
      expectedVersion: 1,
      expectedAmountPaise: '247800',
    });
    expect(opApprove.status).toBe(403);

    // SUPER_ADMIN cannot approve money movement (403 — reserved for FINANCE_APPROVER)
    const superAdminApprove = await postInternal('/internal/ops/finance/approvals/decide', {
      sessionToken: superAdminToken2,
      requestId: 'req_refund_ok',
      decision: 'APPROVE',
      reason: 'Super admin trying to approve money movement',
      expectedVersion: 1,
      expectedAmountPaise: '247800',
    });
    expect(superAdminApprove.status).toBe(403);

    // Maker cannot approve own request (403) — even if maker were a FINANCE_APPROVER
    opsStore.financeApprovals.set('req_self_maker', {
      requestId: 'req_self_maker',
      actionType: 'REFUND',
      bookingId: 'bkg_captured_no_route',
      paymentId: 'att_1',
      amountPaise: '247800',
      currency: 'INR',
      requestedByStaffId: 'fin_app_1',
      requestedByName: 'Finance Approver One',
      status: 'PENDING',
      version: 1,
      reason: 'Self maker test',
      maskedDestination: 'Original Brand Payment Method',
      capabilityStatus: 'AVAILABLE',
      capabilityDetail: 'Razorpay refund API available',
      createdAt: new Date().toISOString(),
      history: [],
    });
    const selfApprove = await postInternal('/internal/ops/finance/approvals/decide', {
      sessionToken: financeAppToken,
      requestId: 'req_self_maker',
      decision: 'APPROVE',
      reason: 'Maker trying to self-approve',
      expectedVersion: 1,
      expectedAmountPaise: '247800',
    });
    expect(selfApprove.status).toBe(403);

    // Stale amount/version rejected (409)
    const staleApprove = await postInternal('/internal/ops/finance/approvals/decide', {
      sessionToken: financeAppToken,
      requestId: 'req_refund_ok',
      decision: 'APPROVE',
      reason: 'Wrong amount test',
      expectedVersion: 1,
      expectedAmountPaise: '999999',
    });
    expect(staleApprove.status).toBe(409);

    // Unavailable provider capability blocked (422)
    const capBlocked = await postInternal('/internal/ops/finance/approvals/decide', {
      sessionToken: financeAppToken,
      requestId: 'req_payout_blocked',
      decision: 'APPROVE',
      reason: 'Attempting payout without capability',
      expectedVersion: 1,
      expectedAmountPaise: '190000',
    });
    expect(capBlocked.status).toBe(422);

    // Valid FINANCE_APPROVER succeeds (200)
    const validApprove = await postInternal('/internal/ops/finance/approvals/decide', {
      sessionToken: financeAppToken,
      requestId: 'req_refund_ok',
      decision: 'APPROVE',
      reason: 'Verified mutual cancellation and refund eligibility',
      expectedVersion: 1,
      expectedAmountPaise: '247800',
    });
    expect(validApprove.status).toBe(200);
    expect(validApprove.json.status).toBe('APPROVED');
    expect(validApprove.json.version).toBe(2);
  });

  it('Phase 8A: dispute lifecycle enforces maker-checker, optimistic concurrency, and idempotent finance handoff', async () => {
    const officerToken = superAdminToken1;
    const leadToken = superAdminToken2;

    // Open dispute from existing booking
    const opened = await postInternal('/internal/ops/disputes/open', {
      sessionToken: officerToken,
      bookingId: 'bkg_captured_no_route',
      category: 'DELIVERABLE_DISPUTE',
      reason: 'Deliverable incomplete',
      description: 'Creator missed agreed deliverable checklist.',
    });
    expect(opened.status).toBe(201);
    const disputeId = opened.json.disputeId;
    expect(opened.json.version).toBe(1);

    // Propose financial refund decision (version 1 -> 2)
    const proposed = await postInternal('/internal/ops/disputes/action', {
      sessionToken: officerToken,
      disputeId,
      action: 'PROPOSE_DECISION',
      proposedOutcome: 'RESOLVED_REFUND',
      proposedAmountPaise: '247800',
      reason: 'Deliverable not delivered within deadline',
      expectedVersion: 1,
    });
    expect(proposed.status).toBe(200);
    expect(proposed.json.version).toBe(2);
    expect(proposed.json.proposedOutcome).toBe('RESOLVED_REFUND');

    // Maker-checker: same officer cannot approve own proposal (403)
    const selfApprove = await postInternal('/internal/ops/disputes/action', {
      sessionToken: officerToken,
      disputeId,
      action: 'APPROVE_DECISION',
      reason: 'Attempting self approval',
      expectedVersion: 2,
    });
    expect(selfApprove.status).toBe(403);

    // Stale version check (409)
    const stale = await postInternal('/internal/ops/disputes/action', {
      sessionToken: leadToken,
      disputeId,
      action: 'APPROVE_DECISION',
      reason: 'Stale version test',
      expectedVersion: 1,
    });
    expect(stale.status).toBe(409);

    // Independent lead approves (version 2 -> 3) and creates Finance Approval request
    const approved = await postInternal('/internal/ops/disputes/action', {
      sessionToken: leadToken,
      disputeId,
      action: 'APPROVE_DECISION',
      reason: 'Verified evidence supports full refund',
      expectedVersion: 2,
    });
    expect(approved.status).toBe(200);
    expect(approved.json.status).toBe('RESOLVED_REFUND');
    expect(approved.json.financeApprovalRequestId).toBe(`fin_dsp_${disputeId}_v3`);
    expect(opsStore.financeApprovals.has(`fin_dsp_${disputeId}_v3`)).toBe(true);
  });

  it('Phase 8B/8C/8D: support escalation deduplicates, audit redacts secrets, and health probes report timestamps', async () => {
    const supportToken = supportAgentToken;
    const superToken = superAdminToken1;

    // Repeated ESCALATE_SUPPORT on same booking deduplicates to one open ticket
    const esc1 = await postInternal('/internal/ops/bookings/action', {
      sessionToken: superToken,
      bookingId: 'bkg_captured_no_route',
      action: 'ESCALATE_SUPPORT',
      reason: 'Brand asked about hold status',
    });
    expect(esc1.status).toBe(200);
    const esc2 = await postInternal('/internal/ops/bookings/action', {
      sessionToken: superToken,
      bookingId: 'bkg_captured_no_route',
      action: 'ESCALATE_SUPPORT',
      reason: 'Duplicate escalation click',
    });
    expect(esc2.status).toBe(200);

    const listTkt = await postInternal('/internal/ops/support/tickets', {
      sessionToken: supportToken,
      q: 'bkg_captured_no_route',
    });
    expect(listTkt.status).toBe(200);
    expect(listTkt.json.items.length).toBe(1);

    const ticketId = listTkt.json.items[0].ticketId;
    const replyRes = await postInternal('/internal/ops/support/tickets/action', {
      sessionToken: supportToken,
      ticketId,
      action: 'REPLY',
      replyText: 'We are reviewing your funds hold.',
    });
    expect(replyRes.status).toBe(200);
    expect(replyRes.json.replies[0].deliveryStatus).toBe('DELIVERY_UNAVAILABLE');

    // SUPPORT_AGENT denied access to Audit Log (403)
    const deniedAudit = await postInternal('/internal/ops/audit', {
      sessionToken: supportToken,
    });
    expect(deniedAudit.status).toBe(403);

    // SUPER_ADMIN reads Audit Log with redacted secret metadata
    await store.appendAuditLog({
      actorStaffId: 'sa_ops_1',
      action: 'SECRET_TEST',
      targetType: 'pay_booking',
      targetId: 'bkg_captured_no_route',
      metadata: { token: 'raw-secret-token', bookingStatus: 'CAPTURED_NO_ROUTE' },
    });
    const auditRes = await postInternal('/internal/ops/audit', {
      sessionToken: superToken,
      action: 'SECRET_TEST',
    });
    expect(auditRes.status).toBe(200);
    expect(auditRes.json.items[0].metadata.token).toBe('[REDACTED]');
    expect(auditRes.json.items[0].href).toBe('/marketplace/bookings/bkg_captured_no_route');

    // System Health probes
    const healthRes = await postInternal('/internal/ops/system/health', {
      sessionToken: superToken,
    });
    expect(healthRes.status).toBe(200);
    expect(typeof healthRes.json.checkedAt).toBe('string');
    expect(Array.isArray(healthRes.json.probes)).toBe(true);
    expect(healthRes.json.probes.length).toBeGreaterThanOrEqual(4);
  });

  it('Phase 10B: support reply delivers via configured emailSender, deduplicates retries, and excludes internal notes', async () => {
    const sentMessages: Array<{ toEmail: string; subject: string; bodyText: string }> = [];
    let shouldFail = false;
    const mockEmailSender = {
      async sendSupportReply(input: { toEmail: string; ticketId: string; subject: string; bodyText: string }) {
        if (shouldFail) {
          return { ok: false, transport: 'brevo_api', errorClass: 'HTTP_502' };
        }
        sentMessages.push({ toEmail: input.toEmail, subject: input.subject, bodyText: input.bodyText });
        return { ok: true, transport: 'brevo_api', messageId: `msg_${sentMessages.length}` };
      },
    };

    const { ticket } = await opsStore.createOrGetSupportTicket({
      brandId: 'brand_1',
      subject: 'Payout Hold Inquiry',
      category: 'FINANCE',
      reason: 'INTERNAL_ONLY_SECRET_NOTE: Do not share with participant',
      actorStaffId: 'sa_ops_1',
      actorName: 'Super Admin One',
    });

    // 1. Failed delivery -> FAILED
    shouldFail = true;
    const failedRes = await opsStore.applySupportTicketAction({
      ticketId: ticket.ticketId,
      action: 'REPLY',
      actorStaffId: 'sup_ops_1',
      actorName: 'Support Agent One',
      replyText: 'We are checking your hold.',
      clientReplyId: 'cid_1',
      emailSender: mockEmailSender,
    });
    expect(failedRes.ok).toBe(true);
    if (failedRes.ok) {
      expect(failedRes.ticket.replies[0].deliveryStatus).toBe('FAILED');
    }

    // 2. Retry failed reply -> ACCEPTED_BY_PROVIDER, exactly 1 email sent, internal note excluded
    shouldFail = false;
    const replyId = failedRes.ok ? failedRes.ticket.replies[0].id : '';
    const retriedRes = await opsStore.applySupportTicketAction({
      ticketId: ticket.ticketId,
      action: 'RETRY_REPLY',
      actorStaffId: 'sup_ops_1',
      actorName: 'Support Agent One',
      replyId,
      emailSender: mockEmailSender,
    });
    expect(retriedRes.ok).toBe(true);
    if (retriedRes.ok) {
      expect(retriedRes.ticket.replies[0].deliveryStatus).toBe('ACCEPTED_BY_PROVIDER');
    }
    expect(sentMessages.length).toBe(1);
    expect(sentMessages[0].bodyText).toBe('We are checking your hold.');
    expect(sentMessages[0].bodyText).not.toContain('INTERNAL_ONLY_SECRET_NOTE');

    // 3. Duplicate clientReplyId or retry on already accepted reply does not send a second email
    const dupRes = await opsStore.applySupportTicketAction({
      ticketId: ticket.ticketId,
      action: 'REPLY',
      actorStaffId: 'sup_ops_1',
      actorName: 'Support Agent One',
      replyText: 'We are checking your hold.',
      clientReplyId: 'cid_1',
      emailSender: mockEmailSender,
    });
    expect(dupRes.ok).toBe(true);
    expect(sentMessages.length).toBe(1);
  });
});
