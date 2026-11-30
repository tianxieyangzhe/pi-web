import { isAbsolute, relative, resolve } from 'node:path';
import type { CheckPath } from '@/application/ports/path-decision';
import { isProjectPathForbidden } from '@/infrastructure/projects/project-file-policy';

const inside = (root: string, path: string) => { const rel = relative(root, path); return rel === '' || rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel); };
// Layer the same project credential policy over the pinned identity decision.
// The caller supplies server-derived roots; the user's output files are ordinary
// files and do not become host credentials just because their name ends in .key.
export function guestReadPolicy(check: CheckPath, read: string[], write: string[]): CheckPath {
  return async paths => {
    const result = await check(paths); if (!result.allowed) return result;
    for (const path of paths) {
      const absolute = resolve(path);
      if (write.some(root => inside(root, absolute))) continue;
      const root = read.filter(root => inside(root, absolute)).sort((a, b) => b.length - a.length)[0];
      if (!root || isProjectPathForbidden(relative(root, absolute))) return { allowed: false, code: 'PATH_DENIED', path, description: '项目敏感文件或受保护目录不可读取' };
    }
    return result;
  };
}
