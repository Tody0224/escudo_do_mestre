import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

export type PortalRole = 'mestre' | 'player';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: PortalRole;
}

function normalizeRole(role?: string | null): PortalRole {
  return role === 'player' ? 'player' : 'mestre';
}

export async function upsertUser(
  uid: string,
  email: string,
  displayName = '',
  requestedRole?: PortalRole,
): Promise<DbUser> {
  try {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = displayName.trim();

    if (requestedRole) {
      const result = await db
        .insert(users)
        .values({
          uid,
          email: cleanEmail,
          displayName: cleanName,
          role: requestedRole,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: cleanEmail,
            displayName: cleanName,
            role: requestedRole,
          },
        })
        .returning();
      const row = result[0];
      return {
        id: row.id,
        uid: row.uid,
        email: row.email,
        displayName: row.displayName,
        role: normalizeRole(row.role),
      };
    }

    const result = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        displayName: cleanName,
        role: 'mestre',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          ...(cleanName ? { displayName: cleanName } : {}),
        },
      })
      .returning();

    const row = result[0];
    return {
      id: row.id,
      uid: row.uid,
      email: row.email,
      displayName: row.displayName,
      role: normalizeRole(row.role),
    };
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Falha ao sincronizar o perfil do usuário.', { cause: error });
  }
}

export async function updateUserRole(userId: number, role: PortalRole): Promise<DbUser> {
  try {
    const result = await db
      .update(users)
      .set({ role })
      .where(eq(users.id, userId))
      .returning();
    const row = result[0];
    if (!row) {
      throw new Error('Usuário não encontrado.');
    }
    return {
      id: row.id,
      uid: row.uid,
      email: row.email,
      displayName: row.displayName,
      role: normalizeRole(row.role),
    };
  } catch (error) {
    console.error('Database user role update failed:', error);
    throw new Error('Falha ao atualizar o papel de acesso.', { cause: error });
  }
}
