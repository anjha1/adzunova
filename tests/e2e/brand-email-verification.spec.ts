import { test, expect } from '@playwright/test';
import { MongoClient, ObjectId } from 'mongodb';
import crypto from 'node:crypto';

const MONGO_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/?directConnection=true&replicaSet=rs0';
const IDENTITY_URL = process.env.IDENTITY_SERVICE_URL || 'http://127.0.0.1:4101';
const PAYMENTS_DB = process.env.PAYMENTS_MONGODB_DB_NAME || 'adzunova_payments';
const APP_DB = process.env.MONGODB_DB_NAME || 'adzunova';

const RUN_ID = Date.now().toString(36);
const BRAND_EMAIL = `owner.${RUN_ID}@techseva.in`;
const CREATOR_EMAIL = `creator.${RUN_ID}@adzunova.tech`;
const TEST_PASSWORD = `P@ssw0rd!${RUN_ID}`;

function hashOtpToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function registerUser(endpoint: string, payload: Record<string, unknown>) {
  const res = await fetch(`${IDENTITY_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`Register failed: ${JSON.stringify(data)}`);
  const user = data.user as Record<string, unknown> | undefined;
  return String(user?.id ?? data.userId ?? '');
}

test.describe('Brand Same-Domain Email OTP Verification E2E', () => {
  let mongoClient: MongoClient;
  let brandId = '';
  let creatorId = '';
  let rateCardItemId = '';

  test.beforeAll(async () => {
    mongoClient = new MongoClient(MONGO_URI);
    await mongoClient.connect();

    const payDb = mongoClient.db(PAYMENTS_DB);
    await payDb.collection('pay_feature_flags').updateOne(
      { key: 'FEATURE_BOOKINGS' },
      { $set: { key: 'FEATURE_BOOKINGS', enabled: true, updatedAt: new Date() } },
      { upsert: true }
    );

    creatorId = await registerUser('/api/v1/auth/register/creator', {
      fullName: 'E2E Email Verif Creator',
      email: CREATOR_EMAIL,
      password: TEST_PASSWORD,
      country: 'IN',
      category: 'Tech',
    });

    brandId = await registerUser('/api/v1/auth/register/brand', {
      fullName: 'TechSeva Owner',
      workEmail: BRAND_EMAIL,
      password: TEST_PASSWORD,
      companyName: 'TechSeva Pvt Ltd',
      website: 'https://www.techseva.in',
      industry: 'Technology',
      country: 'IN',
      businessType: 'Brand',
    });

    // Note: keep brand emailVerified=false & verificationStatus=PENDING (default) to test real OTP gate!
    const idDb = mongoClient.db('adzunova_identity');
    await idDb.collection('users').updateOne(
      { _id: new ObjectId(creatorId) },
      { $set: { emailVerified: true } }
    );

    const appDb = mongoClient.db(APP_DB);
    rateCardItemId = `rc_email_e2e_${RUN_ID}`;
    await appDb.collection('rate_card_items').insertOne({
      id: rateCardItemId,
      creatorId,
      version: 1,
      platform: 'INSTAGRAM',
      contentFormat: 'REEL',
      deliverableType: 'DEDICATED_VIDEO',
      price: 15000,
      currency: 'INR',
      priceType: 'FIXED',
      title: 'E2E TechSeva Reel',
      description: 'Test deliverable',
      deliveryDays: 5,
      freeRevisions: 1,
      publishOnMyChannel: true,
      scriptApprovalRequired: false,
      status: 'ACTIVE',
      visibleToBrands: true,
      sortOrder: 1,
      addons: [],
      deletedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  test.afterAll(async () => {
    if (mongoClient) {
      const idDb = mongoClient.db('adzunova_identity');
      const appDb = mongoClient.db(APP_DB);
      const payDb = mongoClient.db(PAYMENTS_DB);
      await payDb.collection('pay_bookings').deleteMany({ brandId });
      await appDb.collection('rate_card_items').deleteOne({ id: rateCardItemId });
      if (brandId && creatorId) {
        await idDb.collection('users').deleteMany({
          _id: { $in: [new ObjectId(brandId), new ObjectId(creatorId)] },
        });
        await idDb.collection('brand_profiles').deleteMany({ userId: brandId });
      }
      await mongoClient.close();
    }
  });

  test('send OTP -> verify email -> Verified Brand -> reload persists -> booking allowed with DNS pending', async ({
    page,
  }) => {
    await page.goto('/auth/brand/sign-in');
    await page.fill('input[type="email"]', BRAND_EMAIL);
    await page.fill('input[type="password"]', TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/brand\/(dashboard|onboarding)/);

    // Before verification, booking request must be blocked with 403 BRAND_NOT_VERIFIED
    const preBookingRes = await page.request.post('/api/bookings', {
      data: {
        creatorId,
        creatorName: 'E2E Email Verif Creator',
        rateCardItemId,
        deliveryDate: '2026-12-25',
        brief: 'Attempting booking before brand email verification.',
      },
    });
    expect(preBookingRes.status()).toBe(403);

    // Go to onboarding Step 4
    await page.goto('/brand/onboarding');
    await page.request.post('/api/brand/onboarding', {
      data: { step: 4, data: { website: 'https://www.techseva.in' } },
    });
    await page.reload();

    await expect(page.getByTestId('brand-email-verification-card')).toBeVisible();
    await expect(page.getByText(`ow***@techseva.in`)).toBeVisible();
    await expect(page.getByText('Optional — verify website ownership.')).toBeVisible();

    // Click Send Code (either dispatches or shows active 60s cooldown from registration OTP)
    await page.getByRole('button', { name: 'Send Code' }).click();
    await expect(
      page.getByText(/Verification code sent to ow\*\*\*@techseva\.in|Please wait 60 seconds/i)
    ).toBeVisible();

    // Update the latest OTP record hash in DB to a known test code '246810'
    const idDb = mongoClient.db('adzunova_identity');
    await idDb.collection('otps').updateMany(
      { targetEmail: BRAND_EMAIL.toLowerCase(), usedAt: null },
      { $set: { codeHash: hashOtpToken('246810') } }
    );

    await page.getByPlaceholder('Enter 6-digit code').fill('246810');
    await page.getByRole('button', { name: 'Verify Code' }).click();
    await expect(page.getByText('Verified via company email').first()).toBeVisible();

    // Reload persists Verified Brand status while DNS remains optional & pending
    await page.reload();
    await expect(page.getByText('Verified via company email').first()).toBeVisible();
    await expect(page.getByText('Optional — Pending')).toBeVisible();

    // Sidebar link "Onboarding & Verification" is available before/after completion
    await page.goto('/brand/dashboard');
    await expect(page.getByRole('link', { name: 'Onboarding & Verification' })).toBeVisible();

    // Now collaboration request succeeds even with DNS pending and statutory KYC PENDING
    const postBookingRes = await page.request.post('/api/bookings', {
      data: {
        creatorId,
        creatorName: 'E2E Email Verif Creator',
        rateCardItemId,
        deliveryDate: '2026-12-26',
        brief: 'Collaboration request after same-domain email OTP verification.',
      },
    });
    expect(postBookingRes.status()).toBe(201);
  });
});
