import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import type { AdminIdentityMode } from '../config';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_URI = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let cachedRemoteJwks: JWTVerifyGetKey | null = null;

function getDefaultGoogleJwks(): JWTVerifyGetKey {
  if (!cachedRemoteJwks) {
    cachedRemoteJwks = createRemoteJWKSet(new URL(GOOGLE_JWKS_URI));
  }
  return cachedRemoteJwks;
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
}

export function createPkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export interface PreLoginPayload {
  state: string;
  nonce: string;
  codeVerifier: string;
  inviteToken?: string;
}

export async function createPreLoginToken(
  payload: PreLoginPayload,
  secret: string
): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({
    state: payload.state,
    nonce: payload.nonce,
    codeVerifier: payload.codeVerifier,
    inviteToken: payload.inviteToken ?? null,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('5m')
    .setIssuer('adzunova-admin-gateway')
    .setAudience('adzunova-admin-prelogin')
    .sign(key);
}

export async function verifyPreLoginToken(
  token: string,
  secret: string
): Promise<PreLoginPayload> {
  const key = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(token, key, {
    issuer: 'adzunova-admin-gateway',
    audience: 'adzunova-admin-prelogin',
  });

  if (
    typeof payload.state !== 'string' ||
    typeof payload.nonce !== 'string' ||
    typeof payload.codeVerifier !== 'string'
  ) {
    throw new Error('Invalid pre-login payload.');
  }

  return {
    state: payload.state,
    nonce: payload.nonce,
    codeVerifier: payload.codeVerifier,
    inviteToken: typeof payload.inviteToken === 'string' ? payload.inviteToken : undefined,
  };
}

export function buildGoogleAuthorizationUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  identityMode: AdminIdentityMode;
  allowedGoogleDomain: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', opts.clientId);
  url.searchParams.set('redirect_uri', opts.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', opts.state);
  url.searchParams.set('nonce', opts.nonce);
  url.searchParams.set('code_challenge', opts.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  if (opts.identityMode === 'workspace_domain') {
    url.searchParams.set('hd', opts.allowedGoogleDomain);
  }
  return url.toString();
}

export async function exchangeGoogleCode(opts: {
  code: string;
  codeVerifier: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<{ idToken: string }> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    code: opts.code,
    code_verifier: opts.codeVerifier,
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    redirect_uri: opts.redirectUri,
    grant_type: 'authorization_code',
  });

  const response = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new Error(`GOOGLE_TOKEN_EXCHANGE_FAILED:${response.status}`);
  }

  const data = (await response.json()) as { id_token?: unknown };
  if (typeof data.id_token !== 'string' || !data.id_token) {
    throw new Error('GOOGLE_ID_TOKEN_MISSING');
  }

  // Explicitly discard access_token / refresh_token by only returning idToken
  return { idToken: data.id_token };
}

export interface VerifiedGoogleClaims {
  sub: string;
  email: string;
  emailVerified: true;
  hd?: string;
  name?: string;
}

export async function verifyGoogleIdToken(
  idToken: string,
  opts: {
    clientId: string;
    expectedNonce: string;
    jwks?: JWTVerifyGetKey;
  }
): Promise<VerifiedGoogleClaims> {
  const jwks = opts.jwks ?? getDefaultGoogleJwks();
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: GOOGLE_ISSUERS,
    audience: opts.clientId,
    clockTolerance: 30,
  });

  if (payload.nonce !== opts.expectedNonce) {
    throw new Error('GOOGLE_NONCE_MISMATCH');
  }

  if (payload.email_verified !== true) {
    throw new Error('GOOGLE_EMAIL_NOT_VERIFIED');
  }

  if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
    throw new Error('GOOGLE_SUB_MISSING');
  }

  if (typeof payload.email !== 'string' || !payload.email.trim()) {
    throw new Error('GOOGLE_EMAIL_MISSING');
  }

  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    emailVerified: true,
    hd: typeof payload.hd === 'string' ? payload.hd.toLowerCase() : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
  };
}
