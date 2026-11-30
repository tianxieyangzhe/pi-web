import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { UserPasswords } from '@/application/ports/users';
import { DomainError } from '@/domain/errors';

let active = 0;
const queue: Array<() => void> = [];
async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (active >= 4) {
    if (queue.length >= 32) throw new DomainError('AUTH_BUSY', '密码验证任务繁忙', 503, true);
    await new Promise<void>(resolve => queue.push(resolve));
  } else active++;
  try {
    return await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 32,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, bytes) => error ? reject(error) : resolve(bytes)));
  } finally {
    const next = queue.shift();
    if (next) next(); else active--;
  }
}
// Unknown accounts spend the same scrypt work; a process-local random salt needs no persistence.
const fakeSalt = randomBytes(16);
export const userPasswords: UserPasswords = {
  async hash(password) {
    const salt = randomBytes(16);
    const bytes = await derive(password, salt);
    return `scrypt$v1$32768$8$1$${salt.toString('base64url')}$${bytes.toString('base64url')}`;
  },
  async verify(password, encoded) {
    const parts = encoded?.split('$');
    let salt = fakeSalt, expected: Buffer | null = null;
    if (parts?.length === 7 && parts.slice(0, 5).join('$') === 'scrypt$v1$32768$8$1') {
      const s = Buffer.from(parts[5], 'base64url'), hash = Buffer.from(parts[6], 'base64url');
      if (s.length === 16 && hash.length === 32 && s.toString('base64url') === parts[5] && hash.toString('base64url') === parts[6]) {
        salt = s; expected = hash;
      }
    }
    const actual = await derive(password, salt);
    return expected !== null && timingSafeEqual(actual, expected);
  },
};
