import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { UserConfiguration } from '@/domain/user';
import { DomainError } from '@/domain/errors';

export function createUserScopeValidator(db: Database.Database, protectedRoots: string[]) {
  const inside = (child: string, root: string) => {
    const relative = path.relative(root, child);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  };
  const canonical = (root: string) => {
    // Protected positions may not exist yet; canonicalize their nearest existing ancestor.
    let ancestor = path.resolve(root);
    const tail: string[] = [];
    while (true) {
      try { return path.join(realpathSync(ancestor), ...tail); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        const parent = path.dirname(ancestor);
        if (parent === ancestor) throw error;
        tail.unshift(path.basename(ancestor)); ancestor = parent;
      }
    }
  };
  return (configuration: UserConfiguration) => {
    const protectedPaths = protectedRoots.map(canonical);
    const roots: string[] = [];
    for (const id of configuration.projectIds) {
      const project = db.prepare('SELECT root_path FROM projects WHERE id=?').get(id) as { root_path: string } | undefined;
      if (!project) throw new DomainError('NOT_FOUND', '所选项目不存在', 404, true);
      roots.push(project.root_path);
    }
    for (const id of configuration.workspaceIds) {
      if (!db.prepare('SELECT id FROM workspaces WHERE id=?').get(id)) throw new DomainError('NOT_FOUND', '所选工作区不存在', 404, true);
      const members = db.prepare('SELECT root_path FROM workspace_projects WHERE workspace_id=? ORDER BY ordinal,id').all(id) as { root_path: string }[];
      roots.push(...members.map(member => member.root_path));
    }
    for (const root of roots) {
      let actual: string;
      try {
        const identity = lstatSync(root);
        if (!identity.isDirectory() || identity.isSymbolicLink()) throw Error();
        actual = realpathSync(root);
      } catch { throw new DomainError('USER_DIRECTORY_UNAVAILABLE', '授权资源根目录不可用', 409, true); }
      if (protectedPaths.some(protectedPath => inside(actual, protectedPath) || inside(protectedPath, actual))) {
        throw new DomainError('FORBIDDEN', '授权资源根与受保护存储重叠', 403, false);
      }
    }
  };
}
