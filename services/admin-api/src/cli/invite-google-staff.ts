import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import { hashOpaqueToken } from '../auth/login-policy';
import { loadConfig } from '../config';
import { MongoStaffStore } from '../infrastructure/mongo-staff-store';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1]?.trim() : undefined;
}

async function main() {
  const email = getArg('--email')?.toLowerCase();
  const role = (getArg('--role') || 'SUPER_ADMIN').toUpperCase();
  const apply = process.argv.includes('--apply');

  if (!email) {
    console.error(
      'Usage: pnpm --filter @adzunova/admin-api invite-staff -- --email <google-email> [--role SUPER_ADMIN|PLATFORM_ADMIN] [--apply]'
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
    const db = client.db(config.mongodbDbName);
    const store = new MongoStaffStore(db);
    await store.ensureIndexes();

    const existingAccount = await store.findAccountByEmail(email);
    const existingInvite = await db
      .collection('staff_invitations')
      .findOne({ email, usedAt: null, expiresAt: { $gt: new Date() } });

    if (existingAccount) {
      console.log(
        `[invite-staff] Staff account already exists for ${email} (id=${existingAccount.id}, role=${existingAccount.primaryRole}, status=${existingAccount.status}).`
      );
    }

    if (existingInvite) {
      console.log(
        `[invite-staff] Active unused invitation already exists for ${email} (expiresAt=${existingInvite.expiresAt}).`
      );
      return;
    }

    if (!apply) {
      console.log(
        `[DRY-RUN] Would create a 48h single-use invitation for ${email} with role=${role} on ${config.adminOrigin}. Pass --apply to write.`
      );
      return;
    }

    const now = new Date();
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const invitationId = crypto.randomUUID();
    await store.createInvitation({
      id: invitationId,
      email,
      role,
      tokenHash: hashOpaqueToken(rawToken),
      invitedBy: null,
      approvedBy: existingAccount?.id ?? 'system-cli',
      requiresDualApproval: false,
      expiresAt: new Date(now.getTime() + 48 * 60 * 60 * 1000),
      usedAt: null,
      createdAt: now,
    });

    await store.appendAuditLog({
      action: 'ADMIN_GOOGLE_INVITE_ISSUED',
      targetType: 'staff_invitation',
      targetId: invitationId,
      metadata: { email, role },
    });

    const inviteUrl = `${config.adminOrigin.replace(/\/$/, '')}/login?invite=${encodeURIComponent(rawToken)}`;
    console.log('\n=== SINGLE-USE GOOGLE STAFF INVITATION ===');
    console.log('Email:', email);
    console.log('Role:', role);
    console.log('Invite URL (valid once, 48h):');
    console.log(inviteUrl);
    console.log(
      'After first denied/bound login in allowlist_sub mode, read maskedSub from server logs or Google sub from staff_identities.\n'
    );
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error('[invite-staff] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
