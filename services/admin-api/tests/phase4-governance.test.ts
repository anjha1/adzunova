import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  activateBreakGlass,
  approveStaffInvitation,
  consumeRecoveryCodeLogin,
  createStaffInvitation,
  generateBootstrapInvite,
  issueRecoveryCodes,
} from '../src/auth/governance-service';
import { evaluateGoogleAdminLogin, hashOpaqueToken } from '../src/auth/login-policy';
import { loadConfig } from '../src/config';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';

describe('Phase 4: Bootstrap, Dual-Approval Invites, Recovery Codes & Break-Glass', () => {
  it('issues one-time bootstrap link and permanently disables bootstrap once completed', async () => {
    const store = new MemoryStaffStore();
    const { inviteUrl } = await generateBootstrapInvite({
      email: 'founder@adzunova.tech',
      adminOrigin: 'https://admin.adzunova.tech',
      store,
    });
    expect(inviteUrl).toContain('https://admin.adzunova.tech/login?invite=');

    await store.completeBootstrap(new Date());
    await expect(
      generateBootstrapInvite({
        email: 'second@adzunova.tech',
        adminOrigin: 'https://admin.adzunova.tech',
        store,
      })
    ).rejects.toThrow('BOOTSTRAP_PERMANENTLY_DISABLED');
  });

  it('requires dual approval for SUPER_ADMIN invites and blocks self-approval', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_IDENTITY_MODE: 'workspace_domain',
      ADMIN_ALLOWED_GOOGLE_DOMAIN: 'adzunova.tech',
    });

    const sa1 = await store.createStaffAccount({
      id: 'sa_1',
      email: 'sa1@adzunova.tech',
      displayName: 'SA One',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    const sa2 = await store.createStaffAccount({
      id: 'sa_2',
      email: 'sa2@adzunova.tech',
      displayName: 'SA Two',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });

    const invite = await createStaffInvitation({
      actor: sa1,
      email: 'new-sa@adzunova.tech',
      role: 'SUPER_ADMIN',
      store,
    });
    expect(invite.requiresDualApproval).toBe(true);

    // Self-approval blocked
    await expect(
      approveStaffInvitation({
        approver: sa1,
        invitationId: invite.invitationId,
        store,
      })
    ).rejects.toThrow('SELF_APPROVAL_FORBIDDEN');

    // Unapproved invite cannot be used yet
    const blockedLogin = await evaluateGoogleAdminLogin({
      claims: {
        sub: 'sub_new_sa',
        email: 'new-sa@adzunova.tech',
        emailVerified: true,
        hd: 'adzunova.tech',
      },
      inviteToken: invite.rawToken,
      ipHash: 'ip_1',
      config,
      store,
    });
    expect(blockedLogin).toEqual({ ok: false, errorCode: 'invite_invalid' });

    // Second Super Admin approves
    await approveStaffInvitation({
      approver: sa2,
      invitationId: invite.invitationId,
      store,
    });

    const allowedLogin = await evaluateGoogleAdminLogin({
      claims: {
        sub: 'sub_new_sa',
        email: 'new-sa@adzunova.tech',
        emailVerified: true,
        hd: 'adzunova.tech',
      },
      inviteToken: invite.rawToken,
      ipHash: 'ip_1',
      config,
      store,
    });
    expect(allowedLogin.ok).toBe(true);
  });

  it('issues single-use recovery codes and rejects replay', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({ NODE_ENV: 'test' });
    const account = await store.createStaffAccount({
      id: 'sa_rec',
      email: 'rec@adzunova.tech',
      displayName: 'Rec',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });

    const codes = await issueRecoveryCodes({ staffId: account.id, store });
    expect(codes).toHaveLength(8);

    const mfaSession = {
      id: crypto.randomUUID(),
      staffId: account.id,
      tokenHash: hashOpaqueToken('mfa_rec'),
      state: 'MFA_PENDING' as const,
      ipHash: 'ip_1',
      idleExpiresAt: new Date(Date.now() + 60_000),
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
    };
    await store.createSession(mfaSession);

    const firstUse = await consumeRecoveryCodeLogin({
      session: mfaSession,
      account,
      code: codes[0],
      ipHash: 'ip_1',
      store,
      config,
    });
    expect(firstUse.rawSessionToken).toBeTruthy();

    await expect(
      consumeRecoveryCodeLogin({
        session: mfaSession,
        account,
        code: codes[0],
        ipHash: 'ip_1',
        store,
        config,
      })
    ).rejects.toThrow('INVALID_RECOVERY_CODE');
  });

  it('requires both custodian secrets for break-glass and creates a 2-hour incident session', async () => {
    const store = new MemoryStaffStore();
    await store.saveBreakGlassConfig({
      id: 'bg_1',
      custodianAHash: hashOpaqueToken('custodian-alpha-secret'),
      custodianBHash: hashOpaqueToken('custodian-beta-secret'),
      createdAt: new Date(),
    });

    await expect(
      activateBreakGlass({
        secretA: 'custodian-alpha-secret',
        secretB: 'wrong-secret',
        reason: 'Google IdP outage during live incident',
        ipHash: 'ip_1',
        store,
      })
    ).rejects.toThrow('BREAK_GLASS_INVALID_CREDENTIALS');

    const activated = await activateBreakGlass({
      secretA: 'custodian-alpha-secret',
      secretB: 'custodian-beta-secret',
      reason: 'Google IdP outage during live incident',
      ipHash: 'ip_1',
      store,
    });
    expect(activated.incidentId).toMatch(/^INC-BG-/);
    expect(activated.rawSessionToken).toBeTruthy();
    expect(store.auditLogs.some((l) => l.action === 'ADMIN_BREAK_GLASS_ACTIVATED')).toBe(true);
  });
});
