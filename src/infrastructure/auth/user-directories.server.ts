import { lstat, mkdir, readdir, rmdir, realpath } from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { DomainError } from '@/domain/errors';
import type { UserDirectoryCreation } from '@/application/user-management-service';

function directoryFailure(): never {
  throw new DomainError('USER_DIRECTORY_UNAVAILABLE', '用户目录不可用或身份已变化', 409, true);
}
export function createUserDirectories(runtimeRoot: string) {
  const configuredRoot = path.resolve(runtimeRoot);
  return {
    async create(name: string): Promise<UserDirectoryCreation> {
      // Canonicalize the trusted startup root once for this operation (e.g. macOS /var).
      // A model-selected path or user directory never receives this exception.
      const configuredIdentity = await lstat(configuredRoot);
      if (!configuredIdentity.isDirectory() || configuredIdentity.isSymbolicLink()) return directoryFailure();
      const root = await realpath(configuredRoot);
      const usersRoot = path.join(root, 'users');
      if (path.basename(name) !== name || name === '.' || name === '..') return directoryFailure();
      const runtime = await lstat(root);
      if (!runtime.isDirectory() || runtime.isSymbolicLink() || await realpath(root) !== root) return directoryFailure();
      try { await mkdir(usersRoot, { mode: 0o700 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      const parent = await lstat(usersRoot);
      if (!parent.isDirectory() || parent.isSymbolicLink() || await realpath(usersRoot) !== usersRoot) return directoryFailure();
      // Pending deletion names stay reserved; never infer ownership or adopt their directories.
      for (const entry of await readdir(usersRoot)) {
        if (/^\.user-delete-.*\.json$/i.test(entry)) {
          throw new DomainError('USER_DIRECTORY_UNAVAILABLE', '用户目录有待恢复删除记录，请先完成恢复', 409, true);
        }
      }
      const directory = path.join(usersRoot, name);
      const verifyParent = () => {
        const currentRoot = lstatSync(root), current = lstatSync(usersRoot);
        if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== parent.dev || current.ino !== parent.ino ||
          currentRoot.dev !== runtime.dev || currentRoot.ino !== runtime.ino || currentRoot.isSymbolicLink()) return directoryFailure();
      };
      verifyParent();
      try { await mkdir(directory, { mode: 0o700 }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new DomainError('USER_DIRECTORY_EXISTS', '对应目录已存在，不收养或覆盖', 409, true);
        throw error;
      }
      const identity = lstatSync(directory);
      const verify = () => {
        verifyParent();
        const current = lstatSync(directory);
        if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== identity.dev || current.ino !== identity.ino) return directoryFailure();
      };
      verify();
      return { verify, async removeIfEmpty() { verify(); await rmdir(directory); } };
    },
  };
}
