import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync, type Stats } from 'node:fs';
import path from 'node:path';
import { DomainError } from '@/domain/errors';
import { applicationConfigRoot } from '@/infrastructure/application-config-root';
import { downloadProjectFileAt, previewProjectFileAt } from '@/infrastructure/projects/project-files.server';

function translate(error: unknown): never {
  if (error instanceof DomainError && error.code === 'PATH_OUTSIDE_PROJECT') throw new DomainError('PATH_OUTSIDE_USER_DIRECTORY', '路径越出用户目录', 403, false);
  throw error;
}
export function userDirectoryFor(name: string) {
  const runtime = realpathSync(applicationConfigRoot);
  const directory = path.join(runtime, 'users', name);
  let stat;
  try { stat = lstatSync(directory); } catch { throw new DomainError('USER_DIRECTORY_UNAVAILABLE', '用户目录不可用或身份已变化', 409, true); }
  if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(directory) !== directory) {
    throw new DomainError('USER_DIRECTORY_UNAVAILABLE', '用户目录不可用或身份已变化', 409, true);
  }
  return directory;
}
export function userFileContext(name: string) {
  const directory = userDirectoryFor(name).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<user_file_context>
  <output_directory>${directory}</output_directory>
  <rules>项目和工作区目录只用于读取。用户要求修改项目或工作区原件时，说明原件只读；不要擅自改写输出路径或创建副本。只有用户明确要求另存副本或生成补丁文件时，才把对项目原件的修改写入个人目录，并明确说明交付的是副本或补丁。用户直接要求创建的新文件可写入个人目录。创建、编辑文件、提取文档图片和生成临时文件时，目标通常必须位于output_directory内，工具路径使用绝对路径。唯一附件例外：当前会话显式上传附件及其所在的当前Pi会话附件目录允许已授权工具读取和修改，包括附件原件及content.txt；可在该会话附件目录创建文件，不可访问其他会话附件。原件与提取文本相互独立，不会自动同步修改。生成Office副本时，用source_path读取原件，path指向output_directory内的新文件。</rules>
</user_file_context>`;
}
function relativePath(value: string, required = false) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 4096 || value.includes('\0') || value.includes('\\') || /^[a-z][a-z0-9+.-]*:/i.test(value) || path.isAbsolute(value) || value.split('/').includes('..')) {
    throw new DomainError('PATH_OUTSIDE_USER_DIRECTORY', '路径越出用户目录', 403, false);
  }
  if (required && !value) throw new DomainError('INVALID_INPUT', '缺少文件路径', 400, true);
  return value;
}
function assertOrdinary(directory: string, relative: string, kind: 'file' | 'directory' | 'any') {
  // Reject links in every component, including links pointing back inside the root.
  let current = directory;
  for (const component of relative.split('/').filter(Boolean)) {
    current = path.join(current, component);
    try {
      if (lstatSync(current).isSymbolicLink()) throw new DomainError('PATH_OUTSIDE_USER_DIRECTORY', '用户路径包含符号链接', 403, false);
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('NOT_FOUND', '文件或目录不存在', 404, true);
    }
  }
  const target = path.resolve(directory, relative);
  let stat;
  try { stat = lstatSync(target); } catch { throw new DomainError('NOT_FOUND', '文件或目录不存在', 404, true); }
  if (stat.isSymbolicLink() || stat.isFIFO() || stat.isSocket() || stat.isBlockDevice() || stat.isCharacterDevice()) {
    throw new DomainError('INVALID_FILE_TYPE', '只能访问普通文件或目录', 400, true);
  }
  if (kind === 'file' && !stat.isFile() || kind === 'directory' && !stat.isDirectory()) {
    throw new DomainError(kind === 'directory' ? 'INVALID_DIRECTORY' : 'INVALID_FILE_TYPE', kind === 'directory' ? '路径不是目录' : '只能读取普通文件', 400, true);
  }
  return stat;
}
export function createUserFiles(name: string) {
  const directory = userDirectoryFor(name);
  return {
    resolve(candidate: string) {
      if (!candidate || Buffer.byteLength(candidate) > 4096 || /[\0\\]/.test(candidate) || /^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
        throw new DomainError('INVALID_INPUT', '文件定位参数无效', 400, true);
      }
      const relative = path.relative(directory, path.resolve(directory, candidate));
      if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) {
        throw new DomainError('PATH_OUTSIDE_USER_DIRECTORY', '路径越出用户目录', 403, false);
      }
      const stat = assertOrdinary(directory, relative, 'any');
      return { path: relative, type: stat.isDirectory() ? 'directory' as const : 'file' as const };
    },
    list(relative = '') {
      const value = relativePath(relative);
      assertOrdinary(directory, value, 'directory');
      try {
        const target = path.resolve(directory, value);
        const before = lstatSync(target);
        const entries = readdirSync(target, { withFileTypes: true })
          .filter(entry => entry.isDirectory() || entry.isFile())
          .map(entry => {
            const relative = path.posix.join(value, entry.name);
            assertOrdinary(directory, relative, entry.isDirectory() ? 'directory' : 'file');
            const stat = lstatSync(path.join(directory, relative));
            return { name: entry.name, path: relative, type: entry.isDirectory() ? 'directory' as const : 'file' as const,
              size: entry.isDirectory() ? null : stat.size };
          })
          .sort((a, b) => Number(b.type === 'directory') - Number(a.type === 'directory') ||
            (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        assertOrdinary(directory, value, 'directory');
        const after = lstatSync(target);
        if (before.dev !== after.dev || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs) {
          throw new DomainError('FILE_CHANGED', '目录发生变化，请重试', 409, true);
        }
        if (entries.length > 1000) throw new DomainError('FILE_LIST_LIMIT_EXCEEDED', '目录项超过1000', 413, true);
        return { path: value, parent: value.includes('/') ? path.posix.dirname(value) : value ? '' : null, entries };
      } catch (error) { translate(error); }
    },
    remove(relative: string, type: 'file' | 'directory') {
      const value = path.posix.normalize(relativePath(relative, true)).replace(/\/$/, '');
      if (value === '.') throw new DomainError('PATH_OUTSIDE_USER_DIRECTORY', '不能删除个人根目录', 403, false);
      const root = lstatSync(directory);
      const target = assertOrdinary(directory, value, 'any');
      if (type === 'directory' ? !target.isDirectory() : !target.isFile()) {
        throw new DomainError('FILE_CHANGED', '目标类型已变化，请刷新文件列表', 409, true);
      }
      const parentPath = path.posix.dirname(value);
      const parent = assertOrdinary(directory, parentPath, 'directory');
      if (parent.dev !== root.dev) throw new DomainError('PATH_OUTSIDE_USER_DIRECTORY', '不能删除其他文件系统中的位置', 403, false);
      function verify(actual: Stats, expected: Stats) {
        if (actual.dev !== expected.dev || actual.ino !== expected.ino || actual.isSymbolicLink() !== expected.isSymbolicLink()) {
          throw new DomainError('FILE_CHANGED', '文件或目录已变化，请刷新后核对', 409, true);
        }
      }
      function erase(file: string, expected: Stats, checkParent: () => void) {
        if (expected.dev !== root.dev) throw new DomainError('PATH_OUTSIDE_USER_DIRECTORY', '不能删除其他文件系统中的位置', 403, false);
        const check = () => {
          checkParent();
          verify(lstatSync(file), expected);
        };
        check();
        if (!expected.isDirectory()) {
          unlinkSync(file);
          return;
        }
        for (const name of readdirSync(file)) {
          check();
          const child = path.join(file, name);
          erase(child, lstatSync(child), check);
        }
        check();
        rmdirSync(file);
      }
      try {
        erase(path.join(directory, value), target, () => {
          verify(lstatSync(userDirectoryFor(name)), root);
          verify(assertOrdinary(directory, parentPath, 'directory'), parent);
        });
      } catch (error) {
        if (error instanceof DomainError) throw error;
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
          throw new DomainError('FILE_CHANGED', '文件或目录已变化，请刷新后核对', 409, true);
        }
        throw new DomainError('USER_FILE_DELETE_FAILED', '删除未完成，请刷新文件列表核对剩余内容', 500, true);
      }
      return { deleted: true as const, path: value };
    },
    content(relative: string) {
      const value = relativePath(relative, true); assertOrdinary(directory, value, 'file');
      try { return previewProjectFileAt(directory, value); } catch (error) { translate(error); }
    },
    download(relative: string) {
      const value = relativePath(relative, true); assertOrdinary(directory, value, 'file');
      try { return downloadProjectFileAt(directory, value); } catch (error) { translate(error); }
    },
  };
}
