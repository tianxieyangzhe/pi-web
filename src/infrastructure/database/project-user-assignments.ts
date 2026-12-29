import type Database from 'better-sqlite3';
import { DomainError } from '@/domain/errors';
import { assertGuestSessionSchema } from './guest-session-schema';
import { usersSchema } from './schema.server';
import { matchesUserSchema } from './user-schema-compatibility';

/** The caller holds BEGIN IMMEDIATE and has checked the owner's ETag. */
export function removeOwnedRecords(db:Database.Database, scope:'project'|'workspace', id:string, check:(ids:string[])=>void) {
  const column = scope === 'project' ? 'project_id' : 'workspace_id';
  const sessions = scope === 'project' ? 'sessions' : 'workspace_sessions';
  const guests = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='guest_sessions'").get();
  if (guests) assertGuestSessionSchema(db);
  const tables = guests ? [sessions, 'guest_sessions'] : [sessions];
  const ids = tables.flatMap(table => (db.prepare(`SELECT id FROM ${table} WHERE ${column}=?`).all(id) as {id:string}[]).map(row=>row.id));
  check(ids);
  removeAssignments(db,scope,id);
  for (const table of tables) db.prepare(`DELETE FROM ${table} WHERE ${column}=?`).run(id);
  db.prepare(`DELETE FROM agents WHERE scope=? AND ${column}=?`).run(scope,id);
  if (scope === 'workspace') db.prepare('DELETE FROM workspace_projects WHERE workspace_id=?').run(id);
}

function removeAssignments(db: Database.Database, scope:'project'|'workspace', resourceId:string) {
  const column = scope === 'project' ? 'project_ids' : 'workspace_ids';
  if (!matchesUserSchema(db, usersSchema)) return;
  const affected = db.prepare(`SELECT id,${column} AS assignments,online_status,revision FROM users
    WHERE EXISTS (SELECT 1 FROM json_each(users.${column}) item WHERE item.value=?)`).all(resourceId) as {
      id: string; assignments: string; online_status: string; revision: number;
    }[];
  if (affected.some(user => user.online_status !== 'offline')) {
    throw new DomainError('RESOURCE_USER_ONLINE', '资源已授予在线访客，请先完成下线', 409, true);
  }
  const update = db.prepare(`UPDATE users SET ${column}=?,revision=revision+1,updated_at=?
    WHERE id=? AND revision=? AND online_status='offline'`);
  const timestamp = new Date().toISOString();
  for (const user of affected) {
    const ids = (JSON.parse(user.assignments) as string[]).filter(id => id !== resourceId);
    if (update.run(JSON.stringify(ids), timestamp, user.id, user.revision).changes !== 1) {
      throw new DomainError('USER_CONFIGURATION_BUSY', '用户授权已变化', 409, true);
    }
  }
}
