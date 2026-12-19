export const ADMIN_API_URL = (
  process.env.ADMIN_API_URL?.trim() || 'http://127.0.0.1:4102'
).replace(/\/+$/, '');

export const ADMIN_INTERNAL_API_SECRET =
  process.env.ADMIN_INTERNAL_API_SECRET?.trim() ||
  process.env.AUTH_SESSION_SECRET?.trim() ||
  'dev-only-admin-internal-secret-change-in-prod-32c';

export async function callAdminApi<T>(
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown; timeoutMs?: number }
): Promise<{ status: number; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 8000);

  try {
    const response = await fetch(`${ADMIN_API_URL}${path}`, {
      method: init.method,
      headers: {
        'Content-Type': 'application/json',
        'x-admin-internal-secret': ADMIN_INTERNAL_API_SECRET,
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      signal: controller.signal,
    });

    const data = (await response.json().catch(() => null)) as T | null;
    return { status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}
