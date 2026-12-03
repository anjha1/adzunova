#!/usr/bin/env node
import { createRequire } from 'node:module';
import { runPaymentsIndexBootstrap } from '../../packages/payments-db/src/index-bootstrap.mjs';

const require = createRequire(new URL('../../packages/payments-db/package.json', import.meta.url));
const { MongoClient } = require('mongodb');

const DEFAULT_FEE_CONFIG = {
  version: 'cfg_2026_q4',
  brandFeeBps: 500,
  creatorFeeBps: 500,
  gstBps: 1800,
  defaultTdsBps: 0,
  offerExpiryHours: 72,
  signWindowHours: 120,
  paymentWindowHours: 48,
  reviewSlaHours: 120,
  holdPeriodHours: 168,
  disputeWindowHours: 168,
  minWithdrawalPaise: 50000n,
  isActive: true,
  createdBy: 'ops:bootstrap',
};

function parseArgs(argv) {
  const args = new Set(argv);
  return {
    apply: args.has('--apply'),
    enablePayments: args.has('--enable-payments'),
  };
}

async function main() {
  const { apply, enablePayments } = parseArgs(process.argv.slice(2));
  const uri = process.env.MONGODB_URI?.trim();
  const dbName = (process.env.PAYMENTS_MONGODB_DB_NAME || 'adzunova_payments').trim();

  if (!uri) {
    console.error('[payments-bootstrap] ERROR: MONGODB_URI is required.');
    process.exit(1);
  }

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();

  try {
    const db = client.db(dbName);
    const existingConfig = await db
      .collection('pay_config_versions')
      .findOne({ isActive: true }, { sort: { createdAt: -1 } });
    const existingFlag = await db
      .collection('pay_feature_flags')
      .findOne({ key: 'FEATURE_PAYMENTS' });

    const summary = {
      mode: apply ? 'APPLY' : 'DRY_RUN',
      dbName,
      currentActiveFeeConfigVersion: existingConfig?.version ?? null,
      currentDbFeaturePayments: existingFlag?.enabled === true,
      targetFeeConfig: {
        ...DEFAULT_FEE_CONFIG,
        minWithdrawalPaise: DEFAULT_FEE_CONFIG.minWithdrawalPaise.toString(),
      },
      targetDbFeaturePayments: enablePayments
        ? true
        : existingFlag?.enabled ?? false,
    };

    if (!apply) {
      console.log('[payments-bootstrap] Dry-run only (pass --apply to write):');
      console.log(JSON.stringify(summary, null, 2));
      return;
    }

    await runPaymentsIndexBootstrap('up', uri, dbName);

    const now = new Date();
    await db.collection('pay_config_versions').updateOne(
      { version: DEFAULT_FEE_CONFIG.version },
      {
        $setOnInsert: {
          ...DEFAULT_FEE_CONFIG,
          createdAt: now,
        },
      },
      { upsert: true }
    );

    if (enablePayments) {
      await db.collection('pay_feature_flags').updateOne(
        { key: 'FEATURE_PAYMENTS' },
        {
          $set: {
            key: 'FEATURE_PAYMENTS',
            enabled: true,
            updatedBy: 'ops:bootstrap',
            reason: 'Enabled via payments bootstrap script for test-mode checkout',
            updatedAt: now,
          },
          $setOnInsert: { createdAt: now },
        },
        { upsert: true }
      );
    } else {
      await db.collection('pay_feature_flags').updateOne(
        { key: 'FEATURE_PAYMENTS' },
        {
          $setOnInsert: {
            key: 'FEATURE_PAYMENTS',
            enabled: false,
            updatedBy: 'ops:bootstrap',
            reason: 'Initial default off until --enable-payments is passed',
            updatedAt: now,
            createdAt: now,
          },
        },
        { upsert: true }
      );
    }

    const verifyResult = await runPaymentsIndexBootstrap('verify', uri, dbName);
    const activeAfter = await db
      .collection('pay_config_versions')
      .findOne({ isActive: true }, { sort: { createdAt: -1 } });
    const flagAfter = await db
      .collection('pay_feature_flags')
      .findOne({ key: 'FEATURE_PAYMENTS' });

    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'APPLY',
          dbName,
          indexesVerified: verifyResult.ok,
          activeFeeConfigVersion: activeAfter?.version ?? null,
          dbFeaturePayments: flagAfter?.enabled === true,
        },
        null,
        2
      )
    );
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('[payments-bootstrap] Failed:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
