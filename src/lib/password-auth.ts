import crypto from 'node:crypto';
import type { PortalRole } from '../db/users.ts';
import { HttpError } from '../validation.ts';

const SCRYPT_KEY_BYTES = 64;
const PASSWORD_MIN_LENGTH = 6;
const PASSWORD_MAX_LENGTH = 128;
const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;
const DEFAULT_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

let fallbackSecret: string | null = null;

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) {
    return configured;
  }
  if (!fallbackSecret) {
    fallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return fallbackSecret;
}

export interface SessionPayload {
  sub: string;
  userId: number;
  username: string;
  role: PortalRole;
  iat: number;
  exp: number;
}

export function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new HttpError(400, 'Informe um nome de usuário válido.');
  }
  const normalized = raw.trim().toLowerCase();
  if (!USERNAME_REGEX.test(normalized)) {
    throw new HttpError(
      400,
      'O usuário deve ter entre 3 e 32 caracteres (apenas letras, números, ponto, traço ou sublinhado).',
    );
  }
  return normalized;
}

export function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new HttpError(400, 'Informe a senha.');
  }
  if (raw.length < PASSWORD_MIN_LENGTH || raw.length > PASSWORD_MAX_LENGTH) {
    throw new HttpError(
      400,
      `A senha deve ter entre ${PASSWORD_MIN_LENGTH} e ${PASSWORD_MAX_LENGTH} caracteres.`,
    );
  }
  return raw;
}

export function normalizeDisplayName(raw: unknown, fallbackUsername: string): string {
  if (typeof raw !== 'string') return fallbackUsername;
  const trimmed = raw.trim().slice(0, 64);
  return trimmed || fallbackUsername;
}

function scryptAsync(password: string, saltHex: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, saltHex, SCRYPT_KEY_BYTES, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, saltHex);
  return `${saltHex}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || typeof storedHash !== 'string' || password.length > PASSWORD_MAX_LENGTH) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex || expectedHex.length !== SCRYPT_KEY_BYTES * 2) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length !== SCRYPT_KEY_BYTES) {
    return false;
  }
  const derived = await scryptAsync(password, saltHex);
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function signSessionToken(
  input: { userId: number; username: string; role: PortalRole },
  ttlSeconds = DEFAULT_TOKEN_TTL_SECONDS,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = toBase64Url(
    JSON.stringify({
      sub: String(input.userId),
      userId: input.userId,
      username: input.username,
      role: input.role,
      iat: now,
      exp: now + ttlSeconds,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${signature}`;
}

export function verifySessionToken(token: string): SessionPayload {
  if (typeof token !== 'string') {
    throw new Error('Token inválido.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Formato de token inválido.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) {
    throw new Error('Token incompleto.');
  }

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    throw new Error('Assinatura de token inválida.');
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    throw new Error('Assinatura de token não confere.');
  }

  const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
  const now = Math.floor(Date.now() / 1000);
  const userId = Number(decoded.userId);
  const exp = Number(decoded.exp);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error('Usuário do token inválido.');
  }
  if (!Number.isFinite(exp) || exp <= now) {
    throw new Error('Sessão expirada.');
  }
  const username = String(decoded.username || '').trim().toLowerCase();
  if (!username) {
    throw new Error('Usuário do token ausente.');
  }
  const role: PortalRole = decoded.role === 'player' ? 'player' : 'mestre';
  return {
    sub: String(userId),
    userId,
    username,
    role,
    iat: Number(decoded.iat) || now,
    exp,
  };
}
