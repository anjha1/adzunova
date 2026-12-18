#!/usr/bin/env node
/**
 * Idempotent bootstrap script to activate the CA-approved launch no-GST fee config
 * (cfg_2026_launch_no_gst) in adzunova_payments.pay_config_versions.
 *
 * Dry-run by default. Pass --apply to write.
 * Never modifies existing bookings, agreements, ledger entries, or receipts.
 */
import { createRequire } from 'node:module';

const require = createRequire(new URL('../packages/payments-db/package.json', import.meta.url));
const { MongoClient } = require('mongodb');

const APPLY = process.argv.includes('--apply');
const VERSION = 'cfg_2026_launch_no_gst';

async function main() {
  const uri = process.env.MONGODB_URI?.trim();
  const dbName = process.env.PAYMENTS_MONGODB_DB_NAME?.trim() || 'adzunova_payments';
  if (!uri) {
    console.error('MONGODB_URI is required.');
    process.exit(1);
  }

  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = client.db(dbName);
    const col = db.collection('pay_config_versions');
    const existing = await col.findOne({ version: VERSION });
    const currentActive = await col.findOne({ isActive: true }, { sort: { effectiveFrom: -1, createdAt: -1 } });

    const doc = {
      version: VERSION,
      effectiveFrom: '2026-12-18T00:00:00.000Z',
      brandFeeBps: 500,
      creatorFeeBps: 500,
      gstBps: 0,
      gstTcsBps: 0,
      defaultTdsBps: 0,
      offerExpiryHours: 72,
      signWindowHours: 120,
      paymentWindowHours: 48,
      reviewSlaHours: 120,
      holdPeriodHours: 168,
      disputeWindowHours: 168,
      minWithdrawalPaise: 50000,
      isActive: true,
      notes: 'CA-approved launch tax treatment: 0% GST collection on brand-to-creator checkout flow.',
      updatedAt: new Date(),
    };

    console.log('[bootstrap-launch-fee-config]', {
      mode: APPLY ? 'APPLY' : 'DRY_RUN',
      dbName,
      currentActiveVersion: currentActive?.version ?? null,
      targetVersion: VERSION,
      alreadyExists: Boolean(existing),
      gstBps: doc.gstBps,
      gstTcsBps: doc.gstTcsBps,
      defaultTdsBps: doc.defaultTdsBps,
      brandFeeBps: doc.brandFeeBps,
      creatorFeeBps: doc.creatorFeeBps,
    });

    if (!APPLY) {
      console.log('Dry run complete. Re-run with --apply to persist.');
      return;
    }

    await col.updateMany({ version: { $ne: VERSION }, isActive: true }, { $set: { isActive: false } });
    await col.updateOne(
      { version: VERSION },
      { $set: doc, $setOnInsert: { createdAt: new Date() } },
      { upsert: true }
    );
    console.log(`Activated ${VERSION} in ${dbName}.pay_config_versions.`);
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
