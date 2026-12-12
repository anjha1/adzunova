CREATE SCHEMA IF NOT EXISTS staff;

CREATE TABLE IF NOT EXISTS staff.schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff.staff_accounts (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  primary_role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_ENROLLMENT',
  conflict_linked_user_ids TEXT[] NOT NULL DEFAULT '{}',
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff.staff_identities (
  id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL DEFAULT 'google',
  google_sub TEXT NOT NULL UNIQUE,
  verified_email TEXT NOT NULL,
  hosted_domain TEXT,
  bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (staff_id, provider)
);

CREATE TABLE IF NOT EXISTS staff.staff_role_grants (
  id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  role TEXT NOT NULL,
  granted_by UUID REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff.staff_webauthn_credentials (
  id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  credential_id TEXT NOT NULL UNIQUE,
  public_key BYTEA NOT NULL,
  counter BIGINT NOT NULL DEFAULT 0,
  transports TEXT[] NOT NULL DEFAULT '{}',
  device_type TEXT NOT NULL DEFAULT 'singleDevice',
  backed_up BOOLEAN NOT NULL DEFAULT FALSE,
  is_hardware_key BOOLEAN NOT NULL DEFAULT FALSE,
  label TEXT NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff.staff_sessions (
  id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'ACTIVE',
  mfa_verified_at TIMESTAMPTZ,
  step_up_until TIMESTAMPTZ,
  ip_hash TEXT NOT NULL,
  country TEXT,
  user_agent TEXT,
  idle_expires_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_sessions_staff_active
  ON staff.staff_sessions(staff_id, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS staff.staff_invitations (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff.staff_recovery_codes (
  id UUID PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff.staff_audit_logs (
  seq BIGSERIAL PRIMARY KEY,
  id UUID NOT NULL UNIQUE,
  actor_staff_id UUID REFERENCES staff.staff_accounts(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT,
  ip_hash TEXT,
  request_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION staff.prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'staff.staff_audit_logs is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_staff_audit_logs_immutable ON staff.staff_audit_logs;
CREATE TRIGGER trg_staff_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON staff.staff_audit_logs
  FOR EACH ROW EXECUTE FUNCTION staff.prevent_audit_log_mutation();

CREATE TABLE IF NOT EXISTS staff.staff_bootstrap_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token_hash TEXT,
  expires_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  disabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff.staff_break_glass (
  id UUID PRIMARY KEY,
  custodian_a_hash TEXT NOT NULL,
  custodian_b_hash TEXT NOT NULL,
  activated_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  incident_id TEXT,
  deactivated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
