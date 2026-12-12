import path from 'node:path';
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import {
  bootstrapSuperAdminWithPassword,
  generateBootstrapInvite,
} from '../auth/governance-service';
import { loadConfig } from '../config';
import { MongoStaffStore } from '../infrastructure/mongo-staff-store';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1]?.trim() : undefined;
}

async function main() {
  const email = getArg('--email');
  const password = getArg('--password');
  const displayName = getArg('--name');

  if (!email) {
    console.error(
      'Usage: pnpm --filter @adzunova/admin-api bootstrap -- --email <email> [--password <password>] [--name <display-name>]'
    );
    process.exit(1);
  }

  const config = loadConfig();
  if (!config.mongodbUri) {
    console.error('MONGODB_URI is required to run bootstrap.');
    process.exit(1);
  }

  const client = new MongoClient(config.mongodbUri);
  await client.connect();
  try {
    const store = new MongoStaffStore(client.db(config.mongodbDbName));
    await store.ensureIndexes();

    if (password) {
      const created = await bootstrapSuperAdminWithPassword({
        email,
        password,
        displayName,
        store,
      });
      console.log('\n=== SUPER ADMIN BOOTSTRAP ACCOUNT CREATED ===');
      console.log('Staff ID:', created.staffId);
      console.log('Email:', created.email);
      console.log('Status: PENDING_ENROLLMENT (enroll 2 passkeys on first login)');
      console.log('Bootstrap is now permanently disabled.\n');
    } else {
      const { inviteUrl, expiresAt } = await generateBootstrapInvite({
        email,
        adminOrigin: config.adminOrigin,
        store,
      });
      console.log('\n=== ONE-TIME SUPER ADMIN BOOTSTRAP LINK ===');
      console.log('URL (valid once, expires at', expiresAt.toISOString() + '):');
      console.log(inviteUrl);
      console.log('This bootstrap command will permanently disable itself once passkey enrollment completes.\n');
    }
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('[bootstrap] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
