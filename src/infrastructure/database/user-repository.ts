import type Database from 'better-sqlite3';
import { DomainError } from '@/domain/errors';
import type { User, UserConfiguration } from '@/domain/user';
import type { UserRepository } from '@/application/ports/users';
import { assertGuestSessionSchema } from './guest-session-schema';

const columns = 'id,name,status,project_ids,workspace_ids,allowed_tools,created_at,updated_at,password_hash,revision,online_status,login_ip';
function present(row: unknown): User | null {
  if (!row) return null;
  const r = row as Record<string, string | number | null>;
  return {
    id: String(r.id), name: String(r.name), status: r.status as User['status'],
    projectIds: JSON.parse(String(r.project_ids)), workspaceIds: JSON.parse(String(r.workspace_ids)),
    allowedTools: JSON.parse(String(r.allowed_tools)), passwordHash: r.password_hash as string | null,
    revision: Number(r.revision), onlineStatus: r.online_status as User['onlineStatus'],
    loginIp: r.login_ip as string | null, createdAt: String(r.created_at), updatedAt: String(r.updated_at),
  };
}
export function createUserRepository(db: Database.Database, compatible: () => boolean): UserRepository {
  function assertAvailable() {
    if (!compatible()) throw new DomainError('SCHEMA_INCOMPATIBLE', '用户表尚未采用目标结构，请单独决定历史库升级', 409, true);
  }
  const repository: UserRepository = {
    assertAvailable,
    available: compatible,
    get(id) { assertAvailable(); return present(db.prepare(`SELECT ${columns} FROM users WHERE id=?`).get(id)); },
    byName(name) { assertAvailable(); return present(db.prepare(`SELECT ${columns} FROM users WHERE name=?`).get(name)); },
    list() {
      assertAvailable();
      return db.prepare(`SELECT ${columns} FROM users`).all().map(row => present(row)!).sort((a, b) =>
        a.name === 'admin' ? -1 : b.name === 'admin' ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1);
    },
    transaction(action) { assertAvailable(); return db.transaction(action).immediate(); },
    insert(user) {
      assertAvailable();
      if (repository.byName(user.name)) throw new DomainError('USER_NAME_EXISTS', '用户名称已存在', 409, true);
      db.prepare(`INSERT INTO users (${columns}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        user.id, user.name, user.status, JSON.stringify(user.projectIds), JSON.stringify(user.workspaceIds),
        JSON.stringify(user.allowedTools), user.createdAt, user.updatedAt, user.passwordHash, user.revision, user.onlineStatus, user.loginIp);
    },
    delete(id, name, revision) {
      assertAvailable();
      const user = repository.get(id);
      if (!user) throw new DomainError('NOT_FOUND', '访客不存在', 404, true);
      if (user.name === 'admin' || id === 'admin') throw new DomainError('ADMIN_IMMUTABLE', '管理员不可删除', 403, false);
      if (user.onlineStatus !== 'offline') throw new DomainError('USER_ONLINE', '请先强制下线', 409, true);
      if (user.name !== name || user.revision !== revision) throw new DomainError('VERSION_CONFLICT', '访客配置已变化', 409, true);
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='guest_sessions'").get()) {
        assertGuestSessionSchema(db);
        db.prepare('DELETE FROM guest_sessions WHERE user_id=?').run(id);
      }
      const result = db.prepare("DELETE FROM users WHERE id=? AND name=? AND revision=? AND online_status='offline' AND name<>'admin'").run(id, name, revision);
      if (result.changes !== 1) throw new DomainError('VERSION_CONFLICT', '访客配置已变化', 409, true);
    },
    update(id, revision, config, passwordHash) {
      assertAvailable();
      const user = repository.get(id);
      if (!user) throw new DomainError('NOT_FOUND', '用户不存在', 404, true);
      if (user.name === 'admin') throw new DomainError('ADMIN_IMMUTABLE', '管理员不可编辑', 403, false);
      if (user.onlineStatus === 'online') throw new DomainError('USER_ONLINE', '请先强制下线', 409, true);
      if (user.revision !== revision) throw new DomainError('VERSION_CONFLICT', '用户配置版本已变化', 409, true);
      repository.validateResources(config, id);
      const result = db.prepare(`UPDATE users SET status=?,project_ids=?,workspace_ids=?,allowed_tools=?,password_hash=?,
        revision=revision+1,updated_at=? WHERE id=? AND revision=? AND online_status='offline'`).run(
        config.status, JSON.stringify(config.projectIds), JSON.stringify(config.workspaceIds), JSON.stringify(config.allowedTools),
        passwordHash ?? user.passwordHash, new Date().toISOString(), id, revision);
      if (result.changes !== 1) throw new DomainError('VERSION_CONFLICT', '用户配置已变化', 409, true);
      return repository.get(id)!;
    },
    setOnline(id, revision, ip) {
      assertAvailable();
      const result = db.prepare("UPDATE users SET online_status='online',login_ip=? WHERE id=? AND revision=? AND status='enabled'").run(id === 'admin' ? null : ip, id, revision);
      if (result.changes !== 1) throw new DomainError('USER_CONFIGURATION_BUSY', '用户配置已变化', 409, true);
    },
    clearLoginIp(id) { assertAvailable(); db.prepare('UPDATE users SET login_ip=NULL WHERE id=?').run(id); },
    setOffline(id) { assertAvailable(); db.prepare("UPDATE users SET online_status='offline',login_ip=NULL WHERE id=?").run(id); },
    onlineGuest() { assertAvailable(); return present(db.prepare(`SELECT ${columns} FROM users WHERE name<>'admin' AND online_status='online'`).get()); },
    resetOnline() {
      assertAvailable();
      db.transaction(() => db.prepare("UPDATE users SET online_status='offline',login_ip=NULL").run()).immediate();
    },
    validateResources(config, exceptId = '') {
      assertAvailable();
      for (const [ids, table, column] of [[config.projectIds, 'projects', 'project_ids'], [config.workspaceIds, 'workspaces', 'workspace_ids']] as const) {
        for (const id of ids) {
          if (!db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(id)) throw new DomainError('NOT_FOUND', '所选资源不存在', 404, true);
          if (db.prepare(`SELECT users.id FROM users,json_each(users.${column}) item WHERE users.id<>? AND item.value=? LIMIT 1`).get(exceptId, id)) {
            throw new DomainError('RESOURCE_ALREADY_ASSIGNED', '资源已分配给其他访客', 409, true);
          }
        }
      }
    },
  };
  return repository;
}

// Only called for an actually empty database by initialization, never as an upgrade.
export function initializeAdmin(db: Database.Database) {
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO users (${columns}) VALUES ('admin','admin','enabled','[]','[]','[]',?,?,NULL,1,'offline',NULL)`).run(now, now);
}
