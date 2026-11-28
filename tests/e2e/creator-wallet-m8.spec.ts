import { test, expect } from '@playwright/test';
import { MongoClient, ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import {
  closePaymentsDb,
  createBookingRequest,
  postLedgerEntry,
  evaluateAndReleaseBookingEarning,
  upsertCreatorPanKyc,
  addOrReplaceCreatorBankAccount,
} from '../../packages/payments-db/src/index';

const MONGO_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/?directConnection=true&replicaSet=rs0';
const IDENTITY_URL = process.env.IDENTITY_SERVICE_URL || 'http://127.0.0.1:4101';
const PAYMENTS_DB = process.env.PAYMENTS_MONGODB_DB_NAME || 'adzunova_payments';

const RUN_ID = `m8_${Date.now().toString(36)}`;
const CREATOR_EMAIL = `e2e.creator.${RUN_ID}@adzunova.tech`;
const TEST_PASSWORD = `P@ssw0rd!${RUN_ID}`;

test.describe('M8 Creator Wallet, KYC & Bank Verification E2E', () => {
  let mongoClient: MongoClient;
  let creatorId = '';
  let bookingId = '';

  test.beforeAll(async () => {
    mongoClient = new MongoClient(MONGO_URI);
    await mongoClient.connect();

    const res = await fetch(`${IDENTITY_URL}/api/v1/auth/register/creator`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'E2E M8 Creator',
        email: CREATOR_EMAIL,
        password: TEST_PASSWORD,
        country: 'IN',
        category: 'Tech',
      }),
    });
    const reg = (await res.json()) as Record<string, unknown>;
    creatorId = String((reg.user as Record<string, unknown>)?.id ?? reg.userId ?? '');

    const idDb = mongoClient.db('adzunova_identity');
    await idDb.collection('users').updateOne(
      { _id: new ObjectId(creatorId) },
      { $set: { emailVerified: true } }
    );

    const created = await createBookingRequest({
      brandId: `brand_m8_e2e_${RUN_ID}`,
      brandName: 'Acme M8 Brand',
      creatorId,
      creatorName: 'E2E M8 Creator',
      creatorSlug: `m8-${RUN_ID}`,
      itemKind: 'RATE_CARD_ITEM',
      itemKey: 'rc_m8_e2e',
      rateCardItemId: 'rc_m8_e2e',
      itemTitle: 'M8 Ad Creative',
      pricingType: 'FIXED',
      selectedAddons: [],
      quantity: 1,
      deliveryDate: '2026-12-20',
      brief: 'M8 E2E wallet and KYC display test.',
      referenceLinks: [],
      assetIds: [],
      quoteSnapshot: {
        configVersion: 'cfg_2026_q4',
        currency: 'INR',
        totalBrandPayable: 12390,
        deliverableType: 'AD_CREATIVE',
        publishOnMyChannel: false,
        exactPaise: {
          basePricePaise: '1000000',
          addonsTotalPaise: '0',
          deliverableTotalPaise: '1000000',
          brandFeePaise: '50000',
          taxableValuePaise: '1050000',
          gstPaise: '189000',
          brandTotalPayablePaise: '1239000',
          creatorFeePaise: '50000',
          tdsPaise: '0',
          creatorNetPayoutPaise: '950000',
        },
      },
      feeConfigVersion: 'cfg_2026_q4',
      rateCardItemVersion: 1,
    });
    bookingId = created.bookingId;

    const payDb = mongoClient.db(PAYMENTS_DB);
    await payDb.collection('pay_bookings').updateOne(
      { bookingId },
      {
        $set: {
          status: 'COMPLETED',
          completedAt: new Date(Date.now() - 200 * 3600_000),
          isOpen: false,
        },
      }
    );
    await payDb.collection('pay_payment_attempts').insertOne({
      attemptId: `att_${crypto.randomUUID()}`,
      bookingId,
      agreementId: `agr_${crypto.randomUUID()}`,
      agreementVersion: 1,
      brandId: `brand_m8_e2e_${RUN_ID}`,
      creatorId,
      idempotencyKey: `idem_${crypto.randomUUID()}`,
      provider: 'RAZORPAY',
      status: 'CAPTURED',
      isActive: true,
      holdOrSettlementStatus: 'ROUTE_HELD',
      expiresAt: new Date(Date.now() + 3600_000),
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await postLedgerEntry({
      idempotencyKey: `m8_e2e_escrow:${bookingId}`,
      bookingId,
      eventType: 'PAYMENT_CAPTURED_TO_ESCROW',
      actorId: 'e2e_seed',
      actorRole: 'SYSTEM',
      reason: 'E2E escrow seed',
      lines: [
        {
          accountCode: 'BRAND_PAYMENT_CLEARING',
          ownerType: 'PLATFORM',
          ownerId: 'platform',
          direction: 'DEBIT',
          amountPaise: 1239000n,
        },
        {
          accountCode: 'ESCROW_HELD',
          ownerType: 'BRAND',
          ownerId: `brand_m8_e2e_${RUN_ID}`,
          direction: 'CREDIT',
          amountPaise: 1239000n,
        },
      ],
    });
    await evaluateAndReleaseBookingEarning({ bookingId, actorId: 'e2e_seed' });
    await upsertCreatorPanKyc({
      creatorId,
      pan: 'ABCDE1234F',
      panStatus: 'VERIFIED',
      provider: 'TEST_ADAPTER',
      providerRef: 'e2e_pan_1',
    });
    await addOrReplaceCreatorBankAccount({
      creatorId,
      accountHolderName: 'E2E M8 Creator',
      ifsc: 'HDFC0001234',
      accountNumber: `${Date.now()}5678`,
      validationStatus: 'VERIFIED',
      validationProvider: 'TEST_ADAPTER',
      coolingOffHours: 24,
    });
  });

  test.afterAll(async () => {
    if (mongoClient) {
      const payDb = mongoClient.db(PAYMENTS_DB);
      const idDb = mongoClient.db('adzunova_identity');
      if (bookingId) {
        await payDb.collection('pay_bookings').deleteMany({ bookingId });
        await payDb.collection('pay_payment_attempts').deleteMany({ bookingId });
        await payDb.collection('pay_creator_earnings').deleteMany({ bookingId });
      }
      if (creatorId) {
        await payDb.collection('pay_creator_kyc').deleteMany({ creatorId });
        await payDb.collection('pay_creator_bank_accounts').deleteMany({ creatorId });
        await idDb.collection('users').deleteOne({ _id: new ObjectId(creatorId) });
      }
      await mongoClient.close();
    }
    await closePaymentsDb();
  });

  test('displays ledger-backed ₹9,500 available balance, masked KYC/bank, and unconfigured provider state', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.fill('input[type="email"]', CREATOR_EMAIL);
    await page.fill('input[type="password"]', TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/creator/);

    await page.goto('/creator/earnings');
    await expect(page.getByText('₹9,500').first()).toBeVisible();
    await expect(page.getByText('ABCDE****F')).toBeVisible();
    await expect(page.getByText('Bank verification not configured. Withdrawals remain unavailable.')).toBeVisible();
    await expect(page.getByText(`CREATOR_WALLET (CREDIT) · ${bookingId}`)).toBeVisible();
  });
});
