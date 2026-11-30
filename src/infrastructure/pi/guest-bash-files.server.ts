import { constants, lstatSync, realpathSync } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { DocumentToolError, requireToolPaths } from '@/application/ports/documents';
import type { CheckPath } from '@/application/ports/path-decision';
import type { BashEntry, GuestBashFiles } from '@/application/ports/guest-bash';

const minimalEnv: NodeJS.ProcessEnv = { NODE_ENV: 'production', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' };
let binary: string | null | undefined;
export function guestRipgrep(): string | null {
  if (binary !== undefined) return binary;
  binary = null;
  if (process.platform === 'win32') return null;
  // Only installation locations controlled by the application operator. Never
  // resolve executables using a model argument, project cwd, or project PATH.
  for (const path of ['/usr/bin/rg', '/usr/local/bin/rg', '/opt/homebrew/bin/rg', join(homedir(), '.pi/agent/bin/rg')]) {
    try {
      const target = realpathSync(path), entry = lstatSync(target);
      if (!entry.isFile() || entry.mode & 0o022) continue;
      const probe = spawnSync(target, ['--version'], { env: minimalEnv, timeout: 2000, maxBuffer: 4096, encoding: 'utf8' });
      if (!probe.error && probe.status === 0 && /^ripgrep (?:1[4-9]|[2-9]\d)\./.test(probe.stdout)) { binary = target; break; }
    } catch { /* Check the next trusted installation. */ }
  }
  return binary;
}
function denied(description: string, path?: string): never { throw new DocumentToolError('TOOL_DECISION_DENIED', description, path); }
const identity = (value: { dev: number; ino: number }) => `${value.dev}:${value.ino}`;
const same = (a: { dev: number; ino: number }, b: { dev: number; ino: number }) => identity(a) === identity(b);
const stable = (a: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number }, b: typeof a) => same(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

export function createGuestBashFiles(checkPath: CheckPath, signal: AbortSignal): GuestBashFiles {
  const discoveries = new Set<string>();
  const checked = async (path: string) => { signal.throwIfAborted(); await requireToolPaths(checkPath, [path]); };
  async function entry(path: string, discovered = false): Promise<BashEntry | null> {
    try {
      if (discovered && !discoveries.has(path)) {
        discoveries.add(path);
        if (discoveries.size > 10000) throw new DocumentToolError('LIMIT_EXCEEDED', '遍历超过10000项');
      }
      await checked(path);
      const stat = await lstat(path);
      if (stat.isSymbolicLink()) return discovered ? null : denied('不允许读取符号链接', path);
      if (!stat.isFile() && !stat.isDirectory()) return discovered ? null : denied('只允许普通文件或目录', path);
      const physical = await realpath(path); await checked(path);
      if (['/proc', '/sys', '/dev'].some(root => physical === root || physical.startsWith(root + '/'))) denied('设备及伪文件系统不可读取', path);
      // Canonical parents may differ on macOS (/var -> /private/var), while the
      // path decision verifies each component beneath its pinned resource root.
      const verified = await lstat(physical); if (!same(stat, verified)) denied('路径身份已变化', path);
      return { path, name: path.slice(path.lastIndexOf('/') + 1), directory: stat.isDirectory(), file: stat.isFile(), link: false, identity: identity(stat), size: stat.size };
    } catch (error) {
      if (discovered && ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof DocumentToolError && error.code === 'TOOL_DECISION_DENIED')) return null;
      throw error;
    }
  }
  return {
    entry,
    async *children(path) {
      const before = await entry(path); if (!before?.directory) denied('路径不是目录', path);
      const physical = await realpath(path);
      const directory = await opendir(physical); const names: string[] = [];
      try {
        for await (const child of directory) { signal.throwIfAborted(); names.push(child.name); if (names.length > 10000) throw new DocumentToolError('LIMIT_EXCEEDED', '目录超过10000项'); }
      } finally { await directory.close().catch(() => {}); }
      const after = await entry(path); if (after?.identity !== before.identity) denied('目录身份已变化', path);
      names.sort((a, b) => { const x = [...a], y = [...b]; for (let i = 0; i < Math.min(x.length, y.length); i++) { const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!; if (d) return d; } return x.length - y.length; });
      for (const name of names) { const value = await entry(join(path, name), true); if (value) yield value; }
    },
    async *read(path) {
      const before = await entry(path); if (!before?.file) denied('只能读取普通文件', path);
      if (before.size > 50000000) throw new DocumentToolError('LIMIT_EXCEEDED', '单文件超过50MB');
      const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const original = await fd.stat(); const current = await entry(path);
        if (!original.isFile() || identity(original) !== current?.identity || current.identity !== before.identity) denied('文件身份已变化', path);
        let offset = 0;
        while (true) {
          await checked(path);
          const buffer = Buffer.alloc(64 * 1024), { bytesRead } = await fd.read(buffer, 0, buffer.length, offset);
          if (!bytesRead) break; offset += bytesRead;
          if (offset > 50000000) throw new DocumentToolError('LIMIT_EXCEEDED', '单文件超过50MB');
          const fresh = await entry(path); if (fresh?.identity !== before.identity) denied('文件路径已替换', path);
          if (!stable(original, await fd.stat())) denied('读取期间文件内容已变化', path);
          yield buffer.subarray(0, bytesRead);
        }
        if (offset !== original.size || !stable(original, await fd.stat())) denied('文件读取不完整或已变化', path);
      } finally { await fd.close(); }
    },
    async *search(input, command, abort, stderr, exit) {
      const executable = guestRipgrep(); if (!executable) throw new DocumentToolError('TOOL_UNAVAILABLE', '需要受信安装位置的ripgrep 14或更新版本');
      const args = ['--no-config', '--color=never', '--no-heading', '--no-filename', '--encoding=utf-8'];
      for (const flag of ['-n', '-i', '-F', '-l', '-c']) if (command.flags.has(flag)) args.push(flag);
      if (command.flags.has('-m')) args.push('-m', String(command.count));
      for (const pattern of command.patterns) args.push('-e', pattern);
      args.push('--', '-');
      const child = spawn(executable, args, { shell: false, cwd: dirname(executable), env: minimalEnv, stdio: ['pipe', 'pipe', 'pipe'] });
      let closed = false, failure: unknown, killed: ReturnType<typeof setTimeout> | undefined;
      const stop = () => { if (closed) return; child.kill('SIGTERM'); killed ??= setTimeout(() => { if (!closed) child.kill('SIGKILL'); }, 2000); };
      const settled = new Promise<number>((resolve, reject) => {
        child.once('error', error => { failure = error; });
        child.once('close', code => { closed = true; if (killed) clearTimeout(killed); if (failure) reject(failure); else resolve(code ?? 2); });
      });
      // Always observe both streams and the input producer, including early close.
      void settled.catch(() => {});
      const diagnostics = (async () => { for await (const chunk of child.stderr) stderr(chunk.toString('utf8')); })();
      void diagnostics.catch(error => { failure = error; stop(); });
      const producer = (async () => {
        try {
          for await (const chunk of input) { abort.throwIfAborted(); if (closed || child.stdin.destroyed) break; if (!child.stdin.write(chunk)) await Promise.race([once(child.stdin, 'drain'), settled]); }
          child.stdin.end();
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EPIPE' && (error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') { failure = error; stop(); } }
      })();
      child.stdin.on('error', () => {});
      abort.addEventListener('abort', stop, { once: true }); if (abort.aborted) stop();
      try {
        for await (const chunk of child.stdout) { abort.throwIfAborted(); yield chunk; }
        const code = await settled; await producer; await diagnostics;
        abort.throwIfAborted(); if (failure) throw failure; exit([0, 1, 2].includes(code) ? code : 2);
      } finally {
        stop(); child.stdin.destroy();
        await Promise.allSettled([settled, producer, diagnostics]);
        abort.removeEventListener('abort', stop); if (killed) clearTimeout(killed);
      }
    },
  };
}
