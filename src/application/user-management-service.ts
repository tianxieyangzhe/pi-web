import { randomUUID } from 'node:crypto';
import { DomainError } from '@/domain/errors';
import {
  invalidUserInput, userConfiguration, userEtag, userName, userObject, userPassword,
  type User, type UserConfiguration, type UserView,
} from '@/domain/user';
import type { UserPasswords, UserRepository } from './ports/users';
import type { createUserAuthService } from './user-auth-service';
import type { UserDeletionStore } from './ports/user-deletion';
import { createUserDeletionService } from './user-deletion-service';

export const userManagementPasswordPolicy = 'guest-password-6-12-v1';
export const userManagementDeletePolicy = 'project-local-user-delete-v1';

export type UserDirectoryCreation = { verify(): void; removeIfEmpty(): Promise<void> };
export type UserManagementDependencies = {
  users: UserRepository;
  auth: ReturnType<typeof createUserAuthService>;
  passwords: UserPasswords;
  guestMode: boolean;
  validateScope(configuration: UserConfiguration): void;
  validateTools(tools: string[]): void;
  createDirectory(name: string): Promise<UserDirectoryCreation>;
  changed?: () => void;
  deletions?: UserDeletionStore;
  hasActivities?: (id: string) => boolean;
};
export function createUserManagementService(deps: UserManagementDependencies) {
  const { users, auth } = deps;
  const names = new Set<string>();
  const deletion = deps.deletions ? createUserDeletionService({ users, auth, store: deps.deletions, guestMode: deps.guestMode, names, hasActivities: deps.hasActivities, changed: deps.changed }) : undefined;
  const unknownCreates = new Set<string>();
  const unknownUpdates = new Map<string, { before: User; expected: UserConfiguration; hash: string | null }>();
  function view(user: User): UserView {
    const { passwordHash: _hash, ...visible } = user;
    const editable = user.name !== 'admin' && user.onlineStatus === 'offline' && !auth.isBlocked(user.id) &&
      !names.has(user.name) && !unknownUpdates.has(user.id) && !deps.hasActivities?.(user.id);
    return { ...visible, permissions: {
      canEdit: editable,
      canDelete: editable && deps.guestMode && !!deps.deletions?.available(),
      canForceLogout: deps.guestMode && user.name !== 'admin' && user.onlineStatus === 'online',
    } };
  }
  function target(cookie: string | null, id: string) {
    auth.requireAdmin(cookie);
    const user = users.get(id);
    if (!user) throw new DomainError('NOT_FOUND', '访客不存在', 404, true);
    return user;
  }
  function same(user: User, configuration: UserConfiguration, hash: string | null) {
    return user.status === configuration.status && JSON.stringify(user.projectIds) === JSON.stringify(configuration.projectIds) &&
      JSON.stringify(user.workspaceIds) === JSON.stringify(configuration.workspaceIds) &&
      JSON.stringify(user.allowedTools) === JSON.stringify(configuration.allowedTools) && user.passwordHash === hash;
  }
  return {
    passwordPolicy: userManagementPasswordPolicy,
    deletePolicy: userManagementDeletePolicy,
    list(cookie: string | null) { auth.requireAdmin(cookie); return { items: users.list().map(view), pendingDeletions: deletion?.pending() ?? [] }; },
    async remove(cookie: string | null, id: string, etag: string | null) {
      auth.requireAdmin(cookie);
      if (!deletion) throw new DomainError('USER_DELETE_UNAVAILABLE', '访客删除适配尚未装配，请重启应用后重试', 503, true);
      return deletion.remove(cookie, id, etag);
    },
    get(cookie: string | null, id: string) { return view(target(cookie, id)); },
    async create(cookie: string | null, input: unknown) {
      auth.requireAdmin(cookie);
      if (deletion?.pending().length) throw new DomainError('USER_CONFIGURATION_BUSY', '有访客删除待核对，请先完成清理', 409, true);
      const value = userObject(input, ['name', 'password', 'projectIds', 'workspaceIds', 'allowedTools']);
      const name = userName(value.name), password = userPassword(value.password, true);
      const config = userConfiguration({ status: 'enabled',
        projectIds: value.projectIds === undefined ? [] : value.projectIds,
        workspaceIds: value.workspaceIds === undefined ? [] : value.workspaceIds,
        allowedTools: value.allowedTools === undefined ? [] : value.allowedTools });
      deps.validateTools(config.allowedTools);
      deps.validateScope(config);
      const hash = await deps.passwords.hash(password);
      auth.requireAdmin(cookie);
      if (users.byName(name)) throw new DomainError('USER_NAME_EXISTS', '访客名称已存在', 409, true);
      if (names.has(name)) throw new DomainError('USER_CONFIGURATION_BUSY', '访客目录仍在创建或核对', 409, true);
      names.add(name);
      const userId = randomUUID(), now = new Date().toISOString();
      const user: User = { id: userId, name, ...config, passwordHash: hash, revision: 1,
        onlineStatus: 'offline', loginIp: null, createdAt: now, updatedAt: now };
      let directory: UserDirectoryCreation | undefined;
      try {
        directory = await deps.createDirectory(name);
        directory.verify();
        auth.requireAdmin(cookie);
        deps.validateScope(config);
        users.transaction(() => {
          users.validateResources(config);
          users.insert(user);
        });
        names.delete(name);
        deps.changed?.();
        return view(user);
      } catch (error) {
        let committed: User | null;
        try { committed = users.get(userId); }
        catch {
          unknownCreates.add(name);
          auth.blockConfiguration(userId);
          throw new DomainError('USER_CREATE_UNKNOWN', '创建提交未确认，保留目录等待核对', 409, true);
        }
        if (committed) {
          if (committed.name === name && same(committed, config, hash)) {
            names.delete(name);
            deps.changed?.();
            return view(committed);
          }
          unknownCreates.add(name);
          auth.blockConfiguration(userId);
          throw new DomainError('USER_CREATE_UNKNOWN', '创建结果不一致，请核对', 409, true);
        }
        if (directory) {
          try { await directory.removeIfEmpty(); }
          catch { throw new DomainError('USER_CREATE_FAILED', '创建失败，目录残留须由操作者核对', 500, true); }
        }
        throw error;
      } finally {
        if (!unknownCreates.has(name)) names.delete(name);
      }
    },
    async update(cookie: string | null, id: string, etag: string | null, input: unknown) {
      const before = target(cookie, id);
      if (before.name === 'admin') throw new DomainError('ADMIN_IMMUTABLE', '管理员不可编辑', 403, false);
      if (before.onlineStatus === 'online') throw new DomainError('USER_ONLINE', '请先强制下线', 409, true);
      if (deps.hasActivities?.(id)) throw new DomainError('USER_CONFIGURATION_BUSY', '访客仍有会话正在运行', 409, true);
      const unknown = unknownUpdates.get(id);
      if (unknown) {
        if (before.revision === unknown.before.revision + 1 && same(before, unknown.expected, unknown.hash)) { unknownUpdates.delete(id); auth.releaseConfiguration(id); }
        else if (before.revision === unknown.before.revision && same(before, unknown.before, unknown.before.passwordHash)) { unknownUpdates.delete(id); auth.releaseConfiguration(id); }
        else throw new DomainError('USER_UPDATE_UNKNOWN', '配置提交未确认，请核对', 409, true);
      }
      if (auth.isBlocked(id)) throw new DomainError('USER_CONFIGURATION_BUSY', '访客正在收尾', 409, true);
      if (!etag) throw new DomainError('PRECONDITION_REQUIRED', '缺少If-Match', 428, true);
      if (etag !== userEtag(before)) throw new DomainError('VERSION_CONFLICT', '访客配置版本已变化', 409, true);
      const value = userObject(input, ['status', 'projectIds', 'workspaceIds', 'allowedTools', 'password']);
      const config = userConfiguration(value);
      deps.validateTools(config.allowedTools); deps.validateScope(config);
      const hash = value.password === undefined ? undefined : await deps.passwords.hash(userPassword(value.password, true));
      auth.requireAdmin(cookie);
      if (deps.hasActivities?.(id)) throw new DomainError('USER_CONFIGURATION_BUSY', '访客仍有会话正在运行', 409, true);
      if (auth.isBlocked(id)) throw new DomainError('USER_CONFIGURATION_BUSY', '访客正在收尾', 409, true);
      try {
        const updated = users.transaction(() => {
          deps.validateScope(config);
          return users.update(id, before.revision, config, hash);
        });
        deps.changed?.();
        return view(updated);
      } catch (error) {
        if (error instanceof DomainError) throw error;
        try {
          const actual = users.get(id);
          if (actual && actual.revision === before.revision + 1 && same(actual, config, hash ?? before.passwordHash)) { deps.changed?.(); return view(actual); }
          if (actual && actual.revision === before.revision && same(actual, before, before.passwordHash)) throw new DomainError('USER_UPDATE_FAILED', '修改未提交', 500, true);
        } catch (readError) {
          if (readError instanceof DomainError && readError.code === 'USER_UPDATE_FAILED') throw readError;
        }
        unknownUpdates.set(id, { before, expected: config, hash: hash ?? before.passwordHash });
        auth.blockConfiguration(id);
        throw new DomainError('USER_UPDATE_UNKNOWN', '配置提交未确认，请核对', 409, true);
      }
    },
  };
}
