import { lstat, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { PathIdentityPort } from '@/application/ports/path-decision';

export const nodePathIdentity: PathIdentityPort = {
  async resolveRoot(path) {
    if (process.platform === 'win32') throw new Error('Windows path rules require a platform adapter');
    const realPath = await realpath(path);
    const entry = await stat(realPath, { bigint: true });
    if (!entry.isDirectory()) throw new Error('Path rule requires a directory');
    return { realPath, device: entry.dev, inode: entry.ino };
  },

  async verify(rootPath, identity, descendants, requireDirectory) {
    try {
      const currentPath = await realpath(rootPath);
      const currentRoot = await lstat(currentPath, { bigint: true });
      if (currentPath !== identity.realPath || !currentRoot.isDirectory() || currentRoot.dev !== identity.device || currentRoot.ino !== identity.inode) {
        return 'unavailable';
      }
      let path = currentPath;
      for (const [index, segment] of descendants.entries()) {
        path = join(path, segment);
        const entry = await lstat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (!entry) break;
        if (entry.isSymbolicLink()) return 'link';
        if ((requireDirectory || index < descendants.length - 1) && !entry.isDirectory()) return 'unavailable';
      }
      return 'verified';
    } catch {
      return 'unavailable';
    }
  },
};
