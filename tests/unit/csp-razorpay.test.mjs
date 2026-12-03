import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCspHeader } from '../../apps/web/src/lib/security/csp.ts';

function parseCspDirectives(csp) {
  const map = new Map();
  for (const part of csp.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const [name, ...values] = tokens;
    map.set(name, values);
  }
  return map;
}

test('CSP header includes exact Razorpay origins and preserves pre-existing directives', () => {
  const csp = buildCspHeader({
    R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
    NEXT_PUBLIC_CDN_BASE: 'https://cdn.adzunova.tech',
  });
  const directives = parseCspDirectives(csp);

  // Pre-existing directives preserved
  assert.deepEqual(directives.get('default-src'), ["'self'"]);
  assert.deepEqual(directives.get('style-src'), ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(directives.get('worker-src'), ["'self'", 'blob:']);
  assert.deepEqual(directives.get('frame-ancestors'), ["'none'"]);

  // script-src
  const scriptSrc = directives.get('script-src') ?? [];
  assert.ok(scriptSrc.includes("'self'"));
  assert.ok(scriptSrc.includes("'unsafe-inline'"));
  assert.ok(scriptSrc.includes("'unsafe-eval'"));
  assert.ok(scriptSrc.includes('https://checkout.razorpay.com'));

  // frame-src
  const frameSrc = directives.get('frame-src') ?? [];
  assert.ok(frameSrc.includes('https://api.razorpay.com'));
  assert.ok(frameSrc.includes('https://checkout.razorpay.com'));

  // connect-src
  const connectSrc = directives.get('connect-src') ?? [];
  assert.ok(connectSrc.includes("'self'"));
  assert.ok(connectSrc.includes('https://acct.r2.cloudflarestorage.com'));
  assert.ok(connectSrc.includes('https://api.razorpay.com'));
  assert.ok(connectSrc.includes('https://lumberjack.razorpay.com'));
  assert.ok(connectSrc.includes('https://checkout.razorpay.com'));

  // img-src
  const imgSrc = directives.get('img-src') ?? [];
  assert.ok(imgSrc.includes("'self'"));
  assert.ok(imgSrc.includes('data:'));
  assert.ok(imgSrc.includes('blob:'));
  assert.ok(imgSrc.includes('https://lh3.googleusercontent.com'));
  assert.ok(imgSrc.includes('https://*.cdninstagram.com'));
  assert.ok(imgSrc.includes('https://*.fbcdn.net'));
  assert.ok(imgSrc.includes('https://cdn.adzunova.tech'));
  assert.ok(imgSrc.includes('https://checkout.razorpay.com'));

  // No Razorpay wildcard origins added
  assert.equal(csp.includes('*.razorpay.com'), false);
});
