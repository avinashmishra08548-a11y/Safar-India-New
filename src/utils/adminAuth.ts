/**
 * In-Memory Admin Session Store (SafarIndiaCabs)
 * ----------------------------------------------
 * Security rule: Admin Bearer tokens are kept strictly in runtime JavaScript
 * memory — never persisted to localStorage or sessionStorage.
 */

export interface AdminAuthStatus {
  configured: boolean;
  mode: 'env' | 'claimed' | 'setup_required';
  authenticated: boolean;
}

export interface AdminAuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  ip: string;
  action: string;
  target: string;
  details: Record<string, unknown>;
}

let inMemoryAdminToken = '';
let inMemoryTokenExpiresAt = 0;

export function getAdminToken(): string {
  if (!inMemoryAdminToken) return '';
  if (inMemoryTokenExpiresAt > 0 && Date.now() > inMemoryTokenExpiresAt) {
    inMemoryAdminToken = '';
    inMemoryTokenExpiresAt = 0;
    return '';
  }
  return inMemoryAdminToken;
}

export function isAdminAuthenticated(): boolean {
  return Boolean(getAdminToken());
}

export function setAdminToken(token: string, expiresAtIso?: string): void {
  inMemoryAdminToken = token;
  inMemoryTokenExpiresAt = expiresAtIso ? Date.parse(expiresAtIso) || 0 : 0;
}

export function clearAdminToken(): void {
  inMemoryAdminToken = '';
  inMemoryTokenExpiresAt = 0;
}

export function getAdminAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getAdminToken();
  if (!token) return { ...extra };
  return {
    ...extra,
    Authorization: `Bearer ${token}`,
  };
}

export async function checkAdminAuthStatus(): Promise<AdminAuthStatus> {
  const res = await fetch('/api/bookings?action=admin_status', {
    method: 'GET',
    headers: getAdminAuthHeaders({ Accept: 'application/json' }),
  });
  const data = await res.json().catch(() => ({}));
  return {
    configured: Boolean(data.configured),
    mode: data.mode || 'setup_required',
    authenticated: Boolean(data.authenticated && getAdminToken()),
  };
}

export async function loginAdmin(passcode: string, label = 'Owner'): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'admin_login', passcode, label }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success || !data.token) {
    return { ok: false, error: data.error || 'Invalid passcode.' };
  }
  setAdminToken(data.token, data.expiresAt);
  return { ok: true };
}

export async function setupFirstRunAdmin(
  passcode: string,
  label = 'Owner'
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'admin_setup', passcode, label }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success || !data.token) {
    return { ok: false, error: data.error || 'Unable to configure admin passcode.' };
  }
  setAdminToken(data.token, data.expiresAt);
  return { ok: true };
}

export async function fetchAdminAuditLogs(limit = 50): Promise<AdminAuditLogEntry[]> {
  const res = await fetch(`/api/bookings?action=admin_audit_logs&limit=${limit}`, {
    method: 'GET',
    headers: getAdminAuthHeaders({ Accept: 'application/json' }),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data.logs) ? data.logs : [];
}
