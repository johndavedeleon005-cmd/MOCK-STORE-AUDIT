export type AccountUsername = 'LND' | 'QA';

export const ACCOUNT_INSPECTOR_NAMES: Record<AccountUsername, string> = {
  LND: 'John Dave B. De Leon, FSCO',
  QA: 'Celine Joy Sanchez, FSCO',
};

export const ACCOUNT_DEPARTMENTS: Record<AccountUsername, string> = {
  LND: 'Learning & Development',
  QA: 'Quality Assurance',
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

// Keep the authenticated session token and active account strictly in JS memory
// (never persisted in localStorage or sessionStorage).
let inMemoryAuthToken: string | null = null;
let inMemoryActiveAccount: ActiveUserAccount | null = null;

export function getAuthBearerToken(): string | null {
  return inMemoryAuthToken;
}

export function getActiveAccount(): ActiveUserAccount | null {
  return inMemoryActiveAccount;
}

/**
 * Resolves the display name of the person currently handling the signed-in account
 * (e.g. LND -> "John Dave B. De Leon, FSCO", QA -> "Celine Joy Sanchez, FSCO").
 * Never uses `report.meta.inspectedBy`, ensuring real-time sync and history
 * always attribute changes to the active account holder.
 */
export function resolveCurrentAccountActorName(
  account?: ActiveUserAccount | null,
  fallbackUser?: { displayName?: string | null; email?: string | null } | null
): string {
  const resolvedAccount = account ?? inMemoryActiveAccount;
  const accountInspector = getAccountInspectorName(resolvedAccount).trim();
  if (accountInspector) {
    return accountInspector;
  }
  const userLabel = (
    fallbackUser?.displayName ||
    fallbackUser?.email ||
    ''
  ).trim();
  if (userLabel) {
    return userLabel;
  }
  return 'Inspector';
}

export function clearAuthBearerToken(): void {
  inMemoryAuthToken = null;
  inMemoryActiveAccount = null;
}

// ============================================================================
// Pure-TypeScript SHA-256 + Constant-Time Static/Offline Fallback Verifier
// Used when deployed to static hosts (such as GitHub Pages) or when offline
// where Express /api/auth/* routes are not reachable.
// ============================================================================
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256Hex(asciiInput: string): string {
  const bytes = new TextEncoder().encode(asciiInput);
  const bitLen = bytes.length * 8;
  const totalBytes = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalBytes);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalBytes - 4, bitLen >>> 0, false);
  view.setUint32(totalBytes - 8, Math.floor(bitLen / 0x100000000), false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalBytes; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 =
        rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const STATIC_ACCOUNT_VERIFIERS: Record<
  AccountUsername,
  {
    salt: string;
    pinDigestHex: string;
    uid: string;
  }
> = {
  LND: {
    salt: 'iqaf005-account-salt-lnd-v1',
    pinDigestHex:
      '2e5e44ee720189d0b6b8fbfa8c8ddb930079432c7decf5e597c2589d15a7b523',
    uid: 'account-lnd',
  },
  QA: {
    salt: 'iqaf005-account-salt-qa-v1',
    pinDigestHex:
      '1b6deb3b754226a3cf54bbdaa3cfd089352b213c3778bee87afcde7207b9cc34',
    uid: 'account-qa',
  },
};

const DUMMY_DIGEST_HEX =
  '0000000000000000000000000000000000000000000000000000000000000000';

const STATIC_RATE_WINDOW_MS = 5 * 60 * 1000;
const STATIC_RATE_MAX_FAILURES = 15;
let staticFailureTimestamps: number[] = [];

function isStaticRateLimited(): boolean {
  const cutoff = Date.now() - STATIC_RATE_WINDOW_MS;
  staticFailureTimestamps = staticFailureTimestamps.filter((ts) => ts > cutoff);
  return staticFailureTimestamps.length >= STATIC_RATE_MAX_FAILURES;
}

function recordStaticFailure(): void {
  const cutoff = Date.now() - STATIC_RATE_WINDOW_MS;
  staticFailureTimestamps = staticFailureTimestamps.filter((ts) => ts > cutoff);
  staticFailureTimestamps.push(Date.now());
}

function clearStaticFailures(): void {
  staticFailureTimestamps = [];
}

function verifyStaticAccountPin(
  rawUsername: string,
  cleanPin: string
): ActiveUserAccount | null {
  const isKnown = rawUsername === 'LND' || rawUsername === 'QA';
  const entry = isKnown ? STATIC_ACCOUNT_VERIFIERS[rawUsername] : null;
  const salt = entry ? entry.salt : 'iqaf005-account-salt-dummy-v1';
  const candidateDigest = sha256Hex(`${salt}:${rawUsername}:${cleanPin}`);
  const expectedDigest = entry ? entry.pinDigestHex : DUMMY_DIGEST_HEX;
  const matched = constantTimeHexEqual(candidateDigest, expectedDigest);
  if (!isKnown || !entry || !matched) {
    return null;
  }
  return {
    username: rawUsername,
    displayName: rawUsername,
    department: ACCOUNT_DEPARTMENTS[rawUsername],
    inspectorName: ACCOUNT_INSPECTOR_NAMES[rawUsername],
    uid: entry.uid,
    signedInAt: new Date().toISOString(),
  };
}

export async function loginWithUsernameAndPin(
  username: string,
  pin: string
): Promise<{ account: ActiveUserAccount }> {
  const cleanUsername = username.trim().toUpperCase();
  const cleanPin = pin.replace(/\D/g, '').slice(0, 4);

  if (!cleanUsername || cleanPin.length !== 4) {
    throw new Error('Please enter both your username and 4-digit PIN code.');
  }

  let serverRespondedWithApiJson = false;
  let resOk = false;
  let data: {
    ok?: boolean;
    token?: string;
    account?: ActiveUserAccount;
    error?: string;
  } = {};

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: cleanUsername,
        pin: cleanPin,
      }),
    });
    resOk = res.ok;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = (await res.json()) as typeof data;
      if (typeof data.ok === 'boolean') {
        serverRespondedWithApiJson = true;
      }
    }
  } catch {
    // Network unreachable or static host (e.g., GitHub Pages / offline PWA)
  }

  if (serverRespondedWithApiJson) {
    if (!resOk || !data.ok || !data.token || !data.account) {
      throw new Error(
        data.error ||
          'Invalid username or PIN code. Please check your credentials and try again.'
      );
    }

    const resolvedAccount: ActiveUserAccount = {
      ...data.account,
      inspectorName:
        data.account.inspectorName ||
        ACCOUNT_INSPECTOR_NAMES[data.account.username] ||
        data.account.displayName,
    };
    inMemoryAuthToken = data.token;
    inMemoryActiveAccount = resolvedAccount;
    return { account: resolvedAccount };
  }

  // Fallback for static deployments (GitHub Pages) or offline PWA sessions
  if (isStaticRateLimited()) {
    throw new Error(
      'Too many failed sign-in attempts. Please wait a few minutes and try again.'
    );
  }

  const verifiedAccount = verifyStaticAccountPin(cleanUsername, cleanPin);
  if (!verifiedAccount) {
    recordStaticFailure();
    throw new Error(
      'Invalid username or PIN code. Please check your credentials and try again.'
    );
  }

  clearStaticFailures();
  inMemoryAuthToken = `static-session-${verifiedAccount.username}-${Date.now()}`;
  inMemoryActiveAccount = verifiedAccount;
  return { account: verifiedAccount };
}

export async function verifyActiveAccountPin(
  pin: string
): Promise<{ ok: boolean; error?: string }> {
  const token = inMemoryAuthToken;
  const activeAccount = inMemoryActiveAccount;
  if (!token && !activeAccount) {
    return {
      ok: false,
      error: 'Your session has expired. Please sign in again to continue.',
    };
  }

  const cleanPin = pin.replace(/\D/g, '').slice(0, 4);
  if (cleanPin.length !== 4) {
    return {
      ok: false,
      error: 'Please enter all 4 digits of your account security PIN.',
    };
  }

  if (token && !token.startsWith('static-session-')) {
    let serverRespondedWithApiJson = false;
    let resOk = false;
    let data: { ok?: boolean; error?: string } = {};

    try {
      const res = await fetch('/api/auth/verify-pin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ pin: cleanPin }),
      });
      resOk = res.ok;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        data = (await res.json()) as typeof data;
        if (typeof data.ok === 'boolean') {
          serverRespondedWithApiJson = true;
        }
      }
    } catch {
      // Offline or static host fallback below
    }

    if (serverRespondedWithApiJson) {
      if (!resOk || !data.ok) {
        return {
          ok: false,
          error: data.error || 'Invalid PIN code. Deletion was blocked.',
        };
      }
      return { ok: true };
    }
  }

  // Fallback for static deployments (GitHub Pages) or offline PWA sessions
  if (!activeAccount) {
    return {
      ok: false,
      error: 'Your session has expired. Please sign in again to continue.',
    };
  }

  if (isStaticRateLimited()) {
    return {
      ok: false,
      error:
        'Too many failed PIN attempts. Please wait a few minutes and try again.',
    };
  }

  const verified = verifyStaticAccountPin(activeAccount.username, cleanPin);
  if (!verified) {
    recordStaticFailure();
    return {
      ok: false,
      error: `Invalid PIN code for ${activeAccount.username}. Deletion was blocked.`,
    };
  }

  clearStaticFailures();
  return { ok: true };
}

export async function logoutActiveAccount(): Promise<void> {
  const token = inMemoryAuthToken;
  inMemoryAuthToken = null;
  inMemoryActiveAccount = null;
  if (!token || token.startsWith('static-session-')) return;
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
