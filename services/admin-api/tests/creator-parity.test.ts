import { describe, expect, it } from 'vitest';
import type { MongoClient } from 'mongodb';
import { MongoOpsStore } from '../src/infrastructure/mongo-ops-store';

function makeMockMongoClient(datasets: Record<string, Record<string, unknown[]>>, failingCollections = new Set<string>()): MongoClient {
  return {
    db(dbName: string) {
      return {
        collection(colName: string) {
          const fullKey = `${dbName}.${colName}`;
          const rows = datasets[fullKey] ?? [];
          const matchRow = (row: Record<string, unknown>, filter: Record<string, unknown>): boolean => {
            for (const [k, v] of Object.entries(filter)) {
              if (k === '$or' && Array.isArray(v)) {
                if (!v.some((sub) => matchRow(row, sub as Record<string, unknown>))) return false;
                continue;
              }
              if (v && typeof v === 'object' && !Array.isArray(v)) {
                const ops = v as Record<string, unknown>;
                if ('$in' in ops && Array.isArray(ops.$in)) {
                  if (!ops.$in.includes(row[k])) return false;
                  continue;
                }
                if ('$nin' in ops && Array.isArray(ops.$nin)) {
                  if (ops.$nin.includes(row[k])) return false;
                  continue;
                }
                if ('$exists' in ops) {
                  const exists = row[k] !== undefined;
                  if (exists !== Boolean(ops.$exists)) return false;
                  continue;
                }
              }
              if (v === null) {
                if (row[k] !== null && row[k] !== undefined) return false;
                continue;
              }
              if (row[k] !== v) return false;
            }
            return true;
          };
          const checkFail = () => {
            if (failingCollections.has(fullKey)) {
              throw new Error(`Simulated failure on ${fullKey}`);
            }
          };
          return {
            async findOne(filter: Record<string, unknown> = {}) {
              checkFail();
              return rows.find((r) => matchRow(r, filter)) ?? null;
            },
            find(filter: Record<string, unknown> = {}) {
              let result = () => {
                checkFail();
                return rows.filter((r) => matchRow(r, filter));
              };
              const chain = {
                sort() { return chain; },
                limit(n: number) {
                  const prev = result;
                  result = () => prev().slice(0, n);
                  return chain;
                },
                skip(n: number) {
                  const prev = result;
                  result = () => prev().slice(n);
                  return chain;
                },
                async toArray() { return result(); },
              };
              return chain;
            },
            async countDocuments(filter: Record<string, unknown> = {}) {
              checkFail();
              return rows.filter((r) => matchRow(r, filter)).length;
            },
          };
        },
      };
    },
  } as unknown as MongoClient;
}

describe('Phase 10A: Creator Data Parity (MongoOpsStore)', () => {
  const baseDatasets = {
    'adzunova_identity.creator_profiles': [
      { userId: 'cr_multi', displayName: 'Multi Creator', category: 'Tech', profileStatus: 'COMPLETED' },
      { userId: 'cr_single', displayName: 'Single Zero', category: 'Lifestyle', profileStatus: 'COMPLETED' },
      { userId: 'cr_empty', displayName: 'Empty Creator', category: 'Gaming', profileStatus: 'DRAFT' },
      { userId: 'cr_legacy_profile', legacyUserId: 'cr_legacy_user', displayName: 'Legacy Creator', category: 'Art', profileStatus: 'COMPLETED' },
    ],
    'adzunova_identity.users': [
      { _id: 'cr_multi', email: 'multi@example.com', status: 'ACTIVE' },
      { _id: 'cr_single', email: 'single@example.com', status: 'ACTIVE' },
      { _id: 'cr_empty', email: 'empty@example.com', status: 'ACTIVE' },
      { _id: 'cr_legacy_profile', id: 'cr_legacy_user', email: 'legacy@example.com', status: 'ACTIVE' },
    ],
    'adzunova.social_accounts': [
      {
        id: 'sa_1',
        creator_id: 'cr_multi',
        provider: 'instagram',
        username: 'multi_ig',
        status: 'ACTIVE',
        followers_count: 1591,
        media_count: 5,
        profile_picture_url: 'https://cdn.adzunova.tech/avatars/ig1.jpg',
        last_synced_at: new Date().toISOString(),
        token_ciphertext: 'SECRET_SHOULD_NOT_LEAK',
      },
      {
        id: 'sa_2',
        creator_id: 'cr_multi',
        provider: 'youtube',
        username: '@multi_yt',
        status: 'ACTIVE',
        followers_count: 8,
        media_count: 7,
        last_synced_at: new Date().toISOString(),
        capabilities: { channelViews: 528 },
      },
      {
        id: 'sa_3',
        creator_id: 'cr_single',
        provider: 'youtube',
        username: '@single_yt',
        status: 'ACTIVE',
        followers_count: 0,
        media_count: 1,
        last_synced_at: new Date().toISOString(),
      },
      {
        id: 'sa_4',
        creator_id: 'cr_legacy_user',
        provider: 'youtube',
        username: '@legacy_yt',
        status: 'ACTIVE',
        followers_count: 42,
        media_count: 3,
        last_synced_at: new Date().toISOString(),
      },
      {
        id: 'sa_other',
        creator_id: 'someone_else',
        provider: 'instagram',
        username: 'other_ig',
        status: 'ACTIVE',
        followers_count: 99999,
        media_count: 100,
      },
    ],
    'adzunova.public_profiles': [
      { creatorId: 'cr_multi', slug: 'multi-creator', visibility: 'PUBLIC', headline: 'Tech & Reels' },
    ],
    'adzunova.rate_card_items': [
      { id: 'rc_1', creatorId: 'cr_multi', platform: 'YOUTUBE', title: 'YouTube Video', price: 40000, status: 'ACTIVE', deletedAt: null },
      { id: 'rc_other', creatorId: 'someone_else', platform: 'INSTAGRAM', title: 'Other Reel', price: 1000, status: 'ACTIVE', deletedAt: null },
    ],
    'adzunova.creator_packages': [],
    'adzunova.creator_availability': [{ creatorId: 'cr_multi', year: 2026, month: 12 }],
    'adzunova_payments.pay_bookings': [],
    'adzunova_payments.pay_creator_kyc': [],
    'adzunova_admin.staff_audit_logs': [],
  };

  it('loads Instagram + YouTube, rate cards, storefront, and excludes OAuth secrets and other creators', async () => {
    const store = new MongoOpsStore(makeMockMongoClient(baseDatasets));
    const detail = await store.getCreatorDetail('cr_multi');
    expect(detail).not.toBeNull();
    expect(detail!.socialAccountsStatus).toBe('OK');
    expect(detail!.storefrontStatus).toBe('OK');
    expect(detail!.socialAccounts.length).toBe(2);
    expect(detail!.socialAccounts[0].avatarUrl).toBe('https://cdn.adzunova.tech/avatars/ig1.jpg');
    expect(detail!.socialAccounts[1].viewsCount).toBe(528);
    expect(JSON.stringify(detail)).not.toContain('SECRET_SHOULD_NOT_LEAK');
    expect(JSON.stringify(detail)).not.toContain('other_ig');
    expect(detail!.storefront.packagesCount).toBe(1);
    expect(detail!.storefront.packages[0].pricePaise).toBe('4000000');
    expect(detail!.storefront.availabilityConfigured).toBe(true);
  });

  it('preserves genuine 0 metrics for single-account creators and returns 0 for genuinely empty creators', async () => {
    const store = new MongoOpsStore(makeMockMongoClient(baseDatasets));
    const single = await store.getCreatorDetail('cr_single');
    expect(single!.socialAccounts.length).toBe(1);
    expect(single!.socialAccounts[0].followersCount).toBe(0);
    expect(single!.socialAccounts[0].mediaCount).toBe(1);

    const empty = await store.getCreatorDetail('cr_empty');
    expect(empty!.socialAccountsStatus).toBe('OK');
    expect(empty!.socialAccounts.length).toBe(0);
    expect(empty!.storefront.packagesCount).toBe(0);
  });

  it('resolves legacy ID mapping without matching by displayName or handle', async () => {
    const store = new MongoOpsStore(makeMockMongoClient(baseDatasets));
    const legacy = await store.getCreatorDetail('cr_legacy_profile');
    expect(legacy!.socialAccounts.length).toBe(1);
    expect(legacy!.socialAccounts[0].handle).toBe('legacy_yt');
  });

  it('marks socialAccountsStatus UNAVAILABLE on DB failure instead of returning 0 accounts', async () => {
    const store = new MongoOpsStore(
      makeMockMongoClient(baseDatasets, new Set(['adzunova.social_accounts']))
    );
    const detail = await store.getCreatorDetail('cr_multi');
    expect(detail!.socialAccountsStatus).toBe('UNAVAILABLE');
    expect(detail!.socialAccounts.length).toBe(0);
  });
});
