import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { upsertUser, type DbUser } from '../db/users.ts';

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUser;
}

export type VerifyTokenFn = (token: string) => Promise<DecodedIdToken>;
export type UpsertUserFn = (
  uid: string,
  email: string,
  displayName?: string,
) => Promise<DbUser>;

export function createRequireAuth(
  verifyToken: VerifyTokenFn = (token) => adminAuth.verifyIdToken(token),
  syncUser: UpsertUserFn = (uid, email, displayName) => upsertUser(uid, email, displayName),
) {
  return function requireAuth(options: { allowQueryToken?: boolean } = {}) {
    return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
      let token = '';
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice('Bearer '.length).trim();
      } else if (
        options.allowQueryToken &&
        req.method === 'GET' &&
        typeof req.query.token === 'string'
      ) {
        token = req.query.token.trim();
      }

      if (!token) {
        res.status(401).json({ error: 'Autenticação obrigatória. Faça login para continuar.' });
        return;
      }

      try {
        const decoded = await verifyToken(token);
        const email = String(decoded.email || '').trim();
        if (!email) {
          res.status(401).json({ error: 'Conta sem e-mail verificado não autorizada.' });
          return;
        }
        const displayName = String(decoded.name || email.split('@')[0] || '');
        const dbUser = await syncUser(decoded.uid, email, displayName);
        req.firebaseUser = decoded;
        req.dbUser = dbUser;
        next();
      } catch (error) {
        console.error('Error verifying Firebase ID token or syncing user:', error);
        res.status(401).json({ error: 'Sessão inválida ou expirada. Faça login novamente.' });
      }
    };
  };
}

export const requireAuth = createRequireAuth();
