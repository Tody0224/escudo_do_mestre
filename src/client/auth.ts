import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onIdTokenChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export type PortalRole = 'mestre' | 'player';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

let cachedToken = '';
let pendingRole: PortalRole | null = null;
let lastSignedInRole: PortalRole | null = null;

export function setPendingRole(role: PortalRole | null): void {
  pendingRole = role === 'player' ? 'player' : role === 'mestre' ? 'mestre' : null;
}

export function getPendingRole(): PortalRole | null {
  return pendingRole;
}

export function getLastSignedInRole(): PortalRole | null {
  return lastSignedInRole;
}

export function clearPendingRole(): void {
  pendingRole = null;
}

export async function getToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    cachedToken = '';
    return '';
  }
  cachedToken = await user.getIdToken(forceRefresh);
  return cachedToken;
}

export function getCachedToken(): string {
  return cachedToken;
}

export function getCurrentUser(): User | null {
  return auth.currentUser;
}

export async function signInWithGoogle(role: PortalRole): Promise<{ user: User; role: PortalRole }> {
  const normalizedRole: PortalRole = role === 'player' ? 'player' : 'mestre';
  pendingRole = normalizedRole;
  lastSignedInRole = normalizedRole;
  const result = await signInWithPopup(auth, provider);
  cachedToken = await result.user.getIdToken();
  return { user: result.user, role: normalizedRole };
}

export async function signOutUser(): Promise<void> {
  cachedToken = '';
  pendingRole = null;
  lastSignedInRole = null;
  await signOut(auth);
}

export function onAuthChange(
  callback: (user: User | null, token: string) => void,
): () => void {
  return onIdTokenChanged(auth, async (user) => {
    if (!user) {
      cachedToken = '';
      callback(null, '');
      return;
    }
    try {
      cachedToken = await user.getIdToken();
    } catch {
      cachedToken = '';
    }
    callback(user, cachedToken);
  });
}
