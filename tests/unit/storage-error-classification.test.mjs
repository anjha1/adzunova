import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyStorageError, StoragePortError } from '../../apps/web/src/lib/storage/errors.ts';
import { BucketCircuitBreaker, withStorageRetry } from '../../apps/web/src/lib/storage/resilience.ts';

test('classifyStorageError table-driven classification', async (t) => {
  const cases = [
    {
      name: 'NoSuchBucket (404) -> 503 STORAGE_UNAVAILABLE, non-retryable',
      err: { name: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } },
      expectedStatus: 503,
      expectedCode: 'STORAGE_UNAVAILABLE',
      expectedRetryable: false,
      expectCorrelationId: true,
    },
    {
      name: 'AccessDenied (403) -> 503 STORAGE_UNAVAILABLE, non-retryable',
      err: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } },
      expectedStatus: 503,
      expectedCode: 'STORAGE_UNAVAILABLE',
      expectedRetryable: false,
      expectCorrelationId: true,
    },
    {
      name: 'InvalidAccessKeyId (403) -> 503 STORAGE_UNAVAILABLE, non-retryable',
      err: { name: 'InvalidAccessKeyId', $metadata: { httpStatusCode: 403 } },
      expectedStatus: 503,
      expectedCode: 'STORAGE_UNAVAILABLE',
      expectedRetryable: false,
      expectCorrelationId: true,
    },
    {
      name: 'SignatureDoesNotMatch (403) -> 503 STORAGE_UNAVAILABLE, non-retryable',
      err: { name: 'SignatureDoesNotMatch', $metadata: { httpStatusCode: 403 } },
      expectedStatus: 503,
      expectedCode: 'STORAGE_UNAVAILABLE',
      expectedRetryable: false,
      expectCorrelationId: true,
    },
    {
      name: 'SlowDown (429) -> 429 RATE_LIMITED, retryable',
      err: { name: 'SlowDown', $metadata: { httpStatusCode: 429 } },
      expectedStatus: 429,
      expectedCode: 'RATE_LIMITED',
      expectedRetryable: true,
      expectCorrelationId: false,
    },
    {
      name: 'ServiceUnavailable (503) -> 503 UPSTREAM_5XX, retryable',
      err: { name: 'ServiceUnavailable', $metadata: { httpStatusCode: 503 } },
      expectedStatus: 503,
      expectedCode: 'UPSTREAM_5XX',
      expectedRetryable: true,
      expectCorrelationId: false,
    },
    {
      name: 'ECONNRESET -> 503 UPSTREAM_5XX, retryable',
      err: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
      expectedStatus: 503,
      expectedCode: 'UPSTREAM_5XX',
      expectedRetryable: true,
      expectCorrelationId: false,
    },
    {
      name: 'ETIMEDOUT -> 503 UPSTREAM_5XX, retryable',
      err: Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }),
      expectedStatus: 503,
      expectedCode: 'UPSTREAM_5XX',
      expectedRetryable: true,
      expectCorrelationId: false,
    },
    {
      name: 'NoSuchKey (404) -> 404 OBJECT_NOT_FOUND, non-retryable',
      err: { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } },
      expectedStatus: 404,
      expectedCode: 'OBJECT_NOT_FOUND',
      expectedRetryable: false,
      expectCorrelationId: false,
    },
  ];

  for (const tc of cases) {
    await t.test(tc.name, () => {
      const problem = classifyStorageError(tc.err, { bucketRole: 'processor', operation: 'put' });
      assert.equal(problem.status, tc.expectedStatus);
      assert.equal(problem.code, tc.expectedCode);
      assert.equal(problem.retryable, tc.expectedRetryable);
      if (tc.expectCorrelationId) {
        assert.match(problem.correlationId ?? '', /^st_/);
        assert.doesNotMatch(problem.detail, /transient/i);
      }
    });
  }
});

test('withStorageRetry: NoSuchBucket fails fast with STORAGE_UNAVAILABLE; transient error succeeds on 2nd attempt', async () => {
  const breaker = new BucketCircuitBreaker();
  let noSuchBucketAttempts = 0;

  await assert.rejects(
    () =>
      withStorageRetry(
        'missing-quarantine-bucket',
        breaker,
        async () => {
          noSuchBucketAttempts += 1;
          throw { name: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } };
        },
        { maxAttempts: 3, baseDelayMs: 1, context: { bucketRole: 'processor', operation: 'head' } }
      ),
    (err) =>
      err instanceof StoragePortError &&
      err.problem.code === 'STORAGE_UNAVAILABLE' &&
      err.problem.status === 503 &&
      err.problem.retryable === false
  );
  assert.equal(noSuchBucketAttempts, 1);

  let transientAttempts = 0;
  const result = await withStorageRetry(
    'ingest-quarantine',
    breaker,
    async () => {
      transientAttempts += 1;
      if (transientAttempts === 1) {
        throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      }
      return 'ok-on-second-attempt';
    },
    { maxAttempts: 3, baseDelayMs: 1, context: { bucketRole: 'processor', operation: 'put' } }
  );
  assert.equal(result, 'ok-on-second-attempt');
  assert.equal(transientAttempts, 2);
});
