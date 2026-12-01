export type AccountUsername = 'LND' | 'QA';

export const ACCOUNT_INSPECTOR_NAMES: Record<AccountUsername, string> = {
  LND: 'John Dave B. De Leon, FSCO',
  QA: 'Celine Joy Sanchez, FSCO',
};

export interface ActiveUserAccount {
  username: AccountUsername;
  displayName: string;
  department: string;
  inspectorName: string;
  uid: string;
  signedInAt: string;
}

export function getAccountInspectorName(
  account: ActiveUserAccount | null | undefined
): string {
  if (!account) return '';
  return (
    account.inspectorName ||
    ACCOUNT_INSPECTOR_NAMES[account.username] ||
    account.displayName ||
    account.username
  );
}

// Keep the authenticated session token strictly in JS memory (never in localStorage/sessionStorage).
let inMemoryAuthToken: string | null = null;

export function getAuthBearerToken(): string | null {
  return inMemoryAuthToken;
}

export function clearAuthBearerToken(): void {
  inMemoryAuthToken = null;
}

export async function loginWithUsernameAndPin(
  username: string,
  pin: string
): Promise<{ account: ActiveUserAccount }> {
  const cleanUsername = username.trim().toUpperCase();
  const cleanPin = pin.replace(/\D/g, '');

  let res: Response;
  try {
    res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: cleanUsername,
        pin: cleanPin,
      }),
    });
  } catch {
    throw new Error(
      'Unable to reach the authentication server. Check your connection and try again.'
    );
  }

  let data: {
    ok?: boolean;
    token?: string;
    account?: ActiveUserAccount;
    error?: string;
  } = {};
  try {
    data = (await res.json()) as typeof data;
  } catch {
    // Non-JSON response fallback
  }

  if (!res.ok || !data.ok || !data.token || !data.account) {
    throw new Error(
      data.error ||
        'Invalid username or PIN code. Please check your credentials and try again.'
    );
  }

  inMemoryAuthToken = data.token;
  return { account: data.account };
}

export async function verifyActiveAccountPin(
  pin: string
): Promise<{ ok: boolean; error?: string }> {
  const token = inMemoryAuthToken;
  if (!token) {
    return {
      ok: false,
      error: 'Your session has expired. Please sign in again to continue.',
    };
  }

  const cleanPin = pin.replace(/\D/g, '');

  let res: Response;
  try {
    res = await fetch('/api/auth/verify-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ pin: cleanPin }),
    });
  } catch {
    return {
      ok: false,
      error:
        'Unable to verify PIN while offline. Reconnect to the server and try again.',
    };
  }

  let data: { ok?: boolean; error?: string } = {};
  try {
    data = (await res.json()) as typeof data;
  } catch {
    // Non-JSON response fallback
  }

  if (!res.ok || !data.ok) {
    return {
      ok: false,
      error: data.error || 'Invalid PIN code. Deletion was blocked.',
    };
  }

  return { ok: true };
}

export async function logoutActiveAccount(): Promise<void> {
  const token = inMemoryAuthToken;
  inMemoryAuthToken = null;
  if (!token) return;
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    // Best-effort server token revocation; local in-memory token is already cleared
  }
}
