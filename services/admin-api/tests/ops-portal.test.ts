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
});
