import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, realpath, rename, rm, rmdir, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DocumentToolError, sameDocumentFile, type DocumentFilesystem } from '@/application/ports/documents';

const FILE_LIMIT = 50_000_000;
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

async function physicalPath(path: string): Promise<string> {
  try { return await realpath(path); }
  catch (error) {
    if (!missing(error)) throw error;
    const parent = dirname(path);
    if (parent === path) throw error;
    return join(await physicalPath(parent), basename(path));
  }
}

export const nodeDocumentFiles: DocumentFilesystem = {
  physicalPath,
  entry: path => lstat(path, { bigint: true }).catch(error => {
    if (missing(error)) return undefined;
    throw error;
  }),
  stat: path => stat(path, { bigint: true }),
  mkdir: (path, mode) => mkdir(path, { mode }),
  createExclusive: (path, mode) => open(path, 'wx', mode),
  async snapshot(path, signal) {
    signal.throwIfAborted();
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
    try {
      const before = await file.stat({ bigint: true });
      if (!before.isFile()) throw new DocumentToolError('INVALID_INPUT', '输入必须是普通文件');
      if (before.size > FILE_LIMIT) throw new DocumentToolError('LIMIT_EXCEEDED', '文件超过 50 MB');
      const bytes = Buffer.alloc(Number(before.size));
      let offset = 0;
      while (offset < bytes.length) {
        signal.throwIfAborted();
        const { bytesRead } = await file.read(bytes, offset, Math.min(1024 * 1024, bytes.length - offset), offset);
        if (!bytesRead) throw new DocumentToolError('FILE_CHANGED', '读取期间源文件发生变化');
        offset += bytesRead;
      }
      const after = await file.stat({ bigint: true });
      if (!sameDocumentFile(before, after)) throw new DocumentToolError('FILE_CHANGED', '读取期间源文件发生变化');
      return { bytes, identity: before, hash: createHash('sha256').update(bytes).digest('hex') };
    } finally { await file.close(); }
  },
  async syncDirectory(path) {
    const directory = await open(path, 'r');
    try { await directory.sync(); }
    finally { await directory.close(); }
  },
  rename,
  link,
  unlink,
  removeTemporary: path => rm(path, { recursive: true, force: true }),
  removeEmptyDirectory: path => rmdir(path),
};
