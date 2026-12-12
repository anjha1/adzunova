export type SecurityAlertEvent =
  | 'ADMIN_BREAK_GLASS_ACTIVATED'
  | 'ADMIN_RECOVERY_CODE_USED'
  | 'ADMIN_RECOVERY_CODES_REGENERATED'
  | 'ADMIN_PASSKEY_ENROLLED'
  | 'ADMIN_PASSKEY_REVOKED'
  | 'ADMIN_PRIVILEGED_INVITE_CREATED';

export interface SecurityAlertPayload {
  event: SecurityAlertEvent;
  severity: 'HIGH' | 'CRITICAL';
  recipients: string[];
  actorStaffId?: string | null;
  targetId: string;
  summary: string;
  occurredAt: string;
}

export interface SecurityAlertSink {
  send(alert: SecurityAlertPayload): Promise<void>;
}

export class ConsoleSecurityAlertSink implements SecurityAlertSink {
  async send(alert: SecurityAlertPayload): Promise<void> {
    console.warn('[admin-security-alert]', JSON.stringify(alert));
  }
}

export function buildDefaultAlertRecipients(event: SecurityAlertEvent): string[] {
  const securityMailbox =
    process.env.ADMIN_SECURITY_ALERT_EMAIL?.trim() || 'security@adzunova.tech';
  const adminMailbox =
    process.env.ADMIN_BREAK_GLASS_ALERT_EMAIL?.trim() || 'admin@adzunova.tech';

  if (event === 'ADMIN_BREAK_GLASS_ACTIVATED') {
    return Array.from(new Set([securityMailbox, adminMailbox]));
  }
  return [securityMailbox];
}

export async function dispatchSecurityAlert(
  sink: SecurityAlertSink,
  input: Omit<SecurityAlertPayload, 'recipients' | 'occurredAt'>
): Promise<SecurityAlertPayload> {
  const payload: SecurityAlertPayload = {
    ...input,
    recipients: buildDefaultAlertRecipients(input.event),
    occurredAt: new Date().toISOString(),
  };
  await sink.send(payload).catch((err) => {
    console.error('[admin-security-alert] Failed to dispatch:', err instanceof Error ? err.message : err);
  });
  return payload;
}
