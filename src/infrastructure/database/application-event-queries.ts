import type Database from 'better-sqlite3';
import { guestSessionUserId } from '@/application/session-operation-identity';
import { assertGuestSessionSchema } from './guest-session-schema';

/** Lightweight ownership and activity projection; never reads Pi files or previews. */
export function createApplicationEventQueries(database: Database.Database) {
  function scopedRows<T>(sql: string, column: 'id' | 'project_id' | 'workspace_id', ids: string[] | null): T[] {
    if (ids === null) return database.prepare(sql).all() as T[];
    return database.prepare(`${sql} WHERE ${column} IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)) as T[];
  }
  return {
    navigation(projectRunning: (id:string) => boolean, workspaceRunning: (id:string) => boolean, scope: { projectIds: string[] | null; workspaceIds: string[] | null } = { projectIds: null, workspaceIds: null }) {
      const activity: Record<string, string[]> = {};
      for (const row of scopedRows<{id:string}>('SELECT id FROM projects', 'id', scope.projectIds)) activity[`project:${row.id}`] = [];
      for (const row of scopedRows<{id:string}>('SELECT id FROM workspaces', 'id', scope.workspaceIds)) activity[`workspace:${row.id}`] = [];
      const userId = guestSessionUserId();
      if (userId) {
        assertGuestSessionSchema(database);
        const rows = database.prepare("SELECT id,scope,project_id,workspace_id FROM guest_sessions WHERE user_id=? AND ((scope='project' AND project_id IN (SELECT value FROM json_each(?))) OR (scope='workspace' AND workspace_id IN (SELECT value FROM json_each(?))))").all(userId, JSON.stringify(scope.projectIds ?? []), JSON.stringify(scope.workspaceIds ?? [])) as Array<{id:string;scope:string;project_id:string|null;workspace_id:string|null}>;
        for (const row of rows) {
          const key = row.scope === 'project' ? `project:${row.project_id}` : `workspace:${row.workspace_id}`;
          if (key in activity && (row.scope === 'project' ? projectRunning(row.id) : workspaceRunning(row.id))) activity[key].push(row.id);
        }
        return activity;
      }
      for (const row of scopedRows<{id:string;project_id:string}>('SELECT id,project_id FROM sessions', 'project_id', scope.projectIds)) if (projectRunning(row.id)) activity[`project:${row.project_id}`]?.push(row.id);
      for (const row of scopedRows<{id:string;workspace_id:string}>('SELECT id,workspace_id FROM workspace_sessions', 'workspace_id', scope.workspaceIds)) if (workspaceRunning(row.id)) activity[`workspace:${row.workspace_id}`]?.push(row.id);
      return activity;
    },
    ownsSession(kind:'projects'|'workspaces',ownerId:string,sessionId:string) {
      const userId = guestSessionUserId();
      if (userId) {
        assertGuestSessionSchema(database);
        return !!database.prepare(kind === 'projects' ? "SELECT 1 FROM guest_sessions WHERE id=? AND project_id=? AND user_id=? AND scope='project'" : "SELECT 1 FROM guest_sessions WHERE id=? AND workspace_id=? AND user_id=? AND scope='workspace'").get(sessionId, ownerId, userId);
      }
      return !!database.prepare(kind === 'projects' ? 'SELECT 1 FROM sessions WHERE id=? AND project_id=?' : 'SELECT 1 FROM workspace_sessions WHERE id=? AND workspace_id=?').get(sessionId,ownerId);
    },
  };
}
