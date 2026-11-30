import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { UserCredentials } from '@/application/ports/users';
import { canonicalToken, type AuthCredential } from '@/domain/user';

export function createUserCredentials(secret: Buffer): UserCredentials {
  const sign = (encoded: string) => createHmac('sha256', secret).update(encoded).digest();
  return {
    create(user, clientId) {
      return { v: 1, userId: user.id, revision: user.revision, nonce: randomBytes(16).toString('base64url'),
        ...(user.name === 'admin' ? {} : { clientId }) };
    },
    encode(credential) {
      const stable: AuthCredential = { v: 1, userId: credential.userId, revision: credential.revision, nonce: credential.nonce,
        ...(credential.clientId === undefined ? {} : { clientId: credential.clientId }) };
      const encoded = Buffer.from(JSON.stringify(stable)).toString('base64url');
      return `${encoded}.${sign(encoded).toString('base64url')}`;
    },
    decode(cookie) {
      if (!cookie || Buffer.byteLength(cookie) > 4096) return null;
      const parts = cookie.split('.');
      if (parts.length !== 2 || !canonicalToken(parts[1], 32) || !/^[A-Za-z0-9_-]+$/.test(parts[0])) return null;
      const bytes = Buffer.from(parts[0], 'base64url');
      if (bytes.toString('base64url') !== parts[0] || !timingSafeEqual(sign(parts[0]), Buffer.from(parts[1], 'base64url'))) return null;
      try {
        const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
        const v = value as Record<string, unknown>;
        if (Object.keys(v).some(key => !['v', 'userId', 'revision', 'nonce', 'clientId'].includes(key)) ||
          v.v !== 1 || typeof v.userId !== 'string' || !v.userId || v.userId.length > 128 ||
          !Number.isSafeInteger(v.revision) || Number(v.revision) < 1 || !canonicalToken(v.nonce, 16) ||
          (v.userId === 'admin' ? 'clientId' in v : !canonicalToken(v.clientId, 32))) return null;
        return v as AuthCredential;
      } catch { return null; }
    },
  };
}

export function readUserCookie(header: string | null): string | null {
  const values = (header ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith('user_auth='));
  return values.length === 1 ? values[0].slice('user_auth='.length) : null;
}
export function userCookie(value: string | null, secure: boolean) {
  return `user_auth=${value ?? ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value === null ? 0 : 400 * 24 * 60 * 60}${secure ? '; Secure' : ''}`;
}
