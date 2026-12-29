import {removeOwnedRecords} from './project-user-assignments';
import {renameScopeAssistant,removeAssistantProject} from './assistant-resource-relations';
import {validateSessionAssistant} from './session-assistant-repository';
import { reorderSessionRows } from './reorder-sessions';
import { withGuestWorkspaceSessions } from './guest-session-repository';
import {observeRepository} from '@/application/application-changes';
import { deleteSessionRecord } from "./delete-session.server";
import type Database from "better-sqlite3";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DomainError } from "@/domain/errors";
import { digest, workspaceETag, type WorkspaceRecord, type WorkspaceSession } from "@/domain/workspace";
import type { WorkspaceRepository } from "@/application/ports/workspace";

type Row = Record<string, unknown>;
const notFound = () => new DomainError("NOT_FOUND", "工作区或会话不存在", 404, true);
export function createWorkspaceRepository(db: Database.Database): WorkspaceRepository {
  const available = () => {
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{name:string}>;
    return ['workspaces','workspace_projects','workspace_sessions'].every(name => names.some(row => row.name === name));
  };
  function assert() { if (!available()) throw new DomainError('SCHEMA_INCOMPATIBLE', '工作区需要新增存储结构；现有数据未修改，请单独确认数据库升级。', 409, true); }
  function assertWritable(){assert();const columns=db.prepare("PRAGMA table_info(workspace_sessions)").all() as Array<{name:string}>;if(db.readonly||columns.some(column=>column.name==="session_memory_id"))throw new DomainError("SCHEMA_INCOMPATIBLE","旧工作区结构需要单独授权升级；未改写历史数据",409,true);}
  function session(row: Row): WorkspaceSession { return { id: String(row.id), workspaceId: String(row.workspace_id), defaultProjectId: String(row.default_project_id), purpose: String(row.purpose), nativeRef: row.native_ref_json ? JSON.parse(String(row.native_ref_json)) : null, createdAt: String(row.created_at), endedAt: row.ended_at as string | null }; }
  const repository: WorkspaceRepository = {
    available,
    list() { assert(); return (db.prepare('SELECT id FROM workspaces ORDER BY created_at,id').all() as Array<{id:string}>).map(row => this.get(row.id)!); },
    get(id) {
      assert(); const row = db.prepare('SELECT * FROM workspaces WHERE id=?').get(id) as Row | undefined; if (!row) return null;
      const projects = (db.prepare('SELECT * FROM workspace_projects WHERE workspace_id=? ORDER BY ordinal,id').all(id) as Row[]).map(p => ({ id: String(p.id), workspaceId: id, rootPath: String(p.root_path), name: path.basename(String(p.root_path)) || path.parse(String(p.root_path)).root }));
      const result = { id, name: String(row.name), defaultProjectId: projects[0]?.id??'', projects, createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
      return { ...result, writeETag: workspaceETag(result) };
    },
    delete(id,expected,check) {
      assertWritable();
      db.transaction(()=>{
        const current=this.get(id);
        if(!current)throw notFound();
        if(current.writeETag!==expected)throw new DomainError('WRITE_CONFLICT','工作区已更新，请重新读取',409,true);
        removeOwnedRecords(db,'workspace',id,check);
        if(db.prepare('DELETE FROM workspaces WHERE id=?').run(id).changes!==1)throw notFound();
      }).immediate();
    },
    save(id, input, credential) {
      assertWritable(); return db.transaction(() => {
        const hash = digest(input);
        if (!id) {
          const existing = db.prepare('SELECT id,create_request_sha256 FROM workspaces WHERE create_request_key=?').get(credential) as Row | undefined;
          if (existing) { if (existing.create_request_sha256 !== hash) throw new DomainError('IDEMPOTENCY_CONFLICT','创建键已用于其他内容',409,true); return this.get(String(existing.id))!; }
        }
        const current = id ? this.get(id) : null;
        if (id && !current) throw notFound();
        if (current && current.writeETag !== credential) throw new DomainError('WRITE_CONFLICT','工作区已更新，请重新读取',409,true);
        const workspaceId = id ?? randomUUID();
        const projects = input.projects.map((p, ordinal) => {
          if (p.id && !current?.projects.some(existing => existing.id === p.id)) throw notFound();
          return { ...p, id: p.id ?? randomUUID(), ordinal };
        });
        const nextIds = new Set(projects.map(p => p.id));
        for (const old of current?.projects ?? []) {
          const used = db.prepare('SELECT 1 FROM workspace_sessions WHERE default_project_id=? LIMIT 1').get(old.id);
          const guestUsed = db.prepare("SELECT 1 FROM sqlite_master WHERE name='guest_sessions' AND type='table'").get() && db.prepare('SELECT 1 FROM guest_sessions WHERE default_project_id=? LIMIT 1').get(old.id);
          if ((used || guestUsed) && (!nextIds.has(old.id) || projects.find(p => p.id === old.id)?.rootPath !== old.rootPath)) throw new DomainError('START_PROJECT_UNAVAILABLE','已有会话使用此默认目录，不能移除或修改',409,true);
        }
        const timestamp = new Date(Math.max(Date.now(), current ? Date.parse(current.updatedAt) + 1 : 0)).toISOString();
        if (!current) db.prepare('INSERT INTO workspaces VALUES(?,?,?,?,?,?)').run(workspaceId,input.name,credential,hash,timestamp,timestamp);
        for (const p of projects) db.prepare('INSERT INTO workspace_projects(id,workspace_id,root_path,ordinal) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET root_path=excluded.root_path,ordinal=excluded.ordinal').run(p.id,workspaceId,p.rootPath,p.ordinal);
        if(current&&current.name!==input.name)renameScopeAssistant(db,'workspace',workspaceId,input.name);
        db.prepare('UPDATE workspaces SET name=?,updated_at=? WHERE id=?').run(input.name,timestamp,workspaceId);
        for (const old of current?.projects ?? []) if (!nextIds.has(old.id)){removeAssistantProject(db,workspaceId,old.id);db.prepare('DELETE FROM workspace_projects WHERE id=? AND workspace_id=?').run(old.id,workspaceId);}
        return this.get(workspaceId)!;
      })();
    },
    sessions(workspaceId) { assert(); if (!this.get(workspaceId)) throw notFound(); return (db.prepare('SELECT * FROM workspace_sessions WHERE workspace_id=? ORDER BY created_at,id').all(workspaceId) as Row[]).map(session); },
    session(workspaceId,id) { assert(); const row = db.prepare('SELECT * FROM workspace_sessions WHERE id=? AND workspace_id=?').get(id,workspaceId) as Row | undefined; return row ? session(row) : null; },
    reorderCreatedAt(ownerId,id,beforeId,eligibleIds){assertWritable();reorderSessionRows(db,'workspace_sessions','workspace_id=?',[ownerId],id,beforeId,eligibleIds);},
    createSession(workspaceId, defaultProjectId, purpose, key, assistantId='agent_default') {
      assertWritable(); return db.transaction(() => {
        const hash = digest({defaultProjectId:defaultProjectId ?? null,purpose,assistantId});
        const old = db.prepare('SELECT * FROM workspace_sessions WHERE workspace_id=? AND create_request_key=?').get(workspaceId,key) as Row | undefined;
        if (old) { if (old.create_request_sha256 !== hash) throw new DomainError('IDEMPOTENCY_CONFLICT','创建键已用于其他会话内容',409,true); return session(old); }
        const workspace = this.get(workspaceId); if (!workspace) throw notFound();
        const selected = defaultProjectId ?? workspace.projects[0]?.id;
        if (!workspace.projects.some(p => p.id === selected)) throw new DomainError('START_PROJECT_UNAVAILABLE','请选择本工作区内的默认项目',409,true);
        const id = randomUUID(), now = new Date().toISOString();
        validateSessionAssistant(db, {scope:'workspace', ownerId:workspaceId}, assistantId, {default_project_id:selected});
        db.prepare('INSERT INTO workspace_sessions(assistant_id,id,workspace_id,default_project_id,purpose,native_ref_json,create_request_key,create_request_sha256,created_at,ended_at) VALUES(?,?,?,?,?,NULL,?,?,?,NULL)').run(assistantId,id,workspaceId,selected,purpose,key,hash,now);
        return this.session(workspaceId,id)!;
      })();
    },
    deleteSession(workspaceId,id) { assertWritable(); deleteSessionRecord(db, "workspace", workspaceId, id); },
    bindNative(workspaceId,id,ref) { assertWritable(); db.prepare('UPDATE workspace_sessions SET native_ref_json=? WHERE id=? AND workspace_id=? AND native_ref_json IS NULL').run(JSON.stringify(ref),id,workspaceId); const value = this.session(workspaceId,id); if (!value?.nativeRef) throw new DomainError('NO_NATIVE_REF','无法保存会话原生身份',409,true); return value.nativeRef; },
    end(workspaceId,id) { assertWritable(); db.prepare('UPDATE workspace_sessions SET ended_at=? WHERE id=? AND workspace_id=? AND ended_at IS NULL').run(new Date().toISOString(),id,workspaceId); const value = this.session(workspaceId,id); if (!value) throw notFound(); return value; },

  };
  return withGuestWorkspaceSessions(observeRepository(repository,{save:['catalog'],delete:['catalog','sessions','users'],createSession:['sessions'],deleteSession:['sessions'],bindNative:['sessions'],end:['sessions']}), db, assertWritable);
}
