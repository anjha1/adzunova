import { Suspense } from 'react';
import { AdminLoginCard, type LoginUiState } from '@/components/admin-login-card';

const ALLOWED_STATES = new Set<LoginUiState>([
  'idle',
  'loading',
  'redirecting',
  'denied',
  'rate_limited',
  'suspended',
  'invite_invalid',
  'maintenance',
  'google_unreachable',
  'passkey_required',
  'enrollment_required',
]);

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; invite?: string }>;
}) {
  const params = await searchParams;
  const rawState = params.state as LoginUiState | undefined;
  const initialState: LoginUiState =
    rawState && ALLOWED_STATES.has(rawState) ? rawState : 'idle';

  return <AdminLoginCard initialState={initialState} inviteToken={params.invite} />;
}

export default function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; invite?: string }>;
}) {
  return (
    <Suspense fallback={<AdminLoginCard initialState="loading" />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
