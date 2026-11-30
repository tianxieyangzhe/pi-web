import { reorderSessionRows } from './reorder-sessions';
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { DomainError } from '@/domain/errors';
import type { JsonObject, Session } from '@/domain/models';
import type { SessionRepositoryPort } from '@/application/ports/core';
import type { WorkspaceRepository } from '@/application/ports/workspace';
import type { WorkspaceSession } from '@/domain/workspace';
import { digest } from '@/domain/workspace';
import { currentIdentity, assertVisibleProject, assertVisibleWorkspace } from '@/application/user-actor';
import { observeRepository } from '@/application/application-changes';
import { hydrateAgentSnapshot, serializeAgentSnapshot } from './agent-snapshot.server';
import { assertGuestSessionSchema } from './guest-session-schema';

type Row = Record<string, unknown>;
export function guestSessionOwner() {
  const identity = currentIdentity();
  return identity && identity.user.name !== 'admin' ? identity.user.id : null;
}
function requiredOwner(db: Database.Database) {
  const id = guestSessionOwner();
  if (!id) throw new DomainError('FORBIDDEN', '仅访客会话可使用此存储', 403, false);
  assertGuestSessionSchema(db);
  return id;
}
const missing = () => new DomainError('NOT_FOUND', '会话不存在', 404, true);
function validNative(ref: JsonObject) {
  if (ref.kind !== 'pi' || !['sessionId', 'sessionFile', 'cwd'].every(key => typeof ref[key] === 'string' && ref[key])) throw new DomainError('NO_NATIVE_REF', '原生引用字段无效', 409, true);
}

function commitNative<T>(action: () => T): T {
  try { return action(); }
  catch (error) {
    if (String((error as { code?: string }).code).startsWith('SQLITE_CONSTRAINT')) throw new DomainError('REQUEST_UNKNOWN', '访客会话原生身份绑定未确认，请核对；未覆盖已有身份', 409, true);
    throw error;
  }
}

export function withGuestProjectSessions(base: SessionRepositoryPort, db: Database.Database, assertWritable: () => void): SessionRepositoryPort {
  const states = new Map<string, Session['state']>();
  function map(row: Row): Session {
    const nativeRef = row.native_ref_json ? JSON.parse(String(row.native_ref_json)) : null;
    return { id: String(row.id), projectId: String(row.project_id), purpose: String(row.purpose),
      agentId: row.agent_id as string | null, agentSnapshot: row.agent_snapshot_json ? hydrateAgentSnapshot(JSON.parse(String(row.agent_snapshot_json))) : null,
      nativeRef, nativeMetadata: {}, mcpIds: [], mcpSnapshots: [], state: states.get(String(row.id)) ?? (nativeRef ? 'idle' : 'not_started'),
      status: row.ended_at ? 'closed' : 'open', endedAt: row.ended_at as string | null, createdAt: String(row.created_at), updatedAt: String(row.updated_at), lastActivityAt: null,
      createRequestKeyHash: row.create_request_key_hash as string | null, createRequestSha256: row.create_request_sha256 as string | null };
  }
  const guest: SessionRepositoryPort = {
    get(id) {
      const owner = requiredOwner(db);
      const row = db.prepare("SELECT * FROM guest_sessions WHERE id=? AND user_id=? AND scope='project'").get(id, owner) as Row | undefined;
      if (!row) return null;
      assertVisibleProject(String(row.project_id)); return map(row);
    },
    listForProject(id) {
      const owner = requiredOwner(db); assertVisibleProject(id);
      return (db.prepare("SELECT * FROM guest_sessions WHERE project_id=? AND user_id=? AND scope='project' ORDER BY created_at,id").all(id, owner) as Row[]).map(map);
    },
    reorderCreatedAt(ownerId,id,beforeId,eligibleIds){const owner=requiredOwner(db);assertVisibleProject(ownerId);assertWritable();reorderSessionRows(db,'guest_sessions',"user_id=? AND scope='project' AND project_id=?",[owner,ownerId],id,beforeId,eligibleIds);},
    create(input) {
      const owner = requiredOwner(db); assertVisibleProject(input.projectId); assertWritable();
      if (input.nativeRef) validNative(input.nativeRef);
      return db.transaction(() => {
        const project = db.prepare('SELECT status FROM projects WHERE id=?').get(input.projectId) as { status: string } | undefined;
        if (project?.status !== 'active') throw new DomainError('PROJECT_UNAVAILABLE', '项目当前不可用', 409, true);
        const id = input.stableId ?? randomUUID(), now = new Date().toISOString();
        db.prepare("INSERT INTO guest_sessions(id,user_id,scope,project_id,purpose,agent_id,agent_snapshot_json,native_ref_json,create_request_key_hash,create_request_sha256,created_at,updated_at) VALUES(?,?,'project',?,?,?,?,?,?,?,?,?)").run(id, owner, input.projectId, input.purpose, input.agentId, input.agentSnapshot ? JSON.stringify(serializeAgentSnapshot(input.agentSnapshot)) : null, input.nativeRef ? JSON.stringify(input.nativeRef) : null, input.createRequestKeyHash ?? null, input.createRequestSha256 ?? null, now, now);
        return this.get(id)!;
      })();
    },
    updateRuntime(id, patch) {
      const value = this.get(id); if (!value) return null;
      if (patch.nativeRef !== undefined || patch.endedAt !== undefined) {
        assertWritable(); const ref = patch.nativeRef === undefined ? value.nativeRef : patch.nativeRef;
        if (ref) validNative(ref);
        db.prepare('UPDATE guest_sessions SET native_ref_json=?,ended_at=?,updated_at=? WHERE id=? AND user_id=?').run(ref ? JSON.stringify(ref) : null, patch.endedAt === undefined ? value.endedAt : patch.endedAt, new Date().toISOString(), id, requiredOwner(db));
      }
      if (patch.state) states.set(id, patch.state);
      return this.get(id);
    },
    setNativeRefIfAbsent(id, ref) {
      if (!this.get(id)) return null;
      assertWritable(); validNative(ref);
      return commitNative(db.transaction(() => {
        db.prepare('UPDATE guest_sessions SET native_ref_json=?,updated_at=? WHERE id=? AND user_id=? AND native_ref_json IS NULL').run(JSON.stringify(ref), new Date().toISOString(), id, requiredOwner(db));
        const result = this.get(id)!;
        if (JSON.stringify(result.nativeRef) !== JSON.stringify(ref)) throw new DomainError('REQUEST_UNKNOWN', '会话已有不同原生身份', 409, true);
        return result;
      }));
    },
    adoptAgent(id, expected, snapshot) {
      if (!this.get(id)) throw missing(); assertWritable();
      const result = db.prepare('UPDATE guest_sessions SET agent_snapshot_json=?,updated_at=? WHERE id=? AND user_id=? AND agent_id=? AND agent_snapshot_json=? AND updated_at=?').run(JSON.stringify(serializeAgentSnapshot(snapshot)), new Date().toISOString(), id, requiredOwner(db), snapshot.agentId, JSON.stringify(serializeAgentSnapshot(expected.agentSnapshot)), expected.updatedAt);
      if (result.changes !== 1) throw new DomainError('WRITE_CONFLICT', '会话已变化，请重新读取', 409, true);
      return this.get(id)!;
    },
    markInterruptedAfterRestart() { return 0; },
    delete(projectId, id) {
      assertVisibleProject(projectId);
      assertWritable();
      const owner = requiredOwner(db);
      const removed = db.prepare("DELETE FROM guest_sessions WHERE id=? AND user_id=? AND scope='project' AND project_id=?").run(id, owner, projectId);
      if (removed.changes !== 1) throw missing();
      states.delete(id);
    },
  };
  const observed = observeRepository(guest, { create: ['sessions'], updateRuntime: ['sessions'], setNativeRefIfAbsent: ['sessions'], adoptAgent: ['sessions'], delete: ['sessions'] });
  return new Proxy(base, { get(target, key) { const selected = guestSessionOwner() ? observed : target; const value = Reflect.get(selected, key); return typeof value === 'function' ? value.bind(selected) : value; } });
}

export function withGuestWorkspaceSessions(base: WorkspaceRepository, db: Database.Database, assertWritable: () => void): WorkspaceRepository {
  const map = (row: Row): WorkspaceSession => ({ id: String(row.id), workspaceId: String(row.workspace_id), defaultProjectId: String(row.default_project_id), purpose: String(row.purpose), nativeRef: row.native_ref_json ? JSON.parse(String(row.native_ref_json)) : null, endedAt: row.ended_at as string | null, createdAt: String(row.created_at) });
  const guest = {
    reorderCreatedAt(ownerId:string,id:string,beforeId:string|null,eligibleIds:string[]){const owner=requiredOwner(db);assertVisibleWorkspace(ownerId);assertWritable();reorderSessionRows(db,'guest_sessions',"user_id=? AND scope='workspace' AND workspace_id=?",[owner,ownerId],id,beforeId,eligibleIds);},
    sessions(workspaceId: string) {
      const owner = requiredOwner(db); assertVisibleWorkspace(workspaceId); if (!base.get(workspaceId)) throw missing();
      return (db.prepare("SELECT * FROM guest_sessions WHERE workspace_id=? AND user_id=? AND scope='workspace' ORDER BY created_at,id").all(workspaceId, owner) as Row[]).map(map);
    },
    session(workspaceId: string, id: string) {
      const owner = requiredOwner(db); assertVisibleWorkspace(workspaceId);
      const row = db.prepare("SELECT * FROM guest_sessions WHERE id=? AND workspace_id=? AND user_id=? AND scope='workspace'").get(id, workspaceId, owner) as Row | undefined;
      return row ? map(row) : null;
    },
    createSession(workspaceId: string, defaultProjectId: string | undefined, purpose: string, key: string) {
      const owner = requiredOwner(db); assertVisibleWorkspace(workspaceId);
      if (db.readonly) throw new DomainError('SCHEMA_INCOMPATIBLE', '数据库只读，不能创建访客会话', 409, true);
      return db.transaction(() => {
        const hash = digest({ defaultProjectId: defaultProjectId ?? null, purpose });
        const old = db.prepare("SELECT * FROM guest_sessions WHERE workspace_id=? AND user_id=? AND scope='workspace' AND create_request_key=?").get(workspaceId, owner, key) as Row | undefined;
        if (old) { if (old.create_request_sha256 !== hash) throw new DomainError('IDEMPOTENCY_CONFLICT', '创建键已用于其他会话内容', 409, true); return map(old); }
        const workspace = base.get(workspaceId); if (!workspace) throw missing();
        const selected = defaultProjectId ?? workspace.defaultProjectId;
        if (!workspace.projects.some(p => p.id === selected)) throw new DomainError('START_PROJECT_UNAVAILABLE', '请选择本工作区内的默认项目', 409, true);
        const id = randomUUID(), now = new Date().toISOString();
        db.prepare("INSERT INTO guest_sessions(id,user_id,scope,workspace_id,default_project_id,purpose,create_request_key,create_request_sha256,created_at,updated_at) VALUES(?,?,'workspace',?,?,?,?,?,?,?)").run(id, owner, workspaceId, selected, purpose, key, hash, now, now);
        return this.session(workspaceId, id)!;
      })();
    },
    bindNative(workspaceId: string, id: string, ref: JsonObject) {
      if (!this.session(workspaceId, id)) throw missing(); validNative(ref);
      return commitNative(db.transaction(() => {
        db.prepare('UPDATE guest_sessions SET native_ref_json=?,updated_at=? WHERE id=? AND workspace_id=? AND user_id=? AND native_ref_json IS NULL').run(JSON.stringify(ref), new Date().toISOString(), id, workspaceId, requiredOwner(db));
        const value = this.session(workspaceId, id)!;
        if (JSON.stringify(value.nativeRef) !== JSON.stringify(ref)) throw new DomainError('REQUEST_UNKNOWN', '会话已有不同原生身份', 409, true);
        return value.nativeRef!;
      }));
    },
    end(workspaceId: string, id: string) {
      if (!this.session(workspaceId, id)) throw missing();
      db.prepare('UPDATE guest_sessions SET ended_at=?,updated_at=? WHERE id=? AND user_id=? AND ended_at IS NULL').run(new Date().toISOString(), new Date().toISOString(), id, requiredOwner(db));
      return this.session(workspaceId, id)!;
    },
    deleteSession(workspaceId: string, id: string) {
      assertVisibleWorkspace(workspaceId);
      assertWritable();
      const owner = requiredOwner(db);
      const removed = db.prepare("DELETE FROM guest_sessions WHERE id=? AND user_id=? AND scope='workspace' AND workspace_id=?").run(id, owner, workspaceId);
      if (removed.changes !== 1) throw missing();
    },
  };
  const observed = observeRepository(guest, { createSession: ['sessions'], bindNative: ['sessions'], end: ['sessions'], deleteSession: ['sessions'] });
  return new Proxy(base, { get(target, key) { const selected = guestSessionOwner() && key in observed ? observed : target; const value = Reflect.get(selected, key); return typeof value === 'function' ? value.bind(selected) : value; } });
}
