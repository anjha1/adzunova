import crypto from 'node:crypto';
import type { StaffAuditLogRecord } from '../domain/staff-store';

export function verifyAuditLogChain(logs: StaffAuditLogRecord[]): {
  valid: boolean;
  brokenAtSeq?: number;
} {
  let expectedPrevHash = '0'.repeat(64);

  for (let i = 0; i < logs.length; i++) {
    const entry = logs[i];
    if (entry.seq !== i + 1) {
      return { valid: false, brokenAtSeq: entry.seq };
    }
    if (entry.prevHash !== expectedPrevHash) {
      return { valid: false, brokenAtSeq: entry.seq };
    }

    const payload = JSON.stringify({
      seq: entry.seq,
      id: entry.id,
      actorStaffId: entry.actorStaffId ?? null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      reason: entry.reason ?? null,
      metadata: entry.metadata ?? {},
      prevHash: entry.prevHash,
      createdAt:
        entry.createdAt instanceof Date
          ? entry.createdAt.toISOString()
          : new Date(entry.createdAt).toISOString(),
    });
    const recomputed = crypto.createHash('sha256').update(payload).digest('hex');
    if (recomputed !== entry.entryHash) {
      return { valid: false, brokenAtSeq: entry.seq };
    }

    expectedPrevHash = entry.entryHash;
  }

  return { valid: true };
}
