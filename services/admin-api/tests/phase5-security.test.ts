import { describe, expect, it } from 'vitest';
import { revokeStaffPasskeyWithPolicy } from '../src/auth/governance-service';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';
import {
  buildDefaultAlertRecipients,
  dispatchSecurityAlert,
  type SecurityAlertPayload,
} from '../src/notifications/security-alerts';

describe('Phase 5: Security Page Policy & Alert Dispatch', () => {
  it('blocks passkey revocation when only 2 active passkeys remain, allows when 3 exist', async () => {
    const store = new MemoryStaffStore();
    await store.createStaffAccount({
      id: 'staff_pk',
      email: 'pk@adzunova.tech',
      displayName: 'PK Admin',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });

    for (const n of [1, 2]) {
      await store.savePasskey({
        id: `id_${n}`,
        staffId: 'staff_pk',
        credentialId: `cred_${n}`,
        publicKey: new Uint8Array([1, 2, 3]),
        counter: 0,
        transports: ['usb'],
        deviceType: 'singleDevice',
        backedUp: false,
        isHardwareKey: true,
        label: `Key ${n}`,
        createdAt: new Date(),
      });
    }

    await expect(
      revokeStaffPasskeyWithPolicy({
        staffId: 'staff_pk',
        credentialId: 'cred_1',
        ipHash: 'ip_1',
        store,
      })
    ).rejects.toThrow('MIN_TWO_PASSKEYS_REQUIRED');

    await store.savePasskey({
      id: 'id_3',
      staffId: 'staff_pk',
      credentialId: 'cred_3',
      publicKey: new Uint8Array([4, 5, 6]),
      counter: 0,
      transports: ['internal'],
      deviceType: 'multiDevice',
      backedUp: true,
      isHardwareKey: false,
      label: 'Key 3',
      createdAt: new Date(),
    });

    await revokeStaffPasskeyWithPolicy({
      staffId: 'staff_pk',
      credentialId: 'cred_3',
      ipHash: 'ip_1',
      store,
    });
    expect(await store.countActivePasskeys('staff_pk')).toBe(2);
    expect(store.auditLogs.some((l) => l.action === 'ADMIN_PASSKEY_REVOKED')).toBe(true);
  });

  it('dispatches security alerts to security@ and admin@ on break-glass', async () => {
    const sent: SecurityAlertPayload[] = [];
    const sink = {
      async send(alert: SecurityAlertPayload) {
        sent.push(alert);
      },
    };

    const recipients = buildDefaultAlertRecipients('ADMIN_BREAK_GLASS_ACTIVATED');
    expect(recipients).toContain('security@adzunova.tech');
    expect(recipients).toContain('admin@adzunova.tech');

    await dispatchSecurityAlert(sink, {
      event: 'ADMIN_BREAK_GLASS_ACTIVATED',
      severity: 'CRITICAL',
      targetId: 'INC-BG-1234',
      summary: 'Break-glass activated.',
    });

    expect(sent).toHaveLength(1);
    expect(sent[0].recipients).toEqual(['security@adzunova.tech', 'admin@adzunova.tech']);
  });
});
