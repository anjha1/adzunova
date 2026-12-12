import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { verifyAuditLogChain } from '../src/auth/audit-integrity';
import { loadConfig } from '../src/config';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';
import { createAdminApp } from '../src/main';
import { SlidingWindowRateLimiter } from '../src/middleware/rate-limit';

describe('Phase 6: Hardening, Headers, Rate Limiting & Audit Integrity', () => {
  it('enforces internal secret, noindex/DENY headers, and Disallow: / on admin-api', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_INTERNAL_API_SECRET: 'test-internal-secret-32-chars-minimum',
    });
    const app = createAdminApp(config, { store, dbConnected: true });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const robotsRes = await fetch(`${baseUrl}/robots.txt`);
      expect(robotsRes.status).toBe(200);
      expect(await robotsRes.text()).toContain('Disallow: /');
      expect(robotsRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(robotsRes.headers.get('x-frame-options')).toBe('DENY');
      expect(robotsRes.headers.get('cache-control')).toBe('no-store');

      // Missing internal secret must fail closed (401)
      const unauthInit = await fetch(`${baseUrl}/internal/auth/google/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(unauthInit.status).toBe(401);

      const unauthIntrospect = await fetch(`${baseUrl}/internal/auth/session/introspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionToken: 'fake' }),
      });
      expect(unauthIntrospect.status).toBe(401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rate limits repeated auth attempts with 429', () => {
    const limiter = new SlidingWindowRateLimiter(3, 60_000);
    const now = 1_000_000;
    expect(limiter.check('ip:1', now).allowed).toBe(true);
    expect(limiter.check('ip:1', now + 10).allowed).toBe(true);
    expect(limiter.check('ip:1', now + 20).allowed).toBe(true);

    const blocked = limiter.check('ip:1', now + 30);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // After window passes, requests succeed again
    expect(limiter.check('ip:1', now + 61_000).allowed).toBe(true);
  });

  it('verifies hash-chained audit logs and detects tampering', async () => {
    const store = new MemoryStaffStore();
    await store.appendAuditLog({
      action: 'ADMIN_BOOTSTRAP_LINK_ISSUED',
      targetType: 'bootstrap',
      targetId: '1',
    });
    await store.appendAuditLog({
      action: 'ADMIN_PASSKEY_ENROLLED',
      targetType: 'webauthn_credential',
      targetId: 'cred_1',
    });

    expect(verifyAuditLogChain(store.auditLogs)).toEqual({ valid: true });

    // Tamper with first entry's action
    store.auditLogs[0].action = 'TAMPERED_ACTION';
    expect(verifyAuditLogChain(store.auditLogs)).toEqual({
      valid: false,
      brokenAtSeq: 1,
    });
  });
});
