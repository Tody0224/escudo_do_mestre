import { eq } from 'drizzle-orm';
import { HttpError } from '../validation.ts';
import { db } from './index.ts';
import { users } from './schema.ts';

export type PortalRole = 'mestre' | 'player';

export interface DbUser {
  id: number;
  uid: string;
  username: string;
  email: string;
  displayName: string;
  role: PortalRole;
}

export interface UserWithPassword {
  user: DbUser;
  passwordHash: string;
}

function normalizeRole(role?: string | null): PortalRole {
  return role === 'player' ? 'player' : 'mestre';
}

function toDbUser(row: typeof users.$inferSelect): DbUser {
  const username = (row.username || row.email || '').trim().toLowerCase();
  return {
    id: row.id,
    uid: row.uid,
    username,
    email: row.email,
    displayName: row.displayName || username,
    role: normalizeRole(row.role),
  };
}

export async function findUserById(userId: number): Promise<DbUser | null> {
  try {
    const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    return row ? toDbUser(row) : null;
  } catch (error) {
    console.error('Database findUserById failed:', error);
    throw new Error('Falha ao consultar o usuário.', { cause: error });
  }
}

export async function findUserAuthByUsername(username: string): Promise<UserWithPassword | null> {
  try {
    const clean = username.trim().toLowerCase();
    const [row] = await db.select().from(users).where(eq(users.username, clean)).limit(1);
    if (!row) return null;
    return {
      user: toDbUser(row),
      passwordHash: row.passwordHash,
    };
  } catch (error) {
    console.error('Database findUserAuthByUsername failed:', error);
    throw new Error('Falha ao autenticar o usuário.', { cause: error });
  }
}

export async function createUserWithPassword(input: {
  username: string;
  passwordHash: string;
  displayName: string;
  role: PortalRole;
}): Promise<DbUser> {
  try {
    const cleanUsername = input.username.trim().toLowerCase();
    const cleanName = input.displayName.trim() || cleanUsername;
    const role = normalizeRole(input.role);
    const [row] = await db
      .insert(users)
      .values({
        uid: `local:${cleanUsername}`,
        username: cleanUsername,
        email: cleanUsername,
        passwordHash: input.passwordHash,
        displayName: cleanName,
        role,
      })
      .returning();

    return toDbUser(row);
  } catch (error: unknown) {
    const pgCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    if (pgCode === '23505') {
      throw new HttpError(409, 'Este nome de usuário já está em uso.');
    }
    console.error('Database createUserWithPassword failed:', error);
    throw new Error('Falha ao cadastrar o usuário.', { cause: error });
  }
}

export async function updateUserRole(userId: number, role: PortalRole): Promise<DbUser> {
  try {
    const result = await db
      .update(users)
      .set({ role: normalizeRole(role) })
      .where(eq(users.id, userId))
      .returning();
    const row = result[0];
    if (!row) {
      throw new HttpError(404, 'Usuário não encontrado.');
    }
    return toDbUser(row);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error('Database user role update failed:', error);
    throw new Error('Falha ao atualizar o papel de acesso.', { cause: error });
  }
}
