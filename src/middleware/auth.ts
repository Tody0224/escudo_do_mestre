import type { Request, Response, NextFunction } from 'express';
import { findUserById, type DbUser } from '../db/users.ts';
import { verifySessionToken, type SessionPayload } from '../lib/password-auth.ts';

export interface AuthRequest extends Request {
  sessionPayload?: SessionPayload;
  dbUser?: DbUser;
}

export type VerifyTokenFn = (token: string) => Promise<SessionPayload> | SessionPayload;
export type LoadUserFn = (userId: number) => Promise<DbUser | null>;

export function createRequireAuth(
  verifyToken: VerifyTokenFn = (token) => verifySessionToken(token),
  loadUser: LoadUserFn = (userId) => findUserById(userId),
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
        const dbUser = await loadUser(decoded.userId);
        if (!dbUser) {
          res.status(401).json({ error: 'Conta não encontrada. Faça login novamente.' });
          return;
        }
        req.sessionPayload = decoded;
        req.dbUser = dbUser;
        next();
      } catch (error) {
        console.error('Error verifying session token:', error);
        res.status(401).json({ error: 'Sessão inválida ou expirada. Faça login novamente.' });
      }
    };
  };
}

export const requireAuth = createRequireAuth();
