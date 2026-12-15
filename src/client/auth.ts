export type PortalRole = 'mestre' | 'player';

export interface AuthUser {
  id: number;
  uid: string;
  username: string;
  email: string;
  displayName: string;
  role: PortalRole;
}

type AuthListener = (user: AuthUser | null, token: string) => void;

let cachedToken = '';
let currentUser: AuthUser | null = null;
const listeners = new Set<AuthListener>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener(currentUser, cachedToken);
  }
}

function setMemorySession(user: AuthUser | null, token: string): void {
  currentUser = user;
  cachedToken = token;
}

async function postAuthJson(
  url: string,
  payload: Record<string, unknown>,
  bearerToken?: string,
): Promise<{ user: AuthUser; token: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const contentType = (res.headers.get('Content-Type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType !== 'application/json') {
    throw new Error(`O servidor respondeu sem JSON (${res.status}).`);
  }
  const data = (await res.json()) as {
    user?: AuthUser;
    token?: string;
    error?: string;
  };
  if (!res.ok || !data.user || !data.token) {
    throw new Error(data.error || `Falha na autenticação (${res.status}).`);
  }
  return { user: data.user, token: data.token };
}

export async function getToken(): Promise<string> {
  return cachedToken;
}

export function getCachedToken(): string {
  return cachedToken;
}

export function getCurrentUser(): AuthUser | null {
  return currentUser;
}

export async function registerWithPassword(input: {
  username: string;
  password: string;
  displayName?: string;
  role: PortalRole;
}): Promise<{ user: AuthUser; token: string }> {
  const normalizedRole: PortalRole = input.role === 'player' ? 'player' : 'mestre';
  const session = await postAuthJson('/api/auth/register', {
    username: input.username,
    password: input.password,
    display_name: input.displayName || '',
    role: normalizedRole,
  });
  setMemorySession(session.user, session.token);
  notifyListeners();
  return session;
}

export async function loginWithPassword(input: {
  username: string;
  password: string;
  role?: PortalRole;
}): Promise<{ user: AuthUser; token: string }> {
  const normalizedRole: PortalRole | undefined =
    input.role === 'player' ? 'player' : input.role === 'mestre' ? 'mestre' : undefined;
  const session = await postAuthJson('/api/auth/login', {
    username: input.username,
    password: input.password,
    ...(normalizedRole ? { role: normalizedRole } : {}),
  });
  setMemorySession(session.user, session.token);
  notifyListeners();
  return session;
}

export async function switchRole(role: PortalRole): Promise<{ user: AuthUser; token: string }> {
  if (!cachedToken) {
    throw new Error('Sessão expirada. Entre novamente para continuar.');
  }
  const normalizedRole: PortalRole = role === 'player' ? 'player' : 'mestre';
  const session = await postAuthJson(
    '/api/auth/session',
    { role: normalizedRole },
    cachedToken,
  );
  setMemorySession(session.user, session.token);
  return session;
}

export async function signOutUser(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // Clearing in-memory credentials is authoritative even if network logout fails.
  }
  setMemorySession(null, '');
  notifyListeners();
}

export function onAuthChange(callback: AuthListener): () => void {
  listeners.add(callback);
  callback(currentUser, cachedToken);
  return () => {
    listeners.delete(callback);
  };
}
