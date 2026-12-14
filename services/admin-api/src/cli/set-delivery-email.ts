import path from 'node:path';
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import { loadConfig } from '../config';
import { MongoStaffStore } from '../infrastructure/mongo-staff-store';
import { maskEmail } from '../notifications/email-otp-service';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1]?.trim() : undefined;
}

async function main() {
  const email = getArg('--email')?.toLowerCase();
  const deliveryEmail = getArg('--delivery-email')?.toLowerCase();
  const apply = process.argv.includes('--apply');

  if (!email || !deliveryEmail) {
    console.error(
      'Usage: pnpm --filter @adzunova/admin-api set-delivery-email -- --email <staff-email> --delivery-email <target-email> [--apply]'
    );
    process.exit(1);
  }

  const config = loadConfig();
  if (!config.mongodbUri) {
    console.error('MONGODB_URI is required.');
    process.exit(1);
  }

  const client = new MongoClient(config.mongodbUri);
  await client.connect();
  try {
    const store = new MongoStaffStore(client.db(config.mongodbDbName));
    const account = await store.findAccountByEmail(email);
    if (!account) {
      console.error(`Staff account not found for ${email}`);
      process.exit(1);
    }

    if (account.deliveryEmail?.toLowerCase() === deliveryEmail) {
      console.log(
        `[set-delivery-email] Already up to date for ${account.email} -> ${maskEmail(deliveryEmail)}`
      );
      return;
    }

    if (!apply) {
      console.log(
        `[DRY-RUN] Would update deliveryEmail for ${account.email} (${account.id}) to ${maskEmail(deliveryEmail)}. Pass --apply to write.`
      );
      return;
    }

    const now = new Date();
    await store.setStaffDeliveryEmail(account.id, deliveryEmail, now);
    await store.appendAuditLog({
      actorStaffId: account.id,
      action: 'ADMIN_DELIVERY_EMAIL_UPDATED',
      targetType: 'staff_account',
      targetId: account.id,
      metadata: { maskedDeliveryEmail: maskEmail(deliveryEmail) },
    });
    console.log(
      `[APPLIED] Updated deliveryEmail for ${account.email} -> ${maskEmail(deliveryEmail)}`
    );
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('[set-delivery-email] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
