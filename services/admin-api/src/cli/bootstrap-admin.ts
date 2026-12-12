import { MongoClient } from 'mongodb';
import { generateBootstrapInvite } from '../auth/governance-service';
import { loadConfig } from '../config';
import { MongoStaffStore } from '../infrastructure/mongo-staff-store';

async function main() {
  const emailArgIdx = process.argv.indexOf('--email');
  const email = emailArgIdx >= 0 ? process.argv[emailArgIdx + 1]?.trim() : undefined;
  if (!email) {
    console.error('Usage: pnpm --filter @adzunova/admin-api bootstrap -- --email <admin-google-email>');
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
    const { inviteUrl, expiresAt } = await generateBootstrapInvite({
      email,
      adminOrigin: config.adminOrigin,
      store,
    });
    console.log('\n=== ONE-TIME SUPER ADMIN BOOTSTRAP LINK ===');
    console.log('URL (valid once, expires at', expiresAt.toISOString() + '):');
    console.log(inviteUrl);
    console.log('This bootstrap command will permanently disable itself once passkey enrollment completes.\n');
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('[bootstrap] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
