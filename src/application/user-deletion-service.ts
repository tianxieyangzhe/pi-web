import { DomainError } from '@/domain/errors';
import { userEtag } from '@/domain/user';
import type { UserRepository } from './ports/users';
import type { UserDeletionStore, UserDeleteMarker } from './ports/user-deletion';
import type { createUserAuthService } from './user-auth-service';

const unknown = (): never => { throw new DomainError('USER_DELETE_UNKNOWN', '访客删除结果未确认，已保留目录与标记，请核对删除结果', 409, true); };
function cleanupFailure(): never {
  throw Object.assign(new DomainError('USER_DELETE_CLEANUP_FAILED', '访客记录已删除，个人目录清理尚未完成，请重试清理', 500, true), { details: { deleted: true, cleanupPending: true } });
}
export function recoverUserDeletion(users: UserRepository, store: UserDeletionStore, marker: UserDeleteMarker): boolean {
  const user = users.get(marker.userId), named = users.byName(marker.name);
  if (named && named.id !== marker.userId) return unknown();
  const locations = store.locations(marker);
  if (user) {
    if (user.name !== marker.name || user.revision !== marker.revision || user.onlineStatus !== 'offline' || locations.original === locations.staged) return unknown();
    if (locations.staged) store.restore(marker);
    store.finish(marker); return false;
  }
  if (locations.original) return unknown();
  try { if (locations.staged) store.clean(marker); store.finish(marker); }
  catch { return cleanupFailure(); }
  return true;
}
export function recoverUserDeletions(users: UserRepository, store: UserDeletionStore) {
  const records = store.records();
  if (records.length && !store.available()) throw new DomainError('USER_DELETE_UNAVAILABLE', '当前平台无法恢复访客删除', 503, true);
  for (const marker of records) recoverUserDeletion(users, store, marker);
}
export function createUserDeletionService(deps: {
  users: UserRepository; auth: ReturnType<typeof createUserAuthService>; store: UserDeletionStore;
  guestMode: boolean; names: Set<string>; hasActivities?: (id: string) => boolean; changed?: () => void;
}) {
  const { users, auth, store, names } = deps;
  function release(id: string, name: string) { names.delete(name); auth.releaseConfiguration(id); }
  return {
    pending() { return store.records().map(marker => ({ userId: marker.userId, name: marker.name, revision: marker.revision })); },
    async remove(cookie: string | null, id: string, etag: string | null) {
      auth.requireAdmin(cookie);
      if (!deps.guestMode) throw new DomainError('GUEST_MODE_DISABLED', '访客模式未开启，不能删除访客', 409, false);
      if (id === 'admin') throw new DomainError('ADMIN_IMMUTABLE', '管理员不可删除', 403, false);
      if (!store.available()) throw new DomainError('USER_DELETE_UNAVAILABLE', '当前平台尚未支持耐久访客删除', 503, true);
      if (!etag) throw new DomainError('PRECONDITION_REQUIRED', '缺少If-Match', 428, true);
      const pending = store.records().filter(marker => marker.userId === id);
      if (pending.length > 1) return unknown();
      if (pending.length) {
        const marker = pending[0];
        if (etag !== `"user:${id}:${marker.revision}"`) throw new DomainError('VERSION_CONFLICT', '删除请求版本不匹配', 409, true);
        const deleted = recoverUserDeletion(users, store, marker);
        release(id, marker.name); deps.changed?.();
        if (deleted) return { deleted: true as const, userId: id };
      }
      const user = users.get(id);
      if (!user) throw new DomainError('NOT_FOUND', '访客不存在', 404, true);
      if (user.name === 'admin') throw new DomainError('ADMIN_IMMUTABLE', '管理员不可删除', 403, false);
      if (user.onlineStatus === 'online') throw new DomainError('USER_ONLINE', '请先强制下线，再删除访客', 409, true);
      if (userEtag(user) !== etag) throw new DomainError('VERSION_CONFLICT', '访客配置版本已变化', 409, true);
      if (auth.isBlocked(id) || names.has(user.name) || deps.hasActivities?.(id)) throw new DomainError('USER_CONFIGURATION_BUSY', '访客仍有活动或待核对配置', 409, true);
      names.add(user.name); auth.blockConfiguration(id);
      let marker: UserDeleteMarker;
      try { marker = store.prepare(user); }
      catch (error) {
        if (error instanceof DomainError && error.code === 'USER_DIRECTORY_UNAVAILABLE') release(id, user.name);
        deps.changed?.(); throw error;
      }
      try { store.stage(marker); }
      catch { deps.changed?.(); return unknown(); }
      try {
        users.transaction(() => { auth.requireAdmin(cookie); users.delete(id, user.name, user.revision); });
      } catch (error) {
        let current;
        try { current = users.get(id); } catch { deps.changed?.(); return unknown(); }
        if (current) {
          if (current.name !== user.name || current.revision !== user.revision || current.onlineStatus !== 'offline') { deps.changed?.(); return unknown(); }
          try { recoverUserDeletion(users, store, marker); }
          catch { deps.changed?.(); return unknown(); }
          release(id, user.name); deps.changed?.();
          if (error instanceof DomainError) throw error;
          throw new DomainError('USER_DELETE_FAILED', '删除未提交，个人目录和访客记录已保留', 500, true);
        }
        // A throwing COMMIT can still have committed. Only the observed absence
        // of this immutable id authorizes removal of its staged personal files.
      }
      try { recoverUserDeletion(users, store, marker); }
      catch (error) { deps.changed?.(); throw error; }
      release(id, user.name); deps.changed?.();
      return { deleted: true as const, userId: id };
    },
  };
}
