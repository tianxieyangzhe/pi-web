import type Database from 'better-sqlite3';
import { DomainError } from '@/domain/errors';
import { usersSchema } from './schema.server';
import { matchesUserSchema } from './user-schema-compatibility';

/** Runs inside the existing project-delete BEGIN IMMEDIATE transaction. No new
 * schema requirement is imposed on the original trusted administrator mode. */
export function removeProjectUserAssignments(db: Database.Database, projectId: string) {
  if (!matchesUserSchema(db, usersSchema)) return;
  const affected = db.prepare(`SELECT id,project_ids,online_status,revision FROM users
    WHERE EXISTS (SELECT 1 FROM json_each(users.project_ids) item WHERE item.value=?)`).all(projectId) as {
      id: string; project_ids: string; online_status: string; revision: number;
    }[];
  if (affected.some(user => user.online_status !== 'offline')) {
    throw new DomainError('RESOURCE_USER_ONLINE', '项目已授予在线访客，请先完成下线', 409, true);
  }
  const update = db.prepare(`UPDATE users SET project_ids=?,revision=revision+1,updated_at=?
    WHERE id=? AND revision=? AND online_status='offline'`);
  const timestamp = new Date().toISOString();
  for (const user of affected) {
    const ids = (JSON.parse(user.project_ids) as string[]).filter(id => id !== projectId);
    if (update.run(JSON.stringify(ids), timestamp, user.id, user.revision).changes !== 1) {
      throw new DomainError('USER_CONFIGURATION_BUSY', '用户授权已变化', 409, true);
    }
  }
}
