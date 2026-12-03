import crypto from 'node:crypto';

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  retryable: boolean;
  correlationId?: string;
}

export interface StorageErrorContext {
  bucketRole?: string;
  operation?: string;
}

/**
 * Scrubs R2 access keys, secret keys, presigned URL signatures, and query strings from any text.
 */
export function scrubStorageSecrets(input: string): string {
  if (!input) return '';
  return input
    .replace(/(X-Amz-Signature=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(X-Amz-Credential=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(X-Amz-Security-Token=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/https?:\/\/[^\s"']*\.r2\.cloudflarestorage\.com[^\s"']*/gi, '[REDACTED_PRESIGNED_URL]')
    .replace(/\b[A-Fa-f0-9]{32,64}\b/g, (m) => (m.length >= 32 ? '[REDACTED_KEY_OR_HASH]' : m));
}

export class StoragePortError extends Error {
  constructor(
    public readonly problem: ProblemDetails,
    cause?: unknown
  ) {
    super(problem.detail);
    this.name = 'StoragePortError';
    if (cause instanceof Error) this.cause = cause;
  }
}

const NON_RETRYABLE_CONFIG_S3_ERRORS = new Set([
  'NoSuchBucket',
  'AccessDenied',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
]);

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'TimeoutError',
  'AbortError',
]);

export function classifyStorageError(
  err: unknown,
  context?: StorageErrorContext
): ProblemDetails {
  const record = (err && typeof err === 'object' ? err : {}) as {
    name?: string;
    Code?: string;
    code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const rawName = record.name || record.Code || record.code || 'UnknownError';
  const httpStatus = Number(record.$metadata?.httpStatusCode || 0);
  const msg = scrubStorageSecrets(err instanceof Error ? err.message : String(err || 'Storage error'));

  const matchedConfigCode = Array.from(NON_RETRYABLE_CONFIG_S3_ERRORS).find(
    (code) => rawName === code || msg.includes(code)
  );

  if (matchedConfigCode || (httpStatus === 403 && rawName !== 'NoSuchKey' && rawName !== 'NotFound')) {
    const correlationId = `st_${crypto.randomUUID()}`;
    console.error('[STORAGE_UNAVAILABLE]', {
      correlationId,
      s3ErrorName: matchedConfigCode || rawName,
      httpStatusCode: httpStatus || 503,
      bucketRole: context?.bucketRole || 'unknown',
      operation: context?.operation || 'unknown',
    });
    return {
      type: 'urn:adzunova:problems:storage-unavailable',
      title: 'Storage Unavailable',
      status: 503,
      detail: `Object storage is unavailable (${correlationId}).`,
      code: 'STORAGE_UNAVAILABLE',
      retryable: false,
      correlationId,
    };
  }

  if (httpStatus === 429 || rawName === 'TooManyRequests' || rawName === 'SlowDown') {
    return {
      type: 'urn:adzunova:problems:storage-rate-limited',
      title: 'Storage Rate Limited',
      status: 429,
      detail: 'Object storage throttled request (per-key 1 write/sec or bucket limit).',
      code: 'RATE_LIMITED',
      retryable: true,
    };
  }

  if (httpStatus === 404 || rawName === 'NoSuchKey' || rawName === 'NotFound') {
    return {
      type: 'urn:adzunova:problems:storage-not-found',
      title: 'Object Not Found',
      status: 404,
      detail: 'Requested storage object does not exist.',
      code: 'OBJECT_NOT_FOUND',
      retryable: false,
    };
  }

  const isTransientNetwork =
    TRANSIENT_NETWORK_CODES.has(rawName) ||
    TRANSIENT_NETWORK_CODES.has(record.code || '') ||
    /ECONNRESET|ETIMEDOUT|socket hang up|network timeout|timed out/i.test(msg);

  if (
    httpStatus >= 500 ||
    rawName === 'ServiceUnavailable' ||
    rawName === 'InternalError' ||
    isTransientNetwork
  ) {
    return {
      type: 'urn:adzunova:problems:storage-upstream-unavailable',
      title: 'Storage Temporarily Unavailable',
      status: 503,
      detail: 'Object storage returned a transient upstream error.',
      code: 'UPSTREAM_5XX',
      retryable: true,
    };
  }

  return {
    type: 'urn:adzunova:problems:storage-error',
    title: 'Storage Operation Failed',
    status: httpStatus >= 400 ? httpStatus : 500,
    detail: msg || 'Storage operation failed.',
    code: 'STORAGE_ERROR',
    retryable: false,
  };
}

export function mapS3ErrorToProblem(
  err: unknown,
  context?: StorageErrorContext
): ProblemDetails {
  return classifyStorageError(err, context);
}
