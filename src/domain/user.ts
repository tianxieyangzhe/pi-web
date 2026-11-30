import { DomainError } from './errors';

export type User = {
  id: string;
  name: string;
  status: 'enabled' | 'disabled';
  projectIds: string[];
  workspaceIds: string[];
  allowedTools: string[];
  passwordHash: string | null;
  revision: number;
  onlineStatus: 'online' | 'offline';
  loginIp: string | null;
  createdAt: string;
  updatedAt: string;
};
export type UserConfiguration = Pick<User, 'status' | 'projectIds' | 'workspaceIds' | 'allowedTools'>;
export type UserView = Omit<User, 'passwordHash'> & {
  permissions: { canEdit: boolean; canDelete: boolean; canForceLogout: boolean };
};
export type IdentityView = {
  guestMode: boolean;
  authenticated: boolean;
  user: null | { id: string; name: string };
  permissions: { canManageUsers: boolean; canConfigureTools: boolean; decisionRequired: boolean };
};
export type AuthCredential = {
  v: 1; userId: string; revision: number; nonce: string; clientId?: string;
};
export function invalidUserInput(message: string): never {
  throw new DomainError('INVALID_INPUT', message, 400, true);
}
export function userObject(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalidUserInput('请求必须是对象');
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !keys.includes(key))) return invalidUserInput('请求包含未定义字段');
  return value;
}
export function userName(input: unknown, login = false): string {
  if (typeof input !== 'string') return invalidUserInput('用户名称必须是字符串');
  const name = input.normalize('NFC');
  if (!name || [...name].length > 64 || Buffer.byteLength(name) > 192 || name.trim() !== name ||
    /[\p{Cc}\p{Cf}<>:"/\\|?*]/u.test(name) || name === '.' || name === '..' || name.endsWith('.') ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) || /^\.user-delete-/i.test(name)) {
    return invalidUserInput('用户名称不能用于目录');
  }
  if (name.normalize('NFKC').toLowerCase() === 'admin' && !(login && name === 'admin')) {
    return invalidUserInput('admin为保留名称');
  }
  return name;
}
export function userPassword(input: unknown, creating = false): string {
  if (typeof input !== 'string' || input.includes('\0') || Buffer.byteLength(input) > 512 ||
    [...input].length > 128) return invalidUserInput('密码长度或格式无效');
  if (creating && ([...input].length < 6 || [...input].length > 12)) return invalidUserInput('访客密码需为6～12个字符，无复杂度要求');
  return input;
}
export function userIds(input: unknown, field: string, limit = 512): string[] {
  if (!Array.isArray(input) || input.length > limit || input.some(id => typeof id !== 'string' ||
    !id.trim() || id.length > 128)) return invalidUserInput(`${field}必须是限额内的非空ID数组`);
  return [...new Set(input as string[])].sort();
}
export function userConfiguration(input: Record<string, unknown>): UserConfiguration {
  if (input.status !== 'enabled' && input.status !== 'disabled') return invalidUserInput('status无效');
  return {
    status: input.status,
    projectIds: userIds(input.projectIds, 'projectIds'),
    workspaceIds: userIds(input.workspaceIds, 'workspaceIds'),
    allowedTools: userIds(input.allowedTools, 'allowedTools', 128),
  };
}
export function canonicalToken(input: unknown, bytes: number): input is string {
  if (typeof input !== 'string' || !/^[A-Za-z0-9_-]+$/.test(input)) return false;
  const decoded = Buffer.from(input, 'base64url');
  return decoded.length === bytes && decoded.toString('base64url') === input;
}
export function userEtag(user: Pick<User, 'id' | 'revision'>) {
  return `"user:${user.id}:${user.revision}"`;
}
